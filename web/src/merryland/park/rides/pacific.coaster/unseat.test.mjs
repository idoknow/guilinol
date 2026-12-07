// 破浪过山车 V2 离座走线（coasterUnseatPath）：双档全座沿站台与出口台阶下客，通用验收 + 几何断言。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

/** 假姿态：停站时车头朝 +x，客车 j 中心 x = 162.95 − 1.9 j（与片区实测一致）；moving 后整列往 +x 走。 */
async function fakePose() {
  const { COASTER_CYCLE, COASTER_DWELL } = await import('../../life/ride-phase.ts')
  const { COASTER_STATION_Y } = await import('../../lands/pacific/coaster-course.ts')
  return (t, i, out) => {
    const c = ((t % COASTER_CYCLE) + COASTER_CYCLE) % COASTER_CYCLE
    const run = c < COASTER_DWELL ? 0 : (c - COASTER_DWELL) * 3
    out.makeRotationY(Math.PI / 2).setPosition(162.95 + 1.9 - 1.9 * i + run, COASTER_STATION_Y, 88)
  }
}

test('破浪过山车 unseatPath：工厂未调用前返回 null', async () => {
  const { coasterUnseatPath } = await import('./seat.ts')
  assert.equal(coasterUnseatPath(0), null)
})

test('破浪过山车 unseatPath：桌面 16 座与移动 10 座全走出口台阶，通用验收与几何断言通过', { timeout: 180000 }, async () => {
  const THREE = await import('three')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const { COASTER_STATION_Y } = await import('../../lands/pacific/coaster-course.ts')
  const { groundHeight } = await import('../../terrain.ts')
  const { checkUnseat, outsideDist } = await import('../../play/unseat-check.mjs')
  const { COASTER_UNSEAT_EXIT, coasterSeat, coasterUnseatPath, dwellLeft } = await import('./seat.ts')

  assert.ok(COASTER_UNSEAT_EXIT, '缺少下客通道起点 E0')
  const pose = await fakePose()
  const deck = { kind: 'box', x: 157, z: 85.55, hw: 11, hd: 1.6, rot: 0 }
  const deckY = COASTER_STATION_Y + 0.15
  const tStop = 1
  assert.ok(dwellLeft(tStop) > 0, 'tStop 应在停站窗内')

  for (const [cars, desk] of [[8, true], [5, false]]) {
    const fn = coasterSeat(pose, cars, desk, COASTER_SEAT.eye, COASTER_SEAT.look)
    // 工厂刚登记、尚未采帧（lastT 非有限数）时回落 null
    assert.equal(coasterUnseatPath(0), null)

    const slots = Array.from({ length: cars * 2 }, (_, i) => i)
    const seats = slots.map(slot => {
      const seat = new THREE.Vector3()
      const fwd = new THREE.Vector3()
      assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
      return { x: seat.x, y: seat.y, z: seat.z, yaw: Math.atan2(fwd.x, fwd.z) }
    })

    for (const slot of slots) {
      const p1 = coasterUnseatPath(slot)
      const p2 = coasterUnseatPath(slot)
      assert.ok(Array.isArray(p1) && p1.length === 7, `cars=${cars} slot ${slot} 折线点数异常`)
      assert.deepEqual(p1, p2)

      for (const p of p1) {
        const h = p.length > 2 ? p[2] : 0
        assert.ok(Number.isFinite(h) && h >= 0, `cars=${cars} slot ${slot} 高度异常 ${h}`)
      }
      const s0 = seats[slot]
      assert.ok(Math.hypot(p1[0][0] - s0.x, p1[0][1] - s0.z) < 1e-6, `cars=${cars} slot ${slot} 首点偏离座位`)
      const h0 = Math.max(0, deckY - groundHeight(p1[0][0], p1[0][1]))
      assert.ok(Math.abs((p1[0][2] ?? 0) - h0) < 1e-6, `cars=${cars} slot ${slot} 首点高异常`)

      // P1–P4 均在站台盒内
      for (const idx of [1, 2, 3, 4]) {
        assert.ok(outsideDist(deck, p1[idx][0], p1[idx][1]) <= 0, `cars=${cars} slot ${slot} P${idx} 不在站台内`)
      }
      // 台阶段 P4→P5 沿 x = 156.5（V2 互换后出口 = 西台阶）；P5 与末点落地（h = 0）
      assert.equal(p1[4][0], 156.5)
      assert.equal(p1[5][0], 156.5)
      assert.equal(p1[5][2] ?? 0, 0)
      const last = p1[p1.length - 1]
      assert.equal(last[2] ?? 0, 0)
      assert.ok(Math.hypot(last[0] - COASTER_UNSEAT_EXIT[0], last[1] - COASTER_UNSEAT_EXIT[1]) < 1e-6)
    }

    await checkUnseat('pacific.coaster', coasterUnseatPath, {
      slots,
      seatAt: slot => seats[slot],
      decks: [deck],
    })
  }
})

