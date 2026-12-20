from pathlib import Path
import json, sys, time, base64, datetime, os, shutil
from playwright.sync_api import sync_playwright
sys.stdout.reconfigure(encoding='utf-8')
ROOT=Path(__file__).resolve().parents[2]
BASE=os.environ.get('SHEETMIND_AUTH_TEST_URL','http://127.0.0.1:4174/')
VERIFIED='2026-12-01T00:00:00Z'
USERS=[
 {'id':'11111111-1111-4111-8111-111111111111','email':'person@example.test','active':True,'expires_at':None,'created_at':'2026-11-20T12:00:00Z'},
 {'id':'22222222-2222-4222-8222-222222222222','email':'sample@example.test','active':False,'expires_at':'2027-01-01T00:00:00Z','created_at':'2026-11-21T12:00:00Z'},
 {'id':'33333333-3333-4333-8333-333333333333','email':'unverified@example.test','active':True,'expires_at':None,'created_at':'2026-12-19T12:00:00Z','confirmed':False}]
def jwt(sub='11111111-1111-4111-8111-111111111111'):
 payload={'sub':sub,'exp':int(time.time())+3600,'email':'person@example.test','role':'authenticated'}
 part=base64.urlsafe_b64encode(json.dumps(payload,separators=(',',':')).encode()).decode().rstrip('=')
 head=base64.urlsafe_b64encode(b'{"alg":"none","typ":"JWT"}').decode().rstrip('=')
 return f'{head}.{part}.fixture'
ACCESS_TOKEN=jwt()
def session(user):
 return {'access_token':ACCESS_TOKEN,'token_type':'bearer','expires_in':3600,'expires_at':int(time.time())+3600,'refresh_token':'refresh-fixture','user':user}
def make_user(email='person@example.test',confirmed=True,uid='11111111-1111-4111-8111-111111111111'):
 return {'id':uid,'aud':'authenticated','role':'authenticated','email':email,'email_confirmed_at':VERIFIED if confirmed else None,'confirmed_at':VERIFIED if confirmed else None,'created_at':'2026-11-20T12:00:00Z','app_metadata':{'provider':'email','providers':['email']},'user_metadata':{}}
