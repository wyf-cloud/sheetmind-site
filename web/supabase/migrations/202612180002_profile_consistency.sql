-- Keep existing Auth users and subsequent email changes in sync.
insert into public.account_profiles(user_id,email)
select id,coalesce(email,'') from auth.users
on conflict(user_id) do update set email=excluded.email,updated_at=now();

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
for each row execute function public.on_auth_user_created();

-- The initial product has one administrator, granted only by the server operator.
create unique index if not exists account_profiles_single_admin
on public.account_profiles ((is_admin)) where is_admin=true;
