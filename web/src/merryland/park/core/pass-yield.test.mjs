// IDOK-644 R1b-7 · 附加 pass 让预算（park/core/pass-yield.ts）：阴影收近、倒影分级收的逐级让位与回升滞回。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ENTRY_SEED_MIRROR,
  ENTRY_SEED_SHADOW,
  FLIP_MS,
  HOLD_MAX_MS,
  HOLD_MIN_MS,
  PROMOTE_CALM_MS,
  PEAK_RESTORE_TRIS,
  YIELD_MAX,
  YIELD_SPLIT,
  createEntryYieldState,
  createYieldState,
  mirrorLevelAt,
  peakAt,
  promoteEstimate,
  shadowNearAt,
  splitAt,
  stepYield,
  yieldCap,
  yieldFrame,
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
  assert.equal(YIELD_MAX, 5)
  assert.equal(YIELD_SPLIT, 5)
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(shadowNearAt), [false, true, true, true, true, true])
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(mirrorLevelAt), [0, 0, 1, 2, 2, 2])
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(peakAt), [false, false, false, false, true, true])
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(splitAt), [false, false, false, false, false, true])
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

test('R4 收尾：3 级仍超线进第 4 级（主画面峰值项）；4 → 3 回升估算加回 PEAK_RESTORE_TRIS，不来回跳', () => {
  const s = createYieldState()
  // 中国城民俗广场类机位：主 265k，倒影天际线 5k，近阴影 26k → 3 级仍 296k
  const heavy = c(60, 265_000)
  const lean = c(3, 5_000)
  const near = c(6, 26_000)
  for (let t = 0; t < 48; t += 16) stepYield(s, frame(t, heavy, lean, near), BUDGET)
  assert.equal(s.stage, 3)
  assert.equal(stepYield(s, frame(48, heavy, lean, near), BUDGET), true)
  assert.equal(s.stage, 4)
  assert.equal(mirrorLevelAt(s.stage), 2)
  // 收了峰值项后主画面 236k（4 级最坏帧 267k，线内）：3 级估算 = 236k + 5k + 26k + PEAK_RESTORE_TRIS > 红线 × 0.9，不回升
  const capped = c(53, 236_000)
  assert.deepEqual(promoteEstimate(s, frame(100, capped, lean, near)), c(53 + 3 + 6, 236_000 + 5_000 + 26_000 + PEAK_RESTORE_TRIS))
  for (let t = 64; t < 20_000; t += 16) assert.equal(stepYield(s, frame(t, capped, lean, near), BUDGET), false)
  assert.equal(s.stage, 4)
  // 走到轻场景：估算回到线内，照常回升到 3 级
  const light = c(40, 150_000)
  let t = 20_000
  for (; s.stage === 4 && t < 30_000; t += 16) stepYield(s, frame(t, light, lean, near), BUDGET)
  assert.equal(s.stage, 3)
})

