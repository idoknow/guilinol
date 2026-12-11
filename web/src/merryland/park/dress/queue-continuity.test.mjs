import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_DECKS, MLD_SITES, localToWorld } from '../../contract.ts'
import { getPathQuery } from '../core/paths.ts'
import { walkable } from '../../collision.ts'
import { berthAngle, LASER_CAPACITY, LASER_RADIUS } from '../rides/pacific.laser/seat.ts'
import { CROSSING_EXEMPTIONS, planEnclosures, RAIL_ROAD_M } from './enclosure.ts'
import { DECK_RAMP_K } from '../play/ride-flow.ts'
import { inSite, MAZE_PITCH_M, mazeSpecPool, pathEdgeDist, polyDist, planQueueMazes, polyLength } from './queue-maze.ts'

// 78aaee8b；引道按 E 到第一道端盖开口的折线弧长计（含绕行拐点）。
const baseline = {
  'china.carousel': { entrance: [ 184.65142099749613, 113.9821447178835 ], length: 3.66 },
  'china.swing': { entrance: [ 160.40758215976905, 124.89158351958899 ], length: 6.39 },
  'china.spin': { entrance: [ 215.3318319255187, 145.58548655293743 ], length: 7.32 },
  'china.shenma': { entrance: [ 149.8729066475745, 195.32779757565925 ], length: 17.87 },
  'west.htl': { entrance: [ 219.52246688724463, -33.99893921685692 ], length: 7.11 },
  'west.journey': { entrance: [ 244.30679915587797, -18.392392239992684 ], length: 1.12 },
  'west.castle': { entrance: [ 224.98741514976825, 72.15917606693102 ], length: 16.36 },
  'dream.flying': { entrance: [ 108.49641729951881, -47.37313965505895 ], length: 5.93 },
  'dream.scream': { entrance: [ 201.39999961853027, -58.150001525878906 ], length: 9.00 },
  'dream.castle': { entrance: [ 224.9000015258789, -60.150001525878906 ], length: 8.55 },
  'dream.water': { entrance: [ 270.9130229953754, -53.11103232394582 ], length: 2.23 },
  'pirate.ship': { entrance: [ 83.5, -24 ], length: 4.79 },
  'pirate.storm': { entrance: [ 47.05515723008962, -25.925776090548656 ], length: 9.38 },
  'pacific.bungee': { entrance: [ 89.3528560990084, 46.55115316996309 ], length: 5.35 },
  'pacific.surf': { entrance: [ 125.59899231631724, 7.921819084840134 ], length: 0.00 },
  'pacific.coaster': { entrance: [ 156.97595474963694, 75.94548063466223 ], length: 15.36 },
  'pacific.laser': { entrance: [ 95.99462485313416, 86.85884914398193 ], length: 12.60 },
  'europe.kart': { entrance: [ 7.335201569981365, -28.52452770962476 ], length: 3.76 },
  'europe.panda': { entrance: [ 16.26845254211743, -54.87227506483681 ], length: 12.75 },
  'mantuoluo.yuelao': { entrance: [ -80.02995132786162, -158.49467943436812 ], length: 18.54 },
  'mantuoluo.fuman': { entrance: [ -129.8242876862759, -107.48203578744659 ], length: 4.46 },
  'mantuoluo.cruise': { entrance: [ -51.47800428315285, -185.22439914336942 ], length: 5.44 },
}

const lands = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
const specs = await Promise.all(lands.map(async land => {
  const mod = await import(`../lands/${land}/spec.ts`)
  return Object.values(mod).find(v => Array.isArray(v?.attractions))
}))
const attractions = specs.flatMap(s => s.attractions)
const extra = mazeSpecPool(specs)
const paths = getPathQuery()
const edge = pathEdgeDist(paths)
const mazes = planQueueMazes(attractions, paths, extra)
const flows = new Map(await Promise.all(Object.keys(baseline).map(async id => [
  id, (await import(`../rides/${id}/flow.ts`)).default,
])))
const enclosure = planEnclosures({ attractions, extra, mazes, edgeDist: edge, flows })

function checkLine(id, line, clearance) {
  for (let i = 1; i < line.length; i++) {
    const [x, z] = line[i - 1]
    const dx = line[i][0] - x
    const dz = line[i][1] - z
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.25))
    for (let k = 0; k <= steps; k++) {
      const d = edge(x + dx * k / steps, z + dz * k / steps)
      assert.ok(d >= clearance, `${id} 路缘净距 ${d.toFixed(3)} < ${clearance}`)
    }
  }
}

test('全园围合齐全，横穿名单与现场遗留逐项对应', () => {
  assert.deepEqual([...enclosure.keys()].sort(), Object.keys(baseline).sort())
  assert.deepEqual(CROSSING_EXEMPTIONS, ['mantuoluo.cruise', 'mantuoluo.yuelao', 'pirate.storm'])
  assert.deepEqual([...enclosure.values()].filter(e => e.crossing).map(e => e.id).sort(), CROSSING_EXEMPTIONS)
})

