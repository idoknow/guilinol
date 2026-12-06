// IDOK-644 V2 NPC 真座位起身走线、甲板脚高 h、离站闩按真实落座时长 rider.seatS 回归单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf } from '../dress/enclosure.ts'
import { flowGeoExtra, npcBoardEnd, NPC_SIT_S, NPC_WALK_MPS, rideDuration, rideMovingHook } from '../play/ride-flow.ts'
import { bindJourney, journeyNpcMoving, journeyNpcWalk, NPC_DEP_S } from '../rides/west.journey/seat.ts'
import { npcSeatOf, readRiderSeat, SEAT_FLOOR_M, SEAT_STAND_EYE_M } from './seated.ts'
import { createCrowdSim } from './sim.ts'

const DT = 0.1

/** 真园区里某个流程项目的围合 / 迷宫 / 上客路（同 sim-board.test.mjs），flow 配置用项目自己的 flow.ts。 */
async function ride(id) {
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  let cfg = {}
  try {
    cfg = (await import(`../rides/${id}/flow.ts`)).default ?? {}
  } catch {}
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows: new Map([[id, cfg]]) })
  const a = attractions.find(x => x.id === id)
  const geo = riderGeoOf(enc.get(id), mazes.get(id))
  const dests = [
    { id, at: a.entrance, weight: 30, kind: 'attraction', queue: geo.queue, capacity: a.capacity, rounds: 2, cycleS: a.cycleS, land: a.land, flow: { geo, rideS: rideDuration(a.cycleS) } },
    { id: 'linger', at: [a.entrance[0] + 30, a.entrance[1]], weight: 1, kind: 'linger', land: a.land },
  ]
  return { a, geo, paths, dests, rideS: rideDuration(a.cycleS) }
}

/** 确定性步进 sim（同步推进外部 clock）；onStage 在阶段切换时调，onFrame 在每帧 step 后调。 */
function run(sim, focus, seconds, clock, onStage, onFrame) {
  const n = sim.agents.length
  const last = new Array(n).fill(null)
  const steps = Math.round(seconds / DT)
  for (let k = 0; k < steps; k++) {
    sim.step(DT, focus, 0)
    clock.t += DT
    for (let i = 0; i < n; i++) {
      const st = sim.flowStage(i)
      if (st !== last[i]) {
        onStage?.(k, clock.t, i, last[i], st)
        last[i] = st
      }
    }
    onFrame?.(k, clock.t)
  }
}

test('(a) loadY 项目 NPC 等座 / 离座走线脚高 = 甲板高', async () => {
  const id = 'dream.flying'
  const { geo, paths, dests } = await ride(id)
  const [bx, bz] = geo.board[geo.board.length - 1]
  const [ex, ez] = geo.exitPath[0]
  const mid = Math.hypot(ex - bx, ez - bz) >= 0.5
    ? [(bx + ex) * 0.5, (bz + ez) * 0.5, 0.4]
    : [bx + 1, bz, 0.4]
  const cachedPath = [[bx, bz, 0.4], mid, [ex, ez, 0.4]]
  flowGeoExtra.set(id, {
    loadY: 0.4,
    unseatPath: () => cachedPath,
  })
  try {
    const clock = { t: 0 }
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 2644, rideClock: () => clock.t })
    const focus = [geo.arch.x, geo.arch.z]
    const n = sim.agents.length
    const prevExitH = new Float64Array(n).fill(NaN)
    const buf = { id: '', stage: '', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0, h: 0 }
    const loadSeen = new Set()
    const unseatSeen = new Set()
    const exitSeen = new Set()

    run(sim, focus, 600, clock, null, k => {
      for (let i = 0; i < n; i++) {
        const info = sim.flowSeat(i, buf)
        if (!info) {
          prevExitH[i] = NaN
          continue
        }
        if (info.stage === 'load') {
          loadSeen.add(i)
          assert.ok(Math.abs(info.h - 0.4) <= 1e-6, `k=${k} i=${i} load h=${info.h}`)
        } else if (info.stage === 'unseating') {
          if (Math.hypot(info.x - bx, info.z - bz) > 0.05) {
            unseatSeen.add(i)
            assert.ok(Math.abs(info.h - 0.4) <= 1e-6, `k=${k} i=${i} unseating h=${info.h}`)
          }
        }
        if (info.stage === 'exit') {
          exitSeen.add(i)
          assert.ok(info.h <= 0.4 + 1e-6, `k=${k} i=${i} exit h=${info.h} > 0.4`)
          if (Number.isFinite(prevExitH[i])) {
            assert.ok(info.h <= prevExitH[i] + 1e-6, `k=${k} i=${i} exit h 上升 ${prevExitH[i]} -> ${info.h}`)
          }
          prevExitH[i] = info.h
        } else {
          prevExitH[i] = NaN
        }
      }
    })

    assert.ok(loadSeen.size >= 1, `load 采样不足: ${loadSeen.size}`)
    assert.ok(unseatSeen.size >= 1, `unseating 采样不足: ${unseatSeen.size}`)
    assert.ok(exitSeen.size >= 1, `exit 采样不足: ${exitSeen.size}`)
  } finally {
    flowGeoExtra.delete(id)
  }
})

