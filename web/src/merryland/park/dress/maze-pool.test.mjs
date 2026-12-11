// IDOK-644 V2-E：排队迷宫单测池 = 运行时池 —— 迷宫在片区落笔前先排（core/park.ts 与单测同一个 planQueueMazes 调用）：
// 结构（魔术城堡岩壁、过山车陆上墩，纯数据）进池预占；装饰（片区手种树、园路路灯）落笔时让迷宫（mazeYield）。
// 单测框与运行时框逐格一致；水枪大战门外支路（施工高 0）接上园路网，NPC 去水枪走新路、不穿迷宫 / 围合 / 墙。
import assert from 'node:assert/strict'
import test from 'node:test'
import { isWater, walkable, zoneAt } from '../../collision.ts'
import { WATERGUN_SPUR, getPathQuery } from '../core/paths.ts'
import { reliefHeight, reliefMark } from '../relief.ts'
import { groundHeight } from '../terrain.ts'
import { FENCE_TREE_RING_R, GATE_FENCE_TREES } from '../lands/gate/spec.ts'
import { FOLK_TREE_PIT_R, folkTreeSpots } from '../lands/china/spec.ts'
import { coasterPierSpots, coasterTrack, pierObstacle } from '../lands/pacific/coaster-piers.ts'
import { LAMP_R, lampObstacle, lampSpots } from './park-roads.ts'
import { planEnclosures, withEnclosureExits, enclosureObstacles } from './enclosure.ts'
import { inZone, mazeLandPool, mazeObstacles, mazePoolMisses, mazeSpecPool, mazeYield, pathEdgeDist, planQueueMazes } from './queue-maze.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const base = mazeSpecPool(specs)
  const paths = getPathQuery()
  const plans = planQueueMazes(attractions, paths, base)
  cache = { specs, attractions, base, paths, plans }
  return cache
}

const sig = m =>
  `${m.lanes}/${m.activeLanes} o(${m.frame.o.map(v => v.toFixed(2))}) u(${m.frame.u.map(v => v.toFixed(3))}) ` +
  `D${m.frame.depth.toFixed(2)} W${m.frame.width.toFixed(2)} arch(${m.arch.x.toFixed(2)},${m.arch.z.toFixed(2)})`

/**
 * 运行时框（构建版 ?merryland=park 桌面 / 移动两档 planParkMazes 结果，两档相同）：道数 / 启用道数、框原点、长轴、进深、宽、牌坊位。
 * 前 4 个是 V2 地形第 2 步遗留的「单测框 ≠ 运行时框」：疯狂秋千 / 旋转木马 / 魔术城堡（民俗广场手种树压框，旧运行时框队位不够 / 换了朝向）、
 * 破浪过山车（路灯 + 墩不在单测池、两档墩位不同 → 两档框不同，旧桌面框茅草伞压队道）。现在这 4 个运行时框 = 原单测框（过山车按墩预占后的框）。
 */
const RUNTIME_FRAMES = {
  'china.swing': '7/7 o(146.13,131.22) u(0.383,-0.924) D7.35 W9.24 arch(157.21,126.88)',
  'china.carousel': '4/4 o(174.32,108.82) u(-0.707,-0.707) D18.40 W5.28 arch(167.19,114.81)',
  'west.castle': '3/3 o(214.38,75.10) u(0.000,1.000) D18.40 W3.96 arch(211.08,97.50)',
  'pacific.coaster': '3/3 o(168.34,79.66) u(0.924,-0.383) D9.15 W3.96 arch(174.19,71.98)',
  'china.shenma': '11/3 o(116.91,196.14) u(0.039,0.999) D6.00 W14.52 arch(101.70,201.93)',
  'pirate.ship': '6/6 o(86.74,-19.74) u(-0.383,0.924) D10.50 W7.92 arch(78.28,-22.37)',
  'dream.flying': '6/4 o(112.70,-52.96) u(1.000,0.000) D16.35 W7.92 arch(113.50,-64.88)',
  'dream.castle': '7/5 o(232.48,-52.85) u(-0.136,0.991) D6.90 W9.24 arch(239.72,-42.47)',
  'china.spin': '3/3 o(233.89,155.68) u(0.554,-0.833) D17.80 W3.96 arch(236.68,137.11)',
  'dream.scream': '5/5 o(190.39,-73.70) u(-0.924,-0.383) D9.15 W6.60 arch(178.92,-67.84)',
  'mantuoluo.cruise': '4/4 o(-59.31,-187.70) u(-0.981,0.196) D10.95 W5.28 arch(-58.89,-181.48)',
  'pirate.storm': '4/4 o(50.36,-16.93) u(0.000,1.000) D6.45 W5.28 arch(45.74,-17.83)',
  'west.journey': '3/3 o(244.82,-6.76) u(0.667,0.745) D17.25 W3.96 arch(254.47,8.96)',
  'dream.water': '6/6 o(273.10,-59.98) u(-1.000,-0.000) D5.10 W7.92 arch(272.30,-50.46)',
  'mantuoluo.fuman': '3/3 o(-128.25,-114.75) u(0.996,-0.090) D16.00 W3.96 arch(-112.53,-109.79)',
  'europe.panda': '6/4 o(17.36,-45.64) u(0.707,0.707) D5.10 W7.92 arch(10.53,-42.20)',
  'pacific.surf': '3/3 o(115.80,21.66) u(1.000,0.000) D6.90 W3.96 arch(121.90,28.02)',
  'west.htl': '6/4 o(213.12,-24.04) u(0.000,1.000) D16.00 W7.92 arch(220.38,-24.94)',
  'mantuoluo.yuelao': '6/4 o(-72.88,-143.60) u(0.924,-0.383) D16.00 W7.92 arch(-73.06,-135.66)',
  'pacific.laser': '3/3 o(97.00,101.90) u(0.000,1.000) D10.95 W3.96 arch(92.14,112.05)',
  'europe.kart': '4/4 o(13.51,-10.29) u(0.383,-0.924) D9.15 W5.28 arch(8.11,-13.40)',
  'pacific.bungee': '3/3 o(87.75,49.67) u(-0.383,0.924) D16.00 W3.96 arch(89.29,66.76)',
}

