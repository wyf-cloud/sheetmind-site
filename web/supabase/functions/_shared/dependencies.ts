import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

export interface Dependencies {
  env: (name: string) => string | undefined
  fetcher?: typeof fetch
  now?: () => number
}

export function clients(deps: Dependencies, authorization: string) {
  const url = deps.env('SUPABASE_URL')
  const anon = deps.env('SUPABASE_ANON_KEY')
  const service = deps.env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !service) throw new Error('service_configuration_missing')
  const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  return {
    caller: createClient(url, anon, { auth, global: { headers: { Authorization: authorization }, fetch: deps.fetcher } }),
    admin: createClient(url, service, { auth, global: { fetch: deps.fetcher } }),
  }
}
