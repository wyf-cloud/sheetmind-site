import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../../',import.meta.url));
const migrations=path.join(root,'web/supabase/migrations');
const output=path.join(root,'artifacts/verification');
await mkdir(output,{recursive:true});
const db = new PGlite({ extensions: { pgcrypto } });
const sql=(await Promise.all((await readdir(migrations)).filter(name=>name.endsWith('.sql')).sort().map(name=>readFile(path.join(migrations,name),'utf8')))).join('\n');
const report = { engine:'PGlite PostgreSQL WASM',scope:'local isolated database with fixture Auth schema',createdAt:new Date().toISOString(),checks: [] };
const check=(name,ok,detail='')=>report.checks.push({name,ok,detail});
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE TABLE storage.objects(bucket_id text, metadata jsonb); CREATE TABLE auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}'::jsonb); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claim.role',true) $$; GRANT USAGE ON SCHEMA auth TO authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.role() TO authenticated,service_role;`);
await db.exec(`INSERT INTO auth.users(id,email) VALUES ('33333333-3333-3333-3333-333333333333','other@example.test')`);
await db.exec(sql);
let backfill=await db.query(`SELECT email FROM public.account_profiles WHERE user_id='33333333-3333-3333-3333-333333333333'`);
check('migration backfills users registered before deployment',backfill.rows[0]?.email==='other@example.test');
await db.exec(sql); check('migration can be applied repeatedly',true);
const storageFn = await db.query(`SELECT has_function_privilege('service_role','public.system_storage_usage()','EXECUTE') AS allowed`);
check('service role can call storage usage aggregate',storageFn.rows[0].allowed===true);
await db.exec(`INSERT INTO storage.objects(bucket_id,metadata) VALUES ('packages',jsonb_build_object('size',1024)),('packages',jsonb_build_object('size',2048)),('avatars',jsonb_build_object('size',512))`);
const storageUsage = await db.query(`SELECT bucket_id,bytes,objects FROM public.system_storage_usage()`);
check('storage usage aggregate returns bucket totals',storageUsage.rows.length===2 && Number(storageUsage.rows[0].bytes)===3072 && Number(storageUsage.rows[0].objects)===2);
const health = 'public.system_health_checks';
for (const role of ['anon','authenticated','service_role']) {
 const {rows} = await db.query(`SELECT privilege, has_table_privilege('${role}', '${health}', privilege) AS allowed
  FROM unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS privilege`);
 check(`${role} health privileges`,rows.every(r=>r.allowed===(role==='service_role' && ['SELECT','INSERT'].includes(r.privilege))));
}
check('health RLS enabled',(await db.query(`SELECT relrowsecurity FROM pg_class WHERE oid='${health}'::regclass`)).rows[0].relrowsecurity);
const insertHealth=`INSERT INTO ${health}(source,run_key,checked_at,profiles_ok,sessions_ok,releases_ok,duration_ms) VALUES`;
await db.exec(`SET ROLE service_role; ${insertHealth} ('schedule','expired',now()-interval '31 days',true,true,true,12),
 ('schedule','fresh',now()-interval '29 days',true,true,true,30), ('manual',null,now(),true,false,true,8);`);
const samples=(await db.query(`SELECT run_key,ok FROM ${health} ORDER BY checked_at`)).rows;
check('health retention and computed status',samples.length===2 && samples[0].run_key==='fresh' && samples[0].ok===true && samples[1].ok===false);
let duplicate=false;
try { await db.exec(`${insertHealth} ('schedule','fresh',now(),true,true,true,1)`); } catch(e) { duplicate=e.code==='23505'; }
check('health run keys are unique',duplicate);
await db.exec('RESET ROLE');
const signerColumn=await db.query(`SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='software_releases' AND column_name='signer_thumbprint'`);
check('software releases allow unsigned packages with optional signer metadata',signerColumn.rows[0]?.is_nullable==='YES');
for (const table of ['software_releases','software_update_permissions','software_update_events']) {
 const r=await db.query(`SELECT has_table_privilege('authenticated','public.${table}','SELECT,INSERT,UPDATE,DELETE') AS allowed`);
 check(`ordinary clients have no direct access to ${table}`,r.rows[0].allowed===false);
 const role=await db.query(`SELECT has_table_privilege('service_role','public.${table}','SELECT,INSERT,UPDATE,DELETE') AS allowed`);
 check(`service role can administer ${table}`,role.rows[0].allowed===true);
}
await db.exec(`INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES ('44444444-4444-4444-4444-444444444444','pending@example.test','{"sheetmind_password_pending":true}');`);
let pending = await db.query(`SELECT registration_completed,email_confirmed_at FROM public.account_profiles WHERE user_id='44444444-4444-4444-4444-444444444444'`);
check('email-only signup stays hidden',pending.rows[0].registration_completed===false&&pending.rows[0].email_confirmed_at===null);
await db.exec(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='44444444-4444-4444-4444-444444444444'`);
pending = await db.query(`SELECT registration_completed FROM public.account_profiles WHERE user_id='44444444-4444-4444-4444-444444444444'`);
check('verified email awaiting password stays hidden',pending.rows[0].registration_completed===false);
await db.exec(`UPDATE auth.users SET raw_user_meta_data='{"sheetmind_password_pending":false}' WHERE id='44444444-4444-4444-4444-444444444444'`);
pending = await db.query(`SELECT registration_completed FROM public.account_profiles WHERE user_id='44444444-4444-4444-4444-444444444444'`);
check('completing password setup makes account visible',pending.rows[0].registration_completed===true);
await db.exec(`DELETE FROM auth.users WHERE id='44444444-4444-4444-4444-444444444444'`);
pending = await db.query(`SELECT count(*)::int AS n FROM public.account_profiles WHERE user_id='44444444-4444-4444-4444-444444444444'`);
check('deleting Auth user cascades to account profile',pending.rows[0].n===0);

