import { addDays, holidayOn, isClosed } from "../forecast/holidays";
import { countsToward, type ShiftKind } from "../shifts";

/**
 * Proposes changes to the Sling template for one week. Pure: no I/O, nothing is
 * published. Rule priority (docs/spec.md): closed/availability/time off, then
 * California labor law, minimums, one shift per day, custom guidelines (not yet
 * handled), labor cap, schedule consistency (the template is kept unless a rule
 * forces a change). Front-of-house positions only.
 */

export type Std = "day" | "night";

export type Person = {
  id: number;
  name: string;
  active: boolean;
  isManager: boolean;
  positions: Set<number>;
  /** Hourly base wage by position id. */
  wage: Map<number, number>;
};
export type TemplateShift = {
  weekday: number; // 0 = Sunday
  shift: ShiftKind;
  startMin: number;
  endMin: number;
  positionId: number;
  employeeId: number;
};
export type ShiftDef = { weekday: number; shift: Std; startMin: number; endMin: number };

export type EngineInput = {
  /** A Monday, YYYY-MM-DD. The week runs Monday to Sunday. */
  weekStart: string;
  positions: { id: number; name: string; isFoh: boolean }[];
  people: Person[];
  template: TemplateShift[];
  shiftDefs: ShiftDef[];
  /** Minimum headcount keyed `${positionId}|${day|night}`. */
  minimums: Map<string, number>;
  unavailable: { employeeId: number; date: string; startMin: number; endMin: number }[];
  timeOff: { employeeId: number; start: string; end: string }[];
  /** Forecast revenue for the hours between two minutes of a business day, or null if unknown. */
  revenue: (date: string, startMin: number, endMin: number) => number | null;
  /**
   * When Sling availability is not loaded, treat each person as available only on the
   * weekdays they hold a template shift. Nobody else is known to be available, so
   * a short minimum is flagged open instead of being filled from guesses.
   */
  assumeTemplateAvailability?: boolean;
  /** Extra closed dates from the closed_dates table (date -> reason). Holidays that close the bar are built in. */
  closedDates?: ReadonlyMap<string, string>;
  /** A note about how a day's forecast was made (for example no last-year data). Becomes a flag on that day. */
  forecastNote?: (date: string) => string | null;
  capPct?: number; // default 0.15
  maxWeekHours?: number; // default 40
};

export type Change = {
  kind: "add" | "remove" | "swap";
  date: string;
  shift: ShiftKind;
  position: string;
  startMin: number;
  endMin: number;
  employee: string;
  /** For a swap: who the employee replaces. */
  replaces?: string;
  reason: string;
  /** Front-of-house labor % of the shift's forecast revenue after all changes, if there is a forecast. */
  laborPctAfter: number | null;
};

export type Flag = {
  kind: "open_minimum" | "over_cap" | "no_forecast" | "forecast_source" | "overtime" | "seventh_day" | "close_then_open";
  date: string;
  shift?: Std;
  detail: string;
};

export type ShiftLabor = { date: string; shift: Std; revenue: number | null; cost: number; pct: number | null };

export type Proposal = {
  changes: Change[];
  flags: Flag[];
  labor: ShiftLabor[];
  /** Front-of-house shifts after the changes. */
  shifts: { date: string; shift: ShiftKind; startMin: number; endMin: number; position: string; employee: string; added: boolean }[];
};

type Work = {
  date: string;
  weekday: number;
  shift: ShiftKind;
  startMin: number;
  endMin: number;
  positionId: number;
  employeeId: number;
  added: boolean;
};

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const hours = (s: { startMin: number; endMin: number }) => (s.endMin - s.startMin) / 60;
const CLOSE_MIN = 1440; // a shift ending at or after midnight is a close
const OPEN_BEFORE_MIN = 14 * 60;

