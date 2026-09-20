-- CommonThread: initial schema, row-level security, and private recordings bucket.
-- Run in the Supabase SQL editor, or `supabase db push`.
--
-- Access model
--   * A signed-in Google user is the OWNER (host) of the sessions they create.
--   * The host adds members (teammates) by email. A member gets access only after signing in
--     with a VERIFIED email that matches (Google verifies emails). Access is by user id, never by comparing
--     emails inside RLS, so nobody can sign up with someone else's address and read their data.
--   * Owners see everything in their sessions. Members see the session's transcript and project state,
--     their OWN member row, and only the reports addressed to them.
--   * Emails are sent only by the backend (service role). Clients can read delivery status, never write it.

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  email          text,
  email_verified boolean not null default false,
  display_name   text,
  avatar_url     text,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------- templates (user-uploaded report formats)
create table public.templates (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  name        text not null,
  definition  jsonb not null,          -- {"template_name", "output_language", "sections": [...], ...}
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- sessions (one meeting)
create table public.sessions (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null references public.profiles (id) on delete cascade,
  external_id         text,            -- the engine's id, e.g. ct_session_002
  title               text,
  status              text not null default 'created'
                      check (status in ('created', 'recording', 'processing', 'ready', 'failed')),
  primary_language    text not null default 'en',
  started_at          timestamptz,
  ended_at            timestamptz,
  consent_recorded_at timestamptz,     -- the host confirmed everyone agreed to recording and translation
  final_session       jsonb,           -- Person 1 output (person2_input.schema.json)
  intelligence        jsonb,           -- Person 2 output WITHOUT per-person reports (those live in `reports`)
  recording_path      text,            -- object path in the private `recordings` bucket
  retain_until        timestamptz,     -- after this, purge_expired_sessions() removes the rows
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (owner_id, external_id)
);
create index sessions_owner_idx on public.sessions (owner_id, created_at desc);

-- ---------------------------------------------------------------- members (who was at the table)
create table public.session_members (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references public.sessions (id) on delete cascade,
  participant_id     text not null,    -- matches participants[].participant_id in final_session
  name               text not null,
  email              text,             -- lower-cased; where their report is sent
  user_id            uuid references public.profiles (id) on delete set null,
  preferred_language text,
  consented_at       timestamptz,
  created_at         timestamptz not null default now(),
  unique (session_id, participant_id)
);
create index session_members_user_idx  on public.session_members (user_id);
create index session_members_email_idx on public.session_members (email);

-- ---------------------------------------------------------------- reports (one per member per template)
create table public.reports (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references public.sessions (id) on delete cascade,
  member_id          uuid not null references public.session_members (id) on delete cascade,
  external_report_id text,             -- e.g. report_001 from Person 2
  template_name      text not null,
  output_language    text not null default 'en',
  content            jsonb not null,   -- sections with evidence links
  verification       jsonb,            -- verifier result
  stale              boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (session_id, external_report_id)
);
create index reports_session_idx on public.reports (session_id);
create index reports_member_idx  on public.reports (member_id);

-- ---------------------------------------------------------------- email log (written by the backend only)
create table public.email_deliveries (
  id                  uuid primary key default gen_random_uuid(),
  session_id          uuid not null references public.sessions (id) on delete cascade,
  report_id           uuid references public.reports (id) on delete set null,
  to_email            text not null,
  status              text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  provider_message_id text,
  error               text,
  idempotency_key     text not null unique,
  created_at          timestamptz not null default now(),
  sent_at             timestamptz
);
create index email_deliveries_session_idx on public.email_deliveries (session_id, created_at desc);

-- ================================================================ helper functions (bypass RLS on purpose)
-- security definer + empty search_path: they read the tables directly so policies never recurse.
create function public.is_session_owner(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sessions s where s.id = sid and s.owner_id = auth.uid());
$$;

create function public.is_session_member(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.session_members m where m.session_id = sid and m.user_id = auth.uid());
$$;

revoke all on function public.is_session_owner(uuid), public.is_session_member(uuid) from public;
grant execute on function public.is_session_owner(uuid), public.is_session_member(uuid) to authenticated;

-- ================================================================ triggers
create function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger templates_touch before update on public.templates for each row execute function public.set_updated_at();
create trigger sessions_touch  before update on public.sessions  for each row execute function public.set_updated_at();
create trigger reports_touch   before update on public.reports   for each row execute function public.set_updated_at();

-- New Google sign-in -> profile. Email verification comes from auth.users, never from the client.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, email_verified, display_name, avatar_url)
  values (new.id, lower(new.email), new.email_confirmed_at is not null,
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
          new.raw_user_meta_data ->> 'avatar_url');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.sync_verified_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = lower(new.email), email_verified = new.email_confirmed_at is not null
  where id = new.id;
  return new;
