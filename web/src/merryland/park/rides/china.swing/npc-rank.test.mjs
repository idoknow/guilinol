// 疯狂秋千（china.swing）真实入口几何下的上座排座单测：
// 走线长度圈内单调、前 30% 近座步速 ≤ 2.0 m/s、玩家与 NPC 同窗不撞椅、换窗重排缓存一致。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { getPathQuery } from '../../core/paths.ts'
import { SWING_CYCLE_S } from '../../lands/china/spec.ts'
import { npcBoardMps } from '../../play/ride-flow.ts'
import flow from './flow.ts'
import { swingLayout } from './kin.ts'
import { SWING_LOAD_OPEN, swingNpcWalk, swingSeat } from './seat.ts'

const SITE = MLD_SITES.swing
const ORIGIN = { x: SITE.x, y: 0, z: SITE.z }
const FR = SITE.r - 0.2
const PR = 7.9
const WINDOWS = [2, 3, 4, 5]
const TIERS = [
  ['desktop', true],
  ['mobile', false],
]

/** 复刻 lands/china/rides.ts 的入口支路穿圆方位（局部 atan2(x, z)）。 */
function spurBearing(ref, radius) {
  const g = getPathQuery().graph
  const n = g.nodes.find(q => q.kind === 'entrance' && q.ref === ref)
  if (!n) return null
  for (const eid of g.adjacency[n.id]) {
    const e = g.edges[eid]
    const pts = (e.a === n.id ? [...e.points].reverse() : e.points).map(q => [q[0] - SITE.x, q[1] - SITE.z])
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1]
      const [bx, bz] = pts[i]
      const ra = Math.hypot(ax, az)
      const rb = Math.hypot(bx, bz)
      if (ra < radius || rb > radius) continue
      const u = ra === rb ? 0 : (ra - radius) / (ra - rb)
      return Math.atan2(ax + (bx - ax) * u, az + (bz - az) * u)
    }
  }
  return null
}

function pathLenXZ(path) {
  let len = 0
  for (let i = 1; i < path.length; i++) {
    len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])
  }
  return len
}

const aGate = spurBearing('swing', FR)
const aIn = spurBearing('swing', PR) ?? aGate

