// 海盗船 V2-CAMFIX 第二段 B：两端观景排（j = 3）玩家第一视角改回看船心，NPC 照旧朝外。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {
  SHIP_ROW_FLOOR,
  SHIP_ROW_X,
  shipSeat,
  shipSeatFor,
  shipSeatList,
  shipSeatLocal,
} from './seat.ts'
import * as shipSeatMod from './seat.ts'

// 改前无 shipCamLook：回落到座位视线 shipSeatLocal(ref,0).look，让改前在行为断言（j=3 朝外）处失败而不是导入报错。
const shipCamLook = shipSeatMod.shipCamLook ?? ((ref) => shipSeatLocal(ref, 0).look)

/** 船尾地板折线（x >= 0 半边，龙骨起算；镜像 lands/pirate/rides.ts，船首船尾对称）。 */
const FLOOR = [
  [0, 1.6],
  [2.3, 1.6],
  [2.3, 2.05],
  [3.9, 2.05],
  [3.9, 2.5],
  [5.5, 2.5],
  [5.5, 2.95],
  [7.1, 2.95],
  [8.5, 3.3],
  [10, 3.9],
  [11.4, 5.0],
  [12.6, 8.4],
]

/** 船舷上沿折线（x >= 0 半边，龙骨起算；镜像 lands/pirate/rides.ts，船首船尾对称）。 */
const GUNWALE = [
  [0, 2.6],
  [2, 2.75],
  [4, 3.3],
  [5.5, 3.8],
  [7, 4.3],
  [8.5, 5.0],
  [10, 5.9],
  [11.4, 7.0],
  [12.6, 8.4],
]

const EYE_ABOVE_FLOOR_M = 1.17
const FLOOR_CLEARANCE_M = 0.2
const RAY_STEP_M = 0.1
const RAY_MAX_STEPS = 60
const STERN_X_MIN = 7
const BACKREST_LOCAL_OFFSET_M = 0.3
const BACKREST_THICK_M = 0.14
const BACKREST_HALF_THICK_M = BACKREST_THICK_M / 2
const FIRST_PERSON_NEAR_M = 0.3
const FIXED_T = 10
const EPS = 1e-9

function refTag(ref) {
  return `(j=${ref.j}, sx=${ref.sx}, i=${ref.i})`
}

function normalize3(v) {
  const len = Math.hypot(v[0], v[1], v[2])
  assert.ok(len > EPS, `视线向量长度须大于 0，实际 len=${len}, v=[${v.join(', ')}]`)
  return [v[0] / len, v[1] / len, v[2] / len]
}

/** 按 |x| 对分段折线取值；垂直台阶处取上包络（最大值）确保净空判定保守。 */
function evalProfile(pts, x) {
  const ax = Math.abs(x)
  if (ax <= pts[0][0]) return pts[0][1]
  const last = pts[pts.length - 1]
  if (ax >= last[0]) return last[1]
  let yMax = -Infinity
  for (let k = 0; k < pts.length - 1; k++) {
    const [x0, y0] = pts[k]
    const [x1, y1] = pts[k + 1]
    if (ax < x0 || ax > x1) continue
    if (x1 === x0) {
      yMax = Math.max(yMax, y0, y1)
    } else {
      const u = (ax - x0) / (x1 - x0)
      yMax = Math.max(yMax, y0 + (y1 - y0) * u)
    }
  }
  return yMax
}

test('全 40 座镜头视线朝船心：改前 shipSeatLocal.look 有 10 座（j=3）朝船外失败，改后 shipCamLook 朝外座数为 0', () => {
  const list = shipSeatList()
  assert.equal(list.length, 40, `座表总座数应为 40，实际为 ${list.length}`)

  let seatOutwardCount = 0
  let camOutwardCount = 0

  for (let idx = 0; idx < list.length; idx++) {
    const ref = list[idx]
    const { eye, look: seatLook } = shipSeatLocal(ref, 0)
    const camLook = shipCamLook(ref)
    const eyeSign = Math.sign(eye[0])

    assert.ok(eyeSign !== 0, `${refTag(ref)} 眼位 x 不应为 0，实际 eye[0]=${eye[0]}`)

    if (Math.sign(seatLook[0]) !== -eyeSign) {
      seatOutwardCount++
      assert.equal(
        ref.j,
        3,
        `改前旧视线朝船外应仅出现在 j=3，但 ${refTag(ref)} 出现 eye[0]=${eye[0]}, seatLook[0]=${seatLook[0]}`,
      )
    }

    if (Math.sign(camLook[0]) !== -eyeSign) {
      camOutwardCount++
    }

    assert.equal(
      Math.sign(camLook[0]),
      -eyeSign,
      `座 ${refTag(ref)} shipCamLook 应朝船心，期望 sign=${-eyeSign}，实际 camLook[0]=${camLook[0]}, eye[0]=${eye[0]}`,
    )
  }

  assert.equal(
    seatOutwardCount,
    10,
    `复现改前：shipSeatLocal.look 朝船外座数应为 10（j=3 两端各 5 座），实际为 ${seatOutwardCount}`,
  )
  assert.equal(
    camOutwardCount,
    0,
    `改后 shipCamLook 朝船外座数应为 0，实际为 ${camOutwardCount}`,
  )
})

