import { createAccountStatusHandler } from '../supabase/functions/account-status/handler.ts'
import { createAdminUsersHandler } from '../supabase/functions/admin-users/handler.ts'
import type { Dependencies } from '../supabase/functions/_shared/dependencies.ts'

const USER = '11111111-1111-1111-1111-111111111111'
const TARGET = '22222222-2222-2222-2222-222222222222'
const SESSION = '77777777-7777-4777-8777-777777777777'
const NOW = Date.parse('2030-01-01T00:00:00Z')
const keyPair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
const privateDer = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey))
const privatePem = '-----BEGIN PRIVATE KEY-----\n' + btoa(String.fromCharCode(...privateDer)) + '\n-----END PRIVATE KEY-----'
function assert(ok: unknown, message = 'assertion failed'): asserts ok { if (!ok) throw new Error(message) }
function response(body: unknown, status = 200, headers: HeadersInit = {}) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }) }
function decode(value: string) { return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0)) }
function fixture(options: { admin?: boolean, confirmed?: boolean, expired?: boolean, suspended?: boolean, authError?: boolean, rpcError?: string, missing?: boolean, noKey?: boolean, total?: number, pending?: boolean, targetAdmin?: boolean, targetMissing?: boolean, deleteError?: boolean, incomplete?: boolean, unconfirmedTarget?: boolean, resetError?: boolean, auditError?: boolean, sessionMismatch?: boolean, sessionRpcError?: boolean, currentSessionId?: string } = {}) {
  const calls: { path: string, body: Record<string, unknown>, headers: Headers }[] = []
  let currentSessionId = options.currentSessionId ?? SESSION
  const env: Record<string, string> = { SUPABASE_URL: 'https://fixture.supabase.test', SUPABASE_ANON_KEY: 'fixture-anon', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service', ENTITLEMENT_PRIVATE_KEY: options.noKey ? '' : privatePem }
  const deps: Dependencies = {
    env: name => env[name], now: () => NOW,
    fetcher: (async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url)
      const body = ['POST','DELETE','PUT','PATCH'].includes(request.method) && init?.body ? await request.json() : {}
      calls.push({ path: url.pathname + url.search, body, headers: request.headers })
      if (url.pathname === '/auth/v1/user') return options.authError ? response({ message: 'invalid token' }, 401) : response({ id: USER, email: 'admin@example.test', email_confirmed_at: options.confirmed === false ? null : '2029-01-01T00:00:00Z', aud: 'authenticated' })
      if (url.pathname.endsWith('/rpc/account_entitlement')) {
        if (options.rpcError) return response({ message: options.rpcError }, 500)
        return response(options.missing ? [] : [{ active: !options.suspended, expires_at: options.expired ? '2029-12-31T23:59:59Z' : options.pending || options.admin ? null : '2030-02-01T00:00:00Z', is_admin: Boolean(options.admin), reason: options.suspended ? 'suspended' : options.expired ? 'expired' : 'active' }])
      }
      if (url.pathname.endsWith('/rpc/claim_account_session')) {
        if (options.sessionRpcError) return response({ message: 'session store unavailable' }, 500)
        currentSessionId = String(body.p_session)
        return response(true)
      }
      if (url.pathname.endsWith('/rpc/is_current_account_session')) {
        if (options.sessionRpcError) return response({ message: 'session store unavailable' }, 500)
        return response(!options.sessionMismatch && body.p_session === currentSessionId)
      }
      if (url.pathname.endsWith('/rpc/admin_update_entitlement')) return options.rpcError ? response({ message: options.rpcError }, 400) : response(null)
      if (url.pathname.endsWith('/account_profiles') && url.searchParams.get('select') === 'is_admin') return response(url.searchParams.get('user_id') === 'eq.' + TARGET ? options.targetMissing ? null : { is_admin: Boolean(options.targetAdmin) } : { is_admin: Boolean(options.admin) })
      if (url.pathname.endsWith('/account_profiles') && url.searchParams.get('select')?.includes('registration_completed')) {
        assert(url.searchParams.get('user_id') === 'eq.' + TARGET)
        return response(options.targetMissing ? null : {
          email: 'target@example.test', is_admin: Boolean(options.targetAdmin),
          registration_completed: !options.incomplete, email_confirmed_at: options.unconfirmedTarget ? null : '2029-01-01T00:00:00Z',
        })
      }
      if (url.pathname.endsWith('/account_audit')) return options.auditError ? response({ message: 'unavailable' }, 503) : response({ id: 42 })
      if (url.pathname === '/auth/v1/admin/users/' + TARGET && request.method === 'PUT') {
        return options.resetError ? response({ message: 'sensitive upstream detail' }, 422) : response({ id: TARGET })
      }
      if (url.pathname === '/auth/v1/admin/users/' + TARGET) { if (request.method === 'GET') return response({id:TARGET,email:'target@example.test'}); if (request.method === 'DELETE') return options.deleteError ? response({message:'delete failed'},500) : response({}) }
      if (url.pathname.endsWith('/account_profiles')) return response([{ user_id: TARGET, email: 'target@example.test', active: true, expires_at: null, created_at: '2029-01-01T00:00:00Z' }], 200, { 'content-range': `0-0/${options.total ?? 1}` })
      throw new Error('unexpected request ' + url.pathname)
    }) as typeof fetch,
  }
  return { deps, calls }
}
function request(body: unknown = {}, auth = true, method = 'POST') { return new Request('https://fixture.supabase.test/functions/v1/test', { method, headers: auth ? { Authorization: 'Bearer fixture-user-token', 'Content-Type': 'application/json' } : {}, body: method === 'POST' ? JSON.stringify(body) : undefined }) }

