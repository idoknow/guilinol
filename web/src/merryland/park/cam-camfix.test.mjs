// V2-CAMFIX 乘坐镜头清理第一段：停站位姿采样、排队俯角封顶与同步收臂、源码联锁与第一视角近裁面。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import { pirateAngle, rideMoving } from './life/ride-phase.ts'
import { createRideCamera } from './ride-camera.ts'

test('V2-CAMFIX stationT 停站窗中点、边界条件与真实大设施停站时刻', async () => {
  const { stationT } = await import('./cam-clear.ts')
  assert.equal(typeof stationT, 'function', 'cam-clear.ts 应导出 stationT')

  const mid = stationT(t => t < 3 || t > 7)
  assert.ok(typeof mid === 'number' && mid >= 4.9 && mid <= 5.1, `停窗中点异常：${mid}`)
  assert.equal(stationT(() => true), null)
  assert.equal(stationT(() => false), 0)
  assert.equal(stationT(() => false, 0, 10), null)
  assert.equal(stationT(() => false, -0.05, 10), null)
  assert.equal(stationT(() => false, 0.05, 0), null)
  assert.equal(stationT(() => false, 0.05, -10), null)

  for (const id of ['pirateShip', 'flyingTower']) {
    const ts = stationT(t => rideMoving(id, t))
    assert.ok(typeof ts === 'number' && Number.isFinite(ts), `${id} 未求得有效停站时刻：${ts}`)
    assert.equal(rideMoving(id, ts), false, `${id} 在 ts=${ts} 仍处于运转态`)
    if (id === 'pirateShip') {
      assert.ok(Math.abs(pirateAngle(ts)) < 0.05, `海盗船停站摆角过大：${pirateAngle(ts)}`)
    }
  }
})

test('V2-CAMFIX crowdPitchCap 与 CROWD_PITCH 排队俯角缓动、边界及越头顶几何', async () => {
  const { crowdPitchCap, CROWD_PITCH } = await import('./cam-clear.ts')
  assert.equal(typeof crowdPitchCap, 'function', 'cam-clear.ts 应导出 crowdPitchCap')
  assert.equal(typeof CROWD_PITCH, 'number', 'cam-clear.ts 应导出 CROWD_PITCH')

  const free = 0.5
  const dt = 1 / 60
  let cap = free
  for (let i = 0; i < 120; i++) {
    const next = crowdPitchCap(cap, true, free, dt)
    assert.ok(next <= cap, `第 ${i + 1} 帧俯角封顶应单调不增：${cap} -> ${next}`)
    cap = next
  }
  assert.ok(Math.abs(cap - CROWD_PITCH) < 0.01, `进队 120 帧未收敛到 CROWD_PITCH：${cap} vs ${CROWD_PITCH}`)

  for (let i = 0; i < 120; i++) {
    cap = crowdPitchCap(cap, false, free, dt)
  }
  assert.ok(Math.abs(cap - free) < 0.01, `离队 120 帧未回到 free：${cap} vs ${free}`)

  assert.equal(crowdPitchCap(0.2, true, free, 0), 0.2)
  assert.equal(crowdPitchCap(0.2, true, free, -0.1), 0.2)
  assert.equal(crowdPitchCap(Number.NaN, true, free, dt), CROWD_PITCH)
  assert.equal(crowdPitchCap(Number.NaN, false, free, dt), free)

  const bigIn = crowdPitchCap(free, true, free, 10)
  assert.ok(bigIn > CROWD_PITCH && bigIn < free, `进队 dt=10 应受 0.25 s 封顶且不越过目标：${bigIn}`)
  const bigOut = crowdPitchCap(CROWD_PITCH, false, free, 10)
  assert.ok(bigOut > CROWD_PITCH && bigOut < free, `离队 dt=10 应受 0.25 s 封顶且不越过目标：${bigOut}`)

  assert.ok(CROWD_PITCH <= -0.4 && CROWD_PITCH >= -0.6, `CROWD_PITCH 俯角应在 [-0.6, -0.4]：${CROWD_PITCH}`)
  const lookY = 1.45
  const followMin = 3.2
  const camH = lookY + followMin * Math.sin(-CROWD_PITCH)
  assert.ok(camH >= 2.75, `最短臂俯拍相机高度 ${camH.toFixed(3)} m 不足以越过排队游客头顶（1.9 m）`)
  assert.ok(camH <= 3.5, `最短臂俯拍相机高度 ${camH.toFixed(3)} m 超过廊下 / 屋檐净高 3.5 m`)
  const behind = lookY + 1.5 * Math.tan(-CROWD_PITCH)
  assert.ok(behind >= 2.1, `臂线在身后 1.5 m（第一位游客）处仅高 ${behind.toFixed(3)} m，会擦过后面人头顶`)
})

