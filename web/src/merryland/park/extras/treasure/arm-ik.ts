/**
 * IDOK-644 V2 小游戏收尾二：本机握铲（L1 · THREE 数学，零 DOM；Node 单测 arm-ik.test.mjs 用假骨链验）。
 *
 * 宿主口子：`ParkPlayer.poseArms()`（park/player.ts）借出左右手臂链，本帧摆完下一帧宿主自动还原成动画姿态。
 * 这里做两骨 IK（世界系）：右手（下手）握在杆上、左手握顶上横把，肘往身体外后下方弯；
 * 够不着时手伸直指过去，再让铲子顺着右手挪到掌心——手和杆之间永远不留缝。
 * 方块小人只有肩枢轴一节：整条胳膊转过去指着握点。
 */

import * as THREE from 'three'
import type { ArmChain, ArmPair } from '../../player.ts'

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

/** 把腕摆到 wrist（够不着就伸直指过去），肘往 pole 那侧弯。 */
function solve(c: ArmChain, wrist: THREE.Vector3, pole: THREE.Vector3): void {
  const lower = c.lower!
  const hand = c.hand!
  c.upper.getWorldPosition(_s)
  lower.getWorldPosition(_e)
  hand.getWorldPosition(_w)
  const a = _s.distanceTo(_e)
  const b = _e.distanceTo(_w)
  _d.subVectors(wrist, _s)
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
  turnWorld(c.upper, _q)
  // 前臂：新肘→腕 转到 新肘→目标腕
  lower.getWorldPosition(_e)
  hand.getWorldPosition(_w)
  _a.copy(_s).addScaledVector(_d, d).sub(_e).normalize()
  _q.setFromUnitVectors(_b.subVectors(_w, _e).normalize(), _a)
  turnWorld(lower, _q)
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