def run_case(browser, name, setup, actions):
 state={'case':name,'is_admin':False,'confirmed':True,'users':[dict(x) for x in USERS],'admin_requests':[],'password_updated':False,'page_errors':[]}
 context=browser.new_context(viewport={'width':1280,'height':900})
 page=context.new_page()
 page.on('pageerror',lambda err: state['page_errors'].append(str(err)))
 def unexpected_dialog(dialog):
  state['page_errors'].append('Unexpected browser dialog: '+dialog.type)
  dialog.dismiss()
 page.on('dialog',unexpected_dialog)
 def fulfill(route,status=200,body=None):
  route.fulfill(status=status,content_type='application/json',body=json.dumps(body or {}))
 def intercept(route):
  req=route.request; url=req.url; method=req.method; path=url.split('/auth/v1')[-1] if '/auth/v1' in url else url.split('/functions/v1')[-1]
  try: data=json.loads(req.post_data or '{}')
  except: data={}
  if '/auth/v1/signup' in url:
   if state.get('duplicate'): return fulfill(route,200,{'id':'11111111-1111-4111-8111-111111111111','email':data.get('email'),'email_confirmed_at':VERIFIED,'identities':[]})
   return fulfill(route,200,{'id':'11111111-1111-4111-8111-111111111111','email':data.get('email'),'confirmation_sent_at':VERIFIED})
  if '/auth/v1/verify' in url:
   state.setdefault('verifications',[]).append((data.get('email'), data.get('type')))
   if data.get('token')!='123456': return fulfill(route,400,{'code':'otp_expired','msg':'Token has expired or is invalid'})
   u=make_user(data.get('email','person@example.test'),True)
   return fulfill(route,200,session(u))
  if '/auth/v1/token' in url:
   if state.get('mixed_login_error') and 'refresh_token' not in url: return fulfill(route,400,{'code':'unknown_error','msg':'登录失败：network request failed'})
   if state.get('invalid_login') and 'refresh_token' not in url: return fulfill(route,400,{'code':'invalid_credentials','msg':'Invalid login credentials'})
   if 'refresh_token' in url: u=make_user(); return fulfill(route,200,session(u))
   u=make_user(data.get('email','person@example.test'),state['confirmed'])
   return fulfill(route,200,session(u))
  if '/auth/v1/recover' in url:
   state.setdefault('recovery_requests',[]).append(data.get('email'))
   if state.get('send_error'): return fulfill(route,429,{'code':'over_email_send_rate_limit','msg':'Email rate limit exceeded'})
   return fulfill(route,200,{})
  if '/auth/v1/logout' in url: return fulfill(route,204,{})
  if '/auth/v1/user' in url:
   if method=='PUT':
    state['updates']=state.get('updates',0)+1
    if state.get('weak_password'): return fulfill(route,422,{'code':'weak_password','msg':'weak_password'})
    state['password_updated']=data.get('password')=='updated-password-123' and req.headers.get('authorization')=='Bearer '+ACCESS_TOKEN
    return fulfill(route,200,make_user())
   return fulfill(route,200,make_user())
  if '/functions/v1/account-status' in url:
   return fulfill(route,200,{'active':state['is_admin'] or not state.get('pending',False) and not state.get('expired',False),'expires_at':'2020-01-01T00:00:00Z' if state.get('expired') else None if state.get('pending') or state['is_admin'] else '2027-01-01T00:00:00Z','is_admin':state['is_admin'],'reason':'pending_approval' if state.get('pending') else 'expired' if state.get('expired') else 'active'})
  if '/functions/v1/admin-users' in url:
   if data.get('action')=='reset_password':
    state['correct_reset']=data.pop('password',None)=='new-user-password-456'
    state['admin_requests'].append({'body':data,'authorization':req.headers.get('authorization')})
    if state.get('reset_error'): return fulfill(route,503,{'error':'password_reset_failed'})
    return fulfill(route,200,{'ok':True})
   state['admin_requests'].append({'body':data,'authorization':req.headers.get('authorization')})
   if data.get('action')=='list': return fulfill(route,200,{'users':[u for u in state['users'] if u.get('confirmed',True)]})
   if data.get('action')=='delete' and state.get('invalid_delete'): return fulfill(route,400,{'error':'invalid_request'})
   target=next((u for u in state['users'] if u['id']==data.get('user_id')),None)
   if target:
    action=data.get('action')
    if action=='suspend':target['active']=False
    elif action=='activate':target['active']=True
    elif action=='set_expiry':target['expires_at']=data.get('expires_at')
    elif action=='delete':
     if state.get('delete_error'): return fulfill(route,503,{'error':'account_delete_failed'})
     state['users'].remove(target)
   return fulfill(route,200,{'ok':True})
  return route.continue_()
 page.route('https://fixture.supabase.test/**',intercept)
 page.goto(BASE,wait_until='domcontentloaded')
 setup(state,page)
 actions(state,page)
 state['page_errors']=list(state['page_errors'])
 assert not state['page_errors'], state['page_errors']
 for entry in state['admin_requests']: entry['authorization']='[REDACTED]' if entry['authorization'] else None
 context.close()
 return state

def open_login(state,p): p.locator('[data-open-auth="login"]').first.click()
def test_auth_dialog_close(state,p):
 open_login(state,p); dialog=p.locator('#auth-dialog'); assert dialog.evaluate('(e)=>e.open'); p.locator('#auth-dialog .dialog-close').click(); dialog.wait_for(state='hidden',timeout=2000); assert not dialog.evaluate('(e)=>e.open')
 open_login(state,p); dialog.wait_for(state='visible'); p.keyboard.press('Escape'); dialog.wait_for(state='hidden',timeout=2000); assert not dialog.evaluate('(e)=>e.open')

def test_signup(state,p):
 p.locator('[data-open-auth="signup"]').first.click(); p.locator('#auth-email').fill('person@example.test'); assert not p.locator('#password-wrap').is_visible(); p.locator('#auth-submit').click(); p.locator('#otp-wrap').wait_for(state='visible'); assert '验证邮件已发送' in p.locator('#auth-message').inner_text(); assert p.locator('#password-wrap').is_visible() and p.locator('#confirm-password-wrap').is_visible(); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-password-confirm').fill('Password123!'); p.locator('#auth-password-toggle').click(); assert p.locator('#auth-password').get_attribute('type')=='text'; p.locator('#auth-password-toggle').click(); p.locator('#auth-otp').fill('123456'); p.locator('#auth-submit').click(); p.locator('#account-dialog').wait_for(state='visible'); assert p.locator('#account-email').inner_text()=='person@example.test'
