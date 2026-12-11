/**
 * 惊涛骇浪 · 骑手本人（12-10 重做）：借出玩家 GLOL 角色（ParkPlayer.lendFigure，同极限旋转 / 海盗船 rider.ts），
 * 坐进朝外的浪卷座舱里随臂起伏、随盘旋转；两种姿势：握杠（两手握黄压杠）/ 举手（双手离把举过头顶），F 切换、平滑过渡。
 *
 * - 座位系 S（./rig.ts stormSeatMat）：原点 = 座面顶中心，+z = 骑手正前（舱外），+y = 舱上，−x = 骑手右手。
 * - 上座：flow 上座走位（台沿走道 → 本座正对）里人跟着走；离座位眼位 0.9 m 内转身坐下（主城 sit 片段），
 *   骨盆对座心、两脚 IK 踩蓝踏杆、两手 IK 握压杠或举手。
 * - 乘坐相机归 flow（环绕首选、C 切第一视角）：第一视角只缩头，身子、手、压杠低头看得见；抓拍快门前后强制整人。
 * - 抓拍机位：座位系里骑手正前 3.4 m 回看（play.ts SHOT_*），世界系给 requestTicket.frame。
 *
 * 不起动画循环：插件 step 里推。
 */
import * as THREE from 'three'
import {MLD_PARK_Y} from '../../../contract.ts'
import type {TicketFrame} from '../../../photo/ticket-api.ts'
import {reachArm} from '../../extras/treasure/arm-ik.ts'
import type {ArmChain} from '../../player.ts'
import type {GlolMove, GlolPlayerHandle} from '../../life/glol-people.ts'
import type {ModCtx} from '../../mods/host.ts'
import {RIDE_ID, SHOT_AT_UP, SHOT_HALF_H, SHOT_OUT, SHOT_UP, shotScore} from './play.ts'
import {STORM_BODY, stormSeatMat} from './rig.ts'
import {stormBoardWindow, stormGeo, stormPoseFn, stormSlotSeat, type StormSeatId} from './seat.ts'

const B = STORM_BODY
/** 主城 sit 片段胯高：根节点先放到座面下这么多，再按骨盆实测微调。 */
const SIT_DROP = 0.52
/** 离座位眼位这么近（水平 m）开始转身坐下 / 起身。 */
const MOUNT_M = 0.9
/** 乘坐相机离座位眼位 < 它 = 第一视角（环绕臂远得多）。 */
const FIRST_NEAR_M = 0.6
/** 姿势过渡速率（1/s）。 */
const BLEND_K = 8
/** 抓拍出片要等 1–2 帧（photo/ticket.ts nextFrame + afterPaint）：机位按这么久之后的座位算。 */
const SHOT_LEAD_S = 0.05
const SHOT_FOV = (2 * Math.atan(SHOT_HALF_H / SHOT_OUT) * 180) / Math.PI

export interface StormRiderOptions {
  readonly ctx: ModCtx
  readonly group: THREE.Object3D
}

export interface StormRider {
  /** 角色已借出、坐稳在座位上（上 / 下座过渡外）。 */
  readonly seated: boolean
  readonly handsUp: boolean
  /** 此刻眼位离地（m）；没坐上 = 0。 */
  readonly eyeM: number
  /** 本趟座位（臂 / 座号）；没在本项目 = null。 */
  readonly seat: StormSeatId | null
  setHandsUp(up: boolean): void
  /** 之后 s 秒内第一视角也显示角色（抓拍出片）。 */
  holdVisible(s: number): void
  step(dt: number, t: number): void
  /** 让镜焦点（同 player.pose() 口径：园区局部 x / z、绝对 y 的「脚点」，胸口 = y + 0.9）；没借出 = null。 */
  clearAt(): {readonly x: number; readonly y: number; readonly z: number} | null
  /** t 时刻本座的车上抓拍机位（世界系，给 requestTicket.frame）；没在本项目 = null。 */
  shotFrame(t: number): TicketFrame | null
  /** t 时刻本座抓拍打分（越小越好，见 play.ts shotScore）；没坐上 = Infinity。 */
  shotScoreAt(t: number): number
  /** 环绕镜头首选吊臂角（同 player.yaw）：吊在骑手正前方回看；没坐上 = null。不分配。 */
  orbitYaw(t: number): number | null
  dispose(): void
}