Deno.test('account status signs a 72-hour RS256 credential bound to the confirmed caller', async () => {
  const { deps, calls } = fixture(), result = await createAccountStatusHandler(deps)(request({ claim_session: true })), body = await result.json()
  assert(result.status === 200)
  const parts = body.offline_token.split('.'), claims = JSON.parse(new TextDecoder().decode(decode(parts[1])))
  assert(claims.sub === USER && claims.active === true && claims.exp - claims.iat === 72 * 3600)
  assert(claims.iss === 'sheetmind' && claims.aud === 'sheetmind-plugin')
  assert(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keyPair.publicKey, decode(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1])))
  assert(calls[1].body.p_user === USER)
  assert(body.session_id && calls[2].path.endsWith('/rpc/claim_account_session') && calls[2].body.p_user === USER && calls[2].body.p_session === body.session_id)
})

Deno.test('legacy callers retain account status during staged rollout', async () => {
  const { deps, calls } = fixture()
  const result = await createAccountStatusHandler(deps)(request())
  const body = await result.json()
  const claims = JSON.parse(new TextDecoder().decode(decode(body.offline_token.split('.')[1])))
  assert(result.status === 200 && body.active === true && body.reason === 'active' && body.session_id === null && claims.active === true)
  assert(!calls.some(call => call.path.endsWith('/rpc/is_current_account_session') || call.path.endsWith('/rpc/claim_account_session')))
})
Deno.test('account status accepts only the current session during refresh', async () => {
  const { deps, calls } = fixture({ currentSessionId: SESSION })
  const result = await createAccountStatusHandler(deps)(request({ session_id: SESSION }))
  const body = await result.json()
  assert(result.status === 200 && body.active === true && body.session_id === SESSION)
  assert(calls[2].path.endsWith('/rpc/is_current_account_session') && calls[2].body.p_user === USER && calls[2].body.p_session === SESSION)
})
Deno.test('account status marks a replaced session inactive and signs the inactive grant', async () => {
  const { deps } = fixture({ sessionMismatch: true })
  const result = await createAccountStatusHandler(deps)(request({ session_id: SESSION }))
  const body = await result.json()
  const claims = JSON.parse(new TextDecoder().decode(decode(body.offline_token.split('.')[1])))
  assert(result.status === 200 && body.active === false && body.reason === 'session_replaced' && body.session_id === null && claims.active === false)
})
Deno.test('account status fails closed when session storage is unavailable', async () => {
  const { deps } = fixture({ sessionRpcError: true })
  const result = await createAccountStatusHandler(deps)(request({ claim_session: true }))
  assert(result.status === 503 && (await result.json()).error === 'account_session_failed')
})
for (const [name, options, status, error] of [
  ['invalid user token', { authError: true }, 401, 'not_authenticated'],
  ['unconfirmed email', { confirmed: false }, 403, 'email_not_confirmed'],
  ['missing signing key', { noKey: true }, 503, 'entitlement_signing_not_configured'],
  ['database outage', { rpcError: 'database offline' }, 503, 'account_lookup_failed'],
  ['missing profile', { missing: true }, 404, 'account_not_found'],
] as const) Deno.test('account status rejects ' + name, async () => {
  const { deps } = fixture(options), result = await createAccountStatusHandler(deps)(request())
  assert(result.status === status && (await result.json()).error === error)
})
for (const [name, options, reason] of [
  ['unapproved account even with a legacy active flag', { pending: true }, 'pending_approval'], ['expiry', { expired: true }, 'expired'], ['suspension', { suspended: true }, 'suspended'], ['suspension before expiry', { suspended: true, expired: true }, 'suspended'],
] as const) Deno.test('account status signs inactive state for ' + name, async () => {
  const { deps } = fixture(options), body = await (await createAccountStatusHandler(deps)(request())).json()
  const claims = JSON.parse(new TextDecoder().decode(decode(body.offline_token.split('.')[1])))
  assert(body.active === false && body.reason === reason && claims.active === false)
})
for (const [name, factory] of [['account', createAccountStatusHandler], ['admin', createAdminUsersHandler]] as const) {
  Deno.test(name + ' requires bearer authentication before database access', async () => {
    const { deps, calls } = fixture(), result = await factory(deps)(request({}, false))
    assert(result.status === 401 && calls.length === 0)
  })
  Deno.test(name + ' allows CORS preflight and rejects other methods', async () => {
    const { deps, calls } = fixture(), handler = factory(deps)
    assert((await handler(request({}, false, 'OPTIONS'))).status === 200)
    assert((await handler(request({}, false, 'GET'))).status === 405 && calls.length === 0)
  })
}
Deno.test('ordinary user cannot list or modify accounts', async () => {
  for (const action of ['list', 'suspend']) {
    const { deps, calls } = fixture(), result = await createAdminUsersHandler(deps)(request({ action, user_id: TARGET }))
    assert(result.status === 403 && (await result.json()).error === 'admin_required')
    assert(calls.length === 2)
  }
})
Deno.test('unconfirmed administrator is denied', async () => {
  const { deps, calls } = fixture({ admin: true, confirmed: false }), result = await createAdminUsersHandler(deps)(request({ action: 'list' }))
  assert(result.status === 403 && calls.length === 1)
})
Deno.test('administrator list exposes account data and pagination without tokens', async () => {
  const { deps } = fixture({ admin: true, total: 501 }), result = await createAdminUsersHandler(deps)(request({ action: 'list', offset: 0 })), body = await result.json()
  assert(result.status === 200 && body.users[0].id === TARGET && body.total === 501 && body.next_offset === 1)
  assert(!JSON.stringify(body).includes('fixture-service'))
})
for (const action of ['suspend', 'activate', 'set_expiry']) Deno.test('administrator can ' + action, async () => {
  const { deps, calls } = fixture({ admin: true }), expires = '2031-02-03T04:05:00Z'
  const result = await createAdminUsersHandler(deps)(request({ action, user_id: TARGET, expires_at: expires }))
  assert(result.status === 200 && (await result.json()).ok === true)
  const payload = calls.at(-1)!.body
  assert(payload.p_actor === USER && payload.p_target === TARGET && payload.p_action === action)
  assert(payload.p_expires_at === (action === 'set_expiry' ? new Date(expires).toISOString() : null))
})
Deno.test('administrator can clear an expiry', async () => {
  const { deps, calls } = fixture({ admin: true }), result = await createAdminUsersHandler(deps)(request({ action: 'set_expiry', user_id: TARGET, expires_at: null }))
  assert(result.status === 200 && calls.at(-1)!.body.p_expires_at === null)
})
for (const [payload, expected] of [
  [{ action: 'promote', user_id: TARGET }, 'invalid_request'],
  [{ action: 'suspend', user_id: 'invalid' }, 'invalid_request'],
  [{ action: 'delete', user_id: 'invalid' }, 'invalid_request'],
  [{ action: 'list', offset: -1 }, 'invalid_request'],
  [{ action: 'set_expiry', user_id: TARGET, expires_at: '2020-01-01T00:00:00Z' }, 'invalid_expiry'],
  [{ action: 'set_expiry', user_id: TARGET, expires_at: 123 }, 'invalid_expiry'],
] as const) Deno.test('administrator rejects invalid payload ' + JSON.stringify(payload), async () => {
  const { deps, calls } = fixture({ admin: true }), result = await createAdminUsersHandler(deps)(request(payload))
  assert(result.status === 400 && (await result.json()).error === expected && calls.length === 2)
})
for (const [error, status] of [['self_protection', 400], ['account_not_found', 404], ['admin_required', 403], ['invalid_expiry', 400], ['database unavailable', 503]] as const) Deno.test('administrator handles RPC error ' + error, async () => {
  const { deps } = fixture({ admin: true, rpcError: error }), result = await createAdminUsersHandler(deps)(request({ action: 'suspend', user_id: TARGET }))
  assert(result.status === status)
})

