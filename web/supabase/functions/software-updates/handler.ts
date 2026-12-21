import { corsHeaders, json } from '../_shared/http.ts'
import { clients, type Dependencies } from '../_shared/dependencies.ts'

export function versionCode(value: unknown): number {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,4})$/.test(value)) throw new Error('invalid_version')
  const [a,b,c] = value.split('.').map(Number)
  if (a>255 || b>255 || c>65535) throw new Error('invalid_version')
  return a*16777216+b*65536+c
}
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export function canUpdate(profile: any, permission: any, release: any, current: string, now: number): boolean {
  if (!profile?.active || !profile.email_confirmed_at || !profile.registration_completed) return false
  if (profile.is_admin) return true
  if (!permission && (!profile.expires_at || (!Number.isFinite(Date.parse(profile.expires_at))||Date.parse(profile.expires_at)<=now))) return false
  if (permission?.enabled===false) return false
  if (permission && !permission.permanent && (!permission.expires_at || (!Number.isFinite(Date.parse(permission.expires_at))||Date.parse(permission.expires_at)<=now))) return false
  if (release.channel==='beta' && !permission?.allow_beta) return false
  if (permission?.allow_major===false && release.version.split('.')[0]!==current.split('.')[0]) return false
  return true
}
function publicRelease(r: any) {
  const {id,version,title,notes,channel,platform,mandatory,min_version,published_at,size_bytes,sha256,signer_thumbprint}=r
  return {id,version,title,notes,channel,platform,mandatory,min_version,published_at,size_bytes,sha256,signer_thumbprint}
}
export function createSoftwareUpdatesHandler(deps: Dependencies) {
 return async (request: Request): Promise<Response> => {
  if(request.method==='OPTIONS') return new Response('ok',{headers:corsHeaders})
  if(request.method!=='POST')return json({error:'method_not_allowed'},405)
  const authorization=request.headers.get('Authorization')||''
  if(!/^Bearer\s+\S+$/i.test(authorization))return json({error:'not_authenticated'},401)
  try {
   const {caller,admin}=clients(deps,authorization)
   const {data:{user},error:authError}=await caller.auth.getUser()
   if(authError||!user)return json({error:'not_authenticated'},401)
   if(!user.email_confirmed_at)return json({error:'email_not_confirmed'},403)
   const {data:profile,error:profileError}=await admin.from('account_profiles').select('is_admin,active,expires_at,email_confirmed_at,registration_completed').eq('user_id',user.id).maybeSingle()
   if(profileError)throw new Error('service_unavailable')
   if(!profile)return json({error:'account_not_found'},403)
   let input:any
   try{input=await request.json()}catch{return json({error:'invalid_request'},400)}
   if(!input||typeof input!=='object'||Array.isArray(input))return json({error:'invalid_request'},400)
   const now=deps.now?.()??Date.now()
   if(['list','save','publish','withdraw','permission','stats','upload','set_rollout'].includes(input.action)) {
    if(!profile.is_admin||!profile.active)return json({error:'admin_required'},403)
    if(input.action==='list'){
     const {data,error}=await admin.from('software_releases').select('*').order('version_code',{ascending:false}).limit(200)
     if(error)throw new Error('service_unavailable')
     return json({releases:data||[]})
    }
    if(input.action==='permission'){
     if(!uuid(input.user_id))return json({error:'invalid_request'},400)
     if(input.read===true){const {data,error}=await admin.from('software_update_permissions').select('*').eq('user_id',input.user_id).maybeSingle();if(error)throw error;return json({permission:data})}
     if(['enabled','permanent','allow_beta','allow_major'].some(k=>typeof input[k]!=='boolean')||(input.enabled&&!input.permanent&&(!input.expires_at||!Number.isFinite(Date.parse(input.expires_at))||Date.parse(input.expires_at)<=now)))return json({error:'invalid_permission'},400)
     const {error}=await admin.from('software_update_permissions').upsert({user_id:input.user_id,enabled:input.enabled,permanent:input.permanent,expires_at:input.expires_at||null,allow_beta:input.allow_beta,allow_major:input.allow_major,updated_at:new Date(now).toISOString()})
     if(error)throw error
     const {error:auditError}=await admin.from('account_audit').insert({actor_id:user.id,target_user_id:input.user_id,action:'update_permission',new_values:{enabled:input.enabled,permanent:input.permanent,expires_at:input.expires_at||null,allow_beta:input.allow_beta,allow_major:input.allow_major}})
     if(auditError)throw auditError
     return json({ok:true})
    }
    if(input.action==='upload'){
     const code=versionCode(input.version)
     if(code===0)return json({error:'invalid_version'},400)
     const path=`packages/${input.version}/${crypto.randomUUID()}.msi`
     const {data,error}=await admin.storage.from('software-updates').createSignedUploadUrl(path)
     if(error)throw error
     return json({path,token:data.token,signed_url:data.signedUrl})
    }
    if(input.action==='save'){
     const r=input.release
     if(!r||typeof r!=='object')return json({error:'invalid_request'},400)
     const code=versionCode(r.version);versionCode(r.min_version||'0.0.0')
     if(!['stable','beta'].includes(r.channel)||!['all','excel','wps'].includes(r.platform)||typeof r.title!=='string'||r.title.length<1||r.title.length>120||typeof r.notes!=='string'||r.notes.length>20000||!/^packages\/[A-Za-z0-9._/-]+\.msi$/.test(r.storage_path)||r.storage_path.includes('..')||!/^[a-f0-9]{64}$/.test(r.sha256)||(r.signer_thumbprint!==null&&r.signer_thumbprint!==undefined&&!/^[A-F0-9]{40}$/.test(r.signer_thumbprint))||!/^[a-f0-9]{40}$/.test(r.source_commit)||!Number.isSafeInteger(r.size_bytes)||r.size_bytes<1||r.size_bytes>52428800||!Number.isInteger(r.rollout_percent)||r.rollout_percent<0||r.rollout_percent>100||typeof r.mandatory!=='boolean')return json({error:'invalid_release'},400)
     const row={version:r.version,version_code:code,channel:r.channel,platform:r.platform,title:r.title,notes:r.notes,storage_path:r.storage_path,sha256:r.sha256,size_bytes:r.size_bytes,signer_thumbprint:r.signer_thumbprint,source_commit:r.source_commit,min_version:r.min_version||'0.0.0',mandatory:r.mandatory,rollout_percent:r.rollout_percent,status:'draft'}
     // Published metadata is immutable. Withdraw then publish a new version to replace a package.
     const query=uuid(r.id)?admin.from('software_releases').update(row).eq('id',r.id).eq('status','draft'):admin.from('software_releases').insert(row)
     const {data,error}=await query.select().single();if(error)return json({error:'release_save_failed'},409)
     return json({release:data})
    }
    if(input.action==='set_rollout'){
     if(!uuid(input.release_id)||!Number.isInteger(input.rollout_percent)||input.rollout_percent<0||input.rollout_percent>100||!Number.isInteger(input.expected_rollout_percent)||input.expected_rollout_percent<0||input.expected_rollout_percent>100)return json({error:'invalid_rollout'},400)
     const {data:current,error:readError}=await admin.from('software_releases').select('id,version,status,rollout_percent').eq('id',input.release_id).single()
     if(readError||!current)return json({error:'release_not_found'},404)
     if(current.status!=='published')return json({error:'release_not_published'},409)
     if(current.rollout_percent!==input.expected_rollout_percent)return json({error:'rollout_conflict'},409)
     if(current.rollout_percent===input.rollout_percent)return json({ok:true,release:current,changed:false})
     const {data:updated,error:updateError}=await admin.from('software_releases').update({rollout_percent:input.rollout_percent}).eq('id',input.release_id).eq('status','published').eq('rollout_percent',input.expected_rollout_percent).select('id,version,status,rollout_percent').single()
     if(updateError||!updated)return json({error:'rollout_conflict'},409)
     const {error:auditError}=await admin.from('account_audit').insert({actor_id:user.id,action:'release_rollout_update',new_values:{release_id:updated.id,version:updated.version,old_rollout_percent:input.expected_rollout_percent,rollout_percent:updated.rollout_percent}})
     if(auditError)throw auditError
     return json({ok:true,release:updated,changed:true})
    }    if(input.action==='stats'){
     const {data,error}=await admin.from('software_update_events').select('user_id,release_id,event,current_version,platform,created_at').order('created_at',{ascending:false}).limit(10000)
     if(error)throw error
     const counts:Record<string,number>={},versions:Record<string,number>={},seen=new Set<string>();for(const e of data||[]){counts[e.event]=(counts[e.event]||0)+1;if(e.user_id&&!seen.has(e.user_id)){seen.add(e.user_id);versions[e.current_version]=(versions[e.current_version]||0)+1}}return json({counts,versions,sample_size:data?.length||0,limit:10000})
    }
    if(!uuid(input.release_id))return json({error:'invalid_request'},400)
    const {data:r,error:readError}=await admin.from('software_releases').select('*').eq('id',input.release_id).single()
    if(readError||!r)return json({error:'release_not_found'},404)
    if(input.action==='publish'){
     if(r.status!=='draft')return json({error:'release_not_draft'},409)
     const slash=r.storage_path.lastIndexOf('/')
     const {data:files,error:storageError}=await admin.storage.from('software-updates').list(r.storage_path.slice(0,slash),{search:r.storage_path.slice(slash+1)})
     const file=files?.find((f:any)=>f.name===r.storage_path.slice(slash+1))
     if(storageError||!file||Number(file.metadata?.size)!==r.size_bytes)return json({error:'package_not_verified'},409)
    }
    const {error}=await admin.from('software_releases').update({status:input.action==='publish'?'published':'withdrawn',...(input.action==='publish'?{published_at:new Date(now).toISOString()}:{})}).eq('id',r.id)
    if(error)throw error
    await admin.from('account_audit').insert({actor_id:user.id,action:`release_${input.action}`,new_values:{release_id:r.id,version:r.version}})
    return json({ok:true})
   }
   const code=versionCode(input.current_version)
   if(!['excel','wps'].includes(input.platform)||!['stable','beta'].includes(input.channel||'stable'))return json({error:'invalid_request'},400)
   if(input.action==='event'){
    if(!uuid(input.release_id)||!['available','downloaded','installed','failed'].includes(input.event)||input.error_code&&!['download','verification','installation','timeout'].includes(input.error_code))return json({error:'invalid_request'},400)
    const {error}=await admin.from('software_update_events').insert({user_id:user.id,release_id:input.release_id,event:input.event,current_version:input.current_version,platform:input.platform,error_code:input.error_code||null});if(error)throw error
    return json({ok:true})
   }
   if(!['check','download'].includes(input.action))return json({error:'invalid_request'},400)
   const {data:permission,error:permissionError}=await admin.from('software_update_permissions').select('*').eq('user_id',user.id).maybeSingle()
   if(permissionError)throw permissionError
   const {data:releases,error}=await admin.from('software_releases').select('*').eq('status','published').gt('version_code',code).order('version_code',{ascending:false}).limit(200)
   if(error)throw error
   const bucket=parseInt(user.id.replaceAll('-','').slice(0,8),16)%100
   const r=releases?.find((r:any)=>(r.platform==='all'||r.platform===input.platform)&&(r.channel==='stable'||input.channel==='beta'&&(profile.is_admin||permission?.allow_beta))&&bucket<r.rollout_percent&&code>=versionCode(r.min_version))
   if(!r)return json({update_available:false})
   const allowed=canUpdate(profile,permission,r,input.current_version,now)
   if(input.action==='check'){const visible=allowed||input.include_unavailable===true;return json({update_available:visible,can_update:allowed,reason:allowed?'allowed':'update_permission_required',...(visible?{release:publicRelease(r)}:{})})}
   if(!allowed)return json({error:'update_permission_required'},403)
   if(r.id!==input.release_id)return json({error:'release_changed'},409)
   const {data,error:downloadError}=await admin.storage.from('software-updates').createSignedUrl(r.storage_path,120)
   if(downloadError)throw downloadError
   return json({release:publicRelease(r),url:data.signedUrl,expires_in:120})
  }catch(error){return json({error:error instanceof Error&&error.message==='invalid_version'?'invalid_version':'service_unavailable'},error instanceof Error&&error.message==='invalid_version'?400:503)}
 }
}
