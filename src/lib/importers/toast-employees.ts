import { parseCsv } from "./csv";
import { isManagerJob, normalizePosition } from "./positions";

/** Toast logins that are not people (kitchen display, online ordering, drivers, etc.). */
const SYSTEM_ACCOUNTS = new Set([
  "tds driver",
  "kds login",
  "expo expo",
  "inkind mangers",
  "default online ordering",
]);

export type ImportedEmployee = {
  toast_guid: string;
  first_name: string;
  last_name: string;
  is_manager: boolean;
  /** Scheduled positions with their hourly rate. */
  positions: { position: string; hourly_rate: number }[];
  /** Job descriptions we do not schedule (reporting, driver, etc.). */
  ignored_jobs: string[];
};

/**
 * Toast "active employees" export. Email and phone columns are deliberately
 * never read. Job Descriptions and Wages are "; "-separated, in matching order.
 * Empty values show up as the literal ''.
 */
export function parseToastEmployees(text: string) {
  const [header, ...body] = parseCsv(text);
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const iGuid = col("guid");
  const iLast = col("last name");
  const iFirst = col("first name");
  const iJobs = col("job descriptions");
  const iWages = col("wages");
  const rows: ImportedEmployee[] = [];
  const rejected: { line: number; reason: string }[] = [];
  if ([iGuid, iLast, iFirst, iJobs, iWages].some((i) => i < 0)) {
    return { rows, rejected: [{ line: 1, reason: "Missing expected columns" }] };
  }

  const split = (s: string) =>
    s
      .split(";")
      .map((x) => x.trim())
      .filter((x) => x && x !== "''");

  body.forEach((r, i) => {
    const guid = r[iGuid]?.trim();
    if (!guid) return rejected.push({ line: i + 2, reason: "No GUID" });
    if (SYSTEM_ACCOUNTS.has(`${r[iFirst]} ${r[iLast]}`.trim().toLowerCase())) return;
    const jobs = split(r[iJobs] ?? "");
    const wages = split(r[iWages] ?? "");
    const e: ImportedEmployee = {
      toast_guid: guid,
      first_name: r[iFirst].trim(),
      last_name: r[iLast].trim(),
      is_manager: jobs.some(isManagerJob),
      positions: [],
      ignored_jobs: [],
    };
    jobs.forEach((job, j) => {
      const position = normalizePosition(job);
      const rate = Number(wages[j] ?? wages[0]);
      if (position && !Number.isNaN(rate)) e.positions.push({ position, hourly_rate: rate });
      else if (!isManagerJob(job)) e.ignored_jobs.push(job);
    });
    rows.push(e);
  });
  return { rows, rejected };
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Match "First Last" names from the Sling grid to Toast employees. Tries the
 * exact full name, then a unique last name with a first name that starts with
 * the Sling first name (Iza vs Izael). `overrides` maps a Sling name to a
 * Toast GUID for anything left over.
 */
export function matchSlingNames(
  slingNames: string[],
  employees: ImportedEmployee[],
  overrides: Record<string, string> = {},
) {
  const matched = new Map<string, string>();
  const unmatched: string[] = [];
  for (const name of slingNames) {
    if (overrides[name]) {
      matched.set(name, overrides[name]);
      continue;
    }
    const full = employees.filter((e) => norm(`${e.first_name} ${e.last_name}`) === norm(name));
    if (full.length === 1) {
      matched.set(name, full[0].toast_guid);
      continue;
    }
    const [first, ...rest] = norm(name).split(" ");
    const last = rest.join(" ");
    const loose = employees.filter(
      (e) => norm(e.last_name) === last && norm(e.first_name).startsWith(first),
    );
    if (loose.length === 1) matched.set(name, loose[0].toast_guid);
    else unmatched.push(name);
  }
  return { matched, unmatched };
}
