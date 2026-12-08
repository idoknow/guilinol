/**
 * IDOK-644 V2 小游戏收尾二：本机握铲（L1 · THREE 数学，零 DOM；Node 单测 arm-ik.test.mjs 用假骨链验）。
 *
 * 宿主口子：`ParkPlayer.poseArms()`（park/player.ts）借出左右手臂链，本帧摆完下一帧宿主自动还原成动画姿态。
 * 这里做两骨 IK（世界系）：右手（下手）握在杆上、左手握顶上横把，肘往身体外后下方弯；
 * 够不着时手伸直指过去，再让铲子顺着右手挪到掌心——手和杆之间永远不留缝。
 * 方块小人只有肩枢轴一节：整条胳膊转过去指着握点。
 */

import * as THREE from 'three'
import { LIMB_ARM_L, LIMB_ARM_R } from '../../life/guest-codes.ts'
import type { ArmChain, ArmPair, LegChain, TorsoChain } from '../../player.ts'

/**
 * 借骨记账（本机 poseArms / poseTorso 与寻宝 NPC 真身共用）：借出前记下局部 position + quaternion，restore() 原样还回。
 * 放这里而不是 player.ts：player.ts 带 TS 参数属性，Node 单测 import 不了；本机还原走的就是这份代码，单测直接覆盖。
 */
export interface BoneLease {
  /** 本轮借过几根。 */
  readonly size: number
  /** 记下 o 此刻的局部姿态（同一根本轮重复借只记第一次）。 */
  lend(o: THREE.Object3D): void
  /** 按借出逆序还原 position + quaternion，清空本轮（槽位复用，不分配）。 */
  restore(): void
}

export function createBoneLease(): BoneLease {
  const rest: { o: THREE.Object3D | null; p: THREE.Vector3; q: THREE.Quaternion }[] = []
  let n = 0
  return {
    get size() {
      return n
    },
    lend(o) {
      for (let i = 0; i < n; i++) if (rest[i]!.o === o) return
      const r = rest[n] ?? (rest[n] = { o: null, p: new THREE.Vector3(), q: new THREE.Quaternion() })
      r.o = o
      r.p.copy(o.position)
      r.q.copy(o.quaternion)
      n++
    },
    restore() {
      for (let i = n - 1; i >= 0; i--) {
        const r = rest[i]!
        r.o!.position.copy(r.p)
        r.o!.quaternion.copy(r.q)
        r.o = null
      }
      n = 0
    },
  }
}

/** 掌心 = 腕 → 指根这段的 0.6 处（没有指根骨就用腕）。 */
const PALM_K = 0.6
/** 右手在杆上可滑的候选握点（铲子局部 y，m，按优先序）：下手握点 0 往上 0.15 / 往下 0.3 都还在杆上。 */
const SLIDE: readonly number[] = [0, 0.05, 0.1, 0.15, -0.05, -0.1, -0.15, -0.2, -0.25, -0.3]
/** 握点离肩不超过这么多倍臂长就算够得着（留点弯肘）。 */
const COMFY = 0.94

const _s = new THREE.Vector3()
const _e = new THREE.Vector3()
const _w = new THREE.Vector3()
const _d = new THREE.Vector3()
const _p = new THREE.Vector3()
const _a = new THREE.Vector3()
const _b = new THREE.Vector3()
const _t = new THREE.Vector3()
const _wr = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _pq = new THREE.Quaternion()
const _wq = new THREE.Quaternion()

/** 骨骼在世界系里再转 q（左乘到它的世界朝向上），子骨跟着更新。 */
function turnWorld(o: THREE.Object3D, q: THREE.Quaternion): void {
  if (o.parent) o.parent.getWorldQuaternion(_pq)
  else _pq.identity()
  // world = P · L → q · P · L = P · (P⁻¹ q P) · L
  _wq.copy(_pq).invert().multiply(q).multiply(_pq)
  o.quaternion.premultiply(_wq)
  o.updateMatrixWorld(true)
}

/** 掌心世界位置。 */
export function palmOf(c: ArmChain, out: THREE.Vector3): THREE.Vector3 {
  if (!c.hand) return c.upper.localToWorld(out.set(0, -c.reach, 0))
  c.hand.getWorldPosition(out)
  if (c.tip) out.lerp(c.tip.getWorldPosition(_t), PALM_K)
  return out
}

/** 肩到掌心最远能伸多远（两骨 = 上臂 + 前臂 + 腕到掌心）。 */
export function armReach(c: ArmChain): number {
  if (!c.lower || !c.hand) return c.reach
  c.upper.getWorldPosition(_s)
  c.lower.getWorldPosition(_e)
  c.hand.getWorldPosition(_w)
  return _s.distanceTo(_e) + _e.distanceTo(_w) + palmOf(c, _a).distanceTo(_w)
}

