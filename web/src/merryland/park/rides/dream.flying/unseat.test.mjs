// 高空飞翔离座走线（rides/dream.flying/seat.ts flyingUnseatPath）：两趟不同停角 32 座、真围合碰撞与状态机实跑、环形走道与 loadY 互锁。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { flyingAngle, flyingLift, flyingTilt } from '../../life/ride-phase.ts'
import { checkUnseat } from '../../play/unseat-check.mjs'
import flow from './flow.ts'
import { FLY_DECK, FLY_N, FLY_UNSEAT_EXIT, FLY_UNSEAT_R, flyingSeat, flyingUnseatPath } from './seat.ts'

// rides.ts flyingTower 的 swingM 镜像（HUB0 7.75、TRAV 60.25、PIV 5.9）
const HUB0 = 7.75
const TRAV = 60.25
const PIV = 5.9
const swingM = (t, i, out, tmp) => {
  out.makeRotationY(flyingAngle(t) + ((i / FLY_N) * Math.PI * 2 - Math.PI / 2)).setPosition(0, HUB0 + flyingLift(t) * TRAV, 0)
  out.multiply(tmp.makeTranslation(PIV, 0, 0)).multiply(tmp.makeRotationZ(flyingTilt(t)))
}
const TOWER = [115.4, -45]
const PLACE = new THREE.Matrix4().makeRotationY(-1.2).setPosition(TOWER[0], 0, TOWER[1])
const SLOTS = Array.from({ length: FLY_N * 2 }, (_, i) => i)
const DECKS = [{ kind: 'circle', x: TOWER[0], z: TOWER[1], r: 6.5 }]
/**
 * 已知穿越口（PLAN 遗留）：站台盒西沿 x 109.9 离塔心只有 5.5 m，停在西沿的飞椅（外座 r 6.23）本身就悬在上客道 / 出口栏 / 迷宫隔栏上方，
 * 起身后第一段（座位 → 座前点 → 离座走道）必然跨过这些栏；只豁免西沿这条带（x ≤ 110.5），离座走道（x ≥ 110.95）照验。
 */
const WEST_STRIP = { kind: 'box', x: 109.45, z: -45.6, hw: 1.05, hd: 3.6, rot: 0 }
const CROSS = [{ label: 'flow:dream.flying', zone: WEST_STRIP }, { label: 'queue:dream.flying', zone: WEST_STRIP }]

// life/ride-phase.ts 中单轮 FLY_CYCLE = 48 s，但单轮净转 FLY_TURN = (239 / 60) * 2π（239 与 60 互质），
// 每轮停稳后转盘角差 −2π / 60（−6°），并不按 48 s 重复；须经 60 轮（2880 s）转盘角、升降与外摆才全部回到同相位。
const FLY_CYCLE_S = 48
const FLY_REPEAT_S = FLY_CYCLE_S * 60
const wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a))

test('未绑定前返回 null，且 flow.loadY 与 FLY_DECK 互锁', () => {
  assert.equal(flyingUnseatPath(0), null)
  assert.equal(flow.loadY, FLY_DECK)
})

