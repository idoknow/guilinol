/**
 * IDOK-644 全园出站口三辊闸动态转子：约 22 个出口共用 1 个 InstancedMesh（1 Draw Call）。
 *
 * 经典斜轴三辊闸机械几何（转子局部系，轴心在闸机局部 (-0.56, 0.86, 0)，spec.y = mazeFloorY(x, z) 由接线方传入）：
 * - 转轴 u = normalize(1, -1, 0)（XY 平面内精确 45° 斜向下指入通道，使垂直下沉幅值 |ux·uy| = 0.50 达极大值）；
 * - 基准杆 arm0 = (1, 0, 0)，三杆与转轴夹角 45°，静止格 angle = k·2π/3 时恰有一杆水平横挡通道
 *   （-0.56 → +0.12，高 0.86），另两杆沿机箱侧下方 35cm 高度对称收拢，不侵入通道；
 * - angle 正向增加时 u × arm0 = (0, 0, +0.707)：d = 0 时恰转 60°（对称 V 字），前杆向前下压至 z = +0.42 m、
 *   后杆尚在 z = -0.42 m 远低于腰际，前后双向均留 ≥ 24 cm 净空不穿身；走到 d = +0.45 m 时后杆刚好锁满 120° 复位。
 *
 * 状态机（createTurnstileState / stepTurnstileState / triggerTurnstileBlock）零 THREE，可 Node 单测：
 * 顺向通行者按沿出站方向投影 d 实时驱动转过一格（同一人只计一格），逆行硬推触发 -0.11 rad 卡滞微震弹性回零。
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { ToonSet } from '../style/toon.ts'

export interface ExitTurnstileSpec {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly z: number
  /** 出站朝向（局部 +z = (sin yaw, cos yaw) 为允许出站方向）。 */
  readonly yaw: number
}

export interface TurnstileActor {
  readonly id: number
  readonly x: number
  readonly z: number
}

export interface ExitTurnstilesHandle {
  readonly mesh: THREE.InstancedMesh
  readonly count: number
  /** 每帧更新：传入玩家与附近地面活跃 NPC 列表，自动检测顺向出站并旋转对应三辊闸。 */
  step(dt: number, playerX: number, playerZ: number, npcs?: readonly TurnstileActor[], onTurn?: (dist: number) => void): void
  /** 玩家在外部试图逆行撞向某个出口闸时调用：触发对应闸机 6° 卡滞回弹震动。 */
  bumpBlocked(labelOrX: string | number, z?: number, onLock?: () => void): void
  /** 获取某出站口当前转子角度（调试/单测用）。 */
  angleOf(id: string): number
  dispose(): { geometries: number; materials: number }
}

/** 纯状态机单步推进（零 THREE，可 Node 单测）。 */
export interface TurnstileState {
  stepIndex: number
  angle: number
  vel: number
  jiggle: number
  jiggleVel: number
  cooldown: number
  /** 正在通过的人：actorId -> 上一帧投影 d 与是否已计步 */
  readonly passers: Map<number, { prevD: number; pushed: boolean; baseStep: number }>
}

// ── 机械常量 ────────────────────────────────────────────────────────────

/** 一格 = 120°。 */
const STEP = (Math.PI * 2) / 3
/** 转子轴心（闸机局部系）：机箱右侧面 x = -0.59，轴心略探出。 */
const HUB_X = -0.56
const HUB_Y = 0.86
const ARM_LEN = 0.68
const ARM_R = 0.022
/** 音效 / 卡滞触发冷却（s）。 */
const COOLDOWN_S = 0.25
/** 逆行硬推卡滞冲击（rad，约 -6°）。 */
const JIGGLE_IMPULSE = -0.11
/** 通行走廊：沿出站方向 d 与横向 u 的占用窗口（m）。 */
const LANE_HALF_W = 0.85
const D_NEAR_MIN = -1.15
const D_NEAR_MAX = 0.95
const D_PUSH_START = -0.35
const D_RELEASE = 0.72
/** 对称通行进度 p = clamp((d + 0.45) / 0.90, 0, 1)：d=-0.45 触杆起转，d=0 时恰转 60°（前杆在 +0.42 m 下压、后杆在 -0.42 m 未升起，绝不顶臀穿腰），d=+0.45 后杆锁满 120° 复位。 */
const P_OFFSET = 0.45
const P_SPAN = 0.90

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

export function createTurnstileState(): TurnstileState {
  return { stepIndex: 0, angle: 0, vel: 0, jiggle: 0, jiggleVel: 0, cooldown: 0, passers: new Map() }
}

/**
 * 单步推进一个出站口的纯状态机。返回本帧是否触发了新的一格放行（供音效，0.25 s 冷却在状态内）。
 * gate.fx/fz = 出站方向单位向量 (sin yaw, cos yaw)。
 */
