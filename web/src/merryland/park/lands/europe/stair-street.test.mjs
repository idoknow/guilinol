// @frame plan
// 欧洲区「台阶街」店铺立面单测：校验占地、通行连通、迷宫无扰、贴地、跌落节奏、三角预算、路由距离、净空与无字挂牌。

import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

const THREE = await import('three')
const { Bucket, Kit } = await import('../../../kit.ts')
const { groundHeight } = await import('../../terrain.ts')
const { walkable, insideObstacle } = await import('../../../collision.ts')
const { getPathQuery } = await import('../../core/paths.ts')
const { mazeObstacles, mazeSpecPool, pathEdgeDist, planQueueMazes } = await import('../../dress/queue-maze.ts')
const { STAIR_SHOPS, STAIR_TREAD, STAIR_KART_REACH, STAIR_SHOP_LABEL, STAIR_SHOP_ZONE, stairShopRect, stairStreetObstacles } = await import('./stair-street.ts')
const { buildStairStreet, stairShopLevels } = await import('./stair-street-build.ts')
const { EUROPE_SPEC } = await import('./spec.ts')

const EXTRA_WITH = EUROPE_SPEC.obstacles
const EXTRA_WITHOUT = EUROPE_SPEC.obstacles.filter((o) => o.label !== STAIR_SHOP_LABEL)

function makeFakeBuild(tier) {
  const bS = new Bucket()
  const bN = new Bucket()
  const bSg = new Bucket()
  const bC = new Bucket()
  const bCh = new Bucket()
  const build = {
    solid: { europe: new Kit(bS) },
    neon: new Kit(bN),
    sign: new Kit(bSg),
    cloth: new Kit(bC),
    chase: new Kit(bCh),
    glows: { add() {} },
    clear: [],
    extra: [],
    toon: { tier },
  }
  return { build, buckets: { solid: bS, neon: bN, sign: bSg, cloth: bC, chase: bCh } }
}

function partTris(part) {
  const g = part.geo
  return (g.index ? g.index.count : g.attributes.position.count) / 3
}

function partWorldBox(part) {
  const g = part.geo
  if (!g.boundingBox) g.computeBoundingBox()
  return new THREE.Box3().copy(g.boundingBox).applyMatrix4(part.m)
}

function rectGap(a, b) {
  const gx = Math.max(a.x0 - b.x1, b.x0 - a.x1)
  const gz = Math.max(a.z0 - b.z1, b.z0 - a.z1)
  return Math.max(gx, gz)
}

function rectOverlapArea(a, b) {
  const ox = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
  const oz = Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0))
  return ox * oz
}

// 旋转盒（局部 → 世界：x = ox + lx·c + lz·s，z = oz − lx·s + lz·c）对轴对齐矩形：二维分离轴（4 轴充要）
function rotBoxHitsRect(obs, rect) {
  const c = Math.cos(obs.rot)
  const s = Math.sin(obs.rot)
  const ac = Math.abs(c)
  const as = Math.abs(s)
  const rhw = (rect.x1 - rect.x0) / 2
  const rhd = (rect.z1 - rect.z0) / 2
  const dx = (rect.x0 + rect.x1) / 2 - obs.x
  const dz = (rect.z0 + rect.z1) / 2 - obs.z
  if (Math.abs(dx) > rhw + obs.hw * ac + obs.hd * as) return false
  if (Math.abs(dz) > rhd + obs.hw * as + obs.hd * ac) return false
  if (Math.abs(dx * c - dz * s) > obs.hw + rhw * ac + rhd * as) return false
  if (Math.abs(dx * s + dz * c) > obs.hd + rhw * as + rhd * ac) return false
  return true
}

