// Node.js 18+ · 仅用于自己独占的本机 Alma 测试会话。
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

const question = "请只用一句话解释什么是上下文窗口。不要调用工具，也不要读写文件。";
const threadId = process.argv[2];
const port = process.env.ALMA_PORT ?? "23001";
const deadline = performance.now() + 120_000;

function stop(message) {
  console.error(message);
  process.exit(1);
}

if (process.argv.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(threadId)) {
  stop("用法：node ask.mjs <threadId>");
}
if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  stop("请检查 ALMA_PORT。");
}

function request(suffix, data) {
  const remaining = Math.ceil(deadline - performance.now());
  if (remaining <= 0) stop("等待超时，请查看原会话，勿直接重发。");
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: "127.0.0.1", port, agent: false,
      path: `/api/threads/${threadId}${suffix}`,
      method: data ? "POST" : "GET",
      headers: data ? { "Content-Type": "application/json" } : {},
      signal: AbortSignal.timeout(Math.min(10_000, remaining)),
    }, (res) => {
      const code = res.statusCode;
      if (code === 409) stop("会话忙，未重发。");
      if (code !== 200 && code !== 202) stop(`HTTP ${code}，请先在 Alma 中核对会话。`);
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("error", reject);
      res.on("end", () => resolve({ code, body }));
    });
    req.on("error", reject);
    req.end(data ? JSON.stringify(data) : undefined);
  });
}

async function status() {
  const { code, body } = await request("/run-status?reply=1");
  const result = JSON.parse(body);
  if (code !== 200 || result.id !== threadId || typeof result.busy !== "boolean") {
    stop("无法确认会话状态。");
  }
  return result;
}

try {
  const before = await status();
  if (before.busy) stop("这条会话还在运行，没有发送问题。");
  const previous = before.reply?.messageId;

  // 仅发送一次。查询和发送之间，其他客户端仍可能抢先开始生成。
  const { code, body } = await request("/send", { text: question });
  const sent = JSON.parse(body);
  if (code === 200 && sent.steered === true) stop("问题已追加到正在执行的一轮，请回到 Alma 查看。");
  if (code !== 202 || sent.started !== true || sent.threadId !== threadId) {
    stop("无法确认新的一轮是否启动，请在 Alma 中查看。");
  }

  let result = await status();
  while (result.busy) {
    await sleep(1_000);
    result = await status();
  }
  if (result.state !== "done") stop(`未正常完成，当前状态为 ${result.state}。`);
  const reply = result.reply;
  if (!reply?.messageId || reply.messageId === previous || !reply.text?.trim()) {
    stop("没找到新的文字回复，请在 Alma 中查看。");
  }
  console.log(reply.text);
} catch {
  stop("请求超时、连接失败或响应异常。请查看原会话，勿直接重发。");
}
