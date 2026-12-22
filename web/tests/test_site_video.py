"""Browser regression for homepage video, also usable against production."""
from pathlib import Path
import json
import os
import shutil
import asyncio
from playwright.async_api import async_playwright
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
        assert len(media_requests) == 1, ('expected automatic 1080p preload only', media_requests)
        assert 'sheetmind-1080p-60fps.mp4' in media_requests[0]
        film = page.locator('#sheetmind-film')
        assert film.get_attribute('preload') == 'none'
        page.wait_for_selector('.film-player[data-film-state=ready]', timeout=45000)
        assert film.evaluate('(v) => !v.controls && v.playsInline && !v.autoplay && !v.muted && v.paused && v.src.startsWith("blob:")')
        assert page.locator('.film-play').is_enabled()
        if width <= 800:
            page.locator('.menu-toggle').click()
        page.locator('.main-nav a[href="#product-film"]').click()
        page.wait_for_timeout(400)
        assert page.locator('.main-nav a[href="#tutorials"]').count() == 1
        assert page.locator('[data-tutorial-player]').count() == 4
        assert film.evaluate('(v) => { const r = v.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 }')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.locator('.site-header').evaluate('(h) => [...h.children].filter(e => getComputedStyle(e).display !== "none").every(e => { const a = e.getBoundingClientRect(), b = h.getBoundingClientRect(); return a.left >= b.left && a.right <= b.right })')
        assert page.evaluate('''async () => { const img = new Image(); img.src = document.querySelector('video').poster; await img.decode(); return img.naturalWidth === 1600 && img.naturalHeight === 900 }''')
        page.locator('.film-footer').scroll_into_view_if_needed()
        page.locator('#product-film').screenshot(path=str(OUTPUT / f'video-{name}.png'))
        film.evaluate('(v) => v.muted = true')
        page.locator('#product-film .film-play').click()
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
        assert len([url for url in media_requests if 'sheetmind-1080p-60fps.mp4' in url]) == 1, media_requests
        assert not errors, errors
        results.append({'viewport': name, 'result': 'PASS', 'metadata': metadata, 'complete_preload': True, 'seek_and_resume': True, 'page_errors': errors})
        page.close()
    browser.close()
(OUTPUT / 'site-video-results.json').write_text(json.dumps({'url': BASE, 'results': results}, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(results, ensure_ascii=False, indent=2))


async def loading_and_retry_regressions():
    """Hold a video response to verify gating, then play the Blob offline."""
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True, **({'executable_path': browser_path} if browser_path else {}))
        body = (ROOT / 'web/public/media/sheetmind-1080p-60fps.mp4').read_bytes()
        for fail_first in [False, True]:
            context = await browser.new_context(viewport={'width': 390, 'height': 844})
            page = await context.new_page()
            gate = asyncio.Event()
            requested = asyncio.Event()
            requests = []
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            async def serve(route):
                requests.append(route.request.url)
                if fail_first and len(requests) == 1:
                    await route.fulfill(status=503, body='temporary outage')
                    return
                requested.set()
                await gate.wait()
                await route.fulfill(status=200, content_type='video/mp4', body=body)
            await page.route('**/media/sheetmind-1080p-60fps.mp4', serve)
            await page.goto(BASE, wait_until='domcontentloaded')
            if fail_first:
                await page.wait_for_selector('#product-film .film-player[data-film-state=error]')
                assert await page.locator('#product-film .film-play').inner_text() == '重新加载'
                await page.locator('#product-film').screenshot(path=str(OUTPUT / 'video-error-mobile.png'))
                await page.locator('#product-film .film-play').click()
            await asyncio.wait_for(requested.wait(), timeout=15)
            print('Testing held download and retry=' + str(fail_first), flush=True)
            assert await page.locator('#product-film .film-player').get_attribute('data-film-state') == 'loading'
            assert await page.locator('#product-film .film-play').is_disabled()
            assert await page.locator('#sheetmind-film').evaluate('(v) => !v.controls && !v.getAttribute("src") && v.paused')
            await page.locator('#product-film').screenshot(path=str(OUTPUT / 'video-loading-mobile.png'))
            gate.set()
            await page.wait_for_selector('#product-film .film-player[data-film-state=ready]', timeout=45000)
            assert await page.locator('#sheetmind-film').evaluate('(v) => v.paused && v.src.startsWith("blob:")')
            await context.set_offline(True)
            await page.locator('#product-film .film-play').click()
            await page.wait_for_function('document.querySelector("video").currentTime > 0.5')
            if not fail_first:
                await page.locator('#sheetmind-film').evaluate('(v) => { window.filmBufferWaits = 0; v.addEventListener("waiting", () => window.filmBufferWaits++) }')
                await page.wait_for_function('document.querySelector("video").ended', timeout=35000)
                assert await page.evaluate('window.filmBufferWaits') == 0
            await page.locator('#sheetmind-film').evaluate('(v) => { v.pause(); v.currentTime = 20; return v.play() }')
            await page.wait_for_function('document.querySelector("video").ended', timeout=10000)
            await page.locator('#sheetmind-film').evaluate('(v) => { v.currentTime = 0; return v.play() }')
            await page.wait_for_function('document.querySelector("video").currentTime > 0.5')
            assert len(requests) == (2 if fail_first else 1), requests
            assert not errors, errors
            results.append({'scenario': 'failed_preload_retry' if fail_first else 'pending_preload', 'result': 'PASS', 'playback_gated': True, 'offline_seek_and_replay': True, 'requests': len(requests)})
            await context.close()
        await browser.close()

asyncio.run(loading_and_retry_regressions())
(OUTPUT / 'site-video-results.json').write_text(json.dumps({'url': BASE, 'results': results}, ensure_ascii=False, indent=2), encoding='utf-8')
print('Loading, retry and offline playback regressions PASS')
