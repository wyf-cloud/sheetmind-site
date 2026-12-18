create extension if not exists pgcrypto;

create table if not exists public.account_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  active boolean not null default true,
  expires_at timestamptz,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.account_audit (
  id bigint generated always as identity primary key,
  actor_id uuid,
  target_user_id uuid,
  action text not null,
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz not null default now()
);

alter table public.account_profiles enable row level security;
alter table public.account_audit enable row level security;
revoke all on public.account_profiles from anon, authenticated;
revoke all on public.account_audit from anon, authenticated;
grant select on public.account_profiles to authenticated;
grant select on public.account_audit to authenticated;
grant all on public.account_profiles, public.account_audit to service_role;
drop policy if exists "users read own account" on public.account_profiles;
create policy "users read own account" on public.account_profiles for select to authenticated using (auth.uid() = user_id);
drop policy if exists "admins read audit" on public.account_audit;
create policy "admins read audit" on public.account_audit for select to authenticated using (exists(select 1 from public.account_profiles p where p.user_id=auth.uid() and p.is_admin));

create or replace function public.on_auth_user_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.account_profiles(user_id,email) values(new.id,coalesce(new.email,'')) on conflict(user_id) do update set email=excluded.email,updated_at=now();
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.on_auth_user_created();

create or replace function public.is_sheetmind_admin(p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
 select coalesce(p_user=auth.uid() or auth.role()='service_role',false) and exists(select 1 from public.account_profiles where user_id=p_user and is_admin=true);
$$;
revoke all on function public.is_sheetmind_admin(uuid) from public;
grant execute on function public.is_sheetmind_admin(uuid) to authenticated, service_role;

create or replace function public.account_entitlement(p_user uuid)
returns table(active boolean,expires_at timestamptz,is_admin boolean,reason text)
language sql stable security definer set search_path = '' as $$
 select p.active and (p.expires_at is null or p.expires_at > now()), p.expires_at, p.is_admin,
   case when not p.active then 'suspended' when p.expires_at is not null and p.expires_at <= now() then 'expired' else 'active' end
 from public.account_profiles p where p.user_id=p_user;
$$;
revoke all on function public.account_entitlement(uuid) from public;
grant execute on function public.account_entitlement(uuid) to service_role;

create or replace function public.admin_update_entitlement(p_actor uuid,p_target uuid,p_action text,p_expires_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare old_row jsonb; new_row jsonb;
begin
 if not public.is_sheetmind_admin(p_actor) then raise exception 'admin_required'; end if;
 if p_actor=p_target and p_action in ('suspend','demote','set_expiry') then raise exception 'self_protection'; end if;
 select to_jsonb(p) into old_row from public.account_profiles p where p.user_id=p_target for update;
 if old_row is null then raise exception 'account_not_found'; end if;
 if p_action='suspend' then update public.account_profiles set active=false,updated_at=now() where user_id=p_target;
 elsif p_action='activate' then update public.account_profiles set active=true,updated_at=now() where user_id=p_target;
 elsif p_action='set_expiry' then update public.account_profiles set expires_at=p_expires_at,updated_at=now() where user_id=p_target;
 else raise exception 'invalid_action'; end if;
 select to_jsonb(p) into new_row from public.account_profiles p where p.user_id=p_target;
 insert into public.account_audit(actor_id,target_user_id,action,old_values,new_values) values(p_actor,p_target,p_action,old_row,new_row);
end;
$$;
revoke all on function public.admin_update_entitlement(uuid,uuid,text,timestamptz) from public, anon, authenticated;
grant execute on function public.admin_update_entitlement(uuid,uuid,text,timestamptz) to service_role;

-- Promote the first administrator once, from the Supabase SQL editor, using the verified auth user's UUID.
-- update public.account_profiles set is_admin=true where user_id='YOUR_AUTH_USER_UUID';
