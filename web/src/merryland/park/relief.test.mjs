// V2-E 施工地形（relief.ts）纯函数单测（零 THREE / DOM）：园路坡度、台顶平整、桥头接平、设施落平台。
import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_DECKS, MLD_PARK, MLD_SITES } from '../contract.ts'
import { PLAN } from './plan.ts'
import { CASTLE_PLINTH } from './lands/dream/spec.ts'
import { groundHeight } from './terrain.ts'
import { distToPolyline, distToRing, insideRing, ringBounds } from './survey.ts'
import {
  RAMP_RUN,
  RELIEF_CONES,
  RELIEF_PADS,
  RELIEF_STAIRS,
  padEdgeSegments,
  reliefHeight,
  reliefMark,
  trailGeo,
  trailNearest,
} from './relief.ts'

/** 园路走廊半宽：路面 2.4 m + 坡道两侧挡墙带 4.2 m（设施占地包络压在路上的部分不算设施）。 */
const ROAD_CORRIDOR = 6.6

const roadDist = (x, z) => Math.min(...PLAN.internalRoads.map(l => distToPolyline(l, x, z)))

/** 城堡西侧石基的世界范围（城堡占地朝向 0 / π 都在西侧；z 两向各放 0.1 m 盖住朝向翻转时的 z 偏移）。 */
function inCastlePlinth(x, z) {
  const s = MLD_SITES.dreamCastle
  const P = CASTLE_PLINTH
  return x >= s.x - P.x - P.w / 2 - 1e-6 && x <= s.x - P.x + P.w / 2 && Math.abs(z - s.z) <= P.d / 2 + Math.abs(P.z) + 1e-6
}

/** 站点占地采样点（圆按半径、盒按 hw / hd + rot）。 */
function footprint(s, n = 8) {
  const out = []
  const hw = s.hw ?? s.r
  const hd = s.hd ?? s.r
  const c = Math.cos(s.rot ?? 0)
  const sn = Math.sin(s.rot ?? 0)
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const lx = (hw * i) / n
      const lz = (hd * j) / n
      if (s.r !== undefined && Math.hypot(lx, lz) > s.r) continue
      out.push([s.x + lx * c + lz * sn, s.z - lx * sn + lz * c])
    }
  }
  return out
}

test('园路坡度 ≤ 1:12（施工高差沿全部园路中线）', () => {
  let worst = 0
  let at = null
  PLAN.internalRoads.forEach((l, i) => {
    for (let s = 0; s + 1 < l.length; s++) {
      const [ax, az] = l[s]
      const [bx, bz] = l[s + 1]
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5)
      for (let k = 0; k < n; k++) {
        const x0 = ax + ((bx - ax) * k) / n
        const z0 = az + ((bz - az) * k) / n
        const x1 = ax + ((bx - ax) * (k + 1)) / n
        const z1 = az + ((bz - az) * (k + 1)) / n
        const g = Math.abs(reliefHeight(x1, z1) - reliefHeight(x0, z0)) / Math.hypot(x1 - x0, z1 - z0)
        if (g > worst) {
          worst = g
          at = `r${i} (${x0.toFixed(1)}, ${z0.toFixed(1)})`
        }
      }
    }
  })
  assert.ok(worst <= 1 / RAMP_RUN + 0.002, `最陡 1:${(1 / worst).toFixed(1)} @ ${at}`)
})

test('台顶平整：台内（离边 ≥ 1.5 m）不低于台顶，八成以上恰好等于台顶', () => {
  for (const p of RELIEF_PADS) {
    const b = ringBounds(p.ring)
    let n = 0
    let flat = 0
    for (let x = b.minX; x <= b.maxX; x += 2) {
      for (let z = b.minZ; z <= b.maxZ; z += 2) {
        if (!insideRing(p.ring, x, z) || distToRing(p.ring, x, z) < 1.5) continue
        const h = reliefHeight(x, z)
        assert.ok(h >= p.top - 1e-9, `${p.id} (${x}, ${z}) ${h} < ${p.top}`)
        n++
        if (Math.abs(h - p.top) < 1e-9) flat++
      }
    }
    assert.ok(n > 20, p.id)
    assert.ok(flat / n > 0.8, `${p.id} 平台面占比 ${(flat / n).toFixed(2)}`)
  }
})

