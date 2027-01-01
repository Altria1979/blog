import type { Locale } from "./i18n";

const messages = {
  zh: {
    year: (year: string) => `${year} 年`,
    goal: (year: string, q: number) => `${year} 年第${"一二三四"[q - 1]}季度目标`,
    range: (start: number) => `${start}–${start + 2} 月`,
    month: (month: number) => `${month}月`,
    weekdays: ["一", "二", "三", "四", "五", "六", "日"],
    picker: "选择年份", previous: "上一季度", next: "下一季度", today: "今天",
    calendar: "足迹热力图，按方向键选择日期",
    scale: "颜色越深，当天记录的领域越多", less: "少", more: "多",
    areas: (count: number) => count ? `${count} 个领域` : "未记录",
    count: (days: number) => `记录了 ${days} 天`,
    empty: "这一天没有留下记录。",
  },
  en: {
    year: (year: string) => year,
    goal: (year: string, q: number) => `Q${q} ${year} goals`,
    range: (start: number) => ["Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec"][(start - 1) / 3],
    month: (month: number) => ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][month - 1],
    weekdays: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
    picker: "Select year", previous: "Previous quarter", next: "Next quarter", today: "Today",
    calendar: "Footprints heatmap. Use the arrow keys to select a day.",
    scale: "Darker colors indicate more areas recorded that day", less: "Less", more: "More",
    areas: (count: number) => count ? `${count} ${count === 1 ? "area" : "areas"}` : "No entry",
    count: (days: number) => `${days} ${days === 1 ? "day" : "days"} recorded`,
    empty: "No entry for this day.",
  },
  ja: {
    year: (year: string) => `${year}年`,
    goal: (year: string, q: number) => `${year}年第${q}四半期の目標`,
    range: (start: number) => `${start}〜${start + 2}月`,
    month: (month: number) => `${month}月`,
    weekdays: ["月", "火", "水", "木", "金", "土", "日"],
    picker: "年を選択", previous: "前の四半期", next: "次の四半期", today: "今日",
    calendar: "足跡のヒートマップ。矢印キーで日付を選択できます。",
    scale: "色が濃いほど、その日に記録した分野が多いことを示します", less: "少", more: "多",
    areas: (count: number) => count ? `${count} 分野` : "記録なし",
    count: (days: number) => `記録日数 ${days} 日`,
    empty: "この日の記録はありません。",
  },
};

export const getFootprintMessages = (locale: Locale) => messages[locale];
