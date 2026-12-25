# Codex App Server 客户端

从 Python 或 Node.js 调用 Codex，读取当前项目的启动代码，梳理配置加载顺序。代码只依赖标准库和 PATH 中的 Codex 可执行文件，适用于 Python 3.10+ 或 Node.js 18+。

## 运行

安装并配置 [Codex CLI](https://learn.chatgpt.com/docs/codex/cli)。示例按 [0.181.0-alpha.22](https://github.com/openai/codex/releases/tag/rust-v0.181.0-alpha.22) 编写。使用 OpenAI 模型时可用 `codex login` 登录。使用其他服务商时，按[百炼](https://help.aliyun.com/zh/model-studio/codex)或 [DeepSeek](https://api-docs.deepseek.com/zh-cn/quick_start/agent_integrations/codex/) 的文档配置 Responses API 和服务端密钥。

在解压后的 `clients` 目录打开终端，记下当前路径，再进入要分析的项目。命令会使用模型额度，代码片段和命令输出可能发送给模型服务。请选择允许使用的工作目录。

```bash
CLIENTS="$PWD"
cd "/你的项目绝对路径"
```

按所选语言运行 `python3 "$CLIENTS/demo.py"` 或 `node "$CLIENTS/demo.mjs"`。

## 在后端导入

将对应的客户端文件放到调用文件旁边。参考 `demo.py` 或 `demo.mjs` 导入下面的函数。

- Python 使用 `await run_turn(prompt, cwd=workspace)`，通过 `from client import run_turn` 导入。
- Node.js 使用 `await runTurn({ prompt, cwd: workspace })`，通过 `import { runTurn } from "./client.mjs"` 导入。

`workspace` 是后端为当前用户选定的项目绝对路径。每次调用执行一轮。返回值中的 `text` 是完整答复，`threadId` 标识会话，`turnId` 标识本轮。追问时，Python 传入 `thread_id`，Node.js 传入 `threadId`。应用先核对会话归属和工作区，执行端需要能访问原来的会话记录。

## 进度和停止

| 功能 | Python | Node.js |
| --- | --- | --- |
| 进度回调 | `on_event=publish` | `onEvent: publish` |
| 为本次调用创建信号 | `stop = asyncio.Event()` | `const controller = new AbortController()` |
| 调用时传入 | `stop=stop` | `signal: controller.signal` |
| 请求停止 | `stop.set()` | `controller.abort()` |

`publish` 是同步回调。`started` 事件提供会话和轮次编号，`command` 事件提供正在执行的命令条目编号，`delta` 事件的 `text` 是新增文字。正式答复取函数返回的 `text`。失败、超时或被中断时函数抛出异常。

客户端使用只读沙箱，拒绝额外授权，超时为 120 秒。人工审批、运行中追加指令和跨进程任务调度需要应用自行实现。详见 [App Server 协议](https://learn.chatgpt.com/docs/app-server)。
