// IDOK-644 V2-RIDEPAX 步行游览乘坐补画游客：进表、NPC 读座不碰共用计时、朝前进方向、上下座画在 sim 位置。
import { register } from 'node:module'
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

import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'

const {
  SEATED_RIDES, WALK_RIDES, TOUR_RIDES,
  TOUR_FACE_DT, TOUR_MOVE_MPS, SEAT_STAND_EYE_M,
  riderSeats, readRiderSeat, tourFacing,
} = await import('./seated.ts')
const { castleSeat, CAPACITY, DURATION } = await import('../rides/dream.castle/seat.ts')
const water = await import('../rides/dream.water/seat.ts')

const yuelao = await import('../rides/mantuoluo.yuelao/seat.ts')
const { rideDuration } = await import('../play/ride-flow.ts')

const fuman = await import('../rides/mantuoluo.fuman/seat.ts')

const wcastle = await import('../rides/west.castle/seat.ts')

// standY：NPC 站姿眼位不低于局部地面 + 1.6（水世界落水后镜头蹲在水里，人照站在池岸面），只比 x / z、y 只许抬高
const RIDEPAX = [
  { id: 'dream.castle', make: () => castleSeat(new THREE.Matrix4()), capacity: CAPACITY, duration: DURATION, walk: true },
  { id: 'dream.water', make: () => water.waterSeat(new THREE.Matrix4(), false), capacity: water.WATER_CAPACITY, duration: water.RIDE_SECONDS, walk: true, standY: true },
  { id: 'mantuoluo.yuelao', make: () => yuelao.tourSeat, capacity: yuelao.CAPACITY, duration: rideDuration(45), walk: true },
  { id: 'mantuoluo.fuman', make: () => fuman.tourSeat, capacity: fuman.CAPACITY, duration: rideDuration(60), walk: true },
  { id: 'west.castle', make: () => wcastle.castleSeat, capacity: wcastle.rows * wcastle.columns, duration: 40, walk: false },
]

