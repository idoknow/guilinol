// IDOK-644 V1 乘坐第一视角 FOV：横屏不动，竖屏 / 窄屏放宽水平视角（近处马头 / 立柱 / 护杆别占半屏），有上限。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createRideCamera, firstPersonFov } from './ride-camera.ts'

const hfov = (v, a) => (2 * Math.atan(Math.tan((v * Math.PI) / 360) * a) * 180) / Math.PI

test('第一视角 FOV：横屏保持原值；方屏放到水平 ≥ 74°；竖屏放宽但不超过 96°', () => {
  assert.equal(firstPersonFov(62, 16 / 9), 62)
  assert.equal(firstPersonFov(62, 1200 / 704), 62)
  assert.ok(Math.abs(hfov(firstPersonFov(62, 1), 1) - 74) < 1e-6)
  const v = firstPersonFov(62, 390 / 844)
  assert.ok(v > 62 && v <= 96, `竖屏 ${v}`)
  assert.ok(hfov(v, 390 / 844) > hfov(62, 390 / 844) * 1.5, '竖屏水平视角没放宽')
  assert.equal(firstPersonFov(62, 0), 62)
})

const mkRig = (yaw = 0.25) => {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 200)
  const player = { yaw, pitch: 0, cameraFloor: () => -Infinity }
  const cam = createRideCamera(camera, player)
  const eye = new THREE.Vector3(0, 2, 0)
  const dir = new THREE.Vector3(0, 0, -1)
  return { camera, player, cam, eye, dir }
}

test('orbitYaw：enter(orbit) 落到首选角，首选角变化时未拖动会缓跟', () => {
  const { player, cam, eye, dir } = mkRig(-0.4)
  let target = 1.0
  cam.enter({ mode: 'orbit', orbitYaw: () => target })
  for (let i = 0; i < 30; i++) cam.frame(1 / 30, eye, dir)
  assert.ok(Math.abs(player.yaw - 1.0) < 1e-3, `yaw=${player.yaw}`)
  target = 1.6
  for (let i = 0; i < 120; i++) cam.frame(1 / 30, eye, dir)
  assert.ok(Math.abs(player.yaw - 1.6) < 1e-3, `follow yaw=${player.yaw}`)
})

test('orbitYaw：recenter 与 toggle 切到 orbit 精确等于 pref', () => {
  const { player, cam, eye, dir } = mkRig(0.2)
  const pref = 1.35
  cam.enter({ mode: 'first', orbitYaw: () => pref })
  cam.frame(1 / 30, eye, dir)
  cam.toggle()
  assert.equal(cam.mode, 'orbit')
  assert.equal(player.yaw, pref)
  player.yaw = pref + 0.8
  cam.frame(1 / 30, eye, dir)
  cam.recenter()
  assert.equal(player.yaw, pref)
})

test('orbitYaw：容差内拖动（≤ 1.0 rad）连跑 5 s 不锁死', () => {
  const { player, cam, eye, dir } = mkRig(0)
  const pref = 0.5
  cam.enter({ mode: 'orbit', orbitYaw: () => pref })
  cam.frame(1 / 30, eye, dir)
  player.yaw = pref + 0.6
  for (let i = 0; i < 150; i++) cam.frame(1 / 30, eye, dir)
  assert.equal(player.yaw, pref + 0.6)
})

test('orbitYaw：超容差拖动前 1.2 s 不动，之后 10 s 内缓回 < 0.02；中途再拖立即停', () => {
  const { player, cam, eye, dir } = mkRig(0)
  const pref = 0.4
  const dt = 0.1
  cam.enter({ mode: 'orbit', orbitYaw: () => pref })
  cam.frame(dt, eye, dir)
  player.yaw = pref + 2.0
  for (let i = 0; i < 12; i++) {
    cam.frame(dt, eye, dir)
    assert.equal(player.yaw, pref + 2.0, `第 ${i + 1} 帧不应提前缓回`)
  }
  for (let i = 0; i < 88; i++) cam.frame(dt, eye, dir)
  assert.ok(Math.abs(player.yaw - pref) < 0.02, `10 s 后 yaw=${player.yaw}`)
  player.yaw = pref + 2.0
  for (let i = 0; i < 14; i++) cam.frame(dt, eye, dir)
  assert.ok(player.yaw < pref + 1.9 && player.yaw > pref + 0.5, `应处缓回中途 yaw=${player.yaw}`)
  const dragged = player.yaw + 0.15
  player.yaw = dragged
  cam.frame(dt, eye, dir)
  assert.equal(player.yaw, dragged)
  for (let i = 0; i < 10; i++) cam.frame(dt, eye, dir)
  assert.equal(player.yaw, dragged)
})

test('orbitYaw 缺省或返回 null：保持改前逻辑（enter 留原 yaw，toggle / recenter = baseYaw）', () => {
  for (const opt of [{}, { orbitYaw: () => null }]) {
    const { player, cam, eye } = mkRig(0.75)
    const dir = new THREE.Vector3(1, 0, 0)
    cam.enter({ mode: 'orbit', ...opt })
    assert.equal(player.yaw, 0.75)
    for (let i = 0; i < 120; i++) cam.frame(0.1, eye, dir)
    assert.equal(player.yaw, 0.75)
    const expectBase = -Math.PI / 2
    cam.recenter()
    assert.ok(Math.abs(player.yaw - expectBase) < 1e-3, `recenter yaw=${player.yaw}`)
    player.yaw = 0.3
    cam.toggle()
    assert.equal(cam.mode, 'first')
    cam.toggle()
    assert.equal(cam.mode, 'orbit')
    assert.ok(Math.abs(player.yaw - expectBase) < 1e-3, `toggle yaw=${player.yaw}`)
  }
})
