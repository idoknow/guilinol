/**
 * 轰天雷 · 座上本人（V4 12-10）：借出玩家 GLOL 角色（ParkPlayer.lendFigure，同旋转木马 / 海盗船 rider.ts）坐进护肩座，
 * 随座架升到塔顶、掉下来。四个姿势（扶杠 / 举手 / 张臂 / 捂眼），F / 点签轮换。
 *
 * - 上座：flow 上座走位里人走到座位前（玩家位置 = 状态机摆的位姿），离座位 0.9 m 内一跳坐进去（主城 sit 片段）；
 *   坐稳后骨盆对到座面、两手 IK 握护杠或摆姿势，腿就是 sit 片段的自然垂腿。下座反过来。
 * - 失重 / 压座：按 timing.htlFeel 的过载 g 给腿和手加一点：坠落时小腿往前飘、手往上飘，刹车和「轰」那下腿甩下去、头往下一点。
 * - 第一视角（flow 默认，眼位在头里）：缩没头骨（不挡镜头），身子照画——低头看得到自己的腿悬在半空，举手时手在画面上角。
 *   镜头自身的失重上浮 / 刹车下沉在 index.ts 叠（这里只管人）。
 * - 抓拍机位（shotFrame）：座架上「随座」机位——人正前方 2.3 m、偏外、高 1.3 m 往下回拍脸，背景是脚下的园子。
 *
 * 不起动画循环：插件 step 里推（乘坐相机 cam.frame 之后）。座位几何 = seat.ts / tower.ts 同值。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, MLD_SITES } from '../../../contract.ts'
import type { TicketFrame } from '../../../photo/ticket-api.ts'
import { reachArm } from '../../extras/treasure/arm-ik.ts'
import { HTL_YAW } from '../../lands/west/spec.ts'
import type { GlolMove, GlolPlayerHandle } from '../../life/glol-people.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import type { ModCtx } from '../../mods/host.ts'
import type { ArmChain } from '../../player.ts'
import { groundHeight } from '../../terrain.ts'
import { HTL_DECK, HTL_XS, HTL_ZS, htlSeatFor, htlSeatList, htlSeatLocal, type HtlSeatRef } from './seat.ts'
import { htlFeel, htlLiftAt } from './timing.ts'

const RIDE_ID = 'west.htl'

export type HtlPose = 'hold' | 'raise' | 'spread' | 'cover'

/** 姿势顺序（F / 触屏键轮换）与签条字样。 */
export const HTL_POSES: readonly { readonly id: HtlPose; readonly label: string }[] = [
  { id: 'hold', label: '扶杠' },
  { id: 'raise', label: '举手' },
  { id: 'spread', label: '张臂' },
  { id: 'cover', label: '捂眼' },
]

/** seat.ts 同值：座面中心高、离塔心。 */
const SEAT_Y = HTL_DECK + 0.47
const SEAT_D = 1.95 + 0.42
/** 座面顶（harnessSeat 座板厚 0.12）。 */
const CUSHION = 0.06
/** 骨盆离座面顶、离座心往后（桌面靠背前沿 −0.2；手机长椅靠背块前沿 +0.13）。 */
const PELVIS_UP = 0.07
const PELVIS_BACK = { desk: -0.06, mobile: 0.24 } as const
/** 主城 sit 片段胯高（同公交 / 木马 SIT_DROP）。 */
const SIT_DROP = 0.52
/** 护杠（座心起算）：桌面腰腹横杠 y 0.31 / z 0.14（tower.ts htlHarness）；手机长椅护杠 y 0.62 / z 0.26。 */
const BAR = { desk: { u: 0.3, f: 0.18 }, mobile: { u: 0.62, f: 0.1 } } as const
/** 离座位这么近（水平 m）开始坐进 / 起身。 */
const MOUNT_M = 0.9
/** 乘坐相机离座位眼位 < 它 = 第一视角。 */
const FIRST_NEAR_M = 0.6
/** 姿势过渡速率（1/s）。 */
const BLEND_K = 9
/** 抓拍：随座机位离脸（前 / 外 / 上，m）与取景半高。 */
const SHOT_F = 2.3
const SHOT_OUT = 0.8
const SHOT_UP = 1.3
const SHOT_HALF_H = 0.95

