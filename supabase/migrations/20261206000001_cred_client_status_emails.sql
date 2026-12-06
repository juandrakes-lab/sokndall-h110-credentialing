-- Weekly status email to the firm's client (pedido 2026-12-06,
-- H110_PEDIDO_DEV_REPORTE_SEMANAL_CLIENTE).
--
-- Per client, opt-in: up to three of the client's addresses get, on the day
-- the firm picks, a summary of that one client's week, sent in the firm's
-- name (reply-to: the account owner). Its "See full status" link and the
-- unsubscribe link are signed by the server (HMAC), nothing secret is stored.
-- The link stops when the email is turned off: link_nonce changes.
--
-- The firm's logo (optional) goes on the email and on /status/<token>.

-- 1. The settings, one row per client.
create table public.cred_client_status_emails (
  client_org_id uuid primary key references public.cred_client_orgs (id) on delete cascade,
  org_id uuid not null references public.cred_organizations (id) on delete cascade,
  enabled boolean not null default false,
  send_weekday smallint not null default 1 check (send_weekday between 1 and 5), -- 1 Monday … 5 Friday
  link_nonce uuid not null default gen_random_uuid(),
  last_sent_at timestamptz,
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 2. The client's addresses. An address that unsubscribed stays, marked, so
--    the firm sees it and cannot add it back.
create table public.cred_client_status_recipients (
  id uuid primary key default gen_random_uuid(),
  client_org_id uuid not null references public.cred_client_orgs (id) on delete cascade,
  org_id uuid not null references public.cred_organizations (id) on delete cascade,
  email text not null check (email ~* '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$' and length(email) <= 254),
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (client_org_id, email)
);

alter table public.cred_client_status_emails enable row level security;
alter table public.cred_client_status_recipients enable row level security;
revoke all on public.cred_client_status_emails from anon, authenticated;
revoke all on public.cred_client_status_recipients from anon, authenticated;
grant select on public.cred_client_status_emails to authenticated;
grant select on public.cred_client_status_recipients to authenticated;
create policy cred_client_status_emails_read on public.cred_client_status_emails
  for select to authenticated using (public.cred_can_access_client(client_org_id));
create policy cred_client_status_recipients_read on public.cred_client_status_recipients
  for select to authenticated using (public.cred_can_access_client(client_org_id));

-- 3. Saving the settings: anyone who can work on the client, while the
--    account is writable. Addresses: 1 to 3 when on; removed ones go,
--    unsubscribed ones stay unsubscribed.
create or replace function public.cred_set_client_status_email(p_client_org_id uuid, p_enabled boolean, p_emails text[], p_weekday smallint)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_org uuid;
  v_emails text[];
  v_was boolean;
begin
  if not public.cred_can_access_client(p_client_org_id) then
    raise exception 'NO_ACCESS: that client is not yours' using errcode = 'P0001';
  end if;
  select c.org_id into v_org from public.cred_client_orgs c where c.id = p_client_org_id and c.archived_at is null;
  if v_org is null then
    raise exception 'NO_CLIENT: that client is archived or gone' using errcode = 'P0001';
  end if;
  if not public.cred_org_writable(v_org) then
    raise exception 'READ_ONLY: the account is read-only' using errcode = 'P0001';
  end if;
  if p_weekday is null or p_weekday not between 1 and 5 then
    raise exception 'BAD_DAY: choose a weekday' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct lower(trim(e))), '{}') into v_emails
  from unnest(coalesce(p_emails, '{}')) e where trim(e) <> '';
  if cardinality(v_emails) > 3 then
    raise exception 'TOO_MANY: up to 3 addresses' using errcode = 'P0001';
  end if;
  if p_enabled and cardinality(v_emails) = 0 then
    raise exception 'NO_EMAIL: add at least one address' using errcode = 'P0001';
  end if;

  delete from public.cred_client_status_recipients r
  where r.client_org_id = p_client_org_id and r.unsubscribed_at is null and not (r.email = any (v_emails));
  insert into public.cred_client_status_recipients (client_org_id, org_id, email)
  select p_client_org_id, v_org, e from unnest(v_emails) e
  on conflict (client_org_id, email) do nothing;

  select s.enabled into v_was from public.cred_client_status_emails s where s.client_org_id = p_client_org_id;
  insert into public.cred_client_status_emails (client_org_id, org_id, enabled, send_weekday, updated_by, updated_at)
  values (p_client_org_id, v_org, p_enabled, p_weekday, auth.uid(), now())
  on conflict (client_org_id) do update
    set enabled = excluded.enabled,
        send_weekday = excluded.send_weekday,
        updated_by = excluded.updated_by,
        updated_at = now(),
        -- Turning it off kills the links in emails already sent.
        link_nonce = case when coalesce(v_was, false) and not p_enabled then gen_random_uuid() else public.cred_client_status_emails.link_nonce end;
end;
$function$;
revoke all on function public.cred_set_client_status_email(uuid, boolean, text[], smallint) from public, anon;
grant execute on function public.cred_set_client_status_email(uuid, boolean, text[], smallint) to authenticated;

-- 4. Notification log: the new kind (claimed before sending, so a cron that
--    fires twice sends nothing twice).
alter table public.cred_notification_log drop constraint cred_notification_log_kind_check;
alter table public.cred_notification_log
  add constraint cred_notification_log_kind_check
  check (kind in ('alert', 'digest', 'trial_start', 'trial_ending', 'client_status'));

-- 5. The firm's logo: a public bucket, a folder per organization, only the
--    owner writes. organizations.logo_path records the current one.
alter table public.cred_organizations add column logo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cred-logos', 'cred-logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Text comparison, never a cast: a non-uuid folder in another bucket must not
-- make the policy throw.
create or replace function public.cred_is_logo_folder_owner(p_name text)
returns boolean
language sql stable security definer
set search_path to ''
as $function$
  select exists (
    select 1 from public.cred_org_members m
    where m.org_id::text = (storage.foldername(p_name))[1]
      and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$function$;
revoke all on function public.cred_is_logo_folder_owner(text) from public, anon;
grant execute on function public.cred_is_logo_folder_owner(text) to authenticated;

create policy "cred_logos_insert_owner" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'cred-logos' and public.cred_is_logo_folder_owner(name));
create policy "cred_logos_update_owner" on storage.objects
  for update to authenticated
  using (bucket_id = 'cred-logos' and public.cred_is_logo_folder_owner(name));
create policy "cred_logos_delete_owner" on storage.objects
  for delete to authenticated
  using (bucket_id = 'cred-logos' and public.cred_is_logo_folder_owner(name));

-- The owner records the logo (column grants: the update policy is owner-only).
grant update (logo_path) on public.cred_organizations to authenticated;
