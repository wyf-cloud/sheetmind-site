create or replace function public.admin_set_software_release_rollout(
  p_actor_id uuid,
  p_release_id uuid,
  p_expected_rollout_percent integer,
  p_rollout_percent integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_release public.software_releases%rowtype;
  updated_release public.software_releases%rowtype;
begin
  if not exists (
    select 1 from public.account_profiles p
    where p.user_id = p_actor_id and p.is_admin = true and p.active = true
  ) then
    return jsonb_build_object('ok', false, 'error', 'admin_required');
  end if;

  if p_expected_rollout_percent is null or p_expected_rollout_percent < 0 or p_expected_rollout_percent > 100
     or p_rollout_percent is null or p_rollout_percent < 0 or p_rollout_percent > 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_rollout');
  end if;

  select * into current_release
  from public.software_releases
  where id = p_release_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'release_not_found');
  end if;
  if current_release.status <> 'published' then
    return jsonb_build_object('ok', false, 'error', 'release_not_published');
  end if;
  if current_release.rollout_percent <> p_expected_rollout_percent then
    return jsonb_build_object('ok', false, 'error', 'rollout_conflict');
  end if;
  if current_release.rollout_percent = p_rollout_percent then
    return jsonb_build_object(
      'ok', true,
      'changed', false,
      'release', jsonb_build_object('id', current_release.id, 'version', current_release.version,
        'status', current_release.status, 'rollout_percent', current_release.rollout_percent)
    );
  end if;

  update public.software_releases
  set rollout_percent = p_rollout_percent
  where id = p_release_id
  returning * into updated_release;

  insert into public.account_audit(actor_id, action, old_values, new_values)
  values (
    p_actor_id,
    'release_rollout_update',
    jsonb_build_object(
      'release_id', current_release.id,
      'version', current_release.version,
      'channel', current_release.channel,
      'platform', current_release.platform,
      'status', current_release.status,
      'rollout_percent', current_release.rollout_percent,
      'mandatory', current_release.mandatory,
      'storage_path', current_release.storage_path,
      'size_bytes', current_release.size_bytes,
      'sha256', current_release.sha256,
      'source_commit', current_release.source_commit
    ),
    jsonb_build_object(
      'release_id', updated_release.id,
      'version', updated_release.version,
      'channel', updated_release.channel,
      'platform', updated_release.platform,
      'status', updated_release.status,
      'rollout_percent', updated_release.rollout_percent,
      'mandatory', updated_release.mandatory,
      'storage_path', updated_release.storage_path,
      'size_bytes', updated_release.size_bytes,
      'sha256', updated_release.sha256,
      'source_commit', updated_release.source_commit
    )
  );

  return jsonb_build_object(
    'ok', true,
    'changed', true,
    'release', jsonb_build_object('id', updated_release.id, 'version', updated_release.version,
      'status', updated_release.status, 'rollout_percent', updated_release.rollout_percent)
  );
end;
$$;

revoke all on function public.admin_set_software_release_rollout(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_set_software_release_rollout(uuid, uuid, integer, integer) to service_role;
