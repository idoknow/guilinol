// IDOK-644 V2-A 线 NPC 真走上下座（npcWalk）单测：弧长表 / 限速窗 / rider 走线时序 / seated 渲染复算 / npcBoardEnd / 玩家无回退。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NPC_BOARD_MARGIN_S,
  NPC_SIT_S,
  NPC_STAND_S,
  NPC_WALK_MAX_MPS,
  NPC_WALK_MPS,
  createRider,
  flowGeoExtra,
  npcBoardEnd,
  npcBoardMps,
  walkLine,
  walkLineAt,
  withFlowGeo,
} from './ride-flow.ts'
import { SEAT_STAND_EYE_M, SEATED_RIDES, readRiderSeat, seatedStage } from '../life/seated.ts'

const DT = 1 / 60
const ID = 't.npcwalk'
const BASE = {
  queue: [[0, 0], [0, 4], [1.3, 4], [1.3, 8], [0, 8], [0, 10]],
  arch: { x: 0, z: 10, yaw: 0 },
  board: [[0, 0], [0, -5]],
  exitPath: [[3, -5], [3, 5], [8, 5]],
  exitGate: [3, 3],
}
const EVS = 'enter-queue,gate-open,reach-load,seat,ride-start,ride-end,unseat,platform,exit-gate,released'
const ground = (x, z) => 0.05 * x - 0.02 * z

/** 模块级常量走线（保证同一引用命中 walkLine WeakMap 缓存）。 */
const BOARD = [[0, -5, 0], [-1, -5, 0], [-1, -6.5, 0.6], [-2.5, -7.5, 0.6]]
const UNSEAT = [[-2.5, -7.5, 0.6], [-1, -8.5, 0.6], [1.5, -8.5, 0], [3, -5, 0]]

const clean = () => {
  flowGeoExtra.delete(ID)
  npcBoardEnd.delete(ID)
}

const vec3 = () => ({
  x: 0,
  y: 0,
  z: 0,
  set(x, y, z) {
    this.x = x
    this.y = y
    this.z = z
    return this
  },
})

/** 渲染端读座回调：只给活座位（不改任何共用状态）。 */
const resolve = (id, _t, eye, fwd) => {
  if (id !== ID) return false
  eye.set(-2.5, ground(-2.5, -7.5) + 0.6 + 0.45 + 0.75, -7.5)
  fwd.set(1, 0, 0)
  return true
}

/** 水平点到 WalkLine 的最近距离与投影插值脚高。 */
function distToLine(line, x, z) {
  let bestD = Infinity
  let bestH = line.h[0] ?? 0
  for (let i = 0; i + 1 < line.pts.length; i++) {
    const [ax, az] = line.pts[i]
    const [bx, bz] = line.pts[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const L2 = dx * dx + dz * dz
    const u = L2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L2)) : 0
    const d = Math.hypot(x - (ax + dx * u), z - (az + dz * u))
    if (d < bestD) {
      bestD = d
      bestH = line.h[i] + (line.h[i + 1] - line.h[i]) * u
    }
  }
  return { d: bestD, h: bestH }
}

/** 跑完整一趟流程，逐帧记 rider 位姿与时钟；auto=false 时按玩家方式手调 seat / unseat。 */
function runFlow({ auto = true, walkMps = 1.1, movingFn = null, seatFn = null, maxS = 200 } = {}) {
  const evs = []
  const frames = []
  const geo = withFlowGeo({ ...BASE }, ID)
  const r = createRider(geo, { rideS: 6, auto, walkMps, onEvent: ev => evs.push(ev) })
  let clock = 0
  const env = {
    moving: null,
    ground,
    now: 0,
    seat(out, ctx) {
      if (seatFn) return seatFn(out, ctx)
      // 模拟 sim 给 NPC 的上座点假座位
      out.x = 0
      out.y = 0
      out.z = -5
      out.yaw = 0
      return true
    },
  }
  r.join({ x: 0.4, y: ground(0.4, 12), z: 12, yaw: 0.3 }, 0)
  const steps = Math.round(maxS / DT)
  for (let i = 0; i < steps; i++) {
    clock += DT
    env.now = clock
    env.moving = movingFn ? movingFn(clock) : null
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(0)
    const st0 = r.stage
    r.step(DT, env)
    if (!auto && r.stage === 'load' && r.stageT > 0.5) r.seat(env)
    if (!auto && r.stage === 'landed' && r.stageT > 0.5) r.unseat(env)
    const p = r.pose
    frames.push({
      st: r.stage,
      st0,
      stageT: r.stageT,
      rideT: r.rideT,
      slot: r.slot,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      seatS: r.seatS,
      clock,
    })
    if (r.stage === 'idle') break
  }
  return { evs: evs.join(','), frames, r }
}

