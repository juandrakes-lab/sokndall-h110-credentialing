-- Exclusion monitoring against official public lists (pedido 2026-12-13,
-- H110_PEDIDO_DEV_CONSULTAS_FUENTES_OFICIALES).
--
--   oig   OIG's LEIE, the full UPDATED.csv (oig.hhs.gov), replaced whole each
--         time the file changes (monthly, around the 10th). Never the
--         monthly supplements.
--   sam   SAM.gov's daily public exclusions extract (individuals only).
--
-- Downloaded files, never scraping. Provider identity data only, no PHI.
-- Called a "lookup" / "exclusion monitoring" in the product, never "primary
-- source verification".
--
-- Matching, per active provider and per list:
--   1. by NPI (the lists carry it on part of their rows): an NPI match
--   2. by last name + first name + state: a possible match
-- Either way the status is possible_match until a person confirms it
-- (confirmed) or rules it out (dismissed). The lists carry no SSN or (in our
-- copy) birth date, so a name alone never confirms anything.
-- Demo sample providers (cred_providers.sample) are never matched: a demo
-- never shows a real person as excluded.

-- 1. The lists. One table for both sources; each import is a batch, and only
--    the batch recorded in cred_exclusion_lists counts.
create table public.cred_exclusion_lists (
  source text primary key check (source in ('oig', 'sam')),
  batch uuid not null,
  file_name text,
  file_date date,
  row_count integer not null default 0,
  imported_at timestamptz not null default now()
);

create or replace function public.cred_norm_name(p text)
returns text
language sql
immutable
parallel safe
set search_path to ''
as $function$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z]', '', 'g')), '');
$function$;

create table public.cred_exclusion_records (
  id bigint generated always as identity primary key,
  source text not null check (source in ('oig', 'sam')),
  batch uuid not null,
  npi text,
  last_name text,
  first_name text,
  middle_name text,
  city text,
  state text,
  description text,      -- OIG: general / specialty; SAM: excluding agency
  excl_type text,        -- OIG: 1128a1…; SAM: exclusion type
  excl_date date,
  ref text,              -- SAM: SAM number; OIG: UPIN
  norm_last text generated always as (public.cred_norm_name(last_name)) stored,
  norm_first text generated always as (public.cred_norm_name(first_name)) stored
);
create index cred_exclusion_records_npi on public.cred_exclusion_records (source, batch, npi) where npi is not null;
create index cred_exclusion_records_name on public.cred_exclusion_records (source, batch, norm_last, norm_first);
create index cred_exclusion_records_batch on public.cred_exclusion_records (source, batch);

-- Public lists: read-only for anyone signed in; only the service role writes.
alter table public.cred_exclusion_lists enable row level security;
alter table public.cred_exclusion_records enable row level security;
revoke all on public.cred_exclusion_lists from anon, authenticated;
revoke all on public.cred_exclusion_records from anon, authenticated;
grant select on public.cred_exclusion_lists to authenticated;
grant select on public.cred_exclusion_records to authenticated;
create policy cred_exclusion_lists_read on public.cred_exclusion_lists for select to authenticated using (true);
create policy cred_exclusion_records_read on public.cred_exclusion_records for select to authenticated using (true);

-- 2. Demo sample providers: never matched (see above). Seeded demo providers
--    are the ones with an @example.com email.
alter table public.cred_providers add column sample boolean not null default false;
update public.cred_providers p set sample = true
where p.email like '%@example.com'
  and exists (select 1 from public.cred_demos d where d.org_id = p.org_id);