test('(b) readRiderSeat 兜底：站台端脚高带 h', () => {
  const id = 'dream.flying'
  flowGeoExtra.delete(id)
  try {
    const resolve = (_id, _t, eye, fwd) => {
      eye.set(10, 3.0, 5)
      fwd.set(0, 0, 1)
      return true
    }
    const ground = () => 0.2
    const eye = new Vector3()
    const fwd = new Vector3()
    const ctx = { stage: 'seating', rideT: 0, slot: 0, npc: true, pose: 'sit' }

    const infoSeat = { id, stage: 'seating', rideT: 0, slot: 0, stageT: 0, x: 12, z: 5, h: 0.4 }
    assert.equal(readRiderSeat(infoSeat, resolve, 0, eye, fwd, ctx, ground), true)
    assert.ok(Math.abs(eye.y - (0.2 + 0.4 + 1.6)) <= 1e-9, `seating eye.y=${eye.y}`)

    const infoUnseat = { id, stage: 'unseating', rideT: 0, slot: 0, stageT: 10, x: 12, z: 5, h: 0.4 }
    assert.equal(readRiderSeat(infoUnseat, resolve, 0, eye, fwd, ctx, ground), true)
    assert.ok(Math.abs(eye.y - (0.2 + 0.4 + 1.6)) <= 1e-9, `unseating eye.y=${eye.y}`)
  } finally {
    flowGeoExtra.delete(id)
  }
})

