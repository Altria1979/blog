---
title: Pi Harness 功能与架构
seoTitle: Pi Harness 的功能与架构，Agent Loop、会话树、扩展与 SDK 接入
description: Pi 能在同一段对话里保留几种实现方案。切换分支后，模型能看到哪些消息，代码又会发生什么变化？从终端里的会话树讲到工具调度、Skill、MCP 和子智能体，再用 Node.js 和 Python 接入 Pi。
date: 2026-12-26
category: 技术
tags: [Pi, Agent, TypeScript, Node.js, Python, MCP]
cover: /images/posts/pi-harness/cover-b4bb733d.webp
coverFilter: brightness(0.8) saturate(1.05)
type: tech
---

[Pi](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/README.md) 是一个在终端里使用的编程助手。进入项目目录，选好模型，就可以让它读代码、修改文件、运行测试。想把这些能力放进自己的编辑器或开发平台，也可以直接调用 Pi 的会话接口。

Pi 有一个挺适合讨论技术方案的命令，叫 `/tree`。

比如一个导出接口准备加上时区参数。刚查完调用方，我想看看「客户端每次都传时区」要改多少代码，也想看看「服务端从用户设置里取时区」会影响哪些人。两个方案都要用到刚才的查询结果，又各有一串问题要追问。

在 Pi 里，可以先聊完第一个方案，再用 `/tree` 回到查完调用方的那条消息，接着聊第二个。两段讨论共用前面的调查结果，往后的对话各走一条分支。随时可以切回去，看看当初为什么放弃了某个方案。

这里面有个很容易忽略的细节。**切换会话分支，模型看到的对话变了，磁盘上的代码却还在原地。** 要弄清楚两者的关系，得看看 Pi 怎么管理会话，又怎么让模型操作文件。

## Pi Harness 能做什么