test('真实几何下每窗上座走线圈内长度单调、吊椅互异、近座步速 ≤ 2.0 m/s 且换窗缓存一致', t => {
  assert.ok(aGate !== null && Number.isFinite(aGate), '应取到秋千真实闸口方位 aGate')
  assert.ok(aIn !== null && Number.isFinite(aIn), '应取到秋千真实进口方位 aIn')

  const fwd = new THREE.Vector3()
  for (const [tier, desktop] of TIERS) {
    const lay = swingLayout(desktop)
    const nChairs = lay.nOut + lay.nIn
    const seatFn = swingSeat({ origin: ORIGIN, lay, load: flow.load, aGate, aIn, fr: FR, pr: PR, plat: 0.6 })

    for (const w of WINDOWS) {
      const tOpen = w * SWING_CYCLE_S + SWING_LOAD_OPEN + 0.01
      const left = swingNpcWalk.left(tOpen)
      assert.ok(left > 10, `${tier} 窗 ${w} 开窗剩余时间应 > 10 s，实际 ${left}`)

      const paths = new Array(nChairs)
      const lens = new Float64Array(nChairs)
      const eyes = new Array(nChairs)
      for (let slot = 0; slot < nChairs; slot++) {
        const p = swingNpcWalk.board(slot, tOpen)
        assert.ok(p && p.length >= 2, `${tier} 窗 ${w} slot ${slot} 应返回有效上座走线`)
        // 同窗再读应命中缓存且与排座一致
        assert.equal(swingNpcWalk.board(slot, tOpen), p, `${tier} 窗 ${w} slot ${slot} 同窗应命中同一路径引用`)
        assert.equal(swingNpcWalk.board(slot, tOpen + 3), p, `${tier} 窗 ${w} slot ${slot} 同窗稍后应命中同一路径引用`)
        paths[slot] = p
        lens[slot] = pathLenXZ(p)

        const eye = new THREE.Vector3()
        assert.equal(seatFn(tOpen, eye, fwd, { stage: 'seating', slot, npc: true }), true)
        eyes[slot] = eye
      }

      // 超出座数回绕到同把吊椅
      assert.equal(swingNpcWalk.board(nChairs, tOpen), paths[0], `${tier} 窗 ${w} 超出座数应回绕到 slot 0`)

      // 外圈与内圈各自走线水平长度非递减
      for (let k = 1; k < lay.nOut; k++) {
        assert.ok(
          lens[k] >= lens[k - 1] - 1e-6,
          `${tier} 窗 ${w} 外圈 slot ${k} (${lens[k].toFixed(4)} m) 短于 slot ${k - 1} (${lens[k - 1].toFixed(4)} m)`,
        )
      }
      for (let k = lay.nOut + 1; k < nChairs; k++) {
        assert.ok(
          lens[k] >= lens[k - 1] - 1e-6,
          `${tier} 窗 ${w} 内圈 slot ${k} (${lens[k].toFixed(4)} m) 短于 slot ${k - 1} (${lens[k - 1].toFixed(4)} m)`,
        )
      }

      // 各 slot 落的吊椅两两不同（NPC 眼位间距 > 0.3 m）
      for (let i = 0; i < nChairs; i++) {
        for (let j = i + 1; j < nChairs; j++) {
          const d = eyes[i].distanceTo(eyes[j])
          assert.ok(d > 0.3, `${tier} 窗 ${w} slot ${i} 与 ${j} 吊椅眼位过近 (${d.toFixed(3)} m)`)
        }
      }

      // 近座前 30% 步速 ≤ 2.0 m/s；远座真实几何下有的一窗走不完（闸口在支路侧、单入口 + 12 s 窗的几何上限），只记数不断言
      const topOut = Math.ceil(0.3 * lay.nOut)
      const topIn = Math.ceil(0.3 * lay.nIn)
      let maxOutTop = 0
      let maxInTop = 0
      let maxAll = 0
      let late = 0
      for (let slot = 0; slot < nChairs; slot++) {
        const v = npcBoardMps(lens[slot], left)
        if (!Number.isFinite(v)) {
          late++
          continue
        }
        if (v > maxAll) maxAll = v
        if (slot < topOut) {
          if (v > maxOutTop) maxOutTop = v
          assert.ok(v <= 2.0, `${tier} 窗 ${w} 外圈近座 slot ${slot} 步速 ${v.toFixed(3)} m/s > 2.0`)
        } else if (slot >= lay.nOut && slot < lay.nOut + topIn) {
          if (v > maxInTop) maxInTop = v
          assert.ok(v <= 2.0, `${tier} 窗 ${w} 内圈近座 slot ${slot} 步速 ${v.toFixed(3)} m/s > 2.0`)
        }
      }
      const inTag = topIn > 0 ? `${maxInTop.toFixed(3)}` : 'n/a'
      t.diagnostic(
        `${tier} win=${w} outTop30Max=${maxOutTop.toFixed(3)} m/s inTop30Max=${inTag} m/s allMax(可达)=${maxAll.toFixed(3)} m/s 一窗走不完=${late}`,
      )
    }
  }
})

test('同窗 seating 时玩家 slot 0 与 NPC slot 1..nChairs-1 眼位不撞椅', () => {
  assert.ok(aGate !== null && Number.isFinite(aGate))
  assert.ok(aIn !== null && Number.isFinite(aIn))

  const pSeat = new THREE.Vector3()
  const pFwd = new THREE.Vector3()
  const nSeat = new THREE.Vector3()
  const nFwd = new THREE.Vector3()

  for (const [tier, desktop] of TIERS) {
    const lay = swingLayout(desktop)
    const nChairs = lay.nOut + lay.nIn
    const seatFn = swingSeat({ origin: ORIGIN, lay, load: flow.load, aGate, aIn, fr: FR, pr: PR, plat: 0.6 })

    for (const w of WINDOWS) {
      const tOpen = w * SWING_CYCLE_S + SWING_LOAD_OPEN + 0.01
      // 玩家在开窗时刻进入 seating，按 dt = 1 s 确定性步进 8 s（> MAX_DUR_S = 7 s，仍在 12 s 窗内）完成上座走位落座
      for (let step = 0; step <= 8; step++) {
        assert.equal(seatFn(tOpen + step, pSeat, pFwd, { stage: 'seating', slot: 0 }), true)
      }
      const tSettle = tOpen + 8

      // 与同 slot NPC 落同一把椅，且与其余所有 NPC 眼位间距 > 0.3 m
      assert.equal(seatFn(tSettle, nSeat, nFwd, { stage: 'seating', slot: 0, npc: true }), true)
      assert.ok(
        pSeat.distanceTo(nSeat) < 1e-6,
        `${tier} 窗 ${w} 玩家与 NPC slot 0 应同椅，偏差 ${pSeat.distanceTo(nSeat).toFixed(4)} m`,
      )
      for (let slot = 1; slot < nChairs; slot++) {
        assert.equal(seatFn(tSettle, nSeat, nFwd, { stage: 'seating', slot, npc: true }), true)
        const d = pSeat.distanceTo(nSeat)
        assert.ok(d > 0.3, `${tier} 窗 ${w} 玩家 slot 0 与 NPC slot ${slot} 撞椅 (${d.toFixed(3)} m)`)
      }
    }
  }
})

