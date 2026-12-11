/**
 * 海盗船 · 骑手本人（12-10 重做）：借出玩家 GLOL 角色（ParkPlayer.lendFigure，同旋转木马 / 破浪过山车 rider.ts），
 * 坐进分到的那排长凳，随船体整体摆动（根节点 = 船体姿态 × 朝向），手扶压杠或「举手」。
 *
 * - 上座：flow 上座走位里人走到座位旁（玩家位置 = 状态机摆的位姿），近座 0.9 m 内一跳坐进凳、坐姿（主城 sit 片段）；
 *   坐稳后骨盆对到凳心、两脚 IK 踩本排地板（膝往前）、两手 IK 握压杠或举过头。下座反过来。
 * - 船身系（seat.ts shipSeatPose）：x 沿船长、y 上、z 横；本排朝向 F = (face, 0, 0)，右手 S = F × U。手脚目标都记在船身系分量里平滑，
 *   摆动中不拖尾。
 * - 第一视角（flow 默认）：眼位在头顶上方 0.28 m，头骨缩没（不挡镜头），身子照画——举手时两只手出现在画面上角，扶杠时看得到压杠上的手。
 *   顶点失重（float 0..1）：人离凳几厘米、手往上飘，镜头抬一点、视角放宽一点。
 * - 抓拍机位（shotFrame）：船上「随船」机位——骑手正前方 1.9 m、偏外 0.7 m、高 0.45 m 回拍脸（世界竖直取景，船身斜多少照片里就斜多少）。
 *
 * 不起动画循环：插件 step 里推（乘坐相机 cam.frame 之后）。
 */
import * as THREE from 'three'
import {MLD_PARK_Y} from '../../../contract.ts'
import type {TicketFrame} from '../../../photo/ticket-api.ts'
import {reachArm} from '../../extras/treasure/arm-ik.ts'
import type {GlolMove, GlolPlayerHandle} from '../../life/glol-people.ts'
import type {ModCtx} from '../../mods/host.ts'
import type {ArmChain} from '../../player.ts'
import {SHIP_ROW_FLOOR, SHIP_ROW_X, SHIP_SEAT_Z, shipSeatPose} from './seat.ts'

const RIDE_ID = 'pirate.ship'
/** 凳面离本排地板（lands/pirate/rides.ts drawShipDetail 同值）。 */
const SEAT_TOP = 0.42
/** 压杠（凳面起算的高、凳心往前）：桌面 / 移动两档几何不同。 */
const BAR = {desk: {u: 0.95 - SEAT_TOP, f: 0.32}, mobile: {u: 0.9 - SEAT_TOP, f: 0.3}} as const
/** 骨盆：离凳面高、凳心往后（靠背前沿在 −0.23）。 */
const PELVIS_UP = 0.07
const PELVIS_BACK = 0.06
/** 主城 sit 片段胯高（同公交 / 木马 SIT_DROP）。 */
const SIT_DROP = 0.52
/** 脚：凳心往前、外张、踝离地板。 */
const FOOT_F = 0.48
const FOOT_S = 0.13
const ANKLE_UP = 0.08
/** 座位回调眼位（seat.ts shipSeatLocal 同式）：凳心往后、离地板。 */
const EYE_BACK = 0.08
const EYE_UP = SEAT_TOP + 0.75
/** 离座位这么近（水平 m）开始坐进 / 站起。 */
const MOUNT_M = 0.9
/** 相机离座位眼位 < 它 = 第一视角（flow eyeY 0.28；环绕臂 13.5 m）。 */
const FIRST_NEAR_M = 0.6
/** 手 / 脚目标过渡速率（1/s）。 */
const BLEND_K = 9
/** 顶点失重：人离凳、手上飘、镜头抬高（m）与视角放宽（度）。 */
const FLOAT_LIFT = 0.045
const FLOAT_HAND = 0.07
const FLOAT_CAM = 0.07
const FLOAT_FOV = 7
/** 抓拍：骑手前方、偏外、抬高（m），取景半高（m）。 */
const SHOT_F = 1.9
const SHOT_OUT = 0.7
const SHOT_UP = 0.45
const SHOT_HALF_H = 0.92

export interface PirateRiderOptions {
  readonly ctx: ModCtx
  readonly group: THREE.Object3D
  readonly mobile: boolean
}