模型可以提出「打开这个文件」。究竟用哪个工具打开、读到的内容怎么交还给模型、下次对话能不能找到这条记录，都由模型外面的程序负责。这套让模型能够连续工作的运行环境，通常叫作 **Agent Harness**。本文用的是 [Pi 1.12.0](https://github.com/earendil-works/pi/releases/tag/v1.12.0)。

| 想做的事 | Pi 提供的功能 |
| --- | --- |
| 在项目里查代码、改文件、跑测试 | 终端对话、文件工具和 Shell 命令 |
| 讨论几种方案，第二天接着做 | 会话保存、分支切换、历史恢复和上下文压缩 |
| 工作到一半，临时改一下要求 | 补充指令、排队追问和中止执行 |
| 让团队沿用同一套审查方法 | 项目指令、提示词模板和按需加载的 Skill |
| 接入内部服务，控制某个工具何时执行 | MCP 工具、TypeScript 扩展和工具调用事件 |
| 给自己的应用加一个编程助手 | 命令行输出、双向 RPC 和 TypeScript SDK |

### 在终端里试一下

已经装好 Node.js 22.19 或更高版本的话，可以用 npm [安装 Pi](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/quickstart.md)。下面的命令在你想查看的项目目录里执行。

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.12.0
pi --no-extensions --tools read,grep,find,ls
```

第一次打开 Pi，可以用 `/login` 登录支持的模型服务，或事先配置服务商的 API 密钥。用 `/model` 选一个支持工具调用的模型，然后问它一个在自己项目里容易核对的问题。

> 这个项目怎么单独运行一个测试文件？找出测试脚本和对应的配置，给我一条可以直接执行的命令，并注明依据。

这次启动只给了模型四个工具。`ls` 列目录，`find` 按文件名查找，`grep` 搜索文件内容，`read` 打开文件。它能找出测试命令，没法用这四个工具运行测试。

平时直接输入 `pi`，默认启用的是 `read`、`bash`、`edit` 和 `write`。其中 `bash` 能运行任意终端命令，所以只去掉 `edit` 和 `write` 仍然可以改文件。前面的命令还用 `--no-extensions` 关掉了自动加载的扩展，包括内置的 MCP 支持。[工具清单](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/cli.md#tools)控制模型能调用哪些操作，进程能访问哪些目录和凭据，仍取决于操作系统权限。

## 系统架构

把终端换成网页，Pi 的哪些部分可以沿用？这取决于应用想接手多少工作。图里有两条接入路径，右边是现成的编程助手，左边是自己定义工具和会话规则的应用。

![Pi 编程助手和自研应用可以共用 pi-agent-core 的执行循环，通过 pi-ai 访问模型。](/figures/pi-harness/architecture.webp)

### pi-coding-agent 管理一次编程会话

终端里打开的是 [`pi-coding-agent`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/how-pi-works.md)。它提供文件工具、项目配置、会话历史和扩展机制。命令行、RPC 和 SDK 都能使用这一层。

这里有两个名字很像的对象。**AgentSession** 管理正在进行的对话。它知道当前选的模型、能用的工具、还有哪些消息在排队，以及什么时候需要压缩上下文。**SessionManager** 管理会话记录组成的树，知道当前停在哪个节点，能沿着父节点找回这条分支的历史。

所以，给网页加一个「切换方案」的按钮，后端需要切换 Pi 正在使用的会话分支。只在前端隐藏几条聊天记录，模型下次拿到的历史仍然是原来那一份。

### pi-agent-core 调度模型和工具

[`pi-agent-core`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md) 负责执行循环。模型请求搜索代码时，Core 按工具名找到对应的函数，检查参数，安排执行，把结果写回消息列表。应用可以订阅这个过程，显示正在调用的工具、返回结果和逐步生成的回答。

Core 自己并不知道 `grep` 应该搜哪个项目。右边的 Pi 编程助手为它准备好了工具和工作目录。左边的应用也可以只给它一个查询函数，让它通过已有的代码索引服务查找调用方。直接使用 Core 时，想保留哪些消息、怎样恢复会话，就由应用负责了。

### pi-ai 对接模型服务

[`pi-ai`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/README.md) 把消息和工具定义转换成模型服务接受的请求，再把各家返回的文字片段、工具调用和结束原因整理成统一的格式。

比如在 `/model` 里换了一家模型服务，前面查到的调用点仍在这条会话里。新模型能读多少历史、能否继续调用工具，还要看它的上下文窗口和工具调用能力。至于查代码用的是本地文件还是远程索引，取决于上层注册了哪个工具。

**这三层可以在同一个 Node.js 进程里运行。** 用 SDK 时，Pi 和你的应用共享一个进程。用 RPC 时，应用另外启动一个 Pi 子进程，通过它的标准输入和标准输出交换消息。两种方式都能使用完整的编程会话。

## Agent Loop 如何完成一次查询

回到导出接口。假设项目里有两处调用，一处导出 CSV，一处导出 PDF。现在问 Pi「哪些地方调用了 `POST /v1/exports`，谁还没传 `timeZone`？」

![模型提出查询，Pi 执行搜索并把结果交回模型。模型据此作答，也可以继续查找。](/figures/pi-harness/loop.webp)

如果两处请求参数都直接写在调用位置上，Pi 跑两轮就有可能回答这个问题。

| 轮次 | 模型拿到的内容 | 接下来发生的事 |
| --- | --- | --- |
| 第一轮 | 用户的问题、项目说明和可用工具 | 模型请求用 `grep` 搜索接口路径，Pi 执行搜索，把两行匹配结果记入会话 |
| 第二轮 | 原来的问题、刚才的工具请求和搜索结果 | 模型比较两个请求体，指出 CSV 少传了时区，PDF 显式传了 `UTC` |

如果搜出来的只有 `post(url, options)`，光看这一行就下结论，很容易误判。模型可以再用 `read` 打开构造 `options` 的函数，看看时区是不是在那里补上的。**一次提问可以触发多轮模型请求，每一轮都能用到前面的工具结果。** 这段循环就是 Agent Loop。

同一条模型回复里也可能带着多个工具请求。比如两个调用点分别在不同的文件里，Pi 默认可以并行读取。若第二次查询要用第一次查出来的函数名，就得等结果回来，再发起下一轮请求。

### 任务跑到一半，怎么补充要求

![补充当前要求、排队追问和停止执行，分别对应三种不同的操作。](/figures/pi-harness/state.webp)

Pi 正在查调用方时，输入框里可以再发一条消息。在[终端默认快捷键](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/usage.md)下，按哪个键决定了这条消息什么时候生效。

- **Enter** 发送补充指令（steer）。比如「只看对外发布的客户端」。当前一轮的工具调用结束后，模型会带着这个条件继续工作。
- **Alt + Enter** 发送后续问题（follow-up）。比如「查完以后，再给我一份迁移建议」。Pi 会先处理手上的工作，再开始下一项。
- **Esc** 请求停止当前任务。如果文件已经写进磁盘，停止操作不会撤销这次写入。

做自己的聊天界面时，我会把前两个操作分别叫作「补充要求」和「排队发送」。否则用户发出一句「先别改代码」，很难知道它会不会排在整项修改之后。

## 会话树与上下文压缩

Pi 默认把会话按工作目录保存在 `~/.pi/agent/sessions/` 下。一个会话对应一份 JSONL 文件，每行是一条 JSON 记录。记录有自己的编号，也记着父节点的编号。沿着父节点往回走，就能找到这条分支从哪里开始。

以开头那两个时区方案为例，省略中间的工具调用，会话大致长这样。

```text
查找导出接口的调用方
└─ CSV 缺少时区，PDF 传了 UTC
   ├─ 方案 A：让客户端传时区
   │  └─ 旧版客户端要怎么兼容？
   └─ 方案 B：从用户设置里取时区
      └─ 定时导出时用谁的设置？
```

### 回到上一条回答，还是另开一条会话

在 `/tree` 里选中「CSV 缺少时区，PDF 传了 UTC」这条回答，就能从这里继续问方案 B。选中一条自己的提问，Pi 会把原文放回输入框，改完再发也能长出一条新分支。

继续追问方案 B 时，两条分支共有的查询结果还在。方案 A 后面的完整讨论不会一起发给模型。如果离开分支时选择生成摘要，Pi 可以把那段工作的要点带到新分支。

| 操作 | 结果 |
| --- | --- |
| `/tree` | 在同一份会话记录内切换分支 |
| `/fork` | 从较早的一条用户消息分出一份新会话 |
| `/clone` | 把当前分支复制到新会话，保留目前讨论到的位置 |
| `pi --continue` | 在终端重新打开当前目录最近的会话 |
| `pi --resume` | 从已保存的会话里选择一条继续 |

如果方案 A 已经改过 `csv.ts`，切到方案 B 再读这个文件，读到的依然是改过的内容。两条分支只讨论设计时，`/tree` 就够了。两套代码都想实际跑一遍，可以用 Git worktree 分出两个工作目录，分别在里面启动 Pi。

### 历史都在，模型每次能读到多少

[会话文件](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/sessions.md)保存着完整的讨论过程。模型每次收到的上下文则有长度限制，里面除了当前分支的对话，还要放系统指令、项目约定、工具说明和工具返回的内容。

接近上限时，Pi 会自动[压缩上下文](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/compaction.md)，把较早的内容整理成摘要，留出空间保留最近的消息。也可以手动指定摘要的重点。

```text
/compact 保留两个调用点的文件名、时区参数和旧客户端的兼容要求
```

压缩后，原始记录仍在会话树里。要追究「昨天为什么说 CSV 少传了时区」，可以回头看当时的搜索结果。要确认「今天的版本修好了吗」，就应该让 Pi 重新查一次文件。

## Skill、扩展和 MCP 各管什么

假设团队希望每次改接口之前，都能拿到一份兼容性分析。报告要列出调用位置、漏传的参数和受影响的客户端。调用方分散在多个仓库里，团队已经有一个跨仓库搜索服务。最后，写入报告前还想让开发者确认一次。

这三个需求在 Pi 里有三个不同的落点。

### 用 Skill 约定审查方法

如果项目里有一条始终适用的约定，比如「所有导出时间都按用户选择的时区解释」，可以写进项目的 `AGENTS.md`。兼容性审查的详细步骤只有改接口时才用得上，适合单独写成 [Skill](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/skills.md)。

在项目里新建 `.pi/skills/api-review/SKILL.md`。

```markdown [SKILL.md] wrap
---
name: api-review
description: 接口新增必填参数时，检查现有调用方的兼容性。
---

1. 找到接口定义和所有能查到的调用位置。
2. 追踪请求参数的来源，检查公共请求函数是否补了默认值。
3. 按「已传入、确认缺失、还需核实」分组，附上文件名和行号。
4. 只给出审查结论，等用户决定是否修改。
```

在信任该项目并加载项目资源后，输入 `/reload`，再发送 `/skill:api-review 检查 POST /v1/exports 新增的 timeZone 参数`。

Pi 平时只把可用技能的名称、说明和路径告诉模型，等用到某个技能时再读完整内容。也可以像上面这样直接点名使用。团队以后调整审查标准，改这份文件就行。

### 用 MCP 查其他仓库

Skill 里写着「查找所有调用方」，但当前目录里可能只有服务端代码。要查另一个仓库里的客户端，还得有能访问那个仓库的工具。

[MCP（模型上下文协议）](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/mcp.md)让 Pi 可以调用外部服务提供的工具。这个版本的 Pi 命令行自带 MCP 扩展，支持启动本地进程，也能连接远程 HTTP 服务。如果团队的代码索引已经提供了 MCP 接口，把下面的示例地址换成服务地址，在项目目录运行这条命令。

```bash
pi mcp add -l code-search --url https://example.com/mcp
```

`-l` 把配置写入当前项目的 `.pi/mcp.json`。重新启动 `pi`，信任项目后用 `/mcp` 查看连接状态。这次要去掉前面的 `--no-extensions`，否则内置的 MCP 扩展也会被关掉。

假如代码索引服务提供了几十个查询工具，Pi 可以用不同的方式把它们交给模型。

| 方式 | 模型怎么调用 |
| --- | --- |
| `direct` | 直接看到工具名称和参数。适合经常用的少数几个查询 |
| `deferred` | 先用 `tool_search` 搜出匹配的工具，下一次请求再拿到它的定义 |
| `codemode` | 模型写一小段程序调用工具，可以先合并查询结果，再把摘要交回模型。这是这个版本的默认方式 |

能搜哪些仓库，最终要由索引服务根据调用者身份判断。即使把 Skill 里的「所有调用方」改成「所有项目」，服务也只应该返回这个人有权查看的内容。

### 用扩展控制写入

Skill 最后一条写了「等用户决定」。如果产品要求每次写文件都必须得到确认，可以在工具执行前用代码拦住它。

Pi 的[扩展](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/extensions.md#tool_call)是加载到 Pi 进程里的 TypeScript 模块。下面这个扩展只处理内置的 `write` 和 `edit`。把它保存为项目里的 `confirm.ts`。

```typescript [confirm.ts] wrap
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function confirmChanges(pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return;

    const path = String(event.input.path);
    const ok = ctx.hasUI && await ctx.ui.confirm("允许修改文件？", path);
    if (!ok) return { block: true, reason: "用户未授权本次修改。" };
  });
}
```

```bash
pi --no-extensions -e ./confirm.ts --tools read,grep,find,ls,edit,write
```

这里用 `-e` 显式加载一个扩展，同时关闭其他自动加载的扩展。试着在新会话里说「找出项目的测试命令，写到 report.md」。Pi 请求写文件时，终端就会显示目标路径。拒绝后，这次写入会被拦下，模型也能收到原因。

这个弹窗只让人确认路径。要确认报告内容，还得把正文或差异展示出来。命令里也特意没给 `bash`，否则模型仍有机会通过 Shell 写文件。扩展本身拥有 Pi 进程的权限，加载别人提供的扩展前需要了解它会执行什么代码。

## Pi 怎么让多个智能体协作

会话树适合一个人来回推敲方案。如果想让两个助手同时工作，一个查客户端，一个查服务端，就得给它们各自的执行循环。

Pi 1.12.0 把这部分留给了扩展。官方提供了一个可安装的 [Subagent 示例](https://github.com/earendil-works/pi/tree/v1.12.0/packages/coding-agent/examples/extensions/subagent)。安装后，主智能体多了一个叫 `subagent` 的工具。每次委派任务，扩展会启动独立的 Pi 子进程。每个子智能体有自己的指令、工具清单和上下文。

例如，主智能体需要评估「能不能把时区改成必填」，可以把调查和复核分开。

| 分工 | 可以使用的材料 | 交回的结果 |
| --- | --- | --- |
| 客户端调查 | 各版本的调用代码 | 哪些客户端没传时区，哪些会自动补齐 |
| 服务端调查 | 接口定义和默认值逻辑 | 时区缺失时，当前版本会怎样处理 |
| 兼容性复核 | 前两份调查结果 | 哪些版本会受影响，还需要哪些数据才能决定兼容期限 |

前两项可以并行。复核需要两份结果，可以等主智能体收齐后再委派，也可以把有先后关系的步骤串起来。每个子进程各自处理工具输出，主智能体根据它们交回的结论和证据汇总。官方示例用 `--no-session` 启动子进程，退出后不会为每位专家单独保留一份可恢复的会话。

独立进程可以分开模型上下文，两个进程照样可能操作同一个目录。调查阶段给它们查找和读取工具就够了。如果要同时改代码，还得给它们分开工作目录，约定最后由谁合并和运行测试。

## 在自己的项目里接入 Pi

如果已经有一个应用，先看它需要跟 Pi 交互到什么程度。

| 应用需要什么 | 接入方式 |
| --- | --- |
| 脚本跑一次，只取最终回答 | `pi -p "问题"` |
| 按时间顺序拿到文本、工具调用和结果 | `pi --mode json "问题"`，从标准输出逐行读取事件 |
| 在进程内保留会话，收到下一条消息再继续 | Node.js 使用 `pi-coding-agent` 的 SDK |
| 从 Python 等其他语言发出问题、追加指令、处理确认 | `pi --mode rpc`，和一个长期运行的子进程双向通信 |
| 应用已经有会话系统，只想复用执行循环 | 直接使用 `pi-agent-core`，自行提供工具和消息历史 |

### Node.js 直接创建会话

在已有的 Node.js 项目里安装 `npm install --ignore-scripts @earendil-works/pi-coding-agent@1.12.0`。把下面的代码保存为 `review.mjs`，用已配置好模型的账号，在要查看的项目目录运行 `node review.mjs`。

```javascript [review.mjs] wrap
import { createAgentSession, SessionManager } from "@earendil-works/pi-coding-agent";