test('V2-CAMFIX crowdBoom 俯角封顶同步收臂：不封顶不收、封满收到最短档、只收不伸、单调', async () => {
  const { crowdBoom, crowdPitchCap, CROWD_PITCH } = await import('./cam-clear.ts')
  assert.equal(typeof crowdBoom, 'function', 'cam-clear.ts 应导出 crowdBoom')
  const free = 0.5
  const near = 3.2
  assert.equal(crowdBoom(6.5, near, free, free), 6.5)
  assert.ok(Math.abs(crowdBoom(6.5, near, CROWD_PITCH, free) - near) < 1e-12)
  assert.ok(Math.abs(crowdBoom(6.5, near, CROWD_PITCH - 0.3, free) - near) < 1e-12, '俯角压过 CROWD_PITCH 时仍应停在最短档')
  assert.equal(crowdBoom(2, near, CROWD_PITCH, free), 2, '臂已短于最短档时不应伸长')
  assert.equal(crowdBoom(6.5, near, Number.NaN, free), 6.5)
  assert.equal(crowdBoom(6.5, near, CROWD_PITCH, CROWD_PITCH), 6.5, 'free ≤ CROWD_PITCH 时无行程，不收臂')
  let prev = Infinity
  for (let i = 0; i <= 50; i++) {
    const cap = free + (CROWD_PITCH - free) * (i / 50)
    const b = crowdBoom(6.5, near, cap, free)
    assert.ok(b <= prev + 1e-12 && b >= near - 1e-12 && b <= 6.5, `第 ${i} 档臂长异常：${b}`)
    prev = b
  }
  let cap = free
  for (let i = 0; i < 120; i++) cap = crowdPitchCap(cap, true, free, 1 / 60)
  assert.ok(Math.abs(crowdBoom(6.5, near, cap, free) - near) < 0.05, '进队 2 s 后臂长应已收到最短档附近')
})

