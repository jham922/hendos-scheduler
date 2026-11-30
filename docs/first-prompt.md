Read docs/spec.md and the files in docs/samples. We are building phase 1 of this scheduling app on Next.js, Supabase and Vercel.

Start with the data layer only:
1. Design the Supabase tables for sales by hour, employees, positions, wages, availability, time off, the schedule template, custom guidelines, forecasts, change lists and flags. Write them as a migration.
2. Build importers that load each sample file into those tables.
3. Build the revenue forecast: 65% four week trend and 35% same date last year, 85/15 on the holiday list, moving holidays matched by holiday, closed on Thanksgiving and Christmas.

Do not build the scheduling engine, the UI or any agent work yet. Show me the plan before writing code, and add a CLAUDE.md that summarizes the spec and the phase 1 scope.
