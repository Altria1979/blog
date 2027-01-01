import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getFootprints } from "../lib/footprints.ts";
import { parseMarkdown } from "../lib/markdown.ts";

function read(files: Record<string, string>) {
  const directory = mkdtempSync(join(tmpdir(), "altria-footprints-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(directory, name), source);
    return getFootprints(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("quarterly goals stand alone without generating days or carrying into later quarters", () => {
  const { entries, goals } = read({
    "2027-01.md": "季度目标：日语 N2、雅思总分 6.0",
    "2027-02.md": "",
    "2027-04.md": "## 1 日\n\n休息。",
    "2028-01.md": "季度目标：旅行\n\n## 8 日",
    ".hidden.md": "不显示",
    "notes.txt": "不显示",
  });
  assert.deepEqual(goals, { "2027-Q1": "日语 N2、雅思总分 6.0", "2028-Q1": "旅行" });
  assert.deepEqual(entries.map(({ date }) => date), ["2027-04-01"]);
  assert.deepEqual(read({}), { entries: [], goals: {} });
});

test("only nonempty dated entries count, sorted by the author's date across months", () => {
  const { entries } = read({
    "2027-03.md": "## 21 日\r\n日语：单词\r\n\r\n日语：语法\r\n游戏：瓦\r\n\r\n## 19日\r\n\r\n## 7 日\r\n好好睡了一觉。\r\n\r\n## 1 日\r\n<!-- 留空 -->",
    "2027-02.md": "## 28日\n\n**英语**：听力\n\n工作: 调整界面。\n\n生活：散步。\n\n无前缀的感想。",
    "2028-02.md": "## 29 日\n\n游戏：三角洲。",
  });
  assert.deepEqual(entries.map(({ date, areas }) => [date, areas]), [
    ["2027-02-28", ["英语", "工作", "生活", "随笔"]],
    ["2027-03-07", ["随笔"]],
    ["2027-03-21", ["日语", "游戏"]],
    ["2028-02-29", ["游戏"]],
  ]);
});

test("date headings in nested Markdown and fenced code stay inside the entry", () => {
  const first = "日语：复习了**使役形**。[^note]\n\n> ## 2 日\n\n```md\n## 3 日\n```\n\n[^note]: 先看词尾。";
  const second = "工作：改了 [文档](javascript:noop)。[^note]\n\n[^note]: 发布了。";
  const { entries } = read({ "2027-02.md": `## 1 日\n\n${first}\n\n## 4 日\n\n${second}` });
  assert.deepEqual(entries.map(({ date }) => date), ["2027-02-01", "2027-02-04"]);
  assert.deepEqual(entries.map(({ blocks }) => blocks), [parseMarkdown(first), parseMarkdown(second)]);
});

test("zero-padded headings and quick bullet notes preserve the date and deduplicate topics", () => {
  const body = "- 日语：单词\n- 日语：语法\n- 工作：写代码";
  const { entries, goals } = read({ "2027-08.md": `季度目标：散步\n\n## 01 日\n\n${body}` });
  assert.deepEqual(goals, { "2027-Q3": "散步" });
  assert.deepEqual(entries, [{ date: "2027-08-01", areas: ["日语", "工作"], blocks: parseMarkdown(body) }]);
});

test("malformed months, impossible dates, repeated days and conflicting goals identify the offending file", () => {
  for (const filename of ["2027-00.md", "2027-13.md", "2027-1.md", "0000-01.md"]) {
    assert.throws(() => read({ [filename]: "" }), (error: Error) => error.message.includes(filename));
  }
  for (const day of ["0 日", "29 日", "31 日", "320 日", "2/3"]) {
    assert.throws(() => read({ "2027-02.md": `## ${day}\n\n随笔` }),
      (error: Error) => error.message.includes("2027-02.md") && error.message.includes(day));
  }
  assert.throws(() => read({ "2027-03.md": "## 3 日\n\n## 03日\n\n重复" }), /2027-03\.md.*2027-03-03/);
  assert.throws(() => read({ "2027-01.md": "季度目标：甲", "2027-03.md": "季度目标：乙" }), /2027-03\.md.*2027-Q1/);
  assert.throws(() => read({ "2027-03.md": "忘了写日期" }), /2027-03\.md/);
});