test('观景排 j=3 视线前方 6 m 净空：改前旧视线在船尾段落入船舷以下，改后 shipCamLook 朝船心且全程高于地板 +0.2 m', () => {
  const endRefs = shipSeatList().filter((ref) => ref.j === 3)
  assert.equal(endRefs.length, 10, `j=3 观景排应有 10 座，实际为 ${endRefs.length}`)

  for (let idx = 0; idx < endRefs.length; idx++) {
    const ref = endRefs[idx]
    const { eye, look: oldLook } = shipSeatLocal(ref, 0)
    const camLook = shipCamLook(ref)

    const expectedEyeY = SHIP_ROW_FLOOR[ref.j] + EYE_ABOVE_FLOOR_M
    assert.ok(
      Math.abs(eye[1] - expectedEyeY) <= EPS,
      `${refTag(ref)} keel=0 眼位高应为 ${expectedEyeY}，实际 eye[1]=${eye[1]}`,
    )

    const camDir = normalize3(camLook)
    const eyeAbsX = Math.abs(eye[0])
    let endAbsX = eyeAbsX

    for (let step = 0; step <= RAY_MAX_STEPS; step++) {
      const d = step * RAY_STEP_M
      const px = eye[0] + camDir[0] * d
      const py = eye[1] + camDir[1] * d
      const ax = Math.abs(px)
      const floorY = evalProfile(FLOOR, ax)
      const gunwaleY = evalProfile(GUNWALE, ax)

      assert.ok(
        py > floorY + FLOOR_CLEARANCE_M,
        `${refTag(ref)} 新视线 d=${d.toFixed(1)} m 处 y=${py.toFixed(4)} 未高于 FLOOR(|x|=${ax.toFixed(3)})+0.2=${(floorY + FLOOR_CLEARANCE_M).toFixed(4)}`,
      )
      assert.ok(
        py > gunwaleY,
        `${refTag(ref)} 新视线 d=${d.toFixed(1)} m 处 y=${py.toFixed(4)} 不应低于船舷上沿 GUNWALE(|x|=${ax.toFixed(3)})=${gunwaleY.toFixed(4)}`,
      )
      assert.ok(
        ax <= eyeAbsX + EPS,
        `${refTag(ref)} 新视线应向船心一侧推进，d=${d.toFixed(1)} m 处 |x|=${ax.toFixed(4)} 超过眼位 |eye.x|=${eyeAbsX.toFixed(4)}`,
      )
      endAbsX = ax
    }

    assert.ok(
      endAbsX < 1,
      `${refTag(ref)} 新视线前方 6 m 终点应抵达船心一侧（|x| < 1），实际 |x|=${endAbsX.toFixed(4)}`,
    )

    // 复现改前：沿旧座位视线在 6 m 内至少有一点进入 |x| > 7 船尾段且低于或等于船舷上沿
    const oldDir = normalize3(oldLook)
    let oldBelowGunwaleInStern = 0
    for (let step = 0; step <= RAY_MAX_STEPS; step++) {
      const d = step * RAY_STEP_M
      const px = eye[0] + oldDir[0] * d
      const py = eye[1] + oldDir[1] * d
      const ax = Math.abs(px)
      const gunwaleY = evalProfile(GUNWALE, ax)
      if (ax > STERN_X_MIN && py <= gunwaleY) {
        oldBelowGunwaleInStern++
      }
    }

    assert.ok(
      oldBelowGunwaleInStern > 0,
      `复现改前：${refTag(ref)} 旧视线 6 m 内应至少有 1 个采样点满足 |x| > ${STERN_X_MIN} 且 y <= GUNWALE(|x|)，实际命中点数=${oldBelowGunwaleInStern}`,
    )
  }
})

test('观景排 j=3 本排靠背落在第一视角近裁面 0.3 m 内：眼位沿镜头视线到靠背远面距离 <= 0.3 m', () => {
  const endRefs = shipSeatList().filter((ref) => ref.j === 3)
  assert.equal(endRefs.length, 10, `j=3 观景排应有 10 座，实际为 ${endRefs.length}`)

  for (let idx = 0; idx < endRefs.length; idx++) {
    const ref = endRefs[idx]
    const { eye } = shipSeatLocal(ref, 0)
    const camLook = shipCamLook(ref)
    const camDir = normalize3(camLook)
    const dirSignX = Math.sign(camLook[0])

    const backCenterX = ref.sx * (SHIP_ROW_X[ref.j] - BACKREST_LOCAL_OFFSET_M)
    const backNearX = backCenterX + ref.sx * BACKREST_HALF_THICK_M
    const backFarX = backCenterX - ref.sx * BACKREST_HALF_THICK_M

    const nearDistX = (backNearX - eye[0]) * dirSignX
    const farDistX = (backFarX - eye[0]) * dirSignX
    const farDepthAlongCam = (backFarX - eye[0]) * camDir[0]

    assert.ok(
      nearDistX > 0 && nearDistX < farDistX,
      `${refTag(ref)} 本排靠背应在镜头正前方且近面更近，实际 nearDistX=${nearDistX.toFixed(6)}, farDistX=${farDistX.toFixed(6)}`,
    )
    assert.ok(
      farDistX <= FIRST_PERSON_NEAR_M,
      `${refTag(ref)} 眼位到本排靠背远面水平距离须 <= ${FIRST_PERSON_NEAR_M} m，实际 farDistX=${farDistX.toFixed(6)} (eye.x=${eye[0]}, backFarX=${backFarX})`,
    )
    assert.ok(
      farDepthAlongCam > 0 && farDepthAlongCam <= FIRST_PERSON_NEAR_M,
      `${refTag(ref)} 沿镜头视线方向的靠背远面深度须在 (0, ${FIRST_PERSON_NEAR_M}] 内，实际 farDepthAlongCam=${farDepthAlongCam.toFixed(6)}`,
    )
  }
})

