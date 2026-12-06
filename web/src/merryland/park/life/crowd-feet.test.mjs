// IDOK-644 V2 人群脚高（crowd-feet.ts）：台阶 / 陡坡上 NPC 脚高逐帧跟地（逐帧脚高差 ≤ 0.12 m），平地每 0.3 m 一取（含半距前探每步 ≤ 5 次）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { floorAt, walkable } from '../../collision.ts'
import { RELIEF_STAIRS } from '../relief.ts'
import { FOOT_FLAT_M, FOOT_JUMP_M, footFloor, makeFootState } from './crowd-feet.ts'

const MAX_STEP_DY = 0.12
const MAX_OFF = 0.06
const SPIKE_CAP = 0.2
/**
 * 已知地形毛刺（不是采样器的错，地面自己一帧就跳 > 0.12 m）：地形小遗留单修掉后删条目；
 * 地面自身不再跳时这个上限自动退回 0.12，留着也不放水。
 * 离地不进白名单（一律 ≤ MAX_OFF）：离地纯属采样器自己的误差（每帧取 floorAt 的理想采样器离地恒为 0），白名单兜它就等于兜采样器的错。
 * - china-west-postern lat 0：台阶西 3 m 园路上一道 ~0.19 m 高、~0.2 m 宽的尖棱（x≈120.0–120.2，z 191.7，71d1b98f 台边加密后出现）；
 *   其中 0.77 m/s 60 fps 那例地面每帧只跳 0.074 m，现在按严格 0.12 判。
 * - dream-grand lat 0.5：台顶东侧折角，5 m/s 30 fps 地面一帧差 0.131 m。
 */
const KNOWN_TERRAIN_SPIKES = new Set(['china-west-postern lat 0', 'dream-grand lat 0.5'])

/** 旧版 crowd.ts 同式：|dx| + |dz| > 0.3 才重取。 */
function oldFloor() {
  let fx = Infinity
  let fz = Infinity
  let fy = 0
  return (x, z, floor) => {
    if (Math.abs(x - fx) + Math.abs(z - fz) > 0.3) {
      fy = floor(x, z)
      fx = x
      fz = z
    }
    return fy
  }
}

/** 从 from 直线走到 to（v m/s，dt 一帧），逐帧记脚高差、脚底离地。 */
function walk(from, to, v, dt, pick) {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1])
  const n = Math.ceil(len / (v * dt))
  let prev = null
  let maxStep = 0
  let maxOff = 0
  for (let k = 0; k <= n; k++) {
    const t = Math.min(1, k / n)
    const x = from[0] + (to[0] - from[0]) * t
    const z = from[1] + (to[1] - from[1]) * t
    const y = pick(x, z, floorAt)
    if (prev !== null) maxStep = Math.max(maxStep, Math.abs(y - prev))
    maxOff = Math.max(maxOff, Math.abs(y - floorAt(x, z)))
    prev = y
  }
  return { maxStep, maxOff }
}

test('人群脚高：每条台阶 / 坡道 × 横偏 × 上下 × 步速 × 帧率，逐帧脚高差 ≤ 0.12 m、脚底贴地；旧版 0.3 m 一取会超', () => {
  let cases = 0
  let oldWorst = 0
  for (const s of RELIEF_STAIRS) {
    const ux = s.b[0] - s.a[0]
    const uz = s.b[1] - s.a[1]
    const len = Math.hypot(ux, uz)
    const dx = ux / len
    const dz = uz / len
    for (const lat of [-0.5, 0, 0.5]) {
      const lx = -dz * lat * s.half
      const lz = dx * lat * s.half
      // 台阶两头外 3 m 起走：先在平地按 0.3 m 取几步，再进台阶（测进台阶第一步）
      const lo = [s.a[0] - dx * 3 + lx, s.a[1] - dz * 3 + lz]
      const hi = [s.b[0] + dx * 3 + lx, s.b[1] + dz * 3 + lz]
      if (!walkable(lo[0], lo[1]) || !walkable(hi[0], hi[1])) continue
      for (const [from, to] of [[lo, hi], [hi, lo]]) {
        for (const v of [0.77, 1.65, 5]) {
          for (const dt of [1 / 60, 1 / 30]) {
            const st = makeFootState(1)
            const r = walk(from, to, v, dt, (x, z, f) => footFloor(st, 0, x, z, f))
            const tag = `${s.id} lat ${lat} ${from === lo ? '上' : '下'} ${v} m/s ${Math.round(1 / dt)} fps`
            const spike = KNOWN_TERRAIN_SPIKES.has(`${s.id} lat ${lat}`)
            const raw = spike ? walk(from, to, v, dt, (x, z, f) => f(x, z)) : null
            const stepCap = raw ? Math.min(SPIKE_CAP, Math.max(MAX_STEP_DY, raw.maxStep + 0.02)) : MAX_STEP_DY
            assert.ok(r.maxStep <= stepCap, `${tag} 逐帧脚高差 ${r.maxStep.toFixed(3)} m`)
            assert.ok(r.maxOff <= MAX_OFF, `${tag} 脚底离地 ${r.maxOff.toFixed(3)} m`)
            const o = walk(from, to, v, dt, oldFloor())
            oldWorst = Math.max(oldWorst, o.maxStep)
            cases++
          }
        }
      }
    }
  }
  assert.ok(cases >= 120, `台阶路太少 ${cases}`)
  assert.ok(oldWorst > MAX_STEP_DY, `旧版最坏逐帧脚高差 ${oldWorst.toFixed(3)}，这条单测守不住回退`)
})

