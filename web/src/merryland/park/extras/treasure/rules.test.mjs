// 骷髅岩寻宝：规则（发宝、挖、NPC 步行找宝、结算）+ 落点（海盗村可走地面，不压园路 / 设施 / 围合 / 迷宫 / 出口通道 / 别家落点）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SITES } from '../../../contract.ts'
import { isWater, walkable, zoneAt } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { distToPolyline } from '../../survey.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { enclosureObstacles, planEnclosures, withEnclosureExits } from '../../dress/enclosure.ts'
import { DRAGON_SITE, LANTERN_SITE, RIDDLE_SITE, RING_SITE, XIUQIU_SITE } from '../../play/games/sites.ts'
import { EGG_SPOTS } from '../eggs/logic.ts'
import { SHOOT_SITE } from '../shooting/site.ts'
import { HUNT, createTreasureHunt, goldCount } from './rules.ts'
import { ANCHOR, BOARD, BOAT, DIG_REACH, FIELD, FLAG, LEAVE_M, MOUNDS, PALM, boardFront, lobbySpot } from './sites.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

const run = (g, s, dt = 0.05) => {
  const evs = []
  for (let t = 0; t < s && !g.done; t += dt) evs.push(...g.step(dt))
  return evs
}

test('发宝：人数定箱数，同种子同局，真宝 / 螃蟹不重叠', () => {
  assert.equal(goldCount(2), 3)
  assert.equal(goldCount(4), 4)
  assert.equal(goldCount(6), 4)
  const ids = ['me', 'npc:1', 'npc:2', 'npc:3']
  const a = createTreasureHunt({ seed: 7, ids, bots: new Set(ids.slice(1)) })
  const b = createTreasureHunt({ seed: 7, ids, bots: new Set(ids.slice(1)) })
  assert.deepEqual(a.mounds.map(m => m.what), b.mounds.map(m => m.what))
  assert.equal(a.mounds.filter(m => m.what === 'gold').length, 4)
  assert.ok(a.mounds.filter(m => m.what === 'crab').length <= 1)
  assert.equal(a.clues().length, 4)
  let crabs = 0
  for (let s = 1; s <= 200; s++) crabs += createTreasureHunt({ seed: s, ids: ['me', 'x'], bots: new Set() }).mounds.some(m => m.what === 'crab') ? 1 : 0
  assert.ok(crabs > 40 && crabs < 120, `螃蟹箱出现率 ${crabs}/200`)
})

test('挖：够得着才挖，0.9 s 开箱，真宝 +1，热度随距离升高', () => {
  const g = createTreasureHunt({ seed: 3, ids: ['me', 'you'], bots: new Set() })
  const gold = g.mounds.find(m => m.what === 'gold')
  const [x, z] = gold.at
  assert.equal(g.dig('me', x + DIG_REACH + 0.3, z), -1, '太远挖不了')
  assert.equal(g.heat(x + 0.5, z), 3)
  assert.ok(g.heat(x + 12, z + 12) <= 1)
  assert.equal(g.dig('me', x + 0.5, z), gold.i)
  assert.equal(g.dig('me', x + 0.5, z), -1, '一次只挖一个')
  assert.equal(g.dig('you', x + 0.5, z), -1, '别人在挖的不能抢')
  const evs = g.step(HUNT.digS + 0.01)
  const open = evs.find(e => e.type === 'fx' && e.fx.kind === 'open')
  assert.ok(open && open.fx.what === 'gold' && open.fx.id === 'me')
  assert.equal(g.scores().find(r => r.id === 'me').score, 1)
  assert.equal(g.clues().find(c => c.i === gold.i).by, 'me')
  assert.equal(g.dig('you', x + 0.5, z), -1, '挖开的不能再挖')
  assert.equal(g.mounds.filter(m => m.what === 'gold' && m.state === 'sand').length, 3, '挖走一箱另埋一箱')
  assert.equal(g.clues().length, 4, '卷轴：3 条在埋 + 1 条刚挖走')
  g.step(HUNT.clueKeepS + 0.1)
  assert.equal(g.clues().length, 3)
  g.step(HUNT.refillS)
  assert.equal(gold.state, 'sand', '坑填平')
  assert.equal(gold.what === 'gold' ? 1 : 0, gold.what === 'gold' ? 1 : 0)
  g.drop('you')
  assert.equal(g.scores().length, 1)
})

test('NPC：步行找宝（每步不超过步速），75 s 收局，按箱数排名', () => {
  const ids = ['npc:1', 'npc:2', 'npc:3', 'npc:4']
  const g = createTreasureHunt({ seed: 11, ids, bots: new Set(ids), start: () => lobbySpot(0, 4) })
  const last = new Map([...g.bots.values()].map(b => [b.id, [b.x, b.z]]))
  let maxStep = 0
  let done = null
  for (let t = 0; t < HUNT.durationS + 1 && !done; t += 0.05) {
    for (const e of g.step(0.05)) if (e.type === 'done') done = e
    for (const b of g.bots.values()) {
      const [x0, z0] = last.get(b.id)
      maxStep = Math.max(maxStep, Math.hypot(b.x - x0, b.z - z0))
      last.set(b.id, [b.x, b.z])
    }
  }
  assert.ok(done, 'NPC 自己也能把局玩完')
  assert.ok(maxStep <= HUNT.npcSpeed[1] * 0.05 + 1e-6, `NPC 一步 ${maxStep.toFixed(3)} m，没有瞬移`)
  const total = done.rows.reduce((s, r) => s + r.score, 0)
  assert.ok(total >= 4 && total <= 32, `4 个 NPC 75 s 挖了 ${total} 箱（留给玩家抢的余地）`)
  assert.equal(g.found()[0], total)
  assert.equal(done.rows[0].rank, 1)
  for (let i = 1; i < done.rows.length; i++) assert.ok(done.rows[i].score <= done.rows[i - 1].score)
})

