// 漓尚服饰街拍局：出题、计分、状态机与难度平衡回归。
// 跑法：node --import tsx --test web/src/boutique/snap/snap.test.mjs（也在 npm run test:unit 里）
import assert from 'node:assert/strict'
import test from 'node:test'

import {REWARD_RULES} from '../../../../lib/economy.ts'
import {seeded} from '../../game/fashion/palette.ts'
import {BRIEF_S, createSnapGame} from './game.ts'
import {
  CLOCK_CAP,
  PAY_CAP,
  ROUND_SECONDS,
  SNAP_SLOTS,
  candidateCount,
  comboMult,
  gradeOf,
  judge,
  makeRound,
  payFor,
  perfect,
  scoreShot,
  timeBonus,
} from './rules.ts'

const DT = 1 / 60

test('每一题每个部位都有一件全对，候选数随局数从 3 涨到 6', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rng = seeded(seed * 101)
    let last
    for (let round = 0; round < 9; round++) {
      const r = makeRound(rng, round, last)
      assert.notEqual(r.brief.spot, last, '地点不连着重复')
      assert.equal(r.brief.twist === null, round < 2, '前两张没有附加要求')
      for (const slot of SNAP_SLOTS) {
        const list = r.candidates[slot]
        assert.equal(list.length, candidateCount(round))
        assert.equal(new Set(list.map(i => i.id)).size, list.length, '候选不重复')
        assert.ok(
          list.some(i => perfect(judge(i, slot, r.brief))),
          `${slot} 至少一件全对`,
        )
      }
      last = r.brief.spot
    }
  }
})

test('同一种子出同一组题（可复现）', () => {
  const a = makeRound(seeded(7), 3)
  const b = makeRound(seeded(7), 3)
  assert.equal(a.brief.spot.place, b.brief.spot.place)
  assert.equal(a.brief.style, b.brief.style)
  assert.deepEqual(
    SNAP_SLOTS.map(s => a.candidates[s].map(i => i.id)),
    SNAP_SLOTS.map(s => b.candidates[s].map(i => i.id)),
  )
})

test('全对又快拿 S，全错拿 C；评级门槛', () => {
  const r = makeRound(seeded(42), 0)
  const right = Object.fromEntries(SNAP_SLOTS.map(s => [s, r.candidates[s].find(i => perfect(judge(i, s, r.brief)))]))
  const best = scoreShot(right, r.brief, 2)
  assert.equal(best.grade, 'S')
  assert.ok(best.total >= 92 && best.total <= 100)
  const slow = scoreShot(right, r.brief, 20)
  assert.equal(slow.speed, 0, '超过 9 秒没有速度分')
  const wrong = Object.fromEntries(
    SNAP_SLOTS.map(s => [
      s,
      r.candidates[s].reduce((a, i) => (worse(judge(i, s, r.brief), judge(a, s, r.brief)) ? i : a)),
    ]),
  )
  assert.ok(scoreShot(wrong, r.brief, 2).total < best.total)
  assert.equal(gradeOf(92), 'S')
  assert.equal(gradeOf(91), 'A')
  assert.equal(gradeOf(75), 'A')
  assert.equal(gradeOf(50), 'B')
  assert.equal(gradeOf(49), 'C')
})

function worse(a, b) {
  const rank = v => (v.style === 'exact' ? 2 : v.style === 'near' ? 1 : 0) + (v.tone ? 2 : 0)
  return rank(a) < rank(b)
}

test('加时：S 越拍越少，B 扣 1 秒，C 扣 3 秒；连拍倍率封顶 ×2', () => {
  assert.equal(timeBonus('S', 0), 3)
  assert.equal(timeBonus('S', 5), 2)
  assert.equal(timeBonus('S', 15), 0)
  assert.equal(timeBonus('S', 40), 0)
  assert.equal(timeBonus('A', 0), 1)
  assert.equal(timeBonus('A', 5), 0)
  assert.equal(timeBonus('B', 0), -1)
  assert.equal(timeBonus('C', 9), -3)
  assert.equal(comboMult(0), 1)
  assert.equal(comboMult(2), 1.2)
  assert.equal(comboMult(99), 2)
})

test('酬劳上限和服务端登记一致', () => {
  const rule = REWARD_RULES['mission_errand:lishang_street_snap']
  assert.ok(rule, '街拍酬劳已在 REWARD_RULES 登记')
  assert.equal(PAY_CAP, rule.maxPerTx)
  assert.ok(rule.minGapMs <= ROUND_SECONDS * 1000, '一组最短时长不短于入账间隔')
  assert.equal(payFor(0), 0)
  assert.equal(payFor(519), 51)
  assert.equal(payFor(1e9), PAY_CAP)
  assert.equal(payFor(-5), 0)
})

