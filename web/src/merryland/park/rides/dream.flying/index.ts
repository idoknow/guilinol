/**
 * 高空飞翔 `dream.flying`（梦幻世界 · 中央喀斯特林丘，12-10 重做）。
 *
 * 照真实笑满天的「高空飞翔」：方桁架塔 + 天空壁画方箱 + 16 根放射臂吊双人椅，座架沿塔身升到约 50 m 后边转边外甩。
 * 塔与吊椅在 ./tower.ts（片区建造时一并烘焙），节奏曲线在 ./timing.ts（96 s 一轮：上座 8 s → 升空 → 塔顶巡航 ≈ 35 s → 降落 → 下座）。
 *
 * 本插件只管乘坐体验，不加玩法壳子：
 * 1) 吊椅上的你（./rider.ts）：借主城角色坐进本座吊椅，人随椅外甩，脚踩踏杆随离心晃；F / 点签换姿势（抓链 / 展翅 / 欢呼 / 挥手）。
 * 2) 第一视角俯瞰：升空后视线随高度压低（最多约 22°）、随外甩侧倾，脚下就是整座园子。
 * 3) 认景（./sights.ts）：镜头扫过园里的大设施，在它头顶标名牌，计「认景 n / N」。
 * 4) 留影：P / 触屏「拍照」倒数 3 s 拍票根（每趟 3 张，前外侧随椅机位）；没拍过的到塔顶自动抓一张进票根册。
 * 5) 停稳盖「凌空」朱印 + 少量奖券；开转电铃 / 吊链哗啦 / 风声随高度 / 电机嗡声随转速（./audio.ts）。
 * 陈设只留迷宫上的红白条纹遮阳篷与旗杆（./geometry.ts 两个函数）；其余旧 V3 文件（fx / ui / state / postcard）已不引用，待总调度清理。
 */
import * as THREE from 'three'
import {MLD_SITES, type MldObstacle} from '../../../contract.ts'
import {Bucket, Kit} from '../../../kit.ts'
import {claimKeys} from '../../../keys.ts'
import {requestTicket} from '../../../photo/ticket-api.ts'
import {provideTouchKeys} from '../../../touch/ctx.ts'
import {getPathQuery} from '../../core/paths.ts'
import {pathEdgeDist} from '../../dress/queue-maze.ts'
import {lampKit, lightLamps} from '../../kits/night-lamp.ts'
import type {ModCtx, ModInstance, ModKey, ModToast, ParkMod} from '../../mods/host.ts'
import {createLocalLink} from '../../play/glol-link.ts'
import {groundHeight} from '../../terrain.ts'
import {createFlyingAudio} from './audio.ts'
import flow from './flow.ts'
import {drawRoyalAwning, drawRoyalFlag} from './geometry.ts'
import {MOD_LABEL, planFlying, rectAt, RIDE_ID, TOWER_C, type XZ} from './layout.ts'
import {createFlyRideHud} from './ride-hud.ts'
import {createFlyRider, FLY_POSES, type FlyPose} from './rider.ts'
import {flyingUnseatPath, flyOrbitYaw} from './seat.ts'
import {createSightSpotter, FLY_SIGHTS, type SightNdc} from './sights.ts'
import {flyCycleT, flyingLift, flyingTilt, flyRpm} from './timing.ts'

