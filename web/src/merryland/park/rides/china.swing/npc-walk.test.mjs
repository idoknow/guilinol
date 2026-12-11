// 疯狂秋千（china.swing）V2-A 线 NPC 纯函数分座与 npcWalk 上下座走线单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { SWING_CYCLE_S } from '../../lands/china/spec.ts'
import { rideMoving } from '../../life/ride-phase.ts'
import { NPC_BOARD_MARGIN_S, NPC_SIT_S, NPC_WALK_MAX_MPS } from '../../play/ride-flow.ts'
import flow from './flow.ts'
import { SWING_EYE, chairMatrix, newSwingFrame, swingFrame, swingLayout } from './kin.ts'
import { SWING_C } from './layout.ts'
import {
  SWING_AISLE_R,
  SWING_LOAD_CLOSE,
  SWING_LOAD_OPEN,
  SWING_NPC_REST_S,
  SWING_UNSEAT_EXIT,
  swingChairIndex,
  swingLoadLeft,
  swingNpcWalk,
  swingSeat,
  swingUnseatPath,
} from './seat.ts'

const DESK = swingLayout(true)
const MOB = swingLayout(false)
const ORIGIN = { x: SWING_C[0], y: 0, z: SWING_C[1] }
const bearing = (x, z) => Math.atan2(x - ORIGIN.x, z - ORIGIN.z)
const aGate = bearing(flow.load[0], flow.load[1])
const WINDOWS = [2, 3]
const OPTS = lay => ({ origin: ORIGIN, lay, load: flow.load, aGate, aIn: aGate, fr: 10.1, pr: 7.9, plat: 0.6 })

function eyeOfChair(t, i, lay, fr, mat, out) {
  swingFrame(t, fr)
  chairMatrix(fr, i, lay, mat)
  out.set(SWING_EYE[0], SWING_EYE[1], SWING_EYE[2]).applyMatrix4(mat)
  return out.set(out.x + ORIGIN.x, out.y + ORIGIN.y, out.z + ORIGIN.z)
}

function pathLenXZ(path) {
  let len = 0
  for (let i = 1; i < path.length; i++) {
    len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])
  }
  return len
}

test('swingLoadLeft 与 rideMoving 停站窗边界互锁', () => {
  for (let k = 0; k <= 2400; k++) {
    const t = k / 10
    const left = swingLoadLeft(t)
    const moving = rideMoving('swing', t)
    assert.ok(Number.isFinite(left) && left >= 0, `t=${t} left 非法: ${left}`)
    if (left > 0.15) assert.equal(moving, false, `t=${t} left=${left} 时不应在转`)
    if (moving) assert.equal(left, 0, `t=${t} 运转中 left 应为 0，实得 ${left}`)
  }

  for (let c = 0; c < 3; c++) {
    const base = c * SWING_CYCLE_S
    assert.equal(swingLoadLeft(base + SWING_LOAD_OPEN - 0.2), 0)
    assert.equal(rideMoving('swing', base + SWING_LOAD_OPEN - 0.2), true)
    assert.ok(swingLoadLeft(base + SWING_LOAD_OPEN + 0.2) > 0.15)
    assert.equal(rideMoving('swing', base + SWING_LOAD_OPEN + 0.2), false)
    assert.ok(swingLoadLeft(base + SWING_LOAD_CLOSE - 0.2) > 0.15)
    assert.equal(rideMoving('swing', base + SWING_LOAD_CLOSE - 0.2), false)
    assert.equal(swingLoadLeft(base + SWING_LOAD_CLOSE + 0.2), 0)
    assert.equal(rideMoving('swing', base + SWING_LOAD_CLOSE + 0.2), true)
  }
})

