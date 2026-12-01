-- Mid shifts (start 2:00p to 3:59p) get their own shift type. They count toward
-- both the day and the night minimums; see src/lib/shifts.ts.
set search_path = scheduling;

alter type shift_type add value if not exists 'mid';

reset search_path;
