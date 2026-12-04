// IDOK-644 R1b-7 · 附加 pass 让预算（park/core/pass-yield.ts）：阴影收近、倒影分级收的逐级让位与回升滞回。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FLIP_MS,
  HOLD_MAX_MS,
  HOLD_MIN_MS,
  PROMOTE_CALM_MS,
  YIELD_MAX,
  createYieldState,
  mirrorLevelAt,
  promoteEstimate,
  shadowNearAt,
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

test('让位顺序：先阴影收近，再倒影去角色与地标（留桥影），最后只剩天际线层', () => {
  assert.equal(YIELD_MAX, 3)
  assert.deepEqual([0, 1, 2, 3].map(shadowNearAt), [false, true, true, true])
  assert.deepEqual([0, 1, 2, 3].map(mirrorLevelAt), [0, 0, 1, 2])
  const cap = yieldCap(BUDGET)
  assert.ok(cap.tris < BUDGET.tris && cap.tris > BUDGET.tris * 0.9)
  assert.ok(cap.calls < BUDGET.calls && cap.calls > BUDGET.calls * 0.9)
})

test('常规量级（主 205k + 倒影 31k + 阴影 25k）不触发让位', () => {
  const s = createYieldState()
  for (let t = 0; t < 10_000; t += 16) assert.equal(stepYield(s, frame(t, c(48, 205_000), c(14, 31_000), c(10, 25_000)), BUDGET), false)
  assert.equal(s.stage, 0)
})

test('临水大视角（主 229k + 倒影 50k + 阴影 27k）逐帧降级，主画面不动', () => {
  const s = createYieldState()
  const main = c(64, 229_000)
  assert.equal(stepYield(s, frame(0, main, c(14, 50_000), c(10, 27_000)), BUDGET), true)
  assert.equal(s.stage, 1)
  // 阴影收近后仍超线：倒影去角色与地标
  assert.equal(stepYield(s, frame(16, main, c(14, 50_000), c(7, 18_000)), BUDGET), true)
  assert.equal(s.stage, 2)
  // 仍超线：倒影只剩天际线层
  assert.equal(stepYield(s, frame(32, main, c(6, 32_000), c(7, 18_000)), BUDGET), true)
  assert.equal(s.stage, 3)
  for (let t = 48; t < 5000; t += 16) stepYield(s, frame(t, main, c(3, 19_000), c(7, 18_000)), BUDGET)
  assert.equal(s.stage, 3)
  assert.deepEqual(s.mirror, [c(14, 50_000), c(6, 32_000), c(3, 19_000)])
  assert.deepEqual(s.shadow, [c(10, 27_000), c(7, 18_000)])
})

test('桥景：去掉角色与地标后回到线内，停在 2 级，桥影保留', () => {
  const s = createYieldState()
  const main = c(55, 210_000)
  stepYield(s, frame(0, main, c(10, 45_000), c(10, 25_000)), BUDGET)
  stepYield(s, frame(16, main, c(10, 45_000), c(7, 18_000)), BUDGET)
  assert.equal(s.stage, 2)
  for (let t = 32; t < 8000; t += 16) stepYield(s, frame(t, main, c(5, 27_000), c(7, 18_000)), BUDGET)
  assert.equal(s.stage, 2)
  assert.equal(mirrorLevelAt(s.stage), 1)
})

test('DC 超线同样触发', () => {
  const s = createYieldState()
  assert.equal(stepYield(s, frame(0, c(80, 150_000), c(12, 20_000), c(8, 10_000)), BUDGET), true)
  assert.equal(s.stage, 1)
})

