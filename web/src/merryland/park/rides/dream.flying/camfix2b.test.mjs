// 高空飞翔乘坐镜头修复（V2-CAMFIX 第二段 B，rides/dream.flying/seat.ts）：
// 第一视角外侧座视线外偏 FLY_CAM_OUT、玩家/NPC 读座分口径、环绕首选吊臂角 flyOrbitYaw。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { FLY_N, flySeatFor, flySeatLocal, flyingSeat } from './seat.ts'
import * as flySeatMod from './seat.ts'

// 改前无下列导出：回落到改前口径（视线 = 座位 LOOK、无环绕首选角），让改前在行为断言处失败而不是导入报错。
const FLY_CAM_OUT = flySeatMod.FLY_CAM_OUT ?? 0
const FLY_ORBIT_OUT = flySeatMod.FLY_ORBIT_OUT ?? 0
const flyCamLook = flySeatMod.flyCamLook ?? ((r) => flySeatLocal(r).look)
const flyOrbitYaw = flySeatMod.flyOrbitYaw ?? (() => null)

const OMEGA = -0.9
const SWING_R = 6
const SWING_Y = 5.9
const IDENTITY = new THREE.Matrix4()

const wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a))

const swingAngle = (t, i) => OMEGA * t + (i * Math.PI * 2) / FLY_N

// 假 swing：绕 y 轴转角 θ = −0.9·t + i·2π/16，挂点在塔局部 (R cosθ, 5.9, −R sinθ)，矩阵 = 平移 × 绕 y 转 θ（使挂点局部 +x 指向径向外）
const fakeSwing = (t, i, out, _tmp) => {
  const theta = swingAngle(t, i)
  out.makeRotationY(theta).setPosition(SWING_R * Math.cos(theta), SWING_Y, -SWING_R * Math.sin(theta))
}

const horizNorm = (x, z) => {
  const len = Math.hypot(x, z)
  assert.ok(len > 1e-9, `水平分量长度过小无法归一化: len=${len} (x=${x}, z=${z})`)
  return new THREE.Vector3(x / len, 0, z / len)
}

const horizAngle = (ax, az, bx, bz) => {
  const a = horizNorm(ax, az)
  const b = horizNorm(bx, bz)
  return Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1))
}

test('第一视角外侧座视线外偏：改前原 LOOK 与前椅弦夹角 < 0.3 rad 遮挡失败，改后 flyCamLook ≥ 0.75 rad 避开前椅，内侧座保持原 LOOK', () => {
  const halfStep = Math.PI / FLY_N
  const prevChordX = -Math.sin(halfStep)
  const prevChordZ = -Math.cos(halfStep)

  // 复现改前：原 LOOK 朝正前 [0, −0.14, −1]，与指向前一只飞椅的弦方向仅差 π/16 ≈ 0.196 rad（< 0.3）
  const oldLook = flySeatLocal({ i: 0, side: 1 }).look
  const oldAngle = horizAngle(oldLook[0], oldLook[2], prevChordX, prevChordZ)
  assert.ok(
    oldAngle < 0.3,
    `改前复现失败：原 LOOK 水平方向与前椅弦夹角应 < 0.3 rad，实际 oldAngle=${oldAngle}`,
  )
  assert.ok(
    Math.abs(oldAngle - halfStep) < 1e-6,
    `原 LOOK 与前椅弦夹角应为 π/16 (${halfStep})，实际 oldAngle=${oldAngle}`,
  )

  // 改后外侧座：向径向外转 FLY_CAM_OUT (0.6 rad)，水平视线与前椅弦夹角 = 0.6 + π/16 ≈ 0.796 ≥ 0.75
  const outerLook = flyCamLook({ i: 0, side: 1 })
  const outerAngle = horizAngle(outerLook[0], outerLook[2], prevChordX, prevChordZ)
  assert.ok(
    outerAngle >= 0.75,
    `改后外侧座视线水平方向与前椅弦夹角应 ≥ 0.75 rad，实际 outerAngle=${outerAngle} (look=${JSON.stringify(outerLook)})`,
  )
  assert.ok(
    Math.abs(outerAngle - (FLY_CAM_OUT + halfStep)) < 1e-6,
    `外侧座视线与前椅弦夹角应等于 FLY_CAM_OUT + π/16 (${FLY_CAM_OUT + halfStep})，实际 outerAngle=${outerAngle}`,
  )
  assert.equal(
    outerLook[1],
    oldLook[1],
    `外侧座俯角分量应保持原 LOOK 的 ${oldLook[1]}，实际=${outerLook[1]}`,
  )

  // 内侧座不外转：flyCamLook({ i: 0, side: −1 }) 与 flySeatLocal 的 look 完全相同
  const innerRef = { i: 0, side: -1 }
  const innerCamLook = flyCamLook(innerRef)
  const innerSeatLook = flySeatLocal(innerRef).look
  assert.deepEqual(
    innerCamLook,
    innerSeatLook,
    `内侧座 flyCamLook 应与 flySeatLocal.look 完全相同，实际 cam=${JSON.stringify(innerCamLook)}, seat=${JSON.stringify(innerSeatLook)}`,
  )
  // 常量互锁放在行为断言之后（改前先在行为断言处失败）
  assert.equal(FLY_CAM_OUT, 0.6, `FLY_CAM_OUT 应为 0.6，实际=${FLY_CAM_OUT}`)
})

