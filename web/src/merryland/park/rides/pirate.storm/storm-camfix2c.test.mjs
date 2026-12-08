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

const c = await import('../../../contract.ts')
const { groundHeight } = await import('../../terrain.ts')
const lr = await import('../../lands/pirate/rides.ts')
const { stormSeat } = await import('./seat.ts')
const { default: flow } = await import('./flow.ts')
const { createRideCamera } = await import('../../ride-camera.ts')

const DT = 1 / 60
const s = c.MLD_SITES.stormWaves
const g = { x: s.x, y: groundHeight(s.x, s.z), z: s.z }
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

function makeSeat() {
  return stormSeat(lr.stormPose(g), g, lr.stormSpin)
}

function blockYawAt188() {
  const seat = makeSeat()
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  seat(188.0, eye, fwd, { stage: 'ride', rideT: 6.0, slot: 14 })
  return Math.atan2(-fwd.x, -fwd.z)
}

function makeBlockedArm(blockYaw) {
  return (q, out) => {
    const qYaw = Math.atan2(-q.bx, -q.bz)
    out.reach = Math.abs(wrap(qYaw - blockYaw)) < 0.3 ? Math.min(q.boom, 3) : q.boom
    out.zones = []
    out.nz = 0
    out.by = 0
    return out
  }
}

function openArm(q, out) {
  out.reach = q.boom
  out.zones = []
  out.nz = 0
  out.by = 0
  return out
}

function makeRig(opts, rideArm) {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 400)
  const player = { yaw: 0, pitch: 0, cameraFloor: () => -Infinity, rideArm }
  const cam = createRideCamera(camera, player)
  cam.enter(opts)
  return { camera, player, cam }
}

test('V2-CAMFIX 2C 惊涛骇浪 t=188.0 slot 14 第一视角：前方被挡时偏到开阔处', () => {
  const blockYaw = blockYawAt188()
  const seat = makeSeat()
  const z = makeRig({ ...flow.camera }, makeBlockedArm(blockYaw))
  const b = makeRig({ ...flow.camera, zones: undefined }, makeBlockedArm(blockYaw))
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(3.0 / DT); i++) {
    const elapsed = i * DT
    seat(185.0 + elapsed, eye, fwd, { stage: 'ride', rideT: 3.0 + elapsed, slot: 14 })
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  const yawZ = lookYaw(z.camera)
  const yaw0 = lookYaw(b.camera)
  const diff = Math.abs(wrap(yawZ - yaw0))
  assert.ok(diff >= 0.3, `t=188.0 slot 14 前方 3 m 被挡时 zones 版未偏到开阔处：水平方位差 ${diff.toFixed(4)} rad < 0.3（yawZ=${yawZ.toFixed(4)} yaw0=${yaw0.toFixed(4)} blockYaw=${blockYaw.toFixed(4)}）`)
})

