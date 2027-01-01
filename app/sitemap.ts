import type { MetadataRoute } from "next";
import { blogConfig } from "@/blog.config";
import { getPosts, getTranslationManifest } from "@/lib/posts";
import { defaultHomeLocale, locales, localePath, type LocaleAlternates } from "@/lib/i18n";
import { metadataAlternates } from "@/lib/metadata";
import { getDiaryEntries } from "@/lib/diary";
import { getFootprints } from "@/lib/footprints";

export default function sitemap(): MetadataRoute.Sitemap {
  const manifest = getTranslationManifest();
  const latestDate = getPosts()[0]?.date || blogConfig.established;
  const latestFootprint = getFootprints().entries.at(-1)?.date;
  const absolute = (paths: LocaleAlternates) => Object.fromEntries(Object.entries(paths).map(([lang, path]) => [lang, new URL(path, blogConfig.url).href]));
  return locales.flatMap((locale) => [
    ...["/", "/footprints", "/about"].map((path) => ({
      url: new URL(localePath(path, locale), blogConfig.url).href,
      lastModified: path === "/footprints" ? latestFootprint : latestDate,
      alternates: {
        languages: metadataAlternates(
          locale,
          absolute(Object.fromEntries(locales.map((item) => [item, localePath(path, item)]))),
          path === "/" ? defaultHomeLocale : "zh",
        ).languages,
      },
    })),
    {
      url: new URL(localePath("/diary", locale), blogConfig.url).href,
      lastModified: getDiaryEntries(undefined, locale)[0]?.date || blogConfig.established,
      alternates: { languages: metadataAlternates(locale, absolute(Object.fromEntries(locales.map((item) => [item, localePath("/diary", item)])))).languages },
    },
    ...getPosts(undefined, locale).map((post) => {
      const path = localePath(`/posts/${post.slug}`, locale);
      return {
        url: new URL(path, blogConfig.url).href, lastModified: post.date,
        alternates: { languages: metadataAlternates(locale, absolute(manifest[path])).languages },
      };
    }),
  ]);
}
