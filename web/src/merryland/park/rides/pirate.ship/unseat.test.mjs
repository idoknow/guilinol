// 海盗船 V2 离座走线（shipUnseatPath）：40 座全走北台 → 西端台阶下船至出口，通用验收 + 脚踩实物 + 零交叉断言。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { PIRATE_CYCLE, pirateAngle, rideHeightK } from '../../life/ride-phase.ts'
import { checkUnseat, flowWorld } from '../../play/unseat-check.mjs'
import flow from './flow.ts'
import {
  SHIP_ROW_FLOOR,
  SHIP_UNSEAT_EXIT,
  shipBoardLocal,
  shipSeat,
  shipSeatFor,
  shipSeatList,
  shipStopLeft,
  shipUnseatPath,
} from './seat.ts'

function segX(a, b, c, d) {
  const rx = b[0] - a[0]
  const ry = b[1] - a[1]
  const sx = d[0] - c[0]
  const sy = d[1] - c[1]
  const den = rx * sy - ry * sx
  if (Math.abs(den) <= 1e-12) return false
  const qx = c[0] - a[0]
  const qy = c[1] - a[1]
  const t = (qx * sy - qy * sx) / den
  const u = (qx * ry - qy * rx) / den
  const eps = 1e-9
  return (
    (t > eps && t < 1 - eps && u >= -eps && u <= 1 + eps) ||
    (u > eps && u < 1 - eps && t >= -eps && t <= 1 + eps)
  )
}

function pointSegDist(px, pz, a, b) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len2 = dx * dx + dz * dz
  if (len2 <= 1e-12) return Math.hypot(px - a[0], pz - a[1])
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / len2))
  return Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz))
}

function pointPolyDist(px, pz, poly) {
  let best = Infinity
  for (let i = 1; i < poly.length; i++) {
    const d = pointSegDist(px, pz, poly[i - 1], poly[i])
    if (d < best) best = d
  }
  return best
}

test('海盗船 unseatPath：工厂未调用前返回 null', () => {
  assert.equal(shipUnseatPath(0), null)
})

