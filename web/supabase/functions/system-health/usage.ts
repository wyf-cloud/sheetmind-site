type Row = { bucket_id?: string | null, metadata?: { size?: number | string | null } | null }
const pageSize = 1000
const bytes = (value: unknown) => { const result = typeof value === 'number' ? value : Number(value); return Number.isFinite(result) && result >= 0 ? Math.round(result) : 0 }
export function summarizeStorage(rows: Row[]) {
  const buckets = new Map<string, { id: string, bytes: number, objects: number }>()
  let total = 0
  for (const row of rows) {
    const id = row.bucket_id || '未命名 Bucket'
    const size = bytes(row.metadata?.size)
    total += size
    const bucket = buckets.get(id) || { id, bytes: 0, objects: 0 }
    bucket.bytes += size; bucket.objects += 1; buckets.set(id, bucket)
  }
  return { bytes: total, objects: rows.length, buckets: [...buckets.values()].sort((a, b) => b.bytes - a.bytes) }
}

export function parseUsageMeter(payload: any) {
  const attributes = payload?.data?.attributes ?? payload?.attributes ?? payload?.data ?? payload ?? {}
  const summary = attributes.summary && typeof attributes.summary === 'object' ? attributes.summary : attributes
  const quantity = Number(summary.quantity ?? summary.value ?? attributes.quantity ?? attributes.value) || 0
  const variants = Array.isArray(summary.variants) ? summary.variants : []
  const rawBreakdown = Array.isArray(summary.breakdown)
    ? summary.breakdown
    : summary.breakdown && typeof summary.breakdown === 'object'
      ? Object.entries(summary.breakdown).map(([key, value]) => ({ key, quantity: value }))
      : Array.isArray(attributes.breakdown)
        ? attributes.breakdown
        : attributes.breakdown && typeof attributes.breakdown === 'object'
          ? Object.entries(attributes.breakdown).map(([key, value]) => ({ key, quantity: value }))
          : []
  const breakdown = rawBreakdown
    .map((item: any) => ({ name: String(item?.key ?? item?.name ?? item?.id ?? 'other'), bytes: Number(item?.quantity ?? item?.value ?? item?.bytes) || 0 }))
    .filter((item: any) => item.bytes > 0)
  const findVariant = (pattern: RegExp) => variants
    .filter((item: any) => pattern.test(String(item?.variant ?? item?.name ?? '').toLowerCase()))
    .reduce((sum: number, item: any) => sum + (Number(item?.quantity ?? item?.value ?? item?.bytes) || 0), 0)
  const findBreakdown = (pattern: RegExp) => breakdown
    .filter((item: any) => pattern.test(item.name.toLowerCase()))
    .reduce((sum: number, item: any) => sum + item.bytes, 0)
  const cached_bytes = findVariant(/(^|[^un])cache/) || findBreakdown(/(^|[^un])cache/)
  const uncached_bytes = findVariant(/^uncached$|origin/) || findBreakdown(/uncache|origin/)
  return { bytes: quantity, cached_bytes, uncached_bytes, breakdown, start_at: attributes.start_at ?? null, end_at: attributes.end_at ?? null }
}

export async function readUsage(admin: any, deps: { env: (name: string) => string | undefined, fetcher?: typeof fetch, now?: () => number }, signal: AbortSignal) {
  const result = await admin.rpc('system_storage_usage').abortSignal(signal)
  if (result.error) throw result.error
  const buckets = (result.data || []).map((row: any) => ({
    id: String(row.bucket_id || '未命名 Bucket'), bytes: bytes(row.bytes), objects: Number(row.objects) || 0,
  }))
  const storage = { bytes: buckets.reduce((sum: number, row: any) => sum + row.bytes, 0), objects: buckets.reduce((sum: number, row: any) => sum + row.objects, 0), buckets }
  const token = deps.env('SHEETMIND_MANAGEMENT_TOKEN')
  const org = deps.env('SHEETMIND_ORG_SLUG')
  const project = deps.env('SHEETMIND_PROJECT_REF') || deps.env('SUPABASE_URL')?.match(/^https:\/\/([^.]+)\./)?.[1]
  if (!token || !org || !project) return { storage, egress: { configured: false, bytes: 0, cached_bytes: 0, uncached_bytes: 0, breakdown: [], start_at: null, end_at: null, error: 'management_api_not_configured' } }
  const now = deps.now?.() ?? Date.now(); const start = new Date(now); start.setUTCDate(1); start.setUTCHours(0,0,0,0)
  const query = new URLSearchParams({ start_at: start.toISOString(), end_at: new Date(now).toISOString(), project_refs: project })
  const response = await (deps.fetcher || fetch)(`https://api.supabase.com/v2/organizations/${encodeURIComponent(org)}/usage/meters/egress?${query}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal })
  if (!response.ok) return { storage, egress: { configured: true, bytes: 0, cached_bytes: 0, uncached_bytes: 0, breakdown: [], start_at: start.toISOString(), end_at: new Date(now).toISOString(), error: 'management_api_unavailable' } }
  return { storage, egress: { configured: true, ...parseUsageMeter(await response.json()), error: null } }
}
