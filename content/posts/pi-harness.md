---
title: 用 Pi 自研 Agent Harness，从工具调用到任务恢复
seoTitle: 用 Pi 自研 Agent Harness，从零接入 pi-agent-core、工具审批和任务恢复
description: 从空目录开始，用 TypeScript 写一个能查代码的 Pi Agent。再给它加一个保存报告的工具，让用户决定写不写，重启后也能查到上一次的结果。
date: 2026-12-26
category: 技术
tags: [Pi, Agent, TypeScript, Node.js, Python, MCP]
cover: /figures/pi-harness/cover.webp
coverFilter: brightness(0.8) saturate(1.05)
type: tech
---

[Pi](https://github.com/earendil-works/pi) 是个在终端里用的编程助手。它能读文件、改代码、跑命令。如果想在自己的产品里做一个类似的助手，可以把 Pi 负责调用模型和工具的那部分单独装进 Node.js 服务。

比如，导出接口 `POST /v1/exports` 要把 `timeZone` 改成必填。上线前想查一下，导出 CSV 和 PDF 的两段代码，哪一段还没传时区？

只做这次检查，写个脚本就够了。假如开发平台里已经有个助手，开发者还想接着问「哪些地方要改」「能把结果存成一份报告吗」，就可以把这个脚本交给助手当工具用。

我希望助手能直接查代码，写文件前再把路径和内容给我看。还有一个要求，**即使点了「不保存」，页面上也得留下查到的文件和行号。**

前半篇从空目录写一个只读 Agent，只需要 Node.js 24.3 或更高版本和 npm，无需密钥。后半篇用[完整示例工程](/examples/pi-harness/pi-harness.zip)，沿用同一个查询工具，接上审批和任务恢复。

## Pi 在应用里负责哪一段

假设模型决定查调用方，它会给出一个工具名，比如 `find_callers`。真正打开文件的是我们写的函数。Pi 找到这个函数，检查参数，调用它，再把结果放回对话，交给模型继续处理。这一来一回可以重复多次，通常叫 **Agent Loop**。

围绕这个循环，程序还得决定模型能用哪些工具、什么时候需要人同意、执行到哪一步算完成。这个执行循环，加上工具、权限和任务状态管理，就是本文要写的 **Agent Harness**。

![自研应用和 Pi 编程助手都可以直接使用 pi-agent-core。](/figures/pi-harness/architecture.webp)

图右上角的编程助手来自 [`pi-coding-agent`](https://docs.earendil.com/pi/latest/sdk)。这个包提供现成的文件工具、会话历史、上下文压缩和扩展机制。想在编辑器里嵌入一个完整的 Pi 会话，可以直接用它的 SDK。

自研的审查助手在左上角。要让它只能查调用方和保存报告，我们自己定义两个工具，再复用下面两层。

- [`pi-agent-core`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md) 提供 `Agent`。它记住这次对话的消息，调度工具，也会通知应用「开始查询了」「结果回来了」。
- [`pi-ai`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/README.md) 负责和模型服务通信，把各家的文字片段、工具请求和结束原因整理成 Pi 能处理的消息。

下文把 `pi-agent-core` 简称为 Core，把接入它的应用叫作宿主。**用户能看哪个仓库、谁能同意写文件、报告存到哪里，都由宿主决定。**

## 从空目录写一个只读 Agent

示例用的是 [Pi 1.12.0](https://github.com/earendil-works/pi/releases/tag/v1.12.0)，不需要全局安装 Pi。

在空目录里执行下面的命令。`type=module` 让 Node.js 按 ES 模块加载文件。除了上面说的两个包，还用到了 `pi-schema`，用来描述工具接受的参数。

```bash wrap
npm init -y
npm pkg set type=module
npm install --save-exact --ignore-scripts @earendil-works/pi-agent-core@1.12.0 @earendil-works/pi-ai@1.12.0 @earendil-works/pi-schema@1.12.0
mkdir src fixtures
```

::folding{title="在 fixtures 下创建 csv.ts 和 pdf.ts（展开复制）"}
这两份代码只供工具读取，不需要真的启动导出服务。

```typescript [fixtures/csv.ts] wrap
declare function post(path: string, body: object): Promise<void>;

export function exportCsv() {
  return post("/v1/exports", { format: "csv" });
}
```

```typescript [fixtures/pdf.ts] wrap
declare function post(path: string, body: object): Promise<void>;

export function exportPdf() {
  return post("/v1/exports", { format: "pdf", timeZone: "UTC" });
}
```
::

如果直接用下载包，在解压后的 `pi-harness` 目录运行 `npm ci --ignore-scripts` 即可。仓库里已经有这两份文件和下面的 TypeScript 代码。

### 把查代码的函数交给 Pi

先写查询逻辑。例子里两个调用都写在一行上，逐行找 `post("/v1/exports", …)` 就能看出差别。换到实际项目，遇上多行参数、变量或者封装过的请求函数，就适合用已有的代码索引或静态分析工具。

```typescript [src/callers.ts] wrap
import { readFileSync } from "node:fs";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj } from "@earendil-works/pi-schema";

// 只识别示例中的单行字面量，不推断变量、跨行调用或封装函数。
export function findCallers() {
  const lines = ["# POST /v1/exports 调用检查", ""];
  for (const file of ["csv.ts", "pdf.ts"]) {
    const source = readFileSync(new URL("../fixtures/" + file, import.meta.url), "utf8");
    source.split("\n").forEach((line, index) => {
      if (!line.includes('post("/v1/exports",')) return;
      const result = /\btimeZone\s*:/.test(line) ? "已传 timeZone" : "缺少 timeZone";
      lines.push(`- fixtures/${file}:${index + 1}  ${result}  \`${line.trim()}\``);
    });
  }
  return lines.join("\n") + "\n";
}

