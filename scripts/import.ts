// Usage (loads .env.local for SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY):
//   npm run import -- sales <file.csv> --date 2026-11-21
//   npm run import -- employees <file.csv>
//   npm run import -- sling <file.csv> --as template|past [--aliases file.json]  (default config/sling-aliases.json: {aliases, ignore})
// aliases maps a Sling name to a Toast GUID; ignore lists Sling names to skip (inactive staff).
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { loadEmployees, loadSales, loadSlingGrid } from "../src/lib/importers/load";
import { parseSlingGrid } from "../src/lib/importers/sling-grid";
import { parseToastEmployees } from "../src/lib/importers/toast-employees";
import { parseToastSales } from "../src/lib/importers/toast-sales";

const [kind, file, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!kind || !file) throw new Error("Usage: import <sales|employees|sling> <file> [flags]. See scripts/import.ts");
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  const db = createClient(url, key, { auth: { persistSession: false }, db: { schema: "scheduling" } });
  const text = readFileSync(file, "utf8");
  if (file.toLowerCase().endsWith(".zip") || text.startsWith("PK")) {
    throw new Error(
      `${file} is a ZIP. Extract it first and import the sheet inside: for Toast Sales summary use "Time of day (totals).csv".`,
    );
  }
  const name = basename(file);

  let summary;
  if (kind === "sales") {
    const { rows, rejected } = parseToastSales(text, flag("date"));
    summary = await loadSales(db, rows, rejected, name);
  } else if (kind === "employees") {
    const { rows, rejected } = parseToastEmployees(text);
    const skip: string[] = JSON.parse(readFileSync("config/sling-aliases.json", "utf8")).ignore_toast_guids ?? [];
    summary = await loadEmployees(db, rows.filter((r) => !skip.includes(r.toast_guid)), rejected, name);
  } else if (kind === "sling") {
    const target = flag("as");
    if (target !== "template" && target !== "past") throw new Error("Pass --as template or --as past");
    const aliasFile = flag("aliases");
    const cfg = JSON.parse(readFileSync(aliasFile ?? "config/sling-aliases.json", "utf8"));
    summary = await loadSlingGrid(db, parseSlingGrid(text), target, name, cfg.aliases ?? {}, cfg.ignore ?? []);
  } else throw new Error(`Unknown import "${kind}"`);

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
