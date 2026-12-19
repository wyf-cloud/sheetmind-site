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
      const active = Boolean(row.active) && (isAdmin || (expiresAt !== null && expiresAt > now))
      const reason = row.reason === 'suspended' ? 'suspended' : !isAdmin && expiresAt === null ? 'pending_approval' : !isAdmin && expiresAt !== null && expiresAt <= now ? 'expired' : active ? 'active' : row.reason
      const payload = { sub: user.id, iss: 'sheetmind', aud: 'sheetmind-plugin', iat: now, nbf: now, exp: now + 259200, entitlement_until: expiresAt, is_admin: isAdmin, active }
      const head = base64url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })))
      const body = base64url(encoder.encode(JSON.stringify(payload)))
      const signingInput = `${head}.${body}`
      const key = await crypto.subtle.importKey('pkcs8', pemBytes(signingKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
      const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(signingInput)))
      return json({ user_id: user.id, active, reason, expires_at: row.expires_at, is_admin: Boolean(row.is_admin), server_time: new Date(now * 1000).toISOString(), offline_token: `${signingInput}.${base64url(signature)}`, offline_expires_at: new Date((now + 259200) * 1000).toISOString() })
    } catch {
      return json({ error: 'internal_error' }, 500)
    }
  }
}
