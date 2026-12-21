import {createSoftwareUpdatesHandler,versionCode,canUpdate} from '../supabase/functions/software-updates/handler.ts'
import type {Dependencies} from '../supabase/functions/_shared/dependencies.ts'
const assert=(v:unknown)=>{if(!v)throw new Error('assertion failed')}
const user='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222',now=Date.parse('2030-01-01')
const profile={active:true,is_admin:false,email_confirmed_at:'2029-01-01',registration_completed:true,expires_at:'2031-01-01'}
const release={id,version:'0.2.0',version_code:versionCode('0.2.0'),min_version:'0.0.0',platform:'all',channel:'stable',rollout_percent:100,status:'published',notes:'Fixture release notes',storage_path:'packages/0.2.0/test.msi',size_bytes:10,sha256:'a'.repeat(64),signer_thumbprint:'A'.repeat(40),source_commit:'b'.repeat(40)}
for(const v of ['1.2.3.4','01.2.3','256.0.0','0.256.0','1.0.65536','-1.0.0','x','1.0.0-beta'])Deno.test('reject invalid version '+v,()=>{let threw=false;try{versionCode(v)}catch{threw=true}assert(threw)})
Deno.test('versions use numeric ordering and MSI bounds',()=>{assert(versionCode('1.10.0')>versionCode('1.9.99'));assert(versionCode('255.255.65535')===4294967295)})
const rules:[string,any,any,any,boolean][]=[
 ['default valid account',profile,null,release,true],['default expired account',{...profile,expires_at:'2029-01-01'},null,release,false],
 ['suspended account',{...profile,active:false},null,release,false],['unconfirmed account',{...profile,email_confirmed_at:null},null,release,false],
 ['incomplete account',{...profile,registration_completed:false},null,release,false],
 ['explicit disable',profile,{enabled:false,permanent:true},release,false],['expired update grant',profile,{enabled:true,expires_at:'2029-01-01'},release,false],
 ['valid update grant',profile,{enabled:true,expires_at:'2031-01-01'},release,true],['permanent update grant',{...profile,expires_at:'2029-01-01'},{enabled:true,permanent:true},release,true],
 ['beta denied by default',profile,null,{...release,channel:'beta'},false],['beta permission',profile,{enabled:true,permanent:true,allow_beta:true},{...release,channel:'beta'},true],
 ['major upgrade denied',profile,{enabled:true,permanent:true,allow_major:false},{...release,version:'1.0.0'},false],['admin', {...profile,is_admin:true},null,{...release,channel:'beta'},true]
]
for(const [name,p,g,r,want] of rules)Deno.test('permission '+name,()=>assert(canUpdate(p,g,r,'0.1.0',now)===want))
function fixture(options:any={}){
 const calls:string[]=[]
 const rpcBodies:any[]=[]
 const deps:Dependencies={env:n=>({SUPABASE_URL:'https://fixture.supabase.test',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service'} as Record<string,string>)[n],now:()=>now,fetcher:(async(input,init)=>{
  const req=new Request(input,init),url=new URL(req.url);calls.push(req.method+' '+url.pathname)
  let data:any=[];let status=200
  if(url.pathname==='/auth/v1/user'){data={id:user,email_confirmed_at:options.unconfirmed?null:'2029-01-01'};if(options.badToken){data={message:'invalid'};status=401}}
  else if(url.pathname.includes('/account_profiles')){data={...profile,is_admin:!!options.admin,...options.profile}}
  else if(url.pathname.includes('/software_update_permissions')){data=options.permission??null}
  else if(url.pathname.includes('/rpc/admin_set_software_release_rollout')){rpcBodies.push(await req.json());data=options.rpcResult??{ok:true,changed:true,release:{id,version:'0.2.0',status:'published',rollout_percent:10}}}
  else if(url.pathname.includes('/software_releases')){if(options.dbError){status=500;data={message:'outage'}}else data=req.method==='GET'&&url.searchParams.get('id')?{...release,...options.release}:req.method==='POST'?[{...release}]:options.releases??[{...release,...options.release}]}
  else if(url.pathname.includes('/storage/v1/object/list/')){data=options.missingPackage?[]:[{name:'test.msi',metadata:{size:options.wrongSize?1:10}}]}
  else if(url.pathname.includes('/storage/v1/object/upload/sign/')){data={url:'/object/upload/sign/software-updates/packages/test.msi?token=fixture'}}
  else if(url.pathname.includes('/account_audit')){data={}}
  else if(url.pathname.includes('/storage/v1/object/sign/')){data={signedURL:'/object/sign/software-updates/packages/test.msi?token=test'}}
  else if(url.pathname.includes('/software_update_events')){data=[]}
  else throw new Error('unexpected request '+url.pathname)
  return new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}})
 }) as typeof fetch}
 const handler=createSoftwareUpdatesHandler(deps)
 return {calls,rpcBodies,send:(input:any,auth=true,method='POST')=>handler(new Request('https://fixture.test',{method,headers:{'content-type':'application/json',...(auth?{authorization:'Bearer fixture'}:{})},...(method==='POST'?{body:JSON.stringify(input)}:{})}))}
}
const check={action:'check',current_version:'0.1.0',platform:'excel'}
Deno.test('no token rejected before service calls',async()=>{const f=fixture();assert((await f.send(check,false)).status===401);assert(f.calls.length===0)})
Deno.test('CORS preflight',async()=>assert((await fixture().send(null,false,'OPTIONS')).status===200))
Deno.test('GET rejected',async()=>assert((await fixture().send(null,false,'GET')).status===405))
Deno.test('bad token rejected',async()=>assert((await fixture({badToken:true}).send(check)).status===401))
Deno.test('unconfirmed user rejected',async()=>assert((await fixture({unconfirmed:true}).send(check)).status===403))
Deno.test('update returns metadata without package path or source commit',async()=>{const r=await fixture().send(check);const j=await r.json();assert(r.status===200&&j.update_available&&j.can_update);assert(!('storage_path' in j.release)&&!('source_commit' in j.release))})
Deno.test('no new release',async()=>{const r=await fixture({releases:[]}).send(check);assert((await r.json()).update_available===false)})
Deno.test('rollout zero excluded',async()=>{const r=await fixture({release:{rollout_percent:0}}).send(check);assert((await r.json()).update_available===false)})
Deno.test('wrong platform excluded',async()=>{const r=await fixture({release:{platform:'wps'}}).send(check);assert(!(await r.json()).update_available)})
Deno.test('minimum supported version enforced',async()=>{const r=await fixture({release:{min_version:'0.1.1'}}).send(check);assert(!(await r.json()).update_available)})
Deno.test('beta excluded from stable checks',async()=>{const r=await fixture({release:{channel:'beta'}}).send(check);assert(!(await r.json()).update_available)})
Deno.test('unauthorized legacy automatic checks do not advertise a release',async()=>{const j=await(await fixture({permission:{enabled:false}}).send(check)).json();assert(!j.update_available&&!j.can_update&&!('release' in j))})
Deno.test('manual check can show notes without download authorization',async()=>{const j=await(await fixture({permission:{enabled:false}}).send({...check,include_unavailable:true})).json();assert(j.update_available&&!j.can_update&&j.release?.notes!==undefined)})
Deno.test('download authorization rechecked',async()=>{const f=fixture({permission:{enabled:false}});assert((await f.send({...check,action:'download',release_id:id})).status===403);assert(!f.calls.some(c=>c.includes('/storage/')))})
Deno.test('stale download id rejected',async()=>{assert((await fixture().send({...check,action:'download',release_id:user})).status===409)})
Deno.test('authorized user receives short-lived storage URL',async()=>{const r=await fixture().send({...check,action:'download',release_id:id});const j=await r.json();assert(r.status===200&&j.expires_in===120&&j.url.startsWith('https://fixture.supabase.test/'))})
Deno.test('unsigned release is advertised with size and hash metadata',async()=>{const j=await(await fixture({release:{signer_thumbprint:null}}).send(check)).json();assert(j.update_available&&j.release.signer_thumbprint===null&&j.release.sha256==='a'.repeat(64)&&j.release.size_bytes===10)})
for(const action of ['list','stats','save','publish','withdraw','upload','permission'])Deno.test('ordinary user denied admin '+action,async()=>{assert((await fixture().send({action})).status===403)})
Deno.test('admin lists releases',async()=>assert((await fixture({admin:true}).send({action:'list'})).status===200))
Deno.test('database failure fails closed',async()=>assert((await fixture({dbError:true}).send(check)).status===503))
Deno.test('bad event state rejected',async()=>assert((await fixture().send({...check,action:'event',release_id:id,event:'invented'})).status===400))
Deno.test('valid event saved',async()=>assert((await fixture().send({...check,action:'event',release_id:id,event:'downloaded'})).status===200))

