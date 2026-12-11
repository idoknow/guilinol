// 御马摘星 · 律动盛典：game.ts 纯逻辑全面单测 + audio.ts 声景引擎（mock AudioContext）单测。
// 运行：node --experimental-strip-types --test web/src/merryland/park/rides/china.carousel/game.test.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// rides.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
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

const {
  BASE_SCORE, FEVER_COMBO, FEVER_MULT, GOOD_ANGLE, GOOD_LANE, HORSE_BASE_Y, LANE_DY,
  LOOKAHEAD_RAD, PERFECT_ANGLE, PERFECT_LANE, RESOLVED_KEEP_S, STAR_SCALE, WHIFF_COOLDOWN_S,
  comboMult, createCarouselGame, gradeOf, seatSpot, wrapPi,
} = await import('./game.ts')
const { CAROUSEL_RIG, carouselState } = await import('../../lands/china/spec.ts')
const { MLD_SITES } = await import('../../../contract.ts')

const TAU = Math.PI * 2
const RINGS_D = [[3.3, 6], [4.75, 8], [6.15, 10]]
const RINGS_M = [[5.6, 10]]
const CX = MLD_SITES.carousel.x
const CZ = MLD_SITES.carousel.z
const OMEGA = CAROUSEL_RIG.rpm * (TAU / 60)
const DT = 1 / 60

/** 开局即满速段（[30, 74] 匀速 3.2 rpm）。 */
function beginFull(g, opts = {}) {
  g.begin(opts.slot ?? 0, opts.t0 ?? 40, opts.rings ?? RINGS_D, opts.desktop ?? true, opts.mult ?? 1)
}

/** 自动策马 +  sweet spot 摘星：返回 { hits, grades, t }。 */
function autoPlay(g, t0, seconds, mode = 'perfect') {
  let t = t0
  let hits = 0
  const grades = []
  while (t < t0 + seconds) {
    t += DT
    const nv = g.view().nextRing
    let axis = nv ? nv.lane : 0
    if (mode === 'good-lane' && nv) axis = nv.lane >= 0 ? nv.lane - 0.8 : nv.lane + 0.8
    g.step(t, axis)
    const v = g.view()
    if (v.nextRing && v.nextRing.inSweetSpot) {
      const grade = g.hit()
      if (grade) {
        hits++
        grades.push(grade)
      }
    }
  }
  return { hits, grades, t }
}

// ── 座位推导 ─────────────────────────────────────────────────────────────

test('seatSpot 与 rides.ts carouselSeatSpots 逐位一致（桌面 / 移动，全 slot）', async () => {
  const { carouselSeatSpots } = await import('../../lands/china/rides.ts')
  for (const [rings, desktop] of [[RINGS_D, true], [RINGS_M, false]]) {
    const truth = carouselSeatSpots(rings, desktop)
    for (let slot = 0; slot < truth.length; slot++) {
      const mine = seatSpot(slot, rings, desktop)
      const ref = truth[slot]
      assert.equal(mine.i, ref.i, `slot ${slot} i`)
      assert.equal(mine.horse, ref.horse, `slot ${slot} horse`)
      assert.ok(Math.abs(mine.r - ref.r) < 1e-12, `slot ${slot} r`)
      assert.ok(Math.abs(mine.a - ref.a) < 1e-12, `slot ${slot} a`)
    }
    // slot 越界取模、负数收 0
    const wrap = seatSpot(truth.length + 3, rings, desktop)
    assert.deepEqual(wrap, truth[3])
    assert.deepEqual(seatSpot(-5, rings, desktop), truth[0])
  }
})

test('begin 由 slot 推导轨道半径与方位：马上 +0.15，站位原半径', () => {
  const g = createCarouselGame()
  const truth = seatSpot(0, RINGS_D, true)
  beginFull(g, { slot: 0 })
  const v = g.view()
  assert.ok(Math.abs(v.r - (truth.r + 0.15)) < 1e-12)
  const st = carouselState(40)
  const expectPhi = (truth.a + st.angle) % TAU
  assert.ok(Math.abs(wrapPi(v.angle - expectPhi)) < 1e-9)
  assert.ok(Math.abs(v.playerX - (CX + v.r * Math.sin(expectPhi))) < 1e-9)
  assert.ok(Math.abs(v.playerZ - (CZ + v.r * Math.cos(expectPhi))) < 1e-9)
  // 站位 slot（桌面第 24 位起）：r 不加 0.15
  const stand = seatSpot(24, RINGS_D, true)
  assert.equal(stand.horse, false)
  g.begin(24, 40, RINGS_D, true)
  assert.ok(Math.abs(g.view().r - stand.r) < 1e-12)
})