test('unseatPath(slot, t)：按宿主时钟现算，不靠渲染侧陈旧读座', async () => {
  const THREE = await import('three')
  const { COASTER_CYCLE, COASTER_DWELL } = await import('../../life/ride-phase.ts')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const { coasterSeat, coasterUnseatPath } = await import('./seat.ts')

  const pose = await fakePose()
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const slot = 0
  const t0 = 1
  const t1 = COASTER_DWELL + (COASTER_CYCLE - COASTER_DWELL) / 2

  const fn = coasterSeat(pose, 8, true, COASTER_SEAT.eye, COASTER_SEAT.look)
  assert.equal(fn(t0, seat, fwd, { stage: 'landed', rideT: 9, slot }), true)
  const ref = coasterUnseatPath(slot)
  assert.ok(ref)
  assert.deepEqual(coasterUnseatPath(slot, t0), ref)

  assert.equal(fn(t1, seat, fwd, { stage: 'ride', rideT: 15, slot }), true)
  assert.notDeepEqual(coasterUnseatPath(slot), ref)
  assert.deepEqual(coasterUnseatPath(slot, t0), ref)

  // 工厂重建后不调 SeatFn（lastT = NaN）
  coasterSeat(pose, 8, true, COASTER_SEAT.eye, COASTER_SEAT.look)
  assert.equal(coasterUnseatPath(slot), null)
  assert.deepEqual(coasterUnseatPath(slot, t0), ref)
})

function assertFiniteCoasterPath(path, label) {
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

function assertNullOrFiniteCoasterPath(path, label) {
  if (path === null) return
  assertFiniteCoasterPath(path, label)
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

test('破浪过山车 unseatPath 退化时刻：非有限时刻返回 null，0 与 1e9 有界返回且单次耗时低于 50ms', async () => {
  const THREE = await import('three')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const { coasterSeat, coasterUnseatPath } = await import('./seat.ts')

  const pose = await fakePose()
  const fn = coasterSeat(pose, 8, true, COASTER_SEAT.eye, COASTER_SEAT.look)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  assert.equal(fn(1, seat, fwd, { stage: 'landed', rideT: 9, slot: 0 }), true)

  for (const badT of [NaN, Infinity, -Infinity]) {
    assert.equal(coasterUnseatPath(0, badT), null, `t=${badT} 应返回 null`)
  }

  for (const t of [1e9, 0]) {
    const t0 = performance.now()
    const path = coasterUnseatPath(0, t)
    const dt = performance.now() - t0
    assert.ok(dt < 50, `t=${t} 单次耗时 ${dt.toFixed(2)}ms 超出 50ms`)
    assertNullOrFiniteCoasterPath(path, `t=${t}`)
  }
})

test('破浪过山车 unseatPath 越界座位号：双档下非有限返回 null，有限越界按取整取模回绕且与对应整数座逐点一致', async () => {
  const THREE = await import('three')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const { coasterSeat, coasterUnseatPath } = await import('./seat.ts')

  const pose = await fakePose()
  const tStop = 1
  for (const [cars, desk] of [[8, true], [5, false]]) {
    const fn = coasterSeat(pose, cars, desk, COASTER_SEAT.eye, COASTER_SEAT.look)
    const seat = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot: 0 }), true)

    for (const badSlot of [NaN, Infinity, -Infinity]) {
      assert.equal(coasterUnseatPath(badSlot, tStop), null, `cars=${cars} slot=${badSlot} 应返回 null`)
    }

    const total = cars * 2
    for (const slot of [-1, total, 1e9, 2.5]) {
      const path = coasterUnseatPath(slot, tStop)
      const wrapped = ((Math.floor(slot) % total) + total) % total
      const expected = coasterUnseatPath(wrapped, tStop)
      assertFiniteCoasterPath(path, `cars=${cars} slot=${slot}`)
      assertFiniteCoasterPath(expected, `cars=${cars} wrapped=${wrapped}`)
      assert.deepEqual(path, expected, `cars=${cars} slot=${slot} 应回绕到整数座 ${wrapped}`)
    }
  }
})

