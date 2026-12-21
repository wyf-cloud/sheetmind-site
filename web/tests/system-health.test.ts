import { createHealthHandler } from '../supabase/functions/system-health/handler.ts'
import { workflowIdentity } from '../supabase/functions/system-health/identity.ts'
import { parseUsageMeter, readUsage, summarizeStorage } from '../supabase/functions/system-health/usage.ts'
import { generateKeyPair, SignJWT } from 'npm:jose@6.3.1'
import type { Dependencies } from '../supabase/functions/_shared/dependencies.ts'

function assert(value: unknown): asserts value { if (!value) throw new Error('unexpected health result') }
const audience = 'https://fixture.supabase.test/functions/v1/system-health'
const original = { repository:'wyf-cloud/sheetmind', repository_owner_id:'215113960', ref:'refs/heads/main',
  workflow_ref:'wyf-cloud/sheetmind/.github/workflows/system-health.yml@refs/heads/main',
  repository_visibility:'private', runner_environment:'github-hosted', event_name:'schedule', run_id:'42', run_attempt:'1' }
Deno.test('only a valid, scoped workflow identity can submit checks', async () => {
  const {privateKey,publicKey} = await generateKeyPair('RS256')
  async function verify(overrides: Record<string,unknown>) {
    const now=Math.floor(Date.now()/1000)
    const token=await new SignJWT({ ...original, iss:'https://token.actions.githubusercontent.com', aud:audience,
      iat:now, exp:now+300, ...overrides }).setProtectedHeader({alg:'RS256'}).sign(privateKey)
    return await workflowIdentity(token,audience,async()=>publicKey)
  }
  for(const event_name of ['push','schedule','workflow_dispatch']) {
    const identity=await verify({event_name}); assert(identity.run==='42:1' && identity.source===event_name)
  }
  for(const change of [{iss:'other'},{aud:'other'},{exp:1},{repository:'other'},{repository_owner_id:'42'},
    {ref:'refs/heads/other'},{event_name:'pull_request'},{workflow_ref:'other'},{job_workflow_ref:'other'},
    {runner_environment:'self-hosted'},{repository_visibility:'public'},{run_id:'invalid'}]) {
    assert(await verify(change).then(()=>false,()=>true))
  }
})

