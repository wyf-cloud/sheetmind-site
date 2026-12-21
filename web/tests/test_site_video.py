"""Browser regression for homepage video, also usable against production."""
from pathlib import Path
import json
import os
import shutil
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / 'artifacts/verification'
OUTPUT.mkdir(parents=True, exist_ok=True)
BASE = os.environ.get('SHEETMIND_VIDEO_TEST_URL', 'http://127.0.0.1:4174/')
results = []
with sync_playwright() as pw:
    browser_path = os.environ.get('SHEETMIND_CHROME_PATH') or shutil.which('google-chrome') or shutil.which('chromium') or (r'C:\Program Files\Google\Chrome\Application\chrome.exe' if os.name == 'nt' else None)
    browser = pw.chromium.launch(headless=True, **({'executable_path': browser_path} if browser_path else {}))
    for name, width, height in [('desktop', 1440, 1000), ('tablet', 1024, 900), ('small_tablet', 900, 900), ('mobile', 390, 844), ('narrow_mobile', 320, 740)]:
        page = browser.new_page(viewport={'width': width, 'height': height}, device_scale_factor=1)
        errors, media_requests = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: media_requests.append(request.url) if '.mp4' in request.url else None)
        page.goto(BASE, wait_until='networkidle')
        assert not media_requests, ('video downloaded before interaction', media_requests)
        film = page.locator('#sheetmind-film')
        assert film.get_attribute('preload') == 'none'
        assert film.evaluate('(v) => v.controls && v.playsInline && !v.autoplay && !v.muted')
        if width <= 800:
            page.locator('.menu-toggle').click()
        page.locator('.main-nav a[href="#product-film"]').click()
        page.wait_for_timeout(400)
        assert film.evaluate('(v) => { const r = v.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 }')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.locator('.site-header').evaluate('(h) => [...h.children].filter(e => getComputedStyle(e).display !== "none").every(e => { const a = e.getBoundingClientRect(), b = h.getBoundingClientRect(); return a.left >= b.left && a.right <= b.right })')
        assert page.evaluate('''async () => { const img = new Image(); img.src = document.querySelector('video').poster; await img.decode(); return img.naturalWidth === 1600 && img.naturalHeight === 900 }''')
        page.locator('.film-footer').scroll_into_view_if_needed()
        page.locator('#product-film').screenshot(path=str(OUTPUT / f'video-{name}.png'))
        film.evaluate('(v) => v.muted = true')
        film.evaluate('(v) => v.play()')
        page.wait_for_function('document.querySelector("video").currentTime > 0.25', timeout=45000)
        film.evaluate('(v) => v.pause()')
        metadata = film.evaluate('(v) => ({width:v.videoWidth, height:v.videoHeight, duration:v.duration, time:v.currentTime, error:v.error?.message || null})')
        assert metadata['width'] == 1920 and metadata['height'] == 1080, metadata
        assert abs(metadata['duration'] - 22.6) < 0.15 and metadata['error'] is None, metadata
        film.evaluate('(v) => v.currentTime = 10')
        page.wait_for_function('!document.querySelector("video").seeking && document.querySelector("video").currentTime >= 10')
        film.evaluate('(v) => v.play()')
        page.wait_for_function('document.querySelector("video").currentTime > 10.25')
        film.evaluate('(v) => v.pause()')
        if name == 'desktop':
            film.evaluate('(v) => v.requestFullscreen()')
            page.wait_for_function('document.fullscreenElement === document.querySelector("video")')
            page.evaluate('document.exitFullscreen()')
            film.evaluate('(v) => v.currentTime = v.duration - 0.4')
            film.evaluate('(v) => v.play()')
            page.wait_for_function('document.querySelector("video").ended', timeout=10000)
            film.evaluate('(v) => { v.currentTime = 0; return v.play() }')
            page.wait_for_function('document.querySelector("video").currentTime > 0.25')
            film.evaluate('(v) => v.pause()')
            original = page.locator('.film-footer a')
            assert original.get_attribute('href').endswith('SheetMind-4K-60fps.mp4')
            response = page.request.get(original.evaluate('(a) => a.href'), headers={'Range': 'bytes=0-1023'})
            assert response.status == 206, response.status
            assert len(response.body()) == 1024
        assert not errors, errors
        results.append({'viewport': name, 'result': 'PASS', 'metadata': metadata, 'deferred_loading': True, 'seek_and_resume': True, 'page_errors': errors})
        page.close()
    browser.close()
(OUTPUT / 'site-video-results.json').write_text(json.dumps({'url': BASE, 'results': results}, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(results, ensure_ascii=False, indent=2))
