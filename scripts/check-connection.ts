// npm run check: confirms this machine can read and write the `scheduling` schema.
import { createClient } from "@supabase/supabase-js";

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (in .env.local or the environment).");

  const db = createClient(url, key, { auth: { persistSession: false }, db: { schema: "scheduling" } });

  const read = await db.from("employees").select("*", { count: "exact", head: true });
  if (read.error) {
    const detail = read.error.message || read.error.hint || read.error.code || `HTTP ${read.status}`;
    const hint = read.status === 406 || /schema|PGRST106|not.*exposed/i.test(detail)
      ? "\nThe `scheduling` schema is not exposed. Supabase dashboard > Project Settings > API > Exposed schemas: add `scheduling`."
      : /permission|denied|JWT|apikey/i.test(detail)
        ? "\nThe key was rejected. Use the service_role key, not the anon or publishable key."
        : "";
    throw new Error(`Read failed: ${detail}${hint}`);
  }

  // Write test: log a row to import_runs, then remove it.
  const ins = await db.from("import_runs").insert({ source: "connection_check", file_name: "-" }).select("id").single();
  if (ins.error) throw new Error(`Write failed: ${ins.error.message}`);
  await db.from("import_runs").delete().eq("id", ins.data.id);

  console.log(`OK: read ${read.count} employees, write test passed.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
