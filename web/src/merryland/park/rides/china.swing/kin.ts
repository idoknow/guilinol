/**
 * 疯狂秋千吊椅运动学（纯函数，设施画面 / 第一视角座位 / 飞鞋彩蛋同一套）。
 *
 * 吊椅局部系：原点 = 吊点，链沿 −y，座面朝 −z（= 前进方向），+x = 径向朝外。
 * 每把椅单独求外张角：tan f = ω²(R + L sin f) / (g + a_v)，a_v = 伞冠倾斜进动带来的吊点竖向加速度
 * （吊点高 h = R sin(tilt) sin(a − tiltDir)，a_v ≈ −R sin(tilt)(ω + ω_p)² sin(a − tiltDir)）→ 高侧外张小、低侧大，即「波浪」。
 * 后拖：角加速度 atan(R_h α / g) + 满速风阻 ≈ 2°；个体摆动 ±1°（乘客晃动）。停后回摆沿用 spec.swingState 的 flare。
 * 倒转幕 ω < 0：座椅朝向不变（乘客背飞），后拖 / 风阻随转向反号。
 */
import * as THREE from 'three'
import { SWING_RIG, swingState, type SwingState } from '../../lands/china/spec.ts'

const TAU = Math.PI * 2
const RPM = TAU / 60
const G = 9.81
/** 归一角速度（rad/s）= spec 里 SWING_WP（8.1 rpm）；speed 1 对应它。 */
export const SWING_W_PEAK = 8.1 * RPM
const PRECESS_W = SWING_RIG.precessRpm * RPM
/** 风阻后拖（rad，满速）。 */
const DRAG_TRAIL = 0.035
/** 外张角上限（rad）：防数值发散。 */
const FLARE_MAX = 0.8

/** 第一视角眼位（吊椅局部系）：座面 + 0.77 m，靠背前约 0.2 m。 */
export const SWING_EYE: readonly [number, number, number] = [0, -SWING_RIG.chainL + 0.8, 0.06]

/**
 * 玩家乘坐期间的御风操控状态（rides/china.swing/index.ts 逐帧写入，离座 / reset 归零）。
 * chair < 0 时所有函数与原始物理公式完全一致，不影响任何 NPC 与既定单测。
 */
export interface SwingPlayerCtrl {
  chair: number
  /** 主动压风外摆增量（rad，正 = 向外甩出冲外环，负 = 向内收拢）。 */
  flareBoost: number
  /** 主动压风侧倾角（rad，正 = 向外微倾）。 */
  rollLean: number
  /** 蓄力 / 腾云微抬（m）。 */
  liftBoost: number
  /** 冲刺前倾角（rad）。 */
  surgePitch: number
}

export const swingPlayerCtrl: SwingPlayerCtrl = {
  chair: -1,
  flareBoost: 0,
  rollLean: 0,
  liftBoost: 0,
  surgePitch: 0,
}

export function resetSwingPlayerCtrl(): void {
  swingPlayerCtrl.chair = -1
  swingPlayerCtrl.flareBoost = 0
  swingPlayerCtrl.rollLean = 0
  swingPlayerCtrl.liftBoost = 0
  swingPlayerCtrl.surgePitch = 0
}

export interface SwingLayout {
  /** 外圈 / 内圈座数（双档同 48 座，与 spec capacity 对齐）。 */
  readonly nOut: number
  readonly nIn: number
}

export function swingLayout(_desktop: boolean): SwingLayout {
  return { nOut: SWING_RIG.outer, nIn: SWING_RIG.inner }
}

/** 某一时刻伞冠整体状态（每帧求一次，各椅共用）。 */
export interface SwingFrame {
  t: number
  st: SwingState
  /** 角速度 / 角加速度（rad/s, rad/s²；带号，倒转为负）。 */
  w: number
  alpha: number
  /** 轮毂（吊点平面中心，设施局部系，y 为局部高）。 */
  readonly hub: THREE.Vector3
  /** 伞冠倾斜。 */
  readonly qt: THREE.Quaternion
}

const axis = new THREE.Vector3()

export function newSwingFrame(): SwingFrame {
  return { t: 0, st: swingState(0), w: 0, alpha: 0, hub: new THREE.Vector3(), qt: new THREE.Quaternion() }
}

export function swingFrame(t: number, out: SwingFrame = newSwingFrame()): SwingFrame {
  const st = swingState(t)
  const h = 0.05
  out.t = t
  out.st = st
  out.w = st.speed * st.dir * SWING_W_PEAK
  const sp1 = swingState(t + h)
  const sp0 = swingState(t - h)
  out.alpha = ((sp1.speed * sp1.dir - sp0.speed * sp0.dir) / (2 * h)) * SWING_W_PEAK
  out.hub.set(0, SWING_RIG.hubY + st.lift * SWING_RIG.lift, 0)
  axis.set(Math.cos(st.tiltDir), 0, -Math.sin(st.tiltDir))
  out.qt.setFromAxisAngle(axis, st.tilt)
  return out
}

