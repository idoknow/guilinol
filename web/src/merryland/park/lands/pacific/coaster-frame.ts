// @frame plan
/**
 * 破浪过山车沿轨位姿（支持垂直回环 / 零重力翻滚）：track.ts 的 trackPose / sweep 用水平右向量，竖直段会翻转（NaN），
 * 过山车改走这里；其余设备不动。
 *
 * 帧：F = 切向；上方提示 = 世界上（回环段换成环平面内法向：把 F 在环平面内转 +90°，环底 = 世界上、环顶 = 世界下，
 * 乘客头始终朝环心）；X = 上方提示 × F（乘客左手），Y = F × X，再绕 F 滚转（弯道侧倾 + 翻滚）。
 * 回环段外与 trackPose 逐位相同（同一 Euler YXZ 分解）。
 */
import * as THREE from 'three'
import { COASTER_LOOP, COASTER_LOOP_K, COASTER_ROLL_K } from './coaster-course.ts'
import { mod, smooth, trackAt, type Prof, type Track } from './track.ts'

export interface CoasterShape {
  /** 回环段弧长 [入, 出]（含两端最低点）。 */
  readonly loop: readonly [number, number]
  /** 翻滚段弧长 [起, 止]。 */
  readonly roll: readonly [number, number]
}

/** 翻滚段在驼峰前后控制点外各扩（m）。 */
const ROLL_PAD = 3

export function coasterShape(tr: Track): CoasterShape {
  return {
    loop: [tr.knots[COASTER_LOOP_K[0]], tr.knots[COASTER_LOOP_K[1]]],
    roll: [tr.knots[COASTER_ROLL_K[0]] - ROLL_PAD, tr.knots[COASTER_ROLL_K[1]] + ROLL_PAD],
  }
}

/** 翻滚附加角（rad）：翻滚段内 0 → 2π（smoothstep，两端角速度 0）。 */
export function rollAt(sh: CoasterShape, tr: Track, s: number): number {
  const u = mod(s, tr.len)
  const [a, b] = sh.roll
  if (u <= a || u >= b) return 0
  return Math.PI * 2 * smooth((u - a) / (b - a))
}

/** 是否在回环段（含两端各 0.5 m 余量）。 */
export function inLoop(sh: CoasterShape, tr: Track, s: number): boolean {
  const u = mod(s, tr.len)
  return u > sh.loop[0] - 0.5 && u < sh.loop[1] + 0.5
}

const TA = new THREE.Vector3()
const TB = new THREE.Vector3()
const F = new THREE.Vector3()
const X = new THREE.Vector3()
const Y = new THREE.Vector3()
const UP = new THREE.Vector3()
const Q = new THREE.Quaternion()
const LD = new THREE.Vector3(COASTER_LOOP.dir[0], 0, COASTER_LOOP.dir[1])

/** s 处基向量（X 左手 / Y 上 / F 前），roll = 额外滚转（侧倾 + 翻滚）；返回中点。 */
export function coasterBasis(sh: CoasterShape, tr: Track, s: number, roll: number, d: number, x: THREE.Vector3, y: THREE.Vector3, f: THREE.Vector3, mid: THREE.Vector3): THREE.Vector3 {
  trackAt(tr, s - d, TA)
  trackAt(tr, s + d, TB)
  f.subVectors(TB, TA).normalize()
  if (inLoop(sh, tr, s)) {
    // 环平面（LD, 世界上）内把 F 转 +90°：up = −(F·ŷ) LD + (F·LD) ŷ
    const fd = f.x * LD.x + f.z * LD.z
    UP.set(-f.y * LD.x, fd, -f.y * LD.z)
    if (UP.lengthSq() < 1e-6) UP.set(0, 1, 0)
  } else UP.set(0, 1, 0)
  x.crossVectors(UP, f)
  if (x.lengthSq() < 1e-9) x.set(1, 0, 0)
  x.normalize()
  y.crossVectors(f, x)
  if (roll) {
    Q.setFromAxisAngle(f, roll)
    x.applyQuaternion(Q)
    y.applyQuaternion(Q)
  }
  return mid.addVectors(TA, TB).multiplyScalar(0.5)
}

const M = new THREE.Vector3()
/** 沿轨位姿（同 trackPose 语义：原点 = 轨心沿局部 y 抬 lift，局部 +z = 前进，+x = 乘客左手）。 */
export function coasterPose(sh: CoasterShape, tr: Track, s: number, out: THREE.Matrix4, lift = 0, roll = 0, d = 0.7): THREE.Matrix4 {
  coasterBasis(sh, tr, s, roll, d, X, Y, F, M)
  out.makeBasis(X, Y, F)
  out.setPosition(M.x + Y.x * lift, M.y + Y.y * lift, M.z + Y.z * lift)
  return out
}

/**
 * 沿轨扫掠截面（截面 [左手 x, 上 y]，闭合截面逆时针 → 法线朝外）：每个采样按 coasterBasis 定帧（回环 / 翻滚不翻转）。
 * ss = 各采样弧长，roll(s) = 该处滚转。
 */
export function sweepTrack(sh: CoasterShape, tr: Track, ss: readonly number[], prof: Prof, roll: (s: number) => number, closedProf = true): THREE.BufferGeometry {
  const n = ss.length
  const m = prof.length
  const ring: number[][] = []
  for (let i = 0; i < n; i++) {
    const p = trackAt(tr, ss[i], M)
    coasterBasis(sh, tr, ss[i], roll(ss[i]), 0.35, X, Y, F, TA)
    const row: number[] = []
    for (const [px, py] of prof) row.push(p.x + X.x * px + Y.x * py, p.y + X.y * px + Y.y * py, p.z + X.z * px + Y.z * py)
    ring.push(row)
  }
  const edges = closedProf ? m : m - 1
  const pos = new Float32Array((n - 1) * edges * 18)
  let o = 0
  const put = (r: number[], j: number) => {
    pos[o++] = r[j * 3]
    pos[o++] = r[j * 3 + 1]
    pos[o++] = r[j * 3 + 2]
  }
  for (let i = 0; i < n - 1; i++) {
    const A = ring[i]
    const B = ring[i + 1]
    for (let j = 0; j < edges; j++) {
      const j1 = (j + 1) % m
      put(A, j); put(A, j1); put(B, j1)
      put(A, j); put(B, j1); put(B, j)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}
