// Read-only. Lists the Toast sales days a week's forecast needs that are not loaded yet.
//   npm run needs -- 2026-11-23     (a Monday)
import { createClient } from "@supabase/supabase-js";
import { addDays, isClosed, lastYearDate } from "../src/lib/forecast/holidays";

async function main() {
  const weekStart = process.argv[2];
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!weekStart || new Date(`${weekStart}T00:00:00Z`).getUTCDay() !== 1) throw new Error("Usage: npm run needs -- YYYY-MM-DD (a Monday)");
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  const db = createClient(url, key, { auth: { persistSession: false }, db: { schema: "scheduling" } });

  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).filter((d) => !isClosed(d));
  const needed = [...new Set(dates.flatMap((d) => [1, 2, 3, 4].map((w) => addDays(d, -7 * w)).concat(lastYearDate(d))))].sort();
  const { data, error } = await db.from("sales_hourly").select("business_date").in("business_date", needed);
  if (error) throw new Error(error.message);
  const rec = await db.from("closed_dates").select("date").in("date", needed);
  if (rec.error) throw new Error(rec.error.message);
  const recorded = new Set((rec.data ?? []).map((r) => r.date));
  const loaded = new Set((data ?? []).map((r) => r.business_date));
  const missing = needed.filter((d) => !loaded.has(d));
  const closed = missing.filter((d) => isClosed(d) || recorded.has(d));
  const toPull = missing.filter((d) => !isClosed(d) && !recorded.has(d));

  const avail = await db.from("availability").select("date", { count: "exact", head: true }).gte("date", weekStart).lte("date", addDays(weekStart, 6));
  console.log(`Week of ${weekStart}: ${needed.length} sales days needed, ${loaded.size} loaded, ${toPull.length} to pull.`);
  console.log(`Availability rows loaded for the week: ${avail.count ?? 0}`);
  if (closed.length) console.log(`Skip (closed days, no sales): ${closed.join(", ")}`);
  console.log(`\nSales days to pull (Toast Sales summary, one business day each):\n${toPull.join("\n")}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
