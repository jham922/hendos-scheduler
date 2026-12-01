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

/** Sales for one hour: the row if present, $0 if the day is loaded without one, else null. */
export function hourSales(sales: SalesLookup, date: string, hour: number): number | null {
  const v = sales.get(salesKey(date, hour));
  if (v !== undefined) return v;
  return loadedDates(sales).has(date) ? 0 : null;
}

/** One source this many times the other (and this far apart in dollars) is flagged as unusual. */
export const OUTLIER_RATIO = 2;
export const OUTLIER_MIN_GAP = 1000;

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
  };

  if (isClosed(date)) return { ...base, closed: true };

  const weights = base.isHoliday ? HOLIDAY_WEIGHTS : STANDARD_WEIGHTS;
  const trendValue = fourWeekTrend(sales, date, hour);
  const lastYearValue = hourSales(sales, lastYearDate(date), hour);

  // If one source is missing, the other carries the full weight.
  if (trendValue !== null && lastYearValue !== null) {
    const hi = Math.max(trendValue, lastYearValue);
    const lo = Math.min(trendValue, lastYearValue);
    const [big, small] = lastYearValue > trendValue ? ["last year", "the 4-week trend"] : ["the 4-week trend", "last year"];
    const flag =
      hi - lo >= OUTLIER_MIN_GAP && hi >= OUTLIER_RATIO * lo
        ? `${big} ($${hi.toFixed(0)}) is ${lo > 0 ? (hi / lo).toFixed(1) + "x" : "far above"} ${small} ($${lo.toFixed(0)}), check for an event`
        : null;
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
  if (isClosed(date)) return null;
  let total = 0;
  for (let hour = Math.floor(startMin / 60); hour * 60 < endMin; hour++) {
    const overlap = Math.min(endMin, (hour + 1) * 60) - Math.max(startMin, hour * 60);
    const f = forecastHour(sales, date, hour).forecast;
    if (f === null) return null;
    total += f * (overlap / 60);
  }
  return total;
}
