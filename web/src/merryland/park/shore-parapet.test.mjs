// V2-E §18 地形收尾：翡翠湾北岸土唇 + 城台临水压顶矮墙（园区实数据）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MLD_DECKS, MLD_PLAYER } from '../contract.ts'
import { RELIEF_PARAPET_T, RELIEF_WALL_INNER, reliefObstacles, reliefWalls, resolveMove, walkable } from '../collision.ts'
import { reliefHeight } from './relief.ts'
import { distToSegment } from './survey.ts'
import { GRID, groundHeight, isWaterAt, landHeight, shoreDistance, terrainCache } from './terrain.ts'
import { SHORE_PARAPET_MITER_DEPTH, SHORE_PARAPET_PROBE, edgeOverWaterParapets, onTerraceTop, parapetChainLines, shoreCutNormal, shoreCuts, shoreKind, shoreOpeningAt, shoreParapetWalls, terraceShoreCuts } from './shore-kind.ts'

const { x0, z0, step, nx } = GRID

/** 4 m 网格三角插值（landscape 地形网格同剖分：对角线 b–c），node(i, j) 给网格点值。 */
function lerpGrid(x, z, node) {
  const gx = (x - x0) / step
  const gz = (z - z0) / step
  const i = Math.floor(gx)
  const j = Math.floor(gz)
  const fx = gx - i
  const fz = gz - j
  const a = node(i, j)
  const b = node(i + 1, j)
  const c = node(i, j + 1)
  const d = node(i + 1, j + 1)
  return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz)
}

const cellKey = (x, z) => Math.floor((z - z0) / step) * (nx - 1) + Math.floor((x - x0) / step)
const nodeXZ = (i, j) => [x0 + i * step, z0 + j * step]

/** 翡翠湾北岸（湾东北角 x > 188 是城台斜收上岸的过渡，另验）。 */
const NORTH_BANK = { x0: 148, x1: 188, z0: 134, z1: 149 }

test('湾北岸土唇收掉：北岸陆地与岸线施工高 ≤ 0.05 m，渲染网格点（含岸线水侧点）不抬，地面 = 原地面', () => {
  const { land, fine } = terrainCache()
  let n = 0
  let lip = 0
  for (let x = NORTH_BANK.x0; x <= NORTH_BANK.x1; x += 0.25) {
    for (let z = NORTH_BANK.z0; z <= NORTH_BANK.z1; z += 0.25) {
      if (isWaterAt(x, z) || shoreDistance(x, z, 6) > 5) continue
      assert.ok(!fine.get(cellKey(x, z)), `(${x}, ${z}) 北岸不该有台边加密格`)
      lip = Math.max(lip, reliefHeight(x, z))
      // 渲染地面 / groundHeight 读的网格点（含岸线格水侧延拓点）扣掉施工高 = 原地面
      const raw = lerpGrid(x, z, (i, j) => {
        const [px, pz] = nodeXZ(i, j)
        return land[j * nx + i] - reliefHeight(px, pz)
      })
      lip = Math.max(lip, groundHeight(x, z) - raw)
      n++
    }
  }
  assert.ok(n > 400, `北岸取点 ${n}`)
  assert.ok(lip <= 0.05, `北岸土唇 ${lip.toFixed(3)} m`)
  const bank = shoreCuts().filter(({ p, q }) => (p.z + q.z) / 2 > 140 && (p.z + q.z) / 2 < 149 && (p.x + q.x) / 2 > 150 && (p.x + q.x) / 2 < 186)
  assert.ok(bank.length >= 8, `北岸岸段 ${bank.length}`)
  for (const { p, q } of bank) {
    assert.ok(Math.max(reliefHeight(p.x, p.z), reliefHeight(q.x, q.z)) <= 0.05, `北岸岸段 (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) 施工高`)
    assert.equal(shoreKind(p, q), 'quay')
  }
})