test('海盗船 unseatPath：40 座全走北台 → 西端台阶下船至出口，通用验收与几何断言通过', { timeout: 180000 }, async () => {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  const inv = plat.clone().invert()
  const fn = shipSeat(shipPose, plat, KEEL, true, flow.load ?? null)

  // 工厂刚登记、尚未采帧（lastT 非有限数）时回落 null
  assert.equal(shipUnseatPath(0), null)

  assert.ok(Array.isArray(flow.unload) && flow.unload.length >= 2, 'flow.unload 缺失')
  assert.ok(
    Math.hypot(flow.unload[0] - SHIP_UNSEAT_EXIT[0], flow.unload[1] - SHIP_UNSEAT_EXIT[1]) < 1e-3,
    `flow.unload=${flow.unload} 与 SHIP_UNSEAT_EXIT=${SHIP_UNSEAT_EXIT} 不一致`,
  )
  const exitL = new THREE.Vector3(SHIP_UNSEAT_EXIT[0], 0, SHIP_UNSEAT_EXIT[1]).applyMatrix4(inv)
  assert.ok(
    Math.hypot(exitL.x - -9.6, exitL.z - -5.95) < 0.05,
    `SHIP_UNSEAT_EXIT 局部 (${exitL.x.toFixed(3)}, ${exitL.z.toFixed(3)}) 偏离 (-9.6, -5.95)`,
  )

  const tStop = PIRATE_CYCLE.cycle * 3 + 40
  assert.ok(Math.abs(pirateAngle(tStop)) < 1e-9, 'tStop 时船应停稳')
  assert.ok(shipStopLeft(tStop) > 0, 'tStop 应在停稳窗内')

  const list = shipSeatList()
  assert.equal(list.length, 40)
  const slots = Array.from({ length: list.length }, (_, i) => i)
  const seats = slots.map(slot => {
    const seat = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
    return { x: seat.x, y: seat.y, z: seat.z, yaw: Math.atan2(fwd.x, fwd.z) }
  })

  const pt = new THREE.Vector3()
  for (const slot of slots) {
    const p1 = shipUnseatPath(slot)
    const p2 = shipUnseatPath(slot)
    assert.ok(Array.isArray(p1) && p1.length >= 2, `slot ${slot} 未返回折线`)
    assert.deepEqual(p1, p2)

    for (const p of p1) {
      const h = p.length > 2 ? p[2] : 0
      assert.ok(Number.isFinite(h) && h >= 0, `slot ${slot} 高度异常 ${h}`)
    }
    const s0 = seats[slot]
    assert.ok(Math.hypot(p1[0][0] - s0.x, p1[0][1] - s0.z) < 1e-6, `slot ${slot} 首点未与座位眼位重合`)

    const ref = shipSeatFor(list, slot)
    const hj = 1.0 + SHIP_ROW_FLOOR[ref.j]
    assert.ok(Math.abs((p1[0][2] ?? 0) - hj) <= 0.02, `slot ${slot} 首点高 ${p1[0][2]} 偏离 ${hj}`)

    const last = p1[p1.length - 1]
    assert.equal(last[2] ?? 0, 0, `slot ${slot} 末点高不为 0`)
    assert.ok(Math.hypot(last[0] - SHIP_UNSEAT_EXIT[0], last[1] - SHIP_UNSEAT_EXIT[1]) < 1e-6)

    for (let i = 1; i < p1.length - 1; i++) {
      pt.set(p1[i][0], 0, p1[i][1]).applyMatrix4(inv)
      assert.ok(
        pt.z >= -6.7 && pt.z <= -2.3 && pt.x >= -9.7 && pt.x <= 7.3,
        `slot ${slot} 中间点 #${i} 局部 (${pt.x.toFixed(3)}, ${pt.z.toFixed(3)}) 越界`,
      )
    }
  }

  await checkUnseat('pirate.ship', shipUnseatPath, {
    slots,
    seatAt: slot => seats[slot],
    decks: [{ kind: 'box', x: 82, z: -32.325, hw: 7.2, hd: 1.025, rot: 0 }],
  })
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', () => {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const slot = 0
  const t0 = PIRATE_CYCLE.cycle * 3 + 40
  let t1 = PIRATE_CYCLE.cycle * 3 + 20
  for (let dt = 0; dt < 10; dt += 0.5) {
    if (Math.abs(pirateAngle(PIRATE_CYCLE.cycle * 3 + 15 + dt)) > 0.2) {
      t1 = PIRATE_CYCLE.cycle * 3 + 15 + dt
      break
    }
  }
  assert.ok(Math.abs(pirateAngle(t1)) > 0.2, 't1 时船应在摆动中')

  const fn = shipSeat(shipPose, plat, KEEL, true, flow.load ?? null)
  assert.equal(fn(t0, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
  const ref = shipUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(shipUnseatPath(slot, t0), ref)

  assert.equal(fn(t1, seat, fwd, { stage: 'ride', rideT: 15, slot }), true)
  assert.notDeepEqual(shipUnseatPath(slot), ref)
  assert.deepEqual(shipUnseatPath(slot, t0), ref)

  // 工厂重建后不调 SeatFn（lastT = NaN）
  shipSeat(shipPose, plat, KEEL, true, flow.load ?? null)
  assert.equal(shipUnseatPath(slot), null)
  assert.deepEqual(shipUnseatPath(slot, t0), ref)
})

function registerPirateBound() {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  return shipSeat(shipPose, plat, KEEL, true, flow.load ?? null)
}

function assertFiniteShipPath(path, label) {
  assert.ok(Array.isArray(path) && path.length >= 2 && path.length <= 32, `${label} 折线点数异常: ${path?.length}`)
  for (let i = 0; i < path.length; i++) {
    const p = path[i]
    assert.ok(Array.isArray(p) && p.length >= 2, `${label} 点 #${i} 格式异常`)
    const h = p.length > 2 ? p[2] : 0
    assert.ok(
      Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(h) && h >= 0,
      `${label} 点 #${i} 坐标或高度非法: ${String(p)}`,
    )
  }
}

function assertNullOrFiniteShipPath(path, label) {
  if (path === null) return
  assertFiniteShipPath(path, label)
}

function assertPathClose(actual, expected, eps, label) {
  assert.equal(actual.length, expected.length, `${label} 折线点数不一致: ${actual.length} !== ${expected.length}`)
  for (let i = 0; i < expected.length; i++) {
    const a = actual[i]
    const e = expected[i]
    const ah = a.length > 2 ? a[2] : 0
    const eh = e.length > 2 ? e[2] : 0
    const dx = Math.abs(a[0] - e[0])
    const dz = Math.abs(a[1] - e[1])
    const dh = Math.abs(ah - eh)
    assert.ok(
      dx <= eps && dz <= eps && dh <= eps,
      `${label} 点 #${i} 偏差超限: Δ=(${dx}, ${dz}, ${dh}) > ${eps}`,
    )
  }
}

test('海盗船 unseatPath 退化时刻：非有限时刻返回 null，0 与 1e9 有界返回且单次耗时低于 50ms', () => {
  const fn = registerPirateBound()
  const tStop = PIRATE_CYCLE.cycle * 3 + 40
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot: 0 }), true)

  for (const badT of [NaN, Infinity, -Infinity]) {
    assert.equal(shipUnseatPath(0, badT), null, `t=${badT} 应返回 null`)
  }

  for (const t of [1e9, 0]) {
    const t0 = performance.now()
    const path = shipUnseatPath(0, t)
    const dt = performance.now() - t0
    assert.ok(dt < 50, `t=${t} 单次耗时 ${dt.toFixed(2)}ms 超出 50ms`)
    assertNullOrFiniteShipPath(path, `t=${t}`)
  }
})