test('flyOrbitYaw 环绕首选角：未登记与未读座 slot 返回 null，读座后指向前外侧且径向外/前进点积比等于 tan(FLY_ORBIT_OUT)', () => {
  // 1. 模块刚导入、尚未调用 flyingSeat 之前应返回 null
  const beforeBind0 = flyOrbitYaw(0)
  assert.equal(beforeBind0, null, `未调用 flyingSeat 前 flyOrbitYaw(0) 应为 null，实际=${beforeBind0}`)
  const beforeBind99 = flyOrbitYaw(99)
  assert.equal(beforeBind99, null, `未调用 flyingSeat 前 flyOrbitYaw(99) 应为 null，实际=${beforeBind99}`)

  // 2. 仅登记尚未读座（lastT 为 NaN）时仍返回 null
  const fn = flyingSeat(IDENTITY, fakeSwing, null)
  const beforeRead0 = flyOrbitYaw(0)
  assert.equal(beforeRead0, null, `登记后读座前 flyOrbitYaw(0) 应为 null，实际=${beforeRead0}`)

  // 3. 读座 slot 0 后：从未读过座的 slot 99 返回 null，slot 0 返回有限数且指向前外侧
  const t = 1.25
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  assert.equal(fn(t, seat, fwd, { stage: 'ride', slot: 0 }), true, 'slot 0 读座应返回 true')

  const unread99 = flyOrbitYaw(99)
  assert.equal(unread99, null, `对从未读过座的 slot 99 应返回 null，实际=${unread99}`)

  const p = flyOrbitYaw(0)
  assert.ok(typeof p === 'number' && Number.isFinite(p), `读座后 flyOrbitYaw(0) 应为有限数，实际=${p}`)

  const ref = flySeatFor(0, 0)
  const m = new THREE.Matrix4()
  const tmp = new THREE.Matrix4()
  fakeSwing(t, ref.i, m, tmp)
  m.premultiply(IDENTITY)

  const worldFwd3 = new THREE.Vector3(0, 0, -1).transformDirection(m)
  const worldOut3 = new THREE.Vector3(1, 0, 0).transformDirection(m)
  const worldFwd = horizNorm(worldFwd3.x, worldFwd3.z)
  const worldOut = horizNorm(worldOut3.x, worldOut3.z)
  const orbitDir = new THREE.Vector3(Math.sin(p), 0, Math.cos(p))

  const dotFwd = orbitDir.dot(worldFwd)
  const dotOut = orbitDir.dot(worldOut)
  assert.ok(
    dotFwd > 0,
    `环绕方向 (sin p, cos p) 应在前侧（与世界前进方向点积 > 0），实际 dotFwd=${dotFwd}, p=${p}`,
  )
  assert.ok(
    dotOut > 0,
    `环绕方向 (sin p, cos p) 应在外侧（与世界径向外点积 > 0），实际 dotOut=${dotOut}, p=${p}`,
  )

  const ratio = dotOut / dotFwd
  const expectedRatio = Math.tan(FLY_ORBIT_OUT)
  assert.ok(
    Math.abs(ratio - expectedRatio) < 1e-6,
    `径向外与前进方向两点积之比应等于 tan(1.0)=${expectedRatio}，实际 ratio=${ratio} (dotOut=${dotOut}, dotFwd=${dotFwd})`,
  )

  // 4. 带旋转与平移的 place 同样保持前外侧与 tan(1.0) 比值，且世界系 yaw 同步旋转 placeYaw
  const placeYaw = -1.2
  const rotatedPlace = new THREE.Matrix4().makeRotationY(placeYaw).setPosition(115.4, 0, -45)
  const fnRot = flyingSeat(rotatedPlace, fakeSwing, null)
  assert.equal(fnRot(t, seat, fwd, { stage: 'ride', slot: 0 }), true, '带旋转 place 读座应返回 true')
  assert.equal(flyOrbitYaw(99), null, `带旋转 place 下未读座 slot 99 应返回 null，实际=${flyOrbitYaw(99)}`)
  const pRot = flyOrbitYaw(0)
  assert.ok(typeof pRot === 'number' && Number.isFinite(pRot), `带旋转 place 下 flyOrbitYaw(0) 应为有限数，实际=${pRot}`)

  const mRot = new THREE.Matrix4()
  fakeSwing(t, ref.i, mRot, tmp)
  mRot.premultiply(rotatedPlace)
  const rFwd3 = new THREE.Vector3(0, 0, -1).transformDirection(mRot)
  const rOut3 = new THREE.Vector3(1, 0, 0).transformDirection(mRot)
  const rFwd = horizNorm(rFwd3.x, rFwd3.z)
  const rOut = horizNorm(rOut3.x, rOut3.z)
  const rDir = new THREE.Vector3(Math.sin(pRot), 0, Math.cos(pRot))
  const rDotFwd = rDir.dot(rFwd)
  const rDotOut = rDir.dot(rOut)
  assert.ok(
    rDotFwd > 0 && rDotOut > 0,
    `带旋转 place 下环绕方向应仍在前外侧，实际 rDotFwd=${rDotFwd}, rDotOut=${rDotOut}`,
  )
  const rRatio = rDotOut / rDotFwd
  assert.ok(
    Math.abs(rRatio - expectedRatio) < 1e-6,
    `带旋转 place 下两点积之比应仍等于 tan(1.0)=${expectedRatio}，实际 rRatio=${rRatio}`,
  )
  const yawShiftErr = Math.abs(wrapPi(pRot - p - placeYaw))
  assert.ok(
    yawShiftErr < 1e-6,
    `place 绕 y 转 ${placeYaw} 后 flyOrbitYaw 差值 wrap 后应为 ${placeYaw}，实际 wrapPi(pRot-p)=${wrapPi(pRot - p)}`,
  )
  assert.equal(FLY_ORBIT_OUT, 1.0, `FLY_ORBIT_OUT 应为 1.0，实际=${FLY_ORBIT_OUT}`)
})

