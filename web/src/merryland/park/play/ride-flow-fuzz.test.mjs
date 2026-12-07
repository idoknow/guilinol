// IDOK-644 V2 上下客框架有界性模糊与退化输入单测：公共审查项「循环每条分支都要有进展或有上限」的回归网。
// 固定种子 LCG 生成 60 组退化/随机几何（玩家与 NPC 双环境共 120 趟），验证不卡阶段、阶段单调前进、位姿全有限且离座按当例紧上限有界。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FLOW_BLEND_MPS,
  FLOW_WALK_MPS,
  UNSEAT_SNAP_M,
  UNSEAT_STAND_MAX_S,
  createRider,
  makeTrack,
  projectOn,
  trackAt,
  trackTail,
} from './ride-flow.ts'

const DT = 1 / 60
const MAX_SIM_S = 240
const MAX_FRAMES = Math.round(MAX_SIM_S / DT)
const MAX_UNSEAT_S = 60
const CASE_COUNT = 60
/** play/ride-flow.ts 未导出常量：BLEND_MIN_S = 0.8、BLEND_MAX_S = 5。 */
const BLEND_MIN_S = 0.8
const BLEND_MAX_S = 5
/** 同 play/ride-flow.ts standReach = (UNSEAT_STAND_MAX_S * walk) / 1.5（默认 walk = FLOW_WALK_MPS）。 */
const STAND_REACH_M = (UNSEAT_STAND_MAX_S * FLOW_WALK_MPS) / 1.5
/** 帧余量（6 帧 = 0.1 s）：覆盖 blendU 步进浮点误差、起身切走线过渡帧及步长向上取整（理论 ≤ 3·DT = 0.05 s）。 */
const FRAME_MARGIN_S = 0.1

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
  let nonNullIdx = 0
  for (let i = 0; i < count; i++) {
    const slot = i % 4
    const s0 = seatOf(slot)
    const seatPt = [s0.x, s0.z]
    const e0 = polar(LOAD_PT[0], LOAD_PT[1], rng.range(0.5, 12), rng.range(0, Math.PI * 2))
    // 60 例里 i % 9 === 0 共 7 例为 null（7/60 ≈ 11.7% ≤ 1/8），且交替覆盖无/有 loadY；
    // i === 1 为非 null 的 normal 走线并配 loadY = 0。
    const isNull = i % 9 === 0
    const hasLoadY = (i & 1) === 1
    const loadY = hasLoadY ? (i === 1 ? 0 : rng.range(0, 1.2)) : undefined
    const kind = isNull ? 'null' : KINDS[nonNullIdx++ % KINDS.length]
    const pts = isNull ? null : buildUnseatPath(rng, kind, e0, seatPt)
    const geo = {
      ...BASE,
      exitPath: [e0, BASE.exitPath[1], BASE.exitPath[2]],
      ...(loadY !== undefined ? { loadY } : {}),
      unseatPath: () => pts,
    }
    cases.push({ id: i, slot, kind, loadY, pts, geo })
  }
  return cases
}

const CASES = buildCases()

/** 走线弧长 sv 处的脚高（同 play/ride-flow.ts upHeight 线性插值）。 */
function heightAt(tr, hs, sv) {
  const n = tr.pts.length
  if (n < 2 || tr.len < 1e-9) return hs[0] ?? 0
  const ss = Math.min(tr.len, Math.max(0, sv))
  let i = 0
  while (i < n - 2 && tr.cum[i + 1] < ss) i++
  const L = tr.cum[i + 1] - tr.cum[i]
  const u = L > 1e-9 ? (ss - tr.cum[i]) / L : 1
  return hs[i] + (hs[i + 1] - hs[i]) * u
}

