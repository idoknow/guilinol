/**
 * 高空飞翔 · 吊椅上的玩家本人（12-10 重做，照 china.carousel/rider.ts「马背留影」样板）。
 *
 * - 乘坐中借出主城 GLOL 角色（host.lendFigure），坐进本座吊椅：骨盆落座面、两脚搭踏杆随离心轻晃、两手按姿势（抓链 / 展翅 / 欢呼 / 挥手）IK。
 *   吊椅矩阵 = seat.ts 登记的塔 place × swingM（转盘角 + 升降 + 离心外摆），人跟椅子一起外摆倾斜。
 * - 上 / 下座：按玩家离座位眼位的水平距离在「走路」与「坐下」间过渡（同木马跨马口径）。
 * - 第一视角（镜头在眼位里）：只藏头（头骨缩到 0），低头看得见自己的腿和手；抓拍倒数时整个人显形。
 * - shotFrame：前外侧上方 2.9 m 的随椅机位回看本人（背景是脚下的园子），给 requestTicket.frame。
 * 不起动画循环：index.ts 的插件 step 里调 step()。
 */
import * as THREE from 'three'
import {MLD_PARK_Y} from '../../../contract.ts'
import type {TicketFrame} from '../../../photo/ticket-api.ts'
import {reachArm} from '../../extras/treasure/arm-ik.ts'
import type {GlolMove, GlolPlayerHandle} from '../../life/glol-people.ts'
import type {ModCtx} from '../../mods/host.ts'
import type {ArmChain} from '../../player.ts'
import {RIDE_ID} from './layout.ts'
import {FLY_CH, flySeatLocal, getFlyBound, type FlySeatRef} from './seat.ts'
import {flyingTilt} from './timing.ts'

export type FlyPose = 'chain' | 'wings' | 'cheer' | 'wave'

/** 姿势顺序（F / 点签轮换）与签条字样。 */
export const FLY_POSES: readonly {readonly id: FlyPose; readonly label: string}[] = [
  {id: 'chain', label: '抓链'},
  {id: 'wings', label: '展翅'},
  {id: 'cheer', label: '欢呼'},
  {id: 'wave', label: '挥手'},
]

/** 座面顶（挂点局部 y，tower.ts 座盆 box 顶 = −CH + 0.04）。 */
const SEAT_TOP = -FLY_CH + 0.04
/** 骨盆离座面、骨盆往靠背收（挂点局部 +z = 后）。 */
const PELVIS_UP = 0.1
const PELVIS_Z = 0.05
/** 主城 sit 片段胯高（同木马 / 公交）。 */
const SIT_DROP = 0.52
/** 脚：左右分开、踝在座面下、踝在座前（踏杆 z −0.36、顶 −CH − 0.415）。 */
const FOOT_SPREAD = 0.13
const ANKLE_DROP = 0.36
const FOOT_FWD = 0.4
/** 吊链（tower.ts V 形双链）：挂块下 0.12 → 座侧 (±0.63, −CH + 0.52, 0.02)。抓链手高。 */
const CHAIN_TOP_Y = -0.12
const CHAIN_X = 0.63
const CHAIN_LOW_Y = -FLY_CH + 0.52
const GRIP_Y = -FLY_CH + 1.12
/** 黄护杠（挂点局部）：y −CH + 0.3、z −0.27；手搭在杠上。 */
const BAR_Y = -FLY_CH + 0.34
const BAR_Z = -0.26
/** 离座位眼位这么近（水平 m）开始坐下 / 起身。 */
const MOUNT_M = 0.9
/** 镜头离眼位 < 它 = 第一视角。 */
const FIRST_NEAR_M = 0.6
/** 姿势过渡速率（1/s）。 */
const BLEND_K = 8
/** 抓拍机位（骑手系：前 / 外 / 上，相对胸口）与取景半高（m）。 */
const SHOT_F = 2.4
const SHOT_S = 1.3
const SHOT_U = 1.0
const SHOT_HALF_H = 1.05
const MAX_TILT = 0.75

export interface FlyRiderOptions {
  readonly ctx: ModCtx
  readonly group: THREE.Object3D
}