test('a) walkLine 缓存 / 非法点 / 去重 / walkLineAt 采样 / len 0 线', () => {
  assert.equal(walkLine(null), null)
  assert.equal(walkLine(undefined), null)
  assert.equal(walkLine([]), null)

  // 同一引用 WeakMap 缓存
  const l1 = walkLine(BOARD)
  const l2 = walkLine(BOARD)
  assert.ok(l1)
  assert.equal(l1, l2)

  // 非有限值返回 null（且缓存）
  const bad = [[0, 0], [NaN, 1]]
  assert.equal(walkLine(bad), null)
  assert.equal(walkLine(bad), null)
  assert.equal(walkLine([[0, 0, Infinity], [1, 0, 0]]), null)

  // 相邻重复点去重
  const dup = [[0, 0, 0], [0, 5e-5, 0.2], [3, 0, 0.5], [3, 0, 0.5], [3, 4, 0.5]]
  const ld = walkLine(dup)
  assert.ok(ld)
  assert.equal(ld.pts.length, 3)
  assert.equal(ld.len, 7)

  const out = { x: 0, z: 0, h: 0, dx: 0, dz: 0 }
  assert.equal(walkLineAt(ld, -2, out), out)
  assert.deepEqual(out, { x: 0, z: 0, h: 0, dx: 1, dz: 0 })
  walkLineAt(ld, 1.5, out)
  assert.ok(Math.abs(out.x - 1.5) < 1e-9 && Math.abs(out.z) < 1e-9 && Math.abs(out.h - 0.25) < 1e-9)
  assert.ok(Math.abs(out.dx - 1) < 1e-9 && Math.abs(out.dz) < 1e-9)
  walkLineAt(ld, 5, out)
  assert.ok(Math.abs(out.x - 3) < 1e-9 && Math.abs(out.z - 2) < 1e-9 && Math.abs(out.h - 0.5) < 1e-9)
  assert.ok(Math.abs(out.dx) < 1e-9 && Math.abs(out.dz - 1) < 1e-9)
  walkLineAt(ld, 99, out)
  assert.ok(Math.abs(out.x - 3) < 1e-9 && Math.abs(out.z - 4) < 1e-9 && Math.abs(out.h - 0.5) < 1e-9)

  // len 0 单点线
  const single = walkLine([[2, -3, 0.4], [2, -3, 0.4]])
  assert.ok(single)
  assert.equal(single.pts.length, 1)
  assert.equal(single.len, 0)
  walkLineAt(single, 0, out)
  assert.deepEqual(out, { x: 2, z: -3, h: 0.4, dx: 0, dz: -1 })
})

