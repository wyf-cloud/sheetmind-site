-- Registration creates an account. Only an administrator-saved deadline grants
-- ordinary users access. Keep existing explicit deadlines and the sole admin.
create or replace function public.account_entitlement(p_user uuid)
returns table(active boolean,expires_at timestamptz,is_admin boolean,reason text)
language sql stable security definer set search_path = '' as $$
 select p.active and (p.is_admin or (p.expires_at is not null and p.expires_at > now())),
        p.expires_at, p.is_admin,
        case when not p.active then 'suspended'
             when p.is_admin then 'active'
             when p.expires_at is null then 'pending_approval'
             when p.expires_at <= now() then 'expired'
             else 'active' end
 from public.account_profiles p where p.user_id=p_user;
$$;
revoke all on function public.account_entitlement(uuid) from public, anon, authenticated;
grant execute on function public.account_entitlement(uuid) to service_role;

create or replace function public.admin_update_entitlement(p_actor uuid,p_target uuid,p_action text,p_expires_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare old_row jsonb; new_row jsonb;
begin
 if not public.is_sheetmind_admin(p_actor) then raise exception 'admin_required'; end if;
 if p_actor=p_target and p_action in ('suspend','demote','set_expiry') then raise exception 'self_protection'; end if;
 if p_action='set_expiry' and p_expires_at is not null and p_expires_at <= now() then raise exception 'invalid_expiry'; end if;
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
