// 梦幻旅程（west.journey）无玩家 NPC 班期发车、离站闩、空车停站与起身锁站台单测（确定性步进 DT = 1/30）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { SEAT_STAND_EYE_M, readRiderSeat, riderSeats } from '../../life/seated.ts'
import {
  NPC_STAND_S,
  createRider,
  flowGeoExtra,
  npcBoardEnd,
  rideMovingHook,
  walkLine,
  walkLineAt,
  withFlowGeo,
} from '../../play/ride-flow.ts'
import flow from './flow.ts'
import {
  JOURNEY_UNSEAT_EXIT,
  NPC_DEP_S,
  NPC_LEFT_MAX_S,
  NPC_PERIOD_S,
  bindJourney,
  journeyNpcMoving,
  journeyNpcWalk,
} from './seat.ts'

const ID = 'west.journey'
const DT = 1 / 30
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
const SITE = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(234.6, 0, -15.6)

const [LX, LZ] = flow.load
const [EX, EZ] = JOURNEY_UNSEAT_EXIT
const makeGeo = () => ({
  queue: [[LX + 2, LZ], [LX + 6, LZ]],
  arch: { x: LX + 6, z: LZ, yaw: 0 },
  board: [[LX + 2, LZ], [LX, LZ]],
  exitPath: [[EX, EZ], [EX + 4, EZ], [EX + 8, EZ]],
  exitGate: [EX + 4, EZ],
})

const clean = () => {
  flowGeoExtra.delete(ID)
  npcBoardEnd.delete(ID)
  rideMovingHook.delete(ID)
}

/** 确定性跑一批无玩家 NPC，返回各骑手阶段轨迹与发车统计。 */
function runNpcBatch(admitTimes, maxT = 200) {
  clean()
  const tr = bindJourney(SITE, TRACK)
  flowGeoExtra.set(ID, { npcWalk: journeyNpcWalk })
  const geo = withFlowGeo(makeGeo(), ID)
  const n = admitTimes.length
  const stages = Array.from({ length: n }, () => [])
  const rideMoved = Array(n).fill(false)
  const rideStartN = Array(n).fill(0)
  const rideEndN = Array(n).fill(0)
  const admitted = Array(n).fill(false)
  let curT = 0

  const riders = admitTimes.map((_, slot) => {
    const r = createRider(geo, {
      rideS: 40,
      auto: true,
      walkMps: 1.4,
      onEvent(ev) {
        if (ev === 'ride-start') {
          assert.equal(
            tr.moving(curT) || journeyNpcMoving(slot, curT) === true,
            true,
            `slot ${slot} ride-start @t=${curT.toFixed(2)} 不应在停站车里开乘`,
          )
          rideStartN[slot]++
        } else if (ev === 'ride-end') {
          assert.equal(tr.moving(curT), false, `slot ${slot} ride-end @t=${curT.toFixed(2)} 车未回站`)
          rideEndN[slot]++
        }
      },
    })
    r.join({ x: LX + 6, y: 0, z: LZ, yaw: 0 }, 0)
    return r
  })

  const env = {
    seat: () => false,
    moving: null,
    ground: () => 0,
    now: 0,
  }
  const steps = Math.round(maxT / DT)
  let prevMoving = false
  let departures = 0
  const departViolations = []

  for (let step = 1; step <= steps; step++) {
    curT = step * DT
    const movingNow = tr.moving(curT)
    const isDepart = !prevMoving && movingNow
    prevMoving = movingNow
    if (isDepart) departures++

    for (let i = 0; i < n; i++) {
      const r = riders[i]
      env.now = curT
      env.moving = journeyNpcMoving(i, curT)
      if (!admitted[i] && curT >= admitTimes[i] && r.stage === 'queue' && r.gap < 1e-6) {
        r.admit(i)
        admitted[i] = true
      }
      r.step(DT, env)
      const seq = stages[i]
      if (seq[seq.length - 1] !== r.stage) seq.push(r.stage)
      if (r.stage === 'ride' && movingNow) rideMoved[i] = true
      if (isDepart && r.stage === 'seating' && r.stageT < r.seatS - 1e-6) {
        departViolations.push(`t=${curT.toFixed(2)} slot=${i} stageT=${r.stageT.toFixed(3)}<seatS=${r.seatS.toFixed(3)}`)
      }
    }
  }

  return { tr, stages, rideMoved, rideStartN, rideEndN, admitted, departures, departViolations }
}

