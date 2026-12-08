// IDOK-644 V2 上下客框架（12-06）：unseatPath 两段离座、loadY 甲板（过闸上坡 / 甲板落座 / 离座站回甲板再下坡）、withFlowGeo 登记。
// 合成几何同 ride-flow.test.mjs；地面带坡（ground = 0.05x − 0.02z）以验「脚高 = 地面 + h」。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DECK_RAMP_K,
  DECK_SEAT_MAX_S,
  FLOW_WALK_MPS,
  UNSEAT_SNAP_M,
  UNSEAT_STAND_MAX_S,
  createRider,
  flowGeoExtra,
  withFlowGeo,
} from './ride-flow.ts'

const DT = 1 / 60
const BASE = {
  queue: [[0, 0], [0, 4], [1.3, 4], [1.3, 8], [0, 8], [0, 10]],
  arch: { x: 0, z: 10, yaw: 0 },
  board: [[0, 0], [0, -5]],
  exitPath: [[3, -5], [3, 5], [8, 5]],
  exitGate: [3, 3],
}
const EVS = 'enter-queue,gate-open,reach-load,seat,ride-start,ride-end,unseat,platform,exit-gate,released'
const ground = (x, z) => 0.05 * x - 0.02 * z

/** 座位：停在 (−1, −7.5)，眼高 1.1，朝 +x（yaw = −π/2）；slot 往 x 负方向每座退 0.6 m。 */
function seatOf(slot) {
  return { x: -1 - slot * 0.6, y: ground(-1, -7.5) + 1.1, z: -7.5, yaw: -Math.PI / 2 }
}

/** 跑一趟全流程，逐帧记 { st, x, y, z, yaw }；walkMps 缺省 FLOW_WALK_MPS。 */
function run(geo, { auto = true, slot = 0, walkMps, seatAt = seatOf } = {}) {
  const evs = []
  const frames = []
  const r = createRider(geo, { rideS: 6, auto, walkMps, onEvent: ev => evs.push(ev) })
  const env = {
    moving: null,
    ground,
    seat(out, ctx) {
      Object.assign(out, seatAt(ctx.slot))
      return true
    },
  }
  r.join({ x: 0.4, y: ground(0.4, 12), z: 12, yaw: 0.3 }, 0)
  let t = 0
  for (let i = 0; i < 200 / DT; i++) {
    t += DT
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(slot)
    const st0 = r.stage
    r.step(DT, env)
    if (!auto && r.stage === 'load' && r.stageT > 0.5) r.seat(env)
    if (!auto && r.stage === 'landed' && r.stageT > 0.5) r.unseat(env)
    const p = r.pose
    frames.push({ st: r.stage, st0, x: p.x, y: p.y, z: p.z, yaw: p.yaw, seatS: r.seatS, t })
    if (r.stage === 'idle') break
  }
  return { evs: evs.join(','), frames, r }
}

const segment = (frames, st) => frames.filter(f => f.st === st)