export type Lookup = () => string | Promise<string>;

export function callerTool(lookup: Lookup = findCallers): AgentTool {
  return {
    name: "find_callers",
    label: "查找调用方",
    description: "查找导出接口的调用位置，列出文件、行号和 timeZone 传参情况。",
    parameters: obj({}),
    async execute() {
      const text = await lookup();
      return { content: [{ type: "text", text }], details: {} };
    },
  };
}
```

前半段 `findCallers()` 可以单独拿出来当脚本用。后半段 `callerTool()` 把它包装成 Pi 能调用的工具。模型能看到 `name`、`description` 和参数说明，Pi 收到调用请求后才会运行 `execute()`。

这里的 `obj({})` 表示工具不需要参数。可读的文件已经定好了，没必要让模型传一个本地路径。`execute()` 返回的 `content` 会交给模型。以后想在页面上做「点行号打开文件」，可以把路径和行号另外放在 `details` 里。

### 发出第一个问题

先用 Pi 的 [`fauxProvider`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/README.md#faux-provider-for-tests) 模拟模型。下面的 `setResponses` 写好了两次回复。第一次要求调用 `find_callers`，第二次原样返回刚查到的内容。这样不用申请密钥，也能看清工具到底读出了什么。

```typescript [src/first.ts] wrap
import { Agent } from "@earendil-works/pi-agent-core";
import {
  createModels, fauxAssistantMessage, fauxProvider, fauxToolCall,
} from "@earendil-works/pi-ai";
import { callerTool } from "./callers.ts";

export function createReader() {
  const fake = fauxProvider();
  fake.setResponses([
    fauxAssistantMessage(fauxToolCall("find_callers", {}), { stopReason: "toolUse" }),
    context => {
      const result = context.messages.findLast(m => m.role === "toolResult");
      if (result?.role !== "toolResult" || result.isError || result.content[0]?.type !== "text") {
        throw new Error("没有拿到查询结果。");
      }
      return fauxAssistantMessage(result.content[0].text);
    },
  ]);
  const models = createModels();
  models.setProvider(fake.provider);
  const agent = new Agent({
    initialState: { model: fake.getModel(), tools: [callerTool()] },
    streamFn: models.streamSimple.bind(models),
  });
  return { agent, fake };
}