test('shipSeat 玩家与 NPC 视线分口径：j=3（slot 1..10）玩家朝船心、NPC 照旧朝外，slot 0（j=2）两口径一致', () => {
  const list = shipSeatList()
  const pose = (_t, out) => out.identity()
  const plat = new THREE.Matrix4()
  const fn = shipSeat(pose, plat, 0, true, null)

  const ref0 = shipSeatFor(list, 0)
  const ref1 = shipSeatFor(list, 1)
  assert.equal(ref0.j, 2, `slot 0 首座应落到 j=2，实际 ${refTag(ref0)}`)
  assert.equal(ref1.j, 3, `slot 1 应落到 j=3，实际 ${refTag(ref1)}`)

  const seatPlayer = new THREE.Vector3()
  const fwdPlayer = new THREE.Vector3()
  const seatNpc = new THREE.Vector3()
  const fwdNpc = new THREE.Vector3()

  // 覆盖 slot 1..10（全部 10 个 j=3 观景座，包含 +x 与 -x 两端）
  for (let slot = 1; slot <= 10; slot++) {
    const ref = shipSeatFor(list, slot)
    assert.equal(ref.j, 3, `slot ${slot} 应落到 j=3，实际 ${refTag(ref)}`)

    const okPlayer = fn(FIXED_T, seatPlayer, fwdPlayer, { stage: 'ride', slot })
    const okNpc = fn(FIXED_T, seatNpc, fwdNpc, { stage: 'ride', slot, npc: true })

    assert.equal(okPlayer, true, `slot ${slot} 玩家读座应返回 true，实际为 ${okPlayer}`)
    assert.equal(okNpc, true, `slot ${slot} NPC 读座应返回 true，实际为 ${okNpc}`)
    assert.ok(
      seatPlayer.distanceTo(seatNpc) <= EPS,
      `slot ${slot} 玩家与 NPC 眼位应一致，实际差值=${seatPlayer.distanceTo(seatNpc)}`,
    )
    assert.equal(
      Math.sign(fwdPlayer.x),
      -Math.sign(seatPlayer.x),
      `slot ${slot} ${refTag(ref)} 玩家 fwd.x 应与 seat.x 异号（朝船心），实际 fwd.x=${fwdPlayer.x}, seat.x=${seatPlayer.x}`,
    )
    assert.equal(
      Math.sign(fwdNpc.x),
      Math.sign(seatNpc.x),
      `slot ${slot} ${refTag(ref)} NPC fwd.x 应与 seat.x 同号（照旧朝外），实际 fwd.x=${fwdNpc.x}, seat.x=${seatNpc.x}`,
    )
  }

  // slot 0（首座 j=2）：玩家与 NPC 两口径 fwd 完全一致（误差 <= 1e-9）
  const ok0Player = fn(FIXED_T, seatPlayer, fwdPlayer, { stage: 'ride', slot: 0 })
  const ok0Npc = fn(FIXED_T, seatNpc, fwdNpc, { stage: 'ride', slot: 0, npc: true })

  assert.equal(ok0Player, true, `slot 0 玩家读座应返回 true，实际为 ${ok0Player}`)
  assert.equal(ok0Npc, true, `slot 0 NPC 读座应返回 true，实际为 ${ok0Npc}`)
  assert.ok(
    seatPlayer.distanceTo(seatNpc) <= EPS,
    `slot 0 玩家与 NPC 眼位应一致，实际差值=${seatPlayer.distanceTo(seatNpc)}`,
  )
  const fwdDiff = fwdPlayer.distanceTo(fwdNpc)
  assert.ok(
    fwdDiff <= EPS,
    `slot 0（j=2）玩家与 NPC 口径 fwd 应一致（误差 <= ${EPS}），实际 diff=${fwdDiff}, player=${fwdPlayer.toArray().join(',')}, npc=${fwdNpc.toArray().join(',')}`,
  )
  assert.equal(
    Math.sign(fwdPlayer.x),
    -Math.sign(seatPlayer.x),
    `slot 0（j=2）视线应朝船心，实际 fwd.x=${fwdPlayer.x}, seat.x=${seatPlayer.x}`,
  )
})
