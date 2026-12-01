# Hendo's Scheduling App

Full rules are in `docs/spec.md`. That file is the source of truth; this is the summary.

## What it does

Writes a weekly draft schedule for Hendo's Barrel House hourly staff. The Sling template is the baseline, and the app only decides what to change. A manager reviews and publishes in Sling. **The app never publishes.**

Stack: Next.js, Supabase, Vercel. An agent exports Toast sales by hour and Sling data (no API credentials) into Supabase each week, and later applies the change list in Sling, leaving shifts unpublished.

## Key rules (details in the spec)

- Two shifts a day. Mon-Thu day 10:30a-5:30p, night 5:00p-10:00p. Fri/Sat night 5:00p-12:30a. Sun day 9:30a-4:30p, night 4:00p-10:00p.
- Closed Thanksgiving and Christmas Day: no forecast, no schedule.
- Minimums per shift come first. Minimums beat the labor cap (flag the shift).
- Labor cap: phase 1 front of house under 15% of the shift's forecasted revenue (25% for all hourly labor once the kitchen is added). Base wages only. Chefs and managers excluded.
- Forecast: standard day 65% four week same-weekday trend + 35% same date last year, matched by weekday: the same weekday nearest the same calendar date (Friday 2026-11-06 compares with Friday 2025-11-07). Holiday 15% / 85%. Moving holidays match the same holiday last year.
- Rule priority: closed/availability/time off > CA labor law > minimums > one shift per day > custom guidelines > labor cap > schedule consistency.
- Custom guidelines are how managers adjust for special events (fight nights, concerts). No special-event weighting in the forecast.

## Forecast decisions (settled)

- Unusual hours: if the 4-week trend and last year differ by 2x and $1,000 or more, the hour is flagged and the forecast uses the trend alone. Neighbouring hours that differ in the same direction by 1.5x and $500 or more, and connect to a flagged hour, are flagged as part of the run. Holidays are not flagged. Thresholds live in `src/lib/forecast/forecast.ts`.
- Missing hours: Toast omits hours with no sales, so on a loaded day a missing hour is $0.
- Closed dates: an empty day in the Toast history is ambiguous (closed or not loaded). Record closures in `scheduling.closed_dates` (`npm run closed -- add 2025-11-25 --reason "..."`). A date closed last year is not a last-year source (trend alone, with a visible note); a closed week inside the 4-week trend counts as $0; a closed target date gets no forecast and no schedule. When last year is simply not loaded, the forecast also uses the trend alone, says so, and the engine flags the day (`forecast_source`).
- No same-date-last-year data: use the 4 week trend alone. No trend data: use last year alone. Neither: no forecast.
- Unusual days (closures, one-off events) are included in the 4 week trend.
- Special events use the standard weights; managers adjust through custom guidelines.

## Phase 1 scope: data layer only

1. Supabase schema as migrations (`supabase/migrations`).
2. Importers for Toast and Sling exports (`src/lib/importers`). Column mappings need the real sample files in `docs/samples`.
3. Revenue forecast (`src/lib/forecast`), pure functions with tests (`npm test`).

**Engine (started):** `src/lib/engine/propose.ts` is a pure function that proposes changes to the template for one week (closed days, availability and time off, positions, one shift per day, minimums, labor cap, weekly overtime, 7th day, close then open). `npm run propose -- <Monday>` prints the change list and flags, read only. Not yet handled: custom guidelines, learned staffing above minimums, meal and rest breaks, consecutive days across weeks.

**Out of scope for now:** any UI, loading changes into Sling, cooks and dishwashers, team member rankings (on hold until Jennifer says so).

## Learning layer (history stored from day one, logic later)

See the last section of `docs/spec.md`. Phase 1 only creates the tables and records data (draft vs published, forecast vs actual, scheduled vs clocked, event tags, reliability events). Learned patterns become *suggested* guidelines that a manager approves; they never touch hard rules, and reliability data never cuts hours automatically.

## Supabase

- Project: **Bar Bottle Inventory** (`wqxuuqnmnuaokvmccpjt`, us-west-2), shared with other apps. Everything here lives in the **`scheduling` schema**. Never touch `public`, `sop` or any other schema.
- The schema is exposed through the REST API (added 2026-11-29 by setting `pgrst.db_schemas` on the `authenticator` role to `public, sop, graphql_public, scheduling`; that role setting overrides the dashboard's Exposed schemas list). The importers use the service role with `db.schema = "scheduling"`. Credentials live in `.env.local` (gitignored); `npm run check` verifies read and write.
- `anon` and `authenticated` have no access. Only `service_role` does. Add RLS policies when a UI needs them.
- Existing tables in `public` that overlap later phases (read only, do not change): `dashboard_events`, `dashboard_weather_snapshot`, `dashboard_call_offs`, `team_rankings`.

## Conventions

- Shift types by start time (`src/lib/shifts.ts`): before 2:00p day, 2:00p to 3:59p mid, 4:00p or later night. A mid counts toward both the day and the night minimums; night counts toward night only. The 12:00 AM sales hour belongs to the previous calendar day's business day (confirmed for Saturday).
- Open shifts: the template holds only assigned shifts (the Sling importer drops unassigned ones). The app shows a shift as open only when no available person can be placed on it. The owner cleans up open shifts in Sling by hand.
- `sales_hourly.hour` is a business-day hour 0-29. Hours 24+ are after midnight and belong to the previous calendar date's business day (so a 12:30a close sits in hour 24).
- Imports are idempotent: upsert on natural keys and log to `import_runs`.
- This Next.js version has breaking changes. Read `node_modules/next/dist/docs/` before writing Next code (see `AGENTS.md`).
