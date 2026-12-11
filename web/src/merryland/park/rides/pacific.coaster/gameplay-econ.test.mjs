// 惊涛狂飙 EX：word.ts 神秘单词 + gameplay.ts 乘坐引擎（真实列车姿态）+ economy.ts 商业化 / 留存系统（L0 纯逻辑单测）。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// 照 coaster.test.mjs：注册解析钩子补 .ts 扩展名 / 包 JSON（只影响本测试进程）。
register('data:text/javascript,' + encodeURIComponent(`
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
}`))

const G = await import('./gameplay.ts')
const W = await import('./word.ts')
const LT = await import('./letters.ts')
const E = await import('./economy.ts')
const { createLocalLink } = await import('../../play/glol-link.ts')

const memStorage = () => {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
  }
}
const newLink = (storage = memStorage()) => createLocalLink(storage, 'mld.tickets.test')

// 真实列车姿态（同 seat.ts：机车 / 客车沿真实轨道，车厢间距 1.9 m），返回园区根局部 Matrix4.elements。
const THREE = await import('three')
const { makeTrack, trackAt, mod } = await import('../../lands/pacific/track.ts')
const { COASTER_PTS } = await import('../../lands/pacific/coaster-course.ts')
const { coasterTiming } = await import('../../lands/pacific/coaster-timing.ts')
const { coasterPose } = await import('../../lands/pacific/coaster-frame.ts')
const { COASTER_LAPS_T } = await import('./timeline.ts')
const RP = await import('../../life/ride-phase.ts')
const TR = makeTrack(COASTER_PTS, true, 14)
const TM = coasterTiming(TR)
const poseM = new THREE.Matrix4()
const poseAt = (t, part) => {
  const s = mod(TM.sStop + TM.headX(mod(t, RP.COASTER_CYCLE)), TR.len) + (part ? -(1.5 + 0.95 + 0.1 + (part - 1) * 1.9) : 0)
  coasterPose(TM.sh, TR, s, poseM, 0, TM.roll(s), part === 0 ? 1.2 : 0.8)
  return poseM.elements
}
const DT = 1 / 60
const kinds = evs => evs.map(e => e.kind)
// ── word：神秘单词 ───────────────────────────────────────────────────────

test('词库 56 个：互不重复、只含 A–Z、3 / 4 / 5 字母各 16 / 24 / 16', () => {
  assert.equal(W.WORDS.length, 56)
  assert.equal(new Set(W.WORDS).size, 56)
  for (const w of W.WORDS) assert.match(w, /^[A-Z]{3,5}$/)
  const by = n => W.WORDS.filter(w => w.length === n).length
  assert.deepEqual([by(3), by(4), by(5)], [16, 24, 16])
})

test('选词：连续 56 班不重样、班号确定性、负班号不崩', () => {
  const seen = new Set()
  for (let c = 1000; c < 1056; c++) seen.add(W.wordFor(c))
  assert.equal(seen.size, 56)
  assert.equal(W.wordFor(7), W.wordFor(7))
  assert.equal(W.wordFor(7), W.wordFor(7 + 56))
  assert.ok(W.WORDS.includes(W.wordFor(-3)))
  assert.equal(W.cycleOf(RP.COASTER_CYCLE * 5 + 3), 5)
})

test('字母时刻表：按顺序、落在 [17, 66] 内、互不重叠；左右交替；落点参数在 [0,1)', () => {
  for (let c = 0; c < 200; c++) {
    const p = W.planWord(c)
    assert.deepEqual(p, W.planWord(c), '同班确定性')
    assert.equal(p.letters.map(l => l.char).join(''), p.word)
    for (let i = 0; i < p.letters.length; i++) {
      const L = p.letters[i]
      assert.ok(L.at >= W.WORD_FROM && L.at + W.LETTER_LIFE <= W.WORD_TO, `班 ${c} 字母 ${i} @${L.at.toFixed(2)}`)
      assert.ok(L.u >= 0 && L.u < 1 && L.v >= 0 && L.v < 1)
      if (i > 0) {
        assert.ok(L.at - p.letters[i - 1].at >= W.LETTER_LIFE + 0.5, '前一个消失后才出下一个')
        assert.equal(L.side, -p.letters[i - 1].side)
      }
    }
  }
})

