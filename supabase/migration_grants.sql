-- Run in the Supabase SQL editor (as the project postgres role).
-- Fixes: permission denied for table … / GRANT … TO service_role

grant usage on schema public to service_role;

grant select, insert, update, delete, truncate, references, trigger
  on all tables in schema public
  to service_role;

grant usage, select, update
  on all sequences in schema public
  to service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;

alter default privileges in schema public
  grant usage, select, update on sequences to service_role;

-- Explicit (matches the API hint)
grant select, insert, update, delete on
  public.users,
  public.tokens,
  public.categories,
  public.units,
  public.partners,
  public.settings,
  public.recipients,
  public.products,
  public.batches,
  public.stock_updates,
  public.alerts,
  public.suppressions,
  public.change_log
to service_role;

notify pgrst, 'reload schema';
