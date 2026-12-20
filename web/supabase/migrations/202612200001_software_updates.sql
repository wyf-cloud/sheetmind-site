-- Update metadata is served exclusively through authenticated Edge Functions.
create table if not exists public.software_releases (
 id uuid primary key default gen_random_uuid(),
 version text not null check (version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,5}$'),
 version_code bigint not null check(version_code >= 0),
 channel text not null default 'stable' check(channel in ('stable','beta')),
 platform text not null check(platform in ('all','excel','wps')),
 title text not null check(length(title) between 1 and 120),
 notes text not null default '' check(length(notes)<=20000),
 status text not null default 'draft' check(status in ('draft','published','withdrawn')),
 storage_path text not null check(storage_path ~ '^packages/[A-Za-z0-9._/-]+\.msi$' and storage_path not like '%..%'),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 size_bytes bigint not null check(size_bytes between 1 and 52428800),
 signer_thumbprint text not null check(signer_thumbprint ~ '^[A-F0-9]{40}$'),
 source_commit text not null check(source_commit ~ '^[a-f0-9]{40}$'),
 min_version text not null default '0.0.0',
 mandatory boolean not null default false,
 rollout_percent integer not null default 100 check(rollout_percent between 0 and 100),
 published_at timestamptz,
 created_at timestamptz not null default now(),
 unique(version,channel,platform),
 unique(storage_path)
);
create table if not exists public.software_update_permissions (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default true,
 expires_at timestamptz,
 permanent boolean not null default false,
 allow_beta boolean not null default false,
 allow_major boolean not null default true,
 updated_at timestamptz not null default now()
);
create table if not exists public.software_update_events (
 id bigint generated always as identity primary key,
 user_id uuid references auth.users(id) on delete set null,
 release_id uuid references public.software_releases(id),
 event text not null check(event in ('available','downloaded','installed','failed')),
 current_version text not null,
 platform text not null check(platform in ('excel','wps')),
 error_code text check(error_code in ('download','verification','installation','timeout')),
 created_at timestamptz not null default now()
);
alter table public.software_releases enable row level security;
alter table public.software_update_permissions enable row level security;
alter table public.software_update_events enable row level security;
revoke all on public.software_releases,public.software_update_permissions,public.software_update_events from anon,authenticated;
grant all on public.software_releases,public.software_update_permissions,public.software_update_events to service_role;
grant usage,select on sequence public.software_update_events_id_seq to service_role;
create index if not exists software_release_lookup on public.software_releases(status,channel,version_code desc);
create index if not exists software_update_events_release on public.software_update_events(release_id,created_at desc);