/** 两骨 IK（世界系）：把 end 摆到 target（够不着就伸直指过去），中关节往 pole 那侧弯。 */
function solveTwoBone(
  upper: THREE.Object3D,
  lower: THREE.Object3D,
  end: THREE.Object3D,
  target: THREE.Vector3,
  pole: THREE.Vector3,
): void {
  upper.getWorldPosition(_s)
  lower.getWorldPosition(_e)
  end.getWorldPosition(_w)
  const a = _s.distanceTo(_e)
  const b = _e.distanceTo(_w)
  _d.subVectors(target, _s)
  const raw = _d.length()
  if (raw < 1e-5 || a < 1e-5 || b < 1e-5) return
  _d.divideScalar(raw)
  const d = Math.min(Math.max(raw, Math.abs(a - b) + 1e-3), (a + b) * 0.999)
  // 弯向：pole 去掉沿肩→腕方向的分量；退化时沿用当前肘的弯向
  _p.subVectors(pole, _s)
  _p.addScaledVector(_d, -_p.dot(_d))
  if (_p.lengthSq() < 1e-8) {
    _p.subVectors(_e, _s)
    _p.addScaledVector(_d, -_p.dot(_d))
  }
  if (_p.lengthSq() < 1e-8) return
  _p.normalize()
  const x = (a * a - b * b + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(0, a * a - x * x))
  // 上臂：肩→肘 转到 肩→新肘
  _a.copy(_s).addScaledVector(_d, x).addScaledVector(_p, h).sub(_s).normalize()
  _q.setFromUnitVectors(_b.subVectors(_e, _s).normalize(), _a)
  turnWorld(upper, _q)
  // 前臂：新肘→腕 转到 新肘→目标腕
  lower.getWorldPosition(_e)
  end.getWorldPosition(_w)
  _a.copy(_s).addScaledVector(_d, d).sub(_e).normalize()
  _q.setFromUnitVectors(_b.subVectors(_w, _e).normalize(), _a)
  turnWorld(lower, _q)
}

/** 把腕摆到 wrist（够不着就伸直指过去），肘往 pole 那侧弯。 */
function solve(c: ArmChain, wrist: THREE.Vector3, pole: THREE.Vector3): void {
  solveTwoBone(c.upper, c.lower!, c.hand!, wrist, pole)
}

/**
 * 掌心够到 target（两骨 IK；腕→掌心的偏移随前臂转，迭代 4 轮收敛到毫米级）。肘往 pole 那侧弯。
 * 一节（方块小人）：肩枢轴转到指着 target。返回掌心实际位置（写进 out）。
 */
export function reachArm(c: ArmChain, target: THREE.Vector3, pole: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  c.upper.updateWorldMatrix(true, true)
  if (!c.lower || !c.hand) {
    c.upper.getWorldPosition(_s)
    palmOf(c, _w)
    _q.setFromUnitVectors(_a.subVectors(_w, _s).normalize(), _b.subVectors(target, _s).normalize())
    turnWorld(c.upper, _q)
    return palmOf(c, out)
  }
  for (let k = 0; k < 4; k++) {
    // 腕目标 = 掌心目标 − 此刻腕→掌心的偏移
    c.hand.getWorldPosition(_w)
    _wr.copy(target).sub(palmOf(c, out).sub(_w))
    solve(c, _wr, pole)
  }
  return palmOf(c, out)
}

/** 手臂链上会被 IK 改的骨（还原 / 渐入渐出用）。 */
const bonesOf = (c: ArmChain, out: THREE.Object3D[]): THREE.Object3D[] => {
  out.length = 0
  out.push(c.upper)
  if (c.lower) out.push(c.lower)
  if (c.hand) out.push(c.hand)
  return out
}
const _rb: THREE.Object3D[] = []
const _lb: THREE.Object3D[] = []

const _m = new THREE.Matrix4()
const _g0 = new THREE.Vector3()
const _ax = new THREE.Vector3()
const _fw = new THREE.Vector3()
const _rt = new THREE.Vector3()
const _pole = new THREE.Vector3()
const _palm = new THREE.Vector3()
const _goal = new THREE.Vector3()
const _sh = new THREE.Vector3()

/**
 * 本机握铲：m = 铲子世界矩阵（局部 +y 朝把、原点 = 下手握点、handleY = 顶上横把），就地改；
 * heading = 身体朝向（脚底系，+z 前、右手 = −x）；w = 0..1 拔铲 / 收铲权重（跟铲子缩放一起渐入渐出）。
 * 右手先握杆（够得着的最近一段），掌心没贴上就让铲子挪过去；左手再去握横把。返回铲子被手挪了多远（m）。
 */