test('渲染地面与 groundHeight 同一套数：网格点 = landHeight（施工高已叠），台边加密格 / 普通格 / 岸线格抽样逐点一致', () => {
  const { land, fine } = terrainCache()
  const rnd = (() => {
    let s = 7
    return () => ((s = (s * 16807) % 2147483647) / 2147483647)
  })()
  let n = 0
  let nf = 0
  // 湾北岸、湾东头、湾南岸（城台临水边）、东北角陆上挡墙
  for (const [bx0, bx1, bz0, bz1] of [[148, 188, 134, 149], [184, 200, 140, 162], [126, 194, 156, 180]]) {
    for (let k = 0; k < 1500; k++) {
      const x = bx0 + (bx1 - bx0) * rnd()
      const z = bz0 + (bz1 - bz0) * rnd()
      if (isWaterAt(x, z)) continue
      const f = fine.get(cellKey(x, z))
      let r
      if (f) {
        // 加密格：landscape 原样出 terrain.fine 三角
        r = NaN
        for (let q = 0; q < f.length && Number.isNaN(r); q += 9) {
          const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from(f.subarray(q, q + 9))
          const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
          const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den
          const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den
          if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) r = u * ay + v * by + (1 - u - v) * cy
        }
        nf++
      } else {
        // 普通格 / 岸线格：landscape 出 4 m 两三角（岸线格裁出的陆地片仍在同一三角面上）
        r = lerpGrid(x, z, (i, j) => land[j * nx + i])
      }
      assert.ok(Math.abs(r - groundHeight(x, z)) < 1e-4, `(${x.toFixed(2)}, ${z.toFixed(2)}) 渲染 ${r} vs groundHeight ${groundHeight(x, z)}`)
      n++
    }
  }
  assert.ok(n > 2000 && nf > 20, `取点 ${n}，加密格 ${nf}`)
  // 网格点高 = 现行 landHeight（含 reliefHeight），不是旧缓存
  for (let x = 128; x <= 200; x += 4) {
    for (let z = 136; z <= 176; z += 4) {
      const i = (x - x0) / step
      const j = (z - z0) / step
      assert.ok(Math.abs(land[j * nx + i] - landHeight(x, z)) < 1e-4, `网格点 (${x}, ${z})`)
    }
  }
})

/** 临水矮墙条目 = 挡墙表 reliefWalls() 的表尾（渲染 / 碰撞 / 镜头同一张表）。 */
function shoreTable() {
  const all = reliefWalls()
  const sp = shoreParapetWalls()
  const tail = all.slice(all.length - sp.length)
  // 表尾条目只比几何（§21 起 reliefWalls 给全部矮墙补渲染用的 trim / cap，碰撞不读）
  const geo = w => ({ a: w.a, b: w.b, nx: w.nx, nz: w.nz, pad: w.pad, run: w.run })
  assert.deepEqual(tail.map(geo), sp.map(geo), '临水矮墙进挡墙表表尾')
  return { walls: tail, boxes: reliefObstacles().slice(all.length - sp.length) }
}

test('城台临水岸段压顶矮墙覆盖 100%（开口除外），墙脚入水的坡脚段只在列明的几处', () => {
  const { walls } = shoreTable()
  const terr = terraceShoreCuts()
  assert.ok(terr.length >= 30, `城台临水岸段 ${terr.length}`)
  let len = 0
  let open = 0
  for (const c of terr) {
    const L = Math.hypot(c.q.x - c.p.x, c.q.z - c.p.z)
    const n = Math.max(1, Math.ceil(L / 0.25))
    for (let k = 0; k <= n; k++) {
      const x = c.p.x + ((c.q.x - c.p.x) * k) / n
      const z = c.p.z + ((c.q.z - c.p.z) * k) / n
      if (shoreOpeningAt(x, z)) {
        open++
        continue
      }
      // 矮墙边线离岸线 ≤ 折线化容差（外侧面离边线 0.12 m，仍坐在压顶条石上）
      const d = Math.min(...walls.map(w => distToSegment(x, z, w.a[0], w.a[1], w.b[0], w.b[1])))
      assert.ok(d <= 0.1, `(${x.toFixed(2)}, ${z.toFixed(2)}) 城台临水岸段没矮墙（${d.toFixed(2)} m）`)
    }
    len += L
  }
  assert.ok(len >= 60, `城台临水岸线 ${len.toFixed(1)} m`)
  assert.equal(open, 0, '城台临水岸段上没有下水口子（§18 开口表为空）')
  // 城台驳岸类但陆侧是挡墙坡（人上不去，台顶边另有矮墙）：只许在列明处
  const foot = shoreCuts().filter(c => Math.hypot(c.q.x - c.p.x, c.q.z - c.p.z) >= 0.05 && shoreKind(c.p, c.q) === 'terrace' && !terr.includes(c))
  const listed = [
    [-82, -40, 18, 26], // 欧洲山城台北缘 / 西北角坡脚入水
    [122, 128.5, 170, 176], // 中国城西城墙外（湾西南角）坡脚
    [189, 193, 147, 152], // 湾东北角斜收上岸的坡
  ]
  for (const c of foot) {
    const mx = (c.p.x + c.q.x) / 2
    const mz = (c.p.z + c.q.z) / 2
    assert.ok(listed.some(([a, b, e, f]) => mx >= a && mx <= b && mz >= e && mz <= f), `未列明的坡脚入水段 (${mx.toFixed(1)}, ${mz.toFixed(1)})`)
    const [nx2, nz2] = shoreCutNormal(c)
    assert.equal(walkable(mx - nx2 * SHORE_PARAPET_PROBE, mz - nz2 * SHORE_PARAPET_PROBE), false, `坡脚段陆侧 (${mx.toFixed(1)}, ${mz.toFixed(1)}) 应走不上去`)
  }
})

