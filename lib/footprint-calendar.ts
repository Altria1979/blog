// Apply the cutoff only to a clock reading. Dates from the monthly files are final.
const shanghaiDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export function footprintToday(now: number): string {
  return shanghaiDate.format(now - 4 * 60 * 60 * 1000);
}

export function quarterOf(date: string): number {
  return Math.ceil(Number(date.slice(5, 7)) / 3);
}

// Calendar dates are UTC date-only values, so a visitor's timezone cannot move a cell.
export function footprintCalendar(year: string) {
  const cursor = new Date(year + "-01-01");
  const offset = (cursor.getUTCDay() + 6) % 7;
  const days = [];
  let quarterStart = 0;
  while (cursor.getUTCFullYear() === Number(year)) {
    const date = cursor.toISOString().slice(0, 10);
    const month = cursor.getUTCMonth() + 1;
    const week = Math.floor((offset + days.length) / 7);
    if (cursor.getUTCDate() === 1 && month % 3 === 1) quarterStart = week;
    days.push({
      date, month, week, weekday: (offset + days.length) % 7,
      quarter: quarterOf(date), quarterWeek: week - quarterStart,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** Dates are sorted by the content loader. An empty period still has a browsable calendar. */
export function selectFootprintDate(dates: string[], today: string, year?: string, quarter?: number) {
  const matches = (date: string) =>
    (!year || date.startsWith(year + "-")) && (!quarter || quarterOf(date) === quarter);
  const latest = dates.filter(matches).at(-1);
  if (latest) return latest;
  if (!year || matches(today)) return today;
  const month = ((quarter ?? 1) - 1) * 3 + 1;
  return `${year}-${String(month).padStart(2, "0")}-01`;
}
