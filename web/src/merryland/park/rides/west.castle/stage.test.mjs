import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CARD, FACE_COUNT, GRACE_S, RIFFLE_N, cardPhase, cardSeconds, createCardPlan, createCardScore, pressStop, riffleAt, riffleFrom,
  riffleIndex, riffleS, riffleTo, settleCard,
} from './act-card.ts'
import {
  DOVE_HAT, DOVE_ROUNDS, MAX_HATS, applyMove, brimGap, createDoveGuesses, createDovePlan, doveAnswer, doveBeat, dovePose, doveSeconds,
  guessRound, guessS, hatPose, moveS, pickHat, roundTimes, settleDove, spotX,
} from './act-dove.ts'
import {
  FLOAT, PASS, createFloatPlan, createFloatState, floatBase, floatSeconds, floaterPose, hoopH, hoopPose, landFrom, playFrom, playTo, readyFrom,
  settleFloat, stepFloat,
} from './act-float.ts'
import { CLOTH, VANISH, appearAt, clothPose, finaleDove, hideAt, perch, vanishSeconds, vanisherPose } from './act-vanish.ts'
import { ACTS, TOTAL_ITEMS, TRICKS, beat, finishAt, payout, seatedEnd, showSeconds } from './program.ts'
import { HIT_TICKETS, PERFECT_BONUS, chair, columns, floorAt, hallDoor, rows, stageBack, stageFront, stageTop, table, walkSeconds } from './stage.ts'

const ticks = (from, to, dt = 1 / 60) => Array.from({ length: Math.round((to - from) / dt) + 1 }, (_, i) => from + i * dt)

test('节目单：走进 → 藏鸽 → 飞牌 → 悬浮 → 变人 → 散场首尾相接；五个戏法、五个计分项、全成 +3', () => {
  assert.deepEqual(ACTS.map(a => a.id), ['walk', 'dove', 'card', 'float', 'vanish', 'out'])
  assert.equal(ACTS[0].from, 0)
  for (let i = 1; i < ACTS.length; i++) assert.equal(ACTS[i].from, ACTS[i - 1].to)
  assert.equal(showSeconds, ACTS.at(-1).to)
  assert.equal(seatedEnd, showSeconds - walkSeconds)
  assert.ok(showSeconds > 70 && showSeconds < 80, `一场 ${showSeconds.toFixed(1)} s`)
  assert.equal(TRICKS.length, 5)
  assert.equal(new Set(TRICKS).size, 5)
  assert.equal(TOTAL_ITEMS, DOVE_ROUNDS.length + 2)
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(payout), [0, 1, 2, 3, 4, 5].map(h => h * HIT_TICKETS + (h === 5 ? PERFECT_BONUS : 0)))
  assert.equal(payout(99), payout(TOTAL_ITEMS))
  const v = ACTS.find(a => a.id === 'vanish')
  assert.ok(finishAt > v.from && finishAt < v.to && finishAt < seatedEnd, '终场结算在变人幕、观众离座前')
  for (const t of ticks(0, showSeconds - 1e-6, 0.05)) {
    const b = beat(t)
    assert.ok(b.u >= 0 && b.u <= 1 && b.left >= 0 && b.local >= -1e-9)
  }
})

test('藏鸽时间轴：开场出鸽 → 3 / 4 / 5 顶三轮（加帽换位 / 洗 / 猜 / 揭）→ 白鸽上束带；越到后面越多越快', () => {
  const order = []
  for (const t of ticks(-0.5, doveSeconds + 0.5)) {
    const b = doveBeat(t)
    const tag = b.round >= 0 ? `${b.phase}${b.round}` : b.phase
    if (order.at(-1) !== tag) order.push(tag)
    assert.ok(b.u >= 0 && b.u <= 1 && b.left >= 0)
    assert.equal(guessRound(t) >= 0, b.phase === 'guess')
  }
  assert.deepEqual(order, [
    'hover', 'open',
    'shuffle0', 'guess0', 'reveal0', 'gap0',
    'respace1', 'shuffle1', 'guess1', 'reveal1', 'gap1',
    'respace2', 'shuffle2', 'guess2', 'reveal2', 'perch2',
    'done',
  ])
  assert.deepEqual(DOVE_ROUNDS.map(d => d.hats), [3, 4, 5])
  assert.equal(Math.max(...DOVE_ROUNDS.map(d => d.hats)), MAX_HATS)
  for (let r = 0; r < DOVE_ROUNDS.length; r++) {
    const d = DOVE_ROUNDS[r], k = roundTimes[r]
    assert.equal(k.moveAt.length, d.moves)
    assert.ok(Math.abs(k.guessed - k.shuffled - guessS) < 1e-9)
    for (let m = 1; m < d.moves; m++) assert.ok(moveS(r, m) <= moveS(r, m - 1) + 1e-12, '同轮越洗越快')
    if (r > 0) {
      assert.ok(d.moves > DOVE_ROUNDS[r - 1].moves, '一轮比一轮多洗')
      assert.ok(d.toS < DOVE_ROUNDS[r - 1].toS, '一轮比一轮收得快')
      assert.equal(k.start, roundTimes[r - 1].end)
    }
  }
  assert.ok(moveS(2, DOVE_ROUNDS[2].moves - 1) <= 0.3 + 1e-9, '末轮最后一手 ≤ 0.3 s')
})