export async function ask(agent: Agent) {
  agent.subscribe(event => {
    if (event.type === "tool_execution_end") {
      console.error(event.toolName, event.isError ? "执行失败" : "已完成");
    }
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
      process.stdout.write(event.assistantMessageEvent.delta);
    }
  });
  await agent.prompt("哪些调用方没有传 timeZone？");
  if (agent.state.errorMessage) throw new Error(agent.state.errorMessage);
}

if (import.meta.main) await ask(createReader().agent);
```

`createModels()` 建了一个模型目录，`setProvider()` 把模拟服务注册进去。`new Agent` 拿到模型和工具清单后，每轮通过 `streamFn` 向这个服务发请求、接收回复。

在项目根目录运行下面的命令。终端先显示 `find_callers 已完成`，接着列出两处调用。

```bash
node src/first.ts
```

| 文件 | 第 4 行传了什么 | 检查结果 |
| --- | --- | --- |
| `fixtures/csv.ts` | `{ format: "csv" }` | 缺少时区 |
| `fixtures/pdf.ts` | `{ format: "pdf", timeZone: "UTC" }` | 已传时区 |

把 CSV 那行也加上 `timeZone: "UTC"`，再跑一次，两处就都会显示「已传 timeZone」。改问题的措辞却不会改变查询方式，因为离线模型按预设的顺序回答。看完效果可以撤销刚才的改动，后面还要用到这处漏传。

![一次查询要和模型交互两次。第一次拿到工具请求，第二次拿到回答。](/figures/pi-harness/loop.webp)

如果你写过 `const answer = await agent.prompt(...)`，会发现 `answer` 是 `undefined`。`prompt()` 只负责等这次运行结束。示例在提问前用 `subscribe` 订阅事件，每收到一个 `text_delta` 就把新增的文字写到终端。只关心完整消息的话，也可以在运行结束后读取 `agent.state.messages`。

### 让模型自己决定要不要查

如果手上有 OpenAI 的 API 密钥，可以沿用刚才的查询工具和 `ask()`，换掉模拟模型。`src/live.ts` 只给模型开放了查询权限。

::folding{title="只读版接入真实模型的完整代码"}
```typescript [src/live.ts] wrap
import { Agent } from "@earendil-works/pi-agent-core";
import { createModels } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { callerTool } from "./callers.ts";
import { ask } from "./first.ts";

if (!process.env.OPENAI_API_KEY) throw new Error("请先设置 OPENAI_API_KEY。");
const models = createModels();
models.setProvider(openaiProvider());
const model = models.getModel("openai", process.env.PI_MODEL || "gpt-4.1-mini");
if (!model) throw new Error("模型目录里没有这个型号。");

