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
