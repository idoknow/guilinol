/**
 * 票根人像机位（12-09 v2）：快门那一刻人物转身面向镜头、挥手，摄影师站到当前视线同一方位的平视长焦位，
 * 人从头到脚入画、背景地标压在身后（photo/plan.ts PORTRAIT）。
 *
 * - 只在出片那一次同步渲染期间生效：相机位姿 / 视角、人物朝向 / 可见性画完原样还原；手臂由宿主下一帧动画前自动还原（poseArms）。
 * - 人前方被占地（墙、设施）/ 地形 / 游客挡住就近站，视角放宽保持人一样大；近到 minD 以内不换机位，只转身面向当前镜头。
 * - 乘坐 / 排队走线 / 换场中（脚本控位、藏人）不动：身体朝向归乘坐流程管。
 * - 随身件（手里的气球、佩戴的宠物 / 彩绸）随身体刚体转过来；转完仍在人前（挡脸）就镜像到身后（carryAlong）；
 *   牵气球的右手不动，改左手挥。
 * - 返回对焦距离（镜头到胸口），景深见 photo/lens.ts。
 */
import * as THREE from 'three'
import {floorAt, insideObstacle} from '../collision.ts'
import {MLD_PARK_Y, MLD_PLAYER} from '../contract.ts'
import {reachArm} from '../park/extras/treasure/arm-ik.ts'
import type {ParkScene} from '../park/index.ts'
import {PORTRAIT, cropFor, portraitAim, portraitIdeal, viewFovFor} from './plan.ts'
import type {TicketFrame} from './ticket-api.ts'

export type PortraitMode = 'portrait' | 'face' | 'group' | 'off'

const STEP = 0.25
const _sh = new THREE.Vector3()
const _goal = new THREE.Vector3()
const _pole = new THREE.Vector3()
const _palm = new THREE.Vector3()
const _hit = {x: 0, z: 0}
const _q0 = new THREE.Quaternion()
const _q1 = new THREE.Quaternion()
const _pv = new THREE.Vector3()
const _kn = new THREE.Vector3()
const _c = new THREE.Vector3()
const _a = new THREE.Matrix4()
const _t = new THREE.Matrix4()
const _inv = new THREE.Matrix4()
const _m = new THREE.Matrix4()
/** 离人这么近（水平，米）的气球件算「手里的」，更远的是正在放飞的。 */
const HELD_R = 4
/** 佩戴件（宠物 / 彩绸）离人这么近才算本机的（别人的宠物不动）。 */
const WEAR_R = 2.2

/** 人前方（朝 dx, dz）机位能站多远：撞到占地 / 地形高过机位 / 游客就退回半步。 */
function freeDistance(park: ParkScene, fx: number, fy: number, fz: number, dx: number, dz: number): number {
  const p = park.player
  const far = portraitIdeal() + 0.4
  for (let s = 0.75; s <= far; s += STEP) {
    const x = fx + dx * s
    const z = fz + dz * s
    if (insideObstacle(x, z, MLD_PLAYER.camRadius)) return s - 0.45
    if (MLD_PARK_Y + floorAt(x, z) > fy + PORTRAIT.eye - 0.35) return s - 0.45
    if (s > 1.1 && p.solidPeople?.(x, z, 0.3, _hit)) return s - 0.7
  }
  return far
}

/** 一只手举到脸侧挥手（两骨 IK；方块小人整条胳膊指过去）。默认右手，右手牵着气球就用左手。 */
function wave(park: ParkScene, heading: number, side: 'right' | 'left'): void {
  const arms = park.player.poseArms()
  if (!arms) return
  const c = arms[side]
  const fx = Math.sin(heading)
  const fz = Math.cos(heading)
  // 人物右手 = 局部 −x → 世界 (−cos h, 0, sin h)；左手反号
  const sg = side === 'right' ? 1 : -1
  const rx = -Math.cos(heading) * sg
  const rz = Math.sin(heading) * sg
  c.upper.updateWorldMatrix(true, false)
  c.upper.getWorldPosition(_sh)
  _goal.set(_sh.x + rx * 0.22 + fx * 0.12, _sh.y + 0.36, _sh.z + rz * 0.22 + fz * 0.12)
  _pole.set(_sh.x + rx * 0.6 - fx * 0.05, _sh.y - 0.3, _sh.z + rz * 0.6 - fz * 0.05)
  reachArm(c, _goal, _pole, _palm)
}

/** 物件世界中心：柔绳 / 彩绸是世界坐标顶点（物体本身单位变换），取包围球心。 */
function centerOf(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  if (o instanceof THREE.Mesh && (o.name === 'mld-balloon-rope' || o.name === 'mld-wear-ribbon')) {
    o.geometry.computeBoundingSphere()
    return out.copy(o.geometry.boundingSphere?.center ?? out.set(0, 0, 0)).applyMatrix4(o.matrixWorld)
  }
  return o.getWorldPosition(out)
}