/**
 * 按 play/ride-flow.ts 源码推导当例离座时长紧上限（秒），并夹在总上限 MAX_UNSEAT_S 内：
 * 1. null 或直线回退（startUnseatPath 返回 false）：
 *    直线过渡到 exitPath[0]（脚高 exitH = deckOf(loadY)），blendS = clamp(d3 / FLOW_BLEND_MPS, 0.8, 5)；
 *    blendStep 每帧累加 dt/blendS，算上向上取整与浮点累积误差最多多 2 帧，总时长 ≤ blendS + FRAME_MARGIN_S（0.1 s）。
 * 2. 走线成功（startUnseatPath 返回 true）：
 *    ① 起身段 blendS ≤ UNSEAT_STAND_MAX_S（0.6 s），占用 ≤ ceil(blendS / DT) + 1 帧（起身到位当帧设 upWalk=true、s=0，下一帧开走）；
 *    ② 走线段：先把末点补到 exitPath[0] 得弧长 L0；若首点距座位 > UNSEAT_SNAP_M 且接入成功（prj.d ≤ UNSEAT_SNAP_M 且坡度 ≤ 1:3），
 *       则从 prj.s 走余下折线（三角不等式保证 len(tail) ≤ L0 - prj.s）；
 *       若起走首点距座位 firstD > standReach（0.66 m），在连线 standReach 处插起身点，额外走 firstD - standReach；
 *       走线段耗时 ≤ walkLen / FLOW_WALK_MPS + DT；
 *    ①+② 合计 ≤ UNSEAT_STAND_MAX_S + walkLen / FLOW_WALK_MPS + 3·DT < UNSEAT_STAND_MAX_S + walkLen / FLOW_WALK_MPS + FRAME_MARGIN_S。
 * 3. 若距接入判定阈值在 1e-6 内，取两支较大值防浮点边界误报；最终不超过 MAX_UNSEAT_S（60 s）。
 */
function unseatLimitS(c, seatPose, groundFn) {
  const e0 = c.geo.exitPath[0]
  const exitH = c.loadY !== undefined && Number.isFinite(c.loadY) ? Math.max(0, c.loadY) : 0
  const toY = groundFn(e0[0], e0[1]) + exitH
  const d3 = Math.hypot(e0[0] - seatPose.x, toY - seatPose.y, e0[1] - seatPose.z)
  const straightLimit = Math.min(BLEND_MAX_S, Math.max(BLEND_MIN_S, d3 / FLOW_BLEND_MPS)) + FRAME_MARGIN_S

  if (!c.pts || c.pts.length === 0) return Math.min(MAX_UNSEAT_S, straightLimit)

  const pts = []
  const hs = []
  for (const p of c.pts) {
    const h = p.length > 2 ? p[2] : 0
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(h)) {
      return Math.min(MAX_UNSEAT_S, straightLimit)
    }
    pts.push([p[0], p[1]])
    hs.push(Math.max(0, h))
  }
  const last = pts[pts.length - 1]
  if (Math.hypot(last[0] - e0[0], last[1] - e0[1]) > 1e-3) {
    pts.push([e0[0], e0[1]])
    hs.push(0)
  }

  const tr = makeTrack(pts)
  const d0 = Math.hypot(pts[0][0] - seatPose.x, pts[0][1] - seatPose.z)
  if (d0 <= UNSEAT_SNAP_M) {
    const walkLen = tr.len + Math.max(0, d0 - STAND_REACH_M)
    const pathLimit = UNSEAT_STAND_MAX_S + walkLen / FLOW_WALK_MPS + FRAME_MARGIN_S
    return Math.min(MAX_UNSEAT_S, pathLimit)
  }

  const prj = projectOn(tr, seatPose.x, seatPose.z)
  const hPose = Math.max(0, seatPose.y - groundFn(seatPose.x, seatPose.z))
  const h0 = heightAt(tr, hs, prj.s)
  const maxDh = Math.max(0, prj.d - STAND_REACH_M) / 3 + 0.02
  const dh = Math.abs(h0 - hPose)
  const snapFail = prj.d > UNSEAT_SNAP_M || dh > maxDh
  const nearEdge = Math.abs(prj.d - UNSEAT_SNAP_M) < 1e-6 || Math.abs(dh - maxDh) < 1e-6

  const tailLen = prj.s > 1e-6 ? Math.max(0, tr.len - prj.s) : tr.len
  const firstD = prj.s > 1e-6 ? prj.d : d0
  const snapLimit = UNSEAT_STAND_MAX_S + (tailLen + Math.max(0, firstD - STAND_REACH_M)) / FLOW_WALK_MPS + FRAME_MARGIN_S
  const raw = nearEdge ? Math.max(snapLimit, straightLimit) : snapFail ? straightLimit : snapLimit
  return Math.min(MAX_UNSEAT_S, raw)
}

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
  const seatPose = { x: 0, y: 0, z: 0, yaw: 0 }
  seatFn(seatPose, { stage: 'landed', rideT: 0, slot: c.slot })
  const limitS = unseatLimitS(c, seatPose, groundFn)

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
  assert.ok(unseatS <= limitS, `${tag} 离座超当例紧上限：${unseatS.toFixed(2)} s > ${limitS.toFixed(2)} s`)
  assert.ok(unseatS <= MAX_UNSEAT_S, `${tag} 离座超总上限：${unseatS.toFixed(2)} s > ${MAX_UNSEAT_S} s`)
}