test('letterPhase：hidden → in → hold → out → gone，进度 0..1', () => {
  const L = W.planWord(3).letters[0]
  assert.equal(W.letterPhase(L, L.at - 0.01).phase, 'hidden')
  assert.equal(W.letterPhase(L, L.at + 0.1).phase, 'in')
  const h = W.letterPhase(L, L.at + W.LETTER_IN + W.LETTER_HOLD / 2)
  assert.equal(h.phase, 'hold')
  assert.ok(Math.abs(h.k - 0.5) < 1e-9)
  assert.equal(W.letterPhase(L, L.at + W.LETTER_IN + W.LETTER_HOLD + 0.1).phase, 'out')
  assert.equal(W.letterPhase(L, L.at + W.LETTER_LIFE + 1e-6).phase, 'gone')
})

test('拼词字母块：全部词字母 + 2 个词外干扰、打乱后不等于原词、确定性', () => {
  for (let c = 0; c < 56 * 3; c++) {
    const w = W.wordFor(c)
    const t = W.wordTiles(w, c)
    assert.deepEqual(t, W.wordTiles(w, c))
    assert.equal(t.length, w.length + W.WORD_DECOYS)
    const rest = [...t]
    for (const ch of w) {
      const k = rest.indexOf(ch)
      assert.ok(k >= 0, `${w} 缺 ${ch}`)
      rest.splice(k, 1)
    }
    assert.equal(rest.length, 2)
    for (const d of rest) assert.ok(!w.includes(d), `干扰字母 ${d} 不在 ${w} 里`)
    assert.notEqual(t.slice(0, w.length).join(''), w)
  }
})

test('判定 / 评级 / 分数 / 奖券', () => {
  assert.equal(W.spellOk('WAVE', 'wave'), true)
  assert.equal(W.spellOk('WAVE', ' W A V E '), true)
  assert.equal(W.spellOk('CAT', 'ACT'), false, '同字母异序也算错')
  const ok = (tries, ms) => ({ solved: true, tries, ms })
  const no = { solved: false, tries: 3, ms: null }
  assert.equal(W.wordRank(ok(1, 6000)), 'SSS')
  assert.equal(W.wordRank(ok(1, 12000)), 'SS')
  assert.equal(W.wordRank(ok(2, 6000)), 'S')
  assert.equal(W.wordRank(ok(3, 6000)), 'A')
  assert.equal(W.wordRank(no), 'B')
  assert.equal(W.wordScore(4, ok(1, 0)), 1200 + 1200 + 900 + 1000)
  assert.equal(W.wordScore(4, ok(2, 15000)), 1200 + 1200 + 400)
  assert.equal(W.wordScore(5, no), 0)
  assert.ok(W.wordScore(5, ok(1, 5000)) > W.wordScore(5, ok(1, 9000)), '越快分越高')
  assert.equal(W.wordTickets(4, ok(1, 1), false, 1), 9)
  assert.equal(W.wordTickets(4, ok(2, 1), false, 1), 7)
  assert.equal(W.wordTickets(4, no, false, 1), 1, '参与奖')
  assert.equal(W.wordTickets(4, ok(1, 1), true, 1), 18, 'VIP ×2')
  assert.equal(W.wordTickets(5, ok(1, 1), true, 1.75), 35)
  assert.equal(W.wordTickets(5, ok(1, 1), true, 9), 42, '封顶 42')
})

// ── gameplay：乘坐引擎 ───────────────────────────────────────────────────

test('整趟：字母逐个亮 / 收各一次、三圈事件、到站交出 CoasterRide（只结算一次）', () => {
  const run = G.createCoasterRun({ poseAt, cycle: 11 })
  const ev = G.simulateRun(run)
  const n = run.plan.word.length
  assert.equal(ev.filter(e => e.kind === 'letter-show').length, n)
  assert.equal(ev.filter(e => e.kind === 'letter-hide').length, n)
  assert.deepEqual(ev.filter(e => e.kind === 'letter-show').map(e => e.char).join(''), run.plan.word)
  assert.equal(ev.filter(e => e.kind === 'lap-start').length, 3)
  const fin = ev.filter(e => e.kind === 'run-finish')
  assert.equal(fin.length, 1)
  assert.equal(fin[0].ride.word, W.wordFor(11))
  assert.equal(fin[0].ride.shown, n)
  assert.deepEqual(run.read().seen, run.plan.letters.map(() => 2))
  assert.deepEqual(run.forceFinish(), [])
  assert.deepEqual(run.step(DT, 30), [])
})

