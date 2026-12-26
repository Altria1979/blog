"""Python 3.10+ · 仅用于自己独占的本机 Alma 测试会话。"""

import http.client
import json
import os
import re
import sys
import time

QUESTION = "请只用一句话解释什么是上下文窗口。不要调用工具，也不要读写文件。"


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"[A-Za-z0-9_-]+", sys.argv[1]):
        sys.exit("用法：python3 ask.py <threadId>")
    thread_id = sys.argv[1]
    port = os.getenv("ALMA_PORT", "23001")
    if not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535:
        sys.exit("请检查 ALMA_PORT。")
    path = f"/api/threads/{thread_id}"
    deadline = time.monotonic() + 120

    def request(suffix, data=None):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        conn = http.client.HTTPConnection("127.0.0.1", int(port), timeout=min(10, remaining))
        try:
            if data is None:
                conn.request("GET", path + suffix)
            else:
                conn.request("POST", path + suffix, json.dumps(data), {"Content-Type": "application/json"})
            response = conn.getresponse()
            if response.status == 409:
                sys.exit("会话忙，未重发。")
            if response.status not in (200, 202):
                sys.exit(f"HTTP {response.status}，请先在 Alma 中核对会话。")
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    def status():
        code, result = request("/run-status?reply=1")
        if code != 200 or result.get("id") != thread_id or not isinstance(result.get("busy"), bool):
            sys.exit("无法确认会话状态。")
        return result

    before = status()
    if before["busy"]:
        sys.exit("这条会话还在运行，没有发送问题。")
    previous = (before.get("reply") or {}).get("messageId")

    # 仅发送一次。查询和发送之间，其他客户端仍可能抢先开始生成。
    code, sent = request("/send", {"text": QUESTION})
    if code == 200 and sent.get("steered") is True:
        sys.exit("问题已追加到正在执行的一轮，请回到 Alma 查看。")
    if code != 202 or sent.get("started") is not True or sent.get("threadId") != thread_id:
        sys.exit("无法确认新的一轮是否启动，请在 Alma 中查看。")

    while True:
        result = status()
        if not result["busy"]:
            break
        time.sleep(1)

    if result.get("state") != "done":
        sys.exit(f"未正常完成，当前状态为 {result.get('state')}。")
    reply = result.get("reply") or {}
    if not reply.get("messageId") or reply["messageId"] == previous or not reply.get("text", "").strip():
        sys.exit("没找到新的文字回复，请在 Alma 中查看。")
    print(reply["text"])


if __name__ == "__main__":
    try:
        main()
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        sys.exit("请求超时、连接失败或响应异常。请查看原会话，勿直接重发。")