test('回升：估算用该档最近一次实测，冷静期 + hold 都满足才升；刚升就超线 hold 翻倍', () => {
  const s = createYieldState()
  const heavy = c(64, 229_000)
  stepYield(s, frame(0, heavy, c(14, 50_000), c(10, 27_000)), BUDGET)
  stepYield(s, frame(16, heavy, c(14, 50_000), c(7, 18_000)), BUDGET)
  stepYield(s, frame(32, heavy, c(6, 32_000), c(7, 18_000)), BUDGET)
  assert.equal(s.stage, 3)
  // 主画面变轻：3 → 2 的估算 = 主 + 2 级倒影实测 + 近阴影
  const light = c(40, 150_000)
  const lean = c(3, 19_000)
  const near = c(7, 18_000)
  assert.deepEqual(promoteEstimate(s, frame(100, light, lean, near)), c(40 + 6 + 7, 150_000 + 32_000 + 18_000))
  let t = 100
  for (; t < 100 + PROMOTE_CALM_MS - 20; t += 16) assert.equal(stepYield(s, frame(t, light, lean, near), BUDGET), false)
  for (; s.stage === 3 && t < 10_000; t += 16) stepYield(s, frame(t, light, lean, near), BUDGET)
  assert.equal(s.stage, 2)
  assert.ok(t >= HOLD_MIN_MS)
  // 刚升回 2 级，主画面又变重：立即降，hold 翻倍
  const up = t
  assert.equal(stepYield(s, frame(up + 16, heavy, c(6, 32_000), near), BUDGET), true)
  assert.equal(s.stage, 3)
  assert.ok(16 < FLIP_MS)
  assert.equal(s.hold, HOLD_MIN_MS * 2)
})

test('1 → 0 的估算换回全距阴影实测', () => {
  const s = createYieldState()
  stepYield(s, frame(0, c(60, 240_000), c(1, 0), c(10, 30_000), { shadowOn: true }), BUDGET)
  assert.equal(s.stage, 1)
  const x = frame(100, c(40, 150_000), c(0, 0), c(6, 14_000))
  assert.deepEqual(promoteEstimate(s, x), c(50, 180_000))
})

test('hold 封顶 HOLD_MAX_MS', () => {
  const s = createYieldState()
  s.stage = 1
  s.promoted = true
  s.hold = HOLD_MAX_MS
  s.changedAt = 0
  stepYield(s, frame(10, c(64, 229_000), c(14, 50_000), c(10, 27_000)), BUDGET)
  assert.equal(s.hold, HOLD_MAX_MS)
})

test('背对水面（倒影没画）时倒影估算为 0：照常回升', () => {
  const s = createYieldState()
  s.stage = 3
  s.changedAt = 0
  s.mirror = [c(14, 50_000), c(6, 32_000), c(3, 19_000)]
  const x = frame(5000, c(64, 229_000), c(0, 0), c(7, 18_000))
  assert.deepEqual(promoteEstimate(s, x), c(71, 247_000))
})

test('阴影关（入夜）时阴影估算为 0，不卡在收近档', () => {
  const s = createYieldState()
  s.stage = 1
  s.changedAt = 0
  s.shadow = [c(11, 30_000), c(7, 18_000)]
  const x = frame(5000, c(64, 220_000), c(15, 25_000), c(0, 0), { shadowOn: false })
  assert.deepEqual(promoteEstimate(s, x), c(79, 245_000))
  for (let t = 5000; t < 9000; t += 16) stepYield(s, { ...x, now: t }, BUDGET)
  assert.equal(s.stage, 0)
})

test('实测按档记：低档读数不会冒充全量；阴影不是本帧刷新的不记', () => {
  const s = createYieldState()
  stepYield(s, frame(0, c(40, 150_000), c(14, 48_000), c(11, 30_000)), BUDGET)
  assert.deepEqual(s.mirror[0], c(14, 48_000))
  assert.deepEqual(s.shadow[0], c(11, 30_000))
  s.stage = 3
  stepYield(s, frame(16, c(40, 150_000), c(3, 18_000), c(6, 14_000)), BUDGET)
  assert.deepEqual(s.mirror[0], c(14, 48_000))
  assert.deepEqual(s.mirror[2], c(3, 18_000))
  assert.deepEqual(s.shadow, [c(11, 30_000), c(6, 14_000)])
  s.stage = 0
  stepYield(s, frame(32, c(40, 150_000), c(14, 48_000), c(9, 20_000), { fresh: false }), BUDGET)
  assert.deepEqual(s.shadow[0], c(11, 30_000))
})