export function gripShovel(arms: ArmPair, heading: number, m: THREE.Matrix4, handleY: number, w: number): number {
  const k = Math.max(0, Math.min(1, w))
  if (k <= 0) return 0
  _fw.set(Math.sin(heading), 0, Math.cos(heading))
  _rt.set(-Math.cos(heading), 0, Math.sin(heading))
  const rb = bonesOf(arms.right, _rb)
  const lb = bonesOf(arms.left, _lb)
  for (let i = 0; i < rb.length; i++) _before[i]!.copy(rb[i]!.quaternion)
  for (let i = 0; i < lb.length; i++) _before[rb.length + i]!.copy(lb[i]!.quaternion)

  // 右手：杆上挑一段够得着的（下手握点优先，往把那头、再往铲头那头滑）
  arms.right.upper.updateWorldMatrix(true, true)
  arms.right.upper.getWorldPosition(_sh)
  _g0.setFromMatrixPosition(m)
  // 杆轴（世界，单位向量）与铲子缩放（拔铲 / 收铲时 < 1）
  _ax.setFromMatrixColumn(m, 1)
  const sc = _ax.length()
  if (sc < 1e-4) return 0
  _ax.divideScalar(sc)
  const ry = pick(_sh, armReach(arms.right) * COMFY, SLIDE, SLIDE.length, sc)
  _goal.copy(_g0).addScaledVector(_ax, ry * sc)
  // 肘往身体外、后、下弯
  _pole.copy(_sh).addScaledVector(_rt, 0.3).addScaledVector(_fw, -0.25)
  _pole.y -= 0.5
  reachArm(arms.right, _goal, _pole, _palm)
  blend(rb, 0, k)
  palmOf(arms.right, _palm)
  // 掌心没贴上杆（够不着 / 渐入中）：铲子顺着手挪过去
  _palm.sub(_goal)
  const shift = _palm.length()
  if (shift > 1e-3) {
    m.premultiply(_m.makeTranslation(_palm.x, _palm.y, _palm.z))
    _g0.setFromMatrixPosition(m)
  }

  // 左手：握顶上横把，够不着就顺杆往下握（不低于右手上方一拳）
  arms.left.upper.updateWorldMatrix(true, true)
  arms.left.upper.getWorldPosition(_sh)
  const lo = ry + LEFT_GAP
  let n = 0
  for (let y = handleY; y >= lo - 1e-6 && n < _ly.length; y -= 0.05) _ly[n++] = y
  const ly = n ? pick(_sh, armReach(arms.left) * COMFY, _ly, n, sc) : handleY
  _goal.copy(_g0).addScaledVector(_ax, ly * sc)
  _pole.copy(_sh).addScaledVector(_rt, -0.3).addScaledVector(_fw, -0.1)
  _pole.y -= 0.5
  reachArm(arms.left, _goal, _pole, _palm)
  // 够不着就别伸直抓空气：差得越多越退回动画原姿（差 ≤ LEFT_NEAR 全握，≥ LEFT_FAR 不摆，中间平滑过渡）
  // 方块小人是一节直棍：近处够得着时掌心会穿过握点，按「肩到握点超出臂长多少」算差
  const miss = arms.left.lower ? _palm.distanceTo(_goal) : _goal.distanceTo(_sh) - arms.left.reach
  const t = Math.max(0, Math.min(1, (miss - LEFT_NEAR) / (LEFT_FAR - LEFT_NEAR)))
  blend(lb, rb.length, k * (1 - t * t * (3 - 2 * t)))
  return shift
}

/** 左手离右手至少这么远（铲子局部 m）。 */
const LEFT_GAP = 0.15
/** 左手掌心离握点差这么多以内照握，超过 LEFT_FAR 整条左臂退回动画姿态（m）。 */
export const LEFT_NEAR = 0.04
export const LEFT_FAR = 0.12
const _ly: number[] = Array.from({ length: 12 }, () => 0)

/** 杆上候选握点（铲子局部 y，前 n 个，按优先序）里挑第一个离肩 ≤ reach 的；都够不着取最近的。sc = 铲子缩放。 */
function pick(sh: THREE.Vector3, reach: number, ys: readonly number[], n: number, sc: number): number {
  let best = ys[0] ?? 0
  let bestD = Infinity
  for (let i = 0; i < n; i++) {
    const y = ys[i]!
    const dd = _goal.copy(_g0).addScaledVector(_ax, y * sc).distanceTo(sh)
    if (dd <= reach) return y
    if (dd < bestD) {
      best = y
      bestD = dd
    }
  }
  return best
}

/** IK 前的骨骼朝向（两条臂最多 6 节）。 */
const _before = Array.from({ length: 6 }, () => new THREE.Quaternion())
const _qk = new THREE.Quaternion()

/** 渐入渐出：骨骼从 IK 前的姿态按 k 插到 IK 后。 */
function blend(bones: readonly THREE.Object3D[], at: number, k: number): void {
  if (k >= 1) return
  for (let i = 0; i < bones.length; i++) {
    const q = bones[i]!.quaternion
    // 先存 IK 后的姿态再覆盖（写成一句会先 copy 掉 q，变成自己插自己）
    _qk.copy(q)
    q.copy(_before[at + i]!).slerp(_qk, k)
  }
  bones[0]?.updateMatrixWorld(true)
}

export interface DigBend {
  pitch: number
  crouch: number
  twist: number
}
export const BEND_PITCH_MIN = 0.1 // rad，端铲时微俯
export const BEND_PITCH_MAX = 0.5 // rad，铲进去最深时
export const BEND_CROUCH_MIN = 0.02 // m
export const BEND_CROUCH_MAX = 0.12 // m
export const BEND_TWIST_MAX = 0.22 // rad，甩沙往右扭

