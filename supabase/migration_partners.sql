-- Suppliers & stores (partners) for Settings and stock update dropdowns.
-- Run this once in the Supabase SQL editor, then reload the app.

create table if not exists partners (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table partners enable row level security;

grant select, insert, update, delete on public.partners to service_role;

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

notify pgrst, 'reload schema';