def test_otp_failure(state,p):
 state['force_wrong_otp']=True; p.locator('[data-open-auth="signup"]').first.click(); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-submit').click(); p.locator('#otp-wrap').wait_for(state='visible'); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-password-confirm').fill('Password123!'); p.locator('#auth-otp').fill('000000'); p.locator('#auth-submit').click(); p.locator('#auth-message.error').get_by_text('验证码', exact=False).wait_for(); assert p.locator('#otp-wrap').is_visible()
def test_password_mismatch(state,p):
 p.locator('[data-open-auth="signup"]').first.click(); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-submit').click(); p.locator('#otp-wrap').wait_for(state='visible'); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-password-confirm').fill('Password124!'); p.locator('#auth-otp').fill('123456'); p.locator('#auth-submit').click(); assert '两次输入的密码不一致' in p.locator('#auth-message').inner_text()

def test_duplicate(state,p):
 state['duplicate']=True; p.locator('[data-open-auth="signup"]').first.click(); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-submit').click(); p.locator('#auth-message').get_by_text('该帐户已被注册').wait_for(); assert not p.locator('#otp-wrap').is_visible(); assert p.evaluate('(key)=>localStorage.getItem(key)', 'sheetmind.pending-signup-email') is None
def test_localized_validation(state,p):
 open_login(state,p); p.locator('#auth-email').fill('not-an-email'); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-submit').click(); assert '邮箱地址格式不正确' in p.locator('#auth-message').inner_text(); assert p.locator('#auth-dialog').evaluate('(e)=>e.open')

def test_invalid_login(state,p):
 state['invalid_login']=True; open_login(state,p); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-password').fill('WrongPassword123!'); p.locator('#auth-submit').click(); p.locator('#auth-message').get_by_text('邮箱或密码不正确').wait_for(); assert 'Invalid login credentials' not in p.locator('#auth-message').inner_text()

def test_mixed_language_error_uses_chinese_fallback(state,p):
 state['mixed_login_error']=True; open_login(state,p); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-password').fill('WrongPassword123!'); p.locator('#auth-submit').click(); p.locator('#auth-message').get_by_text('操作未完成').wait_for(); text=p.locator('#auth-message').inner_text(); assert 'network request failed' not in text and '登录失败：network' not in text

def request_code(state,p):
 open_login(state,p)
 p.locator('#auth-password').fill('unused-password')
 p.locator('#forgot-button').click()
 assert p.locator('#auth-title').inner_text()=='找回密码'
 assert not p.locator('#auth-password').is_visible() and not p.locator('#auth-password').input_value()
 p.locator('#auth-email').fill('person@example.test')
 p.locator('#auth-submit').click()

def set_password(state,p):
 p.locator('#auth-title').get_by_text('设置新密码').wait_for()
 assert p.locator('#auth-email').is_disabled() and not p.locator('#auth-otp').is_visible()
 p.locator('#auth-password').fill('updated-password-123')
 p.locator('#auth-password-confirm').fill('mismatch-password')
 p.locator('#auth-submit').click()
 assert '不一致' in p.locator('#auth-message').inner_text() and not state.get('updates')
 p.locator('#auth-password-confirm').fill('updated-password-123')
 p.locator('#auth-submit').click()
 p.locator('#auth-message').get_by_text('密码已更新').wait_for()
 assert state['password_updated'] and not p.locator('#auth-email').is_disabled()
 assert p.locator('#auth-password').get_attribute('autocomplete')=='current-password'
 assert p.locator('#auth-password').input_value()==p.locator('#auth-password-confirm').input_value()==''
 assert not p.evaluate('localStorage.getItem("sb-fixture-auth-token")') and not p.locator('#header-account').is_visible()

