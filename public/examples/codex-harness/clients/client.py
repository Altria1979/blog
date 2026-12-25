"""Python 3.10+，只依赖标准库和 PATH 中的 Codex CLI。无参数时只检查连接。"""
import argparse
import asyncio
import json
import os
import signal
import sys
from collections import deque
from contextlib import suppress


# 无人值守的只读客户端不代表用户批准请求。
REFUSALS = {
    "item/commandExecution/requestApproval": {"decision": "decline"},
    "item/fileChange/requestApproval": {"decision": "decline"},
    "item/permissions/requestApproval": {"permissions": {}},
    "mcpServer/elicitation/request": {"action": "decline", "content": None},
    "item/tool/requestUserInput": {"answers": {}},
    "execCommandApproval": {"decision": "abort"},
    "applyPatchApproval": {"decision": "abort"},
}


def check_stop(stop):
    if stop is not None and stop.is_set():
        raise RuntimeError("任务已取消，未启动轮次")


async def session(proc, prompt, cwd, thread_id, on_event, stop):
    async def send(**message):
        proc.stdin.write((json.dumps(message) + "\n").encode())
        await proc.stdin.drain()

    async def receive():
        while line := await proc.stdout.readline():
            msg = json.loads(line)
            if "method" not in msg or "id" not in msg:
                return msg
            # 反向请求可以穿插在普通响应和通知之间，必须用对方的 ID 回复。
            result = REFUSALS.get(msg["method"])
            if result is not None:
                await send(id=msg["id"], result=result)
            else:
                await send(id=msg["id"], error={"code": -32601, "message": "Method not supported"})
        raise RuntimeError("App Server 提前断开，请勿依赖增量输出")

    early = deque()

    async def call(number, method, **params):
        await send(id=number, method=method, params=params)
        while True:
            msg = await receive()
            if msg.get("id") == number:
                if "error" in msg:
                    raise RuntimeError(f"{method} 失败，错误码 {msg['error']['code']}")
                return msg["result"]
            if method == "turn/start":
                early.append(msg)  # 本轮通知可能先于 turn/start 的回包到达

    await call(1, "initialize", clientInfo={"name": "stdio_example", "version": "1.0"})
    await send(method="initialized", params={})
    # 这个版本遇到无效配置时仍能握手。先检查配置，不输出可能含有凭据的完整响应。
    try:
        config = (await call(5, "config/read"))["config"]
    except RuntimeError as error:
        raise RuntimeError("config/read 失败，请检查 config.toml 和 wire_api") from error
    if prompt is None:
        await call(2, "thread/list", limit=1)
        for key in ("model_provider", "model"):
            print(f"{key}={json.dumps(config.get(key))}", file=sys.stderr)
        return

    options = {"sandbox": "read-only", "approvalPolicy": "never"}
    check_stop(stop)
    if thread_id is not None:
        reply = await call(2, "thread/resume", threadId=thread_id, excludeTurns=True, **options)
        if reply["thread"]["id"] != thread_id:
            raise RuntimeError("恢复的会话与请求不一致")
    else:
        reply = await call(2, "thread/start", cwd=cwd, **options)
    for path in (reply["thread"]["cwd"], reply["cwd"]):
        if not os.path.isabs(path) or os.path.realpath(path, strict=True) != cwd:
            raise RuntimeError("会话与当前工作目录不一致")
    thread_id = reply["thread"]["id"]
    check_stop(stop)
    reply = await call(3, "turn/start", threadId=thread_id, input=[{"type": "text", "text": prompt}])
    turn_id = reply["turn"]["id"]
    on_event({"type": "started", "threadId": thread_id, "turnId": turn_id})

    # 即使暂时没有输出也能停止。读循环继续等本轮的实际终态。
    async def interrupt():
        await stop.wait()
        await send(id=4, method="turn/interrupt", params={"threadId": thread_id, "turnId": turn_id})

    watcher = None
    if stop is not None:
        if stop.is_set():
            await interrupt()
        else:
            watcher = asyncio.create_task(interrupt())
    streamed, skip, finals = {}, set(), set()
    try:
        while True:
            msg = early.popleft() if early else await receive()
            method, p = msg.get("method"), msg.get("params") or {}
            if p.get("threadId") != thread_id:
                continue
            if method == "turn/completed" and p["turn"]["id"] == turn_id:
                if p["turn"]["status"] != "completed":
                    raise RuntimeError(f"turn={p['turn']['status']}")
                break
            if p.get("turnId") != turn_id:
                continue
            if method == "item/agentMessage/delta" and p["itemId"] not in skip and p["delta"]:
                streamed.setdefault(p["itemId"], []).append(p["delta"])
                on_event({"type": "delta", "text": p["delta"]})
            elif method in ("item/started", "item/completed"):
                item = p["item"]
                if method == "item/started" and item["type"] == "commandExecution":
                    on_event({"type": "command", "itemId": item["id"]})
                if item["type"] != "agentMessage" or item.get("phase") not in (None, "final_answer"):
                    skip.add(item["id"])
                elif method == "item/completed":
                    finals.add((item["id"], item.get("text") or ""))
    finally:
        if watcher is not None:
            watcher.cancel()
            with suppress(asyncio.CancelledError):
                await watcher

    # 已经交给调用方的文本无法回滚，只补齐同一条终答中缺少的后缀。
    if len(finals) != 1:
        raise RuntimeError("缺少唯一终答，请勿依赖增量输出")
    item_id, text = finals.pop()
    prefix = "".join(streamed.get(item_id, []))
    if not text.strip() or streamed.keys() - {item_id} or not text.startswith(prefix):
        raise RuntimeError("终答为空或与增量冲突，请勿依赖增量输出")
    if len(prefix) < len(text):
        on_event({"type": "delta", "text": text[len(prefix):]})
    return {"threadId": thread_id, "turnId": turn_id, "text": text}


