/**
 * 破浪过山车 · 乘客本人（借主城 GLOL 角色）+ 车上镜头 + 自动抓拍票根。
 *
 * - 上车：F 后借出玩家角色（ParkPlayer.lendFigure），沿 seat.ts 上座走线（上客点 → 东台阶 → 站台 → 车沿）走上去，
 *   跨进车厢坐下（主城 sit 片段）。走位段镜头第三人称跟拍，坐稳后缓入第一视角。
 *   主城 figure.glb 面朝 −z，句柄在根上预转了 π：借出时记下根朝向，摆位一律右乘它（否则倒着走、倒着坐）。
 * - 乘坐：角色坐在座位上随车（回环 / 翻滚跟着倒挂）。第一视角 = 车头前沿眼位（越过黑锅炉，前方无遮挡），
 *   朝向 = 车头姿态（回环、翻滚跟车翻）混 1 s 前瞻 × 拖屏相对转角：拖屏 / 鼠标照旧自由看，停手 1.2 s 后缓回正前，R 立即回正；
 *   C 环绕不接管。速度 FOV 按 coaster-timing 速度表加宽。角色始终可见（回头看得到自己）。
 * - 下车：起身沿离座线走到站台沿（镜头跟拍）；platform 事件后状态机交还玩家，这里 reclaimFigure 还回角色。
 * - 抓拍：第 2 圈（不成再第 3 圈）按列车位姿预测玩家那节车厢经过湖中灯塔相机前的最佳时刻，
 *   requestTicket 固定机位出片、open: false 直接进票根册（角落提示），灯塔同刻闪光。
 *
 * 帧由插件 step 驱动（主循环里在乘坐相机 cam.frame 之后），不起动画循环。
 */
import * as THREE from 'three'
import { MLD_PARK_Y } from '../../../contract.ts'
import { requestTicket } from '../../../photo/ticket-api.ts'
import { coasterPierSpots, coasterTrack, type PierSpot } from '../../lands/pacific/coaster-piers.ts'
import { coasterTiming, type CoasterTiming } from '../../lands/pacific/coaster-timing.ts'
import { COASTER_STATION_Y } from '../../lands/pacific/coaster-course.ts'
import type { GlolMove, GlolPlayerHandle } from '../../life/glol-people.ts'
import { COASTER_CYCLE } from '../../life/ride-phase.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { RIDE_ID } from './layout.ts'
import { coasterBoardFoot, getCoasterBound, sampleTrainPose, seatFor, seatList, type BoardFoot } from './seat.ts'
import { COASTER_LAPS_T } from './timeline.ts'

/** 车厢局部系座位：x 取 ±（e 翻号），根节点高 = 坐垫面 0.88 − 主城 sit 片段胯高 0.52（同公交 SEAT_DROP）。 */
const SEAT_X = 0.34
const SEAT_ROOT_Y = 0.36
const SEAT_ROOT_Z = -0.1
/** 旧乘坐相机眼位（车厢局部 COASTER_SEAT.eye + 世界上方 flow.camera.eyeY）——用来认「乘坐相机此刻在第一视角」。 */
const FLOW_EYE: readonly [number, number, number] = [0.34, 1.57, -0.05]
const FLOW_EYE_UP = 0.75
/** 第一视角眼位（机车局部，跟车翻）：车头前沿上方，越过锅炉与烟囱，底边只留犁头。 */
const PROW: readonly [number, number, number] = [0, 1.56, 1.56]
/** 前瞻：行进中望向 LOOK_AHEAD_S 后机车上方 LOOK_AHEAD_Y 处（= gameplay.ts seatRay）；
 *  停站 / 慢爬时那一点在眼位身后，按 1 s 前进距离 2→6 m 渐入，之前用车头朝向。 */
