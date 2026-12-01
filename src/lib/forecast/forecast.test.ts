import { describe, expect, it } from "vitest";
import { forecastHour, isClosedDay, markClosed, salesKey, shiftRevenue, type SalesLookup } from "./forecast";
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

describe("runs of unusual hours", () => {
  // Saturday 2026-03-14; one trend week (03-07) and last year's Saturday (2025-03-15)
  const setup = (trend: Record<number, number>, ly: Record<number, number>, date = "2026-03-14") => {
    const m: SalesLookup = new Map();
    Object.entries(trend).forEach(([h, v]) => m.set(salesKey("2026-03-07", Number(h)), v));
    Object.entries(ly).forEach(([h, v]) => m.set(salesKey(lastYearDate(date), Number(h)), v));
    return m;
  };

  it("flags neighbouring hours that are high in the same direction as a flagged hour", () => {
    const m = setup({ 17: 3500, 18: 3300, 19: 2400 }, { 17: 6000, 18: 5500, 19: 5500 });
    expect(forecastHour(m, "2026-03-14", 19).flag).not.toBeNull(); // 2.3x
    for (const h of [17, 18]) {
      const f = forecastHour(m, "2026-03-14", h);
      expect(f.flag).toMatch(/part of an unusual run/);
      expect(f.forecast).toBe(h === 17 ? 3500 : 3300);
    }
  });

  it("does not flag soft hours that never touch a flagged hour", () => {
    const m = setup({ 17: 3500, 18: 3300 }, { 17: 6000, 18: 5500 });
    expect(forecastHour(m, "2026-03-14", 17).flag).toBeNull(); // 1.7x only
    expect(forecastHour(m, "2026-03-14", 18).forecast).toBeCloseTo(0.65 * 3300 + 0.35 * 5500);
  });

  it("stops a run at an hour that is high in the opposite direction", () => {
    const m = setup({ 16: 2800, 17: 3500, 18: 2400 }, { 16: 1600, 17: 6000, 18: 5500 });
    expect(forecastHour(m, "2026-03-14", 16).flag).toBeNull(); // trend high, run is last-year high
    expect(forecastHour(m, "2026-03-14", 17).flag).not.toBeNull(); // touches the strict hour 18
  });

  it("does not flag hours on a holiday", () => {
    // 2026-12-24 is Christmas Eve: last year carries 85% by design
    const m = setup({ 18: 1000 }, { 18: 5000 }, "2026-12-24");
    m.set(salesKey("2026-12-17", 18), 1000);
    expect(forecastHour(m, "2026-12-24", 18).flag).toBeNull();
  });
});

describe("closed days and last-year status", () => {
  const day = (date: string, v: number) => [10, 11].map((h) => [salesKey(date, h), v] as [string, number]);
  // Tuesday 2026-03-17: trend weeks are 03-10, 03-03, 02-24, 02-17; last year is Tuesday 2025-03-18.
  const trend = [...day("2026-03-10", 400), ...day("2026-03-03", 400), ...day("2026-02-24", 400), ...day("2026-02-17", 400)];

  it("says last year was never loaded and uses the trend alone", () => {
    const s: SalesLookup = new Map(trend);
    const f = forecastHour(s, "2026-03-17", 10);
    expect(f.lastYearStatus).toBe("missing");
    expect(f.forecast).toBe(400);
  });

  it("says last year was closed when the date is marked closed, and uses the trend alone", () => {
    const s: SalesLookup = new Map(trend);
    markClosed(s, ["2025-03-18"]);
    const f = forecastHour(s, "2026-03-17", 10);
    expect(f.lastYearStatus).toBe("closed");
    expect(f.lastYearValue).toBeNull();
    expect(f.forecast).toBe(400);
    expect(f.flag).toBeNull();
  });

  it("uses last year when it has sales", () => {
    const s: SalesLookup = new Map([...trend, ...day("2025-03-18", 800)]);
    expect(forecastHour(s, "2026-03-17", 10).lastYearStatus).toBe("used");
  });

  it("treats a marked date as closed for the forecast and for shift revenue", () => {
    const s: SalesLookup = new Map(trend);
    markClosed(s, ["2026-03-17"]);
    expect(forecastHour(s, "2026-03-17", 10).closed).toBe(true);
    expect(shiftRevenue(s, "2026-03-17", 600, 720)).toBeNull();
    expect(isClosedDay(s, "2026-03-17")).toBe(true);
  });

  it("counts a closed week in the 4-week trend as $0 (unusual days stay in the trend)", () => {
    const s: SalesLookup = new Map(trend.filter(([k]) => !k.startsWith("2026-03-10")));
    markClosed(s, ["2026-03-10"]);
    expect(forecastHour(s, "2026-03-17", 10).trendValue).toBe(300);
  });
});