test('临水矮墙折点不开口：岸线每个采样点往陆侧缩到矮墙中线，都落在某段矮墙实体里（湾东头凹角补角）', () => {
  assert.equal(SHORE_PARAPET_MITER_DEPTH, RELIEF_WALL_INNER, '补角深度 = 碰撞盒内沿')
  const { walls } = shoreTable()
  const o = RELIEF_WALL_INNER - RELIEF_PARAPET_T / 2
  const half = RELIEF_PARAPET_T / 2
  // 矮墙实体：沿段 [0, L]，往陆侧 [o − T/2, o + T/2]（landscape.buildParapets 同口径）
  const inside = (x, z, w) => {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
    const dx = (w.b[0] - w.a[0]) / L
    const dz = (w.b[1] - w.a[1]) / L
    const t = (x - w.a[0]) * dx + (z - w.a[1]) * dz
    const s = -((x - w.a[0]) * w.nx + (z - w.a[1]) * w.nz)
    return t >= -0.03 && t <= L + 0.03 && s >= o - half - 0.1 && s <= o + half + 0.1
  }
  // 岸线采样点 p：附近（≤ 0.1 m）每段矮墙的法向各缩一次；两段相交处再沿角平分线缩到中线交点（o / cos(折角 / 2)）——凹角楔口就在这里
  let n = 0
  let joints = 0
  for (const c of terraceShoreCuts()) {
    const L = Math.hypot(c.q.x - c.p.x, c.q.z - c.p.z)
    const m = Math.max(1, Math.ceil(L / 0.25))
    for (let k = 0; k <= m; k++) {
      const px = c.p.x + ((c.q.x - c.p.x) * k) / m
      const pz = c.p.z + ((c.q.z - c.p.z) * k) / m
      if (shoreOpeningAt(px, pz)) continue
      const near = walls.filter(w => distToSegment(px, pz, w.a[0], w.a[1], w.b[0], w.b[1]) <= 0.1)
      assert.ok(near.length > 0, `(${px.toFixed(2)}, ${pz.toFixed(2)}) 没矮墙`)
      const probes = near.map(w => [w.nx, w.nz, o])
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) {
          const bx = near[i].nx + near[j].nx
          const bz = near[i].nz + near[j].nz
          const bl = Math.hypot(bx, bz)
          const cosHalf = bl / 2
          if (cosHalf > 0.9999 || cosHalf < 0.3) continue
          probes.push([bx / bl, bz / bl, o / cosHalf])
          joints++
        }
      }
      for (const [qx, qz, d] of probes) {
        const x = px - qx * d
        const z = pz - qz * d
        n++
        assert.ok(walls.some(w => inside(x, z, w)), `矮墙在 (${x.toFixed(2)}, ${z.toFixed(2)}) 开了口`)
      }
    }
  }
  assert.ok(n > 300 && joints > 10, `采样 ${n}，折点 ${joints}`)
})

test('临水矮墙接碰撞：台上冲向水面走不过矮墙内侧面，墙与水之间不可站', () => {
  const { walls } = shoreTable()
  const r = MLD_PLAYER.radius
  let tried = 0
  for (const w of walls) {
    const mx = (w.a[0] + w.b[0]) / 2
    const mz = (w.a[1] + w.b[1]) / 2
    // 矮墙内侧面（0.48 m）到水边之间：人 / NPC 都站不上
    for (const t of [0.4, 0.2, 0, -0.2]) assert.equal(walkable(mx - w.nx * t, mz - w.nz * t), false, `(${mx.toFixed(1)}, ${mz.toFixed(1)}) 墙内 ${t}`)
    const from = { x: mx - w.nx * 2.5, z: mz - w.nz * 2.5 }
    if (!walkable(from.x, from.z)) continue
    const to = resolveMove(from, { x: mx + w.nx * 3, z: mz + w.nz * 3 })
    const depth = (to.x - mx) * w.nx + (to.z - mz) * w.nz
    assert.ok(depth <= -0.48 - r * 0.9, `(${mx.toFixed(1)}, ${mz.toFixed(1)}) 冲到墙外 ${depth.toFixed(2)}`)
    assert.ok(!isWaterAt(to.x, to.z))
    tried++
  }
  assert.ok(tried >= 25, `台上取点 ${tried}`)
})