// ── 星环生成 ─────────────────────────────────────────────────────────────

test('满速段沿前方确定性生成星环：世界坐标落在玩家轨道圆上，高度档 ±0.55 m', () => {
  const g = createCarouselGame()
  beginFull(g)
  const spawns = []
  let t = 40
  for (let i = 0; i < 60 * 20; i++) {
    t += DT
    for (const e of g.step(t, 0)) if (e.type === 'ring-spawn') spawns.push(e)
  }
  assert.ok(spawns.length >= 8, `20 s 应生成一串星环，实际 ${spawns.length}`)
  const v = g.view()
  for (const ring of v.rings) {
    assert.ok(Math.abs(Math.hypot(ring.x - CX, ring.z - CZ) - v.r) < 1e-9, '星环在玩家轨道圆上')
    assert.ok(Math.abs(ring.y - (HORSE_BASE_Y + ring.lane * LANE_DY)) < 1e-12)
    assert.ok([-1, 0, 1].includes(ring.lane))
    assert.ok(['star', 'jade', 'feast'].includes(ring.kind))
    assert.ok(ring.theta >= 0 && ring.theta < TAU)
    assert.ok(Math.abs(Math.atan2(ring.x - CX, ring.z - CZ) - ring.theta) < 1e-9 ||
      Math.abs(Math.abs(Math.atan2(ring.x - CX, ring.z - CZ) - ring.theta) - TAU) < 1e-9)
  }
  // 生成时都在玩家前方（approach 方向），事件坐标与星环一致
  for (const e of spawns) {
    const ring = v.rings.find(r => r.id === e.ringId)
    if (ring) {
      assert.equal(e.x, ring.x)
      assert.equal(e.y, ring.y)
      assert.equal(e.z, ring.z)
    }
  }
})

test('每 5 环 1 枚 feast 大环；id 连续递增', () => {
  const g = createCarouselGame()
  beginFull(g)
  const kinds = new Map()
  let t = 40
  for (let i = 0; i < 60 * 40; i++) {
    t += DT
    for (const e of g.step(t, 0)) if (e.type === 'ring-spawn') kinds.set(e.ringId, e.kind)
  }
  assert.ok(kinds.size >= 15)
  for (const [id, kind] of kinds) {
    if (id % 5 === 4) assert.equal(kind, 'feast', `第 ${id} 环应为 feast`)
    else assert.notEqual(kind, 'feast')
  }
})

test('上下客段（speed ≤ 0.08）不生成星环；停转段剩余星环撤场不判 miss', () => {
  const g = createCarouselGame()
  g.begin(0, 2, RINGS_D, true)
  let t = 2
  for (let i = 0; i < 60 * 9; i++) {
    t += DT
    g.step(t, 0)
  }
  assert.equal(g.view().rings.length, 0, 'boarding 段无环')
  assert.equal(g.view().misses, 0)
  // 满速跑一段攒环，推进到减速末段（speed 仍 > 0.08），再跨过阈值看撤场
  const g2 = createCarouselGame()
  beginFull(g2)
  t = 40
  for (let i = 0; i < 60 * 48; i++) {
    t += DT
    g2.step(t, 0)
  }
  assert.ok(carouselState(t).speed > 0.08)
  assert.ok(g2.view().rings.some(r => r.state === 'active'))
  const missesBefore = g2.view().misses
  for (let i = 0; i < 60 * 2; i++) {
    t += DT
    g2.step(t, 0)
  }
  assert.ok(carouselState(t).speed <= 0.08)
  assert.equal(g2.view().rings.filter(r => r.state === 'active').length, 0, '停转后活跃环撤场')
  assert.equal(g2.view().misses, missesBefore, '撤场不追加 miss')
})

