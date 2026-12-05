// 欢乐剧场：演出规则（节目单、分工、判定、热度、满堂彩、名次）+ 落点（梦幻世界可走地面，不压园路 / 设施 / 围合 / 迷宫 / 出口通道 / 别家落点）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SITES } from '../../../contract.ts'
import { isWater, walkable, zoneAt } from '../../../collision.ts'
import { getPathQuery } from '../../core/paths.ts'
import { distToPolyline } from '../../survey.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { enclosureObstacles, planEnclosures, withEnclosureExits } from '../../dress/enclosure.ts'
import { DRAGON_SITE, PARADE_SITE, RING_SITE, XIUQIU_SITE } from '../../play/games/sites.ts'
import { WG_SITE } from '../watergun/site.ts'
import { EGG_SPOTS } from '../eggs/logic.ts'
import { FIELD } from '../treasure/sites.ts'
import { CHART, SHOW, SHOW_ROOM, SHOW_S, TOTAL_S, assignRoles, createShow, maxPoints, warmBonus } from './rules.ts'
import { BACKDOOR, BOW_Z, CROWD_ZONE, DECK, LEAVE_M, MARKS, SEATS, STAGE_C, inCrowdZone, waitSpot } from './sites.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
const ids8 = ['me', ...Array.from({ length: 7 }, (_, i) => `npc:${i}`)]
const isBot = id => id.startsWith('npc:')

/** 本机每拍按 off(拍号) 秒偏移按 F（null = 不按）。 */
function play(g, off) {
  let k = 0
  let wait = null
  for (let t = 0; t < TOTAL_S + 1 && !g.done; t += 1 / 60) {
    const c = g.cues('me', 0.6)[0]
    if (c && wait === null) {
      const o = off(k++)
      if (o !== null) wait = c.dt + o
    }
    if (wait !== null) {
      wait -= 1 / 60
      if (wait <= 0) {
        g.input('me')
        wait = null
      }
    }
    g.step(1 / 60)
  }
}

test('节目单：四幕 + 谢幕，约 74 s；台上台下拍点交替，重拍在小节头', () => {
  assert.ok(TOTAL_S >= 60 && TOTAL_S <= 90, `一局 ${TOTAL_S}s`)
  assert.ok(CHART.every((c, i) => i === 0 || c.t >= CHART[i - 1].t))
  assert.ok(CHART.at(-1).t < SHOW_S)
  assert.equal(new Set(CHART.map(c => c.scene)).size, 4)
  assert.ok(CHART.some(c => c.role === 'stage' && c.act === 'bow'))
  for (const act of ['step', 'prop', 'turn']) assert.ok(CHART.some(c => c.act === act), act)
  assert.ok(CHART.filter(c => c.role === 'crowd').every(c => c.act === 'cheer'))
  // 同一路相邻拍至少半拍
  for (const role of ['stage', 'crowd']) {
    const ts = CHART.filter(c => c.role === role).map(c => c.t)
    for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] >= SHOW.beatS * 0.5 - 1e-9)
  }
  assert.ok(maxPoints('stage') > maxPoints('crowd'))
  assert.equal(SHOW_ROOM.lateJoin, false)
  assert.ok(SHOW_ROOM.npcFill <= SHOW_ROOM.max)
})

test('分工：想上台的真人先上，NPC 补满台上 3 位，其余台下；人少时台下至少留 1 位', () => {
  const r = assignRoles(ids8, new Set(['me']), isBot)
  assert.equal(r.get('me'), 'stage')
  assert.equal([...r.values()].filter(x => x === 'stage').length, 3)
  const c = assignRoles(ids8, new Set(), isBot)
  assert.equal(c.get('me'), 'crowd')
  assert.equal([...c.values()].filter(x => x === 'stage').length, 3)
  const small = assignRoles(['me', 'npc:1', 'npc:2'], new Set(['me']), isBot)
  assert.deepEqual([...small.values()].sort(), ['crowd', 'stage', 'stage'])
  const g = createShow({ seed: 3, ids: ids8, bots: new Set(ids8.slice(1)), wantStage: new Set(['me']) })
  assert.equal(g.slot('me'), 0)
  assert.deepEqual([...g.roles.values()].filter(x => x === 'crowd').length, 5)
})

test('判定：贴拍漂亮、略偏稳、太偏失手、远处空按；同种子同输入同结果', () => {
  const mk = () => createShow({ seed: 11, ids: ['me', 'npc:1', 'npc:2'], bots: new Set(['npc:1', 'npc:2']), wantStage: new Set(['me']) })
  const g = mk()
  const first = CHART.find(c => c.role === 'stage')
  g.skipTo(first.t - 0.02)
  assert.ok(g.input('me'))
  assert.equal(g.grade('me').grade, 'perfect')
  const second = CHART.filter(c => c.role === 'stage')[1]
  g.skipTo(second.t + 0.14)
  g.input('me')
  assert.equal(g.grade('me').grade, 'good')
  const at = g.grade('me').at
  g.skipTo(second.t + 1.0)
  // 不在任何拍附近：空按，不算拍
  const third = CHART.filter(c => c.role === 'stage')[2]
  if (third.t - g.t > SHOW.missS + 0.05) {
    g.input('me')
    assert.equal(g.grade('me').at, at)
  }
  const a = mk()
  const b = mk()
  play(a, k => (k % 3 ? 0.02 : 0.15))
  play(b, k => (k % 3 ? 0.02 : 0.15))
  assert.deepEqual(a.scores(), b.scores())
  assert.ok(a.done && b.done)
})