export function proposeChanges(input: EngineInput): Proposal {
  const cap = input.capPct ?? 0.15;
  const maxHours = input.maxWeekHours ?? 40;
  const dates = Array.from({ length: 7 }, (_, i) => addDays(input.weekStart, i));
  const people = new Map(input.people.map((p) => [p.id, p]));
  const posName = new Map(input.positions.map((p) => [p.id, p.name]));
  const foh = input.positions.filter((p) => p.isFoh).map((p) => p.id);
  const templateDays = new Map<number, Set<number>>();
  for (const t of input.template) templateDays.set(t.employeeId, (templateDays.get(t.employeeId) ?? new Set()).add(t.weekday));
  const def = (weekday: number, std: Std) => input.shiftDefs.find((d) => d.weekday === weekday && d.shift === std);

  const changes: (Omit<Change, "laborPctAfter"> & { std: Std })[] = [];
  const flags: Flag[] = [];
  const nameOf = (id: number) => people.get(id)?.name ?? `#${id}`;
  const stdOf = (k: ShiftKind): Std => countsToward(k)[countsToward(k).length - 1];

  const isAvailable = (id: number, date: string, startMin: number, endMin: number) =>
    !input.timeOff.some((t) => t.employeeId === id && t.start <= date && date <= t.end) &&
    !input.unavailable.some((u) => u.employeeId === id && u.date === date && u.startMin < endMin && startMin < u.endMin);

  // ---- 1. Expand the template to this week's dates.
  let work: Work[] = [];
  for (const date of dates) {
    const weekday = weekdayOf(date);
    for (const t of input.template) {
      if (t.weekday !== weekday || !foh.includes(t.positionId)) continue;
      work.push({ date, weekday, shift: t.shift, startMin: t.startMin, endMin: t.endMin, positionId: t.positionId, employeeId: t.employeeId, added: false });
    }
  }
  work.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.employeeId - b.employeeId);

  const removedSlots: { date: string; positionId: number; shift: ShiftKind; employeeId: number }[] = [];
  const remove = (w: Work, reason: string) => {
    changes.push({ kind: "remove", std: stdOf(w.shift), date: w.date, shift: w.shift, position: posName.get(w.positionId)!, startMin: w.startMin, endMin: w.endMin, employee: nameOf(w.employeeId), reason });
    removedSlots.push({ date: w.date, positionId: w.positionId, shift: w.shift, employeeId: w.employeeId });
  };

  const closedOn = (d: string) => isClosed(d) || !!input.closedDates?.has(d);

  // ---- 2. Closed days, availability and time off, positions, one shift per day.
  const kept: Work[] = [];
  const workingOn = (id: number, date: string) => kept.some((k) => k.employeeId === id && k.date === date);
  for (const w of work) {
    const p = people.get(w.employeeId);
    const holiday = holidayOn(w.date);
    if (closedOn(w.date)) remove(w, `Closed for ${holiday ?? input.closedDates?.get(w.date) ?? "the day"}`);
    else if (!p || !p.active || p.isManager) remove(w, `${nameOf(w.employeeId)} is not an active hourly employee`);
    else if (!p.positions.has(w.positionId)) remove(w, `${p.name} is not classified as ${posName.get(w.positionId)} in Sling`);
    else if (!isAvailable(w.employeeId, w.date, w.startMin, w.endMin)) remove(w, `${p.name} is unavailable or on approved time off`);
    else if (workingOn(w.employeeId, w.date)) remove(w, `${p.name} already has a shift that day (one shift per day)`);
    else kept.push(w);
  }
  work = kept;

  const weekHours = (id: number) => work.filter((w) => w.employeeId === id).reduce((a, w) => a + hours(w), 0);
  const daysWorked = (id: number) => new Set(work.filter((w) => w.employeeId === id).map((w) => w.date));
  const closedPrevNight = (id: number, date: string) =>
    work.some((w) => w.employeeId === id && w.date === addDays(date, -1) && w.endMin >= CLOSE_MIN);
  const headcount = (date: string, positionId: number, std: Std) =>
    work.filter((w) => w.date === date && w.positionId === positionId && countsToward(w.shift).includes(std)).length;

  // ---- 3. Minimums, in date order. Fill from available, qualified people only.
  for (const date of dates) {
    if (closedOn(date)) continue;
    const weekday = weekdayOf(date);
    for (const std of ["day", "night"] as Std[]) {
      const d = def(weekday, std);
      if (!d) continue;
      for (const positionId of foh) {
        const min = input.minimums.get(`${positionId}|${std}`) ?? 0;
        while (headcount(date, positionId, std) < min) {
          const eligible = input.people.filter(
            (p) =>
              p.active &&
              !p.isManager &&
              p.positions.has(positionId) &&
              (!input.assumeTemplateAvailability || templateDays.get(p.id)?.has(weekday)) &&
              !work.some((w) => w.employeeId === p.id && w.date === date) &&
              isAvailable(p.id, date, d.startMin, d.endMin) &&
              weekHours(p.id) + hours(d) <= maxHours &&
              daysWorked(p.id).size < 6,
          );
          eligible.sort(
            (a, b) =>
              Number(std === "day" && closedPrevNight(a.id, date)) - Number(std === "day" && closedPrevNight(b.id, date)) ||
              weekHours(a.id) - weekHours(b.id) ||
              a.id - b.id,
          );
          const pick = eligible[0];
          if (!pick) {
            flags.push({
              kind: "open_minimum",
              date,
              shift: std,
              detail: `${posName.get(positionId)} ${headcount(date, positionId, std)}/${min}: no available, qualified employee. Leave open.`,
            });
            break;
          }
          const slot = removedSlots.findIndex(
            (r) => r.date === date && r.positionId === positionId && countsToward(r.shift).includes(std),
          );
          const replaced = slot >= 0 ? removedSlots.splice(slot, 1)[0] : null;
          const reopen = std === "day" && closedPrevNight(pick.id, date);
          if (reopen) flags.push({ kind: "close_then_open", date, shift: std, detail: `${pick.name} closes the night before and is the only option for this shift` });
          work.push({ date, weekday, shift: std, startMin: d.startMin, endMin: d.endMin, positionId, employeeId: pick.id, added: true });
          changes.push({
            kind: replaced ? "swap" : "add",
            std,
            date,
            shift: std,
            position: posName.get(positionId)!,
            startMin: d.startMin,
            endMin: d.endMin,
            employee: pick.name,
            replaces: replaced ? nameOf(replaced.employeeId) : undefined,
            reason: replaced
              ? `Covers ${nameOf(replaced.employeeId)}'s removed shift to keep the ${std} minimum of ${min}`
              : `${posName.get(positionId)} ${std} minimum is ${min}`,
          });
        }
      }
    }
  }

  // ---- 4. Labor cap per shift. Minimums win; trim extras only.
  const windowCost = (date: string, std: Std) => {
    const d = def(weekdayOf(date), std)!;
    let cost = 0;
    for (const w of work.filter((x) => x.date === date)) {
      const p = people.get(w.employeeId)!;
      const rate = p.wage.get(w.positionId) ?? 0;
      // A shift's cost lands in the standard shift it overlaps; a mid splits across both.
      const other = def(weekdayOf(date), std === "day" ? "night" : "day")!;
      const mine = Math.max(0, Math.min(w.endMin, d.endMin) - Math.max(w.startMin, d.startMin));
      const theirs = Math.max(0, Math.min(w.endMin, other.endMin) - Math.max(w.startMin, other.startMin));
      const outside = (w.endMin - w.startMin) - mine - theirs;
      const share = mine + (outside > 0 && stdOf(w.shift) === std ? outside : 0);
      cost += (rate * share) / 60;
    }
    return cost;
  };
  const labor: ShiftLabor[] = [];
  for (const date of dates) {
    if (closedOn(date)) continue;
    const note = input.forecastNote?.(date);
    if (note) flags.push({ kind: "forecast_source", date, detail: note });
    for (const std of ["day", "night"] as Std[]) {
      const d = def(weekdayOf(date), std);
      if (!d) continue;
      const revenue = input.revenue(date, d.startMin, d.endMin);
      if (revenue === null) {
        flags.push({ kind: "no_forecast", date, shift: std, detail: "No forecast for this shift, so the labor cap was not checked" });
      } else {
        let cost = windowCost(date, std);
        while (cost > cap * revenue) {
          const trimmable = work
            .filter((w) => w.date === date && countsToward(w.shift).includes(std))
            .filter((w) =>
              countsToward(w.shift).every((s) => headcount(date, w.positionId, s) - 1 >= (input.minimums.get(`${w.positionId}|${s}`) ?? 0)),
            );
          if (!trimmable.length) break;
          const save = (w: Work) => (people.get(w.employeeId)!.wage.get(w.positionId) ?? 0) * hours(w);
          trimmable.sort((a, b) => save(b) - save(a) || a.employeeId - b.employeeId);
          const w = trimmable[0];
          work = work.filter((x) => x !== w);
          changes.push({
            kind: "remove",
            std,
            date,
            shift: w.shift,
            position: posName.get(w.positionId)!,
            startMin: w.startMin,
            endMin: w.endMin,
            employee: nameOf(w.employeeId),
            reason: `Over the ${(cap * 100).toFixed(0)}% labor cap and above the minimum`,
          });
          cost = windowCost(date, std);
        }
        if (cost > cap * revenue) {
          flags.push({
            kind: "over_cap",
            date,
            shift: std,
            detail: `Labor is ${((cost / revenue) * 100).toFixed(1)}% of forecast revenue with minimums only (cap ${(cap * 100).toFixed(0)}%)`,
          });
        }
      }
      const cost = windowCost(date, std);
      labor.push({ date, shift: std, revenue, cost, pct: revenue ? cost / revenue : null });
    }
  }

  // ---- 5. California labor law checks on the final schedule.
  const ids = new Set(work.map((w) => w.employeeId));
  for (const id of ids) {
    const h = weekHours(id);
    if (h > maxHours) flags.push({ kind: "overtime", date: dates[0], detail: `${nameOf(id)} is scheduled ${h.toFixed(1)} hours, over ${maxHours}. A manager must approve.` });
    if (daysWorked(id).size === 7) flags.push({ kind: "seventh_day", date: dates[6], detail: `${nameOf(id)} works all 7 days` });
    for (const w of work.filter((x) => x.employeeId === id && x.endMin >= CLOSE_MIN)) {
      const next = work.find((x) => x.employeeId === id && x.date === addDays(w.date, 1) && x.startMin < OPEN_BEFORE_MIN);
      if (next && !flags.some((f) => f.kind === "close_then_open" && f.date === next.date && f.detail.startsWith(nameOf(id)))) {
        flags.push({ kind: "close_then_open", date: next.date, detail: `${nameOf(id)} closes ${w.date} and opens ${next.date}` });
      }
    }
  }

  const pct = (date: string, std: Std) => labor.find((l) => l.date === date && l.shift === std)?.pct ?? null;
  return {
    changes: changes
      .map(({ std, ...c }) => ({ ...c, laborPctAfter: pct(c.date, std) }))
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.startMin - b.startMin ||
          Number(a.kind !== "remove") - Number(b.kind !== "remove") ||
          a.employee.localeCompare(b.employee),
      ),
    flags,
    labor,
    shifts: work
      .map((w) => ({ date: w.date, shift: w.shift, startMin: w.startMin, endMin: w.endMin, position: posName.get(w.positionId)!, employee: nameOf(w.employeeId), added: w.added }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin),
  };
}
