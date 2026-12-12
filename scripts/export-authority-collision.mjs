// 用真实游戏（无头 Chromium + SwiftShader）导出出生点区域的 authority-collision/v1 包。
// 世界包必须已在 public/world（CI 从 release 下载并校验）。
import {mkdirSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

import {chromium} from 'playwright'
import {preview} from 'vite'

const outDir = resolve(process.argv[2] ?? 'authority-collision')
mkdirSync(outDir, {recursive: true})

// 复用已在跑的 vite dev（npm run dev）；没有 URL 时才自起 preview（需要先 build）。
const external = process.env.GLOL_URL
const server = external ? null : await preview({
  root: 'web',
  configFile: 'web/vite.config.ts',
  preview: {host: '127.0.0.1', port: 0, strictPort: false},
})
const base = external ?? `http://127.0.0.1:${server.httpServer.address().port}`
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--wasm-max-mem-pages=800'],
  })
  const page = await browser.newPage({viewport: {width: 720, height: 405}})
  const missing = new Set()
  page.on('response', response => {
    if (response.status() === 404) missing.add(response.url())
  })
  page.on('console', message => {
    if (message.type() === 'error') console.error('[page]', message.text())
  })
  await page.goto(`${base}/?mode=walk&verify&radius=48`, {waitUntil: 'domcontentloaded'})
  await page.waitForFunction(() => window.viewer?.walk?.active, null, {timeout: 180000})
  await page.waitForFunction(() => typeof window.viewer?.walk?.exportAuthorityCollision === 'function', null, {timeout: 60000})

  const result = await page.evaluate(async () => {
    const started = performance.now()
    // 碰撞流式加载是异步的：等它稳定后重试导出，而不是失败一次就放弃。
    // 先等碰撞流式稳定（三角形数 > 0 且连续 3 次不变），再导出一次。
    // 反复调用导出会触发 rebuild，反而把流式一直打回 pending。
    let stable = 0
    let previous = -1
    for (let attempt = 0; attempt < 120 && stable < 3; attempt++) {
      const stats = window.viewer.walk.collisionStats()
      const triangles = stats?.totalTriangles ?? 0
      stable = triangles > 0 && triangles === previous ? stable + 1 : 0
      previous = triangles
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    let pack
    const attempts = []
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        pack = await window.viewer.walk.exportAuthorityCollision({requireDetailed: true})
        break
      } catch (error) {
        attempts.push(String(error?.message ?? error))
        if (!/pending|Could not rebuild/i.test(String(error?.message))) throw error
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }
    if (!pack) throw new Error(`collision export never became ready (triangles=${previous}) attempts=${JSON.stringify(attempts)}`)
    return {
      pack,
      elapsedMs: performance.now() - started,
      position: window.viewer.walk.position,
      worldId: window.viewer.walk.authority?.worldId ?? null,
    }
  })

  const packPath = resolve(outDir, 'city-collision.json')
  writeFileSync(packPath, JSON.stringify(result.pack))
  const manifest = result.pack.manifest
  const bbox = manifest.bbox
  const index = {
    schema: 'glol-authority-worlds/v1',
    worldId: `glol-city-${manifest.version}`,
    models: {
      city: {
        pack: 'city-collision.json',
        bounds: {minX: bbox[0], maxX: bbox[1], minZ: bbox[2], maxZ: bbox[3]},
        spawn: {x: result.position.x, y: result.position.y, z: result.position.z, yaw: 0},
      },
    },
  }
  writeFileSync(resolve(outDir, 'index.json'), JSON.stringify(index, null, 2))
  for (const url of [...missing].slice(0, 10)) console.error('[404]', url)
  console.log(JSON.stringify({
    ok: true,
    packBytes: JSON.stringify(result.pack).length,
    colliders: result.pack.colliders.length,
    coverage: result.pack.coverage,
    elapsedMs: Math.round(result.elapsedMs),
    manifestSha256: result.pack.source?.manifestSha256,
  }, null, 2))
} finally {
  await browser?.close()
  if (server) await server.close()
}