export function stepTurnstileState(
  st: TurnstileState,
  gate: { readonly x: number; readonly z: number; readonly fx: number; readonly fz: number },
  actors: readonly TurnstileActor[],
  dt: number,
): boolean {
  const h = Math.min(Math.max(dt, 0), 0.05)
  st.cooldown = Math.max(0, st.cooldown - h)
  let turned = false
  for (const a of actors) {
    const dx = a.x - gate.x
    const dz = a.z - gate.z
    const d = dx * gate.fx + dz * gate.fz
    const u = dx * gate.fz - dz * gate.fx
    const rec = st.passers.get(a.id)
    if (Math.abs(u) > LANE_HALF_W || d < D_NEAR_MIN || d > D_NEAR_MAX) {
      if (rec) st.passers.delete(a.id)
      continue
    }
    if (!rec) {
      // 只登记从站内（d < -0.05）走近的人：凭空出现在通道里 / 外侧的不放行。
      if (d < D_PUSH_START) st.passers.set(a.id, { prevD: d, pushed: false, baseStep: st.stepIndex })
      continue
    }
    if (d > D_RELEASE) {
      // 走完离闸：解除占用，锁定到已计步的 stepIndex（没推完就退回的由弹簧回锁）。
      st.passers.delete(a.id)
      continue
    }
    if (!rec.pushed) {
      if (rec.prevD < D_PUSH_START && d >= D_PUSH_START && st.cooldown <= 0) {
        st.cooldown = COOLDOWN_S
        turned = true
      }
      if (clamp01((d + P_OFFSET) / P_SPAN) >= 1) {
        rec.pushed = true
        st.stepIndex = Math.max(st.stepIndex, rec.baseStep + 1)
      }
    }
    rec.prevD = d
  }
  // 演员消失（NPC 回收 / 传送）也要解除占用。
  for (const [id] of st.passers) {
    let found = false
    for (const a of actors) {
      if (a.id === id) {
        found = true
        break
      }
    }
    if (!found) st.passers.delete(id)
  }
  // 目标角：已计步的锁止格，叠加正在推行的人的实时进度（取最大，多人跟走不重复计格）。
  let target = st.stepIndex * STEP
  for (const rec of st.passers.values()) {
    if (rec.pushed) continue
    const a = (rec.baseStep + clamp01((rec.prevD + P_OFFSET) / P_SPAN)) * STEP
    if (a > target) target = a
  }
  // 弹簧阻尼平滑追踪（半隐式欧拉，高刚度临界阻尼，跟人脚步零滞后穿腰）。
  st.vel += (260 * (target - st.angle) - 32 * st.vel) * h
  st.angle += st.vel * h
  if (Math.abs(target - st.angle) < 1e-4 && Math.abs(st.vel) < 1e-3) {
    st.angle = target
    st.vel = 0
  }
  // 卡滞微震：高阻尼弹性瞬间弹回 0（机械棘轮锁死）。
  st.jiggleVel += (-220 * st.jiggle - 24 * st.jiggleVel) * h
  st.jiggle += st.jiggleVel * h
  if (Math.abs(st.jiggle) < 1e-4 && Math.abs(st.jiggleVel) < 1e-3) {
    st.jiggle = 0
    st.jiggleVel = 0
  }
  return turned
}

/** 逆行硬推：给 -0.11 rad 卡滞冲击；冷却中返回 false（防刷屏音效）。 */
export function triggerTurnstileBlock(st: TurnstileState): boolean {
  if (st.cooldown > 0) return false
  st.cooldown = COOLDOWN_S
  st.jiggle = JIGGLE_IMPULSE
  st.jiggleVel = 0
  return true
}

// ── 几何（一次性构建，全园共享） ────────────────────────────────────────

/** 转轴：XY 平面内精确 45° 斜向下指入通道，使垂直下沉幅值 |ux·uy| = 0.50 达理论极大值（180° 时可直垂至 0.18 m）。 */
const AXIS = new THREE.Vector3(1, -1, 0).normalize()
const UP = new THREE.Vector3(0, 1, 0)
const ONE = new THREE.Vector3(1, 1, 1)