def test_forgot(state,p):
 request_code(state,p)
 otp=p.locator('#auth-otp'); otp.wait_for()
 assert p.locator('#auth-email').is_disabled() and p.locator('#resend-code').is_disabled()
 assert state['recovery_requests']==['person@example.test']
 assert not p.locator('#password-wrap').is_visible()
 for width,height in [(390,844),(320,480),(1280,900)]:
  p.set_viewport_size({'width':width,'height':height})
  assert p.locator('#auth-dialog').evaluate('el => el.scrollWidth<=el.clientWidth+1')
 otp.fill('12a'); p.locator('#auth-submit').click()
 assert '六位数字' in p.locator('#auth-message').inner_text() and not state.get('verifications')
 otp.fill('000000'); p.locator('#auth-submit').click()
 p.locator('#auth-message.error').get_by_text('验证码已过期').wait_for()
 assert otp.is_visible() and not state.get('updates')
 otp.fill('123456'); p.locator('#auth-submit').click()
 set_password(state,p)
 assert state['verifications']==[('person@example.test','recovery')]*2

def test_recovery_retry(state,p):
 p.clock.install()
 state['send_error']=True
 request_code(state,p)
 p.locator('#auth-message.error').get_by_text('频繁').wait_for()
 state['send_error']=False
 p.locator('#auth-submit').click(); p.locator('#auth-otp').wait_for()
 p.locator('#change-email').click(); p.locator('#auth-submit').click()
 assert len(state['recovery_requests'])==2 and p.locator('#resend-code').is_disabled()
 p.clock.fast_forward(61000)
 p.locator('#resend-code').click(); p.locator('#resend-code:disabled').get_by_text('秒后重发').wait_for()
 p.locator('#auth-submit:enabled').wait_for()
 assert len(state['recovery_requests'])==3
 p.locator('#auth-otp').fill('123456'); p.locator('#auth-submit').click()
 p.locator('#auth-password').wait_for()
 state['weak_password']=True
 for sel in ['#auth-password','#auth-password-confirm']: p.locator(sel).fill('updated-password-123')
 p.locator('#auth-submit').click(); p.locator('#auth-message.error').get_by_text('密码强度不足').wait_for()
 state['weak_password']=False
 p.locator('#auth-submit').click(); p.locator('#auth-message').get_by_text('密码已更新').wait_for()
 assert len(state['verifications'])==1 and state['password_updated']

def test_recovery_cancel(state,p):
 request_code(state,p)
 p.locator('#auth-otp').fill('123456'); p.locator('#auth-submit').click()
 p.locator('#auth-password').fill('will-not-save'); p.keyboard.press('Escape')
 p.locator('#auth-dialog').wait_for(state='hidden')
 open_login(state,p)
 assert not p.locator('#auth-password').input_value() and not state.get('updates')
 assert not p.evaluate('localStorage.getItem("sb-fixture-auth-token")')

def test_unverified(state,p):
 state['confirmed']=False; open_login(state,p); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-submit').click(); p.locator('#otp-wrap').wait_for(state='visible'); assert '请先验证邮箱' in p.locator('#auth-message').inner_text()
def test_normal(state,p):
 open_login(state,p); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-submit').click(); p.locator('#account-dialog').wait_for(state='visible'); assert p.locator('#open-admin').evaluate('(e)=>e.hidden')
 p.locator('#account-dialog .dialog-close').click(); p.locator('#account-dialog').wait_for(state='hidden'); assert p.locator('#header-account').is_visible(); assert p.locator('#header-login').evaluate('(e)=>e.hidden'); assert p.locator('#header-signup').evaluate('(e)=>e.hidden')
 p.reload(wait_until='domcontentloaded'); assert p.locator('#header-account').is_visible(); assert not p.locator('#account-dialog').evaluate('(e)=>e.open')
 p.locator('#header-account').click(); assert p.locator('#account-email').inner_text()=='person@example.test'; p.locator('#account-logout').click(); p.locator('#account-dialog').wait_for(state='hidden'); assert p.locator('#header-login').is_visible(); assert p.locator('#header-signup').is_visible(); assert p.locator('#header-account').evaluate('(e)=>e.hidden')
def open_admin(state,p):
 state['is_admin']=True
 open_login(state,p)
 p.locator('#auth-email').fill('person@example.test')
 p.locator('#auth-password').fill('Password123!')
 p.locator('#auth-submit').click()
 p.locator('#account-dialog').wait_for(state='visible')
 p.locator('#open-admin').click()
 p.locator('#admin-rows tr').nth(1).wait_for()
 assert p.locator('#admin-rows tr').count()==sum(u.get('confirmed', True) for u in state['users'])