test('破浪过山车 unseatPath 多周期停稳：双档连续三周期同相位全座确定、跨周期逐点一致、全点有限且末点落在出口', async () => {
  const THREE = await import('three')
  const { COASTER_CYCLE } = await import('../../life/ride-phase.ts')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const { COASTER_UNSEAT_EXIT, coasterSeat, coasterUnseatPath } = await import('./seat.ts')

  const pose = await fakePose()
  const tStop = 1
  const times = [tStop, tStop + COASTER_CYCLE, tStop + COASTER_CYCLE * 2]

  for (const [cars, desk] of [[8, true], [5, false]]) {
    const fn = coasterSeat(pose, cars, desk, COASTER_SEAT.eye, COASTER_SEAT.look)
    const seat = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot: 0 }), true)

    const total = cars * 2
    const basePaths = new Array(total)
    for (let k = 0; k < times.length; k++) {
      const t = times[k]
      for (let slot = 0; slot < total; slot++) {
        const p1 = coasterUnseatPath(slot, t)
        const p2 = coasterUnseatPath(slot, t)
        assertFiniteCoasterPath(p1, `cars=${cars} t=${t} slot=${slot}`)
        assert.deepEqual(p1, p2, `cars=${cars} t=${t} slot=${slot} 两次调用结果不一致`)
        if (k === 0) basePaths[slot] = p1
        else assertPathClose(p1, basePaths[slot], 1e-6, `cars=${cars} k=${k} t=${t} slot=${slot}`)
        if (COASTER_UNSEAT_EXIT) {
          const last = p1[p1.length - 1]
          assert.ok(Math.hypot(last[0] - COASTER_UNSEAT_EXIT[0], last[1] - COASTER_UNSEAT_EXIT[1]) <= 1e-3, `cars=${cars} t=${t} slot=${slot} 末点偏离出口`)
        }
      }
    }
  }
})

test('破浪过山车 V2 台阶互换：上客闸 / 上客点 / 上座走位在东台阶（x 164），下客点与出口在西台阶（x 156.5）', async () => {
  const THREE = await import('three')
  const flow = (await import('./flow.ts')).default
  const { boardPath, COASTER_UNSEAT_EXIT } = await import('./seat.ts')
  const { PACIFIC_SPEC, PACIFIC_EXITS } = await import('../../lands/pacific/spec.ts')
  const a = PACIFIC_SPEC.attractions.find(x => x.id === 'pacific.coaster')
  assert.equal(a.entrance[0], 164, `入口闸 x ${a.entrance[0]}（应在东台阶）`)
  assert.equal(PACIFIC_EXITS.coaster[0], 156.5, `出口 x ${PACIFIC_EXITS.coaster[0]}（应在西台阶）`)
  assert.deepEqual(flow.load, [164, 79.0])
  assert.deepEqual(flow.unload, [156.5, 79.0])
  assert.deepEqual(COASTER_UNSEAT_EXIT, [156.5, 79.0])
  // 尾车（离东台阶最远）外侧座：折线从上客点起、沿东台阶上站台；站台段离北沿立柱（z 84）≥ 0.9 m
  const seat = new THREE.Vector3(149.65 - 0.34, 3, 88)
  const p = boardPath(seat, new THREE.Vector3(149.65 + 0.34, 3, 88), true)
  assert.ok(Math.hypot(p[0].x - 164, p[0].z - 79) < 1e-6, `首点 ${p[0].x},${p[0].z}`)
  for (const i of [1, 2, 3]) assert.equal(p[i].x, 164, `第 ${i} 点不在东台阶 x ${p[i].x}`)
  for (let i = 3; i < p.length - 2; i++) assert.ok(p[i].z >= 84.9 - 1e-9, `站台段第 ${i} 点贴立柱 z ${p[i].z}`)
})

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

