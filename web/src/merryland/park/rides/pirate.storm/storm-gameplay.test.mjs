import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

// 与 storm.test.mjs 相同的解析钩子：补 .ts 扩展名、把 JSON 包成 ES 模块（只影响本测试进程）。
register(
  'data:text/javascript,' +
    encodeURIComponent(`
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
}`),
)

const {createStormGameplay} = await import('./gameplay.ts')
const {STORM_TIERS} = await import('./economy.ts')

const make = (tier = 'free', seed = 7, extra = {}) => createStormGameplay({slot: 0, tier, seed, ...extra})

const runTo = (g, t, cycleOffset = 0) => {
  let s = g.snapshot()
  while (s.elapsed < t - 1e-9 && !s.finished) {
    const h = Math.min(1 / 60, t - s.elapsed)
    g.step(h, cycleOffset + s.elapsed)
    s = g.snapshot()
  }
}

/** 依次完美命中前 count 道浪（提前把舵角对准浪口，弹簧收敛后在命中时刻斩击）。 */
const hitTargets = (g, count = Infinity) => {
  const targets = g.snapshot().targets.slice(0, count)
  const grades = []
  g.setAxis(targets[0].angle, targets[0].pitch)
  for (let i = 0; i < targets.length; i++) {
    runTo(g, targets[i].t)
    grades.push(g.triggerStrike())
    const nx = targets[i + 1]
    g.setAxis(nx ? nx.angle : 0, nx ? nx.pitch : 0)
  }
  return grades
}

test('四幕阶段流转：prepare → surge(10s) → tempest(22s) → dawn(38s)，act_change 事件齐备', () => {
  const g = make()
  runTo(g, 5)
  assert.equal(g.snapshot().act, 'prepare')
  runTo(g, 15)
  assert.equal(g.snapshot().act, 'surge')
  runTo(g, 25)
  assert.equal(g.snapshot().act, 'tempest')
  runTo(g, 40)
  assert.equal(g.snapshot().act, 'dawn')
  const changes = g.drainEvents().filter(e => e.type === 'act_change')
  assert.deepEqual(
    changes.map(e => e.act),
    ['surge', 'tempest', 'dawn'],
  )
  for (const [i, want] of [10, 22, 38].entries()) assert.ok(Math.abs(changes[i].t - want) < 0.05)
  assert.deepEqual(g.drainEvents(), [])
})

test('WASD 舵角阻尼平滑：渐进逼近、惯性回弹过冲、松手回中，无生硬跳变', () => {
  const g = make()
  g.setAxis(1, 1)
  g.step(1 / 60, 0)
  let s = g.snapshot()
  assert.ok(s.helmAngle > 0 && s.helmAngle < 0.2, `首帧舵角应渐进：${s.helmAngle}`)
  assert.ok(s.pitchBias > 0 && s.pitchBias < 0.2)
  let maxHelm = 0
  let prev = s.helmAngle
  for (let i = 0; i < 180; i++) {
    g.step(1 / 60, i / 60)
    s = g.snapshot()
    assert.ok(Math.abs(s.helmAngle - prev) < 0.12, '单帧舵角跳变过大')
    maxHelm = Math.max(maxHelm, s.helmAngle)
    prev = s.helmAngle
  }
  assert.ok(maxHelm > 1.02, `欠阻尼惯性回弹应过冲：峰值 ${maxHelm}`)
  assert.ok(Math.abs(s.helmAngle - 1) < 0.08)
  g.setAxis(0, 0)
  runTo(g, s.elapsed + 3)
  assert.ok(Math.abs(g.snapshot().helmAngle) < 0.12)
})

test('时机 + 舵角对齐判定：PERFECT / GREAT / MISS（无目标与舵角错位都算 MISS）', () => {
  const g1 = make()
  const t1 = g1.snapshot().targets[0]
  g1.setAxis(t1.angle, t1.pitch)
  runTo(g1, t1.t)
  assert.equal(g1.triggerStrike(), 'perfect')

  const g2 = make()
  const t2 = g2.snapshot().targets[0]
  g2.setAxis(t2.angle, t2.pitch)
  runTo(g2, t2.t + 0.22)
  assert.equal(g2.triggerStrike(), 'great')

  const g3 = make()
  runTo(g3, 5)
  assert.equal(g3.triggerStrike(), 'miss')

  const g4 = make()
  const t4 = g4.snapshot().targets.find(t => t.kind !== 'boss' && t.angle > 0.35)
  runTo(g4, t4.t - 1.2)
  g4.setAxis(-1, 0)
  runTo(g4, t4.t)
  assert.equal(g4.triggerStrike(), 'miss')
})

test('连击倍率封顶 5.0，空斩 MISS 断连击归零', () => {
  const g = make()
  const grades = hitTargets(g, 20)
  assert.ok(
    grades.every(x => x === 'perfect'),
    `应全 PERFECT：${grades}`,
  )
  const s = g.snapshot()
  assert.equal(s.combo, 20)
  assert.equal(s.comboMult, 5)
  assert.equal(g.triggerStrike(), 'miss')
  assert.equal(g.snapshot().combo, 0)
  assert.equal(g.snapshot().comboMult, 1)
})

test('海神充能：5 次 PERFECT 触发 5 秒 Overdrive 双倍得分', () => {
  const g = make()
  hitTargets(g, 5)
  const events = g.drainEvents()
  assert.ok(events.some(e => e.type === 'overdrive'))
  const s = g.snapshot()
  assert.ok(s.overdriveLeft > 4.4)
  assert.ok(s.charge < 0.3)
  // 第 6 击：基础分（普通浪 260 / 宝箱 420）× 连击 6 倍率 2.25 × Overdrive 2
  const targets = g.snapshot().targets
  runTo(g, targets[5].t)
  g.setAxis(targets[5].angle, targets[5].pitch)
  assert.equal(g.triggerStrike(), 'perfect')
  const strike = g
    .drainEvents()
    .filter(e => e.type === 'strike')
    .pop()
  const base = targets[5].kind === 'chest' ? 420 : 260
  assert.equal(strike.gain, Math.round(base * 2.25 * 2))
})

