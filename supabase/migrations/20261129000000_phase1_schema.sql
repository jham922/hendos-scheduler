-- Everything for the scheduling app lives in its own schema. Nothing here
-- touches `public` or any other schema in the project.
create schema if not exists scheduling;
set search_path = scheduling;

-- Phase 1 data layer. See docs/spec.md.

create type shift_type as enum ('day', 'night');
create type flag_type as enum (
  'over_labor_cap', 'open_shift', 'overtime', 'close_then_open', 'guideline_skipped', 'other'
);
create type change_kind as enum ('add', 'remove', 'swap');

-- ---------- Reference data ----------

create table positions (
  id bigint generated always as identity primary key,
  name text not null unique,
  is_foh boolean not null,
  scheduled_in_phase1 boolean not null default false
);

insert into positions (name, is_foh, scheduled_in_phase1) values
  ('Server', true, true),
  ('Host', true, true),
  ('Bartender', true, true),
  ('Bar back', true, true),
  ('Expo', true, true),
  ('Busser', true, true),
  ('Cook', false, false),
  ('Dishwasher', false, false);

-- weekday: 0 = Sunday ... 6 = Saturday. Times are minutes from midnight of the
-- business day; an end past 1440 runs past midnight (12:30a = 1470).
create table shift_defs (
  weekday smallint not null check (weekday between 0 and 6),
  shift shift_type not null,
  start_min smallint not null,
  end_min smallint not null check (end_min > start_min),
  primary key (weekday, shift)
);

insert into shift_defs (weekday, shift, start_min, end_min) values
  (0, 'day', 570, 990),    -- Sun 9:30a-4:30p
  (0, 'night', 960, 1320), -- Sun 4:00p-10:00p
  (1, 'day', 630, 1050), (1, 'night', 1020, 1320),
  (2, 'day', 630, 1050), (2, 'night', 1020, 1320),
  (3, 'day', 630, 1050), (3, 'night', 1020, 1320),
  (4, 'day', 630, 1050), (4, 'night', 1020, 1320),
  (5, 'day', 630, 1050), (5, 'night', 1020, 1470), -- Fri night to 12:30a
  (6, 'day', 630, 1050), (6, 'night', 1020, 1470); -- Sat night to 12:30a

create table staffing_minimums (
  position_id bigint not null references positions on delete cascade,
  shift shift_type not null,
  minimum smallint not null check (minimum >= 0),
  primary key (position_id, shift)
);

insert into staffing_minimums (position_id, shift, minimum)
select p.id, s.shift::shift_type, s.minimum
from positions p
join (values
  ('Server', 'day', 2), ('Server', 'night', 2),
  ('Host', 'day', 1), ('Host', 'night', 1),
  ('Bartender', 'day', 1), ('Bartender', 'night', 1),
  ('Bar back', 'day', 1), ('Bar back', 'night', 1),
  ('Expo', 'day', 0), ('Expo', 'night', 1),
  ('Busser', 'day', 0), ('Busser', 'night', 1),
  ('Cook', 'day', 2), ('Cook', 'night', 2),
  ('Dishwasher', 'day', 1), ('Dishwasher', 'night', 1)
) as s(position, shift, minimum) on s.position = p.name;

-- ---------- Holidays ----------

-- rule is one of: 'fixed' (month/day), 'moving' (computed in app code by name),
-- 'closed' (Thanksgiving, Christmas Day). Resolved dates are stored per year.
create table holidays (
  id bigint generated always as identity primary key,
  name text not null unique,
  kind text not null check (kind in ('fixed', 'moving', 'closed'))
);

create table holiday_dates (
  holiday_id bigint not null references holidays on delete cascade,
  date date not null,
  primary key (holiday_id, date)
);
create index on holiday_dates (date);

insert into holidays (name, kind) values
  ('Christmas Eve', 'fixed'), ('New Year''s Eve', 'fixed'), ('New Year''s Day', 'fixed'),
  ('4th of July', 'fixed'), ('Halloween', 'fixed'),
  ('Easter', 'moving'), ('Mother''s Day', 'moving'), ('Father''s Day', 'moving'),
  ('Memorial Day', 'moving'), ('Labor Day', 'moving'), ('Presidents Day', 'moving'),
  ('Thanksgiving', 'closed'), ('Christmas Day', 'closed');

-- ---------- People ----------

create table employees (
  id bigint generated always as identity primary key,
  toast_guid text not null unique, -- from the Toast active-employees export
  sling_name text unique,          -- "First Last" as shown in the Sling grid; null until matched
  first_name text not null,
  last_name text not null,
  active boolean not null default true,
  is_manager boolean not null default false -- chefs and managers are excluded from the labor cap
  -- No email or phone numbers are stored.
);

create table employee_positions (
  employee_id bigint not null references employees on delete cascade,
  position_id bigint not null references positions on delete cascade,
  primary key (employee_id, position_id)
);

