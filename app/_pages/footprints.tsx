import { FootprintCalendar } from "@/components/footprint-calendar";
import { MarkdownBlocks } from "@/components/markdown";
import { ContentAnchorNavigation } from "@/components/markdown-interactions";
import { footprintToday } from "@/lib/footprint-calendar";
import { getFootprints } from "@/lib/footprints";
import type { Locale } from "@/lib/i18n";
import { scopeMarkdownIds } from "@/lib/markdown-scope";
import "@/components/diary.css";
import "@/components/footprints.css";

export default function FootprintsPage({ locale = "zh" }: { locale?: Locale }) {
  const { goals, entries } = getFootprints();
  const buildTime = Date.parse(process.env.NEXT_PUBLIC_BLOG_BUILD_TIME!);
  return (
    <div className="diary-page footprints">
      <ContentAnchorNavigation />
      <FootprintCalendar
        locale={locale}
        initialToday={footprintToday(buildTime)}
        goals={goals}
        entries={entries.map(({ date, areas, blocks }) => ({
          date, areas,
          content: <MarkdownBlocks blocks={scopeMarkdownIds(blocks, `footprint-${date}`)} />,
        }))}
      />
    </div>
  );
}