test('flyingSeat 玩家与 NPC 分口径：玩家走 flyCamLook 外偏 0.6 rad，NPC 保持原 LOOK，两者眼位一致', () => {
  const t = 1.75
  const ref = flySeatFor(0, 0)
  assert.deepEqual(ref, { i: 0, side: 1 }, `load=null 时 slot 0 应分到 { i: 0, side: 1 }，实际=${JSON.stringify(ref)}`)

  // 校验假 swing：挂点局部 +x 变换后应与径向外 (cosθ, 0, −sinθ) 同向，挂点位置为 (R cosθ, 5.9, −R sinθ)
  const theta = swingAngle(t, ref.i)
  const m = new THREE.Matrix4()
  const tmp = new THREE.Matrix4()
  fakeSwing(t, ref.i, m, tmp)
  const radialOut = new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta))
  const localXWorld = new THREE.Vector3(1, 0, 0).transformDirection(m)
  assert.ok(
    localXWorld.distanceTo(radialOut) < 1e-6,
    `假 swing 校验失败：挂点局部 +x 变换后应为 (${radialOut.x}, 0, ${radialOut.z})，实际 (${localXWorld.x}, ${localXWorld.y}, ${localXWorld.z})`,
  )
  const pivotPos = new THREE.Vector3(m.elements[12], m.elements[13], m.elements[14])
  const expectedPivot = new THREE.Vector3(SWING_R * Math.cos(theta), SWING_Y, -SWING_R * Math.sin(theta))
  assert.ok(
    pivotPos.distanceTo(expectedPivot) < 1e-6,
    `假 swing 挂点位置应为 (${expectedPivot.x}, ${expectedPivot.y}, ${expectedPivot.z})，实际 (${pivotPos.x}, ${pivotPos.y}, ${pivotPos.z})`,
  )

  const fn = flyingSeat(IDENTITY, fakeSwing, null)
  const seatPlayer = new THREE.Vector3()
  const fwdPlayer = new THREE.Vector3()
  const seatNpc = new THREE.Vector3()
  const fwdNpc = new THREE.Vector3()

  assert.equal(fn(t, seatPlayer, fwdPlayer, { stage: 'ride', slot: 0 }), true, '玩家读座应返回 true')
  assert.equal(fn(t, seatNpc, fwdNpc, { stage: 'ride', slot: 0, npc: true }), true, 'NPC 读座应返回 true')

  // 眼位一致
  const eyeDist = seatPlayer.distanceTo(seatNpc)
  assert.ok(eyeDist < 1e-6, `玩家与 NPC 眼位应完全一致，实际距离=${eyeDist}`)

  // 玩家 fwd 与 flyCamLook(ref) 经同一矩阵变换方向一致
  const camL = flyCamLook(ref)
  const expectedPlayerFwd = new THREE.Vector3(camL[0], camL[1], camL[2]).transformDirection(m)
  const playerErr = fwdPlayer.distanceTo(expectedPlayerFwd)
  assert.ok(
    playerErr < 1e-6,
    `玩家 fwd 应与 flyCamLook(ref) 变换方向一致，实际误差=${playerErr}，fwd=(${fwdPlayer.x}, ${fwdPlayer.y}, ${fwdPlayer.z})，expected=(${expectedPlayerFwd.x}, ${expectedPlayerFwd.y}, ${expectedPlayerFwd.z})`,
  )

  // NPC fwd 与原 LOOK 经同一矩阵变换方向一致
  const seatL = flySeatLocal(ref).look
  const expectedNpcFwd = new THREE.Vector3(seatL[0], seatL[1], seatL[2]).transformDirection(m)
  const npcErr = fwdNpc.distanceTo(expectedNpcFwd)
  assert.ok(
    npcErr < 1e-6,
    `NPC fwd 应与原 LOOK 变换方向一致，实际误差=${npcErr}，fwd=(${fwdNpc.x}, ${fwdNpc.y}, ${fwdNpc.z})，expected=(${expectedNpcFwd.x}, ${expectedNpcFwd.y}, ${expectedNpcFwd.z})`,
  )

  // 三维夹角 ≈ 0.6 (±0.02，因 LOOK 带 −0.14 俯角)，水平分量夹角 = 0.6 (±1e-6)
  const angle3d = fwdPlayer.angleTo(fwdNpc)
  assert.ok(
    Math.abs(angle3d - FLY_CAM_OUT) <= 0.02,
    `玩家与 NPC 视线三维夹角应在 ${FLY_CAM_OUT} ± 0.02 rad 内，实际 angle3d=${angle3d}`,
  )
  const angleHoriz = horizAngle(fwdPlayer.x, fwdPlayer.z, fwdNpc.x, fwdNpc.z)
  assert.ok(
    Math.abs(angleHoriz - FLY_CAM_OUT) < 1e-6,
    `玩家与 NPC 视线水平分量夹角应等于 ${FLY_CAM_OUT} ± 1e-6 rad，实际 angleHoriz=${angleHoriz}`,
  )

  // 内侧座（slot = FLY_N，side = −1）：玩家与 NPC 均保持原 LOOK，视线一致
  const innerRef = flySeatFor(0, FLY_N)
  assert.deepEqual(
    innerRef,
    { i: 0, side: -1 },
    `slot ${FLY_N} 应分到内侧座 { i: 0, side: -1 }，实际=${JSON.stringify(innerRef)}`,
  )
  const innerSeatP = new THREE.Vector3()
  const innerFwdP = new THREE.Vector3()
  const innerSeatN = new THREE.Vector3()
  const innerFwdN = new THREE.Vector3()
  assert.equal(fn(t, innerSeatP, innerFwdP, { stage: 'ride', slot: FLY_N }), true, '内侧座玩家读座应返回 true')
  assert.equal(fn(t, innerSeatN, innerFwdN, { stage: 'ride', slot: FLY_N, npc: true }), true, '内侧座 NPC 读座应返回 true')
  const innerDiff = innerFwdP.distanceTo(innerFwdN)
  assert.ok(innerDiff < 1e-6, `内侧座玩家与 NPC 视线应完全一致（不外偏），实际差=${innerDiff}`)
})

