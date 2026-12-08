// 牛仔打靶馆一局规则：确定性、射线判中 / 挡板 / 冷却、连中召警长（只认本人）、NPC 计分、局终名次。
import assert from 'node:assert/strict'
import test from 'node:test'
import { BLOCKERS, LANE, SHOOT, SHOOT_ROOM, centerOf, createShooting, rayHit } from './rules.ts'
import { SEAT_X, SHOOT_SITE } from './site.ts'

const EYE = [SEAT_X[0], SHOOT_SITE.eyeY, SHOOT_SITE.eyeZ]
const aimAt = (p, from = EYE) => {
  const d = [p[0] - from[0], p[1] - from[1], p[2] - from[2]]
  const l = Math.hypot(...d)
  return { from, dir: d.map(v => v / l) }
}
const until = (g, pred, maxS = 20, dt = 0.02) => {
  const evs = []
  for (let t = 0; t < maxS; t += dt) {
    evs.push(...g.step(dt))
    const hit = pred(g)
    if (hit) return { hit, evs }
  }
  return { hit: null, evs }
}
const upTarget = (kind, who = 'me') => g => g.targets.find(t => t.kind === kind && t.phase === 'up' && (kind !== 'sheriff' || t.owner === who)) ?? null

test('房间：1–4 人、一局 30–45 秒、NPC 补到 4 位、开局后不能插队', () => {
  assert.equal(SHOOT_ROOM.min, 1)
  assert.equal(SHOOT_ROOM.max, 4)
  assert.equal(SHOOT_ROOM.npcFill, SHOOT_ROOM.max, '开局前 NPC 补满空位（npcFill = 补到的总人数）')
  assert.equal(SHOOT_ROOM.lateJoin, false)
  assert.ok(SHOOT.durationS >= 30 && SHOOT.durationS <= 45)
  assert.equal(SEAT_X.length, SHOOT_ROOM.max)
})

test('同一 seed + 同样步进 → 同样的靶序与 NPC 成绩', () => {
  const run = () => {
    const g = createShooting({ seed: 4242, ids: ['me', 'npc:1', 'npc:2', 'npc:3'], bots: new Set(['npc:1', 'npc:2', 'npc:3']) })
    const fx = []
    for (let i = 0; i < 900 && !g.done; i++) for (const e of g.step(1 / 25)) if (e.type === 'fx') fx.push(JSON.stringify(e.fx))
    return { scores: JSON.stringify(g.scores()), fx: fx.join('|') }
  }
  const a = run()
  const b = run()
  assert.equal(a.scores, b.scores)
  assert.equal(a.fx, b.fx)
})

test('瞄准立起的木牛仔：命中 +1、靶倒下；冷却内再开枪无效', () => {
  const g = createShooting({ seed: 7, ids: ['me'], bots: new Set() })
  const { hit: t } = until(g, upTarget('pop'))
  assert.ok(t, '20 秒内总有牛仔立起')
  assert.equal(g.input('me', aimAt(centerOf(t))), true)
  assert.equal(g.input('me', aimAt(centerOf(t))), false, '上膛中')
  const evs = g.step(0.01)
  const score = evs.find(e => e.type === 'score')
  const fx = evs.find(e => e.type === 'fx' && e.fx.kind === 'shot')
  assert.deepEqual([score.id, score.delta, score.total], ['me', 1, 1])
  assert.equal(fx.fx.target, t.id)
  assert.equal(fx.fx.surface, 'wood')
  assert.equal(t.phase, 'fall')
  assert.equal(t.hitBy, 'me')
  assert.deepEqual(g.tally('me'), [1, 1])
})

test('打空落在后墙、打低被滑轨裙板挡住：都不得分、连中清零', () => {
  const g = createShooting({ seed: 11, ids: ['me'], bots: new Set() })
  // 后墙空档（两靶之间、靶顶以上）
  const miss = rayHit(g.targets, aimAt([0.65, 2.6, LANE.wall.z]), 'me')
  assert.equal(miss.target, null)
  assert.equal(miss.surface, 'wall')
  // 立起的牛仔下半身：视线先碰裙板
  const { hit: t } = until(g, upTarget('pop'))
  const skirt = BLOCKERS[1]
  const lowY = 1.25
  const k = (skirt.z - EYE[2]) / (t.z - EYE[2])
  const yAtSkirt = EYE[1] + (lowY - EYE[1]) * k
  assert.ok(yAtSkirt > skirt.y0 && yAtSkirt < skirt.y1, '构造的这一枪确实穿过裙板')
  const blocked = rayHit(g.targets, aimAt([t.x, lowY, t.z]), 'me')
  assert.equal(blocked.target, null)
  assert.equal(blocked.surface, 'wood')
  // 朝天开枪：打出馆外
  assert.equal(rayHit(g.targets, { from: EYE, dir: [0, 0.98, 0.2] }, 'me').at, null)
})

