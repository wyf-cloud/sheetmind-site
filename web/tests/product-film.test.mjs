import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync, openSync, readSync, closeSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const html = readFileSync(new URL('index.html', root), 'utf8')
const media = (name) => new URL(`public/media/${name}`, root)

test('homepage exposes the film through navigation and the hero', () => {
  assert.equal((html.match(/href="#product-film"/g) || []).length, 2)
  assert.match(html, /id="product-film" aria-labelledby="product-film-title"/)
  assert.ok(html.indexOf('id="product-film"') < html.indexOf('id="capabilities"'))
})

test('native player is accessible, inline and click-to-play', () => {
  const tag = html.match(/<video\b[^>]*>/)?.[0]
  assert.ok(tag)
  for (const attribute of ['controls', 'playsinline', 'preload="none"', 'aria-label=', 'aria-describedby=']) {
    assert.ok(tag.includes(attribute), attribute)
  }
  assert.doesNotMatch(tag, /\b(?:autoplay|muted|loop)\b/)
  assert.match(html, /src="\.\/media\/sheetmind-1080p-60fps.mp4" type="video\/mp4"/)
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
