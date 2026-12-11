// 轰天雷离座走线（rides/west.htl/seat.ts htlUnseatPath）：双档 16 座、真围合碰撞与状态机实跑、正前口下台与 loadY 互锁。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { htlLift } from '../../life/ride-phase.ts'
import { checkUnseat, flowWorld, samplePath } from '../../play/unseat-check.mjs'
import flow from './flow.ts'
import { HTL_DECK, HTL_UNSEAT_EXIT, htlSeat, htlUnseatPath } from './seat.ts'
import { HTL_CYCLE, HTL_END } from './timing.ts'

const REST = new THREE.Matrix4().makeRotationY(1.8063).setPosition(208.3, 0, -27.9)
const INV_REST = REST.clone().invert()
const LIFT_STOP = (_t, m) => m.makeTranslation(0, 0, 0)
const SLOTS = Array.from({ length: 16 }, (_, i) => i)
const DECKS = [{ kind: 'circle', x: 208.3, z: -27.9, r: 4.8 }]

// 轰天雷真实升降周期 44 s（V4，rides/west.htl/timing.ts HTL_CYCLE；下文用 htlLift 周期断言锁住）
const HTL_CYCLE_S = 44
// 停稳段取周期尾 c = 36（HTL_END ≈ 29.9，29.9..44 s 间 htlLift 恒为 0）
const HTL_STOP_C = 36
// LIFT_H 取正常数 40 只为让 t 真正进入 htlLift(t) 相位计算，而非用常值桩忽略 t
const LIFT_H = 40
const LIFT_REAL = (t, m) => m.makeTranslation(0, htlLift(t) * LIFT_H, 0)

/** 严格线段相交判定：平行/共线与仅端点共点均不算相交，穿折线顶点的 T 型相交算相交。 */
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

function pointPolylineDist(px, pz, poly) {
  let best = Infinity
  for (let i = 1; i < poly.length; i++) {
    const d = pointSegDist(px, pz, poly[i - 1], poly[i])
    if (d < best) best = d
  }
  return best
}

const fmtPt = p => `(${p[0].toFixed(3)}, ${p[1].toFixed(3)})`
const fmtSeg = (a, b) => `[${fmtPt(a)}->${fmtPt(b)}]`

test('未绑定前返回 null，且 flow.loadY 与 HTL_DECK 互锁', () => {
  assert.equal(htlUnseatPath(0), null)
  assert.equal(flow.loadY, HTL_DECK)
})

test('停稳自动离座早于下一趟升塔：autoUnseatS ≥ 3 s 看票根，且离下一趟起升还留 ≥ 5 s 起身走开', () => {
  const stop = HTL_CYCLE - HTL_END
  assert.equal(typeof flow.autoUnseatS, 'number')
  assert.ok(flow.autoUnseatS >= 3, `autoUnseatS ${flow.autoUnseatS}`)
  assert.ok(flow.autoUnseatS + 5 <= stop, `autoUnseatS ${flow.autoUnseatS} + 5 > 停站窗 ${stop.toFixed(2)}`)
  assert.equal(htlLift(HTL_END + flow.autoUnseatS), 0, '自动离座时塔在底')
})

test('两档 16 座离座走线：checkUnseat、不穿站台栏、高度与确定性', { timeout: 180000 }, async () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const loc = new THREE.Vector3()
  for (const desk of [true, false]) {
    const fn = htlSeat(REST, LIFT_STOP, desk, flow.load)
    assert.equal(htlUnseatPath(0), null)
    const tStop = 0
    const seats = SLOTS.map(slot => {
      assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot }))
      return { x: v.x, y: v.y, z: v.z, yaw: Math.atan2(f.x, f.z) }
    })
    await checkUnseat('west.htl', htlUnseatPath, {
      slots: SLOTS,
      seatAt: slot => seats[slot],
      decks: DECKS,
      cross: [],
    })
    for (const slot of SLOTS) {
      const p = htlUnseatPath(slot)
      assert.ok(Array.isArray(p) && p.length >= 2, `desk=${desk} slot ${slot} 无走线`)
      assert.deepEqual(htlUnseatPath(slot), p)
      assert.ok(Math.hypot(p[0][0] - seats[slot].x, p[0][1] - seats[slot].z) < 1e-6, `desk=${desk} slot ${slot} 首点偏离眼位`)
      assert.equal(p[0][2], HTL_DECK)
      const last = p[p.length - 1]
      assert.equal(last[2], 0)
      assert.equal(last[0], HTL_UNSEAT_EXIT[0])
      assert.equal(last[1], HTL_UNSEAT_EXIT[1])
      for (let i = 0; i < p.length; i++) {
        const h = p[i].length > 2 ? p[i][2] : 0
        assert.ok(Number.isFinite(h) && h >= 0)
        if (i > 0) assert.ok(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) >= 1e-3)
      }
      // 不穿站台栏：半径 ∈ [4.65, 5.15] 的采样点只许落在正前出站口 0 ± 0.3
      let sawEdge = false
      for (const [x, z] of samplePath(p, 0.05)) {
        if (Math.hypot(x - p[0][0], z - p[0][1]) <= 0.7) continue
        loc.set(x, 0, z).applyMatrix4(INV_REST)
        const r = Math.hypot(loc.x, loc.z)
        if (r >= 4.65 && r <= 5.15) {
          sawEdge = true
          const dAng = Math.atan2(loc.x, loc.z)
          assert.ok(Math.abs(dAng) <= 0.3, `desk=${desk} slot ${slot} 穿栏方位偏角 ${dAng.toFixed(3)}`)
        }
      }
      assert.ok(sawEdge, `desk=${desk} slot ${slot} 未过站台沿`)
    }
  }
})

