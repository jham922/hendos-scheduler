import { addDays, holidayOn, isClosed, lastYearDate } from "./holidays";

/** Net sales keyed by `${business_date}|${hour}`; hour is a business-day hour 0-29. */
export type SalesLookup = Map<string, number>;

export const salesKey = (date: string, hour: number) => `${date}|${hour}`;

/**
 * Toast leaves out hours with no sales, so on a day that has any sales loaded a
 * missing hour means $0. A day with no rows at all was never loaded and has no
 * data. The set of loaded dates is cached per lookup and rebuilt if it grows.
 */
const loadedCache = new WeakMap<SalesLookup, { size: number; dates: Set<string> }>();
function loadedDates(sales: SalesLookup): Set<string> {
  const hit = loadedCache.get(sales);
  if (hit && hit.size === sales.size) return hit.dates;
  const dates = new Set<string>();
  for (const k of sales.keys()) dates.add(k.slice(0, k.indexOf("|")));
  loadedCache.set(sales, { size: sales.size, dates });
  return dates;
}

/**
 * A date the bar was closed (from the closed_dates table) is stored in the same lookup as
 * `${date}|closed`. It counts as a loaded day, so a closed week in the 4-week trend is $0 as
 * the unusual-days rule says, but last year's closed day is not a source: the forecast then
 * uses the 4-week trend alone and says why.
 */
export const closedKey = (date: string) => `${date}|closed`;
export function markClosed(sales: SalesLookup, dates: Iterable<string>): void {
  for (const d of dates) sales.set(closedKey(d), 0);
}
export const isClosedDay = (sales: SalesLookup, date: string) => isClosed(date) || sales.has(closedKey(date));

export type LastYearStatus = "used" | "closed" | "missing";
/** Whether last year's matching day can be used: it has sales, it was closed, or it was never loaded. */
export function lastYearStatus(sales: SalesLookup, date: string): LastYearStatus {
  const ly = lastYearDate(date);
  if (sales.has(closedKey(ly)) || isClosed(ly)) return "closed";
  return loadedDates(sales).has(ly) ? "used" : "missing";
}
const lastYearSales = (sales: SalesLookup, date: string, hour: number) =>
  lastYearStatus(sales, date) === "closed" ? null : hourSales(sales, lastYearDate(date), hour);

/** Sales for one hour: the row if present, $0 if the day is loaded without one, else null. */
export function hourSales(sales: SalesLookup, date: string, hour: number): number | null {
  const v = sales.get(salesKey(date, hour));
  if (v !== undefined) return v;
  return loadedDates(sales).has(date) ? 0 : null;
}

/** One source this many times the other (and this far apart in dollars) is flagged as unusual. */
export const OUTLIER_RATIO = 2;
export const OUTLIER_MIN_GAP = 1000;
/**
 * An unusual hour is rarely alone: an event lifts the whole evening. A hour that is
 * this much above (or below) the other source in the same direction, and touches a
 * flagged hour through a run of such hours, is flagged with it.
 */
export const RUN_RATIO = 1.5;
export const RUN_MIN_GAP = 500;

export const STANDARD_WEIGHTS = { trend: 0.65, lastYear: 0.35 };
export const HOLIDAY_WEIGHTS = { trend: 0.15, lastYear: 0.85 };

export type HourForecast = {
  date: string;
  hour: number;
  isHoliday: boolean;
  closed: boolean;
  trendValue: number | null;
  lastYearValue: number | null;
  trendWeight: number | null;
  lastYearWeight: number | null;
  forecast: number | null;
  /** Whether last year's matching day fed this hour: used, closed (so the trend carries it) or never loaded. */
  lastYearStatus: LastYearStatus;
  /** Set when one source is far above or below the other. The forecast then uses the 4-week trend alone. */
  flag: string | null;
};

/**
 * Average of the same weekday's sales for this hour over the last 4 weeks.
 * Unusual days are included. Weeks with no data are skipped.
 */