let turns = 0;
const agent = new Agent({
  initialState: {
    model, tools: [callerTool()],
    systemPrompt: "用 find_callers 查导出接口，只列漏传时区的文件和行号。",
  },
  streamFn: models.streamSimple.bind(models),
  finishTurn: async () => ++turns >= 5 ? { action: "end" } : undefined,
});
await ask(agent);
```

`getModel` 从[模型目录](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/README.md#querying-models)里按名字选模型。要用其他支持工具调用的 OpenAI 模型，可以设置示例里定义的环境变量 `PI_MODEL`。
::

在当前终端配置好 `OPENAI_API_KEY` 后运行 `node src/live.ts`。这一步会把问题和工具查到的代码片段发给模型服务，可能产生费用。建议先用这两份示例文件。

真实模型可能直接作答。终端里的 `find_callers 已完成` 来自 Pi 的 `tool_execution_end` 事件，只有工具实际查完文件并成功返回，你才会看到这一行。

## 第二个工具，先预览再保存

从这里开始用[完整示例工程](/examples/pi-harness/pi-harness.zip)。如果刚才是从空目录写的，请把下载包解压到另一个目录，进入 `pi-harness`，先执行一次 `npm ci --ignore-scripts`。下面的命令都在这个目录运行。

```bash
npm start -- --task review-a
```

这次仍用离线模型。终端列出两个调用点，问你要不要保存报告。输入 `n`，程序会打印 `declined`。它给调用方返回了两个字段。

- `result.answer` 里还有 CSV 和 PDF 的文件名、行号和调用代码。
- `result.status` 是 `declined`，表示用户拒绝了这次写入。目录 `.runs/review-a/` 里没有 `report.md`。

![这次确认只对预览里的报告有效。拒绝写文件后，调用位置仍然可见。](/figures/pi-harness/approval.webp)

### 为什么多了一次模型请求

只读版里，模型拿到调用位置就能回答。现在，它还要把报告交给 `save_report`，等程序告诉它写入结果。下面是离线版收到拒绝时的一次完整运行。

| 轮次 | 模型的回复 | 程序做的事 |
| --- | --- | --- |
| 第一轮 | 调用 `find_callers` | 读取两个文件，返回调用位置 |
| 第二轮 | 调用 `save_report`，附带报告全文 | 显示预览，等用户决定，返回「未获批准」 |
| 第三轮 | 给出审查结论 | 把结果交给调用方 |

在 Core 里，一次模型请求连同它引出的工具调用算一轮（Turn）。每次工具调用都有一条对应的 `toolResult` 消息，下一轮模型就能看到它。上表是 `src/models.ts` 里安排好的顺序。换成真实模型，轮数会变，完整示例用 `finishTurn` 把一次运行限制在五轮以内。

同一轮也可以有多个工具调用。Core [默认允许同一批工具并行执行](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md#with-tool-calls)。这里把 `toolExecution` 设为 `"sequential"`，按模型列出的顺序逐个执行。要是模型把保存请求放在第一位呢？这就需要应用先检查手里有没有查询结果。

### 在哪里等用户点「同意」

打开 `src/review.ts`，先看 `createReview()` 怎么把两个工具交给同一个 Agent。它先用 `callerTool()` 创建查询工具 `search`，把最近一次成功查询的原文留在 `evidence` 里。`task` 负责读写当前任务的文件。接下来两段代码都在这个函数里面，为了看清审批过程，省去了部分错误处理。

```typescript [src/review.ts · 保存工具，简化版] wrap
const saveArgs = obj({ text: str({ minLength: 1, maxLength: 8192 }) });
let approved: string | undefined;

