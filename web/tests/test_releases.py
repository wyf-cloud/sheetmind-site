"""Version administration browser regression against a fixture build."""
from pathlib import Path
import base64,json,os,shutil,subprocess,sys,time
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'artifacts/verification';OUT.mkdir(parents=True,exist_ok=True)
BASE='http://127.0.0.1:4178/'
UID='11111111-1111-4111-8111-111111111111'
RID='22222222-2222-4222-8222-222222222222'
def encode(v):return base64.urlsafe_b64encode(json.dumps(v).encode()).decode().rstrip('=')
TOKEN=encode({'alg':'none'})+'.'+encode({'sub':UID,'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture'
user={'id':UID,'email':'admin@example.test','aud':'authenticated','role':'authenticated','email_confirmed_at':'2026-01-01T00:00:00Z','confirmed_at':'2026-01-01T00:00:00Z','app_metadata':{'provider':'email'},'user_metadata':{}}
session={'access_token':TOKEN,'refresh_token':'refresh-fixture','expires_in':3600,'expires_at':int(time.time())+3600,'token_type':'bearer','user':user}
server=subprocess.Popen([sys.executable,'-m','http.server','4178','--bind','127.0.0.1','--directory',str(ROOT/'artifacts/update-web-ui')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
checks=[]
def check(name,ok):checks.append({'name':name,'ok':bool(ok)});assert ok,name
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(headless=True,executable_path=shutil.which('google-chrome') or r'C:\Program Files\Google\Chrome\Application\chrome.exe')
  for width in [1440,900,390]:
   def sample(source, hours, ok=True):
    return dict(source=source,checked_at=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(time.time()-3600*hours)),profiles_ok=True,sessions_ok=ok,releases_ok=True,stable_version='0.2.1',duration_ms=46,ok=ok)
   records=[sample('push',9)];health_calls=[];offline=False
   calls=[];errors=[];releases=[];permission=None
   context=browser.new_context(viewport={'width':width,'height':960})
   page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
   def fulfill(route,body,status=200):route.fulfill(status=status,content_type='application/json',body=json.dumps(body))
   def intercept(route):
    nonlocal_dummy=None
    req=route.request;url=req.url
    if req.method=='OPTIONS':return route.fulfill(status=204,headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'})
    if '/auth/v1/token' in url:return fulfill(route,session)
    if '/auth/v1/user' in url:return fulfill(route,user)
    if '/functions/v1/account-status' in url:return fulfill(route,{'active':True,'is_admin':True,'email':user['email'],'expires_at':None})
    if '/functions/v1/admin-users' in url:return fulfill(route,{'users':[{'id':UID,'email':'person@example.test','active':True,'is_admin':False,'expires_at':'2027-12-31T00:00:00Z','created_at':'2026-12-01T00:00:00Z'}]})
    if '/functions/v1/system-health' in url:
     action=req.post_data_json['action'];health_calls.append(action)
     if offline:return fulfill(route,{'error':'health_unavailable'},503)
     if action=='check':
      records.insert(0,sample('manual',0));return fulfill(route,{'check':records[0]})
     return fulfill(route,{'checks':records})
    if '/functions/v1/software-updates' in url:
     data=req.post_data_json;calls.append(data);a=data['action']
     if a=='list':return fulfill(route,{'releases':releases})
     if a=='upload':return fulfill(route,{'path':'packages/0.2.0/test.msi','token':'upload-test'})
     if a=='save':releases.append(dict(data['release'],id=RID,status='draft'));return fulfill(route,{'release':releases[-1]})
     if a in ['publish','withdraw']:
      releases[0]['status']='published' if a=='publish' else 'withdrawn';return fulfill(route,{'ok':True})
     if a=='permission':return fulfill(route,{'permission':None} if data.get('read') else {'ok':True})
     if a=='stats':return fulfill(route,{'counts':{'downloaded':3,'installed':2,'failed':1},'versions':{'0.2.0':2},'sample_size':6})
    if '/storage/v1/object/upload/sign/' in url:return fulfill(route,{'Key':'software-updates/packages/0.2.0/test.msi'})
    return fulfill(route,{})
   page.route('https://fixture.supabase.test/**',intercept)
   page.goto(BASE,wait_until='domcontentloaded');page.locator('[data-open-auth="login"]').first.evaluate('(e)=>e.click()');page.locator('#auth-email').fill('admin@example.test');page.locator('#auth-password').fill('Password123!');page.locator('#auth-submit').click();page.locator('#account-dialog').wait_for(state='visible');page.locator('#open-admin').click();page.locator('#admin-rows tr').first.wait_for()
   check(f'{width} admin toolbar fits',page.locator('.admin-toolbar').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth'))
   page.wait_for_timeout(650)
   page.screenshot(path=str(OUT/f'admin-health-{width}.png'))
   page.locator('#open-health').click();panel=page.locator('#health-dialog')
   panel.get_by_text('定时检查已超时',exact=True).wait_for();check(f'{width} detects missed first schedule',True)
   records[:]=[sample('schedule',1,False),sample('schedule',7)]
   panel.locator('[data-refresh]').click();panel.get_by_text('最近检查异常',exact=True).wait_for()
   panel.locator('[data-check]').click();panel.get_by_text('上次定时检查异常',exact=True).wait_for()
   check(f'{width} manual success preserves timed failure',health_calls==['history','usage','history','usage','check','history','usage'] and panel.locator('tbody tr').count()==3 and '50.0%' in panel.inner_text())
   records.insert(0,sample('schedule',0));panel.locator('[data-refresh]').click();panel.get_by_text('检查正常',exact=True).wait_for()
   check(f'{width} monitor fits',panel.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth') and 'v0.2.1' in panel.inner_text() and '文件存储' in panel.inner_text() and '出网流量' in panel.inner_text())
   page.screenshot(path=str(OUT/f'health-{width}.png'))
   offline=True;panel.locator('[data-refresh]').click();panel.get_by_text('暂时无法确认',exact=False).wait_for()
   check(f'{width} data hidden on failed refresh',not panel.locator('section').is_visible())
   panel.locator('[data-close]').click();panel.wait_for(state='hidden');page.locator('#open-releases').click()
   dialog=page.locator('#releases-dialog');dialog.wait_for();page.get_by_text('还没有版本。请先创建版本草稿。',exact=True).wait_for()
   check(f'{width} empty state',True)
   page.locator('[data-tab="editor"]').click();form=page.locator('#release-form')
   form.locator('[name="version"]').fill('0.2.0');form.locator('[name="title"]').fill('表格 AI 助手 0.2.0');form.locator('[name="source_commit"]').fill('b'*40);form.locator('[name="signer_thumbprint"]').fill('');form.locator('[name="notes"]').fill('新增版本提醒与权限管理。');page.locator('#release-package').set_input_files({'name':'test.msi','mimeType':'application/octet-stream','buffer':b'fixture-package'})
   dialog.evaluate('(e)=>e.scrollTop=0');page.screenshot(path=str(OUT/f'releases-editor-{width}.png'))
   check(f'{width} dialog fits viewport',dialog.evaluate('(e)=>e.getBoundingClientRect().left>=0 && e.getBoundingClientRect().right<=innerWidth+1'))
   form.locator('button[type="submit"]').click();page.get_by_text('草稿已保存。确认内容后点击正式发布。',exact=True).wait_for()
   check(f'{width} upload creates draft with checksum',any(c['action']=='save' and len(c['release']['sha256'])==64 and c['release']['signer_thumbprint'] is None for c in calls))
   page.get_by_role('button',name='正式发布',exact=True).click();page.get_by_text('版本状态已保存。',exact=True).wait_for();check(f'{width} publish action',releases[0]['status']=='published')
   dialog.evaluate('(e)=>e.scrollTop=0');page.screenshot(path=str(OUT/f'releases-list-{width}.png'))
   page.get_by_role('button',name='撤回版本',exact=True).click();page.wait_for_function("document.querySelector('#release-list').textContent.includes('已撤回')");check(f'{width} withdraw action',releases[0]['status']=='withdrawn')
   page.locator('[data-tab="permission"]').click();p=page.locator('#update-permission-form');p.locator('[name="user_id"]').select_option(UID);page.get_by_text('该用户当前随有效使用授权获得正式版更新。',exact=True).wait_for();p.locator('[name="permanent"]').check();p.locator('[name="allow_beta"]').check();p.locator('button[type="submit"]').click();page.get_by_text('更新权限已保存。',exact=True).wait_for();check(f'{width} permission independent fields',any(c['action']=='permission' and c.get('permanent') and c.get('allow_beta') for c in calls))
   page.locator('[data-tab="stats"]').click();page.get_by_text('安装成功 2',exact=True).wait_for();check(f'{width} installation stats',True);check(f'{width} no script errors',not errors)
   page.keyboard.press('Escape');dialog.wait_for(state='hidden');check(f'{width} Escape closes dialog',True)
   context.close()
  browser.close()
finally:server.terminate();server.wait(timeout=10)
(OUT/'releases-browser.json').write_text(json.dumps({'checks':checks,'ok':all(c['ok'] for c in checks)},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(checks,ensure_ascii=False,indent=2))
