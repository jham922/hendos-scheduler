// Dates are 'YYYY-MM-DD' strings in the restaurant's local calendar, handled
// as UTC internally so daylight saving never shifts a day.

export type HolidayName =
  | "Christmas Eve"
  | "New Year's Eve"
  | "New Year's Day"
  | "4th of July"
  | "Halloween"
  | "Easter"
  | "Mother's Day"
  | "Father's Day"
  | "Memorial Day"
  | "Labor Day"
  | "Presidents Day"
  | "Thanksgiving"
  | "Christmas Day";

export const CLOSED_HOLIDAYS: HolidayName[] = ["Thanksgiving", "Christmas Day"];

const ALL: HolidayName[] = [
  "Christmas Eve",
  "New Year's Eve",
  "New Year's Day",
  "4th of July",
  "Halloween",
  "Easter",
  "Mother's Day",
  "Father's Day",
  "Memorial Day",
  "Labor Day",
  "Presidents Day",
  "Thanksgiving",
  "Christmas Day",
];

const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** The nth (1-based) given weekday (0 = Sunday) of a month (1-12). */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return fmt(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
}

function lastWeekday(year: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(year, month, 0));
  const back = (last.getUTCDay() - weekday + 7) % 7;
  return fmt(year, month, last.getUTCDate() - back);
}

/** Western Easter Sunday (anonymous Gregorian algorithm). */
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return fmt(year, month, day);
}

export function holidayDate(name: HolidayName, year: number): string {
  switch (name) {
    case "Christmas Eve":
      return fmt(year, 12, 24);
    case "Christmas Day":
      return fmt(year, 12, 25);
    case "New Year's Eve":
      return fmt(year, 12, 31);
    case "New Year's Day":
      return fmt(year, 1, 1);
    case "4th of July":
      return fmt(year, 7, 4);
    case "Halloween":
      return fmt(year, 10, 31);
    case "Easter":
      return easter(year);
    case "Mother's Day":
      return nthWeekday(year, 5, 0, 2);
    case "Father's Day":
      return nthWeekday(year, 6, 0, 3);
    case "Memorial Day":
      return lastWeekday(year, 5, 1);
    case "Labor Day":
      return nthWeekday(year, 9, 1, 1);
    case "Presidents Day":
      return nthWeekday(year, 2, 1, 3);
    case "Thanksgiving":
      return nthWeekday(year, 11, 4, 4);
  }
}

/** The holiday falling on a date, or null. */
export function holidayOn(date: string): HolidayName | null {
  const year = Number(date.slice(0, 4));
  return ALL.find((h) => holidayDate(h, year) === date) ?? null;
}

export function isClosed(date: string): boolean {
  const h = holidayOn(date);
  return h !== null && CLOSED_HOLIDAYS.includes(h);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The date last year to compare against: the same holiday's date last year for
 * a holiday (so moving holidays line up), else the same weekday nearest the same
 * calendar date (Friday 2026-11-06 compares with Friday 2025-11-07).
 */
export function lastYearDate(date: string): string {
  const holiday = holidayOn(date);
  const year = Number(date.slice(0, 4)) - 1;
  if (holiday) return holidayDate(holiday, year);
  const [, m, d] = date.split("-");
  // Feb 29 has no match in a non-leap year; fall back to Feb 28.
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const sameDate = `${year}-${m}-${m === "02" && d === "29" && !leap ? "28" : d}`;
  const weekday = (x: string) => new Date(`${x}T00:00:00Z`).getUTCDay();
  const shift = ((weekday(date) - weekday(sameDate) + 3 + 7) % 7) - 3; // -3..3 days
  return addDays(sameDate, shift);
}
