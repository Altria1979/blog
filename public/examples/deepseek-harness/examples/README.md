# 给 DeepSeek Harness 加一个文件统计工具

`plugin.mjs` 注册了一个不接收参数的工具 `count_extensions`。它按扩展名统计指定目录顶层的普通文件，跳过隐藏文件、子目录和符号链接，不打开文件。工具只返回格式和数量。只列出 .md、.csv、.py、.pdf、.docx、.xlsx，其他后缀和无扩展名文件合并为「其他」，防止把文件名中最后一个点之后的自由文本发给模型。Python 和 Node.js 客户端用同一个插件。

## 准备运行环境

以下命令适用于 macOS 和 Linux，使用 [dsh 0.3.0-rc.2](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.3.0-rc.2)。建议使用 Node.js 24.22.3。该版本 dsh 支持 `^24.22.3 || >=26.13.1`。Python 示例也会使用本地 npm 安装的 dsh。

在解压后的 `examples` 目录打开终端。先用 `node stats.mjs` 直接调用业务函数，这一步只用 Node.js 标准库，无需模型密钥。四个样例文件中，Markdown 有两份，CSV 和 Python 各一份。输出里的键顺序可能不同。

```sh
node stats.mjs
```

接下来安装 dsh 和插件依赖，生成启动配置。

```sh
npm ci
node setup.mjs
```

`setup.mjs` 创建工作区 `workspace/`，生成的 `cordis.yml` 包含插件路径和统计目录的绝对路径。移动文件后请重新生成。补丁会关闭 `sdk-minimal` 默认提供的高权限 Shell 和读图工具，设置只读策略，再加载统计插件。只加载可信插件，插件本身能够以运行 dsh 的账号访问本机文件。只读策略不会自动限制插件直接调用的 Node.js 文件系统 API。

## 带进现有项目

- `stats.mjs` 中的 `countExtensions(directory)` 是业务函数。默认只读取目录项。如果你的资料库已经提供统计接口，可以在这里调用它。返回扩展名到非负整数的映射即可。接口报错时抛出异常，避免把失败当成空目录。
- `plugin.mjs` 注册工具，参数表留空。数据范围由服务端决定。接入真实接口时用已授权的资料库编号替换 `directory`，同步调整 `setup.mjs` 的配置和插件对配置的校验。不要把访问令牌写进配置文件、模型输入或工具结果。
- `client.py` 和 `client.mjs` 封装了 `ask`，可以在已有路由中导入。示例把进度回调简化成两种事件名。要展示每次执行结果，可以在回调里读取原始事件的 `data.message.isError`，并用 `data.message.toolCallId` 匹配发起调用时的 `data.callId`。
- dsh 的标准输出供 SDK 传输协议消息。插件要记录调试信息时请写入标准错误。

## 运行客户端

准备好 [DeepSeek API 密钥](https://platform.deepseek.com/api_keys)，在 Bash 或 Zsh 里执行这一行，再粘贴密钥并按回车。输入不会回显。

```sh
read -rs DEEPSEEK_API_KEY && export DEEPSEEK_API_KEY
```

示例默认使用 `deepseek-flash`，可以设置 `DSH_MODEL` 覆盖。运行客户端会消耗模型额度，工作路径、提问和工具返回的统计结果可能发给模型服务。下面任选一种语言。

### Node.js

```sh
node client.mjs
```

也可以在同目录下的另一个 `.mjs` 文件里调用。

```js
import { ask } from './client.mjs'

const first = await ask('请调用 count_extensions，按扩展名列出文件数。')
const second = await ask('其中 Markdown 占多少？', first.sessionId)
console.log(second.answer)
```

### Python

需要 Python 3.10 或更高版本。示例给 SDK 显式传入本地 `node_modules/.bin/dsh` 路径，所以这里单独安装客户端及其校验依赖，省去另一套运行时。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install pydantic==2.14.4
python -m pip install --no-deps deepseek-harness-sdk==0.3.0rc2
python client.py
```

也可以在同目录下的另一个 Python 模块里调用。

```python
from client import ask

first = ask("请调用 count_extensions，按扩展名列出文件数。")
second = ask("其中 Markdown 占多少？", first["sessionId"])
print(second["answer"])
```

## 换成自己的数据

原始目录 `sample/` 里有两份 Markdown、一份 Python 和一份 CSV，Markdown 占 50%。加一份 `more.md` 后重新执行脚本，占比应为 60%。客户端每次启动都新建会话，第二问用第一问的会话编号恢复。第二问如果又触发查询，终端还会再打印一组工具事件。

统计目录由 `cordis.yml` 的 `config.directory` 指定，和会话工作区 `cwd` 相互独立。如果已有报表目录与 `examples/` 同级，在 `examples/` 下运行 `node setup.mjs ../reports`，接着重新运行客户端。恢复示例数据源时，运行 `node setup.mjs`。换数据源后，请开启新会话。

## 后端使用

`ask` 接收问题、可选的历史会话 ID 和可选的进度回调，返回 `sessionId` 与 `answer`。每次调用都会启动并关闭 dsh 子进程，适合低频任务。传入 ID 时，通过恢复接口读取原会话。运行记录保存在 `.dsh-home/`，恢复时保留原工作区和数据目录。不要公开运行目录、生成的补丁或密钥。

示例用于一个受信任的工作区。上线时由后端校验用户权限、选择目录并保存业务会话与 dsh ID 的对应关系。不同权限范围独立配置，避免同时写同一份补丁或并发恢复同一会话。示例所用的默认 `sdk-minimal` 会把斜杠命令当成普通提示词。改用支持命令的配置时，后端也要限制允许执行的命令。

[Python SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/python/sdk/README.zh.md) · [TypeScript SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/client/README.zh.md) · [工具插件指南](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/develop/basic/tool.zh.md)
