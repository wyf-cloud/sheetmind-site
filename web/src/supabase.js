import { createClient } from '@supabase/supabase-js'
const url = import.meta.env.VITE_SUPABASE_URL || ''
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || ''
export const configured = Boolean(url.startsWith('https://') && key && !url.includes('YOUR_PROJECT') && !key.includes('YOUR_SUPABASE'))
// An email recovery link must not replace the signed-in account in this or other tabs.
export const recoveryLink = new URLSearchParams(location.hash.slice(1)).get('type') === 'recovery'
export const supabase = configured ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: !recoveryLink } }) : null
export const functionUrl = (name) => `${url}/functions/v1/${name}`

// Use an in-memory client for both OTP and link flows. Never fall back to the regular session.
export function createRecoveryAuth(fromLink = false) {
  return createClient(url, key, { auth: {
    storageKey: 'sheetmind-recovery', persistSession: false, autoRefreshToken: false, detectSessionInUrl: fromLink,
  } }).auth
}