test('V2-E 迷宫框统一：疯狂秋千 / 旋转木马 / 魔术城堡 / 破浪过山车（及其余 18 座）单测框 = 运行时框，逐格一致', async () => {
  const { plans } = await setup()
  assert.deepEqual([...plans.keys()].sort(), Object.keys(RUNTIME_FRAMES).sort())
  for (const [id, want] of Object.entries(RUNTIME_FRAMES)) assert.equal(sig(plans.get(id)), want, `${id} 框变了`)
})

test('V2-E 迷宫池：魔术城堡岩壁 1 块 + 过山车陆上墩（两档同位，移动墩 ⊂ 桌面墩）都在池里', () => {
  const pool = mazeLandPool()
  assert.equal(pool.filter(o => o.label === 'magic-castle').length, 1)
  const piers = pool.filter(o => o.label === 'coaster-support')
  const desk = coasterPierSpots(coasterTrack(true), true).filter(p => p.land)
  const mob = coasterPierSpots(coasterTrack(false), false).filter(p => p.land)
  assert.ok(desk.length >= 10 && mob.length >= 5, `陆上墩 桌面 ${desk.length} / 移动 ${mob.length}`)
  // 移动墩距 = 桌面 2 倍：每个移动墩都落在某个桌面墩上（两档轨道细分不同，差 < 2 cm）
  for (const p of mob) assert.ok(desk.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 0.02 && q.r === p.r), `移动墩 ${p.x.toFixed(2)},${p.z.toFixed(2)} 不在桌面墩上`)
  for (const p of [...desk, ...mob]) {
    const o = pierObstacle(p)
    assert.ok(piers.some(q => q.x === o.x && q.z === o.z && q.r === o.r), `墩 ${p.x.toFixed(2)},${p.z.toFixed(2)} 不在池里`)
  }
})

test('V2-E 装饰让迷宫：民俗广场树 5 → 3、白围墙行道树 11 棵不动、园路路灯 119 → 118，其余树 / 灯逐棵不变', async () => {
  const { plans } = await setup()
  const gate = GATE_FENCE_TREES.filter(t => !mazeYield(t.x, t.z, FENCE_TREE_RING_R, plans))
  const folk = folkTreeSpots().filter(t => !mazeYield(t.x, t.z, FOLK_TREE_PIT_R, plans))
  const lamps = lampSpots().filter(l => !mazeYield(l.x, l.z, LAMP_R, plans))
  assert.equal(GATE_FENCE_TREES.length, 11)
  assert.equal(gate.length, 11)
  // 6 → 5：(170.59, 88.59) 压在破浪过山车出站低段上，china/spec 按 coasterLowDist 不种
  assert.equal(folkTreeSpots().length, 5)
  // 让掉的 2 棵：(153.98, 128) 疯狂秋千、(164.2, 104) 旋转木马迷宫上（魔术城堡按需 3 道后让出 (201.41, 88.59)）
  assert.equal(folk.length, 3)
  assert.equal(lampSpots().length, 119)
  // 让掉的 1 盏：(171.81, 72.32) 破浪过山车牌坊前
  assert.equal(lamps.length, 118)
})

test('V2-E 迷宫不压片区树 / 路灯 / 过山车墩 / 岩壁（栏线外扩 0.15 m 内无碰撞）', async () => {
  const { plans, base } = await setup()
  const gate = GATE_FENCE_TREES.filter(t => !mazeYield(t.x, t.z, FENCE_TREE_RING_R, plans))
  const folk = folkTreeSpots().filter(t => !mazeYield(t.x, t.z, FOLK_TREE_PIT_R, plans))
  const decor = [
    ...[...gate, ...folk].map(t => ({ kind: 'circle', x: t.x, z: t.z, r: FOLK_TREE_PIT_R, label: 'tree' })),
    ...lampSpots().filter(l => !mazeYield(l.x, l.z, LAMP_R, plans)).map(lampObstacle),
  ]
  assert.deepEqual(mazePoolMisses(plans, [...base, ...mazeLandPool(), ...decor]), [])
})