test('桥头接平：桥面两端施工高差 ≤ 0.3 m', () => {
  let count = 0
  for (const d of MLD_DECKS) {
    if (d.kind !== 'line') continue
    for (const [x, z] of [d.axis[0], d.axis[d.axis.length - 1]]) {
      assert.ok(reliefHeight(x, z) <= 0.3, `${d.id} 端 (${x.toFixed(1)}, ${z.toFixed(1)}) = ${reliefHeight(x, z).toFixed(2)}`)
      count++
    }
  }
  assert.ok(count >= 4)
})

test('正门广场、各水池不抬', () => {
  const g = MLD_PARK.gate
  for (let a = 0; a < 12; a++) {
    for (const r of [0, 8, 16]) {
      const x = g.x + Math.cos((a * Math.PI) / 6) * r
      const z = g.z + Math.sin((a * Math.PI) / 6) * r
      assert.equal(reliefHeight(x, z), 0, `正门 (${x.toFixed(1)}, ${z.toFixed(1)})`)
      assert.equal(reliefMark(x, z), 0)
    }
  }
  for (const id of ['laserPool', 'surfPool', 'waterWorld']) {
    for (const [x, z] of footprint(MLD_SITES[id])) assert.equal(reliefHeight(x, z), 0, `${id} (${x.toFixed(1)}, ${z.toFixed(1)})`)
  }
})

test('设施占地落在同一台面（扣除园路走廊；神马影院后墙贴城墙、台基下探与城堡西缘石基另验）', () => {
  const allow = new Set(['shenma'])
  const bad = []
  for (const [id, s] of Object.entries(MLD_SITES)) {
    if (allow.has(id)) continue
    let lo = Infinity
    let hi = -Infinity
    for (const [x, z] of footprint(s)) {
      if (roadDist(x, z) < ROAD_CORRIDOR) continue
      if (id === 'dreamCastle' && inCastlePlinth(x, z)) continue
      const h = reliefHeight(x, z)
      lo = Math.min(lo, h)
      hi = Math.max(hi, h)
    }
    // 4 m 地形网格在墙脚带插值本身就有 ~0.2 m，容差取 0.2（秋千北缘飞椅扫掠半径擦到中国城墙脚带 0.15 m）
    if (hi - lo > 0.2) bad.push(`${id} ${lo.toFixed(2)}..${hi.toFixed(2)}`)
  }
  assert.deepEqual(bad, [])
})

test('城堡台西缘 = 城堡西墙：石基盖住西角塔 / 院墙下的放坡，石基底不高于台下地面', () => {
  const s = MLD_SITES.dreamCastle
  const pad = RELIEF_PADS.find(p => p.id === 'dream-castle')
  let n = 0
  for (const [x, z] of footprint(s, 16)) {
    const h = reliefHeight(x, z)
    if (h >= pad.top - 1e-6) continue
    n++
    assert.ok(inCastlePlinth(x, z), `城堡占地 (${x.toFixed(1)}, ${z.toFixed(1)}) 落在放坡 ${h.toFixed(2)}，石基没盖到`)
    // 4 m 网格插值同样要在石基底之上（渲染地面 = groundHeight）
    for (const g of [h, groundHeight(x, z)]) assert.ok(g >= pad.top - CASTLE_PLINTH.h + 0.05, `石基底悬空 (${x.toFixed(1)}, ${z.toFixed(1)}) 地面 ${g.toFixed(2)}`)
  }
  assert.ok(n > 0, '城堡西缘不在放坡上了：石基可去掉')
})

test('台阶 1:2 ~ 1:3.5、直坡道 ≤ 1:12：底 / 顶接上两侧台面', () => {
  for (const s of RELIEF_STAIRS) {
    const run = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1])
    const ratio = run / (s.top - s.bottom)
    if (s.kind === 'ramp') assert.ok(ratio >= RAMP_RUN, `${s.id} 坡道 1:${ratio.toFixed(2)}`)
    else assert.ok(ratio >= 1.95 && ratio <= 3.5, `${s.id} 1:${ratio.toFixed(2)}`)
    assert.ok(Math.abs(reliefHeight(...s.b) - s.top) < 0.05, `${s.id} 顶 ${reliefHeight(...s.b)}`)
    assert.ok(reliefHeight(...s.a) - s.bottom < 0.3, `${s.id} 底 ${reliefHeight(...s.a)}`)
    assert.equal(reliefMark((s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2), s.kind === 'ramp' ? 1 : 3)
  }
})

