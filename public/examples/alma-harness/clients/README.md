# 用 Python 或 Node.js 向 Alma 发一条消息

这两份脚本向本机 Alma 的一条已有会话提问「什么是上下文窗口」，然后把最新的文字回复打印到终端。任选一份即可，Python 3.10+ 或 Node.js 18+ 均只用标准库。

## 准备一条专用会话

1. 启动 [Alma Server](https://alma.now/docs/zh/guide/server)，配置好可用模型。脚本默认连 `127.0.0.1:23001`，如果服务使用其他本机端口，请先设置环境变量 `ALMA_PORT`。
2. 在 Alma 里新建一条测试会话，选好模型。请使用不含私人资料的独立工作区，在服务端限制工具与文件权限。问题中会要求模型不使用工具，真正的访问限制仍要由运行环境执行。调用会写入会话历史，可能消耗模型额度。
3. 如果装有 Alma CLI，可用 `alma threads` 查看最近的会话，用 `alma thread info <threadId>` 核对所选会话。运行期间，请让这条会话只服务这一个脚本。

在解压后的 `clients` 目录里，把下面的参数换成这条会话的 ID，运行其中一行。

```sh
python3 ask.py "你的会话ID"
node ask.mjs "你的会话ID"
```

## 为什么要先查状态

`GET /api/threads/{threadId}/run-status?reply=1` 返回整条会话的状态和最近一条助手回复。脚本先记住现有的 `reply.messageId`。如果 `busy` 为真，就不发送消息。

查询与发送之间仍可能有别的客户端开始工作。脚本只向 `POST /api/threads/{threadId}/send` 提交一次带 `text` 的 JSON 对象。

| 响应 | 脚本如何处理 |
| --- | --- |
| 202 且 `started: true` | 这一轮已受理，继续查询状态。 |
| 200 且 `steered: true` | 这条消息已追加到正在运行的一轮，回到原会话查看。 |
| 409 | 会话忙，停止发送。 |

新一轮开始后，脚本约每秒查一次。只有 `busy: false`、`state: "done"` 且回复 ID 已变化，才输出 `reply.text`。`error`、`stopped`、`idle` 或缺少新文字回复都不会被当成成功。

单次请求的超时设为 10 秒，整体等待预算约 2 分钟。脚本退出不会取消 Alma 正在执行的任务。连接失败或超时后，先查原会话再决定下一步，直接重发可能触发另一次执行。

## 使用范围

这两个接口没有给脚本独立的任务编号。比较回复 ID 可以排除旧消息，无法区分同时写入同一会话的多个调用者。接入多人系统时，后端要先校验会话归属，限制同一会话的并发写入，并隔离运行环境。请勿把 Alma 控制端口直接公开到互联网。

示例依据 Alma 公开提交 [e41fc31](https://github.com/yetone/alma/tree/e41fc31d3562406bacd6344a3b66081da82242f7) 的[消息发送](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/server.ts#L21746-L21862)和[会话状态](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/threadFanout.ts#L235-L285)编写。升级 Alma 时请核对当前版本的接口。