function colored(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const n = g.attributes.position.count
  const col = new Float32Array(n * 3)
  const c = new THREE.Color(hex)
  const r = c.r, gr = c.g, b = c.b
  for (let i = 0; i < n; i++) {
    col[i * 3] = r
    col[i * 3 + 1] = gr
    col[i * 3 + 2] = b
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return g
}

/** 轮毂底座 + 倾斜转轴法兰 + 三根 120° 均布圆端帽闸杆，合并成单几何（顶点色）。 */
function rotorGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const q = new THREE.Quaternion().setFromUnitVectors(UP, AXIS)
  const drum = new THREE.CylinderGeometry(0.055, 0.062, 0.16, 10)
  drum.applyQuaternion(q)
  parts.push(colored(drum, 0xa8aeb6))
  const flange = new THREE.CylinderGeometry(0.085, 0.058, 0.05, 10)
  flange.applyQuaternion(q)
  flange.translate(AXIS.x * -0.045, AXIS.y * -0.045, 0)
  parts.push(colored(flange, 0xa8aeb6))
  for (let i = 0; i < 3; i++) {
    // Rodrigues：arm0 = (1,0,0) 绕 AXIS 转 i·120°，静止格第 0 杆恰水平 +x 横挡通道。
    const dir = new THREE.Vector3(1, 0, 0).applyAxisAngle(AXIS, i * STEP)
    const arm = new THREE.CylinderGeometry(ARM_R, ARM_R, ARM_LEN, 8)
    arm.applyQuaternion(q.setFromUnitVectors(UP, dir))
    arm.translate(dir.x * ARM_LEN * 0.5, dir.y * ARM_LEN * 0.5, dir.z * ARM_LEN * 0.5)
    parts.push(colored(arm, 0xc8cdd4))
    const cap = new THREE.SphereGeometry(0.026, 8, 6)
    cap.translate(dir.x * ARM_LEN, dir.y * ARM_LEN, dir.z * ARM_LEN)
    parts.push(colored(cap, 0x2d3238))
  }
  const merged = mergeGeometries(parts, false)!
  for (const p of parts) p.dispose()
  return merged
}

// ── 句柄 ────────────────────────────────────────────────────────────────

/** 玩家在状态机里的保留演员 ID（NPC ID 由调用方给，不与之冲突）。 */
const PLAYER_ID = -1

// 零每帧 GC：模块级复用矩阵 / 四元数 / 演员缓冲。
const _m4 = new THREE.Matrix4()
const _qSpin = new THREE.Quaternion()
const _qYaw = new THREE.Quaternion()
const _actors: TurnstileActor[] = []
const _player = { id: PLAYER_ID, x: 0, z: 0 }

export function createExitTurnstiles(toon: ToonSet, specs: readonly ExitTurnstileSpec[]): ExitTurnstilesHandle {
  const n = specs.length
  const geo = rotorGeometry()
  const mat = toon.make({ key: 'mld-exit-turnstile-rotor', ink: true, clear: true })
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, n))
  mesh.name = 'mld-exit-turnstile-rotors'
  mesh.count = n
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

  const states: TurnstileState[] = []
  const gates: { x: number; z: number; fx: number; fz: number }[] = []
  const hubs: THREE.Vector3[] = []
  const yaws: THREE.Quaternion[] = []
  const written = new Float32Array(n)
  for (const s of specs) {
    states.push(createTurnstileState())
    gates.push({ x: s.x, z: s.z, fx: Math.sin(s.yaw), fz: Math.cos(s.yaw) })
    // 局部 (-0.56, 0.86, 0) → 世界：局部 +x = (cos yaw, 0, -sin yaw)。
    hubs.push(new THREE.Vector3(s.x + HUB_X * Math.cos(s.yaw), s.y + HUB_Y, s.z - HUB_X * Math.sin(s.yaw)))
    yaws.push(new THREE.Quaternion().setFromAxisAngle(UP, s.yaw))
  }

  const writeMatrix = (i: number) => {
    const a = states[i].angle + states[i].jiggle
    _qSpin.setFromAxisAngle(AXIS, a)
    _qYaw.copy(yaws[i]).multiply(_qSpin)
    _m4.compose(hubs[i], _qYaw, ONE)
    mesh.setMatrixAt(i, _m4)
    written[i] = a
  }
  for (let i = 0; i < n; i++) writeMatrix(i)
  mesh.instanceMatrix.needsUpdate = true

  return {
    mesh,
    count: n,
    step(dt, playerX, playerZ, npcs, onTurn) {
      if (!n) return
      _actors.length = 0
      _player.x = playerX
      _player.z = playerZ
      _actors.push(_player)
      if (npcs) for (const a of npcs) _actors.push(a)
      let dirty = false
      for (let i = 0; i < n; i++) {
        const turned = stepTurnstileState(states[i], gates[i], _actors, dt)
        if (turned && onTurn) onTurn(Math.hypot(playerX - gates[i].x, playerZ - gates[i].z))
        if (states[i].angle + states[i].jiggle !== written[i]) {
          writeMatrix(i)
          dirty = true
        }
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true
    },
    bumpBlocked(labelOrX, z, onLock) {
      let i = -1
      if (typeof labelOrX === 'string') {
        i = specs.findIndex(s => s.id === labelOrX)
      } else {
        let best = Infinity
        for (let k = 0; k < n; k++) {
          const d = Math.hypot(specs[k].x - labelOrX, specs[k].z - (z ?? specs[k].z))
          if (d < best) {
            best = d
            i = k
          }
        }
      }
      if (i < 0) return
      if (triggerTurnstileBlock(states[i]) && onLock) onLock()
    },
    angleOf(id) {
      const i = specs.findIndex(s => s.id === id)
      return i < 0 ? 0 : states[i].angle + states[i].jiggle
    },
    dispose() {
      geo.dispose()
      return { geometries: 1, materials: 0 }
    },
  }
}