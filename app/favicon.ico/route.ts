import { blogConfig } from "@/blog.config";

// Browsers may request the fallback icon while a locale navigation updates metadata.
export function GET() {
  return new Response(null, { status: 307, headers: { Location: blogConfig.avatar } });
}