test('下水口子照旧能过：桥 / 栈道 / 浮桥 / 码头 / 栈台面上不压临水矮墙碰撞盒', () => {
  const { boxes } = shoreTable()
  const inBox = (o, x, z) => {
    const c = Math.cos(o.rot)
    const s = Math.sin(o.rot)
    const dx = x - o.x
    const dz = z - o.z
    return Math.abs(dx * c - dz * s) <= o.hw && Math.abs(dx * s + dz * c) <= o.hd
  }
  let n = 0
  for (const d of MLD_DECKS) {
    const pts = []
    if (d.kind === 'line') {
      for (let k = 0; k + 1 < d.axis.length; k++) {
        const [ax, az] = d.axis[k]
        const [bx, bz] = d.axis[k + 1]
        const L = Math.hypot(bx - ax, bz - az)
        const m = Math.max(1, Math.ceil(L))
        for (let s = 0; s <= m; s++) {
          const ux = (bx - ax) / L
          const uz = (bz - az) / L
          for (const l of [-d.halfWidth, 0, d.halfWidth]) pts.push([ax + ((bx - ax) * s) / m - uz * l, az + ((bz - az) * s) / m + ux * l])
        }
      }
    } else {
      for (let u = -1; u <= 1; u += 0.25) for (let v = -1; v <= 1; v += 0.25) {
        const lx = u * d.hw
        const lz = v * d.hd
        pts.push([d.x + lx * Math.cos(d.rot) + lz * Math.sin(d.rot), d.z - lx * Math.sin(d.rot) + lz * Math.cos(d.rot)])
      }
    }
    for (const [x, z] of pts) {
      for (const o of boxes) assert.ok(!inBox(o, x, z), `${d.id} (${x.toFixed(1)}, ${z.toFixed(1)}) 被临水矮墙挡`)
      n++
    }
  }
  assert.ok(n > 300, `桥 / 栈台取点 ${n}`)
})

