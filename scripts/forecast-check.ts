// Read-only. Shows which sales history a forecast date needs, what is loaded, and the hourly forecast.
//   npm run forecast -- 2026-12-05
import { createClient } from "@supabase/supabase-js";
import { forecastHour, isClosedDay, lastYearStatus, markClosed, salesKey, type SalesLookup } from "../src/lib/forecast/forecast";
import { addDays, isClosed, lastYearDate } from "../src/lib/forecast/holidays";

async function main() {
  const date = process.argv[2];
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Usage: npm run forecast -- YYYY-MM-DD");
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");

  const db = createClient(url, key, { auth: { persistSession: false }, db: { schema: "scheduling" } });
  const needed = [1, 2, 3, 4].map((w) => addDays(date, -7 * w)).concat(lastYearDate(date));
  const { data, error } = await db.from("sales_hourly").select("business_date,hour,net_sales").in("business_date", needed);
  if (error) throw new Error(error.message);

  const closedRows = await db.from("closed_dates").select("date").in("date", [...needed, date]);
  if (closedRows.error) throw new Error(closedRows.error.message);
  const sales: SalesLookup = new Map();
  const loaded = new Map<string, number>();
  markClosed(sales, (closedRows.data ?? []).map((r) => r.date));
  for (const r of data ?? []) {
    sales.set(salesKey(r.business_date, r.hour), Number(r.net_sales));
    loaded.set(r.business_date, (loaded.get(r.business_date) ?? 0) + Number(r.net_sales));
  }

  if (isClosedDay(sales, date)) return console.log(`${date}: closed, no forecast.`);
  console.log(`Forecast for ${date}. History needed:`);
  for (const d of needed) {
    const label = d === needed[4] ? "same date last year" : "4-week trend";
    console.log(`  ${d}  ${label.padEnd(20)} ${loaded.has(d) ? `loaded, $${loaded.get(d)!.toFixed(0)} net` : sales.has(`${d}|closed`) ? "closed (recorded)" : "MISSING"}`);
  }
  const ly = lastYearStatus(sales, date);
  if (ly !== "used") console.log(`\nNo last-year source: ${ly === "closed" ? "closed last year" : "last year not loaded"}. The forecast uses the 4-week trend alone.`);
  console.log("\nhour  trend    last yr  forecast");
  const flags: string[] = [];
  let total = 0;
  for (let h = 0; h < 30; h++) {
    const f = forecastHour(sales, date, h);
    if (f.forecast === null || (f.forecast === 0 && !f.trendValue && !f.lastYearValue)) continue; // hours with no sales ever
    total += f.forecast;
    const n = (v: number | null) => (v === null ? "-" : v.toFixed(0)).padStart(7);
    console.log(`${String(h).padStart(4)} ${n(f.trendValue)}  ${n(f.lastYearValue)}  ${n(f.forecast)}${f.flag ? "  *" : ""}`);
    if (f.flag) flags.push(`  hour ${h}: ${f.flag}`);
  }
  if (flags.length) console.log(`\n* Unusual:\n${flags.join("\n")}`);
  console.log(`\nDay total forecast: $${total.toFixed(0)}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