test('占地不压踏面 / 坡道口 / 卡丁车', () => {
  const rampMouth = { x0: -40.2, x1: -35.8, z0: 44, z1: 48 }
  const kartFence = { x0: -25.5, x1: 28.9, z0: -7.1, z1: 15.3 }
  const rects = STAIR_SHOPS.map((s) => ({ id: s.id, r: stairShopRect(s) }))

  for (const { id, r } of rects) {
    assert.ok(rectGap(r, STAIR_TREAD) >= 0.04 - 1e-9, `${id} 与踏面间距不足 0.04 m`)
    assert.ok(rectGap(r, rampMouth) >= 0.04 - 1e-9, `${id} 与坡道口间距不足 0.04 m`)
    assert.ok(rectGap(r, kartFence) > 0, `${id} 与卡丁车围栏相交`)
  }

  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const area = rectOverlapArea(rects[i].r, rects[j].r)
      assert.ok(area <= 1e-6, `${rects[i].id} 与 ${rects[j].id} 重叠面积=${area}`)
    }
  }

  const gen = stairStreetObstacles()
  const inSpec = EUROPE_SPEC.obstacles.filter((o) => o.label === STAIR_SHOP_LABEL)
  assert.equal(gen.length, 9)
  assert.equal(inSpec.length, 9)
  assert.deepEqual(inSpec, gen)
})

test('踏面照样走得通（8.4 m 不减）', (t) => {
  // 内缩 0.35 m（= 玩家半径）的踏面：整 8.4 m 宽都能容下人身；网格端点夹到内缩边上，不越界。
  const nx = Math.ceil((-25.8 - -31.8) / 0.2 - 1e-9)
  const nz = Math.ceil((35.85 - 28.15) / 0.2 - 1e-9)
  for (let ix = 0; ix <= nx; ix++) {
    const x = Math.min(-31.8 + ix * 0.2, -25.8)
    for (let iz = 0; iz <= nz; iz++) {
      const z = Math.min(28.15 + iz * 0.2, 35.85)
      assert.equal(
        walkable(x, z, 0.35, EXTRA_WITH),
        walkable(x, z, 0.35, EXTRA_WITHOUT),
        `踏面内缩格 (${x.toFixed(2)}, ${z.toFixed(2)}) 可走性发生变化`,
      )
    }
  }

  const fx = Math.round((STAIR_TREAD.x1 - STAIR_TREAD.x0) / 0.2)
  const fz = Math.round((STAIR_TREAD.z1 - STAIR_TREAD.z0) / 0.2)
  let withCount = 0
  let withoutCount = 0
  for (let ix = 0; ix <= fx; ix++) {
    const x = STAIR_TREAD.x0 + ix * 0.2
    for (let iz = 0; iz <= fz; iz++) {
      const z = STAIR_TREAD.z0 + iz * 0.2
      const w = walkable(x, z, 0.35, EXTRA_WITH)
      const wo = walkable(x, z, 0.35, EXTRA_WITHOUT)
      if (w) withCount++
      if (wo) withoutCount++
      // 少掉的点只许是贴立面那 0.35 m（人身半径）边带：人站在那里身子就进墙了，踏面本身不少一寸。
      if (wo && !w) assert.ok(z < 28.15 || z > 35.85, `踏面中部 (${x.toFixed(2)}, ${z.toFixed(2)}) 被立面挡住`)
    }
  }
  t.diagnostic(`整踏面人身中心可达点（0.2 m 格）: with=${withCount}, without=${withoutCount}（差值全在两侧 0.35 m 边带）`)
})

