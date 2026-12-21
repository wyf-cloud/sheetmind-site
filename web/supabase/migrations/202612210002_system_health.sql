-- Health samples contain no identity, session data, raw errors or credentials.
create table if not exists public.system_health_checks (
  id uuid primary key default gen_random_uuid(),
  checked_at timestamptz not null default now(),
  source text not null check (source in ('schedule','push','workflow_dispatch','manual')),
  run_key text unique,
  profiles_ok boolean not null,
  sessions_ok boolean not null,
  releases_ok boolean not null,
  stable_version text check (stable_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  duration_ms integer not null check (duration_ms >= 0),
  ok boolean generated always as (profiles_ok and sessions_ok and releases_ok) stored
);
create index if not exists health_checked_at_idx on public.system_health_checks(checked_at desc);
alter table public.system_health_checks enable row level security;
revoke all on public.system_health_checks from public, anon, authenticated, service_role;
grant select, insert on public.system_health_checks to service_role;

create or replace function public.trim_health_checks() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.system_health_checks where checked_at < now() - interval '30 days';
  return null;
end $$;
revoke all on function public.trim_health_checks() from public, anon, authenticated;
create or replace trigger trim_health_history after insert on public.system_health_checks
for each statement execute function public.trim_health_checks();