test('V2 台阶互换：离座走线 + 出口通道与上客线 / 引道栏 / 队列线零交叉（两档 16 座）', { timeout: 180000 }, async () => {
  const w = await flowWorld()
  const e = w.enc.get('west.htl')
  assert.ok(e, 'west.htl 缺少围合')
  assert.ok(Array.isArray(e.board) && e.board.length >= 2, 'west.htl 缺少上客线 e.board')
  assert.ok(Array.isArray(e.queue) && e.queue.length >= 2, 'west.htl 缺少队列线 e.queue')
  assert.ok(Array.isArray(e.corridor), 'west.htl 缺少引道栏 e.corridor')
  assert.ok(Array.isArray(e.exitPath) && e.exitPath.length >= 2, 'west.htl 缺少出口通道 e.exitPath')

  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  for (const desk of [true, false]) {
    const fn = htlSeat(REST, LIFT_STOP, desk, flow.load)
    for (const slot of SLOTS) {
      assert.ok(fn(0, v, f, { stage: 'landed', rideT: 9, slot }))
      const p = htlUnseatPath(slot)
      assert.ok(Array.isArray(p) && p.length >= 2, `desk=${desk} slot=${slot} 无离座走线`)

      const exitLine = p.map(([x, z]) => [x, z])
      for (const pt of e.exitPath) {
        const prev = exitLine[exitLine.length - 1]
        if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 1e-6) exitLine.push([pt[0], pt[1]])
      }

      for (let i = 0; i + 1 < exitLine.length; i++) {
        const a = exitLine[i]
        const b = exitLine[i + 1]
        for (let j = 0; j + 1 < e.board.length; j++) {
          assert.ok(
            !segX(a, b, e.board[j], e.board[j + 1]),
            `desk=${desk} slot=${slot} 出口线第 ${i} 段 ${fmtSeg(a, b)} 与上客线 e.board 第 ${j} 段 ${fmtSeg(e.board[j], e.board[j + 1])} 相交`,
          )
        }
        for (let j = 0; j + 1 < e.queue.length; j++) {
          assert.ok(
            !segX(a, b, e.queue[j], e.queue[j + 1]),
            `desk=${desk} slot=${slot} 出口线第 ${i} 段 ${fmtSeg(a, b)} 与队列线 e.queue 第 ${j} 段 ${fmtSeg(e.queue[j], e.queue[j + 1])} 相交`,
          )
        }
        for (let j = 0; j < e.corridor.length; j++) {
          const seg = e.corridor[j]
          assert.ok(
            !segX(a, b, seg.a, seg.b),
            `desk=${desk} slot=${slot} 出口线第 ${i} 段 ${fmtSeg(a, b)} 与引道栏 e.corridor 第 ${j} 段 ${fmtSeg(seg.a, seg.b)} 相交`,
          )
        }

        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1])
        const steps = Math.max(1, Math.ceil(segLen / 0.1))
        for (let k = 0; k <= steps; k++) {
          const u = k / steps
          const sx = a[0] + (b[0] - a[0]) * u
          const sz = a[1] + (b[1] - a[1]) * u
          const d = pointPolylineDist(sx, sz, e.board)
          assert.ok(
            d >= 0.9,
            `desk=${desk} slot=${slot} 出口线第 ${i} 段采样点 (${sx.toFixed(3)}, ${sz.toFixed(3)}) 离上客线 e.board 仅 ${d.toFixed(3)} m < 0.9 m`,
          )
        }
      }
    }
  }
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const slot = 0
  const t0 = 0
  const t1 = 15
  const lift = (t, m) => m.makeTranslation(t === t0 ? 0 : 5, t === t0 ? 0 : 20, 0)

  const fn = htlSeat(REST, lift, true, flow.load)
  assert.ok(fn(t0, v, f, { stage: 'landed', rideT: 9, slot }))
  const ref = htlUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(htlUnseatPath(slot, t0), ref)

  assert.ok(fn(t1, v, f, { stage: 'ride', rideT: 15, slot }))
  assert.notDeepEqual(htlUnseatPath(slot), ref)
  assert.deepEqual(htlUnseatPath(slot, t0), ref)

  // 工厂重建后不调 SeatFn（lastT = NaN）
  htlSeat(REST, lift, true, flow.load)
  assert.equal(htlUnseatPath(slot), null)
  assert.deepEqual(htlUnseatPath(slot, t0), ref)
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

