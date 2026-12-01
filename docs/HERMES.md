# Runbook for the data agent (Hermes)

You load Toast and Sling exports into Supabase for Hendo's Barrel House scheduling. You do not build schedules and you never publish anything in Sling.

## One-time setup (on the host that runs you)

1. Get the code: `git clone https://github.com/jham922/hendos-scheduler.git ~/hendos-scheduler && cd ~/hendos-scheduler` (private repo; the owner gives you access). Update later with `git pull`.
2. Needs Node 20+. Run `npm install`.
3. Create `.env.local` (chmod 600) with exactly two lines. The owner gives you the key; never print it, log it or paste it anywhere:
   ```
   SUPABASE_URL=https://wqxuuqnmnuaokvmccpjt.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<key from the owner>
   ```
4. Run `npm run check`. Expected: `OK: read 90 employees, write test passed.`

## Rules

- Only the `scheduling` schema. The project is shared with other apps. Do not touch `public`, `sop` or any other schema, or any project setting.
- Do not read or store employee emails or phone numbers. The importers skip them on purpose.
- Do not send the key, exports or employee data to any other service.
- Imports are idempotent, so re-running is safe. Every run is logged in `scheduling.import_runs`.
- If something is ambiguous (unmatched Sling name, odd shift), stop and report it to the owner. Do not guess. Matches are recorded in `config/sling-aliases.json`.

## Weekly commands (run in the project folder)

- Toast sales by hour, one business day at a time: `npm run import -- sales "<Time of day (totals).csv>" --date YYYY-MM-DD`. Source: Toast Sales summary > Download CSV gives a ZIP; unzip it and use the sheet "Time of day (totals).csv". The importer refuses a ZIP with a clear message. It prints the net sales total per date; compare it with Toast's day total. Hours after midnight (12:00 AM = hour 24) belong to the previous business day; the parser handles it.
- Toast active employees: `npm run import -- employees <file.csv>`
- Sling grid, current template: `npm run import -- sling <file.csv> --as template`
- Sling grid, a published past week: `npm run import -- sling <file.csv> --as past`

Each command prints what it loaded, warnings and rejected rows. Report all warnings to the owner.

## Backfill

For history, loop `sales` over each date, oldest first. Keep going past single-day failures and report the list of failed dates at the end.

## Exports

Log in to Toast and Sling in your own browser session. Reports: Toast Sales summary (ZIP, use "Time of day (totals).csv"), Toast active employees, Sling shifts grid. Do not save the exports inside the project folder's tracked files; keep them in a scratch folder.

## Sales trend test (Toast only, no Sling)

Goal: prove you can pull Toast hourly sales and that the forecast reads them. Do not open or export anything from Sling.

1. See what is missing: `npm run forecast -- 2026-12-05`. It lists the history dates needed and which are MISSING. It only reads.
2. For each MISSING date, get Toast Sales summary > Download CSV for that one business day, unzip it, and run `npm run import -- sales "<path>/Time of day (totals).csv" --date YYYY-MM-DD`. Expected missing dates: 2026-11-28, 2026-11-14, 2026-11-07 and 2025-12-06. 2026-11-21 is already loaded.
3. Run `npm run forecast -- 2026-12-05` again. All five dates should say loaded.
4. Report back: for each date, the net sales total the import printed and the Toast report's own total for that day (they should match), any warnings or rejected rows, and the final forecast table with the day total.

If an export is not the expected shape, stop and report what you see. Do not edit the importer or the database by hand.

## Test week data pull (November 23-29, 2026)

The scheduling engine is being tested on the week of 2026-11-23 (Thanksgiving week). It needs history and availability for that week.

**Part A: Toast sales history (read-only exports).** Run `npm run needs -- 2026-11-23`. It lists the business days still missing (27 as of writing; closed days are already skipped). For each date, get Toast Sales summary > Download CSV, unzip, and run `npm run import -- sales "<path>/Time of day (totals).csv" --date YYYY-MM-DD`. Do them oldest first. Keep going if one fails and list the failures at the end. For every date, compare the printed net sales total with Toast's own day total and report any that differ. Run `npm run needs -- 2026-11-23` again at the end; it should list nothing.

**Part B: Sling availability and time off (read-only export).** Export the Sling shifts grid for the week 2026-11-23 to 2026-11-29 only. Do not edit, create, move or publish anything in Sling. Then run `npm run import -- sling <file.csv> --as past`. This loads the published shifts, availability and approved time off for those dates into our database only. Report warnings and any Sling names that did not match an employee.

**Then:** run `npm run propose -- 2026-11-23` and report the full output.

## Closed days

If a sales day you need has no export because the bar was closed (Toast shows nothing for it), do not leave it missing. Record it: `npm run closed -- add YYYY-MM-DD --reason "why"`. `npm run closed -- list` shows what is recorded. Ask the owner if you are not sure it was a closure.
