import type { SupabaseClient } from "@supabase/supabase-js";
import type { GridResult } from "./sling-grid";
import { matchSlingNames, type ImportedEmployee } from "./toast-employees";
import type { SalesRow } from "./toast-sales";

type Db = SupabaseClient<any, "scheduling", any>;
type Reject = { line?: number; reason: string };

export type LoadSummary = {
  source: string;
  read: number;
  upserted: number;
  rejected: Reject[];
  notes: string[];
};

const CHUNK = 500;

function ok<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

async function inChunks<T>(rows: T[], fn: (chunk: T[]) => PromiseLike<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await fn(rows.slice(i, i + CHUNK));
}

async function logRun(db: Db, fileName: string, s: LoadSummary) {
  ok(
    await db.from("import_runs").insert({
      source: s.source,
      file_name: fileName,
      rows_read: s.read,
      rows_upserted: s.upserted,
      rows_rejected: s.rejected.length,
      errors: s.rejected.length || s.notes.length ? { rejected: s.rejected, notes: s.notes } : null,
    }),
    "import_runs",
  );
}

async function positionIds(db: Db): Promise<Map<string, number>> {
  const rows = ok(await db.from("positions").select("id,name"), "positions") as { id: number; name: string }[];
  return new Map(rows.map((p) => [p.name, p.id]));
}

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Merge consecutive dates into [start, end] ranges. */
export function mergeDateRanges(dates: string[]): [string, string][] {
  const sorted = [...new Set(dates)].sort();
  const out: [string, string][] = [];
  for (const d of sorted) {
    const last = out[out.length - 1];
    const next = last && new Date(`${last[1]}T00:00:00Z`);
    if (next) next.setUTCDate(next.getUTCDate() + 1);
    if (last && next!.toISOString().slice(0, 10) === d) last[1] = d;
    else out.push([d, d]);
  }
  return out;
}

// ---------- Toast sales ----------

export async function loadSales(
  db: Db,
  rows: SalesRow[],
  rejected: Reject[],
  fileName: string,
): Promise<LoadSummary> {
  await inChunks(rows, async (chunk) =>
    ok(await db.from("sales_hourly").upsert(chunk, { onConflict: "business_date,hour" }), "sales_hourly"),
  );
  const totals = new Map<string, { sum: number; hours: number }>();
  for (const r of rows) {
    const t = totals.get(r.business_date) ?? { sum: 0, hours: 0 };
    totals.set(r.business_date, { sum: t.sum + r.net_sales, hours: t.hours + 1 });
  }
  const notes = [...totals].map(([d, t]) => `${d}: net sales $${t.sum.toFixed(2)} across ${t.hours} hours`);
  const summary: LoadSummary = { source: "toast_sales", read: rows.length + rejected.length, upserted: rows.length, rejected, notes };
  await logRun(db, fileName, summary);
  return summary;
}

// ---------- Toast employees, positions and wages ----------

export async function loadEmployees(
  db: Db,
  employees: ImportedEmployee[],
  rejected: Reject[],
  fileName: string,
): Promise<LoadSummary> {
  const positions = await positionIds(db);
  const notes: string[] = [];

  const saved = ok(
    await db
      .from("employees")
      .upsert(
        employees.map((e) => ({
          toast_guid: e.toast_guid,
          first_name: e.first_name,
          last_name: e.last_name,
          is_manager: e.is_manager,
          active: true,
        })),
        { onConflict: "toast_guid" },
      )
      .select("id,toast_guid"),
    "employees",
  ) as { id: number; toast_guid: string }[];
  const idByGuid = new Map(saved.map((e) => [e.toast_guid, e.id]));

  const links: { employee_id: number; position_id: number }[] = [];
  const wages: { employee_id: number; position_id: number; hourly_rate: number }[] = [];
  for (const e of employees) {
    const employee_id = idByGuid.get(e.toast_guid)!;
    for (const p of e.positions) {
      const position_id = positions.get(p.position);
      if (!position_id) {
        notes.push(`Position "${p.position}" is not in the positions table`);
        continue;
      }
      links.push({ employee_id, position_id });
      wages.push({ employee_id, position_id, hourly_rate: p.hourly_rate });
    }
  }
  await inChunks(links, async (c) =>
    ok(await db.from("employee_positions").upsert(c, { onConflict: "employee_id,position_id" }), "employee_positions"),
  );
  await inChunks(wages, async (c) =>
    ok(await db.from("wages").upsert(c, { onConflict: "employee_id,position_id,effective_from" }), "wages"),
  );

  // Anyone in the database but missing from this active list is marked inactive.
  const guids = employees.map((e) => e.toast_guid);
  const stale = ok(await db.from("employees").select("id,toast_guid").eq("active", true), "employees") as { id: number; toast_guid: string }[];
  const gone = stale.filter((e) => !guids.includes(e.toast_guid)).map((e) => e.id);
  if (gone.length) {
    ok(await db.from("employees").update({ active: false }).in("id", gone), "deactivate");
    notes.push(`${gone.length} employees not in this export were marked inactive`);
  }

  const summary: LoadSummary = { source: "toast_employees", read: employees.length + rejected.length, upserted: employees.length, rejected, notes };
  await logRun(db, fileName, summary);
  return summary;
}

// ---------- Sling weekly grid ----------

export type SlingTarget = "template" | "past";

/**
 * Loads one Sling grid. "template" replaces the schedule template with the
 * week's assigned shifts (by weekday); unassigned shifts are not kept, because
 * the app only shows a shift as open when nobody can be placed on it. "past" replaces the published shifts for the
 * dates in the file. Availability and approved time off are loaded either way.
 * Shifts, availability and time off for names that match no Toast employee are
 * skipped and reported; pass `aliases` (Sling name -> Toast GUID) to fix them.
 */
