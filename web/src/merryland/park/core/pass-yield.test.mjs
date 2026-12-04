// IDOK-644 R1b-7 · 附加 pass 让预算（park/core/pass-yield.ts）：阴影收近、倒影只画天际线层的逐级让位与回升滞回。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FLIP_MS,
  HOLD_MAX_MS,
  HOLD_MIN_MS,
  PROMOTE_CALM_MS,
  YIELD_MAX,
  YIELD_MIRROR_LEAN,
  YIELD_SHADOW_NEAR,
  createYieldState,
  promoteEstimate,
  stepYield,
  yieldCap,
} from './pass-yield.ts'

const BUDGET = { calls: 95, tris: 280_000 }
const c = (calls, tris) => ({ calls, tris })

/** 一帧采样：主画面 / 倒影 / 阴影；倒影 0 = 门控没画。 */
const frame = (now, main, mirror, shadow, o = {}) => ({
  now,
  main,
  mirror,
  mirrorDrawn: mirror.calls > 0,
  shadow,
  shadowOn: o.shadowOn ?? shadow.calls > 0,
  shadowFresh: o.fresh ?? true,
})

test('让位顺序：先阴影收近，再倒影只画天际线层', () => {
  assert.equal(YIELD_SHADOW_NEAR, 1)
  assert.equal(YIELD_MIRROR_LEAN, 2)
  assert.equal(YIELD_MAX, 2)
  const cap = yieldCap(BUDGET)
  assert.ok(cap.tris < BUDGET.tris && cap.tris > BUDGET.tris * 0.9)
  assert.ok(cap.calls < BUDGET.calls && cap.calls > BUDGET.calls * 0.9)
})

test('验收集量级（≤ 261k、≤ 72 DC）不触发让位', () => {
  const s = createYieldState()
  for (let t = 0; t < 10_000; t += 16) assert.equal(stepYield(s, frame(t, c(48, 205_000), c(14, 31_000), c(10, 25_000)), BUDGET), false)
  assert.equal(s.stage, 0)
})

test('临水大视角（主 229k + 倒影 51k + 阴影 30k）逐帧降到倒影天际线层，主画面不动', () => {
  const s = createYieldState()
  const main = c(64, 229_000)
  assert.equal(stepYield(s, frame(0, main, c(15, 51_000), c(11, 30_000)), BUDGET), true)
  assert.equal(s.stage, 1)
  // 阴影收近后仍超线：再降一级
  assert.equal(stepYield(s, frame(16, main, c(15, 51_000), c(6, 14_000)), BUDGET), true)
  assert.equal(s.stage, 2)
  // 倒影只画天际线层后回到线内，且不再往下降
  for (let t = 32; t < 5000; t += 16) stepYield(s, frame(t, main, c(5, 18_000), c(6, 14_000)), BUDGET)
  assert.equal(s.stage, 2)
})

test('DC 超线同样触发', () => {
  const s = createYieldState()
  assert.equal(stepYield(s, frame(0, c(80, 150_000), c(12, 20_000), c(8, 10_000)), BUDGET), true)
  assert.equal(s.stage, 1)
})

test('回升：估算用最近一次全量实测，冷静期 + hold 都满足才升；刚升就超线 hold 翻倍', () => {
  const s = createYieldState()
  const heavy = c(64, 229_000)
  stepYield(s, frame(0, heavy, c(15, 51_000), c(11, 30_000)), BUDGET)
  stepYield(s, frame(16, heavy, c(15, 51_000), c(6, 14_000)), BUDGET)
  assert.equal(s.stage, 2)
  assert.deepEqual(s.mirrorFull, c(15, 51_000))
  assert.deepEqual(s.shadowFull, c(11, 30_000))
  // 主画面变轻：估算（主 + 全量倒影 + 近阴影）在线 × 0.9 内
  const light = c(40, 150_000)
  const x = frame(100, light, c(5, 18_000), c(6, 14_000))
  assert.deepEqual(promoteEstimate(s, x), c(40 + 15 + 6, 150_000 + 51_000 + 14_000))
  let t = 100
  for (; t < 100 + PROMOTE_CALM_MS - 20; t += 16) assert.equal(stepYield(s, frame(t, light, c(5, 18_000), c(6, 14_000)), BUDGET), false)
  for (; s.stage === 2 && t < 10_000; t += 16) stepYield(s, frame(t, light, c(5, 18_000), c(6, 14_000)), BUDGET)
  assert.equal(s.stage, 1)
  assert.ok(t >= HOLD_MIN_MS)
  // 刚升回全量倒影，主画面又变重：立即降，hold 翻倍
  const up = t
  assert.equal(stepYield(s, frame(up + 16, heavy, c(15, 51_000), c(6, 14_000)), BUDGET), true)
  assert.equal(s.stage, 2)
  assert.ok(up + 16 - up < FLIP_MS)
  assert.equal(s.hold, HOLD_MIN_MS * 2)
})

test('hold 封顶 HOLD_MAX_MS', () => {
  const s = createYieldState()
  s.stage = 1
  s.promoted = true
  s.hold = HOLD_MAX_MS
  s.changedAt = 0
  stepYield(s, frame(10, c(64, 229_000), c(15, 51_000), c(11, 30_000)), BUDGET)
  assert.equal(s.hold, HOLD_MAX_MS)
})

test('背对水面（倒影没画）时倒影估算为 0：照常回升', () => {
  const s = createYieldState()
  s.stage = 2
  s.changedAt = 0
  s.mirrorFull = c(15, 51_000)
  const x = frame(5000, c(64, 229_000), c(0, 0), c(6, 14_000))
  assert.deepEqual(promoteEstimate(s, x), c(70, 243_000))
})

test('阴影关（入夜）时阴影估算为 0，不卡在收近档', () => {
  const s = createYieldState()
  s.stage = 1
  s.changedAt = 0
  s.shadowFull = c(11, 30_000)
  const x = frame(5000, c(64, 220_000), c(15, 25_000), c(0, 0), { shadowOn: false })
  assert.deepEqual(promoteEstimate(s, x), c(79, 245_000))
  for (let t = 5000; t < 9000; t += 16) stepYield(s, { ...x, now: t }, BUDGET)
  assert.equal(s.stage, 0)
})

test('全量实测只在全量档更新：收近 / 天际线层的读数不会冒充全量', () => {
  const s = createYieldState()
  stepYield(s, frame(0, c(40, 150_000), c(14, 48_000), c(11, 30_000)), BUDGET)
  assert.deepEqual(s.mirrorFull, c(14, 48_000))
  assert.deepEqual(s.shadowFull, c(11, 30_000))
  s.stage = 2
  stepYield(s, frame(16, c(40, 150_000), c(5, 18_000), c(6, 14_000)), BUDGET)
  assert.deepEqual(s.mirrorFull, c(14, 48_000))
  assert.deepEqual(s.shadowFull, c(11, 30_000))
  // 阴影不是本帧刷新的（沿用上次读数）：不更新全距实测
  s.stage = 0
  stepYield(s, frame(32, c(40, 150_000), c(14, 48_000), c(9, 20_000), { fresh: false }), BUDGET)
  assert.deepEqual(s.shadowFull, c(11, 30_000))
})
