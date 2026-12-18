from pathlib import Path
import json, os, shutil
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
OUTPUT=ROOT/'artifacts/verification'
OUTPUT.mkdir(parents=True,exist_ok=True)
BASE=os.environ.get('SHEETMIND_LAYOUT_TEST_URL','http://127.0.0.1:4174/')
results=[]
with sync_playwright() as pw:
 browser_path=os.environ.get('SHEETMIND_CHROME_PATH') or shutil.which('google-chrome') or shutil.which('chromium') or (r'C:\Program Files\Google\Chrome\Application\chrome.exe' if os.name=='nt' else None)
 browser=pw.chromium.launch(headless=True,**({'executable_path':browser_path} if browser_path else {}))
 for name,width,height in [('desktop',1440,1000),('mobile',390,844),('narrow_mobile',320,740)]:
  page=browser.new_page(viewport={'width':width,'height':height},device_scale_factor=1)
  errors=[]
  page.on('pageerror',lambda error: errors.append(str(error)))
  page.goto(BASE,wait_until='networkidle')
  page.screenshot(path=str(OUTPUT/f'final-{name}.png'),full_page=True)
  dimensions=page.evaluate('({viewport:innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth})')
  assert dimensions['document']<=width and dimensions['body']<=width,(name,dimensions)
  assert page.locator('h1').is_visible()
  assert not errors,errors
  results.append({'viewport':name,'width':width,'height':height,'dimensions':dimensions,'page_errors':errors,'result':'PASS'})
  page.close()
 browser.close()
(OUTPUT/'site-layout-results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(results,ensure_ascii=False,indent=2))
