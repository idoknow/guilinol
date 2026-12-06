// 梦幻旅程 V2 暗乘五幕：幕区覆盖整圈不重叠 / 幕灯亮度连续无跳变 / 宝箱开合随距离单调、开到位 ≤ 1.2 s。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { CART_GAP, JOURNEY_CARS, leadS, PARK_S, RIDE_S, TrackPath } from './seat.ts'
import { ACT_BASE, ACT_FADE_S, ACT_STANDBY, ActLights, actAt, actRanges, actTargets, ACTS, arcNear, CHEST, ChestLid, LID_MAX, LID_OPEN_M, LID_S, lidAngle } from './acts.ts'

// journeyTrack() 同式（片区 rides.ts 依赖浏览器模块，照抄点列；与 journey.test.mjs / stamp.test.mjs 同）
const Y = 0.3
const arc = (cx, cz, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
  const a = a0 + ((a1 - a0) * i) / n
  return [cx + Math.sin(a) * r, Y, cz + Math.cos(a) * r]
})
const raw = [[9.0, Y, 2.4], ...arc(-10, 1.2, 1.2, 0, -Math.PI, 6), ...arc(8.2, -1.2, 1.2, 0, Math.PI, 6), ...arc(-10, -3.5, 1.1, 0, -Math.PI, 6), ...arc(10.4, -3.8, 0.8, Math.PI, Math.PI / 2, 3), ...arc(10.4, 1.6, 0.8, Math.PI / 2, 0, 3)]
const TRACK = new TrackPath(raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3))
const L = TRACK.length
const R = actRanges(TRACK.pts, TRACK.acc)
// 常规一趟（坐好 1.2 s 发车）与最急一趟（走位拖到 RIDE_S − 13 s 才发车，12 s 跑完一圈）
const RUNS = [{ start: 0, dep: 1.2, end: RIDE_S - 1.2 }, { start: 0, dep: RIDE_S - 1.2 - 12, end: RIDE_S - 1.2 }]
const sOf = (run, car) => tau => (tau >= run.end ? PARK_S + L : leadS(run, tau, L)) - car * CART_GAP
const mod = (x, m) => ((x % m) + m) % m

test('五幕覆盖整圈、首尾相接、不重叠，按乘坐先后排', () => {
  assert.equal(ACTS.length, 5)
  assert.deepEqual(ACTS.map(a => a.id), ['mine', 'canyon', 'stars', 'train', 'gold'])
  const sum = R.len.reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(sum - L) < 1e-6, `sum ${sum} vs L ${L}`)
  for (const n of R.len) assert.ok(n > 6, `act len ${n}`)
  // 每一点恰好属于一幕
  for (let s = 0; s < L; s += 0.05) {
    let hit = 0
    for (let i = 0; i < 5; i++) if (mod(s - R.a[i], L) < R.len[i]) hit++
    assert.equal(hit, 1, `s ${s.toFixed(2)} in ${hit} acts`)
  }
  // 停站（头车 PARK_S）在矿洞；从停站往前走依次经过 ① → ⑤ 再回 ①
  assert.equal(actAt(PARK_S, R), 0)
  const seq = []
  for (let s = PARK_S; s <= PARK_S + L; s += 0.2) {
    const i = actAt(s, R)
    if (seq[seq.length - 1] !== i) seq.push(i)
  }
  assert.deepEqual(seq, [0, 1, 2, 3, 4, 0])
  // 起点就在轨道上（离轨道 < 1 cm）
  for (const a of ACTS) {
    const s = arcNear(TRACK.pts, TRACK.acc, a.from[0], a.from[1])
    const p = TRACK.at(s, new THREE.Vector3())
    assert.ok(Math.hypot(p.x - a.from[0], p.z - a.from[1]) < 0.01, a.id)
  }
})

test('幕灯：头车弧长 → 各幕亮度 0–1、连续无跳变（0.1 s 采样差 < 0.2），当前幕最亮', () => {
  const run = RUNS[0]
  const s = sOf(run, 0)
  const out = new Float32Array(5)
  let prev = null
  for (let tau = 0; tau <= RIDE_S; tau += 0.1) {
    actTargets(s(tau), R, out)
    const cur = actAt(s(tau), R)
    assert.equal(out[cur], 1, `tau ${tau.toFixed(1)} current act lit`)
    assert.equal(out[(cur + 2) % 5], 0, `tau ${tau.toFixed(1)} far act dark`)
    assert.equal(out[(cur + 3) % 5], 0, `tau ${tau.toFixed(1)} far act dark`)
    for (const v of out) assert.ok(v >= 0 && v <= 1)
    if (prev) for (let i = 0; i < 5; i++) assert.ok(Math.abs(out[i] - prev[i]) < 0.2, `raw act ${i} jump ${(out[i] - prev[i]).toFixed(3)} @ ${tau.toFixed(1)}`)
    prev = Float32Array.from(out)
  }
})

