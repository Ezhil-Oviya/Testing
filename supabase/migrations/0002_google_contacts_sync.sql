-- SightMate Schema Upgrade: Google Contacts Sync, Sync Metadata & User Preferences
-- Idempotent migration extending contacts and adding RLS-isolated sync/preference tables.

-- 1. Relax phone_number constraint on public.contacts so Google Contacts with email-only records sync cleanly
alter table public.contacts
  alter column phone_number drop not null;

do $$
declare
  cname text;
begin
  select c.conname into cname
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public'
    and t.relname = 'contacts'
    and c.contype = 'c'
    and pg_get_constraintdef(c.oid) like '%phone_number%';

  if cname is not null then
    execute format('alter table public.contacts drop constraint %I', cname);
  end if;
end $$;

-- 2. Extend public.contacts for Google People API metadata & multi-number/email preservation
alter table public.contacts
  add column if not exists google_resource_name text,
  add column if not exists given_name text,
  add column if not exists family_name text,
  add column if not exists phone_numbers jsonb not null default '[]'::jsonb,
  add column if not exists email_addresses jsonb not null default '[]'::jsonb,
  add column if not exists contact_source text not null default 'sightmate',
  add column if not exists google_etag text,
  add column if not exists last_synced_at timestamptz,
  add column if not exists face_enrolled_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'contacts_source_check'
  ) then
    alter table public.contacts
      add constraint contacts_source_check
      check (contact_source in ('sightmate', 'google'));
  end if;
end $$;

-- Prevent duplicate Google Contacts records per user during repeated/concurrent syncs
create unique index if not exists contacts_user_google_resource_uidx
  on public.contacts (user_id, google_resource_name)
  where google_resource_name is not null;

create index if not exists contacts_user_source_idx
  on public.contacts (user_id, contact_source);

-- Backfill phone_numbers array for existing single-number contacts where empty
update public.contacts
set phone_numbers = jsonb_build_array(jsonb_build_object('value', phone_number, 'label', 'primary'))
where phone_number is not null
  and char_length(trim(phone_number)) > 0
  and jsonb_array_length(phone_numbers) = 0;

-- 3. Google Synchronisation Metadata (stores People API sync_token & last sync summary per user)
create table if not exists public.google_sync_metadata (
  user_id uuid primary key references auth.users(id) on delete cascade,
  sync_token text,
  last_synced_at timestamptz,
  last_sync_status text not null default 'idle'
    check (last_sync_status in ('idle', 'syncing', 'success', 'error')),
  total_google_contacts integer not null default 0,
  last_sync_error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

grant select, insert, update, delete on public.google_sync_metadata to authenticated;
alter table public.google_sync_metadata enable row level security;

drop policy if exists "Users can view own sync metadata" on public.google_sync_metadata;
create policy "Users can view own sync metadata"
  on public.google_sync_metadata for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert own sync metadata" on public.google_sync_metadata;
create policy "Users can insert own sync metadata"
  on public.google_sync_metadata for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can update own sync metadata" on public.google_sync_metadata;
create policy "Users can update own sync metadata"
  on public.google_sync_metadata for update
  to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can delete own sync metadata" on public.google_sync_metadata;
create policy "Users can delete own sync metadata"
  on public.google_sync_metadata for delete
  to authenticated
  using ( (select auth.uid()) = user_id );

drop trigger if exists google_sync_metadata_set_updated_at on public.google_sync_metadata;
create trigger google_sync_metadata_set_updated_at
  before update on public.google_sync_metadata
  for each row execute function public.handle_updated_at();

-- 4. User Preferences (voice settings, recognition threshold, wake-word mode)
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  speech_rate real not null default 1.0 check (speech_rate between 0.5 and 2.5),
  speech_pitch real not null default 1.0 check (speech_pitch between 0.5 and 2.0),
  speech_volume real not null default 1.0 check (speech_volume between 0.0 and 1.0),
  preferred_voice_uri text,
  auto_speak boolean not null default true,
  recognition_threshold real not null default 0.42 check (recognition_threshold between 0.2 and 0.85),
  wake_word_mode text not null default 'hybrid' check (wake_word_mode in ('hybrid', 'acoustic-offline', 'asr-only')),
  updated_at timestamptz not null default timezone('utc', now())
);

grant select, insert, update, delete on public.user_preferences to authenticated;
alter table public.user_preferences enable row level security;

drop policy if exists "Users can view own preferences" on public.user_preferences;
create policy "Users can view own preferences"
  on public.user_preferences for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert own preferences" on public.user_preferences;
create policy "Users can insert own preferences"
  on public.user_preferences for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can update own preferences" on public.user_preferences;
create policy "Users can update own preferences"
  on public.user_preferences for update
  to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can delete own preferences" on public.user_preferences;
create policy "Users can delete own preferences"
  on public.user_preferences for delete
  to authenticated
  using ( (select auth.uid()) = user_id );

drop trigger if exists user_preferences_set_updated_at on public.user_preferences;
create trigger user_preferences_set_updated_at
  before update on public.user_preferences
  for each row execute function public.handle_updated_at();
