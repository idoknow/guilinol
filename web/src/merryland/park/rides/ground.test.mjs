// V2-E 地形落地第 3 步：各乘坐站台 / 上下客点 / 架脚接地形（施工高差 relief.ts + 渲染地面 groundHeight）。
// 施工台面要平：站台盒 / 上下客点同一台面、不压墙带 / 台阶 / 火山台层；渲染地面（4 m 网格插值 + 自然起伏）按项目记容差，只许收紧。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { MLD_SITES, localToWorld } from '../../contract.ts'
import { reliefHeight, reliefMark } from '../relief.ts'
import { groundHeight, groundMinUnder, isWaterAt } from '../terrain.ts'
import { RIG_C, screamRigObstacles } from './dream.scream/layout.ts'
import screamFlow from './dream.scream/flow.ts'
import { HALL_BASE } from './china.shenma/layout.ts'

const DIR = new URL('./', import.meta.url)
const FLOWS = []
for (const id of readdirSync(DIR).sort()) {
  if (!existsSync(new URL(`${id}/flow.ts`, DIR))) continue
  FLOWS.push([id, (await import(new URL(`${id}/flow.ts`, DIR).href)).default])
}

/** 站台盒（MldSite 约定：x = cx + u cos + v sin，z = cz − u sin + v cos）0.5 m 取点，去掉水面。 */
function boxPts(b, step = 0.5) {
  const c = Math.cos(b.rot ?? 0)
  const s = Math.sin(b.rot ?? 0)
  const out = []
  for (let u = -b.hw; u <= b.hw + 1e-6; u += step) {
    for (let v = -b.hd; v <= b.hd + 1e-6; v += step) {
      const x = b.x + u * c + v * s
      const z = b.z - u * s + v * c
      if (!isWaterAt(x, z)) out.push([x, z])
    }
  }
  return out
}

function span(pts, f) {
  let lo = Infinity
  let hi = -Infinity
  for (const [x, z] of pts) {
    const h = f(x, z)
    lo = Math.min(lo, h)
    hi = Math.max(hi, h)
  }
  return { lo, hi, d: hi - lo }
}

/**
 * 渲染地面起伏容差（m，站台盒内 groundHeight 最高 − 最低）：默认 0.1；下列是自然起伏 / 网格插值，项目自己的座位 / 台基跟地面走，
 * 第 5 步台边网格加密 + 林丘压平后收紧。只许改小。
 */
const GROUND_TOL = {
  'dream.flying': 2.7, // 林丘自然坡（施工高 0），塔基圆台按锚点
  'mantuoluo.fuman': 3.8, // 曼陀罗园坡地，座位按 groundHeight − 楼板（fuman/seat.ts）
  'pacific.bungee': 0.8, // 林丘东麓自然坡
  'europe.kart': 0.65, // 场地西北角自然起伏（卡丁车那路悬着，只记账）
  'west.htl': 0.65, // 梦幻高地南缘墙脚带外 4 m 网格插值（施工高同为 0），第 5 步台边加密
}
const GROUND_DEFAULT = 0.1

test('站台盒施工台面平：同一台面、不压台阶 / 火山台层，与上客点同台面', () => {
  const bad = []
  for (const [id, f] of FLOWS) {
    const boxes = [f.stationBox, ...(f.stations ?? [])].filter(Boolean)
    for (const [i, b] of boxes.entries()) {
      const pts = boxPts(b)
      if (!pts.length) continue
      const r = span(pts, reliefHeight)
      if (r.d > 0.05) bad.push(`${id} 盒${i} 施工高 ${r.lo.toFixed(2)}..${r.hi.toFixed(2)}`)
      const m = pts.filter(([x, z]) => reliefMark(x, z) >= 2).length
      if (m) bad.push(`${id} 盒${i} 压台阶 / 火山台层 ${m} 点`)
      if (i === 0 && f.load && !isWaterAt(...f.load) && Math.abs(reliefHeight(...f.load) - r.lo) > 0.05) bad.push(`${id} 上客点施工高 ${reliefHeight(...f.load).toFixed(2)} ≠ 站台 ${r.lo.toFixed(2)}`)
    }
  }
  assert.deepEqual(bad, [])
})

test('上 / 下客点与出口不落墙带 / 台阶，上下客同一台面', () => {
  const bad = []
  for (const [id, f] of FLOWS) {
    for (const k of ['load', 'unload', 'exit']) {
      const p = f[k]
      if (!p || isWaterAt(...p)) continue
      if (reliefMark(...p) !== 0) bad.push(`${id} ${k} 落在 mark ${reliefMark(...p)}`)
    }
    if (f.load && f.unload && Math.abs(reliefHeight(...f.load) - reliefHeight(...f.unload)) > 0.05) bad.push(`${id} 上下客不同台面`)
  }
  assert.deepEqual(bad, [])
})