test('坡道上台 → 台阶顶 → 台阶脚连通', () => {
  const x0 = -42
  const z0 = 24
  const step = 0.25
  const nx = Math.round((-20 - x0) / step)
  const nz = Math.round((48 - z0) / step)
  const cols = nx + 1
  const rows = nz + 1
  const open = new Uint8Array(cols * rows)

  for (let ix = 0; ix <= nx; ix++) {
    const x = x0 + ix * step
    for (let iz = 0; iz <= nz; iz++) {
      const z = z0 + iz * step
      if (walkable(x, z, 0.35, EXTRA_WITH)) open[ix * rows + iz] = 1
    }
  }

  const findStart = (tx, tz, maxR) => {
    let best = -1
    let bestD = Infinity
    for (let ix = 0; ix <= nx; ix++) {
      const x = x0 + ix * step
      for (let iz = 0; iz <= nz; iz++) {
        const idx = ix * rows + iz
        if (!open[idx]) continue
        const d = Math.hypot(x - tx, z0 + iz * step - tz)
        if (d <= maxR && d < bestD) {
          bestD = d
          best = idx
        }
      }
    }
    return best
  }

  const startIdx = findStart(-38, 46.5, 0.6)
  if (startIdx < 0) {
    const hit = insideObstacle(-38, 46.5, 0.35, EXTRA_WITH)
    assert.fail(`坡道口 (-38, 46.5) 半径 0.6 m 内无可用起点格（中心命中障碍=${hit}）`)
  }

  const visited = new Uint8Array(cols * rows)
  const queue = [startIdx]
  visited[startIdx] = 1
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head]
    const ix = Math.floor(cur / rows)
    const iz = cur % rows
    const neighbors = [
      [ix - 1, iz],
      [ix + 1, iz],
      [ix, iz - 1],
      [ix, iz + 1],
    ]
    for (const [jx, jz] of neighbors) {
      if (jx < 0 || jx > nx || jz < 0 || jz > nz) continue
      const nIdx = jx * rows + jz
      if (!open[nIdx] || visited[nIdx]) continue
      visited[nIdx] = 1
      queue.push(nIdx)
    }
  }

  const reachedNear = (tx, tz, maxR) => {
    for (let ix = 0; ix <= nx; ix++) {
      const x = x0 + ix * step
      for (let iz = 0; iz <= nz; iz++) {
        const idx = ix * rows + iz
        if (!visited[idx]) continue
        if (Math.hypot(x - tx, z0 + iz * step - tz) <= maxR) return true
      }
    }
    return false
  }

  assert.ok(reachedNear(-31.5, 32, 0.6), '从坡道口无法连通至台阶顶 (-31.5, 32)')
  assert.ok(reachedNear(-24.5, 32, 0.6), '从坡道口无法连通至台阶脚 (-24.5, 32)')
})

