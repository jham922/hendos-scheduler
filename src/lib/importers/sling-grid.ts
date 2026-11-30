import { parseCsv } from "./csv";
import { isManagerJob, normalizePosition } from "./positions";

export type GridShift = {
  date: string;
  /** Sling name as shown, or null for an unassigned shift. */
  employee: string | null;
  position: string;
  start_min: number;
  end_min: number; // past 1440 runs past midnight
  shift: "day" | "night";
  note: string | null;
};
export type GridUnavailable = {
  employee: string;
  date: string;
  start_min: number;
  end_min: number;
  kind: "unavailable" | "time_off";
  pending: boolean;
};
export type GridResult = {
  dates: string[];
  shifts: GridShift[];
  unavailable: GridUnavailable[];
  /** Employee -> positions whose section they appear under in Sling. */
  classifications: Map<string, Set<string>>;
  warnings: string[];
};

const TIME = /(\d{1,2}):(\d{2})\s*([AP]M)/i;
const BLOCK_START = /^(All day|\d{1,2}:\d{2}\s*[AP]M\s*-\s*\d{1,2}:\d{2}\s*[AP]M)/i;

function minutes(t: string): number {
  const m = TIME.exec(t)!;
  return (Number(m[1]) % 12) * 60 + Number(m[2]) + (m[3].toUpperCase() === "PM" ? 720 : 0);
}

function range(head: string): [number, number] {
  if (/^all day/i.test(head)) return [0, 1440];
  const [a, b] = head.split("•")[0].split("-");
  const start = minutes(a);
  let end = minutes(b);
  if (end <= start) end += 1440; // 5:00 PM - 12:00 AM and 4:00 PM - 1:00 AM
  return [start, end];
}

/** Standard day/night split: a shift starting before 3:00p is a day shift. */
export const shiftOf = (startMin: number): "day" | "night" => (startMin < 15 * 60 ? "day" : "night");

/**
 * Sling "shifts export": a weekly grid. The first row is the dates, then
 * single-cell rows that name a section (a position, "Unassigned shifts",
 * "Available shifts"), then one row per employee with one cell per date. A
 * cell holds blocks separated by blank lines: a shift ("Position • Location"),
 * unavailability, or time off. Pending requests are reported but not applied.
 */
export function parseSlingGrid(text: string): GridResult {
  const rows = parseCsv(text);
  const out: GridResult = { dates: [], shifts: [], unavailable: [], classifications: new Map(), warnings: [] };
  if (!rows.length) return out;
  out.dates = rows[0].slice(1);

  let section = "";
  const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    if (r.length === 1) {
      section = r[0].trim();
      continue;
    }
    const employee = r[0].replace(/\s+/g, " ").trim() || null;
    const sectionPosition = normalizePosition(section);
    if (employee && sectionPosition) {
      if (!out.classifications.has(employee)) out.classifications.set(employee, new Set());
      out.classifications.get(employee)!.add(sectionPosition);
    }
    const unassigned = section === "Unassigned shifts";
    if (!employee && !unassigned) continue; // "Available shifts" open to claim: not part of the baseline

    r.slice(1).forEach((cell, d) => {
      const date = out.dates[d];
      let block: string[] | null = null;
      const blocks: string[][] = [];
      for (const line of cell.split("\n")) {
        const l = line.replace(/ /g, " ").trim();
        if (BLOCK_START.test(l)) blocks.push((block = [l]));
        else if (block && l) block.push(l);
      }
      for (const b of blocks) {
        const [start_min, end_min] = range(b[0]);
        const kind = b[1] ?? "";
        if (/^unavailable|^time off/i.test(kind)) {
          if (!employee) continue;
          const key = `${employee}|${date}|${start_min}|${end_min}|${kind}`;
          if (seen.has(key)) continue; // repeated under each of the employee's positions
          seen.add(key);
          out.unavailable.push({
            employee,
            date,
            start_min,
            end_min,
            kind: /^time off/i.test(kind) ? "time_off" : "unavailable",
            pending: /pending/i.test(kind),
          });
          continue;
        }
        const position = normalizePosition(kind.split("•")[0]);
        if (!position && isManagerJob(kind.split("•")[0])) continue; // managers are not scheduled
        if (!position) {
          out.warnings.push(`Unknown position "${kind}" on ${date} for ${employee ?? "unassigned"}`);
          continue;
        }
        if (end_min - start_min > 16 * 60) {
          out.warnings.push(`${date} ${employee ?? "unassigned"} ${position}: shift is ${(end_min - start_min) / 60}h long, check the end time in Sling`);
        }
        const note = b.slice(2).join(" ").trim();
        out.shifts.push({
          date,
          employee,
          position,
          start_min,
          end_min,
          shift: shiftOf(start_min),
          note: note || null,
        });
      }
    });
  }
  return out;
}
