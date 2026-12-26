import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { blogConfig } from "@/blog.config";

export const size = { width: 96, height: 96 };
export const contentType = "image/png";

export default async function Icon() {
  const avatar = await readFile(join(process.cwd(), "public", blogConfig.avatar), "base64");
  return new ImageResponse(
    <div style={{ ...size, display: "flex", borderRadius: "50%", overflow: "hidden" }}>
      {/* Frame the face at tab size without changing the profile image. */}
      <img alt="" src={`data:image/png;base64,${avatar}`} width={150} height={150}
        style={{ position: "absolute", left: -32, top: -16 }} />
    </div>,
    size,
  );
}