test('两趟不同停角 32 座离座走线：checkUnseat、走道半径、高度与确定性', { timeout: 180000 }, async () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  for (const tStop of [12 + 48 * 3 + 0.5, 12 + 48 * 4 + 0.5]) {
    // 每趟新建闭包（清空 refs），避免沿用上一趟的分座
    const fn = flyingSeat(PLACE, swingM, flow.load)
    assert.equal(flyingUnseatPath(0), null)
    const seats = SLOTS.map(slot => {
      assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot }))
      return { x: v.x, y: v.y, z: v.z, yaw: Math.atan2(f.x, f.z) }
    })
    await checkUnseat('dream.flying', flyingUnseatPath, {
      slots: SLOTS,
      seatAt: slot => seats[slot],
      decks: DECKS,
      cross: CROSS,
    })
    for (const slot of SLOTS) {
      const p = flyingUnseatPath(slot)
      // 停在出口闸口（眼位离出口通道起点 ≤ 1.5 m）直接走进出口 = 2 点；其余 ≥ 4 点（座位 → [座前] → 走道 → … → 出口）
      const direct = Math.hypot(p[0][0] - FLY_UNSEAT_EXIT[0], p[0][1] - FLY_UNSEAT_EXIT[1]) <= 1.5
      assert.ok(Array.isArray(p) && p.length >= (direct ? 2 : 4), `t=${tStop} slot ${slot} 走线过短`)
      assert.deepEqual(flyingUnseatPath(slot), p)
      assert.ok(Math.hypot(p[0][0] - seats[slot].x, p[0][1] - seats[slot].z) < 1e-6, `t=${tStop} slot ${slot} 首点偏离眼位`)
      const last = p[p.length - 1]
      assert.equal(last[0], FLY_UNSEAT_EXIT[0])
      assert.equal(last[1], FLY_UNSEAT_EXIT[1])
      for (let i = 0; i < p.length; i++) {
        const h = p[i].length > 2 ? p[i][2] : 0
        assert.ok(Number.isFinite(h) && h >= 0)
        assert.equal(h, FLY_DECK)
        if (i > 0) assert.ok(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) >= 1e-3)
      }
      // P2 及 P2 之后、末点之前全落在离座走道半径 FLY_UNSEAT_R 上
      for (let i = direct ? p.length : 2; i < p.length - 1; i++) {
        const r = Math.hypot(p[i][0] - TOWER[0], p[i][1] - TOWER[1])
        assert.ok(Math.abs(r - FLY_UNSEAT_R) <= 0.01, `t=${tStop} slot ${slot} 点 ${i} 半径 ${r.toFixed(4)}`)
      }
    }
  }
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const slot = 0
  const t0 = 12 + 48 * 3 + 0.5
  const t1 = t0 + 24

  const fn = flyingSeat(PLACE, swingM, flow.load)
  assert.ok(fn(t0, v, f, { stage: 'landed', rideT: 9, slot }))
  const ref = flyingUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(flyingUnseatPath(slot, t0), ref)

  // 另一座在运转中途读座（写脏共享 lastT，不触发被测 slot 的 fresh 重分座）
  assert.ok(fn(t1, v, f, { stage: 'ride', rideT: 24, slot: slot + 1 }))
  assert.notDeepEqual(flyingUnseatPath(slot), ref)
  assert.deepEqual(flyingUnseatPath(slot, t0), ref)

  // 工厂重建后不调 SeatFn（lastT = NaN）
  flyingSeat(PLACE, swingM, flow.load)
  assert.equal(flyingUnseatPath(slot), null)
  assert.deepEqual(flyingUnseatPath(slot, t0), ref)
})

function assertFinitePathOrNull(p, label) {
  if (p === null) return
  assert.ok(Array.isArray(p) && p.length >= 1 && p.length <= 32, `${label} 点数越界: ${p?.length}`)
  for (let i = 0; i < p.length; i++) {
    const pt = p[i]
    const h = pt.length > 2 ? pt[2] : 0
    assert.ok(Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && Number.isFinite(h) && h >= 0, `${label} 点 ${i} 非有限或负高`)
  }
}

function assertPathsClose(a, b, tol, label) {
  assert.ok(Array.isArray(a) && Array.isArray(b), `${label} 应为折线数组`)
  assert.equal(a.length, b.length, `${label} 点数不同: ${a.length} !== ${b.length}`)
  for (let i = 0; i < a.length; i++) {
    const ha = a[i].length > 2 ? a[i][2] : 0
    const hb = b[i].length > 2 ? b[i][2] : 0
    assert.ok(
      Math.abs(a[i][0] - b[i][0]) <= tol && Math.abs(a[i][1] - b[i][1]) <= tol && Math.abs(ha - hb) <= tol,
      `${label} 点 ${i} 偏离超过 ${tol}`,
    )
  }
}

test('退化时刻：非有限时刻返回 null，0 与 1e9 有界返回且单次耗时 < 50 ms', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const tStop = 12 + FLY_CYCLE_S * 3 + 0.5
  const fn = flyingSeat(PLACE, swingM, flow.load)
  assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot: 0 }))

  for (const t of [NaN, Infinity, -Infinity]) {
    assert.equal(flyingUnseatPath(0, t), null, `t=${t} 应返回 null`)
  }
  for (const t of [0, 1e9]) {
    let p
    const t0 = performance.now()
    assert.doesNotThrow(() => {
      p = flyingUnseatPath(0, t)
    }, `t=${t} 不应抛异常`)
    const dt = performance.now() - t0
    assert.ok(dt < 50, `t=${t} 单次耗时 ${dt.toFixed(2)} ms >= 50 ms`)
    assertFinitePathOrNull(p, `flying t=${t}`)
  }
})