test('人群脚高：平地仍按 0.3 m 一取（每步 ≤ 5 次 floorAt：重取 + 半距前、前、左、右前探）；站着不动不取', () => {
  let calls = 0
  const flat = () => {
    calls++
    return 1.5
  }
  const st = makeFootState(1)
  const dt = 1 / 60
  const v = 1.4
  let x = 0
  for (let k = 0; k < 600; k++) {
    x += v * dt
    assert.equal(footFloor(st, 0, x, 0, flat), 1.5)
  }
  const steps = x / FOOT_FLAT_M
  // 首次取后先密取一步定坡度，之后平地每 0.3 m ≤ 5 次（重取 + 半距前、前、左、右前探）
  assert.ok(calls <= 5 * steps + 8, `平地 ${x.toFixed(1)} m 取了 ${calls} 次`)
  const before = calls
  for (let k = 0; k < 120; k++) footFloor(st, 0, x, 0, flat)
  assert.equal(calls, before, '原地不动不该再取')
})

test('人群脚高：合成 1:2 台阶，平地 → 台阶 → 平地，进台阶第一步不跳、踏步上逐帧跟地、出台阶回到 0.3 m 一取', () => {
  // x < 10 平地 0；10–16 坡度 0.5；> 16 平台 3
  const g = x => (x < 10 ? 0 : x > 16 ? 3 : (x - 10) * 0.5)
  let calls = 0
  const floor = x => {
    calls++
    return g(x)
  }
  const st = makeFootState(1)
  const dt = 1 / 60
  let prev = null
  let maxStep = 0
  let stairCalls = 0
  let topCalls = 0
  for (let x = 0; x <= 26; x += 1.3 * dt) {
    const c0 = calls
    const y = footFloor(st, 0, x, 0, floor)
    if (prev !== null) maxStep = Math.max(maxStep, Math.abs(y - prev))
    if (x > 10.5 && x < 15.5) stairCalls += calls - c0
    if (x > 19 && x < 26) topCalls += calls - c0
    prev = y
  }
  assert.ok(maxStep <= 0.05, `逐帧脚高差 ${maxStep.toFixed(3)}`)
  assert.ok(stairCalls >= 5 / 0.03, `台阶上取得太稀 ${stairCalls}`)
  // 平地每 0.3 m 至多 5 次（重取 + 半距前、前、左、右前探）；逐帧密取要 7 / (1.3 / 60) ≈ 323 次
  assert.ok(topCalls <= 5 * (7 / FOOT_FLAT_M) + 6, `出台阶后没回到稀取 ${topCalls}`)
})

/** 合成 1:2 台阶（沿 +z 上，x 方向无限宽）：z < 10 平地 0，10–16 坡度 0.5，> 16 平台 3。 */
const stairZ = (x, z) => (z < 10 ? 0 : z > 16 ? 3 : (z - 10) * 0.5)

/** 沿折线走（v m/s、dt 一帧），从第 skip 帧起记逐帧脚高差与脚底离地。 */
function walkPath(pts, v, dt, pick, floor, skip = 1) {
  let prev = null
  let maxStep = 0
  let maxOff = 0
  let k = 0
  for (let p = 1; p < pts.length; p++) {
    const [ax, az] = pts[p - 1]
    const [bx, bz] = pts[p]
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (v * dt)))
    for (let j = p === 1 ? 0 : 1; j <= n; j++, k++) {
      const x = ax + ((bx - ax) * j) / n
      const z = az + ((bz - az) * j) / n
      const y = pick(x, z, floor)
      if (prev !== null && k >= skip) maxStep = Math.max(maxStep, Math.abs(y - prev))
      if (k >= skip) maxOff = Math.max(maxOff, Math.abs(y - floor(x, z)))
      prev = y
    }
  }
  return { maxStep, maxOff }
}

