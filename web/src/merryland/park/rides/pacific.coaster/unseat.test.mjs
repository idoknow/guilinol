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
      // 台阶段 P4→P5 沿 x = 164；P5 与末点落地（h = 0）
      assert.equal(p1[4][0], 164)
      assert.equal(p1[5][0], 164)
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
