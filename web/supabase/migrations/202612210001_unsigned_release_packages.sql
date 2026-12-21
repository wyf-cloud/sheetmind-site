-- Releases may omit Authenticode metadata when distributed as unsigned MSI packages.
-- The authenticated update API still publishes the exact size and SHA-256 digest.
alter table public.software_releases alter column signer_thumbprint drop not null;