test('破浪过山车 V2 台阶互换：离座走线 + 出口通道与上客线 / 引道栏 / 队列线零交叉，离上客线 ≥ 0.9 m（两档全座）', { timeout: 180000 }, async () => {
  const THREE = await import('three')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const { flowWorld } = await import('../../play/unseat-check.mjs')
  const { coasterSeat, coasterUnseatPath } = await import('./seat.ts')

  const w = await flowWorld()
  const e = w.enc.get('pacific.coaster')
  assert.ok(e, 'pacific.coaster 缺少围合')
  assert.ok(Array.isArray(e.board) && e.board.length >= 2, 'pacific.coaster 缺少上客线 e.board')
  assert.ok(Array.isArray(e.queue) && e.queue.length >= 2, 'pacific.coaster 缺少队列线 e.queue')
  assert.ok(Array.isArray(e.corridor), 'pacific.coaster 缺少引道栏 e.corridor')
  for (let j = 0; j < e.corridor.length; j++) {
    const seg = e.corridor[j]
    assert.ok(seg && Array.isArray(seg.a) && Array.isArray(seg.b), `pacific.coaster 引道栏 e.corridor[${j}] 格式异常`)
  }
  assert.ok(Array.isArray(e.exitPath) && e.exitPath.length >= 2, 'pacific.coaster 缺少出口通道 e.exitPath')

  const pose = await fakePose()
  const tStop = 1
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (const [cars, desk] of [[8, true], [5, false]]) {
    const fn = coasterSeat(pose, cars, desk, COASTER_SEAT.eye, COASTER_SEAT.look)
    const total = cars * 2
    for (let slot = 0; slot < total; slot++) {
      assert.equal(fn(tStop, seat, fwd, { stage: 'landed', rideT: 9, slot }), true, `cars=${cars} desk=${desk} slot=${slot} 读座失败`)
      const p = coasterUnseatPath(slot)
      assert.ok(Array.isArray(p) && p.length >= 2, `cars=${cars} desk=${desk} slot=${slot} 无离座走线`)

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
            `cars=${cars} desk=${desk} slot=${slot} 出口线第 ${i} 段 ${fmtSeg(a, b)} 与上客线 e.board 第 ${j} 段 ${fmtSeg(e.board[j], e.board[j + 1])} 相交`,
          )
        }
        for (let j = 0; j + 1 < e.queue.length; j++) {
          assert.ok(
            !segX(a, b, e.queue[j], e.queue[j + 1]),
            `cars=${cars} desk=${desk} slot=${slot} 出口线第 ${i} 段 ${fmtSeg(a, b)} 与队列线 e.queue 第 ${j} 段 ${fmtSeg(e.queue[j], e.queue[j + 1])} 相交`,
          )
        }
        for (let j = 0; j < e.corridor.length; j++) {
          const seg = e.corridor[j]
          assert.ok(
            !segX(a, b, seg.a, seg.b),
            `cars=${cars} desk=${desk} slot=${slot} 出口线第 ${i} 段 ${fmtSeg(a, b)} 与引道栏 e.corridor 第 ${j} 段 ${fmtSeg(seg.a, seg.b)} 相交`,
          )
        }

        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1])
        assert.ok(Number.isFinite(segLen), `cars=${cars} desk=${desk} slot=${slot} 出口线第 ${i} 段长度非法`)
        const steps = Math.max(1, Math.ceil(segLen / 0.1))
        for (let k = 0; k <= steps; k++) {
          const u = k / steps
          const sx = k === steps ? b[0] : a[0] + (b[0] - a[0]) * u
          const sz = k === steps ? b[1] : a[1] + (b[1] - a[1]) * u
          const d = pointPolylineDist(sx, sz, e.board)
          assert.ok(
            d >= 0.9,
            `cars=${cars} desk=${desk} slot=${slot} 出口线第 ${i} 段采样点 (${sx.toFixed(3)}, ${sz.toFixed(3)}) 离上客线 e.board 仅 ${d.toFixed(3)} m < 0.9 m`,
          )
        }
      }
    }
  }
})