/** 铲子姿态的 up（握点离地高，m）/ twist（往右甩，rad）→ 弯腰。握点越低腰弯越多蹲越低；甩沙上身跟着往右扭；w = 拔铲/收铲权重 0..1。写进 out 并返回 out。 */
export function digBend(up: number, twist: number, w: number, out: DigBend): DigBend {
  const k = Math.max(0, Math.min(1, w))
  if (k <= 0) {
    out.pitch = 0
    out.crouch = 0
    out.twist = 0
    return out
  }
  const depth = Math.max(0, Math.min(1, (0.95 - up) / (0.95 - 0.66)))
  const e = depth * depth * (3 - 2 * depth)
  out.pitch = (BEND_PITCH_MIN + (BEND_PITCH_MAX - BEND_PITCH_MIN) * e) * k
  out.crouch = (BEND_CROUCH_MIN + (BEND_CROUCH_MAX - BEND_CROUCH_MIN) * e) * k
  const tw = Math.max(-BEND_TWIST_MAX, Math.min(BEND_TWIST_MAX, twist * 0.35)) * k
  out.twist = tw === 0 ? 0 : tw
  return out
}

const _up = new THREE.Vector3(0, 1, 0)
const _bp = new THREE.Vector3()
const _bfw = new THREE.Vector3()
const _blt = new THREE.Vector3()
const _hip = new THREE.Vector3()
const _legPole = new THREE.Vector3()
const _qp = new THREE.Quaternion()
const _qt = new THREE.Quaternion()
const _qb = new THREE.Quaternion()
const _footCurQ = new THREE.Quaternion()
const _footFixQ = new THREE.Quaternion()
const _footP = [new THREE.Vector3(), new THREE.Vector3()] as const
const _footQ = [new THREE.Quaternion(), new THREE.Quaternion()] as const

/** 躯干弯腰 + 下蹲（世界系，免疫骨骼局部轴差异 / Armature 翻转）：骨盆世界 y 下移 crouch（只在有腿链时；没腿链 = 方块小人不下蹲），骨盆绕人物左轴前倾 pitch、绕竖轴往右扭 twist（有 spine 时骨盆分 35%、胸椎分 65%）；有腿链时两腿 IK 保两脚世界位置不动、脚掌世界朝向不变（膝往前弯）。 */
export function applyDigBody(torso: TorsoChain, heading: number, bend: DigBend): void {
  if (Math.abs(bend.pitch) <= 1e-5 && Math.abs(bend.crouch) <= 1e-5 && Math.abs(bend.twist) <= 1e-5) return
  torso.root.updateWorldMatrix(true, true)
  const legN = Math.min(torso.legs.length, 2)
  if (legN > 0) {
    for (let i = 0; i < legN; i++) {
      const foot = torso.legs[i]!.foot
      foot.getWorldPosition(_footP[i]!)
      foot.getWorldQuaternion(_footQ[i]!)
    }
    if (Math.abs(bend.crouch) > 1e-5) {
      torso.root.getWorldPosition(_bp)
      _bp.y -= bend.crouch
      if (torso.root.parent) torso.root.parent.worldToLocal(_bp)
      torso.root.position.copy(_bp)
      torso.root.updateMatrixWorld(true)
    }
  }
  _bfw.set(Math.sin(heading), 0, Math.cos(heading))
  _blt.set(Math.cos(heading), 0, -Math.sin(heading))
  const share = torso.spine ? 0.35 : 1
  if (Math.abs(bend.pitch) > 1e-5 || Math.abs(bend.twist) > 1e-5) {
    _qp.setFromAxisAngle(_blt, bend.pitch * share)
    _qt.setFromAxisAngle(_up, -bend.twist * share)
    _qb.multiplyQuaternions(_qt, _qp)
    turnWorld(torso.root, _qb)
    if (torso.spine) {
      _qp.setFromAxisAngle(_blt, bend.pitch * 0.65)
      _qt.setFromAxisAngle(_up, -bend.twist * 0.65)
      _qb.multiplyQuaternions(_qt, _qp)
      turnWorld(torso.spine, _qb)
    }
  }
  for (let i = 0; i < legN; i++) {
    const leg = torso.legs[i]!
    leg.upper.getWorldPosition(_hip)
    _legPole.copy(_hip).addScaledVector(_bfw, 0.6)
    _legPole.y -= 0.3
    solveTwoBone(leg.upper, leg.lower, leg.foot, _footP[i]!, _legPole)
    leg.foot.getWorldQuaternion(_footCurQ)
    _footFixQ.copy(_footQ[i]!).multiply(_footCurQ.invert())
    turnWorld(leg.foot, _footFixQ)
  }
}

/** 先弯腰（torso 为 null 跳过）再双手握铲；返回铲子被手挪了多远（同 gripShovel）。 */
export function gripShovelWithBody(
  arms: ArmPair,
  torso: TorsoChain | null,
  heading: number,
  m: THREE.Matrix4,
  handleY: number,
  w: number,
  bend: DigBend,
): number {
  if (torso && w > 0) applyDigBody(torso, heading, bend)
  return gripShovel(arms, heading, m, handleY, w)
}

export interface GlolRig {
  readonly arms: ArmPair
  readonly torso: TorsoChain | null
  readonly bones: readonly THREE.Object3D[]
}