test('(c) NPC 起身点 = 登记座位、全程连续', async () => {
  // c1：npcSeatOf 纯函数校验
  const eye = new Vector3()
  const fwd = new Vector3()
  const out = { x: 0, y: 0, z: 0, yaw: 0.5 }
  let seen = null
  const fnSit = (t, e, f, c) => {
    assert.equal(t, 5)
    seen = { npc: c.npc, slot: c.slot, stage: c.stage }
    e.set(10, 2.0, 5)
    f.set(1, 0, 0)
    return true
  }
  assert.equal(npcSeatOf(fnSit, 'dream.flying', { stage: 'landed', rideT: 0, slot: 3 }, 5, () => 0.2, eye, fwd, out), true)
  assert.equal(seen.npc, true)
  assert.equal(seen.slot, 3)
  assert.equal(seen.stage, 'landed')
  assert.equal(out.x, 10)
  assert.equal(out.z, 5)
  assert.ok(Math.abs(out.y - (2.0 - SEAT_FLOOR_M - 0.2)) <= 1e-9, `sit out.y=${out.y}`)
  assert.ok(Math.abs(out.yaw - Math.atan2(-1, -0)) <= 1e-9, `sit out.yaw=${out.yaw}`)

  out.yaw = 1.23
  const fnStand = (_t, e, f, c) => {
    c.pose = 'stand'
    e.set(10, 2.0, 5)
    f.set(0, 0, 0)
    return true
  }
  assert.equal(npcSeatOf(fnStand, 'dream.flying', { stage: 'landed', rideT: 0, slot: 3 }, 5, () => 0.2, eye, fwd, out), true)
  assert.ok(Math.abs(out.y - (2.0 - SEAT_STAND_EYE_M - 0.2)) <= 1e-9, `stand out.y=${out.y}`)
  assert.equal(out.yaw, 1.23)

  assert.equal(npcSeatOf(() => false, 'dream.flying', { stage: 'landed', rideT: 0, slot: 0 }, 5, () => 0.2, eye, fwd, out), false)
  assert.equal(npcSeatOf(fnSit, 'dream.flying', { stage: 'landed', rideT: 0, slot: 0 }, NaN, () => 0.2, eye, fwd, out), false)

  // c2：集成验证真座位落座 / 停稳 / 离座全程连续无瞬移
  const id = 'mantuoluo.cruise'
  const { geo, paths, dests } = await ride(id)
  const b = geo.board
  const end = b[b.length - 1]
  const prev = b[b.length - 2] ?? [end[0] - 1, end[1]]
  let dx = end[0] - prev[0]
  let dz = end[1] - prev[1]
  const dl = Math.hypot(dx, dz) || 1
  dx /= dl
  dz /= dl
  const nx = -dz
  const nz = dx
  const seatXZ = slot => {
    const off = 2 + (slot % 4)
    return [end[0] + nx * off, end[1] + nz * off]
  }
  const [ex, ez] = geo.exitPath[0]
  const unseatCache = new Map()
  const fnCruise = (_t, e, f, c) => {
    const [sx, sz] = seatXZ(c?.slot ?? 0)
    e.set(sx, 1.6, sz)
    f.set(dx, 0, dz)
    return true
  }
  flowGeoExtra.set(id, {
    npcSeat: (o, c, t) => npcSeatOf(fnCruise, id, c, t, () => 0, eye, fwd, o),
    unseatPath: slot => {
      let p = unseatCache.get(slot)
      if (!p) {
        const [sx, sz] = seatXZ(slot)
        p = [[sx, sz, 0.4], [ex, ez]]
        unseatCache.set(slot, p)
      }
      return p
    },
  })
  try {
    const clock = { t: 0 }
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 2644, rideClock: () => clock.t })
    const focus = [geo.arch.x, geo.arch.z]
    const n = sim.agents.length
    const prevStage = new Array(n).fill(null)
    const prevX = new Float64Array(n).fill(NaN)
    const prevZ = new Float64Array(n).fill(NaN)
    const chain = new Int8Array(n)
    const doneSet = new Set()
    const buf = { id: '', stage: '', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0, h: 0 }
    const isChecked = st => st === 'seating' || st === 'landed' || st === 'unseating'

    run(
      sim,
      focus,
      400,
      clock,
      (_k, _t, i, _old, st) => {
        if (st === 'seating') chain[i] = 1
        else if (st === 'ride' && chain[i] === 1) chain[i] = 2
        else if (st === 'landed' && chain[i] === 2) chain[i] = 3
        else if (st === 'unseating' && chain[i] === 3) chain[i] = 4
        else if (st === 'exit' && chain[i] === 4) {
          chain[i] = 5
          doneSet.add(i)
        } else if (st === null || st === 'queue') chain[i] = 0
      },
      k => {
        for (let i = 0; i < n; i++) {
          const info = sim.flowSeat(i, buf)
          const st = info ? info.stage : null
          if (info) {
            if (st === 'landed') {
              const [sx, sz] = seatXZ(info.slot)
              const err = Math.hypot(info.x - sx, info.z - sz)
              assert.ok(err <= 1e-6, `k=${k} i=${i} landed 偏离座位 err=${err}`)
            }
            if (isChecked(st) && isChecked(prevStage[i]) && Number.isFinite(prevX[i])) {
              const stepM = Math.hypot(info.x - prevX[i], info.z - prevZ[i])
              assert.ok(stepM <= 0.5, `k=${k} i=${i} ${prevStage[i]}->${st} 位移过大 stepM=${stepM}`)
            }
            prevX[i] = info.x
            prevZ[i] = info.z
          } else {
            prevX[i] = NaN
            prevZ[i] = NaN
          }
          prevStage[i] = st
        }
      },
    )

    assert.ok(doneSet.size >= 3, `完整走完流程人数不足: ${doneSet.size}`)
  } finally {
    flowGeoExtra.delete(id)
  }
})

