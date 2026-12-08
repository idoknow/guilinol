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
import { MLD_SITES } from '../../../contract.ts'
import { CAPACITY, pandaSeat } from './seat.ts'

const { frontToRoad } = await import('../../kits/legacy.ts')
const { groundHeight } = await import('../../terrain.ts')
const { rideHeightK } = await import('../../life/ride-phase.ts')
const { rideDuration } = await import('../../play/ride-flow.ts')

const site = MLD_SITES.blueCastle
const frame = {
  ...site,
  y: groundHeight(site.x, site.z),
  ky: rideHeightK('marcoPlaza'),
  ry: frontToRoad(site.x, site.z, site.rot, site.hd),
}

test('V2-CAMFIX 2A 熊猫城堡闸口候放行及前 1/3 段取消仰看钟楼：最大仰角 ≤ 0.02 rad', () => {
  const seat = pandaSeat(frame)
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const duration = rideDuration(60)
  const thirdEnd = duration / 3
  const steps = Math.floor(thirdEnd / 0.25)
  let worst = -Infinity
  let worstInfo = ''

  for (let i = 0; i <= steps; i++) {
    const rideT = Math.min(thirdEnd, i * 0.25)
    for (let slot = 0; slot < CAPACITY; slot++) {
      seat(rideT, eye, fwd, { stage: 'ride', rideT, slot })
      const pitch = Math.asin(Math.max(-1, Math.min(1, fwd.y)))
      if (pitch > worst) {
        worst = pitch
        worstInfo = `slot=${slot} rideT=${rideT.toFixed(2)}`
      }
    }
  }

  assert.ok(worst <= 0.02, `前 1/3 段（含闸口候放行）最大仰角超限：${worst.toFixed(4)} rad > 0.02（${worstInfo}）`)
})

test('V2-CAMFIX 2A 熊猫城堡相机配置：第一视角、ORBIT_TRAIL，不开 viewClear / orbitDive（统筹验收退回，同第一段）', async () => {
  const { default: flow } = await import('./flow.ts')
  assert.equal(flow.camera?.mode, 'first', `flow.camera.mode 应为 'first'，实际 ${String(flow.camera?.mode)}`)
  assert.equal(flow.camera?.viewClear, undefined, `flow.camera.viewClear 应不配，实际 ${String(flow.camera?.viewClear)}`)
  assert.notEqual(flow.camera?.orbitDive, true, 'flow.camera.orbitDive 不应开启')
  assert.ok(Number.isNaN(flow.camera?.orbitYaw?.()), 'flow.camera.orbitYaw() 应返回 NaN（ORBIT_TRAIL）')
})

// 钉死园区时钟相位：T0 = 1000 + φ（同 z-rubbish a2/phase.mjs 口径），slot 3；闸口相位 φ = 1.5（3 / 6.6 s 仍在闸口），坡上相位 φ = 10.5（6.6 s 已上螺旋坡）。
// 期望眼位 = d735f985（第一段合入版）同相位 headless 输出；第二段 A 只改闸口视线俯仰，眼位轨迹不许变。
const PINNED = [
  { phase: 1.5, eyes: [[3.0, [17.75, 1.6, -60.25]], [6.6, [17.75, 1.6, -60.25]], [13.1, [17.445, 5.556, -62.412]]] },
  { phase: 10.5, eyes: [[3.0, [17.941, 2.913, -65.473]], [6.6, [17.782, 6.5, -64.02]], [13.1, [18.309, 2.689, -65.218]]] },
]

test('V2-CAMFIX 2A 熊猫眼位轨迹（相位钉死，slot 3）与 d735f985 一致：闸口相位 / 坡上相位', () => {
  for (const { phase, eyes } of PINNED) {
    const seat = pandaSeat(frame)
    const eye = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    for (const [rideT, want] of eyes) {
      seat(1000 + phase + rideT, eye, fwd, { stage: 'ride', rideT, slot: 3 })
      const d = Math.hypot(eye.x - want[0], eye.y - want[1], eye.z - want[2])
      assert.ok(d < 2e-3, `φ=${phase} rideT=${rideT} 眼位 [${eye.toArray().map(v => v.toFixed(3))}] 偏离 d735f985 [${want}] ${d.toFixed(4)} m`)
    }
  }
})