export interface FlyRider {
  /** 已借出角色、坐稳在吊椅上。 */
  readonly seated: boolean
  /** 镜头在眼位里（第一视角）。 */
  readonly firstPerson: boolean
  /** 所坐座位：1 = 外侧座，−1 = 内侧座。 */
  readonly side: 1 | -1
  readonly pose: FlyPose
  setPose(p: FlyPose): void
  /** 之后 s 秒内第一视角也整个人显形（抓拍）。 */
  holdVisible(s: number): void
  step(dt: number, t: number): void
  /** 让镜焦点（player.pose() 口径：园区局部 x / z、绝对 y 脚点，胸口 = y + 0.9）；没借出 = null。 */
  clearAt(): {readonly x: number; readonly y: number; readonly z: number} | null
  /** t 时刻随椅抓拍机位（世界系）。 */
  shotFrame(t: number): TicketFrame | null
  dispose(): void
}

type FigureHost = {
  lendFigure?: () => GlolPlayerHandle | null
  reclaimFigure?: () => void
  camera?: THREE.PerspectiveCamera
  pose?: () => {readonly y: number}
}

interface Bones {
  readonly pelvis: THREE.Object3D
  readonly spine: THREE.Object3D | null
  readonly head: THREE.Object3D | null
  readonly arms: readonly [ArmChain, ArmChain]
  readonly legs: readonly [ArmChain, ArmChain]
  readonly all: readonly THREE.Object3D[]
}

