import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync, openSync, readSync, closeSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { downloadFilm } from '../src/product-film.js'

const root = new URL('../', import.meta.url)
const html = readFileSync(new URL('index.html', root), 'utf8')
const media = (name) => new URL(`public/media/${name}`, root)

test('homepage exposes the film through navigation and the hero', () => {
  assert.equal((html.match(/href="#product-film"/g) || []).length, 2)
  assert.match(html, /id="product-film" aria-labelledby="product-film-title"/)
  assert.ok(html.indexOf('id="product-film"') < html.indexOf('id="capabilities"'))
})

test('player waits for a complete download and remains accessible', () => {
  const tag = html.match(/<video\b[^>]*>/)?.[0]
  assert.ok(tag)
  for (const attribute of ['data-src=', 'playsinline', 'preload="none"', 'aria-label=', 'aria-describedby=']) {
    assert.ok(tag.includes(attribute), attribute)
  }
  assert.doesNotMatch(tag, /\b(?:autoplay|muted|loop|controls)\b/)
  assert.doesNotMatch(html, /<source\b/)
  assert.match(html, /class="button button-accent film-play" disabled/)
  assert.match(html, /<progress[^>]+aria-label=/)
  assert.match(html, /id="film-status" role="status"/)
  assert.match(readFileSync(new URL('src/main.js', root), 'utf8'), /bindProductFilm\(\)/)
  assert.match(html, /data-src="\.\/media\/sheetmind-1080p-60fps.mp4"/)
})

test('tutorials keep the requested order and use the same preload gate', () => {
  const cards = [...html.matchAll(/<div class="film-player tutorial-video-player"[^>]*data-tutorial-player[\s\S]*?<video[^>]+data-src="([^"]+)"[^>]+poster="([^"]+)"[^>]*>/g)]
  assert.deepEqual(cards.map(match => match[1]), [
    './media/tutorials/sheetmind-tutorial-01-install-login.mp4',
    './media/tutorials/sheetmind-tutorial-02-deepseek-api.mp4',
    './media/tutorials/sheetmind-tutorial-03-deepseek-key.mp4',
    './media/tutorials/sheetmind-tutorial-04-features.mp4',
  ])
  assert.equal(cards.length, 4)
  for (const match of cards) {
    const tag = match[0].match(/<video\b[^>]*>/)?.[0]
    assert.ok(tag)
    assert.ok(tag.includes('playsinline'))
    assert.ok(tag.includes('preload="none"'))
    assert.doesNotMatch(tag, /\b(?:autoplay|muted|loop|controls)\b/)
  }
  assert.match(readFileSync(new URL('src/main.js', root), 'utf8'), /bindProductTutorials\(\)/)
  assert.match(readFileSync(new URL('src/product-film.js', root), 'utf8'), /cachePrefix: 'sheetmind-tutorial-cache'/)
})

test('all published film assets exist and the streaming copy stays below 12 MiB', () => {
  for (const path of html.matchAll(/(?:src|poster|href)="\.\/media\/([^"<>]+)"/g)) {
    assert.ok(statSync(media(path[1])).size > 0, path[1])
  }
  const size = statSync(media('sheetmind-1080p-60fps.mp4')).size
  assert.ok(size < 12 * 1024 * 1024)
  const poster = readFileSync(media('sheetmind-film-poster.jpg'))
  assert.equal(poster.readUInt16BE(0), 0xffd8)
})

test('streaming MP4 has its metadata before media for progressive playback', () => {
  const path = media('sheetmind-1080p-60fps.mp4')
  const file = openSync(fileURLToPath(path), 'r')
  const boxes = []
  try {
    let offset = 0
    const length = statSync(path).size
    while (offset + 8 <= length) {
      const header = Buffer.alloc(16)
      readSync(file, header, 0, 16, offset)
      let size = header.readUInt32BE(0)
      const type = header.toString('ascii', 4, 8)
      if (size === 1) size = Number(header.readBigUInt64BE(8))
      if (size === 0) size = length - offset
      assert.ok(size >= 8 && offset + size <= length)
      boxes.push(type)
      offset += size
    }
    assert.equal(offset, length)
  } finally {
    closeSync(file)
  }
  assert.ok(boxes.indexOf('moov') >= 0)
  assert.ok(boxes.indexOf('mdat') > boxes.indexOf('moov'))
})


test('downloader reports progress and waits until the final chunk', async () => {
  let stream
  let resolved = false
  const progress = []
  const body = new ReadableStream({ start(controller) { stream = controller } })
  const result = downloadFilm('/film.mp4', {
    fetchImpl: async () => new Response(body, { headers: { 'content-length': '4' } }),
    onProgress: (...values) => progress.push(values),
  }).then(blob => { resolved = true; return blob })
  stream.enqueue(new Uint8Array([1, 2]))
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(resolved, false)
  assert.deepEqual(progress, [[2, 4]])
  stream.enqueue(new Uint8Array([3, 4]))
  stream.close()
  const blob = await result
  assert.equal(blob.type, 'video/mp4')
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 4])
  assert.deepEqual(progress.at(-1), [4, 4])
})

test('downloader accepts responses without content-length', async () => {
  const blob = await downloadFilm('/film.mp4', {
    fetchImpl: async () => new Response(new Uint8Array([1, 2, 3])),
  })
  assert.equal(blob.size, 3)
})

test('downloader rejects HTTP failures, empty and truncated files', async () => {
  for (const response of [
    new Response('missing', { status: 404 }),
    new Response(new Uint8Array()),
    new Response(new Uint8Array([1]), { headers: { 'content-length': '2' } }),
  ]) {
    await assert.rejects(downloadFilm('/film.mp4', { fetchImpl: async () => response }))
  }
})

test('downloader stops an idle request and respects cancellation', async () => {
  const hangingFetch = async (_, { signal }) => new Promise((_, reject) => {
    const fail = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal.aborted) fail()
    else signal.addEventListener('abort', fail, { once: true })
  })
  await assert.rejects(downloadFilm('/film.mp4', { fetchImpl: hangingFetch, idleTimeout: 15 }), { name: 'AbortError' })
  const controller = new AbortController()
  const result = downloadFilm('/film.mp4', { signal: controller.signal, fetchImpl: hangingFetch })
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
})