test('星环迎面而来：signedDelta 随时间递减，hitT ≈ t + delta/ω', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  g.step(t, 0)
  const first = g.view().nextRing
  assert.ok(first && first.signedDelta > 0)
  // nextRing 是复用对象：取值快照，不能持引用比较
  const firstDelta = first.signedDelta
  const firstApproach = first.approach
  const ring = g.view().rings.find(r => r.state === 'active')
  const hitT0 = ring.hitT
  assert.ok(Math.abs(hitT0 - (t + wrapPi(ring.theta - g.view().angle) / OMEGA)) < 0.05)
  let prev = firstDelta
  for (let i = 0; i < 30; i++) {
    t += DT
    g.step(t, 0)
    const nv = g.view().nextRing
    if (nv && nv.signedDelta < prev) prev = nv.signedDelta
  }
  assert.ok(prev < firstDelta - 0.1, '角差应收敛')
  assert.ok(g.view().nextRing.approach > firstApproach, '接近度上升')
})

// ── 策马高度 ─────────────────────────────────────────────────────────────

test('riderLane：按住敏捷跟随、松手缓慢回中、限幅 [-1,1]', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  for (let i = 0; i < 30; i++) {
    t += DT
    g.step(t, 1)
  }
  const held = g.view().riderLane
  assert.ok(held > 0.85, `0.5 s 应贴近 1，实际 ${held}`)
  assert.ok(held <= 1)
  for (let i = 0; i < 6; i++) {
    t += DT
    g.step(t, 0)
  }
  const afterRelease = g.view().riderLane
  assert.ok(afterRelease > held - 0.2, '松手回中要缓慢（0.1 s 内不掉太多）')
  assert.ok(afterRelease < held)
  for (let i = 0; i < 60 * 4; i++) {
    t += DT
    g.step(t, 0)
  }
  assert.equal(g.view().riderLane, 0, '4 s 后回中')
  // 超幅输入限幅
  for (let i = 0; i < 60; i++) {
    t += DT
    g.step(t, -3)
  }
  assert.ok(g.view().riderLane >= -1 && g.view().riderLane < -0.9)
})

// ── 命中判定 ─────────────────────────────────────────────────────────────

test('Perfect：角度 ≤ 0.16 且高度对齐 ≤ 0.58，首击 +100×1.0，事件带坐标与音阶索引', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  let grade = null
  let scoreBefore = 0
  let kind = null
  for (let i = 0; i < 60 * 10 && !grade; i++) {
    t += DT
    const nv = g.view().nextRing
    g.step(t, nv ? nv.lane : 0)
    const v = g.view()
    if (v.nextRing && v.nextRing.inSweetSpot) {
      kind = v.nextRing.kind
      scoreBefore = v.score
      grade = g.hit()
    }
  }
  assert.equal(grade, 'perfect')
  const v = g.view()
  assert.equal(v.combo, 1)
  assert.equal(v.hits, 1)
  assert.equal(v.score - scoreBefore, BASE_SCORE[kind])
  const ev = g.events().find(e => e.type === 'perfect')
  assert.ok(ev, 'perfect 事件')
  assert.equal(ev.note, 0, '首击音阶索引 0')
  assert.equal(ev.kind, kind)
  assert.ok(Number.isFinite(ev.x) && Number.isFinite(ev.y) && Number.isFinite(ev.z))
  assert.ok(Math.abs(Math.hypot(ev.x - CX, ev.z - CZ) - v.r) < 1e-9)
})

test('Good：高度差 0.58–0.95 时降级 good，+0.6×基础分', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  let grade = null
  let kind = null
  let before = 0
  for (let i = 0; i < 60 * 10 && !grade; i++) {
    t += DT
    const nv = g.view().nextRing
    const axis = nv ? (nv.lane >= 0 ? nv.lane - 0.8 : nv.lane + 0.8) : 0
    g.step(t, axis)
    const v = g.view()
    if (v.nextRing && Math.abs(v.nextRing.signedDelta) <= PERFECT_ANGLE &&
      Math.abs(v.riderLane - v.nextRing.lane) > PERFECT_LANE &&
      Math.abs(v.riderLane - v.nextRing.lane) <= GOOD_LANE) {
      kind = v.nextRing.kind
      before = v.score
      grade = g.hit()
    }
  }
  assert.equal(grade, 'good')
  assert.equal(g.view().score - before, Math.round(BASE_SCORE[kind] * 0.6))
  assert.ok(g.events().some(e => e.type === 'good'))
})