test('乘坐中同一时刻只亮一个字母；读数 live 跟阶段走', () => {
  const run = G.createCoasterRun({ poseAt, cycle: 2 })
  const L0 = run.plan.letters[0]
  let t = RP.COASTER_DWELL
  for (; t < L0.at + 0.1; t += DT) run.step(DT, t)
  let v = run.read()
  assert.equal(v.live.index, 0)
  assert.equal(v.live.phase, 'in')
  assert.equal(v.shown, 1)
  assert.equal(v.seen[0], 1)
  for (; t < L0.at + 1.5; t += DT) run.step(DT, t)
  assert.equal(run.read().live.phase, 'hold')
  for (; t < L0.at + W.LETTER_LIFE + 0.1; t += DT) run.step(DT, t)
  v = run.read()
  assert.equal(v.live, null)
  assert.equal(v.seen[0], 2)
})

test('中途上车：已过期的字母记错过（3），不补亮；shown 少于词长', () => {
  const run = G.createCoasterRun({ poseAt, cycle: 5 })
  const from = run.plan.letters[1].at + W.LETTER_LIFE + 0.2
  const ev = G.simulateRun(run, RP.COASTER_CYCLE, DT, from)
  const n = run.plan.word.length
  assert.equal(ev.filter(e => e.kind === 'letter-show').length, n - 2)
  assert.deepEqual(run.read().seen.slice(0, 2), [3, 3])
  assert.equal(ev.find(e => e.kind === 'run-finish').ride.shown, n - 2)
})

test('提前下车：forceFinish 收起正亮的字母并交出已看到的个数', () => {
  const run = G.createCoasterRun({ poseAt, cycle: 9 })
  const L1 = run.plan.letters[1]
  G.simulateRun(run, L1.at + 0.5)
  const ev = run.forceFinish()
  assert.deepEqual(kinds(ev), ['letter-hide', 'run-finish'])
  assert.equal(ev[1].ride.shown, 2)
})

test('settleRun：评级 / 表情 / 奖券 / 一次拼对 finaleBurst；VIP 尖叫保底升比耶', () => {
  const run = G.createCoasterRun({ poseAt, cycle: 0, vip: false, streakMult: 1.35 })
  G.simulateRun(run)
  const ride = run.ride()
  const len = ride.word.length
  const sss = G.settleRun(ride, { solved: true, tries: 1, ms: 5000 })
  assert.equal(sss.rank, 'SSS')
  assert.equal(sss.poseKind, 'pose-legend')
  assert.equal(sss.finaleBurst, true)
  assert.equal(sss.ticketReward, Math.round((5 + len) * 1.35))
  assert.equal(sss.solved, true)
  assert.equal(sss.spellMs, 5000)
  const a = G.settleRun(ride, { solved: true, tries: 3, ms: 30000 })
  assert.equal(a.rank, 'A')
  assert.equal(a.poseKind, 'pose-cool')
  assert.equal(a.finaleBurst, false)
  const b = G.settleRun(ride, { solved: false, tries: 3, ms: null })
  assert.equal(b.rank, 'B')
  assert.equal(b.score, 0)
  assert.equal(b.spellMs, null)
  assert.equal(b.poseKind, 'pose-scream')
  assert.equal(b.ticketReward, 1)
  const vip = G.settleRun({ ...ride, vip: true }, { solved: false, tries: 3, ms: null })
  assert.equal(vip.poseKind, 'pose-cool')
  assert.equal(vip.ticketReward, 3)
})

