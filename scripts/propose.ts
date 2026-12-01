// Read-only. Proposes changes to the Sling template for one week and prints the change list and flags.
// Nothing is written to the database or to Sling.
//   npm run propose -- 2027-01-18 [--json out.json]     (the date must be a Monday)
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "node:fs";
import { proposeChanges, type Person } from "../src/lib/engine/propose";
import { lastYearStatus, markClosed, salesKey, shiftRevenue, type SalesLookup } from "../src/lib/forecast/forecast";
import { addDays, lastYearDate } from "../src/lib/forecast/holidays";

const tm = (m: number) => {
  const h = Math.floor((m % 1440) / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")}${h >= 12 ? "p" : "a"}`;
};

async function main() {
  const weekStart = process.argv[2];
  const jsonOut = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
  if (!weekStart || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || new Date(`${weekStart}T00:00:00Z`).getUTCDay() !== 1) {
    throw new Error("Usage: npm run propose -- YYYY-MM-DD (a Monday) [--json out.json]");
  }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  const db = createClient(url, key, { auth: { persistSession: false }, db: { schema: "scheduling" } });
  const get = async <T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data ?? [];
  };

  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const weekEnd = dates[6];
  const salesDates = [...new Set(dates.flatMap((d) => [1, 2, 3, 4].map((w) => addDays(d, -7 * w)).concat(lastYearDate(d))))];

  const [positions, employees, links, wageRows, template, defs, mins, avail, off, sales, closedRows] = await Promise.all([
    get(db.from("positions").select("id,name,is_foh")),
    get(db.from("employees").select("id,first_name,last_name,active,is_manager")),
    get(db.from("employee_positions").select("employee_id,position_id")),
    get(db.from("wages").select("employee_id,position_id,hourly_rate,effective_from").order("effective_from")),
    get(db.from("template_shifts").select("weekday,shift,start_min,end_min,position_id,employee_id").not("employee_id", "is", null)),
    get(db.from("shift_defs").select("weekday,shift,start_min,end_min")),
    get(db.from("staffing_minimums").select("position_id,shift,minimum")),
    get(db.from("availability").select("employee_id,date,start_min,end_min").gte("date", weekStart).lte("date", weekEnd)),
    get(db.from("time_off").select("employee_id,start_date,end_date").lte("start_date", weekEnd).gte("end_date", weekStart)),
    get(db.from("sales_hourly").select("business_date,hour,net_sales").in("business_date", salesDates)),
    get(db.from("closed_dates").select("date,reason")),
  ]);

  const lookup: SalesLookup = new Map(sales.map((r) => [salesKey(r.business_date, r.hour), Number(r.net_sales)]));
  markClosed(lookup, closedRows.map((c) => c.date));
  const closedDates = new Map<string, string>(closedRows.map((c) => [c.date, c.reason]));
  const people = new Map<number, Person>(
    employees.map((e) => [e.id, { id: e.id, name: `${e.first_name} ${e.last_name}`, active: e.active, isManager: e.is_manager, positions: new Set<number>(), wage: new Map() }]),
  );
  for (const l of links) people.get(l.employee_id)?.positions.add(l.position_id);
  for (const w of wageRows) people.get(w.employee_id)?.wage.set(w.position_id, Number(w.hourly_rate)); // ordered by effective_from, so the latest wins

  const assumeTemplate = avail.length === 0 && off.length === 0;
  if (assumeTemplate) {
    console.log("No Sling availability or time off is loaded for this week, so each person is assumed available only on the weekdays they work in the template.\n");
  }
  const proposal = proposeChanges({
    weekStart,
    assumeTemplateAvailability: assumeTemplate,
    positions: positions.map((p) => ({ id: p.id, name: p.name, isFoh: p.is_foh })),
    people: [...people.values()],
    template: template.map((t) => ({ weekday: t.weekday, shift: t.shift, startMin: t.start_min, endMin: t.end_min, positionId: t.position_id, employeeId: t.employee_id! })),
    shiftDefs: defs.filter((d) => d.shift !== "mid").map((d) => ({ weekday: d.weekday, shift: d.shift as "day" | "night", startMin: d.start_min, endMin: d.end_min })),
    minimums: new Map(mins.filter((m) => m.shift !== "mid").map((m) => [`${m.position_id}|${m.shift}`, m.minimum])),
    unavailable: avail.map((a) => ({ employeeId: a.employee_id, date: a.date, startMin: a.start_min, endMin: a.end_min })),
    timeOff: off.map((t) => ({ employeeId: t.employee_id, start: t.start_date, end: t.end_date })),
    closedDates,
    forecastNote: (date) => {
      const s = lastYearStatus(lookup, date);
      const ly = lastYearDate(date);
      if (s === "closed") return `Closed last year (${ly}${closedDates.get(ly) ? `, ${closedDates.get(ly)}` : ""}), so the forecast uses the 4-week trend alone`;
      if (s === "missing") return `No sales loaded for last year's matching day (${ly}), so the forecast uses the 4-week trend alone. Load it, or record it with "npm run closed" if the bar was closed`;
      return null;
    },
    revenue: (date, a, b) => shiftRevenue(lookup, date, a, b),
  });

  console.log(`Proposed changes for the week of ${weekStart} (read only; nothing is applied)\n`);
  if (!proposal.changes.length) console.log("  No changes.");
  for (const c of proposal.changes) {
    const who = c.kind === "swap" ? `${c.employee} replaces ${c.replaces}` : c.employee;
    const pct = c.laborPctAfter === null ? "no forecast" : `labor ${(c.laborPctAfter * 100).toFixed(1)}%`;
    console.log(`  ${c.date} ${c.kind.toUpperCase().padEnd(6)} ${c.position.padEnd(10)} ${tm(c.startMin)}-${tm(c.endMin)}  ${who}\n      ${c.reason} (${pct})`);
  }
  console.log(`\nFlags (${proposal.flags.length}):`);
  const byKind = new Map<string, number>();
  for (const f of proposal.flags) byKind.set(f.kind, (byKind.get(f.kind) ?? 0) + 1);
  console.log("  " + [...byKind].map(([k, n]) => `${k}: ${n}`).join(", "));
  for (const f of proposal.flags.filter((x) => x.kind !== "no_forecast")) console.log(`  ${f.date} ${f.shift ?? ""} ${f.kind}: ${f.detail}`);
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(proposal));
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