test('V2-CAMFIX 2C 惊涛骇浪环绕不受 zones 影响', () => {
  const blockYaw = blockYawAt188()
  const seat = makeSeat()
  const z = makeRig({ ...flow.camera }, makeBlockedArm(blockYaw))
  const b = makeRig({ ...flow.camera, zones: undefined }, makeBlockedArm(blockYaw))
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(3.0 / DT); i++) {
    const elapsed = i * DT
    seat(185.0 + elapsed, eye, fwd, { stage: 'ride', rideT: 3.0 + elapsed, slot: 14 })
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  z.cam.toggle()
  b.cam.toggle()

  for (let i = 1; i <= Math.round(2.0 / DT); i++) {
    const elapsed = i * DT
    seat(188.0 + elapsed, eye, fwd, { stage: 'ride', rideT: 6.0 + elapsed, slot: 14 })
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  const posD = z.camera.position.distanceTo(b.camera.position)
  assert.ok(posD < 1e-6, `切环绕 2 s 后 zones 版与无 zones 版相机位置不一致：距离 ${posD.toExponential(3)} m ≥ 1e-6`)
  const dot = Math.abs(z.camera.quaternion.dot(b.camera.quaternion))
  assert.ok(dot > 1 - 1e-9, `切环绕 2 s 后 zones 版与无 zones 版四元数不一致：|q1·q2|=${dot.toFixed(12)} ≤ 1-1e-9`)
})

test('V2-CAMFIX 2C 惊涛骇浪恢复开阔缓回不跳：逐帧视线方位变化 ≤ 0.05 rad', () => {
  const blockYaw = blockYawAt188()
  const seat = makeSeat()
  const z = makeRig({ ...flow.camera }, makeBlockedArm(blockYaw))
  const b = makeRig({ ...flow.camera, zones: undefined }, makeBlockedArm(blockYaw))
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  for (let i = 0; i <= Math.round(3.0 / DT); i++) {
    const elapsed = i * DT
    seat(185.0 + elapsed, eye, fwd, { stage: 'ride', rideT: 3.0 + elapsed, slot: 14 })
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
  }

  const beforeOff = Math.abs(wrap(lookYaw(z.camera) - lookYaw(b.camera)))
  assert.ok(beforeOff >= 0.3, `t=188.0 初始视线偏转不足（前置条件未满足）：${beforeOff.toFixed(4)} rad < 0.3`)

  z.player.rideArm = openArm
  let prevYaw = lookYaw(z.camera)
  for (let k = 1; k <= 60; k++) {
    z.cam.frame(DT, eye, fwd)
    b.cam.frame(DT, eye, fwd)
    const curYaw = lookYaw(z.camera)
    const step = Math.abs(wrap(curYaw - prevYaw))
    assert.ok(step <= 0.05, `恢复全开阔第 ${k} 帧视线方位变化超限：${step.toFixed(4)} rad > 0.05`)
    prevYaw = curYaw
  }

  const afterOff = Math.abs(wrap(lookYaw(z.camera) - lookYaw(b.camera)))
  assert.ok(afterOff < beforeOff, `恢复全开阔 60 帧后视线未缓回：偏转仍为 ${afterOff.toFixed(4)} rad ≥ 原偏转 ${beforeOff.toFixed(4)} rad`)
})

test('V2-CAMFIX 2C 惊涛骇浪出区 viewOff 缓回不跳与 rideArm 调用次数', () => {
  // 惊涛区圆心 (43.7, -30.9)、半径 6.5 m、出区回差 ZONE_HYST_M 0.3 m（出区阈值 6.8 m）
  // 源码第一视角下 rideArm 只被 G8 viewStep 调用：区内 clear=8 且 dt>0 时每帧 1 次（≤ 1），出区（m=0）或 dt=0 时 0 次
  const eyeIn = new THREE.Vector3(43.7, 3, -30.9)
  const eyeOut = new THREE.Vector3(43.7 + 8, 3, -30.9)
  const fwd = new THREE.Vector3(0, 0, -1)
  const blockYaw = Math.atan2(-fwd.x, -fwd.z)
  const blockedArm = makeBlockedArm(blockYaw)
  let armCalls = 0
  const countedArm = (q, out, walk) => {
    armCalls++
    return blockedArm(q, out, walk)
  }

  const z = makeRig({ ...flow.camera }, countedArm)
  const b = makeRig({ ...flow.camera, zones: undefined }, makeBlockedArm(blockYaw))

  let inZoneTotalCalls = 0
  for (let i = 0; i <= Math.round(3.0 / DT); i++) {
    armCalls = 0
    z.cam.frame(DT, eyeIn, fwd)
    assert.ok(armCalls <= 1, `区内第 ${i} 帧（dt>0）第一视角 rideArm 调用超 1 次：${armCalls}`)
    inZoneTotalCalls += armCalls
    b.cam.frame(DT, eyeIn, fwd)
  }
  assert.ok(inZoneTotalCalls >= 9, `区内 3 s 内 rideArm 探测次数过少（未触发 G8 轮测）：${inZoneTotalCalls}`)

  const beforeOff = Math.abs(wrap(lookYaw(z.camera) - lookYaw(b.camera)))
  assert.ok(beforeOff >= 0.3, `出区前初始视线偏转不足（前置条件未满足）：${beforeOff.toFixed(4)} rad < 0.3`)

  // 仍在区内（clear=8）测 dt=0：若缺少 dt>0 保护，此处会触发 rideArm
  for (let k = 1; k <= 3; k++) {
    armCalls = 0
    z.cam.frame(0, eyeIn, fwd)
    assert.equal(armCalls, 0, `区内第 ${k} 次 dt=0 帧不应调用 rideArm，实际 ${armCalls} 次`)
  }

  // 沿 +x 移到区外（离区心 8.0 m > 6.8 m），朝向不变：viewOff 按 VIEW_K 缓回 0、不当帧跳回
  let prevYaw = lookYaw(z.camera)
  for (let k = 1; k <= 120; k++) {
    armCalls = 0
    z.cam.frame(DT, eyeOut, fwd)
    assert.ok(armCalls <= 1, `区外第 ${k} 帧（dt>0）第一视角 rideArm 调用超 1 次：${armCalls}`)
    assert.equal(armCalls, 0, `区外第 ${k} 帧已离开 clear 区不应调用 rideArm，实际 ${armCalls} 次`)
    b.cam.frame(DT, eyeOut, fwd)
    const curYaw = lookYaw(z.camera)
    const step = Math.abs(wrap(curYaw - prevYaw))
    assert.ok(step <= 0.05, `出区后第 ${k} 帧视线方位变化超限：${step.toFixed(4)} rad > 0.05`)
    prevYaw = curYaw
  }

  const afterOff = Math.abs(wrap(lookYaw(z.camera) - lookYaw(b.camera)))
  assert.ok(
    afterOff < beforeOff / 2,
    `出区 120 帧后视线偏转未缓回到一半以下：现 ${afterOff.toFixed(4)} rad ≥ 原一半 ${(beforeOff / 2).toFixed(4)} rad`
  )

  armCalls = 0
  z.cam.frame(0, eyeOut, fwd)
  assert.equal(armCalls, 0, `区外 dt=0 帧不应调用 rideArm，实际 ${armCalls} 次`)
})