-- 3. Each provider's status against each list.
create table public.cred_provider_exclusion_checks (
  provider_id uuid not null references public.cred_providers (id) on delete cascade,
  source text not null check (source in ('oig', 'sam')),
  org_id uuid not null references public.cred_organizations (id) on delete cascade,
  client_org_id uuid not null references public.cred_client_orgs (id) on delete cascade,
  status text not null check (status in ('clear', 'possible_match', 'confirmed', 'dismissed')),
  match_kind text check (match_kind in ('npi', 'name_state', 'name')),
  match_key text,          -- identifies the matching list row, to remember a decision
  match jsonb,             -- what the list says, shown to the person deciding
  list_date date,
  checked_at timestamptz not null default now(),
  flagged_at timestamptz,  -- when it became possible_match (alerts key on it)
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  primary key (provider_id, source)
);
create index cred_provider_exclusion_checks_client on public.cred_provider_exclusion_checks (client_org_id, status);
alter table public.cred_provider_exclusion_checks enable row level security;
revoke all on public.cred_provider_exclusion_checks from anon, authenticated;
grant select on public.cred_provider_exclusion_checks to authenticated;
create policy cred_provider_exclusion_checks_read on public.cred_provider_exclusion_checks
  for select to authenticated using (
    (public.cred_can_access_client(client_org_id) and public.cred_in_active_client(client_org_id))
    or (public.cred_active_client() = client_org_id and public.cred_owns_client(client_org_id))
  );