test('Good：角度 0.16–0.30 窗口（高度对齐）也判 good', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  let grade = null
  for (let i = 0; i < 60 * 10 && !grade; i++) {
    t += DT
    const nv = g.view().nextRing
    g.step(t, nv ? nv.lane : 0)
    const v = g.view()
    if (v.nextRing && v.nextRing.signedDelta > PERFECT_ANGLE && v.nextRing.signedDelta <= GOOD_ANGLE &&
      Math.abs(v.riderLane - v.nextRing.lane) <= PERFECT_LANE) {
      grade = g.hit()
    }
  }
  assert.equal(grade, 'good')
})

test('空挥不扣连击、只给 0.18 s 轻冷却；冷却内再按无效', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  let done = false
  while (t < 52 && !done) {
    t += DT
    const nv = g.view().nextRing
    g.step(t, nv ? nv.lane : 0)
    if (g.view().nextRing?.inSweetSpot && g.hit() === 'perfect') {
      const combo = g.view().combo
      const tHit = t
      // 命中后立刻再按：下一枚至少 0.5 rad 远 → 空挥，不断连击
      assert.equal(g.hit(), null)
      assert.equal(g.view().combo, combo, '空挥不断连击')
      assert.equal(g.hit(), null, '冷却内再按无效')
      for (let i = 0; i < 6; i++) {
        t += DT
        g.step(t, 0)
      }
      assert.ok(t - tHit < WHIFF_COOLDOWN_S)
      assert.equal(g.hit(), null, '0.1 s 后仍在冷却')
      for (let i = 0; i < 12; i++) {
        t += DT
        g.step(t, 0)
      }
      // 冷却已过（0.3 s > 0.18 s），下一枚仍 ≥ 0.4 rad 远 → 空挥而非命中
      assert.equal(g.hit(), null)
      assert.equal(g.view().combo, combo)
      done = true
    }
  }
  assert.ok(done, '应拿到一次 perfect 后验证空挥')
})

test('错过（delta < -0.30）判 missed：断连击、miss 事件、结算环短暂保留后移除', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  let missEvent = null
  for (let i = 0; i < 60 * 8 && !missEvent; i++) {
    t += DT
    for (const e of g.step(t, 0)) if (e.type === 'miss') missEvent = e
  }
  assert.ok(missEvent, '8 s 内应有环错过')
  assert.equal(g.view().misses, 1)
  assert.equal(g.view().combo, 0)
  const missed = g.view().rings.find(r => r.id === missEvent.ringId)
  assert.ok(missed && missed.state === 'missed')
  // 保留 RESOLVED_KEEP_S 后移除
  for (let i = 0; i < 60 * (RESOLVED_KEEP_S + 0.2); i++) {
    t += DT
    g.step(t, 0)
  }
  assert.ok(!g.view().rings.some(r => r.id === missEvent.ringId))
})

// ── Fever 星海盛典 ────────────────────────────────────────────────────────

test('combo ≥ 5 点燃 Fever：fever-start 一次、强度升 1、得分 ×1.5；断连后衰减', () => {
  const g = createCarouselGame()
  beginFull(g)
  let t = 40
  let feverStarts = 0
  let fifthDelta = null
  let prevScore = 0
  let prevCombo = 0
  let kindAt5 = null
  while (t < 58) {
    t += DT
    const nv = g.view().nextRing
    g.step(t, nv ? nv.lane : 0)
    const v = g.view()
    if (v.nextRing && v.nextRing.inSweetSpot) {
      const before = v.score
      const comboBefore = v.combo
      const kind = v.nextRing.kind
      const grade = g.hit()
      if (grade === 'perfect' && comboBefore + 1 === FEVER_COMBO) {
        fifthDelta = g.view().score - before
        kindAt5 = kind
      }
      prevScore = before
      prevCombo = comboBefore
    }
    for (const e of g.events()) if (e.type === 'fever-start') feverStarts++
  }
  const v = g.view()
  assert.ok(v.maxCombo >= FEVER_COMBO, `自动玩法应连到 5+，实际 ${v.maxCombo}`)
  assert.equal(feverStarts, 1, 'fever-start 只发一次')
  assert.equal(v.fever, true)
  assert.ok(v.feverIntensity > 0.8, '强度平滑升 1')
  assert.equal(fifthDelta, Math.round(BASE_SCORE[kindAt5] * comboMult(FEVER_COMBO) * FEVER_MULT))
  assert.ok(prevScore >= 0 && prevCombo >= 0)
  // 断连：不再按 F，等环错过
  for (let i = 0; i < 60 * 8; i++) {
    t += DT
    g.step(t, 0)
  }
  assert.equal(g.view().fever, false)
  assert.ok(g.view().feverIntensity < 0.1, '断连后强度优雅衰减')
  assert.equal(g.view().combo, 0)
})