test('镭射战船候船木台避开公共路、其他甲板和项目，保留池沿开口和八个泊位', () => {
  const dock = MLD_DECKS.find(d => d.id === 'laser-dock')
  assert.equal(dock?.kind, 'rect')
  assert.ok(dock.queue && dock.hw <= 4 && dock.hd <= 13.2)
  const pool = MLD_SITES.laserPool
  const others = Object.values(MLD_SITES).filter(site => site !== pool)
  const otherDecks = MLD_DECKS.filter(d => d !== dock)
  const nu = Math.ceil(2 * dock.hw / 0.2), nv = Math.ceil(2 * dock.hd / 0.2)
  // 每个格点外扩半格对角线，覆盖整个台面和四边。
  const margin = Math.hypot(dock.hw / nu, dock.hd / nv)
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const { x, z } = localToWorld(dock.x, dock.z, dock.rot, dock.hw * (2 * i / nu - 1), dock.hd * (2 * j / nv - 1))
    assert.ok(edge(x, z) > margin, '木台压园路')
    for (const site of others) assert.ok(!inSite(site, x, z, margin), '木台压其他项目')
    for (const d of otherDecks) {
      const overlaps = d.kind === 'rect' ? inSite(d, x, z, margin) : polyDist([x, z], d.axis) <= d.outerHalf + margin
      assert.ok(!overlaps, d.id)
    }
  }
  function distanceToDock(x, z) {
    const p = localToWorld(0, 0, -dock.rot, x - dock.x, z - dock.z)
    return Math.hypot(Math.max(0, Math.abs(p.x) - dock.hw), Math.max(0, Math.abs(p.z) - dock.hd))
  }
  // 池沿开口为正西两侧各 0.19 rad，连同 0.45 m 驳岸半宽留空。
  for (let i = 0; i <= 40; i++) {
    const a = -Math.PI / 2 - 0.19 + 0.38 * i / 40
    assert.ok(distanceToDock(pool.x + pool.r * Math.sin(a), pool.z + pool.r * Math.cos(a)) > 0.45 + pool.r * 0.38 / 80)
  }
  for (let slot = 0; slot < LASER_CAPACITY; slot++) {
    const a = berthAngle(slot)
    assert.ok(distanceToDock(pool.x + LASER_RADIUS * Math.sin(a), pool.z + LASER_RADIUS * Math.cos(a)) > 1.05, '木台压船体胶圈')
  }
  const e = enclosure.get('pacific.laser')
  // 甲板为凸矩形，折线顶点都在台上即可保证整段落在同一块木板上。
  for (const p of [...e.queue, ...e.board, e.unload]) assert.ok(inSite(dock, ...p, 0), '候船或上下客点离开木台')
  for (const line of [e.queue, e.board]) for (let i = 1; i < line.length; i++) {
    const [x, z] = line[i - 1], dx = line[i][0] - x, dz = line[i][1] - z
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.25))
    for (let j = 0; j <= n; j++) assert.ok(walkable(x + dx * j / n, z + dz * j / n, 0.35, extra), '上船动线离开可走面')
  }
})

for (const [id, flow] of flows) {
  if (CROSSING_EXEMPTIONS.includes(id)) continue
  test(`${id} 从牌坊到上座点全程同侧`, () => {
    const e = enclosure.get(id)
    assert.ok(e)
    assert.equal(e.crossing, false)
    assert.deepEqual(e.gates.map(g => g.kind), ['load', 'exit'])
    checkLine(id, e.queue, 0)
    checkLine(id, e.board, 0)
    for (const s of e.corridor) checkLine(id, [s.a, s.b], RAIL_ROAD_M)
    const m = mazes.get(id)
    const f = m.frame
    // 扫整块矩形，包括四边；只查角点会漏掉窄支路端头。
    const nu = Math.ceil(f.depth / 0.25)
    const nv = Math.ceil(f.width / 0.25)
    for (let i = 0; i <= nu; i++) {
      const x = f.o[0] + f.u[0] * i * f.depth / nu
      const z = f.o[1] + f.u[1] * i * f.depth / nu
      for (let j = 0; j <= nv; j++) {
        assert.ok(edge(x + f.v[0] * j * f.width / nv, z + f.v[1] * j * f.width / nv) >= RAIL_ROAD_M, `${id} 迷宫盒压路`)
      }
    }
    const gate = e.gates[0]
    const a = attractions.find(a => a.id === id)
    const box = flow.stationBox ?? a.stationBox ?? MLD_SITES[a.site]
    let gap = Math.hypot(gate.x - e.load[0], gate.z - e.load[1])
    if (box?.hw !== undefined) {
      const dx = gate.x - box.x, dz = gate.z - box.z
      const c = Math.cos(box.rot ?? 0), s = Math.sin(box.rot ?? 0)
      const u = Math.abs(dx * c - dz * s) - box.hw
      const v = Math.abs(dx * s + dz * c) - box.hd
      const boundary = u <= 0 && v <= 0 ? -Math.max(u, v) : Math.hypot(Math.max(0, u), Math.max(0, v))
      gap = Math.min(gap, boundary)
    }
    // V2 甲板站台（flow.loadY）：过闸末段 loadY × DECK_RAMP_K 米是上台引坡（站台的一部分）：闸离坡脚 ≤ 3 m
    if (flow.loadY > 0) gap = Math.min(gap, Math.hypot(gate.x - e.load[0], gate.z - e.load[1]) - flow.loadY * DECK_RAMP_K)
    assert.ok(gap <= 3, `${id} 上客闸离站台 ${gap.toFixed(2)} m`)
  })
}

test('逐项引道长度及入口变更', () => {
  const rows = []
  for (const [id, before] of Object.entries(baseline)) {
    const m = mazes.get(id)
    const { o, v } = m.frame
    const hx = o[0] + v[0] * MAZE_PITCH_M / 2, hz = o[1] + v[1] * MAZE_PITCH_M / 2
    const end = m.queue.findIndex(p => Math.hypot(p[0] - hx, p[1] - hz) < 0.02)
    assert.ok(end >= 0, id)
    const p = attractions.find(a => a.id === id).entrance
    rows.push({ 项目: id, 原引道米: before.length, 新引道米: +polyLength(m.queue.slice(0, end + 1)).toFixed(2),
      修改入口: Math.hypot(p[0] - before.entrance[0], p[1] - before.entrance[1]) > 0.001 })
  }
  console.table(rows)
})