const save: AgentTool<typeof saveArgs> = {
  name: "save_report",
  label: "保存报告",
  description: "经用户确认后把审查结果写入 report.md。",
  parameters: saveArgs,
  async execute(_, { text }) {
    if (approved !== text) throw new Error("缺少对应的写入授权。");
    approved = undefined;
    task.save(text);
    status = "saved";
    return { content: [{ type: "text", text: "已保存。" }], details: {} };
  },
};
```

保存工具只收一个 `text` 参数。任务目录由后端指定，文件名固定为 `report.md`。即便模型想写入 `package.json`，这个工具也没有对应的参数。

那 `approved` 从哪儿来？Pi 在校验工具参数之后、执行 `execute()` 之前，会调用 [`beforeToolCall`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md#with-tool-calls)。可以在这里等用户看完报告。

```typescript [src/review.ts · 注册工具与审批，简化版] wrap
const agent = new Agent({
  initialState: { model, tools: [search, save] },
  streamFn,
  toolExecution: "sequential",
  async beforeToolCall({ toolCall, args }) {
    if (toolCall.name !== "save_report") return;
    if (!evidence || status !== "reviewed") {
      return { block: true, reason: "先查询，每次任务只申请一次保存。" };
    }

    const { text } = args as { text: string };
    task.record("pending", text);
    const ok = await options.approve({ path: "report.md", text }, controller.signal);
    if (!ok || controller.signal.aborted) {
      const outcome = controller.signal.aborted ? "aborted" : "declined";
      task.record(outcome, text);
      status = outcome;
      return { block: true, reason: "未获批准，只返回审查结论。" };
    }
    task.record("approved", text);
    approved = text;
  },
});
```

`options.approve` 是我们留给应用的回调。终端里它等一次键盘输入，网页里它可以等用户点按钮。返回 `block: true` 时，Pi 会跳过 `execute()`，把原因告诉模型。同意后，`execute()` 还要核对一次报告全文，写文件前就清掉这次授权。

有一行代码直接决定了拒绝后页面显示什么。`answer` 是模型最后的答复，`evidence` 是最近一次查询的结果。

```typescript [src/review.ts · 返回给页面的结果] wrap
return { answer: status === "declined" ? evidence : answer || evidence, status };
```

哪怕模型最后只回了一句「好的，不保存」，用户也能看到漏传时区的那行代码。

拒绝生成 `report.md` 后，`task.json` 仍然保留预览原文，`events.jsonl` 里也可能有回答。如果按钮写的是「丢弃并删除」，草稿和日志也要一起处理。

## 进程重启后，如何避免重复写入

换一个任务名，这次输入 `y`。等终端打印出报告路径后，再运行一次相同的命令。

```bash
npm start -- --task review-b
```

第二次运行没有再问你。程序打开 `.runs/review-b/`，核对报告和当时批准的内容，直接返回已有结果。这时就算改了 CSV 的代码，用 `review-b` 看到的还是原报告。想审查新版本，需要换个任务名。

![会话历史能找回当时说了什么。要知道文件是否写成，还得查任务状态和写入回执。](/figures/pi-harness/storage.webp)

`src/storage.ts` 里的 `recover()` 依据磁盘上的记录，区分了两种情况。

**批准了，还没写成文件。** 目录里可能有 `task.json`，其中记着草稿和上一次决定。只要报告和回执都不存在，程序就重新查、重新给人看。因为文件可能已经变了，上一次的批准不能用在新草稿上。

**文件写完了，没来得及记回执。** 目录里有 `report.md`，缺少 `receipt.json`。这时候先比对文件、批准原文和内容校验值。三者一致就补记回执。回执里写着文件名和内容的校验值，下一次可以用它核对文件。文件被人改过，或者回执还在、文件却丢了，程序会停下来，避免覆盖别人做的修改。

运行 `npm start -- --task review-c`，在预览时按 Ctrl+C，再用同一条命令启动。程序会重新查询并请你确认。这次恢复的是**报告的处理进度**。上个进程退出时正在生成的半句话，Pi 不会接着往下写。

示例假定同一时间只有一个进程处理同一个任务，用 Node.js 的 `wx` 标志防止覆盖同名文件。如果要调远程服务发布报告，最好在第一次提交时就带上固定的操作编号。请求超时后，先拿这个编号去查结果，再决定要不要重试。

## 把执行进度显示在页面上

接审批时，最容易把「申请写入」显示成「正在写入」。Pi 发出 `tool_execution_start` 时，连参数校验都还没做完。

我会让页面先显示「请求保存报告」，等 `approve` 收到报告正文时再显示「等待确认」。接下来，同一次调用的开始和结束可以用 `toolCallId` 对上。就算连续查了两次代码，也知道哪次先返回。

下面是 `agent.subscribe()` 收到的 Pi 原始事件。

| 收到的事件 | 这时能确定什么 |
| --- | --- |
| `message_update` 里的 `text_delta` | 有新的回答文字，可以追加到页面 |
| `message_end` | 一条消息结束了，可能来自用户、模型或工具 |
| `tool_execution_end` | 这次工具调用结束，可以读 `isError` 和结果 |
| `turn_end` | 这一轮结束，模型可能还要继续处理工具结果 |
| `agent_end` | 这次 Core 运行发出了最后一个事件 |

`src/review.ts` 转给页面的 `onEvent` 做了精简。文字放在 `event.delta`，工具结束时只传事件类型、工具名、调用编号和 `isError`。完整结论从 `result.answer` 取。

以刚才的 `review-a` 为例，保存工具结束时 `isError` 为 `true`，因为调用被拦住了。要是页面一遇到这个值就把整次审查标成失败，查出来的两行代码又看不到了。

复用同一个 Pi `Agent` 时，如果在 `agent.subscribe()` 里异步写数据库，记得把写入的 Promise 返回给 Pi。这样等到 `agent.prompt()` 或 `agent.waitForIdle()` 完成，最后一次写入也已结束。示例的 `onEvent` 只做同步转发。

### 查到一半，用户又补了一句话

「只看公开接口」和「查完再给一份迁移建议」，在聊天框里看着都是下一条消息。前一句应该赶在这次回答之前送到，后一句可以等检查结束再问。

![补充当前要求、排队追问和停止执行，各有不同的生效时机。](/figures/pi-harness/state.webp)

运行 `node src/queue.ts`。这个例子复用了最开始的只读 Agent，在查询开始时同时送入两条消息。

```typescript [src/queue.ts · 查询开始时] wrap
const user = (content: string) => ({
  role: "user" as const,
  content,
  timestamp: Date.now(),
});

