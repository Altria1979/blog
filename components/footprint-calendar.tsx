"use client";

import { useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { footprintCalendar, footprintToday, quarterOf, selectFootprintDate } from "@/lib/footprint-calendar";
import { getFootprintMessages } from "@/lib/footprint-messages";
import { languageTag, type Locale } from "@/lib/i18n";
import { getMessages } from "@/lib/messages";
import { Icon } from "./icon";

type Entry = { date: string; areas: string[]; content: ReactNode };
type Props = { locale: Locale; entries: Entry[]; goals: Record<string, string>; initialToday: string };

const todaySnapshot = () => footprintToday(Date.now());

// A statically built page can stay open across the 04:00 Shanghai boundary.
function subscribeToDay(notify: () => void) {
  let timer: number;
  const schedule = () => {
    window.clearTimeout(timer);
    const next = Date.parse(todaySnapshot() + "T04:00:00+08:00") + 86_400_000;
    timer = window.setTimeout(schedule, Math.max(1, next - Date.now()));
    notify();
  };
  schedule();
  document.addEventListener("visibilitychange", schedule);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", schedule);
  };
}

function dateFormats(locale: Locale) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(languageTag(locale), { ...options, timeZone: "UTC" });
  return {
    month: format({ year: "numeric", month: "long" }),
    short: format({ month: "short", day: "numeric" }),
    day: format({ day: "2-digit" }),
    weekday: format({ weekday: "short" }),
    full: format({ dateStyle: "full" }),
  };
}

export function FootprintCalendar({ locale, entries, goals, initialToday }: Props) {
  const today = useSyncExternalStore(subscribeToDay, todaySnapshot, () => initialToday);
  const [picked, setPicked] = useState<string>();
  const selectedCell = useRef<HTMLButtonElement>(null);
  const t = getFootprintMessages(locale);
  const formats = useMemo(() => dateFormats(locale), [locale]);
  const dates = entries.map(entry => entry.date);
  const years = [...new Set([today, ...dates, ...Object.keys(goals)].map(date => date.slice(0, 4)))].sort().reverse();
  const selected = picked ?? selectFootprintDate(dates, today);
  const year = selected.slice(0, 4);
  const quarter = quarterOf(selected);
  const goal = goals[`${year}-Q${quarter}`];
  const month = selected.slice(0, 7);
  const monthCount = dates.filter(date => date.startsWith(month)).length;
  const dateValue = new Date(selected);
  const byDate = useMemo(() => new Map(entries.map(entry => [entry.date, entry])), [entries]);
  const entry = byDate.get(selected);
  const days = useMemo(() => footprintCalendar(year), [year]);
  const weekCount = days[days.length - 1].week + 1;
  const start = (quarter - 1) * 3 + 1;

  function move(event: KeyboardEvent, index: number) {
    const steps: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    if (!(event.key in steps) || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const next = days[index + steps[event.key]];
    if (!next) return;
    setPicked(next.date);
    requestAnimationFrame(() => selectedCell.current?.focus({ preventScroll: true }));
  }

  return (
    <>
      <header className="diary-header">
        <h1 className="page-heading">{getMessages(locale).footprints}</h1>
        {goal && (
          <p className="page-description">
            <span className="footprint-goal-title">{t.goal(year, quarter)}</span>
            <span className="footprint-goal-short">{year} Q{quarter}</span>
            {" · "}<span lang="zh-CN">{goal}</span>
          </p>
        )}
      </header>
      <section className="footprint-overview" aria-label={t.calendar}>
        <div className="footprint-range">
          {years.length > 1 ? (
            <select aria-label={t.picker} value={year} onChange={e => setPicked(selectFootprintDate(dates, today, e.target.value))}>
              {years.map(y => <option key={y} value={y}>{t.year(y)}</option>)}
            </select>
          ) : <span>{t.year(year)}</span>}
          <span className="footprint-quarter"> · {t.range(start)}</span>
          <div className="footprint-controls">
            {selected !== today && <button type="button" onClick={() => setPicked(today)}>{t.today}</button>}
            <button type="button" className="footprint-quarter" aria-label={t.previous} disabled={quarter === 1}
              onClick={() => setPicked(selectFootprintDate(dates, today, year, quarter - 1))}>
              <Icon className="rotate-180" name="chevron" />
            </button>
            <button type="button" className="footprint-quarter" aria-label={t.next} disabled={quarter === 4}
              onClick={() => setPicked(selectFootprintDate(dates, today, year, quarter + 1))}>
              <Icon name="chevron" />
            </button>
          </div>
        </div>
        <div className="footprint-grid" role="group" aria-label={t.calendar} style={{ "--weeks": weekCount } as CSSProperties}>
          {t.weekdays.map((label, index) => index % 2 === 0 && (
            <span key={index} className="footprint-weekday" aria-hidden="true" style={{ gridRow: index + 2 }}>{label}</span>
          ))}
          {days.filter(day => day.date.endsWith("-01")).map(day => (
            <span key={day.month} className="footprint-month" aria-hidden="true" data-outside={day.quarter !== quarter}
              style={{ "--week": day.week + 2, "--local-week": day.quarterWeek + 2 } as CSSProperties}>
              {t.month(day.month)}
            </span>
          ))}
          {days.map(({ date, week, quarterWeek, weekday, quarter: q }, index) => {
            const areas = byDate.get(date)?.areas ?? [];
            const active = date === selected;
            const label = `${formats.full.format(new Date(date))} · ${areas.join("、") || t.areas(0)}`;
            return (
              <button key={date} type="button" className="footprint-day"
                ref={active ? selectedCell : undefined} tabIndex={active ? 0 : -1}
                aria-label={label} title={label} aria-pressed={active} aria-current={date === today ? "date" : undefined}
                data-outside={q !== quarter} data-date={date} data-level={areas.length}
                style={{ "--week": week + 2, "--local-week": quarterWeek + 2, gridRow: weekday + 2 } as CSSProperties}
                onClick={() => setPicked(date)} onKeyDown={event => move(event, index)}
              />
            );
          })}
        </div>
        <div className="footprint-caption">
          <span>{formats.short.format(dateValue)} · {t.areas(entry?.areas.length ?? 0)}</span>
          <span className="footprint-scale" role="img" aria-label={t.scale} title={t.scale}>
            {t.less}{[0, 1, 2, 3, 4, 5, 6].map(level => <i key={level} data-level={level} />)}{t.more}
          </span>
        </div>
      </section>
      <section className="diary-month" aria-live="polite" aria-atomic="true">
        <h2 className="diary-month-heading">{formats.month.format(dateValue)} · {t.count(monthCount)}</h2>
        <div className="diary-entry">
          <time className="diary-date" dateTime={selected} aria-label={formats.full.format(dateValue)}>
            <span className="diary-day" aria-hidden="true">{formats.day.format(dateValue)}</span>
            <span className="diary-weekday" aria-hidden="true">{formats.weekday.format(dateValue)}</span>
          </time>
          <article className="diary-content" key={selected}>
            <div className="article reading-prose diary-body" lang={entry ? "zh-CN" : undefined}>
              {entry ? entry.content : <p className="footprint-empty">{t.empty}</p>}
            </div>
          </article>
        </div>
      </section>
    </>
  );
}