test('(d) 离站闩：共用载具放班时全班都已坐好', async () => {
  const id = 'mantuoluo.cruise'
  const { geo, paths, dests } = await ride(id)
  const [bx, bz] = geo.board[geo.board.length - 1]
  const walkCache = new Map()
  const seatSOf = slot => (3 + (slot % 4)) / NPC_WALK_MPS + NPC_SIT_S
  flowGeoExtra.set(id, {
    npcWalk: {
      board: slot => {
        let pts = walkCache.get(slot)
        if (!pts) {
          const half = (3 + (slot % 4)) * 0.5
          pts = [
            [bx, bz, 0],
            [bx + half, bz, 0],
            [bx + half, bz + half, 0],
          ]
          walkCache.set(slot, pts)
        }
        return pts
      },
      unseat: () => null,
    },
  })
  try {
    const clock = { t: 0 }
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 2644, rideClock: () => clock.t })
    const focus = [geo.arch.x, geo.arch.z]
    const n = sim.agents.length
    const prevStageT = new Float64Array(n).fill(NaN)
    const prevSlot = new Int32Array(n).fill(-1)
    const buf = { id: '', stage: '', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0, h: 0 }
    const starts = []

    run(
      sim,
      focus,
      1500,
      clock,
      (k, t, i, old, st) => {
        if (old === 'seating' && st === 'ride') {
          const info = sim.flowSeat(i, buf)
          const slot = info ? info.slot : prevSlot[i]
          starts.push({ k, t, i, slot, prevStageT: prevStageT[i], seatS: seatSOf(slot) })
        }
      },
      () => {
        for (let i = 0; i < n; i++) {
          const info = sim.flowSeat(i, buf)
          if (info) {
            prevStageT[i] = info.stageT
            prevSlot[i] = info.slot
          } else {
            prevStageT[i] = NaN
            prevSlot[i] = -1
          }
        }
      },
    )

    const groups = []
    for (const ev of starts) {
      const g = groups[groups.length - 1]
      if (!g || ev.t - g[g.length - 1].t >= 40) groups.push([ev])
      else g.push(ev)
    }

    for (const g of groups) {
      const f0 = g[0].k
      for (const ev of g) {
        assert.equal(ev.k, f0, `同班进 ride 帧号不一致: ${ev.k} !== ${f0} (i=${ev.i}, slot=${ev.slot})`)
        assert.ok(
          ev.prevStageT >= ev.seatS - DT - 1e-6,
          `进 ride 前一帧未坐稳: prevStageT=${ev.prevStageT} < seatS-DT=${ev.seatS - DT} (i=${ev.i}, slot=${ev.slot})`,
        )
      }
    }

    const multi = groups.filter(g => g.length >= 2)
    assert.ok(multi.length >= 3, `多人班次不足: ${multi.length}`)
  } finally {
    flowGeoExtra.delete(id)
  }
})