test('HUD 读数：圈数随 lap 切换、速度与 G 合理、水幕包络三圈都有', () => {
  const run = G.createCoasterRun({ poseAt, cycle: 4 })
  const laps = []
  let maxV = 0
  let maxG = 0
  for (let t = RP.COASTER_DWELL; t < RP.COASTER_CYCLE - 0.2; t += DT) {
    run.step(DT, t)
    const v = run.read()
    laps.push(v.lap)
    maxV = Math.max(maxV, v.speedKmh)
    maxG = Math.max(maxG, v.gForce)
    assert.equal(v.total, run.plan.word.length)
    assert.equal(v.lapCount, 3)
  }
  assert.deepEqual([...new Set(laps)], [0, 1, 2])
  assert.ok(maxV > 85 && maxV < 115, `极速 ${maxV.toFixed(1)} km/h`)
  assert.ok(maxG > 2 && maxG <= 4.6, `最大 G ${maxG.toFixed(2)}`)
  for (const L of COASTER_LAPS_T) {
    assert.ok(G.splashWaves(L.splash1 + 0.1).splash1 > 0.9)
    assert.ok(G.splashWaves(L.splash2 + 0.1).splash2 > 0.9)
  }
  assert.equal(G.splashWaves(RP.COASTER_DWELL).splash1, 0)
})

test('同场浪王：同班确定性，分值 1000–4000，名次与差值文案', () => {
  const mk = () => {
    const run = G.createCoasterRun({ poseAt, seed: 4180, cycle: 21 })
    G.simulateRun(run)
    return G.settleRun(run.ride(), { solved: true, tries: 2, ms: 9000 })
  }
  const a = mk()
  const b = mk()
  assert.deepEqual(a.rivals, b.rivals)
  assert.equal(a.rivals.length, 5)
  for (const r of a.rivals) assert.ok(r.score >= 1000 && r.score <= 4000)
  const above = a.rivals.filter(r => r.score > a.score).length
  assert.equal(a.boardRank, above + 1)
  if (above > 0) assert.ok(a.gapToNext > 0 && a.gapText.includes(String(a.gapToNext)))
})

test('reset 确定性：重置后重放得到完全一致的事件与 ride', () => {
  const run = G.createCoasterRun({ poseAt, cycle: 33 })
  const e1 = G.simulateRun(run)
  const r1 = run.ride()
  run.reset()
  assert.ok(run.read().seen.every(x => x === 0))
  const e2 = G.simulateRun(run)
  assert.deepEqual(e2, e1)
  assert.deepEqual(run.ride(), r1)
})

test('无列车姿态（未绑定）：字母照常出、不崩，速度走兜底', () => {
  const run = G.createCoasterRun({ cycle: 1 })
  const ev = G.simulateRun(run, RP.COASTER_CYCLE, 0.1)
  assert.equal(ev.filter(e => e.kind === 'letter-show').length, run.plan.word.length)
  assert.equal(run.ride().shown, run.plan.word.length)
  assert.ok(run.read().speedKmh >= 0)
})

// ── letters：灯泡字牌（纯几何部分）─────────────────────────────────────

test('灯泡字形：A–Z 都有灯泡且 ≤ 40 颗、落在 5×7 格内', () => {
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const b = LT.glyphBulbs(ch)
    assert.ok(b.length >= 6 && b.length <= 40, `${ch} ${b.length}`)
    for (const [x, y] of b) assert.ok(x >= -0.01 && x <= 4.01 && y >= -0.01 && y <= 6.01, `${ch} (${x},${y})`)
  }
})

test('视野落点：竖屏 390×844 与横屏 16:9 都在画面内、避开正中、上下不出框', () => {
  for (const aspect of [390 / 844, 16 / 9, 1]) {
    for (let c = 0; c < 56; c++) {
      for (const L of W.planWord(c).letters) {
        const { nx, ny, hf } = LT.signNdc(L, aspect)
        const halfW = (hf * LT.BOARD_W) / aspect
        assert.ok(Math.abs(nx) - halfW >= 0.1 - 1e-9 || aspect < 0.6, `aspect ${aspect.toFixed(2)} 压中线 nx=${nx.toFixed(3)}`)
        assert.ok(Math.abs(nx) + halfW <= 0.95, `aspect ${aspect.toFixed(2)} 出左右框`)
        assert.ok(ny - hf >= -0.07 && ny + hf <= 0.89, `aspect ${aspect.toFixed(2)} 出上下框`)
        assert.ok(hf > 0.06, '牌不能太小')
      }
    }
  }
})


