-- Maintenance providers (founder rules, 2026-12-01).
--
--   In work      a provider (status active) with at least one application
--                not_started, submitted, in_review or info_requested.
--   Maintenance  an active provider with none of those (all approved or
--                denied, or no applications). Worked out live, both ways.
--   Inactive     status inactive: no cost.
--
-- Practice and Billing Co: only providers in work count against the plan's
-- limit (15 or 50, plus the extra providers the owner sets). Maintenance
-- providers are billed $6 a month on the next invoice — once per provider
-- per month, and only if they were never in work that month (a month with any
-- day in work is billed as active). Solo has no maintenance: every active
-- provider counts, as before.
--
-- Practice extra providers stop being Polar seats: like Billing Co, the owner
-- sets the number (up to 15 extra, 30 in all) and it is billed on the next
-- invoice at the month's highest number.

create or replace function public.cred_provider_in_work(p_provider_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1 from public.cred_enrollments e
    where e.provider_id = p_provider_id
      and e.status in ('not_started', 'submitted', 'in_review', 'info_requested')
  );
$function$;

-- Providers that count against the limit, for one organization.
create or replace function public.cred_counted_providers(p_org_id uuid)
returns table (id uuid, created_at timestamptz)
language sql
stable
security definer
set search_path to ''
as $function$
  select p.id, p.created_at
  from public.cred_providers p
  join public.cred_client_orgs c on c.id = p.client_org_id
  join public.cred_organizations o on o.id = p.org_id
  where p.org_id = p_org_id and c.archived_at is null and p.status = 'active'
    and (o.plan = 'solo' or public.cred_provider_in_work(p.id))
    and (public.cred_is_org_member(p_org_id) or auth.uid() is null);
$function$;

create or replace function public.cred_provider_usage(p_org_id uuid)
returns table (provider_count integer, over_limit_ids uuid[])
language sql
stable
security definer
set search_path to ''
as $function$
  with ranked as (
    select c.id, row_number() over (order by c.created_at, c.id) as n
    from public.cred_counted_providers(p_org_id) c
  )
  select
    (select count(*)::integer from ranked),
    coalesce(
      (select array_agg(r.id) from ranked r
       where r.n > (select o.provider_limit from public.cred_organizations o where o.id = p_org_id)),
      '{}'::uuid[]
    )
  where public.cred_is_org_member(p_org_id);
$function$;

create or replace function public.cred_provider_writable(p_provider_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1
    from public.cred_providers p
    join public.cred_organizations o on o.id = p.org_id
    join public.cred_client_orgs c on c.id = p.client_org_id
    where p.id = p_provider_id
      and c.archived_at is null
      and public.cred_org_writable(o.id)
      and (
        p.status = 'inactive'
        or (o.plan <> 'solo' and not public.cred_provider_in_work(p.id))
        or (
          select count(*) from public.cred_counted_providers(o.id) x
          where (x.created_at, x.id) < (p.created_at, p.id)
        ) < o.provider_limit
      )
  );
$function$;

-- A new or reactivated provider: on Solo it takes a place; on Practice and
-- Billing Co it starts in maintenance unless it already has work open.
create or replace function public.cred_providers_before_write()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_limit integer;
  v_plan text;
  v_count integer;
begin
  select p.client_org_id, p.org_id into new.client_org_id, new.org_id
  from public.cred_practices p where p.id = new.practice_id;

  if coalesce(new.status, 'active') = 'active' and (tg_op = 'INSERT' or old.status = 'inactive') then
    select o.provider_limit, o.plan into v_limit, v_plan
    from public.cred_organizations o where o.id = new.org_id for update;

    if v_plan = 'solo' or (tg_op = 'UPDATE' and public.cred_provider_in_work(new.id)) then
      select count(*) into v_count from public.cred_counted_providers(new.org_id) x where x.id <> new.id;
      if v_count >= v_limit then
        raise exception 'PROVIDER_LIMIT_REACHED: this plan allows % providers', v_limit
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;

  return new;
end;
$function$;

-- Opening or moving an application puts a maintenance provider back in work:
-- that is where the limit is checked on Practice and Billing Co.
create or replace function public.cred_enrollments_capacity()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_org uuid;
  v_plan text;
  v_limit integer;
  v_status text;
  v_count integer;
begin
  if new.status not in ('not_started', 'submitted', 'in_review', 'info_requested') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status in ('not_started', 'submitted', 'in_review', 'info_requested') then
    return new;
  end if;
  select p.org_id, p.status into v_org, v_status from public.cred_providers p where p.id = new.provider_id;
  select o.plan, o.provider_limit into v_plan, v_limit from public.cred_organizations o where o.id = v_org for update;
  if v_plan = 'solo' or v_status <> 'active' then
    return new;
  end if;
  -- Already in work through another application: nothing changes.
  if exists (
    select 1 from public.cred_enrollments e
    where e.provider_id = new.provider_id and e.id is distinct from new.id
      and e.status in ('not_started', 'submitted', 'in_review', 'info_requested')
  ) then
    return new;
  end if;
  select count(*) into v_count from public.cred_counted_providers(v_org) x where x.id <> new.provider_id;
  if v_count >= v_limit then
    raise exception 'PROVIDER_LIMIT_REACHED: this plan allows % providers in work', v_limit
      using errcode = 'P0001';
  end if;
  return new;
end;
$function$;