test('双档两窗全座 board 走线几何、贴座与同窗缓存复用', () => {
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  for (const lay of [DESK, MOB]) {
    const fn = swingSeat(OPTS(lay))
    const total = lay.nOut + lay.nIn
    const prevRef = new Map()
    for (const n of WINDOWS) {
      const t1 = SWING_CYCLE_S * n + 1
      const tRest = SWING_CYCLE_S * n + SWING_NPC_REST_S
      for (let slot = 0; slot < total; slot++) {
        const path = swingNpcWalk.board(slot, t1)
        assert.ok(Array.isArray(path) && path.length >= 8, `n=${n} total=${total} slot=${slot} 点数不足`)
        assert.ok(
          Math.hypot(path[0][0] - flow.load[0], path[0][1] - flow.load[1]) <= 1e-6,
          `n=${n} slot=${slot} 首点偏离 flow.load`,
        )

        const last = path[path.length - 1]
        assert.equal(fn(tRest, seat, fwd, { stage: 'seating', rideT: 0, slot, npc: true }), true)
        assert.ok(
          Math.hypot(last[0] - seat.x, last[1] - seat.z) <= 1e-6,
          `n=${n} slot=${slot} 末点未贴 t=C·n+5 眼位`,
        )

        assert.equal(fn(t1, seat, fwd, { stage: 'seating', rideT: 0, slot, npc: true }), true)
        assert.ok(
          Math.hypot(last[0] - seat.x, last[1] - seat.z) <= 0.05,
          `n=${n} slot=${slot} 末点与 t=C·n+1 眼位偏差超 0.05 m`,
        )

        for (let i = 0; i < path.length; i++) {
          const p = path[i]
          const h = p.length > 2 ? p[2] : 0
          assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(h) && h >= 0, `slot=${slot} 非法点`)
          const r = Math.hypot(p[0] - ORIGIN.x, p[1] - ORIGIN.z)
          if (r <= 7.9) assert.ok(Math.abs(h - 0.6) < 1e-6, `slot=${slot} 台面点 ${i} h=${h} ≠ 0.6`)
        }

        const aisle = path.slice(5, -2)
        assert.ok(aisle.length >= 1, `n=${n} slot=${slot} 缺外环走道点`)
        for (const p of aisle) {
          const r = Math.hypot(p[0] - ORIGIN.x, p[1] - ORIGIN.z)
          assert.ok(Math.abs(r - SWING_AISLE_R) <= 0.01, `n=${n} slot=${slot} 走道半径 ${r.toFixed(4)}`)
        }

        assert.strictEqual(swingNpcWalk.board(slot, t1 + 5), path, `n=${n} slot=${slot} 同窗应返回同一引用`)
        if (prevRef.has(slot)) assert.notStrictEqual(path, prevRef.get(slot), `n=${n} slot=${slot} 换窗后应重建引用`)
        prevRef.set(slot, path)
      }
    }
  }
})