def test_admin_layout(state,p):
 state['users'][0]['is_admin']=True
 state['users'][1].update(email='very.long.'+'a'*50+'@example.test',active=True,expires_at=None)
 for i in range(12):
  state['users'].append(dict(USERS[1],id=f'00000000-0000-4000-8000-{i:012}',email=f'user{i}@example.test'))
 open_admin(state,p)
 panel=p.locator('#admin-dialog')
 panel.evaluate('el => Promise.all(el.getAnimations().map(a => a.finished))')
 rows=p.locator('#admin-rows tr')
 assert rows.first.locator('button, input').count()==0
 assert rows.nth(1).locator('button').count()==5
 assert p.locator('#admin-count').inner_text()=='共 14 个账号'
 for width,height in [(1440,900),(1120,720),(768,850),(390,844),(320,480)]:
  p.set_viewport_size({'width':width,'height':height})
  problems=panel.evaluate("""el => {
    const checks = [el,...el.querySelectorAll('.admin-table-wrap, .admin-record, .admin-info strong, input, button')]
    return checks.filter(e => {
      const r = e.getBoundingClientRect()
      const control = e.matches('input,button')
      return r.left < 0 || r.right > innerWidth || e.scrollWidth > e.clientWidth + 1 ||
        (control && (r.height < 40 || parseFloat(getComputedStyle(e).fontSize) < 16)) ||
        (e.matches('strong') && parseFloat(getComputedStyle(e).fontSize) < 17)
    }).map(e => [e.tagName,e.className,e.id])
  }""")
  assert not problems,(width,problems)
  search=p.locator('#admin-search')
  y=search.bounding_box()['y']
  search.fill('very.long')
  assert rows.count()==1 and p.locator('#admin-count').inner_text()=='匹配 1 / 14'
  search.fill('no-match')
  assert '没有匹配的账号' in p.locator('#admin-rows').inner_text()
  assert abs(search.bounding_box()['y']-y)<1
  search.fill('')
  assert rows.count()==14
 p.locator('.admin-help summary').click()
 assert p.locator('.admin-help ul').is_visible()
 assert all(r['body']['action']=='list' for r in state['admin_requests'])
 p.locator('#admin-dialog .dialog-close').click()
 panel.wait_for(state='hidden',timeout=2000)

