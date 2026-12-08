import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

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

import * as THREE from 'three'

const { MLD_SITES } = await import('../../../contract.ts')
const { pandaSeat } = await import('./seat.ts')
const { default: flow } = await import('./flow.ts')
const { frontToRoad } = await import('../../kits/legacy.ts')
const { groundHeight } = await import('../../terrain.ts')
const { rideHeightK } = await import('../../life/ride-phase.ts')
const { createRideCamera } = await import('../../ride-camera.ts')

const DT = 1 / 60
const AX = 17.2
const AZ = -64.02

const site = MLD_SITES.blueCastle
const frame = {
  ...site,
  y: groundHeight(site.x, site.z),
  ky: rideHeightK('marcoPlaza'),
  ry: frontToRoad(site.x, site.z, site.rot, site.hd),
}

const tmpLook = new THREE.Vector3()

function wrap(a) {
  let x = (a + Math.PI) % (2 * Math.PI)
  if (x < 0) x += 2 * Math.PI
  return x - Math.PI
}

function lookYaw(camera) {
  tmpLook.set(0, 0, -1).applyQuaternion(camera.quaternion)
  return Math.atan2(-tmpLook.x, -tmpLook.z)
}

function lookPitch(camera) {
  tmpLook.set(0, 0, -1).applyQuaternion(camera.quaternion)
  return Math.asin(Math.max(-1, Math.min(1, tmpLook.y)))
}

function makeRig(opts) {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 400)
  const player = { yaw: 0, pitch: 0, cameraFloor: () => -Infinity }
  const cam = createRideCamera(camera, player)
  cam.enter(opts)
  return { camera, player, cam }
}

test('V2-CAMFIX 2C 坡上相位 φ=10.5 第一视角 3.0 s 视线内收', () => {
  const seat = pandaSeat(frame)
  const z = makeRig({ ...flow.camera })
  const b = makeRig({ ...flow.camera, zones: undefined })
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(3.0 / DT); i++) {
    const rideT = i * DT
    seat(1000 + 10.5 + rideT, eye, fwd, { stage: 'ride', rideT, slot: 3 })
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  const yawZ = lookYaw(z.camera)
  const yaw0 = lookYaw(b.camera)
  const diff = Math.abs(wrap(yawZ - yaw0))
  assert.ok(diff >= 0.45, `3.0 s 时 zones 版与无 zones 版水平方位差不足：${diff.toFixed(4)} rad < 0.45（yawZ=${yawZ.toFixed(4)} yaw0=${yaw0.toFixed(4)}）`)

  const toAxis = Math.atan2(-(AX - eye.x), -(AZ - eye.z))
  const errZ = Math.abs(wrap(yawZ - toAxis))
  const err0 = Math.abs(wrap(yaw0 - toAxis))
  const gain = err0 - errZ
  assert.ok(gain >= 0.45, `3.0 s 时 zones 版朝塔轴内收不足：无 zones 夹角 ${err0.toFixed(4)} rad，zones 夹角 ${errZ.toFixed(4)} rad，改善 ${gain.toFixed(4)} rad < 0.45`)

  // 熊猫区 pitch = -0.12（aimPitch 未开）；3.0 s 时眼位已在塔区坡上足够久（ZONE_K=2 缓动已到位，同帧 zYaw 已内收 ≥ 0.45 rad）
  const pitchZ = lookPitch(z.camera)
  const pitch0 = lookPitch(b.camera)
  const pitchDrop = pitch0 - pitchZ
  assert.ok(
    Math.abs(pitchDrop - 0.12) <= 0.06,
    `3.0 s 时 zones 版俯仰相对无 zones 版下压偏离 0.12 ± 0.06 rad：pitchZ=${pitchZ.toFixed(4)} pitch0=${pitch0.toFixed(4)} 差值 ${pitchDrop.toFixed(4)} rad`
  )
})

test('V2-CAMFIX 2C 闸口相位 φ=1.5 第一视角 0–8 s 与无 zones 逐帧一致', () => {
  const seat = pandaSeat(frame)
  const z = makeRig({ ...flow.camera })
  const b = makeRig({ ...flow.camera, zones: undefined })
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(8.0 / DT); i++) {
    const rideT = i * DT
    seat(1000 + 1.5 + rideT, eye, fwd, { stage: 'ride', rideT, slot: 3 })
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
    const dot = Math.abs(z.camera.quaternion.dot(b.camera.quaternion))
    assert.ok(dot > 1 - 1e-9, `φ=1.5 rideT=${rideT.toFixed(2)} 四元数偏离：|q1·q2|=${dot.toFixed(12)} ≤ 1-1e-9`)
    const posD = z.camera.position.distanceTo(b.camera.position)
    assert.ok(posD < 1e-9, `φ=1.5 rideT=${rideT.toFixed(2)} 相机位置偏离：${posD.toExponential(3)} m ≥ 1e-9`)
  }
})