const smooth = (x: number) => {
  const k = Math.max(0, Math.min(1, x))
  return k * k * (3 - 2 * k)
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const UP = new THREE.Vector3(0, 1, 0)

const _pq = new THREE.Quaternion()
const _wq = new THREE.Quaternion()
/** 世界系转一根骨。 */
function turnWorld(o: THREE.Object3D, q: THREE.Quaternion): void {
  if (o.parent) o.parent.getWorldQuaternion(_pq)
  else _pq.identity()
  _wq.copy(_pq).invert().multiply(q).multiply(_pq)
  o.quaternion.premultiply(_wq)
  o.updateMatrixWorld(true)
}

function bonesOf(root: THREE.Object3D): Bones | null {
  const get = (n: string) => root.getObjectByName(n) ?? null
  const arm = (s: 'r' | 'l'): ArmChain | null => {
    const upper = get(`upperarm_${s}`)
    const lower = get(`lowerarm_${s}`)
    const hand = get(`hand_${s}`)
    return upper && lower && hand
      ? {upper, lower, hand, tip: get(`middle_01_${s}`) ?? get(`index_01_${s}`), reach: 0}
      : null
  }
  const leg = (s: 'r' | 'l'): ArmChain | null => {
    const upper = get(`thigh_${s}`)
    const lower = get(`calf_${s}`)
    const hand = get(`foot_${s}`)
    return upper && lower && hand ? {upper, lower, hand, tip: null, reach: 0} : null
  }
  const pelvis = get('pelvis')
  const ar = arm('r')
  const al = arm('l')
  const lr = leg('r')
  const ll = leg('l')
  if (!pelvis || !ar || !al || !lr || !ll) return null
  const spine = get('spine_03') ?? get('spine_02')
  const head = get('head')
  const all: THREE.Object3D[] = [pelvis]
  if (spine) all.push(spine)
  if (head) all.push(head)
  for (const c of [ar, al, lr, ll]) all.push(c.upper, c.lower!, c.hand!)
  return {pelvis, spine, head, arms: [ar, al], legs: [lr, ll], all}
}

/** 抓链点（挂点局部）：本侧吊链在 GRIP_Y 高处，略靠前。 */
function gripOf(side: 1 | -1, out: THREE.Vector3): THREE.Vector3 {
  const u = (GRIP_Y - CHAIN_TOP_Y) / (CHAIN_LOW_Y - CHAIN_TOP_Y)
  return out.set(side * CHAIN_X * u, GRIP_Y, 0.02 * u - 0.03)
}

export function createFlyRider(o: FlyRiderOptions): FlyRider {
  const host = o.ctx.player as unknown as FigureHost
  const cam = host.camera ?? null
  const holder = new THREE.Group()
  holder.name = 'dream.flying-rider'
  holder.visible = false
  o.group.add(holder)

  let fig: GlolPlayerHandle | null = null
  /** 模型自身朝向补偿：面朝 −z 的主城模型 = π。 */
  let turn = Math.PI
  let bones: Bones | null = null
  const rest = {p: [] as THREE.Vector3[], q: [] as THREE.Quaternion[], n: 0}
  let pose: FlyPose = 'chain'
  let seated = false
  let first = false
  let seatedOnce = false
  let blendFresh = true
  let holdS = 0
  let face = 0
  let walkV = 0
  let lastOk = false
  const lastPos = new THREE.Vector3()
  const move: GlolMove = {facing: 0, input: 0, turn: 0}

  // 本帧吊椅系（挂点局部 → holder 局部 = 园区局部）
  const M = new THREE.Matrix4()
  const Minv = new THREE.Matrix4()
  const tmpM = new THREE.Matrix4()
  const qChair = new THREE.Quaternion()
  const qLocal = new THREE.Quaternion()
  const qSeat = new THREE.Quaternion()
  const qWalk = new THREE.Quaternion()
  const dPos = new THREE.Vector3()
  const dScl = new THREE.Vector3()
  const seatEye = new THREE.Vector3()
  const seatRoot = new THREE.Vector3()
  const walkPos = new THREE.Vector3()
  const Uw = new THREE.Vector3()
  let x0 = 0.33
  let side: 1 | -1 = 1
  const focus = {x: 0, y: 0, z: 0}
  let focusOk = false

  const handCur = [new THREE.Vector3(), new THREE.Vector3()] as const
  const poleCur = [new THREE.Vector3(), new THREE.Vector3()] as const
  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const v2 = new THREE.Vector3()
  const tgt = new THREE.Vector3()
  const pole = new THREE.Vector3()
  const out = new THREE.Vector3()
  const footQ = [new THREE.Quaternion(), new THREE.Quaternion()] as const
  const qA = new THREE.Quaternion()
  const qB = new THREE.Quaternion()

  /** 挂点局部点 → holder 局部。 */
  const cpt = (x: number, y: number, z: number, outV: THREE.Vector3) => outV.set(x, y, z).applyMatrix4(M)
  /** 挂点局部点 → 世界。 */
  const cptW = (x: number, y: number, z: number, outV: THREE.Vector3) => holder.localToWorld(cpt(x, y, z, outV))

  const chairAt = (t: number, ref: FlySeatRef): boolean => {
    const bound = getFlyBound()
    if (!bound) return false
    bound.swing(t, ref.i, M, tmpM)
    M.premultiply(bound.P)
    M.decompose(dPos, qChair, dScl)
    Minv.copy(M).invert()
    side = ref.side
    x0 = ref.side * 0.33
    return true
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
    // 主城 figure.glb 面朝 −z：按脚尖（ball 在 foot 前）判
    const ball = h.root.getObjectByName('ball_l')
    const foot = h.root.getObjectByName('foot_l')
    turn =
      ball && foot
        ? holder.worldToLocal(ball.getWorldPosition(v0)).z < holder.worldToLocal(foot.getWorldPosition(v1)).z
          ? Math.PI
          : 0
        : Math.PI
    bones = bonesOf(h.root)
    rest.n = 0
    seatedOnce = false
    lastOk = false
    blendFresh = true
  }
  const showHead = (on: boolean) => {
    if (bones?.head) bones.head.scale.setScalar(on ? 1 : 0.001)
  }
  const release = () => {
    if (!fig) return
    restoreBones()
    showHead(true)
    fig.root.removeFromParent()
    fig = null
    bones = null
    host.reclaimFigure?.()
    holder.visible = false
    seated = false
    first = false
    focusOk = false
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
      if (!rest.p[i]) rest.p[i] = new THREE.Vector3()
      if (!rest.q[i]) rest.q[i] = new THREE.Quaternion()
      rest.p[i]!.copy(a[i]!.position)
      rest.q[i]!.copy(a[i]!.quaternion)
    }
    rest.n = a.length
  }

  /** 手的目标（挂点局部，写进 tgtL / poleL）：k 0 = 右手（+x），1 = 左手。sh = 同侧肩（挂点局部）。 */
  const aimOf = (p: FlyPose, k: 0 | 1, t: number, sh: THREE.Vector3, tgtL: THREE.Vector3, poleL: THREE.Vector3) => {
    const e = k === 0 ? 1 : -1
    const chainHand = side > 0 === (k === 0)
    switch (p) {
      case 'wings':
        tgtL.set(sh.x + e * 0.62, sh.y + 0.1 + 0.05 * Math.sin(t * 2.2 + k), sh.z - 0.06)
        poleL.set(sh.x + e * 0.3, sh.y + 0.3, sh.z + 0.3)
        return
      case 'cheer':
        tgtL.set(sh.x + e * 0.16, sh.y + 0.58, sh.z - 0.08)
        poleL.set(sh.x + e * 0.45, sh.y, sh.z + 0.25)
        return
      case 'wave':
        if (chainHand) {
          tgtL.set(sh.x + e * (0.3 + 0.07 * Math.sin(t * 9)), sh.y + 0.34, sh.z - 0.16)
          poleL.set(sh.x + e * 0.5, sh.y - 0.3, sh.z + 0.05)
          return
        }
        break
      case 'chain':
        if (chainHand) {
          gripOf(side, tgtL)
          poleL.set(sh.x + e * 0.45, sh.y - 0.25, sh.z + 0.2)
          return
        }
        break
    }
    // 另一只手搭在黄护杠上
    tgtL.set(x0 - side * 0.1 + e * 0.06, BAR_Y, BAR_Z)
    poleL.set(sh.x + e * 0.35, sh.y - 0.3, sh.z + 0.25)
  }

  /** 坐稳后的骨架；w = 0..1 坐下权重。 */
  const poseSeated = (t: number, dt: number, w: number) => {
    if (!fig || !bones) return
    const b = bones
    fig.root.updateMatrixWorld(true)
    // 骨盆：sit 片段胯位实测 → 平移根节点让骨盆落到座面上
    b.pelvis.getWorldPosition(v0)
    holder.worldToLocal(v0)
    cpt(x0, SEAT_TOP + PELVIS_UP, PELVIS_Z, v1)
    v2.subVectors(v1, v0).multiplyScalar(w)
    fig.root.position.add(v2)
    fig.root.updateMatrixWorld(true)
    if (w <= 0) return
    // 两脚搭踏杆，随外摆轻晃（离心越大晃得越开）
    const swing = 0.3 + 0.7 * Math.min(1, flyingTilt(t) / MAX_TILT)
    for (let k = 0; k < 2; k++) {
      const leg = b.legs[k]!
      const e = k === 0 ? 1 : -1
      leg.hand!.getWorldQuaternion(footQ[k]!)
      leg.hand!.getWorldPosition(v0)
      const sway = 0.06 * swing * Math.sin(t * 1.7 + k * 1.9)
      cptW(x0 + e * FOOT_SPREAD, SEAT_TOP - ANKLE_DROP + Math.abs(sway) * 0.4, -FOOT_FWD - sway, tgt)
      tgt.lerpVectors(v0, tgt, w)
      cptW(x0 + e * 0.16, SEAT_TOP + 0.12, -0.95, pole)
      reachArm(leg, tgt, pole, out)
      leg.hand!.getWorldQuaternion(qA)
      qB.copy(footQ[k]!).multiply(qA.invert())
      turnWorld(leg.hand!, qB)
    }
    // 两手：挂点局部平滑（椅子在转在摆，世界系平滑会拖尾）
    for (let k = 0; k < 2; k++) {
      const arm = b.arms[k]!
      arm.upper.getWorldPosition(v0)
      holder.worldToLocal(v0).applyMatrix4(Minv)
      aimOf(pose, k as 0 | 1, t, v0, v1, v2)
      if (blendFresh) {
        handCur[k].copy(v1)
        poleCur[k].copy(v2)
      } else {
        const kk = 1 - Math.exp(-dt * BLEND_K)
        handCur[k].lerp(v1, kk)
        poleCur[k].lerp(v2, kk)
      }
      cptW(handCur[k].x, handCur[k].y, handCur[k].z, tgt)
      cptW(poleCur[k].x, poleCur[k].y, poleCur[k].z, pole)
      if (w < 1) {
        arm.hand!.getWorldPosition(v0)
        tgt.lerpVectors(v0, tgt, w)
      }
      reachArm(arm, tgt, pole, out)
    }
    blendFresh = false
    // 抓拍倒数：头转向前外侧机位
    if (holdS > 0 && b.head) {
      const k = Math.min(1, holdS / 0.4) * w
      Uw.set(0, 1, 0).applyQuaternion(qChair)
      holder.getWorldQuaternion(qA)
      Uw.applyQuaternion(qA)
      qB.setFromAxisAngle(Uw, -0.45 * side * k)
      turnWorld(b.head, qB)
      if (b.spine) {
        qB.setFromAxisAngle(Uw, -0.15 * side * k)
        turnWorld(b.spine, qB)
      }
    }
  }

  const placeWalk = (dt: number, x: number, y: number, z: number, want: number, anim: boolean) => {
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
    if (!anim) return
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
    get firstPerson() {
      return first
    },
    get side() {
      return side
    },
    get pose() {
      return pose
    },
    setPose(p) {
      pose = p
    },
    holdVisible(s) {
      holdS = Math.max(holdS, s)
      if (fig) showHead(true)
    },
    step(dt, t) {
      holdS = Math.max(0, holdS - dt)
      seated = false
      first = false
      focusOk = false
      const r = o.ctx.ride?.()
      const st = r && r.id === RIDE_ID ? r.stage : null
      const on = st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating'
      const ref = on && r ? getFlyBound()?.refs.get(r.slot) : undefined
      if (!on || !r || !ref || !chairAt(t, ref)) {
        release()
        return
      }
      borrow()
      if (!fig) return
      restoreBones()
      holder.visible = true
      const s = flySeatLocal(ref)
      cpt(s.eye[0], s.eye[1], s.eye[2], seatEye)
      qLocal.setFromAxisAngle(UP, Math.PI + turn)
      qSeat.copy(qChair).multiply(qLocal)
      cpt(x0, SEAT_TOP - SIT_DROP, PELVIS_Z, seatRoot)
      // 椅子前方（园区局部水平朝向）：坐下时人转到这个朝向
      v2.set(0, 0, -1).applyQuaternion(qChair)
      const heading = Math.atan2(v2.x, v2.z)

      const px = o.ctx.player.x
      const pz = o.ctx.player.z
      const d = Math.hypot(px - seatEye.x, pz - seatEye.z)
      const mounting = st === 'seating' || st === 'unseating'
      const k = mounting ? smooth(1 - d / MOUNT_M) : 1
      if (k < 1) {
        const feet = (host.pose?.().y ?? MLD_PARK_Y) - MLD_PARK_Y
        const want =
          st === 'unseating'
            ? lastOk && Math.hypot(px - lastPos.x, pz - lastPos.z) > 1e-3
              ? Math.atan2(px - lastPos.x, pz - lastPos.z)
              : face
            : Math.atan2(seatEye.x - px, seatEye.z - pz)
        placeWalk(dt, px, feet, pz, want, k < 0.45)
        blendFresh = true
      }
      if (k > 0) {
        if (k < 1) {
          fig.root.position.lerpVectors(walkPos, seatRoot, k)
          fig.root.position.y += 0.25 * Math.sin(Math.PI * k)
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
        poseSeated(t, dt, smooth((k - 0.5) / 0.5))
        seated = k >= 1
      } else saveBones()

      // 第一视角：只藏头（看得见自己的腿和手）；抓拍倒数整个人显形
      first = cam !== null && seated && cam.position.distanceTo(holder.localToWorld(v0.copy(seatEye))) < FIRST_NEAR_M
      showHead(!first || holdS > 0)
      if (seated) {
        cpt(x0, SEAT_TOP + 0.5, 0, v0)
        focus.x = v0.x
        focus.z = v0.z
        focus.y = MLD_PARK_Y + v0.y - 0.9
        focusOk = true
      }
    },
    clearAt() {
      return focusOk ? focus : null
    },
    shotFrame(t) {
      const r = o.ctx.ride?.()
      if (!r || r.id !== RIDE_ID) return null
      const ref = getFlyBound()?.refs.get(r.slot)
      if (!ref || !chairAt(t, ref)) return null
      holder.updateWorldMatrix(true, false)
      // 胸口（挂点局部）→ 机位：前（−z）/ 本座外侧（外侧座 +x、内侧座 −x）/ 上
      const cy = SEAT_TOP + 0.55
      const eye = cptW(x0 + side * SHOT_S, cy + SHOT_U, -SHOT_F, new THREE.Vector3())
      const at = cptW(x0 - 0.05, cy - 0.25, 0.05, new THREE.Vector3())
      const dist = eye.distanceTo(at)
      const fovDeg = THREE.MathUtils.radToDeg(2 * Math.atan(SHOT_HALF_H / dist))
      return {
        eye: [eye.x, eye.y, eye.z],
        at: [at.x, at.y, at.z],
        fovDeg: Math.max(26, Math.min(50, fovDeg)),
      }
    },
    dispose() {
      release()
      holder.removeFromParent()
    },
  }
}