test('矮墙折线化喂合成闭合岸线环：不坍缩成 0 段，首尾那个折点照样补角（池塘环、首尾在边中、岛环、首尾差 1e-9）', () => {
  const m = SHORE_PARAPET_MITER_DEPTH
  const ring = (start, waterInside, noise = 0) => {
    const corners = [[0, 0], [4, 0], [4, 4], [0, 4]]
    const loop = []
    for (let e = 0; e < 4; e++) {
      const [ax, az] = corners[e]
      const [bx, bz] = corners[(e + 1) % 4]
      for (let s = 0; s < 8; s++) loop.push([ax + ((bx - ax) * s) / 8, az + ((bz - az) * s) / 8])
    }
    const n = loop.length
    const xz = []
    for (let k = 0; k < n; k++) xz.push(loop[(start + k) % n])
    xz.push([xz[0][0] + noise, xz[0][1] - noise])
    const normals = []
    for (let k = 0; k < n; k++) {
      const [ax, az] = xz[k]
      const [bx, bz] = xz[k + 1]
      const L = Math.hypot(bx - ax, bz - az)
      let nx = -(bz - az) / L
      let nz = (bx - ax) / L
      const toCenter = nx * (2 - (ax + bx) / 2) + nz * (2 - (az + bz) / 2)
      if (waterInside ? toCenter < 0 : toCenter > 0) {
        nx = -nx
        nz = -nz
      }
      normals.push([nx, nz])
    }
    return { xz, normals }
  }
  const run = (start, waterInside, noise = 0) => {
    const { xz, normals } = ring(start, waterInside, noise)
    return parapetChainLines(xz, normals)
  }
  const lenOf = w => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])
  const nearPt = (p, q, eps, msg) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) <= eps, `${msg} (${p[0]}, ${p[1]}) vs (${q[0]}, ${q[1]})`)
  const checkNormals = (lines, waterInside, label) => {
    for (const w of lines) {
      assert.ok(Math.abs(Math.hypot(w.nx, w.nz) - 1) < 1e-9, `${label} 法向长度`)
      const mx = (w.a[0] + w.b[0]) / 2
      const mz = (w.a[1] + w.b[1]) / 2
      const dot = w.nx * (2 - mx) + w.nz * (2 - mz)
      assert.ok(waterInside ? dot > 0.5 : dot < -0.5, `${label} 法向朝向 ${dot.toFixed(3)}`)
    }
  }

  // 池塘环（水在环内）：四个 90° 角（含首尾折点）都补角
  const pond = run(0, true, 0)
  assert.equal(pond.length, 4, '池塘环不坍缩')
  checkNormals(pond, true, '池塘环')
  for (const w of pond) assert.ok(Math.abs(lenOf(w) - (4 + 2 * m)) < 1e-9, `池塘环段长 ${lenOf(w)}`)
  nearPt(pond[0].a, [-m, 0], 1e-9, '池塘环首段起点补角')
  nearPt(pond[3].b, [0, -m], 1e-9, '池塘环尾段终点补角')

  // 首尾有 1e-9 浮点误差：照样闭合、首尾折点照样补角
  const noisy = run(0, true, 1e-9)
  assert.equal(noisy.length, 4, '首尾差 1e-9 不坍缩')
  checkNormals(noisy, true, '首尾差 1e-9')
  for (const w of noisy) assert.ok(Math.abs(lenOf(w) - (4 + 2 * m)) < 1e-6, `首尾差 1e-9 段长 ${lenOf(w)}`)
  nearPt(noisy[0].a, [-m, 0], 1e-6, '首尾差 1e-9 首段起点补角')
  nearPt(noisy[3].b, [0, -m], 1e-6, '首尾差 1e-9 尾段终点补角')

  // 首尾在边中 (2, 0)：共线接缝不伸出，其余四角都伸出
  const mid = run(4, true, 0)
  assert.equal(mid.length, 5, '边中起环拆成 5 段')
  checkNormals(mid, true, '边中起环')
  nearPt(mid[0].a, [2, 0], 1e-6, '边中起首段起点不伸')
  nearPt(mid[4].b, [2, 0], 1e-6, '边中起尾段终点不伸')
  const total = mid.reduce((s, w) => s + lenOf(w), 0)
  assert.ok(Math.abs(total - (16 + 8 * m)) < 1e-6, `边中起环总长 ${total}`)

  // 岛环（水在环外）：每个角往陆侧拐，不补角
  const island = run(0, false, 0)
  assert.equal(island.length, 4, '岛环不坍缩')
  checkNormals(island, false, '岛环')
  for (const w of island) assert.ok(Math.abs(lenOf(w) - 4) < 1e-9, `岛环段长 ${lenOf(w)}`)
})

test('临水矮墙每段都立在城台台面边上、自己不压下水口子（台边入水段按截断后中点判开口、低垫边不立）', () => {
  const { walls } = shoreTable()
  assert.ok(walls.length >= 30, `临水矮墙 ${walls.length} 段`)
  for (const w of walls) {
    const mx = (w.a[0] + w.b[0]) / 2
    const mz = (w.a[1] + w.b[1]) / 2
    const tag = `${w.pad} (${mx.toFixed(1)}, ${mz.toFixed(1)})`
    assert.equal(shoreOpeningAt(mx, mz), null, `${tag} 压在下水口子上`)
    assert.ok(onTerraceTop(mx - w.nx * SHORE_PARAPET_PROBE, mz - w.nz * SHORE_PARAPET_PROBE), `${tag} 台内不是城台台面`)
  }
  // 合成半截入水台边段（远离园区）：原中点 x = −899 在陆上，b 端入水截到 x ≈ −898.9，实际墙段中点偏到 x ≈ −899.45
  const edges = [{ a: [-900, -900], b: [-898, -900], pad: walls[0].pad }]
  const isWater = (x, z) => Math.abs(z + 900) > 1 || x > -898.9
  assert.equal(edgeOverWaterParapets(edges, { isWater, terraceTop: () => true, opening: () => null }).length, 1, '城台半入水台边段截到岸线立墙')
  assert.equal(edgeOverWaterParapets(edges, { isWater, terraceTop: () => true, opening: x => (x < -899.2 ? 'pier' : null) }).length, 0, '截断后中点落进开口不立')
  assert.equal(edgeOverWaterParapets(edges, { isWater, terraceTop: () => false, opening: () => null }).length, 0, '低垫 / 挡墙坡边不立')
  assert.equal(edgeOverWaterParapets(edges, { isWater, terraceTop: x => x > -899.2, opening: () => null }).length, 0, '截断后中点身后不是台面不立')
})
