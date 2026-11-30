import { addDays, holidayOn, isClosed, lastYearDate } from "./holidays";

/** Net sales keyed by `${business_date}|${hour}`; hour is a business-day hour 0-29. */
export type SalesLookup = Map<string, number>;

export const salesKey = (date: string, hour: number) => `${date}|${hour}`;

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
};

/**
 * Average of the same weekday's sales for this hour over the last 4 weeks.
 * Unusual days are included. Weeks with no data are skipped.
 */
export function fourWeekTrend(sales: SalesLookup, date: string, hour: number): number | null {
  const values: number[] = [];
  for (let w = 1; w <= 4; w++) {
    const v = sales.get(salesKey(addDays(date, -7 * w), hour));
    if (v !== undefined) values.push(v);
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
  };

  if (isClosed(date)) return { ...base, closed: true };

  const weights = base.isHoliday ? HOLIDAY_WEIGHTS : STANDARD_WEIGHTS;
  const trendValue = fourWeekTrend(sales, date, hour);
  const lastYearValue = sales.get(salesKey(lastYearDate(date), hour)) ?? null;

  // If one source is missing, the other carries the full weight.
  if (trendValue !== null && lastYearValue !== null) {
    return {
      ...base,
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