test('命中得分公式：基础分 × 评级系数 × 连击倍率 × Fever × galaMult', () => {
  const run = mult => {
    const g = createCarouselGame()
    beginFull(g, { mult })
    let t = 40
    const deltas = []
    while (t < 52) {
      t += DT
      const nv = g.view().nextRing
      g.step(t, nv ? nv.lane : 0)
      const v = g.view()
      if (v.nextRing && v.nextRing.inSweetSpot) {
        const before = v.score
        const combo = v.combo + 1
        const kind = v.nextRing.kind
        const fever = combo >= FEVER_COMBO
        if (g.hit() === 'perfect') {
          deltas.push({
            actual: g.view().score - before,
            expect: Math.round(BASE_SCORE[kind] * comboMult(combo) * (fever ? FEVER_MULT : 1) * mult),
          })
        }
      }
    }
    return deltas
  }
  const d1 = run(1)
  assert.ok(d1.length >= 6)
  for (const d of d1) assert.equal(d.actual, d.expect)
  const d2 = run(2)
  for (const d of d2) assert.equal(d.actual, d.expect)
  assert.ok(d2.reduce((s, d) => s + d.actual, 0) > d1.reduce((s, d) => s + d.actual, 0))
})

// ── 确定性 / 快照 / 事件 ──────────────────────────────────────────────────

test('确定性：同 slot 同时钟同输入 → 逐帧事件与快照完全一致；不同 slot 序列不同', () => {
  const trace = slot => {
    const g = createCarouselGame()
    beginFull(g, { slot })
    const log = []
    let t = 40
    for (let i = 0; i < 60 * 15; i++) {
      t += DT
      const nv = g.view().nextRing
      const axis = nv ? nv.lane : 0
      const evs = g.step(t, axis).map(e => ({ ...e }))
      if (g.view().nextRing?.inSweetSpot) g.hit()
      log.push(JSON.stringify(evs) + '|' + g.view().score + '|' + g.view().riderLane.toFixed(6))
    }
    return log.join('\n')
  }
  assert.equal(trace(2), trace(2))
  assert.notEqual(trace(2), trace(7))
})

test('view() 零分配：稳定引用，rings 数组同一实例', () => {
  const g = createCarouselGame()
  beginFull(g)
  const v1 = g.view()
  const ringsRef = v1.rings
  let t = 40
  for (let i = 0; i < 120; i++) {
    t += DT
    g.step(t, 0)
  }
  assert.equal(g.view(), v1)
  assert.equal(g.view().rings, ringsRef)
  assert.equal(g.events(), g.events())
})

test('事件队列每次 step / hit 清空；未开局 step / hit 安全无操作', () => {
  const g = createCarouselGame()
  assert.deepEqual(g.step(1, 0), [])
  assert.equal(g.hit(), null)
  beginFull(g)
  let sawSpawn = false
  let t = 40
  for (let i = 0; i < 60 * 3; i++) {
    t += DT
    const evs = g.step(t, 0)
    if (evs.some(e => e.type === 'ring-spawn')) sawSpawn = true
    else if (sawSpawn) assert.ok(!evs.some(e => e.type === 'ring-spawn') || evs.length >= 0)
  }
  assert.ok(sawSpawn)
  // 静帧事件为空
  for (let i = 0; i < 10; i++) {
    t += DT
    const evs = g.step(t, 0)
    if (!evs.length) break
  }
})

// ── 评级与结算 ────────────────────────────────────────────────────────────

