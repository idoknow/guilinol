// 中国城旋转木马 / 疯狂秋千：ride-phase 与 china/spec 同源、停稳窗长度、装载窗放行、FLOW_BIG 映射、ESM 循环依赖冒烟。
import { CAROUSEL_CYCLE_S, SWING_CYCLE_S, carouselState, swingState } from '../lands/china/spec.ts'
import { CAROUSEL_CYCLE, SWING_CYCLE, rideHeightK, rideMoving } from './ride-phase.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { FLOW_BIG, bigAdmitDue, loadWindow, windowStartAt } from '../play/ride-flow.ts'

const TAU = Math.PI * 2
/** 中国城分段边界（周期内秒）：木马 CAROUSEL_SEGS，秋千 SWING_SEGS + lift 起落点。 */
const CAROUSEL_BOUNDS = [0, 12, 30, 74]
const SWING_BOUNDS = [0, 10, 14, 20, 28, 32, 50, 55, 57, 62, 68, 73, 74, 79, 88, 96, 98, 102]

/** 角度差取模到 (−π, π]。 */
function wrapPi(a) {
  let d = a % TAU
  if (d > Math.PI) d -= TAU
  if (d <= -Math.PI) d += TAU
  return d
}

/** [0, 2×cycle) 均匀抽 200 点 + 每个分段边界 ±0.05 s。 */
function sampleTimes(cycle, bounds) {
  const span = 2 * cycle
  const pts = []
  for (let i = 0; i < 200; i++) pts.push((i / 200) * span)
  for (let k = 0; k < 2; k++) {
    for (const b of bounds) {
      const t0 = k * cycle + b
      if (t0 - 0.05 >= 0) pts.push(t0 - 0.05)
      if (t0 + 0.05 < span) pts.push(t0 + 0.05)
    }
  }
  pts.push(span - 0.05)
  return pts
}

/** t 是否落在任一周期分段边界 ±eps 内（跨周期边界取最短距）。 */
function nearBoundary(t, cycle, bounds, eps = 0.02) {
  const tau = ((t % cycle) + cycle) % cycle
  for (const b of bounds) {
    const d = Math.abs(tau - b)
    if (Math.min(d, cycle - d) <= eps) return true
  }
  return false
}

test('同源：木马与秋千 rideMoving 同 china/spec，且数值角速度（及秋千升降）严格对齐停稳窗', () => {
  // 旋转木马：moving ⇔ speed > 0，非边界点 |dθ/dt| < 1e-9 ⇔ !rideMoving
  for (const t of sampleTimes(CAROUSEL_CYCLE_S, CAROUSEL_BOUNDS)) {
    const st = carouselState(t)
    const moving = rideMoving('carousel', t)
    assert.equal(moving, st.speed > 0, `carousel t=${t.toFixed(3)} rideMoving 与 speed>0 不一致`)
    if (nearBoundary(t, CAROUSEL_CYCLE_S, CAROUSEL_BOUNDS)) continue
    const da = wrapPi(carouselState(t + 0.01).angle - carouselState(t - 0.01).angle)
    const omega = Math.abs(da) / 0.02
    assert.equal(omega < 1e-9, !moving, `carousel t=${t.toFixed(3)} 数值角速度=${omega} 与 !rideMoving=${!moving} 不一致`)
  }

  // 疯狂秋千：moving ⇔ speed > 0 || lift > 0，非边界点 |dθ/dt| < 1e-9 && lift === 0 ⇔ !rideMoving
  for (const t of sampleTimes(SWING_CYCLE_S, SWING_BOUNDS)) {
    const st = swingState(t)
    const moving = rideMoving('swing', t)
    assert.equal(moving, st.speed > 0 || st.lift > 0, `swing t=${t.toFixed(3)} rideMoving 与 speed>0||lift>0 不一致`)
    if (nearBoundary(t, SWING_CYCLE_S, SWING_BOUNDS)) continue
    const da = wrapPi(swingState(t + 0.01).angle - swingState(t - 0.01).angle)
    const omega = Math.abs(da) / 0.02
    assert.equal(omega < 1e-9, st.speed === 0, `swing t=${t.toFixed(3)} 数值角速度=${omega} 与 speed=${st.speed} 不一致`)
    assert.equal(omega < 1e-9 && st.lift === 0, !moving, `swing t=${t.toFixed(3)} 数值角速度=${omega} lift=${st.lift} 与 !rideMoving=${!moving} 不一致`)
  }
})

