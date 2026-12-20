import type { NextConfig } from "next";
import { blogConfig } from "./blog.config";
import { defaultHomeLocale, localePath, locales } from "./lib/i18n";
import { imageRemotePatterns } from "./lib/image-assets";

// Next loads config in multiple build processes; all inherit the same timestamp.
const buildTime = process.env.NEXT_PUBLIC_BLOG_BUILD_TIME ?? new Date().toISOString();
process.env.NEXT_PUBLIC_BLOG_BUILD_TIME = buildTime;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  turbopack: { root: process.cwd() },
  redirects() {
    return [
      ...locales.filter((locale) => locale !== defaultHomeLocale).map((locale) => ({
        source: "/",
        has: [{ type: "cookie" as const, key: "blog_locale", value: locale }],
        destination: localePath("/", locale),
        permanent: false,
      })),
      { source: "/", destination: localePath("/", defaultHomeLocale), permanent: false },
      { source: "/favicon.ico", destination: blogConfig.avatar, permanent: false },
    ];
  },
  // Inlined into the build; page refreshes and server restarts do not reset it.
  env: { NEXT_PUBLIC_BLOG_BUILD_TIME: buildTime },
  images: {
    // Keep browser image URLs on OSS, including “Copy image address”.
    unoptimized: true,
    remotePatterns: imageRemotePatterns(),
    maximumRedirects: 0,
  },
};

export default nextConfig;
