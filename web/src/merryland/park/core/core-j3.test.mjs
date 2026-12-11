/**
 * J3 纯逻辑单测（node --experimental-strip-types --test）：
 * 覆盖优先级计算、近圈 LRU 淘汰、互补 4×4 Bayer dither 阈值与 GLSL 注入、?verify 与预算汇总。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_TIER_BUDGET } from './types.ts'
import {
  BAYER_4X4,
  DEFAULT_FRAME_BUDGET_MS,
  NEAR_LRU_CAPACITY,
  NearLru,
  bayer4Threshold,
  compareJobPriority,
  computeJobPriority,
  detectVerifyMode,
  ditherDiscardNew,
  ditherDiscardOld,
  emptyBudgetCost,
  fadeAlpha,
  forwardCos,
  injectDitherFragment,
  isInFront,
  resolveFadeDuration,
  summarizeBudgetOver,
} from './streamer-logic.ts'

// ── 1. 作业优先级 ────────────────────────────────────────────────────────

test('优先级遵循 圈权重 × 1/距离 × 视线前方×2', () => {
  // yaw = 0 朝向 -z（北）
  const base = { camX: 0, camZ: 0, yaw: 0, center: [0, -20], dist: 20 }
  const pNear = computeJobPriority({ ...base, ring: 'near' })
  const pPrefetch = computeJobPriority({ ...base, ring: 'near', prefetch: true })
  const pMid = computeJobPriority({ ...base, ring: 'mid' })
  const pFar = computeJobPriority({ ...base, ring: 'far' })

  assert.ok(pNear > pPrefetch && pPrefetch > pMid && pMid > pFar)
  assert.equal(pNear / pMid, 2)
  assert.equal(pMid / pFar, 2)

  // 距离翻倍 → 优先级精确减半
  const pNear40 = computeJobPriority({ ...base, ring: 'near', dist: 40 })
  assert.ok(Math.abs(pNear - pNear40 * 2) < 1e-12)

  // 视线前方 vs 正后方：严格 ×2
  const pBack = computeJobPriority({ ...base, ring: 'near', center: [0, 20] })
  assert.ok(Math.abs(pNear - pBack * 2) < 1e-12)
})

test('相机朝向与 dist=0 边界安全且排序确定', () => {
  // yaw = PI/2 时前向为 (-sin(PI/2), -cos(PI/2)) = (-1, 0) 即西向
  assert.ok(forwardCos(0, 0, Math.PI / 2, -10, 0) > 0.999)
  assert.ok(forwardCos(0, 0, Math.PI / 2, 10, 0) < -0.999)
  assert.equal(isInFront(0, 0, Math.PI / 2, -10, 0), true)
  assert.equal(isInFront(0, 0, Math.PI / 2, 10, 0), false)
  // 与相机重合视为视线前方
  assert.equal(forwardCos(5, 5, 1.2, 5, 5), 1)

  // dist = 0 钳制为 1m，不产生 Infinity / NaN
  const p0 = computeJobPriority({ ring: 'near', dist: 0, center: [0, -1], camX: 0, camZ: 0, yaw: 0 })
  const p1 = computeJobPriority({ ring: 'near', dist: 1, center: [0, -1], camX: 0, camZ: 0, yaw: 0 })
  assert.equal(Number.isFinite(p0), true)
  assert.equal(p0, p1)

  // 排序稳定：高优先在前；平手按 key 升序，再按 near < mid < far
  const list = [
    { key: 'b', ring: 'far', priority: 1 },
    { key: 'a', ring: 'mid', priority: 1 },
    { key: 'a', ring: 'near', priority: 1 },
    { key: 'z', ring: 'far', priority: 2 },
  ]
  list.sort(compareJobPriority)
  assert.deepEqual(
    list.map(x => `${x.key}:${x.ring}`),
    ['z:far', 'a:near', 'a:mid', 'b:far'],
  )
})

// ── 2. 近圈件 LRU 淘汰 ──────────────────────────────────────────────────

test('LRU 容量常量与基本淘汰、touch 刷新顺序', () => {
  assert.equal(NEAR_LRU_CAPACITY.desktop, 8)
  assert.equal(NEAR_LRU_CAPACITY.mobile, 4)
  assert.equal(DEFAULT_FRAME_BUDGET_MS.desktop, 4)
  assert.equal(DEFAULT_FRAME_BUDGET_MS.mobile, 3)

  const lru = new NearLru(NEAR_LRU_CAPACITY.mobile)
  for (const k of ['c1', 'c2', 'c3', 'c4']) {
    assert.deepEqual(lru.put(k), [])
  }
  assert.deepEqual(lru.keys(), ['c1', 'c2', 'c3', 'c4'])

  // 刷新 c1 使其变为 MRU，下一个被淘汰的应是 c2
  lru.touch('c1')
  assert.deepEqual(lru.put('c5'), ['c2'])
  assert.deepEqual(lru.keys(), ['c3', 'c4', 'c1', 'c5'])
  assert.equal(lru.has('c2'), false)
  assert.equal(lru.size, 4)
})

test('LRU 淘汰跳过 pinned 活跃项并在解除 pin 后回收', () => {
  const lru = new NearLru(3)
  lru.put('a')
  lru.put('b')
  lru.put('c')

  // a 最旧但正处于近圈（pinned），插入 d 应跳过 a 淘汰 b
  const pinned = new Set(['a', 'd'])
  assert.deepEqual(lru.put('d', pinned), ['b'])
  assert.deepEqual(lru.keys(), ['a', 'c', 'd'])

  // 若全部 pinned 超容，暂不误删在场件
  const allPinned = new Set(['a', 'c', 'd', 'e'])
  assert.deepEqual(lru.put('e', allPinned), [])
  assert.equal(lru.size, 4)

  // a 离开近圈解除 pin 后，evict 立刻回收到容量 3
  allPinned.delete('a')
  assert.deepEqual(lru.evict(allPinned), ['a'])
  assert.equal(lru.size, 3)
  assert.equal(lru.has('a'), false)
})

// ── 3. 互补 4×4 Bayer Dither ─────────────────────────────────────────────

test('4×4 Bayer 矩阵完备、周期平铺且阈值严格在 (0, 1)', () => {
  assert.equal(BAYER_4X4.length, 16)
  assert.deepEqual([...BAYER_4X4].sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i))

  const seen = new Set()
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const t = bayer4Threshold(x, y)
      assert.ok(t > 0 && t < 1)
      seen.add(t)
      // 4×4 周期性（含负坐标）
      assert.equal(bayer4Threshold(x + 4, y + 8), t)
      assert.equal(bayer4Threshold(x - 4, y - 12), t)
    }
  }
  assert.equal(seen.size, 16)
})

test('旧件 (> a) 与新件 (<= a) 丢弃判据严格互补、端点零残留且单调过渡', () => {
  const alphas = [
    0, 0.5 / 16, 1 / 16, 4.5 / 16, 0.25, 0.5, 8.5 / 16, 0.75, 15.5 / 16, 1,
  ]

  for (const a of alphas) {
    let oldKept = 0
    let newKept = 0
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const dropOld = ditherDiscardOld(x, y, a)
        const dropNew = ditherDiscardNew(x, y, a)
        // 每像素严格互斥且完备：绝不同时丢弃、也绝不同时绘制
        assert.notEqual(dropOld, dropNew, `pixel (${x},${y}) at a=${a} must be complementary`)
        if (!dropOld) oldKept++
        if (!dropNew) newKept++
      }
    }
    assert.equal(oldKept + newKept, 16)
  }

  // progress = 0 (a = 1)：100% 旧件，0% 新件
  const aStart = fadeAlpha(0)
  assert.equal(aStart, 1)
  // progress = 1 (a = 0)：0% 旧件，100% 新件
  const aEnd = fadeAlpha(1)
  assert.equal(aEnd, 0)

  let prevNewKept = -1
  let prevOldKept = 17
  for (let step = 0; step <= 16; step++) {
    const a = fadeAlpha(step / 16)
    let oldKept = 0
    let newKept = 0
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        if (!ditherDiscardOld(x, y, a)) oldKept++
        if (!ditherDiscardNew(x, y, a)) newKept++
      }
    }
    assert.ok(newKept >= prevNewKept)
    assert.ok(oldKept <= prevOldKept)
    if (step === 0) {
      assert.equal(oldKept, 16)
      assert.equal(newKept, 0)
    } else if (step === 8) {
      assert.equal(oldKept, 8)
      assert.equal(newKept, 8)
    } else if (step === 16) {
      assert.equal(oldKept, 0)
      assert.equal(newKept, 16)
    }
    prevNewKept = newKept
    prevOldKept = oldKept
  }
})

test('?verify 解析、fadeS 归零、GLSL 注入幂等与预算超额汇总', () => {
  assert.equal(detectVerifyMode('?verify'), true)
  assert.equal(detectVerifyMode('?shot=2&verify=1'), true)
  assert.equal(detectVerifyMode('?verify=0'), false)
  assert.equal(detectVerifyMode('?verify=false'), false)
  assert.equal(detectVerifyMode('?shot=2'), false)
  assert.equal(resolveFadeDuration(0.35, true), 0)
  assert.equal(resolveFadeDuration(0.35, false), 0.35)

  const sampleFrag = `#version 300 es\nprecision highp float;\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}`
  const injected = injectDitherFragment(sampleFrag)
  assert.ok(injected.indexOf('#version 300 es') === 0)
  assert.ok(injected.indexOf('uniform float uDitherAlpha;') < injected.indexOf('void main()'))
  assert.ok(injected.indexOf('mldThr > uDitherAlpha') > injected.indexOf('void main()'))
  assert.equal(injectDitherFragment(injected), injected)
  // 卡通材质近镜头让镜自带 mldBayer4：淡入仍要注入，且不与之重名
  const clearFrag = `#version 300 es\nfloat mldBayer4( vec2 a ) { return 0.5; }\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}`
  const clearInjected = injectDitherFragment(clearFrag)
  assert.ok(clearInjected.includes('uniform float uDitherAlpha;'))
  assert.equal(clearInjected.match(/float mldBayer4\(/g)?.length ?? 0, 1)
  assert.equal(injectDitherFragment(clearInjected), clearInjected)

  const cost = emptyBudgetCost()
  cost.near = { drawCalls: 99, triangles: 1000 }
  cost.mid = { drawCalls: 1, triangles: 999_999 }
  assert.deepEqual(summarizeBudgetOver(cost, MLD_TIER_BUDGET.desktop), ['mid', 'near'])
})