function recordRun(geo, { slot = 0, auto = true, rideS = 4, groundFn = ground } = {}) {
  const evs = []
  const frames = []
  const seatSlots = []
  const r = createRider(geo, { rideS, auto, onEvent: ev => evs.push(ev) })
  const env = {
    moving: null,
    ground: groundFn,
    seat(out, ctx) {
      seatSlots.push(ctx.slot)
      Object.assign(out, seatOf(ctx.slot))
      return true
    },
  }
  assert.equal(r.join({ x: 0.4, y: groundFn(0.4, 12), z: 12, yaw: 0.3 }, 0), true)
  let admitted = false
  let unseatFrames = 0
  for (let i = 0; i < MAX_FRAMES && r.stage !== 'idle'; i++) {
    if (!admitted && r.stage === 'queue' && r.gap < 1e-6) {
      assert.equal(r.admit(slot), true)
      admitted = true
    }
    const stBefore = r.stage
    r.step(DT, env)
    if (!auto && r.stage === 'load' && r.stageT > 0.5) r.seat(env)
    if (!auto && r.stage === 'landed' && r.stageT > 0.5) r.unseat(env)
    if (stBefore === 'unseating') unseatFrames++
    assertFinitePose(r.pose, `recordRun 帧 ${i} (${r.stage})`)
    frames.push({ st: r.stage, x: r.pose.x, y: r.pose.y, z: r.pose.z, yaw: r.pose.yaw })
  }
  return { evs: evs.join(','), frames, seatSlots, unseatFrames, r }
}

function assertSameFrames(a, b, label) {
  assert.equal(a.evs, EVS, `${label} 事件序列不匹配`)
  assert.equal(a.frames.length, b.frames.length, `${label} 总帧数不一致：${a.frames.length} vs ${b.frames.length}`)
  for (let i = 0; i < a.frames.length; i++) {
    const fa = a.frames[i]
    const fb = b.frames[i]
    assert.equal(fa.st, fb.st, `${label} 帧 ${i} 阶段不一致：${fa.st} vs ${fb.st}`)
    assert.ok(
      fa.x === fb.x && fa.y === fb.y && fa.z === fb.z && fa.yaw === fb.yaw,
      `${label} 帧 ${i} 位姿不一致：${JSON.stringify(fa)} vs ${JSON.stringify(fb)}`,
    )
  }
}

