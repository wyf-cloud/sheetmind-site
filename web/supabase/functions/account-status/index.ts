import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders, json } from '../_shared/http.ts'
const encoder = new TextEncoder()
function base64url(bytes: Uint8Array) { let binary=''; for (const byte of bytes) binary+=String.fromCharCode(byte); return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'') }
function pemBytes(pem:string) { return Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g,'').replace(/\s/g,'')), c=>c.charCodeAt(0)) }
async function privateKey(pem:string) { return crypto.subtle.importKey('pkcs8',pemBytes(pem),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']) }
Deno.serve(async request=>{
 if(request.method==='OPTIONS') return new Response('ok',{headers:corsHeaders})
 try {
  const url=Deno.env.get('SUPABASE_URL')!, anon=Deno.env.get('SUPABASE_ANON_KEY')!, service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, signingKey=Deno.env.get('ENTITLEMENT_PRIVATE_KEY')
  if(!signingKey) return json({error:'entitlement_signing_not_configured'},503)
  const auth=request.headers.get('Authorization')||''
  const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}})
  const {data:{user},error:userError}=await userClient.auth.getUser()
  if(userError||!user) return json({error:'not_authenticated'},401)
  const admin=createClient(url,service)
  const {data:rows,error}=await admin.rpc('account_entitlement',{p_user:user.id})
  if(error||!rows?.length) return json({error:'account_not_found'},404)
  const row=rows[0], now=Math.floor(Date.now()/1000), expiresAt=row.expires_at?Math.floor(new Date(row.expires_at).getTime()/1000):null
  const active=Boolean(row.active)
  const payload={sub:user.id,iss:'sheetmind',aud:'sheetmind-plugin',iat:now,nbf:now,exp:now+259200,entitlement_until:expiresAt,active}
  const head=base64url(encoder.encode(JSON.stringify({alg:'RS256',typ:'JWT'}))), body=base64url(encoder.encode(JSON.stringify(payload))), signingInput=`${head}.${body}`
  const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',await privateKey(signingKey),encoder.encode(signingInput)))
  return json({user_id:user.id,active,reason:row.reason,expires_at:row.expires_at,is_admin:Boolean(row.is_admin),server_time:new Date().toISOString(),offline_token:`${signingInput}.${base64url(signature)}`,offline_expires_at:new Date((now+259200)*1000).toISOString()})
 } catch(error) { console.error('account-status',error); return json({error:'internal_error'},500) }
})
