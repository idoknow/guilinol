import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

register(
  'data:text/javascript,' +
    encodeURIComponent(`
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
}`),
)

import * as THREE from 'three'

const {shenmaSeat} = await import('./seat.ts')
const {default: flow} = await import('./flow.ts')
const {createRideCamera} = await import('../../ride-camera.ts')

const DT = 1 / 60
const SCREEN_X = 148
const SCREEN_Z = 213.74
const PLACE = new THREE.Matrix4().makeRotationY(Math.PI).setPosition(148, 2, 205.5)
const HALL = {Y0: 0.9, zF: 5.4, zP: -1.5 + 8.4, xE: 7.4, row0: -2.4, rowW: 12.4, sy: 3.9, zbi: -8.24}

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

const INV = PLACE.clone().invert()

/** slot 进场走位第一次走到侧阶梯走道半腰（局部 |x| > 6.5、z < 1.0）的时刻：镜头区在这一段起作用。 */
function stripT(slot) {
  const seat = shenmaSeat(HALL, PLACE, flow.load)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  for (let i = 0; i < 20 / DT; i++) {
    seat(100 + i * DT, eye, fwd, {stage: 'seating', rideT: 0, slot})
    const l = eye.clone().applyMatrix4(INV)
    if (Math.abs(l.x) > 6.5 && l.z < 1.0) return +(i * DT).toFixed(3)
  }
  throw new Error(`slot ${slot} 进场没走侧阶梯走道`)
}

function makeRig(opts) {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 400)
  const player = {yaw: 0, pitch: 0, cameraFloor: () => -Infinity}
  const cam = createRideCamera(camera, player)
  cam.enter(opts)
  return {camera, player, cam}
}

test('V2-CAMFIX 2C 神马影院侧阶梯走道段视线转向银幕并上抬（slot 0 西侧）', () => {
  const T0 = stripT(0)
  const seat = shenmaSeat(HALL, PLACE, flow.load)
  const z = makeRig({...flow.camera})
  const b = makeRig({...flow.camera, zones: undefined})
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(T0 / DT); i++) {
    const t = i * DT
    seat(100 + t, eye, fwd, {stage: 'seating', rideT: 0, slot: 0})
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  const toScreen = Math.atan2(-(SCREEN_X - eye.x), -(SCREEN_Z - eye.z))
  const errZ = Math.abs(wrap(lookYaw(z.camera) - toScreen))
  const err0 = Math.abs(wrap(lookYaw(b.camera) - toScreen))
  const gain = err0 - errZ
  assert.ok(
    errZ <= 0.2 && gain >= 0.03,
    `slot 0 t=${T0} 西侧阶梯走道（x=${eye.x.toFixed(2)} z=${eye.z.toFixed(2)}）转向银幕不足：无 zones 夹角 ${err0.toFixed(4)} rad，zones 夹角 ${errZ.toFixed(4)} rad，改善 ${gain.toFixed(4)} rad（走位视线已偏银幕，要求 zones 夹角 ≤ 0.2、再改善 ≥ 0.03）`,
  )

  const pitchZ = lookPitch(z.camera)
  const pitch0 = lookPitch(b.camera)
  const lift = pitchZ - pitch0
  assert.ok(
    lift >= 0.05,
    `slot 0 t=${T0} 西侧阶梯走道视线仰角上抬不足：zones=${pitchZ.toFixed(4)} rad，无 zones=${pitch0.toFixed(4)} rad，差值 ${lift.toFixed(4)} rad < 0.05`,
  )

  const posD = z.camera.position.distanceTo(b.camera.position)
  assert.ok(
    posD < 1e-6,
    `slot 0 t=${T0} 西侧阶梯走道 zones 版不应移动相机眼位：位置差 ${posD.toExponential(3)} m ≥ 1e-6`,
  )
})

test('V2-CAMFIX 2C 神马影院落座帧不变（slot 0，t = 12 s）', () => {
  const seat = shenmaSeat(HALL, PLACE, flow.load)
  const z = makeRig({...flow.camera})
  const b = makeRig({...flow.camera, zones: undefined})
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(12.0 / DT); i++) {
    const t = i * DT
    seat(100 + t, eye, fwd, {stage: 'seating', rideT: 0, slot: 0})
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  const dot = Math.abs(z.camera.quaternion.dot(b.camera.quaternion))
  assert.ok(dot > 1 - 1e-6, `slot 0 t=12.0 落座后四元数未恢复一致：|q1·q2|=${dot.toFixed(9)} ≤ 1-1e-6`)
})

test('V2-CAMFIX 2C 神马影院侧阶梯走道段视线转向银幕（slot 9 东侧）', () => {
  const T0 = stripT(9)
  const seat = shenmaSeat(HALL, PLACE, flow.load)
  const z = makeRig({...flow.camera})
  const b = makeRig({...flow.camera, zones: undefined})
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(T0 / DT); i++) {
    const t = i * DT
    seat(100 + t, eye, fwd, {stage: 'seating', rideT: 0, slot: 9})
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  const toScreen = Math.atan2(-(SCREEN_X - eye.x), -(SCREEN_Z - eye.z))
  const errZ = Math.abs(wrap(lookYaw(z.camera) - toScreen))
  const err0 = Math.abs(wrap(lookYaw(b.camera) - toScreen))
  const gain = err0 - errZ
  assert.ok(
    errZ <= 0.2 && gain >= 0.03,
    `slot 9 t=${T0} 东侧阶梯走道（x=${eye.x.toFixed(2)} z=${eye.z.toFixed(2)}）转向银幕不足：无 zones 夹角 ${err0.toFixed(4)} rad，zones 夹角 ${errZ.toFixed(4)} rad，改善 ${gain.toFixed(4)} rad（走位视线已偏银幕，要求 zones 夹角 ≤ 0.2、再改善 ≥ 0.03）`,
  )
})

test('V2-CAMFIX 2C 神马影院散场背向银幕经过走道不回头', () => {
  // 银幕在 z=213.74；东/西侧阶梯走道区 x=154.8 / 141.2、z∈[200.8, 208.3]，沿 −z 背向银幕走时夹角 2.24–2.57 rad > aimCone 1.4，偏转渐退为 0
  const fwd = new THREE.Vector3(0, 0, -1)
  const steps = Math.round(3.0 / DT)
  for (const [label, x] of [
    ['东侧阶梯走道', 154.8],
    ['西侧阶梯走道', 141.2],
  ]) {
    const z = makeRig({...flow.camera})
    const b = makeRig({...flow.camera, zones: undefined})
    const eye = new THREE.Vector3()

    for (let i = 0; i <= steps; i++) {
      const k = i / steps
      eye.set(x, 3.6, 207.5 - 6.0 * k)
      z.cam.frame(DT, eye, fwd)
      b.cam.frame(DT, eye, fwd)
      const yawDiff = Math.abs(wrap(lookYaw(z.camera) - lookYaw(b.camera)))
      assert.ok(
        yawDiff < 0.02,
        `${label}背向银幕第 ${i} 帧（x=${x} z=${eye.z.toFixed(2)}）不应回头：zones 与无 zones lookYaw 差 ${yawDiff.toFixed(4)} rad ≥ 0.02`,
      )
      const pitchDiff = Math.abs(lookPitch(z.camera) - lookPitch(b.camera))
      assert.ok(
        pitchDiff < 0.02,
        `${label}背向银幕第 ${i} 帧（x=${x} z=${eye.z.toFixed(2)}）不应抬头看银幕：lookPitch 差 ${pitchDiff.toFixed(4)} rad ≥ 0.02`,
      )
    }
  }
})
