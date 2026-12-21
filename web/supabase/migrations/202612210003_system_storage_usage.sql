create or replace function public.system_storage_usage()
returns table (bucket_id text, bytes bigint, objects bigint)
language sql stable security definer set search_path = ''
as $$
  select o.bucket_id,
    coalesce(sum(case when (o.metadata->>'size') ~ '^[0-9]+$' then (o.metadata->>'size')::bigint else 0 end), 0)::bigint,
    count(*)::bigint
  from storage.objects o
  group by o.bucket_id
  order by 2 desc;
$$;
revoke all on function public.system_storage_usage() from public, anon, authenticated;
grant execute on function public.system_storage_usage() to service_role;
