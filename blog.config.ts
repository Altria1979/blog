import type { Locale } from "./lib/i18n";
import { defaultImageBaseUrl, imageBaseUrl } from "./lib/image-assets";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
const imageOrigin = imageBaseUrl();

export const blogConfig = {
  title: "Altria",
  author: "Altria",
  tagline: {
    zh: "总要有人去做的，不是吗？",
    en: "Someone has to do it, right?",
    ja: "誰かがやらなきゃいけないんだよね？",
  } satisfies Record<Locale, string>,
  description: "Altria 的个人博客，分享前端开发、技术探索和生活里的小事。",
  url: new URL(siteUrl).origin,
  established: "2026-09-30",
  avatar: "/github-avatar.png",
  // 品牌背景装饰；设为空数组可关闭。
  brandEmojis: ["💻", "🎧", "📷", "🍃", "✨"],
  // 填写自己的地址后，侧栏会自动显示对应链接。
  github: "https://github.com/Altria1979",
  telegram: "https://telegram.me/altria1979",
  email: "hakusai22@qq.com",
  // 关于页的个人主页和作品入口。
  profiles: {
    juejin: "https://juejin.cn/user/4248168663101239",
    xiaohongshu: "https://www.xiaohongshu.com/user/profile/5dbb05260000000001000467",
    yuque: "https://www.yuque.com/altria1979",
  },
  projects: {
    pokotype: "https://www.pokotype.tech/",
    pokotypeMirror: "https://pokotype.vercel.app/ja/",
    violetTalk: "https://kaiwatalk.tech/",
    yomori: "https://www.yomori.cn/",
  },
  technical: {
    // 留空时按构建环境显示 Vercel 或 Node.js。
    buildPlatform: "",
    imageStorage: imageOrigin === defaultImageBaseUrl ? "阿里云 OSS" : imageOrigin ? "外部图床" : "本站托管",
    // 本站使用的服务；Cloudflare 仅托管 DNS，访问统计存储在 Supabase。
    dnsProvider: "Cloudflare",
    analytics: "Supabase",
    // 填写本站实际采用的许可；留空时显示「未声明」。
    softwareLicense: "MIT",
    contentLicense: "CC BY-NC-SA 4.0",
  },
  interests: ["全栈开发", "实时语音", "Agent 开发", "工作流编排", "开源", "VRM 模型设计", "日语学习"],
};
