-- SightMate PostgreSQL Schema for Multi-User Contact Management & Encrypted Biometrics
-- Safe & idempotent: can be run via `supabase db push` or pasted directly into Supabase SQL Editor.

create extension if not exists pgcrypto;

grant usage on schema public to anon, authenticated;

-- Shared updated_at trigger function (SECURITY INVOKER — respects caller RLS)
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. User Profile Metadata (separated from auth.users credentials)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 80),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

grant select, insert, update on public.profiles to authenticated;
alter table public.profiles enable row level security;

drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
  on public.profiles for select
  to authenticated
  using ( (select auth.uid()) = id );

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles for insert
  to authenticated
  with check ( (select auth.uid()) = id );

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using ( (select auth.uid()) = id )
  with check ( (select auth.uid()) = id );

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.handle_updated_at();

-- 2. Personal Contact Directory (strictly isolated per authenticated user)
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 1 and 100),
  phone_number text not null check (char_length(trim(phone_number)) between 3 and 32),
  relationship text,
  notes text,
  consent_given_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists contacts_user_id_idx on public.contacts (user_id);

grant select, insert, update, delete on public.contacts to authenticated;
alter table public.contacts enable row level security;

drop policy if exists "Users can view own contacts" on public.contacts;
create policy "Users can view own contacts"
  on public.contacts for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert own contacts" on public.contacts;
create policy "Users can insert own contacts"
  on public.contacts for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can update own contacts" on public.contacts;
create policy "Users can update own contacts"
  on public.contacts for update
  to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can delete own contacts" on public.contacts;
create policy "Users can delete own contacts"
  on public.contacts for delete
  to authenticated
  using ( (select auth.uid()) = user_id );

drop trigger if exists contacts_set_updated_at on public.contacts;
create trigger contacts_set_updated_at
  before update on public.contacts
  for each row execute function public.handle_updated_at();

-- 3. Encrypted Facial Biometric Profiles (isolated from contact listing queries)
-- Embeddings are AES-GCM encrypted client-side before storage; plaintext vectors are never queried publicly.
create table if not exists public.contact_biometrics (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null unique references public.contacts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  model_version text not null,
  sample_count integer not null check (sample_count > 0),
  encrypted_embeddings text not null,
  iv text not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists contact_biometrics_user_id_idx on public.contact_biometrics (user_id);
create index if not exists contact_biometrics_contact_id_idx on public.contact_biometrics (contact_id);

grant select, insert, update, delete on public.contact_biometrics to authenticated;
alter table public.contact_biometrics enable row level security;

drop policy if exists "Users can view own encrypted biometrics" on public.contact_biometrics;
create policy "Users can view own encrypted biometrics"
  on public.contact_biometrics for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert own encrypted biometrics" on public.contact_biometrics;
create policy "Users can insert own encrypted biometrics"
  on public.contact_biometrics for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can update own encrypted biometrics" on public.contact_biometrics;
create policy "Users can update own encrypted biometrics"
  on public.contact_biometrics for update
  to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can delete own encrypted biometrics" on public.contact_biometrics;
create policy "Users can delete own encrypted biometrics"
  on public.contact_biometrics for delete
  to authenticated
  using ( (select auth.uid()) = user_id );

drop trigger if exists contact_biometrics_set_updated_at on public.contact_biometrics;
create trigger contact_biometrics_set_updated_at
  before update on public.contact_biometrics
  for each row execute function public.handle_updated_at();
