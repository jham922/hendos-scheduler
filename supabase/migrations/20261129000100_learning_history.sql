set search_path = scheduling;

-- History for the learning layer (docs/spec.md, last section). No learning logic
-- yet: these tables only keep the data so it exists when the logic is built.

create type suggestion_status as enum ('pending', 'approved', 'rejected');
create type edit_kind as enum ('added', 'removed', 'changed');
create type reliability_kind as enum ('call_out', 'late_clock_in', 'shift_swap', 'no_show');

-- 1. Draft vs published (manager edits) ---------------------------------

-- What the app produced for a week, before any manager changes.
create table schedule_drafts (
  id bigint generated always as identity primary key,
  week_start date not null references schedule_weeks,
  created_at timestamptz not null default now()
);

create table draft_shifts (
  id bigint generated always as identity primary key,
  draft_id bigint not null references schedule_drafts on delete cascade,
  date date not null,
  shift shift_type not null,
  start_min smallint not null,
  end_min smallint not null,
  position_id bigint not null references positions,
  employee_id bigint references employees
);
create index on draft_shifts (draft_id);

-- Differences between a draft and what was published (past_schedule_shifts).
create table manager_edits (
  id bigint generated always as identity primary key,
  draft_id bigint not null references schedule_drafts on delete cascade,
  kind edit_kind not null,
  date date not null,
  shift shift_type not null,
  position_id bigint not null references positions,
  draft_employee_id bigint references employees,
  published_employee_id bigint references employees,
  draft_start_min smallint,
  draft_end_min smallint,
  published_start_min smallint,
  published_end_min smallint,
  detected_at timestamptz not null default now()
);
create index on manager_edits (date, position_id);

-- 2. Forecast vs actual --------------------------------------------------

-- The forecast as it stood when a draft was made. (`forecasts` is overwritten
-- on regeneration; this keeps the history. Actuals live in sales_hourly.)
create table forecast_snapshots (
  draft_id bigint not null references schedule_drafts on delete cascade,
  business_date date not null,
  hour smallint not null check (hour between 0 and 29),
  forecast numeric(12, 2),
  primary key (draft_id, business_date, hour)
);

-- Event tags drive the multipliers: fight_night, live_music, private_event, other.
create table event_tags (
  id bigint generated always as identity primary key,
  business_date date not null,
  tag text not null,
  note text,
  created_by text,
  unique (business_date, tag)
);

create table weather_daily (
  date date primary key,
  high_f numeric(4, 1),
  precip_in numeric(5, 2),
  note text
);

-- Learned forecast multipliers, moved toward actuals each week.
create table forecast_multipliers (
  key text primary key, -- e.g. 'tag:fight_night', 'holiday:Easter', 'dow:5'
  multiplier numeric(6, 3) not null default 1,
  weeks_of_data integer not null default 0,
  updated_at timestamptz not null default now()
);

-- 3. Scheduled vs clocked ------------------------------------------------

create table clocked_shifts (
  id bigint generated always as identity primary key,
  business_date date not null,
  employee_id bigint not null references employees,
  position_id bigint references positions,
  clock_in timestamptz not null,
  clock_out timestamptz,
  scheduled_start_min smallint,
  scheduled_end_min smallint,
  unique (employee_id, clock_in)
);
create index on clocked_shifts (business_date);

-- 4. Reliability (manager-visible only; never used to cut hours automatically)

create table reliability_events (
  id bigint generated always as identity primary key,
  employee_id bigint not null references employees,
  date date not null,
  kind reliability_kind not null,
  minutes_late smallint,
  note text,
  recorded_by text,
  unique (employee_id, date, kind)
);

-- Learned suggestions: a manager approves or rejects each. An approved one
-- becomes a custom guideline.
create table learned_suggestions (
  id bigint generated always as identity primary key,
  kind text not null, -- 'guideline', 'multiplier', 'ratio'
  suggestion text not null,
  reason text not null, -- always shown to the manager
  evidence jsonb,
  matching_weeks integer not null,
  status suggestion_status not null default 'pending',
  decided_by text,
  decided_at timestamptz,
  guideline_id bigint references custom_guidelines,
  created_at timestamptz not null default now()
);

alter table schedule_drafts enable row level security;
alter table draft_shifts enable row level security;
alter table manager_edits enable row level security;
alter table forecast_snapshots enable row level security;
alter table event_tags enable row level security;
alter table weather_daily enable row level security;
alter table forecast_multipliers enable row level security;
alter table clocked_shifts enable row level security;
alter table reliability_events enable row level security;
alter table learned_suggestions enable row level security;

-- Only the service role (importers, agent) can use this schema. No access for
-- anon or authenticated until the UI needs it.
grant usage on schema scheduling to service_role;
grant all on all tables in schema scheduling to service_role;
grant all on all sequences in schema scheduling to service_role;
alter default privileges in schema scheduling grant all on tables to service_role;
alter default privileges in schema scheduling grant all on sequences to service_role;

reset search_path;