test('(e) 旅程无玩家：真园区 sim 里 NPC 不坐不开的车，发车时全员已坐好', async () => {
  const id = 'west.journey'
  const { geo, paths, dests } = await ride(id)
  const Y = 0.3
  const arc = (cx, cz, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n
    return [cx + Math.sin(a) * r, Y, cz + Math.cos(a) * r]
  })
  const raw = [
    [9.0, Y, 2.4],
    ...arc(-10, 1.2, 1.2, 0, -Math.PI, 6),
    ...arc(8.2, -1.2, 1.2, 0, Math.PI, 6),
    ...arc(-10, -3.5, 1.1, 0, -Math.PI, 6),
    ...arc(10.4, -3.8, 0.8, Math.PI, Math.PI / 2, 3),
    ...arc(10.4, 1.6, 0.8, Math.PI / 2, 0, 3),
  ]
  const TRACK = raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3)
  const SITE = new Matrix4().makeRotationY(Math.PI / 2).setPosition(234.6, 0, -15.6)

  const tr = bindJourney(SITE, TRACK)
  flowGeoExtra.set(id, { npcWalk: journeyNpcWalk })
  rideMovingHook.set(id, journeyNpcMoving)
  npcBoardEnd.delete(id)
  try {
    const clock = { t: 0 }
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 3644, rideClock: () => clock.t })
    const focus = [geo.arch.x, geo.arch.z]
    const n = sim.agents.length
    const buf = { id: '', stage: '', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0, h: 0 }
    let prevMoving = false
    let pendingCheck = false
    let departures = 0
    let rideStarts = 0
    let rideEnds = 0

    run(
      sim,
      focus,
      900,
      clock,
      (_k, t, i, old, st) => {
        const tPrev = t - DT
        if (old === 'seating' && st === 'ride') {
          // 钩子从本期期首（NPC_DEP_S 前）报在开：进 ride 必须在班期内，且车 NPC_DEP_S 内真开走（不在不开的停站车里干坐）
          assert.equal(journeyNpcMoving(0, tPrev), true, `NPC 在班期外开乘: i=${i} t=${tPrev.toFixed(2)}`)
          assert.equal(tr.moving(tPrev + NPC_DEP_S + 0.5), true, `NPC 在停站车里开乘: i=${i} t=${tPrev.toFixed(2)}`)
          rideStarts++
        } else if (old === 'ride' && st !== 'ride') {
          assert.equal(tr.moving(tPrev), false, `车没回站就下: i=${i} t=${tPrev.toFixed(2)}`)
          rideEnds++
        }
      },
      (_k, t) => {
        const tPrev = t - DT
        const movingNow = tr.moving(tPrev)
        if (pendingCheck) {
          let seating = 0
          for (let i = 0; i < n; i++) {
            const info = sim.flowSeat(i, buf)
            if (info && info.id === id && info.stage === 'seating') seating++
          }
          assert.equal(seating, 0, `发车后仍有 NPC 在走线上座: ${seating} 人 (t=${tPrev.toFixed(2)})`)
          pendingCheck = false
        }
        if (!prevMoving && movingNow) {
          departures++
          pendingCheck = true
        }
        prevMoving = movingNow
      },
    )

    assert.ok(departures >= 3, `发车次数不足: ${departures}`)
    assert.ok(rideStarts >= 6, `上车开乘次数不足: ${rideStarts}`)
    assert.ok(rideEnds >= 3, `回站下车次数不足: ${rideEnds}`)
  } finally {
    flowGeoExtra.delete(id)
    rideMovingHook.delete(id)
    npcBoardEnd.delete(id)
  }
})