test('V2-CAMFIX 2C 横桥不甩头：φ=10.5 第一视角 0–36 s 区内额外水平转动 ≤ 0.05 rad/帧', () => {
  const seat = pandaSeat(frame)
  const z = makeRig({ ...flow.camera })
  const b = makeRig({ ...flow.camera, zones: undefined })
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  let prevZ = 0
  let prev0 = 0

  for (let i = 0; i <= Math.round(36 / DT); i++) {
    const rideT = i * DT
    seat(1000 + 10.5 + rideT, eye, fwd, { stage: 'ride', rideT, slot: 3 })
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
    const yZ = lookYaw(z.camera)
    const y0 = lookYaw(b.camera)
    if (i >= 1) {
      const dZ = wrap(yZ - prevZ)
      const d0 = wrap(y0 - prev0)
      const extra = Math.abs(wrap(dZ - d0))
      assert.ok(extra <= 0.05, `φ=10.5 rideT=${rideT.toFixed(2)} 镜头区单帧额外水平转动超限：${extra.toFixed(4)} rad/帧 > 0.05（dZ=${dZ.toFixed(4)} d0=${d0.toFixed(4)}）`)
    }
    prevZ = yZ
    prev0 = y0
  }
})

test('V2-CAMFIX 2C dt = 0 帧不推进区内偏转', () => {
  const seat = pandaSeat(frame)
  const z = makeRig({ ...flow.camera })
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(3.0 / DT); i++) {
    const rideT = i * DT
    seat(1000 + 10.5 + rideT, eye, fwd, { stage: 'ride', rideT, slot: 3 })
    z.cam.frame(DT, eye, fwd)
  }

  const q0 = z.camera.quaternion.clone()
  for (let k = 1; k <= 5; k++) {
    z.cam.frame(0, eye, fwd)
    const dot = Math.abs(z.camera.quaternion.dot(q0))
    assert.ok(dot > 1 - 1e-9, `第 ${k} 次 dt=0 帧改变了相机四元数：|q·q0|=${dot.toFixed(12)} ≤ 1-1e-9`)
  }
})

test('V2-CAMFIX 2C first 区内按 C 不过渡', () => {
  const seat = pandaSeat(frame)
  const a = makeRig({ ...flow.camera })
  const ref = makeRig({ ...flow.camera })
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const n = Math.round(3.0 / DT)

  for (let i = 0; i <= n; i++) {
    const rideT = i * DT
    seat(1000 + 10.5 + rideT, eye, fwd, { stage: 'ride', rideT, slot: 3 })
    a.cam.frame(DT, eye, fwd)
    ref.cam.frame(DT, eye, fwd)
  }

  const r = Math.hypot(eye.x - AX, eye.z - AZ)
  assert.ok(r < 2.0, `前置条件：3.0 s 时眼位应在塔区内（r < 2.0 m），实际 ${r.toFixed(3)} m`)
  assert.equal(a.cam.mode, 'first', `切换前 mode 应为 'first'，实际 ${a.cam.mode}`)

  a.cam.toggle()
  assert.equal(a.cam.mode, 'orbit', `塔区内首次 toggle 后 mode 应翻转为 'orbit'，实际 ${a.cam.mode}`)

  const t1 = (n + 1) * DT
  seat(1000 + 10.5 + t1, eye, fwd, { stage: 'ride', rideT: t1, slot: 3 })
  a.cam.frame(DT, eye, fwd)
  ref.cam.frame(DT, eye, fwd)
  const posD1 = a.camera.position.distanceTo(ref.camera.position)
  const dot1 = Math.abs(a.camera.quaternion.dot(ref.camera.quaternion))
  assert.ok(posD1 < 1e-6, `塔区内首次 toggle 下一帧位置偏离对照 rig：${posD1.toExponential(3)} m ≥ 1e-6`)
  assert.ok(dot1 > 1 - 1e-9, `塔区内首次 toggle 下一帧四元数偏离对照 rig：|q1·q2|=${dot1.toFixed(12)} ≤ 1-1e-9`)

  a.cam.toggle()
  assert.equal(a.cam.mode, 'first', `塔区内二次 toggle 后 mode 应翻转回 'first'，实际 ${a.cam.mode}`)

  const t2 = (n + 2) * DT
  seat(1000 + 10.5 + t2, eye, fwd, { stage: 'ride', rideT: t2, slot: 3 })
  a.cam.frame(DT, eye, fwd)
  ref.cam.frame(DT, eye, fwd)
  const posD2 = a.camera.position.distanceTo(ref.camera.position)
  const dot2 = Math.abs(a.camera.quaternion.dot(ref.camera.quaternion))
  assert.ok(posD2 < 1e-6, `塔区内二次 toggle 下一帧位置偏离对照 rig：${posD2.toExponential(3)} m ≥ 1e-6`)
  assert.ok(dot2 > 1 - 1e-9, `塔区内二次 toggle 下一帧四元数偏离对照 rig：|q1·q2|=${dot2.toFixed(12)} ≤ 1-1e-9`)
})