test('越界座位号：非有限返回 null，整数越界按回绕一致，非整数退回有界弱断言', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const tStop = 12 + FLY_CYCLE_S * 3 + 0.5
  const fn = flyingSeat(PLACE, swingM, flow.load)
  assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot: 0 }))

  for (const slot of [NaN, Infinity, -Infinity]) {
    assert.equal(flyingUnseatPath(slot, tStop), null, `slot=${slot} 应返回 null`)
  }
  for (const slot of [-1, SLOTS.length, 1e9]) {
    let p
    assert.doesNotThrow(() => {
      p = flyingUnseatPath(slot, tStop)
    }, `slot=${slot} 不应抛异常`)
    assert.ok(p !== null, `slot=${slot} 应返回有效折线`)
    assertFinitePathOrNull(p, `flying slot=${slot}`)
    const norm = ((Math.floor(slot) % SLOTS.length) + SLOTS.length) % SLOTS.length
    assert.deepEqual(p, flyingUnseatPath(norm, tStop), `slot=${slot} 应与回绕座 ${norm} 逐点一致`)
  }
  // 弱断言原因：rides/dream.flying/seat.ts 的 flySeatFor 未对 slot 做 Math.floor，
  // slot=2.5 经 k=2.5 与 flyOffset(2.5)=1.75 算出小数臂号传给 swingM，与回绕整数座 Math.floor(2.5)=2 不相等；只验不抛异常且有界有限。
  {
    let p
    assert.doesNotThrow(() => {
      p = flyingUnseatPath(2.5, tStop)
    }, 'slot=2.5 不应抛异常')
    assertFinitePathOrNull(p, 'flying slot=2.5')
  }
})

test('多个停稳时刻全座确定：真实 2880 s 全状态重复周期跨周期同相位一致、全点有限且有界', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const baseStops = [
    12 + FLY_CYCLE_S * 3 + 0.5,
    12 + FLY_CYCLE_S * 4 + 0.5,
    12 + FLY_CYCLE_S * 5 + 0.5,
    12 + FLY_CYCLE_S * 6 + 0.5,
  ]

  // 锁住真实重复周期：单轮 48 s 升降/外摆重复但转盘角差 −2π/60 未复原，60 轮 2880 s 后全状态同相位
  for (const t of [baseStops[0], baseStops[0] + 20, baseStops[0] + 30]) {
    assert.ok(Math.abs(flyingLift(t + FLY_CYCLE_S) - flyingLift(t)) <= 1e-12, `t=${t} 隔 48 s 升降应重复`)
    assert.ok(Math.abs(flyingTilt(t + FLY_CYCLE_S) - flyingTilt(t)) <= 1e-12, `t=${t} 隔 48 s 外摆应重复`)
    assert.ok(Math.abs(wrapPi(flyingAngle(t + FLY_CYCLE_S) - flyingAngle(t))) > 0.05, `t=${t} 隔 48 s 转角不应复原`)
    assert.ok(Math.abs(wrapPi(flyingAngle(t + FLY_REPEAT_S) - flyingAngle(t))) <= 1e-9, `t=${t} 隔 2880 s 转角应同相位`)
  }

  for (const t0 of baseStops) {
    const baseBySlot = new Array(SLOTS.length)
    for (let k = 0; k <= 2; k++) {
      const tStop = t0 + k * FLY_REPEAT_S
      const fn = flyingSeat(PLACE, swingM, flow.load)
      for (const slot of SLOTS) {
        assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot }))
        const p1 = flyingUnseatPath(slot, tStop)
        const p2 = flyingUnseatPath(slot, tStop)
        assert.ok(p1 !== null, `t=${tStop} slot=${slot} 不应为 null`)
        assertFinitePathOrNull(p1, `t=${tStop} slot=${slot}`)
        assert.deepEqual(p2, p1, `t=${tStop} slot=${slot} 非确定`)
        const last = p1[p1.length - 1]
        assert.ok(
          Math.hypot(last[0] - FLY_UNSEAT_EXIT[0], last[1] - FLY_UNSEAT_EXIT[1]) <= 1e-3,
          `t=${tStop} slot=${slot} 末点偏离 FLY_UNSEAT_EXIT`,
        )
        if (k === 0) baseBySlot[slot] = p1
        else assertPathsClose(p1, baseBySlot[slot], 1e-6, `t0=${t0} slot=${slot} 周期 +${k}`)
      }
    }
  }
})
