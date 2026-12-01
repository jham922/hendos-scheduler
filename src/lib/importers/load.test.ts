import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { mergeDateRanges } from "./load";

describe("mergeDateRanges", () => {
  it("merges consecutive dates and keeps gaps", () => {
    expect(mergeDateRanges(["2027-01-20", "2027-01-18", "2027-01-19", "2027-01-23", "2027-01-18"])).toEqual([
      ["2027-01-18", "2027-01-20"],
      ["2027-01-23", "2027-01-23"],
    ]);
  });
  it("crosses month ends", () => {
    expect(mergeDateRanges(["2027-01-31", "2027-02-01"])).toEqual([["2027-01-31", "2027-02-01"]]);
  });
});

describe("phase 1 migration", () => {
  it("applies cleanly and seeds the spec's reference data", async () => {
    const db = new PGlite();
    await db.exec("create role service_role"); // present on Supabase, not in a bare Postgres
    await db.exec(readFileSync("supabase/migrations/20261129000000_phase1_schema.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/20261129000100_learning_history.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/20261201000000_mid_shift.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/20261201000100_closed_dates.sql", "utf8"));
    await db.exec("set search_path = scheduling");
    const mins = await db.query<{ position: string; shift: string; minimum: number }>(
      "select p.name as position, m.shift, m.minimum from staffing_minimums m join positions p on p.id = m.position_id",
    );
    expect(mins.rows).toHaveLength(16);
    expect(mins.rows.find((r) => r.position === "Server" && r.shift === "day")?.minimum).toBe(2);
    expect(mins.rows.find((r) => r.position === "Expo" && r.shift === "day")?.minimum).toBe(0);
    const fri = await db.query<{ end_min: number }>("select end_min from shift_defs where weekday = 5 and shift = 'night'");
    expect(fri.rows[0].end_min).toBe(1470); // 12:30a
    const closed = await db.query("select name from holidays where kind = 'closed' order by name");
    expect(closed.rows.map((r: any) => r.name)).toEqual(["Christmas Day", "Thanksgiving"]);
  });
});
