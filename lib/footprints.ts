import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { quarterOf } from "./footprint-calendar";
import { inlineText, parseMarkdown, splitContentSlots, splitMarkdownSections, type MarkdownBlock } from "./markdown";

export type FootprintEntry = {
  date: string;
  areas: string[];
  blocks: MarkdownBlock[];
};

function entryAreas(blocks: MarkdownBlock[]): string[] {
  const areas = new Set<string>();
  const items = blocks.flatMap((block) => block.type === "list" ? block.items.flat() : [block]);
  for (const block of items) {
    if (block.type !== "paragraph") continue;
    const lines = inlineText(block.children).trim().split("\n");
    for (const [index, line] of lines.entries()) {
      const area = line.match(/^\s*(日语|英语|工作|游戏|生活|随笔)\s*[:：]/)?.[1];
      if (area) areas.add(area);
      else if (index === 0) areas.add("随笔");
    }
  }
  return areas.size ? [...areas] : ["随笔"];
}

/** Explicit dates are already the author's chosen days, independent of publishing time. */
export function getFootprints(directory = join(process.cwd(), "content", "footprints")) {
  const entries: FootprintEntry[] = [];
  const goals: Record<string, string> = {};
  let files;
  try {
    files = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { entries, goals };
    throw error;
  }
  const months = files.filter((file) => file.isFile() && !file.name.startsWith(".") && file.name.endsWith(".md"));
  for (const name of months.map((file) => file.name).sort()) {
    const month = name.slice(0, -3);
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new Error(`${name}: 足迹文件名应为 YYYY-MM.md`);
    }
    const source = readFileSync(join(directory, name), "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const { preamble, sections } = splitMarkdownSections(source, 2);
    const header = preamble.trim();
    if (header) {
      const goal = header.match(/^季度目标\s*[:：][ \t]*(.+)$/)?.[1].trim();
      if (!goal) throw new Error(`${name}: 日期标题前仅可填写一行「季度目标：…」，每日记录以「## 1 日」开头`);
      const key = `${month.slice(0, 4)}-Q${quarterOf(month)}`;
      if (goals[key]) throw new Error(`${name}: ${key} 的季度目标重复`);
      goals[key] = goal;
    }

    const seen = new Set<string>();
    for (const { heading, content } of sections) {
      const day = heading.match(/^##\s+(\d{1,2})\s*日(?:\s+#+)?\s*$/)?.[1] ?? "";
      const date = `${month}-${day.padStart(2, "0")}`;
      const parsed = new Date(`${date}T00:00:00Z`);
      if (!day || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
        throw new Error(`${name}: 日期无效「${heading}」，请使用当月有效的「## 1 日」格式`);
      }
      if (seen.has(date)) throw new Error(`${name}: 日期重复 ${date}`);
      seen.add(date);
      const blocks = splitContentSlots(parseMarkdown(content)).body.filter((block) =>
        block.type !== "paragraph" || block.children.some((node) =>
          node.type !== "text" || node.value.replace(/<!--[\s\S]*?(?:-->|$)/g, "").trim(),
        ),
      );
      if (blocks.length) entries.push({ date, areas: entryAreas(blocks), blocks });
    }
  }
  entries.sort((first, second) => first.date.localeCompare(second.date));
  return { entries, goals };
}
