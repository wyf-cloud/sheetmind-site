import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)
const html = readFileSync(new URL('index.html', root), 'utf8')
const download = new URL('public/downloads/SheetMind-0.2.1.msi', root)
const checksum = readFileSync(new URL('public/downloads/SheetMind-0.2.1.msi.sha256', root), 'utf8').trim()
const metadata = JSON.parse(readFileSync(new URL('public/downloads/SheetMind-0.2.1.msi.json', root), 'utf8'))
const notes = readFileSync(new URL('public/downloads/v0.2.1.md', root), 'utf8')
const bytes = readFileSync(download)
const sha256 = createHash('sha256').update(bytes).digest('hex')

test('website download is the verified v0.2.1 release package', () => {
  assert.equal(statSync(download).size, 999424)
  assert.equal(sha256, 'fa632fd42ab77cb740de90f854cd1a8d7fc68741bce05bac188f1fe72c415dce')
  assert.equal(checksum, `${sha256}  SheetMind-0.2.1.msi`)
  assert.equal(metadata.version, '0.2.1')
  assert.equal(metadata.size_bytes, bytes.length)
  assert.equal(metadata.sha256, sha256)
  assert.match(html, /href="https:\/\/github\.com\/wyf-cloud\/sheetmind-site\/releases\/download\/v0\.2\.1\/SheetMind-0\.2\.1\.msi"/)
  assert.match(html, /href="https:\/\/github\.com\/wyf-cloud\/sheetmind-site\/releases\/download\/v0\.2\.1\/SheetMind-0\.2\.1\.msi\.sha256"/)
  assert.match(html, /href="\.\/downloads\/v0\.2\.1\.md"/)
  assert.doesNotMatch(html, /releases\/download\/v0\.1\.25-preview/)
})

test('page explains the current account, platform, write and update limits', () => {
  for (const text of [
    '账号授权支持最多 72 小时离线宽限',
    '临时网络或服务故障',
    '云端模型和联网搜索仍需网络',
    '32 位 WPS',
    '实验性功能',
    '未带 Authenticode 发布者签名',
    '具备对应更新许可',
    '用 @ 引用 Excel 或 CSV 文件',
    'SHA-256：',
  ]) assert.ok(html.includes(text), text)
  assert.match(notes, /最多 72 小时离线宽限/)
  assert.match(notes, /未带 Authenticode 发布者签名/)
})