test('fix3 进园起步：直接在最高级，hold 从进园起算；未测档位按种子值估算，宁高勿低，轻场景照常逐级放开', () => {
  const s = createEntryYieldState(1000)
  assert.equal(s.stage, YIELD_MAX)
  assert.equal(peakAt(s.stage), true)
  assert.equal(s.changedAt, 1000)
  assert.equal(s.promoted, false)
  // 种子不低于湖岸扫描各档实测上沿（倒影全量 45k / 留桥 28k / 天际线 21k，阴影全距 25k / 收近 20k）
  assert.ok(ENTRY_SEED_MIRROR[0].tris >= 45_000 && ENTRY_SEED_MIRROR[1].tris >= 28_000 && ENTRY_SEED_MIRROR[2].tris >= 21_000)
  assert.ok(ENTRY_SEED_SHADOW[0].tris >= 25_000 && ENTRY_SEED_SHADOW[1].tris >= 20_000)
  // 正门落点（峰值档实测：主 215k + 倒影天际线 15k + 近阴影 12k）：5 → 4 估算 242k 在回升线内，放到 4 级；
  // 4 → 3 估算加 PEAK_RESTORE_TRIS，超回升线，停在 4 级
  const gateMain = c(52, 215_000)
  const lean = c(3, 15_000)
  const near = c(6, 12_000)
  for (let t = 1000; t < 12_000; t += 16) stepYield(s, frame(t, gateMain, lean, near), BUDGET)
  assert.equal(s.stage, 4)
  // 轻场景：逐级放开；3 → 2 时倒影 1 档还没测过，估算用种子值（不是当前的天际线读数）
  const light = c(30, 120_000)
  let t = 12_000
  for (; s.stage >= 4 && t < 30_000; t += 16) stepYield(s, frame(t, light, lean, near), BUDGET)
  assert.equal(s.stage, 3)
  const est = promoteEstimate(s, frame(t, light, lean, near))
  assert.deepEqual(est, c(30 + ENTRY_SEED_MIRROR[1].calls + 6, 120_000 + ENTRY_SEED_MIRROR[1].tris + 12_000))
  for (; s.stage > 0 && t < 60_000; t += 16) stepYield(s, frame(t, light, s.stage >= 3 ? lean : c(8, 30_000), near), BUDGET)
  assert.equal(s.stage, 0)
  // 进园第一帧之前没有实测：0 级起步的旧做法要连超两帧才降到线内，起步状态第一帧就在 4 级
  assert.equal(createYieldState().stage, 0)
})

test('fix3 第 5 级错帧：4 级仍超线时阴影刷新帧不重画倒影，最坏帧 = 主 + max(倒影, 阴影)；5 → 4 估算加回收起的设施细节件', () => {
  const s = createYieldState()
  s.stage = 4
  s.changedAt = 0
  // 湖岸北岸朝湖（4 级实测）：主 255k + 倒影天际线 18k + 近阴影 16k = 289k
  const main = c(60, 255_000)
  const lean = c(3, 18_000)
  const near = c(8, 16_000)
  assert.equal(stepYield(s, frame(5000, main, lean, near), BUDGET), true)
  assert.equal(s.stage, 5)
  // 5 级：远处设施细节件收起 9k，主画面 246k；阴影刷新帧没画倒影 → 估算沿用该档最近一次倒影实测
  const main5 = c(59, 246_000)
  const held = c(1, 9_000)
  const shadowFrame = { ...frame(5016, main5, c(0, 0), near), mirrorHeld: true, held }
  assert.deepEqual(yieldFrame(shadowFrame, s), c(59 + 8, 246_000 + 18_000))
  assert.deepEqual(yieldFrame({ ...frame(5032, main5, lean, near, { fresh: false }), held }, s), c(59 + 8, 246_000 + 18_000))
  // 回升到 4 级的估算 = 三者相加 + 收起的细节件 = 289k，超回升线，停在 5 级
  assert.deepEqual(promoteEstimate(s, shadowFrame), c(59 + 3 + 8 + 1, 246_000 + 18_000 + 16_000 + 9_000))
  for (let t = 5032; t < 30_000; t += 16) {
    const fresh = t % 1504 < 16
    assert.equal(stepYield(s, { ...frame(t, main5, fresh ? c(0, 0) : lean, near, { fresh }), mirrorHeld: fresh, held }, BUDGET), false)
  }
  assert.equal(s.stage, 5)
  // 没有沿用（倒影本来就没画）时不凭空加倒影
  assert.deepEqual(yieldFrame(frame(30_000, main5, c(0, 0), near), s), c(59 + 8, 246_000 + 16_000))
  // 4 级没有错帧：口径不变
  const s4 = createYieldState()
  s4.stage = 4
  assert.deepEqual(yieldFrame(frame(0, main, lean, near), s4), c(60 + 3 + 8, 255_000 + 18_000 + 16_000))
})