test('海盗船 unseatPath 越界座位号：非有限返回 null，有限越界按取整取模回绕且与对应整数座逐点一致', () => {
  const fn = registerPirateBound()
  const tStop = PIRATE_CYCLE.cycle * 3 + 40
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot: 0 }), true)

  for (const badSlot of [NaN, Infinity, -Infinity]) {
    assert.equal(shipUnseatPath(badSlot, tStop), null, `slot=${badSlot} 应返回 null`)
  }

  const total = shipSeatList().length
  for (const slot of [-1, total, 1e9, 2.5]) {
    const path = shipUnseatPath(slot, tStop)
    const wrapped = ((Math.floor(slot) % total) + total) % total
    const expected = shipUnseatPath(wrapped, tStop)
    assertFiniteShipPath(path, `slot=${slot}`)
    assertFiniteShipPath(expected, `wrapped=${wrapped}`)
    assert.deepEqual(path, expected, `slot=${slot} 应回绕到整数座 ${wrapped}`)
  }
})

test('海盗船 unseatPath 多周期停稳：连续三周期同相位全座确定、跨周期逐点一致、全点有限且末点落在出口', () => {
  const fn = registerPirateBound()
  const tStop = PIRATE_CYCLE.cycle * 3 + 40
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot: 0 }), true)

  const total = shipSeatList().length
  const times = [tStop, tStop + PIRATE_CYCLE.cycle, tStop + PIRATE_CYCLE.cycle * 2]
  const basePaths = new Array(total)

  for (let k = 0; k < times.length; k++) {
    const t = times[k]
    for (let slot = 0; slot < total; slot++) {
      const p1 = shipUnseatPath(slot, t)
      const p2 = shipUnseatPath(slot, t)
      assertFiniteShipPath(p1, `t=${t} slot=${slot}`)
      assert.deepEqual(p1, p2, `t=${t} slot=${slot} 两次调用结果不一致`)
      if (k === 0) basePaths[slot] = p1
      else assertPathClose(p1, basePaths[slot], 1e-6, `k=${k} t=${t} slot=${slot}`)
      if (SHIP_UNSEAT_EXIT) {
        const last = p1[p1.length - 1]
        assert.ok(Math.hypot(last[0] - SHIP_UNSEAT_EXIT[0], last[1] - SHIP_UNSEAT_EXIT[1]) <= 1e-3, `t=${t} slot=${slot} 末点偏离出口`)
      }
    }
  }
})

