---
title: DeepSeek Harness 功能与架构
seoTitle: DeepSeek Harness 插件化架构与实战，如何接入 Python 和 Node.js 业务系统
description: 资料库里的文件名不能外发，助手怎样回答「Markdown 占多少」？从一个统计函数写到 Cordis 工具插件，再用 Python 或 Node.js 接入已有后端。
date: 2026-12-26
category: 技术
tags: [DeepSeek, Agent, Cordis, Python, Node.js, MCP]
cover: /images/posts/deepseek-harness/cover-9247e36a.webp
coverPosition: top
coverFilter: brightness(0.82) saturate(1.08)
type: tech
---

「资料库里哪种格式的文件最多？Markdown 占多少？」

资料库后台早就有这张统计表。现在要把它接到聊天窗口，让用户查完占比，还能追问「剩下的都是什么格式」。文件名里可能有客户名称，能发给模型的只有文件类型和对应的数量。

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（简称 `dsh`）是 DeepSeek 开源的智能体运行时。它能直接当桌面助手或 Web 工作台用，也可以由 Python 或 Node.js 后端启动，负责请求模型、执行工具和保存会话。

接这个需求时，有个地方很容易忽略。即使选了 dsh 的极简配置，模型仍然可以请求执行终端命令。给它加一个只返回数字的工具，却留着能列出整个目录的 Shell，文件名照样可能被读出来。

所以这次要动两处配置。**把已有的统计函数注册成工具，再从这个助手的工具清单里移除终端和读图工具。** 两件事都用到了 dsh 的插件机制。

## 从一个现成的统计函数开始

[下载示例工程](/examples/deepseek-harness/examples.zip)，解压后进入 `examples` 目录。下文使用 [dsh 0.3.0-rc.2](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2) 开发者预览版。在 macOS 或 Linux 上建议用 Node.js 24.22.3，其他版本请先核对 [CLI 的版本要求](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/apps/cli/package.json)。

```bash
node stats.mjs
```

这条命令只用 Node.js 标准库，不需要密钥。`sample/` 里一共有四个文件，统计结果如下。

```json
{".md":2,".csv":1,".py":1}
```

两份 Markdown、一份 CSV、一份 Python，Markdown 刚好占一半。这里的函数只读目录项，不打开文件。

扩展名也要挑一下。像 `报价单.客户甲` 这样的文件，按最后一个点拆开，「客户甲」就成了扩展名。示例只对外返回六种已知格式，其余一律归到「其他」。

::folding{title="查看统计函数 stats.mjs"}
```javascript [stats.mjs] wrap
import { readdir } from 'node:fs/promises'
import { extname } from 'node:path'

const formats = new Set(['.md', '.csv', '.py', '.pdf', '.docx', '.xlsx'])

export async function countExtensions(directory) {
  const files = await readdir(directory, { withFileTypes: true })
  const counts = Object.create(null)
  for (const file of files) {
    if (!file.isFile() || file.name.startsWith('.')) continue
    const ext = extname(file.name).toLowerCase()
    const type = formats.has(ext) ? ext : '其他'
    counts[type] = (counts[type] ?? 0) + 1
  }
  return counts
}

if (import.meta.main) {
  const directory = process.argv[2] ?? new URL('./sample/', import.meta.url)
  console.log(JSON.stringify(await countExtensions(directory)))
}
```

这个函数只统计目录顶层的普通文件，忽略隐藏文件、子目录和符号链接。用自己的目录试一下，可以在命令末尾加上路径，例如 `node stats.mjs ../reports`。
::

如果页面永远只显示一个百分比，后台自己算就够了。聊天窗口多出来的工作是判断这句话需要查什么、什么时候可以沿用上次的结果。下面把这部分交给 dsh。

## 系统架构，先看插件装在哪里

![桌面、Web、命令行和 SDK 都能使用 dsh。图中按职责分组，执行循环和会话日志也由插件提供。](/figures/deepseek-harness/system.webp)

把这个助手接进已有网站，浏览器仍然访问你自己的后端。后端先查清楚用户能看哪个资料库，再通过 SDK 启动 dsh 子进程。**统计插件就在这个子进程里执行。** 如果把服务部署到服务器，插件读到的也是服务器上的目录。

