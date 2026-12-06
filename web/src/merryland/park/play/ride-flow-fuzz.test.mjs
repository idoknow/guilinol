// IDOK-644 V2 上下客框架有界性模糊单测：公共审查项「循环每条分支都要有进展或有上限」的回归网。
// 固定种子 LCG 生成 60 组退化/随机几何（玩家与 NPC 双环境共 120 趟），验证不卡阶段、阶段单调前进、位姿全有限且离座有界。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRider, makeTrack, projectOn, trackAt, trackTail } from './ride-flow.ts'

const DT = 1 / 60
const MAX_SIM_S = 240
const MAX_FRAMES = Math.round(MAX_SIM_S / DT)
const MAX_UNSEAT_S = 60
const CASE_COUNT = 60

const BASE = {
  queue: [[0, 0], [0, 4], [1.3, 4], [1.3, 8], [0, 8], [0, 10]],
  arch: { x: 0, z: 10, yaw: 0 },
  board: [[0, 0], [0, -5]],
  exitPath: [[3, -5], [3, 5], [8, 5]],
  exitGate: [3, 3],
}
const LOAD_PT = BASE.board[BASE.board.length - 1]
const EVS = 'enter-queue,gate-open,reach-load,seat,ride-start,ride-end,unseat,platform,exit-gate,released'
const STAGE_ORDER = {
  queue: 0,
  gate: 1,
  load: 2,
  seating: 3,
  ride: 4,
  landed: 5,
  unseating: 6,
  exit: 7,
  idle: 8,
}
const KINDS = ['normal', 'all-dup', 'single-exit', 'single-far', 'zero-len', 'far-first', 'high-h']

const ground = (x, z) => 0.05 * x - 0.02 * z

function seatOf(slot) {
  return { x: -1 - slot * 0.6, y: ground(-1, -7.5) + 1.1, z: -7.5, yaw: -Math.PI / 2 }
}

function makeRng(seed) {
  let s = seed >>> 0
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
  return {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: n => Math.floor(next() * n),
    bool: () => next() < 0.5,
  }
}

function polar(cx, cz, r, ang) {
  return [cx + Math.cos(ang) * r, cz + Math.sin(ang) * r]
}

function withMaybeH(rng, x, z, hMin, hMax, forceH = false) {
  return forceH || rng.bool() ? [x, z, rng.range(hMin, hMax)] : [x, z]
}

function buildUnseatPath(rng, kind, e0, seatPt) {
  switch (kind) {
    case 'normal': {
      const n = 2 + rng.int(5) // 2..6
      const base = rng.bool() ? seatPt : LOAD_PT
      const start = polar(base[0], base[1], rng.range(0.2, 2.2), rng.range(0, Math.PI * 2))
      const end = rng.bool() ? e0 : polar(e0[0], e0[1], rng.range(0.3, 2.5), rng.range(0, Math.PI * 2))
      const pts = []
      for (let k = 0; k < n; k++) {
        const u = k / (n - 1)
        const jitter = k === 0 || k === n - 1 ? 0 : 3.2
        const x = start[0] + (end[0] - start[0]) * u + rng.range(-jitter, jitter)
        const z = start[1] + (end[1] - start[1]) * u + rng.range(-jitter, jitter)
        pts.push(withMaybeH(rng, x, z, 0, 1.5))
      }
      return pts
    }
    case 'all-dup': {
      const n = 3 + rng.int(4) // 3..6
      const anchor = rng.bool() ? seatPt : LOAD_PT
      const r = rng.bool() ? rng.range(0.1, 1.6) : rng.range(2.5, 6)
      const [x, z] = polar(anchor[0], anchor[1], r, rng.range(0, Math.PI * 2))
      const p = withMaybeH(rng, x, z, 0, 1.5)
      return Array.from({ length: n }, () => [...p])
    }
    case 'single-exit':
      return [withMaybeH(rng, e0[0], e0[1], 0, 1.5)]
    case 'single-far': {
      const [x, z] = polar(LOAD_PT[0], LOAD_PT[1], rng.range(5, 14), rng.range(0, Math.PI * 2))
      return [withMaybeH(rng, x, z, 0, 1.5)]
    }
    case 'zero-len': {
      const p = rng.bool()
        ? withMaybeH(rng, e0[0], e0[1], 0, 1.5)
        : withMaybeH(rng, ...polar(LOAD_PT[0], LOAD_PT[1], rng.range(0.1, 1.8), rng.range(0, Math.PI * 2)), 0, 1.5)
      return [p, [...p]]
    }
    case 'far-first': {
      const far = polar(LOAD_PT[0], LOAD_PT[1], rng.range(8, 20), rng.range(0, Math.PI * 2))
      const mid = polar(LOAD_PT[0], LOAD_PT[1], rng.range(0.3, 4.5), rng.range(0, Math.PI * 2))
      const pts = [
        withMaybeH(rng, far[0], far[1], 0, 1.5),
        withMaybeH(rng, mid[0], mid[1], 0, 1.5),
      ]
      if (rng.bool()) {
        const p2 = polar(e0[0], e0[1], rng.range(0.2, 2), rng.range(0, Math.PI * 2))
        pts.push(withMaybeH(rng, p2[0], p2[1], 0, 1.5))
      }
      return pts
    }
    case 'high-h': {
      const n = 2 + rng.int(3) // 2..4
      const near = rng.bool()
      const base = rng.bool() ? seatPt : LOAD_PT
      const start = polar(base[0], base[1], near ? rng.range(0.2, 1.5) : rng.range(2.5, 7), rng.range(0, Math.PI * 2))
      const end = rng.bool() ? e0 : polar(e0[0], e0[1], rng.range(0.3, 2), rng.range(0, Math.PI * 2))
      const pts = []
      for (let k = 0; k < n; k++) {
        const u = k / (n - 1)
        const x = start[0] + (end[0] - start[0]) * u
        const z = start[1] + (end[1] - start[1]) * u
        pts.push([x, z, rng.range(3, 6)])
      }
      return pts
    }
    default:
      return null
  }
}