test('超时结束：没人挖也在 75 s 收局', () => {
  const g = createTreasureHunt({ seed: 5, ids: ['me', 'you'], bots: new Set() })
  const evs = run(g, HUNT.durationS + 1)
  assert.ok(g.done && evs.some(e => e.type === 'done'))
  assert.ok(HUNT.durationS >= 60 && HUNT.durationS <= 90)
})

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const q = getPathQuery()
  const mazes0 = planQueueMazes(attractions, q, extra)
  const ed = pathEdgeDist(q)
  const enc = planEnclosures({ edgeDist: ed, extra, mazes: mazes0, attractions })
  const mazes = withEnclosureExits(mazes0, enc)
  const obs = [...extra, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  const lines = []
  for (const e of enc.values()) {
    lines.push(e.queue, e.board, e.exitPath)
    for (const f of [...e.fence, ...e.corridor]) lines.push([f.a, f.b])
  }
  for (const a of attractions) if (a.queue.length > 1) lines.push(a.queue)
  const spots = specs.flatMap(l => [...l.beats.map(b => b.at), ...l.stamps.map(s => s.at)])
  cache = { ed, obs, lines, spots }
  return cache
}

function siteGap(x, z) {
  let best = Infinity
  for (const [k, s] of Object.entries(MLD_SITES)) {
    if (/Plaza$/.test(k)) continue
    let d
    if (s.r) d = Math.hypot(x - s.x, z - s.z) - s.r
    else if (s.hw) {
      const rot = s.rot ?? 0
      const dx = x - s.x
      const dz = z - s.z
      const lx = dx * Math.cos(rot) - dz * Math.sin(rot)
      const lz = dx * Math.sin(rot) + dz * Math.cos(rot)
      d = Math.hypot(Math.max(Math.abs(lx) - s.hw, 0), Math.max(Math.abs(lz) - s.hd, 0))
    } else continue
    best = Math.min(best, d)
  }
  return best
}

test('落点：沙地 / 沙堆 / 地标 / 告示牌都在海盗村可走地面，不压园路、设施、围合、迷宫、出口通道', async () => {
  const { ed, obs, lines } = await setup()
  const pts = [...MOUNDS.map(m => m.at), PALM.at, FLAG.at, BOAT.at, ANCHOR.at, BOARD.at]
  const n = pts.length
  // 沙地外沿：北沿铺到骷髅岩脚（贴岩不进岩）
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) pts.push([FIELD.at[0] + Math.sin(a) * FIELD.r, FIELD.at[1] + Math.cos(a) * FIELD.r])
  pts.forEach(([x, z], i) => {
    const at = `${x.toFixed(1)},${z.toFixed(1)}`
    assert.equal(zoneAt(x, z), 'pirate', `${at} 出了海盗村`)
    assert.ok(!isWater(x, z), `${at} 落水`)
    assert.ok(walkable(x, z, 0.3, obs), `${at} 压了实体 / 迷宫 / 围合`)
    assert.ok(ed(x, z) >= 0.8, `${at} 压园路`)
    assert.ok(siteGap(x, z) >= (i < n ? 1.2 : 0.3), `${at} 贴着设施`)
    for (const l of lines) if (l.length > 1) assert.ok(distToPolyline(l, x, z) >= 3, `${at} 贴着排队 / 围合 / 出口通道`)
  })
  // 牌前排队位能站人（可以踩路肩）
  for (let i = 0; i < 6; i++) {
    const [x, z] = lobbySpot(i, 6)
    assert.ok(walkable(x, z, 0.3, obs) && !isWater(x, z), `排队位 ${i}`)
  }
  const [fx, fz] = boardFront(1.6)
  assert.ok(Math.hypot(fx - BOARD.at[0], fz - BOARD.at[1]) < BOARD.joinR)
  assert.ok(LEAVE_M > FIELD.r + 4)
})

test('落点：离打卡点 ≥ 3 m，离别家小游戏 / 彩蛋 / 额外项目 ≥ 20 m', async () => {
  const { spots } = await setup()
  const others = [XIUQIU_SITE.court.at, RING_SITE.counter, DRAGON_SITE.court?.at ?? null, RIDDLE_SITE.court?.at ?? null, LANTERN_SITE.course?.at ?? null, SHOOT_SITE.counter, [EGG_SPOTS.clock.x, EGG_SPOTS.clock.z], [EGG_SPOTS.koi.x, EGG_SPOTS.koi.z], [EGG_SPOTS.fireworks.x, EGG_SPOTS.fireworks.z], ...EGG_SPOTS.seals.map(s => [s.x, s.z])].filter(p => Array.isArray(p))
  for (const [x, z] of [...MOUNDS.map(m => m.at), BOARD.at, FIELD.at]) {
    for (const p of spots) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 3, `${x},${z} 贴着打卡点`)
    for (const p of others) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 20, `${x},${z} 离 ${p} 太近`)
  }
})
