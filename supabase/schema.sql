create table if not exists public.user_data (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.user_data enable row level security;

drop policy if exists "Users can read their own data" on public.user_data;
create policy "Users can read their own data"
  on public.user_data for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can create their own data" on public.user_data;
create policy "Users can create their own data"
  on public.user_data for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own data" on public.user_data;
create policy "Users can update their own data"
  on public.user_data for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own data" on public.user_data;
create policy "Users can delete their own data"
  on public.user_data for delete
  to authenticated
  using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Login lockout (progressive, tracked per email on the server)
--   3rd wrong password -> locked 5 min
--   4th wrong password -> locked 10 min
--   5th wrong password -> locked 30 min
--   6th wrong password -> account locked until the password is reset
-- A successful login or a completed password reset clears the counter.
-- ---------------------------------------------------------------------------
create table if not exists public.login_attempts (
  email text primary key,
  failed_count integer not null default 0,
  locked_until timestamptz,
  permanently_locked boolean not null default false,
  updated_at timestamptz not null default now()
);

-- RLS on with no policies: clients can only reach the table through the
-- security definer functions below.
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from anon, authenticated;

create or replace function public.login_lock_status(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.login_attempts;
  secs integer;
begin
  select * into r from public.login_attempts where email = lower(trim(p_email));
  if not found then
    return jsonb_build_object('locked', false, 'permanent', false, 'seconds_remaining', 0, 'failed_count', 0);
  end if;
  if r.permanently_locked then
    return jsonb_build_object('locked', true, 'permanent', true, 'seconds_remaining', 0, 'failed_count', r.failed_count);
  end if;
  secs := greatest(0, ceil(extract(epoch from (coalesce(r.locked_until, now()) - now())))::integer);
  return jsonb_build_object('locked', secs > 0, 'permanent', false, 'seconds_remaining', secs, 'failed_count', r.failed_count);
end;
$$;

create or replace function public.record_login_failure(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(p_email));
  r public.login_attempts;
  v_minutes integer;
begin
  if v_email is null or v_email = '' or length(v_email) > 320 then
    return jsonb_build_object('locked', false, 'permanent', false, 'seconds_remaining', 0, 'failed_count', 0);
  end if;

  insert into public.login_attempts (email) values (v_email) on conflict (email) do nothing;
  select * into r from public.login_attempts where email = v_email for update;

  -- Already locked: attempts during a lock do not escalate it.
  if r.permanently_locked or (r.locked_until is not null and r.locked_until > now()) then
    return public.login_lock_status(v_email);
  end if;

  r.failed_count := r.failed_count + 1;
  v_minutes := case r.failed_count when 3 then 5 when 4 then 10 when 5 then 30 else null end;

  update public.login_attempts
     set failed_count = r.failed_count,
         locked_until = case when v_minutes is not null then now() + make_interval(mins => v_minutes) else locked_until end,
         permanently_locked = r.failed_count >= 6,
         updated_at = now()
   where email = v_email;

  return public.login_lock_status(v_email);
end;
$$;

-- Clears the counter for the signed-in user. It ignores any argument and uses
-- the email in the caller's JWT, so nobody can reset another account's lock.
create or replace function public.clear_login_attempts()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.login_attempts where email = lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

revoke all on function public.login_lock_status(text) from public;
revoke all on function public.record_login_failure(text) from public;
revoke all on function public.clear_login_attempts() from public;
grant execute on function public.login_lock_status(text) to anon, authenticated;
grant execute on function public.record_login_failure(text) to anon, authenticated;
grant execute on function public.clear_login_attempts() to authenticated;