const { session } = await createAgentSession({
  cwd: process.cwd(),
  tools: ["read", "grep", "find", "ls"],
  sessionManager: SessionManager.inMemory(),
});

try {
  session.subscribe(event => {
    if (event.type === "tool_execution_start") {
      console.error("调用工具", event.toolName);
    }
  });
  await session.prompt("这个项目怎么单独运行一个测试文件？请给出依据。");
  console.log(session.getLastAssistantText());
} finally {
  session.dispose();
}
```

想接着问「配置里有没有排除某些测试目录」，在 `dispose()` 之前再调用一次同一个 `session.prompt()` 就行。示例用了内存会话，进程退出后历史随之消失。要跨进程继续，使用持久化的 [SessionManager](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/sdk.md#sessionmanager-api)，并在应用里记下用户、项目和 Pi 会话的对应关系。

从命令行迁到 SDK 时，容易遇到「明明配过 MCP，为什么工具不见了」。命令行自动装配的 MCP、`codemode` 和 `tool_search` 扩展，SDK 默认不会装配。需要在资源加载器里显式加入相应的扩展，并调用 `session.bindExtensions()` 让 MCP 服务在会话启动时连接。[官方 SDK 示例](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/examples/sdk/14-codemode-mcp.ts)给出了完整配置。

### Python 通过 RPC 控制 Pi

Python 后端可以直接启动 `pi --mode rpc`。这里的 RPC 指的是[通过标准输入输出发送命令和接收事件](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc.md)。两边都按行读写 JSON，省去了单独部署一层 HTTP 服务的工作。

下面的命令向 Pi 提交一个问题。`id` 是客户端给这条命令起的编号。

```json
{"type":"prompt","id":"q1","message":"这个项目怎么单独运行一个测试文件？请给出依据。"}
```

Pi 会返回一条带有相同 `id` 的 `response`。其中 `success: true` 表示命令已被接受。接下来，工具和回答还会陆续产生事件。对一个正在显示进度的页面，这几种[事件](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/json.md)尤其有用。

| 收到的事件 | 这个时候页面该做什么 |
| --- | --- |
| `message_update` 里的 `text_delta` | 追加一段回答文字 |
| `tool_execution_start` | 显示请求调用的工具。此时还可能被扩展拦截 |
| `tool_execution_end` | 按 `toolCallId` 找到对应的操作，显示结果或错误 |
| `turn_end` | 一轮模型响应及其工具调用结束，接下来可能继续请求模型 |
| `agent_end` | 底层执行循环结束，会话还可能自动重试或处理排队的消息 |
| `agent_settled` | 这次会话运行不再自动继续。结合 `aborted` 和最后一条助手消息的结束原因判断结果 |

::folding{title="展开 Python 示例，发出一个问题并读取回答"}
安装好前面的 Pi CLI 并配置模型后，将代码保存为 `review.py`，在项目目录里运行 `python3 review.py`。示例只处理一个问题，禁用了扩展和会话落盘。

```python [review.py] wrap
import json
import subprocess