test('彩蛋：连中 5 发召出只认本人的金警长星，打中 +5，限时没打就收回', () => {
  const g = createShooting({ seed: 99, ids: ['me', 'p2'], bots: new Set() })
  let sheriffFx = null
  let hits = 0
  for (let i = 0; i < 4000 && !sheriffFx && !g.done; i++) {
    const evs = g.step(0.02)
    sheriffFx = evs.find(e => e.type === 'fx' && e.fx.kind === 'sheriff') ?? null
    if (sheriffFx) break
    const t = g.targets.find(x => x.kind !== 'sheriff' && x.phase === 'up')
    if (t && g.input('me', aimAt(centerOf(t)))) {
      hits++
      const e = g.step(0.001).concat()
      sheriffFx = e.find(x => x.type === 'fx' && x.fx.kind === 'sheriff') ?? null
    }
  }
  assert.ok(sheriffFx, '连中后警长现身')
  assert.equal(sheriffFx.fx.owner, 'me')
  assert.equal(hits, SHOOT.streak)
  const { hit: star } = until(g, upTarget('sheriff'), 2, 0.02)
  assert.ok(star)
  const other = rayHit(g.targets, aimAt(centerOf(star), [SEAT_X[1], SHOOT_SITE.eyeY, SHOOT_SITE.eyeZ]), 'p2')
  assert.notEqual(other.target?.kind, 'sheriff', '别人打不到你的警长星')
  until(g, () => g.input('me', aimAt(centerOf(star))) || null, 1, 0.02)
  const evs = g.step(0.01)
  const sc = evs.find(e => e.type === 'score' && e.id === 'me')
  assert.equal(sc.delta, SHOOT.points.sheriff)
  assert.equal(evs.find(e => e.type === 'fx').fx.surface, 'gold')

  // 不打：限时后收回
  const g2 = createShooting({ seed: 99, ids: ['me'], bots: new Set() })
  let up = null
  for (let i = 0; i < 4000 && !up; i++) {
    g2.step(0.02)
    const t = g2.targets.find(x => x.kind !== 'sheriff' && x.phase === 'up')
    if (t) g2.input('me', aimAt(centerOf(t)))
    up = g2.targets.find(x => x.kind === 'sheriff' && x.phase === 'up') ?? null
  }
  assert.ok(up)
  until(g2, () => (up.phase === 'down' ? up : null), SHOOT.sheriffS + 1)
  assert.equal(up.phase, 'down')
  assert.equal(up.owner, null)
})

test('NPC 补位：整局有人开枪、成绩合理；局终出名次，之后不能再开枪；中途离场弃权', () => {
  const ids = ['me', 'npc:1', 'npc:2', 'npc:3']
  const g = createShooting({ seed: 2024, ids, bots: new Set(ids.slice(1)) })
  let done = null
  let shots = 0
  for (let i = 0; i < 2000 && !done; i++) {
    for (const e of g.step(0.05)) {
      if (e.type === 'done') done = e
      if (e.type === 'fx' && e.fx.kind === 'shot') shots++
    }
  }
  assert.ok(done, '时间到出结算')
  assert.equal(done.rows.length, 4)
  assert.ok(shots >= 30, `NPC 一局至少开 30 枪（实际 ${shots}）`)
  for (const id of ids.slice(1)) {
    const s = g.scores().find(r => r.id === id).score
    assert.ok(s >= 1 && s <= 45, `${id} 得分 ${s}`)
  }
  assert.equal(done.rows.find(r => r.id === 'me').rank, 4, '真人一枪没开 = 垫底')
  assert.equal(g.input('me', aimAt([0, 1.5, 5])), false)

  const g2 = createShooting({ seed: 5, ids: ['me', 'npc:1'], bots: new Set(['npc:1']) })
  g2.drop('me')
  assert.equal(g2.input('me', aimAt([0, 1.5, 5])), false)
})