test('退化时刻：非有限时刻返回 null，0 与 1e9 走真时钟有界返回且单次耗时 < 50 ms', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const fn = htlSeat(REST, LIFT_REAL, true, flow.load)
  assert.ok(fn(HTL_STOP_C, v, f, { stage: 'landed', rideT: 9, slot: 0 }))

  for (const t of [NaN, Infinity, -Infinity]) {
    assert.equal(htlUnseatPath(0, t), null, `t=${t} 应返回 null`)
  }
  for (const t of [0, 1e9]) {
    let p
    const t0 = performance.now()
    assert.doesNotThrow(() => {
      p = htlUnseatPath(0, t)
    }, `t=${t} 不应抛异常`)
    const dt = performance.now() - t0
    assert.ok(dt < 50, `t=${t} 单次耗时 ${dt.toFixed(2)} ms >= 50 ms`)
    assertFinitePathOrNull(p, `htl t=${t}`)
  }
})

test('越界座位号：非有限返回 null，有限越界按取整回绕与对应整数座一致', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  const fn = htlSeat(REST, LIFT_REAL, true, flow.load)
  assert.ok(fn(HTL_STOP_C, v, f, { stage: 'landed', rideT: 9, slot: 0 }))

  for (const slot of [NaN, Infinity, -Infinity]) {
    assert.equal(htlUnseatPath(slot, HTL_STOP_C), null, `slot=${slot} 应返回 null`)
  }
  for (const slot of [-1, SLOTS.length, 1e9, 2.5]) {
    let p
    assert.doesNotThrow(() => {
      p = htlUnseatPath(slot, HTL_STOP_C)
    }, `slot=${slot} 不应抛异常`)
    assert.ok(p !== null, `slot=${slot} 应返回有效折线`)
    assertFinitePathOrNull(p, `htl slot=${slot}`)
    const norm = ((Math.floor(slot) % SLOTS.length) + SLOTS.length) % SLOTS.length
    assert.deepEqual(p, htlUnseatPath(norm, HTL_STOP_C), `slot=${slot} 应与回绕座 ${norm} 逐点一致`)
  }
})

test('多个停稳时刻全座确定：真时钟 44 s 周期跨周期同相位一致、全点有限且有界', () => {
  const v = new THREE.Vector3()
  const f = new THREE.Vector3()
  // 锁住 HTL_CYCLE = 44（选用二进制精确时刻避免取模浮点舍入）。悬停时长每轮不同，只取每轮都一样的段：
  // 慢升 0–11 s、保底悬停 11–13.6 s、停站 29.9–44 s（缓降段由每轮悬停累加推出，浮点尾数逐轮不同，不取）
  assert.equal(htlLift(12), 1, '悬停段 htlLift 应为 1')
  assert.equal(htlLift(HTL_STOP_C), 0, '停稳段 htlLift 应为 0')
  for (const c of [0.5, 1.5, 4, 6, 12, HTL_STOP_C]) {
    assert.equal(htlLift(c + HTL_CYCLE_S), htlLift(c), `c=${c} 处 htlLift 应以 44 s 为周期`)
    assert.equal(htlLift(c + HTL_CYCLE_S * 2), htlLift(c), `c=${c} 处 htlLift 隔两周期应一致`)
  }

  const stops = [HTL_STOP_C, HTL_STOP_C + HTL_CYCLE_S, HTL_STOP_C + HTL_CYCLE_S * 2]

  for (const desk of [true, false]) {
    const baseBySlot = new Array(SLOTS.length)
    for (let k = 0; k < stops.length; k++) {
      const tStop = stops[k]
      const fn = htlSeat(REST, LIFT_REAL, desk, flow.load)
      for (const slot of SLOTS) {
        assert.ok(fn(tStop, v, f, { stage: 'landed', rideT: 9, slot }))
        const p1 = htlUnseatPath(slot, tStop)
        const p2 = htlUnseatPath(slot, tStop)
        assert.ok(p1 !== null, `desk=${desk} t=${tStop} slot=${slot} 不应为 null`)
        assertFinitePathOrNull(p1, `desk=${desk} t=${tStop} slot=${slot}`)
        assert.deepEqual(p2, p1, `desk=${desk} t=${tStop} slot=${slot} 非确定`)
        const last = p1[p1.length - 1]
        assert.ok(
          Math.hypot(last[0] - HTL_UNSEAT_EXIT[0], last[1] - HTL_UNSEAT_EXIT[1]) <= 1e-3,
          `desk=${desk} t=${tStop} slot=${slot} 末点偏离 HTL_UNSEAT_EXIT`,
        )
        if (k === 0) baseBySlot[slot] = p1
        else assertPathsClose(p1, baseBySlot[slot], 1e-6, `desk=${desk} slot=${slot} 周期 +${k}`)
      }
    }
  }
})