def test_admin(state,p):
 open_admin(state,p)
 assert 'unverified@example.test' not in p.locator('#admin-rows').inner_text()
 before=len(state['admin_requests']); p.locator('button[data-action="revoke"][data-id="11111111-1111-4111-8111-111111111111"]').click(); p.locator('#admin-message').get_by_text('该账号当前没有有效使用期限').wait_for(); assert len(state['admin_requests'])==before; assert p.locator('button[data-action="revoke"][data-id="11111111-1111-4111-8111-111111111111"]').inner_text()=='已撤销'
 p.locator('#admin-search').fill('sample@'); assert p.locator('#admin-rows tr').count()==1
 expiry=p.locator('[data-expiry="22222222-2222-4222-8222-222222222222"]'); expiry.fill('2027-02-03T04:05'); expected=p.evaluate("new Date('2027-02-03T04:05').toISOString()"); p.locator('button[data-action="save"][data-id="22222222-2222-4222-8222-222222222222"]').click(); p.wait_for_timeout(200); assert state['users'][1]['expires_at']==expected, (state['users'][1]['expires_at'],expected)
 p.locator('button[data-action="toggle"][data-id="22222222-2222-4222-8222-222222222222"]').click(); p.wait_for_timeout(200); assert state['users'][1]['active'] is True
 p.locator('[data-expiry="22222222-2222-4222-8222-222222222222"]').fill(''); before=len(state['admin_requests']); p.locator('button[data-action="save"][data-id="22222222-2222-4222-8222-222222222222"]').click(); p.wait_for_timeout(200); assert len(state['admin_requests'])==before; assert state['users'][1]['expires_at']==expected
 p.locator('button[data-action="revoke"][data-id="22222222-2222-4222-8222-222222222222"]').click(); p.wait_for_timeout(200); assert state['users'][1]['expires_at'] is None; assert '待管理员授权' in p.locator('#admin-rows').inner_text()
 p.locator('button[data-action="toggle"][data-id="22222222-2222-4222-8222-222222222222"]').click(); p.wait_for_timeout(200); assert state['users'][1]['active'] is False
 assert '已暂停' in p.locator('#admin-rows').inner_text()
 delete_button=p.locator('button[data-action="delete"][data-id="22222222-2222-4222-8222-222222222222"]')
 confirmation=p.locator('#delete-account-dialog')
 cancel=confirmation.get_by_role('button',name='取消')
 confirm=confirmation.get_by_role('button',name='删除账号')
 def open_confirmation():
  delete_button.click()
  confirmation.wait_for(state='visible',timeout=3000)
  confirmation.evaluate('el => Promise.all(el.getAnimations().map(a => a.finished))')
  assert confirmation.evaluate('el => el.matches(":modal")')
  assert cancel.evaluate('el => el === document.activeElement')
  assert p.locator('#delete-account-email').inner_text()=='sample@example.test'
  assert confirmation.get_attribute('aria-labelledby')=='delete-account-title'
  assert p.locator('#delete-account-description').is_visible()
  box=confirmation.bounding_box()
  viewport=p.viewport_size
  for start,dimension in [('x','width'),('y','height')]:
   assert box[start]>=0 and abs(box[start]+box[dimension]/2-viewport[dimension]/2)<1, box
  assert confirmation.evaluate('el => el.scrollWidth <= el.clientWidth')

 before=len(state['admin_requests'])
 for width,height,action in [(1280,900,'cancel'),(390,844,'Escape'),(320,480,'Enter')]:
  p.set_viewport_size({'width':width,'height':height})
  open_confirmation()
  if action=='cancel': cancel.click()
  else: p.keyboard.press(action)
  confirmation.wait_for(state='hidden',timeout=2000)
  assert p.locator('#admin-dialog').is_visible() and delete_button.evaluate('el => el === document.activeElement')
  assert len(state['admin_requests'])==before

 p.set_viewport_size({'width':1280,'height':900})
 for flag,expected_error in [('invalid_delete','请求参数有误'),('delete_error','账号删除失败')]:
  state[flag]=True
  open_confirmation()
  confirm.click()
  p.locator('#admin-message').get_by_text(expected_error).wait_for()
  assert 'invalid_request' not in p.locator('#admin-message').inner_text()
  assert delete_button.is_visible() and any(u['id']==delete_button.get_attribute('data-id') for u in state['users'])
  state[flag]=False

 open_confirmation()
 confirm.click()
 p.locator('#admin-message').get_by_text('账号已删除').wait_for()
 assert not any(u['id']=='22222222-2222-4222-8222-222222222222' for u in state['users'])
 deletions=[r['body']['user_id'] for r in state['admin_requests'] if r['body'].get('action')=='delete']
 assert deletions==['22222222-2222-4222-8222-222222222222']*3, deletions
 assert len(state['admin_requests'])>=5 and all(x['authorization']=='Bearer '+ACCESS_TOKEN for x in state['admin_requests']), state['admin_requests']
def test_expired(state,p):
 state['expired']=True; open_login(state,p); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-submit').click(); p.locator('#account-dialog').wait_for(state='visible'); assert p.locator('#account-state').inner_text()=='已到期'
def test_password_recovery(state,p):
 p.goto(BASE+'?recovery=1#type=recovery&access_token='+ACCESS_TOKEN+'&expires_in=3600&refresh_token=refresh-fixture&token_type=bearer',wait_until='domcontentloaded')
 set_password(state,p)

def test_incomplete_link(state,p):
 p.evaluate('(value)=>localStorage.setItem("sb-fixture-auth-token",JSON.stringify(value))',session(make_user()))
 p.goto(BASE+'?recovery=1#type=recovery',wait_until='domcontentloaded')
 p.locator('#auth-message').get_by_text('重置链接已失效').wait_for()
 assert not p.locator('#auth-password').is_visible() and not state.get('updates')