type FigureHost = {
  lendFigure?: () => GlolPlayerHandle | null
  reclaimFigure?: () => void
  camera?: THREE.PerspectiveCamera
  pose?: () => {readonly y: number}
}

const smooth = (x: number) => {
  const k = Math.max(0, Math.min(1, x))
  return k * k * (3 - 2 * k)
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** 世界系转一根骨（同 arm-ik turnWorld）。 */
const _pq = new THREE.Quaternion()
const _wq = new THREE.Quaternion()
function turnWorld(o: THREE.Object3D, q: THREE.Quaternion): void {
  if (o.parent) o.parent.getWorldQuaternion(_pq)
  else _pq.identity()
  _wq.copy(_pq).invert().multiply(q).multiply(_pq)
  o.quaternion.premultiply(_wq)
  o.updateMatrixWorld(true)
}

/** 一条肢：IK 链 + 末端骨（手 / 脚）+ 本肢的平滑目标与朝向缓存；e = −1 右 / +1 左。 */
interface Limb {
  readonly chain: ArmChain
  readonly lower: THREE.Object3D
  readonly end: THREE.Object3D
  readonly e: number
  readonly aim: THREE.Vector3
  readonly bend: THREE.Vector3
  readonly q: THREE.Quaternion
}

interface RestBone {
  readonly bone: THREE.Object3D
  readonly p: THREE.Vector3
  readonly q: THREE.Quaternion
}

interface Bones {
  readonly pelvis: THREE.Object3D
  readonly arms: readonly Limb[]
  readonly legs: readonly Limb[]
  readonly rest: readonly RestBone[]
}

function bonesOf(root: THREE.Object3D): Bones | null {
  const get = (n: string) => root.getObjectByName(n) ?? null
  const pelvis = get('pelvis')
  const limb = (a: string, b: string, c: string, s: 'r' | 'l', tip: THREE.Object3D | null): Limb | null => {
    const upper = get(`${a}_${s}`)
    const lower = get(`${b}_${s}`)
    const end = get(`${c}_${s}`)
    if (!upper || !lower || !end) return null
    return {
      chain: {upper, lower, hand: end, tip, reach: 0},
      lower,
      end,
      e: s === 'r' ? -1 : 1,
      aim: new THREE.Vector3(),
      bend: new THREE.Vector3(),
      q: new THREE.Quaternion(),
    }
  }
  const tipOf = (s: 'r' | 'l') => get(`middle_01_${s}`) ?? get(`index_01_${s}`)
  const ar = limb('upperarm', 'lowerarm', 'hand', 'r', tipOf('r'))
  const al = limb('upperarm', 'lowerarm', 'hand', 'l', tipOf('l'))
  const lr = limb('thigh', 'calf', 'foot', 'r', null)
  const ll = limb('thigh', 'calf', 'foot', 'l', null)
  if (!pelvis || !ar || !al || !lr || !ll) return null
  const rest: RestBone[] = []
  const keep = (bone: THREE.Object3D) => rest.push({bone, p: new THREE.Vector3(), q: new THREE.Quaternion()})
  keep(pelvis)
  for (const l of [ar, al, lr, ll]) {
    keep(l.chain.upper)
    keep(l.lower)
    keep(l.end)
  }
  return {pelvis, arms: [ar, al], legs: [lr, ll], rest}
}

export function createStormRider(o: StormRiderOptions): StormRider {
  const host = o.ctx.player as unknown as FigureHost
  const cam = host.camera ?? null
  const gy = stormGeo().y
  const pose = stormPoseFn()

  const holder = new THREE.Group()
  holder.name = 'pirate.storm-rider'
  holder.visible = false
  o.group.add(holder)

  let fig: GlolPlayerHandle | null = null
  /** 模型自身朝向补偿（rad）：面朝 −z 的主城模型 = π。 */
  let turn = Math.PI
  let bones: Bones | null = null
  let restOk = false
  let handsUp = false
  let seated = false
  let seatedOnce = false
  let blendFresh = true
  let holdS = 0
  let eyeM = 0
  let head: THREE.Object3D | null = null
  let face = 0
  let walkV = 0
  let lastOk = false
  let seat: StormSeatId | null = null
  let lastStage: string | null = null
  const lastPos = new THREE.Vector3()
  const move: GlolMove = {facing: 0, input: 0, turn: 0}

  const M = new THREE.Matrix4()
  const tmp = new THREE.Matrix4()
  const seatQ = new THREE.Quaternion()
  const seatEye = new THREE.Vector3()
  const seatRoot = new THREE.Vector3()
  const walkPos = new THREE.Vector3()
  const qSeat = new THREE.Quaternion()
  const qWalk = new THREE.Quaternion()
  const qTurn = new THREE.Quaternion()
  const MO = new THREE.Matrix4()
  const MS = new THREE.Matrix4()
  const vo = new THREE.Vector3()
  const focus = {x: 0, y: 0, z: 0}
  let focusOk = false

  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const sh = new THREE.Vector3()
  const tgt = new THREE.Vector3()
  const pole = new THREE.Vector3()
  const out = new THREE.Vector3()
  const qA = new THREE.Quaternion()
  const qB = new THREE.Quaternion()
  const inv = new THREE.Matrix4()
  const UP = new THREE.Vector3(0, 1, 0)

  const seatMat = (t: number, id: StormSeatId, outM: THREE.Matrix4) => stormSeatMat(pose, t, id.arm, id.chair, outM, tmp)
  /** 座位系点 → holder 局部（= 园区局部）。 */
  const P = (x: number, y: number, z: number, outV: THREE.Vector3) => outV.set(x, y, z).applyMatrix4(M)
  /** 座位系点 → 世界系。 */
  const W = (x: number, y: number, z: number, outV: THREE.Vector3) => holder.localToWorld(P(x, y, z, outV))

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
    qTurn.setFromAxisAngle(UP, turn)
    bones = bonesOf(h.root)
    head = h.root.getObjectByName('head') ?? null
    restOk = false
    seatedOnce = false
    lastOk = false
    blendFresh = true
  }
  const restoreBones = () => {
    if (!bones || !restOk) return
    for (const r of bones.rest) {
      r.bone.position.copy(r.p)
      r.bone.quaternion.copy(r.q)
    }
    restOk = false
  }
  const saveBones = () => {
    if (!bones) return
    for (const r of bones.rest) {
      r.p.copy(r.bone.position)
      r.q.copy(r.bone.quaternion)
    }
    restOk = true
  }
  const release = () => {
    if (!fig) return
    restoreBones()
    head?.scale.setScalar(1)
    head = null
    fig.root.removeFromParent()
    fig = null
    bones = null
    host.reclaimFigure?.()
    holder.visible = false
    seated = false
    focusOk = false
  }

  /** 坐稳后的骨架：骨盆对座心、脚踩踏杆、手按姿势；w = 0..1 坐下的权重。 */
  const poseSeated = (dt: number, w: number) => {
    if (!fig || !bones) return
    const b = bones
    fig.root.updateMatrixWorld(true)
    b.pelvis.getWorldPosition(v0)
    holder.worldToLocal(v0)
    P(0, B.pelvis.y, B.pelvis.z, v1)
    fig.root.position.add(v1.sub(v0).multiplyScalar(w))
    fig.root.updateMatrixWorld(true)
    if (w <= 0) return
    holder.updateWorldMatrix(true, false)
    inv.copy(holder.matrixWorld).multiply(M).invert()
    // 两脚踩踏杆：先记 sit 片段的脚掌朝向，IK 后还原；膝往前上弯
    for (const leg of b.legs) {
      const e = leg.e
      leg.end.getWorldQuaternion(leg.q)
      leg.end.getWorldPosition(v0)
      W(e * B.foot.x, B.foot.y, B.foot.z, tgt)
      tgt.lerpVectors(v0, tgt, w)
      leg.chain.upper.getWorldPosition(pole)
      pole.applyMatrix4(inv)
      W(pole.x + e * 0.1, pole.y + 0.3, pole.z + 0.8, pole)
      reachArm(leg.chain, tgt, pole, out)
      leg.end.getWorldQuaternion(qA)
      qB.copy(leg.q).multiply(qA.invert())
      turnWorld(leg.end, qB)
    }
    // 两手：座位系目标平滑过渡（握杠 ↔ 举手不跳）
    const kk = blendFresh ? 1 : 1 - Math.exp(-dt * BLEND_K)
    for (const arm of b.arms) {
      const e = arm.e
      arm.chain.upper.getWorldPosition(sh)
      sh.applyMatrix4(inv)
      if (handsUp) {
        v0.set(sh.x + e * 0.2, sh.y + 0.56, sh.z + 0.1)
        v1.set(sh.x + e * 0.55, sh.y + 0.2, sh.z - 0.15)
      } else {
        v0.set(e * B.grip.x, B.grip.y, B.grip.z)
        v1.set(sh.x + e * 0.4, sh.y - 0.3, sh.z - 0.05)
      }
      arm.aim.lerp(v0, kk)
      arm.bend.lerp(v1, kk)
      W(arm.aim.x, arm.aim.y, arm.aim.z, tgt)
      W(arm.bend.x, arm.bend.y, arm.bend.z, pole)
      if (w < 1) {
        arm.end.getWorldPosition(v0)
        tgt.lerpVectors(v0, tgt, w)
      }
      reachArm(arm.chain, tgt, pole, out)
    }
    blendFresh = false
  }

  /** 走路摆位（上 / 下座两头）：朝向 = 走的方向。 */
  const placeWalk = (dt: number, x: number, y: number, z: number, anim: boolean) => {
    if (!fig) return
    v0.set(x, y, z)
    const dx = lastOk ? v0.x - lastPos.x : 0
    const dz = lastOk ? v0.z - lastPos.z : 0
    const d = lastOk && dt > 1e-4 ? Math.hypot(dx, dz) / dt : 0
    if (Math.hypot(dx, dz) > 1e-3) face += wrap(Math.atan2(dx, dz) - face) * Math.min(1, dt * 10)
    walkV += (Math.min(d, 3) - walkV) * Math.min(1, dt * 8)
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

  const ride = () => {
    const r = o.ctx.ride?.()
    return r && r.id === RIDE_ID ? r : null
  }

  return {
    get seated() {
      return seated
    },
    get handsUp() {
      return handsUp
    },
    get eyeM() {
      return eyeM
    },
    get seat() {
      return seat
    },
    setHandsUp(up) {
      handsUp = up
    },
    holdVisible(s) {
      holdS = Math.max(holdS, s)
      if (fig) holder.visible = true
    },
    step(dt, t) {
      holdS = Math.max(0, holdS - dt)
      seated = false
      focusOk = false
      eyeM = 0
      const r = ride()
      const st = r?.stage ?? null
      const on = st === 'seating' || st === 'ride' || st === 'landed' || st === 'unseating'
      if (!on || !r) {
        if (st !== 'landed') handsUp = false
        seat = null
        lastStage = st
        release()
        return
      }
      // 本趟座位：进 seating 那一刻按本窗停稳座舱定（同 seat.ts stormSeat）
      if (!seat || (st === 'seating' && lastStage !== 'seating'))
        seat = stormSlotSeat(stormBoardWindow(t, st), r.slot)
      lastStage = st
      seatMat(t, seat, M)
      P(0, B.eye.y, B.eye.z, seatEye)
      eyeM = seatEye.y - gy
      borrow()
      if (!fig) return
      restoreBones()
      P(0, -SIT_DROP, B.pelvis.z, seatRoot)
      M.decompose(v0, seatQ, v1)
      qSeat.copy(seatQ).multiply(qTurn)

      // 玩家位置（状态机摆的）离座位多近：转身坐下 / 起身
      const px = o.ctx.player.x
      const pz = o.ctx.player.z
      const d = Math.hypot(px - seatEye.x, pz - seatEye.z)
      const mounting = st === 'seating' || st === 'unseating'
      const k = mounting ? smooth(1 - d / MOUNT_M) : 1
      if (k < 1) {
        const feet = (host.pose?.().y ?? MLD_PARK_Y + gy) - MLD_PARK_Y
        placeWalk(dt, px, feet, pz, k <= 0.45)
        blendFresh = true
      }
      if (k > 0) {
        if (k < 1) {
          fig.root.position.lerpVectors(walkPos, seatRoot, k)
          fig.root.position.y += 0.15 * Math.sin(Math.PI * k)
          fig.root.quaternion.slerpQuaternions(qWalk, qSeat, smooth((k - 0.15) / 0.6))
        } else {
          fig.root.position.copy(seatRoot)
          fig.root.quaternion.copy(qSeat)
          v0.set(0, 0, 1).applyQuaternion(seatQ)
          face = Math.atan2(v0.x, v0.z)
          lastOk = false
        }
        if (k > 0.45) {
          fig.sit(seatedOnce ? dt : 0)
          seatedOnce = true
        }
        saveBones()
        poseSeated(dt, smooth((k - 0.5) / 0.5))
        seated = k >= 1
      } else saveBones()

      // 第一视角只缩头、身子留着（低头看得见自己和压杠）；抓拍出片强制整人
      const first =
        cam !== null && seated && cam.position.distanceTo(holder.localToWorld(v0.copy(seatEye))) < FIRST_NEAR_M
      const hide = first && holdS <= 0
      head?.scale.setScalar(hide ? 1e-3 : 1)
      holder.visible = true
      if (!hide && seated) {
        // 胸口 ≈ 骨盆上 0.42；让镜脚点 = 胸口 − 0.9
        P(0, B.pelvis.y + 0.42, B.pelvis.z, v0)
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
      if (!ride() || !seat) return null
      const m = seatMat(t + SHOT_LEAD_S, seat, MS)
      const eye = new THREE.Vector3(0, SHOT_UP, SHOT_OUT).applyMatrix4(m)
      const at = new THREE.Vector3(0, SHOT_AT_UP, 0.1).applyMatrix4(m)
      holder.updateWorldMatrix(true, false)
      holder.localToWorld(eye)
      holder.localToWorld(at)
      return {eye: [eye.x, eye.y, eye.z], at: [at.x, at.y, at.z], fovDeg: SHOT_FOV}
    },
    shotScoreAt(t) {
      if (!seat) return Infinity
      const m = seatMat(t, seat, MS)
      vo.set(0, B.eye.y, B.eye.z).applyMatrix4(m)
      const ey = vo.y - gy
      vo.setFromMatrixColumn(m, 2).normalize()
      return shotScore(vo.y, ey)
    },
    orbitYaw(t) {
      if (!seat || !ride()) return null
      seatMat(t, seat, MO)
      vo.setFromMatrixColumn(MO, 2)
      return Math.hypot(vo.x, vo.z) < 1e-3 ? null : Math.atan2(vo.x, vo.z)
    },
    dispose() {
      release()
      holder.removeFromParent()
    },
  }
}