const near = (a, b, msg, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} ≠ ${b}`)
const nearV3 = (a, b, msg, eps = 1e-9) => {
  near(a.x, b.x, `${msg}.x`, eps)
  near(a.y, b.y, `${msg}.y`, eps)
  near(a.z, b.z, `${msg}.z`, eps)
}

for (const r of RIDEPAX) {
  test(`${r.id} 进表`, () => {
    assert.ok(SEATED_RIDES.has(r.id), `${r.id} in SEATED_RIDES`)
    assert.ok(TOUR_RIDES.has(r.id), `${r.id} in TOUR_RIDES`)
    if (r.walk) assert.ok(WALK_RIDES.has(r.id), `${r.id} in WALK_RIDES`)
  })

  test(`${r.id} 座位回调 NPC 分支不碰共用计时`, () => {
    const fn = r.make()
    const p = 3
    const seq = [0, 1.5, r.duration / 3, r.duration / 2, r.duration - 0.5]
    const ref = seq.map(rideT => {
      const eye = new THREE.Vector3()
      const fwd = new THREE.Vector3()
      assert.equal(fn(rideT, eye, fwd, { stage: 'ride', rideT, slot: p }), true)
      return { rideT, eye, fwd }
    })

    const resolve = riderSeats(new Map(), new Map([[r.id, fn]]))
    const eye = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    const probes = [
      { stage: 'ride', rideT: r.duration * 0.75, t: 50 },
      { stage: 'ride', rideT: r.duration * 0.25, t: 50 },
      { stage: 'ride', rideT: r.duration * 0.25, t: 50 },
      { stage: 'seating', rideT: 0, t: 51 },
      { stage: 'landed', rideT: r.duration, t: 52 },
      { stage: 'ride', rideT: 0.5, t: 49 },
    ]
    for (let slot = 0; slot < r.capacity; slot++) {
      if (slot === p) continue
      for (const pr of probes) {
        const ctx = { stage: pr.stage, rideT: pr.rideT, slot, npc: true, pose: 'walk' }
        assert.equal(resolve(r.id, pr.t, eye, fwd, ctx), true)
      }
    }

    for (const item of ref) {
      const e2 = new THREE.Vector3()
      const f2 = new THREE.Vector3()
      assert.equal(fn(item.rideT, e2, f2, { stage: 'ride', rideT: item.rideT, slot: p }), true)
      nearV3(e2, item.eye, `${r.id} eye @${item.rideT}`, 1e-9)
      nearV3(f2, item.fwd, `${r.id} fwd @${item.rideT}`, 1e-9)
    }
  })

  test(`${r.id} NPC 走同一条游线`, () => {
    const fn = r.make()
    const resolve = riderSeats(new Map(), new Map([[r.id, fn]]))
    const pEye = new THREE.Vector3()
    const pFwd = new THREE.Vector3()
    const nEye = new THREE.Vector3()
    const nFwd = new THREE.Vector3()
    const times = []
    for (let rideT = 0; rideT < r.duration; rideT += 2) times.push(rideT)
    times.push(r.duration)
    for (let slot = 0; slot < r.capacity; slot++) {
      for (const rideT of times) {
        assert.equal(fn(rideT, pEye, pFwd, { stage: 'ride', rideT, slot }), true)
        const ctx = { stage: 'ride', rideT, slot, npc: true, pose: r.walk ? 'walk' : 'sit' }
        assert.equal(resolve(r.id, rideT, nEye, nFwd, ctx), true)
        if (r.standY) {
          near(nEye.x, pEye.x, `${r.id} s=${slot} t=${rideT} x`)
          near(nEye.z, pEye.z, `${r.id} s=${slot} t=${rideT} z`)
          assert.ok(nEye.y >= pEye.y - 1e-9, `${r.id} s=${slot} t=${rideT} y`)
        } else nearV3(nEye, pEye, `${r.id} s=${slot} t=${rideT}`, 1e-9)
      }
    }
  })

  test(`${r.id} NPC 朝前进方向、候走站着不踏步`, () => {
    const fn = r.make()
    const resolve = riderSeats(new Map(), new Map([[r.id, fn]]))
    const eye = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    const p0 = new THREE.Vector3()
    const p0f = new THREE.Vector3()
    const p1 = new THREE.Vector3()
    const p1f = new THREE.Vector3()
    const step = TOUR_MOVE_MPS * TOUR_FACE_DT
    let walkN = 0
    let standN = 0

    for (let slot = 0; slot < r.capacity; slot++) {
      for (let rideT = 0; rideT <= r.duration; rideT += 0.5) {
        const ctx = { stage: 'ride', rideT, slot, npc: true, pose: r.walk ? 'walk' : 'sit' }
        assert.equal(resolve(r.id, rideT, eye, fwd, ctx), true)
        if (ctx.pose === 'sit') continue
        assert.equal(fn(rideT, p0, p0f, { stage: 'ride', rideT, slot }), true)
        assert.equal(fn(rideT + TOUR_FACE_DT, p1, p1f, { stage: 'ride', rideT: rideT + TOUR_FACE_DT, slot }), true)
        const dx = p1.x - p0.x
        const dz = p1.z - p0.z
        assert.equal(fwd.y, 0, `${r.id} s=${slot} t=${rideT} fwd.y`)
        if (dx * dx + dz * dz > step * step) {
          walkN++
          assert.equal(ctx.pose, 'walk', `${r.id} s=${slot} t=${rideT} walk`)
          const fLen = Math.hypot(fwd.x, fwd.z)
          const dLen = Math.hypot(dx, dz)
          assert.ok(fLen > 0, `${r.id} s=${slot} t=${rideT} fwd non-zero`)
          const cos = (fwd.x * dx + fwd.z * dz) / (fLen * dLen)
          assert.ok(cos > 0.999, `${r.id} s=${slot} t=${rideT} cos=${cos}`)
        } else {
          standN++
          assert.equal(ctx.pose, 'stand', `${r.id} s=${slot} t=${rideT} stand`)
        }
      }
    }
    assert.ok(walkN > 0 && standN > 0, `${r.id} walkN=${walkN} standN=${standN}`)
  })
}

test('上下座画在 sim 流程位置', () => {
  const ground = () => 0
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const ctx = { stage: 'seating', rideT: 0, slot: 2, npc: true, pose: 'walk' }

  for (const r of RIDEPAX) {
    const fn = r.make()
    const resolve = riderSeats(new Map(), new Map([[r.id, fn]]))

    const seatE = new THREE.Vector3()
    const seatF = new THREE.Vector3()
    assert.equal(fn(0, seatE, seatF, { stage: 'seating', rideT: 0, slot: 2 }), true)

    const seatInfo = { id: r.id, stage: 'seating', rideT: 0, slot: 2, stageT: 0.3, x: seatE.x + 3, z: seatE.z, h: 0 }
    assert.equal(readRiderSeat(seatInfo, resolve, 0, eye, fwd, ctx, ground), true)
    nearV3(eye, { x: seatInfo.x, y: SEAT_STAND_EYE_M, z: seatInfo.z }, `${r.id} seating eye`)
    assert.equal(ctx.pose, 'walk')
    assert.ok(fwd.x < 0, `${r.id} seating fwd.x=${fwd.x}`)
    assert.equal(fwd.y, 0)
    near(fwd.z, 0, `${r.id} seating fwd.z`)

    const seatAt = { id: r.id, stage: 'seating', rideT: 0, slot: 2, stageT: 0.3, x: seatE.x, z: seatE.z, h: 0 }
    assert.equal(readRiderSeat(seatAt, resolve, 0, eye, fwd, ctx, ground), true)
    nearV3(eye, { x: seatE.x, y: SEAT_STAND_EYE_M, z: seatE.z }, `${r.id} seating arrived eye`)
    assert.equal(ctx.pose, 'stand')

    const endE = new THREE.Vector3()
    const endF = new THREE.Vector3()
    assert.equal(fn(r.duration, endE, endF, { stage: 'landed', rideT: r.duration, slot: 2 }), true)

    const unseatInfo = { id: r.id, stage: 'unseating', rideT: r.duration, slot: 2, stageT: 0.3, x: endE.x + 3, z: endE.z, h: 0 }
    assert.equal(readRiderSeat(unseatInfo, resolve, r.duration, eye, fwd, ctx, ground), true)
    nearV3(eye, { x: unseatInfo.x, y: SEAT_STAND_EYE_M, z: unseatInfo.z }, `${r.id} unseating eye`)
    assert.equal(ctx.pose, 'walk')
    assert.ok(fwd.x > 0, `${r.id} unseating fwd.x=${fwd.x}`)
    assert.equal(fwd.y, 0)
    near(fwd.z, 0, `${r.id} unseating fwd.z`)

    const unseatAt = { id: r.id, stage: 'unseating', rideT: r.duration, slot: 2, stageT: 0.3, x: endE.x, z: endE.z, h: 0 }
    assert.equal(readRiderSeat(unseatAt, resolve, r.duration, eye, fwd, ctx, ground), true)
    nearV3(eye, { x: endE.x, y: SEAT_STAND_EYE_M, z: endE.z }, `${r.id} unseating arrived eye`)
    assert.equal(ctx.pose, 'stand')
  }

  const pandaFn = (_t, e, f) => (e.set(5, 1.6, 5), f.set(0, 0, -1), true)
  const pandaResolve = riderSeats(new Map(), new Map([['europe.panda', pandaFn]]))
  const pandaInfo = { id: 'europe.panda', stage: 'seating', rideT: 0, slot: 0, stageT: 0.3, x: 20, z: 30, h: 0 }
  assert.equal(readRiderSeat(pandaInfo, pandaResolve, 0, eye, fwd, ctx, ground), true)
  nearV3(eye, { x: 5, y: 1.6, z: 5 }, 'europe.panda seating eye')
})

test('tourFacing 非 NPC 原样返回', () => {
  for (const r of RIDEPAX) {
    const fn = r.make()
    const samples = [
      { stage: 'ride', rideT: 0, slot: 5 },
      { stage: 'ride', rideT: r.duration * 0.45, slot: 0 },
      { stage: 'landed', rideT: r.duration, slot: 1 },
    ]
    for (const s of samples) {
      const e0 = new THREE.Vector3()
      const f0 = new THREE.Vector3()
      const e1 = new THREE.Vector3()
      const f1 = new THREE.Vector3()
      assert.equal(fn(s.rideT, e0, f0, { ...s }), true)
      assert.equal(tourFacing(fn, s.rideT, e1, f1, { ...s }), true)
      assert.equal(e1.x, e0.x)
      assert.equal(e1.y, e0.y)
      assert.equal(e1.z, e0.z)
      assert.equal(f1.x, f0.x)
      assert.equal(f1.y, f0.y)
      assert.equal(f1.z, f0.z)
    }
  }
})

test('眼位不被 tourFacing 改动', () => {
  for (const r of RIDEPAX) {
    const fn = r.make()
    const samples = [
      { stage: 'seating', rideT: 0, slot: 2 },
      { stage: 'ride', rideT: 0, slot: r.capacity - 1 },
      { stage: 'ride', rideT: r.duration * 0.3, slot: 0 },
      { stage: 'ride', rideT: r.duration * 0.5, slot: 4 },
      { stage: 'landed', rideT: r.duration, slot: 0 },
    ]
    for (const s of samples) {
      const e0 = new THREE.Vector3()
      const f0 = new THREE.Vector3()
      const e1 = new THREE.Vector3()
      const f1 = new THREE.Vector3()
      assert.equal(fn(s.rideT, e0, f0, { ...s, npc: true, pose: 'walk' }), true)
      assert.equal(tourFacing(fn, s.rideT, e1, f1, { ...s, npc: true, pose: 'walk' }), true)
      assert.equal(e1.x, e0.x)
      assert.equal(e1.y, e0.y)
      assert.equal(e1.z, e0.z)
    }
  }
})

test('dream.water NPC 滑槽里坐着滑、落水起身后站在池岸面走出', () => {
  const fn = water.waterSeat(new THREE.Matrix4(), false)
  const resolve = riderSeats(new Map(), new Map([['dream.water', fn]]))
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const pEye = new THREE.Vector3()
  const pFwd = new THREE.Vector3()
  let sitN = 0
  for (let slot = 0; slot < water.WATER_CAPACITY; slot++) {
    for (let rideT = 0; rideT <= water.RIDE_SECONDS; rideT += 0.25) {
      const t = 6 * slot / (water.WATER_CAPACITY - 1) + rideT
      const ctx = { stage: 'ride', rideT, slot, npc: true, pose: 'walk' }
      assert.equal(resolve('dream.water', rideT, eye, fwd, ctx), true)
      assert.equal(fn(rideT, pEye, pFwd, { stage: 'ride', rideT, slot }), true)
      if (t > water.NPC_SIT_FROM && t < water.NPC_SIT_TO) {
        sitN++
        assert.equal(ctx.pose, 'sit', `s=${slot} t=${t}`)
        // 坐姿段眼位与镜头同一条槽线
        nearV3(eye, pEye, `s=${slot} t=${t}`)
      } else {
        assert.notEqual(ctx.pose, 'sit', `s=${slot} t=${t}`)
        assert.ok(eye.y >= 1.6 - 1e-9, `s=${slot} t=${t} 站姿脚底不低于地面 y=${eye.y}`)
      }
    }
  }
  assert.ok(sitN > 0)
})

test('west.castle NPC 演出中坐在本座、走进走出画走姿；请上台只接管玩家', async () => {
  const wc = await import('../rides/west.castle/seat.ts')
  const resolve = riderSeats(new Map(), new Map([['west.castle', wc.castleSeat]]))
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const pEye = new THREE.Vector3()
  const pFwd = new THREE.Vector3()
  for (let slot = 0; slot < wc.rows * wc.columns; slot++) {
    const ctx = { stage: 'ride', rideT: 20, slot, npc: true, pose: 'sit' }
    assert.equal(resolve('west.castle', 20, eye, fwd, ctx), true)
    assert.equal(ctx.pose, 'sit', `slot ${slot} 演出中坐着`)
    const c = wc.chair(Math.floor(slot / wc.columns), slot % wc.columns)
    near(eye.y, c.y + 0.82, `slot ${slot} 坐姿眼位`)
    const w = { stage: 'ride', rideT: 1, slot, npc: true, pose: 'sit' }
    assert.equal(resolve('west.castle', 1, eye, fwd, w), true)
    assert.equal(w.pose, 'walk', `slot ${slot} 走进`)
  }
  // 落座段（本排前沿 → 座心）是背对椅背倒退落座：整段画坐姿，走姿只在前沿之外；坐下后不再回走姿
  for (let slot = 0; slot < wc.rows * wc.columns; slot++) {
    const c = wc.chair(Math.floor(slot / wc.columns), slot % wc.columns)
    assert.equal(resolve('west.castle', 20, eye, fwd, { stage: 'ride', rideT: 20, slot, npc: true, pose: 'sit' }), true)
    const sx = eye.x, sz = eye.z
    let sat = false
    for (let t = 0; t <= 6; t += 0.05) {
      const k = { stage: 'ride', rideT: t, slot, npc: true, pose: 'sit' }
      assert.equal(resolve('west.castle', t, eye, fwd, k), true)
      if (k.pose === 'sit') { sat = true; continue }
      assert.ok(!sat, `slot ${slot} t=${t.toFixed(2)} 坐下后又画走姿`)
      assert.ok(Math.hypot(eye.x - sx, eye.z - sz) >= 0.35 - 1e-3, `slot ${slot} t=${t.toFixed(2)} 落座段画了走姿`)
      assert.ok(eye.y >= Math.min(1.6, c.y - 0.35 + 1.6) - 1e-3, `slot ${slot} t=${t.toFixed(2)} 走姿眼位低于站姿`)
    }
    assert.ok(sat, `slot ${slot} 走进后坐下`)
  }
  // 请上台：插件写的是玩家座号；NPC 同号读座仍在本座，玩家读座被接管
  const keep = { ...wc.volunteer }
  try {
    Object.assign(wc.volunteer, { slot: 3, d: 1.2, look: -1, back: false })
    assert.equal(resolve('west.castle', 20, eye, fwd, { stage: 'ride', rideT: 20, slot: 3, npc: true, pose: 'sit' }), true)
    const c = wc.chair(Math.floor(3 / wc.columns), 3 % wc.columns)
    near(eye.y, c.y + 0.82, 'NPC 不上台')
    assert.equal(wc.castleSeat(20, pEye, pFwd, { stage: 'ride', rideT: 20, slot: 3 }), true)
    assert.ok(pEye.distanceTo(eye) > 0.05, '玩家被请上台接管')
  } finally {
    Object.assign(wc.volunteer, keep)
  }
})