test('b) npcBoardMps 不限时 / 提速 / 超上限 / 无余量', () => {
  assert.equal(npcBoardMps(5, Infinity), NPC_WALK_MPS)
  assert.equal(npcBoardMps(5, 10), NPC_WALK_MPS)
  // 预算 b = 3.5 - 0.6 - 0.4 = 2.5，需速 2.0 在 [NPC_WALK_MPS, NPC_WALK_MAX_MPS] 内
  assert.ok(Math.abs(npcBoardMps(5, 3.5) - 2.0) < 1e-9)
  // 刚好上限
  assert.ok(Math.abs(npcBoardMps(2 * NPC_WALK_MAX_MPS, 2 + NPC_SIT_S + NPC_BOARD_MARGIN_S) - NPC_WALK_MAX_MPS) < 1e-9)
  // 超上限 → NaN（预算 1.5 s 需 5 / 1.5 = 3.33 m/s）
  assert.ok(Number.isNaN(npcBoardMps(5, 2.5)))
  // 无余量（b ≤ 0）→ NaN
  assert.ok(Number.isNaN(npcBoardMps(5, NPC_SIT_S + NPC_BOARD_MARGIN_S)))
  assert.ok(Number.isNaN(npcBoardMps(5, 0.5)))
  // len 0 边界
  assert.equal(npcBoardMps(0, NPC_SIT_S + NPC_BOARD_MARGIN_S), NPC_WALK_MPS)
  assert.ok(Number.isNaN(npcBoardMps(0, NPC_SIT_S + NPC_BOARD_MARGIN_S - 0.1)))
})

test('c) rider 位姿全程连续、贴 BOARD / UNSEAT 折线且 seatS 精确', () => {
  clean()
  try {
    const npcWalk = { board: () => BOARD, unseat: () => UNSEAT }
    flowGeoExtra.set(ID, { npcWalk })
    const bLine = walkLine(BOARD)
    const uLine = walkLine(UNSEAT)
    const { evs, frames, r } = runFlow({ auto: true, walkMps: 1.1 })
    assert.equal(evs, EVS)
    assert.equal(r.stage, 'idle')

    const maxStepH = Math.max(NPC_WALK_MAX_MPS, 1.1, 3) * DT * 1.05 + 1e-9
    for (let i = 1; i < frames.length; i++) {
      const dh = Math.hypot(frames[i].x - frames[i - 1].x, frames[i].z - frames[i - 1].z)
      assert.ok(dh <= maxStepH, `帧 ${i} 水平跳变 ${dh.toFixed(4)} @${frames[i].st}`)
    }

    const seating = frames.filter(f => f.st === 'seating')
    assert.ok(seating.length > 100)
    const expectSeatS = bLine.len / NPC_WALK_MPS + NPC_SIT_S
    for (const f of seating) {
      const { d, h } = distToLine(bLine, f.x, f.z)
      assert.ok(d <= 1e-6, `seating 偏离 BOARD ${d}`)
      assert.ok(Math.abs(f.y - (ground(f.x, f.z) + h)) <= 1e-6, 'seating 脚高不匹配')
      assert.ok(Math.abs(f.seatS - expectSeatS) <= 1e-9, 'seatS 公式偏差')
    }
    // 确实经过折线拐点（未抄直线）
    assert.ok(seating.some(f => Math.hypot(f.x + 1, f.z + 5) < 0.05))
    assert.ok(seating.some(f => Math.hypot(f.x + 1, f.z + 6.5) < 0.05))

    const unWalk = frames.filter(f => f.st === 'unseating' && f.stageT >= NPC_STAND_S)
    assert.ok(unWalk.length > 200)
    for (const f of unWalk) {
      const { d, h } = distToLine(uLine, f.x, f.z)
      assert.ok(d <= 1e-6, `unseating 偏离 UNSEAT ${d}`)
      assert.ok(Math.abs(f.y - (ground(f.x, f.z) + h)) <= 1e-6, 'unseating 脚高不匹配')
    }
  } finally {
    clean()
  }
})