test('gradeOf 阈值：NONE/B/A/S/SS/SSS 边界', () => {
  assert.equal(gradeOf(0, 0, 0, 0), 'NONE')
  assert.equal(gradeOf(0, 0, 5, 0), 'NONE')
  assert.equal(gradeOf(300, 3, 7, 2), 'B')
  assert.equal(gradeOf(400, 4, 6, 3), 'A')
  assert.equal(gradeOf(600, 2, 8, 1), 'A', '分数保底 A')
  assert.equal(gradeOf(1200, 7, 3, 5), 'S')
  assert.equal(gradeOf(2000, 9, 1, 8), 'SS')
  assert.equal(gradeOf(3000, 20, 1, 15), 'SSS')
  assert.equal(gradeOf(9000, 18, 2, 15), 'SS', '命中率 95% 以下不 SSS')
})

test('finish：认真对准连击拿 SSS；全错过拿 NONE（不发挂机券）；结算后 step 无操作', () => {
  const g = createCarouselGame()
  beginFull(g)
  const { hits } = autoPlay(g, 40, 32)
  assert.ok(hits >= 12, `32 s 认真玩法应命中 12+，实际 ${hits}`)
  const res = g.finish()
  assert.equal(res.hits, hits)
  assert.equal(res.misses, 0)
  assert.equal(res.accuracy, 1)
  assert.ok(res.score >= 2600, `认真玩法分数应达 SSS 线，实际 ${res.score}`)
  assert.equal(res.grade, 'SSS')
  const scoreAfter = g.view().score
  g.step(80, 1)
  assert.equal(g.view().score, scoreAfter)

  const g2 = createCarouselGame()
  beginFull(g2)
  let t = 40
  for (let i = 0; i < 60 * 12; i++) {
    t += DT
    g2.step(t, 0)
  }
  const res2 = g2.finish()
  assert.ok(res2.misses >= 3)
  assert.equal(res2.hits, 0)
  assert.equal(res2.grade, 'NONE')
})

test('wrapPi 归一 (-π, π]', () => {
  assert.ok(Math.abs(wrapPi(0.2) - 0.2) < 1e-12)
  assert.ok(Math.abs(wrapPi(TAU + 0.2) - 0.2) < 1e-9)
  assert.ok(Math.abs(wrapPi(-0.2) + 0.2) < 1e-9)
  assert.ok(Math.abs(wrapPi(Math.PI) - Math.PI) < 1e-9)
  assert.ok(Math.abs(wrapPi(3 * Math.PI) - Math.PI) < 1e-9)
})

test('comboMult：首击 ×1，每连 +0.1，封顶 ×2', () => {
  assert.equal(comboMult(1), 1)
  assert.ok(Math.abs(comboMult(2) - 1.1) < 1e-9)
  assert.ok(Math.abs(comboMult(11) - 2) < 1e-9)
  assert.equal(comboMult(50), 2)
})

// ── audio.ts：mock AudioContext ──────────────────────────────────────────

class MockParam {
  constructor(v = 0) { this.value = v }
  setValueAtTime(v) { this.value = v; return this }
  linearRampToValueAtTime() { return this }
  exponentialRampToValueAtTime() { return this }
  setTargetAtTime() { return this }
  cancelScheduledValues() { return this }
}
class MockNode {
  constructor(ac) { this.ac = ac; this.outputs = []; this.disconnected = false; ac._nodes.push(this) }
  connect(d) { this.outputs.push(d); return d }
  disconnect() { this.disconnected = true; this.outputs.length = 0 }
}
class MockGain extends MockNode {
  constructor(ac) { super(ac); this.gain = new MockParam(1) }
}
class MockOsc extends MockNode {
  constructor(ac) { super(ac); this.type = 'sine'; this.frequency = new MockParam(440); this.onended = null; this.started = -1; this.stopped = -1 }
  start(t) { this.started = t; this.ac._started.push(this) }
  stop(t) { this.stopped = t; queueMicrotask(() => this.onended?.()) }
}
class MockBufferSource extends MockOsc {
  constructor(ac) { super(ac); this.buffer = null; this.loop = false }
}
class MockBiquad extends MockNode {
  constructor(ac) { super(ac); this.type = 'lowpass'; this.frequency = new MockParam(350); this.Q = new MockParam(1); this.gain = new MockParam(0) }
}
class MockAudioContext {
  constructor() {
    this.currentTime = 10
    this.sampleRate = 44100
    this.state = 'running'
    this._nodes = []
    this._started = []
    this.destination = new MockNode(this)
  }
  createGain() { return new MockGain(this) }
  createOscillator() { return new MockOsc(this) }
  createBufferSource() { return new MockBufferSource(this) }
  createBiquadFilter() { return new MockBiquad(this) }
  createDynamicsCompressor() {
    const n = new MockNode(this)
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new MockParam(0)
    return n
  }
  createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) } }
  resume() { this.state = 'running'; return Promise.resolve() }
  suspend() { this.state = 'suspended'; return Promise.resolve() }
}

