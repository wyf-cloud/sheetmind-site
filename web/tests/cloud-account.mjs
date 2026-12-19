import { createClient } from '@supabase/supabase-js'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { webcrypto } from 'node:crypto'
import path from 'node:path'
const root=fileURLToPath(new URL('../../',import.meta.url))
const url=process.env.SHEETMIND_CLOUD_TEST_URL, anon=process.env.SHEETMIND_CLOUD_TEST_ANON, service=process.env.SUPABASE_SERVICE_ROLE_KEY, management=process.env.SUPABASE_ACCESS_TOKEN, ref=process.env.SUPABASE_PROJECT_REF
if(!url||!anon||!service||!management||!ref)throw new Error('Missing explicit cloud test credentials')
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
const admin=createClient(url,service,options), user=createClient(url,anon,options)
const ids=[], checks=[]
const report={project_ref:ref,createdAt:new Date().toISOString(),scope:'live Supabase Auth, database, Edge Functions and isolated .NET plugin session',email_delivery_tested:false,checks}
const password='SheetMind!'+crypto.randomUUID()+'9a'
const stamp=Date.now()+'-'+crypto.randomUUID().slice(0,8)
const email=`sheetmind-e2e-${stamp}@example.test`, adminEmail=`sheetmind-admin-e2e-${stamp}@example.test`
function check(name,ok){checks.push({name,ok:Boolean(ok)});if(!ok)throw new Error('Cloud check failed: '+name)}
async function query(sql){const response=await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`,{method:'POST',headers:{Authorization:`Bearer ${management}`,'Content-Type':'application/json'},body:JSON.stringify({query:sql})});if(!response.ok)throw new Error('Management SQL returned HTTP '+response.status);return response.json()}
async function edge(name,token,body={}){const response=await fetch(`${url}/functions/v1/${name}`,{method:'POST',headers:{apikey:anon,'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});return{status:response.status,body:await response.json()}}
try{
 const existing=await query('select user_id from public.account_profiles where is_admin=true')
 if(existing.length)throw new Error('A real administrator already exists. Run cloud regression on a dedicated test project.')
 const generated=await admin.auth.admin.generateLink({type:'signup',email,password})
 if(generated.error)throw generated.error
 const userId=generated.data.user.id;ids.push(userId)
 check('Auth creates an unconfirmed signup and issues an email OTP without sending a message',Boolean(generated.data.properties.email_otp)&&!generated.data.user.email_confirmed_at)
 const unconfirmed=await user.auth.signInWithPassword({email,password})
 check('unconfirmed email cannot sign in',Boolean(unconfirmed.error))
 const wrong=await user.auth.verifyOtp({email,token:'000000',type:'signup'})
 check('invalid signup OTP is rejected',Boolean(wrong.error))
 const verified=await user.auth.verifyOtp({email,token:generated.data.properties.email_otp,type:'signup'})
 if(verified.error)throw verified.error
 check('correct signup OTP confirms the email and returns a session',Boolean(verified.data.user.email_confirmed_at)&&Boolean(verified.data.session))
 let token=verified.data.session.access_token
 const duplicate=await admin.auth.admin.createUser({email,password,email_confirm:true})
 check('duplicate email is rejected by Auth',Boolean(duplicate.error))
 const created=await admin.auth.admin.createUser({email:adminEmail,password,email_confirm:true})
 if(created.error)throw created.error
 const adminId=created.data.user.id;ids.push(adminId)
 await query(`update public.account_profiles set is_admin=true where user_id='${adminId}'`)
 const adminClient=createClient(url,anon,options), signedInAdmin=await adminClient.auth.signInWithPassword({email:adminEmail,password})
 if(signedInAdmin.error)throw signedInAdmin.error
 const adminToken=signedInAdmin.data.session.access_token
 let result=await edge('account-status',token)
 check('new verified account waits for administrator approval',result.status===200&&!result.body.active&&result.body.reason==='pending_approval'&&result.body.expires_at===null&&!result.body.is_admin)
 const parts=result.body.offline_token.split('.'), claims=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'))
 const publicPem=await readFile(path.join(root,'src/SheetMind.Core/EntitlementPublicKey.pem'),'utf8')
 const publicKey=await webcrypto.subtle.importKey('spki',Buffer.from(publicPem.replace(/-----[^-]+-----/g,'').replace(/\s/g,''),'base64'),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify'])
 const signature=Buffer.from(parts[2],'base64url'), input=Buffer.from(parts[0]+'.'+parts[1])
 check('live entitlement signature matches the packaged plugin key and 72-hour claims',await webcrypto.subtle.verify('RSASSA-PKCS1-v1_5',publicKey,signature,input)&&claims.sub===userId&&claims.exp-claims.iat===259200)
 signature[0]^=1
 check('tampered live entitlement signature fails verification',!(await webcrypto.subtle.verify('RSASSA-PKCS1-v1_5',publicKey,signature,input)))
 check('anonymous account status is rejected',(await edge('account-status',null)).status===401)
 check('ordinary user cannot list accounts',(await edge('admin-users',token,{action:'list'})).status===403)
 let rows=await user.from('account_profiles').select('user_id')
 check('live RLS exposes only the caller profile',!rows.error&&rows.data.length===1&&rows.data[0].user_id===userId)
 let mutation=await user.from('account_profiles').update({is_admin:true}).eq('user_id',userId)
 check('live RLS and privileges reject self-promotion',Boolean(mutation.error))
 result=await edge('admin-users',adminToken,{action:'list'})
 check('administrator can list the two test accounts',result.status===200&&result.body.users.some(item=>item.id===userId))
 const deleteEmail=`sheetmind-delete-e2e-${stamp}@example.test`
 const deleteUser=await admin.auth.admin.createUser({email:deleteEmail,password,email_confirm:true})
 if(deleteUser.error)throw deleteUser.error
 const deleteUserId=deleteUser.data.user.id;ids.push(deleteUserId)
 result=await edge('admin-users',token,{action:'delete',user_id:deleteUserId})
 check('ordinary user cannot delete an account',result.status===403&&result.body.error==='admin_required')
 result=await edge('admin-users',adminToken,{action:'delete',user_id:adminId})
 check('administrator deletion is protected',result.status===400&&result.body.error==='account_protected')
 result=await edge('admin-users',adminToken,{action:'delete',user_id:deleteUserId})
 check('administrator can delete a temporary account through the live function',result.status===200&&result.body.ok===true)
 const removed=await admin.auth.admin.getUserById(deleteUserId)
 const removedProfile=await admin.from('account_profiles').select('user_id').eq('user_id',deleteUserId).maybeSingle()
 check('deletion removes only the temporary Auth account and its profile',Boolean(removed.error)&&!removedProfile.error&&!removedProfile.data)
 ids.splice(ids.indexOf(deleteUserId),1)
 result=await edge('admin-users',adminToken,{action:'suspend',user_id:adminId})
 check('administrator self-suspension is blocked',result.status===400&&result.body.error==='self_protection')
 for(const [action,expiry,active,reason] of [['suspend',null,false,'suspended'],['activate',null,false,'pending_approval'],['set_expiry',new Date(Date.now()+3600000).toISOString(),true,'active'],['set_expiry',null,false,'pending_approval']]){
  const changed=await edge('admin-users',adminToken,{action,user_id:userId,expires_at:expiry})
  const status=await edge('account-status',token)
  check(`live administrator ${action} ${expiry===null?'without expiry':active?'future expiry':'past expiry'}`,changed.status===200&&status.status===200&&status.body.active===active&&status.body.reason===reason)
 }
 rows=await user.from('account_audit').select('id')
 check('ordinary user cannot see populated audit history',!rows.error&&rows.data.length===0)
 rows=await adminClient.from('account_audit').select('id').eq('target_user_id',userId)
 check('administrator can read the persisted audit trail',!rows.error&&rows.data.length>=4)
 const replacement='SheetMind!'+crypto.randomUUID()+'7b'
 const reset={action:'reset_password',user_id:userId,email,password:replacement}
 result=await edge('admin-users',token,reset)
 check('ordinary account cannot reset another password',result.status===403&&result.body.error==='admin_required')
 result=await edge('admin-users',adminToken,{...reset,user_id:adminId,email:adminEmail})
 check('administrator password is protected',result.status===400&&result.body.error==='account_protected')
 result=await edge('admin-users',adminToken,reset)
 check('administrator can set a new password',result.status===200&&result.body.ok===true)
 const changedLogin=await createClient(url,anon,options).auth.signInWithPassword({email,password:replacement})
 check('new password works without granting access',!changedLogin.error&&(await edge('account-status',changedLogin.data.session.access_token)).body.reason==='pending_approval')
 rows=await adminClient.from('account_audit').select('new_values').eq('target_user_id',userId).eq('action','reset_password')
 check('administrator password audit is metadata only',!rows.error&&rows.data.length===1&&JSON.stringify(rows.data[0].new_values)==='{"status":"completed"}')
 const recovery=await admin.auth.admin.generateLink({type:'recovery',email})
 if(recovery.error)throw recovery.error
 const recoveryClient=createClient(url,anon,options), recovered=await recoveryClient.auth.verifyOtp({email,token:recovery.data.properties.email_otp,type:'recovery'})
 if(recovered.error)throw recovered.error
 const newPassword=password+'-updated'
 const updated=await recoveryClient.auth.updateUser({password:newPassword})
 check('real email recovery code updates the password',!updated.error)
 await edge('admin-users',adminToken,{action:'set_expiry',user_id:userId,expires_at:new Date(Date.now()+3600000).toISOString()})
 const login=await user.auth.signInWithPassword({email,password:newPassword})
 if(login.error)throw login.error
 const refreshed=await user.auth.refreshSession({refresh_token:login.data.session.refresh_token})
 check('real Auth refresh token returns a usable session',!refreshed.error&&(await edge('account-status',refreshed.data.session.access_token)).status===200)
 if(process.platform==='win32'){
  const powershell=path.join(process.env.WINDIR,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const plugin=spawnSync(powershell,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'build/Test-CloudAccount.ps1')],{encoding:'utf8',timeout:120000,env:{...process.env,SHEETMIND_CLOUD_TEST_EMAIL:email,SHEETMIND_CLOUD_TEST_PASSWORD:newPassword}})
  if(plugin.status!==0)throw new Error('Live plugin verification failed: '+(plugin.stderr||plugin.stdout))
  check('real .NET plugin verifies the cloud signature, encrypts its isolated session, refreshes and logs out',plugin.status===0)
 }
 report.ok=true
}catch(error){report.ok=false;report.error=error.message;process.exitCode=1}
finally{
 const cleanup=[]
 for(const id of ids){const deleted=await admin.auth.admin.deleteUser(id);cleanup.push(!deleted.error)}
 if(ids.length){const removed=await admin.from('account_audit').delete().in('target_user_id',ids);cleanup.push(!removed.error)}
 report.temporary_accounts_removed=cleanup.every(Boolean)
 if(!report.temporary_accounts_removed){report.ok=false;process.exitCode=1}
 await mkdir(path.join(root,'artifacts/verification'),{recursive:true})
 await writeFile(path.join(root,'artifacts/verification/cloud-account-checks.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify(report,null,2))
}