test('1) 无玩家：NPC 进 ride 时车真开、车回站才下', () => {
  try {
    const admits = Array.from({ length: 6 }, (_, i) => 5 + 2 * i)
    const { stages, rideMoved, rideStartN, rideEndN, admitted, departures } = runNpcBatch(admits, 200)
    assert.ok(departures >= 1, `无玩家班期应至少发车 1 次，实得 ${departures}`)
    for (let i = 0; i < admits.length; i++) {
      assert.equal(admitted[i], true, `slot ${i} 未入站`)
      const idx = stages[i].indexOf('seating')
      assert.ok(idx >= 0, `slot ${i} 未进 seating：${stages[i].join('→')}`)
      assert.deepEqual(
        stages[i].slice(idx, idx + 5),
        ['seating', 'ride', 'landed', 'unseating', 'exit'],
        `slot ${i} 阶段流转不完整：${stages[i].join('→')}`,
      )
      assert.equal(rideMoved[i], true, `slot ${i} ride 段内编组从未开动`)
      assert.ok(rideStartN[i] >= 1, `slot ${i} 未触发 ride-start`)
      assert.ok(rideEndN[i] >= 1, `slot ${i} 未触发 ride-end`)
    }
  } finally {
    clean()
  }
})

test('2) 发车瞬间没人还在走', () => {
  try {
    // 同 1) 常规 6 人批次
    const base = runNpcBatch(Array.from({ length: 6 }, (_, i) => 5 + 2 * i), 200)
    assert.ok(base.departures >= 1, '常规批次应至少发车 1 次')
    assert.deepEqual(base.departViolations, [], `常规批次发车瞬间有人仍在走：${base.departViolations.join('; ')}`)

    // 紧窗口批次：踩点提速上车与来不及改等下一班均不得在发车时滞留走线
    const tight = runNpcBatch([5, 50, 53, 56], 200)
    assert.ok(tight.departures >= 1, '紧窗口批次应至少发车 1 次')
    assert.deepEqual(tight.departViolations, [], `紧窗口发车瞬间有人仍在走：${tight.departViolations.join('; ')}`)
  } finally {
    clean()
  }
})

test('3) 空车不跑', () => {
  try {
    clean()
    const tr = bindJourney(SITE, TRACK)
    const steps = Math.round(300 / DT)
    for (let i = 0; i <= steps; i++) {
      const t = i * DT
      assert.equal(tr.moving(t), false, `空车 t=${t.toFixed(2)} 不应开动`)
      assert.equal(journeyNpcMoving(0, t), false, `空车 t=${t.toFixed(2)} hook 应报停站`)
    }
  } finally {
    clean()
  }
})

