import { spawn } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

// 宿主应先校验用户、工作区和会话归属。每次调用只执行一轮。
export async function runTurn({ prompt, cwd, threadId, onEvent, signal }) {
  if (typeof prompt !== "string" || !prompt.trim()) throw new TypeError("prompt 不能为空");
  if (typeof cwd !== "string" || !isAbsolute(cwd)) throw new TypeError("cwd 必须是绝对路径");
  if (threadId != null && (typeof threadId !== "string" || !threadId.trim())) {
    throw new TypeError("threadId 必须是非空字符串");
  }
  if (onEvent != null && typeof onEvent !== "function") throw new TypeError("onEvent 必须是函数");
  if (signal != null && !(signal instanceof AbortSignal)) throw new TypeError("请传入 AbortSignal");
  signal?.throwIfAborted();
  return run({ prompt, cwd: await realpath(cwd), threadId, onEvent, signal });
}

// 服务端反向请求与客户端请求可能使用相同的 id。先看 method，再匹配响应。
function reject(id, method) {
  if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
    return { id, result: { decision: "decline" } };
  }
  if (method === "item/permissions/requestApproval") return { id, result: { permissions: {} } };
  if (method === "mcpServer/elicitation/request") return { id, result: { action: "decline", content: null } };
  return { id, error: { code: -32601, message: "Method not supported" } };
}

async function run({ prompt, cwd, threadId, onEvent, signal }) {
  signal?.throwIfAborted();
  const proc = spawn("codex", ["app-server", "--listen", "stdio://"], {
    cwd,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity });
  const reader = lines[Symbol.asyncIterator]();
  const send = msg => proc.stdin.write(JSON.stringify(msg) + "\n");
  proc.on("error", () => lines.close());
  proc.stdin.on("error", () => lines.close());
  const timer = setTimeout(() => {
    lines.close();
    proc.kill("SIGKILL");
  }, 120_000);

  async function receive() {
    while (true) {
      const { done, value } = await reader.next();
      if (done) throw new Error("App Server 未启动、已关闭或等待超时");
      const msg = JSON.parse(value);
      if (msg.id === undefined || !msg.method) return msg;
      send(reject(msg.id, msg.method));
    }
  }

  // 单个在途请求。turn/start 的响应到达前可能已收到本轮通知。
  const early = [];
  async function call(id, method, params) {
    send({ id, method, params });
    while (true) {
      const msg = await receive();
      if (msg.id === id) {
        if (msg.error) throw new Error(`${method} 失败`);
        return msg.result;
      }
      if (method === "turn/start") early.push(msg);
    }
  }

  let interrupt;
  try {
    await call(1, "initialize", { clientInfo: { name: "stdio_demo", version: "1.0" } });
    send({ method: "initialized", params: {} });
    // 配置无效时握手仍可能成功。不要把整个配置对象写入日志。
    const { config } = await call(5, "config/read", {}).catch(() => {
      throw new Error("config/read 失败，请检查 config.toml 和 wire_api");
    });
    if (!prompt) {
      await call(2, "thread/list", { limit: 1 });
      console.error("model_provider=" + JSON.stringify(config.model_provider ?? null));
      console.error("model=" + JSON.stringify(config.model ?? null));
      console.error("thread/list OK");
      return;
    }
    const options = { sandbox: "read-only", approvalPolicy: "never" };
    signal?.throwIfAborted();
    const { thread, cwd: activeDirectory } = threadId
      ? await call(2, "thread/resume", { ...options, threadId, excludeTurns: true })
      : await call(2, "thread/start", { ...options, cwd });
    if (threadId && thread.id !== threadId) throw new Error("恢复的会话与请求不一致");
    for (const directory of [thread.cwd, activeDirectory]) {
      if (!isAbsolute(directory) || await realpath(directory) !== cwd) {
        throw new Error("会话与当前工作目录不一致");
      }
    }
    signal?.throwIfAborted();
    const { turn } = await call(3, "turn/start", {
      threadId: thread.id, input: [{ type: "text", text: prompt }],
    });
    const ids = { threadId: thread.id, turnId: turn.id };
    // 用户可能在等待 turn/start 响应时取消。中断请求的回包不能替代本轮终态。
    interrupt = () => send({ id: 4, method: "turn/interrupt", params: ids });
    if (signal?.aborted) interrupt();
    else signal?.addEventListener("abort", interrupt, { once: true });
    onEvent?.({ type: "started", ...ids });

    const streamed = new Map();
    const skip = new Set();
    let answer;
    let conflict = false;
    while (true) {
      const { method, params } = early.shift() ?? await receive();
      if (params?.threadId !== thread.id) continue;
      if (method === "turn/completed" && params.turn.id === turn.id) {
        signal?.removeEventListener("abort", interrupt);
        if (params.turn.status !== "completed") throw new Error(`turn=${params.turn.status}`);
        if (typeof answer?.text !== "string" || !answer.text.trim()) {
          throw new Error("缺少完整终答，不可依赖增量输出");
        }
        // 已写到终端的文本无法撤回，只能补齐同一条消息缺少的后缀。
        const prefix = streamed.get(answer.id) ?? "";
        const mixed = [...streamed.keys()].some(id => id !== answer.id);
        if (conflict || mixed || !answer.text.startsWith(prefix)) {
          throw new Error("终答与已接收的消息冲突，不可依赖增量输出");
        }
        const suffix = answer.text.slice(prefix.length);
        if (suffix) onEvent?.({ type: "delta", text: suffix });
        return { ...ids, text: answer.text };
      }
      if (params.turnId !== turn.id) continue;
      if (method === "item/agentMessage/delta" && !skip.has(params.itemId) && params.delta) {
        streamed.set(params.itemId, (streamed.get(params.itemId) ?? "") + params.delta);
        onEvent?.({ type: "delta", text: params.delta });
      } else if (method === "item/started" || method === "item/completed") {
        const { item } = params;
        if (method === "item/started" && item.type === "commandExecution") {
          onEvent?.({ type: "command", itemId: item.id });
        }
        if (item.type !== "agentMessage" || (item.phase != null && item.phase !== "final_answer")) {
          skip.add(item.id);
        } else if (method === "item/completed") {
          if (answer && (answer.id !== item.id || answer.text !== item.text)) conflict = true;
          answer = item;
        }
      }
    }
  } finally {
    if (interrupt) signal?.removeEventListener("abort", interrupt);
    clearTimeout(timer);
    lines.close();
    proc.stdin.end();
    setTimeout(() => proc.kill("SIGKILL"), 3000).unref();
  }
}

async function main(args) {
  const cwd = process.cwd();
  if (!args.length) return run({ cwd });
  const resume = args.length === 4 && args[0] === "--resume" && args[1].trim();
  const [flag, prompt] = resume ? args.slice(2) : args;
  if ((!resume && args.length !== 2) || flag !== "--prompt" || !prompt?.trim()) {
    throw new Error("用法：node client.mjs [--resume <ID> --prompt <文本> | --prompt <文本>]");
  }
  let openLine = false;
  function onEvent(event) {
    if (event.type === "started") console.error(`threadId=${event.threadId}`);
    if (event.type === "delta") {
      process.stdout.write(event.text);
      openLine = !event.text.endsWith("\n");
    }
  }
  try {
    await runTurn({ prompt, cwd, threadId: resume ? args[1] : undefined, onEvent });
  } finally {
    if (openLine) process.stdout.write("\n");
  }
  console.error("turn=completed");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.constructor === Error ? error.message : "App Server 通信异常");
    process.exitCode = 1;
  }
}