test('台阶 / 坡道在 4 m 地形网格上采得到：中线与两侧地面坡度不超设计坡度（不断成陡坎、不成楔形）', async () => {
  const { groundSlope } = await import('./terrain.ts')
  const bad = []
  for (const s of RELIEF_STAIRS) {
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1])
    const ux = (s.b[0] - s.a[0]) / len
    const uz = (s.b[1] - s.a[1]) / len
    // 坡道 ≤ 1:12；台阶按设计坡度（网格两段插值，首段最陡）放 1.25 倍；另加自然起伏 0.05
    const lim = s.kind === 'ramp' ? 1 / RAMP_RUN + 0.05 : ((s.top - s.bottom) / len) * 1.25 + 0.05
    for (let t = 0.02; t <= 0.98; t += 0.02) {
      // 两侧各收 1.5 m：4 m 网格下台阶 / 坡道两缘本来就和挡墙带插值（梦幻大台阶半宽 3，实际等宽段 4 m）
      const side = Math.max(0, s.half - 1.5)
      for (const lat of [0, -side, side]) {
        const x = s.a[0] + ux * len * t - uz * lat
        const z = s.a[1] + uz * len * t + ux * lat
        const g = groundSlope(x, z)
        if (g > lim) {
          bad.push(`${s.id} t=${t.toFixed(2)} lat=${lat.toFixed(1)} 坡度 ${g.toFixed(2)} > ${lim.toFixed(2)}`)
          break
        }
      }
    }
  }
  assert.deepEqual(bad, [])
})

test('火山坡：台层逐级升高、火山口下凹、着色掩码为岩带', () => {
  for (const c of RELIEF_CONES) {
    let prev = 0
    for (const [r, top] of c.tiers) {
      assert.ok(top > prev)
      prev = top
      // 登顶步道（§20）绕山一圈、每条射线总会在某层切过台面：按方位抽 72 处，步道挖填收坡以外的照旧是台面高
      const g = trailGeo(c)
      let n = 0
      for (let k = 0; k < 72; k++) {
        const t = (k / 72) * Math.PI * 2
        const x = c.x + (r - 0.2) * Math.cos(t)
        const z = c.z + (r - 0.2) * Math.sin(t)
        if (g && trailNearest(g, x, z).d < g.trail.half + 6 / g.trail.bank) continue
        n++
        assert.ok(Math.abs(reliefHeight(x, z) - top) < 0.05, `${c.id} r${r} (${x.toFixed(1)}, ${z.toFixed(1)})`)
      }
      assert.ok(n >= 8, `${c.id} r${r} 步道外台面方位 ${n}/72`)
    }
    const rim = c.tiers[c.tiers.length - 1][1]
    assert.ok(reliefHeight(c.x, c.z) < rim - c.crater.depth * 0.9)
    assert.equal(reliefMark(c.x + c.tiers[0][0], c.z), 2)
  }
})

test('台边压顶段：≤ 2 m 一段，避开坡道口与台阶口', () => {
  const segs = padEdgeSegments()
  assert.ok(segs.length > 200)
  for (const s of segs) {
    assert.ok(Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) <= 2.0001)
    const mx = (s.a[0] + s.b[0]) / 2
    const mz = (s.a[1] + s.b[1]) / 2
    assert.ok(roadDist(mx, mz) >= 6.6 - 1e-6, `${s.pad} 压路口 (${mx.toFixed(1)}, ${mz.toFixed(1)})`)
    for (const st of RELIEF_STAIRS) assert.ok(Math.hypot(mx - st.b[0], mz - st.b[1]) >= st.half + 0.6 - 1e-6, `${s.pad} 压台阶口 ${st.id}`)
  }
})