test('藏鸽难度：每手合法；白鸽那顶被真动够数、临尾还动；双换 / 轮转 / 假动作凑够；后两轮白鸽必挪位；答案分布不偏', () => {
  assert.deepEqual(createDovePlan(42), createDovePlan(42))
  assert.deepEqual(createDovePlan(Number.NaN), createDovePlan(0))
  const N = 600
  const counts = DOVE_ROUNDS.map(d => Array(d.hats).fill(0))
  const kinds = DOVE_ROUNDS.map(() => ({ swap: 0, double: 0, cycle: 0, feint: 0 }))
  const distinct = new Set()
  let strict = 0
  for (let seed = 0; seed < N; seed++) {
    const plan = createDovePlan(seed)
    distinct.add(JSON.stringify(plan.rounds.map(r => r.moves)))
    let ok = true
    plan.rounds.forEach((rp, r) => {
      const n = DOVE_ROUNDS[r].hats
      assert.equal(rp.hats, n)
      assert.equal(rp.moves.length, DOVE_ROUNDS[r].moves)
      assert.equal(rp.at.length, rp.moves.length + 1)
      if (r > 0) {
        // 加帽：旧帽保持先后顺序，新帽落进 insert 位
        const prev = plan.rounds[r - 1].at.at(-1)
        assert.equal(rp.at[0][n - 1], rp.insert)
        for (let h = 0; h < n - 1; h++) assert.equal(rp.at[0][h], prev[h] >= rp.insert ? prev[h] + 1 : prev[h])
      }
      let touched = 0
      rp.moves.forEach((m, k) => {
        kinds[r][m.kind]++
        const legs = { swap: 2, double: 4, cycle: 3, feint: 2 }[m.kind]
        assert.equal(m.legs.length, legs)
        assert.deepEqual([...m.legs.map(l => l.from)].sort(), [...m.legs.map(l => l.to)].sort(), '每手是一个置换')
        for (const l of m.legs) assert.ok(l.from !== l.to && l.from >= 0 && l.to < n)
        assert.deepEqual(rp.at[k + 1], applyMove(rp.at[k], m))
        assert.deepEqual([...rp.at[k + 1]].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i))
        if (m.kind === 'feint') assert.deepEqual(rp.at[k + 1], rp.at[k], '假动作不换位')
        if (m.kind !== 'feint' && m.legs.some(l => l.from === rp.at[k][DOVE_HAT])) touched++
        if (m.kind === 'cycle' || m.kind === 'feint') assert.ok(moveS(r, k) >= 0.38 - 1e-9, '假动作 / 轮转不排在太快的手上')
      })
      const need = [2, 3, 4][r]
      const late = rp.moves.slice(-3).some((m, j) => m.kind !== 'feint' && m.legs.some(l => l.from === rp.at[rp.moves.length - 3 + j][DOVE_HAT]))
      const moved = r === 0 || doveAnswer(plan, r) !== rp.at[0][DOVE_HAT]
      const c = k => rp.moves.filter(m => m.kind === k).length
      const min = [[0, 1, 1], [1, 1, 1], [2, 2, 2]][r]
      const doveFeint = r === 0 || rp.moves.some((m, k) => m.kind === 'feint' && m.legs.some(l => l.from === rp.at[k][DOVE_HAT]))
      if (!(touched >= need && late && moved && doveFeint && c('double') >= min[0] && c('cycle') >= min[1] && c('feint') >= min[2])) ok = false
      counts[r][doveAnswer(plan, r)]++
    })
    if (ok) strict++
  }
  assert.equal(strict, N, `难度约束达标 ${strict}/${N}`)
  assert.ok(distinct.size > N * 0.95, `序列足够多样（${distinct.size}/${N}）`)
  counts.forEach((c, r) => {
    for (const x of c) assert.ok(x > (N / c.length) * 0.6, `第 ${r + 1} 轮答案分布不偏（${c}）`)
  })
  for (const k of kinds) for (const v of Object.values(k)) assert.ok(v >= 0)
  assert.ok(kinds[2].double > 0 && kinds[2].cycle > 0 && kinds[2].feint > 0)
})