command = [
    "pi", "--mode", "rpc", "--no-session", "--no-extensions",
    "--tools", "read,grep,find,ls",
]
request = {
    "type": "prompt", "id": "q1",
    "message": "这个项目怎么单独运行一个测试文件？请给出依据。",
}

with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as pi:
    pi.stdin.write(json.dumps(request).encode() + b"\n")
    pi.stdin.flush()
    last = settled = None
    for line in pi.stdout:
        event = json.loads(line)
        kind = event["type"]
        if kind == "response" and event.get("id") == request["id"] and not event["success"]:
            raise RuntimeError(event["error"])
        elif kind == "message_end" and event["message"]["role"] == "assistant":
            last = event["message"]
        elif kind == "agent_settled":
            settled = event
            pi.stdin.close()

    if pi.wait() or not settled or settled["aborted"]:
        raise RuntimeError("Pi 已中断或异常退出")
    if not last or last["stopReason"] != "stop":
        raise RuntimeError("未获得完整回答")
    print("".join(p["text"] for p in last["content"] if p["type"] == "text"))
```
::

示例只问一次，收到 `agent_settled` 后就关闭标准输入，读完剩下的输出再等子进程退出。聊天应用则可以保持连接，沿用同一条会话继续提问。普通会话事件通常没有命令编号，后端要记住这条连接对应谁的会话。

如果需要写入确认，启动时要加上 `-e ./confirm.ts`，把 `edit,write` 加入工具清单，同时处理[扩展发来的交互请求](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc-extension-ui.md)。收到 `extension_ui_request` 里的 `confirm` 时，客户端要把问题展示给用户，再用**这条确认请求自己的编号**回复 `extension_ui_response`。只读输出、不写回选择，Pi 就会一直等。

## 什么时候需要直接用 pi-agent-core

如果只想把 Pi 放进网页，前面的 SDK 和 RPC 已经能保留它的会话树、工具和上下文压缩。另一种情况是，产品早就有自己的会话和审批系统，开发者只想让模型调用两个业务函数。这里才需要回到架构图左边那条路。

[下载 Node.js 和 Python 示例工程](/examples/pi-harness/pi-harness.zip)。解压后进入 `pi-harness` 目录，准备 Node.js 24.3 或更高版本和 npm。示例默认用预设回复模拟模型，文件查询和写入由本地工具实际执行，不需要 API 密钥。

```bash
npm ci --ignore-scripts
node src/first.ts
npm start -- --task review-a
```

第一条命令安装依赖。第二条只让 Core 调用 `find_callers`，检查随包附带的两份文件。`csv.ts` 第 4 行缺少 `timeZone`，`pdf.ts` 第 4 行传了 `UTC`。第三条多注册了一个 `save_report` 工具，终端会先展示即将写入的报告。

![示例应用在保存前展示报告全文。用户拒绝写入，仍然可以查看查询结果。](/figures/pi-harness/approval.webp)

在终端输入 `n`，查询结果依然可读，`report.md` 不会生成。这里用的是 Core 的 `beforeToolCall` 回调。示例在回调里等待决定，用户拒绝就阻止工具执行，另外保留查询结果供页面展示。草稿和操作记录仍可能保存在本地。

### 会话恢复和任务恢复

如果输入 `y` 保存报告，然后关掉程序，再用同一个任务编号运行，程序怎么知道上一次有没有写成功？

![会话历史保存讨论过程。示例应用另外保存任务状态和写入回执，用来核对文件。](/figures/pi-harness/storage.webp)

重新打开 Pi 会话能找回模型当时说了什么。要知道文件现在还在不在、内容有没有变，示例会去 `.runs/review-a/`，把实际的 `report.md` 和批准过的正文、写入回执逐一核对。如果报告和批准内容一致，只是没来得及写回执，程序可以补记这张回执。如果文件已被修改，程序会停下来。

这套核对逻辑写在示例的 `src/storage.ts` 里。以后把「保存报告」换成「提交代码评审」，相应的做法就是保存评审编号，重试之前先查一下评审系统。

### Python 怎么接这两个自定义工具

运行 `python3 client.py`，需要 Python 3.10 或更高版本。它会启动示例中的 Node.js 服务，通过本机 HTTP 连接接收工具进度和报告预览，再把用户的决定发回去。

![示例项目的 Python 客户端通过 HTTP 联系 Node.js 服务。Node.js 进程运行 Core 和两个自定义工具。](/figures/pi-harness/bridge.webp)

这里之所以多了一个 Node.js 服务，是因为 `find_callers`、`save_report` 和写入回执都实现在这个应用里。前面用 Python 直接控制 Pi 的例子，启动的是官方编程助手，两种入口各自对应架构图里的一条路径。

回头看开头的时区问题。想比较两种实现，留在同一棵会话树里讨论最方便。想分别修改代码、运行测试，就得把两份工作目录分开。最后决定采用哪一种，提交了哪份代码，还得看版本库里的记录。**Pi 记住了方案是怎么讨论出来的，Git 记住了项目最后改成什么样。**
