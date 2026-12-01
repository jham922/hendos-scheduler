-- Dates the bar was (or will be) closed beyond the built-in closed holidays. An empty
-- day in the Toast sales history is ambiguous: closed, or not loaded. Listing a date
-- here says it was closed, so the forecast treats it as closed instead of missing.
set search_path = scheduling;

create table closed_dates (
  date date primary key,
  reason text not null default 'Closed',
  created_at timestamptz not null default now()
);
alter table closed_dates enable row level security;
grant all on closed_dates to service_role;

reset search_path;