test('礼帽走位：连续不瞬移、不离桌、五顶两两不相撞；揭晓时白鸽那顶抬得最高、落在答案位', () => {
  const DT = 1 / 240
  for (const seed of [1, 7, 2026, 99991]) {
    const plan = createDovePlan(seed)
    const cur = Array.from({ length: MAX_HATS }, () => ({}))
    const prev = Array(MAX_HATS).fill(null)
    let minGap = Infinity
    for (const t of ticks(0, doveSeconds + 0.8, DT)) {
      for (let h = 0; h < MAX_HATS; h++) {
        const p = hatPose(plan, t, h, cur[h])
        if (p.scale <= 0) {
          prev[h] = null
          continue
        }
        assert.ok(p.y >= table.top - 1e-9, '帽口不低于桌面')
        assert.ok(Math.abs(p.x - table.x) <= table.w / 2 && Math.abs(p.z - table.z) <= table.d / 2 + 1e-9, '帽子不离开桌子')
        if (prev[h]) {
          const d = Math.hypot(p.x - prev[h].x, p.y - prev[h].y, p.z - prev[h].z)
          assert.ok(d < 0.09, `seed ${seed} t ${t.toFixed(3)} 帽 ${h} 瞬移 ${d.toFixed(3)} m`)
        }
        prev[h] = { x: p.x, y: p.y, z: p.z }
      }
      for (let a = 0; a < MAX_HATS; a++) {
        for (let b = a + 1; b < MAX_HATS; b++) {
          if (cur[a].scale < 0.99 || cur[b].scale < 0.99 || Math.abs(cur[a].lift - cur[b].lift) > 0.3) continue
          minGap = Math.min(minGap, Math.hypot(cur[a].x - cur[b].x, cur[a].z - cur[b].z))
        }
      }
    }
    assert.ok(minGap > brimGap, `seed ${seed} 两顶帽最近 ${minGap.toFixed(3)} m（帽檐直径 ${brimGap.toFixed(2)}）`)
    for (let r = 0; r < DOVE_ROUNDS.length; r++) {
      const n = DOVE_ROUNDS[r].hats
      const t = roundTimes[r].guessed + 0.5
      const ps = Array.from({ length: n }, (_, h) => ({ ...hatPose(plan, t, h, {}) }))
      assert.ok(Math.abs(ps[DOVE_HAT].x - spotX(n, doveAnswer(plan, r))) < 1e-9)
      for (let h = 0; h < n; h++) if (h !== DOVE_HAT) assert.ok(ps[DOVE_HAT].lift > ps[h].lift)
    }
  }
})

test('白鸽：空手里冒出、落桌被扣住；洗 / 猜看不见；揭晓从答案那顶下蹦出；末轮飞上束带', () => {
  const plan = createDovePlan(5)
  const d = {}
  assert.equal(dovePose(plan, 0.5, perch, d).visible, false, '烟起前空手')
  assert.ok(dovePose(plan, 1.3, perch, d).visible && d.flap > 0.3)
  assert.equal(dovePose(plan, 4.0, perch, d).visible, false, '帽子扣下即藏')
  for (let r = 0; r < DOVE_ROUNDS.length; r++) {
    const { start, guessed } = roundTimes[r]
    for (const t of ticks(start, guessed - 1e-6, 0.05)) assert.equal(dovePose(plan, t, perch, d).visible, false, `t ${t} 白鸽露馅`)
    dovePose(plan, guessed + 0.6, perch, d)
    assert.ok(d.visible)
    assert.ok(Math.abs(d.x - spotX(DOVE_ROUNDS[r].hats, doveAnswer(plan, r))) < 1e-9)
  }
  dovePose(plan, doveSeconds + 0.5, perch, d)
  assert.deepEqual([d.x, d.y, d.z], [perch.x, perch.y, perch.z])
})