export async function loadSlingGrid(
  db: Db,
  grid: GridResult,
  target: SlingTarget,
  fileName: string,
  aliases: Record<string, string> = {},
  ignore: string[] = [],
): Promise<LoadSummary> {
  const positions = await positionIds(db);
  const ignored = new Set(ignore);
  const notes = [...grid.warnings];

  // Resolve Sling names to employees.
  const people = ok(
    await db.from("employees").select("id,toast_guid,sling_name,first_name,last_name"),
    "employees",
  ) as { id: number; toast_guid: string; sling_name: string | null; first_name: string; last_name: string }[];
  const names = new Set<string>(
    [
      ...grid.classifications.keys(),
      ...grid.shifts.flatMap((s) => (s.employee ? [s.employee] : [])),
      ...grid.unavailable.map((u) => u.employee),
    ].filter((n) => !ignored.has(n)),
  );
  const idByName = new Map<string, number>();
  const byName = new Map(people.filter((p) => p.sling_name).map((p) => [p.sling_name!, p.id]));
  const needMatch = [...names].filter((n) => !byName.has(n) || aliases[n]);
  const { matched, unmatched } = matchSlingNames(
    needMatch,
    people.map((p) => ({ ...p, is_manager: false, positions: [], ignored_jobs: [] })),
    aliases,
  );
  const idByGuid = new Map(people.map((p) => [p.toast_guid, p.id]));
  for (const n of names) {
    const id = (aliases[n] ? idByGuid.get(aliases[n]) : undefined) ?? byName.get(n) ?? idByGuid.get(matched.get(n) ?? "");
    if (id) idByName.set(n, id);
  }
  for (const [name, guid] of matched) {
    ok(await db.from("employees").update({ sling_name: name }).eq("toast_guid", guid), "sling_name");
  }
  if (unmatched.length) notes.push(`No Toast employee matched: ${unmatched.join(", ")}. Their rows were skipped.`);

  // Position classification from Sling sections.
  const links = [...grid.classifications].flatMap(([name, set]) =>
    idByName.has(name)
      ? [...set].map((p) => ({ employee_id: idByName.get(name)!, position_id: positions.get(p)! })).filter((l) => l.position_id)
      : [],
  );
  await inChunks(links, async (c) =>
    ok(await db.from("employee_positions").upsert(c, { onConflict: "employee_id,position_id" }), "employee_positions"),
  );

  // Shifts.
  const skippedShifts = grid.shifts.filter((s) => s.employee && !ignored.has(s.employee) && !idByName.has(s.employee)).length;
  const droppedOpen = target === "template" ? grid.shifts.filter((s) => !s.employee).length : 0;
  if (droppedOpen) notes.push(`${droppedOpen} unassigned shifts left out of the template`);
  const shiftRows = grid.shifts
    .filter((s) => (target === "template" ? !!s.employee : true) && (!s.employee || idByName.has(s.employee)))
    .map((s) => ({
      shift: s.shift,
      start_min: s.start_min,
      end_min: s.end_min,
      position_id: positions.get(s.position)!,
      employee_id: s.employee ? idByName.get(s.employee)! : null,
      ...(target === "template" ? { weekday: weekdayOf(s.date), note: s.note } : { date: s.date }),
    }));
  if (skippedShifts) notes.push(`${skippedShifts} shifts skipped (unmatched employee)`);

  if (target === "template") {
    ok(await db.from("template_shifts").delete().neq("id", 0), "clear template");
    await inChunks(shiftRows, async (c) => ok(await db.from("template_shifts").insert(c), "template_shifts"));
  } else {
    ok(await db.from("past_schedule_shifts").delete().in("date", grid.dates), "clear past shifts");
    await inChunks(shiftRows, async (c) => ok(await db.from("past_schedule_shifts").insert(c), "past_schedule_shifts"));
  }

  // Availability and approved time off. Pending requests are not applied.
  const approved = grid.unavailable.filter((u) => !u.pending && idByName.has(u.employee));
  const unavailable = approved
    .filter((u) => u.kind === "unavailable")
    .map((u) => ({ employee_id: idByName.get(u.employee)!, date: u.date, start_min: u.start_min, end_min: u.end_min }));
  ok(await db.from("availability").delete().in("date", grid.dates), "clear availability");
  await inChunks(unavailable, async (c) =>
    ok(await db.from("availability").upsert(c, { onConflict: "employee_id,date,start_min,end_min" }), "availability"),
  );

  const offByEmployee = new Map<string, string[]>();
  for (const u of approved.filter((x) => x.kind === "time_off")) {
    offByEmployee.set(u.employee, [...(offByEmployee.get(u.employee) ?? []), u.date]);
  }
  const timeOff = [...offByEmployee].flatMap(([name, dates]) =>
    mergeDateRanges(dates).map(([start_date, end_date]) => ({ employee_id: idByName.get(name)!, start_date, end_date })),
  );
  await inChunks(timeOff, async (c) =>
    ok(await db.from("time_off").upsert(c, { onConflict: "employee_id,start_date,end_date" }), "time_off"),
  );

  const pending = grid.unavailable.filter((u) => u.pending).length;
  if (pending) notes.push(`${pending} pending requests were not applied`);

  const summary: LoadSummary = {
    source: `sling_${target}`,
    read: grid.shifts.length + grid.unavailable.length,
    upserted: shiftRows.length + unavailable.length + timeOff.length,
    rejected: unmatched.map((n) => ({ reason: `Unmatched Sling name: ${n}` })),
    notes,
  };
  await logRun(db, fileName, summary);
  return summary;
}