const _rigCache = new WeakMap<THREE.Object3D, GlolRig | null>()
const boneBy = (root: THREE.Object3D, name: string): THREE.Object3D | null => root.getObjectByName(name) ?? null

/** 按主城 UE 骨名取：upperarm/lowerarm/hand/middle_01(没有用 index_01)_r|l、pelvis、spine_02、thigh/calf/foot_r|l；两臂不全 = null（缓存 null）。bones = 会被改的全部骨（借骨还原用）。 */
export function glolRigOf(instance: THREE.Object3D): GlolRig | null {
  if (_rigCache.has(instance)) return _rigCache.get(instance) ?? null
  const ur = boneBy(instance, 'upperarm_r')
  const lr = boneBy(instance, 'lowerarm_r')
  const hr = boneBy(instance, 'hand_r')
  const ul = boneBy(instance, 'upperarm_l')
  const ll = boneBy(instance, 'lowerarm_l')
  const hl = boneBy(instance, 'hand_l')
  if (!ur || !lr || !hr || !ul || !ll || !hl) {
    _rigCache.set(instance, null)
    return null
  }
  const arms: ArmPair = {
    right: { upper: ur, lower: lr, hand: hr, tip: boneBy(instance, 'middle_01_r') ?? boneBy(instance, 'index_01_r'), reach: 0 },
    left: { upper: ul, lower: ll, hand: hl, tip: boneBy(instance, 'middle_01_l') ?? boneBy(instance, 'index_01_l'), reach: 0 },
  }
  const pelvis = boneBy(instance, 'pelvis')
  let torso: TorsoChain | null = null
  const bones: THREE.Object3D[] = []
  if (pelvis) {
    const spine = boneBy(instance, 'spine_02')
    const tr = boneBy(instance, 'thigh_r')
    const cr = boneBy(instance, 'calf_r')
    const fr = boneBy(instance, 'foot_r')
    const tl = boneBy(instance, 'thigh_l')
    const cl = boneBy(instance, 'calf_l')
    const fl = boneBy(instance, 'foot_l')
    const legs: LegChain[] =
      tr && cr && fr && tl && cl && fl
        ? [
            { upper: tr, lower: cr, foot: fr },
            { upper: tl, lower: cl, foot: fl },
          ]
        : []
    torso = { root: pelvis, spine, legs }
    bones.push(pelvis)
    if (spine) bones.push(spine)
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i]!
      bones.push(leg.upper, leg.lower, leg.foot)
    }
  }
  bones.push(ur, lr, hr, ul, ll, hl)
  const rig: GlolRig = { arms, torso, bones }
  _rigCache.set(instance, rig)
  return rig
}

export interface BakedArms {
  readonly pivotR: THREE.Vector3
  readonly palmR: THREE.Vector3
  readonly pivotL: THREE.Vector3
  readonly palmL: THREE.Vector3
  readonly reachL: number
}

const _bakedCache = new WeakMap<THREE.BufferGeometry, BakedArms | null>()

/** 模板局部（实例矩阵之前）的两臂：枢轴 = 该肢码顶点的 aLimb.xyz，掌心 = 该肢码顶点里 y ≤ 最低 y + 0.07 的那些顶点平均；reachL = |palmL − pivotL|。按 geometry WeakMap 缓存（只算一次）；缺 position / aLimb 或缺任一臂 = null。position 可能是非索引，按顶点遍历即可（不看 index）。 */
export function bakedArmsOf(geo: THREE.BufferGeometry): BakedArms | null {
  if (_bakedCache.has(geo)) return _bakedCache.get(geo) ?? null
  const pos = geo.getAttribute('position')
  const limb = geo.getAttribute('aLimb')
  if (!pos || !limb || pos.count === 0 || limb.count < pos.count) {
    _bakedCache.set(geo, null)
    return null
  }
  let minYR = Infinity
  let minYL = Infinity
  let hasR = false
  let hasL = false
  const pivotR = new THREE.Vector3()
  const pivotL = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    const code = Math.floor(Math.floor(limb.getW(i) + 0.5) / 10)
    if (code === LIMB_ARM_R) {
      if (!hasR) {
        pivotR.set(limb.getX(i), limb.getY(i), limb.getZ(i))
        hasR = true
      }
      const y = pos.getY(i)
      if (y < minYR) minYR = y
    } else if (code === LIMB_ARM_L) {
      if (!hasL) {
        pivotL.set(limb.getX(i), limb.getY(i), limb.getZ(i))
        hasL = true
      }
      const y = pos.getY(i)
      if (y < minYL) minYL = y
    }
  }
  if (!hasR || !hasL) {
    _bakedCache.set(geo, null)
    return null
  }
  const palmR = new THREE.Vector3()
  const palmL = new THREE.Vector3()
  let nR = 0
  let nL = 0
  const capR = minYR + 0.07
  const capL = minYL + 0.07
  for (let i = 0; i < pos.count; i++) {
    const code = Math.floor(Math.floor(limb.getW(i) + 0.5) / 10)
    if (code === LIMB_ARM_R && pos.getY(i) <= capR) {
      palmR.x += pos.getX(i)
      palmR.y += pos.getY(i)
      palmR.z += pos.getZ(i)
      nR++
    } else if (code === LIMB_ARM_L && pos.getY(i) <= capL) {
      palmL.x += pos.getX(i)
      palmL.y += pos.getY(i)
      palmL.z += pos.getZ(i)
      nL++
    }
  }
  palmR.divideScalar(nR)
  palmL.divideScalar(nL)
  const out: BakedArms = { pivotR, palmR, pivotL, palmL, reachL: palmL.distanceTo(pivotL) }
  _bakedCache.set(geo, out)
  return out
}

