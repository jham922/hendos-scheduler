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

- Toast sales by hour, one business day at a time: `npm run import -- sales <file.csv> --date YYYY-MM-DD`. Hours after midnight (12:00 AM = hour 24) belong to the previous business day; the parser handles it.
- Toast active employees: `npm run import -- employees <file.csv>`
- Sling grid, current template: `npm run import -- sling <file.csv> --as template`
- Sling grid, a published past week: `npm run import -- sling <file.csv> --as past`

Each command prints what it loaded, warnings and rejected rows. Report all warnings to the owner.

## Backfill

For history, loop `sales` over each date, oldest first. Keep going past single-day failures and report the list of failed dates at the end.

## Exports

Log in to Toast and Sling in your own browser session and export the same reports as the samples (Sales by time, Active employees, Sling shifts grid). Do not save the exports inside the project folder's tracked files; keep them in a scratch folder.