test('d) 渲染 readRiderSeat 复算与 rider 一致、不穿折线且全程连续', () => {
  clean()
  try {
    const npcWalk = { board: () => BOARD, unseat: () => UNSEAT }
    flowGeoExtra.set(ID, { npcWalk })
    const bLine = walkLine(BOARD)
    const uLine = walkLine(UNSEAT)
    const walkS = bLine.len / NPC_WALK_MPS
    const { frames, r } = runFlow({ auto: true, walkMps: 1.1 })
    assert.equal(r.stage, 'idle')

    const eye = vec3()
    const fwd = vec3()
    const ctx = { stage: 'seating', rideT: 0, slot: 0, npc: true, pose: 'sit' }
    let prevEye = null
    let lastUnseatFoot = null
    let firstExitPose = null
    let boardWalkN = 0
    let unseatWalkN = 0

    for (const f of frames) {
      if (f.st === 'exit' && !firstExitPose) firstExitPose = { x: f.x, z: f.z }
      if (!seatedStage(f.st)) {
        prevEye = null
        continue
      }
      const info = { id: ID, stage: f.st, rideT: f.rideT, slot: f.slot, stageT: f.stageT, x: f.x, z: f.z }
      assert.equal(readRiderSeat(info, resolve, f.clock, eye, fwd, ctx, ground), true)

      if (prevEye) {
        const d3 = Math.hypot(eye.x - prevEye.x, eye.y - prevEye.y, eye.z - prevEye.z)
        assert.ok(d3 <= 0.1, `渲染眼位跳变 ${d3.toFixed(4)} @${f.st} stageT=${f.stageT.toFixed(3)}`)
      }
      prevEye = { x: eye.x, y: eye.y, z: eye.z }

      if (f.st === 'seating' && f.stageT < walkS) {
        boardWalkN++
        assert.equal(ctx.pose, 'walk')
        const { d, h } = distToLine(bLine, eye.x, eye.z)
        assert.ok(d <= 1e-6, `渲染 seating 偏离 BOARD ${d}`)
        assert.ok(Math.abs(eye.y - (ground(eye.x, eye.z) + h + SEAT_STAND_EYE_M)) <= 1e-6)
        assert.ok(Math.hypot(eye.x - f.x, eye.z - f.z) <= 1e-6, '渲染与 rider 水平位置不一致')
      } else if (f.st === 'unseating' && f.stageT >= NPC_STAND_S) {
        unseatWalkN++
        assert.equal(ctx.pose, 'walk')
        const { d, h } = distToLine(uLine, eye.x, eye.z)
        assert.ok(d <= 1e-6, `渲染 unseating 偏离 UNSEAT ${d}`)
        assert.ok(Math.abs(eye.y - (ground(eye.x, eye.z) + h + SEAT_STAND_EYE_M)) <= 1e-6)
        assert.ok(Math.hypot(eye.x - f.x, eye.z - f.z) <= 1e-6, '渲染与 rider 离座水平位置不一致')
      }
      if (f.st === 'unseating') lastUnseatFoot = { x: eye.x, z: eye.z, y: eye.y - SEAT_STAND_EYE_M }
    }

    assert.ok(boardWalkN > 100 && unseatWalkN > 200)
    assert.ok(lastUnseatFoot && firstExitPose)
    const handoff = Math.hypot(firstExitPose.x - lastUnseatFoot.x, firstExitPose.z - lastUnseatFoot.z)
    assert.ok(handoff <= NPC_WALK_MPS * DT * 1.5, `exit 衔接差 ${handoff.toFixed(4)}`)
  } finally {
    clean()
  }
})