Deno.test('account listing filters verification and completed registration before pagination', async () => {
  const {deps,calls} = fixture({admin:true})
  const result = await createAdminUsersHandler(deps)(request({action:'list'}))
  assert(result.status===200)
  const url = new URL('https://fixture.supabase.test'+calls.at(-1)!.path)
  assert(url.searchParams.get('email_confirmed_at')==='not.is.null')
  assert(url.searchParams.get('registration_completed')==='eq.true')
})
Deno.test('administrator deletes through the server-side Auth Admin API', async () => {
  const {deps,calls}=fixture({admin:true})
  const result=await createAdminUsersHandler(deps)(request({action:'delete',user_id:TARGET}))
  assert(result.status===200 && (await result.json()).ok===true)
  assert(calls.at(-1)!.path==='/auth/v1/admin/users/'+TARGET)
  assert(calls.at(-1)!.headers.get('authorization')==='Bearer fixture-service')
})
for (const [name,options,id,status,error] of [
  ['self',{admin:true},USER,400,'account_protected'],
  ['administrator',{admin:true,targetAdmin:true},TARGET,400,'account_protected'],
  ['missing account',{admin:true,targetMissing:true},TARGET,404,'account_not_found'],
  ['deletion failure',{admin:true,deleteError:true},TARGET,503,'account_delete_failed'],
  ['ordinary user',{admin:false},TARGET,403,'admin_required'],
] as const) Deno.test('account deletion handles '+name,async()=>{
  const {deps,calls}=fixture(options)
  const result=await createAdminUsersHandler(deps)(request({action:'delete',user_id:id}))
  assert(result.status===status && (await result.json()).error===error)
  if (name!=='deletion failure') assert(!calls.some(call=>call.path.includes('/auth/v1/admin/users/')))
})