create table wages (
  employee_id bigint not null references employees on delete cascade,
  position_id bigint not null references positions on delete cascade,
  hourly_rate numeric(8, 2) not null check (hourly_rate >= 0),
  effective_from date not null default '1970-01-01',
  primary key (employee_id, position_id, effective_from)
);

-- Dated unavailability, as Sling shows it on the weekly grid (recurring
-- availability is already expanded onto each date). Pending requests are not stored.
create table availability (
  id bigint generated always as identity primary key,
  employee_id bigint not null references employees on delete cascade,
  date date not null,
  start_min smallint not null default 0,
  end_min smallint not null default 1440,
  unique (employee_id, date, start_min, end_min)
);

-- Approved requests only. Managers approve or deny in Sling.
create table time_off (
  id bigint generated always as identity primary key,
  employee_id bigint not null references employees on delete cascade,
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  unique (employee_id, start_date, end_date)
);

-- ---------- Schedules ----------

-- The Sling template: the weekly baseline. Actual start/end are kept because
-- real shifts vary from the two standard shifts; `shift` is derived (start before 3p = day).
create table template_shifts (
  id bigint generated always as identity primary key,
  weekday smallint not null check (weekday between 0 and 6),
  shift shift_type not null,
  start_min smallint not null,
  end_min smallint not null,
  position_id bigint not null references positions,
  employee_id bigint references employees, -- null = unassigned shift
  note text
);

-- Published past schedules, used later to learn headcount per sales level.
create table past_schedule_shifts (
  id bigint generated always as identity primary key,
  date date not null,
  shift shift_type not null,
  start_min smallint not null,
  end_min smallint not null,
  position_id bigint not null references positions,
  employee_id bigint references employees,
  unique (date, start_min, end_min, position_id, employee_id)
);
create index on past_schedule_shifts (date);

-- ---------- Sales and forecast ----------

-- hour is a business-day hour 0-29. Hours 24+ are after midnight and belong to
-- the previous calendar date's business day (12:30a close = hour 24).
create table sales_hourly (
  business_date date not null,
  hour smallint not null check (hour between 0 and 29),
  net_sales numeric(12, 2) not null,
  primary key (business_date, hour)
);

create table forecasts (
  business_date date not null,
  hour smallint not null check (hour between 0 and 29),
  is_holiday boolean not null,
  closed boolean not null default false,
  trend_value numeric(12, 2),
  last_year_value numeric(12, 2),
  trend_weight numeric(4, 3),
  last_year_weight numeric(4, 3),
  forecast numeric(12, 2), -- null when closed or no data
  generated_at timestamptz not null default now(),
  primary key (business_date, hour)
);

-- ---------- Guidelines, change lists, flags ----------

create table custom_guidelines (
  id bigint generated always as identity primary key,
  guideline text not null,
  recurring boolean not null,
  start_date date,
  end_date date, -- one-time: required; recurring: optional end
  position_id bigint references positions,
  shift shift_type,
  weekday smallint check (weekday between 0 and 6),
  employee_id bigint references employees,
  created_by text not null,
  created_at timestamptz not null default now(),
  active boolean not null default true,
  check (recurring or (start_date is not null and end_date is not null))
);

create table schedule_weeks (
  week_start date primary key, -- the Sunday starting the week
  created_at timestamptz not null default now()
);

create table change_items (
  id bigint generated always as identity primary key,
  week_start date not null references schedule_weeks,
  kind change_kind not null,
  date date not null,
  shift shift_type not null,
  position_id bigint not null references positions,
  employee_id bigint references employees,
  replaces_employee_id bigint references employees, -- for swaps and removals
  reason text not null,
  labor_pct_impact numeric(6, 3)
);

create table flags (
  id bigint generated always as identity primary key,
  week_start date not null references schedule_weeks,
  type flag_type not null,
  date date,
  shift shift_type,
  detail text not null,
  projected_labor_pct numeric(6, 3)
);

-- ---------- Import log ----------

create table import_runs (
  id bigint generated always as identity primary key,
  source text not null, -- e.g. 'toast_sales', 'sling_roster'
  file_name text not null,
  rows_read integer not null default 0,
  rows_upserted integer not null default 0,
  rows_rejected integer not null default 0,
  errors jsonb,
  ran_at timestamptz not null default now()
);

-- ---------- Row level security ----------
-- RLS on everywhere. No policies yet: only the service role (importers, agent)
-- can read or write. Add policies when the UI is built.

alter table positions enable row level security;
alter table shift_defs enable row level security;
alter table staffing_minimums enable row level security;
alter table holidays enable row level security;
alter table holiday_dates enable row level security;
alter table employees enable row level security;
alter table employee_positions enable row level security;
alter table wages enable row level security;
alter table availability enable row level security;
alter table time_off enable row level security;
alter table template_shifts enable row level security;
alter table past_schedule_shifts enable row level security;
alter table sales_hourly enable row level security;
alter table forecasts enable row level security;
alter table custom_guidelines enable row level security;
alter table schedule_weeks enable row level security;
alter table change_items enable row level security;
alter table flags enable row level security;
alter table import_runs enable row level security;

reset search_path;
