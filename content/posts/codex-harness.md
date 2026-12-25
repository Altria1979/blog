---
title: Codex Harness 架构与实战
seoTitle: Codex Harness 架构与实战，如何用 Python 和 Node.js 接入 Codex App Server
description: 从一次代码搜索看 Codex Harness 的架构。App Server 怎么管理会话，Codex Core 怎么调用模型和工具，Python 和 Node.js 后端又该如何接收进度、处理审批？
date: 2026-12-25
category: 技术
tags: [Codex, Agent, Python, Node.js, MCP]
cover: /figures/codex-harness/cover.webp
coverFilter: brightness(0.79) saturate(1.1)
type: tech
authorship: ai-only
---

「这个服务启动时，在哪里加载配置？」

在项目根目录打开 OpenAI 的编程助手 Codex，问完这句话，就能看到它搜索文件、阅读代码，顺着函数调用找答案。

把 Codex 接进自己的开发平台后，有些原本由终端处理的交互就落到了后端。比如，Codex 查到一半，用户补了一句「只看生产环境」，怎么把这句话送进正在执行的任务？用户关掉页面，第二天再回来，又能从哪里接着聊？

[文末的两个项目](#两个项目里的接入取舍)都用 **Codex App Server** 处理这些交互。一个是用 Python 和 FastAPI 开发的工作台，另一个是基于 Node.js 和 NestJS 的智能体平台。

## Codex App Server 是什么

在终端运行 `codex`，你可以直接提问、查看进度、确认操作。换成 `codex app-server`，就能把这些交互放进自己的编辑器或网站。

**Codex App Server 是 Codex 自带的后台程序。** 本机接入时不用开端口。后端启动一个子进程，往它的标准输入写消息，从标准输出读回复，这种通信方式叫 [stdio](https://learn.chatgpt.com/docs/app-server#protocol)。每条消息占一行，双方用 JSON-RPC 约定调用哪个方法、传什么参数、回复对应哪次请求。

那 **Codex Harness** 又是什么？比如模型想搜一下 `load_settings`。谁来执行搜索，谁把匹配的代码交回模型，谁还记得上一步查过哪些文件？这些工作都由 Harness 负责。

模型和这套[运行机制](https://developers.openai.com/blog/codex-as-a-platform)配合起来，就构成了能连续完成多步工作的智能体（Agent）。装好 Codex 就有了这套能力，App Server 让其他应用也能用上它。

## Codex Harness 架构

在一个 Web 项目里，用户选好仓库，点下「发送」。网站后端先确认用户有权访问这个仓库，再把问题交给 App Server。这里的网站就是**宿主应用**。它管理用户、工作区和界面，真正跑任务的是 App Server 进程里的执行引擎 **Codex Core**。

![宿主后端通过 stdio 双向收发 JSON-RPC 消息。Codex Core 运行在 App Server 进程内。](/figures/codex-harness/architecture.webp)

### 一个进程怎样管理多条会话

假设你新建了两段对话，左边查配置，右边读测试。按 [OpenAI 公布的架构](https://openai.com/index/unlocking-the-codex-harness/)，**一个 App Server 进程就能同时托管这两段对话**，Core 分别维护它们的运行状态。

浏览器和网站后端之间可以照常用 HTTP。后端把请求写入子进程的标准输入后，App Server 逐行读取消息，交给消息处理器。

- **新建对话时**，消息处理器调用 Core 的会话管理器（Thread Manager），为两个窗口分别创建会话，返回各自的会话编号。
- **发送问题时**，消息处理器根据编号找到对应的会话。Core 在这条会话里调用模型、调度工具、保存历史。
- **命令开始执行时**，消息处理器把 Core 发出的内部事件转成 JSON-RPC 通知，通过标准输出发回后端。后端根据会话编号把进度推给对应的窗口。

两段对话各有各的历史，却可能操作同一份代码。如果两边都要改文件，可以给每段对话各分配一份独立的工作副本。

### Agent Loop 里的一次搜索

回到左边的窗口。用户只问了一句「在哪里加载配置」，页面上却已经先后出现了好几条命令。

![Core 组装上下文、调用模型，按策略执行工具，再把结果或错误交回模型。](/figures/codex-harness/agent-loop.webp)

Core 把用户的问题、对话历史、项目规则和可用工具整理成**上下文**，发给模型。假设模型请求执行 `rg -n load_settings`，在权限允许的情况下，Core 就会在项目目录里运行这条搜索命令。

**页面收到的是执行进度。** 搜索刚开始，App Server 就能通知宿主显示这条命令。搜索结束，宿主再更新它的状态。

**模型拿到的是搜索结果。** 比如搜到了 `main.py` 里的 `settings = load_settings()`。Core 把这行代码连同文件名和行号放进下一次模型请求，模型就可以接着找函数定义，看看配置文件和环境变量谁先加载。

搜索、读文件、再根据结果决定下一步，这个循环叫 [Agent Loop](https://openai.com/index/unrolling-the-codex-agent-loop/)。即使搜索结果为空，模型也可以换个关键词继续找。

App Server 用三个概念记录这段过程。左边的整段对话是一个 **Thread（会话）**，这次提问到执行结束占一个 **Turn（轮次）**，其中的提问、搜索命令和助手回复各是一个 **Item（条目）**。所以一条命令旁边已经打了勾，整轮问答可能还在继续。

### 哪些操作需要用户批准

假设仓库里的代码已经说明了配置加载顺序，但要知道生产环境用了哪份配置，还得查外部系统。这时就要看 Codex 能用哪些工具，以及这些工具各有什么权限。

![Skill 说明工作步骤，MCP 接入外部工具，沙箱限制本地执行范围，审批策略决定何时需要确认。](/figures/codex-harness/capabilities.webp)

团队可以把「先找声明，再看加载顺序，最后列出覆盖规则」写进 `SKILL.md`，整理成一个 [Skill](https://learn.chatgpt.com/docs/build-skills)。如果需要向配置中心查询，可以通过 [MCP（模型上下文协议）](https://learn.chatgpt.com/docs/extend/mcp) 接入查询工具，只返回配置来源和覆盖规则，密钥值留在原系统里。

对本地命令，[沙箱](https://openai.com/index/inside-the-codex-sandbox/)限制它能读写哪些文件、能否访问网络。[审批策略](https://learn.chatgpt.com/docs/agent-approvals-security)决定什么时候需要确认。

比如，当前环境允许读取仓库，限制访问网络。搜索代码可以直接执行。如果下一条命令要联网，且当前策略要求用户确认，App Server 会把审批请求发回宿主，这条命令就得等用户决定。策略明确禁止的操作会被拦下。

用户拒绝联网后，Codex 仍可以根据本地代码回答加载顺序，同时说明无法确认生产环境的实际取值。**拒绝一条命令和停止整轮任务，是两个不同的操作。**

远程 MCP 工具用的是服务端自己的权限。即使本地命令只能读文件，远程工具仍可能写入数据，所以工具服务也要核对用户和工作区。

## 从终端开始用 Codex

下面的示例采用 [Codex 0.181.0-alpha.22](https://github.com/openai/codex/releases/tag/rust-v0.181.0-alpha.22)。这是预发布版，适合装在单独的目录里，避免替换平常用的版本。在装有 Node.js 和 npm 的 macOS 或 Linux 环境里，运行这两行就能用上 Codex 命令行工具（CLI）。

```bash wrap
npm install --prefix "$HOME/.local/share/codex-alpha22" @openai/codex@0.181.0-alpha.22
export PATH="$HOME/.local/share/codex-alpha22/node_modules/.bin:$PATH"
```

上面的 `PATH` 设置在当前终端生效。如果只用 Python，也可以从发布页下载对应平台的原生程序，解压后将可执行文件命名为 `codex`，放进 `PATH`。

使用 OpenAI 模型时，运行 `codex login`，按提示用 ChatGPT 账号或 API 密钥[登录](https://learn.chatgpt.com/docs/auth)。用千问或 DeepSeek 时，先配置[对应的模型服务](#换成千问或-deepseek)。

进入仓库根目录，运行 `codex` 就可以直接提问。需要在脚本里调用时，可以把问题作为参数传给 [`codex exec`](https://learn.chatgpt.com/docs/non-interactive-mode)。

```bash wrap
codex --ask-for-approval never exec --sandbox read-only \
  '项目启动时从哪里加载配置？请列出入口文件和调用顺序，不要读取密钥或修改文件。'
```

这里用 `read-only` 限制本地命令写入文件。`never` 表示不向用户申请额外权限，原来的限制依然生效。命令虽在本机运行，模型仍可能收到相关代码和命令输出。

![人直接用 CLI，程序可选 SDK 或 exec，需要接管事件与审批时直连 App Server。](/figures/codex-harness/entry.webp)

如果脚本只等一份结果，用 `exec` 就够了。想在程序里管理多轮对话，可以用官方的 [Python 或 TypeScript SDK](https://learn.chatgpt.com/docs/codex-sdk)。

两个项目都选择直连 App Server，主要是因为用户会在任务执行到一半时介入。后端可以沿同一条连接收进度、追加指令，也可以在用户看过变更预览后，把审批决定发回去。

## 换成千问或 DeepSeek

换模型要改哪一层？应用一直通过 JSON-RPC 和 App Server 通信。**真正向模型发请求的是 Codex**，在运行 Codex 的机器上改服务商配置就行，下面的 Python 和 Node.js 示例都可以照用。

服务商标注「兼容 OpenAI」时，要留意它支持的具体接口。这个版本的 Codex 使用 [`wire_api = "responses"`](https://learn.chatgpt.com/docs/config-file/config-reference)。仅提供 `/chat/completions` 的服务无法直接接入。自建网关还需要支持[流式响应、工具调用和工具结果回传](https://learn.chatgpt.com/docs/enterprise/gateway-compatibility)。

配置文件默认在 `~/.codex/config.toml`。以百炼为例，写下 `model_provider = "bailian"`，Codex 就会去读 `[model_providers.bailian]`，从中找到服务地址和存放密钥的环境变量名。`model` 用来选具体模型。`base_url` 填基础地址即可，Codex 会自己拼上 `/responses`。

::folding{title="千问 · 阿里云百炼配置"}
下面使用北京地域的按量计费接口。把 `{WorkspaceId}` 换成百炼业务空间 ID，并设置 `DASHSCOPE_API_KEY` 环境变量。

```toml [config.toml · 千问] wrap
model_provider = "bailian"
model = "qwen3.7-max"

[model_providers.bailian]
name = "Bailian"
base_url = "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"
env_key = "DASHSCOPE_API_KEY"
wire_api = "responses"
```

[百炼的 Codex 接入指南](https://help.aliyun.com/zh/model-studio/codex)还列出了 Token Plan。该套餐[只允许交互式使用](https://help.aliyun.com/zh/model-studio/token-plan-faq)，自建应用后端和自动化脚本应使用按量计费的 API Key。
::

::folding{title="DeepSeek · 官方 API 配置"}
DeepSeek 官方 API [支持 Responses](https://api-docs.deepseek.com/zh-cn/guides/responses_api/)。按[官方接入指南](https://api-docs.deepseek.com/zh-cn/quick_start/agent_integrations/codex/)的手动配置部分准备 `models.json`，将下方路径改成该文件的绝对路径，并设置 `DEEPSEEK_API_KEY` 环境变量。

```toml [config.toml · DeepSeek] wrap
model_provider = "deepseek"
model = "deepseek-flash"
model_catalog_json = "/替换成实际目录/models.json"

[model_providers.deepseek]
name = "DeepSeek"
base_url = "https://api.deepseek.com/"
env_key = "DEEPSEEK_API_KEY"
wire_api = "responses"
```
::

如果后端由独立的系统账号启动，`~` 指的是服务账号的主目录。只有在这个进程的环境里也设置了对应的密钥，网页发起的调用才能用上这份配置。

## Python 和 Node.js 怎么接入

![Python 通过 asyncio 启动子进程，Node.js 通过 spawn 启动子进程。两边共用 stdio 上的 JSON-RPC 协议。](/figures/codex-harness/clients.webp)

[下载示例客户端](/examples/codex-harness/clients.zip)。Python 3.10+ 或 Node.js 18+ 任选一种。两份示例都只用标准库，直接启动 `codex app-server`。

要直接运行示例，在解压后的 `clients` 目录打开终端，先记下脚本的位置，再切换到目标仓库。

```bash
CLIENTS="$PWD"
cd "/你的项目绝对路径"
```

用 Python 运行 `python3 "$CLIENTS/demo.py"`，用 Node.js 运行 `node "$CLIENTS/demo.mjs"`。脚本留在下载目录，Codex 读的是当前仓库。

### 把调用放进项目

下载包里的 `demo.py` 和 `demo.mjs` 分别展示了两种调用方式。移到自己项目时，把 `client.py` 或 `client.mjs` 放在调用它的代码旁边。`run_turn` 和 `runTurn` 是示例封装的函数，负责启动子进程、收发协议消息，并在这一轮结束后关闭进程。

::tab
---
tabs: [Python, Node.js]
active: 1
---
#tab1
```python [demo.py] wrap
import asyncio
from pathlib import Path
from client import run_turn


async def main():
    result = await run_turn(
        "项目启动时从哪里加载配置？请列出入口文件和调用顺序，不要读取密钥或修改文件。",
        cwd=Path.cwd(),
    )
    print(result["text"])


if __name__ == "__main__":
    asyncio.run(main())
```

在 FastAPI 的异步路由里直接 `await run_turn(...)` 就行。只有像这里这样单独跑脚本，才需要最外层的 `asyncio.run`。

#tab2
```javascript [demo.mjs] wrap
import { runTurn } from "./client.mjs";

const result = await runTurn({
  prompt: "项目启动时从哪里加载配置？请列出入口文件和调用顺序，不要读取密钥或修改文件。",
  cwd: process.cwd(),
});
console.log(result.text);
```

在 NestJS 里可以把这段调用放到服务方法中。如果项目用 CommonJS，可以在异步方法里用 `await import("./client.mjs")` 加载客户端。
::

`cwd` 决定 Codex 在哪里工作。命令行里刚切换到目标仓库，用当前目录正合适。换成 Web 服务，`process.cwd()` 或 `Path.cwd()` 很可能指向后端自己的目录。此时应该由后端根据用户选择的项目核对访问权限，找到仓库在执行机上的绝对路径，传给 `cwd`。

### 再追问一句

找到了配置入口，接下来还想知道环境变量和文件里的配置谁优先。这个问题可以在原来的会话里另开一轮。

示例函数返回的 `text` 是完整答复，`threadId` 标识会话，`turnId` 标识这一轮。追问时把上一次的 `threadId` 传回去，工作目录也保持不变。

```python [Python · 在 main 内继续提问] wrap
reply = await run_turn(
    "同一个配置项在环境变量和文件里都有定义，哪个优先？",
    cwd=Path.cwd(),
    thread_id=result["threadId"],
)
print(reply["text"])
```

```javascript [Node.js · 在同一会话中追问] wrap
const reply = await runTurn({
  prompt: "同一个配置项在环境变量和文件里都有定义，哪个优先？",
  cwd: process.cwd(),
  threadId: result.threadId,
});
console.log(reply.text);
```

追问时示例会启动一个新的 App Server 进程。只要它能读到原先的会话记录，就能沿用第一次问答的内容。

### 接收进度和中断任务

示例里两个函数都可以传入进度回调。Python 的参数叫 `on_event`，Node.js 叫 `onEvent`。回调收到 `started` 时能拿到会话和轮次 ID，`command` 表示一条命令开始执行，`delta` 则带回一段新增文字。

如果页面需要「停止」按钮，可以给每次调用单独准备一个停止信号。

- Python 创建 `stop = asyncio.Event()`，调用时传入 `stop=stop`。用户点停止后，在原事件循环里调用 `stop.set()`。
- Node.js 创建 `const controller = new AbortController()`，调用时传入 `signal: controller.signal`。停止时调用 `controller.abort()`。

这两个示例都以只读方式运行，遇到额外授权会拒绝。后面提到的交互式审批和运行中追加指令，需要应用直接处理相应的协议消息。

## 页面上的进度从哪里来

查配置时，搜索和读文件都可能产生输出。前端要把它们放回各自的命令卡片，还要把最后的回答放进同一轮对话里。

![Thread 包含多个 Turn，一个 Turn 又包含用户消息、命令、回复或文件变更等 Item。](/figures/codex-harness/state.webp)

App Server 发来的通知带有相应的编号。后端用 `threadId` 找到对话，用 `turnId` 定位这一轮，再按 `itemId` 更新具体条目。即使两条命令的输出交替到达，页面也能分开显示。

### 从握手到一轮结束

Python 客户端用 `asyncio.create_subprocess_exec` 启动 App Server，Node.js 用 `spawn`。连接建立后，客户端先发 `initialize` 介绍自己，等到成功响应后再发 `initialized` 通知。这两步叫握手，每条连接只做一次。

![启动请求由客户端发出，进度通知和审批请求从 App Server 返回。客户端沿原连接回传决定。](/figures/codex-harness/duplex.webp)

前面调用一次 `run_turn` 或 `runTurn`，背后就有一连串这样的消息。下表里的方法名都出现在 JSON 的 `method` 字段里。

| 应用里的动作 | App Server 协议 |
| --- | --- |
| 打开新对话 | 发送 `thread/start`，保存返回的会话 ID |
| 接着旧对话聊 | 发送 `thread/resume`，带上原会话 ID |
| 发送问题 | 发送 `turn/start`，保存返回的轮次 ID |
| 显示正在执行的命令 | 收到 `item/started`，条目类型为 `commandExecution` |
| 逐段显示回答 | 收到 `item/agentMessage/delta`，把新增文字追加到对应消息 |
| 更新某条记录 | 收到 `item/completed`，用完整条目更新这一项 |
| 显示本轮结果 | 收到 `turn/completed`，读取 `params.turn.status` |

页面上同一段回答出现两遍，往往是因为前面已经逐段显示了文字，收到 `item/completed` 时又把完整答复追加了一遍。处理最后这条消息时，应该用完整文本替换对应气泡里的内容。

还有两个时间点容易混淆。`turn/start` 的响应只表示任务已受理。等到对应轮次的 `turn/completed`，才能从 `params.turn.status` 看出这轮是完成（`completed`）、失败（`failed`）还是被中断（`interrupted`）。[App Server 协议文档](https://learn.chatgpt.com/docs/app-server)列出了各类事件的字段。

### 审批消息为什么要单独处理

后端向 App Server 发出请求后，读到的下一条消息未必是答复。它可能是某条命令的新输出，也可能是 Codex 在等用户批准一次操作。

| 收到的字段 | 客户端的处理方式 |
| --- | --- |
| `id` 和 `result` 或 `error` | 根据请求编号找到原来的调用 |
| 有 `method`，没有 `id` | 这是进度通知，更新界面即可 |
| 同时有 `method` 和 `id` | 这是 App Server 发来的请求，处理后用原编号答复 |

以前面那条需要联网的命令为例。App Server 发来的命令审批请求叫 `item/commandExecution/requestApproval`，它有自己的 `id`。假设编号是 `7`，用户选择「拒绝这条命令」，后端就沿原连接发回 `{"id":7,"result":{"decision":"decline"}}`。这个 `7` 来自审批请求，和会话编号、轮次编号无关。等用户决定的这段时间，后端仍要继续读其他消息。

在这类[命令审批](https://learn.chatgpt.com/docs/app-server#approvals)里，`decline` 让本轮继续，`cancel` 则会同时中断本轮。如果请求给出了 `availableDecisions`，页面按它列出的选项显示按钮。

命令审批和文件变更审批都用 `decision` 表达决定。[MCP 工具发来的交互请求](https://learn.chatgpt.com/docs/app-server#mcp-server-elicitation-requests)还可能要求用户填写表单或打开一个链接，答复用的是 `action`。如果把所有请求都做成同一种审批弹窗，表单里需要的信息就没法传回去。

### 追加指令、排队和停止

![turn/start 发起工作，turn/steer 在运行中追加输入，turn/interrupt 请求中断。最终结果看 turn/completed。](/figures/codex-harness/control.webp)

Codex 还在查配置，用户补了一句「只看生产环境」。这时用 `turn/steer` 把限制条件加到当前轮次，带上 `expectedTurnId` 指定要补充的那一轮。即使输入晚到了，服务端也能识别出这条指令已经过期。

如果用户说的是「分析完再写一份迁移方案」，两件事就有先后顺序。需要排队时，应用要等当前轮次结束再发 `turn/start`。[这个版本的启动协议](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server-protocol/schema/typescript/v2/TurnStartParams.ts)允许把运行期间收到的新输入交给当前轮次，连续发送两次启动请求并不能保证顺序。

点「停止」时，后端用 `threadId` 和 `turnId` 指定目标，发出 `turn/interrupt`。请求被受理时，页面可以显示「正在停止」。等这一轮的状态变成 `interrupted`，再显示「已停止」。

## 会话历史存在哪里

前面的两个脚本每次答完就退出，下一次还能接着聊，靠的是 Codex Core 保存在磁盘上的会话历史。本机默认存放在 [`CODEX_HOME`](https://learn.chatgpt.com/docs/config-file/config-advanced) 下，通常是 `~/.codex`。创建会话时如果设置了 `ephemeral: true`，这条临时会话就不能靠 ID 在下次启动时恢复。

开发平台通常有自己的会话列表。侧栏里只该出现当前用户有权查看的对话。如果用 `thread/list` 查询 Codex 的记录，后端还要根据用户、项目和会话的对应关系筛选结果。

### 看历史和继续聊

点开一段旧对话时，`thread/read` 可以读取会话的基本信息，`thread/turns/list` 用于分页加载具体轮次。前者默认不展开历史，所以即使返回 `turns: []`，这条会话也可能有很多页内容。

等用户真正发出追问，再调用 `thread/resume`。如果页面已经加载过历史，可以传 `excludeTurns: true`，省去这次响应里的重复内容。

这里要分清关掉页面和结束进程。浏览器断开后，只要后端保留着任务和连接，Codex 就可以继续工作。要是执行命令的进程已经退出，恢复会话只能找回对话，跑到一半的命令不会从断点接着执行。[重新加入运行中的会话](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server/README.md#rejoining-a-running-thread)时，页面还要借助历史记录补齐断线期间遗漏的消息。

### 会话分叉和上下文压缩

找到配置加载逻辑后，如果有两种改法值得分别讨论，可以把会话分叉。`thread/fork` 可以从原来的历史分出另一条会话，两边后续的讨论各自保存。分叉复制的是对话记录，两条会话如果还在改同一份文件，修改仍然会互相影响。

对话越长，早先的文件和命令输出就越占空间。模型每次能接收的信息量有上限，称为上下文窗口。宿主可以调用 [`thread/compact/start`](https://learn.chatgpt.com/docs/app-server#trigger-thread-compaction)，让 Core 把较早的信息整理成摘要。用户依然可以在页面上翻到原文，模型下一次读到的却可能只有摘要。

## 两个项目里的接入取舍

前面的脚本跑完一轮就退出了。在下面两个项目中，后端还要把一次执行和产品里的对话、页面操作关联起来。比如用户点「发送」和点「批准」，浏览器发出了两次 HTTP 请求，后端却要把它们送到同一条 Codex 会话里。

### Python 和 FastAPI 工作台里的两份记录

在这个工作台里，用户可以一边和智能体讨论，一边编辑草稿。举个例子，Codex 给出了一段建议，用户采纳其中一半，又自己改了几行。第二天打开页面，用户想看到的是最后编辑的版本。只调用 `thread/resume`，能拿回 Codex 当时的建议，却拿不回用户在编辑器里改过的几行字。

工作台因此保留了两份用途不同的记录。**应用管理草稿和业务会话的快照，Codex Core 保存原生对话历史。** 快照记录页面要展示的状态，原生历史供 Codex 继续推理。FastAPI 后端还可以通过 App Server 恢复或分叉会话，在对话变长时主动请求压缩上下文。

审批也有类似的分工。用户在 React 页面里先看到变更预览，再决定是否批准。FastAPI 通过 SSE（服务器发送事件）把进度推给页面。SSE 只能从后端往浏览器发送消息，所以用户点确认后，页面会再发一次 HTTP 请求。需要答复 Codex 的审批，由后端沿原来的 JSON-RPC 连接回传。业务 MCP 工具执行时，还会独立检查当前用户的工作区权限。

这套工作台既能在本机运行，也能把任务交给远程执行服务。本机模式由 Python 后端直接拉起 App Server，远程模式由执行机上的服务负责启动进程和隔离环境。两边都通过 stdio 连接各自机器上的 App Server，处理会话和审批用的是同一套协议。

### Node.js 和 NestJS 平台里的会话映射

另一个项目允许用户选择不同的智能体。平台管理每个智能体可用的模型、Skill 和 MCP 工具，按用户角色控制访问权限。任务需要远程执行时，平台还负责分配沙箱和续期。这里的沙箱是承载任务的执行环境，里面的本地命令还要遵守 Codex 自己的沙箱策略。

项目通过 `@openai/codex` 获得可执行文件。NestJS 后端单独封装了一层适配代码，启动 `codex app-server --listen stdio://` 后，直接收发 JSON-RPC 消息。模型调用、工具循环和[子智能体调度](https://learn.chatgpt.com/docs/agent-configuration/subagents)仍由 Codex Core 负责。

适配层把产品里的对话编号和 Codex 的 `threadId` 对应起来。用户看见的是同一个输入框，后端要根据上一轮是否结束，决定这条消息往哪里发。

- **执行中补一句话**，后端得找到持有原连接的执行进程，把 `turn/steer` 发给正在进行的轮次。新启动一个进程，即使知道会话 ID，也接管不了原进程中正在跑的命令。
- **隔天继续聊**，后端根据业务对话编号找到对应的 `threadId`，在能读到原历史的执行环境里恢复会话，再发起新的一轮。如果沙箱会在任务结束后回收，就得把需要保留的历史放在沙箱之外。

还有一种状态，两条路径都解决不了。假如外部工具已经写入数据，连接却在结果返回之前断开，用户再点一次，会不会写两遍？

这个项目把操作回执和防止重复执行的逻辑放在业务系统里。重试时可以按原操作编号查找结果。恢复对话能找回当时讨论过什么，至于那次写入到底有没有生效，得由真正执行写入的系统给出答案。
