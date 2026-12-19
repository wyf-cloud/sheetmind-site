"""Browser regression for account typography, responsive layout and account actions.
Run against a fixture build with VITE_SUPABASE_URL=https://fixture.supabase.test.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64, json, os, shutil, sys, time
sys.stdout.reconfigure(encoding='utf-8')
ROOT = Path(__file__).resolve().parents[2]
BASE = os.environ.get('SHEETMIND_ACCOUNT_TEST_URL', 'http://127.0.0.1:4186/')
OUT = Path(os.environ.get('SHEETMIND_ACCOUNT_OUTPUT', str(ROOT/'artifacts/ui-review/account-redesign/verification')))
OUT.mkdir(parents=True, exist_ok=True)
USER = {'id': 'account-ui-test', 'aud': 'authenticated', 'role': 'authenticated', 'email': 'person@example.test', 'email_confirmed_at': '2026-12-01T00:00:00Z', 'confirmed_at': '2026-12-01T00:00:00Z', 'created_at': '2026-12-01T00:00:00Z', 'app_metadata': {'provider': 'email', 'providers': ['email']}, 'user_metadata': {}}

def session(user):
    def part(value): return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip('=')
    token = part({'alg': 'none', 'typ': 'JWT'})+'.'+part({'sub': user['id'], 'exp': int(time.time())+3600, 'role': 'authenticated'})+'.fixture'
    return {'access_token': token, 'token_type': 'bearer', 'expires_in': 3600, 'expires_at': int(time.time())+3600, 'refresh_token': 'account-ui-test-refresh', 'user': user}

CONTRAST = r"""() => {
  const selectors = ['.account-brand', '#account-title', '#account-email', '#account-role', '#account-state', '#account-expiry', '#account-hint', '.account-detail-row dt', '#open-admin', '#account-logout'];
  const rgb = value => (value.match(/[\d.]+/g) || []).map(Number);
  const lum = color => color.slice(0,3).map(c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4 }).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
  const background = node => { for (let el = node; el; el = el.parentElement) { const c = rgb(getComputedStyle(el).backgroundColor); if (c.length === 3 || c[3] === 1) return c; } throw new Error('No opaque account background'); };
  return selectors.flatMap(selector => [...document.querySelectorAll('#account-dialog '+selector)].filter(n => n.getClientRects().length).map(node => {
    const fg = rgb(getComputedStyle(node).color), bg = background(node), a = lum(fg), b = lum(bg);
    return {selector, text: node.textContent.trim(), foreground: fg, background: bg, ratio: Math.round((Math.max(a,b)+.05)/(Math.min(a,b)+.05)*100)/100};
  }));
}"""
results = []

def run_case(browser, name, status='active', width=1920, height=1080, email='person@example.test', action=None, capture=False):
    ctx=browser.new_context(viewport={'width':width,'height':height}, device_scale_factor=1)
    p=ctx.new_page(); p.set_default_timeout(6000)
    errors=[]; calls=[]; fail_status=False
    p.on('pageerror', lambda err: errors.append(str(err)))
    user=dict(USER, email=email)
    def fulfill(route, body=None, code=200): route.fulfill(status=code, content_type='application/json', body=json.dumps(body or {}))
    def intercept(route):
        nonlocal fail_status
        url=route.request.url; calls.append(url)
        if '/auth/v1/token' in url: return fulfill(route, session(user))
        if '/auth/v1/user' in url: return fulfill(route, user)
        if '/auth/v1/logout' in url: return fulfill(route, code=204)
        if '/functions/v1/account-status' in url:
            if fail_status: return fulfill(route, {'error':'test_connection_error'}, 503)
            return fulfill(route, {'active':status in ['active','admin'], 'reason':{'pending':'pending_approval','admin':'active'}.get(status,status), 'expires_at':None if status in ['admin','pending'] else '2020-01-01T00:00:00Z' if status=='expired' else '2027-01-01T00:00:00Z', 'is_admin': status=='admin'})
        if '/functions/v1/admin-users' in url: return fulfill(route, {'users':[]})
        return fulfill(route)
    ctx.route('https://fixture.supabase.test/**', intercept)
    # Keep visual tests independent of the availability of the external font CDN.
    ctx.route('https://fonts.googleapis.com/**', lambda route: route.fulfill(status=200,content_type='text/css',body=''))
    try:
        p.goto(BASE,wait_until='domcontentloaded')
        if p.locator('[data-open-auth="login"]').first.is_visible():
            p.locator('[data-open-auth="login"]').first.click()
        else:
            p.locator('[data-open-auth="signup"]').first.click()
            p.locator('[data-auth-mode="login"]').click()
        p.locator('#auth-email').fill(email)
        p.locator('#auth-password').fill('Account-ui-test-password!')
        p.locator('#auth-submit').click()
        panel=p.get_by_role('dialog', name='你的账号')
        panel.wait_for(state='visible')
        expected='active' if status=='admin' else status
        p.wait_for_function('(state)=>document.querySelector("#account-dialog").dataset.state===state', arg=expected)
        expected_text={'active':'正常使用','admin':'正常使用','pending':'待管理员授权','expired':'已到期','suspended':'已暂停'}[status]
        assert p.locator('#account-state').inner_text()==expected_text
        assert p.locator('#account-email').inner_text()==email
        assert p.locator('#open-admin').is_visible()==(status=='admin')
        assert p.locator('#account-state').get_attribute('style') is None, 'Account status has inline color'
        contrast=p.evaluate(CONTRAST)
        assert all(x['ratio']>=4.5 for x in contrast), contrast
        geometry=panel.evaluate('e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height,scroll:e.scrollWidth,client:e.clientWidth,viewport:innerWidth,page:document.documentElement.scrollWidth}}')
        assert geometry['x']>=0 and geometry['right']<=width+1 and geometry['y']>=0 and geometry['bottom']<=height+1, geometry
        assert geometry['scroll']<=geometry['client']+1 and geometry['page']<=width, geometry
        if capture:
            # Moving focus away from the close control lets the screenshot show its resting state.
            p.locator('#account-title').click()
            p.screenshot(path=str(OUT/f'{name}.png'))
            if geometry['height']<height-40: panel.screenshot(path=str(OUT/f'{name}-dialog.png'))
        if action=='escape':
            p.keyboard.press('Escape'); panel.wait_for(state='hidden'); assert not p.locator('#account-dialog').evaluate('(e)=>e.open')
        elif action=='close':
            p.locator('#account-dialog .dialog-close').click(); panel.wait_for(state='hidden')
        elif action=='keyboard':
            p.locator('#account-dialog .dialog-close').focus()
            for expected in ['open-admin', 'account-logout']:
                p.keyboard.press('Tab')
                assert p.evaluate('document.activeElement.id')==expected
                focus=p.evaluate('({width:getComputedStyle(document.activeElement).outlineWidth,style:getComputedStyle(document.activeElement).outlineStyle})')
                assert float(focus['width'].replace('px',''))>=2 and focus['style']=='solid',focus
            p.keyboard.press('Shift+Tab')
            assert p.evaluate('document.activeElement.id')=='open-admin'
            p.keyboard.press('Shift+Tab')
            assert p.locator('#account-dialog .dialog-close').evaluate('(e)=>e===document.activeElement')
        elif action=='logout':
            p.locator('#account-logout').click(); panel.wait_for(state='hidden')
            assert any('/auth/v1/logout' in url for url in calls)
        elif action=='admin':
            p.locator('#open-admin').click(); p.locator('#admin-dialog').wait_for(state='visible'); assert not panel.is_visible()
            assert any('/functions/v1/admin-users' in url for url in calls)
        elif action=='error':
            assert p.locator('#header-account').count(), 'Error reopening test requires account menu'
            p.locator('#account-dialog .dialog-close').click(); panel.wait_for(state='hidden'); fail_status=True
            p.locator('#header-account').click(); panel.wait_for(state='visible')
            p.wait_for_function('document.querySelector("#account-dialog").dataset.state==="error"')
            assert p.locator('#account-state').inner_text()=='状态暂时不可用'
            assert not p.locator('#open-admin').is_visible()
            contrast=p.evaluate(CONTRAST); assert all(x['ratio']>=4.5 for x in contrast),contrast
            p.screenshot(path=str(OUT/f'{name}.png'))
        assert not errors,errors
        result={'case':name,'result':'PASS','status':status,'viewport':[width,height],'min_text_contrast':min(x['ratio'] for x in contrast),'contrast':contrast,'geometry':geometry,'page_errors':errors}
    except Exception as exc:
        p.screenshot(path=str(OUT/f'failure-{name}.png'))
        result={'case':name,'result':'FAIL','error':str(exc),'page_errors':errors}
    finally: ctx.close()
    results.append(result)
    print(name+': '+result['result'], flush=True)

with sync_playwright() as pw:
    chrome=os.environ.get('SHEETMIND_CHROME_PATH') or shutil.which('google-chrome') or shutil.which('chromium') or (r'C:\Program Files\Google\Chrome\Application\chrome.exe' if os.name=='nt' else None)
    browser=pw.chromium.launch(headless=True, **({'executable_path':chrome} if chrome else {}))
    for label,width,height in [('desktop',1920,1080),('mobile',390,844),('narrow',320,740)]:
        for status in ['active','admin','pending','expired','suspended']:
            run_case(browser,f'{status}-{label}',status,width,height,capture=label!='narrow' or status=='admin')
    long_email='very.long.account.name.with.multiple.sections.and.details@subdomain.example.test'
    for label,width,height in [('narrow',320,740),('mobile',390,844),('tablet',768,1024),('short',1280,600),('short-mobile',320,480)]:
        run_case(browser,'long-email-'+label,'admin',width,height,email=long_email,capture=True)
    for action in ['escape','close','keyboard','logout','admin']:
        run_case(browser,'interaction-'+action,'admin',action=action)
    if os.environ.get('SHEETMIND_ACCOUNT_HAS_MENU')=='1': run_case(browser,'connection-error','admin',action='error')
    browser.close()
summary={'url':BASE,'passed':sum(r['result']=='PASS' for r in results),'failed':sum(r['result']=='FAIL' for r in results),'results':results}
(OUT/'account-dialog-results.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({k:v for k,v in summary.items() if k!='results'},ensure_ascii=False))
if summary['failed']: raise SystemExit(1)