const LOOK_AHEAD_S = 1
/** 拖屏停手多久开始缓回正前（s）与回正快慢（1/s）：回环 / 翻滚里偏着头容易晕，看完字母自己回来。 */
const LOOK_RETURN_IDLE_S = 1.2
const LOOK_RETURN_K = 1.6
const LOOK_AHEAD_Y = 1.75
const LOOK_RUN_FROM_M = 2
const LOOK_RUN_FULL_M = 6
/** 乘坐相机离旧眼位 < 它 = 第一视角（C 环绕臂 ≥ 3 m）。 */
const FIRST_NEAR_M = 0.6
/** 跟拍：身后距离、高度、看向点高度与前瞻、缓动速率。 */
const FOLLOW_BACK = 3.3
const FOLLOW_UP = 2.1
const FOLLOW_AIM_Y = 1.15
const FOLLOW_AIM_AHEAD = 0.9
const FOLLOW_K = 5
/** 换镜头主人（跟拍 ↔ 第一视角 ↔ 交回乘坐相机）的过渡时长（s）。 */
const HANDOFF_S = 0.85
/** 速度 FOV：起加速度、满加速度（km/h）与最大加宽（度）。 */
const FOV_FROM_KMH = 40
const FOV_FULL_KMH = 100
const FOV_MAX = 14
/** 站台面高（root 局部系）。 */
const DECK_Y = COASTER_STATION_Y + 0.15
/** 抓拍：湖中灯塔镜头离水高（root 局部系 dress.ts CAM_Y）、取景高度（m）、可拍距离。 */
const LENS_Y = 2.6
const SHOT_FRAME_M = 4.6
const SHOT_MIN_M = 6
const SHOT_MAX_M = 30
/** 过了最佳时刻多久还没出片就放弃这圈（s）。 */
const SHOT_LATE_S = 0.25
/** 遮挡判定：离人这么近的轨面样点算自己这节车（m）。 */
const SHOT_OWN_M = 4.5
/** 视线离轨面中心线 < 此距（m）算被轨道 / 车身挡。 */
const SHOT_RAIL_M = 0.9
/** 视线水平离立柱 < 此距（m）且低于轨面算被立柱挡。 */
const SHOT_PIER_M = 0.6
/** 镜头和人之间（视线前 85 %）的墩离视线夹角 < 此值（rad，约 9°）：贴着人像立在前景，记软扣分。 */
const SHOT_PIER_SOFT = 0.16
const SHOT_PIER_FORE = 0.85
/** 视线离前后车中心 < 此距（m）算被别的车厢 / 机车挡。 */
const SHOT_CAR_M = 1.1
/** 抓拍在第几圈（0 起）：第 2 圈首选，第 3 圈兜底。 */
const SHOT_LAPS = [1, 2] as const

const EVENT_NAMES: Readonly<Record<string, string>> = {
  splash1: '首降破浪',
  roll: '零重力翻滚',
  splash2: '湖心破浪',
  loopTop: '垂直回环',
  crest: '越顶俯冲',
  home: '高速穿站',
}

export interface CoasterRiderOptions {
  readonly ctx: ModCtx
  /** 插件组（root 局部系 = 列车姿态同一坐标）。 */
  readonly group: THREE.Group
  readonly desk: boolean
  /** 湖中灯塔相机桩（没有就不抓拍）。 */
  readonly lens: { readonly x: number; readonly z: number } | null
  /** 灯塔闪光（抓拍那一刻）。 */
  readonly onFlash?: () => void
  /** ?verify：挂 window.__mldCoasterRider() 读最近一帧的段、走位、镜头位。 */
  readonly verify?: boolean
}

export interface CoasterRider {
  step(dt: number, t: number): void
  /** 此刻是否由本模块接管了镜头（index.ts 其它镜头改写让路）。 */
  readonly camOwned: boolean
  dispose(): void
}

type FigureHost = {
  lendFigure?: () => GlolPlayerHandle | null
  reclaimFigure?: () => void
  camera?: THREE.PerspectiveCamera
  yaw?: number
  pitch?: number
}

