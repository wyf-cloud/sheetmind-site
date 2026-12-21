import { clients, type Dependencies } from '../_shared/dependencies.ts'
import { corsHeaders, json } from '../_shared/http.ts'
import { workflowIdentity } from './identity.ts'
import { readUsage } from './usage.ts'

const fields = 'checked_at,source,profiles_ok,sessions_ok,releases_ok,stable_version,duration_ms,ok'
export function createHealthHandler(deps: Dependencies, verify = workflowIdentity) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    const auth = req.headers.get('authorization') || ''
    const bearer = /^Bearer (\S+)$/i.exec(auth)
    if (!bearer) return json({ error: 'not_authenticated' }, 401)
    const body = await req.json().catch(() => null)
    if (!['probe', 'history', 'check', 'usage'].includes(body?.action)) return json({ error: 'invalid_request' }, 400)
    const ci = body.action === 'probe'
    let source = 'manual', run_key: string | null = null
    try {
      const { caller, admin } = clients(deps, auth)
      if (ci) {
        if (![1,2,3,4].includes(body.attempt)) return json({ error: 'invalid_attempt' }, 400)
        const audience = `${deps.env('SUPABASE_URL')}/functions/v1/system-health`
        const identity = await verify(bearer[1], audience).catch(() => null)
        if (!identity) return json({ error: 'workflow_required' }, 403)
        source = identity.source
        run_key = `${identity.run}:${body.attempt}`
      } else {
        const { data: { user }, error } = await caller.auth.getUser()
        if (error || !user?.email_confirmed_at) return json({ error: 'not_authenticated' }, 401)
        const profile = await admin.from('account_profiles').select('is_admin,active,registration_completed')
          .eq('user_id', user.id).maybeSingle()
        if (profile.error) throw profile.error
        if (!profile.data?.is_admin || !profile.data.active || !profile.data.registration_completed)
          return json({ error: 'admin_required' }, 403)
      }
      const table = 'system_health_checks'
      if (body.action === 'usage') {
        try {
          return json({ usage: await readUsage(admin, deps, AbortSignal.timeout(12000)) })
        } catch {
          return json({ usage: { storage: null, egress: { configured: false, bytes: 0, cached_bytes: 0, uncached_bytes: 0, breakdown: [], error: 'usage_unavailable' } } })
        }
      }
      if (body.action === 'history') {
        const since = new Date((deps.now?.() ?? Date.now()) - 30 * 86400000).toISOString()
        const read = (manual: boolean) => {
          const q = admin.from(table).select(fields).gte('checked_at', since).order('checked_at', { ascending: false })
          return manual ? q.eq('source', 'manual').limit(100) : q.neq('source', 'manual').limit(1000)
        }
        const [jobs, manual] = await Promise.all([read(false), read(true)])
        if (jobs.error || manual.error) throw new Error('history')
        return json({ checks: [...jobs.data, ...manual.data].sort((a,b) => Date.parse(b.checked_at)-Date.parse(a.checked_at)) })
      }
      const start = performance.now()
      const signal = AbortSignal.timeout(8000)
      const [profiles, sessions, releases] = await Promise.all([
        admin.from('account_profiles').select('active', { head: true }).limit(1).abortSignal(signal),
        admin.from('account_sessions').select('updated_at', { head: true }).limit(1).abortSignal(signal),
        admin.from('software_releases').select('version').eq('status', 'published').eq('channel', 'stable')
          .order('version_code', { ascending: false }).limit(1).abortSignal(signal)
      ])
      const stable_version = releases.data?.[0]?.version ?? null
      const sample = { source, run_key, profiles_ok: !profiles.error, sessions_ok: !sessions.error,
        releases_ok: !releases.error && !!stable_version, stable_version,
        duration_ms: Math.round(performance.now() - start) }
      const result = await admin.from(table).insert(sample).select(fields).single()
      if (result.error?.code === '23505' && run_key) {
        const prior = await admin.from(table).select('ok').eq('run_key', run_key).single()
        if (prior.error) throw prior.error
        return json({ ok: prior.data.ok }, prior.data.ok ? 200 : 503)
      }
      if (result.error) throw result.error
      if (ci) return json({ ok: result.data.ok }, result.data.ok ? 200 : 503)
      return json({ check: result.data })
    } catch {
      return json({ error: 'health_unavailable' }, 503)
    }
  }
}
