import { describe, expect, it } from "vitest";
import { forecastHour, salesKey, shiftRevenue, type SalesLookup } from "./forecast";
import { addDays, holidayDate, holidayOn, isClosed, lastYearDate } from "./holidays";

describe("holidays", () => {
  it("computes moving holidays", () => {
    expect(holidayDate("Easter", 2025)).toBe("2025-04-20");
    expect(holidayDate("Easter", 2026)).toBe("2026-04-05");
    expect(holidayDate("Mother's Day", 2026)).toBe("2026-05-10");
    expect(holidayDate("Father's Day", 2026)).toBe("2026-06-21");
    expect(holidayDate("Memorial Day", 2026)).toBe("2026-05-25");
    expect(holidayDate("Labor Day", 2026)).toBe("2026-09-07");
    expect(holidayDate("Presidents Day", 2026)).toBe("2026-02-16");
    expect(holidayDate("Thanksgiving", 2026)).toBe("2026-11-26");
  });

  it("flags closed days", () => {
    expect(isClosed("2026-11-26")).toBe(true);
    expect(isClosed("2026-12-25")).toBe(true);
    expect(isClosed("2026-12-24")).toBe(false);
    expect(holidayOn("2026-12-24")).toBe("Christmas Eve");
  });

  it("matches moving holidays to the same holiday last year", () => {
    expect(lastYearDate("2026-05-10")).toBe("2025-05-11"); // Mother's Day
    expect(lastYearDate("2026-04-05")).toBe("2025-04-20"); // Easter
  });

  it("uses the same weekday nearest the same date last year for standard days", () => {
    expect(lastYearDate("2026-11-06")).toBe("2025-11-07"); // Friday -> Friday
    expect(lastYearDate("2026-12-05")).toBe("2025-12-06"); // Saturday -> Saturday
    expect(lastYearDate("2026-03-14")).toBe("2025-03-15");
    expect(lastYearDate("2028-02-29")).toBe("2027-03-02"); // Tuesday, no Feb 29 last year
  });
});

function lookup(entries: [string, number, number][]): SalesLookup {
  return new Map(entries.map(([d, h, v]) => [salesKey(d, h), v]));
}

describe("forecastHour", () => {
  it("blends 65% trend and 35% last year on a standard day", () => {
    // Saturday 2026-03-14 hour 19; trend weeks: 03-07, 02-28, 02-21, 02-14
    const sales = lookup([
      ["2026-03-07", 19, 1000],
      ["2026-02-28", 19, 1000],
      ["2026-02-21", 19, 1000],
      ["2026-02-14", 19, 1000],
      ["2025-03-15", 19, 1800],
    ]);
    const f = forecastHour(sales, "2026-03-14", 19);
    expect(f.flag).toBeNull();
    expect(f.forecast).toBeCloseTo(0.65 * 1000 + 0.35 * 1800);
  });

  it("blends 15/85 on a holiday, matching Mother's Day to last year's Mother's Day", () => {
    const sales = lookup([
      ["2026-05-03", 12, 400],
      ["2026-04-26", 12, 400],
      ["2026-04-19", 12, 400],
      ["2026-04-12", 12, 400],
      ["2025-05-11", 12, 1000], // last year's Mother's Day
      ["2025-05-10", 12, 5], // same calendar date, must be ignored
    ]);
    const f = forecastHour(sales, "2026-05-10", 12);
    expect(f.isHoliday).toBe(true);
    expect(f.forecast).toBeCloseTo(0.15 * 400 + 0.85 * 1000);
  });

  it("returns closed with no forecast on Thanksgiving and Christmas", () => {
    const sales = lookup([["2025-11-27", 18, 3000]]);
    const f = forecastHour(sales, "2026-11-26", 18);
    expect(f.closed).toBe(true);
    expect(f.forecast).toBeNull();
  });

  it("falls back to the trend alone when last year is missing", () => {
    const sales = lookup([
      ["2026-03-07", 19, 1000],
      ["2026-02-28", 19, 2000],
    ]);
    expect(forecastHour(sales, "2026-03-14", 19).forecast).toBe(1500);
  });

  it("falls back to last year alone when there is no trend data", () => {
    const sales = lookup([["2025-03-15", 19, 2000]]);
    expect(forecastHour(sales, "2026-03-14", 19).forecast).toBe(2000);
  });

  it("returns null when there is no data at all", () => {
    expect(forecastHour(new Map(), "2026-03-14", 19).forecast).toBeNull();
  });

  it("includes unusual days in the trend average", () => {
    const sales = lookup([
      ["2026-03-07", 19, 1000],
      ["2026-02-28", 19, 0], // a closure still counts
    ]);
    expect(forecastHour(sales, "2026-03-14", 19).forecast).toBe(500);
  });
});

