-- Vaad Bayit — Supabase Postgres Schema & Secure Admin Auth RPCs
-- Run this script once in your Supabase SQL Editor (or via Supabase MCP).

create extension if not exists pgcrypto with schema extensions;

-- 1. Core JSON document store (mirrors app collections: settings/main, months/*)
create table if not exists public.vaad_docs (
  path text primary key,
  collection text not null,
  doc_id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists vaad_docs_collection_idx on public.vaad_docs (collection);

-- 2. Admin password table (single row, bcrypt hashed)
create table if not exists public.vaad_admin (
  id integer primary key default 1 check (id = 1),
  password_hash text not null,
  updated_at timestamptz not null default now()
);

-- Seed default admin password: vaad2027 (change immediately inside the app!)
insert into public.vaad_admin (id, password_hash)
values (1, extensions.crypt('vaad2027', extensions.gen_salt('bf')))
on conflict (id) do nothing;

-- 3. Active admin sessions
create table if not exists public.vaad_sessions (
  token text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists vaad_sessions_expires_idx on public.vaad_sessions (expires_at);

-- 4. Enable RLS on all tables (no direct anon access; all access via validated RPCs)
alter table public.vaad_docs enable row level security;
alter table public.vaad_admin enable row level security;
alter table public.vaad_sessions enable row level security;

revoke all on public.vaad_docs from anon, authenticated;
revoke all on public.vaad_admin from anon, authenticated;
revoke all on public.vaad_sessions from anon, authenticated;

-- 5. Helper: validate session token
create or replace function public._vaad_check_token(p_token text)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1
    from public.vaad_sessions
    where token = p_token
      and expires_at > now()
  );
$$;

revoke all on function public._vaad_check_token(text) from public;

-- 6. Public RPC: Admin Login (returns session token or null)
create or replace function public.vaad_login(p_password text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_token text;
begin
  select password_hash into v_hash from public.vaad_admin where id = 1;
  if v_hash is null or p_password is null then
    return null;
  end if;
  if extensions.crypt(p_password, v_hash) <> v_hash then
    return null;
  end if;

  -- Clean expired sessions
  delete from public.vaad_sessions where expires_at <= now();

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.vaad_sessions (token, expires_at)
  values (v_token, now() + interval '30 days');

  return v_token;
end;
$$;

-- 7. Public RPC: Verify Session
create or replace function public.vaad_verify_session(p_token text)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select public._vaad_check_token(p_token);
$$;

-- 8. Public RPC: Logout
create or replace function public.vaad_logout(p_token text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.vaad_sessions where token = p_token;
end;
$$;

-- 9. Public RPC: Change Admin Password
create or replace function public.vaad_change_password(
  p_token text,
  p_old_password text,
  p_new_password text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
begin
  if not public._vaad_check_token(p_token) then
    raise exception 'unauthorized';
  end if;
  if p_new_password is null or length(trim(p_new_password)) < 4 then
    raise exception 'password_too_short';
  end if;

  select password_hash into v_hash from public.vaad_admin where id = 1;
  if extensions.crypt(p_old_password, v_hash) <> v_hash then
    return false;
  end if;

  update public.vaad_admin
  set password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
      updated_at = now()
  where id = 1;

  return true;
end;
$$;

-- 10. Public RPC: Get Single Document
create or replace function public.vaad_get_doc(p_token text, p_path text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row public.vaad_docs%rowtype;
begin
  if not public._vaad_check_token(p_token) then
    raise exception 'unauthorized';
  end if;

  select * into v_row from public.vaad_docs where path = p_path;
  if not found then
    return jsonb_build_object('exists', false, 'data', null);
  end if;

  return jsonb_build_object('exists', true, 'id', v_row.doc_id, 'data', v_row.data);
end;
$$;

-- 11. Public RPC: List Collection
create or replace function public.vaad_list_collection(p_token text, p_collection text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._vaad_check_token(p_token) then
    raise exception 'unauthorized';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object('id', doc_id, 'data', data)
        order by doc_id
      )
      from public.vaad_docs
      where collection = p_collection
    ),
    '[]'::jsonb
  );
end;
$$;

-- 12. Public RPC: Upsert Document
create or replace function public.vaad_set_doc(
  p_token text,
  p_path text,
  p_collection text,
  p_doc_id text,
  p_data jsonb
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._vaad_check_token(p_token) then
    raise exception 'unauthorized';
  end if;

  insert into public.vaad_docs (path, collection, doc_id, data, updated_at)
  values (p_path, p_collection, p_doc_id, coalesce(p_data, '{}'::jsonb), now())
  on conflict (path) do update
    set data = excluded.data,
        updated_at = now();
end;
$$;

-- 13. Public RPC: Delete Document
create or replace function public.vaad_delete_doc(p_token text, p_path text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._vaad_check_token(p_token) then
    raise exception 'unauthorized';
  end if;

  delete from public.vaad_docs where path = p_path;
end;
$$;

-- Grant EXECUTE only on the public RPCs
grant execute on function public.vaad_login(text) to anon, authenticated;
grant execute on function public.vaad_verify_session(text) to anon, authenticated;
grant execute on function public.vaad_logout(text) to anon, authenticated;
grant execute on function public.vaad_change_password(text, text, text) to anon, authenticated;
grant execute on function public.vaad_get_doc(text, text) to anon, authenticated;
grant execute on function public.vaad_list_collection(text, text) to anon, authenticated;
grant execute on function public.vaad_set_doc(text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.vaad_delete_doc(text, text) to anon, authenticated;