test('NPC 乘坐全程不换椅且不污染玩家状态', () => {
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const exp = new THREE.Vector3()
  const fr = newSwingFrame()
  const mat = new THREE.Matrix4()

  for (const lay of [DESK, MOB]) {
    const fn = swingSeat(OPTS(lay))
    const total = lay.nOut + lay.nIn
    for (const n of WINDOWS) {
      const tSeat = SWING_CYCLE_S * n + 1
      const tRide = SWING_CYCLE_S * n + 40
      const tLand = SWING_CYCLE_S * (n + 1) - 1
      for (let slot = 0; slot < total; slot++) {
        assert.equal(fn(tSeat, seat, fwd, { stage: 'seating', rideT: 0, slot, npc: true }), true)
        let chairIdx = -1
        let bestD = Infinity
        for (let i = 0; i < total; i++) {
          eyeOfChair(tSeat, i, lay, fr, mat, exp)
          const d = seat.distanceTo(exp)
          if (d < bestD) {
            bestD = d
            chairIdx = i
          }
        }
        assert.ok(chairIdx >= 0 && bestD <= 1e-6, `n=${n} slot=${slot} seating 眼位未对应任何吊椅`)

        // 中间不读座（模拟离开视野 > 1.5 s），回来 ride / landed 仍须锁同一把吊椅
        assert.equal(fn(tRide, seat, fwd, { stage: 'ride', rideT: 39, slot, npc: true }), true)
        eyeOfChair(tRide, chairIdx, lay, fr, mat, exp)
        assert.ok(seat.distanceTo(exp) <= 1e-6, `n=${n} slot=${slot} ride 段换椅`)

        assert.equal(fn(tLand, seat, fwd, { stage: 'landed', rideT: SWING_CYCLE_S - 2, slot, npc: true }), true)
        eyeOfChair(tLand, chairIdx, lay, fr, mat, exp)
        assert.ok(seat.distanceTo(exp) <= 1e-6, `n=${n} slot=${slot} landed 段换椅`)

        // 窗边界：乘坐跨进下一窗开窗（tau C−1.95 / C−0.1）、落站后在新窗里（+5 s）都不换椅；开窗早段上座（tau C−1.5）与窗内同椅（C = SWING_CYCLE_S）
        const edges = [
          ['ride', SWING_CYCLE_S * (n + 1) - 1.95],
          ['ride', SWING_CYCLE_S * (n + 1) - 0.1],
          ['landed', SWING_CYCLE_S * (n + 1) + 5],
          ['seating', SWING_CYCLE_S * n - 1.5],
        ]
        for (const [stage, te] of edges) {
          assert.equal(fn(te, seat, fwd, { stage, rideT: 0, slot, npc: true }), true)
          eyeOfChair(te, chairIdx, lay, fr, mat, exp)
          assert.ok(seat.distanceTo(exp) <= 1e-6, `n=${n} slot=${slot} ${stage} t=${te} 窗边界换椅`)
        }
      }
    }
  }

  // 玩家状态隔离：NPC 跨 stage / 跨时刻读座后，玩家同时刻读座与 swingUnseatPath 不变
  const fn = swingSeat(OPTS(DESK))
  const tP = SWING_CYCLE_S * 2 + 1
  assert.equal(fn(tP, seat, fwd, { stage: 'seating', rideT: 0, slot: 0 }), true)
  const eyeA = seat.clone()
  const fwdA = fwd.clone()
  const unseatA = swingUnseatPath(0)
  assert.ok(unseatA)

  assert.equal(fn(tP + 3, seat, fwd, { stage: 'seating', rideT: 3, slot: 0, npc: true }), true)
  assert.equal(fn(tP + 28, seat, fwd, { stage: 'ride', rideT: 28, slot: 0, npc: true }), true)
  assert.equal(fn(tP + SWING_CYCLE_S, seat, fwd, { stage: 'landed', rideT: SWING_CYCLE_S - 2, slot: 0, npc: true }), true)
  assert.ok(swingNpcWalk.board(0, tP + 2))
  assert.ok(swingNpcWalk.unseat(0, tP + SWING_CYCLE_S))

  assert.deepEqual(swingUnseatPath(0), unseatA)
  assert.equal(fn(tP, seat, fwd, { stage: 'seating', rideT: 0, slot: 0 }), true)
  assert.ok(seat.distanceTo(eyeA) <= 1e-6, 'NPC 读座后玩家眼位被污染')
  assert.ok(fwd.distanceTo(fwdA) <= 1e-6, 'NPC 读座后玩家视线被污染')
  assert.deepEqual(swingUnseatPath(0), unseatA)
})

test('双档两窗全座 unseat 走线贴座、达出口与同窗缓存复用', () => {
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  for (const lay of [DESK, MOB]) {
    const fn = swingSeat(OPTS(lay))
    const total = lay.nOut + lay.nIn
    const prevRef = new Map()
    for (const n of WINDOWS) {
      const tLand = SWING_CYCLE_S * (n + 1) - 1
      const tRest = SWING_CYCLE_S * (n + 1) + SWING_NPC_REST_S
      for (let slot = 0; slot < total; slot++) {
        const path = swingNpcWalk.unseat(slot, tLand)
        assert.ok(Array.isArray(path) && path.length >= 6, `n=${n} total=${total} slot=${slot} 点数不足`)

        assert.equal(fn(tRest, seat, fwd, { stage: 'landed', rideT: SWING_CYCLE_S + 4, slot, npc: true }), true)
        assert.ok(
          Math.hypot(path[0][0] - seat.x, path[0][1] - seat.z) <= 1e-6,
          `n=${n} slot=${slot} 首点未贴 t=C·(n+1)+5 眼位`,
        )

        assert.equal(fn(tLand, seat, fwd, { stage: 'landed', rideT: SWING_CYCLE_S - 2, slot, npc: true }), true)
        assert.ok(
          Math.hypot(path[0][0] - seat.x, path[0][1] - seat.z) <= 0.35,
          `n=${n} slot=${slot} 首点与 t=C·(n+1)−1 眼位偏差超 0.35 m`,
        )

        assert.ok(Math.abs((path[0][2] ?? 0) - 0.6) < 1e-6, `n=${n} slot=${slot} 首点 h ≠ 0.6`)
        const last = path[path.length - 1]
        assert.ok(
          Math.hypot(last[0] - SWING_UNSEAT_EXIT[0], last[1] - SWING_UNSEAT_EXIT[1]) <= 1e-6,
          `n=${n} slot=${slot} 末点未落 SWING_UNSEAT_EXIT`,
        )
        assert.equal(last[2] ?? 0, 0, `n=${n} slot=${slot} 末点 h ≠ 0`)

        assert.strictEqual(swingNpcWalk.unseat(slot, tRest), path, `n=${n} slot=${slot} 同窗应返回同一引用`)
        if (prevRef.has(slot)) assert.notStrictEqual(path, prevRef.get(slot), `n=${n} slot=${slot} 换窗后应重建引用`)
        prevRef.set(slot, path)
      }
    }
  }
})

