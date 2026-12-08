#!/usr/bin/env node
// Fixed 960×540 SwiftShader views from a foundation report or the hotspots Markdown tables.
// node scripts/foundation-shots.mjs SOURCE [--world DIR] [--limit N] [--out DIR] [--before DIR] [--url LOCAL_URL]
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {extname, isAbsolute, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {chromium} from 'playwright'
import {preview} from 'vite'

export function readPoints(file) {
  const text = readFileSync(file, 'utf8')
  if (extname(file) === '.json') return JSON.parse(text).findings
  let columns = []
  const points = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map(cell => cell.trim().replace(/`/g, ''))
    if (cells.includes('x') && cells.includes('z')) {
      columns = cells
      continue
    }
    if (!columns.length || !/^-?\d/.test(cells[columns.indexOf('x')] ?? '')) continue
    const row = Object.fromEntries(columns.map((column, i) => [column, cells[i]]))
    const height = row.y ?? row['高 y'] ?? row['底面 m']
    points.push({
      id: row.id ?? `hotspot-${points.length + 1}`,
      x: Number(row.x),
      z: Number(row.z),
      ...(height === undefined ? {} : {y: Number(height)}),
    })
  }
  return points
}

function groundAt(world, manifest, x, z) {
  const tile = manifest.chunks.find(chunk => x >= chunk.x && x <= chunk.x + 256 && z >= chunk.z && z <= chunk.z + 256)
  if (!tile) throw Error(`Hotspot (${x}, ${z}) is outside the selected world`)
  const bytes = gunzipSync(readFileSync(resolve(world, tile.file)))
  const vertices = bytes.readUInt32LE(4),
    indices = bytes.readUInt32LE(8),
    collision = bytes.readUInt32LE(12)
  const image = bytes.readUInt32LE(16),
    triangles = bytes.readUInt32LE(20)
  const tail = 24 + 16900 + vertices * 9 + indices * 4 + collision + image + triangles * 18
  const offset = bytes.length >= tail + 8450 ? tail : 24
  const col = Math.round((x - tile.x) / 4),
    row = Math.round((z - tile.z) / 4)
  return bytes.readInt16LE(offset + (row * 65 + col) * 2) / 10
}

export function pointView(point, build) {
  const x = point.x + 4,
    z = point.z + 7,
    y = point.y + 1.7
  const yaw = Math.round((Math.atan2(4, 7) * 1800) / Math.PI) / 10
  return {
    mode: 'fly',
    x,
    y,
    z,
    lat: 25.28 - z / 110574,
    lon: 110.3 + x / (111320 * Math.cos((25.28 * Math.PI) / 180)),
    yaw,
    pitch: Math.round((Math.atan2(-1.7, Math.hypot(4, 7)) * 1800) / Math.PI) / 10,
    fov: 60,
    alt: y,
    heading: (360 - yaw) % 360,
    target: null,
    landmark_id: null,
    build,
  }
}

const escapeHtml = value =>
  String(value).replace(
    /[&<>"']/g,
    char =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char],
  )

function writeComparison(out, records, before, source, world) {
  const previous = before ? relative(out, before).replace(/\\/g, '/') : null
  const image = (path, label) =>
    `<figure><figcaption>${label}</figcaption><img src="${escapeHtml(path)}" width="960" height="540" loading="lazy" alt="${label}"></figure>`
  const rows = records
    .map(
      record =>
        `<section><h2>${escapeHtml(record.id)}</h2><div class="pair">${
          previous && existsSync(resolve(before, record.file)) ? image(`${previous}/${record.file}`, '修复前') : ''
        }${image(record.file, previous ? '本次结果' : '基线画面')}</div></section>`,
    )
    .join('\n')
  writeFileSync(
    resolve(out, 'index.html'),
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>地基修复视角对比</title>
<style>body{font-family:Inter,system-ui,sans-serif;margin:24px;background:#f5f5f3;color:#222}h1{font-size:24px}h2{font-size:18px}section{margin:32px 0}.pair{display:flex;gap:16px;flex-wrap:wrap}figure{margin:0;flex:1;min-width:320px}img{width:100%;height:auto;display:block}figcaption{margin-bottom:8px}p{overflow-wrap:anywhere}</style>
<h1>地基修复视角对比</h1><p>点表 ${escapeHtml(source)}<br>世界目录 ${escapeHtml(world)}<br>SwiftShader · 960×540</p>
${rows}</html>\n`,
  )
  writeFileSync(resolve(out, 'shots.json'), `${JSON.stringify({source, world, shots: records}, null, 2)}\n`)
}

async function main() {
  const args = process.argv.slice(2)
  const option = (name, fallback) => {
    const index = args.indexOf(name)
    return index < 0 ? fallback : args[index + 1]
  }
  const source = args[0] ?? 'docs/foundation-repair/hotspots.md'
  const world = resolve(option('--world', 'public/world'))
  const out = resolve(option('--out', 'captures/foundation'))
  const before = option('--before') ? resolve(option('--before')) : null
  const limit = Number(option('--limit', '20'))
  if (!Number.isInteger(limit) || limit < 1) throw Error('--limit must be a positive integer')
  const manifest = JSON.parse(readFileSync(resolve(world, 'manifest.json'), 'utf8'))
  const build = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim()
  const points = readPoints(source).slice(0, limit)
  if (!points.length) throw Error('No hotspot coordinates found')
  const prior = before ? JSON.parse(readFileSync(resolve(before, 'shots.json'), 'utf8')).shots : []
  const records = []
  mkdirSync(out, {recursive: true})
  let server, browser
  try {
    let base = option('--url')
    if (base && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname))
      throw Error('--url must address a local client')
    if (!base) {
      server = await preview({
        root: 'web',
        configFile: 'web/vite.config.ts',
        preview: {host: '127.0.0.1', port: 0, open: false},
      })
      base = `http://127.0.0.1:${server.httpServer.address().port}/`
    }
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    })
    const page = await browser.newPage({
      viewport: {width: 960, height: 540},
      deviceScaleFactor: 1,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(180000)
    await page.route('**/world/**', async route => {
      const pathname = decodeURIComponent(new URL(route.request().url()).pathname)
      const file = resolve(world, pathname.slice(pathname.indexOf('/world/') + 7))
      const path = relative(world, file)
      if (path.startsWith('..') || isAbsolute(path) || !existsSync(file)) {
        await route.fulfill({status: 404, body: 'World asset missing'})
        return
      }
      await route.fulfill({
        path: file,
        contentType: extname(file) === '.json' ? 'application/json' : 'application/octet-stream',
      })
    })
    await page.route('**/api/t', route => route.fulfill({status: 204}))
    await page.route('**/stats.rcpd.cc/**', route => route.fulfill({status: 204, body: ''}))
    page.on('pageerror', error => console.error(`[browser] ${error.stack ?? error.message}`))
    const used = new Set()
    for (const point of points) {
      if (![point.x, point.z].every(Number.isFinite)) throw Error(`Invalid coordinates for ${point.id}`)
      const id = String(point.id).replace(/[^a-zA-Z0-9_-]/g, '_')
      if (!id || used.has(id)) throw Error(`Duplicate or invalid hotspot id ${point.id}`)
      used.add(id)
      const old = prior.find(shot => shot.id === point.id)
      let view = old?.view
      if (!view && point.view) {
        const token = new URL(point.view).searchParams.get('view')
        view = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
      }
      const heightSource = Number.isFinite(point.y) ? 'point' : 'world-grid'
      if (!view)
        view = pointView(
          {...point, y: Number.isFinite(point.y) ? point.y : groundAt(world, manifest, point.x, point.z)},
          build,
        )
      const url = new URL(base)
      url.searchParams.set('verify', '')
      url.searchParams.set('flow', '0')
      url.searchParams.set('time', '12')
      url.searchParams.set('view', Buffer.from(JSON.stringify(view)).toString('base64url'))
      console.log(`Loading ${point.id}`)
      await page.goto(url.href, {waitUntil: 'domcontentloaded', timeout: 180000})
      await page.waitForFunction(
        pose => {
          const viewer = window.viewer
          if (!viewer?.stats.firstMs || [1, 2].includes(window.__loading?.level)) return false
          const p = viewer.camera.position
          return Math.hypot(p.x - pose.x, p.y - pose.y, p.z - pose.z) < 0.1
        },
        view,
        {timeout: 300000},
      )
      await page.waitForFunction(
        () => {
          const {stream, camera, manifest} = window.viewer
          return (
            stream.pending.size === 0 &&
            window.__loading?.level === 0 &&
            manifest.chunks.every(
              tile =>
                Math.hypot(tile.x + 128 - camera.position.x, tile.z + 128 - camera.position.z) > stream.radius ||
                stream.loaded.has(tile),
            )
          )
        },
        null,
        {timeout: 180000},
      )
      await page.waitForTimeout(500)
      const file = `${id}.jpg`
      await page.screenshot({path: resolve(out, file), type: 'jpeg', quality: 85})
      records.push({id: point.id, file, view, heightSource: old?.heightSource ?? heightSource})
      writeComparison(out, records, before, source, world)
      console.log(`Captured ${point.id} → ${resolve(out, file)}`)
    }
  } finally {
    await browser?.close()
    await server?.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