create trigger cred_enrollments_capacity
  before insert or update of status on public.cred_enrollments
  for each row execute function public.cred_enrollments_capacity();

-- The days a provider had work open (US Eastern days), for "a month with any
-- day in work is billed as active". Written by the trigger below and by the
-- daily job; read by the daily job.
create table public.cred_provider_work_days (
  provider_id uuid not null references public.cred_providers (id) on delete cascade,
  org_id uuid not null references public.cred_organizations (id) on delete cascade,
  day date not null,
  primary key (provider_id, day)
);
alter table public.cred_provider_work_days enable row level security;
revoke all on public.cred_provider_work_days from anon, authenticated;
create policy cred_provider_work_days_read on public.cred_provider_work_days
  for select to authenticated using (public.cred_is_org_member(org_id));
grant select on public.cred_provider_work_days to authenticated;

create or replace function public.cred_mark_work_day()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status in ('not_started', 'submitted', 'in_review', 'info_requested') then
    insert into public.cred_provider_work_days (provider_id, org_id, day)
    select new.provider_id, p.org_id, (now() at time zone 'America/New_York')::date
    from public.cred_providers p where p.id = new.provider_id
    on conflict do nothing;
  end if;
  return new;
end;
$function$;

create trigger cred_enrollments_work_day
  after insert or update of status on public.cred_enrollments
  for each row execute function public.cred_mark_work_day();

-- Which providers were billed as maintenance in a billing period (one row per
-- provider per period). voided_at: it turned out to be in work that month, so
-- the $6 was taken back (a -1 sent to Polar's meter). Service role writes.
create table public.cred_maintenance_marks (
  provider_id uuid not null references public.cred_providers (id) on delete cascade,
  org_id uuid not null references public.cred_organizations (id) on delete cascade,
  period_start date not null,
  counted_at timestamptz not null default now(),
  voided_at timestamptz,
  primary key (provider_id, period_start)
);
alter table public.cred_maintenance_marks enable row level security;
revoke all on public.cred_maintenance_marks from anon, authenticated;
create policy cred_maintenance_marks_read on public.cred_maintenance_marks
  for select to authenticated using (public.cred_is_org_member(org_id));
grant select on public.cred_maintenance_marks to authenticated;

-- Practice extra providers: set by the owner like Billing Co, up to 30 in all.
create or replace function public.cred_apply_plan_limits()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  if tg_op = 'UPDATE' and new.current_period_end is distinct from old.current_period_end then
    new.extra_providers_peak := new.extra_providers;
  end if;
  if new.plan = 'solo' then
    new.extra_providers := 0;
    new.extra_providers_peak := case when tg_op = 'UPDATE' then new.extra_providers_peak else 0 end;
  end if;
  if new.plan = 'practice' then
    new.extra_providers := least(new.extra_providers, 15);
  end if;
  new.extra_providers_peak := greatest(new.extra_providers_peak, new.extra_providers);
  new.seat_cap := null;

  case new.plan
    when 'solo' then
      new.provider_limit := 3;  new.user_limit := 1;  new.storage_limit_mb := 1024;
    when 'practice' then
      new.provider_limit := 15 + new.extra_providers;
      new.user_limit := 3;  new.storage_limit_mb := 5120;
    when 'billing_co' then
      new.provider_limit := 50 + new.extra_providers;
      new.user_limit := greatest(10, coalesce(new.seats, 10)); new.storage_limit_mb := 20480;
  end case;
  return new;
end;
$function$;

create or replace function public.cred_set_extra_providers(p_count integer)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_org public.cred_organizations;
  v_used integer;
  v_included integer;
begin
  select o.* into v_org from public.cred_organizations o
  join public.cred_org_members m on m.org_id = o.id and m.user_id = auth.uid() and m.role = 'owner'
  for update of o;
  if v_org.id is null then
    raise exception 'OWNER_ONLY: only the account owner can change extra providers' using errcode = 'P0001';
  end if;
  if v_org.plan not in ('practice', 'billing_co') then
    raise exception 'NOT_ON_SOLO: extra providers are part of Practice and Billing Co' using errcode = 'P0001';
  end if;
  v_included := case v_org.plan when 'practice' then 15 else 50 end;
  if p_count is null or p_count < 0 or p_count > (case v_org.plan when 'practice' then 15 else 1000 end) then
    raise exception 'BAD_COUNT: choose between 0 and % extra providers', case v_org.plan when 'practice' then 15 else 1000 end using errcode = 'P0001';
  end if;
  select count(*) into v_used from public.cred_counted_providers(v_org.id);
  if v_included + p_count < v_used then
    raise exception 'IN_USE: % providers are in work; finish or mark some inactive before lowering', v_used using errcode = 'P0001';
  end if;
  update public.cred_organizations set extra_providers = p_count where id = v_org.id;
  return p_count;
end;
$function$;

revoke all on function public.cred_provider_in_work(uuid) from public;
revoke all on function public.cred_counted_providers(uuid) from public;

-- Work days so far: every provider with work open today.
insert into public.cred_provider_work_days (provider_id, org_id, day)
select distinct e.provider_id, p.org_id, (now() at time zone 'America/New_York')::date
from public.cred_enrollments e join public.cred_providers p on p.id = e.provider_id
where e.status in ('not_started', 'submitted', 'in_review', 'info_requested')
on conflict do nothing;