/** mesh.ts mldLimbRot 的 JS 镜像：v ← mldRotZ(az) · mldRotX(ax) · v。就地改并返回 v。 */
export function limbRotate(v: THREE.Vector3, ax: number, az: number): THREE.Vector3 {
  const cx = Math.cos(ax)
  const sx = Math.sin(ax)
  const x1 = v.x
  const y1 = cx * v.y - sx * v.z
  const z1 = sx * v.y + cx * v.z
  const cz = Math.cos(az)
  const sz = Math.sin(az)
  v.x = cz * x1 - sz * y1
  v.y = sz * x1 + cz * y1
  v.z = z1
  return v
}

/** 近模弓步摆幅上限（rad）：腿 ±0.25 rad（两脚前后约 0.4 m）远看站稳弯腰铲；右臂前摆 0.2 rad。 */
export const BAKED_SWING_MAX = 0.25
/** 铲子绕右握点最多转这么多去够左掌心（rad）；真人近模实测 ≤ 0.38，甩沙那下杆甩得最开。 */
export const BAKED_ROT_MAX = 0.45
/** 朝向对齐最多转这么多（rad）。 */
export const BAKED_YAW_MAX = 0.5
/** 左掌心高过横把时铲子沿杆最多上滑（m，世界）。 */
const BAKED_SLIDE_MAX = 0.05

export interface BakedGrip {
  shift: number
  lgap: number
  raise: number
  swing: number
  rot: number
  yaw: number
}

const _instM = new THREE.Matrix4()
const _instW = new THREE.Matrix4()
const _instWInv = new THREE.Matrix4()
const _rotM = new THREE.Matrix4()
const _trM = new THREE.Matrix4()
const _pivotO = new THREE.Vector3()
const _rPalm = new THREE.Vector3()
const _rPt = new THREE.Vector3()
const _shiftV = new THREE.Vector3()
const _lPivotW = new THREE.Vector3()
const _lTargetW = new THREE.Vector3()
const _lTargetL = new THREE.Vector3()
const _lFullW = new THREE.Vector3()
const _lv = new THREE.Vector3()
const _rotAx = new THREE.Vector3()
const _r0 = new THREE.Vector3()
const _ld = new THREE.Vector3()
const _lu = new THREE.Vector3()
const _lPalm = new THREE.Vector3()
const _tmpV = new THREE.Vector3()
let _bestY = 0
let _aimX = 0
let _aimZ = 0

/** 角度包到 (−π, π]。 */
function wrapPi(a: number): number {
  let x = (a + Math.PI) % (Math.PI * 2)
  if (x <= 0) x += Math.PI * 2
  return x - Math.PI
}

function zeroBaked(out: BakedGrip): BakedGrip {
  out.shift = 0
  out.lgap = 0
  out.raise = 0
  out.swing = 0
  out.rot = 0
  out.yaw = 0
  return out
}

/** 杆上 [lo, handleY] 每 0.025 + 端点 handleY 搜最接近世界左臂长的握点；返回最小差并把握点写入 _bestY。 */
function leftBest(handleY: number, lo: number, sc: number, reachLW: number): number {
  let bestY = handleY
  let bestDiff = Infinity
  if (lo <= handleY + 1e-6) {
    for (let i = 0, y = lo; i < 256 && y <= handleY + 1e-6; i++, y = lo + i * 0.025) {
      const cy = Math.min(y, handleY)
      const diff = Math.abs(_lTargetW.copy(_g0).addScaledVector(_ax, cy * sc).distanceTo(_lPivotW) - reachLW)
      if (diff < bestDiff) {
        bestDiff = diff
        bestY = cy
      }
    }
  }
  const diffEnd = Math.abs(_lTargetW.copy(_g0).addScaledVector(_ax, handleY * sc).distanceTo(_lPivotW) - reachLW)
  if (diffEnd < bestDiff) {
    bestDiff = diffEnd
    bestY = handleY
  }
  _bestY = bestY
  return bestDiff
}