const passwordReset = { action: 'reset_password', user_id: TARGET, email: 'target@example.test', password: 'New fixture password!' }
Deno.test('administrator sets only the password and audits the outcome without secrets', async () => {
  const { deps, calls } = fixture({ admin: true })
  const result = await createAdminUsersHandler(deps)(request({ ...passwordReset, is_admin: true, active: true, email_confirm: true }))
  assert(result.status === 200 && await result.text() === '{"ok":true}')
  const write = calls.find(call => call.path === '/auth/v1/admin/users/' + TARGET)
  assert(write?.headers.get('authorization') === 'Bearer fixture-service')
  assert(JSON.stringify(write.body) === JSON.stringify({ password: passwordReset.password }))
  const audit = calls.filter(call => call.path.startsWith('/rest/v1/account_audit'))
  assert(audit.length === 2 && audit[0].body.actor_id === USER && audit[0].body.target_user_id === TARGET)
  assert(audit[0].body.action === 'reset_password' && audit[1].path.includes('id=eq.42'))
  assert(JSON.stringify(audit[1].body) === '{"new_values":{"status":"completed"}}')
  assert(!JSON.stringify(audit).includes(passwordReset.password))
})
for (const [name, options, fields, status, error] of [
  ['ordinary caller', { admin: false }, {}, 403, 'admin_required'],
  ['unverified caller', { confirmed: false }, {}, 403, 'email_not_confirmed'],
  ['self', {}, { user_id: USER }, 400, 'account_protected'],
  ['other administrator', { targetAdmin: true }, {}, 400, 'account_protected'],
  ['incomplete signup', { incomplete: true }, {}, 409, 'account_changed'],
  ['unconfirmed target', { unconfirmedTarget: true }, {}, 409, 'account_changed'],
  ['stale email', {}, { email: 'old@example.test' }, 409, 'account_changed'],
  ['missing target', { targetMissing: true }, {}, 404, 'account_not_found'],
  ['short password', {}, { password: '1234567' }, 400, 'invalid_password'],
  ['blank password', {}, { password: '        ' }, 400, 'invalid_password'],
  ['oversized multibyte password', {}, { password: '字'.repeat(25) }, 400, 'invalid_password'],
  ['non-string password', {}, { password: {} }, 400, 'invalid_password'],
  ['unavailable audit', { auditError: true }, {}, 503, 'password_reset_failed'],
  ['Auth failure', { resetError: true }, {}, 503, 'password_reset_failed'],
] as const) Deno.test('password reset rejects ' + name, async () => {
  const { deps, calls } = fixture(Object.assign({ admin: true }, options))
  const result = await createAdminUsersHandler(deps)(request({ ...passwordReset, ...fields }))
  assert(result.status === status && await result.text() === JSON.stringify({ error }))
  if (name === 'Auth failure') assert(JSON.stringify(calls.at(-1)!.body) === '{"new_values":{"status":"failed"}}')
  else assert(!calls.some(call => call.path.startsWith('/auth/v1/admin/users/')))
})
