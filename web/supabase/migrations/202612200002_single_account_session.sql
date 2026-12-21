create table if not exists public.account_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id uuid not null,
  updated_at timestamptz not null default now()
);

alter table public.account_sessions enable row level security;
revoke all on public.account_sessions from anon, authenticated;
grant all on public.account_sessions to service_role;

create or replace function public.claim_account_session(p_user uuid, p_session uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_session is null then return false; end if;
  insert into public.account_sessions(user_id, session_id, updated_at)
  values (p_user, p_session, now())
  on conflict (user_id) do update
    set session_id = excluded.session_id, updated_at = excluded.updated_at;
  return true;
end;
$$;

create or replace function public.is_current_account_session(p_user uuid, p_session uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.account_sessions
    where user_id = p_user and session_id = p_session
  );
$$;

revoke all on function public.claim_account_session(uuid, uuid) from public, anon, authenticated;
revoke all on function public.is_current_account_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_account_session(uuid, uuid) to service_role;
grant execute on function public.is_current_account_session(uuid, uuid) to service_role;