/** 一组一起动的随身件：objs 全部跟着变换，probe 判前后，pivot = 镜像面经过的点（转身后的世界坐标）。 */
interface CarrySet {
  readonly objs: THREE.Object3D[]
  readonly probe: THREE.Object3D[]
  readonly pivot: THREE.Vector3
}

const near = (o: THREE.Object3D, p: THREE.Vector3, r: number) => {
  centerOf(o, _c)
  return Math.hypot(_c.x - p.x, _c.z - p.z) < r
}

/**
 * 随身件随人转身（q0 = 转身前人物世界朝向，dx, dz = 人 → 镜头）：
 * - 手里的气球（park/extras/eggs/balloon.ts）：整束一组，镜像面过绳结（绳还系在手上）；
 * - 本机佩戴（park/extras/eggs/wear.ts）：宠物镜像面过人身竖轴，彩绸过后颈挂点。
 * 先绕人竖轴刚体转 Δ（与身体同转）；转完这组探针合计仍在人前（挡人）就镜像到身后。返回还原和手里有没有气球。
 */
function carryAlong(
  park: ParkScene,
  av: THREE.Object3D,
  q0: THREE.Quaternion,
  dx: number,
  dz: number,
): {readonly restore: () => void; readonly balloons: boolean} | null {
  const broot = park.scene.getObjectByName('mld-balloon-root')
  const knot = broot?.getObjectByName('mld-balloon-knot')
  const wroot = park.scene.getObjectByName('mld-wear-root')
  const balloons = !!(broot && knot?.visible)
  if (!balloons && !wroot) return null
  av.getWorldPosition(_pv)
  av.getWorldQuaternion(_q1)
  // A0 = T(p)·Δ·T(−p)，Δ = q1·q0⁻¹
  _a.makeTranslation(_pv.x, _pv.y, _pv.z)
    .multiply(_t.makeRotationFromQuaternion(_q1.multiply(_q0.copy(q0).invert())))
    .multiply(_t.makeTranslation(-_pv.x, -_pv.y, -_pv.z))
  const sets: CarrySet[] = []
  if (balloons && broot && knot) {
    broot.updateWorldMatrix(true, true)
    const objs = broot.children.filter(o => o.visible && o.name !== 'mld-balloon-fx' && near(o, _pv, HELD_R))
    const probe = objs.filter(o => o !== knot && o.name !== 'mld-balloon-rope')
    sets.push({objs, probe, pivot: _kn.setFromMatrixPosition(knot.matrixWorld).applyMatrix4(_a).clone()})
  }
  if (wroot) {
    wroot.updateWorldMatrix(true, true)
    for (const o of wroot.children) {
      const rib = o.name === 'mld-wear-ribbon'
      if (!o.visible || !(rib || o.name.startsWith('mld-wear-pet-')) || !near(o, _pv, WEAR_R)) continue
      const pivot = _pv.clone()
      if (rib) pivot.set(_pv.x - dx * 0.14, _pv.y, _pv.z - dz * 0.14)
      sets.push({objs: [o], probe: [o], pivot})
    }
  }
  const saved: (readonly [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3])[] = []
  for (const set of sets) {
    let front = 0
    for (const o of set.probe) {
      centerOf(o, _c).applyMatrix4(_a)
      front += (_c.x - set.pivot.x) * dx + (_c.z - set.pivot.z) * dz
    }
    _m.copy(_a)
    if (front > 0) {
      const k = set.pivot
      // 过 pivot、法线 (dx, 0, dz) 的竖直面镜像
      _t.set(1 - 2 * dx * dx, 0, -2 * dx * dz, 0, 0, 1, 0, 0, -2 * dx * dz, 0, 1 - 2 * dz * dz, 0, 0, 0, 0, 1)
      _m.premultiply(_inv.makeTranslation(-k.x, -k.y, -k.z))
        .premultiply(_t)
        .premultiply(_inv.makeTranslation(k.x, k.y, k.z))
    }
    for (const o of set.objs) {
      const parent = o.parent
      if (!parent) continue
      saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()])
      _inv.copy(parent.matrixWorld).invert()
      _t.multiplyMatrices(_m, o.matrixWorld).premultiply(_inv)
      _t.decompose(o.position, o.quaternion, o.scale)
      o.updateMatrixWorld(true)
    }
  }
  return {
    balloons,
    restore() {
      for (const [o, pos, q, sc] of saved) {
        o.position.copy(pos)
        o.quaternion.copy(q)
        o.scale.copy(sc)
        o.updateMatrixWorld(true)
      }
    },
  }
}

/**
 * 摆好人像机位（同步）；返回还原函数（必须在同一段同步代码里、出片后立刻调用）。
 * view = 画面 CSS 尺寸（同 shootPhoto 的取景口径）。
 */