test('上座可达：双档 20 窗全座从开窗起限速内走得完（不会有人在上座点永远等不上）', t => {
  // 等在上座点的 NPC 开窗第一帧就开走（left = 窗长 − 1 帧）；限速内走不完的座位会让这位每一窗都上不去（座位只按 slot 与窗定）
  const winS = SWING_CYCLE_S - SWING_LOAD_OPEN + SWING_LOAD_CLOSE
  const leftAtOpen = winS - 1 / 60
  const budgetS = leftAtOpen - NPC_SIT_S - NPC_BOARD_MARGIN_S
  for (const [name, lay] of [['desk', DESK], ['mobile', MOB]]) {
    swingSeat(OPTS(lay))
    const total = lay.nOut + lay.nIn
    const lens = []
    let worst = 0
    for (let n = 0; n < 20; n++) {
      const tOpen = SWING_CYCLE_S * n - (SWING_CYCLE_S - SWING_LOAD_OPEN) + 1 / 60
      for (let slot = 0; slot < total; slot++) {
        const path = swingNpcWalk.board(slot, tOpen)
        assert.ok(path)
        const len = pathLenXZ(path)
        lens.push(len)
        worst = Math.max(worst, len / budgetS)
        assert.ok(len <= NPC_WALK_MAX_MPS * budgetS, `${name} n=${n} slot=${slot} 走线 ${len.toFixed(2)} m 超开窗限速可达 ${(NPC_WALK_MAX_MPS * budgetS).toFixed(2)} m`)
      }
    }
    const sorted = [...lens].sort((a, b) => a - b)
    t.diagnostic(
      `china.swing ${name}（${total} 座 × 20 窗）：min=${sorted[0].toFixed(2)} m, median=${sorted[sorted.length >> 1].toFixed(2)} m, max=${sorted[sorted.length - 1].toFixed(2)} m, 开窗起所需最高步速 ${worst.toFixed(2)} m/s（上限 ${NPC_WALK_MAX_MPS}）`,
    )
  }
})

test('swingChairIndex：非整数 slot 取整、非有限 slot 与空布局给 NaN（Carbon R1）', () => {
  for (const lay of [swingLayout(true), swingLayout(false)]) {
    const bi = lay.nOut + Math.min(2, Math.max(0, lay.nIn - 1))
    for (const s of [0, 1, 2, 5, 17, lay.nOut, lay.nOut + lay.nIn + 3]) {
      assert.equal(swingChairIndex(lay, 3, bi, s + 0.7), swingChairIndex(lay, 3, bi, s), `slot ${s} + 0.7`)
    }
    assert.ok(Number.isInteger(swingChairIndex(lay, 3, bi, 2.5)))
    assert.ok(Number.isNaN(swingChairIndex(lay, 3, bi, Number.NaN)))
    assert.ok(Number.isNaN(swingChairIndex(lay, 3, bi, Number.POSITIVE_INFINITY)))
    assert.ok(Number.isNaN(swingChairIndex({ ...lay, nOut: 0, nIn: 0 }, 0, 0, 1)))
  }
})