/** 用固定水平的 bot 跑完一组，返回结算和真实耗时。 */
function play(seed, {think, acc}) {
  const brng = seeded(seed * 31)
  const g = createSnapGame(seeded(seed * 7919))
  let over = null
  let cands = []
  let real = 0
  const eat = evs => {
    for (const e of evs) {
      if (e.type === 'slot') cands = [...e.candidates]
      if (e.type === 'over') over = e.summary
    }
  }
  eat(g.start())
  assert.equal(g.phase, 'brief')
  for (let guard = 0; !over && guard < 400000; guard++) {
    if (g.phase === 'pick' && cands.length) {
      for (let t = 0; t < think && !over; t += DT) {
        eat(g.update(DT))
        real += DT
      }
      if (over) break
      const slot = g.slot
      const right = cands.filter(c => perfect(judge(c, slot, g.round.brief)))
      const item = brng() < acc && right.length ? right[0] : cands[Math.floor(brng() * cands.length)]
      cands = []
      eat(g.choose(item))
    } else {
      eat(g.update(DT))
      real += DT
    }
  }
  assert.ok(over, '一组一定会收尾')
  assert.equal(g.phase, 'over')
  return {...over, real}
}

function avg(level, n = 24) {
  let pay = 0
  let real = 0
  let shots = 0
  for (let seed = 1; seed <= n; seed++) {
    const r = play(seed, level)
    assert.ok(r.pay >= 0 && r.pay <= PAY_CAP)
    assert.ok(r.shots.length >= 1)
    pay += r.pay
    real += r.real
    shots += r.shots.length
  }
  return {pay: pay / n, real: real / n, shots: shots / n}
}

test('难度平衡：准才拿得多，乱点赚不过认真新手，高手一组不超过 4 分钟', () => {
  // 60 组取平均：24 组时乱点 / 新手比值随货架变动在 1.3–1.7 间跳，60 组稳定在 1.5 左右
  const pro = avg({think: 1.2, acc: 1}, 60)
  const mid = avg({think: 1.8, acc: 0.85}, 60)
  const rookie = avg({think: 2.6, acc: 0.55}, 60)
  const spam = avg({think: 0.8, acc: 0}, 60)
  assert.ok(pro.pay > mid.pay && mid.pay > rookie.pay, `高手 ${pro.pay} > 熟手 ${mid.pay} > 新手 ${rookie.pay}`)
  assert.ok(spam.pay < rookie.pay * 1.6, `乱点 ${spam.pay} 不应远超新手 ${rookie.pay}`)
  assert.ok(spam.pay < mid.pay / 2, `乱点 ${spam.pay} 不到熟手 ${mid.pay} 一半`)
  assert.ok(pro.real < 240, `高手一组 ${pro.real.toFixed(0)} s`)
  assert.ok(rookie.real >= ROUND_SECONDS, '新手至少拍满 60 秒选衣时间')
})

test('只在选衣时走表；出题、拍照、看片停表；非选衣阶段点选无效', () => {
  const g = createSnapGame(seeded(5))
  assert.deepEqual(g.update(1), [], '未开局不动')
  g.start()
  const c0 = g.clock
  g.update(BRIEF_S * 0.5)
  assert.equal(g.clock, c0, '出题时停表')
  const r = g.round
  assert.deepEqual(g.choose(r.candidates.top[0]), [], '出题时点选无效')
  const evs = g.update(BRIEF_S)
  assert.equal(evs[0].type, 'slot')
  assert.equal(g.slot, 'top')
  g.update(0.5)
  assert.ok(Math.abs(g.clock - (c0 - 0.5)) < 1e-9, '选衣时走表')
  assert.deepEqual(g.choose(r.candidates.bottom[0]), [], '不是当前部位的衣服无效')
  for (const slot of SNAP_SLOTS) g.choose(r.candidates[slot].find(i => perfect(judge(i, slot, r.brief))))
  assert.equal(g.phase, 'shoot')
  const before = g.clock
  const shutter = []
  for (let t = 0; t < 1; t += DT) shutter.push(...g.update(DT))
  assert.equal(g.clock, before, '拍照看片停表')
  const shot = shutter.find(e => e.type === 'shutter').shot
  assert.ok(shot.score.grade === 'S' || shot.score.grade === 'A', '三件全对至少 A')
  assert.equal(shot.bonus, timeBonus(shot.score.grade, 0))
  assert.ok(g.clock <= CLOCK_CAP)
})

test('最后 5 秒每秒报一次，扣到 0 立刻结算', () => {
  const g = createSnapGame(seeded(9))
  g.start()
  g.update(BRIEF_S + 0.01)
  const ticks = []
  let over = null
  for (let t = 0; t < ROUND_SECONDS + 1 && !over; t += DT) {
    for (const e of g.update(DT)) {
      if (e.type === 'tick') ticks.push(e.seconds)
      if (e.type === 'over') over = e.summary
    }
  }
  assert.deepEqual(ticks, [5, 4, 3, 2, 1])
  assert.ok(over)
  assert.equal(over.shots.length, 0)
  assert.equal(over.pay, 0)
  assert.equal(over.best, null)
  assert.deepEqual(g.update(1), [], '结束后不再出事件')
})
