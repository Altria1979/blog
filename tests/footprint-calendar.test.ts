import assert from "node:assert/strict";
import test from "node:test";
import { footprintCalendar, footprintToday, quarterOf, selectFootprintDate } from "../lib/footprint-calendar";

test("the Shanghai day rolls over at 04:00 across month, quarter and year boundaries", () => {
  for (const [instant, expected] of [
    ["2027-01-01T00:00:00+08:00", "2026-12-31"],
    ["2027-01-01T04:00:00+08:00", "2027-01-01"],
    ["2027-03-31T19:59:59.999Z", "2027-03-31"],
    ["2027-03-31T20:00:00.000Z", "2027-04-01"],
    ["2028-03-01T03:59:59+08:00", "2028-02-29"],
    ["2027-07-01T16:00:00-07:00", "2027-07-02"],
  ]) assert.equal(footprintToday(Date.parse(instant)), expected);
  assert.equal(quarterOf("2027-03-31"), 1);
  assert.equal(quarterOf("2027-04-01"), 2);
});

test("Monday-first heatmap positions include leap days and a possible 54th week", () => {
  for (const [year, count] of [["2027", 365], ["2028", 366], ["2012", 366], ["2100", 365]] as const) {
    const days = footprintCalendar(year);
    assert.equal(days.length, count);
    assert.equal(days[0].date, year + "-01-01");
    assert.equal(days.at(-1)?.date, year + "-12-31");
    assert.equal(new Set(days.map(day => day.week * 7 + day.weekday)).size, count);
    for (const day of days) {
      assert.equal(day.weekday, (new Date(day.date).getUTCDay() + 6) % 7);
      assert.ok(day.quarterWeek >= 0 && day.quarterWeek < 14);
    }
  }
  assert.equal(footprintCalendar("2012").at(-1)?.week, 53);
});

test("latest record takes precedence, with an empty quarter falling back to its own dates", () => {
  const dates = ["2026-12-31", "2027-01-31", "2027-03-21", "2027-07-01"];
  const today = "2027-05-09";
  assert.equal(selectFootprintDate(dates, today), "2027-07-01");
  assert.equal(selectFootprintDate(dates, today, "2026"), "2026-12-31");
  assert.equal(selectFootprintDate(dates, today, "2027", 1), "2027-03-21");
  assert.equal(selectFootprintDate(dates, today, "2027", 2), today);
  assert.equal(selectFootprintDate(dates, today, "2027", 4), "2027-10-01");
  assert.equal(selectFootprintDate([], today), today);
});