// ── economy ──────────────────────────────────────────────────────────────

const fakeResult = (over = {}) => ({
  score: 3000, rank: 'S', word: 'WAVE', solved: true, tries: 2, spellMs: 9000, shown: 4,
  poseKind: 'pose-cool', poseTitle: '踏浪比耶 · 稳稳拿捏', maxSpeedKmh: 90, maxG: 3.8,
  finaleBurst: false, vip: false, streakMult: 1, ticketReward: 2,
  rivals: [], boardRank: 3, gapToNext: 100, gapText: 'x', ...over,
})

test('新玩家赠 1 张免费 VIP 券；免费激活后余额不足返回 need 引导', () => {
  const link = newLink()
  const eco = E.createCoasterEconomy(link, memStorage())
  assert.equal(eco.state().freeVipLeft, 1)
  const r1 = eco.buyVipPass()
  assert.equal(r1.ok, true)
  assert.equal(r1.free, true)
  assert.equal(link.balance(), 0)
  assert.equal(eco.state().vipArmed, true)
  const run = eco.beginRun()
  assert.equal(run.vip, true)
  assert.equal(eco.state().vipArmed, false)
  const r2 = eco.buyVipPass()
  assert.deepEqual(r2, { ok: false, need: 3, balance: 0 })
  link.grantTickets(3, 'test')
  const r3 = eco.buyVipPass()
  assert.equal(r3.ok, true)
  assert.equal(r3.free, false)
  assert.equal(r3.balance, 0)
  assert.equal(link.balance(), 0)
})

test('买皮肤 / 相框：真实扣 link 余额、不足拒绝、重复购买不重复扣、未拥有不可穿戴', () => {
  const link = newLink()
  const eco = E.createCoasterEconomy(link, memStorage())
  link.grantTickets(12, 'test')
  const buy = eco.buySkin('volcano')
  assert.equal(buy.ok, true)
  assert.equal(buy.balance, 0)
  assert.equal(link.balance(), 0)
  assert.ok(eco.state().skins.includes('volcano'))
  assert.equal(eco.state().skin, 'volcano')
  const again = eco.buySkin('volcano')
  assert.equal(again.ok, true)
  assert.equal(again.already, true)
  assert.equal(link.balance(), 0)
  const poor = eco.buySkin('dragon')
  assert.equal(poor.ok, false)
  assert.equal(poor.need, 50)
  assert.equal(eco.buyFrame('sunset').need, 8)
  link.grantTickets(8, 'test')
  assert.equal(eco.buyFrame('sunset').ok, true)
  assert.equal(link.balance(), 0)
  assert.equal(eco.equipSkin('dragon'), false)
  assert.equal(eco.equipSkin('coral'), true)
  assert.equal(eco.equipTitle('wave-king'), false)
  assert.equal(eco.buySkin('nope').ok, false)
})

test('连坐狂热：第 1/2/3+ 趟倍率 1 → 1.35 → 1.75，双彩虹 / 金浪彩蛋', () => {
  const eco = E.createCoasterEconomy(newLink(), null)
  const r1 = eco.beginRun()
  assert.equal(r1.streakMult, 1)
  const r2 = eco.beginRun()
  assert.equal(r2.streakMult, 1.35)
  assert.equal(r2.doubleRainbow, true)
  const r3 = eco.beginRun()
  assert.equal(r3.streakMult, 1.75)
  assert.equal(r3.goldenWave, true)
  const r4 = eco.beginRun()
  assert.equal(r4.streakMult, 1.75)
})

