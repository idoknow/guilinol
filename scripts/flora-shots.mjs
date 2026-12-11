// Roadside-plant screenshots (IDOK-1228, docs/trees.md「验收」).
// node scripts/flora-shots.mjs <outDir> <url> [views.json]
// views: [{id,x,z,y?,dx,dz,h?,pitch?,fov?}]  camera at (x, ground+h, z) looking toward (dx,dz); without a file,
// the 中山中路 median and verge views below. Real GPU headless by default, SWIFT=1 for SwiftShader.
import {readFileSync, mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {chromium} from 'playwright'
const [out, base, viewsFile] = process.argv.slice(2)
const world = resolve(process.env.WORLD ?? 'public/world')
const manifest = JSON.parse(readFileSync(resolve(world, 'manifest.json'), 'utf8'))
function groundAt(x, z) {
  const tile = manifest.chunks.find(c => x >= c.x && x <= c.x + 256 && z >= c.z && z <= c.z + 256)
  const b = gunzipSync(readFileSync(resolve(world, tile.file)))
  const v = b.readUInt32LE(4),
    i = b.readUInt32LE(8),
    col = b.readUInt32LE(12),
    img = b.readUInt32LE(16),
    tri = b.readUInt32LE(20)
  const tail = 24 + 16900 + v * 9 + i * 4 + col + img + tri * 18
  const off = b.length >= tail + 8450 ? tail : 24
  return b.readInt16LE(off + (Math.round((z - tile.z) / 4) * 65 + Math.round((x - tile.x) / 4)) * 2) / 10
}
const views = viewsFile
  ? JSON.parse(readFileSync(viewsFile, 'utf8'))
  : [
      {id: 'zs-median-low', x: -976, z: 150, dx: 0.32, dz: -0.95, h: 1.7, pitch: -6},
      {id: 'zs-median-high', x: -990, z: 190, dx: 0.32, dz: -0.95, h: 9, pitch: -22},
      {id: 'zs-verge-close', x: -972.3, z: 78.5, dx: 0.16, dz: -0.99, h: 1.7, pitch: -12},
    ]
mkdirSync(out, {recursive: true})
const gpuArgs = process.env.SWIFT
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu']
const browser = await chromium.launch({channel: process.env.SWIFT ? undefined : 'chromium', args: gpuArgs})
const W = Number(process.env.W ?? 1280),
  H = Number(process.env.H ?? 720)
const page = await browser.newPage({viewport: {width: W, height: H}, deviceScaleFactor: 1, serviceWorkers: 'block'})
page.setDefaultTimeout(300000)
await page.route('**/api/t', r => r.fulfill({status: 204}))
await page.route('**/stats.rcpd.cc/**', r => r.fulfill({status: 204, body: ''}))
page.on('pageerror', e => console.error('[browser]', e.message))
page.on('console', m => {
  if (process.env.CONSOLE || /view|视角/i.test(m.text())) console.log('[console]', m.text().slice(0, 160))
})
await page.addInitScript(() => {
  try {
    localStorage.setItem(
      'glol.avatar.v1',
      JSON.stringify({
        v: 1,
        body: 'm',
        skin: 1,
        face: 0,
        brows: 0,
        eyes: 0,
        hair: 'm_crop',
        hairColor: 1,
        look: 'basic',
        outfit: {
          top: 'top_daily_breton',
          bottom: 'bottom_daily_cream_straight',
          shoes: 'shoes_default_sneaker',
          hat: 'hat_none',
          bag: 'bag_none',
        },
        createdAt: 1796860800000,
      }),
    )
  } catch {}
})
for (const v of views) {
  const y = (v.y ?? groundAt(v.x, v.z)) + (v.h ?? 1.7)
  const yaw = (Math.atan2(-v.dx, -v.dz) * 180) / Math.PI
  const view = {
    mode: 'fly',
    x: v.x,
    y,
    z: v.z,
    lat: 25.28 - v.z / 110574,
    lon: 110.3 + v.x / (111320 * Math.cos((25.28 * Math.PI) / 180)),
    yaw,
    pitch: v.pitch ?? -8,
    fov: v.fov ?? 60,
    alt: y,
    heading: (360 - yaw) % 360,
    target: null,
    landmark_id: null,
    build: '0'.repeat(40),
  }
  const url = new URL(base)
  url.searchParams.set('verify', '')
  url.searchParams.set('flow', '0')
  url.searchParams.set('time', String(v.time ?? 15))
  url.searchParams.set('view', Buffer.from(JSON.stringify(view)).toString('base64url'))
  if (v.extra) for (const [k, val] of Object.entries(v.extra)) url.searchParams.set(k, val)
  const t0 = Date.now()
  await page.goto(url.href, {waitUntil: 'domcontentloaded'})
  // Fixed-time capture: write a frame every STEP seconds so a slow machine still leaves a picture behind.
  const step = Number(process.env.STEP ?? 15),
    total = Number(process.env.TOTAL ?? 75)
  let settled = 0
  for (let t = step; t <= total && settled < 2; t += step) {
    await page.waitForTimeout(step * 1000)
    const st = await page
      .evaluate(() => ({
        gl: window.viewer?.renderer?.getContext?.()?.getParameter?.(0x1f01),
        first: window.viewer?.stats?.firstMs,
        p: window.viewer?.stream?.pending?.size,
        l: window.viewer?.stream?.loaded?.size,
        lv: window.__loading?.level,
      }))
      .catch(e => ({err: String(e).slice(0, 80)}))
    await page.screenshot({path: resolve(out, `${v.id}.jpg`), type: 'jpeg', quality: 86})
    console.log(v.id, `${t}s`, JSON.stringify(st))
    settled = st.lv === 0 && st.p === 0 ? settled + 1 : 0
  }
  console.log(`${v.id} ok ${((Date.now() - t0) / 1000).toFixed(0)}s`)
}
await browser.close()