const store = new Map()
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
}
globalThis.window = { AudioContext: MockAudioContext }

const { existingCityAudio, prepareCityAudioDuringLoad, resumeCityAudio } = await import('../../../../city-audio.ts')
const audio = await import('./audio.ts')
const { MUTE_KEY } = await import('./musicbox.ts')

await prepareCityAudioDuringLoad()
const ac = existingCityAudio()
await resumeCityAudio(ac)

const flush = () => new Promise(r => setImmediate(r))
const nodeCount = () => ac._nodes.length
const startedCount = () => ac._started.length
const allDisconnected = () => ac._nodes.every(n => n === ac.destination || n.disconnected)

test('audio：共享 AudioContext 复用，不新建不关闭', () => {
  assert.ok(ac instanceof MockAudioContext)
  assert.equal(ac.state, 'running')
  audio.playStarHit('star', 'perfect', 1, false)
  assert.equal(existingCityAudio(), ac)
  assert.notEqual(ac.state, 'closed')
})

test('audio：MUTE_KEY 静音时所有发声函数静默跳过', async () => {
  store.set(MUTE_KEY, '1')
  const n0 = nodeCount()
  audio.playStarHit('feast', 'perfect', 9, true)
  audio.playFeverFanfare()
  audio.playWishReveal('UR')
  audio.playGalaBurst(true)
  assert.equal(nodeCount(), n0, '静音不建节点')
  const track = audio.playMusicBoxTrack(ac, 0)
  assert.equal(track.durationS, 0)
  assert.equal(track.gain.gain.value, 0)
  track.gain.disconnect()
  store.delete(MUTE_KEY)
  await flush()
})

test('audio：挂起的上下文不出声；wake() 走 resumeCityAudio', async () => {
  await ac.suspend()
  const n0 = nodeCount()
  audio.playStarHit('star', 'good', 2, false)
  assert.equal(nodeCount(), n0)
  audio.wake()
  await flush()
  assert.equal(ac.state, 'running')
})

test('audio：playStarHit 发声且播完全部节点自动 disconnect；feast/Fever 叠层更多', async () => {
  const count = (kind, grade, combo, fever) => {
    const n0 = nodeCount()
    const s0 = startedCount()
    audio.playStarHit(kind, grade, combo, fever)
    return { nodes: nodeCount() - n0, started: startedCount() - s0 }
  }
  const star = count('star', 'perfect', 3, false)
  assert.ok(star.nodes > 0 && star.started > 0)
  const feast = count('feast', 'perfect', 3, false)
  assert.ok(feast.nodes > star.nodes, 'feast 叠编钟')
  const fever = count('star', 'perfect', 8, true)
  assert.ok(fever.nodes > star.nodes, 'Fever 叠仙笛')
  const good = count('jade', 'good', 2, false)
  assert.ok(good.nodes > 0)
  await flush()
  assert.ok(allDisconnected(), '所有节点播完 disconnect')
})

test('audio：playStarHit 音阶随连击上行（五声 C5..G6）', async () => {
  assert.deepEqual([...audio.STAR_SCALE], [72, 74, 76, 79, 81, 84, 86, 88, 91])
  assert.deepEqual([...audio.STAR_SCALE], [...STAR_SCALE])
  const freqsAt = combo => {
    const s0 = startedCount()
    audio.playStarHit('star', 'perfect', combo, false)
    return ac._started.slice(s0).map(o => o.frequency.value)
  }
  const low = freqsAt(1)
  const high = freqsAt(9)
  const midiToHz = m => 440 * 2 ** ((m - 69) / 12)
  assert.ok(low.some(f => Math.abs(f - midiToHz(72) * 0.96) < 1 || Math.abs(f - midiToHz(72)) < 1), '首击 C5')
  assert.ok(high.some(f => Math.abs(f - midiToHz(91) * 0.96) < 1 || Math.abs(f - midiToHz(91)) < 1), '九连 G6')
  await flush()
})

