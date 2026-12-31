import assert from "node:assert/strict";
import test from "node:test";
import { getPhotoAlbum } from "../lib/article-images.ts";
import { parseMarkdown } from "../lib/markdown.ts";

test("photo-album preserves all 100 Markdown images in source order across paragraphs", () => {
  const photos = Array.from({ length: 100 }, (_, i) => ({ src: `/images/diary/${i + 1}.webp`, alt: `第 ${i + 1} 张` }));
  const body = photos.map(({ src, alt }, i) => `${i % 10 === 0 ? "\n" : ""}![${alt}](${src})`).join("\n");
  const [album] = parseMarkdown(`::photo-album{audio="/media/album.m4a"}\n${body}\n::`);
  assert.ok(album.type === "component" && album.name === "photo-album");
  assert.deepEqual(getPhotoAlbum(album.children, album.props.audio), { photos, audio: "/media/album.m4a" });
});

test("dated album paragraphs keep single and grouped pages, dimensions and dates", () => {
  const [album] = parseMarkdown(`::photo-album
![雾](/images/001.webp "2026-01-05"){width="1260" height="1680"}

![雪](/images/002.webp "2026-01-06"){width="1680" height="1260"}
![灯](/images/003.webp "2026-01-07"){width="800" height="800"}
![树](/images/004.webp "2026-01-08"){width="900" height="1200"}

![夜](/images/005.webp "2026-12-26")
::`);
  assert.ok(album.type === "component" && album.name === "photo-album");
  assert.deepEqual(getPhotoAlbum(album.children, album.props.audio)?.photos, [
    { src: "/images/001.webp", alt: "雾", date: "2026-01-05", page: 0, wide: false },
    { src: "/images/002.webp", alt: "雪", date: "2026-01-06", page: 1, wide: true },
    { src: "/images/003.webp", alt: "灯", date: "2026-01-07", page: 1, wide: false },
    { src: "/images/004.webp", alt: "树", date: "2026-01-08", page: 1, wide: false },
    { src: "/images/005.webp", alt: "夜", date: "2026-12-26", page: 2, wide: false },
  ]);
});

test("any missing or invalid date keeps the entire album in the plain format", () => {
  for (const title of ["", ' "说明"', ' "2026-1-02"', ' "2026-02-29"', ' "2026-13-01"']) {
    const blocks = parseMarkdown(`![A](/a.jpg "2026-01-01")\n\n![B](/b.jpg${title})`);
    assert.deepEqual(getPhotoAlbum(blocks, undefined)?.photos, [{ src: "/a.jpg", alt: "A" }, { src: "/b.jpg", alt: "B" }]);
  }
});

test("a missing or invalid soundtrack still allows a silent photo album", () => {
  const photos = [{ src: "/a.jpg", alt: "" }, { src: "https://example.com/b.jpg", alt: "B" }];
  const blocks = parseMarkdown("![](/a.jpg) ![B](https://example.com/b.jpg)");
  for (const audio of [undefined, false, "javascript:alert(1)", "//other.test/a.mp3", "https://name:pass@example.com/a.mp3"]) {
    assert.deepEqual(getPhotoAlbum(blocks, audio), { photos, audio: undefined });
  }
});

test("incomplete, mixed, styled or unsafe albums fall back to normal Markdown rendering", () => {
  const pair = "![](/a.jpg) ![](/b.jpg)";
  for (const body of [
    "", "![](/a.jpg)", `${pair} 说明`, `${pair}\n\n## 标题`, `${pair}\n\n[![](/c.jpg)](/other)`,
    `${pair}\n\n![](/c.jpg){.icon}`, `${pair}\n\n![C](javascript:alert(1))`,
    `${pair}\n\n![C](relative.jpg)`, `${pair}\n\n![C](https://name:pass@example.com/c.jpg)`,
  ]) {
    assert.equal(getPhotoAlbum(parseMarkdown(body), undefined), undefined, body);
  }
});