test('unseatPath：① 起身 ≤ 0.6 s 到首点站姿 ② 按走速沿线走到 exitPath[0] 才发 platform；事件序列不变', () => {
  const path = [[-0.8, -7.0], [1.2, -6.2, 0.3], [2.4, -5.6, 0.3]]
  const geo = { ...BASE, unseatPath: () => path }
  for (const auto of [true, false]) {
    const { evs, frames } = run(geo, { auto })
    assert.equal(evs, EVS, `auto=${auto}`)
    const un = segment(frames, 'unseating')
    assert.ok(un.length > 10)
    // 起身段：离开座位后 UNSEAT_STAND_MAX_S 内到首点、站姿脚高（地面 + h0，h0 = 0）
    const k = Math.round(UNSEAT_STAND_MAX_S / DT)
    const p0 = path[0]
    const hit = un.findIndex(f => Math.hypot(f.x - p0[0], f.z - p0[1]) < 1e-6 && Math.abs(f.y - ground(p0[0], p0[1])) < 1e-6)
    assert.ok(hit >= 0 && hit < k, `首点到位帧 ${hit}`)
    // 每帧水平位移 ≤ 走速 × dt（含起身段），竖直每帧 ≤ 0.06
    let prev = frames[frames.indexOf(un[0]) - 1]
    for (const f of [...un, frames[frames.indexOf(un[un.length - 1]) + 1]]) {
      const dh = Math.hypot(f.x - prev.x, f.z - prev.z)
      assert.ok(dh <= FLOW_WALK_MPS * DT + 1e-3, `水平 ${dh.toFixed(4)} @${f.st}`)
      prev = f
    }
    // 走线段：脚高 = 地面 + 线上插值 h（中段 0.3），终点 = exitPath[0]、地面
    const mid = un.find(f => Math.hypot(f.x - 1.8, f.z + 5.9) < 0.05)
    assert.ok(mid && Math.abs(mid.y - (ground(mid.x, mid.z) + 0.3)) < 1e-6, '走线段脚高')
    const last = un[un.length - 1]
    const ex = frames[frames.indexOf(last) + 1]
    assert.equal(ex.st, 'exit')
    assert.ok(Math.hypot(last.x - 3, last.z + 5) < 0.05, '走到 exitPath[0]')
    // 出口通道开头从 0.3 走下来 → 末点 h 补 0：exitH = 0，出口段贴地
    for (const f of segment(frames, 'exit')) assert.ok(Math.abs(f.y - ground(f.x, f.z)) < 1e-9)
    // 总时长 ≈ 起身 + 走线长 / 走速
    const len = Math.hypot(2, 0.8) + Math.hypot(1.2, 0.6) + Math.hypot(0.6, 0.6)
    const dur = un.length * DT
    assert.ok(dur <= UNSEAT_STAND_MAX_S + len / FLOW_WALK_MPS + 0.1 && dur >= len / FLOW_WALK_MPS, `离座 ${dur.toFixed(2)} s`)
  }
})

test('unseatPath：首点离座位超过起身可达（≤ UNSEAT_SNAP_M）就半路站起（起身段水平峰速 ≤ 走速），再照走速走过去', () => {
  const far = [[0.9, -7.5], [3, -5]]
  const { evs, frames } = run({ ...BASE, unseatPath: () => far }, { walkMps: 1.3 })
  assert.equal(evs, EVS)
  const un = segment(frames, 'unseating')
  let prev = frames[frames.indexOf(un[0]) - 1]
  for (const f of un) {
    assert.ok(Math.hypot(f.x - prev.x, f.z - prev.z) <= 1.3 * DT + 1e-3)
    prev = f
  }
  // 1.9 m 外的首点不可能 0.6 s 内到：起身后仍在走（1.9 + 3.3 m 按 1.3 m/s ≥ 3.5 s）
  assert.ok(un.length * DT > UNSEAT_STAND_MAX_S + 3)
})

test('unseatPath：玩家与 NPC 走同一条线（同 slot 同几何 → 走线段逐帧 xz 同轨）', () => {
  const calls = []
  const geo = { ...BASE, unseatPath: slot => (calls.push(slot), [[-1 - slot * 0.6, -6.8], [1, -6], [3, -5]]) }
  const a = run(geo, { auto: true, slot: 2 })
  const b = run(geo, { auto: false, slot: 2 })
  assert.deepEqual(calls, [2, 2])
  const tail = fr => segment(fr, 'unseating').slice(-40).map(f => `${f.x.toFixed(6)},${f.z.toFixed(6)}`)
  assert.deepEqual(tail(a.frames), tail(b.frames))
})

test('unseatPath：流程位姿离首点 > UNSEAT_SNAP_M（NPC 位姿停在上座点）就从走线上最近处接入，不倒回去穿站台', () => {
  const geo = { ...BASE, unseatPath: () => [[-3, -8], [-3, -5.5], [1, -5.5], [3, -5]] }
  const evs = []
  const r = createRider(geo, { rideS: 4, auto: true, onEvent: ev => evs.push(ev) })
  // NPC 环境：座位 = 上座点（sim flowEnv 同式）
  const env = { moving: null, ground: () => 0, seat: out => Object.assign(out, { x: 0, y: 0, z: -5, yaw: Math.PI }) }
  r.join({ x: 0.4, y: 0, z: 12, yaw: 0 }, 0)
  let minX = Infinity
  let prev = null
  for (let i = 0; i < 120 / DT && r.stage !== 'idle'; i++) {
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(0)
    r.step(DT, env)
    if (r.stage === 'unseating') {
      minX = Math.min(minX, r.pose.x)
      if (prev) assert.ok(Math.hypot(r.pose.x - prev.x, r.pose.z - prev.z) <= FLOW_WALK_MPS * DT + 1e-3)
      prev = { x: r.pose.x, z: r.pose.z }
    }
  }
  assert.equal(evs.join(','), EVS)
  assert.ok(minX > -0.05, `倒回走线头 minX=${minX}`)
})