await db.exec(`INSERT INTO auth.users(id,email) VALUES ('11111111-1111-1111-1111-111111111111','user@example.test'),('22222222-2222-2222-2222-222222222222','admin@example.test'),('33333333-3333-3333-3333-333333333333','other@example.test') ON CONFLICT(id) DO NOTHING; UPDATE public.account_profiles SET is_admin=true WHERE user_id='22222222-2222-2222-2222-222222222222';`);
const rolloutFn = 'public.admin_set_software_release_rollout(uuid,uuid,integer,integer)'
check('service role can call release rollout RPC',(await db.query(`SELECT has_function_privilege('service_role','${rolloutFn}','EXECUTE') AS allowed`)).rows[0].allowed===true)
check('authenticated users cannot call release rollout RPC',(await db.query(`SELECT has_function_privilege('authenticated','${rolloutFn}','EXECUTE') AS allowed`)).rows[0].allowed===false)
await db.exec(`INSERT INTO public.software_releases(id,version,version_code,channel,platform,title,notes,status,storage_path,sha256,size_bytes,signer_thumbprint,source_commit,min_version,mandatory,rollout_percent) VALUES ('55555555-5555-4555-8555-555555555555','0.2.1',2,'stable','all','SheetMind 0.2.1','Release fixture','published','packages/0.2.1/test.msi','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',10,null,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','0.0.0',false,100)`)
await db.exec(`SET ROLE service_role`)
let rolloutResult=(await db.query(`SELECT public.admin_set_software_release_rollout('22222222-2222-2222-2222-222222222222','55555555-5555-4555-8555-555555555555',100,10) AS result`)).rows[0].result
check('admin rollout RPC lowers published release atomically',rolloutResult.ok===true&&rolloutResult.changed===true&&rolloutResult.release.rollout_percent===10)
let rolloutState=(await db.query(`SELECT rollout_percent,sha256,source_commit,mandatory FROM public.software_releases WHERE id='55555555-5555-4555-8555-555555555555'`)).rows[0]
check('rollout RPC preserves package identity and mandatory state',rolloutState.rollout_percent===10&&rolloutState.sha256==='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'&&rolloutState.source_commit==='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'&&rolloutState.mandatory===false)
let rolloutAudit=(await db.query(`SELECT old_values->>'rollout_percent' AS old_percent,new_values->>'rollout_percent' AS new_percent,new_values->>'sha256' AS sha256 FROM public.account_audit WHERE action='release_rollout_update'`)).rows
check('rollout RPC audit captures old and new coverage with package identity',rolloutAudit.length===1&&rolloutAudit[0].old_percent==='100'&&rolloutAudit[0].new_percent==='10'&&rolloutAudit[0].sha256==='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
rolloutResult=(await db.query(`SELECT public.admin_set_software_release_rollout('22222222-2222-2222-2222-222222222222','55555555-5555-4555-8555-555555555555',10,10) AS result`)).rows[0].result
check('same-value rollout retry is idempotent',rolloutResult.ok===true&&rolloutResult.changed===false)
rolloutResult=(await db.query(`SELECT public.admin_set_software_release_rollout('22222222-2222-2222-2222-222222222222','55555555-5555-4555-8555-555555555555',100,25) AS result`)).rows[0].result
check('stale rollout update is rejected',rolloutResult.ok===false&&rolloutResult.error==='rollout_conflict')
let rolloutAuditCount=(await db.query(`SELECT count(*)::int AS n FROM public.account_audit WHERE action='release_rollout_update'`)).rows[0].n
check('idempotent retry and stale update do not duplicate audit',rolloutAuditCount===1)
await db.exec(`RESET ROLE`)
for (const table of ['account_sessions']) {
 const r=await db.query(`SELECT has_table_privilege('authenticated','public.${table}','SELECT,INSERT,UPDATE,DELETE') AS allowed`);
 check(`ordinary clients have no direct access to ${table}`,r.rows[0].allowed===false);
 const role=await db.query(`SELECT has_table_privilege('service_role','public.${table}','SELECT,INSERT,UPDATE,DELETE') AS allowed`);
 check(`service role can administer ${table}`,role.rows[0].allowed===true);
}
await db.exec(`SET request.jwt.claim.role='service_role'; SELECT public.claim_account_session('11111111-1111-1111-1111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');`);
let session=await db.query(`SELECT public.is_current_account_session('11111111-1111-1111-1111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') AS current`);
check('claimed account session is current',session.rows[0].current===true);
await db.exec(`SELECT public.claim_account_session('11111111-1111-1111-1111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');`);
session=await db.query(`SELECT public.is_current_account_session('11111111-1111-1111-1111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') AS old_current, public.is_current_account_session('11111111-1111-1111-1111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') AS new_current`);
check('new login replaces the old account session',session.rows[0].old_current===false&&session.rows[0].new_current===true);
await db.exec(`RESET request.jwt.claim.role;`);
let r=await db.query(`SELECT count(*)::int AS n FROM public.account_profiles`); check('auth trigger creates default profile for every account',r.rows[0].n===3,JSON.stringify(r.rows[0]));
await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub='11111111-1111-1111-1111-111111111111'; SET request.jwt.claim.role='authenticated';`);
r=await db.query(`SELECT email FROM public.account_profiles ORDER BY email`); check('RLS exposes only the signed-in user profile',r.rows.length===1&&r.rows[0].email==='user@example.test',JSON.stringify(r.rows));
r=await db.query(`SELECT count(*)::int AS n FROM public.account_audit`); check('non-admin sees no audit rows through RLS',r.rows[0].n===0,JSON.stringify(r.rows[0]));
let denied=await db.query(`SELECT has_function_privilege('authenticated','public.admin_update_entitlement(uuid,uuid,text,timestamptz)','EXECUTE') AS allowed`); check('authenticated role cannot call privileged admin RPC',denied.rows[0].allowed===false,JSON.stringify(denied.rows[0]));
await db.exec(`RESET ROLE; SET ROLE service_role; SET request.jwt.claim.role='service_role';`);
r=await db.query(`SELECT * FROM public.account_entitlement('11111111-1111-1111-1111-111111111111')`);check('new ordinary user waits for a saved administrator deadline',r.rows[0].active===false&&r.rows[0].reason==='pending_approval');
r=await db.query(`SELECT * FROM public.account_entitlement('22222222-2222-2222-2222-222222222222')`);check('administrator retains access without an ordinary-user deadline',r.rows[0].active===true&&r.rows[0].is_admin===true);
await db.query(`SELECT public.admin_update_entitlement('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','activate',null)`);
r=await db.query(`SELECT * FROM public.account_entitlement('11111111-1111-1111-1111-111111111111')`);check('restoring an undated account does not grant access',r.rows[0].active===false&&r.rows[0].reason==='pending_approval');
let pastBlocked=false;try{await db.query(`SELECT public.admin_update_entitlement('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','set_expiry',now()-interval '1 second')`)}catch(e){pastBlocked=String(e.message).includes('invalid_expiry')}check('administrator must save a future deadline',pastBlocked);
await db.query(`SELECT public.admin_update_entitlement('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','set_expiry',now()+interval '1 day')`);
r=await db.query(`SELECT expires_at,active,reason FROM public.account_entitlement('11111111-1111-1111-1111-111111111111')`); check('admin RPC changes target expiry and entitlement is active before deadline',r.rows.length===1&&r.rows[0].active===true,JSON.stringify(r.rows));
r=await db.query(`SELECT count(*)::int AS n FROM public.account_audit WHERE action<>'release_rollout_update'`); check('admin operation writes audit row',r.rows[0].n===2,JSON.stringify(r.rows[0]));
await db.exec(`RESET ROLE; SET ROLE authenticated; SET request.jwt.claim.sub='11111111-1111-1111-1111-111111111111'; SET request.jwt.claim.role='authenticated';`);
r=await db.query(`SELECT count(*)::int AS n FROM public.account_audit`); check('ordinary users cannot read populated audit history',r.rows[0].n===0);
r=await db.query(`SELECT has_table_privilege('authenticated','public.account_profiles','UPDATE') AS allowed`); check('ordinary users cannot alter profile privileges or account state',r.rows[0].allowed===false);
r=await db.query(`SELECT has_function_privilege('authenticated','public.account_entitlement(uuid)','EXECUTE') AS allowed`); check('ordinary users cannot query arbitrary entitlements through RPC',r.rows[0].allowed===false);
await db.exec(`RESET ROLE; SET ROLE authenticated; SET request.jwt.claim.sub='22222222-2222-2222-2222-222222222222'; SET request.jwt.claim.role='authenticated';`); r=await db.query(`SELECT count(*)::int AS n FROM public.account_audit WHERE action<>'release_rollout_update'`); check('admin can read audit history through RLS',r.rows[0].n===2,JSON.stringify(r.rows[0])); await db.exec(`RESET ROLE; SET ROLE service_role; SET request.jwt.claim.role='service_role';`);
let selfBlocked=false; try{await db.query(`SELECT public.admin_update_entitlement('22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-222222222222','suspend',null)`)}catch(e){selfBlocked=String(e.message).includes('self_protection')} check('database prevents the sole admin from suspending itself',selfBlocked);
await db.exec(`RESET ROLE; UPDATE public.account_profiles SET expires_at=now()-interval '1 second' WHERE user_id='11111111-1111-1111-1111-111111111111'; SET ROLE service_role;`);
r=await db.query(`SELECT active,reason FROM public.account_entitlement('11111111-1111-1111-1111-111111111111')`); check('deadline reached is reported as expired',r.rows.length===1&&r.rows[0].active===false&&r.rows[0].reason==='expired',JSON.stringify(r.rows));
await db.query(`SELECT public.admin_update_entitlement('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','suspend',null)`);
r=await db.query(`SELECT active,reason FROM public.account_entitlement('11111111-1111-1111-1111-111111111111')`); check('suspension takes precedence over expiry',r.rows.length===1&&r.rows[0].active===false&&r.rows[0].reason==='suspended',JSON.stringify(r.rows));
await db.query(`SELECT public.admin_update_entitlement('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','activate',null)`);
r=await db.query(`SELECT active,reason FROM public.account_entitlement('11111111-1111-1111-1111-111111111111')`); check('admin can restore a suspended account',r.rows.length===1&&r.rows[0].active===false&&r.rows[0].reason==='expired',JSON.stringify(r.rows));
await db.query(`SELECT public.admin_update_entitlement('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','set_expiry',null)`);
r=await db.query(`SELECT active,reason,expires_at FROM public.account_entitlement('11111111-1111-1111-1111-111111111111')`); check('clearing expiry revokes access until administrator grants a deadline',r.rows.length===1&&r.rows[0].active===false&&r.rows[0].reason==='pending_approval'&&r.rows[0].expires_at===null,JSON.stringify(r.rows));
await db.exec(`RESET ROLE`);
await db.exec(`UPDATE auth.users SET email='updated@example.test' WHERE id='11111111-1111-1111-1111-111111111111'`);
r=await db.query(`SELECT email FROM public.account_profiles WHERE user_id='11111111-1111-1111-1111-111111111111'`); check('Auth email updates synchronize the account profile',r.rows[0].email==='updated@example.test');
let secondAdminBlocked=false;
try{await db.exec(`UPDATE public.account_profiles SET is_admin=true WHERE user_id='33333333-3333-3333-3333-333333333333'`)}catch(error){secondAdminBlocked=String(error.message).includes('account_profiles_single_admin')}
check('database enforces the single-administrator rule',secondAdminBlocked);
report.ok=report.checks.every(x=>x.ok);
await writeFile(path.join(output,'supabase-pglite-checks.json'),JSON.stringify(report,null,2),'utf8');
console.log(JSON.stringify(report,null,2));
await db.close();
if(!report.ok)process.exitCode=1;
