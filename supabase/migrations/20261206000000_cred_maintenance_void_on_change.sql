-- Maintenance: take the $6 back the moment a provider goes back to work
-- (pendiente 3 del traspaso del 2026-12-06).
--
-- Until now only the daily job sent the -1 to Polar. A provider marked as
-- maintenance that went back to work after the period's last daily run kept
-- the $6 on that invoice AND counted as in work: billed twice for one month.
--
-- Now the database voids the mark itself when work opens (an application
-- moves into not_started / submitted / in_review / info_requested, or an
-- inactive provider with open work is made active again), and leaves
-- void_reported_at empty: "the -1 is owed to Polar". The app sends it right
-- after the change and stamps it; the daily job sends whatever is still owed,
-- whatever the period. Polar dedupes by the event's external id, so a -1 sent
-- twice counts once.

alter table public.cred_maintenance_marks add column void_reported_at timestamptz;
update public.cred_maintenance_marks set void_reported_at = voided_at where voided_at is not null;

-- The current period's mark is the one whose start falls within the last 45
-- days of current_period_end (a past period's starts at least ~59 days back).
create or replace function public.cred_note_work(p_provider_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  insert into public.cred_provider_work_days (provider_id, org_id, day)
  select p.id, p.org_id, (now() at time zone 'America/New_York')::date
  from public.cred_providers p where p.id = p_provider_id and p.status = 'active'
  on conflict do nothing;

  update public.cred_maintenance_marks m
  set voided_at = now()
  from public.cred_providers p
  join public.cred_organizations o on o.id = p.org_id
  where p.id = p_provider_id and p.status = 'active'
    and m.provider_id = p.id and m.voided_at is null
    and o.current_period_end is not null
    and m.period_start > (o.current_period_end - interval '45 days')::date;
end;
$function$;
revoke all on function public.cred_note_work(uuid) from public;

create or replace function public.cred_mark_work_day()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status in ('not_started', 'submitted', 'in_review', 'info_requested') then
    perform public.cred_note_work(new.provider_id);
  end if;
  return new;
end;
$function$;

-- An inactive provider made active again with work already open.
create or replace function public.cred_providers_work_on_reactivate()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'active' and old.status is distinct from 'active'
     and public.cred_provider_in_work(new.id) then
    perform public.cred_note_work(new.id);
  end if;
  return new;
end;
$function$;

create trigger cred_providers_work_on_reactivate
  after update of status on public.cred_providers
  for each row execute function public.cred_providers_work_on_reactivate();

-- The app stamps the -1 as sent (members of the org only; nothing else).
create or replace function public.cred_confirm_maintenance_voids(p_org_id uuid, p_provider_ids uuid[], p_period_starts date[])
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer;
begin
  if not public.cred_is_org_member(p_org_id) then
    return 0;
  end if;
  update public.cred_maintenance_marks m
  set void_reported_at = now()
  from unnest(p_provider_ids, p_period_starts) as x(provider_id, period_start)
  where m.org_id = p_org_id and m.provider_id = x.provider_id and m.period_start = x.period_start
    and m.voided_at is not null and m.void_reported_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;
revoke all on function public.cred_confirm_maintenance_voids(uuid, uuid[], date[]) from public, anon;
grant execute on function public.cred_confirm_maintenance_voids(uuid, uuid[], date[]) to authenticated;