agent.steer(user("只看公开接口。"));
agent.followUp(user("完成后再列迁移建议。"));
```

第二轮，模型会同时收到查询结果和 `steer` 补进来的条件。等它给出检查结论，Pi 才从 `followUp` 队列取出迁移建议的要求，开始第三轮。[两种队列的区别](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md#steering-and-follow-up)就体现在这里。离线版演示的是输入顺序，回复仍由脚本预设。

这也解释了前面 `first.ts` 里为什么要用 `findLast` 找最近的 `toolResult`。如果直接拿最后一条消息，读到的很可能是「只看公开接口」。

已经发出的请求不会因为 `steer` 自动重做。要取消还在等待的写入，可以拒绝这次审批。要停掉整项任务，应用调用 `review.abort()`，它会同时通知 Pi 的 `agent.abort()` 和正在等答复的审批窗口。已经写完的文件会保留。

## 昨天的审查，今天还能接着问吗

假如用户问「昨天为什么说 CSV 有问题」，应该找昨天的代码片段。要是问「现在修好了吗」，就得查今天的代码。

Core 把当前会话的消息放在内存里的 `agent.state.messages`。如果想让用户明天还能打开原对话，需要把消息保存下来，下次创建 Agent 时通过 `initialState.messages` 加载。示例里的 `events.jsonl` 只记了精简的执行过程，省掉了逐字输出和部分消息内容，不能靠它还原完整对话。

历史多了，下一轮也没必要全发。Core 提供了两个[处理消息的机会](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md#message-flow)。`transformContext` 可以挑出本轮相关的历史，补上项目规范。`convertToLlm` 再把消息转成模型能接收的格式，过滤掉只给页面看的记录。

裁剪历史时，最好把工具请求和返回值一起保留或移除。只取最后十条消息，很容易切掉发起查询的那一条，只剩下结果。至于「导出按用户设置的时区解释」这样的长期约定，可以直接放在项目规范里，供下次审查使用。

应用已经有自己的消息管理和输入队列时，可以考虑更底层的 [`agentLoop()`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md#low-level-api)。调用它时由你传入上下文、逐条处理事件。这个助手用 `Agent` 自带的消息和队列就够了。

## 把示例换成自己的查询服务

### Node.js 可以直接传一个函数

运行 `node embed.ts`。这一次，报告里应该只剩下 CSV 那行。工具名没变，审批过程也一样，变化在下面的 `lookup()`。

```typescript [embed.ts] wrap
import { resolve } from "node:path";
import { findCallers } from "./src/callers.ts";
import { createReview } from "./src/review.ts";

const review = createReview({
  dir: resolve(".runs", "read-only"),
  lookup() {
    const lines = findCallers().split("\n");
    const missing = lines.filter(line => line.includes("缺少 timeZone"));
    return missing.join("\n") || "没有发现漏传时区的调用。";
  },
  onEvent(event) {
    if (event.type === "tool_execution_start") console.log(event.toolName);
  },
  async approve({ path, text }) {
    console.log(path, text);
    return false;
  },
});