test('模糊几何（60 组 · 玩家环境）：null 占比 ≤ 1/8、loadY=0 覆盖非 null 走线，全流程到达 idle 且离座不超当例紧上限', () => {
  assert.equal(CASES.length, CASE_COUNT)
  const nullCount = CASES.filter(c => c.pts === null).length
  assert.ok(nullCount <= CASE_COUNT / 8, `null 用例过多：${nullCount}/${CASE_COUNT}`)
  assert.ok(CASES.some(c => c.loadY === 0 && c.pts !== null), 'loadY=0 未覆盖非 null 走线')
  for (const kind of KINDS) assert.ok(CASES.some(c => c.kind === kind), `缺少走线类型 ${kind}`)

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

test('模糊几何（60 组 · NPC 环境）：全流程 ≤ 240 s 到达 idle、事件完整、位姿全有限、阶段单调前进且离座不超当例紧上限', () => {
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

test('退化输入有界返回：非正或非有限步长、负数与非有限座位号及空/单点/重复/零长折线均不卡死且位姿有限', () => {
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

  // 非有限队位按 0 处理（join / setSlot 与 slot=0 保持同一 gap）
  const r0 = createRider(BASE, { rideS: 4, auto: true })
  const rBadQueue = createRider(BASE, { rideS: 4, auto: true })
  const startPose = { x: 0.4, y: ground(0.4, 12), z: 12, yaw: 0.3 }
  r0.join(startPose, 0)
  rBadQueue.join(startPose, Number.NaN)
  assert.equal(rBadQueue.gap, r0.gap)
  rBadQueue.setSlot(Number.POSITIVE_INFINITY)
  assert.equal(rBadQueue.gap, r0.gap)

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
  r.join(startPose, 0)
  for (const badDt of [0, -DT, -1, -1e6, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const before = { stage: r.stage, stageT: r.stageT, x: r.pose.x, y: r.pose.y, z: r.pose.z, yaw: r.pose.yaw }
    r.step(badDt, env)
    assert.deepEqual(
      { stage: r.stage, stageT: r.stageT, x: r.pose.x, y: r.pose.y, z: r.pose.z, yaw: r.pose.yaw },
      before,
      `step(${badDt}) 不应改变阶段与位姿`,
    )
  }

  let admitted = false
  let prevOrder = STAGE_ORDER[r.stage]
  for (let i = 0; i < MAX_FRAMES && r.stage !== 'idle'; i++) {
    if (!admitted && r.stage === 'queue' && r.gap < 1e-6) {
      assert.equal(r.admit(-5), true)
      assert.equal(r.slot, 0)
      admitted = true
    }
    const phase = i % 120
    if (phase === 0 || phase === 30 || phase === 60 || phase === 90) {
      const badDt = phase === 0 ? Number.NaN : phase === 30 ? Number.POSITIVE_INFINITY : phase === 60 ? -DT : -1
      const before = { stage: r.stage, stageT: r.stageT, x: r.pose.x, y: r.pose.y, z: r.pose.z, yaw: r.pose.yaw }
      r.step(badDt, env)
      assert.deepEqual(
        { stage: r.stage, stageT: r.stageT, x: r.pose.x, y: r.pose.y, z: r.pose.z, yaw: r.pose.yaw },
        before,
      )
    }
    r.step(DT, env)
    const curOrder = STAGE_ORDER[r.stage]
    assert.ok(curOrder !== undefined && curOrder >= prevOrder)
    prevOrder = curOrder
    assertFinitePose(r.pose, `退化步长 帧 ${i} (${r.stage})`)
  }
  assert.equal(r.stage, 'idle')
  assert.equal(evs.join(','), EVS)

  // admit(NaN / ±Infinity / 负值)：r.slot、seat 回调 ctx.slot 与 unseatPath 收到座位号均为 0
  for (const badSlot of [-5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const unseatSlots = []
    const res = recordRun(
      { ...BASE, unseatPath: s => (unseatSlots.push(s), null) },
      { slot: badSlot },
    )
    assert.equal(res.r.stage, 'idle', `admit(${badSlot}) 未完成全流程`)
    assert.equal(res.r.slot, 0, `admit(${badSlot}) 后 r.slot 应为 0`)
    assert.ok(res.seatSlots.length > 0 && res.seatSlots.every(s => s === 0), `admit(${badSlot}) 座位回调 ctx.slot 应全为 0`)
    assert.deepEqual(unseatSlots, [0], `admit(${badSlot}) 传给 unseatPath 的 slot 应为 0`)
    assert.equal(res.evs, EVS)
  }
})

test('setCap 退化输入：NaN / 非正 / -Infinity 视为无上限逐帧一致，+Infinity 停在队尾位姿有限，随机 cap 扰动全流程有界', () => {
  const env = {
    moving: null,
    ground,
    seat(out, ctx) {
      Object.assign(out, seatOf(ctx.slot))
      return true
    },
  }
  const startPose = { x: 0.4, y: ground(0.4, 12), z: 12, yaw: 0.3 }

  // NaN / ≤0 / -Infinity → 无上限：与从未 setCap 的基准逐帧位姿、gap 逐位一致
  for (const cap of [Number.NaN, 0, -5, Number.NEGATIVE_INFINITY]) {
    const base = createRider(BASE, { rideS: 4, auto: true })
    const r = createRider(BASE, { rideS: 4, auto: true })
    base.join(startPose, 3)
    r.join(startPose, 3)
    r.setCap(cap)
    for (let i = 0; i < 240; i++) {
      base.step(DT, env)
      r.step(DT, env)
      assert.equal(r.gap, base.gap, `setCap(${cap}) 帧 ${i} gap 应与无上限一致`)
      assert.equal(r.pose.x, base.pose.x, `setCap(${cap}) 帧 ${i} x 应与无上限一致`)
      assert.equal(r.pose.z, base.pose.z, `setCap(${cap}) 帧 ${i} z 应与无上限一致`)
      assert.equal(r.pose.yaw, base.pose.yaw, `setCap(${cap}) 帧 ${i} yaw 应与无上限一致`)
    }
  }

  // idle 阶段 setCap 不抛错，join 后 cap 复位为无上限
  const rIdle = createRider(BASE, { rideS: 4, auto: true })
  rIdle.setCap(5)
  assert.equal(rIdle.qArc, Number.POSITIVE_INFINITY)
  rIdle.join(startPose, 0)
  const rPlain = createRider(BASE, { rideS: 4, auto: true })
  rPlain.join(startPose, 0)
  for (let i = 0; i < 120; i++) {
    rIdle.step(DT, env)
    rPlain.step(DT, env)
    assert.equal(rIdle.gap, rPlain.gap, `join 应复位 cap（帧 ${i}）`)
  }

  // +Infinity → 目标压到 s=0（队尾外侧），走不到队头但位姿全有限、不卡阶段
  const rInf = createRider(BASE, { rideS: 4, auto: true })
  rInf.join(startPose, 0)
  rInf.setCap(Number.POSITIVE_INFINITY)
  for (let i = 0; i < 1200; i++) {
    rInf.step(DT, env)
    assertFinitePose(rInf.pose, `setCap(+Infinity) 帧 ${i}`)
    assert.equal(rInf.stage, 'queue')
    assert.ok(Number.isFinite(rInf.qArc) && rInf.qArc >= 0, `qArc 应有限非负（帧 ${i}）`)
  }
  assert.ok(rInf.left > 0.5, 'setCap(+Infinity) 不应走到队头')
  assert.equal(rInf.gap, 0, 'setCap(+Infinity) 停在队尾外侧时 gap 应为 0（不原地踏步）')

  // 随机 cap 扰动（含全部退化值）：位姿恒有限、阶段单调，解除上限后全流程收敛 idle
  const rng = makeRng(20260644)
  const evs = []
  const r = createRider(BASE, { rideS: 4, auto: true, onEvent: ev => evs.push(ev) })
  r.join(startPose, 2)
  const BAD_CAPS = [Number.NaN, 0, -3, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]
  let admitted = false
  let prevOrder = STAGE_ORDER[r.stage]
  for (let i = 0; i < MAX_FRAMES && r.stage !== 'idle'; i++) {
    if (i < 600 && rng.next() < 0.3) {
      r.setCap(rng.bool() ? BAD_CAPS[rng.int(BAD_CAPS.length)] : rng.range(0.5, 30))
    } else if (i === 600) {
      r.setCap(Number.NEGATIVE_INFINITY)
    }
    if (!admitted && r.stage === 'queue' && r.gap < 1e-6) {
      assert.equal(r.admit(1), true)
      admitted = true
    }
    r.step(DT, env)
    const curOrder = STAGE_ORDER[r.stage]
    assert.ok(curOrder !== undefined && curOrder >= prevOrder, `cap 扰动帧 ${i} 阶段回退`)
    prevOrder = curOrder
    assertFinitePose(r.pose, `cap 扰动帧 ${i} (${r.stage})`)
    if (r.stage === 'queue') assert.ok(Number.isFinite(r.qArc) && r.qArc >= 0)
    else assert.equal(r.qArc, Number.POSITIVE_INFINITY)
  }
  assert.equal(r.stage, 'idle', 'cap 扰动后全流程应收敛 idle')
  assert.equal(evs.join(','), EVS)
})

test('退化走线：unseatPath 含 NaN / ±Infinity（x、z、h）时退回直线，与 null 逐帧一致且有界发 platform 并进 exit', () => {
  const baseNull = recordRun({ ...BASE, unseatPath: () => null })
  assert.equal(baseNull.evs, EVS)
  const straightLimit = unseatLimitS({ geo: BASE, loadY: undefined, pts: null }, seatOf(0), ground)

  const badCases = [
    ['x=NaN', [[Number.NaN, -6.5], [3, -5]]],
    ['x=Infinity', [[-0.8, -7.0], [Number.POSITIVE_INFINITY, -6.0], [3, -5]]],
    ['z=NaN', [[-0.8, Number.NaN], [3, -5]]],
    ['z=-Infinity', [[-0.8, -7.0], [1.2, Number.NEGATIVE_INFINITY], [3, -5]]],
    ['h=NaN', [[-0.8, -7.0, Number.NaN], [3, -5]]],
    ['h=Infinity', [[-0.8, -7.0, 0.3], [1.2, -6.0, Number.POSITIVE_INFINITY], [3, -5]]],
  ]

  for (const [label, badPts] of badCases) {
    const res = recordRun({ ...BASE, unseatPath: () => badPts })
    assertSameFrames(res, baseNull, label)
    assert.ok(res.frames.some(f => f.st === 'exit'), `${label} 未进入 exit`)
    const unseatS = res.unseatFrames * DT
    assert.ok(unseatS <= straightLimit, `${label} 离座超时：${unseatS.toFixed(2)} s > ${straightLimit.toFixed(2)} s`)
  }
})

test('退化甲板高：loadY 为 NaN / ±Infinity / 负值时按 0 处理，与不配 loadY 逐帧一致', () => {
  const basePlain = recordRun(BASE)
  assert.equal(basePlain.evs, EVS)

  for (const [label, badLoadY] of [
    ['loadY=NaN', Number.NaN],
    ['loadY=Infinity', Number.POSITIVE_INFINITY],
    ['loadY=-Infinity', Number.NEGATIVE_INFINITY],
    ['loadY=-0.5', -0.5],
  ]) {
    const res = recordRun({ ...BASE, loadY: badLoadY })
    assertSameFrames(res, basePlain, label)
  }
})