end $$;
create trigger on_auth_user_updated after update of email, email_confirmed_at on auth.users
  for each row execute function public.sync_verified_email();

-- A verified profile claims any pending memberships for its email.
create function public.claim_pending_memberships() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_verified and new.email is not null then
    update public.session_members set user_id = new.id where user_id is null and email = new.email;
  end if;
  return new;
end $$;
create trigger profiles_claim after insert or update of email, email_verified on public.profiles
  for each row execute function public.claim_pending_memberships();

-- A new member whose email already belongs to a verified profile is linked immediately.
create function public.prepare_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.email := nullif(lower(btrim(new.email)), '');
  if new.user_id is null and new.email is not null then
    select p.id into new.user_id from public.profiles p where p.email = new.email and p.email_verified limit 1;
  end if;
  return new;
end $$;
create trigger members_prepare before insert or update of email on public.session_members
  for each row execute function public.prepare_member();

-- ================================================================ row-level security
alter table public.profiles         enable row level security;
alter table public.templates        enable row level security;
alter table public.sessions         enable row level security;
alter table public.session_members  enable row level security;
alter table public.reports          enable row level security;
alter table public.email_deliveries enable row level security;

create policy profiles_read_own   on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy templates_owner on public.templates for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy sessions_read on public.sessions for select to authenticated
  using (owner_id = auth.uid() or public.is_session_member(id));
create policy sessions_insert on public.sessions for insert to authenticated with check (owner_id = auth.uid());
create policy sessions_update on public.sessions for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy sessions_delete on public.sessions for delete to authenticated using (owner_id = auth.uid());

create policy members_read on public.session_members for select to authenticated
  using (user_id = auth.uid() or public.is_session_owner(session_id));
create policy members_owner_write on public.session_members for all to authenticated
  using (public.is_session_owner(session_id)) with check (public.is_session_owner(session_id));

create policy reports_read on public.reports for select to authenticated
  using (public.is_session_owner(session_id)
         or exists (select 1 from public.session_members m where m.id = reports.member_id and m.user_id = auth.uid()));
create policy reports_update on public.reports for update to authenticated
  using (public.is_session_owner(session_id)
         or exists (select 1 from public.session_members m where m.id = reports.member_id and m.user_id = auth.uid()))
  with check (public.is_session_owner(session_id)
         or exists (select 1 from public.session_members m where m.id = reports.member_id and m.user_id = auth.uid()));

create policy deliveries_owner_read on public.email_deliveries for select to authenticated
  using (public.is_session_owner(session_id));

-- ================================================================ privileges (explicit; anon gets nothing)
revoke all on public.profiles, public.templates, public.sessions, public.session_members,
              public.reports, public.email_deliveries from anon, authenticated;
grant select                                      on public.profiles         to authenticated;
grant update (display_name, avatar_url)           on public.profiles         to authenticated;  -- NOT email / email_verified
grant select, insert, update, delete              on public.templates        to authenticated;
grant select, insert, update, delete              on public.sessions         to authenticated;
grant select, insert, update, delete              on public.session_members  to authenticated;
grant select, update (content, stale)             on public.reports          to authenticated;
grant select                                      on public.email_deliveries to authenticated;
grant all on public.profiles, public.templates, public.sessions, public.session_members,
             public.reports, public.email_deliveries to service_role;

-- ================================================================ retention
-- Removes expired rows. Recording FILES must be deleted through the Storage API by the backend job
-- (deleting rows from storage.objects does not remove the underlying file). Schedule with pg_cron or the backend.
create function public.purge_expired_sessions() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.sessions where retain_until is not null and retain_until < now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_expired_sessions() from public, anon, authenticated;
grant execute on function public.purge_expired_sessions() to service_role;

-- ================================================================ private recordings bucket
insert into storage.buckets (id, name, public) values ('recordings', 'recordings', false)
on conflict (id) do nothing;

-- Object path convention: <owner user id>/<session uuid>/recording.wav
create policy recordings_owner_only on storage.objects for all to authenticated
  using      (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);