def test_admin_password(state,p):
 state['users'][0]['is_admin']=True
 open_admin(state,p)
 assert p.locator('[data-action="password"]').count()==1
 p.locator('#admin-search').fill('sample@')
 button=p.locator('[data-action="password"]'); button.click()
 modal=p.locator('#admin-password-dialog'); modal.wait_for()
 assert p.locator('#admin-password-email').inner_text()=='sample@example.test'
 for width,height in [(390,844),(320,480),(1280,900)]:
  p.set_viewport_size({'width':width,'height':height})
  assert modal.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
 password=p.locator('#admin-password'); confirm=p.locator('#admin-password-confirm')
 submit=p.locator('#admin-password-submit'); error=p.locator('#admin-password-message')
 password.fill('123'); submit.click(); assert '至少' in error.inner_text()
 password.fill('new-user-password-456'); confirm.fill('new-user-password-457'); submit.click()
 assert '不一致' in error.inner_text()
 p.locator('#admin-password-cancel').click(); modal.wait_for(state='hidden')
 assert not password.input_value() and not confirm.input_value()
 assert all(r['body']['action']=='list' for r in state['admin_requests'])
 button.click(); password.fill('new-user-password-456'); confirm.fill('new-user-password-456')
 state['reset_error']=True; submit.click(); error.get_by_text('重置密码失败').wait_for()
 state['reset_error']=False; submit.click(); modal.wait_for(state='hidden')
 assert not password.input_value() and not confirm.input_value()
 assert state['correct_reset'] and state['admin_requests'][-1]['authorization']=='Bearer '+ACCESS_TOKEN
 assert state['admin_requests'][-1]['body']=={'action':'reset_password','user_id':USERS[1]['id'],'email':USERS[1]['email']}
 assert '已重置 sample@example.test' in p.locator('#admin-message').inner_text()
 assert p.locator('#admin-search').input_value()=='sample@' and state['users'][1]==USERS[1]

def test_pending(state,p):
 state['pending']=True; open_login(state,p); p.locator('#auth-email').fill('person@example.test'); p.locator('#auth-password').fill('Password123!'); p.locator('#auth-submit').click(); p.locator('#account-dialog').wait_for(state='visible')
 assert p.locator('#account-state').inner_text()=='待管理员授权'
 assert '尚未设置' in p.locator('#account-expiry').inner_text()
 assert not p.locator('#open-admin').is_visible()

cases=[('pending_approval',lambda s,p:None,test_pending),('auth_dialog_close',lambda s,p:None,test_auth_dialog_close),('signup_success',lambda s,p:None,test_signup),('password_mismatch',lambda s,p:None,test_password_mismatch),('otp_failure',lambda s,p:None,test_otp_failure),('duplicate',lambda s,p:None,test_duplicate),('localized_validation',lambda s,p:None,test_localized_validation),('invalid_login',lambda s,p:None,test_invalid_login),('mixed_language_error',lambda s,p:None,test_mixed_language_error_uses_chinese_fallback),('forgot_password',lambda s,p:None,test_forgot),('unverified_login',lambda s,p:None,test_unverified),('normal_user',lambda s,p:None,test_normal),('admin_layout',lambda s,p:None,test_admin_layout),('admin_controls',lambda s,p:None,test_admin),('password_update',lambda s,p:None,test_password_recovery),('expired_account',lambda s,p:None,test_expired)]
cases.extend([(fn.__name__,lambda s,p:None,fn) for fn in (test_admin_password,test_recovery_retry,test_recovery_cancel,test_incomplete_link)])
with sync_playwright() as pw:
 browser_path=os.environ.get('SHEETMIND_CHROME_PATH') or shutil.which('google-chrome') or shutil.which('chromium') or (r'C:\Program Files\Google\Chrome\Application\chrome.exe' if os.name=='nt' else None)
 browser=pw.chromium.launch(headless=True,**({'executable_path':browser_path} if browser_path else {}))
 results=[]
 for name,setup,action in cases:
  try:
   result=run_case(browser,name,setup,action); result['result']='PASS'; results.append(result)
  except Exception as exc:
   results.append({'case':name,'result':'FAIL','error':str(exc)[:1000]})
 browser.close()
print(json.dumps(results,ensure_ascii=False,indent=2))
if any(x['result']!='PASS' for x in results): raise SystemExit(1)
report=Path(os.environ.get('SHEETMIND_AUTH_RESULTS_PATH',str(ROOT/'artifacts/verification/site-auth-regression.json')))
report.parent.mkdir(parents=True,exist_ok=True)
report.write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