test('3 波海神巨浪 Boss（24.5 / 29.5 / 34.5s）+ 同舱齐心合击 +15%', () => {
  const g = make()
  const bosses = g.snapshot().targets.filter(t => t.kind === 'boss')
  assert.deepEqual(
    bosses.map(b => b.t),
    [24.5, 29.5, 34.5],
  )
  hitTargets(g)
  const clears = g.drainEvents().filter(e => e.type === 'boss_clear')
  assert.deepEqual(
    clears.map(e => e.index),
    [0, 1, 2],
  )
  const summary = g.finish()
  assert.equal(summary.bossesCleared, 3)

  const withCrew = make('free', 11)
  const solo = make('free', 11, {crewSeats: []})
  const bossT = withCrew.snapshot().targets.find(t => t.kind === 'boss').t
  const upTo = gg => {
    const ts = gg.snapshot().targets.filter(t => t.t <= bossT)
    hitTargets(gg, ts.length)
    return gg
      .drainEvents()
      .filter(e => e.type === 'strike' && e.kind === 'boss')
      .pop().gain
  }
  const a = upTo(withCrew)
  const b = upTo(solo)
  assert.ok(a > b, `同舱合击应 +15%：${a} vs ${b}`)
  assert.ok(Math.abs(a - b * 1.15) <= 1)
})

test('5 币海神金潮：额外金浪与金宝箱、更高倍率、更宽判定窗', () => {
  const p = make('poseidon', 7)
  const f = make('free', 7)
  const pt = p.snapshot().targets
  const ft = f.snapshot().targets
  assert.ok(pt.length > ft.length)
  assert.ok(pt.filter(t => t.gold && t.kind !== 'chest').length >= 3)
  assert.equal(pt.filter(t => t.kind === 'chest').length, 4)
  assert.equal(ft.filter(t => t.kind === 'chest').length, 2)
  assert.equal(STORM_TIERS.poseidon.scoreMult, 1.75)

  const first = ft[0]
  p.setAxis(first.angle, first.pitch)
  f.setAxis(first.angle, first.pitch)
  runTo(p, first.t)
  runTo(f, first.t)
  p.triggerStrike()
  f.triggerStrike()
  const pg = p
    .drainEvents()
    .filter(e => e.type === 'strike')
    .pop().gain
  const fg = f
    .drainEvents()
    .filter(e => e.type === 'strike')
    .pop().gain
  assert.ok(pg > fg)
  assert.equal(pg, Math.round(fg * 1.75))

  // t+0.16s：免费档超 PERFECT 窗（0.13）只拿 GREAT，海神档容错加成（0.207）仍 PERFECT。
  const p2 = make('poseidon', 7)
  const f2 = make('free', 7)
  const t2 = f2.snapshot().targets[0]
  p2.setAxis(t2.angle, t2.pitch)
  f2.setAxis(t2.angle, t2.pitch)
  runTo(p2, t2.t + 0.16)
  runTo(f2, t2.t + 0.16)
  assert.equal(p2.triggerStrike(), 'perfect')
  assert.equal(f2.triggerStrike(), 'great')
})

test('完整 48s 结算：评级 / 24 人排名 / 高光 / 峰值 G 力，同 seed 稳定复现且无 NaN 越界', () => {
  const runFull = seed => {
    const g = make('free', seed)
    const grades = hitTargets(g)
    assert.ok(grades.every(x => x === 'perfect'))
    runTo(g, 46)
    assert.equal(g.snapshot().finished, true)
    return g.finish()
  }
  const s1 = runFull(21)
  const s2 = runFull(21)
  assert.deepEqual(s1, s2)
  assert.ok(['C', 'B', 'A', 'S', 'SS', 'SSS'].includes(s1.grade))
  assert.ok(Number.isInteger(s1.rank) && s1.rank >= 1 && s1.rank <= 24)
  assert.equal(s1.rank, 1)
  assert.equal(s1.perfectRate, 1)
  assert.equal(s1.crew.length, 3)
  assert.ok(s1.highlight && s1.highlight.combo >= 3)
  assert.ok(s1.peakG >= 1.4 && s1.peakG <= 3.8)
  assert.ok(s1.elapsed >= 44)
  assert.ok(s1.chestsOpened >= 2 && s1.bossesCleared === 3)
  for (const [k, v] of Object.entries(s1)) {
    if (typeof v === 'number') assert.ok(Number.isFinite(v), `${k} 出现 NaN/Infinity`)
  }
  assert.ok(!JSON.stringify(s1).includes('null,'), '数值字段不应为 null')

  // 从任意 cycleT 起乘：内部 elapsed 独立推进，snapshot 同步机械相位。
  const mid = make()
  runTo(mid, 5, 20)
  const ms = mid.snapshot()
  assert.equal(ms.act, 'prepare')
  assert.ok(Math.abs(ms.cycleT - 25) < 0.05)
  runTo(mid, 46, 20)
  assert.equal(mid.finish().elapsed >= 44, true)

  // 提前 finish()：低分 C 级、垫底名次。
  const early = make()
  runTo(early, 5)
  const es = early.finish()
  assert.equal(es.grade, 'C')
  assert.equal(es.rank, 24)
  assert.equal(early.snapshot().finished, true)
})
