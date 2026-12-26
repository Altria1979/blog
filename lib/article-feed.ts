import { categoryLabel, tagLabel, type Locale } from "./i18n";
import { getMessages } from "./messages";

const pageSize = 10;

export function articleFeedTitle(
  locale: Locale,
  siteName: string,
  { category, tag, page = 1 }: { category?: string; tag?: string; page?: number } = {},
) {
  const parts = [];
  if (category) parts.push(categoryLabel(category, locale));
  if (tag) parts.push(`#${tagLabel(tag, locale)}`);
  if (page > 1) parts.push({ zh: `第 ${page} 页`, en: `Page ${page}`, ja: `${page} ページ目` }[locale]);
  const { posts } = getMessages(locale);
  return parts.length ? [...parts, posts].join(" · ") : `${posts} · ${siteName}`;
}

export function articlePage(itemCount: number, query: string | null) {
  const pageCount = Math.max(1, Math.ceil(itemCount / pageSize));
  const requested = Number(query);
  const page = Number.isInteger(requested) && requested > 0
    ? Math.min(pageCount, requested)
    : 1;
  return { page, pageCount, start: (page - 1) * pageSize, end: page * pageSize };
}

export function paginationItems(page: number, pageCount: number): (number | "ellipsis")[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
  const start = Math.max(1, Math.min(page - 2, pageCount - 4));
  const end = Math.min(pageCount, start + 4);
  const items: (number | "ellipsis")[] = [];
  if (start > 1) items.push(1);
  if (start > 2) items.push("ellipsis");
  for (let number = start; number <= end; number++) items.push(number);
  if (end < pageCount - 1) items.push("ellipsis");
  if (end < pageCount) items.push(pageCount);
  return items;
}