test('flyOrbitYaw 确定性与转盘同步：同刻重复调用结果一致，异刻随转盘角速度 −0.9 rad/s 同步旋转（含 ±π 跨界）', () => {
  const fn = flyingSeat(IDENTITY, fakeSwing, null)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()

  // 1. 同一时刻重复调用 flyOrbitYaw 结果完全相同（确定性）
  const t0 = 1.0
  assert.equal(fn(t0, seat, fwd, { stage: 'ride', slot: 0 }), true, `t0=${t0} 读座应返回 true`)
  const p0First = flyOrbitYaw(0)
  assert.ok(typeof p0First === 'number' && Number.isFinite(p0First), `t0=${t0} 时 flyOrbitYaw(0) 应为有限数，实际=${p0First}`)
  for (let rep = 0; rep < 5; rep++) {
    const pRep = flyOrbitYaw(0)
    assert.equal(pRep, p0First, `同刻第 ${rep + 1} 次重复调用 flyOrbitYaw(0) 结果应相同，期望=${p0First}，实际=${pRep}`)
  }

  // 2. 不同固定时刻随转盘转：θ 每秒 −0.9，相邻 p 差值 wrap 后应为 −0.9·Δt (±1e-6)，含 t=5.5 -> 6.5 的 ±π 跨界
  const times = [1.0, 2.0, 3.0, 4.5, 5.5, 6.5]
  let prevT = times[0]
  let prevP = p0First
  for (let idx = 1; idx < times.length; idx++) {
    const currT = times[idx]
    assert.equal(fn(currT, seat, fwd, { stage: 'ride', slot: 0 }), true, `t=${currT} 读座应返回 true`)
    const currP = flyOrbitYaw(0)
    assert.ok(typeof currP === 'number' && Number.isFinite(currP), `t=${currT} 时 flyOrbitYaw(0) 应为有限数，实际=${currP}`)

    const dt = currT - prevT
    const actualDelta = wrapPi(currP - prevP)
    const expectedDelta = OMEGA * dt
    assert.ok(
      Math.abs(actualDelta - expectedDelta) < 1e-6,
      `t=${prevT}->${currT} (Δt=${dt}) 环绕角变化 wrap 后应为 ${expectedDelta}，实际=${actualDelta} (prevP=${prevP}, currP=${currP})`,
    )
    prevT = currT
    prevP = currP
  }

  // 3. 累计跨度校验及回到 t0 再次读座复现原值
  const totalDt = prevT - t0
  const totalErr = Math.abs(wrapPi(prevP - p0First - OMEGA * totalDt))
  assert.ok(
    totalErr < 1e-6,
    `累计 Δt=${totalDt} 环绕角总变化误差应 < 1e-6，实际 totalErr=${totalErr} (p0=${p0First}, pEnd=${prevP})`,
  )

  assert.equal(fn(t0, seat, fwd, { stage: 'ride', slot: 0 }), true, `回到 t0=${t0} 再次读座应返回 true`)
  const p0Again = flyOrbitYaw(0)
  assert.equal(p0Again, p0First, `回到 t0=${t0} 再次读座后 flyOrbitYaw(0) 应复现 ${p0First}，实际=${p0Again}`)
})
