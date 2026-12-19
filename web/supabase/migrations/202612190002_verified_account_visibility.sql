-- Keep the administrator list limited to users who completed registration.
alter table public.account_profiles
  add column if not exists email_confirmed_at timestamptz,
  add column if not exists registration_completed boolean not null default false;

update public.account_profiles p
set email = coalesce(u.email, ''),
    email_confirmed_at = u.email_confirmed_at,
    registration_completed = u.email_confirmed_at is not null and coalesce(u.raw_user_meta_data ->> 'sheetmind_password_pending', 'false') <> 'true',
    updated_at = now()
from auth.users u
where u.id = p.user_id;

create or replace function public.on_auth_user_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.account_profiles(user_id, email, email_confirmed_at, registration_completed)
  values(new.id, coalesce(new.email, ''), new.email_confirmed_at,
    new.email_confirmed_at is not null and coalesce(new.raw_user_meta_data ->> 'sheetmind_password_pending', 'false') <> 'true')
  on conflict(user_id) do update set
    email = excluded.email,
    email_confirmed_at = excluded.email_confirmed_at,
    registration_completed = excluded.registration_completed,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
after update of email, email_confirmed_at, raw_user_meta_data on auth.users
for each row execute function public.on_auth_user_created();
