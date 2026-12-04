// @frame plan
/**
 * D式漂移 · 卡丁车跑起来：4 辆绕圈 + 1 辆候发（= 乘坐车）+ 西北角备用车，两张 InstancedMesh（车身 toon 槽 + 车灯 night 槽）= +2 DC。
 * - 位姿：kart.ts（纯数学，测试同源）——按曲率限速跑圈，弯中绕前轴甩尾 + 朝弯外侧倾；车随地面高（西端缓坡）；
 * - 乘坐：registerSeat('europe.kart') 坐进候发车——倒数 → 出站并线 → 两圈 → 进站滑回原位（kartRidePose）；
 *   会话开始时按绕圈车相位算等待秒数，让乘坐车插在两车之间；会话结束后车自己跑完回位；
 * - 不占运转层骨位：自带 rig + animator，rig.userData.mldRide → park.ts > 180 m 自动不画；
 * - 省：只在上一帧真画过（onBeforeRender 打点）且相机 ≤ 60 m 时才写矩阵；夜里车灯走 night 槽自发光。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ParkBuild } from '../../build.ts'
import { registerSeat } from '../../life/seats.ts'
import { groundHeight } from '../../terrain.ts'
import {
  KART_RACERS, KART_RIDE_COUNTDOWN_S, KART_SPARE_X, KART_SPARE_Z, KART_WAIT,
  kartPose, kartRideDuration, kartRidePose, kartRideWait, type KartPose,
} from './kart.ts'

/** 停更距离（相机到场心，米）。 */
const KART_UPDATE_M = 60
/** 队色：红 / 蓝 / 黄 / 绿；乘坐车橙；备用车按序取。 */
const TEAM = [0xd8262a, 0x2f7fd8, 0xf2c21a, 0x2fb84a, 0xf07a1a, 0x2a9d8f, 0xe63946, 0x0077b6] as const
/** 铺面抬高（legacy 路面贴地 +0.04）+ 车底离地。 */
const DECK_Y = 0.045
/** 乘客眼位（车身局部：头盔前沿之前，避开面罩；座面 0.18 + 坐姿眼高 ≈ 0.95）。 */
const EYE_Y = 0.95
const EYE_Z = 0.04
/** 两次座位调用间隔超过这么久 = 新一趟乘坐。 */
const SEAT_GAP_S = 0.75

function geoOf(draw: (k: Kit) => void): THREE.BufferGeometry | null {
  const bucket = new Bucket()
  draw(new Kit(bucket))
  return bucket.build()
}

/** 卡丁车车身 + 车手（局部 +z = 车头，y = 0 地面）；白件吃队色，黑件不变。 */
function drawKart(r: Kit, lite = false): void {
  const W = 0xffffff
  r.box(0x2a2a2a, 1.25, 0.02, 1.95, 0, 0.012, 0)
  r.box(W, 1.1, 0.12, 1.75, 0, 0.16, 0)
  for (const e of [-1, 1]) r.box(W, 0.22, 0.2, 0.9, e * 0.5, 0.26, -0.05)
  r.box(W, 0.8, 0.16, 0.45, 0, 0.26, 0.78, 0, -0.25)
  r.box(0x1a1a1a, 1.3, 0.12, 0.12, 0, 0.2, 1.0)
  r.box(0x1a1a1a, 1.3, 0.14, 0.14, 0, 0.22, -0.95)
  r.box(0x2a2a2a, 0.5, 0.3, 0.35, 0, 0.3, -0.72)
  r.box(0x1a1a1a, 0.5, 0.45, 0.12, 0, 0.28, -0.46)
  // 轮：rz = π/2 的圆柱自基点沿 −x 伸出 → 基点取外侧，左右对称
  for (const [x, z, rr] of [[0.73, 0.6, 0.19], [-0.51, 0.6, 0.19], [0.75, -0.6, 0.22], [-0.51, -0.6, 0.22]] as const) {
    r.cyl(0x161616, rr, rr, 0.24, lite ? 6 : 8, x, rr, z, 0, 0, Math.PI / 2)
  }
  r.box(0x2a2a2a, 0.32, 0.05, 0.05, 0, 0.6, 0.16)
  // 车手：深色赛服（吃一点队色）+ 双臂搭方向盘 + 队色头盔 + 黑面罩
  r.box(0x4a4a56, 0.42, 0.42, 0.3, 0, 0.3, -0.28)
  for (const e of [-1, 1]) r.box(0x4a4a56, 0.1, 0.1, 0.44, e * 0.19, 0.56, -0.04, 0, -0.35)
  r.ball(W, 0.19, 0, 0.9, -0.26, lite ? 6 : 8, lite ? 4 : 6)
  r.box(0x101820, 0.28, 0.1, 0.06, 0, 0.92, -0.08)
}

/** 车灯（night 槽：白天浅色块，夜里自发光）。 */
function drawLights(r: Kit): void {
  for (const e of [-1, 1]) {
    r.box(0xfff4d0, 0.18, 0.1, 0.05, e * 0.26, 0.32, 1.0)
    r.box(0xff2a20, 0.16, 0.08, 0.05, e * 0.4, 0.34, -1.04)
  }
}

