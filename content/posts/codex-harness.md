---
title: Codex Harness 功能与架构
seoTitle: Codex Harness 功能与架构，Agent Loop、子智能体与 App Server 接入
description: 配置文件里写着 5 秒，服务启动时为什么仍然显示 30 秒？跟着 Codex 查一次配置，看看它怎样读代码、调用工具、分派子任务和恢复会话。文末用 Python 和 Node.js 接入 App Server。
date: 2026-12-25
category: 技术
tags: [Codex, Agent, Python, Node.js, MCP]
cover: /images/posts/codex-harness/cover-c7e036ba.webp
coverFilter: brightness(0.79) saturate(1.1)
type: tech
---

[Codex](https://github.com/openai/codex) 是 OpenAI 的编程智能体。你可以在终端、编辑器或桌面应用里打开一个项目，让它解释代码、修改文件、跑测试，也可以在提交之前请它审查一遍改动。

比如，配置文件里的请求超时已经从 30 秒改成了 5 秒，重启服务，日志里打印的还是 30 秒。

把这个问题发给模型，它可能会列出几个常见原因。把项目也交给 Codex，它就能从打印日志的那一行往回找，读启动脚本，查配置加载顺序，再跑一次测试，看看哪种情况下能复现这 30 秒。

模型根据线索决定下一步查什么。[Codex Harness](https://openai.com/index/unlocking-the-codex-harness/) 负责执行。它在项目里运行搜索命令，把找到的代码交回模型，记下查过哪些文件。遇到需要授权的操作，它还会先等你确认。装好 Codex，就有了这套运行环境。

如果想把这套能力放进自己的产品，Codex 还提供了一个后台程序 **App Server**。文末有 Python 和 Node.js 两份接入示例，以及两个项目处理会话和审批的做法。

## Codex Harness 能做什么

| 想做的事 | 可以怎样用 Codex |
| --- | --- |
| 熟悉一个项目 | 从启动入口追到具体实现，列出调用顺序和对应的文件、行号 |
| 排查问题 | 搜索代码，运行能复现问题的命令，根据输出继续缩小范围 |
| 修改和验证 | 在允许写入的工作区里改代码、补测试，测试失败后继续修正 |
| 审查改动 | 检查尚未提交的修改，或对照目标分支找可能引入的回归 |
| 延续一项工作 | 重新打开昨天的对话，沿用已有结论，或从同一段历史分出两种方案 |
| 复用团队经验 | 加载项目约定，按团队写好的步骤排查问题，调用外部系统提供的工具 |
| 并行调查 | 让几个子智能体分别检查不同模块，由主智能体汇总发现 |

### 在自己的项目里试一下

日常使用可以按[安装指南](https://learn.chatgpt.com/docs/codex/cli)安装稳定版。本文的命令和协议以 [0.181.0-alpha.22](https://github.com/openai/codex/releases/tag/rust-v0.181.0-alpha.22) 为准。要用这个预发布版，在装有 npm 的 macOS 或 Linux 上可以单独装到一个目录里，下面的路径设置只在当前终端生效。

```bash wrap
npm install --prefix "$HOME/.local/share/codex-alpha22" @openai/codex@0.181.0-alpha.22
export PATH="$HOME/.local/share/codex-alpha22/node_modules/.bin:$PATH"
codex login
```

使用 OpenAI 模型时，按提示通过 ChatGPT 账号或 API 密钥[登录](https://learn.chatgpt.com/docs/auth)。使用其他模型服务时，可以跳过最后一行，按后文的[模型配置](#换成千问或-deepseek)设置。只想用原生程序，也可以从发布页下载对应平台的可执行文件。

在一个可以交给模型分析的 Git 仓库里打开终端，运行 `codex`，就可以直接对话。以开头的超时问题为例，可以先问这样一句。

> 找到服务启动时打印超时时间的位置，沿着这个值往回查。列出文件、行号和配置的优先级。先不要改代码。

想把本地命令限制为只读，可以用 `codex --sandbox read-only --ask-for-approval never` 启动。这里的 `never` 表示不申请额外权限。即使命令都在本机执行，相关代码和命令输出仍可能发给模型服务。

要审查同事的修复方案，切到对应分支，运行 `codex review --base main` 就能对照 `main` 做一次审查。改动还在自己的工作区里时，用 `codex review --uncommitted`。

## 系统架构

Codex 查到一半，界面上会出现正在执行的命令。有时命令还没运行，界面先弹出一个窗口，问你是否允许。这两种消息从哪里来？

在终端里用 Codex，和在自己的网站接入 Codex，背后用的是同一套执行逻辑。网站多了一件事，要把浏览器里的提问送到执行机上，再把那边发生的事显示给用户。下面这张图画的是后一种接法。

![网站后端把请求交给 App Server。Codex Core 在同一进程里运行，负责调用模型、执行工具和保存会话历史。](/figures/codex-harness/architecture.webp)

**宿主应用负责用户和项目。** 图里的宿主就是这个网站。后端先查用户有没有权限访问项目，再找到项目在执行机上的工作目录。浏览器里显示的项目名、对话列表和审批按钮，都由网站管理。

**App Server 负责接收请求、协调会话和回传事件。** 它可以作为一个长时间运行的进程，同时托管多条 Codex 会话。收到问题后，它把输入送到对应的会话。命令开始执行，它把进度发回网站。需要用户批准时，它还会主动向网站发出请求，等网站答复。

**Codex Core 负责执行。** 它是运行在 App Server 进程里的智能体引擎。Core 里的会话管理器（Thread Manager）为各条会话维护独立的运行状态。Core 根据各自的对话历史准备下一次模型请求，调度工具，并把新的执行记录写回对应的会话。[OpenAI 的架构说明](https://openai.com/index/unlocking-the-codex-harness/)里可以看到这些组件如何协作。

图里的 `stdio` 指子进程的标准输入和标准输出，`JSON-RPC` 规定双方怎么发请求、回结果。它们连接的是网站后端和 App Server。Core 调用模型走另一条连接，所以即使模型服务部署在云端，搜索代码的命令依然可以在执行机上运行。

## Agent Loop 如何排查一次问题

回到开头那 30 秒。假设启动日志由 `main.py` 打印，模型第一次搜索后找到了这一行。

```python [main.py · 日志片段]
print("request timeout:", settings["timeout_seconds"])
```

这里没有 30，也没有 5。下一步得看 `settings` 是怎么来的。模型请求读取初始化代码，发现 `settings` 来自 `load_settings()`，于是继续查这个函数的定义。

![Core 把问题和项目规则发给模型。模型提出工具调用，Core 按策略执行，再把结果或错误放进下一次请求。](/figures/codex-harness/agent-loop.webp)

这个过程叫 [Agent Loop](https://openai.com/index/unrolling-the-codex-agent-loop/)，也就是智能体的执行循环。每次调用模型前，Core 都要准备一份**上下文**，里面有当前问题、相关的历史消息、项目规则和可用的工具。模型可以直接作答，也可以提出一次或多次工具调用。

比如模型想在仓库里执行 `rg -n 'def load_settings'`。Core 按当前权限运行搜索。此时有两份用途不同的输出。

- 在界面上，你会看到这条命令开始运行，随后出现搜索结果和退出状态。
- 在下一次模型请求里，模型会看到这次工具调用和对应的结果。它可以沿着文件名继续读，也可以在搜索无结果时换个关键词。

最后，配置加载函数里有这么一行。

```python [settings.py · 取值逻辑] wrap
timeout = int(os.environ.get("REQUEST_TIMEOUT", config["timeout_seconds"]))
```

只要进程里设置了 `REQUEST_TIMEOUT`，代码就优先使用它。配置文件里的 5 秒是后备值。

**现在能确定的是覆盖顺序。要解释线上为什么恰好是 30 秒，还差一条证据。** 部署时有没有给这个进程设置 `REQUEST_TIMEOUT=30`？如果 Codex 只能读仓库，它可以指出下一步该查哪里。直接在开发机上打印环境变量，得到的是开发机的值。

::folding{title="用几行 Python 复现 5 秒和 30 秒的区别"}
把下面三个文件放进同一个空目录。只需要 Python 3，不依赖 Codex 或模型服务。

```json [config.json]
{"timeout_seconds": 5}
```

```python [settings.py] wrap
import json
import os
from pathlib import Path


def load_settings():
    path = Path(__file__).with_name("config.json")
    config = json.loads(path.read_text(encoding="utf-8"))
    timeout = int(os.environ.get("REQUEST_TIMEOUT", config["timeout_seconds"]))
    return {"timeout_seconds": timeout}
```

```python [main.py]
from settings import load_settings

settings = load_settings()
print("request timeout:", settings["timeout_seconds"])
```

在 macOS 或 Linux 终端里，第一条命令会打印 5，第二条会打印 30。两次运行读的是同一份配置文件。

```bash
env -u REQUEST_TIMEOUT python3 main.py
REQUEST_TIMEOUT=30 python3 main.py
```
::

一次提问里，模型可能已经被调用了好几次。用户中途补充的条件、工具返回的错误、某次操作被拒绝的原因，都有可能改变接下来的调查方向。

## 项目规则、技能和工具

如果团队经常排查同一类问题，总要重复交代「先看启动入口、别打印敏感值、生产配置去哪里查」，这些信息可以分别放在三个地方。

![Skill 描述工作步骤，MCP 接入外部工具。沙箱限制本地执行范围，审批策略决定何时需要确认。](/figures/codex-harness/capabilities.webp)

### 每次都要遵守的约定放进 AGENTS.md

项目用什么命令跑测试，哪些目录是自动生成的，检查配置时应该避开哪些文件，都适合写在仓库的 [AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md) 里。Codex 启动时会沿着仓库根目录到当前工作目录读取适用的说明，子目录可以补充自己的约定。

比如一个仓库同时放着前端和后端，根目录写「不要把凭据放进输出」，后端目录再写「修改配置加载逻辑后，运行配置优先级测试」。从后端目录启动 Codex，就能同时读到这两层说明。

### 只在排查配置时用的步骤写成 Skill

[Skill](https://learn.chatgpt.com/docs/build-skills) 是一份可以按需使用的操作说明，还可以附带脚本和参考资料。下面这份放在项目的 `.agents/skills/trace-config/SKILL.md` 里。

```markdown [SKILL.md] wrap
---
name: trace-config
description: 追踪一个配置项的来源，区分代码默认值和部署时的覆盖值。
---

1. 从实际使用配置的那一行往回查，列出覆盖顺序。
2. 用两组输入验证优先级，标注文件名和行号。
3. 单独列出还需要从部署环境确认的信息，不输出凭据。
```

下次在 Codex 的对话框里输入「`$trace-config` 帮我查一下请求超时」，Codex 选中这项技能后就会读取完整步骤。团队调整排查方法时，改这一份文件就够了。

### 需要查外部系统时接入 MCP

[MCP（模型上下文协议）](https://learn.chatgpt.com/docs/extend/mcp) 让 Codex 可以调用外部服务提供的工具。假设部署平台提供了一个只读查询，输入服务名、部署版本和配置项，就能查到该版本有没有覆盖这个值。

让工具只返回「生产版本设置了 `REQUEST_TIMEOUT=30`，来源为部署变量」，就能补齐前面缺的证据。整个环境变量列表可以留在部署平台里。对涉及凭据的配置项，工具甚至可以只返回来源和是否存在。

### 谁决定一条命令能不能执行

[沙箱](https://openai.com/index/inside-the-codex-sandbox/)约束本地命令能读写哪些目录、能否访问网络。[审批策略](https://learn.chatgpt.com/docs/agent-approvals-security)决定某个操作是否可以申请额外权限，以及由谁来确认。

假设沙箱允许搜索仓库，但限制联网。前面用的是 `never`，联网受限时不会弹出申请窗口。换成按需审批（`on-request`），Codex 可以在需要下载测试依赖时请求授权。即使用户拒绝了这条命令，Codex 也可以继续分析本地代码，并在回答里注明哪些测试没能运行。

这里还有一处容易忽略的区别。即使本地命令只能读文件，远程 MCP 服务仍然可能有写权限。部署平台需要自己校验用户、项目和允许执行的操作。`AGENTS.md` 里写的约定也代替不了这道权限检查。

## 会话里保存了什么

第一天查清了超时配置，第二天接着问「能补个测试，把这个优先级固定下来吗？」Codex 怎么知道「这个优先级」指的是什么？

![同一条 Thread 里可以有多轮 Turn。每一轮中的提问、命令、文件变更和回答都能单独记录。](/figures/codex-harness/state.webp)

在 Codex 里，整段对话叫 **Thread（会话）**。第一天的排查和第二天的补测试各占一个 **Turn（轮次）**。一轮里面的提问、命令、文件变更和回答分别叫 **Item（条目）**。

这也是为什么界面上一条命令旁边已经打了勾，Codex 还在工作。结束的是一次搜索，下一步可能还要读文件、改测试，再跑一次命令。

### 恢复会话与分叉

本地运行时，Core 会把普通会话的历史保存在 [Codex 的数据目录](https://learn.chatgpt.com/docs/config-file/config-advanced)里，默认是 `~/.codex`，可以用 `CODEX_HOME` 指定其他位置。再次运行 `codex resume`，选中昨天的会话，就能接着问。

如果团队还在讨论应该保留环境变量的优先级，还是统一改用配置文件，可以用 `codex fork` 从原对话分出一条新会话。两条会话都保留昨天的调查结果，后续的讨论分别保存。

**分叉会话并不会复制工作目录。** 两个方案如果都要改代码，可以分别用 Git worktree 检出两份工作副本。否则一边改完，另一边读到的文件也会变。

### 历史很长时，模型能读到多少

模型一次能处理的内容有上限，这个上限叫上下文窗口。排查过程中读过的文件、测试输出和讨论都会占用它。随着会话变长，Core 可以压缩较早的内容，保留摘要，为后续工作腾出空间。

因此，页面上能翻到昨天完整的测试输出，模型这次拿到的可能只有「环境变量优先」这条结论。要判断今天的版本有没有修好，最可靠的做法还是让 Codex 重新读当前文件，运行对应的测试。

## 多个智能体怎么分工

查一个配置项，沿着一条调用链读下去通常更快。假如同一个参数在服务端、部署脚本和测试里各写了一遍，这三处就可以分头看。

在支持[子智能体](https://learn.chatgpt.com/docs/agent-configuration/subagents)的会话里，可以直接这样提要求。

> 请并行启动两个子智能体。一个从启动入口查超时配置的读取顺序，另一个看部署模板和测试，找出哪些地方假设默认值是 30 秒。都只读文件。等两边回来，按证据列出一致和冲突的地方。

主智能体把任务分别交出去，子智能体在各自的上下文里搜索和阅读，完成后把结论交回来。主智能体要做的，是判断两边说的是不是同一件事。

比如，一边找到「配置文件默认 5 秒」，另一边找到「部署模板写了 30 秒」。结合前面读到的加载顺序，两个结果可以同时成立。接下来只要确认线上运行的版本是否采用了这份模板。

这样分工，主会话只需收集两边的调查结论。代价是每个子智能体都要调用模型，也可能重复读到相同的文件。让两个智能体同时修改同一份配置时，还得提前分好各自能动的文件，或者隔离工作目录。

## 从哪里接入 Codex

![人在终端里直接使用 Codex。自动化任务可选 exec 或 SDK，自建交互界面也可以直接接入 App Server。](/figures/codex-harness/entry.webp)

如果团队只想在每次提交时检查配置变更，可以从 [`codex exec`](https://learn.chatgpt.com/docs/non-interactive-mode) 开始。在仓库根目录运行下面的命令，Codex 做完这一项工作就退出。加上 `--json`，脚本还能逐行读取执行事件。

```bash wrap
codex --ask-for-approval never exec --sandbox read-only \
  '项目启动时从哪里加载配置？请列出入口文件和调用顺序，不要读取密钥或修改文件。'
```

在后端程序里创建会话、连续追问、读取流式结果，可以用官方的 [Python 或 TypeScript SDK](https://learn.chatgpt.com/docs/codex-sdk)。SDK 把连接和消息收发封装成语言里的方法。

如果工作台要显示每条命令的状态，还允许用户在执行中补充要求、预览修改、批准或拒绝操作，可以直接接入 [App Server 协议](https://learn.chatgpt.com/docs/app-server)。后面的两个项目都用了这种方式。

### 换成千问或 DeepSeek

换模型时，网站后端仍然用同一套协议和 App Server 通信。要改的是 Codex 请求模型服务时用的地址、模型名和凭据。

这里的「兼容 OpenAI」要具体到接口。这个版本的 Codex 使用 [Responses API](https://learn.chatgpt.com/docs/config-file/config-reference)，只提供 `/chat/completions` 的服务不能直接用。要让前面的搜索循环跑完，模型和网关还得能处理[流式回复、工具调用和工具结果回传](https://learn.chatgpt.com/docs/enterprise/gateway-compatibility)。

下面两种配置任选一种，写进执行机上的 `~/.codex/config.toml`。后端服务如果用独立账号运行，配置和环境变量也要放在这个账号能读到的地方。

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

## App Server 实战，用 Python 和 Node.js 接入

后端运行 `codex app-server --listen stdio://`，就能启动一个双向收发消息的子进程。本机用这种方式连接，无需开放端口。下面两份客户端都在代码里启动它。

![Python 用 asyncio，Node.js 用 spawn 启动子进程。后端往标准输入写请求，从标准输出读答复和事件。](/figures/codex-harness/clients.webp)

### 在自己的仓库里跑一轮

[下载 Python 和 Node.js 示例客户端](/examples/codex-harness/clients.zip)，解压后进入 `clients` 目录。两份示例只用标准库，任选 Python 3.10+ 或 Node.js 18+。运行前先按前面的步骤装好 Codex、配置模型。

```bash
CLIENTS="$PWD"
cd "/你的项目绝对路径"

# 任选一条
python3 "$CLIENTS/demo.py"
node "$CLIENTS/demo.mjs"
```

两个入口问的都是「项目启动时从哪里加载配置」。脚本留在下载目录，Codex 读取的是你刚切换到的项目。终端最后会打印一份答复。

### 把第一次提问和追问放进同一条会话

要接入自己的项目，把下载包里的 `client.py` 或 `client.mjs` 放到调用它的文件旁边。下面在第一次答复后多问了一句。

::tab
---
tabs: [Python, Node.js]
active: 1
---
#tab1
```python [ask.py] wrap
import asyncio
from pathlib import Path
from client import run_turn


async def main():
    workspace = Path.cwd()
    first = await run_turn(
        "项目启动时从哪里加载配置？请列出入口文件和调用顺序，不要读取密钥或修改文件。",
        cwd=workspace,
    )
    print(first["text"])

    reply = await run_turn(
        "如果环境变量和配置文件都设置了请求超时，哪个优先？请给出代码位置。",
        cwd=workspace,
        thread_id=first["threadId"],
    )
    print(reply["text"])


if __name__ == "__main__":
    asyncio.run(main())
```

在 FastAPI 的异步路由里，直接 `await run_turn(...)` 即可。这里的 `asyncio.run` 用来单独运行脚本。

#tab2
```javascript [ask.mjs] wrap
import { runTurn } from "./client.mjs";

const workspace = process.cwd();
const first = await runTurn({
  prompt: "项目启动时从哪里加载配置？请列出入口文件和调用顺序，不要读取密钥或修改文件。",
  cwd: workspace,
});
console.log(first.text);

const reply = await runTurn({
  prompt: "如果环境变量和配置文件都设置了请求超时，哪个优先？请给出代码位置。",
  cwd: workspace,
  threadId: first.threadId,
});
console.log(reply.text);
```

在 NestJS 里可以把这段调用放进服务方法。CommonJS 项目可以在异步方法里用 `await import("./client.mjs")` 加载客户端。
::

`run_turn` 和 `runTurn` 是下载包封装的函数。每次调用都会启动一个 App Server 子进程，等一轮结束就关闭。第二次调用带上第一次返回的 `threadId`，新进程就能从原来的会话历史接着聊。两次调用的 `threadId` 相同，`turnId` 不同。

把脚本搬进后端时，最先要换的是 `cwd`。脚本的当前目录是你刚选的仓库，Web 服务的当前目录通常是后端自己的目录。应该由后端核对用户和项目权限，再把执行机上的仓库绝对路径传进去。恢复时，执行进程还要能读到原来的会话记录。

**下载示例默认只读，拒绝额外授权，单轮超时 120 秒。** 它会回传进度，也支持中断。要给用户弹出交互式审批窗口，或者在执行途中补充指令，需要继续处理下面的协议消息。

### 一轮任务里有哪些消息

Python 用 `asyncio.create_subprocess_exec`，Node.js 用 `spawn`。连接建好后，后端往子进程的标准输入写入一行 JSON，再持续读取它的标准输出。双方按 [App Server 协议](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server/README.md)交换请求、响应和通知。

![后端发起一轮任务，App Server 推送进度，也能反过来请求审批。后端用原请求编号回传决定。](/figures/codex-harness/duplex.webp)

| 时机 | 协议消息 | 后端做什么 |
| --- | --- | --- |
| 每次建立连接 | `initialize` → `initialized` | 先发初始化请求，收到成功响应后再发就绪通知 |
| 新建或继续对话 | `thread/start` 或 `thread/resume` | 保存新会话编号，或用原编号恢复 |
| 提交问题 | `turn/start` | 记下本轮编号，这时还没有最终答案 |
| 命令开始 | `item/started` | 为 `commandExecution` 类型的条目创建命令卡片 |
| 回答逐步生成 | `item/agentMessage/delta` | 按条目编号追加文字 |
| 一条消息或命令结束 | `item/completed` | 用完整记录更新原来的条目 |
| 本轮结束 | `turn/completed` | 查看 `params.turn.status`，区分完成、失败和中断 |

一条连接上可能同时有几个会话的消息。后端用 `threadId` 找对话，用 `turnId` 找这一轮，再按条目编号更新命令或回答。流式文字已经显示过，收到完整回答时就替换对应气泡的内容，否则同一段话会出现两遍。

下载包把常用进度简化成三个回调事件。给 Python 传入 `on_event`，或给 Node.js 传入 `onEvent`，就能在 `started` 时拿到会话和轮次编号，在 `command` 时拿到命令条目编号，在 `delta` 时拿到新增文字。要显示命令原文和退出状态，还要把对应的原始条目传给页面。

### 为什么审批时要一直读消息

后端发出请求，接着读到的那行 JSON 可能是刚才的答复，也可能是另一条命令的进度，甚至是 App Server 在反过来问用户能不能执行某个操作。

- 只有 `method`、没有 `id` 的是通知，比如新生成的一段文字。
- 同时有 `method` 和 `id` 的是服务端请求，需要用原来的 `id` 答复。
- 有 `id`，还带有 `result` 或 `error` 的是对先前请求的响应。

例如，命令审批请求 `item/commandExecution/requestApproval` 的编号是 `7`。用户点了「拒绝这条命令」，后端就在原连接上写回下面这一行。

```json
{"id":7,"result":{"decision":"decline"}}
```

这个 `7` 标识的是审批请求。等人确认时，读消息的循环仍要继续工作，其他会话可能正在输出。页面可以按请求给出的 `availableDecisions` 显示选项。在[命令审批](https://learn.chatgpt.com/docs/app-server#approvals)里，`decline` 拒绝这条命令，`cancel` 还会中断本轮。

[MCP 服务发来的交互请求](https://learn.chatgpt.com/docs/app-server#mcp-server-elicitation-requests)还可能要求填写表单或打开链接。它用 `mcpServer/elicitation/request` 发来，答复用 `action`，不能直接套用上面的命令审批格式。

### 追加指令、排队和停止

![turn/start 发起一轮工作，turn/steer 补充当前要求，turn/interrupt 请求中断。最终状态看 turn/completed。](/figures/codex-harness/control.webp)

「只查生产环境」和「查完以后补一个测试」都能从同一个输入框发出去，后端的处理方式却不同。

**补充当前要求**用 `turn/steer`。带上 `expectedTurnId`，可以避免一条迟到的消息落进下一轮。

**排到下一轮**，由应用先把消息排队，当前轮次结束后再发 `turn/start`。在[这个版本](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server-protocol/schema/typescript/v2/TurnStartParams.ts)里，执行期间再次发送 `turn/start`，新输入有可能被送进正在执行的轮次。

**请求停止**用 `turn/interrupt`，指定 `threadId` 和 `turnId`。页面收到中断请求回执时可以显示「正在停止」，等最终状态为 `interrupted` 再显示「已停止」。

| 接入示例 | 调用前创建 | 调用时传入 | 点击停止时调用 |
| --- | --- | --- | --- |
| Python | `stop = asyncio.Event()` | `stop=stop` | `stop.set()` |
| Node.js | `const controller = new AbortController()` | `signal: controller.signal` | `controller.abort()` |

### 重新打开页面，先读历史还是恢复会话

用户点开昨天的对话，可能只是想找一条命令。用 `thread/read` 取会话信息，再用 `thread/turns/list` 分页读轮次就够了。前者默认不展开历史，返回 `turns: []` 也不能据此判断会话为空。

等用户发出追问，再用 `thread/resume` 恢复会话。页面已经加载过历史时，可以传 `excludeTurns: true`，避免重复接收。前面提到的会话分叉和主动压缩上下文，对应 `thread/fork` 和 `thread/compact/start`。如果创建时设置了 `ephemeral: true`，会话不会持久化，进程退出后就无法靠编号恢复。

## 两个项目里的接入取舍

### Python 和 FastAPI 工作台为什么要存两份记录

一个带编辑器的工作台里，Codex 给用户写了一份草稿。用户采纳其中一半，自己又改了三行。第二天打开页面，应该显示哪个版本？

如果只恢复 Codex 会话，拿回的是当时的建议。用户在编辑器里改过的那三行，Codex 从来没见过。这个工作台因此保留了两份记录。**Core 保存对话和工具历史，工作台保存用户编辑后的草稿和页面快照。** 用户再说「把第二段缩短一点」时，仅凭会话历史就会改错版本。后端需要把当前草稿一并发过去。

同样的分工也体现在审批上。FastAPI 通过 SSE（服务器发送事件）把进度和操作预览推给 React 页面。用户点确认后，浏览器另发一次 HTTP 请求。后端核对操作者和待审批的操作，再沿着原来的 App Server 连接回传决定。业务工具执行时也会检查用户在当前工作区的权限。

在本机运行时，Python 后端直接启动 App Server。放到远程执行时，由执行机上的服务准备隔离环境、启动子进程。两种部署下，读写子进程标准输入输出的程序都和 Codex 在同一台机器上。

### Node.js 和 NestJS 平台怎样找到正在执行的任务

另一个平台允许用户选择不同的智能体。NestJS 后端先根据用户权限选好模型、技能和工具，再为任务分配执行环境。它通过 `@openai/codex` 拿到可执行文件，由自己封装的适配层启动 App Server，直接收发协议消息。

接入时有个细节很容易漏掉。平台知道业务对话对应哪个 `threadId`，能接着聊昨天的问题，却不一定能把「只查生产环境」送到正在工作的智能体手里。

**继续一段旧对话，需要找到会话历史。** 如果远程沙箱会被回收，想保留的历史就要放在能跨任务保存的位置。恢复前，后端还要核对会话和工作区的归属。

**干预正在运行的任务，需要找到持有连接的执行进程。** 用户刷新页面后，后端可以帮新页面[重新加入运行中的会话](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server/README.md#rejoining-a-running-thread)，补齐期间错过的消息。原进程已经退出时，重新打开历史也无法让一条中途停掉的命令接着运行。

平台还会给有写入操作的业务请求分配编号、保存回执。这样即使连接中断，用户再次提交时，后端也能按原编号查询执行结果，避免重复写入。

回到那 30 秒。如果查到运行中的版本确实设置了 `REQUEST_TIMEOUT=30`，就能解释配置文件里的 5 秒为什么没生效。调整部署变量后，再看一次新进程的启动日志。看到 `request timeout: 5`，才知道这次修改生效了。