export interface PirateRider {
  /** 角色已借出、正坐在凳上（上 / 下座过渡外）。 */
  readonly seated: boolean
  /** 此刻是第一视角（相机在本座眼位）。 */
  readonly first: boolean
  readonly handsUp: boolean
  setHands(up: boolean): void
  /** 顶点失重度 0..1（index 按摆角 / 角速度算好每帧给）。 */
  setFloat(f: number): void
  /** 之后 s 秒内第一视角也画头（抓拍）。 */
  holdVisible(s: number): void
  step(dt: number, t: number): void
  /** 让镜焦点（脚点口径：胸口 = y + 0.9）；没坐着 = null。 */
  clearAt(): {readonly x: number; readonly y: number; readonly z: number} | null
  /** t 时刻本座的随船抓拍机位（世界系，给 requestTicket.frame）。 */
  shotFrame(t: number): TicketFrame | null
  dispose(): void
}

type FigureHost = {
  lendFigure?: () => GlolPlayerHandle | null
  reclaimFigure?: () => void
  camera?: THREE.PerspectiveCamera
  pose?: () => {readonly y: number}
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
  readonly legs: readonly [ArmChain, ArmChain]
  readonly all: readonly THREE.Object3D[]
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
  const head = get('head')
  const all: THREE.Object3D[] = [pelvis]
  if (head) all.push(head)
  for (const c of [ar, al, lr, ll]) all.push(c.upper, c.lower!, c.hand!)
  return {pelvis, head, arms: [ar, al], legs: [lr, ll], all}
}

