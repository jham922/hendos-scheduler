import { parseCsv } from "./csv";

export type SalesRow = { business_date: string; hour: number; net_sales: number };
export type ImportResult<T> = { rows: T[]; rejected: { line: number; reason: string }[] };

/**
 * Toast "sales by time" export: one row per clock hour ("5:00 PM"), no date
 * inside the file, so the business date is passed in. An optional Date column
 * is used instead when present (for multi-day exports).
 *
 * Hours after midnight belong to the previous calendar day's business day, so
 * 12:00 AM is stored as hour 24 of the business date, 1:00 AM as 25.
 */
export function parseToastSales(text: string, businessDate?: string): ImportResult<SalesRow> {
  const [header, ...body] = parseCsv(text);
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const iTime = col("time");
  const iSales = col("net sales");
  const iDate = col("date");
  const result: ImportResult<SalesRow> = { rows: [], rejected: [] };
  if (iTime < 0 || iSales < 0) {
    result.rejected.push({ line: 1, reason: "Missing Time or Net Sales column" });
    return result;
  }

  body.forEach((r, i) => {
    const line = i + 2;
    const date = iDate >= 0 ? r[iDate]?.trim() : businessDate;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return result.rejected.push({ line, reason: "No business date (pass YYYY-MM-DD)" });
    }
    const m = /^(\d{1,2}):00\s*([AP]M)$/i.exec(r[iTime]?.trim() ?? "");
    const sales = Number(r[iSales]);
    if (!m || Number.isNaN(sales)) {
      return result.rejected.push({ line, reason: `Unreadable row: ${r.slice(0, 2).join(",")}` });
    }
    let hour = Number(m[1]) % 12;
    if (m[2].toUpperCase() === "PM") hour += 12;
    if (hour < 5) hour += 24; // after-midnight hours roll into the previous business day
    result.rows.push({ business_date: date, hour, net_sales: sales });
  });
  return result;
}