test('海盗船下船脚踩实物：40 座离座走线每 0.1 m 采样，离地点全落在船舱 / 北台 / 平台口 / 台阶踏面上，无空隙隐形坡', () => {
  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  const inv = plat.clone().invert()
  const tStop = PIRATE_CYCLE.cycle * 3 + 40

  const list = shipSeatList()
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const pt = new THREE.Vector3()
  const fails = []
  const pushFail = msg => {
    if (fails.length < 20) fails.push(msg)
  }
  const tread = lx => (2.9 * (Math.max(0, Math.min(15, Math.floor((lx + 9.0) / 0.3))) + 1)) / 16

  for (const desk of [true, false]) {
    const fn = shipSeat(shipPose, plat, KEEL, desk, flow.load ?? null)

    for (let slot = 0; slot < list.length; slot++) {
      assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true, `desk=${desk} slot ${slot} 读座失败`)
      const p = shipUnseatPath(slot)
      assert.ok(Array.isArray(p) && p.length >= 2, `desk=${desk} slot ${slot} 未返回折线`)

      let gapRun = 0
      let prevInGap = false
      let prevX = 0
      let prevZ = 0
      let sampleIdx = 0

      for (let s = 0; s < p.length - 1; s++) {
        const a = p[s]
        const b = p[s + 1]
        const ax = a[0]
        const az = a[1]
        const ah = a.length > 2 ? a[2] : 0
        const bx = b[0]
        const bz = b[1]
        const bh = b.length > 2 ? b[2] : 0
        const len = Math.hypot(bx - ax, bz - az)
        const n = Math.max(1, Math.ceil(len / 0.1))
        const k0 = s === 0 ? 0 : 1

        for (let k = k0; k <= n; k++) {
          const f = k / n
          const x = k === n ? bx : ax + (bx - ax) * f
          const z = k === n ? bz : az + (bz - az) * f
          const h = k === n ? bh : ah + (bh - ah) * f
          pt.set(x, 0, z).applyMatrix4(inv)
          const lx = pt.x
          const lz = pt.z
          const al = Math.abs(lz)
          const nlz = -lz

          if (h > 0.05) {
            if (al <= 2.45) {
              prevInGap = false
              if (h > 4.2) pushFail(`desk=${desk} slot ${slot} 船舱高超限 lx=${lx.toFixed(3)} lz=${lz.toFixed(3)} h=${h.toFixed(3)}`)
            } else if (al < 3.35) {
              if (prevInGap) gapRun += Math.hypot(x - prevX, z - prevZ)
              prevInGap = true
              prevX = x
              prevZ = z
            } else if (nlz >= 3.35 && nlz <= 5.4 && Math.abs(lx) <= 7.2) {
              prevInGap = false
              if (Math.abs(h - 2.9) > 0.05) {
                pushFail(`desk=${desk} slot ${slot} 北台高偏离 lx=${lx.toFixed(3)} lz=${lz.toFixed(3)} h=${h.toFixed(3)}`)
              }
            } else if (lx >= -4.2 && lx <= -2.5 && nlz >= 5.395 && nlz <= 6.745) {
              prevInGap = false
              if (Math.abs(h - 2.9) > 0.05) {
                pushFail(`desk=${desk} slot ${slot} 平台口高偏离 lx=${lx.toFixed(3)} lz=${lz.toFixed(3)} h=${h.toFixed(3)}`)
              }
            } else if (lx >= -9.0 && lx <= -4.2 && nlz >= 5.45 && nlz <= 6.65) {
              prevInGap = false
              const th = tread(lx)
              if (Math.abs(h - th) > 0.2) {
                pushFail(`desk=${desk} slot ${slot} 台阶高偏离 lx=${lx.toFixed(3)} lz=${lz.toFixed(3)} h=${h.toFixed(3)} tread=${th.toFixed(3)}`)
              }
            } else if (lx >= -9.15 && lx < -9.0 && nlz >= 5.45 && nlz <= 6.65) {
              // P6→P7 沿踏面中线外延至 STAIR_BASE_X=-9.15，末步前 1 个采样在半级落脚带（lx≈-9.051, h≈0.059）
              prevInGap = false
              const th = tread(lx)
              if (h > 0.1 || Math.abs(h - th) > 0.2) {
                pushFail(`desk=${desk} slot ${slot} 台阶底过渡高偏离 lx=${lx.toFixed(3)} lz=${lz.toFixed(3)} h=${h.toFixed(3)}`)
              }
            } else {
              prevInGap = false
              pushFail(`desk=${desk} slot ${slot} 悬空 lx=${lx.toFixed(3)} lz=${lz.toFixed(3)} h=${h.toFixed(3)}`)
            }
          } else {
            prevInGap = false
            if (sampleIdx > 0 && lx > -9.0) {
              pushFail(`desk=${desk} slot ${slot} 非台阶脚西侧落地 lx=${lx.toFixed(3)} lz=${lz.toFixed(3)} h=${h.toFixed(3)}`)
            }
          }
          sampleIdx++
        }
      }

      if (gapRun > 1.2) {
        pushFail(`desk=${desk} slot ${slot} 空隙里走了 ${gapRun.toFixed(3)} m = 隐形坡`)
      }

      const p7 = p[p.length - 2]
      const p7h = p7.length > 2 ? p7[2] : 0
      pt.set(p7[0], 0, p7[1]).applyMatrix4(inv)
      if (Math.hypot(pt.x - -9.15, pt.z - -5.95) > 0.05 || Math.abs(p7h) > 0.05) {
        pushFail(`desk=${desk} slot ${slot} P7 偏离台阶底 lx=${pt.x.toFixed(3)} lz=${pt.z.toFixed(3)} h=${p7h.toFixed(3)}`)
      }
    }
  }

  assert.deepEqual(fails, [])
})