function fixture(mode='normal') {
  const calls:string[]=[]
  const env:Record<string,string>={SUPABASE_URL:new URL(audience).origin,SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service'}
  const fetcher:typeof fetch=async(input,init)=>{
    const req=new Request(input,init), url=new URL(req.url), table=url.pathname.split('/').pop()
    calls.push(`${req.method} ${table}`)
    if(table==='user') return Response.json({id:'user',email_confirmed_at:mode==='unconfirmed'?null:'2026-01-01'})
    if(req.method==='HEAD') return new Response(null,{status:mode===table?403:200})
    if(table==='account_profiles') return Response.json({is_admin:mode!=='ordinary',active:mode!=='disabled',registration_completed:mode!=='pending'})
    if(table==='software_releases') return Response.json(mode==='empty'?[]:[{version:'0.2.1'}])
    if(table!=='system_health_checks') throw new Error('unexpected request')
    if(req.method==='POST') {
      if(mode==='duplicate') return Response.json({code:'23505'},{status:409})
      if(mode==='write') return Response.json({message:'private error'},{status:403})
      const sample=await req.json()
      return Response.json({...sample,ok:sample.profiles_ok && sample.sessions_ok && sample.releases_ok})
    }
    if(url.searchParams.has('run_key')) return Response.json({ok:true})
    if(!url.searchParams.has('checked_at')) throw new Error('missing retention filter')
    const manual=url.searchParams.get('source')==='eq.manual'
    return Response.json([{source:manual?'manual':'schedule',checked_at:manual?'2026-12-20':'2026-12-21'}])
  }
  const deps:Dependencies={fetcher,env:name=>env[name]}
  const handler=createHealthHandler(deps,async(_,aud)=>{
    if(mode==='invalid' || aud!==audience) throw new Error('identity rejected')
    return {source:'schedule',run:'42:1'}
  })
  const send=(action:string,attempt=1,auth=true)=>handler(new Request(audience,{method:'POST',
    headers:auth?{authorization:'Bearer fixture'}:{},body:JSON.stringify({action,attempt})}))
  return {calls,send}
}
Deno.test('reject missing auth, invalid probe, action and attempts before database',async()=>{
  const f=fixture('invalid')
  assert((await f.send('check',1,false)).status===401)
  assert((await f.send('delete')).status===400)
  assert((await f.send('probe')).status===403)
  for(const attempt of [0,5,2.5]) assert((await f.send('probe',attempt)).status===400)
  assert(!f.calls.length)
})
for(const mode of ['ordinary','disabled','pending','unconfirmed']) Deno.test(`reject ${mode} user`,async()=>{
  const f=fixture(mode)
  for(const action of ['check','history']) assert((await f.send(action)).status===(mode==='unconfirmed'?401:403))
  assert(!f.calls.some(c=>c.includes('system_health_checks')))
})
Deno.test('admin reads ordered history and runs manual check',async()=>{
  const f=fixture()
  const {checks}=await (await f.send('history')).json()
  assert(checks.length===2 && checks[0].source==='schedule' && checks[1].source==='manual')
  const {check}=await (await f.send('check')).json()
  assert(check.ok && check.source==='manual' && check.stable_version==='0.2.1')
  assert(f.calls.includes('HEAD account_profiles') && f.calls.includes('HEAD account_sessions'))
})
for(const mode of ['normal','duplicate','empty','account_profiles','account_sessions','write']) Deno.test(`probe: ${mode}`,async()=>{
  const f=fixture(mode), res=await f.send('probe',4), ok=['normal','duplicate'].includes(mode)
  assert(res.status===(ok?200:503))
  assert(await res.text()===JSON.stringify(mode==='write'?{error:'health_unavailable'}:{ok}))
  assert(!f.calls.includes('GET user') && f.calls.includes('POST system_health_checks'))
  if(mode==='duplicate') assert(f.calls.includes('GET system_health_checks'))
})

Deno.test('storage usage summarizes objects by bucket', () => {
  const usage = summarizeStorage([
    { bucket_id: 'packages', metadata: { size: 1024 } },
    { bucket_id: 'packages', metadata: { size: '2048' } },
    { bucket_id: 'avatars', metadata: { size: 512 } },
  ])
  assert(usage.bytes === 3584 && usage.objects === 3 && usage.buckets[0].id === 'packages' && usage.buckets[0].bytes === 3072)
})
Deno.test('usage meter parses totals and cached variants', () => {
  const usage = parseUsageMeter({ data: { attributes: { quantity: 700, breakdown: [
    { name: 'cached', quantity: 200 }, { name: 'uncached', quantity: 500 }, { name: 'database', quantity: 50 },
  ] } } })
  assert(usage.bytes === 700 && usage.cached_bytes === 200 && usage.uncached_bytes === 500)
})

Deno.test('usage meter parses the official Supabase summary and variants shape', () => {
  const usage = parseUsageMeter({ data: { attributes: {
    start_at: '2026-12-01T00:00:00Z', end_at: '2026-12-21T06:00:00Z',
    summary: {
      quantity: 700,
      breakdown: [{ key: 'storage', quantity: 700 }],
      variants: [{ variant: 'cached', quantity: 200 }, { variant: 'uncached', quantity: 500 }],
    },
  } } })
  assert(usage.bytes === 700 && usage.cached_bytes === 200 && usage.uncached_bytes === 500)
  assert(usage.breakdown[0].name === 'storage' && usage.start_at === '2026-12-01T00:00:00Z')
})

Deno.test('usage reader combines Storage objects with platform egress meter', async () => {
  const admin = { rpc: () => ({ abortSignal: async () => ({ data: [{ bucket_id: 'packages', bytes: 1024, objects: 1 }], error: null }) }) }
  const result = await readUsage(admin, {
    env: name => ({ SHEETMIND_MANAGEMENT_TOKEN: 'fixture-token', SHEETMIND_ORG_SLUG: 'fixture-org', SHEETMIND_PROJECT_REF: 'fixture-project' } as Record<string, string>)[name],
    now: () => Date.parse('2026-12-21T06:00:00Z'),
    fetcher: async (input, init) => {
      assert(String(input).includes('/organizations/fixture-org/usage/meters/egress'))
      assert(String(input).includes('project_refs=fixture-project'))
      assert((init?.headers as Record<string, string>).Authorization === 'Bearer fixture-token')
      return Response.json({ data: { attributes: { summary: { quantity: 4096, breakdown: [{ key: 'storage', quantity: 4096 }], variants: [{ variant: 'cached', quantity: 1024 }, { variant: 'uncached', quantity: 3072 }] } } } })
    },
  }, new AbortController().signal)
  assert(result.storage.bytes === 1024 && result.storage.objects === 1 && result.egress.bytes === 4096 && result.egress.cached_bytes === 1024 && result.egress.uncached_bytes === 3072)
})


Deno.test('usage endpoint degrades without hiding health UI', async () => {
  const f = fixture()
  const response = await f.send('usage')
  const body = await response.json()
  assert(response.status === 200 && body.usage.storage === null && body.usage.egress.error === 'usage_unavailable')
})