test('幕灯显示值：待机 → 乘坐 → 待机，6 节车厢 × 常规 / 最急两趟都不跳；渐变 ≥ 0.6 s；非当前幕留基底', () => {
  for (const run of RUNS) {
    for (let car = 0; car < JOURNEY_CARS; car++) {
      const s = sOf(run, car)
      const lights = new ActLights()
      const dt = 1 / 60
      let last = Float32Array.from(lights.level)
      let lastT = -1
      // Infinity = 还没落到基底（待机 0.45 半途起亮不算）；NaN = 在基底、等起亮
      const rise = new Float64Array(5).fill(Infinity)
      let minFade = Infinity
      for (let t = -2; t <= RIDE_S + 3; t += dt) {
        const riding = t >= 0 && t < RIDE_S
        lights.step(dt, riding ? s(t) : null, R)
        for (let i = 0; i < 5; i++) {
          const v = lights.level[i]
          assert.ok(v >= ACT_BASE - 1e-4 && v <= 1 + 1e-4, `level ${v}`)
          // 从基底起亮到满亮的用时
          if (v > ACT_BASE + 0.02 && Number.isNaN(rise[i]) && riding) rise[i] = t
          if (v >= 0.999 && Number.isFinite(rise[i])) {
            minFade = Math.min(minFade, t - rise[i])
            rise[i] = Infinity
          }
          if (v <= ACT_BASE + 0.02) rise[i] = NaN
        }
        if (t >= 2 && t < RIDE_S) {
          const far = (actAt(s(t), R) + 2) % 5
          assert.ok(lights.level[far] <= ACT_BASE + 0.05, `car ${car} far act ${far} ${lights.level[far].toFixed(3)} @ ${t.toFixed(2)}`)
        }
        if (t - lastT >= 0.1 - 1e-9) {
          for (let i = 0; i < 5; i++) assert.ok(Math.abs(lights.level[i] - last[i]) < 0.2, `car ${car} act ${i} jump @ ${t.toFixed(2)}`)
          last = Float32Array.from(lights.level)
          lastT = t
        }
      }
      assert.ok(Number.isFinite(minFade) && minFade >= 0.6, `car ${car} fade ${minFade.toFixed(2)} s`)
      for (const v of lights.level) assert.ok(Math.abs(v - ACT_STANDBY) < 1e-3, 'back to standby')
    }
  }
  assert.ok(ACT_FADE_S >= 0.6)
})

test('宝箱：开合角随头车离宝箱的距离单调，开到位 0.8–1.2 s，过后合上', () => {
  const chestS = arcNear(TRACK.pts, TRACK.acc, CHEST.pass[0], CHEST.pass[1])
  assert.ok(LID_S >= 0.8 && LID_S <= 1.2)
  assert.equal(lidAngle(0), 0)
  assert.ok(Math.abs(lidAngle(1) - LID_MAX) < 1e-9)
  for (const run of RUNS) {
    for (const car of [0, 3, 5]) {
      const s = sOf(run, car)
      const lid = new ChestLid()
      const dt = 1 / 60
      let tOpen0 = NaN
      let tOpen1 = NaN
      let prevA = 0
      let prevD = Infinity
      let opened = false
      for (let t = 0; t <= RIDE_S + 3; t += dt) {
        const ref = t < RIDE_S ? s(t) : null
        lid.step(dt, ref, chestS, L)
        const a = lid.angle
        if (ref !== null) {
          // 接近段（宝箱前 LID_OPEN_M + 4 m 以内，还没过点）：距离变小 → 角度不减
          const d = mod(chestS - ref, L)
          if (d < LID_OPEN_M + 4 && d < prevD && d > 0) assert.ok(a >= prevA - 1e-9, `car ${car} angle fell while approaching (d ${d.toFixed(2)})`)
          prevD = d
        }
        if (t < RIDE_S && t + dt >= RIDE_S) assert.equal(lid.p, 0, `car ${car} closed while still on track`)
        if (a > 0 && Number.isNaN(tOpen0)) tOpen0 = t - dt
        if (lid.p >= 1 && Number.isNaN(tOpen1)) tOpen1 = t
        if (lid.p >= 1) opened = true
        prevA = a
      }
      assert.ok(opened, `car ${car} lid opened`)
      const dur = tOpen1 - tOpen0
      assert.ok(dur >= 0.8 - 1e-6 && dur <= 1.2 + 1e-6, `car ${car} open ${dur.toFixed(2)} s`)
      assert.equal(lid.p, 0, `car ${car} closed after`)
    }
  }
})