const HIDE_M = {desktop: 70, mobile: 40} as const
const RIDE_KEYS: readonly ModKey[] = [
  {k: 'F', label: '换姿势'},
  {k: 'P', label: '拍票根'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]
/** 抓拍：倒数秒、每趟手动上限、塔顶自动抓拍时刻（周期内 s，巡航段中间）。 */
const SHOT_COUNT_S = 3
const SHOTS_PER_RIDE = 3
const AUTO_SHOT_C = 50
/** 第一视角俯角（rad）= DIP0 + DIP_LIFT × 升高比例；侧倾 = ROLL_K × 外甩角。 */
const DIP0 = 0.06
const DIP_LIFT = 0.45
/**
 * 外侧座在 seat.ts 的 FLY_CAM_OUT 之外再往园景转（rad）= YAW0 + YAW_LIFT × 升高比例：
 * 新吊椅（双人座 + 靠背）比旧椅宽，只转 FLY_CAM_OUT 时前一只椅的紫靠背仍占左缘约 1/5，升高后叠俯角又顶到左上角。
 */
const YAW0 = 0.28
const YAW_LIFT = 0.14
const ROLL_K = 0.42
const CAM_K = 2.5
/** 认景要升到这么高（升高比例）。 */
const SIGHT_LIFT = 0.5
/** 巡航转速（rpm，电机声归一）。 */
const RPM_TOP = 9.2
const MAX_TILT = 0.75
/** 每趟奖券：坐完 2 张，认出过半再 +1。 */
const TICKETS_BASE = 2

const POSE_LINE: Readonly<Record<FlyPose, string>> = {
  chain: '五十米高空，攥紧吊链往下看',
  wings: '张开双臂，在林丘上空飞了一圈',
  cheer: '在塔顶举手欢呼',
  wave: '从半空里朝下面挥手',
}

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

type CamHost = {camera?: THREE.PerspectiveCamera}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planFlying(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // 陈设：迷宫上的红白条纹遮阳篷（立柱在栏线上，不增碰撞）+ 旗杆
  if (L.maze) {
    const m = L.maze
    for (const aw of L.awnings) {
      const c = [rectAt(m, aw.s0, aw.t0), rectAt(m, aw.s1, aw.t0), rectAt(m, aw.s1, aw.t1), rectAt(m, aw.s0, aw.t1)]
      const mid = rectAt(m, (aw.s0 + aw.s1) / 2, (aw.t0 + aw.t1) / 2)
      drawRoyalAwning(k, lit, c, groundHeight(mid[0], mid[1]), mobile)
    }
  }
  L.flags.forEach((p, i) => {
    const ry = Math.atan2(TOWER_C[0] - p[0], TOWER_C[1] - p[1]) + Math.PI / 2
    drawRoyalFlag(k, lit, p[0], groundHeight(p[0], p[1]), p[1], ry, i, mobile)
    own.push({kind: 'circle', x: p[0], z: p[1], r: 0.2, label: MOD_LABEL})
  })

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const mesh = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    mesh.name = name
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
    meshes.push(mesh)
    return mesh
  }
  const stat = add(sb.build(), 'cutout', `${RIDE_ID}-dress`)
  if (!mobile) add(lb.build(), 'night', `${RIDE_ID}-lamps`)
  else lightLamps(ctx.toon, stat, 'cutout')
  ctx.extra.push(...own)

  const cam = (ctx.player as unknown as CamHost).camera ?? null
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const audio = createFlyingAudio()
  const rider = createFlyRider({ctx, group})
  const spotter = createSightSpotter()
  const toasts: ModToast[] = []

  // 认景锚点（园区局部）：设施位地面 + 设施顶高
  const sightAt = FLY_SIGHTS.map(s => {
    const {x, z} = MLD_SITES[s.key]
    return new THREE.Vector3(x, groundHeight(x, z) + s.h, z)
  })

  let rideActive = false
  let shots = 0
  let shotT = -1
  let shotAuto = false
  let autoDone = false
  let dip = 0
  let roll = 0
  let yawOut = 0
  let clockT = 0
  /** verify 下可叠加微调（__mldFlying.tune，rad），正式值见上方常量。 */
  const tune = {dip: 0, yaw: 0}

  const ridingNow = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }

  const pickPose = (p: FlyPose) => {
    if (!rider.seated || p === rider.pose) return
    rider.setPose(p)
  }
  const cyclePose = () => {
    const i = FLY_POSES.findIndex(x => x.id === rider.pose)
    pickPose(FLY_POSES[(i + 1) % FLY_POSES.length]!.id)
  }
  const hud = createFlyRideHud({onPick: pickPose})

  /** 开始倒数；auto = 塔顶自动抓拍（不占手动张数）。 */
  const shoot = (auto: boolean): void => {
    if (shotT >= 0 || !rider.seated) return
    if (!auto && shots >= SHOTS_PER_RIDE) {
      toasts.push({text: `这一趟已拍 ${SHOTS_PER_RIDE} 张，下一趟再来`, prio: 'self'})
      return
    }
    shotT = SHOT_COUNT_S
    shotAuto = auto
    if (!auto) shots++
  }
  const fireShot = (t: number) => {
    const frame = rider.shotFrame(t + 0.05)
    if (!frame) return
    rider.holdVisible(0.9)
    hud?.flash()
    audio.shutter()
    // 乘坐中出片都只进票根册（弹预览会挡住俯瞰），落地后在票根册里看
    requestTicket({
      source: 'flying',
      title: '高空飞翔',
      line: POSE_LINE[rider.pose],
      stamp: shotAuto ? '塔顶抓拍' : '凌空留影',
      open: false,
      frame,
    })
  }

  const startRide = () => {
    rideActive = true
    shots = 0
    shotT = -1
    autoDone = false
    spotter.reset()
    rider.setPose('chain')
    audio.bell()
    audio.chains()
  }
  const endRide = () => {
    if (!rideActive) return
    rideActive = false
    shotT = -1
    audio.chains()
    const found = spotter.found
    const n = TICKETS_BASE + (found * 2 >= spotter.total ? 1 : 0)
    link.grantTickets(n, 'merryland.flying.ride')
    const line = `凌空礼成 · 认出 ${found} 处 · 奖券 ×${n}`
    if (hud) hud.finale(line)
    else toasts.push({text: line, prio: 'self'})
  }

  // P：吊椅上拍票根（乘坐层认领）；触屏一枚「拍照」情境键，换姿势走互动键 / 点签
  const offKeys = claimKeys('dream.flying', {
    tier: 'ride',
    codes: ['KeyP'],
    active: () => ridingNow() && rider.seated,
    down: e => {
      if (!e.repeat) shoot(false)
    },
  })
  const offTouch = provideTouchKeys('dream.flying.photo', () =>
    ridingNow() && rider.seated ? {id: 'flying.photo', label: '拍照', icon: 'photo', run: () => shoot(false)} : null,
  )

  const keyPts: XZ[] = [TOWER_C]
  if (L.maze) keyPts.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  const hideM = HIDE_M[ctx.tier]

  const qx = new THREE.Quaternion()
  const qz = new THREE.Quaternion()
  const qy = new THREE.Quaternion()
  const AX = new THREE.Vector3(1, 0, 0)
  const AY = new THREE.Vector3(0, 1, 0)
  const AZ = new THREE.Vector3(0, 0, 1)
  const vW = new THREE.Vector3()
  const vP = new THREE.Vector3()
  const viewInv = new THREE.Matrix4()
  const project = (i: number, out: SightNdc) => {
    if (!cam) {
      out.front = false
      return
    }
    group.localToWorld(vW.copy(sightAt[i]!))
    vP.copy(vW).applyMatrix4(viewInv)
    out.front = vP.z < -1
    vP.applyMatrix4(cam.projectionMatrix)
    out.x = vP.x
    out.y = vP.y
  }

  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldFlying = {
      state: () => {
        const r = ctx.ride?.()
        const c = flyCycleT(clockT)
        return {
          stage: r && r.id === RIDE_ID ? r.stage : 'idle',
          slot: r && r.id === RIDE_ID ? r.slot : -1,
          seated: rider.seated,
          firstPerson: rider.firstPerson,
          pose: rider.pose,
          shots,
          found: spotter.found,
          total: spotter.total,
          c: Math.round(c * 10) / 10,
          lift: Math.round(flyingLift(clockT) * 1000) / 1000,
          rpm: Math.round(flyRpm(c) * 100) / 100,
          tiltDeg: Math.round((flyingTilt(clockT) * 1800) / Math.PI) / 10,
          dipDeg: Math.round((dip * 1800) / Math.PI) / 10,
          rollDeg: Math.round((roll * 1800) / Math.PI) / 10,
        }
      },
      setPose: (p: FlyPose) => pickPose(p),
      shoot: () => shoot(false),
      tune: (o: Partial<typeof tune>) => Object.assign(tune, o),
    }
  }

  return {
    group,
    busy: () => ridingNow(),
    keys: () => (ridingNow() ? RIDE_KEYS : null),
    clearAt: () => rider.clearAt(),
    // 吊椅上：签条（可点）+ 底栏键位已说清，不再叠提示带
    hud: () => null,
    interact() {
      if (!ridingNow()) return false
      cyclePose()
      return true
    },
    step(dt, t) {
      clockT = t
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keyPts) d = Math.min(d, Math.hypot(px - x, pz - z))
      const riding = ridingNow()
      group.visible = d < hideM || riding

      if (riding && !rideActive) startRide()
      else if (!riding && rideActive) endRide()

      rider.step(dt, t)
      const c = flyCycleT(t)
      const lift = flyingLift(t)
      const tilt = flyingTilt(t)

      // 塔顶自动抓拍（这趟没手动拍过）
      if (riding && !autoDone && c >= AUTO_SHOT_C && c < AUTO_SHOT_C + 10) {
        autoDone = true
        if (shots === 0) shoot(true)
      }
      if (shotT >= 0) {
        shotT -= dt
        if (!rider.seated) shotT = -1
        else if (shotT <= 0) {
          shotT = -1
          fireShot(t)
        }
      }

      // 第一视角俯瞰：在乘坐相机之后叠俯角与侧倾（ride-camera 每帧重设朝向，不累积）
      const fp = rider.seated && rider.firstPerson && !!cam
      const kk = dt > 0 ? 1 - Math.exp(-dt * CAM_K) : 0
      dip += ((fp ? DIP0 + DIP_LIFT * lift + tune.dip : 0) - dip) * kk
      roll += ((fp ? ROLL_K * Math.min(tilt, MAX_TILT) : 0) - roll) * kk
      yawOut += ((fp && rider.side > 0 ? YAW0 + YAW_LIFT * lift + tune.yaw : 0) - yawOut) * kk
      if (cam && fp) {
        cam.quaternion
          .multiply(qy.setFromAxisAngle(AY, -yawOut))
          .multiply(qx.setFromAxisAngle(AX, -dip))
          .multiply(qz.setFromAxisAngle(AZ, roll))
        cam.updateMatrixWorld()
      }

      // 认景：够高才认，名牌标最靠画面中央的那处
      let tagI = -1
      if (cam && riding) {
        viewInv.copy(cam.matrixWorld).invert()
        const res = spotter.step(dt, lift > SIGHT_LIFT, project)
        tagI = res.show
      } else spotter.step(dt, false, project)
      if (hud && tagI >= 0 && cam && typeof innerWidth !== 'undefined') {
        group.localToWorld(vW.copy(sightAt[tagI]!)).project(cam)
        hud.tag(FLY_SIGHTS[tagI]!.name, ((vW.x + 1) / 2) * innerWidth, ((1 - vW.y) / 2) * innerHeight)
      } else hud?.tag(null, 0, 0)

      const r = ctx.ride?.()
      hud?.sync(
        rider.seated && !!r && r.id === RIDE_ID,
        rider.pose,
        shotT >= 0 ? Math.ceil(shotT) : 0,
        spotter.found,
        spotter.total,
      )

      // 风声随高度、电机嗡声随转速（在座上才响）
      const rpm = flyRpm(c)
      audio.setWind(lift * 0.7 + Math.min(1, tilt / MAX_TILT) * 0.3, riding, Math.min(1, rpm / RPM_TOP))
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      rideActive = false
      shots = 0
      shotT = -1
      autoDone = false
      dip = 0
      roll = 0
      yawOut = 0
      spotter.reset()
      hud?.tag(null, 0, 0)
      audio.setWind(0, false)
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) {
        if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      }
      offKeys()
      offTouch()
      rider.dispose()
      hud?.dispose()
      audio.dispose()
      for (const m of meshes) m.geometry.dispose()
      group.clear()
      if (verify) delete (globalThis as Record<string, unknown>).__mldFlying
    },
  }
}

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {...flow, unseatPath: flyingUnseatPath, camera: {...flow.camera, orbitYaw: flyOrbitYaw}},
  mount,
}
export default mod