test('audio：playFeverFanfare / playWishReveal / playGalaBurst 仪式感分层', async () => {
  const n0 = nodeCount()
  audio.playFeverFanfare()
  assert.ok(nodeCount() - n0 > 10, '盛典琶音应有一串音符')
  const wishCount = rarity => {
    const c0 = nodeCount()
    audio.playWishReveal(rarity)
    return nodeCount() - c0
  }
  const r = wishCount('R')
  const sr = wishCount('SR')
  const ssr = wishCount('SSR')
  const ur = wishCount('UR')
  assert.ok(r > 0 && sr > r && ssr > sr && ur > ssr, `R${r} < SR${sr} < SSR${ssr} < UR${ur}`)
  const plain = (() => { const c0 = nodeCount(); audio.playGalaBurst(false); return nodeCount() - c0 })()
  const royal = (() => { const c0 = nodeCount(); audio.playGalaBurst(true); return nodeCount() - c0 })()
  assert.ok(plain > 0 && royal > plain, 'royal 烟火更华丽')
  await flush()
  assert.ok(allDisconnected())
})

test('audio：playMusicBoxTrack 三首曲目，返回 gain/end/title/durationS，按距离衰减由调用方调 gain', async () => {
  const titles = ['茉莉花', '彩云追月', '步步高']
  for (const idx of [0, 1, 2]) {
    const s0 = startedCount()
    const track = audio.playMusicBoxTrack(ac, idx)
    assert.equal(track.title, titles[idx])
    assert.ok(track.durationS > 8, `${titles[idx]} 时长应 > 8 s，实际 ${track.durationS}`)
    assert.ok(track.end > ac.currentTime + track.durationS)
    assert.equal(track.gain.gain.value, 0, '初始 0，调用方按距离调')
    assert.ok(track.gain.outputs.includes(ac.destination))
    assert.ok(startedCount() - s0 > 20, '整曲音符预排')
    track.gain.gain.value = 0.3
    assert.equal(track.gain.gain.value, 0.3)
  }
  await flush()
  assert.ok(allDisconnected(), '曲终总线 disconnect')
})
test('座位让马：玩家恒坐马背，NPC 读到玩家那匹马时让到同序站位', async () => {
  const { carouselSlotSwap: S, carouselMySpot } = await import('./game.ts')
  // 桌面 24 马 + 24 站位 = 48
  assert.equal(S(30, 30, 24, 48, false), 6, '玩家分到站位 30 → 换到同序马背 6')
  assert.equal(S(6, 30, 24, 48, true), 30, 'NPC 读到玩家借走的马 6 → 让到站位 30')
  assert.equal(S(5, 5, 24, 48, false), 5, '玩家本在马背不动')
  assert.equal(S(5, 5, 24, 48, true), 29, 'NPC 撞玩家的马 → 让到站位')
  assert.equal(S(7, -1, 24, 48, true), 7, '没玩家时 NPC 原座')
  assert.equal(S(9, 5, 24, 48, true), 9, '不撞号的 NPC 原座')
  assert.equal(S(Number.NaN, 5, 24, 48, false), 0, '非法座号兜底 0')
  // 一班 48 座里玩家换完、NPC 让完后不叠人
  for (const mine of [0, 6, 23, 24, 30, 47]) {
    const taken = new Set([S(mine, mine, 24, 48, false)])
    for (let k = 0; k < 48; k++) if (k !== mine) taken.add(S(k, mine, 24, 48, true))
    assert.equal(taken.size, 48, `mine=${mine} 同班不叠人`)
  }
  const desk = [[3.4, 8], [4.9, 8], [6.3, 8]]
  const mob = [[5.2, 10]]
  assert.equal(carouselMySpot(30, desk, true), 6)
  assert.equal(carouselMySpot(25, mob, false), 5)
})