test('unseatPath 返回 null：这一座照旧直线过渡（与没挂字段逐帧一致）', () => {
  const a = run({ ...BASE, unseatPath: () => null }).frames
  const b = run(BASE).frames
  assert.equal(a.length, b.length)
  for (let i = 0; i < a.length; i++) assert.ok(a[i].x === b[i].x && a[i].y === b[i].y && a[i].z === b[i].z && a[i].yaw === b[i].yaw)
})

test('loadY：过闸末段 ≤ 1:3 平缓上甲板、上座点站在甲板（±0.02）、每帧 Δy ≤ 0.06', () => {
  const D = 0.6
  const { evs, frames } = run({ ...BASE, loadY: D })
  assert.equal(evs, EVS)
  const gate = segment(frames, 'gate')
  for (let i = 1; i < gate.length; i++) {
    const a = gate[i - 1]
    const b = gate[i]
    const lift = f => f.y - ground(f.x, f.z)
    const dh = Math.hypot(b.x - a.x, b.z - a.z)
    assert.ok(Math.abs(b.y - a.y) <= 0.06)
    if (dh > 1e-4) assert.ok(Math.abs(lift(b) - lift(a)) / dh <= 1 / 3 + 1e-3, `坡度 ${(Math.abs(lift(b) - lift(a)) / dh).toFixed(3)}`)
  }
  // 坡长 = D × K，坡前贴地
  const early = gate.filter(f => Math.hypot(f.x, f.z + 5) > D * DECK_RAMP_K + 0.05)
  assert.ok(early.length > 0)
  for (const f of early) assert.ok(Math.abs(f.y - ground(f.x, f.z)) < 1e-9)
  for (const f of segment(frames, 'load')) assert.ok(Math.abs(f.y - (ground(0, -5) + D)) <= 0.02, `甲板脚高 ${f.y}`)
})

test('loadY：甲板落座先转身面向座位再坐（≤ 1.2 s（近座）/ 远座按走速），离座站回甲板高、出口通道开头同坡走下来', () => {
  const D = 0.6
  const { frames } = run({ ...BASE, loadY: D })
  const seating = segment(frames, 'seating')
  // 转身段：位置不动、只转向
  const at = frames[frames.indexOf(seating[0]) - 1]
  const turn = seating.filter(f => f.x === at.x && f.z === at.z)
  assert.ok(turn.length >= 2, '先原地转身')
  let prev = at
  for (const f of [...seating, frames[frames.indexOf(seating[seating.length - 1]) + 1]]) {
    const dh = Math.hypot(f.x - prev.x, f.z - prev.z)
    assert.ok(dh <= FLOW_WALK_MPS * DT + 1e-3, `落座水平 ${dh.toFixed(4)}`)
    prev = f
  }
  for (let i = 1; i < frames.length; i++) assert.ok(Math.abs(frames[i].y - frames[i - 1].y) <= 0.06, `Δy @${frames[i].st}`)
  // 离座过渡走完那一帧即发 platform（进 exit），这一帧位姿 = 下客点甲板站姿
  const ex = segment(frames, 'exit')
  assert.ok(Math.abs(ex[0].y - (ground(3, -5) + D)) < 1e-6, '离座站回甲板高')
  for (let i = 1; i < ex.length; i++) {
    const dh = Math.hypot(ex[i].x - ex[i - 1].x, ex[i].z - ex[i - 1].z)
    const dl = Math.abs(ex[i].y - ground(ex[i].x, ex[i].z) - (ex[i - 1].y - ground(ex[i - 1].x, ex[i - 1].z)))
    if (dh > 1e-4) assert.ok(dl / dh <= 1 / 3 + 1e-3)
  }
  const far = ex.filter(f => Math.hypot(f.x - 3, f.z + 5) > D * DECK_RAMP_K + 0.05)
  assert.ok(far.length > 0)
  for (const f of far) assert.ok(Math.abs(f.y - ground(f.x, f.z)) < 1e-9, '下坡后贴地')
  // 近座（离上座点 0.7 m）：总时长 ≤ DECK_SEAT_MAX_S（1.2 s）
  const near = run({ ...BASE, loadY: D }, {
    seatAt: () => ({ x: -0.7, y: ground(-0.7, -5) + D + 0.7, z: -5, yaw: -Math.PI / 2 }),
  })
  assert.equal(near.evs, EVS)
  const nearSeat = segment(near.frames, 'seating')
  assert.ok(nearSeat[0].seatS <= DECK_SEAT_MAX_S + 1e-9, `near seatS ${nearSeat[0].seatS}`)
  assert.ok(nearSeat.length * DT <= DECK_SEAT_MAX_S + DT + 1e-9, `near dur ${(nearSeat.length * DT).toFixed(3)}`)
})