test('不压园路、不压排队迷宫、迷宫不变', async () => {
  const paths = getPathQuery()
  const edgeDist = pathEdgeDist(paths)

  for (const s of STAIR_SHOPS) {
    const r = stairShopRect(s)
    const nx = Math.max(1, Math.ceil((r.x1 - r.x0) / 0.25))
    const nz = Math.max(1, Math.ceil((r.z1 - r.z0) / 0.25))
    for (let ix = 0; ix <= nx; ix++) {
      const x = r.x0 + ((r.x1 - r.x0) * ix) / nx
      for (let iz = 0; iz <= nz; iz++) {
        const z = r.z0 + ((r.z1 - r.z0) * iz) / nz
        const d = edgeDist(x, z)
        assert.ok(d >= 0.5, `${s.id} 占地 (${x.toFixed(2)}, ${z.toFixed(2)}) 距园路仅 ${d.toFixed(3)} m`)
      }
    }
  }

  const lands = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const specs = []
  for (const l of lands) {
    const m = await import(`../${l}/spec.ts`)
    specs.push(Object.values(m).find((v) => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap((sp) => sp.attractions)
  const base = mazeSpecPool(specs)

  const plansWith = planQueueMazes(attractions, paths, base)
  const plansWithout = planQueueMazes(attractions, paths, base.filter((o) => o.label !== STAIR_SHOP_LABEL))
  assert.deepEqual([...plansWith.keys()].sort(), [...plansWithout.keys()].sort())

  const shopExpanded = STAIR_SHOPS.map((s) => {
    const r = stairShopRect(s)
    return { id: s.id, x0: r.x0 - 0.3, x1: r.x1 + 0.3, z0: r.z0 - 0.3, z1: r.z1 + 0.3 }
  })

  for (const [id, pW] of plansWith) {
    const pO = plansWithout.get(id)
    assert.equal(
      JSON.stringify({ frame: pW.frame, lanes: pW.lanes, arch: pW.arch }),
      JSON.stringify({ frame: pO.frame, lanes: pO.lanes, arch: pO.arch }),
      `排队迷宫 ${id} 布局发生变化`,
    )
    for (const obs of mazeObstacles(pW)) {
      for (const exp of shopExpanded) {
        if (obs.kind === 'circle') {
          const dx = Math.max(exp.x0 - obs.x, 0, obs.x - exp.x1)
          const dz = Math.max(exp.z0 - obs.z, 0, obs.z - exp.z1)
          assert.ok(Math.hypot(dx, dz) >= obs.r, `迷宫圆障碍 ${obs.label} 与 ${exp.id} 相交`)
        } else {
          assert.ok(!rotBoxHitsRect(obs, exp), `迷宫盒障碍 ${obs.label} 与 ${exp.id} 相交`)
        }
      }
    }
  }
})

test('占地上没有别的障碍', () => {
  for (const s of STAIR_SHOPS) {
    const r = stairShopRect(s)
    const x0 = r.x0 + 0.1
    const x1 = r.x1 - 0.1
    const z0 = r.z0 + 0.1
    const z1 = r.z1 - 0.1
    const nx = Math.max(1, Math.ceil((x1 - x0) / 0.2))
    const nz = Math.max(1, Math.ceil((z1 - z0) / 0.2))
    for (let ix = 0; ix <= nx; ix++) {
      const x = x0 + ((x1 - x0) * ix) / nx
      for (let iz = 0; iz <= nz; iz++) {
        const z = z0 + ((z1 - z0) * iz) / nz
        const hit = insideObstacle(x, z, 0, EXTRA_WITHOUT)
        assert.ok(
          hit === null || hit.startsWith('relief-wall'),
          `${s.id} 占地 (${x.toFixed(2)}, ${z.toFixed(2)}) 命中非挡墙障碍: ${hit}`,
        )
      }
    }
  }
})

test('贴地 ≤ 0.1 m', () => {
  for (const tier of ['desktop', 'mobile']) {
  const { build, buckets } = makeFakeBuild(tier)
  buildStairStreet(build)
  const solidBoxes = buckets.solid.parts.map((part) => {
    const box = partWorldBox(part)
    const center = box.getCenter(new THREE.Vector3())
    return { box, center }
  })

  for (const s of STAIR_SHOPS) {
    const lv = stairShopLevels(s)
    const r = stairShopRect(s)

    const samples = []
    // 四条边按 ≤ 0.2 m 采样
    const ex = Math.max(1, Math.ceil((r.x1 - r.x0) / 0.2))
    const ez = Math.max(1, Math.ceil((r.z1 - r.z0) / 0.2))
    for (let i = 0; i <= ex; i++) {
      const x = r.x0 + ((r.x1 - r.x0) * i) / ex
      samples.push([x, r.z0], [x, r.z1])
    }
    for (let i = 0; i <= ez; i++) {
      const z = r.z0 + ((r.z1 - r.z0) * i) / ez
      samples.push([r.x0, z], [r.x1, z])
    }
    // 内部按 ≤ 0.25 m 网格采样
    const ixN = Math.max(1, Math.ceil((r.x1 - r.x0) / 0.25))
    const izN = Math.max(1, Math.ceil((r.z1 - r.z0) / 0.25))
    for (let ix = 0; ix <= ixN; ix++) {
      const x = r.x0 + ((r.x1 - r.x0) * ix) / ixN
      for (let iz = 0; iz <= izN; iz++) {
        const z = r.z0 + ((r.z1 - r.z0) * iz) / izN
        samples.push([x, z])
      }
    }

    let minG = Infinity
    for (const [x, z] of samples) {
      const g = groundHeight(x, z)
      if (g < minG) minG = g
      assert.ok(lv.base <= g + 0.1, `${s.id} 底面悬空: base=${lv.base.toFixed(3)} > g=${g.toFixed(3)} + 0.1`)
    }
    assert.ok(lv.base >= minG - 0.1, `${s.id} 底面埋深过大: base=${lv.base.toFixed(3)} < minG=${minG.toFixed(3)} - 0.1`)

    const zSample = s.row === 'n' ? 28.25 : 35.75
    let maxDoorG = -Infinity
    for (let i = 0; i < 5; i++) {
      const x = lv.doorX[0] + ((lv.doorX[1] - lv.doorX[0]) * i) / 4
      const g = groundHeight(x, zSample)
      if (g > maxDoorG) maxDoorG = g
    }
    assert.ok(Math.abs(lv.sill - maxDoorG) <= 0.1, `${s.id} 门槛偏离台阶: sill=${lv.sill.toFixed(3)}, maxDoorG=${maxDoorG.toFixed(3)}`)

    let minPartY = Infinity
    for (const { box, center } of solidBoxes) {
      if (center.x >= r.x0 && center.x <= r.x1 && center.z >= r.z0 && center.z <= r.z1) {
        if (box.min.y < minPartY) minPartY = box.min.y
      }
    }
    assert.ok(Number.isFinite(minPartY), `${s.id} 占地上未找到 solid 部件`)
    assert.ok(Math.abs(minPartY - lv.base) <= 0.02, `${tier} ${s.id} 勒脚底面未落到 base: minPartY=${minPartY.toFixed(3)}, base=${lv.base.toFixed(3)}`)
  }
  }
})

test('跌落节奏', () => {
  const byId = new Map(STAIR_SHOPS.map((s) => [s.id, s]))
  const lvN3 = stairShopLevels(byId.get('n3'))
  const lvN4 = stairShopLevels(byId.get('n4'))
  const lvS3 = stairShopLevels(byId.get('s3'))
  const lvS4 = stairShopLevels(byId.get('s4'))

  assert.ok(lvN3.sill - lvN4.sill >= 0.8, `北排台下段 n3→n4 跌落不足: ${(lvN3.sill - lvN4.sill).toFixed(3)} m`)
  assert.ok(lvS3.sill - lvS4.sill >= 0.8, `南排台下段 s3→s4 跌落不足: ${(lvS3.sill - lvS4.sill).toFixed(3)} m`)

  const roofH = (s) => {
    if (s.roof === 'hip') return 1.5
    if (s.roof === 'gable-side') return 1.3
    return 0.55 * (s.x1 - s.x0)
  }

  for (const row of ['n', 's']) {
    const shops = STAIR_SHOPS.filter((s) => s.row === row).sort((a, b) => a.x0 - b.x0)
    const ridges = shops.map((s) => stairShopLevels(s).eave + roofH(s))
    for (let i = 0; i < ridges.length - 1; i++) {
      assert.ok(
        Math.abs(ridges[i] - ridges[i + 1]) > 0.01,
        `${row} 排相邻屋脊相等: ${shops[i].id}(${ridges[i].toFixed(3)}) vs ${shops[i + 1].id}(${ridges[i + 1].toFixed(3)})`,
      )
    }
  }
})

test('预算 + 路由 + 净空', (t) => {
  for (const tier of ['desktop', 'mobile']) {
    const { build, buckets } = makeFakeBuild(tier)
    buildStairStreet(build)

    assert.equal(buckets.sign.parts.length, 0, `${tier} sign 桶应为空`)
    assert.equal(buckets.chase.parts.length, 0, `${tier} chase 桶应为空`)

    const sumTris = (parts) => parts.reduce((acc, part) => acc + partTris(part), 0)
    const solidTris = sumTris(buckets.solid.parts)
    const neonTris = sumTris(buckets.neon.parts)
    const clothTris = sumTris(buckets.cloth.parts) * 2
    const total = solidTris + neonTris + clothTris

    t.diagnostic(`${tier}: total=${total} (solid=${solidTris}, neon=${neonTris}, cloth×2=${clothTris})`)
    // 任务包预算线：桌面 ≤ +3,000△、移动 ≤ +1,000△（cloth 双面按 ×2 计）
    const cap = tier === 'desktop' ? 3000 : 1000
    assert.ok(total <= cap, `${tier} 三角数超预算: ${total} > ${cap}`)

    // 路由硬约束：solid 与 cloth 部件中心到卡丁车簇中心 ≤ 49.5 m
    for (const part of [...buckets.solid.parts, ...buckets.cloth.parts]) {
      const box = partWorldBox(part)
      const center = box.getCenter(new THREE.Vector3())
      const dist = Math.hypot(center.x - STAIR_KART_REACH.x, center.z - STAIR_KART_REACH.z)
      assert.ok(
        dist <= STAIR_KART_REACH.r,
        `${tier} 部件中心 (${center.x.toFixed(2)}, ${center.z.toFixed(2)}) 距卡丁车簇 ${dist.toFixed(2)} m > ${STAIR_KART_REACH.r}`,
      )
      // 拆网格：每个店铺件都落进 kart 外缘子块（registry fringe = STAIR_SHOP_ZONE），近 / 中网格里排末段、单独剔除
      const dz = Math.hypot(center.x - STAIR_SHOP_ZONE.center[0], center.z - STAIR_SHOP_ZONE.center[1])
      assert.ok(dz <= STAIR_SHOP_ZONE.radius, `${tier} 部件中心 (${center.x.toFixed(2)}, ${center.z.toFixed(2)}) 出外缘子块 ${dz.toFixed(2)} m > ${STAIR_SHOP_ZONE.radius.toFixed(2)}`)
    }

    // 头顶净空：进入踏面（含零厚竖直面片）或伸出店铺碰撞盒 > 0.05 m 的部件，min.y ≥ 地面高 + 2.1
    const shopRects = STAIR_SHOPS.map((s) => stairShopRect(s))
    const inRect = (x, z, r) => x >= r.x0 - 0.05 && x <= r.x1 + 0.05 && z >= r.z0 - 0.05 && z <= r.z1 + 0.05
    const inShop = (x, z) => shopRects.some((r) => inRect(x, z, r))
    for (const part of [...buckets.solid.parts, ...buckets.neon.parts, ...buckets.cloth.parts]) {
      const box = partWorldBox(part)
      const ix0 = Math.max(box.min.x, STAIR_TREAD.x0)
      const ix1 = Math.min(box.max.x, STAIR_TREAD.x1)
      const iz0 = Math.max(box.min.z, STAIR_TREAD.z0)
      const iz1 = Math.min(box.max.z, STAIR_TREAD.z1)
      if (ix1 >= ix0 && iz1 >= iz0 && Math.max(ix1 - ix0, iz1 - iz0) > 0.05) {
        const nx = Math.max(1, Math.ceil((ix1 - ix0) / 0.25))
        const nz = Math.max(1, Math.ceil((iz1 - iz0) / 0.25))
        let maxG = -Infinity
        for (let ix = 0; ix <= nx; ix++) {
          const x = ix0 + ((ix1 - ix0) * ix) / nx
          for (let iz = 0; iz <= nz; iz++) {
            const z = iz0 + ((iz1 - iz0) * iz) / nz
            const g = groundHeight(x, z)
            if (g > maxG) maxG = g
          }
        }
        assert.ok(
          box.min.y >= maxG + 2.1,
          `${tier} 踏面上方部件净空不足: minY=${box.min.y.toFixed(3)} < maxG(${maxG.toFixed(3)}) + 2.1`,
        )
      }
      // 伸出碰撞盒的部件按三角形边插值查（≤ 0.1 m 一步）：落在店铺占地（±0.05 m）外的点，要比脚下地面高 2.1 m
      // （斜撑这类单段圆柱杆身中段没顶点，只查顶点会漏掉一端在墙根、一端在店外的跨界斜边）
      const pos = part.geo.attributes.position
      const verts = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(part.m))
      const idx = part.geo.index
      const triCount = idx ? idx.count : verts.length
      const p = new THREE.Vector3()
      for (let t = 0; t < triCount; t += 3) {
        const ia = idx ? idx.getX(t) : t
        const ib = idx ? idx.getX(t + 1) : t + 1
        const ic = idx ? idx.getX(t + 2) : t + 2
        for (const [a, b] of [[verts[ia], verts[ib]], [verts[ib], verts[ic]], [verts[ic], verts[ia]]]) {
          if (shopRects.some((r) => inRect(a.x, a.z, r) && inRect(b.x, b.z, r))) continue
          const steps = Math.max(1, Math.ceil(a.distanceTo(b) / 0.1))
          for (let k = 0; k <= steps; k++) {
            p.lerpVectors(a, b, k / steps)
            if (inShop(p.x, p.z)) continue
            const g = groundHeight(p.x, p.z)
            assert.ok(p.y >= g + 2.1, `${tier} 伸出碰撞盒的部件 (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) 净空不足: y=${p.y.toFixed(3)} < g(${g.toFixed(3)}) + 2.1`)
          }
        }
      }
    }
  }
})

test('招牌无字', () => {
  for (const tier of ['desktop', 'mobile']) {
    const { build, buckets } = makeFakeBuild(tier)
    buildStairStreet(build)
    assert.equal(buckets.sign.parts.length, 0, `${tier} 招牌禁止使用 sign 文本桶`)
  }

  const allowed = new Set(['bread', 'icecream', 'gift'])
  const signs = STAIR_SHOPS.filter((s) => s.sign !== undefined).map((s) => s.sign)
  assert.equal(signs.length, 3)
  for (const sign of signs) {
    assert.ok(allowed.has(sign), `非法挂牌类型: ${sign}`)
  }
})
