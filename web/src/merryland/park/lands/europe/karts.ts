// @frame plan
/**
 * D式漂移 · 卡丁车跑起来：4 辆绕圈 + 候发车（= 乘坐车）+ 西北角备用车，两张 InstancedMesh（车身 toon 槽 + 车灯 night 槽）= +2 DC。
 * - 车身不烤车手（V2-A）：乘坐车座上是坐进来的人流游客（life/seated.ts），绕圈车手是场景乘客（registerSceneRiders，
 *   人群按桂林OL模板画坐姿，随车矩阵走），备用车空着。
 * - 位姿：kart.ts（纯数学，测试同源）——按曲率限速跑圈，弯中绕前轴甩尾 + 朝弯外侧倾；车随地面高（西端缓坡）；
 * - 乘坐：registerSeat('europe.kart') 按 ctx.slot 坐进第 slot 辆候发车（维修道向西一字排开，桌面 6 辆 / 移动 4 辆，
 *   同班后车错时 0.35 s 起步、车距自然拉开）——倒数 → 出站并线 → 一圈 → 进站滑回各自车位（kartRidePoseSlot）；
 *   同班（5 s 内开坐）共用出发时刻，按绕圈车相位算等待秒数让乘坐车队插进两车之间；没人坐的车位停着不动；会话结束后车自己跑完回位；
 *   第一人称视线对车头偏航做 0.22 s 平滑（发夹弯甩尾不晃头）；
 * - 不占运转层骨位：自带 rig + animator，rig.userData.mldRide → park.ts > 180 m 自动不画；
 * - 省：只在上一帧真画过（onBeforeRender 打点）且相机 ≤ 60 m 时才写矩阵；夜里车灯走 night 槽自发光。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ParkBuild } from '../../build.ts'
import { registerSceneRiders, registerSeat } from '../../life/seats.ts'
import { groundHeight } from '../../terrain.ts'
import { kartHelm } from '../../rides/europe.kart/helm.ts'
import {
  KART_RACERS, KART_RIDE_COUNTDOWN_S, KART_SEATS, KART_SPARE_X, KART_SPARE_Z,
  kartPose, kartRideWait, kartSlotDuration, kartSlotWait, kartRidePoseSlot, type KartPose,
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
/** 同班窗口：这么久内陆续坐进来的人共用同一出发时刻（NPC 每 0.6 s 一个）。 */
const BATCH_S = 5
/** 视线偏航平滑时间常数（秒）：弯里车头甩尾，头不跟着甩。 */
const LOOK_TAU_S = 0.22
/**
 * 截图探针（只认 `?verify`，线上恒 false）：页内置 `globalThis.__mldKartSolo = true` 后 NPC 坐上卡丁车也不发车、车留在车位，
 * 玩家这一班只剩自己一辆 → 大奖赛走「独跑 + 绕圈车陪跑」。车位 0 在最东、出站向东穿过低号车位：
 * 脚本要在玩家坐 0 号车时才开（过闸见 slot ≠ 0 就关掉，NPC 照常并进这一班）。
 */
const VERIFY = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()
const soloProbe = (): boolean => VERIFY && (globalThis as { __mldKartSolo?: unknown }).__mldKartSolo === true

function geoOf(draw: (k: Kit) => void): THREE.BufferGeometry | null {
  const bucket = new Bucket()
  draw(new Kit(bucket))
  return bucket.build()
}