test('V2-CAMFIX 2C 熊猫环绕：塔外臂 = orbitM 2 / 俯角 −0.28；塔内（离轴 < 2.0 m）改第一视角', async () => {
  const { default: flow } = await import('./flow.ts')
  const { createRideCamera } = await import('../../ride-camera.ts')
  const { MLD_PARK_Y } = await import('../../../contract.ts')
  const DT = 1 / 60
  const AX = 17.2
  const AZ = -64.02
  const R_IN = 2.0
  const R_OUT = 2.3
  // 第一段 d735f985 熊猫 orbitM = 2：字面量锁死，flow.ts 改小臂长这里直接挂
  assert.equal(flow.camera?.orbitM, 2, `flow.camera.orbitM 应为第一段的 2，实际 ${String(flow.camera?.orbitM)}`)
  for (const { phase } of PINNED) {
    const seat = pandaSeat(frame)
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 400)
    const player = {
      yaw: 0,
      pitch: 0,
      cameraFloor: () => -Infinity,
      rideArm: (q, out) => {
        out.reach = q.boom
        out.zones = []
        out.nz = 0
        out.by = 0
        return out
      },
    }
    const cam = createRideCamera(camera, player)
    cam.enter({ ...flow.camera })
    const eye = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    const look = new THREE.Vector3()
    let toggled = false
    let inZone = false
    let lastSwitchT = -Infinity
    let gateOutFrames = 0
    let inZoneFrames = 0
    for (let i = 0; i <= Math.round(13.1 / DT); i++) {
      const rideT = i * DT
      seat(1000 + phase + rideT, eye, fwd, { stage: 'ride', rideT, slot: 3 })
      const dx = eye.x - AX
      const dz = eye.z - AZ
      const r2 = dx * dx + dz * dz
      const r = Math.hypot(dx, dz)
      // 同 ride-camera inZone 回差口径：进区 r <= 2.0，出区 r > 2.3（ZONE_HYST_M 0.3），不跳过 2.0–2.3 m 回差带帧
      const nextInZone = inZone ? r2 <= R_OUT * R_OUT : r2 <= R_IN * R_IN
      if (nextInZone !== inZone) {
        inZone = nextInZone
        lastSwitchT = rideT
      }
      cam.frame(DT, eye, fwd)
      if (!toggled && rideT >= 3.05) {
        cam.toggle()
        toggled = true
        lastSwitchT = rideT
        continue
      }
      if (!toggled || rideT - lastSwitchT < 0.8) continue
      const arm = Math.hypot(camera.position.x - eye.x, camera.position.y - (eye.y + MLD_PARK_Y), camera.position.z - eye.z)
      if (!inZone) {
        assert.ok(Math.abs(arm - 2) < 0.02, `φ=${phase} rideT=${rideT.toFixed(2)}（r=${r.toFixed(2)} m，inZone=false）区外环绕臂 ${arm.toFixed(3)} m ≠ 第一段 2 m`)
        look.set(0, 0, -1).applyQuaternion(camera.quaternion)
        const pitch = Math.asin(Math.max(-1, Math.min(1, look.y)))
        assert.ok(Math.abs(pitch - -0.28) < 0.005, `φ=${phase} rideT=${rideT.toFixed(2)}（r=${r.toFixed(2)} m，inZone=false）区外环绕俯角 ${pitch.toFixed(3)} rad ≠ ORBIT_PITCH −0.28`)
        if (phase === 1.5 && rideT >= 6.6 && rideT <= 8.0) gateOutFrames++
      } else {
        assert.ok(arm < 1e-3, `φ=${phase} rideT=${rideT.toFixed(2)}（r=${r.toFixed(2)} m，inZone=true）塔内改第一视角相机偏离眼位 ${arm.toFixed(4)} m ≥ 1e-3`)
        inZoneFrames++
      }
    }
    if (phase === 1.5) {
      assert.ok(gateOutFrames >= 1, `φ=1.5 在 rideT ∈ [6.6, 8.0] 满足区外环绕断言的帧数不足：${gateOutFrames} < 1`)
    }
    assert.ok(inZoneFrames >= 1, `φ=${phase} 满足塔内第一视角断言的帧数不足：${inZoneFrames} < 1`)
  }
})
