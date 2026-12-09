-- Sinai Core MVP schema. Run this in the Supabase SQL editor.
-- The API uses the service role key. Do not expose that key to the browser.
-- Anonymous and signed-in Supabase clients have no policies, so they cannot read these tables.

create extension if not exists pgcrypto;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text,
  role text not null check (role in ('Administrator', 'Inventory Manager', 'Inventory Staff', 'Read-only User')),
  status text not null check (status in ('active', 'invited', 'deactivated')),
  token_version integer not null default 0,
  last_active_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create table if not exists tokens (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('reset', 'reset_otp', 'invite')),
  user_id uuid not null references users(id),
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists units (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  abbreviation text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists partners (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists settings (
  id text primary key,
  default_min_stock numeric not null default 50,
  expiry_window_days integer not null default 60,
  exclude_expired boolean not null default true
);

create table if not exists recipients (
  id uuid primary key default gen_random_uuid(),
  alert_type text not null,
  role text,
  user_id uuid references users(id)
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  variant text not null default '',
  sku text not null,
  category_id uuid not null references categories(id),
  unit_id uuid not null references units(id),
  product_type text not null,
  min_stock numeric not null default 0,
  batch_tracking boolean not null default true,
  status text not null default 'active' check (status in ('active', 'archived')),
  unassigned_qty numeric not null default 0,
  version integer not null default 1,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists products_sku_lower on products (lower(sku));

create table if not exists batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  batch_number text not null,
  expiry_date date,
  no_expiry boolean not null default false,
  manufactured_on date,
  source text not null,
  quantity numeric not null default 0,
  effective_date date not null,
  entered_at timestamptz not null default now(),
  created_by uuid references users(id),
  unique (product_id, batch_number)
);

create table if not exists stock_updates (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  batch_id uuid references batches(id),
  type text not null check (type in ('received', 'produced', 'removed', 'damaged', 'expired', 'corrected')),
  quantity numeric not null,
  reason text not null,
  effective_date date not null,
  entered_at timestamptz not null default now(),
  actor_id uuid references users(id),
  actor_name text not null,
  idempotency_key text unique,
  signature text
);

create table if not exists alerts (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  product_id uuid not null references products(id),
  batch_id uuid references batches(id),
  batch_number text,
  dedupe_key text not null,
  status text not null check (status in ('new', 'acknowledged', 'resolved')),
  quantity numeric not null,
  unit text,
  description text not null,
  extra_label text,
  extra_value text,
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references users(id),
  acknowledged_by_name text,
  resolved_at timestamptz,
  resolved_by uuid references users(id)
);

create unique index if not exists alerts_one_active_condition
  on alerts (dedupe_key)
  where status <> 'resolved';

create table if not exists suppressions (
  dedupe_key text primary key
);

create table if not exists change_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references users(id),
  actor_name text not null,
  action text not null,
  entity_type text not null,
  entity_id text,
  subject text not null,
  reason text not null default '',
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

-- API access is via the service role key only (bypasses RLS). Browser keys get no policies.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- Change log is insert-only for browser-facing roles. There is no update or delete route.
revoke update, delete on change_log from anon, authenticated;

alter table users enable row level security;
alter table tokens enable row level security;
alter table categories enable row level security;
alter table units enable row level security;
alter table partners enable row level security;
alter table settings enable row level security;
alter table recipients enable row level security;
alter table products enable row level security;
alter table batches enable row level security;
alter table stock_updates enable row level security;
alter table alerts enable row level security;
alter table suppressions enable row level security;
alter table change_log enable row level security;

insert into settings (id, default_min_stock, expiry_window_days, exclude_expired)
values ('default', 50, 60, true)
on conflict (id) do nothing;

insert into categories (name)
select name from (values ('Cleansers'), ('Moisturisers'), ('Serums'), ('Toners'), ('Body care'), ('Packaging')) as seed(name)
where not exists (select 1 from categories existing where lower(existing.name) = lower(seed.name));

insert into units (name, abbreviation)
select name, abbreviation from (values
  ('Pieces', 'pcs'),
  ('Jars', 'jars'),
  ('Bars', 'bars'),
  ('Bottles', 'btl'),
  ('Boxes', 'box')
) as seed(name, abbreviation)
where not exists (select 1 from units existing where lower(existing.name) = lower(seed.name));

insert into partners (name)
select name from (values
  ('Jendol Superstores'),
  ('Prince Mega Stores'),
  ('Roban Stores'),
  ('Trade fair'),
  ('Metpharmacy'),
  ('Medplus'),
  ('CJplus Awka'),
  ('Blenco'),
  ('Vanylla Stores'),
  ('Elizabeth store'),
  ('Anaka store'),
  ('Showroom'),
  ('Other Stores')
) as seed(name)
where not exists (select 1 from partners existing where lower(existing.name) = lower(seed.name));
