import type { Metadata } from "next";
import { blogConfig } from "@/blog.config";
import { defaultHomeLocale, locales, localePath, languageTag, type Locale, type LocaleAlternates } from "./i18n";
import { getPageMessages } from "./page-messages";
import { imageUrl } from "./image-assets";
import { getDiaryEntries, getDiaryPage } from "./diary";
import { getDiaryMessages } from "./diary-messages";

export const siteDescriptions: Record<Locale, string> = {
  zh: blogConfig.description,
  en: "Altria’s personal blog about frontend development, technology and the little things in life.",
  ja: "フロントエンド開発、技術の探求、日々の小さな出来事を綴る Altria の個人ブログ。",
};
export function metadataAlternates(locale: Locale, paths: LocaleAlternates, fallback: Locale = "zh") {
  return {
    canonical: paths[locale],
    languages: {
      ...Object.fromEntries(locales.filter((item) => paths[item]).map((item) => [languageTag(item), paths[item]!])),
      ...(paths[fallback] ? { "x-default": paths[fallback] } : {}),
    },
    types: { "application/rss+xml": localePath("/rss.xml", locale) },
  };
}
export function pageMetadata(page: "home" | "about" | "footprints", locale: Locale): Metadata {
  const path = page === "home" ? "/" : `/${page}`;
  const t = getPageMessages(locale);
  const title = page === "home" ? undefined : t[page].title;
  const description = page === "home" ? siteDescriptions[locale] : t[page].description(blogConfig.author);
  return {
    // The feed renders its own title alongside the active client-side filters.
    title,
    description,
    alternates: metadataAlternates(
      locale,
      Object.fromEntries(locales.map((item) => [item, localePath(path, item)])),
      page === "home" ? defaultHomeLocale : "zh",
    ),
    openGraph: {
      type: "website", title: title ?? blogConfig.title, description,
      siteName: blogConfig.title, url: localePath(path, locale),
      locale: { zh: "zh_CN", en: "en_US", ja: "ja_JP" }[locale],
      images: [{ url: imageUrl("/images/mountains.jpg"), width: 1000, height: 667, alt: blogConfig.title }],
    },
  };
}

export function diaryMetadata(locale: Locale, pageValue?: string | string[]): Metadata {
  const current = getDiaryPage(getDiaryEntries(undefined, locale), pageValue);
  if (!current) return { robots: { index: false, follow: false } };
  const t = getDiaryMessages(locale);
  const pagePath = (language: Locale) => `${localePath("/diary", language)}${current.page > 1 ? `?page=${current.page}` : ""}`;
  // A paginated alternate is valid only when that language has the requested page.
  const paths = Object.fromEntries(locales.filter((language) =>
    getDiaryPage(getDiaryEntries(undefined, language), String(current.page)),
  ).map((language) => [language, pagePath(language)]));
  const title = current.page === 1 ? t.title : `${t.title} · ${t.pageLabel(current.page, current.totalPages)}`;
  return {
    title,
    description: t.description,
    alternates: metadataAlternates(locale, paths),
    openGraph: {
      type: "website", title, description: t.description,
      siteName: blogConfig.title, url: pagePath(locale),
      locale: { zh: "zh_CN", en: "en_US", ja: "ja_JP" }[locale],
    },
  };
}