export interface HtlRiderOptions {
  readonly ctx: ModCtx
  readonly group: THREE.Object3D
  readonly mobile: boolean
}

export interface HtlRider {
  /** 角色已借出、正坐在座上（上 / 下座过渡外）。 */
  readonly seated: boolean
  readonly pose: HtlPose
  setPose(p: HtlPose): void
  /** 之后 s 秒内第一视角也显示头（抓拍）。 */
  holdVisible(s: number): void
  /** 此刻镜头在本座眼位（第一视角）。 */
  readonly first: boolean
  step(dt: number, t: number): void
  /** 让镜焦点（同 player.pose() 口径：园区局部 x / z、绝对 y 的「脚点」，胸口 = y + 0.9）；没坐着 = null。 */
  clearAt(): { readonly x: number; readonly y: number; readonly z: number } | null
  /** t 时刻本座的随座抓拍机位（世界系，给 requestTicket.frame）。 */
  shotFrame(t: number): TicketFrame | null
  dispose(): void
}

type FigureHost = {
  lendFigure?: () => GlolPlayerHandle | null
  reclaimFigure?: () => void
  camera?: THREE.PerspectiveCamera
  pose?: () => { readonly y: number }
}

const UP = new THREE.Vector3(0, 1, 0)
const smooth = (x: number) => {
  const k = Math.max(0, Math.min(1, x))
  return k * k * (3 - 2 * k)
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

const _pq = new THREE.Quaternion()
const _wq = new THREE.Quaternion()
/** 世界系转一根骨（同 arm-ik turnWorld）。 */
function turnWorld(o: THREE.Object3D, q: THREE.Quaternion): void {
  if (o.parent) o.parent.getWorldQuaternion(_pq)
  else _pq.identity()
  _wq.copy(_pq).invert().multiply(q).multiply(_pq)
  o.quaternion.premultiply(_wq)
  o.updateMatrixWorld(true)
}

interface Bones {
  readonly pelvis: THREE.Object3D
  readonly head: THREE.Object3D | null
  readonly arms: readonly [ArmChain, ArmChain]
  readonly thighs: readonly [THREE.Object3D, THREE.Object3D]
  readonly calves: readonly [THREE.Object3D, THREE.Object3D]
  readonly all: readonly THREE.Object3D[]
}

function bonesOf(root: THREE.Object3D): Bones | null {
  const get = (n: string) => root.getObjectByName(n) ?? null
  const pelvis = get('pelvis')
  const arm = (s: 'r' | 'l'): ArmChain | null => {
    const upper = get(`upperarm_${s}`)
    const lower = get(`lowerarm_${s}`)
    const hand = get(`hand_${s}`)
    return upper && lower && hand ? { upper, lower, hand, tip: get(`middle_01_${s}`) ?? get(`index_01_${s}`), reach: 0 } : null
  }
  const ar = arm('r')
  const al = arm('l')
  const tr = get('thigh_r')
  const tl = get('thigh_l')
  const cr = get('calf_r')
  const cl = get('calf_l')
  if (!pelvis || !ar || !al || !tr || !tl || !cr || !cl) return null
  const head = get('head')
  const all: THREE.Object3D[] = [pelvis, tr, tl, cr, cl]
  if (head) all.push(head)
  for (const c of [ar, al]) all.push(c.upper, c.lower!, c.hand!)
  return { pelvis, head, arms: [ar, al], thighs: [tr, tl], calves: [cr, cl], all }
}

/** 一只手的姿势目标（骑手系：f 前 / s 右手外侧 + / u 上，相对同侧肩）与肘弯向。 */
interface HandAim {
  readonly f: number
  readonly s: number
  readonly u: number
  readonly pf: number
  readonly ps: number
  readonly pu: number
}

export function createHtlRider(o: HtlRiderOptions): HtlRider {
  const host = o.ctx.player as unknown as FigureHost
  const cam = host.camera ?? null
  const site = MLD_SITES.hongtianlei
  const gy = groundHeight(site.x, site.z)
  const travel = 30 * rideHeightK('hongtianlei') - 9
  const cy = Math.cos(HTL_YAW)
  const sy = Math.sin(HTL_YAW)
  const desk = !o.mobile
  const list = htlSeatList()
  const bar = desk ? BAR.desk : BAR.mobile
  const back = desk ? PELVIS_BACK.desk : PELVIS_BACK.mobile

  const holder = new THREE.Group()
  holder.name = 'west.htl-rider'
  holder.visible = false
  o.group.add(holder)

  let fig: GlolPlayerHandle | null = null
  let turn = Math.PI
  let bones: Bones | null = null
  const rest = { p: [] as THREE.Vector3[], q: [] as THREE.Quaternion[], n: 0 }
  let pose: HtlPose = 'hold'
  let seated = false
  let seatedOnce = false
  let blendFresh = true
  let holdS = 0
  let face = 0
  let walkV = 0
  let lastOk = false
  let first = false
  let headSmall = false
  /** 失重飘 / 压座（平滑后，−1 … 1）。 */
  let float = 0
  const lastPos = new THREE.Vector3()
  const move: GlolMove = { facing: 0, input: 0, turn: 0 }

  const F = new THREE.Vector3()
  const S = new THREE.Vector3()
  const cushion = new THREE.Vector3()
  const seatEye = new THREE.Vector3()
  const seatRoot = new THREE.Vector3()
  const walkPos = new THREE.Vector3()
  const qSeat = new THREE.Quaternion()
  const qWalk = new THREE.Quaternion()
  const focus = { x: 0, y: 0, z: 0 }
  let focusOk = false

  const handCur = [new THREE.Vector3(), new THREE.Vector3()] as const
  const poleCur = [new THREE.Vector3(), new THREE.Vector3()] as const
  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const v2 = new THREE.Vector3()
  const sh = new THREE.Vector3()
  const tgt = new THREE.Vector3()
  const pole = new THREE.Vector3()
  const out = new THREE.Vector3()
  const qA = new THREE.Quaternion()

  /** 塔局部（座架未升起）→ 园区局部，叠座架升降。 */
  const toPark = (lx: number, ly: number, lz: number, lift: number, outV: THREE.Vector3) =>
    outV.set(site.x + lx * cy + lz * sy, gy + ly + lift * travel, site.z - lx * sy + lz * cy)

  /** t 时刻 ref 座的骑手系：F 前、S 右、cushion 座面顶心、seatEye 座位眼位（seat.ts 同式）。 */
  const frameAt = (ref: HtlSeatRef, t: number, oF: THREE.Vector3, oS: THREE.Vector3, oC: THREE.Vector3, oEye: THREE.Vector3 | null) => {
    const lift = htlLiftAt(t)
    let ox: number
    let oz: number
    let fx: number
    let fz: number
    if (ref.side === 0) {
      ox = HTL_XS[ref.i]
      oz = SEAT_D
      fx = 0
      fz = 1
    } else {
      ox = ref.side * SEAT_D
      oz = -ref.side * HTL_ZS[ref.i]
      fx = ref.side
      fz = 0
    }
    oF.set(fx * cy + fz * sy, 0, -fx * sy + fz * cy)
    oS.crossVectors(oF, UP)
    toPark(ox, SEAT_Y + CUSHION, oz, lift, oC)
    if (oEye) {
      const e = htlSeatLocal(ref, desk).eye
      toPark(e[0], e[1], e[2], lift, oEye)
    }
  }
  const fromRider = (base: THREE.Vector3, f: number, s: number, u: number, outV: THREE.Vector3) =>
    outV.copy(base).addScaledVector(F, f).addScaledVector(S, s).addScaledVector(UP, u)

  const setHead = (small: boolean) => {
    if (!bones?.head || small === headSmall) return
    headSmall = small
    bones.head.scale.setScalar(small ? 1e-3 : 1)
  }

  const borrow = () => {
    if (fig || !host.lendFigure) return
    const h = host.lendFigure()
    if (!h) return
    fig = h
    holder.add(h.root)
    h.root.position.set(0, 0, 0)
    h.root.quaternion.identity()
    h.root.updateMatrixWorld(true)
    // 主城 figure.glb 面朝 −z（加载时外层转过 π，覆写朝向要补回）：按脚尖（ball 在 foot 前）判
    const ball = h.root.getObjectByName('ball_l')
    const foot = h.root.getObjectByName('foot_l')
    turn = ball && foot ? (holder.worldToLocal(ball.getWorldPosition(v0)).z < holder.worldToLocal(foot.getWorldPosition(v1)).z ? Math.PI : 0) : Math.PI
    bones = bonesOf(h.root)
    headSmall = false
    rest.n = 0
    seatedOnce = false
    lastOk = false
    blendFresh = true
    float = 0
  }
  const release = () => {
    if (!fig) return
    restoreBones()
    setHead(false)
    fig.root.removeFromParent()
    fig = null
    bones = null
    host.reclaimFigure?.()
    holder.visible = false
    seated = false
    focusOk = false
    first = false
  }
  const restoreBones = () => {
    if (!bones) return
    for (let i = 0; i < rest.n; i++) {
      bones.all[i]!.position.copy(rest.p[i]!)
      bones.all[i]!.quaternion.copy(rest.q[i]!)
    }
    rest.n = 0
  }
  const saveBones = () => {
    if (!bones) return
    const a = bones.all
    for (let i = 0; i < a.length; i++) {
      ;(rest.p[i] ??= new THREE.Vector3()).copy(a[i]!.position)
      ;(rest.q[i] ??= new THREE.Quaternion()).copy(a[i]!.quaternion)
    }
    rest.n = a.length
  }

  /** 姿势目标（side 0 = 右手，1 = 左手）；fl = 失重飘量（> 0 手往上飘）。 */
  const aimOf = (p: HtlPose, side: 0 | 1, t: number, fl: number): HandAim => {
    const e = side === 0 ? 1 : -1
    const up = Math.max(0, fl)
    switch (p) {
      case 'raise':
        return { f: 0.1, s: e * (0.12 + 0.05 * up), u: 0.6, pf: -0.2, ps: e * 0.5, pu: 0.05 }
      case 'spread':
        return { f: 0.02, s: e * 0.6, u: 0.1 + 0.14 * up + 0.03 * Math.sin(t * 2.2 + side), pf: -0.3, ps: e * 0.3, pu: 0.3 }
      case 'cover':
        return { f: 0.2, s: -e * 0.13, u: 0.24, pf: 0.05, ps: e * 0.4, pu: -0.35 }
    }
    return { f: NaN, s: e, u: 0, pf: -0.1, ps: e * 0.45, pu: -0.35 }
  }

  /** 坐稳后的骨架：骨盆对座面、手按姿势、腿按过载飘 / 甩；w = 0..1 坐进去的权重。 */
  const poseSeated = (t: number, dt: number, w: number) => {
    if (!fig || !bones) return
    const b = bones
    fig.root.updateMatrixWorld(true)
    b.pelvis.getWorldPosition(v0)
    holder.worldToLocal(v0)
    fromRider(cushion, back, 0, PELVIS_UP, v1)
    v2.subVectors(v1, v0).multiplyScalar(w)
    fig.root.position.add(v2)
    fig.root.updateMatrixWorld(true)
    if (w <= 0) return
    // 腿：失重小腿往前飘（膝往上抬一点），压座甩下去；转轴 = 骑手右向（+ = 往上抬）
    const fl = float * w
    if (Math.abs(fl) > 1e-3) {
      for (let k = 0; k < 2; k++) {
        qA.setFromAxisAngle(S, 0.22 * fl)
        turnWorld(b.thighs[k]!, qA)
        qA.setFromAxisAngle(S, 0.55 * fl)
        turnWorld(b.calves[k]!, qA)
      }
    }
    // 手：骑手系目标平滑过渡（换姿势不跳），记成相对座面的骑手系分量（座架在动，世界系平滑会拖尾）
    for (let k = 0; k < 2; k++) {
      const arm = b.arms[k]!
      const side = k as 0 | 1
      const a = aimOf(pose, side, t, fl)
      arm.upper.getWorldPosition(sh)
      holder.worldToLocal(sh)
      if (Number.isNaN(a.f)) fromRider(cushion, back + bar.f + 0.02, a.s * 0.17, bar.u + 0.03, tgt)
      else fromRider(sh, a.f, a.s, a.u, tgt)
      fromRider(sh, a.pf, a.ps, a.pu, pole)
      v0.subVectors(tgt, cushion)
      v1.set(v0.dot(F), v0.dot(S), v0.y)
      v0.subVectors(pole, cushion)
      v2.set(v0.dot(F), v0.dot(S), v0.y)
      if (blendFresh) {
        handCur[side].copy(v1)
        poleCur[side].copy(v2)
      } else {
        const kk = 1 - Math.exp(-dt * BLEND_K)
        handCur[side].lerp(v1, kk)
        poleCur[side].lerp(v2, kk)
      }
      fromRider(cushion, handCur[side].x, handCur[side].y, handCur[side].z, tgt)
      fromRider(cushion, poleCur[side].x, poleCur[side].y, poleCur[side].z, pole)
      holder.localToWorld(tgt)
      holder.localToWorld(pole)
      if (w < 1) {
        arm.hand!.getWorldPosition(v0)
        tgt.lerpVectors(v0, tgt, w)
      }
      reachArm(arm, tgt, pole, out)
    }
    blendFresh = false
    // 压座（刹车 / 轰）：头往下点一下
    if (fl < -0.05 && b.head) {
      qA.setFromAxisAngle(S, 0.35 * fl)
      turnWorld(b.head, qA)
    }
  }

  const placeWalk = (dt: number, x: number, y: number, z: number, want: number) => {
    if (!fig) return
    v0.set(x, y, z)
    const d = lastOk && dt > 1e-4 ? Math.hypot(v0.x - lastPos.x, v0.z - lastPos.z) / dt : 0
    walkV += (Math.min(d, 3) - walkV) * Math.min(1, dt * 8)
    face += wrap(want - face) * Math.min(1, dt * 10)
    lastPos.copy(v0)
    lastOk = true
    walkPos.copy(v0)
    qWalk.setFromAxisAngle(UP, face + turn)
    fig.root.position.copy(v0)
    fig.root.quaternion.copy(qWalk)
    move.facing = face
    move.input = walkV > 0.15 ? 1 : 0
    move.turn = 0
    fig.step(dt, walkV, false, move)
    seatedOnce = false
  }

  return {
    get seated() {
      return seated
    },
    get pose() {
      return pose
    },
    get first() {
      return first
    },
    setPose(p) {
      pose = p
    },
    holdVisible(s) {
      holdS = Math.max(holdS, s)
      setHead(false)
    },
    step(dt, t) {
      holdS = Math.max(0, holdS - dt)
      seated = false
      focusOk = false
      first = false
      const r = o.ctx.ride?.()
      const st = r && r.id === RIDE_ID ? r.stage : null
      const on = st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating'
      if (!on || !r) {
        release()
        return
      }
      borrow()
      if (!fig) return
      restoreBones()
      const ref = htlSeatFor(list, r.slot)
      frameAt(ref, t, F, S, cushion, seatEye)
      const heading = Math.atan2(F.x, F.z)
      qSeat.setFromAxisAngle(UP, heading + turn)
      seatRoot.copy(cushion).addScaledVector(F, back)
      seatRoot.y -= SIT_DROP - PELVIS_UP

      // 过载 → 飘 / 压（只在运转段；停站 0）
      const g = st === 'ride' ? htlFeel(t).g : 1
      const want = g < 0.6 ? Math.min(1, (0.6 - g) / 0.6) : g > 1.4 ? -Math.min(1, (g - 1.4) / 1.6) : 0
      float += (want - float) * Math.min(1, dt * (want < float ? 10 : 5))

      // 玩家位置（状态机摆的）离座位多近：坐进 / 起身过渡
      const px = o.ctx.player.x
      const pz = o.ctx.player.z
      const d = Math.hypot(px - seatEye.x, pz - seatEye.z)
      const mounting = st === 'seating' || st === 'unseating'
      const k = mounting ? smooth(1 - d / MOUNT_M) : 1
      if (k < 1) {
        const feet = (host.pose?.().y ?? MLD_PARK_Y + gy + HTL_DECK) - MLD_PARK_Y
        const wantFace =
          st === 'unseating'
            ? lastOk && Math.hypot(px - lastPos.x, pz - lastPos.z) > 1e-3
              ? Math.atan2(px - lastPos.x, pz - lastPos.z)
              : face
            : Math.atan2(seatEye.x - px, seatEye.z - pz)
        placeWalk(dt, px, feet, pz, wantFace)
        blendFresh = true
      }
      if (k > 0) {
        if (k < 1) {
          fig.root.position.lerpVectors(walkPos, seatRoot, k)
          fig.root.quaternion.slerpQuaternions(qWalk, qSeat, smooth((k - 0.2) / 0.6))
        } else {
          fig.root.position.copy(seatRoot)
          fig.root.quaternion.copy(qSeat)
          face = heading
          lastOk = false
        }
        if (k > 0.45) {
          fig.sit(seatedOnce ? dt : 0)
          seatedOnce = true
        }
        saveBones()
        poseSeated(t, dt, smooth((k - 0.55) / 0.45))
        seated = k >= 1
      } else saveBones()

      // 第一视角：相机在本座眼位 → 缩没头骨，身子和手照画（低头看得到自己的腿悬着）；抓拍时头照画
      if (cam) {
        holder.localToWorld(v0.copy(seatEye))
        first = seated && cam.position.distanceTo(v0) < FIRST_NEAR_M
        setHead(first && holdS <= 0)
      }
      holder.visible = true
      if (seated) {
        focus.x = cushion.x
        focus.z = cushion.z
        focus.y = MLD_PARK_Y + cushion.y + 0.5 - 0.9
        focusOk = true
      }
    },
    clearAt() {
      return focusOk ? focus : null
    },
    shotFrame(t) {
      const r = o.ctx.ride?.()
      if (!r || r.id !== RIDE_ID) return null
      const ref = htlSeatFor(list, r.slot)
      const f = new THREE.Vector3()
      const s = new THREE.Vector3()
      const c = new THREE.Vector3()
      frameAt(ref, t, f, s, c, null)
      // 人脸 ≈ 座面 + 0.75、往后一点；机位在前外上方回拍（外 = 远离座架中轴：侧座往前排一侧偏会拍进别的座，取右手 / 左手按座位侧）
      const lat = ref.side === 0 ? (HTL_XS[ref.i] >= 0 ? -1 : 1) : ref.side * (HTL_ZS[ref.i] >= 0 ? 1 : -1)
      const head = c.clone().addScaledVector(f, back).addScaledVector(UP, 0.75)
      const eye = head.clone().addScaledVector(f, SHOT_F).addScaledVector(s, lat * SHOT_OUT).addScaledVector(UP, SHOT_UP)
      const at = head.clone().addScaledVector(UP, pose === 'raise' ? 0.05 : -0.15)
      const dist = eye.distanceTo(at)
      holder.updateWorldMatrix(true, false)
      holder.localToWorld(eye)
      holder.localToWorld(at)
      const fovDeg = THREE.MathUtils.radToDeg(2 * Math.atan(SHOT_HALF_H / dist))
      return { eye: [eye.x, eye.y, eye.z], at: [at.x, at.y, at.z], fovDeg: Math.max(30, Math.min(60, fovDeg)) }
    },
    dispose() {
      release()
      holder.removeFromParent()
    },
  }
}