test('e) 限时上座窗：left 不够不 seat、放宽后上座、偏紧时按提速步速算 seatS', () => {
  clean()
  try {
    let rem = 2
    const npcWalk = { board: () => BOARD, unseat: () => UNSEAT, left: () => rem }
    flowGeoExtra.set(ID, { npcWalk })
    const bLine = walkLine(BOARD)
    const geo = withFlowGeo({ ...BASE }, ID)
    const r = createRider(geo, { rideS: 6, auto: true, walkMps: 1.1 })
    let clock = 0
    const env = { moving: null, ground, now: 0, seat: out => { out.x = 0; out.y = 0; out.z = -5; out.yaw = 0; return true } }
    r.join({ x: 0.4, y: ground(0.4, 12), z: 12, yaw: 0 }, 0)

    // 走到 load
    for (let i = 0; i < 60 / DT && r.stage !== 'load'; i++) {
      clock += DT
      env.now = clock
      if (r.stage === 'queue' && r.gap < 1e-6) r.admit(0)
      r.step(DT, env)
    }
    assert.equal(r.stage, 'load')

    // left = 2 来不及：等 3 秒依然停在 load
    for (let i = 0; i < Math.round(3 / DT); i++) {
      clock += DT
      env.now = clock
      r.step(DT, env)
    }
    assert.equal(r.stage, 'load')
    assert.equal(npcBoardEnd.has(ID), false)

    // 放宽 left = 30：立刻上座
    rem = 30
    clock += DT
    env.now = clock
    r.step(DT, env)
    assert.equal(r.stage, 'seating')
    assert.ok(Math.abs(r.seatS - (bLine.len / NPC_WALK_MPS + NPC_SIT_S)) <= 1e-9)

    // 偏紧预算（left = 3.2）：提速至 len / 2.2 ≈ 1.956 m/s
    clean()
    const tightLeft = 3.2
    flowGeoExtra.set(ID, { npcWalk: { board: () => BOARD, unseat: () => UNSEAT, left: () => tightLeft } })
    const { frames } = runFlow({ auto: true, walkMps: 1.1 })
    const s0 = frames.find(f => f.st === 'seating')
    assert.ok(s0)
    const vFast = npcBoardMps(bLine.len, tightLeft)
    assert.ok(vFast > NPC_WALK_MPS && vFast <= NPC_WALK_MAX_MPS)
    assert.ok(Math.abs(s0.seatS - (bLine.len / vFast + NPC_SIT_S)) <= 1e-9)
  } finally {
    clean()
  }
})

test('f) npcBoardEnd 记录最晚坐好时刻（now + seatS 且取 max）', () => {
  clean()
  try {
    flowGeoExtra.set(ID, { npcWalk: { board: () => BOARD, unseat: () => UNSEAT } })
    const { frames } = runFlow({ auto: true, walkMps: 1.1 })
    const seatFrame = frames.find(f => f.st0 === 'load' && f.st === 'seating')
    assert.ok(seatFrame)
    const expected = seatFrame.clock + seatFrame.seatS
    assert.ok(Math.abs(npcBoardEnd.get(ID) - expected) <= 1e-9)

    // 已有更晚时刻时保持 max，不被更早一趟覆盖
    const later = expected + 10
    npcBoardEnd.set(ID, later)
    runFlow({ auto: true, walkMps: 1.1 })
    assert.equal(npcBoardEnd.get(ID), later)
  } finally {
    clean()
  }
})

test('g) 玩家（auto: false）配同样 npcWalk 时事件与逐帧位姿完全不变', () => {
  clean()
  const seatFn = (out, ctx) => {
    out.x = -2.5 - ctx.slot * 0.5
    out.y = ground(-2.5, -7.5) + 1.8
    out.z = -7.5
    out.yaw = -Math.PI / 2
    return true
  }
  try {
    const plain = runFlow({ auto: false, walkMps: 1.65, seatFn })
    flowGeoExtra.set(ID, { npcWalk: { board: () => BOARD, unseat: () => UNSEAT } })
    const withWalk = runFlow({ auto: false, walkMps: 1.65, seatFn })

    assert.equal(withWalk.evs, plain.evs)
    assert.equal(withWalk.frames.length, plain.frames.length)
    for (let i = 0; i < plain.frames.length; i++) {
      const a = plain.frames[i]
      const b = withWalk.frames[i]
      assert.equal(b.st, a.st)
      assert.equal(b.x, a.x)
      assert.equal(b.y, a.y)
      assert.equal(b.z, a.z)
      assert.equal(b.yaw, a.yaw)
      assert.equal(b.seatS, a.seatS)
    }
    assert.equal(npcBoardEnd.has(ID), false)
  } finally {
    clean()
  }
})

test('h) SEATED_RIDES 包含 west.journey', () => {
  assert.equal(SEATED_RIDES.has('west.journey'), true)
})
