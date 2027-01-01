<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 当前博客专用 Skill

本项目对齐 `blog.shinya.click` 的视觉、交互、内容迁移或还原审查时，使用 [$shinya-next-blog](.agents/skills/shinya-next-blog/SKILL.md)，按任务读取其 references。

该 Skill 保留 Altria 的资料、文章与现有 URL；评论、碎语、娱乐收藏暂缓。后续明确用户需求优先。使用它不自动扩大当前任务范围，也不授权接入作者服务或部署。

新增依赖须有用户明确请求；优先复用现有实现。上方 Next.js 指令与生成标记必须保留。

## 足迹写作

用户说「记一下今天的足迹」时，按北京时间凌晨 04:00 换日，凌晨 00:00 至 03:59 归前一天。指定日期时直接使用该日期。按[足迹写作指南](docs/footprints.md)追加到 `content/footprints/YYYY-MM.md` 对应日期下，同一天只用一个标题。仅记录用户提供的内容。