Deno.test('suspended administrator denied',async()=>assert((await fixture({admin:true,profile:{active:false}}).send({action:'list'})).status===403))
Deno.test('malformed JSON rejected',async()=>{const f=fixture();assert((await f.send([])).status===400)})
Deno.test('explicit update deadline independent of use deadline',()=>assert(canUpdate({...profile,expires_at:'2029-01-01'},{enabled:true,expires_at:'2031-01-01'},release,'0.1.0',now)))
Deno.test('malformed update deadline denied',()=>assert(!canUpdate(profile,{enabled:true,expires_at:'invalid'},release,'0.1.0',now)))
Deno.test('malformed account deadline denied by default',()=>assert(!canUpdate({...profile,expires_at:'invalid'},null,release,'0.1.0',now)))
Deno.test('publish missing package denied',async()=>assert((await fixture({admin:true,release:{status:'draft'},missingPackage:true}).send({action:'publish',release_id:id})).status===409))
Deno.test('publish mismatched package size denied',async()=>assert((await fixture({admin:true,release:{status:'draft'},wrongSize:true}).send({action:'publish',release_id:id})).status===409))
Deno.test('publish draft with existing package',async()=>assert((await fixture({admin:true,release:{status:'draft'}}).send({action:'publish',release_id:id})).status===200))
Deno.test('republishing immutable version denied',async()=>assert((await fixture({admin:true}).send({action:'publish',release_id:id})).status===409))
Deno.test('administrator withdraws published version',async()=>assert((await fixture({admin:true}).send({action:'withdraw',release_id:id})).status===200))
Deno.test('administrator validates draft fields',async()=>assert((await fixture({admin:true}).send({action:'save',release:{}})).status===400))
Deno.test('administrator can save unsigned release metadata',async()=>{const r=await fixture({admin:true}).send({action:'save',release:{version:'0.2.1',channel:'stable',platform:'all',title:'SheetMind v0.2.1',notes:'Release',storage_path:'packages/0.2.1/release.msi',sha256:'a'.repeat(64),size_bytes:10,signer_thumbprint:null,source_commit:'b'.repeat(40),min_version:'0.0.0',mandatory:false,rollout_percent:100}});assert(r.status===200)})
Deno.test('administrator rejects expired update grant',async()=>assert((await fixture({admin:true}).send({action:'permission',user_id:user,enabled:true,permanent:false,allow_beta:false,allow_major:true,expires_at:'2029-01-01'})).status===400))
Deno.test('ordinary user denied admin set_rollout',async()=>{assert((await fixture().send({action:'set_rollout',release_id:id,expected_rollout_percent:100,rollout_percent:10})).status===403)})
Deno.test('administrator invokes atomic rollout RPC with audit owned by migration',async()=>{const f=fixture({admin:true});const r=await f.send({action:'set_rollout',release_id:id,expected_rollout_percent:100,rollout_percent:10});const j=await r.json();const body=f.rpcBodies[0];assert(r.status===200&&j.ok===true&&j.changed===true&&j.release.rollout_percent===10&&body.p_actor_id===user&&body.p_release_id===id&&body.p_expected_rollout_percent===100&&body.p_rollout_percent===10&&f.calls.some(c=>c==='POST /rest/v1/rpc/admin_set_software_release_rollout')&&!f.calls.some(c=>c.includes('/account_audit'))&&!f.calls.some(c=>c==='PATCH /rest/v1/software_releases'))})
Deno.test('set_rollout maps RPC jsonb errors',async()=>{for(const [error,status] of [['release_not_found',404],['release_not_published',409],['rollout_conflict',409],['invalid_rollout',400],['admin_required',403]] as const){const r=await fixture({admin:true,rpcResult:{ok:false,error}}).send({action:'set_rollout',release_id:id,expected_rollout_percent:100,rollout_percent:10});const j=await r.json();assert(r.status===status&&j.error===error)}})
Deno.test('set_rollout rejects invalid values before RPC',async()=>{const f=fixture({admin:true});const r=await f.send({action:'set_rollout',release_id:id,expected_rollout_percent:100,rollout_percent:101});assert(r.status===400&&f.rpcBodies.length===0)})