图里的 **Cordis** 是 dsh 使用的插件框架。一个插件可以提供服务，另一个插件声明自己要用这个服务。比如工具注册表负责保管可用工具，统计插件等注册表就绪后，把 `count_extensions` 登记进去。等模型真的提出查询，执行循环再通过注册表找到它。

这里有两种不同的协作方式。查询需要拿到结果，所以插件直接调用服务。页面只想知道「刚才调用了哪个工具」，订阅事件就行。以后把网页换成定时任务，统计函数不用跟着改。[官方架构文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/architecture.zh.md)里还有模型适配、会话日志和执行循环的装配关系。

### 启动配置和会话预设

打开工作台很容易看到这种差别。想先体验界面，可以下载[桌面端](https://www.deepseek.com/zh/harness/)，也可以用下面的命令启动 Web 版。后面的 SDK 示例可以独立运行。

```bash
npx @deepseek-ai/dsh@0.3.0-rc.2 web
```

按提示配置模型，选一个可以公开的示例目录作为工作区。新建会话时，会看到聊天、标准、极简等几种选择。切换预设后，再看助手可以使用哪些工具。

![Web 工作台里的五种预设。极简预设保留了终端和读图工具。](/figures/deepseek-harness/modes.webp)

选聊天模式，助手可以搜索和阅读网页。选极简模式，工具虽然更少，却能通过 Shell 命令改文件。要解释这个差别，需要分清两个名字。

- **Profile** 是启动 dsh 进程时选的配置。它列出要加载的插件组合包（Bundle），比如 Web 界面、模型服务和一组工具。
- **Preset** 是给某个智能体选的预设。在支持预设的进程里，同一个工作台能开出不同的会话，分别挂载自己的指令和工具。智能体还可能看到全局注册的工具，具体取决于[工具的作用域](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/core/scope/README.zh.md)。

Web 菜单里的「极简」是 Preset，接下来用的 `sdk-minimal` 是独立的 Profile。名字相近，改一边的设置不会自动改到另一边。

| 后端要做什么 | 可以从哪个 Profile 起步 |
| --- | --- |
| 给现有应用加几个指定的业务工具 | [`sdk-minimal`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-minimal/README.zh.md)，按需调整默认工具 |
| 要用现成的项目工具、技能、后台任务和子智能体 | [`sdk`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-app/README.zh.md) |
| 希望用户能切换 Web 版同款的五种预设 | [`sdk-preset`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-preset/README.zh.md)，新会话默认使用标准预设 |
| 只在脚本里执行一次任务，输出结果就退出 | [`headless`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/headless/README.zh.md)，加 `--json` 可逐行读取事件 |

Web 版可以在[模型设置](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/guide/providers.zh.md)里选择 DeepSeek、OpenAI、Anthropic 等服务，或配置自己的网关。本文选的 `sdk-minimal` 自带 DeepSeek 适配器。公司网关如果用另一种协议，还要配上对应的模型适配器，改模型名不会改变请求协议。

## 给 dsh 装上自己的工具

回到 `examples` 目录，安装运行时、Node.js 客户端和工具开发包，生成这次启动要用的配置。

```bash
npm ci
node setup.mjs
```

### 用 Cordis 注册统计函数

打开 `plugin.mjs`。文件里有两个名字，`extension-counter` 是 Cordis 插件名，`count_extensions` 是模型看到的工具名。一个插件可以注册好几个工具。

```javascript [plugin.mjs] wrap
import { isAbsolute } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { countExtensions } from './stats.mjs'

export const name = 'extension-counter'
export const inject = ['tools']

export function apply(ctx, { directory }) {
  if (!isAbsolute(directory)) throw new Error('请配置统计目录的绝对路径')

  ctx.tools.register(defineTool({
    name: 'count_extensions',
    description: '按格式统计资料库顶层的非隐藏普通文件，未列出的类型归为其他。',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      try {
        const counts = await countExtensions(directory)
        return JSON.stringify(counts)
      } catch {
        throw new Error('资料库统计失败，请检查数据源。')
      }
    },
  }))
}
```

`inject = ['tools']` 声明这个插件依赖工具注册表。等注册表就绪，Cordis 调用 `apply`。`ctx` 是 Cordis 传给插件的上下文，插件通过它访问其他服务，`ctx.tools.register(...)` 会把工具的用途、参数和执行方法登记进去。

**注册时不会读目录。** 模型发出 `count_extensions` 请求之后，dsh 才调用 `execute()`。它把统计结果转成 JSON 字符串，`output.render` 再把字符串交给模型。有关参数校验和返回值格式，可以对照[官方工具插件示例](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/develop/basic/tool.zh.md)。

用户已经选好了资料库，后台知道统计范围，所以把 `parameters` 留空。模型可以请求统计，不能在请求里另传一个目录。

### 只装一个新工具，还不够

`setup.mjs` 生成的 `cordis.yml` 是一份 **Patch**，也就是启动时叠加到 Profile 上的配置补丁。下面用示意路径代替了本机的绝对路径，下载包会自动生成实际值。

```yaml [cordis.yml] wrap
- id: persistent-bash
  disabled: true
- id: persistent-pwsh
  disabled: true
- id: tool-fs
  disabled: true
- id: sandbox-policy
  config:
    mode: read-only
- insert:
    - id: extension-counter
      name: "/app/examples/plugin.mjs"
      config:
        directory: "/app/examples/sample"
```

前两项分别关闭 Bash 和 PowerShell，第三项关掉这份配置里的读图工具。`sdk-minimal` [默认提供高权限终端和读图能力](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-minimal/README.zh.md)，只把沙箱改成只读，终端依然可能列出文件名。所以这里先移除不用的工具，再把文件写入策略收紧，最后用 `insert` 挂上统计插件。

`apply(ctx, { directory })` 里的 `directory` 就来自最后这段 `config`。以后要查另一个目录，比如 `examples` 旁边已有的 `reports` 目录，执行 `node setup.mjs ../reports`，新进程就会使用新的数据源。换回示例目录时再执行 `node setup.mjs`。

这个版本按 `id` 覆盖已有条目时，后写的 `config` 会[整体替换原值](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/develop/basic/publish.zh.md)，不会逐个合并里面的字段。改插件参数前，先看原配置里还有哪些值需要保留。

`stats.mjs` 直接调用 Node.js 的 `readdir`，它能读哪些目录，取决于运行 dsh 的系统账号。dsh 的[进程沙箱](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/sandbox.zh.md)不会自动包住任意插件代码。这里只加载自己信任的插件，给进程分配的文件权限也应尽量小。

## 从 Python 或 Node.js 发起查询

![两种 SDK 都会启动 dsh 子进程，通过标准输入输出交换 JSON-RPC 消息。](/figures/deepseek-harness/sdk.webp)

Python 后端可以直接使用官方 Python SDK，不必为这个插件再搭一个 Node.js 服务。两种 SDK 都能启动 dsh，插件运行在 dsh 进程里。这个例子让两种语言共用刚才通过 npm 安装的运行时。

准备好 [DeepSeek API Key](https://platform.deepseek.com/api_keys)。在 Bash 或 Zsh 里先执行下面这行，再粘贴密钥并回车。输入不会回显。

```bash wrap
read -rs DEEPSEEK_API_KEY && export DEEPSEEK_API_KEY
```

以下两种客户端任选一个。它们默认使用 [`deepseek-flash`](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)，会产生模型调用费用。请先使用示例数据。除了问题和工具结果，模型还可能收到会话的工作目录等上下文。

::tab
---
tabs: [Python, Node.js]
active: 1
---
#tab1
使用 Python 3.10 或更高版本。在 `examples` 目录执行这些命令。这里通过 `dsh_bin` 指定现有运行时，因此只单独安装 [Python 客户端](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/python/sdk/README.zh.md) 和校验依赖。

```bash wrap
python3 -m venv .venv
. .venv/bin/activate
python -m pip install pydantic==2.14.4
python -m pip install --no-deps deepseek-harness-sdk==0.3.0rc2
python client.py
```

下面是 `client.py` 的完整代码。`DeepSeekHarness` 是官方 SDK 提供的类，`ask` 是示例封装的函数，已有的 Python 路由可以用 `from client import ask` 导入。

```python [client.py] wrap
import os
from pathlib import Path

from deepseek_harness import DeepSeekHarness

root = Path(__file__).resolve().parent


def ask(question, saved_id=None, on_progress=None):
    def progress(notification):
        if notification.method == "session.event" and on_progress:
            event = notification.payload["event"]["type"]
            if event in ("tool/call", "tool/result"):
                on_progress(event)

    with DeepSeekHarness(
        profile="sdk-minimal",
        cwd=str(root / "workspace"),
        dsh_bin=str(root / "node_modules/.bin/dsh"),
        dsh_home=str(root / ".dsh-home"),
        patches=(str(root / "cordis.yml"),),
        model=os.getenv("DSH_MODEL", "deepseek-flash"),
    ) as harness:
        session = (harness.resume_session(saved_id) if saved_id is not None
                   else harness.start_session())
        result = session.run(question, on_notification=progress)
        if result.finish_reason != "completed":
            raise RuntimeError(result.finish_reason)
        return {"sessionId": result.session_id, "answer": result.final_response}


if __name__ == "__main__":
    first = ask("请调用 count_extensions，按扩展名列出文件数。", on_progress=print)
    print(first["answer"])
    second = ask(
        "只看上次的结果，不要重新查询。哪种格式最多？占总数的多少？",
        first["sessionId"],
        on_progress=print,
    )
    print(second["answer"])
```

#tab2
前面的 `npm ci` 已经装好 [TypeScript SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/client/README.zh.md)。在 `examples` 目录直接运行客户端。

```bash
node client.mjs
```

下面是 `client.mjs` 的完整代码。`DeepSeekHarness` 来自官方 SDK。在另一个 ES 模块里，可以用 `import { ask } from './client.mjs'` 导入示例封装的函数。

```javascript [client.mjs] wrap
import { join } from 'node:path'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

const root = import.meta.dirname
const workspace = join(root, 'workspace')

export async function ask(question, savedId, onProgress) {
  const harness = new DeepSeekHarness({
    profile: 'sdk-minimal',
    cwd: workspace,
    processCwd: workspace,
    dshHome: join(root, '.dsh-home'),
    patches: [join(root, 'cordis.yml')],
    model: process.env.DSH_MODEL || 'deepseek-flash',
  })
  function onNotification({ method, params }) {
    if (method !== 'session.event') return
    const type = params.event.type
    if (type === 'tool/call' || type === 'tool/result') onProgress?.(type)
  }

  try {
    const session = savedId == null
      ? harness.session()
      : await harness.resumeSession(savedId)
    const result = await session.run(question, { onNotification })
    if (result.finishReason !== 'completed') throw new Error(result.finishReason)
    return { sessionId: result.sessionId, answer: result.finalResponse }
  } finally {
    await harness.close()
  }
}

if (import.meta.main) {
  const first = await ask('请调用 count_extensions，按扩展名列出文件数。', null, console.log)
  console.log(first.answer)
  const second = await ask(
    '只看上次的结果，不要重新查询。哪种格式最多？占总数的多少？',
    first.sessionId,
    console.log,
  )
  console.log(second.answer)
}
```
::

第一问要求调用工具，按格式列出数量。第二问明确要求只看上次的结果。示例目录里 Markdown 有 2 份，占 50%。两次调用都会打印工具事件。如果第二问又出现 `tool/call`，说明模型又发起了工具请求，光凭两次答案相同无法判断它有没有重查。

两次调用中间，脚本特意关掉了 dsh 进程。第二次只传问题和上一次返回的 `sessionId`，没有把统计结果重新拼进问题里。能接着问，靠的是 dsh 保存的会话。

### 三个目录，改错了会发生什么

| 设置 | 用途 | 这个例子里指向哪里 |
| --- | --- | --- |
| `config.directory` | 统计插件实际读取的数据源 | `sample/` |
| `cwd` | 智能体这次会话的工作目录 | `workspace/` |
| `dsh_home` 或 `dshHome` | dsh 配置和会话记录所在的位置 | `.dsh-home/` |

如果你把 `cwd` 改成报表目录，结果还是两份 Markdown，原因就在第一行。统计插件读的是启动补丁传给它的 `directory`。反过来，换了 `dshHome`，即便还记得会话编号，新进程也可能找不到原对话。

还有一条容易漏看的配置是 `patches`。`setup.mjs` 只负责写出文件，真正让这份补丁生效的是 SDK 启动时传入的 `cordis.yml` 路径。少了这一项，dsh 会照常启动，却不会注册 `count_extensions`。

## 把查询接进已有业务系统

假设用户在资料库的第 42 号对话里发了一条消息。浏览器提交问题和业务会话编号就够了。后端根据登录用户查出对话 42 绑定的资料库，确认他现在仍有阅读权限，再决定用哪个 dsh 会话。

### 现有统计接口可以继续用

为了让示例能在电脑上独立运行，`countExtensions` 才去读目录。真正的资料库往往已经把文件类型存在数据库里。假设文件表中有 `library_id` 和 `extension` 两列，原来的统计接口可能只做了这样一次查询。

```sql [资料库服务中的聚合查询] wrap
SELECT CASE
         WHEN LOWER(extension) IN ('.md', '.csv', '.py', '.pdf', '.docx', '.xlsx')
           THEN LOWER(extension)
         ELSE '其他'
       END AS file_type,
       COUNT(*) AS file_count
FROM documents
WHERE library_id = :library_id
GROUP BY 1
```

这里假定扩展名带点，每行代表一份文档。`library_id` 由业务服务校验权限后绑定。查询只返回允许展示的格式和数量，整个过程都不需要把文件名传给模型。

接入数据库后，`setup.mjs` 不再需要用 `realpath` 和 `stat` 检查目录。把补丁里的 `config.directory` 换成服务端选定的 `config.libraryId`，插件用 `apply(ctx, { libraryId })` 接收这个编号。删掉本地路径检查，把工具描述改成「按格式统计当前资料库的文档数」。

假设项目里的 `reports` 客户端能调用上面的统计接口，插件的 `execute` 就可以这样改。

```javascript [plugin.mjs · 使用已有资料库服务时的写法] wrap
async execute() {
  try {
    const rows = await reports.countByExtension(libraryId)
    return JSON.stringify(Object.fromEntries(
      rows.map(row => [row.file_type, Number(row.file_count)])
    ))
  } catch {
    throw new Error('暂时无法获取资料库统计。')
  }
}
```

`parameters: {}` 仍然留空。用户可以问「只看 PDF 呢」，不需要把选择资料库的权限也交给模型。每次查询都由资料库服务校验调用权限。接口超时或拒绝访问时，向模型返回不含内部地址和凭据的失败信息。把异常处理成空结果，模型很可能会告诉用户「资料库里一个文件也没有」。

### 业务会话和 dsh 会话怎么对应

示例里的 `ask` 返回 `sessionId` 和 `answer`。以 Python 后端为例，已有路由可以这样用它。这里的 `conversations` 是业务系统自己的数据访问层。示例假定一条对话只关联一个已授权的资料库，执行环境已经按这个资料库配置好。

```python [业务路由示意 · 在服务端保存会话关联] wrap
from client import ask

def reply(user, conversation_id, question, push):
    chat = conversations.get_authorized(user, conversation_id)
    result = ask(question, chat.dsh_session_id, on_progress=push)
    conversations.save_session_id(chat.id, result["sessionId"])
    return {"answer": result["answer"]}
```

第一次请求时，`dsh_session_id` 为空，SDK 创建会话。第二次请求先查到原来的编号，再调用 `resume_session(id)`。Node.js 的对应方法是 `await harness.resumeSession(id)`。如果一直复用同一个进程，可以保留当前会话对象，省去每次启动和加载插件的开销。

**换资料库时也要换会话。** 比如用户从 A 切换到 B，只改插件的数据源，A 的统计结果还留在历史里。新问题一旦引用「刚才的结果」，模型就可能把两个库的数据混在一起。

下载包按单个可信工作区设计，`setup.mjs` 会覆盖同一份配置。多人同时使用时，不要在请求里反复改这份文件。可以按权限范围分配独立的配置和运行目录，同一会话上的消息排队处理。对话编号只用来找记录，每次读取、追问或停止任务仍要校验权限。

### 页面显示进度，后端处理审批

SDK 通过标准输入输出（stdio）和子进程双向收发 [JSON-RPC 消息](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/protocol/README.zh.md)。调用 `run()` 后，后端可以一边等最终结果，一边接收 `session.event` 通知。示例把进度简化成 `tool/call` 和 `tool/result` 两个名字，传给 `on_progress` 或 `onProgress`。上面的 `push` 可以把它们通过 SSE 推送给页面。

如果页面要显示每次调用的成败，得在客户端把事件名和结果一起留下。Python 从 `notification.payload["event"]` 取原始事件，Node.js 从 `params.event` 取。用调用记录的 `data.callId` 匹配结果里的 `data.message.toolCallId`，再读 `data.message.isError`。`completed` 表示这一轮正常结束，模型也有可能没调用工具就给出了回答。

统计插件只做查询，不会弹出审批。以后加上「发布报表」这样的写操作，可以在支持审批的配置里接入 [`approval/request`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/client/README.zh.md)。这是 dsh 反过来向后端发的请求。后端要在 `run()` 结束前把操作交给有权限的人确认，再把决定回给 dsh。等拿到最终回答才处理审批，两边就会一直等下去。

## Agent Loop 如何处理一次查询

一次提问，模型可能收到两次请求。第一次，它拿到用户的问题和工具说明，决定调用 `count_extensions`。第二次，它才看见那三组统计。

![Agent Loop 组装上下文并请求模型，遇到工具调用时执行工具、写回结果，再决定下一步。](/figures/deepseek-harness/runtime-loop.webp)

dsh 把从接收输入到本轮工作结束称为 **Turn**。一次模型请求和它引出的工具调用算一个 **Step**。按上面的过程，第一次提问占一个 Turn，里面有两个 Step。后来追问 Markdown 占比，又开了一轮。只要上一轮的统计还在上下文里，模型就可以直接回答。

负责推进这几步的 [Agent Loop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/agent-lifecycle.zh.md) 也是 Cordis 插件。每一步开始时，它确定本步用的模型和工具清单，再组装指令、项目上下文和历史消息。模型生成过程中刚注册的工具，要到下一步才有机会被选进来。同一步发生重试时，沿用原来的模型和工具选择。[步骤与重试机制](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/architecture.zh.md#turn-flow)

### 插件在哪儿拦住一次操作

把统计扩展成「生成并发布周报」以后，查询和发布的权限就不同了。查询可以直接执行，发布前需要人看一眼。这个检查应该放在工具执行之前。

![调用请求先记入会话。策略要求审批时，等用户决定后再记录执行结果或拒绝原因。](/figures/deepseek-harness/guards.webp)

| 插件需要做的事 | 适合接入的位置 |
| --- | --- |
| 在发布之前检查权限，必要时拒绝 | [`tools/pre-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/tool-execution-pipeline.zh.md)，参与本次执行决策 |
| 在工作台上切换忙碌和空闲状态 | `agent/status`，关注当前状态 |
| 重建当时的执行轨迹 | 订阅 `session/event`，读取已经写入会话的 `tool/call` 和 `tool/result` |

如果插件只订阅了历史事件，即使看到了「准备发布」也没有参与放行决定。对需要人工确认的操作，[审批策略](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/approval.zh.md)中的 `ask` 可以发起询问，`never` 会拒绝这类请求。要限制命令实际能写哪些文件，还得设置执行环境的权限。

一个 Step 里也可能同时查询几份统计。[工具调度器](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/tools.zh.md)允许标明可并行的调用一起跑，遇到独占操作就等前面的调用结束。工具完成有快慢，结果仍按模型提出调用的顺序写回。

## 为什么昨天是 50%，今天还是 50%

往 `sample/` 里再放一份 `more.md`，运行 `node stats.mjs`。现在五份文件里有三份 Markdown，占比变成了 60%。重新运行 `client.py` 或 `client.mjs` 会新建会话，第一问就会查到这组新数字。

如果恢复昨天的会话，只问「刚才算出来是多少」，回答 50% 完全合理。要知道现在的占比，得重新调用工具。**恢复会话能找回上次查到的数字，不能替你刷新数据。**

![实时进度和会话历史。页面能立即显示生成中的内容，重开会话则从已保存的记录中读取。](/figures/deepseek-harness/session.webp)

[Session](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/session.zh.md) 是按顺序追加的会话记录。用户输入、模型回答、工具调用和返回值都会留下记录。`sdk-minimal` 把它们存在 `.dsh-home/sessions/` 下。进程退出后，恢复接口从这里读回历史，原来运行中的 Shell 或后台进程不会一起回来。

有时页面明明能展开去年的一份长报告，模型却说不出里面的某一行。页面可以查整份会话记录，模型每次收到的是从中选出的上下文。开启[上下文压缩](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/compaction.zh.md)后，旧工具输出可能被裁剪，较早的对话也可能只剩摘要。需要复核的业务数字，最好让查询接口一起返回统计时间和数据版本。

如果想从昨天的统计开始，分别起草两版周报，可以从那个位置分叉出新会话。之后两段历史各自追加，但仍可能共用同一个工作目录。两边都要写文件时，记得分配不同的输出路径。

::folding{title="插件在任务进行中收到新消息时，怎么安排下一步"}
dsh 的[收件箱](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/core.zh.md)区分三种输入。比如报表系统临时发来一条「今天的数据只更新到中午」，可以用 `inject` 把它作为背景放进下一次模型请求，空闲的智能体不会因此启动。

如果用户要求当下就调整统计口径，`steer` 会把要求交给下一个可以领取输入的步骤。需要等当前工作结束再开始的事，用 `followup` 排进下一轮。已经执行的操作不会因补充消息而撤销。
::

## 从查询工具到定时周报

只做资料库问答，前面的插件已经够用。要把它扩展成每周自动发一份报告，通常会陆续用到 dsh 的其他插件。`sdk-minimal` 并没有默认加载下面的整套能力，可以从 `sdk` 或 Web 工作台的配置开始选。

### 哪些东西适合写成插件

周报里要列哪几项、怎样标注统计时间，可以写进 [Skill](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/skills.zh.md)，让团队复用同一份工作说明。如果资料库本来就通过 [MCP（模型上下文协议）](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/mcp.zh.md)提供了符合权限要求的统计工具，接入现有服务即可。像前面这样，需要把已有函数注册成原生工具，或者在发布前增加检查，才用得上 Cordis 插件。

如果报表经常要把几种查询结果临时组合起来，还可以用 [PTC（程序化工具调用）](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/core/tool-registry-ptc/README.zh.md)。模型通过 `run_code` 提交程序，程序调用工具、分组、排序，最后只把汇总交给模型。固定的文件计数放在服务端做更简单。对有保密要求的数据，工具在返回之前就得过滤好，不能指望模型写的程序替你保密。

### 定时触发、后台执行和长期目标

每周一早上九点生成周报，交给 [Schedule](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/guide/schedule.zh.md) 按时向会话投递指令。后台显示「已投递」时，报告可能还没开始写。要是汇总需要二十分钟，[Job](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/jobs/jobs-local/README.zh.md) 可以让耗时命令在后台执行，智能体稍后再取输出。默认的本地 Job 依赖当前 dsh 进程，不能沿用示例里每次 `ask` 完就关闭进程的做法。

如果目标是「整理资料库，直到每个分类都有说明」，一次对话可能做不完。[计划模式](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/plan.zh.md)用来讨论怎么做，待办清单记录进展。[Goal](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/goal/goal-round-driver/README.zh.md) 可以在启用自动续行后跨轮次推进目标，直到完成、受阻或用完轮次额度。

### 多个智能体怎么分工

一份周报想同时看「存量分布」和「本周新增」，可以把两项调查委派给[子智能体](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/subagent.zh.md)，主智能体收齐结果再写总结。统计插件目前只看目录现状。要知道本周新增多少，还得给它接上带时间维度的查询接口。

![主智能体分派任务并汇总，子智能体分别执行。Team 模式额外提供一块共享任务板。](/figures/deepseek-harness/team.webp)

两项调查彼此独立时，普通委派就够了。等到有人需要先核定统计口径、其他成员才能开工，可以启用 [Team](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/team/agent-team/README.zh.md) 记录任务归属、状态和依赖。这个版本的新会话默认关闭 Team。Web 版可以在主会话的模型菜单里打开「使用智能体团队」。改派任务还要通知对应成员，更新任务板本身不会让空闲成员开始执行。

如果每周都按固定顺序跑，先并行查数据，再汇总，最后交给人审核，可以用 [Workflow](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/workflow.zh.md) 把启动和等待子智能体的顺序写成程序。负责审核的人最后看到的是哪份报告、有没有同意发布，仍然由业务系统记录。

开头那位用户接着问「剩下的都是什么格式」，助手看一眼上次的结果就能回答「一份 CSV，一份 Python 文件」。从目录迁到数据库以后，工具还叫 `count_extensions`，返回的仍是格式和数量。变的是数据从哪里查，聊天窗口和两种语言的客户端都可以照旧用。