export function createPirateRider(o: PirateRiderOptions): PirateRider {
  const host = o.ctx.player as unknown as FigureHost
  const cam = host.camera ?? null
  const bar = o.mobile ? BAR.mobile : BAR.desk

  const holder = new THREE.Group()
  holder.name = `${RIDE_ID}-rider`
  holder.visible = false
  o.group.add(holder)

  let fig: GlolPlayerHandle | null = null
  /** 模型自身朝向补偿（rad）：面朝 −z 的主城模型 = π。 */
  let turn = Math.PI
  let bones: Bones | null = null
  const rest = {p: [] as THREE.Vector3[], q: [] as THREE.Quaternion[], n: 0}
  let seated = false
  let first = false
  let handsUp = false
  let float = 0
  let seatedOnce = false
  let blendFresh = true
  let holdS = 0
  let face = 0
  let walkV = 0
  let lastOk = false
  let headSmall = false
  let seatI = 0
  const lastPos = new THREE.Vector3()
  const move: GlolMove = {facing: 0, input: 0, turn: 0}

  // 本帧座位系（holder 局部）：F 前、S 右、U 上（随船体转）、base = 凳面顶心
  const M = new THREE.Matrix4()
  const mPos = new THREE.Vector3()
  const mScale = new THREE.Vector3()
  const shipQ = new THREE.Quaternion()
  const F = new THREE.Vector3()
  const S = new THREE.Vector3()
  const U = new THREE.Vector3()
  const base = new THREE.Vector3()
  const seatEye = new THREE.Vector3()
  const seatRoot = new THREE.Vector3()
  const walkPos = new THREE.Vector3()
  const qSeat = new THREE.Quaternion()
  const qWalk = new THREE.Quaternion()
  const qFace = new THREE.Quaternion()
  const focus = {x: 0, y: 0, z: 0}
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
  const footQ = [new THREE.Quaternion(), new THREE.Quaternion()] as const
  const qA = new THREE.Quaternion()
  const qB = new THREE.Quaternion()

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
    const ball = h.root.getObjectByName('ball_l')
    const foot = h.root.getObjectByName('foot_l')
    turn =
      ball && foot
        ? holder.worldToLocal(ball.getWorldPosition(v0)).z < holder.worldToLocal(foot.getWorldPosition(v1)).z
          ? Math.PI
          : 0
        : Math.PI
    bones = bonesOf(h.root)
    headSmall = false
    rest.n = 0
    seatedOnce = false
    lastOk = false
    blendFresh = true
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
      rest.p[i].copy(a[i].position)
      rest.q[i].copy(a[i].quaternion)
    }
    rest.n = a.length
  }

  /** t 时刻 slot 座的座位系写进 F / S / U / base / seatEye / shipQ；片区没登记 = false。 */
  const frameAt = (slot: number, t: number): boolean => {
    const info = shipSeatPose(slot, t, M)
    if (!info) return false
    const {ref, keel} = info
    seatI = ref.i
    const fc = ref.j === 3 ? ref.sx : -ref.sx
    const xr = ref.sx * SHIP_ROW_X[ref.j]
    const fy = keel + SHIP_ROW_FLOOR[ref.j]
    const zr = -fc * SHIP_SEAT_Z[ref.i]
    M.decompose(mPos, shipQ, mScale)
    F.set(fc, 0, 0).applyQuaternion(shipQ)
    U.set(0, 1, 0).applyQuaternion(shipQ)
    S.crossVectors(F, U)
    base.set(xr, fy + SEAT_TOP, zr).applyMatrix4(M)
    seatEye.set(xr - EYE_BACK * fc, fy + EYE_UP, zr).applyMatrix4(M)
    // 船身系朝 F：绕船身 y 转 fc·π/2，再补模型朝向
    qFace.setFromAxisAngle(UP, (fc * Math.PI) / 2 + turn)
    qSeat.copy(shipQ).multiply(qFace)
    return true
  }

  /** 座位系（凳面顶心起算）→ holder 局部。 */
  const fromSeat = (b: THREE.Vector3, f: number, s: number, u: number, outV: THREE.Vector3) =>
    outV.copy(b).addScaledVector(F, f).addScaledVector(S, s).addScaledVector(U, u)

  /** 一只手的目标（side 0 = 右）：扶杠 / 举手（第一视角往前举，好入画；环绕 / 抓拍举过头）。值 = 相对同侧肩的座位系分量。 */
  const aim = (side: 0 | 1, shoulder: THREE.Vector3): void => {
    const e = side === 0 ? 1 : -1
    if (!handsUp) {
      fromSeat(base, bar.f, e * 0.2, bar.u + float * 0.02, tgt)
      fromSeat(shoulder, -0.1, e * 0.45, -0.3, pole)
      return
    }
    const fp = first && holdS <= 0
    const lift = float * FLOAT_HAND
    if (fp) {
      fromSeat(shoulder, 0.42, e * 0.27, 0.4 + lift, tgt)
      fromSeat(shoulder, 0.02, e * 0.5, -0.2, pole)
    } else {
      fromSeat(shoulder, 0.12, e * 0.22, 0.58 + lift, tgt)
      fromSeat(shoulder, -0.2, e * 0.5, 0, pole)
    }
  }

  /** 坐稳后的骨架：骨盆对凳心、脚踩地板、手扶杠 / 举手；w = 0..1 坐进的权重。 */
  const poseSeated = (dt: number, w: number) => {
    if (!fig || !bones) return
    const b = bones
    fig.root.updateMatrixWorld(true)
    b.pelvis.getWorldPosition(v0)
    holder.worldToLocal(v0)
    fromSeat(base, -PELVIS_BACK, 0, PELVIS_UP + float * FLOAT_LIFT, v1)
    v2.subVectors(v1, v0).multiplyScalar(w)
    fig.root.position.add(v2)
    fig.root.updateMatrixWorld(true)
    if (w <= 0) return
    // 两脚：记 sit 片段的脚掌朝向，IK 后还原（脚平放）
    for (let k = 0; k < 2; k++) {
      const leg = b.legs[k]!
      const e = k === 0 ? 1 : -1
      leg.hand!.getWorldQuaternion(footQ[k]!)
      leg.hand!.getWorldPosition(v0)
      fromSeat(base, FOOT_F, e * FOOT_S, -SEAT_TOP + ANKLE_UP + float * FLOAT_LIFT * 0.5, tgt)
      holder.localToWorld(tgt)
      tgt.lerpVectors(v0, tgt, w)
      leg.upper.getWorldPosition(pole)
      holder.worldToLocal(pole)
      fromSeat(pole, 0.8, e * 0.12, 0.25, pole)
      holder.localToWorld(pole)
      reachArm(leg, tgt, pole, out)
      leg.hand!.getWorldQuaternion(qA)
      qB.copy(footQ[k]!).multiply(qA.invert())
      turnWorld(leg.hand!, qB)
    }
    // 两手：目标记成相对凳面顶心的座位系分量再平滑（船在摆，世界系平滑会拖尾）
    for (let k = 0; k < 2; k++) {
      const arm = b.arms[k]!
      const side = k as 0 | 1
      arm.upper.getWorldPosition(sh)
      holder.worldToLocal(sh)
      aim(side, sh)
      v0.subVectors(tgt, base)
      v1.set(v0.dot(F), v0.dot(S), v0.dot(U))
      v0.subVectors(pole, base)
      v2.set(v0.dot(F), v0.dot(S), v0.dot(U))
      if (blendFresh) {
        handCur[side].copy(v1)
        poleCur[side].copy(v2)
      } else {
        const kk = 1 - Math.exp(-dt * BLEND_K)
        handCur[side].lerp(v1, kk)
        poleCur[side].lerp(v2, kk)
      }
      fromSeat(base, handCur[side].x, handCur[side].y, handCur[side].z, tgt)
      fromSeat(base, poleCur[side].x, poleCur[side].y, poleCur[side].z, pole)
      holder.localToWorld(tgt)
      holder.localToWorld(pole)
      if (w < 1) {
        arm.hand!.getWorldPosition(v0)
        tgt.lerpVectors(v0, tgt, w)
      }
      reachArm(arm, tgt, pole, out)
    }
    blendFresh = false
  }

  /** 走路摆位（上 / 下座两头）。 */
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
    get first() {
      return first
    },
    get handsUp() {
      return handsUp
    },
    setHands(up) {
      handsUp = up
    },
    setFloat(f) {
      float = Number.isFinite(f) ? Math.max(0, Math.min(1, f)) : 0
    },
    holdVisible(s) {
      holdS = Math.max(holdS, s)
      // 快门可能就在本帧之后同步取景：立刻把头放回来
      setHead(false)
    },
    step(dt, t) {
      holdS = Math.max(0, holdS - dt)
      seated = false
      focusOk = false
      const r = o.ctx.ride?.()
      const st = r && r.id === RIDE_ID ? r.stage : null
      const on = st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating'
      if (!on || !r) {
        release()
        return
      }
      borrow()
      if (!fig) return
      if (!frameAt(r.slot, t)) {
        release()
        return
      }
      restoreBones()
      seatRoot.copy(base).addScaledVector(U, -SIT_DROP)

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
        if (k <= 0.45) placeWalk(dt, px, feet, pz, want)
        else {
          walkPos.set(px, feet, pz)
          lastPos.copy(walkPos)
        }
        blendFresh = true
      }
      if (k > 0) {
        if (k < 1) {
          // 坐进 / 站起：根节点从脚下抛物线落到凳下、朝向转到本排
          fig.root.position.lerpVectors(walkPos, seatRoot, k)
          fig.root.position.addScaledVector(U, 0.3 * Math.sin(Math.PI * k))
          fig.root.quaternion.slerpQuaternions(qWalk, qSeat, smooth((k - 0.2) / 0.6))
        } else {
          fig.root.position.copy(seatRoot)
          fig.root.quaternion.copy(qSeat)
          lastOk = false
        }
        if (k > 0.45) {
          fig.sit(seatedOnce ? dt : 0)
          seatedOnce = true
        }
        saveBones()
        poseSeated(dt, smooth((k - 0.55) / 0.45))
        seated = k >= 1
      } else saveBones()

      // 第一视角：相机在本座眼位（或走位中在人头里）→ 缩没头骨，身子和手照画
      if (cam) {
        holder.localToWorld(v0.copy(seatEye))
        first = cam.position.distanceTo(v0) < FIRST_NEAR_M
        let inHead = first && seated
        if (!inHead && bones?.head) {
          bones.head.getWorldPosition(v1)
          inHead = cam.position.distanceTo(v1) < 0.45
        }
        setHead(inHead && holdS <= 0)
        if (first && seated && float > 0.01) {
          holder.getWorldQuaternion(qA)
          v2.copy(U).applyQuaternion(qA)
          cam.position.addScaledVector(v2, float * FLOAT_CAM)
          cam.fov += float * FLOAT_FOV
          cam.updateProjectionMatrix()
        }
      } else first = false
      holder.visible = true
      if (seated) {
        // 胸口 ≈ 凳面 + 0.5（沿船身上）；让镜脚点 = 胸口 − 0.9
        fromSeat(base, 0, 0, 0.5, v0)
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
      if (!frameAt(r.slot, t)) return null
      // 头心 ≈ 凳面 + 0.72；机位在骑手前方、略高，偏向本座靠的那侧船舷（座位系 S 分量 = −SEAT_Z：座号 3..4 往 −S，0..2 往 +S）
      const head = fromSeat(base, -PELVIS_BACK, 0, 0.72, new THREE.Vector3())
      const lat = SHIP_SEAT_Z[seatI] > 0 ? -1 : 1
      const eye = fromSeat(head, SHOT_F, lat * SHOT_OUT, SHOT_UP, new THREE.Vector3())
      const at = fromSeat(head, 0, 0, handsUp ? 0.12 : -0.08, new THREE.Vector3())
      const dist = eye.distanceTo(at)
      holder.updateWorldMatrix(true, false)
      holder.localToWorld(eye)
      holder.localToWorld(at)
      const fovDeg = THREE.MathUtils.radToDeg(2 * Math.atan(SHOT_HALF_H / dist))
      return {eye: [eye.x, eye.y, eye.z], at: [at.x, at.y, at.z], fovDeg: Math.max(20, Math.min(64, fovDeg))}
    },
    dispose() {
      release()
      holder.removeFromParent()
    },
  }
}