test('4) 起身锁在站台、不被玩家这一趟带走', () => {
  const ground = () => 0
  const slot = 5
  const t0 = 100
  const P0 = new THREE.Vector3()
  const E = new THREE.Vector3()
  const tmpF = new THREE.Vector3()
  const wa = { x: 0, z: 0, h: 0, dx: 0, dz: 0 }
  const pEye = new THREE.Vector3()
  const pFwd = new THREE.Vector3()
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const exp = new THREE.Vector3()
  const liveEye = new THREE.Vector3()
  const pCtx = { stage: 'seating', rideT: 0, slot: 0 }
  const liveCtx = { stage: 'ride', rideT: 30, slot, npc: true }
  const ctx = { stage: 'landed', rideT: 0, slot, npc: true, pose: 'sit' }
  const info = { id: ID, stage: 'unseating', rideT: 30, slot, stageT: 0, x: Number.NaN, z: Number.NaN, h: 0 }

  try {
    for (const s0 of [0, 1, 2, 4, 8]) {
      clean()
      const tr = bindJourney(SITE, TRACK)
      flowGeoExtra.set(ID, { npcWalk: journeyNpcWalk })
      const resolve = riderSeats(new Map([[ID, tr.seat]]), undefined)

      // 玩家尚未发车前读 slot 5 停站 landed 眼位 P0
      assert.equal(tr.seat(0, P0, tmpF, { stage: 'landed', rideT: 0, slot, npc: true }), true)

      const uLine = walkLine(journeyNpcWalk.unseat(slot, t0))
      assert.ok(uLine)
      walkLineAt(uLine, 0, wa)
      E.set(wa.x, ground(wa.x, wa.z) + wa.h + SEAT_STAND_EYE_M, wa.z)

      // 玩家提前 10 s 开始 seating，确保到 t0 走位早已走完、dep 取最小 0.3 s
      pCtx.stage = 'seating'
      pCtx.rideT = 0
      for (let i = -300; i < 0; i++) {
        assert.equal(tr.seat(t0 + i / 30, pEye, pFwd, pCtx), true)
      }
      npcBoardEnd.delete(ID)

      // 玩家进 ride，读出 dep 后按 1/30 s 推进到发车后 s0 … s0 + 0.5
      pCtx.stage = 'ride'
      pCtx.rideT = 0
      assert.equal(tr.seat(t0, pEye, pFwd, pCtx), true)
      assert.ok(Number.isFinite(tr.run.start), `s0=${s0} 玩家 run.start 应为有限值`)
      const dep = tr.run.dep
      assert.ok(dep >= 0.3 - 1e-9 && dep <= 0.6 + 1e-9, `s0=${s0} 玩家 dep 应落在 0.3–0.6 s，实得 ${dep}`)

      const winStart = t0 + dep + s0
      const preSteps = Math.max(0, Math.ceil((dep + s0) * 30 - 1e-9))
      for (let step = 1; step < preSteps; step++) {
        pCtx.rideT = step / 30
        assert.equal(tr.seat(t0 + step / 30, pEye, pFwd, pCtx), true)
      }

      for (let i = 0; i <= 15; i++) {
        const st = i / 30
        const t = winStart + st
        pCtx.rideT = t - t0
        assert.equal(tr.seat(t, pEye, pFwd, pCtx), true)

        ctx.stage = 'landed'
        ctx.rideT = 0
        ctx.slot = slot
        ctx.npc = true
        ctx.pose = 'sit'
        info.stageT = st
        assert.equal(readRiderSeat(info, resolve, t, eye, fwd, ctx, ground), true)
        const u = Math.min(1, Math.max(0, st / NPC_STAND_S))
        const k = u * u * (3 - 2 * u)
        exp.lerpVectors(P0, E, k)
        assert.ok(
          eye.distanceTo(exp) <= 1e-6,
          `s0=${s0} 起身帧 i=${i} (st=${st.toFixed(3)}) 被车带偏 ${eye.distanceTo(exp)}`,
        )

        if (s0 >= 1) {
          assert.equal(tr.seat(t, liveEye, tmpF, liveCtx), true)
          const drift = liveEye.distanceTo(P0)
          assert.ok(
            drift > 0.05,
            `s0=${s0} 起身帧 i=${i} (st=${st.toFixed(3)}) 活座距 P0 仅 ${drift.toFixed(4)} m，应 > 0.05 m`,
          )
        }
      }

      const tEnd = winStart + 0.5
      assert.equal(tr.moving(tEnd), true, `s0=${s0} 起身窗末 t=${tEnd.toFixed(2)} 时编组应已开动`)
      // 验证活座确实已随车移离 P0，起身段锁在停站位姿
      assert.equal(tr.seat(tEnd, liveEye, tmpF, liveCtx), true)
      assert.ok(liveEye.distanceTo(P0) > 0, `s0=${s0} 车已开动时活座应离开 P0`)
    }
  } finally {
    clean()
  }
})