describe("shiftRevenue", () => {
  // Saturday night 5:00p to 12:30a: hours 17-23 plus half of hour 24.
  it("sums hourly forecasts and counts the half hour past midnight pro rata", () => {
    const date = "2026-03-14";
    const entries: [string, number, number][] = [];
    for (let h = 17; h <= 24; h++) entries.push([addDays(date, -7), h, 100]);
    const total = shiftRevenue(lookup(entries), date, 17 * 60, 24 * 60 + 30);
    expect(total).toBeCloseTo(7 * 100 + 50);
  });

  it("returns null when a covered hour has no data, or the day is closed", () => {
    expect(shiftRevenue(new Map(), "2026-03-14", 630, 1050)).toBeNull();
    expect(shiftRevenue(new Map(), "2026-12-25", 630, 1050)).toBeNull();
  });
});

describe("missing hours and unusual sources", () => {
  const day = (m: SalesLookup, date: string, hours: Record<number, number>) =>
    Object.entries(hours).forEach(([h, v]) => m.set(salesKey(date, Number(h)), v));

  it("counts a missing hour as $0 on a loaded day, and skips a day that was never loaded", () => {
    const m: SalesLookup = new Map();
    day(m, "2026-03-07", { 10: 40, 12: 100 }); // week 1: hour 10 has sales
    day(m, "2026-02-28", { 12: 100 }); // week 2: loaded, no hour 10 row => $0
    // weeks 3 and 4 never loaded => skipped
    expect(forecastHour(m, "2026-03-14", 10).forecast).toBe(20);
    expect(forecastHour(m, "2026-03-14", 12).forecast).toBe(100);
    expect(forecastHour(m, "2026-03-14", 15).forecast).toBe(0);
  });

  it("uses $0 for last year when that day is loaded without the hour", () => {
    const m: SalesLookup = new Map();
    day(m, "2026-03-07", { 12: 100 });
    day(m, "2025-03-15", { 13: 50 });
    const f = forecastHour(m, "2026-03-14", 12);
    expect(f.lastYearValue).toBe(0);
    expect(f.forecast).toBeCloseTo(0.65 * 100);
  });

  it("flags a source far above the other and falls back to the 4-week trend", () => {
    const m: SalesLookup = new Map();
    day(m, "2026-03-07", { 18: 3000 });
    day(m, "2025-03-15", { 18: 8000 });
    const f = forecastHour(m, "2026-03-14", 18);
    expect(f.flag).toMatch(/last year \(\$8000\) is 2\.7x the 4-week trend \(\$3000\)/);
    expect(f.forecast).toBe(3000);
    expect(f.lastYearWeight).toBe(0);
  });

  it("does not flag small differences or small dollar gaps", () => {
    const m: SalesLookup = new Map();
    day(m, "2026-03-07", { 18: 3000, 10: 20 });
    day(m, "2025-03-15", { 18: 4000, 10: 200 });
    expect(forecastHour(m, "2026-03-14", 18).flag).toBeNull(); // gap $1000 but ratio 1.3
    expect(forecastHour(m, "2026-03-14", 10).flag).toBeNull(); // ratio 10 but gap $180
  });
});