test('押帽与结算：只在猜测窗里能押、窗内可改、位置按本轮帽数；每轮只结一次', () => {
  const plan = createDovePlan(11)
  const g = createDoveGuesses()
  const k0 = roundTimes[0], k2 = roundTimes[2]
  assert.equal(pickHat(g, k0.shuffled - 0.01, 1), false, '洗帽时不能押')
  assert.equal(pickHat(g, k0.shuffled + 0.5, 3), false, '第 1 轮只有 3 顶')
  assert.equal(pickHat(g, k0.shuffled + 0.5, (doveAnswer(plan, 0) + 1) % 3), true)
  assert.equal(pickHat(g, k0.shuffled + 1.5, doveAnswer(plan, 0)), true, '窗内改押')
  assert.equal(settleDove(g, plan, k0.guessed - 0.01), null)
  assert.deepEqual(settleDove(g, plan, k0.guessed), { round: 0, hit: true, pick: doveAnswer(plan, 0), answer: doveAnswer(plan, 0) })
  assert.equal(settleDove(g, plan, k0.guessed + 0.1), null, '同一轮不重复结算')
  assert.equal(pickHat(g, k0.guessed + 0.1, 0), false, '揭晓后不能改')
  assert.equal(pickHat(g, k2.shuffled + 0.2, 4), true, '第 3 轮能押第 5 顶')
  pickHat(g, k2.shuffled + 0.3, doveAnswer(plan, 2))
  const s1 = settleDove(g, plan, doveSeconds)
  const s2 = settleDove(g, plan, doveSeconds)
  assert.equal(s1.round, 1)
  assert.equal(s1.hit, false)
  assert.equal(s1.pick, -1)
  assert.equal(s2.round, 2)
  assert.equal(s2.hit, true)
  assert.equal(g.hits, 2)
  assert.equal(settleDove(g, plan, doveSeconds), null)
})

test('飞牌喊停：目标牌出现两次、前后都是像它的诱饵、不连张；越翻越快；只认第一下，停在目标才算', () => {
  assert.deepEqual(createCardPlan(9), createCardPlan(9))
  for (let seed = 0; seed < 400; seed++) {
    const p = createCardPlan(seed)
    assert.ok(p.target >= 0 && p.target < FACE_COUNT)
    assert.equal(p.faces.length, RIFFLE_N)
    const at = p.faces.flatMap((f, i) => (f === p.target ? [i] : []))
    assert.equal(at.length, 2, `seed ${seed} 目标出现 ${at.length} 次`)
    assert.ok(at[0] >= 4 && at[0] <= 7 && at[1] >= 10 && at[1] <= 13)
    for (let i = 1; i < RIFFLE_N; i++) assert.notEqual(p.faces[i], p.faces[i - 1], '不连着两张一样')
  }
  for (let i = 1; i < RIFFLE_N; i++) {
    assert.ok(riffleS(i) < riffleS(i - 1), '越翻越快')
    assert.ok(Math.abs(riffleAt[i] - riffleAt[i - 1] - riffleS(i - 1)) < 1e-9)
  }
  assert.ok(riffleS(RIFFLE_N - 1) <= 0.3 + 1e-9)
  assert.equal(cardPhase(0), 'rise')
  assert.equal(cardPhase(riffleFrom + 0.01), 'riffle')
  assert.equal(cardPhase(riffleTo + CARD.reveal + 0.01), 'leave')
  assert.equal(cardPhase(cardSeconds), 'done')
  assert.equal(riffleIndex(riffleFrom - 0.01), -1)
  assert.equal(riffleIndex(riffleTo), -1)

  const plan = createCardPlan(3)
  const [i1, i2] = plan.faces.flatMap((f, i) => (f === plan.target ? [i] : []))
  // 早喊不算；停在目标那张 = 中
  const a = createCardScore()
  assert.equal(pressStop(a, plan, riffleFrom - 0.1), false, '换牌前喊不算')
  assert.equal(pressStop(a, plan, riffleAt[i2] + 0.05), true)
  assert.equal(pressStop(a, plan, riffleAt[i2] + 0.1), false, '只认第一下')
  assert.deepEqual(settleCard(a, plan, riffleAt[i2] + 0.05), { hit: true, face: plan.target, target: plan.target, missed: false })
  assert.equal(settleCard(a, plan, riffleTo + 1), null)
  // 停在诱饵 = 不中
  const b = createCardScore()
  const wrong = i1 + 2
  pressStop(b, plan, riffleAt[wrong] + 0.1)
  assert.equal(settleCard(b, plan, riffleAt[wrong] + 0.1).hit, false)
  // 目标刚翻走的一瞬（手慢 < GRACE_S）仍算中
  const c = createCardScore()
  pressStop(c, plan, riffleAt[i1 + 1] + GRACE_S / 2)
  assert.equal(c.hit, true)
  // 一直不喊：翻完结为没喊
  const d = createCardScore()
  assert.equal(settleCard(d, plan, riffleTo - 0.01), null)
  assert.deepEqual(settleCard(d, plan, riffleTo), { hit: false, face: -1, target: plan.target, missed: true })
})