test('停稳窗长度：扫 0.01 s，木马 ≥ 12 s，秋千 ≥ 12 s 且跨周期连续一段', () => {
  const scan = (id, cycle) => {
    const n = Math.round(cycle * 100)
    const stopped = Array.from({ length: n }, (_, i) => !rideMoving(id, i / 100))
    let count = 0
    let segments = 0
    for (let i = 0; i < n; i++) {
      if (!stopped[i]) continue
      count++
      if (!stopped[(i - 1 + n) % n]) segments++
    }
    return { seconds: count / 100, segments }
  }

  const carousel = scan('carousel', CAROUSEL_CYCLE_S)
  assert.ok(carousel.seconds >= 12, `carousel 停稳窗 ${carousel.seconds.toFixed(2)} s < 12 s`)

  // [102, 104) ∪ [0, 10] = 12 s，跨周期边界算连续一段；乘坐（运转）= 104 − 12 = 92 s（中途刹停悬停 lift 仍 1，算运转）
  const swing = scan('swing', SWING_CYCLE_S)
  assert.ok(swing.seconds >= 12, `swing 停稳窗 ${swing.seconds.toFixed(2)} s < 12 s`)
  assert.equal(swing.segments, 1, `swing 停稳窗应为连续一段，实测 ${swing.segments} 段`)
  // 乘坐（升冠起到降冠落）= 周期 − 停稳窗 = 92 s（12-10 老板：秋千在座 ≥ 90 s，四幕；其余设施仍 ≤ 40 s）
  assert.ok(Math.abs(SWING_CYCLE_S - swing.seconds - 92) <= 0.02, `swing 乘坐 ${(SWING_CYCLE_S - swing.seconds).toFixed(2)} s ≠ 92 s`)
  assert.equal(CAROUSEL_CYCLE_S, 90, '木马周期仍 90 s')
})

test('装载窗：木马与秋千按 ride-phase 时钟放行，到站停稳且 2 周期至少放 2 批', () => {
  const walkS = 6
  for (const [big, cycle] of [
    ['carousel', CAROUSEL_CYCLE_S],
    ['swing', SWING_CYCLE_S],
  ]) {
    const steps = Math.round(2 * cycle * 10)
    let lastKey = NaN
    let batches = 0
    for (let i = 0; i < steps; i++) {
      const t = i / 10
      const w = loadWindow(big, t)
      assert.equal(w.open, !rideMoving(big, t), `${big} t=${t.toFixed(1)} loadWindow.open 应等于 !rideMoving`)
      if (!bigAdmitDue(big, t, walkS)) continue
      const key = windowStartAt(big, t)
      if (key === lastKey) continue
      lastKey = key
      batches++
      // 到站时停稳（或停稳后等不到 0.3 s 即开窗）
      const arrive = t + walkS
      const ok = !rideMoving(big, arrive) || !rideMoving(big, arrive + 0.3)
      assert.ok(ok, `${big} t=${t.toFixed(1)} 放行，${arrive.toFixed(1)} 到站还在转`)
    }
    assert.ok(batches >= 2, `${big} 2 周期（${2 * cycle} s）只放了 ${batches} 批`)
  }
})

test('FLOW_BIG：木马与秋千已并入大设施装载窗映射', () => {
  assert.equal(FLOW_BIG.carousel, 'carousel')
  assert.equal(FLOW_BIG.swing, 'swing')
})

test('循环依赖冒烟（静态：先 spec 后 ride-phase）：导出函数与周期常量均可用', () => {
  assert.equal(typeof carouselState, 'function')
  assert.equal(typeof swingState, 'function')
  assert.equal(typeof rideMoving, 'function')
  assert.equal(typeof rideHeightK, 'function')
  assert.equal(CAROUSEL_CYCLE, CAROUSEL_CYCLE_S)
  assert.equal(SWING_CYCLE, SWING_CYCLE_S)
})

test('循环依赖冒烟（动态：先 ride-phase 后 spec）：反序导入均可拿到函数', async () => {
  const phase = await import('./ride-phase.ts')
  const spec = await import('../lands/china/spec.ts')
  assert.equal(typeof phase.rideMoving, 'function')
  assert.equal(typeof phase.rideHeightK, 'function')
  assert.equal(typeof spec.carouselState, 'function')
  assert.equal(typeof spec.swingState, 'function')
  assert.equal(phase.rideMoving('carousel', 0), false)
  assert.equal(phase.rideMoving('swing', 0), false)
})
