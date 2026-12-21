import './releases.css'
import { supabase } from './supabase.js'
const el = (tag, attrs={}, text='') => { const n=document.createElement(tag); for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);n.textContent=text;return n }
export function bindReleases(callFunction,getUsers) {
 const launch=el('button',{type:'button',id:'open-releases'},'版本管理')
 document.querySelector('.admin-toolbar').prepend(launch)
 const dialog=el('dialog',{id:'releases-dialog','aria-labelledby':'releases-title'})
 dialog.innerHTML=`<header><div><h2 id="releases-title" tabindex="-1">版本管理</h2><p>发布安装包、管理更新权限，查看升级结果。</p></div><button type="button" data-close aria-label="关闭版本管理">关闭</button></header>
 <nav aria-label="版本管理功能"><button data-tab="releases" type="button" aria-pressed="true">版本列表</button><button data-tab="editor" type="button">发布新版本</button><button data-tab="permission" type="button">更新权限</button><button data-tab="stats" type="button">更新统计</button></nav>
 <p id="release-message" role="status" aria-live="polite"></p>
 <section data-panel="releases"><div id="release-list"></div></section>
 <section data-panel="editor" hidden><form id="release-form">
 <h3>创建版本草稿</h3><p>安装包按文件大小与 SHA-256 校验。MSI 不含发布者签名，Windows 可能显示发布者未知。正式发布需要单独确认。</p>
 <label class="release-wide">导入构建生成的元数据 JSON<input type="file" id="release-manifest" accept=".json"></label>
 <label>版本号<input name="version" required placeholder="0.2.1" pattern="[0-9]+\.[0-9]+\.[0-9]+"></label><label>标题<input name="title" required maxlength="120" placeholder="表格 AI 助手 0.2.1"></label>
 <label>发布渠道<select name="channel"><option value="stable">正式版</option><option value="beta">测试版</option></select></label><label>适用平台<select name="platform"><option value="all">Excel 和 WPS</option><option value="excel">Excel</option><option value="wps">WPS</option></select></label>
 <label>最低兼容版本<input name="min_version" value="0.0.0" required></label><label>灰度范围（%）<input name="rollout_percent" type="number" min="0" max="100" value="100" required></label>
 <label class="release-wide">源码提交<input name="source_commit" required pattern="[a-f0-9]{40}" placeholder="Git 完整提交编号"></label>
 <label class="release-wide">签名证书指纹（旧版已签名包可填写）<input name="signer_thumbprint" pattern="[A-F0-9]{40}" placeholder="无证书发布留空"></label>
 <label class="release-wide">更新日志<textarea name="notes" rows="5" maxlength="20000" required></textarea></label>
 <label class="release-wide">MSI 安装包<input id="release-package" type="file" accept=".msi" required></label>
 <label class="release-check release-wide"><input name="mandatory" type="checkbox">要求更新后继续使用助手</label>
 <div class="release-wide"><button type="submit">上传安装包并保存草稿</button></div></form></section>
 <section data-panel="permission" hidden><form id="update-permission-form"><h3 class="release-wide">单独管理用户更新权限</h3><p class="release-wide">尚未配置的账号随有效使用授权获得正式版更新。单独配置后，以下设置生效，使用授权保持原样。</p>
 <label class="release-wide">用户<select name="user_id" required></select></label>
 <label class="release-check"><input name="enabled" type="checkbox" checked>允许更新</label><label class="release-check"><input name="permanent" type="checkbox">永久更新</label>
 <label>更新截止时间<input name="expires_at" type="datetime-local"></label><label class="release-check"><input name="allow_beta" type="checkbox">允许测试版本</label><label class="release-check"><input name="allow_major" type="checkbox" checked>允许大版本升级</label>
 <div class="release-wide"><button type="submit">保存更新权限</button></div></form></section>
 <section data-panel="stats" hidden><h3>最近更新记录</h3><p>统计最近 10,000 条事件。版本分布依据最近上报，尚未上报的用户不计入。</p><div id="release-stats"></div></section>`
 document.body.append(dialog)
 const $=s=>dialog.querySelector(s),message=text=>$('#release-message').textContent=text
 const call=payload=>callFunction('software-updates',payload)
 let busy=false
 async function run(action){if(busy)return;busy=true;dialog.querySelectorAll('button').forEach(b=>b.disabled=true);try{await action()}catch(e){message(`操作未完成。${e.message}`)}finally{busy=false;dialog.querySelectorAll('button').forEach(b=>b.disabled=false)}}
 function tab(name){dialog.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==name);dialog.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===name)));message('')}
 async function list(){
  const {releases}=await call({action:'list'})
  const target=$('#release-list')
  target.replaceChildren()
  if(!releases.length)target.append(el('p',{},'还没有版本。请先创建版本草稿。'))
  for(const r of releases){
   const article=el('article')
   article.append(el('h3',{},`v${r.version} · ${r.title}`),el('p',{},`${r.channel==='stable'?'正式版':'测试版'} · ${r.platform} · ${{draft:'草稿',published:'已发布',withdrawn:'已撤回'}[r.status]} · 灰度 ${r.rollout_percent}%`),el('p',{},r.notes))
   if(r.status==='published'){
    const form=el('form',{'aria-label':`v${r.version} 灰度范围`})
    const label=el('label',{},'灰度范围（%）')
    const input=el('input',{type:'number',name:'rollout_percent',min:'0',max:'100',step:'1',required:'',value:String(r.rollout_percent)})
    label.append(input)
    form.append(label,el('button',{type:'submit'},'保存灰度范围'))
    form.onsubmit=e=>{
     e.preventDefault()
     run(async()=>{
      if(!form.reportValidity())return
      const percent=Number(input.value)
      if(!Number.isInteger(percent)||percent<0||percent>100)throw new Error('灰度范围须为 0 至 100 的整数。')
      if(percent===r.rollout_percent){message('灰度范围未变更。');return}
      if(!confirm(`确认将 v${r.version} 灰度范围从 ${r.rollout_percent}% 调整为 ${percent}%？后续更新检查按新范围分发，已安装版本保持不变。`))return
      await call({action:'set_rollout',release_id:r.id,expected_rollout_percent:r.rollout_percent,rollout_percent:percent})
      await list()
      message(`v${r.version} 灰度范围已保存为 ${percent}%。`)
     })
    }
    article.append(form,el('p',{},'0% 暂停向新检查返回此版本。调整范围保留原安装包、版本号和账号更新权限。'))
   }
   if(r.status!=='withdrawn'){
    const button=el('button',{type:'button'},r.status==='draft'?'正式发布':'撤回版本')
    button.onclick=()=>run(async()=>{
     if(!confirm(r.status==='draft'?`确认发布 v${r.version}？符合权限和灰度范围的用户将收到更新提示。`:`确认撤回 v${r.version}？新的更新检查将停止返回此版本。`))return
     await call({action:r.status==='draft'?'publish':'withdraw',release_id:r.id})
     await list()
     message('版本状态已保存。')
    })
    article.append(button)
   }
   target.append(article)
  }
 }

 launch.onclick=()=>{dialog.showModal();$('#releases-title').focus();run(async()=>{tab('releases');await list()})}
 $('[data-close]').onclick=()=>dialog.close()
 dialog.querySelectorAll('[data-tab]').forEach(button=>button.onclick=()=>run(async()=>{tab(button.dataset.tab);if(button.dataset.tab==='releases')await list();if(button.dataset.tab==='permission'){const select=$('[name="user_id"]');select.replaceChildren(el('option',{value:''},'请选择用户'));for(const u of getUsers())select.append(el('option',{value:u.id},u.email))}if(button.dataset.tab==='stats'){const data=await call({action:'stats'});const target=$('#release-stats');target.replaceChildren();for(const [k,v] of Object.entries(data.counts))target.append(el('p',{},`${{available:'发现更新',downloaded:'下载完成',installed:'安装成功',failed:'更新失败'}[k]||k} ${v}`));for(const [v,count] of Object.entries(data.versions))target.append(el('p',{},`v${v} · ${count} 位最近上报用户`));target.append(el('p',{},`统计事件 ${data.sample_size} 条`))}}))
 $('#release-manifest').onchange=()=>run(async()=>{const file=$('#release-manifest').files[0];if(!file)return;const data=JSON.parse(await file.text());for(const k of ['version','title','source_commit','signer_thumbprint','notes'])if(Object.prototype.hasOwnProperty.call(data,k))$(`[name="${k}"]`).value=data[k]??'';message('构建元数据已导入，请选择对应安装包。')})
 $('#release-form').onsubmit=e=>{e.preventDefault();run(async()=>{const form=e.target;if(!form.reportValidity())return;const file=$('#release-package').files[0];if(!file||file.size<1||file.size>52428800||!file.name.toLowerCase().endsWith('.msi'))throw new Error('请选择 50 MB 以内的 MSI 安装包。');message('正在计算安装包校验信息…');const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());const sha256=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');const release=Object.fromEntries(new FormData(form));release.rollout_percent=Number(release.rollout_percent);release.mandatory=form.elements.mandatory.checked;release.size_bytes=file.size;release.sha256=sha256;release.signer_thumbprint=release.signer_thumbprint||null;const upload=await call({action:'upload',version:release.version});message('正在上传安装包，请保持页面打开…');const {error}=await supabase.storage.from('software-updates').uploadToSignedUrl(upload.path,upload.token,file,{contentType:'application/octet-stream'});if(error)throw error;release.storage_path=upload.path;await call({action:'save',release});tab('releases');await list();message('草稿已保存。确认内容后点击正式发布。')})}
 $('[name="user_id"]').onchange=()=>run(async()=>{const f=$('#update-permission-form');if(!f.elements.user_id.value)return;const {permission:p}=await call({action:'permission',read:true,user_id:f.elements.user_id.value});for(const k of ['enabled','permanent','allow_beta','allow_major'])f.elements[k].checked=p?p[k]:['enabled','allow_major'].includes(k);f.elements.expires_at.value=p?.expires_at?new Date(new Date(p.expires_at).getTime()-new Date(p.expires_at).getTimezoneOffset()*60000).toISOString().slice(0,16):'';message(p?'已读取该用户的更新权限。':'该用户当前随有效使用授权获得正式版更新。')})
 $('#update-permission-form').onsubmit=e=>{e.preventDefault();run(async()=>{const f=e.target;if(!f.reportValidity())return;const payload={action:'permission',user_id:f.elements.user_id.value,expires_at:f.elements.expires_at.value?new Date(f.elements.expires_at.value).toISOString():null};for(const k of ['enabled','permanent','allow_beta','allow_major'])payload[k]=f.elements[k].checked;if(payload.enabled&&!payload.permanent&&!payload.expires_at)throw new Error('请选择更新截止时间，或开启永久更新。');await call(payload);message('更新权限已保存。')})}
}