function buildCases(count = CASE_COUNT) {
  const rng = makeRng(0x644f0225)
  const cases = []
  for (let i = 0; i < count; i++) {
    const slot = i % 4
    const s0 = seatOf(slot)
    const seatPt = [s0.x, s0.z]
    const e0 = polar(LOAD_PT[0], LOAD_PT[1], rng.range(0.5, 12), rng.range(0, Math.PI * 2))
    const hasLoadY = ((i >> 1) & 1) === 1
    const loadY = hasLoadY ? (i === 2 ? 0 : rng.range(0, 1.2)) : undefined
    const isNull = (i & 1) === 0
    const kind = isNull ? 'null' : KINDS[(i >> 1) % KINDS.length]
    const pts = isNull ? null : buildUnseatPath(rng, kind, e0, seatPt)
    const geo = {
      ...BASE,
      exitPath: [e0, BASE.exitPath[1], BASE.exitPath[2]],
      ...(loadY !== undefined ? { loadY } : {}),
      unseatPath: () => pts,
    }
    cases.push({ id: i, slot, kind, loadY, geo })
  }
  return cases
}

const CASES = buildCases()

function assertFinitePose(pose, label) {
  assert.ok(
    Number.isFinite(pose.x) && Number.isFinite(pose.y) && Number.isFinite(pose.z) && Number.isFinite(pose.yaw),
    `${label} 位姿含非有限值：${JSON.stringify(pose)}`,
  )
}

function assertFuzzRun(c, mode, { auto, rideS, groundFn, seatFn }) {
  const tag = `#${c.id}[${mode}/${c.kind}/loadY=${c.loadY === undefined ? 'none' : c.loadY.toFixed(2)}]`
  const evs = []
  const r = createRider(c.geo, { rideS, auto, onEvent: ev => evs.push(ev) })
  const env = { moving: null, ground: groundFn, seat: seatFn }
  assert.equal(r.join({ x: 0.4, y: groundFn(0.4, 12), z: 12, yaw: auto ? 0 : 0.3 }, 0), true, `${tag} join 失败`)
  assertFinitePose(r.pose, `${tag} 初始`)

  let prevOrder = STAGE_ORDER[r.stage]
  assert.equal(prevOrder, STAGE_ORDER.queue, `${tag} join 后不在 queue`)

  let unseatFrames = 0
  let reachedIdle = false
  for (let i = 0; i < MAX_FRAMES; i++) {
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(c.slot)
    const stBefore = r.stage
    r.step(DT, env)
    if (!auto && r.stage === 'load' && r.stageT > 0.5) r.seat(env)
    if (!auto && r.stage === 'landed' && r.stageT > 0.5) r.unseat(env)

    if (stBefore === 'unseating') unseatFrames++

    const curOrder = STAGE_ORDER[r.stage]
    assert.notEqual(curOrder, undefined, `${tag} 帧 ${i} 出现意外阶段 ${r.stage}`)
    assert.ok(curOrder >= prevOrder, `${tag} 帧 ${i} 阶段倒退：${prevOrder} -> ${curOrder} (${r.stage})`)
    prevOrder = curOrder

    assertFinitePose(r.pose, `${tag} 帧 ${i} (${r.stage})`)

    if (r.stage === 'idle') {
      reachedIdle = true
      break
    }
  }

  assert.equal(reachedIdle, true, `${tag} 超过 ${MAX_SIM_S} s 未到达 idle（停在 ${r.stage}，evs=${evs.join(',')}）`)
  assert.equal(evs.join(','), EVS, `${tag} 事件序列不匹配`)
  const unseatS = unseatFrames * DT
  assert.ok(unseatS <= MAX_UNSEAT_S, `${tag} 离座超时：${unseatS.toFixed(2)} s > ${MAX_UNSEAT_S} s`)
}