const smooth = (x: number) => {
  const k = Math.max(0, Math.min(1, x))
  return k * k * (3 - 2 * k)
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export function createCoasterRider(o: CoasterRiderOptions): CoasterRider {
  const host = o.ctx.player as unknown as FigureHost
  const cam = host.camera ?? null
  const holder = new THREE.Group()
  holder.name = 'coaster-rider'
  holder.visible = false
  o.group.add(holder)

  let fig: GlolPlayerHandle | null = null
  let T: CoasterTiming | null = null
  const timing = () => (T ??= coasterTiming(coasterTrack(o.desk)))
  let piers: PierSpot[] | null = null
  const pierList = () => (piers ??= coasterPierSpots(coasterTrack(o.desk), o.desk))

  const carM = new THREE.Matrix4()
  const locoM = new THREE.Matrix4()
  const aheadM = new THREE.Matrix4()
  const carQ = new THREE.Quaternion()
  const seatRoot = new THREE.Vector3()
  const flowEye = new THREE.Vector3()
  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const v2 = new THREE.Vector3()
  const ax = new THREE.Vector3()
  const ay = new THREE.Vector3()
  const az = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  const qA = new THREE.Quaternion()
  const qB = new THREE.Quaternion()
  const eul = new THREE.Euler(0, 0, 0, 'YXZ')
  const UP = new THREE.Vector3(0, 1, 0)
  const look = new THREE.Matrix4()
  const foot: BoardFoot = { x: 0, y: 0, z: 0, face: 0, speed: 0, k: -1 }
  const move: GlolMove = { facing: 0, input: 0, turn: 0 }
  const edge = new THREE.Vector3()

  // 镜头
  let camOwned = false
  /** 当前镜头主人：none = 乘坐相机原样，follow = 跟拍，first = 跟车第一视角。 */
  let owner: 'none' | 'follow' | 'first' = 'none'
  const dbg: Record<string, unknown> | null = o.verify ? {} : null
  if (dbg) (globalThis as Record<string, unknown>).__mldCoasterRider = () => ({ ...dbg })
  if (dbg)
    (globalThis as Record<string, unknown>).__mldCoasterRiderHit = () => {
      let root: THREE.Object3D = o.group
      while (root.parent) root = root.parent
      if (!cam || !root) return null
      const rc = new THREE.Raycaster()
      rc.setFromCamera(new THREE.Vector2(0, 0), cam)
      return rc.intersectObject(root, true).slice(0, 6).map(h => {
        const chain: string[] = []
        for (let n: THREE.Object3D | null = h.object; n && chain.length < 6; n = n.parent) chain.push(`${n.type}:${n.name}`)
        return { d: +h.distance.toFixed(2), p: [h.point.x, h.point.y - MLD_PARK_Y, h.point.z].map(x => +x.toFixed(2)), inst: h.instanceId, chain }
      })
    }
  const fromP = new THREE.Vector3()
  const fromQ = new THREE.Quaternion()
  let handU = 1
  const folP = new THREE.Vector3()
  const folQ = new THREE.Quaternion()
  let folOk = false
  let relYaw = 0
  let relPitch = 0
  /** 宿主侧累计偏转（不缓回）：按 R 时宿主把它清零，据此识别回正。 */
  let rawYaw = 0
  let rawPitch = 0
  let lookIdle = 0
  let lastPY = NaN
  let lastPP = NaN
  let wasFirst = false
  /** 上一帧的流程段：换段时拖屏相对转角清零（宿主换段会重设 yaw / pitch 基准）。 */
  let lastStage: string | null = null
  let fovBoost = 0

  // 角色走位
  let face = 0
  const lastPos = new THREE.Vector3()
  let lastOk = false
  let walkV = 0
  let seatedOnce = false
  /** 借出时角色根的原朝向（主城 figure.glb 面朝 −z，句柄在根上预转了 π）：摆位一律右乘它，不倒着走 / 倒着坐。 */
  const baseQ = new THREE.Quaternion()

  // 抓拍（班号 = 整数，避免 t − c 的浮点抖动每帧重排）
  let shotCycle = NaN
  let plan: { t: number; lap: number; ev: string; kmh: number; at: THREE.Vector3; score: number }[] = []
  let planI = 0
  let asked = false
  let shotAt = NaN
  let flashed = true

  const borrow = () => {
    if (fig || !host.lendFigure) return
    const h = host.lendFigure()
    if (!h) return
    fig = h
    baseQ.copy(h.root.quaternion)
    holder.add(h.root)
    h.root.position.set(0, 0, 0)
    lastOk = false
    seatedOnce = false
  }
  const release = () => {
    if (!fig) return
    fig.root.removeFromParent()
    fig = null
    host.reclaimFigure?.()
    holder.visible = false
  }

  /** 换镜头主人：记下此刻镜头做过渡起点。 */
  const handTo = (next: typeof owner) => {
    if (next === owner) return
    if (cam) {
      fromP.copy(cam.position)
      fromQ.copy(cam.quaternion)
      handU = 0
    }
    if (next !== 'follow') folOk = false
    owner = next
  }

  /** 把镜头写到 (p, q)：换主人后 HANDOFF_S 内从起点缓过去。 */
  const putCam = (dt: number, p: THREE.Vector3, q: THREE.Quaternion) => {
    if (!cam) return
    if (handU < 1) {
      handU = Math.min(1, handU + dt / HANDOFF_S)
      const k = smooth(handU)
      cam.position.lerpVectors(fromP, p, k)
      cam.quaternion.slerpQuaternions(fromQ, q, k)
    } else {
      cam.position.copy(p)
      cam.quaternion.copy(q)
    }
    cam.updateMatrixWorld()
  }

  /** 交回乘坐相机：只在过渡没走完时从起点缓过去（乘坐相机这帧的结果当终点）。 */
  const blendBack = (dt: number) => {
    if (!cam || handU >= 1) return
    v2.copy(cam.position)
    qB.copy(cam.quaternion)
    putCam(dt, v2, qB)
  }

  const follow = (dt: number, fx: number, fy: number, fz: number, yaw: number) => {
    if (!cam) return
    const sx = Math.sin(yaw)
    const sz = Math.cos(yaw)
    v0.set(fx - sx * FOLLOW_BACK, fy + FOLLOW_UP, fz - sz * FOLLOW_BACK)
    v0.y = Math.max(v0.y, groundHeight(v0.x, v0.z) + 0.6) + MLD_PARK_Y
    v1.set(fx + sx * FOLLOW_AIM_AHEAD, fy + FOLLOW_AIM_Y + MLD_PARK_Y, fz + sz * FOLLOW_AIM_AHEAD)
    qA.setFromRotationMatrix(look.lookAt(v0, v1, UP))
    if (!folOk) {
      folP.copy(v0)
      folQ.copy(qA)
      folOk = true
    } else {
      const k = 1 - Math.exp(-dt * FOLLOW_K)
      folP.lerp(v0, k)
      folQ.slerp(qA, k)
    }
    putCam(dt, folP, folQ)
  }

  /** 跟车第一视角：车头前沿眼位；朝向 = 车头姿态混前瞻（同 seatRay）× 拖屏相对转角。没有机车姿态返回 false。 */
  const firstPerson = (dt: number, t: number): boolean => {
    if (!cam || !sampleTrainPose(t, 0, locoM)) return false
    v0.set(PROW[0], PROW[1], PROW[2]).applyMatrix4(locoM)
    ay.setFromMatrixColumn(locoM, 1).normalize()
    az.setFromMatrixColumn(locoM, 2).normalize()
    if (sampleTrainPose(t + LOOK_AHEAD_S, 0, aheadM)) {
      v2.setFromMatrixPosition(aheadM).sub(v1.setFromMatrixPosition(locoM))
      const w = smooth((v2.dot(az) - LOOK_RUN_FROM_M) / (LOOK_RUN_FULL_M - LOOK_RUN_FROM_M))
      if (w > 0) {
        v1.set(0, LOOK_AHEAD_Y, 0).applyMatrix4(aheadM).sub(v0).normalize()
        az.lerp(v1, w).normalize()
      }
    }
    v0.y += MLD_PARK_Y
    // 相机看 −z：z 轴 = −视线
    v1.copy(az).negate()
    ay.addScaledVector(v1, -ay.dot(v1)).normalize()
    ax.crossVectors(ay, v1)
    basis.makeBasis(ax, ay, v1)
    qA.setFromRotationMatrix(basis)
    eul.set(relPitch, relYaw, 0, 'YXZ')
    qB.setFromEuler(eul)
    qA.multiply(qB)
    putCam(dt, v0, qA)
    return true
  }

  const placeSeated = (dt: number) => {
    if (!fig) return
    fig.root.position.copy(seatRoot)
    fig.root.quaternion.copy(carQ).multiply(baseQ)
    fig.sit(seatedOnce ? dt : 0)
    seatedOnce = true
  }

  /** 走路摆位：位移估步速（缓动），朝向缓转到 want。 */
  const placeWalk = (dt: number, x: number, y: number, z: number, want: number, speedHint?: number) => {
    if (!fig) return
    v0.set(x, y, z)
    const d = lastOk && dt > 1e-4 ? Math.hypot(v0.x - lastPos.x, v0.z - lastPos.z) / dt : 0
    walkV += ((speedHint ?? d) - walkV) * Math.min(1, dt * 8)
    face += wrap(want - face) * Math.min(1, dt * 10)
    lastPos.copy(v0)
    lastOk = true
    fig.root.position.copy(v0)
    fig.root.quaternion.setFromAxisAngle(UP, face).multiply(baseQ)
    move.facing = face
    move.input = walkV > 0.15 ? 1 : 0
    move.turn = 0
    fig.step(dt, walkV, walkV > 3.2, move)
    seatedOnce = false
  }

  /** 这一班的抓拍计划：每个候选圈里玩家那节车厢离灯塔最合适的时刻。 */
  const planShots = (cycleStart: number, car: number, e: number, parts: number) => {
    plan = []
    planI = 0
    asked = false
    shotAt = NaN
    flashed = true
    const lens = o.lens
    if (!lens) return
    const m = new THREE.Matrix4()
    const mo = new THREE.Matrix4()
    const p = new THREE.Vector3()
    const f = new THREE.Vector3()
    const rx = new THREE.Vector3()
    const q = new THREE.Vector3()
    const eye = new THREE.Vector3(lens.x, LENS_Y, lens.z)
    const tm = timing()
    // 整圈轨面样点（车头跑第 2 圈，0.05 s 一点 ≈ 最快 1.3 m）：判轨道 / 立柱挡在镜头和人之间
    const trk: THREE.Vector3[] = []
    const L1 = COASTER_LAPS_T[1]
    const L0 = COASTER_LAPS_T[0]
    if (L0 && L1) for (let c = L0.home; c < L1.home; c += 0.05) if (sampleTrainPose(cycleStart + c, 0, mo)) trk.push(new THREE.Vector3().setFromMatrixPosition(mo))
    /** 视线 eye → 人 被挡的程度（0 不挡；轨道 / 前后车 / 立柱穿过各记 1，前景墩贴着人像记 0.2–0.4）。 */
    const blocked = (tc: number): number => {
      let n = 0
      const sx = p.x - eye.x
      const sy = p.y - eye.y
      const sz = p.z - eye.z
      const L2 = sx * sx + sy * sy + sz * sz
      const H2 = sx * sx + sz * sz
      for (const r of trk) {
        if (r.distanceTo(p) < SHOT_OWN_M) continue
        const k = Math.max(0, Math.min(1, ((r.x - eye.x) * sx + (r.y - eye.y) * sy + (r.z - eye.z) * sz) / L2))
        if (Math.hypot(eye.x + sx * k - r.x, eye.y + sy * k - r.y, eye.z + sz * k - r.z) < SHOT_RAIL_M) {
          n++
          break
        }
      }
      // 立柱（真墩位 coasterPierSpots）：视线在那一处落在墩身高度内；穿过墩身记 1，贴着人像立在前景记 0.2（最多 0.4）
      let soft = 0
      for (const pr of pierList()) {
        const k = ((pr.x - eye.x) * sx + (pr.z - eye.z) * sz) / Math.max(1e-6, H2)
        if (k <= 0 || k >= 1) continue
        const y = eye.y + sy * k
        if (y < pr.g || y > pr.top) continue
        const lat = Math.hypot(eye.x + sx * k - pr.x, eye.z + sz * k - pr.z)
        if (lat < SHOT_PIER_M) {
          n++
          soft = 0
          break
        }
        if (k < SHOT_PIER_FORE && lat < Math.sqrt(H2) * k * SHOT_PIER_SOFT) soft = Math.min(0.4, soft + 0.2)
      }
      n += soft
      for (let j = 0; j < parts; j++) {
        if (j === 1 + car || !sampleTrainPose(tc, j, mo)) continue
        q.setFromMatrixPosition(mo)
        const k = Math.max(0, Math.min(1, ((q.x - eye.x) * sx + (q.y - eye.y) * sy + (q.z - eye.z) * sz) / L2))
        if (Math.hypot(eye.x + sx * k - q.x, eye.y + sy * k - q.y, eye.z + sz * k - q.z) < SHOT_CAR_M) {
          n++
          break
        }
      }
      return n
    }
    for (const lap of SHOT_LAPS) {
      const L = COASTER_LAPS_T[lap]
      if (!L) continue
      let best = -Infinity
      let bt = NaN
      for (let c = L.crest; c <= L.home; c += 0.05) {
        if (!sampleTrainPose(cycleStart + c, 1 + car, m)) return
        p.set(e * SEAT_X, SEAT_ROOT_Y + 0.85, SEAT_ROOT_Z).applyMatrix4(m)
        const dx = eye.x - p.x
        const dy = eye.y - p.y
        const dz = eye.z - p.z
        const dist = Math.hypot(dx, dy, dz)
        if (dist < SHOT_MIN_M || dist > SHOT_MAX_M) continue
        f.setFromMatrixColumn(m, 2).normalize()
        rx.setFromMatrixColumn(m, 0).normalize()
        const up = m.elements[5]
        // 正脸 / 3⁄4 侧（看得到脸）> 侧面；人在靠镜头这一侧；平视或略俯拍（仰拍只见车底）；10 m 上下；不挡
        const facing = (f.x * dx + f.y * dy + f.z * dz) / dist
        const side = (e * (rx.x * dx + rx.y * dy + rx.z * dz)) / dist
        const el = Math.asin(Math.max(-1, Math.min(1, dy / dist)))
        let sc = 1.0 * Math.max(-0.2, facing) + 0.6 * Math.max(0, side) + 0.5 * (1 - Math.abs(dist - 10) / 10) - 2.5 * Math.max(0, -el - 0.08) + (up > 0.6 ? 0.2 : -1)
        if (sc <= best - 0.01) continue
        sc -= 3 * blocked(cycleStart + c)
        if (sc > best) {
          best = sc
          bt = c
        }
      }
      if (!Number.isFinite(bt)) continue
      sampleTrainPose(cycleStart + bt, 1 + car, m)
      const at = new THREE.Vector3(e * SEAT_X, SEAT_ROOT_Y + 0.8, SEAT_ROOT_Z).applyMatrix4(m)
      let ev = 'crest'
      let gap = Infinity
      for (const [k, v] of Object.entries(L)) {
        const g = Math.abs(v - bt)
        if (g < gap) {
          gap = g
          ev = k
        }
      }
      plan.push({ t: cycleStart + bt, lap, ev, kmh: Math.round(tm.speed(bt) * 3.6), at, score: best })
    }
    // 两圈择优：分高的排前（一班一张）；那张没拍上（票根忙）时，另一张若还在后头就补拍
    plan.sort((a, b) => b.score - a.score || a.t - b.t)
    if (dbg) dbg.plan = plan.map(s => ({ lap: s.lap + 1, c: +(s.t - cycleStart).toFixed(2), ev: s.ev, score: +s.score.toFixed(2) }))
  }

  const shoot = (t: number, dt: number) => {
    const lens = o.lens
    if (!lens || planI >= plan.length || asked) return
    const s = plan[planI]
    const lead = s.t - t
    if (lead < -SHOT_LATE_S) {
      planI++
      return
    }
    // 按模拟时钟临门请求（delayMs 0 = 下一帧出片）：墙钟预约在慢帧下会比列车早到，焦平面上只剩机车
    if (lead > Math.max(dt, 1 / 60) * 1.2) return
    const dist = Math.hypot(lens.x - s.at.x, LENS_Y - s.at.y, lens.z - s.at.z)
    const fovDeg = Math.max(15, Math.min(60, THREE.MathUtils.radToDeg(2 * Math.atan(SHOT_FRAME_M / 2 / dist))))
    const ok = requestTicket({
      source: 'coaster',
      title: '破浪过山车',
      line: `第 ${s.lap + 1} 圈 · ${EVENT_NAMES[s.ev] ?? '高速飞驰'} · ${s.kmh} km/h`,
      stamp: '灯塔抓拍',
      tag: { lap: s.lap + 1, kmh: s.kmh },
      open: false,
      delayMs: 0,
      frame: {
        eye: [lens.x, LENS_Y + MLD_PARK_Y, lens.z],
        at: [s.at.x, s.at.y + MLD_PARK_Y, s.at.z],
        fovDeg,
      },
    })
    if (ok) {
      asked = true
      shotAt = s.t
      flashed = false
    } else planI++
  }

  return {
    get camOwned() {
      return camOwned
    },
    step(dt, t) {
      camOwned = false
      const r = o.ctx.ride?.()
      const st = r && r.id === RIDE_ID ? r.stage : null
      const on = st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating'
      const b = getCoasterBound()
      if (!on || !r || !b) {
        release()
        if (owner !== 'none') handTo('none')
        blendBack(dt)
        wasFirst = false
        fovBoost = 0
        return
      }
      borrow()
      const ref = seatFor(seatList(b.cars), r.slot)
      sampleTrainPose(t, 1 + ref.car, carM)
      carM.decompose(v2, carQ, v1)
      seatRoot.set(ref.e * SEAT_X, SEAT_ROOT_Y, SEAT_ROOT_Z).applyMatrix4(carM)
      flowEye.set(ref.e * FLOW_EYE[0], FLOW_EYE[1], FLOW_EYE[2]).applyMatrix4(carM)
      flowEye.y += FLOW_EYE_UP + MLD_PARK_Y

      // 抓拍：上车（seating / ride）时排这一班的计划
      const c = ((t % COASTER_CYCLE) + COASTER_CYCLE) % COASTER_CYCLE
      const cycleNo = Math.round((t - c) / COASTER_CYCLE)
      if ((st === 'seating' || st === 'ride') && cycleNo !== shotCycle) {
        shotCycle = cycleNo
        planShots(cycleNo * COASTER_CYCLE, ref.car, ref.e, 1 + b.cars)
      }
      if (st === 'ride') shoot(t, dt)
      if (!flashed && t >= shotAt) {
        flashed = true
        o.onFlash?.()
      }

      // 角色 + 镜头
      // 上座走位可能跨进 ride 段（关闸前最后一刻上车：发车后末段追上活座位）
      const walking = (st === 'seating' || st === 'ride') && coasterBoardFoot(t, foot)
      // seating 段走位走完、等发车：宿主乘坐相机还在走它自己的上座插值（会退进站台外树丛），直接进第一视角
      const first = cam !== null && (st === 'seating' || cam.position.distanceTo(flowEye) < FIRST_NEAR_M)
      if (st !== lastStage) {
        wasFirst = false
        lastStage = st
      }
      if (walking) {
        if (foot.k < 0) placeWalk(dt, foot.x, foot.y, foot.z, foot.face, foot.speed)
        else if (fig) {
          // 跨进车厢：站台沿 → 座位，跨一步（抬 0.3 m），后半程转到车头方向坐下
          edge.set(foot.x, foot.y, foot.z)
          const k = smooth(foot.k)
          fig.root.position.lerpVectors(edge, seatRoot, k)
          fig.root.position.y += 0.3 * Math.sin(Math.PI * foot.k)
          qA.setFromAxisAngle(UP, Math.atan2(seatRoot.x - edge.x, seatRoot.z - edge.z))
          fig.root.quaternion.slerpQuaternions(qA, carQ, smooth((foot.k - 0.35) / 0.55)).multiply(baseQ)
          if (foot.k > 0.55) {
            fig.sit(seatedOnce ? dt : 0)
            seatedOnce = true
          } else {
            move.facing = Math.atan2(seatRoot.x - edge.x, seatRoot.z - edge.z)
            move.input = 1
            fig.step(dt, 1.1, false, move)
          }
          lastOk = false
        }
        if (fig) {
          handTo('follow')
          const p = fig.root.position
          // 跨进车厢那步镜头仍沿站台走向（face 停在最后的走向）：转到垂直轨道会退出站台、钻进外侧树丛
          follow(dt, p.x, Math.max(p.y, foot.y), p.z, face)
          camOwned = true
        }
        holder.visible = true
      } else if (st === 'unseating') {
        // 起身 → 沿离座线走（位置 = 状态机摆的玩家位置），离座位越远越贴站台面
        const px = o.ctx.player.x
        const pz = o.ctx.player.z
        const d = Math.hypot(px - seatRoot.x, pz - seatRoot.z)
        const y = THREE.MathUtils.lerp(seatRoot.y, DECK_Y, smooth(d / 0.9))
        const want = lastOk && Math.hypot(px - lastPos.x, pz - lastPos.z) > 1e-3 ? Math.atan2(px - lastPos.x, pz - lastPos.z) : face
        placeWalk(dt, px, y, pz, want)
        if (fig && cam) {
          handTo('follow')
          follow(dt, px, y, pz, face)
          camOwned = true
        } else {
          if (owner !== 'none') handTo('none')
          blendBack(dt)
        }
        holder.visible = true
      } else {
        placeSeated(dt)
        lastOk = false
        face = Math.atan2(v2.set(0, 0, 1).applyQuaternion(carQ).x, v2.z)
        if (first) {
          const py = host.yaw ?? 0
          const pp = host.pitch ?? 0
          if (wasFirst && Number.isFinite(lastPY)) {
            const dy = wrap(py - lastPY)
            const dp = pp - lastPP
            const moved = dy !== 0 || dp !== 0
            if (moved && Math.abs(wrap(rawYaw + dy)) < 1e-4 && Math.abs(rawPitch + dp) < 1e-4) {
              // R 回正：宿主把偏转清零，这边一起归零（不按缓回后的余量反弹）
              relYaw = 0
              relPitch = 0
              rawYaw = 0
              rawPitch = 0
            } else {
              rawYaw = wrap(rawYaw + dy)
              rawPitch += dp
              relYaw = wrap(relYaw + dy)
              relPitch = Math.max(-1.25, Math.min(1.25, relPitch + dp))
            }
            lookIdle = moved ? 0 : lookIdle + dt
            if (lookIdle >= LOOK_RETURN_IDLE_S) {
              const k = Math.exp(-dt * LOOK_RETURN_K)
              relYaw *= k
              relPitch *= k
            }
          } else {
            relYaw = 0
            relPitch = 0
            rawYaw = 0
            rawPitch = 0
            lookIdle = 0
          }
          lastPY = py
          lastPP = pp
          handTo('first')
          camOwned = firstPerson(dt, t)
        } else {
          if (owner !== 'none') handTo('none')
          blendBack(dt)
        }
        wasFirst = first
        holder.visible = true
      }
      if (!fig) holder.visible = false
      if (dbg) {
        dbg.st = st
        dbg.walking = walking
        dbg.k = walking ? foot.k : NaN
        dbg.owner = owner
        dbg.face = face
        const fp = fig?.root.position
        dbg.fig = fp ? [fp.x, fp.y, fp.z] : null
        dbg.cam = cam ? [cam.position.x, cam.position.y - MLD_PARK_Y, cam.position.z] : null
      }

      // 速度 FOV（乘坐段；乘坐相机每帧重设基准 FOV，这里只叠加宽量）
      if (cam) {
        const kmh = st === 'ride' ? timing().speed(c) * 3.6 : 0
        const want = smooth((kmh - FOV_FROM_KMH) / (FOV_FULL_KMH - FOV_FROM_KMH)) * FOV_MAX
        fovBoost += (want - fovBoost) * Math.min(1, dt * 4)
        if (fovBoost > 0.05) {
          cam.fov += fovBoost
          cam.updateProjectionMatrix()
        }
      }
    },
    dispose() {
      release()
      holder.removeFromParent()
      if (dbg) {
        delete (globalThis as Record<string, unknown>).__mldCoasterRider
        delete (globalThis as Record<string, unknown>).__mldCoasterRiderHit
      }
    },
  }
}