test('unseatPath 带 h：甲板上起身走到台沿、末点 h > 0 时出口通道开头同坡走下来', () => {
  const D = 0.5
  const geo = { ...BASE, loadY: D, unseatPath: () => [[-0.6, -6.6, D], [3, -5, D]] }
  const { evs, frames } = run(geo)
  assert.equal(evs, EVS)
  const un = segment(frames, 'unseating')
  const last = un[un.length - 1]
  assert.ok(Math.abs(last.y - (ground(last.x, last.z) + D)) < 1e-6)
  const ex = segment(frames, 'exit')
  assert.ok(Math.abs(ex[0].y - ground(ex[0].x, ex[0].z) - D) < 0.02)
  assert.ok(Math.abs(ex[ex.length - 1].y - ground(ex[ex.length - 1].x, ex[ex.length - 1].z)) < 1e-9)
})

test('withFlowGeo：按几何缓存同一包装；登记晚于建 rider 也读得到；几何自带字段优先', () => {
  const geo = { ...BASE }
  const w = withFlowGeo(geo, 'test.v2')
  assert.equal(withFlowGeo(geo, 'test.v2'), w)
  assert.equal(w.unseatPath, undefined)
  assert.equal(w.loadY, undefined)
  const fn = () => [[3, -5]]
  flowGeoExtra.set('test.v2', { unseatPath: fn, loadY: 0.4 })
  try {
    assert.equal(w.unseatPath, fn)
    assert.equal(w.loadY, 0.4)
    assert.deepEqual(w.queue, geo.queue)
    const own = { ...BASE, loadY: 0.2 }
    assert.equal(withFlowGeo(own, 'test.v2').loadY, 0.2)
  } finally {
    flowGeoExtra.delete('test.v2')
  }
})

/** NPC 环境（同 sim flowEnv：env.seat 恒返回上座点 (0, 0, −5)，ground 0），逐帧记位姿与 stageT。 */
function runNpc(geo) {
  const evs = []
  const frames = []
  const r = createRider(geo, { rideS: 4, auto: true, onEvent: ev => evs.push(ev) })
  const env = { moving: null, ground: () => 0, seat: out => Object.assign(out, { x: 0, y: 0, z: -5, yaw: Math.PI }) }
  r.join({ x: 0.4, y: 0, z: 12, yaw: 0 }, 0)
  for (let i = 0; i < 120 / DT && r.stage !== 'idle'; i++) {
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(0)
    r.step(DT, env)
    const p = r.pose
    frames.push({ st: r.stage, stageT: r.stageT, x: p.x, y: p.y, z: p.z, yaw: p.yaw })
  }
  return { evs: evs.join(','), frames }
}