test('站台盒渲染地面起伏在容差内（自然坡 / 网格插值按项目记账，只许收紧）', () => {
  const bad = []
  const seen = new Set()
  for (const [id, f] of FLOWS) {
    const boxes = [f.stationBox, ...(f.stations ?? [])].filter(Boolean)
    let worst = 0
    for (const b of boxes) {
      const pts = boxPts(b)
      if (pts.length) worst = Math.max(worst, span(pts, groundHeight).d)
    }
    const tol = GROUND_TOL[id] ?? GROUND_DEFAULT
    if (worst > tol) bad.push(`${id} 地面起伏 ${worst.toFixed(2)} > ${tol}`)
    if (id in GROUND_TOL) {
      seen.add(id)
      // 容差表不留死账：实际起伏比容差小一截就该收紧
      if (worst < tol - 0.3 && worst <= GROUND_DEFAULT) bad.push(`${id} 已平（${worst.toFixed(2)}），从 GROUND_TOL 删掉`)
    }
  }
  for (const id of Object.keys(GROUND_TOL)) if (!seen.has(id)) bad.push(`GROUND_TOL 里的 ${id} 没有 flow.ts`)
  assert.deepEqual(bad, [])
})

test('惊声尖叫：架脚 / 上客台 / 摆动包络全落在梦幻高地同一台面（城堡台西缘退到城堡西墙）', () => {
  const s = MLD_SITES.screamSwing
  const ry = screamFlow.stationBox.rot
  // flow.stationBox.rot = 运行时 place 朝向：盒心 = 摆架局部 (0, −3) = RIG_C
  const c = localToWorld(s.x, s.z, ry, 0, -3)
  assert.ok(Math.hypot(c.x - RIG_C[0], c.z - RIG_C[1]) < 0.05, `RIG_C 与 site + rot 对不上 (${c.x.toFixed(2)}, ${c.z.toFixed(2)})`)
  const level = reliefHeight(s.x, s.z)
  const y0 = groundHeight(s.x, s.z)
  const bad = []
  for (const o of screamRigObstacles(s.x, s.z, ry)) {
    const pts = o.kind === 'circle'
      ? [[o.x, o.z], ...Array.from({ length: 12 }, (_, a) => [o.x + o.r * Math.cos((a * Math.PI) / 6), o.z + o.r * Math.sin((a * Math.PI) / 6)])]
      : boxPts(o)
    for (const [x, z] of pts) {
      const mk = reliefMark(x, z)
      const r = reliefHeight(x, z)
      const g = groundHeight(x, z)
      if (mk !== 0 || Math.abs(r - level) > 0.02 || Math.abs(g - y0) > 0.05) {
        bad.push(`${o.label} (${x.toFixed(1)}, ${z.toFixed(1)}) mark ${mk} 施工高 ${r.toFixed(2)} 地面 ${g.toFixed(2)} / 锚点 ${y0.toFixed(2)}`)
        break
      }
    }
  }
  assert.deepEqual(bad, [])
})

test('神马影院：台基后半落在城台南缘放坡上，按占地最低地面下探，底不悬空', () => {
  const s = MLD_SITES.shenma
  // lands/china/rides.ts shenma()：place(s.x, s.z, s.rot)，台基 = 局部 (0, cz) 半宽 hw / 半深 hd，底 = 锚点 − 0.2 − (sinkUnder + 0.05)；这里 0.25 m 细取点复核 1 m 取点没漏低处
  const p = { x: s.x, y: groundHeight(s.x, s.z), z: s.z, ry: s.rot }
  const sink = p.y - groundMinUnder(p.x, p.z, p.ry, HALL_BASE.hw, HALL_BASE.hd, 0, HALL_BASE.cz) // = kits/legacy.ts sinkUnder
  assert.ok(sink > 1, `台基已不跨放坡（下探 ${sink.toFixed(2)}）：去掉 sinkUnder`)
  const bottom = p.y - 0.2 - (sink + 0.05)
  const c = Math.cos(s.rot)
  const sn = Math.sin(s.rot)
  let lo = Infinity
  for (let u = -HALL_BASE.hw; u <= HALL_BASE.hw + 1e-6; u += 0.25) {
    for (let v = HALL_BASE.cz - HALL_BASE.hd; v <= HALL_BASE.cz + HALL_BASE.hd + 1e-6; v += 0.25) {
      lo = Math.min(lo, groundHeight(s.x + u * c + v * sn, s.z - u * sn + v * c))
    }
  }
  assert.ok(lo >= bottom + 0.05, `台基底 ${bottom.toFixed(2)} 高过占地最低地面 ${lo.toFixed(2)}`)
})
