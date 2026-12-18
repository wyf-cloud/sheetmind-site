import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders,json } from '../_shared/http.ts'
Deno.serve(async request=>{
 if(request.method==='OPTIONS')return new Response('ok',{headers:corsHeaders})
 try{
  const auth=request.headers.get('Authorization')||'',url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!,service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const caller=createClient(url,anon,{global:{headers:{Authorization:auth}}}),{data:{user},error}=await caller.auth.getUser()
  if(error||!user)return json({error:'not_authenticated'},401)
  const admin=createClient(url,service)
  const {data:profile,error:adminError}=await admin.from('account_profiles').select('is_admin').eq('user_id',user.id).maybeSingle()
  if(adminError||!profile?.is_admin)return json({error:'admin_required'},403)
  const input=await request.json(),action=input.action
  if(action==='list'){
   const {data:users,error:listError}=await admin.from('account_profiles').select('user_id,email,active,expires_at,created_at').order('created_at',{ascending:false}).limit(1000)
   if(listError)throw listError
   return json({users:(users||[]).map(item=>({id:item.user_id,email:item.email,active:item.active,expires_at:item.expires_at,created_at:item.created_at}))})
  }
  if(!['suspend','activate','set_expiry'].includes(action)||typeof input.user_id!=='string')return json({error:'invalid_request'},400)
  const expiresAt=action==='set_expiry'&&input.expires_at?new Date(input.expires_at):null
  if(action==='set_expiry'&&input.expires_at&&(!expiresAt||Number.isNaN(expiresAt.getTime())))return json({error:'invalid_expiry'},400)
  const {error:updateError}=await admin.rpc('admin_update_entitlement',{p_actor:user.id,p_target:input.user_id,p_action:action,p_expires_at:expiresAt?.toISOString()??null})
  if(updateError){ if(updateError.message.includes('account_not_found'))return json({error:'account_not_found'},404); if(updateError.message.includes('self_protection'))return json({error:'self_protection'},400); throw updateError }
  return json({ok:true})
 }catch(error){console.error('admin-users',error);return json({error:'internal_error'},500)}
})