test('模糊几何（60 组 · 玩家环境）：全流程 ≤ 240 s 到达 idle、事件完整、位姿全有限、阶段单调前进且离座 ≤ 60 s', () => {
  assert.equal(CASES.length, CASE_COUNT)
  for (const c of CASES) {
    assertFuzzRun(c, 'player', {
      auto: false,
      rideS: 6,
      groundFn: ground,
      seatFn(out, ctx) {
        Object.assign(out, seatOf(ctx.slot))
        return true
      },
    })
  }
})

test('模糊几何（60 组 · NPC 环境）：全流程 ≤ 240 s 到达 idle、事件完整、位姿全有限、阶段单调前进且离座 ≤ 60 s', () => {
  for (const c of CASES) {
    assertFuzzRun(c, 'npc', {
      auto: true,
      rideS: 4,
      groundFn: () => 0,
      seatFn(out) {
        Object.assign(out, { x: 0, y: 0, z: -5, yaw: Math.PI })
        return true
      },
    })
  }
})

test('退化输入有界返回：非正或 NaN 步长、负数座位号与空/单点/重复/零长折线均不卡死且位姿有限', () => {
  const tracks = [
    [],
    [[2, -3]],
    [[2, -3], [2, -3], [2, -3]],
    [[0, 0], [0, 0]],
    [[0, 0], [0, 0], [3, 4], [3, 4]],
  ]
  for (const pts of tracks) {
    const tr = makeTrack(pts)
    assert.ok(Number.isFinite(tr.len) && tr.len >= 0)
    for (const s of [-10, 0, tr.len * 0.5, tr.len, tr.len + 10]) {
      const p = trackAt(tr, s)
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.dx) && Number.isFinite(p.dz))
    }
    const prj = projectOn(tr, 1, 2)
    assert.ok(Number.isFinite(prj.s))
    if (pts.length > 0) assert.ok(Number.isFinite(prj.d))
    const tail = trackTail(tr, tr.len * 0.5)
    assert.ok(tail.length >= 1)
    for (const [x, z] of tail) assert.ok(Number.isFinite(x) && Number.isFinite(z))
  }

  const evs = []
  const r = createRider(BASE, { rideS: 4, auto: true, onEvent: ev => evs.push(ev) })
  const env = {
    moving: null,
    ground,
    seat(out, ctx) {
      Object.assign(out, seatOf(ctx.slot))
      return true
    },
  }
  r.join({ x: 0.4, y: ground(0.4, 12), z: 12, yaw: 0.3 }, 0)
  for (const badDt of [0, -DT, -1e6, Number.NaN]) {
    const before = { ...r.pose, stage: r.stage }
    r.step(badDt, env)
    assert.equal(r.stage, before.stage)
    assert.deepEqual({ x: r.pose.x, y: r.pose.y, z: r.pose.z, yaw: r.pose.yaw }, { x: before.x, y: before.y, z: before.z, yaw: before.yaw })
  }

  let admitted = false
  let prevOrder = STAGE_ORDER[r.stage]
  for (let i = 0; i < MAX_FRAMES && r.stage !== 'idle'; i++) {
    if (!admitted && r.stage === 'queue' && r.gap < 1e-6) {
      assert.equal(r.admit(-5), true)
      assert.equal(r.slot, 0)
      admitted = true
    }
    if (i % 120 === 0) r.step(Number.NaN, env)
    if (i % 120 === 60) r.step(-DT, env)
    r.step(DT, env)
    const curOrder = STAGE_ORDER[r.stage]
    assert.ok(curOrder !== undefined && curOrder >= prevOrder)
    prevOrder = curOrder
    assertFinitePose(r.pose, `退化步长 帧 ${i} (${r.stage})`)
  }
  assert.equal(r.stage, 'idle')
  assert.equal(evs.join(','), EVS)
})