export function fourWeekTrend(sales: SalesLookup, date: string, hour: number): number | null {
  const values: number[] = [];
  for (let w = 1; w <= 4; w++) {
    const v = hourSales(sales, addDays(date, -7 * w), hour);
    if (v !== null) values.push(v);
  }
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

type Gap = { trend: number; lastYear: number; dir: 1 | -1; strict: boolean; soft: boolean };

/** How far apart the two sources are for an hour, or null if either is missing. */
function sourceGap(sales: SalesLookup, date: string, hour: number): Gap | null {
  const trend = fourWeekTrend(sales, date, hour);
  const lastYear = lastYearSales(sales, date, hour);
  if (trend === null || lastYear === null) return null;
  const hi = Math.max(trend, lastYear);
  const lo = Math.min(trend, lastYear);
  return {
    trend,
    lastYear,
    dir: lastYear > trend ? 1 : -1,
    strict: hi - lo >= OUTLIER_MIN_GAP && hi >= OUTLIER_RATIO * lo,
    soft: hi - lo >= RUN_MIN_GAP && hi >= RUN_RATIO * lo,
  };
}

/** Flag text for an hour that is unusual itself or sits in a run of unusual hours, else null. */
function hourFlag(sales: SalesLookup, date: string, hour: number): string | null {
  const g = sourceGap(sales, date, hour);
  if (!g || !g.soft) return null;
  const same = (h: number) => {
    const x = sourceGap(sales, date, h);
    return x !== null && x.soft && x.dir === g.dir ? x : null;
  };
  let hasStrict = g.strict;
  for (const step of [-1, 1]) {
    for (let h = hour + step; h >= 0 && h < 30; h += step) {
      const x = same(h);
      if (!x) break;
      if (x.strict) hasStrict = true;
    }
  }
  if (!hasStrict) return null;
  const [big, small] = g.dir === 1 ? ["last year", "the 4-week trend"] : ["the 4-week trend", "last year"];
  const hi = Math.max(g.trend, g.lastYear);
  const lo = Math.min(g.trend, g.lastYear);
  const ratio = lo > 0 ? `${(hi / lo).toFixed(1)}x` : "far above";
  return `${big} ($${hi.toFixed(0)}) is ${ratio} ${small} ($${lo.toFixed(0)})${g.strict ? "" : ", part of an unusual run"}, check for an event`;
}

export function forecastHour(sales: SalesLookup, date: string, hour: number): HourForecast {
  const base = {
    date,
    hour,
    isHoliday: holidayOn(date) !== null,
    closed: false,
    trendValue: null,
    lastYearValue: null,
    trendWeight: null,
    lastYearWeight: null,
    forecast: null,
    flag: null as string | null,
    lastYearStatus: lastYearStatus(sales, date),
  };

  if (isClosedDay(sales, date)) return { ...base, closed: true };

  const weights = base.isHoliday ? HOLIDAY_WEIGHTS : STANDARD_WEIGHTS;
  const trendValue = fourWeekTrend(sales, date, hour);
  const lastYearValue = lastYearSales(sales, date, hour);

  // If one source is missing, the other carries the full weight.
  if (trendValue !== null && lastYearValue !== null) {
    // Holidays lean on last year by design, so they are not flagged.
    const flag = base.isHoliday ? null : hourFlag(sales, date, hour);
    // A flagged hour falls back to the 4-week trend alone.
    if (flag) {
      return { ...base, flag, trendValue, lastYearValue, trendWeight: 1, lastYearWeight: 0, forecast: trendValue };
    }
    return {
      ...base,
      flag,
      trendValue,
      lastYearValue,
      trendWeight: weights.trend,
      lastYearWeight: weights.lastYear,
      forecast: weights.trend * trendValue + weights.lastYear * lastYearValue,
    };
  }
  if (trendValue !== null) {
    return { ...base, trendValue, trendWeight: 1, lastYearWeight: 0, forecast: trendValue };
  }
  if (lastYearValue !== null) {
    return { ...base, lastYearValue, trendWeight: 0, lastYearWeight: 1, forecast: lastYearValue };
  }
  return base;
}

/**
 * Forecast revenue for a shift: the sum of hourly forecasts inside the shift's
 * hours. start/end are minutes from midnight of the business day (end past
 * 1440 runs past midnight). An hour partly inside the shift counts pro rata.
 * Returns null if the day is closed or any covered hour has no forecast data.
 */
export function shiftRevenue(
  sales: SalesLookup,
  date: string,
  startMin: number,
  endMin: number,
): number | null {
  if (isClosedDay(sales, date)) return null;
  let total = 0;
  for (let hour = Math.floor(startMin / 60); hour * 60 < endMin; hour++) {
    const overlap = Math.min(endMin, (hour + 1) * 60) - Math.max(startMin, hour * 60);
    const f = forecastHour(sales, date, hour).forecast;
    if (f === null) return null;
    total += f * (overlap / 60);
  }
  return total;
}
