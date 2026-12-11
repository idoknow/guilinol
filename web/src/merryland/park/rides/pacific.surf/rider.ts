/**
 * 飞艇冲浪 · 玩家自己坐进船里（12-10 重做，照 dream.flying/rider.ts 精简）：
 * 上座后流程会藏起玩家身体（flow-session concealed），这里借出主城 GLOL 角色（host.lendFigure）坐到本座长凳上，
 * 否则换环绕视角 / 拍票根时自己的座位是空的。
 *
 * - 主城 sit 片段 + 骨盆实测对位到座面；两手平时抓前面的黄扶杆，坡沿到击水后举过头顶（激流勇进的经典动作）。
 * - 第一视角只藏头（看得见自己的手和腿）；拍照倒数 / 抓拍时整个人显形（holdVisible）。
 * - 不起动画循环：index.ts 的插件 step 里调 step()。
 */
import * as THREE from 'three'
import {MLD_PARK_Y} from '../../../contract.ts'
import type {TicketFrame} from '../../../photo/ticket-api.ts'
import {reachArm} from '../../extras/treasure/arm-ik.ts'
import type {GlolPlayerHandle} from '../../life/glol-people.ts'
import type {ModCtx} from '../../mods/host.ts'
import type {ArmChain} from '../../player.ts'
import {SURF_BAR_DZ, SURF_BAR_Y, SURF_EYE_Y, SURF_SEAT_TOP, SURF_SEATS, surfColX, surfRowZ} from './boat.ts'
import {surfBoatMatrix, surfLive} from './seat.ts'
import {SURF_T, surfU} from './timing.ts'

const RIDE_ID = 'pacific.surf'
/** 骨盆离座面、骨盆往靠背收（船局部 −z）。 */
const PELVIS_UP = 0.1
const PELVIS_Z = -0.08
/** 主城 sit 片段胯高（同木马 / 公交 / 高空飞翔）。 */
const SIT_DROP = 0.52
/** 相机离眼位这么近 = 第一视角（藏头）。 */
const FIRST_NEAR_M = 0.6
/** 举手：坡沿前 0.6 s 起、击水后 1.4 s 放下；过渡 0.35 s。 */
const HANDS_UP_FROM = SURF_T.brink - 0.6
const HANDS_UP_TO = SURF_T.splash + 1.4
const HANDS_K = 1 / 0.35

export interface SurfRider {
  readonly seated: boolean
  readonly firstPerson: boolean
  /** 抓拍 / 倒数时整个人显形 s 秒。 */
  holdVisible(s: number): void
  step(dt: number, t: number): void
  /** 手动拍照机位：船头前上方回看本座（世界坐标）。 */
  shotFrame(t: number): TicketFrame | null
  /** 本座眼位（世界坐标）；没坐着返回 null。 */
  eyeWorld(t: number, out: THREE.Vector3): THREE.Vector3 | null
  dispose(): void
}

type FigureHost = {
  lendFigure?: () => GlolPlayerHandle | null
  reclaimFigure?: () => void
  camera?: THREE.PerspectiveCamera
}

interface Bones {
  readonly pelvis: THREE.Object3D
  readonly head: THREE.Object3D | null
  readonly arms: readonly [ArmChain, ArmChain]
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
  const pelvis = get('pelvis')
  const r = arm('r')
  const l = arm('l')
  if (!pelvis || !r || !l) return null
  const all: THREE.Object3D[] = []
  for (const c of [r, l]) for (const b of [c.upper, c.lower, c.hand]) if (b) all.push(b)
  return {pelvis, head: get('head'), arms: [r, l], all}
}

const UP = new THREE.Vector3(0, 1, 0)

const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}