/** 求解左臂指向世界点 targetW 的 (ax, az)，结果写入 _aimX / _aimZ；退化时返回 false。 */
function aimLeft(ba: NonNullable<ReturnType<typeof bakedArmsOf>>, targetW: THREE.Vector3): boolean {
  _lTargetL.copy(targetW).applyMatrix4(_instWInv)
  _r0.subVectors(ba.palmL, ba.pivotL)
  _ld.subVectors(_lTargetL, ba.pivotL)
  if (!(_r0.lengthSq() > 1e-10 && _ld.lengthSq() > 1e-10)) return false
  _r0.normalize()
  _ld.normalize()
  const rho = Math.hypot(_r0.y, _r0.z)
  let ax = 0
  if (rho > 1e-6) {
    const phi = Math.atan2(_r0.z, _r0.y)
    const s = Math.asin(Math.max(-1, Math.min(1, _ld.z / rho)))
    const ax1 = wrapPi(s - phi)
    const ax2 = wrapPi(Math.PI - s - phi)
    ax = Math.abs(ax1) <= Math.abs(ax2) ? ax1 : ax2
  }
  _lu.copy(_r0)
  limbRotate(_lu, ax, 0)
  let az = 0
  if (Math.hypot(_lu.x, _lu.y) > 1e-6 && Math.hypot(_ld.x, _ld.y) > 1e-6) {
    az = wrapPi(Math.atan2(_ld.y, _ld.x) - Math.atan2(_lu.y, _lu.x))
  }
  _aimX = ax
  _aimZ = az
  return true
}

/**
 * 近模 NPC 握铲 v3（零分配）：坐姿（gait.y < −0.5）、w ≤ 0 或缺臂数据时原样不动、out 全清零；
 * 传入 face 时先绕实例原点竖直轴朝向对齐（|yaw| ≤ BAKED_YAW_MAX）；
 * 右手在 sw ∈ [0, BAKED_SWING_MAX]（≤ 0.25）等分 10 档取右掌心离杆轴最近的 sw* 写入 gait.x/y，再平移铲子使杆过右掌心；
 * 左手先在 [ry + LEFT_GAP, handleY] 搜候选握点并解全抬左掌心，若在右握点上方且残差 < LEFT_FAR 则绕右握点预转杆（≤ BAKED_ROT_MAX）并按需沿杆上滑（≤ 0.05 m），够不着则不转不滑；转杆后在最终杆上按旧法重找握点并抬臂；
 * 写 gait.z/w 并以最终矩阵与 gait 镜像计算 out.lgap，输出 out.shift / raise / swing / rot / yaw。
 */