test('海盗船下船零交叉：离座走线 + 出口通道 与 上客线 / 南台上座走位 / 队列线 / 引道栏 零交叉，离上客线 ≥ 0.9 m', { timeout: 180000 }, async () => {
  const w = await flowWorld()
  const e = w.enc.get('pirate.ship')
  assert.ok(e, 'pirate.ship 缺少围合')
  assert.ok(Array.isArray(e.board) && e.board.length >= 2, 'pirate.ship 缺少上客线 board')
  assert.ok(Array.isArray(e.queue) && e.queue.length >= 2, 'pirate.ship 缺少队列线 queue')
  assert.ok(Array.isArray(e.corridor), 'pirate.ship 缺少引道栏 corridor')
  for (let j = 0; j < e.corridor.length; j++) {
    const seg = e.corridor[j]
    assert.ok(seg && Array.isArray(seg.a) && Array.isArray(seg.b), `corridor[${j}] 格式异常`)
  }
  assert.ok(Array.isArray(e.exitPath) && e.exitPath.length >= 2, 'pirate.ship 缺少出口通道 exitPath')
  assert.ok(Array.isArray(flow.load) && flow.load.length >= 2, 'flow.load 缺失')

  const K = rideHeightK('pirateShip')
  const PIVY = 17 * K
  const KEEL = -(PIVY - 1.0)
  const rest = new THREE.Matrix4().makeTranslation(82, 1.2 + PIVY, -28)
  const rz = new THREE.Matrix4()
  const shipPose = (t, out) => {
    out.copy(rest).multiply(rz.makeRotationZ(pirateAngle(t)))
  }
  const plat = rest.clone().multiply(new THREE.Matrix4().makeTranslation(0, -17 * K, 0))
  const inv = plat.clone().invert()
  const tStop = PIRATE_CYCLE.cycle * 3 + 40

  const lp = new THREE.Vector3(flow.load[0], 0, flow.load[1]).applyMatrix4(inv)
  const list = shipSeatList()
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const se = new THREE.Vector3()
  const tmp = new THREE.Vector3()
  const fails = []
  const pushFail = msg => {
    if (fails.length < 20) fails.push(msg)
  }
  const fmtPt = p => `(${p[0].toFixed(3)},${p[1].toFixed(3)})`

  for (const desk of [true, false]) {
    const fn = shipSeat(shipPose, plat, KEEL, desk, flow.load ?? null)

    for (let slot = 0; slot < list.length; slot++) {
      assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true, `desk=${desk} slot ${slot} 读座失败`)
      const p = shipUnseatPath(slot)
      assert.ok(Array.isArray(p) && p.length >= 2, `desk=${desk} slot ${slot} 未返回折线`)

      const exitLine = p.map(pt => [pt[0], pt[1]])
      for (let j = 0; j < e.exitPath.length; j++) {
        const ep = e.exitPath[j]
        const prev = exitLine[exitLine.length - 1]
        if (!prev || Math.hypot(ep[0] - prev[0], ep[1] - prev[1]) >= 1e-6) {
          exitLine.push([ep[0], ep[1]])
        }
      }

      se.copy(seat).applyMatrix4(inv)
      const boardWalk = shipBoardLocal(lp.x, lp.z, se.x).map(([lx, h, lz]) => {
        tmp.set(lx, h, lz).applyMatrix4(plat)
        return [tmp.x, tmp.z]
      })

      for (let i = 0; i < exitLine.length - 1; i++) {
        const a = exitLine[i]
        const b = exitLine[i + 1]

        for (let j = 0; j < e.board.length - 1; j++) {
          if (segX(a, b, e.board[j], e.board[j + 1])) {
            pushFail(`desk=${desk} slot ${slot} exitLine 段#${i} ${fmtPt(a)}→${fmtPt(b)} 与 board 段#${j} ${fmtPt(e.board[j])}→${fmtPt(e.board[j + 1])} 相交`)
          }
        }
        for (let j = 0; j < e.queue.length - 1; j++) {
          if (segX(a, b, e.queue[j], e.queue[j + 1])) {
            pushFail(`desk=${desk} slot ${slot} exitLine 段#${i} ${fmtPt(a)}→${fmtPt(b)} 与 queue 段#${j} ${fmtPt(e.queue[j])}→${fmtPt(e.queue[j + 1])} 相交`)
          }
        }
        for (let j = 0; j < e.corridor.length; j++) {
          const seg = e.corridor[j]
          if (segX(a, b, seg.a, seg.b)) {
            pushFail(`desk=${desk} slot ${slot} exitLine 段#${i} ${fmtPt(a)}→${fmtPt(b)} 与 corridor 段#${j} ${fmtPt(seg.a)}→${fmtPt(seg.b)} 相交`)
          }
        }
        // 只对 boardWalk 用 p.slice(1)（跳过首段 i === 0），避开同排座位与 boardWalk 终点共点
        if (i > 0) {
          for (let j = 0; j < boardWalk.length - 1; j++) {
            if (segX(a, b, boardWalk[j], boardWalk[j + 1])) {
              pushFail(`desk=${desk} slot ${slot} exitLine 段#${i} ${fmtPt(a)}→${fmtPt(b)} 与 boardWalk 段#${j} ${fmtPt(boardWalk[j])}→${fmtPt(boardWalk[j + 1])} 相交`)
            }
          }
        }

        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        const n = Math.max(1, Math.ceil(len / 0.1))
        for (let k = 0; k <= n; k++) {
          const f = k / n
          const px = k === n ? b[0] : a[0] + (b[0] - a[0]) * f
          const pz = k === n ? b[1] : a[1] + (b[1] - a[1]) * f
          const dBoard = pointPolyDist(px, pz, e.board)
          if (dBoard < 0.9) {
            pushFail(`desk=${desk} slot ${slot} exitLine 段#${i} (${px.toFixed(3)},${pz.toFixed(3)}) 距 board ${dBoard.toFixed(3)} m < 0.9`)
          }
          if (i > 0) {
            const dWalk = pointPolyDist(px, pz, boardWalk)
            if (dWalk < 0.9) {
              pushFail(`desk=${desk} slot ${slot} exitLine 段#${i} (${px.toFixed(3)},${pz.toFixed(3)}) 距 boardWalk ${dWalk.toFixed(3)} m < 0.9`)
            }
          }
        }
      }
    }
  }

  assert.deepEqual(fails, [])
})