export function createSurfRider(o: {ctx: ModCtx; group: THREE.Group}): SurfRider {
  const host = o.ctx.player as unknown as FigureHost
  const cam = host.camera ?? null
  const holder = new THREE.Group()
  holder.name = 'pacific.surf-rider'
  holder.matrixAutoUpdate = false
  holder.visible = false
  o.group.add(holder)

  let fig: GlolPlayerHandle | null = null
  let bones: Bones | null = null
  let turn = Math.PI
  const restQ: THREE.Quaternion[] = []
  let seated = false
  let first = false
  let sitOnce = false
  let holdS = 0
  let up = 0

  const M = new THREE.Matrix4()
  const v0 = new THREE.Vector3()
  const v1 = new THREE.Vector3()
  const sh = new THREE.Vector3()
  const tgt = new THREE.Vector3()
  const pole = new THREE.Vector3()
  const outV = new THREE.Vector3()
  const pW = new THREE.Vector3()
  const pL = new THREE.Vector3()

  const slotOf = (): number => {
    const r = o.ctx.ride?.()
    return r && r.id === RIDE_ID ? ((Math.floor(r.slot) % SURF_SEATS) + SURF_SEATS) % SURF_SEATS : 0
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
    restQ.length = 0
    if (bones) for (const b of bones.all) restQ.push(b.quaternion.clone())
    sitOnce = false
  }
  const showHead = (on: boolean) => {
    if (bones?.head) bones.head.scale.setScalar(on ? 1 : 0.001)
  }
  const release = () => {
    if (!fig) return
    if (bones) for (let i = 0; i < bones.all.length; i++) bones.all[i]!.quaternion.copy(restQ[i]!)
    showHead(true)
    fig.root.removeFromParent()
    fig = null
    bones = null
    host.reclaimFigure?.()
    holder.visible = false
    seated = false
    first = false
  }

  /** 船局部 → 世界。 */
  const w = (x: number, y: number, z: number, out: THREE.Vector3) => holder.localToWorld(out.set(x, y, z))

  const placeArms = (x: number, z: number) => {
    if (!bones) return
    for (let i = 0; i < 2; i++) {
      // i 0 = 人物右手：人面朝 +z，右手在 −x
      const e = i === 0 ? -1 : 1
      const c = bones.arms[i]!
      c.upper.getWorldPosition(sh)
      // 抓杆点 / 举手点（船局部）按 up 混合
      const gx = x + e * 0.2
      const ux = x + e * 0.24
      const k = smooth(up)
      w(gx + (ux - gx) * k, SURF_BAR_Y + (1.98 - SURF_BAR_Y) * k, z + SURF_BAR_DZ + (0.12 - SURF_BAR_DZ) * k, tgt)
      w(x + e * 0.55, SURF_SEAT_TOP + 0.35 + 0.5 * k, z - 0.15, pole)
      reachArm(c, tgt, pole, outV)
    }
  }

  return {
    get seated() {
      return seated
    },
    get firstPerson() {
      return first
    },
    holdVisible(s) {
      holdS = Math.max(holdS, s)
      if (fig) showHead(true)
    },
    step(dt, t) {
      holdS = Math.max(0, holdS - dt)
      const r = o.ctx.ride?.()
      const st = r && r.id === RIDE_ID ? r.stage : null
      const on = st === 'seating' || st === 'ride' || st === 'landed'
      const b = surfLive.boat
      if (!on || b < 0 || !surfBoatMatrix(t, b, M)) {
        release()
        return
      }
      borrow()
      if (!fig) return
      holder.matrix.copy(M)
      holder.matrixWorldNeedsUpdate = true
      holder.visible = true
      holder.updateMatrixWorld(true)

      const slot = slotOf()
      const x = surfColX(slot % 4)
      const z = surfRowZ(Math.floor(slot / 4))
      if (bones) for (let i = 0; i < bones.all.length; i++) bones.all[i]!.quaternion.copy(restQ[i]!)
      fig.root.position.set(x, SURF_SEAT_TOP - SIT_DROP, z + PELVIS_Z)
      // 船头 = +z：面朝 −z 的模型（turn = π）转半圈
      fig.root.quaternion.setFromAxisAngle(UP, turn)
      fig.sit(sitOnce ? dt : 0)
      sitOnce = true
      // 骨盆实测对位到座面
      if (bones) {
        fig.root.updateMatrixWorld(true)
        holder.worldToLocal(bones.pelvis.getWorldPosition(pW))
        pL.set(x, SURF_SEAT_TOP + PELVIS_UP, z + PELVIS_Z)
        fig.root.position.add(pL.sub(pW))
        fig.root.updateMatrixWorld(true)
      }
      // 举手：坡沿到击水后
      const u = surfU(t, b)
      const wantUp = st === 'ride' && u >= HANDS_UP_FROM && u < HANDS_UP_TO ? 1 : 0
      up += Math.sign(wantUp - up) * Math.min(Math.abs(wantUp - up), dt * HANDS_K)
      placeArms(x, z)
      seated = true

      w(x, SURF_EYE_Y, z, v0)
      first = cam !== null && cam.position.distanceTo(v0) < FIRST_NEAR_M
      showHead(!first || holdS > 0)
    },
    shotFrame(t) {
      const b = surfLive.boat
      if (!seated || b < 0 || !surfBoatMatrix(t, b, M)) return null
      const slot = slotOf()
      const x = surfColX(slot % 4)
      const z = surfRowZ(Math.floor(slot / 4))
      // 船头前上方 2 m、高过前排头顶，回看本座胸口
      const eye = new THREE.Vector3(x * 0.6, 2.7, Math.max(z + 2.1, 2.6)).applyMatrix4(M)
      const at = new THREE.Vector3(x, SURF_EYE_Y - 0.25, z).applyMatrix4(M)
      const dist = eye.distanceTo(at)
      const fovDeg = THREE.MathUtils.radToDeg(2 * Math.atan(1.25 / dist))
      return {
        eye: [eye.x, eye.y + MLD_PARK_Y, eye.z],
        at: [at.x, at.y + MLD_PARK_Y, at.z],
        fovDeg: Math.max(30, Math.min(55, fovDeg)),
      }
    },
    eyeWorld(t, out) {
      const b = surfLive.boat
      if (!seated || b < 0 || !surfBoatMatrix(t, b, M)) return null
      const slot = slotOf()
      return out.set(surfColX(slot % 4), SURF_EYE_Y, surfRowZ(Math.floor(slot / 4))).applyMatrix4(M)
    },
    dispose() {
      release()
      holder.removeFromParent()
    },
  }
}
