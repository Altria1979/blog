export const locales = ["zh", "en", "ja"] as const;
export type Locale = (typeof locales)[number];
export const defaultHomeLocale: Locale = "ja";
export type LocaleAlternates = Partial<Record<Locale, string>>;
export type TranslationManifest = Record<string, LocaleAlternates>;

export function isLocale(value: string): value is Locale {
  return locales.some((locale) => locale === value);
}

export function languageTag(locale: Locale): string {
  return { zh: "zh-CN", en: "en", ja: "ja" }[locale];
}

function isHomePath(path: string) {
  return /^\/(?:[?#]|$)/.test(path);
}

export function splitLocalePath(path: string): { locale: Locale; path: string } {
  const match = path.match(/^\/(zh|en|ja)(?=\/|\?|#|$)/);
  if (!match) return { locale: "zh", path };
  const rest = path.slice(match[0].length);
  const base = rest.startsWith("/") ? rest : `/${rest}`;
  if (match[1] === "zh" && !isHomePath(base)) return { locale: "zh", path };
  return { locale: match[1] as Locale, path: base };
}

/** Reserve / for language selection. Only the Chinese homepage needs a prefix. */
export function localePath(path: string, locale: Locale): string {
  const base = splitLocalePath(path).path;
  if (isHomePath(base)) return `/${locale}${base.slice(1)}`;
  return locale === "zh" ? base : `/${locale}${base}`;
}

export function getLocaleAlternates(pathname: string, manifest: TranslationManifest): LocaleAlternates {
  let path: string;
  try { path = decodeURI(pathname).replace(/\/$/, "") || "/"; } catch { return {}; }
  if (manifest[path]) return manifest[path];
  const base = splitLocalePath(path).path;
  if (!["/", "/diary", "/footprints", "/about"].includes(base)) return {};
  return Object.fromEntries(locales.map((locale) => [locale, localePath(base, locale)]));
}

/** Diary translations have independent page counts and content anchors. */
export function localeSwitchUrl(targetPath: string, search: string, hash: string): string {
  if (splitLocalePath(targetPath).path.replace(/\/$/, "") !== "/diary") return `${targetPath}${search}${hash}`;
  const params = new URLSearchParams(search);
  params.delete("page");
  const query = params.toString();
  return `${targetPath}${query ? `?${query}` : ""}`;
}

const labels: Record<string, [string, string]> = {
  技术: ["Technology", "技術"], 日常: ["Daily life", "日常"],
  随笔: ["Essays", "随筆"], 笔记: ["Notes", "ノート"],
  博客: ["Blog", "ブログ"], 生活: ["Life", "暮らし"],
  年终总结: ["Year in review", "一年の振り返り"], 工作: ["Work", "仕事"],
  写作: ["Writing", "文章"], 音乐: ["Music", "音楽"],
  摄影: ["Photography", "写真"], 自然: ["Nature", "自然"],
  前端: ["Frontend", "フロントエンド"], 设计: ["Design", "デザイン"],
  学习: ["Learning", "学習"], 阅读: ["Reading", "読書"],
  前端开发: ["Frontend development", "フロントエンド開発"],
  "VRM 模型设计": ["VRM model design", "VRM モデルのデザイン"],
  全栈开发: ["Full-stack development", "フルスタック開発"],
  实时语音: ["Real-time voice", "リアルタイム音声対話"],
  "AI 外呼": ["AI outbound calling", "AI による自動架電"],
  "语音 Agent": ["Voice agents", "音声エージェント"],
  系统架构: ["System architecture", "システムアーキテクチャ"],
  工作流编排: ["Workflow orchestration", "ワークフロー設計"],
  流程编排: ["Flow orchestration", "フロー設計"],
  "Agent 开发": ["Agent development", "エージェント開発"],
  多智能体: ["Multi-agent systems", "マルチエージェント"],
  日语学习: ["Learning Japanese", "日本語学習"],
  开源: ["Open source", "オープンソース"], 慢慢生活: ["Slow living", "ゆっくり暮らす"],
};
export function categoryLabel(value: string, locale: Locale): string {
  return locale === "zh" ? value : labels[value]?.[locale === "en" ? 0 : 1] ?? value;
}
export const tagLabel = categoryLabel;