test('人群脚高：沿台阶口横走、路口 90° 拐上台阶（拐点离台阶口 0–0.3 m 各种相位），第一步不跳、脚底贴地', () => {
  let cases = 0
  for (const z0 of [9.6, 9.7, 9.75, 9.8, 9.85, 9.9, 9.95, 9.99])
    for (const run of [0.31, 0.45, 0.6, 0.9, 1.33, 2.0])
      for (const v of [0.77, 1.65, 5])
        for (const dt of [1 / 60, 1 / 30, 1 / 10]) {
          const st = makeFootState(1)
          const pts = [[-3, z0], [run, z0], [run, 14]]
          const r = walkPath(pts, v, dt, (x, z, f) => footFloor(st, 0, x, z, f), stairZ)
          const tag = `z0 ${z0} run ${run} ${v} m/s ${Math.round(1 / dt)} fps`
          assert.ok(r.maxStep <= Math.max(0.12, 0.5 * v * dt + 0.04), `${tag} 逐帧脚高差 ${r.maxStep.toFixed(3)}`)
          assert.ok(r.maxOff <= 0.06, `${tag} 脚底离地 ${r.maxOff.toFixed(3)}`)
          cases++
        }
  assert.ok(cases >= 400)
})

test('人群脚高：大跨度落点（重生 / 落站台 / 出圈再进）落在台阶上或台阶口，下一帧起照样逐帧跟地', () => {
  for (const [lx, lz] of [[0, 12], [0, 9.8], [0, 9.9], [0, 15.9], [0, 16.1]])
    for (const [fx, fz] of [[-40, 12], [0, -30], [30, 9.8], [-5, 13]]) {
      for (const dir of [1, -1]) {
        const st = makeFootState(1)
        footFloor(st, 0, fx, fz, stairZ)
        footFloor(st, 0, fx + 0.5, fz, stairZ)
        assert.ok(Math.hypot(lx - fx, lz - fz) > FOOT_JUMP_M)
        // 落地后沿台阶上 / 下走 3 m（1.65 m/s, 60 fps）
        const pts = [[lx, lz], [lx, lz + 3 * dir]]
        const r = walkPath(pts, 1.65, 1 / 60, (x, z, f) => footFloor(st, 0, x, z, f), stairZ)
        const tag = `从 (${fx}, ${fz}) 落到 (${lx}, ${lz}) 往 ${dir > 0 ? '上' : '下'}`
        assert.ok(r.maxStep <= 0.05, `${tag} 逐帧脚高差 ${r.maxStep.toFixed(3)}`)
        assert.ok(r.maxOff <= 0.03, `${tag} 脚底离地 ${r.maxOff.toFixed(3)}`)
      }
    }
})

// 前探格距 0.3 m 时这组会漏（棱整个夹在取样点与 +0.3 m 前探点之间，脚陷进棱）；更窄的棱低于采样分辨率，不在保证范围。
test('人群脚高：平地上横穿一道窄棱（高 0.19 m、宽 0.2–0.3 m 三角棱），任意相位都不漏：脚底贴地、逐帧脚高差不超过地面自身', () => {
  const ridge = w => x => {
    const d = Math.abs(x - 5)
    return d < w / 2 ? 0.19 * (1 - d / (w / 2)) : 0
  }
  let cases = 0
  for (const w of [0.2, 0.25, 0.3]) {
    const g = ridge(w)
    for (let p = 0; p < 30; p++) {
      const ph = p * 0.01
      for (const dir of [1, -1]) {
        const pts = dir > 0 ? [[2 + ph, 0], [8, 0]] : [[8 - ph, 0], [2, 0]]
        for (const v of [0.77, 1.65, 5]) {
          for (const dt of [1 / 60, 1 / 30]) {
            const st = makeFootState(1)
            const r = walkPath(pts, v, dt, (x, z, f) => footFloor(st, 0, x, z, f), g)
            const raw = walkPath(pts, v, dt, (x, z, f) => f(x, z), g)
            const tag = `w=${w} ph=${ph.toFixed(2)} ${dir > 0 ? '+x' : '-x'} ${v} m/s ${Math.round(1 / dt)} fps`
            assert.ok(r.maxOff <= MAX_OFF, `${tag} 脚底离地 ${r.maxOff.toFixed(3)} m`)
            assert.ok(r.maxStep <= Math.max(MAX_STEP_DY, raw.maxStep + 0.02), `${tag} 逐帧脚高差 ${r.maxStep.toFixed(3)} m（地面 ${raw.maxStep.toFixed(3)} m）`)
            cases++
          }
        }
      }
    }
  }
  assert.ok(cases >= 1000)
})
