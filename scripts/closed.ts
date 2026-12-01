// Closed dates beyond the built-in closed holidays. An empty day in the sales history is ambiguous
// (closed or not loaded); listing the date here says it was closed.
//   npm run closed -- list
//   npm run closed -- add 2025-11-25 [more dates...] --reason "Closed Tuesdays"
//   npm run closed -- remove 2025-11-25
import { createClient } from "@supabase/supabase-js";

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  const db = createClient(url, key, { auth: { persistSession: false }, db: { schema: "scheduling" } });
  const ri = rest.indexOf("--reason");
  const reason = ri >= 0 ? rest[ri + 1] : "Closed";
  const dates = rest.filter((x, i) => /^\d{4}-\d{2}-\d{2}$/.test(x) && i !== ri + 1);
  const run = async (q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) throw new Error(error.message);
  };

  if (cmd === "add" && dates.length) {
    await run(db.from("closed_dates").upsert(dates.map((date) => ({ date, reason })), { onConflict: "date" }));
    console.log(`Marked closed (${reason}): ${dates.join(", ")}`);
  } else if (cmd === "remove" && dates.length) {
    await run(db.from("closed_dates").delete().in("date", dates));
    console.log(`Removed: ${dates.join(", ")}`);
  } else if (cmd === "list") {
    const { data, error } = await db.from("closed_dates").select("date,reason").order("date");
    if (error) throw new Error(error.message);
    for (const r of data ?? []) console.log(`${r.date}  ${r.reason}`);
    if (!data?.length) console.log("No closed dates recorded.");
  } else throw new Error("Usage: closed <list | add DATE... [--reason text] | remove DATE...>");
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
