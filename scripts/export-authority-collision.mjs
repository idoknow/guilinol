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
    // 碰撞流式加载是异步的，而且极慢：SwiftShader 下出生点 400m 内 12 个地标
    // 要 ~90 秒才从 pending 收敛到 0，中间还会因为更远的地标进入范围而回升。
    // 导出条件必须是 pending 真正为 0（tile + 地标），而不是“三角形数看起来很稳”。
    // 每次导出都会先 rebuildOrdered（主线程重建整个 Rapier 世界），所以只导一次。
    const sample = () => window.viewer.walk.collisionPending?.()
    let idle = 0
    let last = sample()
    const deadline = performance.now() + 200000
    while (performance.now() < deadline && idle < 4) {
      const counts = sample()
      last = counts
      idle = counts && counts.tiles === 0 && counts.landmarks === 0 ? idle + 1 : 0
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    if (!last || last.tiles || last.landmarks) {
      throw new Error(`collision streaming never settled: ${JSON.stringify(last)}`)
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
        await new Promise(resolve => setTimeout(resolve, 5000))
      }
    }
    if (!pack) throw new Error(`collision export failed after settling: ${JSON.stringify(attempts)}`)
    return {
      pack,
      elapsedMs: performance.now() - started,
      position: window.viewer.walk.position,
      worldId: window.viewer.walk.authority?.worldId ?? null,
    }
  })

  const packPath = resolve(outDir, 'spawn.collision.json')
  writeFileSync(packPath, JSON.stringify(result.pack))
  const manifest = result.pack.manifest
  // manifest.bbox 是经纬度（25.25/110.27…），不能当米制 bounds 用；
  // 真实覆盖范围取碰撞体与射线的实际米制坐标，并如实登记，不谎报整城。
  const spawn = {x: result.position.x, y: result.position.y, z: result.position.z, yaw: 0}
  // bounds 必须是“这块包里真的有碰撞数据”的米制范围。不能用 colliders 的 bbox：
  // 导轨/山峰/俯视地形是跨全城的单体 trimesh，bbox 会横跨十几公里，
  // 而真正流式加载过的只有 coverage.center ± radius 内的 tile。
  const coverage = result.pack.coverage
  const center = Array.isArray(coverage?.center) ? coverage.center : [spawn.x, spawn.z]
  const radius = Number.isFinite(coverage?.radius) ? coverage.radius : null
  if (!Number.isFinite(radius) || radius <= 0) throw new Error('collision pack has no coverage radius; refusing to register bogus bounds')
  // 只用“内接正方形”而不是 center±radius：collisionPending 只保证圆形半径内的 tile
  // 加载完了，正方形四角在圆外，可能根本没有碰撞体。宁可比实际小，也不能谎报。
  const half = Math.floor(radius * Math.SQRT1_2)
  const bounds = {
    minX: Math.floor(center[0] - half),
    maxX: Math.ceil(center[0] + half),
    minZ: Math.floor(center[1] - half),
    maxZ: Math.ceil(center[1] + half),
  }
  for (const key of ['x', 'z']) {
    if (spawn[key] < bounds[key === 'x' ? 'minX' : 'minZ'] || spawn[key] > bounds[key === 'x' ? 'maxX' : 'maxZ']) {
      throw new Error(`spawn ${key}=${spawn[key]} falls outside the packed coverage`)
    }
  }
  const tile = {id: 'spawn', pack: 'spawn.collision.json', bounds, spawn,
    coverage: result.pack.coverage ?? null}
  const index = {
    schema: 'glol-authority-worlds/v1',
    worldId: `glol-city-${manifest.version}`,
    models: {
      city: {
        // 单包索引：服务端只在这块米制范围内接受 join（越界 fail closed）。
        // 多 tile 分包的字段留给阶段 3：tiles: [{id, pack, bounds, spawn}]
        pack: tile.pack,
        bounds: tile.bounds,
        spawn: tile.spawn,
        tiles: [tile],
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