test('海神盲盒：5 抽保底必出稀有；限定直出已拥有自动返 +10 币', () => {
  const link = newLink()
  link.grantTickets(25, 'test')
  const eco = E.createCoasterEconomy(link, memStorage(), { rng: () => 0.9 })
  for (let i = 0; i < 4; i++) {
    const r = eco.gacha()
    assert.equal(r.ok, true)
    assert.equal(r.prize.kind, 'vip')
    assert.equal(r.prize.rare, false)
    assert.equal(r.pity, i + 1)
  }
  assert.equal(eco.state().freeVipLeft, 5)
  const pity = eco.gacha()
  assert.equal(pity.prize.rare, true)
  assert.equal(pity.prize.kind, 'title')
  assert.equal(pity.pity, 0)
  assert.ok(eco.state().titles.includes(pity.prize.id))
  assert.equal(link.balance(), 0)
  assert.equal(eco.gacha().ok, false) // 余额不足
  assert.equal(eco.gacha().need, 5)
  // 限定直出重复 → 返币
  const link2 = newLink()
  link2.grantTickets(10, 'test')
  const vals = [0.15, 0, 0.15, 0]
  let i = 0
  const eco2 = E.createCoasterEconomy(link2, memStorage(), { rng: () => vals[i++ % vals.length] })
  const p1 = eco2.gacha()
  assert.equal(p1.prize.kind, 'skin')
  assert.equal(p1.prize.id, 'biolum')
  const p2 = eco2.gacha()
  assert.equal(p2.prize.kind, 'refund')
  assert.equal(p2.prize.amount, 10)
  assert.equal(link2.balance(), 10) // 10 − 5 − 5 + 10
  // 全稀有拥有后保底折算 30 币暴击
  const link3 = newLink()
  link3.grantTickets(25, 'test')
  const save3 = memStorage()
  save3.setItem(E.COASTER_SAVE_KEY, JSON.stringify({ titles: E.COASTER_TITLES.map(t => t.id), freeVipLeft: 0 }))
  const eco4 = E.createCoasterEconomy(link3, save3, { rng: () => 0.9 })
  let last = null
  for (let k = 0; k < 5; k++) last = eco4.gacha()
  assert.equal(last.prize.rare, true)
  assert.equal(last.prize.kind, 'coins')
  assert.equal(last.prize.amount, 30)
})

test('7 天航海日志：防重领、连续递增、断签重置、第 7 天 +30 币解锁夜海相框', () => {
  const link = newLink()
  const eco = E.createCoasterEconomy(link, memStorage())
  const d1 = eco.claimDailySignIn('2026-12-01')
  assert.equal(d1.ok, true)
  assert.equal(d1.day, 1)
  assert.equal(d1.reward.coins, 6)
  assert.equal(link.balance(), 6)
  assert.equal(eco.claimDailySignIn('2026-12-01').ok, false)
  const d2 = eco.claimDailySignIn('2026-12-02')
  assert.equal(d2.day, 2)
  assert.equal(d2.reward.vip, 1)
  assert.equal(eco.state().freeVipLeft, 2)
  eco.claimDailySignIn('2026-12-03')
  eco.claimDailySignIn('2026-12-04')
  const d5 = eco.claimDailySignIn('2026-12-05')
  assert.equal(d5.reward.vip, 2)
  eco.claimDailySignIn('2026-12-06')
  const d7 = eco.claimDailySignIn('2026-12-07')
  assert.equal(d7.day, 7)
  assert.equal(d7.streakDays, 7)
  assert.equal(d7.reward.coins, 30)
  assert.ok(eco.state().frames.includes('nightsea'))
  assert.equal(link.balance(), 6 + 10 + 8 + 15 + 30)
  const gap = eco.claimDailySignIn('2026-12-10')
  assert.equal(gap.day, 1)
  assert.equal(gap.streakDays, 1)
  assert.equal(eco.claimDailySignIn('bad').ok, false)
})

test('6 景图鉴：逐格首亮 +5、全满 +40 + 成就、照片只留最近 6 张、最佳纪录', () => {
  const link = newLink()
  const eco = E.createCoasterEconomy(link, memStorage())
  const r1 = eco.recordRun(fakeResult({ rank: 'SSS', score: 4300, poseKind: 'pose-legend', finaleBurst: true }), { night: 0 })
  assert.deepEqual(r1.newlyLit, [0, 1, 3, 4, 5])
  assert.equal(r1.albumComplete, false)
  assert.equal(link.balance(), 2 + 25)
  const r2 = eco.recordRun(fakeResult(), { night: 0.6 })
  assert.deepEqual(r2.newlyLit, [2])
  assert.equal(r2.albumComplete, true)
  assert.equal(r2.achievement, true)
  assert.equal(link.balance(), 2 + 25 + 2 + 5 + 40)
  assert.equal(link.achievement(E.LEGEND_ACHIEVEMENT), false) // 已解锁过
  const r3 = eco.recordRun(fakeResult(), { night: 0.6 })
  assert.deepEqual(r3.newlyLit, [])
  assert.equal(r3.achievement, false) // 不重复发大奖
  assert.equal(eco.state().bestScore, 4300)
  assert.equal(eco.state().bestRank, 'SSS')
  for (let i = 0; i < 5; i++) eco.recordRun(fakeResult({ score: 100 + i }), {})
  const st = eco.state()
  assert.equal(st.photos.length, 6)
  assert.equal(st.photos[0].run, st.runs)
  assert.equal(st.runs, 8)
})

