import FootprintsPage from "@/app/_pages/footprints";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("footprints", "zh");

export default function Page() {
  return <FootprintsPage locale="zh" />;
}
