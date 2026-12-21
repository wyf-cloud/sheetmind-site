import { corsHeaders, json } from '../_shared/http.ts'
import { clients, type Dependencies } from '../_shared/dependencies.ts'

const encoder = new TextEncoder()
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function pemBytes(pem: string) {
  return Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')), c => c.charCodeAt(0))
}

export function createAccountStatusHandler(deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    const auth = request.headers.get('Authorization') || ''
    if (!/^Bearer\s+\S+$/i.test(auth)) return json({ error: 'not_authenticated' }, 401)
    try {
      let input: Record<string, unknown>
      try {
        const parsed = await request.json()
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return json({ error: 'invalid_request' }, 400)
        input = parsed as Record<string, unknown>
      } catch {
        return json({ error: 'invalid_request' }, 400)
      }
      const claimSession = input.claim_session === true
      const requestedSessionId = typeof input.session_id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.session_id) ? input.session_id : null
      const { caller, admin } = clients(deps, auth)
      const { data: { user }, error: userError } = await caller.auth.getUser()
      if (userError || !user) return json({ error: 'not_authenticated' }, 401)
      if (!user.email_confirmed_at) return json({ error: 'email_not_confirmed' }, 403)
      const signingKey = deps.env('ENTITLEMENT_PRIVATE_KEY')
      if (!signingKey) return json({ error: 'entitlement_signing_not_configured' }, 503)
      const { data: rows, error } = await admin.rpc('account_entitlement', { p_user: user.id })
      if (error) return json({ error: 'account_lookup_failed' }, 503)
      if (!rows?.length) return json({ error: 'account_not_found' }, 404)
      const row = rows[0]
      const now = Math.floor((deps.now?.() ?? Date.now()) / 1000)
      const expiresAt = row.expires_at ? Math.floor(new Date(row.expires_at).getTime() / 1000) : null
      if (expiresAt !== null && !Number.isFinite(expiresAt)) throw new Error('invalid_account_expiry')
      const isAdmin = row.is_admin === true
      let active = Boolean(row.active) && (isAdmin || (expiresAt !== null && expiresAt > now))
      let reason = row.reason === 'suspended' ? 'suspended' : !isAdmin && expiresAt === null ? 'pending_approval' : !isAdmin && expiresAt !== null && expiresAt <= now ? 'expired' : active ? 'active' : row.reason
      let sessionId: string | null = null
      if (active && claimSession) {
        sessionId = crypto.randomUUID()
        const { data: claimed, error: claimError } = await admin.rpc('claim_account_session', { p_user: user.id, p_session: sessionId })
        if (claimError || claimed !== true) return json({ error: 'account_session_failed' }, 503)
      } else if (active && requestedSessionId) {
        const { data: current, error: sessionError } = await admin.rpc('is_current_account_session', { p_user: user.id, p_session: requestedSessionId })
        if (sessionError) return json({ error: 'account_session_failed' }, 503)
        if (current === true) sessionId = requestedSessionId
        else { active = false; reason = 'session_replaced' }
      }
      const payload = { sub: user.id, iss: 'sheetmind', aud: 'sheetmind-plugin', iat: now, nbf: now, exp: now + 259200, entitlement_until: expiresAt, is_admin: isAdmin, active }
      const head = base64url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))
      const body = base64url(encoder.encode(JSON.stringify(payload)))
      const signingInput = `${head}.${body}`
      const key = await crypto.subtle.importKey('pkcs8', pemBytes(signingKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
      const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(signingInput)))
      return json({ user_id: user.id, active, reason, session_id: sessionId, expires_at: row.expires_at, is_admin: Boolean(row.is_admin), server_time: new Date(now * 1000).toISOString(), offline_token: `${signingInput}.${base64url(signature)}`, offline_expires_at: new Date((now + 259200) * 1000).toISOString() })
    } catch {
      return json({ error: 'internal_error' }, 500)
    }
  }
}