/** 悬浮一幕走完，hold(s, plan, τ) 决定每帧按不按。 */
function floatRun(seed, hold, dt = 1 / 60) {
  const plan = createFloatPlan(seed), s = createFloatState()
  let res = null, n = 0
  for (const t of ticks(0, floatSeconds, dt)) {
    stepFloat(s, plan, t, hold(s, plan, t - playFrom))
    const r = settleFloat(s, t)
    if (r) {
      res = r
      n++
    }
  }
  assert.equal(n, 1, '只结一次')
  return res
}

test('悬浮穿环：要真跟手——不按 / 一直按 / 乱按都过不了，反应 0.25 s 内跟得上就过，慢半拍过不了', () => {
  assert.deepEqual(createFloatPlan(4), createFloatPlan(4))
  assert.ok(playTo - playFrom === FLOAT.play)
  const plan = createFloatPlan(1)
  const hs = ticks(0, FLOAT.play, 0.05).map(t => hoopH(plan, t))
  assert.ok(Math.max(...hs) - Math.min(...hs) > 0.4, '环上下够大')
  for (let seed = 0; seed < 20; seed++) {
    assert.ok(floatRun(seed, () => false).hit === false)
    assert.ok(floatRun(seed, () => true).hit === false)
    assert.ok(floatRun(seed, (s, p, tau) => Math.floor(tau / 0.5) % 2 === 0).hit === false, '乱按')
    const perfect = floatRun(seed, (s, p, tau) => s.h < hoopH(p, tau + 0.1))
    assert.ok(perfect.hit && perfect.ratio > 0.95)
    const human = floatRun(seed, (s, p, tau) => s.h < hoopH(p, tau - 0.25))
    assert.ok(human.hit && human.ratio >= PASS, `seed ${seed} 反应 0.25 s 得 ${human.ratio.toFixed(2)}`)
    assert.equal(floatRun(seed, (s, p, tau) => s.h < hoopH(p, tau - 0.4)).hit, false, '慢半拍过不了')
  }
  // 物理是固定步长：同一按法，帧率不同结果几乎一样
  const byTime = (s, p, tau) => Math.floor(tau * 4) % 3 !== 0
  assert.ok(Math.abs(floatRun(2, byTime, 1 / 60).ratio - floatRun(2, byTime, 1 / 120).ratio) < 0.02)
})

test('穿环站位：环在桌后升起、全程高过桌面且不碰台背大幕；落场升过桌沿滑到桌心，正好接上大变活人', () => {
  const plan = createFloatPlan(7), s = createFloatState(), p = {}, h = {}
  assert.ok(floatBase.z < table.z - table.d / 2 && floatBase.z - 0.4 > stageBack, '环在桌后、不碰台背')
  for (const t of ticks(readyFrom, landFrom, 0.05)) {
    if (hoopPose(s, plan, t, h).scale > 0) assert.ok(h.y > table.top + 0.5, `t ${t} 环 ${h.y.toFixed(2)} m 压到桌面`)
  }
  for (const hh of [0, 0.45, 0.9]) {
    s.h = hh
    for (const t of ticks(landFrom, floatSeconds, 0.01)) {
      floaterPose(s, plan, t, p)
      if (p.z > table.z - table.d / 2 - 0.15) assert.ok(p.y >= table.top - 1e-6, `h ${hh} t ${t} 脚穿桌沿`)
    }
  }
  floaterPose(s, plan, floatSeconds, p)
  const v = vanisherPose(0, {})
  assert.ok(Math.hypot(p.x - v.x, p.y - v.y, p.z - v.z) < 1e-6, '穿环落场位 = 大变活人起点')
})