test('5) left 纯时间表', () => {
  const left = journeyNpcWalk.left
  assert.equal(typeof left, 'function')

  const steps = Math.round(240 / DT)
  for (let i = 0; i <= steps; i++) {
    const v = left(i * DT)
    assert.ok(Number.isFinite(v), `left(${(i * DT).toFixed(2)}) 非有限`)
    assert.ok(v >= 0 && v <= 26.2, `left(${(i * DT).toFixed(2)})=${v} 越界 [0, 26.2]`)
  }

  for (const k of [0, 1, 2, 5]) {
    const v10 = left(k * NPC_PERIOD_S + 10)
    assert.equal(v10, 0, `k=${k} t+10 离下次发车 50.6 s > 上座窗 30 s，应给 0，实得 ${v10}`)
    const v31 = left(k * NPC_PERIOD_S + 31)
    assert.ok(Math.abs(v31 - 26.2) <= 1e-9, `k=${k} t+31 开窗后应被夹到 26.2，实得 ${v31}`)

    const v40 = left(k * NPC_PERIOD_S + 40)
    assert.ok(Math.abs(v40 - 20.6) <= 1e-9, `k=${k} t+40 应为 20.6，实得 ${v40}`)

    const vPre = left(k * NPC_PERIOD_S + 0.2)
    assert.ok(Math.abs(vPre - (NPC_DEP_S - 0.2)) <= 1e-9, `k=${k} 发车前应剩 0.4 s，实得 ${vPre}`)
  }

  assert.equal(left(Number.NaN), 0)
  assert.equal(left(Number.POSITIVE_INFINITY), 0)
  assert.equal(left(Number.NEGATIVE_INFINITY), 0)
})

test('6) 玩家坐着没下车（landed）时 NPC 期次不发车', () => {
  const pEye = new THREE.Vector3()
  const pFwd = new THREE.Vector3()
  const pCtx = { stage: 'seating', rideT: 0, slot: 0 }

  try {
    clean()
    const tr = bindJourney(SITE, TRACK)
    flowGeoExtra.set(ID, { npcWalk: journeyNpcWalk })

    // 玩家先 seating 若干帧，再进 ride 走完一趟回站
    let step = 0
    const seatSteps = Math.round(1 / DT)
    for (; step < seatSteps; step++) {
      assert.equal(tr.seat(step * DT, pEye, pFwd, pCtx), true)
    }

    const tRide0 = step * DT
    pCtx.stage = 'ride'
    let moved = false
    let returned = false
    const rideMaxStep = step + Math.round(60 / DT)
    for (; step <= rideMaxStep; step++) {
      const t = step * DT
      pCtx.rideT = t - tRide0
      assert.equal(tr.seat(t, pEye, pFwd, pCtx), true)
      const mv = tr.moving(t)
      if (mv) moved = true
      else if (moved) {
        returned = true
        break
      }
    }
    assert.equal(moved, true, '玩家这一趟应开动')
    assert.equal(returned, true, '玩家这一趟应在 60 s 内回站')

    const tLand = step * DT
    const pDep = tr.run.start + tr.run.dep
    assert.ok(tLand > pDep, `回站时刻 ${tLand.toFixed(2)} 应晚于发车时刻 ${pDep.toFixed(2)}`)
    // 模拟回站后有 NPC 上过座（晚于玩家这一趟发车时刻）
    npcBoardEnd.set(ID, tLand + 1)

    // 玩家 landed 持续读座 >= 2 个 NPC_PERIOD_S：不能把没下车的玩家开走
    pCtx.stage = 'landed'
    pCtx.rideT = 0
    const landedEndStep = step + Math.ceil((2 * NPC_PERIOD_S + 5) / DT)
    for (step++; step <= landedEndStep; step++) {
      const t = step * DT
      assert.equal(tr.seat(t, pEye, pFwd, pCtx), true)
      assert.equal(tr.moving(t), false, `玩家 landed 未下车时 t=${t.toFixed(2)} 不应发车`)
      assert.notEqual(journeyNpcMoving(0, t), true, `玩家 landed 未下车时 t=${t.toFixed(2)} hook 不应报开动`)
    }

    // 停止玩家读座超过 1.5 s 后，下一个 NPC 期次应恢复正常发车（非永久封死）
    const tStop = landedEndStep * DT
    const nextK = Math.floor((tStop + 2) / NPC_PERIOD_S) + 1
    const tNextDep = nextK * NPC_PERIOD_S + NPC_DEP_S + 0.5
    assert.ok(tNextDep - tStop > 1.5, '下一期发车检验点距停读座应超过 1.5 s')
    assert.equal(tr.moving(tNextDep), true, `玩家离开后下期 t=${tNextDep.toFixed(2)} 应正常发车`)
  } finally {
    clean()
  }
})