/** 卡丁车车身（局部 +z = 车头，y = 0 地面；不带车手）；白件吃队色，黑件不变。 */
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
  // 移动档：轮子六棱
  const lite = b.toon.tier !== 'desktop'
  const bodyGeo = geoOf(k => drawKart(k, lite))
  const lightGeo = geoOf(drawLights)
  if (!bodyGeo || !lightGeo) return
  // 备用车：桌面只摆一辆（西北角斜停），移动档不摆（实例数回到原 5 辆）
  const spares: readonly number[] = b.toon.tier === 'desktop' ? KART_SPARE_X.slice(-1) : []
  const RIDER = KART_RACERS
  // 乘坐车：桌面 6 座全摆；移动档摆 4 辆（每辆 ≈ 380 △），多出的座位与前面的车共车（第 slot % 4 辆）
  const SEATS = b.toon.tier === 'desktop' ? KART_SEATS : 4
  const n = KART_RACERS + SEATS + spares.length
  const gy = (lx: number, lz: number) => groundHeight(kt.x + lx, kt.z + lz) + DECK_Y
  const rig = new THREE.Group()
  rig.name = 'mld-europe-karts'
  rig.position.set(kt.x, 0, kt.z)
  // park.ts 按玩家距离显隐（> 180 m 不画，省 DC）
  rig.userData.mldRide = true
  b.root.add(rig)
  // 车身一张（全车序号 i：绕圈 → 乘坐 → 备用），车灯一张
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
  /** 绕圈车上一次写入的矩阵（rig 局部）：场景车手跟着它，车停更时人也停。 */
  const racerM = Array.from({ length: RIDER }, () => new THREE.Matrix4())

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
    if (i < RIDER) racerM[i].copy(m4)
  }
  // 备用车：西北角斜停（静态，只写一次）
  spares.forEach((x, j) => put(RIDER + SEATS + j, x, 0, KART_SPARE_Z, Math.PI / 2 + 0.5 - j * 0.12, 0))

  // ── 乘坐车状态（座位函数与 animator 共用；t = 园区动画时钟） ──
  // 每个座位（= 车）一份：最近一次座位调用 / 本趟出发时刻 / 等待秒数 / 视线偏航（平滑）。
  const seatT = new Array<number>(SEATS).fill(-Infinity)
  const rideT0 = new Array<number>(SEATS).fill(-Infinity)
  const rideW = new Array<number>(SEATS).fill(0)
  const lookYaw = new Array<number>(SEATS).fill(0)
  const lookT = new Array<number>(SEATS).fill(-Infinity)
  let batchT0 = -Infinity
  let batchW = 0
  const rideU = (k: number, t: number) => t - rideT0[k] - KART_RIDE_COUNTDOWN_S - rideW[k]
  const riding = (k: number, t: number) => t >= rideT0[k] && rideU(k, t) <= kartSlotDuration(k) + 0.5
  /** 第 k 辆乘坐车位姿（不在乘坐 = 候发位怠速）；返回是否在路线上。 */
  const riderPose = (k: number, t: number, out: KartPose): boolean => {
    // V2 大奖赛接管（rides/europe.kart/helm.ts）：钩子为 null 时行为不变
    const helm = kartHelm.pose?.(k, t, out, riding(k, t) ? rideU(k, t) : NaN)
    if (helm != null) return helm
    if (!riding(k, t)) {
      const w = kartSlotWait(k)
      out.x = w.x
      out.z = w.z
      out.yaw = w.yaw
      out.roll = 0
      return false
    }
    kartRidePoseSlot(rideU(k, t), k, out)
    return true
  }

  const update = (t: number) => {
    for (let i = 0; i < KART_RACERS; i++) {
      // V2 大奖赛让道 / 独跑陪跑（rides/europe.kart/helm.ts）：钩子为 null 或返回 null 时行为不变
      if (kartHelm.racer?.(i, t, pose) == null) kartPose(i, t, pose)
      put(i, pose.x, 0, pose.z, pose.yaw, pose.roll)
    }
    for (let k = 0; k < SEATS; k++) {
      const moving = riderPose(k, t, pose) && rideU(k, t) > 0
      // 停着时怠速抖（只有已坐人的车：候发 / 倒数）；没人坐的车位熄火
      const idle = !moving && t - seatT[k] < 30 ? 1 : 0
      put(RIDER + k, pose.x, idle * 0.012 * Math.abs(Math.sin(t * 37 + k)), pose.z, pose.yaw, pose.roll + idle * 0.01 * Math.sin(t * 23 + k))
    }
    body.instanceMatrix.needsUpdate = true
    lights.instanceMatrix.needsUpdate = true
  }
  update(0)

  // 绕圈车手：场景乘客（眼位 = 车身局部 (0, EYE_Y, EYE_Z)，与乘坐车同一口径），rig 在场心 → 加回 (kt.x, 0, kt.z)
  const eyeT = new THREE.Matrix4().makeTranslation(0, EYE_Y, EYE_Z)
  registerSceneRiders(b, {
    n: RIDER,
    sit: true,
    seed: 0x6b61,
    // rig > 180 m 不画（park.ts mldRide）
    maxM: 170,
    pose: (_t, k, out) => {
      out.makeTranslation(kt.x, 0, kt.z).multiply(racerM[k]).multiply(eyeT)
      return true
    },
  })

  // 第一人称：按 ctx.slot 坐进候发车，眼睛在头盔前沿、随车偏航 / 地面高；视线偏航平滑
  const seatPose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }
  registerSeat(b, 'europe.kart', (t, seat, fwd, ctx) => {
    const slot = Math.max(0, Math.min(KART_SEATS - 1, Math.floor(ctx?.slot ?? 0)))
    const k = slot % SEATS
    if (ctx?.npc && soloProbe()) {
      // ?verify 截图探针（独跑起跑）：NPC 读座只拿车此刻的位姿、不记坐车时刻（不发车）
      riderPose(k, t, seatPose)
      const lx = seatPose.x + Math.sin(seatPose.yaw) * EYE_Z
      const lz = seatPose.z + Math.cos(seatPose.yaw) * EYE_Z
      seat.set(kt.x + lx, gy(lx, lz) + EYE_Y, kt.z + lz)
      fwd.set(Math.sin(seatPose.yaw), -0.06, Math.cos(seatPose.yaw))
      return true
    }
    if (!(t >= seatT[k] && t - seatT[k] < SEAT_GAP_S)) {
      // 新一趟：5 s 内陆续坐进来的共用出发时刻（等待秒数只算一次，车队整体插进两车之间）
      if (!(t >= batchT0 && t - batchT0 < BATCH_S)) {
        batchT0 = t
        batchW = kartRideWait(t)
      }
      rideT0[k] = batchT0
      rideW[k] = batchW
      lookT[k] = -Infinity
    }
    seatT[k] = t
    riderPose(k, t, seatPose)
    // 视线偏航：指数平滑（角度走最短弧），首帧直接对齐
    if (lookT[k] === -Infinity) lookYaw[k] = seatPose.yaw
    else {
      const d = Math.atan2(Math.sin(seatPose.yaw - lookYaw[k]), Math.cos(seatPose.yaw - lookYaw[k]))
      lookYaw[k] += d * (1 - Math.exp(-Math.max(0, Math.min(0.1, t - lookT[k])) / LOOK_TAU_S))
    }
    lookT[k] = t
    const sx = Math.sin(seatPose.yaw)
    const cz = Math.cos(seatPose.yaw)
    const lx = seatPose.x + sx * EYE_Z
    const lz = seatPose.z + cz * EYE_Z
    seat.set(kt.x + lx, gy(lx, lz) + EYE_Y, kt.z + lz)
    fwd.set(Math.sin(lookYaw[k]), -0.06, Math.cos(lookYaw[k]))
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