const result = await review.run();
console.log(result.answer);
console.log(result.status);
```

`createReview` 是示例在 `src/review.ts` 里封装的函数。它把同一个 Agent 和这一项任务的状态放在一起，返回 `run()` 和 `abort()` 两个方法。每个新任务创建一个实例。

有了自己的代码索引服务，就把 `lookup()` 换成调用索引的异步函数。它可以直接使用后端已经校验过的仓库和版本，返回带路径和行号的文本。**没查到问题时，返回一句「没有发现漏传」。查询服务超时时，抛出异常。** 示例把空文本视为失败，免得一次超时看上去像是检查通过。

`dir` 由后端为任务分配。把 `onEvent` 里的打印换成向页面推送进度，把 `approve` 里的 `return false` 换成等待用户决定。回复审批时，后端要核对操作者、任务编号和这一次申请的编号，免得旧页面上的「同意」落到新报告上。

完整工程默认离线运行。设置好前面提到的密钥后，执行 `npm start -- --task live-review --live`，就能让真实模型参与查询和起草报告。嵌入 Node.js 服务时，把 `live: true` 加进传给 `createReview` 的配置即可。

### 接入团队的审查规范和工具

如果团队有一套审查方法，比如每个结论都要附文件、行号和迁移建议，可以写进 [Skill](https://docs.earendil.com/pi/latest/skills) 的 `SKILL.md`。直接用 Core 时，宿主需要自己选出这份说明，放进给模型的上下文。只安装 Core 不会自动扫描技能目录。

如果代码索引服务已经通过 MCP（模型上下文协议）开放查询，可以用 [`pi-mcp`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md#mcp-and-codemode) 连接服务，把选中的操作包装成 `AgentTool`。

工具函数拥有运行它的进程的权限。示例只读两个指定文件、写一个固定路径，并没有系统级沙箱。需要执行陌生仓库里的脚本时，宿主还要隔离工作目录、凭据和网络。远程工具也要单独校验调用者权限。

### Python 后端怎么接

Python 项目可以保留现有的登录和权限逻辑，把刚才写的 Agent 放到一个本机 Node.js 进程中运行。示例里两边用 HTTP 通信。

![Python 发送任务和审批决定。Node.js 运行 Agent，返回进度和报告预览。](/figures/pi-harness/bridge.webp)

安装过 npm 依赖后，在工程根目录执行 `python3 client.py`。需要 Python 3.10 或更高版本，不用装第三方 Python 包。客户端会启动 Node.js 子进程，读取临时端口和访问令牌。看到预览时，输入 `y` 保存、`n` 拒绝，或者 `s` 停止。这个入口默认使用离线模型。

`client.py` 同时用到两条连接。第一条发出 `POST /reviews` 后一直开着，服务端每行发一条 JSON 消息。读到 `progress`，可以从 `msg["event"]` 里取出工具进度。读到 `approval`，程序就把报告打印出来，等用户选择。

此时第一条连接还在等执行结果，所以要用第二条连接把决定送回去。

```python [client.py · 处理审批] wrap
action = decision or ask()
if action == "stop":
    control(endpoint, path + "/stop")
else:
    control(endpoint, f"{path}/approvals/{msg['requestId']}/{action}")
```

`path` 是 `/reviews/任务编号`，`action` 可以是 `accept` 或 `decline`。第二条连接返回成功，说明服务收到了选择。至于文件有没有写进去，要看第一条连接随后发来的 `result`。

这些路径和消息名都定义在示例的 `src/server.ts`。服务一次只接一项任务，进度连接断开就请求停止。需要刷新网页后继续运行时，把任务交给独立的后台进程，页面按任务编号重新订阅进度。要是想从 Python 控制现成的 Pi 编程助手，可以直接用官方的 [`pi --mode rpc`](https://docs.earendil.com/pi/latest/rpc)。

## 回到那个「不保存」按钮

现在页面可以直接用 `result.answer` 展示审查结论，再根据 `result.status` 补一句文件的去向。

> CSV 导出缺少 `timeZone`，见 `fixtures/csv.ts` 第 4 行。PDF 导出已传入 `UTC`。
>
> 你选择了不保存，本次没有生成报告文件。

如果以后把「保存报告」改成「提交代码评审」，我会保留这两个返回值。用户关掉提交窗口，刚刚那份分析仍然值得读。
