import { corsHeaders, json } from '../_shared/http.ts'
import { clients, type Dependencies } from '../_shared/dependencies.ts'

export function createAdminUsersHandler(deps: Dependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    const auth = request.headers.get('Authorization') || ''
    if (!/^Bearer\s+\S+$/i.test(auth)) return json({ error: 'not_authenticated' }, 401)
    try {
      const { caller, admin } = clients(deps, auth)
      const { data: { user }, error } = await caller.auth.getUser()
      if (error || !user) return json({ error: 'not_authenticated' }, 401)
      if (!user.email_confirmed_at) return json({ error: 'email_not_confirmed' }, 403)
      const { data: profile, error: adminError } = await admin.from('account_profiles').select('is_admin').eq('user_id', user.id).maybeSingle()
      if (adminError) return json({ error: 'account_lookup_failed' }, 503)
      if (!profile?.is_admin) return json({ error: 'admin_required' }, 403)
      let input: Record<string, unknown>
      try { input = await request.json() } catch { return json({ error: 'invalid_request' }, 400) }
      if (!input || typeof input !== 'object' || Array.isArray(input)) return json({ error: 'invalid_request' }, 400)
      const action = input.action
      if (action === 'list') {
        const offset = input.offset ?? 0
        if (!Number.isSafeInteger(offset) || Number(offset) < 0) return json({ error: 'invalid_request' }, 400)
        const start = Number(offset), limit = 500
        const { data: users, error: listError, count } = await admin.from('account_profiles').select('user_id,email,active,expires_at,is_admin,created_at', { count: 'exact' }).not('email_confirmed_at', 'is', null).eq('registration_completed', true).order('created_at', { ascending: false }).order('user_id').range(start, start + limit - 1)
        if (listError) return json({ error: 'account_lookup_failed' }, 503)
        const result = users || []
        const total = count ?? start + result.length
        return json({ users: result.map(item => ({ id: item.user_id, email: item.email, active: item.active, expires_at: item.expires_at, is_admin: Boolean(item.is_admin), created_at: item.created_at })), total, next_offset: start + result.length < total && result.length > 0 ? start + result.length : null })
      }
      if (typeof action !== 'string' || !['suspend', 'activate', 'set_expiry', 'delete', 'reset_password'].includes(action) ||
          typeof input.user_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.user_id)) return json({ error: 'invalid_request' }, 400)
      if (action === 'reset_password') {
        if (input.user_id.toLowerCase() === user.id.toLowerCase()) return json({ error: 'account_protected' }, 400)
        const password = input.password
        if (typeof password !== 'string' || !password.trim() || Array.from(password).length < 8 ||
            new TextEncoder().encode(password).length > 72) return json({ error: 'invalid_password' }, 400)
        if (typeof input.email !== 'string' || !input.email.trim()) return json({ error: 'invalid_request' }, 400)

        // Recheck eligibility on the server; a list row may be stale or fabricated.
        const { data: target, error: lookupError } = await admin.from('account_profiles')
          .select('email,is_admin,email_confirmed_at,registration_completed').eq('user_id', input.user_id).maybeSingle()
        if (lookupError) return json({ error: 'account_lookup_failed' }, 503)
        if (!target) return json({ error: 'account_not_found' }, 404)
        if (target.is_admin) return json({ error: 'account_protected' }, 400)
        if (!target.email_confirmed_at || !target.registration_completed || target.email !== input.email) {
          return json({ error: 'account_changed' }, 409)
        }

        // Record the attempt first. Never pass input, password or Auth errors to the audit log.
        const { data: audit, error: auditError } = await admin.from('account_audit').insert({
          actor_id: user.id, target_user_id: input.user_id, action: 'reset_password', new_values: { status: 'requested' },
        }).select('id').single()
        if (auditError || !audit) return json({ error: 'password_reset_failed' }, 503)
        const { error: resetError } = await admin.auth.admin.updateUserById(input.user_id, { password })
        // An audit write failure after Auth succeeds must not prompt another password reset.
        try {
          const { error: recordError } = await admin.from('account_audit')
            .update({ new_values: { status: resetError ? 'failed' : 'completed' } }).eq('id', audit.id)
          if (recordError) console.error('password_reset_audit_incomplete', audit.id)
        } catch { console.error('password_reset_audit_incomplete', audit.id) }
        if (resetError) {
          if (resetError.code === 'weak_password' || resetError.code === 'same_password') return json({ error: resetError.code }, 400)
          return json({ error: 'password_reset_failed' }, 503)
        }
        return json({ ok: true })
      }
      if (action === 'delete') {
        const { data: target, error: targetError } = await admin.from('account_profiles').select('is_admin').eq('user_id', input.user_id).maybeSingle()
        if (targetError) return json({ error: 'account_lookup_failed' }, 503)
        if (!target) return json({ error: 'account_not_found' }, 404)
        if (input.user_id === user.id || target.is_admin) return json({ error: 'account_protected' }, 400)
        const { error: deleteError } = await admin.auth.admin.deleteUser(input.user_id)
        if (deleteError) return json({ error: 'account_delete_failed' }, 503)
        return json({ ok: true })
      }
      if (action === 'set_expiry' && input.expires_at !== null && (typeof input.expires_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(input.expires_at) || Number.isNaN(new Date(input.expires_at).getTime()) || new Date(input.expires_at as string).getTime() <= (deps.now?.() ?? Date.now()))) return json({ error: 'invalid_expiry' }, 400)
      const expiresAt = action === 'set_expiry' && typeof input.expires_at === 'string' ? new Date(input.expires_at).toISOString() : null
      const { error: updateError } = await admin.rpc('admin_update_entitlement', { p_actor: user.id, p_target: input.user_id, p_action: action, p_expires_at: expiresAt })
      if (updateError) {
        if (updateError.message.includes('account_not_found')) return json({ error: 'account_not_found' }, 404)
        if (updateError.message.includes('invalid_expiry')) return json({ error: 'invalid_expiry' }, 400)
        if (updateError.message.includes('self_protection')) return json({ error: 'self_protection' }, 400)
        if (updateError.message.includes('admin_required')) return json({ error: 'admin_required' }, 403)
        return json({ error: 'account_update_failed' }, 503)
      }
      return json({ ok: true })
    } catch {
      return json({ error: 'internal_error' }, 500)
    }
  }
}