test('NPC 接入：位姿离走线 > UNSEAT_SNAP_M → 放弃走线照旧直线（与没挂字段逐帧一致）', () => {
  const path = [[-6, -9], [-6, -12], [3, -12]]
  for (const [x, z] of [...path, BASE.exitPath[0]]) assert.ok(Math.hypot(x, z + 5) > UNSEAT_SNAP_M)
  const a = runNpc({ ...BASE, unseatPath: () => path })
  const b = runNpc(BASE)
  assert.equal(a.evs, EVS)
  assert.equal(a.frames.length, b.frames.length)
  for (let i = 0; i < a.frames.length; i++) {
    const fa = a.frames[i]
    const fb = b.frames[i]
    assert.ok(fa.x === fb.x && fa.y === fb.y && fa.z === fb.z && fa.yaw === fb.yaw, `帧 ${i} 不一致`)
  }
})

test('NPC 接入：单点走线（= exitPath[0]）离位姿 > UNSEAT_SNAP_M 也放弃走线照旧直线（Carbon r2 低）', () => {
  assert.ok(Math.hypot(BASE.exitPath[0][0], BASE.exitPath[0][1] + 5) > UNSEAT_SNAP_M)
  const a = runNpc({ ...BASE, unseatPath: () => [[BASE.exitPath[0][0], BASE.exitPath[0][1]]] })
  const b = runNpc(BASE)
  assert.equal(a.evs, EVS)
  assert.equal(a.frames.length, b.frames.length)
  for (let i = 0; i < a.frames.length; i++) {
    const fa = a.frames[i]
    const fb = b.frames[i]
    assert.ok(fa.x === fb.x && fa.y === fb.y && fa.z === fb.z && fa.yaw === fb.yaw, `帧 ${i} 不一致`)
  }
})

test('NPC 接入：接入点高出位姿陡于 1:3 → 放弃走线照旧直线', () => {
  const geo = { ...BASE, unseatPath: () => [[-3, -8, 1.5], [-3, -5.5, 1.5], [1, -5.5, 1.5], [3, -5, 1.5]] }
  const a = runNpc(geo)
  const b = runNpc(BASE)
  assert.equal(a.evs, EVS)
  assert.equal(a.frames.length, b.frames.length)
  for (let i = 0; i < a.frames.length; i++) {
    const fa = a.frames[i]
    const fb = b.frames[i]
    assert.ok(fa.x === fb.x && fa.y === fb.y && fa.z === fb.z && fa.yaw === fb.yaw, `帧 ${i} 不一致`)
  }
})

test('NPC 接入成功：起身点脚高 = 位姿站姿脚高（平地不拔高）', () => {
  // 接入点 (0, −6.8) 离上座点 (0, −5) 距离 d = 1.8 ≤ UNSEAT_SNAP_M，且 (1.8 − 0.66) / 3 = 0.38 ≥ 0.3（1:3 允许），触发插入起身点
  const geo = { ...BASE, unseatPath: () => [[-3, -8, 0.3], [-3, -6.8, 0.3], [1, -6.8, 0.3], [3, -5, 0.3]] }
  const { evs, frames } = runNpc(geo)
  assert.equal(evs, EVS)
  const un = segment(frames, 'unseating')
  assert.ok(un.length > 10)
  const i0 = frames.indexOf(un[0])
  const landed = frames[i0 - 1]
  assert.equal(landed.st, 'landed')
  assert.ok(Math.abs(un[0].y - landed.y) <= 0.06, `首帧 Δy=${Math.abs(un[0].y - landed.y)}`)
  const stand = un.filter(f => f.stageT <= UNSEAT_STAND_MAX_S + 1e-9)
  assert.ok(stand.length > 10)
  for (let i = 0; i < stand.length; i++) {
    const prevY = i === 0 ? landed.y : stand[i - 1].y
    assert.ok(Math.abs(stand[i].y - prevY) <= 0.06, `起身 Δy=${Math.abs(stand[i].y - prevY)}`)
    assert.ok(Math.abs(stand[i].y - landed.y) < 1e-6, `起身拔高 y=${stand[i].y}`)
  }
  assert.ok(un.some(f => f.y >= 0.29), '未接入甲板走线')
  let prev = landed
  for (const f of [...un, frames[frames.indexOf(un[un.length - 1]) + 1]]) {
    const dh = Math.hypot(f.x - prev.x, f.z - prev.z)
    assert.ok(dh <= FLOW_WALK_MPS * DT + 1e-3, `水平 ${dh.toFixed(4)}`)
    prev = f
  }
})