test('热度：踩得好的真人能把场子带满（满堂彩一次），不按的场子凉；收场热度够全员加奖', () => {
  let full = 0
  let cold = 0
  for (let seed = 1; seed <= 12; seed++) {
    const good = createShow({ seed, ids: ids8, bots: new Set(ids8.slice(1)), wantStage: new Set(['me']) })
    const fx = []
    let k = 0
    for (let t = 0; t < TOTAL_S + 1 && !good.done; t += 1 / 60) {
      const c = good.cues('me', 0.05)[0]
      if (c && Math.abs(c.dt) < 0.01) good.input('me')
      fx.push(...good.step(1 / 60))
      k++
    }
    const fulls = fx.filter(e => e.type === 'fx' && e.fx.kind === 'full').length
    assert.ok(fulls <= 1, '满堂彩只放一次')
    if (good.full) full++
    const idle = createShow({ seed, ids: ids8, bots: new Set(ids8.slice(1)), wantStage: new Set(['me']) })
    play(idle, () => null)
    if (idle.heat < 0.4 && !idle.full) cold++
    assert.equal(idle.scores().find(r => r.id === 'me').score, 0)
  }
  assert.ok(full >= 10, `踩准的满堂彩 ${full}/12`)
  assert.ok(cold >= 10, `不按的凉场 ${cold}/12`)
  assert.equal(warmBonus(SHOW.warmHeat), SHOW.warmBonus)
  assert.equal(warmBonus(SHOW.warmHeat - 0.01), 0)
})

test('名次：表现分按百分比（台上台下公平），踩准的排第一；弃权分数保留', () => {
  const g = createShow({ seed: 5, ids: ids8, bots: new Set(ids8.slice(1)), wantStage: new Set() })
  play(g, () => 0)
  const rows = g.scores()
  assert.equal(rows.find(r => r.id === 'me').score, 100)
  assert.equal(rows.find(r => r.id === 'me').rank, 1)
  assert.ok(rows.every(r => r.score >= 0 && r.score <= 100))
  const d = createShow({ seed: 5, ids: ids8, bots: new Set(ids8.slice(1)), wantStage: new Set(['me']) })
  d.skipTo(20)
  d.drop('me')
  assert.equal(d.input('me'), false)
  d.skipTo(TOTAL_S)
  assert.ok(d.done)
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
  cache = { obs, lines, extra }
  return cache
}

test('落点：台上站位 / 观众站位 / 后台门口都在梦幻世界可走地面，不压围合、迷宫、出口通道、既有陈设', async () => {
  const { obs, lines, extra } = await setup()
  const pts = [...MARKS, ...MARKS.map(m => [m[0], BOW_Z]), ...SEATS, BACKDOOR.at, ...Array.from({ length: 3 }, (_, i) => waitSpot(i))]
  for (const [x, z] of pts) {
    const at = `${x.toFixed(1)},${z.toFixed(1)}`
    assert.equal(zoneAt(x, z), 'dream', `${at} 出了梦幻世界`)
    assert.ok(!isWater(x, z), `${at} 落水`)
    assert.ok(walkable(x, z, 0.3, obs), `${at} 压了实体 / 迷宫 / 围合`)
    for (const l of lines) if (l.length > 1) assert.ok(distToPolyline(l, x, z) >= 8, `${at} 贴着排队 / 围合 / 出口通道`)
  }
  // 观众站位离长椅 / 花坛 / 糖果灯 / 太阳伞 ≥ 1.2 m
  for (const [x, z] of SEATS) {
    for (const o of extra) {
      if (Math.hypot(o.x - x, o.z - z) > 8) continue
      const d = o.kind === 'circle' ? Math.hypot(x - o.x, z - o.z) - o.r : Math.hypot(Math.max(Math.abs(x - o.x) - o.hw, 0), Math.max(Math.abs(z - o.z) - o.hd, 0))
      assert.ok(d >= 1.2, `观众位 ${x.toFixed(1)},${z.toFixed(1)} 贴着 ${o.label}`)
    }
    assert.ok(inCrowdZone(x, z), '观众位在入座区里')
  }
  // 台上站位在木台上，站位不在雨棚柱上
  for (const [x, z] of MARKS) assert.ok(x > DECK.x0 + 0.5 && x < DECK.x1 - 0.5 && z > DECK.z0 && z < DECK.z1)
  assert.ok(BOW_Z < DECK.z1 + DECK.apronD)
  // 舞台在剧场正门前（不进剧场占地，贴墙）
  const s = MLD_SITES.joyTheatre
  assert.ok(Math.abs(DECK.z0 - (s.z + s.hd)) < 0.1)
  assert.ok(!inCrowdZone(...BACKDOOR.at))
  assert.ok(LEAVE_M > CROWD_ZONE.r1 + 4)
})

test('落点：离别家小游戏 / 彩蛋 / 额外项目 ≥ 20 m（跟彩车主路、套圈、水枪预留）', () => {
  const others = [XIUQIU_SITE.court.at, RING_SITE.counter, DRAGON_SITE.court.at, FIELD.at, WG_SITE.at, ...PARADE_SITE.stations, [EGG_SPOTS.clock.x, EGG_SPOTS.clock.z], ...EGG_SPOTS.seals.map(s => [s.x, s.z])]
  for (const [x, z] of [STAGE_C, BACKDOOR.at, ...SEATS]) {
    for (const p of others) assert.ok(Math.hypot(x - p[0], z - p[1]) >= 20, `${x.toFixed(1)},${z.toFixed(1)} 离 ${p} 太近`)
  }
})