test('存储容错：损坏 JSON / 读写抛错回落默认且不崩；进度可持久化', () => {
  const bad = memStorage()
  bad.setItem(E.COASTER_SAVE_KEY, '{"skins": [broken')
  const link = newLink()
  const eco = E.createCoasterEconomy(link, bad)
  assert.equal(eco.state().freeVipLeft, 1)
  assert.deepEqual(eco.state().skins, ['coral'])
  assert.equal(eco.buyVipPass().ok, true)
  const throwing = { getItem: () => { throw new Error('quota') }, setItem: () => { throw new Error('quota') } }
  const eco2 = E.createCoasterEconomy(link, throwing)
  assert.equal(eco2.state().freeVipLeft, 1)
  assert.equal(eco2.buyVipPass().ok, true)
  link.grantTickets(12, 'test')
  assert.equal(eco2.buySkin('volcano').ok, true)
  // 正常存储持久化
  const disk = memStorage()
  const ecoA = E.createCoasterEconomy(link, disk)
  link.grantTickets(12, 'test')
  assert.equal(ecoA.buySkin('volcano').ok, true)
  const ecoB = E.createCoasterEconomy(link, disk)
  assert.ok(ecoB.state().skins.includes('volcano'))
})

test('充值口预留：无钩子返回友好引导，有 __mldTopupHook 则透传；?verify 体验币一次性', () => {
  const link = newLink()
  const eco = E.createCoasterEconomy(link, null)
  delete globalThis.__mldTopupHook
  const local = eco.requestTopup(3, 'pacific.coaster.vip')
  assert.equal(local.ok, false)
  assert.equal(local.hooked, false)
  assert.ok(local.hint.includes('?verify'))
  let got = null
  globalThis.__mldTopupHook = req => { got = req }
  try {
    const hooked = eco.requestTopup(3, 'pacific.coaster.vip')
    assert.equal(hooked.ok, true)
    assert.equal(hooked.hooked, true)
    assert.deepEqual(got, { need: 3, reason: 'pacific.coaster.vip' })
  } finally {
    delete globalThis.__mldTopupHook
  }
  assert.equal(eco.claimVerifyBonus(false).ok, false)
  assert.equal(eco.claimVerifyBonus(true).ok, true)
  assert.equal(link.balance(), 30)
  assert.equal(eco.claimVerifyBonus(true).ok, false)
  assert.equal(link.balance(), 30)
})

test('端到端：一次快拼对结算喂给 economy，发券 + 点图鉴 + 照片元数据', () => {
  const run = G.createCoasterRun({ vip: true, poseAt, cycle: 0 })
  G.simulateRun(run)
  const r = G.settleRun(run.ride(), { solved: true, tries: 1, ms: 6000 })
  const link = newLink()
  const eco = E.createCoasterEconomy(link, memStorage())
  eco.buyVipPass()
  const info = eco.beginRun()
  assert.equal(info.vip, true)
  const report = eco.recordRun(r, { night: 0 })
  assert.equal(r.ticketReward, (5 + r.word.length) * 2)
  assert.deepEqual(report.newlyLit, [0, 1, 3, 4, 5])
  assert.equal(link.balance(), r.ticketReward + 25)
  const photo = eco.state().photos[0]
  assert.equal(photo.rank, 'SSS')
  assert.equal(photo.poseKind, 'pose-legend')
  assert.equal(photo.vip, true)
  assert.equal(photo.skin, 'coral')
})