-- The states a provider can be tied to: the practice's service address, the
-- states on their credentials, and what the NPI Registry holds for them.
create or replace function public.cred_provider_states(p_provider_id uuid)
returns text[]
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(array_agg(distinct upper(s)) filter (where s is not null and s <> ''), '{}')
  from (
    select pr.service_state as s
    from public.cred_providers p join public.cred_practices pr on pr.id = p.practice_id
    where p.id = p_provider_id
    union all
    select c.state from public.cred_credentials c where c.provider_id = p_provider_id
    union all
    select p.nppes_data #>> '{record,location,state}' from public.cred_providers p where p.id = p_provider_id
    union all
    select t ->> 'state'
    from public.cred_providers p, jsonb_array_elements(coalesce(p.nppes_data #> '{record,taxonomies}', '[]'::jsonb)) t
    where p.id = p_provider_id
  ) x;
$function$;

-- One provider against one list. Returns true when it is newly flagged.
create or replace function public.cred_check_provider_exclusion(p_provider_id uuid, p_source text)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_p public.cred_providers;
  v_list public.cred_exclusion_lists;
  v_prev public.cred_provider_exclusion_checks;
  v_states text[];
  v_rec public.cred_exclusion_records;
  v_kind text;
  v_key text;
  v_status text;
begin
  select * into v_p from public.cred_providers where id = p_provider_id;
  select * into v_list from public.cred_exclusion_lists where source = p_source;
  if v_p.id is null or v_list.source is null then
    return false;
  end if;
  -- Inactive providers are not monitored: their last result stays as it was.
  if v_p.status <> 'active' then
    return false;
  end if;
  select * into v_prev from public.cred_provider_exclusion_checks where provider_id = p_provider_id and source = p_source;

  -- sample only counts inside a demo account: a real account can't opt out.
  if not (v_p.sample and exists (select 1 from public.cred_demos d where d.org_id = v_p.org_id)) then
    if v_p.npi ~ '^\d{10}$' then
      select * into v_rec from public.cred_exclusion_records r
      where r.source = p_source and r.batch = v_list.batch and r.npi = v_p.npi
      limit 1;
      if v_rec.id is not null then v_kind := 'npi'; end if;
    end if;
    if v_rec.id is null and public.cred_norm_name(v_p.last_name) is not null and public.cred_norm_name(v_p.first_name) is not null then
      v_states := public.cred_provider_states(p_provider_id);
      select * into v_rec from public.cred_exclusion_records r
      where r.source = p_source and r.batch = v_list.batch
        and r.norm_last = public.cred_norm_name(v_p.last_name)
        and r.norm_first = public.cred_norm_name(v_p.first_name)
        and (cardinality(v_states) = 0 or upper(r.state) = any (v_states))
        -- A list row with a different NPI is somebody else.
        and (r.npi is null or v_p.npi is null or v_p.npi !~ '^\d{10}$' or r.npi = v_p.npi)
      order by r.excl_date desc nulls last
      limit 1;
      if v_rec.id is not null then
        v_kind := case when cardinality(v_states) = 0 then 'name' else 'name_state' end;
      end if;
    end if;
  end if;

  if v_rec.id is null then
    insert into public.cred_provider_exclusion_checks (provider_id, source, org_id, client_org_id, status, list_date, checked_at)
    values (v_p.id, p_source, v_p.org_id, v_p.client_org_id, 'clear', v_list.file_date, now())
    on conflict (provider_id, source) do update
      set status = 'clear', match_kind = null, match_key = null, match = null, flagged_at = null,
          decided_by = null, decided_at = null, list_date = excluded.list_date, checked_at = now(),
          org_id = excluded.org_id, client_org_id = excluded.client_org_id;
    return false;
  end if;

  v_key := concat_ws('|', v_rec.npi, v_rec.norm_last, v_rec.norm_first, v_rec.state, v_rec.excl_date, v_rec.ref);
  -- A decision on this same list row stands.
  v_status := case
    when v_prev.match_key = v_key and v_prev.status in ('confirmed', 'dismissed') then v_prev.status
    else 'possible_match'
  end;
  insert into public.cred_provider_exclusion_checks (provider_id, source, org_id, client_org_id, status, match_kind, match_key, match, list_date, checked_at, flagged_at)
  values (
    v_p.id, p_source, v_p.org_id, v_p.client_org_id, v_status, v_kind, v_key,
    jsonb_build_object(
      'name', concat_ws(' ', v_rec.first_name, v_rec.middle_name, v_rec.last_name),
      'npi', v_rec.npi, 'city', v_rec.city, 'state', v_rec.state,
      'description', v_rec.description, 'type', v_rec.excl_type, 'date', v_rec.excl_date, 'ref', v_rec.ref
    ),
    v_list.file_date, now(), case when v_status = 'possible_match' then now() end
  )
  on conflict (provider_id, source) do update
    set status = excluded.status, match_kind = excluded.match_kind, match_key = excluded.match_key, match = excluded.match,
        list_date = excluded.list_date, checked_at = now(),
        flagged_at = case
          when excluded.status <> 'possible_match' then public.cred_provider_exclusion_checks.flagged_at
          when public.cred_provider_exclusion_checks.status = 'possible_match' and public.cred_provider_exclusion_checks.match_key = excluded.match_key then public.cred_provider_exclusion_checks.flagged_at
          else now()
        end,
        decided_by = case when excluded.status = 'possible_match' then null else public.cred_provider_exclusion_checks.decided_by end,
        decided_at = case when excluded.status = 'possible_match' then null else public.cred_provider_exclusion_checks.decided_at end,
        org_id = excluded.org_id, client_org_id = excluded.client_org_id;
  return v_status = 'possible_match' and (v_prev.status is distinct from 'possible_match' or v_prev.match_key is distinct from v_key);
end;
$function$;

-- Both lists, for one provider.
create or replace function public.cred_check_provider_exclusions(p_provider_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform public.cred_check_provider_exclusion(p_provider_id, 'oig');
  perform public.cred_check_provider_exclusion(p_provider_id, 'sam');
end;
$function$;

-- Every active provider of every organization against one list (the cron,
-- after an import or daily). Returns the providers newly flagged.
create or replace function public.cred_check_all_exclusions(p_source text, p_org_id uuid default null)
returns table (provider_id uuid, org_id uuid, client_org_id uuid)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select p.id from public.cred_providers p
    join public.cred_client_orgs c on c.id = p.client_org_id and c.archived_at is null
    where p.status = 'active' and (p_org_id is null or p.org_id = p_org_id)
  loop
    if public.cred_check_provider_exclusion(v_id, p_source) then
      provider_id := v_id;
      select p.org_id, p.client_org_id into org_id, client_org_id from public.cred_providers p where p.id = v_id;
      return next;
    end if;
  end loop;
end;
$function$;

-- A new provider, a changed NPI or name, or a provider made active again: checked at once.
create or replace function public.cred_providers_exclusion_check()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'active' and (
    tg_op = 'INSERT'
    or new.npi is distinct from old.npi
    or new.first_name is distinct from old.first_name
    or new.last_name is distinct from old.last_name
    or old.status is distinct from 'active'
  ) then
    perform public.cred_check_provider_exclusions(new.id);
  end if;
  return null;
end;
$function$;
create trigger cred_providers_exclusion_check
  after insert or update of npi, first_name, last_name, status on public.cred_providers
  for each row execute function public.cred_providers_exclusion_check();

-- The person's decision: same person (confirmed) or not (dismissed), or back
-- to possible match. Anyone who can work on the client, while writable.
create or replace function public.cred_decide_exclusion(p_provider_id uuid, p_source text, p_decision text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_client uuid;
  v_org uuid;
begin
  select p.client_org_id, p.org_id into v_client, v_org from public.cred_providers p where p.id = p_provider_id;
  if v_client is null or not public.cred_can_access_client(v_client) then
    raise exception 'NO_ACCESS: that provider is not yours' using errcode = 'P0001';
  end if;
  if not public.cred_org_writable(v_org) then
    raise exception 'READ_ONLY: the account is read-only' using errcode = 'P0001';
  end if;
  if p_decision not in ('confirmed', 'dismissed', 'possible_match') then
    raise exception 'BAD_DECISION' using errcode = 'P0001';
  end if;
  update public.cred_provider_exclusion_checks
  set status = p_decision,
      decided_by = case when p_decision = 'possible_match' then null else auth.uid() end,
      decided_at = case when p_decision = 'possible_match' then null else now() end
  where provider_id = p_provider_id and source = p_source and match_key is not null;
  if not found then
    raise exception 'NO_MATCH: nothing to decide on' using errcode = 'P0001';
  end if;
end;
$function$;

-- Finishing an import: the new batch becomes the list, the old rows go.
create or replace function public.cred_finish_exclusion_import(p_source text, p_batch uuid, p_file_name text, p_file_date date, p_rows integer)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  insert into public.cred_exclusion_lists (source, batch, file_name, file_date, row_count, imported_at)
  values (p_source, p_batch, p_file_name, p_file_date, p_rows, now())
  on conflict (source) do update
    set batch = excluded.batch, file_name = excluded.file_name, file_date = excluded.file_date,
        row_count = excluded.row_count, imported_at = now();
  delete from public.cred_exclusion_records where source = p_source and batch <> p_batch;
end;
$function$;

-- Alerts: the kind the exclusion emails are logged under.
alter table public.cred_notification_log drop constraint cred_notification_log_kind_check;
alter table public.cred_notification_log
  add constraint cred_notification_log_kind_check
  check (kind in ('alert', 'digest', 'trial_start', 'trial_ending', 'client_status', 'exclusion'));

revoke all on function public.cred_provider_states(uuid) from public, anon, authenticated;
revoke all on function public.cred_check_provider_exclusion(uuid, text) from public, anon, authenticated;
revoke all on function public.cred_check_provider_exclusions(uuid) from public, anon, authenticated;
revoke all on function public.cred_check_all_exclusions(text, uuid) from public, anon, authenticated;
revoke all on function public.cred_providers_exclusion_check() from public, anon, authenticated;
revoke all on function public.cred_finish_exclusion_import(text, uuid, text, date, integer) from public, anon, authenticated;
revoke all on function public.cred_decide_exclusion(uuid, text, text) from public, anon;
grant execute on function public.cred_decide_exclusion(uuid, text, text) to authenticated;
grant execute on function public.cred_check_all_exclusions(text, uuid) to service_role;
grant execute on function public.cred_finish_exclusion_import(text, uuid, text, date, integer) to service_role;
grant execute on function public.cred_check_provider_exclusions(uuid) to service_role;

-- 4. Phase 1A: the provider's credential (degree) as the NPI Registry holds
--    it — MD, DO, LCSW, NP… Proposed by "Fill from NPI", typed otherwise.
alter table public.cred_providers add column credential text check (credential is null or length(credential) <= 20);