test('玩家落座后切 ride、窗内卡顿 > 1.5 s 重读座不换椅、不撞 NPC；t 非有限返回 false', () => {
  assert.ok(aGate !== null && Number.isFinite(aGate))
  assert.ok(aIn !== null && Number.isFinite(aIn))

  const eyeSettled = new THREE.Vector3()
  const eyeHitch = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const nSeat = new THREE.Vector3()
  const nFwd = new THREE.Vector3()

  for (const [tier, desktop] of TIERS) {
    const lay = swingLayout(desktop)
    const nChairs = lay.nOut + lay.nIn
    const opts = { origin: ORIGIN, lay, load: flow.load, aGate, aIn, fr: FR, pr: PR, plat: 0.6 }

    for (const w of WINDOWS) {
      const tOpen = w * SWING_CYCLE_S + SWING_LOAD_OPEN + 0.01
      const tCheck = tOpen + 9

      // 对照组：落座后切 ride，每步 ≤ 1 s 步进至 tOpen + 9（> MAX_DUR_S = 7 s，仍在 12 s 窗内），不触发 fresh
      const seatFn = swingSeat(opts)
      for (const dt of [0, 0.5]) {
        assert.equal(seatFn(tOpen + dt, eyeSettled, fwd, { stage: 'seating', slot: 0 }), true)
      }
      for (const dt of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
        assert.equal(seatFn(tOpen + dt, eyeSettled, fwd, { stage: 'ride', slot: 0 }), true)
      }

      // 卡顿组：同参数独立实例，+3 → +5.5 卡顿 2.5 s 触发 fresh，之后 ≤ 1 s 步进至 tOpen + 9
      const seatFn2 = swingSeat(opts)
      for (const dt of [0, 0.5]) {
        assert.equal(seatFn2(tOpen + dt, eyeHitch, fwd, { stage: 'seating', slot: 0 }), true)
      }
      for (const dt of [1, 2, 3, 5.5, 6.5, 7.5, 8.5, 9]) {
        assert.equal(seatFn2(tOpen + dt, eyeHitch, fwd, { stage: 'ride', slot: 0 }), true)
      }

      const drift = eyeHitch.distanceTo(eyeSettled)
      assert.ok(
        drift < 1e-6,
        `${tier} 窗 ${w} 窗内卡顿 > 1.5 s 重读座不应换椅，眼位偏差 ${drift.toFixed(4)} m`,
      )

      for (let slot = 1; slot < nChairs; slot++) {
        assert.equal(seatFn2(tCheck, nSeat, nFwd, { stage: 'seating', slot, npc: true }), true)
        const d = eyeHitch.distanceTo(nSeat)
        assert.ok(d > 0.3, `${tier} 窗 ${w} 卡顿后玩家 slot 0 与 NPC slot ${slot} 撞椅 (${d.toFixed(3)} m)`)
      }

      assert.equal(
        seatFn2(Number.NaN, nSeat, nFwd, { stage: 'ride', slot: 0 }),
        false,
        `${tier} 窗 ${w} t=NaN 应返回 false`,
      )
      assert.equal(
        seatFn2(Infinity, nSeat, nFwd, { stage: 'ride', slot: 0 }),
        false,
        `${tier} 窗 ${w} t=Infinity 应返回 false`,
      )
      assert.equal(
        seatFn2(-Infinity, nSeat, nFwd, { stage: 'ride', slot: 0 }),
        false,
        `${tier} 窗 ${w} t=-Infinity 应返回 false`,
      )
    }
  }
})