/** 第 i 把椅的方位角、吊点半径。i < nOut 为外圈。 */
export function chairAngle(fr: SwingFrame, i: number, lay: SwingLayout): { a: number; R: number; outer: boolean } {
  const outer = i < lay.nOut
  const a = fr.st.angle + (outer ? i / lay.nOut : (i - lay.nOut + 0.5) / Math.max(1, lay.nIn)) * TAU
  return { a, R: outer ? SWING_RIG.outerR : SWING_RIG.innerR, outer }
}

/** 第 i 把椅的外张角（rad）与后拖角（rad，正 = 座椅落在前进方向后面）。 */
export function chairSwing(fr: SwingFrame, i: number, lay: SwingLayout): { flare: number; trail: number } {
  const { a, R, outer } = chairAngle(fr, i, lay)
  const L = SWING_RIG.chainL
  const st = fr.st
  const w = fr.w
  const sp = st.speed
  let f: number
  if (Math.abs(w) > 1e-3) {
    const wv = w + PRECESS_W
    const av = -R * Math.sin(st.tilt) * wv * wv * Math.sin(a - st.tiltDir)
    f = st.flare
    for (let k = 0; k < 4; k++) f = Math.atan((w * w * (R + L * Math.sin(f))) / (G + av))
  } else {
    // 停转回摆段：沿用 spec 的阻尼外张；内圈按半径比折算
    f = outer ? st.flare : Math.atan(Math.tan(st.flare) * ((SWING_RIG.innerR + L * Math.sin(st.flare)) / (SWING_RIG.outerR + L * Math.sin(st.flare))))
  }
  f += 0.012 * sp * Math.sin(1.3 * fr.t + i * 1.1)
  if (i === swingPlayerCtrl.chair && sp > 0.05) {
    f += swingPlayerCtrl.flareBoost * sp
    f = Math.min(FLARE_MAX + 0.22, Math.max(-0.2, f))
  } else {
    f = Math.min(FLARE_MAX, Math.max(-0.2, f))
  }
  const Rh = R + L * Math.sin(Math.max(0, f))
  const dir = st.dir
  let trail = Math.atan((Rh * fr.alpha) / G) + DRAG_TRAIL * sp * sp * dir + 0.018 * sp * Math.sin(1.7 * fr.t + i * 2.39)
  if (i === swingPlayerCtrl.chair && sp > 0.05) trail += swingPlayerCtrl.surgePitch * sp * dir
  return { flare: f, trail }
}

const piv = new THREE.Vector3()
const rz = new THREE.Matrix4()
const rx = new THREE.Matrix4()

/** 第 i 把椅在设施局部系（原点 = 设施中心地面，y 为局部高）的矩阵。 */
export function chairMatrix(fr: SwingFrame, i: number, lay: SwingLayout, out: THREE.Matrix4): THREE.Matrix4 {
  const { a, R } = chairAngle(fr, i, lay)
  const { flare, trail } = chairSwing(fr, i, lay)
  piv.set(R * Math.cos(a), 0, -R * Math.sin(a)).applyQuaternion(fr.qt).add(fr.hub)
  const sp = fr.st.speed
  const controlled = i === swingPlayerCtrl.chair && sp > 0.05
  if (controlled) piv.y += swingPlayerCtrl.liftBoost * sp
  out.makeRotationY(a)
  out.multiply(rz.makeRotationZ(flare + (controlled ? swingPlayerCtrl.rollLean * sp * 0.45 : 0)))
  out.multiply(rx.makeRotationX(-trail))
  out.setPosition(piv)
  return out
}

const tmpFr = newSwingFrame()
const tmpM = new THREE.Matrix4()

/**
 * 第 i 个座位的眼位与视线（设施局部系）。阶段二多座位接口：座位号 = 吊椅号。
 * fwd 写前进方向略向下（不必归一化）。
 */
export function seatPose(t: number, i: number, lay: SwingLayout, eye: THREE.Vector3, fwd: THREE.Vector3): void {
  swingFrame(t, tmpFr)
  chairMatrix(tmpFr, i, lay, tmpM)
  eye.set(SWING_EYE[0], SWING_EYE[1], SWING_EYE[2]).applyMatrix4(tmpM)
  fwd.set(0, -0.12, -1).transformDirection(tmpM)
}

/** 吊椅局部点 → 设施局部系（彩蛋取座面前沿用）。 */
export function chairPoint(t: number, i: number, lay: SwingLayout, local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  swingFrame(t, tmpFr)
  chairMatrix(tmpFr, i, lay, tmpM)
  return out.copy(local).applyMatrix4(tmpM)
}