test('V2-CAMFIX 源码联锁：player 接线排队俯角与自报挡镜，rides 登记停站动骨', () => {
  const playerSrc = readFileSync(new URL('./player.ts', import.meta.url), 'utf8')
  assert.ok(playerSrc.includes('crowdPitchCap('), 'player.ts 缺少 crowdPitchCap( 调用')
  assert.ok(playerSrc.includes('mldCamOcc'), 'player.ts 缺少 mldCamOcc 自报挡镜接线')
  assert.ok(/crowdBoom\(this\.boom,/.test(playerSrc), 'player.ts 缺少 crowdBoom(this.boom, …) 收臂接线')
  assert.ok(
    /armReach\(q, this\.puppetTo !== null \? null : this\.foot, this\.occ/.test(playerSrc),
    'player.ts 乘坐流程接管跟拍仍查平面占地（上客点在占地里，臂第一步就收到 0.45 m）',
  )

  for (const id of ['dream.castle', 'mantuoluo.yuelao', 'mantuoluo.fuman', 'dream.water', 'europe.panda']) {
    const flowSrc = readFileSync(new URL(`./rides/${id}/flow.ts`, import.meta.url), 'utf8')
    assert.ok(/orbitYaw:\s*\(\)\s*=>\s*ORBIT_TRAIL/.test(flowSrc), `${id}/flow.ts 环绕未吊在行进方向后方（orbitYaw: () => ORBIT_TRAIL）`)
  }
  const pandaSrc = readFileSync(new URL('./rides/europe.panda/index.ts', import.meta.url), 'utf8')
  assert.ok(pandaSrc.includes('userData.mldCamOcc = true'), 'europe.panda/index.ts 旋梯网格未自报挡镜')

  const ridesSrc = readFileSync(new URL('./life/rides.ts', import.meta.url), 'utf8')
  const tagged = ridesSrc.match(/RIDE_OCC_TAGGED\b[^=]*=\s*\[([^\]]+)\]/)
  assert.ok(tagged, 'life/rides.ts 缺少 RIDE_OCC_TAGGED 数组定义')
  assert.ok(
    tagged[1].includes("'pirateShip'") && tagged[1].includes("'flyingTower'"),
    `RIDE_OCC_TAGGED 未同时包含海盗船与高空飞翔：${tagged[1]}`,
  )
  assert.ok(ridesSrc.includes('mesh.userData.mldRideOcc = occ'), 'life/rides.ts 缺少 mesh.userData.mldRideOcc = occ')
})

test('V2-CAMFIX 第一视角近裁面抬高至 ≥ 0.3 m，切环绕或离座后恢复原值', () => {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 200)
  const player = { yaw: 0.25, pitch: 0, cameraFloor: () => -Infinity }
  const cam = createRideCamera(camera, player)
  const eye = new THREE.Vector3(0, 2, 0)
  const dir = new THREE.Vector3(0, 0, -1)

  cam.enter({ mode: 'first' })
  cam.frame(1 / 60, eye, dir)
  assert.ok(camera.near >= 0.3, `第一视角 near 未抬高至 ≥ 0.3：${camera.near}`)

  cam.toggle()
  assert.equal(cam.mode, 'orbit')
  cam.frame(1 / 60, eye, dir)
  assert.equal(camera.near, 0.1, `切环绕后 near 未恢复 0.1：${camera.near}`)

  cam.toggle()
  assert.equal(cam.mode, 'first')
  cam.frame(1 / 60, eye, dir)
  assert.ok(camera.near >= 0.3, `切回第一视角 near 未再抬高：${camera.near}`)

  cam.exit()
  assert.equal(camera.near, 0.1, `离座后 near 未恢复 0.1：${camera.near}`)
})

test('V2-CAMFIX 上客点在项目占地内：占地口径第一步就把臂收到 FOOT_MIN_REACH，只查体块三角时臂长不受占地影响', async () => {
  const { armReach, newArmHit, FOOT_MIN_REACH, CROWD_PITCH } = await import('./cam-clear.ts')
  // 上客点 (0, 0) 落在 6 × 6 m 的设施占地里（同各项目站台 / 馆体占地）
  const foot = { blocked: (x, z) => Math.abs(x) < 3 && Math.abs(z) < 3 }
  const p = CROWD_PITCH
  const q = {
    lx: 0, ly: 1.45, lz: 0, bx: 0, by: -Math.sin(p), bz: Math.cos(p), boom: 3.2, feetY: 0,
    rx: 1, ry: 0, rz: 0, ux: 0, uy: Math.cos(p), uz: Math.sin(p), ax: 0, ay: 1.45 - 3.2 * Math.sin(p), az: 3.2 * Math.cos(p),
  }
  const withFoot = armReach(q, foot, null, newArmHit())
  assert.ok(Math.abs(withFoot.reach - FOOT_MIN_REACH) < 1e-9, `占地口径臂长应收到 ${FOOT_MIN_REACH}：${withFoot.reach}`)
  const trisOnly = armReach(q, null, null, newArmHit())
  assert.ok(Math.abs(trisOnly.reach - 3.2) < 1e-9, `只查体块三角（无遮挡）臂长应为 3.2：${trisOnly.reach}`)
})