export function gripBaked(
  mesh: THREE.InstancedMesh,
  gait: THREE.InstancedBufferAttribute,
  index: number,
  m: THREE.Matrix4,
  handleY: number,
  w: number,
  out: BakedGrip,
  face = NaN,
): BakedGrip {
  const k = Math.max(0, Math.min(1, w))
  if (k <= 0 || gait.getY(index) < -0.5) return zeroBaked(out)
  const ba = bakedArmsOf(mesh.geometry)
  if (!ba) return zeroBaked(out)
  _g0.setFromMatrixPosition(m)
  _ax.setFromMatrixColumn(m, 1)
  const sc = _ax.length()
  if (sc < 1e-4) return zeroBaked(out)
  _ax.divideScalar(sc)

  mesh.updateWorldMatrix(true, false)
  mesh.getMatrixAt(index, _instM)
  _instW.multiplyMatrices(mesh.matrixWorld, _instM)
  const instScale = _tmpV.setFromMatrixColumn(_instW, 1).length()
  if (instScale < 1e-4) return zeroBaked(out)
  _instWInv.copy(_instW).invert()

  // 朝向对齐：把铲子绕过实例世界原点的竖直轴转到实例当前朝向
  let yaw = 0
  if (Number.isFinite(face)) {
    _tmpV.setFromMatrixColumn(_instW, 2)
    const instHeading = Math.atan2(_tmpV.x, _tmpV.z)
    const dy = Math.max(-BAKED_YAW_MAX, Math.min(BAKED_YAW_MAX, wrapPi(instHeading - face))) * k
    if (Math.abs(dy) > 1e-9) {
      _pivotO.setFromMatrixPosition(_instW)
      _rotM.makeRotationY(dy)
      _m.makeTranslation(_pivotO.x, _pivotO.y, _pivotO.z)
        .multiply(_rotM)
        .multiply(_trM.makeTranslation(-_pivotO.x, -_pivotO.y, -_pivotO.z))
      m.premultiply(_m)
      _g0.setFromMatrixPosition(m)
      _ax.setFromMatrixColumn(m, 1).normalize()
      yaw = dy
    }
  }

  // 右臂前摆：sw 在 [0, BAKED_SWING_MAX] 等分 10 档，取右掌心离杆轴线垂直距离最小的（并列取小）
  let bestSw = 0
  let bestSwD2 = Infinity
  for (let i = 0; i < 10; i++) {
    const swi = (BAKED_SWING_MAX * i) / 9
    _rPalm.subVectors(ba.palmR, ba.pivotR)
    limbRotate(_rPalm, -0.8 * swi, 0)
    _rPalm.add(ba.pivotR).applyMatrix4(_instW)
    _tmpV.subVectors(_rPalm, _g0)
    _tmpV.addScaledVector(_ax, -_tmpV.dot(_ax))
    const d2 = _tmpV.lengthSq()
    if (d2 < bestSwD2 - 1e-12) {
      bestSwD2 = d2
      bestSw = swi
    }
  }
  const sw0 = Math.max(gait.getY(index), 0) * Math.sin(gait.getX(index))
  const swT = Math.max(0, sw0 + (bestSw - sw0) * k) // 走路负相位不混出负值（gait.y < −0.5 着色器当坐姿）
  gait.setX(index, Math.PI / 2)
  gait.setY(index, swT)
  gait.needsUpdate = true

  // 右掌心世界位（按着色器 mldRotX(-0.8·swT)），平移使杆过右掌心
  _rPalm.subVectors(ba.palmR, ba.pivotR)
  limbRotate(_rPalm, -0.8 * swT, 0)
  _rPalm.add(ba.pivotR).applyMatrix4(_instW)
  const ry = Math.max(-0.3, Math.min(0.15, _tmpV.subVectors(_rPalm, _g0).dot(_ax) / sc))
  _rPt.copy(_g0).addScaledVector(_ax, ry * sc)
  _shiftV.subVectors(_rPalm, _rPt).multiplyScalar(k)
  const shift = _shiftV.length()
  if (shift > 1e-9) {
    m.premultiply(_m.makeTranslation(_shiftV.x, _shiftV.y, _shiftV.z))
    _g0.setFromMatrixPosition(m)
  }

  // 左手预调：搜候选握点并解全抬掌心 Lf，全抬能转铲够着则绕右握点预转并按需上滑
  _lPivotW.copy(ba.pivotL).applyMatrix4(_instW)
  const reachLW = ba.reachL * instScale
  const lo = ry + LEFT_GAP
  let rot = 0

  leftBest(handleY, lo, sc, reachLW)
  if (aimLeft(ba, _lTargetW.copy(_g0).addScaledVector(_ax, _bestY * sc))) {
    _lFullW.subVectors(ba.palmL, ba.pivotL)
    limbRotate(_lFullW, _aimX, _aimZ)
    _lFullW.add(ba.pivotL).applyMatrix4(_instW)
    _rPt.copy(_g0).addScaledVector(_ax, ry * sc)
    _lv.subVectors(_lFullW, _rPt)
    const vDot = _lv.dot(_ax)
    if (vDot > 1e-6) {
      const vLen = _lv.length()
      const ang = Math.acos(Math.max(-1, Math.min(1, vDot / vLen)))
      const rotA = Math.min(ang, BAKED_ROT_MAX)
      const res = vLen * Math.sin(ang - rotA)
      if (res < LEFT_FAR) {
        _rotAx.crossVectors(_ax, _lv)
        const axLen = _rotAx.length()
        if (axLen >= 1e-9) {
          const rotK = rotA * k
          if (rotK > 1e-9) {
            _rotAx.divideScalar(axLen)
            _rotM.makeRotationAxis(_rotAx, rotK)
            _m.makeTranslation(_rPt.x, _rPt.y, _rPt.z)
              .multiply(_rotM)
              .multiply(_trM.makeTranslation(-_rPt.x, -_rPt.y, -_rPt.z))
            m.premultiply(_m)
            _g0.setFromMatrixPosition(m)
            _ax.setFromMatrixColumn(m, 1).normalize()
            rot = rotK
          }
        }
        // 左掌心高过横把时沿杆上滑
        const yL = _tmpV.subVectors(_lFullW, _g0).dot(_ax) / sc
        if (yL > handleY) {
          const slide = Math.min((yL - handleY) * sc, BAKED_SLIDE_MAX) * k
          if (slide > 1e-9) {
            m.premultiply(_m.makeTranslation(_ax.x * slide, _ax.y * slide, _ax.z * slide))
            _g0.setFromMatrixPosition(m)
          }
        }
      }
    }
  }

  // 转杆后在最终杆上按旧法重找握点并抬臂
  const z0 = gait.getZ(index)
  const w0 = gait.getW(index)
  let writeZ = z0
  let writeW = w0
  const bestDiff = leftBest(handleY, lo, sc, reachLW)
  const t = Math.max(0, Math.min(1, (bestDiff - LEFT_NEAR) / (LEFT_FAR - LEFT_NEAR)))
  const lw = k * (1 - t * t * (3 - 2 * t))
  if (lw > 0 && aimLeft(ba, _lTargetW.copy(_g0).addScaledVector(_ax, _bestY * sc))) {
    writeZ = z0 + (_aimX - 0.8 * swT - z0) * lw
    writeW = w0 + (_aimZ - w0) * lw
  }

  if (writeZ !== z0 || writeW !== w0) {
    gait.setZ(index, writeZ)
    gait.setW(index, writeW)
    gait.needsUpdate = true
  }

  _g0.setFromMatrixPosition(m)
  _ax.setFromMatrixColumn(m, 1).normalize()
  const wz = gait.getZ(index)
  const ww = gait.getW(index)
  _lPalm.subVectors(ba.palmL, ba.pivotL)
  limbRotate(_lPalm, 0.8 * swT + wz, ww)
  _lPalm.add(ba.pivotL).applyMatrix4(_instW)
  _tmpV.subVectors(_lPalm, _g0)
  _tmpV.addScaledVector(_ax, -_tmpV.dot(_ax))
  out.shift = shift
  out.lgap = _tmpV.length()
  out.raise = Math.abs(wz)
  out.swing = swT
  out.rot = rot
  out.yaw = yaw
  return out
}