test('(f) 登记 npcSeat、无 npcWalk 的项目：渲染端 readRiderSeat 上下座全程连续', async () => {
  const id = 'mantuoluo.cruise'
  const { geo, paths, dests } = await ride(id)
  const b = geo.board
  const end = b[b.length - 1]
  const prev = b[b.length - 2] ?? [end[0] - 1, end[1]]
  let dx = end[0] - prev[0]
  let dz = end[1] - prev[1]
  const dl = Math.hypot(dx, dz) || 1
  dx /= dl
  dz /= dl
  const nx = -dz
  const nz = dx
  const seatXZ = slot => {
    const off = 2 + (slot % 4)
    return [end[0] + nx * off, end[1] + nz * off]
  }
  const [ex, ez] = geo.exitPath[0]
  const unseatCache = new Map()
  const fnCruise = (_t, e, f, c) => {
    const [sx, sz] = seatXZ(c?.slot ?? 0)
    e.set(sx, 1.6, sz)
    f.set(dx, 0, dz)
    return true
  }
  const ground = () => 0
  const seatEye = new Vector3()
  const seatFwd = new Vector3()
  const eye = new Vector3()
  const fwd = new Vector3()
  const rctx = { stage: 'seating', rideT: 0, slot: 0, npc: true, pose: 'sit' }
  const resolve = (_id, t, e, f, c) => fnCruise(t, e, f, c)

  flowGeoExtra.set(id, {
    npcSeat: (o, c, t) => npcSeatOf(fnCruise, id, c, t, ground, seatEye, seatFwd, o),
    unseatPath: slot => {
      let p = unseatCache.get(slot)
      if (!p) {
        const [sx, sz] = seatXZ(slot)
        p = [[sx, sz, 0.4], [ex, ez]]
        unseatCache.set(slot, p)
      }
      return p
    },
  })
  try {
    const clock = { t: 0 }
    const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 2644, rideClock: () => clock.t })
    const focus = [geo.arch.x, geo.arch.z]
    const n = sim.agents.length
    const prevStage = new Array(n).fill(null)
    const prevX = new Float64Array(n).fill(NaN)
    const prevZ = new Float64Array(n).fill(NaN)
    const chain = new Int8Array(n)
    const doneSet = new Set()
    const buf = { id: '', stage: '', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0, h: 0 }
    const isChecked = st => st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating' || st === 'exit'

    run(
      sim,
      focus,
      400,
      clock,
      (_k, _t, i, _old, st) => {
        if (st === 'seating') chain[i] = 1
        else if (st === 'ride' && chain[i] === 1) chain[i] = 2
        else if (st === 'landed' && chain[i] === 2) chain[i] = 3
        else if (st === 'unseating' && chain[i] === 3) chain[i] = 4
        else if (st === 'exit' && chain[i] === 4) {
          chain[i] = 5
          doneSet.add(i)
        } else if (st === null || st === 'queue') chain[i] = 0
      },
      (k, t) => {
        for (let i = 0; i < n; i++) {
          const info = sim.flowSeat(i, buf)
          const st = info ? info.stage : null
          let rx = NaN
          let rz = NaN
          if (info) {
            if (readRiderSeat(info, resolve, t, eye, fwd, rctx, ground)) {
              rx = eye.x
              rz = eye.z
            } else if (Number.isFinite(info.x) && Number.isFinite(info.z)) {
              rx = info.x
              rz = info.z
            }
          }
          if (isChecked(st) && isChecked(prevStage[i]) && Number.isFinite(rx) && Number.isFinite(prevX[i])) {
            const stepM = Math.hypot(rx - prevX[i], rz - prevZ[i])
            // 渲染端落座固定 0.8 s（seatWalkU，改前同口径）：远座 5 m 的 smoothstep 峰速 1.5 × 5 / 0.8 m/s，
            // 加 sim 位姿同向走 FLOW 3 m/s，单帧上限 (9.375 + 3) × DT ≈ 1.24 m；其余阶段按步速 ≤ 0.5 m（无瞬移）
            const lim = prevStage[i] === 'seating' && st === 'seating' ? 1.25 : 0.5
            assert.ok(stepM <= lim, `k=${k} i=${i} ${prevStage[i]}->${st} 渲染点位移过大 stepM=${stepM}`)
          }
          prevX[i] = rx
          prevZ[i] = rz
          prevStage[i] = st
        }
      },
    )

    assert.ok(doneSet.size >= 3, `完整走完流程人数不足: ${doneSet.size}`)
  } finally {
    flowGeoExtra.delete(id)
  }
})