async def _run(prompt, cwd, thread_id=None, on_event=None, stop=None):
    proc = await asyncio.create_subprocess_exec(
        "codex", "app-server", "--listen", "stdio://", cwd=cwd,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, start_new_session=True, limit=16 * 1024 * 1024,
    )
    try:
        return await asyncio.wait_for(session(proc, prompt, cwd, thread_id, on_event, stop), timeout=120)
    finally:
        proc.stdin.close()
        try:
            await asyncio.wait_for(proc.communicate(), timeout=3)
        except asyncio.TimeoutError:
            if os.name == "posix":
                os.killpg(proc.pid, signal.SIGKILL)
            else:
                proc.kill()
            await proc.communicate()


async def run_turn(prompt, *, cwd, thread_id=None, on_event=None, stop=None):
    """在已授权的工作目录中执行一轮。on_event 是同步回调，stop 可传 asyncio.Event。"""
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("prompt 不能为空")
    if not isinstance(os.fspath(cwd), str) or not os.path.isabs(cwd) or not os.path.isdir(cwd):
        raise ValueError("cwd 必须是已存在的绝对目录")
    if thread_id is not None and (not isinstance(thread_id, str) or not thread_id.strip()):
        raise ValueError("thread_id 必须是非空字符串")
    if stop is not None and not isinstance(stop, asyncio.Event):
        raise TypeError("stop 需要 asyncio.Event")
    if on_event is not None and not callable(on_event):
        raise TypeError("on_event 需要同步回调函数")
    check_stop(stop)
    if on_event is None:
        on_event = lambda event: None
    return await _run(prompt, os.path.realpath(cwd, strict=True), thread_id, on_event, stop)


async def main(args):
    if args.prompt is None:
        await _run(None, os.getcwd())
        print("thread/list OK", file=sys.stderr)
        return

    needs_newline = False

    def display(event):
        nonlocal needs_newline
        if event["type"] == "started":
            print(f"threadId={event['threadId']}", file=sys.stderr)
        elif event["type"] == "delta":
            print(event["text"], end="", flush=True)
            needs_newline = not event["text"].endswith("\n")

    try:
        await run_turn(args.prompt, cwd=os.getcwd(), thread_id=args.resume, on_event=display)
    finally:
        if needs_newline:
            print(flush=True)
    print("turn=completed", file=sys.stderr)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prompt", help="运行一轮，默认只检查连接")
    parser.add_argument("--resume", metavar="ID", help="恢复指定线程，需要同时提供 --prompt")
    args = parser.parse_args()
    if args.resume is not None and (not args.resume or not args.prompt):
        parser.error("--resume 需要线程 ID 和 --prompt")
    try:
        asyncio.run(main(args))
    except asyncio.TimeoutError:
        raise SystemExit("等待 App Server 超时，请勿依赖增量输出")
    except RuntimeError as error:
        raise SystemExit(str(error))
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit("请检查 Codex CLI、连接和协议版本")