test('大变活人：幕升起挡住即隐身、幕落桌心空、她在桌右端后面现身鞠躬；白鸽全中才飞到观众面前', () => {
  const c = {}, v = {}, f = {}
  assert.equal(clothPose(-0.1, c).scale, 0)
  assert.ok(clothPose(VANISH.riseTo + 0.1, c).scale === 1 && c.drop > 0.9, '幕升到顶')
  assert.equal(clothPose(VANISH.dropTo + 0.3, c).scale, 0, '落幕收走')
  assert.ok(vanisherPose(0.5, v).visible)
  assert.ok(hideAt > VANISH.pose && hideAt < VANISH.riseTo)
  for (const t of ticks(hideAt + 0.01, VANISH.appear - 0.06, 0.05).filter(t => t < VANISH.appear)) assert.equal(vanisherPose(t, v).visible, false, `t ${t} 还在桌上`)
  vanisherPose(VANISH.appear + 0.5, v)
  assert.ok(v.visible && v.x === appearAt.x && v.z === appearAt.z)
  assert.equal(appearAt.y, stageTop, '站在台面上')
  assert.ok(appearAt.x - 0.25 >= table.x + CLOTH.w / 2 && appearAt.x <= table.x + table.w / 2, '现身在桌右端：幕外')
  assert.ok(appearAt.z + 0.15 < table.z - table.d / 2 && appearAt.z - 0.15 > stageBack, '在桌后、不穿桌不碰台背')
  assert.ok(vanisherPose((VANISH.bowFrom + VANISH.bowTo) / 2, v).bow > 0.3)
  assert.ok(vanishSeconds > VANISH.bowTo)
  const guest = { x: 0.3, y: 2.6, z: 3 }
  finaleDove(VANISH.appear + 1.6, guest, f)
  assert.ok(Math.hypot(f.x - guest.x, f.z - (guest.z - 0.95)) < 0.2, '全中：白鸽停在观众面前')
  finaleDove(VANISH.appear + 1.6, null, f)
  assert.ok(Math.hypot(f.x - guest.x, f.z - guest.z) > 2, '没全中：不飞过来')
  finaleDove(vanishSeconds - 0.01, null, f)
  assert.deepEqual([f.x, f.y, f.z], [perch.x, perch.y, perch.z])
})

test('观众席：8 × 5，正中先坐、越往后越高，都在台口前', () => {
  const seen = new Set()
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const s = chair(r, c)
      seen.add(`${s.x},${s.z}`)
      assert.ok(s.z > stageFront + 0.9)
      if (r > 0) assert.ok(s.y > chair(r - 1, c).y && s.z > chair(r - 1, c).z)
    }
    assert.equal(chair(r, 0).x, 0, '每排第一个座位在正中')
  }
  assert.equal(seen.size, rows * columns)
  assert.ok(table.top > stageTop + 0.5, '桌面高过台面')
})

test('阶梯台面：每排正中 = 该排台面，台口前 = 地面，连续不跳；门槛 = 第 4 排台面', () => {
  assert.equal(floorAt(stageFront + 0.1), 0)
  for (let r = 0; r < rows; r++) {
    const c = chair(r, 0)
    assert.ok(Math.abs(floorAt(c.z) - (c.y - 0.35)) < 1e-9, `row ${r}`)
  }
  assert.ok(Math.abs(floorAt(hallDoor.z) - hallDoor.sill) < 1e-9)
  let prev = floorAt(stageFront)
  for (let z = stageFront; z < 5; z += 0.01) {
    const y = floorAt(z)
    assert.ok(y >= prev - 1e-12 && y - prev < 0.03, `z ${z.toFixed(2)}`)
    prev = y
  }
})