export function buildKarts(b: ParkBuild): void {
  const kt = MLD_SITES.kart
  // 移动档：轮子六棱、头盔 6 × 4（每辆省 ≈ 70 △）
  const lite = b.toon.tier !== 'desktop'
  const bodyGeo = geoOf(k => drawKart(k, lite))
  const lightGeo = geoOf(drawLights)
  if (!bodyGeo || !lightGeo) return
  // 备用车：桌面只摆一辆（西北角斜停），移动档不摆（实例数回到原 5 辆）
  const spares: readonly number[] = b.toon.tier === 'desktop' ? KART_SPARE_X.slice(-1) : []
  const RIDER = KART_RACERS
  const n = KART_RACERS + 1 + spares.length
  const gy = (lx: number, lz: number) => groundHeight(kt.x + lx, kt.z + lz) + DECK_Y
  const rig = new THREE.Group()
  rig.name = 'mld-europe-karts'
  rig.position.set(kt.x, 0, kt.z)
  // park.ts 按玩家距离显隐（> 180 m 不画，省 DC）
  rig.userData.mldRide = true
  b.root.add(rig)
  const body = new THREE.InstancedMesh(bodyGeo, b.toon.slot('toon', bodyGeo), n)
  const lights = new THREE.InstancedMesh(lightGeo, b.toon.slot('night', lightGeo), n)
  // 场地外接圆：矩阵每帧变，不让 three 按首帧实例算包围球
  const sphere = new THREE.Sphere(new THREE.Vector3(0, gy(0, 0) + 0.6, 0), Math.hypot(kt.hw, kt.hd) + 1.5)
  for (const [m, name] of [[body, 'mld-europe-karts-body'], [lights, 'mld-europe-karts-lights']] as const) {
    m.name = name
    m.castShadow = false
    m.receiveShadow = false
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    m.boundingSphere = sphere.clone()
    rig.add(m)
  }
  const col = new THREE.Color()
  for (let i = 0; i < n; i++) body.setColorAt(i, col.setHex(TEAM[i % TEAM.length]))
  if (body.instanceColor) body.instanceColor.needsUpdate = true

  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const eul = new THREE.Euler(0, 0, 0, 'YXZ')
  const pos = new THREE.Vector3()
  const one = new THREE.Vector3(1, 1, 1)
  const pose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }
  const put = (i: number, x: number, dy: number, z: number, yaw: number, roll: number) => {
    eul.set(0, yaw, roll, 'YXZ')
    q.setFromEuler(eul)
    m4.compose(pos.set(x, gy(x, z) + dy, z), q, one)
    body.setMatrixAt(i, m4)
    lights.setMatrixAt(i, m4)
  }
  // 备用车：西北角斜停（静态，只写一次）
  spares.forEach((x, j) => put(RIDER + 1 + j, x, 0, KART_SPARE_Z, Math.PI / 2 + 0.5 - j * 0.12, 0))

  // ── 乘坐车状态（座位函数与 animator 共用；t = 园区动画时钟） ──
  const rideEnd = kartRideDuration()
  let seatT = -Infinity
  let rideT0 = -Infinity
  let rideW = 0
  const rideU = (t: number) => t - rideT0 - KART_RIDE_COUNTDOWN_S - rideW
  const riding = (t: number) => t >= rideT0 && rideU(t) <= rideEnd + 0.5
  /** 乘坐车位姿（不在乘坐 = 候发位怠速）；返回是否在路线上。 */
  const riderPose = (t: number, out: KartPose): boolean => {
    if (!riding(t)) {
      out.x = KART_WAIT.x
      out.z = KART_WAIT.z
      out.yaw = KART_WAIT.yaw
      out.roll = 0
      return false
    }
    kartRidePose(rideU(t), out)
    return true
  }

  const update = (t: number) => {
    for (let i = 0; i < KART_RACERS; i++) {
      kartPose(i, t, pose)
      put(i, pose.x, 0, pose.z, pose.yaw, pose.roll)
    }
    const moving = riderPose(t, pose) && rideU(t) > 0
    // 停着时怠速抖（候发 / 倒数）
    const idle = moving ? 0 : 1
    put(RIDER, pose.x, idle * 0.012 * Math.abs(Math.sin(t * 37)), pose.z, pose.yaw, pose.roll + idle * 0.01 * Math.sin(t * 23))
    body.instanceMatrix.needsUpdate = true
    lights.instanceMatrix.needsUpdate = true
  }
  update(0)

  // 第一人称：坐进候发车（乘坐车），眼睛在头盔前沿、随车偏航 / 地面高
  const seatPose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }
  registerSeat(b, 'europe.kart', (t, seat, fwd) => {
    if (!(t >= seatT && t - seatT < SEAT_GAP_S)) {
      rideT0 = t
      rideW = kartRideWait(t)
    }
    seatT = t
    riderPose(t, seatPose)
    const sx = Math.sin(seatPose.yaw)
    const cz = Math.cos(seatPose.yaw)
    const lx = seatPose.x + sx * EYE_Z
    const lz = seatPose.z + cz * EYE_Z
    seat.set(kt.x + lx, gy(lx, lz) + EYE_Y, kt.z + lz)
    fwd.set(sx, -0.06, cz)
    return true
  })

  // 上一帧画过才更新（剔除 / 卸载 / mldRide 隐藏时 onBeforeRender 不触发）；相机距离同帧量。
  // 两端都取世界坐标：园区根节点在世界里有平移，拿园区局部的场心去减相机世界坐标会恒 > 60 m、车永远不动。
  let seen = false
  let camD = Infinity
  body.onBeforeRender = (_r, _s, camera) => {
    seen = true
    const e = camera.matrixWorld.elements
    const w = body.matrixWorld.elements
    camD = Math.hypot(e[12] - w[12], e[13] - w[13], e[14] - w[14])
  }
  b.animators.push(t => {
    if (!seen) return
    seen = false
    if (camD > KART_UPDATE_M) return
    update(t)
  })
}
