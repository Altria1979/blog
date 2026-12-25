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