export function framePortrait(
  park: ParkScene,
  view: THREE.Vector2,
): {readonly mode: PortraitMode; readonly focus: number; restore(): void} {
  const p = park.player
  const cam = park.camera
  const av = p.avatar
  if (p.concealed || p.puppeted || p.autoWalking) return {mode: 'off', focus: 0, restore() {}}
  const pos = cam.position.clone()
  const quat = cam.quaternion.clone()
  const fov = cam.fov
  const rotY = av.rotation.y
  const vis = av.visible
  let carried: ReturnType<typeof carryAlong> = null
  const restore = () => {
    carried?.restore()
    cam.position.copy(pos)
    cam.quaternion.copy(quat)
    cam.fov = fov
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    av.rotation.y = rotY
    av.visible = vis
    av.updateMatrixWorld(true)
  }
  const fx = av.position.x
  const fy = av.position.y
  const fz = av.position.z
  // 摄影师方位 = 当前镜头的水平方位（玩家取的背景不变）
  let dx = cam.position.x - fx
  let dz = cam.position.z - fz
  const len = Math.hypot(dx, dz)
  if (len < 0.3) {
    dx = Math.sin(p.yaw)
    dz = Math.cos(p.yaw)
  } else {
    dx /= len
    dz /= len
  }
  const heading = Math.atan2(dx, dz)
  const aim = portraitAim(freeDistance(park, fx, fy, fz, dx, dz))
  av.updateWorldMatrix(true, false)
  av.getWorldQuaternion(_q0)
  av.rotation.y = heading
  av.visible = true
  av.updateMatrixWorld(true)
  carried = carryAlong(park, av, _q0, dx, dz)
  if (aim) {
    const cx = fx + dx * aim.d
    const cz = fz + dz * aim.d
    cam.position.set(cx, Math.max(fy + PORTRAIT.eye, MLD_PARK_Y + floorAt(cx, cz) + 0.45), cz)
    cam.rotation.set(aim.pitch, heading + aim.yaw, 0, 'YXZ')
    const crop = cropFor(view.x, view.y)
    cam.fov = THREE.MathUtils.radToDeg(viewFovFor(aim.fov, view.y, crop.h))
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
  }
  av.updateMatrixWorld(true)
  wave(park, heading, carried?.balloons ? 'left' : 'right')
  // 对焦距离 = 镜头到人胸口（景深 photo/lens.ts）
  const focus = Math.hypot(cam.position.x - fx, cam.position.y - (fy + 1.1), cam.position.z - fz)
  return {mode: aim ? 'portrait' : 'face', focus, restore}
}

/**
 * 玩法指定的固定机位（合影打卡：从木箱相机拍整排人）：相机落到 f.eye 看 f.at，票面照片竖直视角 f.fovDeg；
 * 本机人物转身面向镜头挥手（随身件同人像机位处理）。同 framePortrait：同步摆好、出片后立刻还原。
 */
export function frameFixed(
  park: ParkScene,
  view: THREE.Vector2,
  f: TicketFrame,
): {readonly mode: PortraitMode; readonly focus: number; restore(): void} {
  const p = park.player
  const cam = park.camera
  const av = p.avatar
  const pos = cam.position.clone()
  const quat = cam.quaternion.clone()
  const fov = cam.fov
  const rotY = av.rotation.y
  const vis = av.visible
  let carried: ReturnType<typeof carryAlong> = null
  const restore = () => {
    carried?.restore()
    cam.position.copy(pos)
    cam.quaternion.copy(quat)
    cam.fov = fov
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    av.rotation.y = rotY
    av.visible = vis
    av.updateMatrixWorld(true)
  }
  cam.position.set(f.eye[0], f.eye[1], f.eye[2])
  cam.lookAt(f.at[0], f.at[1], f.at[2])
  const crop = cropFor(view.x, view.y)
  cam.fov = THREE.MathUtils.radToDeg(viewFovFor(THREE.MathUtils.degToRad(f.fovDeg), view.y, crop.h))
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld()
  if (!p.concealed && !p.puppeted) {
    const fx = av.position.x
    const fz = av.position.z
    const len = Math.hypot(f.eye[0] - fx, f.eye[2] - fz)
    if (len > 0.3) {
      const dx = (f.eye[0] - fx) / len
      const dz = (f.eye[2] - fz) / len
      const heading = Math.atan2(dx, dz)
      av.updateWorldMatrix(true, false)
      av.getWorldQuaternion(_q0)
      av.rotation.y = heading
      av.visible = true
      av.updateMatrixWorld(true)
      carried = carryAlong(park, av, _q0, dx, dz)
      av.updateMatrixWorld(true)
      wave(park, heading, carried?.balloons ? 'left' : 'right')
    }
  }
  const focus = Math.hypot(f.eye[0] - f.at[0], f.eye[1] - f.at[1], f.eye[2] - f.at[2])
  return {mode: 'group', focus, restore}
}