/** 折线按弧长每 step 采样：[x, z, 切向 tx, tz, 弧长 s]。 */
function walk(line, step) {
  const out = []
  let acc = 0
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]
    const [bx, bz] = line[i]
    const L = Math.hypot(bx - ax, bz - az)
    const tx = (bx - ax) / L
    const tz = (bz - az) / L
    for (let s = 0; s < L; s += step) out.push([ax + tx * s, az + tz * s, tx, tz, acc + s])
    acc += L
  }
  const [x, z] = line[line.length - 1]
  out.push([x, z, 0, 0, acc])
  return out
}

function segD(x, z, a, b) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)
}

test('V2-E 水枪支路：施工高 0、坡度 ≤ 1:12、全程梦幻世界陆地，不压迷宫 / 围合 / 出口通道 / 碰撞，接上园路网', async () => {
  const { attractions, base, paths, plans } = await setup()
  const g = paths.graph
  const node = g.nodes.find(n => n.ref === 'watergun')
  assert.ok(node && node.kind === 'entrance', '图里没有水枪大战入口节点')
  const spur = g.edges.find(e => e.a === node.id || e.b === node.id)
  assert.ok(spur && spur.kind === 'secondary' && spur.widthM === 3, '水枪支路不是 3 m 次路')
  // NPC 寻路：从全园最远的节点走到水枪门口，最后一段走的就是新支路
  const far = g.nodes.reduce((a, n) => (Math.hypot(n.x - node.x, n.z - node.z) > Math.hypot(a.x - node.x, a.z - node.z) ? n : a))
  const r = paths.route([far.x, far.z], [node.x, node.z])
  assert.ok(r && r.edges.length > 1, '园路网到不了水枪门口')
  assert.equal(r.edges[r.edges.length - 1], spur.id)

  const ed = pathEdgeDist(paths)
  const enc = planEnclosures({ edgeDist: ed, extra: base, mazes: plans, attractions })
  const fin = withEnclosureExits(plans, enc)
  const obs = [...base, ...mazeLandPool(), ...[...fin.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(e => enclosureObstacles(e))]
  const half = spur.widthM / 2
  // 起点 = 水世界台阶脚（与台阶支路、水世界出口通道共用的路口）：头 3.5 m 只查中线高度，路缘贴着台阶末级与出口闸
  const JUNCTION_M = 3.5
  // 实际地面坡度从起点查：V2-E 第 5 步台边加密后台阶脚不再被 4 m 网格插值成 ≈ 1:9 缓坡（改前从 8 m 起查）
  const GROUND_M = 0
  let prev = null
  let prevH = null
  for (const [cx, cz, tx, tz, s] of walk(WATERGUN_SPUR, 0.5)) {
    if (s >= 0.5) assert.ok(reliefHeight(cx, cz) < 0.05, `${cx.toFixed(1)},${cz.toFixed(1)} 施工高 ${reliefHeight(cx, cz).toFixed(2)}`)
    // relief.test「园路坡度 ≤ 1:12」同口径：施工高差沿中线
    if (prev) assert.ok(Math.abs(reliefHeight(cx, cz) - reliefHeight(...prev)) / Math.max(0.1, Math.hypot(cx - prev[0], cz - prev[1])) <= 1 / 12, `${cx.toFixed(1)},${cz.toFixed(1)} 施工坡度`)
    prev = [cx, cz]
    for (const o of [-half, -half / 2, 0, half / 2, half]) {
      const x = cx - tz * o
      const z = cz + tx * o
      const at = `${x.toFixed(1)},${z.toFixed(1)}`
      for (const m of plans.values()) assert.ok(!m.zones.some(zn => inZone(zn, x, z, 0)), `${at} 压 ${m.id} 迷宫`)
      for (const [id, e] of enc) for (const sg of [...e.fence, ...e.corridor]) assert.ok(segD(x, z, sg.a, sg.b) >= 0.3, `${at} 贴着 ${id} 围合 / 出口通道`)
      if (s < JUNCTION_M) continue
      assert.equal(zoneAt(x, z), 'dream', `${at} 出了梦幻世界`)
      assert.ok(!isWater(x, z), `${at} 落水`)
      assert.equal(reliefMark(x, z), 0, `${at} 压挡墙 / 坡道 / 台阶`)
      assert.ok(reliefHeight(x, z) < 0.05, `${at} 不在施工高 0`)
      assert.ok(walkable(x, z, 0.3, obs), `${at} 压碰撞`)
    }
    if (s < GROUND_M) continue
    const h = groundHeight(cx, cz)
    if (prevH !== null) assert.ok(Math.abs(h - prevH) / 0.5 <= 1 / 12, `${cx.toFixed(1)},${cz.toFixed(1)} 坡度 ${(Math.abs(h - prevH) / 0.5).toFixed(3)}`)
    prevH = h
  }
})
