/**
 * 旋转木马专属彩蛋「天工鎏金八音盒亭」：牌坊旁汉白玉须弥莲花座上的微缩皇家旋转木马八音盒。
 * 走近按 F 摇柄 → 小转盘转起、6 匹精雕微缩小马起伏，八音盒音色轮奏三曲公有领域国风名曲（首曲《茉莉花》，兼容单测）；
 * 第三回转完，一匹小马镀成真金马并馈赠星运奖券！
 * 几何画进 mod 的静态网格（不另起网格 / draw call），转动靠 CPU 改写转子那一段顶点。
 */
import * as THREE from 'three'
import type { Bucket, Kit } from '../../../kit.ts'
import { parkSfxOut } from '../../audio/park-out.ts'

/** 《茉莉花》（江苏民歌，公有领域）首段：[MIDI, 拍]，C 大调，高八度给八音盒。 */
const P1: readonly (readonly [number, number])[] = [
  [64, 1], [64, 0.5], [67, 0.5], [69, 0.5], [72, 0.5], [72, 0.5], [69, 0.5], [67, 1], [67, 0.5], [69, 0.5], [67, 2],
]
const P3: readonly (readonly [number, number])[] = [[67, 1], [67, 1], [67, 1], [64, 0.5], [67, 0.5], [69, 1], [69, 1], [67, 2]]
const P4: readonly (readonly [number, number])[] = [
  [64, 1], [62, 0.5], [64, 0.5], [67, 1], [64, 0.5], [62, 0.5], [60, 1], [60, 0.5], [62, 0.5], [60, 2],
]
export const JASMINE: readonly (readonly [number, number])[] = [...P1, ...P1, ...P3, ...P4]
export const JASMINE_BPM = 96
/** 整首拍数（32）。 */
export const JASMINE_BEATS = JASMINE.reduce((s, n) => s + n[1], 0)
const OCTAVE_UP = 12

/** 转动时长：曲长 + 1.2 s 收尾。 */
export const MUSICBOX_SPIN_S = (JASMINE_BEATS * 60) / JASMINE_BPM + 1.2
/** 几次转完出金马。 */
export const GOLD_AFTER = 3
/** 走近多少米可摇。 */
export const MUSICBOX_REACH_M = 2.4
/** 碰撞半径（石座）。 */
export const MUSICBOX_R = 0.62

const STONE = 0xefe9dc
const STONE_D = 0xc7bfb0
const LACQUER = 0xb52a24
const GOLD = 0xdfb254
const GOLD_HI = 0xf4d686
const TEAL = 0x1b6e5c
const WINE = 0x6e1e30
const HORSE_W = 0xf6f2ea
const HORSE_GOLD = 0xf4c84a
/** 小马数与转子半径。 */
const MINI = 6
const MINI_R = 0.34
const ROTOR_Y = 1.04

/** 转速包络：0.8 s 起转 → 匀速 → 末 1.4 s 收停；返回 [角速度比例 0–1]。 */
export function spinEnvelope(t: number): number {
  if (t <= 0 || t >= MUSICBOX_SPIN_S) return 0
  const up = Math.min(1, t / 0.8)
  const down = Math.min(1, (MUSICBOX_SPIN_S - t) / 1.4)
  return Math.min(up, down)
}

/** 顶点区段（Bucket 合批后非索引顺序 = 部件顺序）。 */
function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export interface MusicBoxGeo {
  /** 世界中心与地面 y。 */
  readonly x: number
  readonly z: number
  readonly y: number
  /** 转子顶点 [起, 止)；小马各自 [起, 止) 以及马身可镀金截止顶点。 */
  readonly rotor: readonly [number, number]
  readonly horses: readonly (readonly [number, number])[]
  readonly horseGildEnd?: readonly number[]
}

/**
 * 画天工鎏金八音盒亭：汉白玉须弥莲花座 + 朱漆描金八角琴箱 + 雕花摇柄，转子（盘、中柱、6 匹精雕小马、鎏金重檐华盖）放末尾记顶点区段。
 * k 已在八音盒原点（地面、面朝园路）；转子绕原点竖轴转。
 */
export function drawMusicBox(k: Kit, x: number, z: number, y: number, mobile: boolean): MusicBoxGeo {
  const seg = mobile ? 6 : 8
  // 汉白玉须弥莲花座三层
  k.block(STONE_D, 1.24, 0.14, 1.24, 0, 0, 0)
  k.cyl(STONE, 0.56, 0.50, 0.52, seg, 0, 0.14, 0, Math.PI / seg)
  k.block(STONE_D, 1.14, 0.12, 1.14, 0, 0.66, 0)
  // 朱漆描金八角琴箱
  k.cyl(LACQUER, 0.53, 0.51, 0.22, seg, 0, 0.78, 0, Math.PI / seg)
  k.cyl(GOLD, 0.55, 0.55, 0.05, seg, 0, 0.98, 0, Math.PI / seg, 0, 0, true)
  // 鎏金雕花摇柄（面朝园路 +z）
  k.box(GOLD, 0.05, 0.05, 0.16, 0, 0.88, 0.56)
  k.box(GOLD_HI, 0.05, 0.21, 0.04, 0, 0.80, 0.64)
  k.box(LACQUER, 0.055, 0.055, 0.13, 0, 0.72, 0.70)

  const v0 = vcount(k.bucket)
  // 转子：木纹圆盘、金镜柱、紫红鼓与青绿华盖、宝珠顶冠
  k.cyl(0xcba876, 0.47, 0.47, 0.045, seg, 0, ROTOR_Y - 0.04, 0)
  k.cyl(GOLD, 0.065, 0.055, 0.68, 6, 0, ROTOR_Y, 0)
  k.cyl(WINE, 0.51, 0.51, 0.11, seg, 0, ROTOR_Y + 0.60, 0, 0, 0, 0, true)
  k.cyl(GOLD_HI, 0.53, 0.53, 0.03, seg, 0, ROTOR_Y + 0.60, 0, 0, 0, 0, true)
  k.cone(TEAL, 0.59, 0.30, seg, 0, ROTOR_Y + 0.70, 0)
  k.ball(GOLD_HI, 0.07, 0, ROTOR_Y + 1.03, 0, 6, 4)
  const horses: [number, number][] = []
  const horseGildEnd: number[] = []
  for (let i = 0; i < MINI; i++) {
    const a = (i / MINI) * Math.PI * 2
    const sx = Math.sin(a) * MINI_R
    const sz = Math.cos(a) * MINI_R
    // 金杆
    k.box(GOLD, 0.018, 0.60, 0.018, sx, ROTOR_Y + 0.30, sz)
    const h0 = vcount(k.bucket)
    // 精雕微缩骏马：躯干 + 拱颈首 + 尾（先画可镀金部分，再画朱红宝鞍）
    const m = k.at(sx, ROTOR_Y + 0.26, sz, a + Math.PI / 2)
    m.box(HORSE_W, 0.075, 0.082, 0.20, 0, 0, 0)
    m.box(HORSE_W, 0.058, 0.125, 0.072, 0, 0.072, 0.10, 0, 0.50)
    if (!mobile) m.box(GOLD_HI, 0.03, 0.09, 0.04, 0, -0.01, -0.11, 0, -0.5)
    const gildEnd = vcount(k.bucket)
    m.box(LACQUER, 0.08, 0.025, 0.075, 0, 0.046, -0.015)
    horses.push([h0, vcount(k.bucket)])
    horseGildEnd.push(gildEnd)
  }
  return { x, z, y, rotor: [v0, vcount(k.bucket)], horses, horseGildEnd }
}

/** 转子动画：改写 position / normal 区段（无新 draw call）。 */
export function createRotorAnim(geo: THREE.BufferGeometry, mb: MusicBoxGeo): {
  pose(angle: number, crank: number): void
  gild(i: number): void
} {
  const P = geo.attributes.position as THREE.BufferAttribute
  const N = geo.attributes.normal as THREE.BufferAttribute
  const C = geo.attributes.color as THREE.BufferAttribute
  P.setUsage(THREE.DynamicDrawUsage)
  N.setUsage(THREE.DynamicDrawUsage)
  C.setUsage(THREE.DynamicDrawUsage)
  const [r0, r1] = mb.rotor
  const baseP = (P.array as Float32Array).slice(r0 * 3, r1 * 3)
  const baseN = (N.array as Float32Array).slice(r0 * 3, r1 * 3)
  const bobOf = new Int8Array(r1 - r0).fill(-1)
  mb.horses.forEach(([a, b], i) => {
    for (let v = a; v < b; v++) bobOf[v - r0] = i
  })
  const p = P.array as Float32Array
  const n = N.array as Float32Array
  return {
    pose(angle, crank) {
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      for (let i = 0; i < r1 - r0; i++) {
        const k = i * 3
        const dx = baseP[k] - mb.x
        const dz = baseP[k + 2] - mb.z
        p[(r0 + i) * 3] = mb.x + dx * c + dz * s
        p[(r0 + i) * 3 + 2] = mb.z - dx * s + dz * c
        const h = bobOf[i]
        p[(r0 + i) * 3 + 1] = baseP[k + 1] + (h >= 0 ? 0.036 * Math.sin(crank + (h % 2 ? Math.PI : 0)) : 0)
        const nx = baseN[k]
        const nz = baseN[k + 2]
        n[(r0 + i) * 3] = nx * c + nz * s
        n[(r0 + i) * 3 + 1] = baseN[k + 1]
        n[(r0 + i) * 3 + 2] = -nx * s + nz * c
      }
      P.clearUpdateRanges()
      N.clearUpdateRanges()
      P.addUpdateRange(r0 * 3, (r1 - r0) * 3)
      N.addUpdateRange(r0 * 3, (r1 - r0) * 3)
      P.needsUpdate = true
      N.needsUpdate = true
    },
    gild(i) {
      const idx = i % mb.horses.length
      const h = mb.horses[idx]
      const end = mb.horseGildEnd?.[idx] ?? Math.min(h[1], h[0] + 72)
      const gc = new THREE.Color(HORSE_GOLD)
      const g = [gc.r, gc.g, gc.b]
      const col = C.array as Float32Array
      for (let v = h[0]; v < end; v++) col.set(g, v * 3)
      C.clearUpdateRanges()
      C.addUpdateRange(h[0] * 3, (end - h[0]) * 3)
      C.needsUpdate = true
    },
  }
}

export const MUTE_KEY = 'glol.rideSoundMuted'

/** 奏《茉莉花》：音符全部预排到 AudioContext 时间轴，走一个总增益（按距离由 step 调）。静音键由调用方判。 */
export function playJasmine(
  ac: AudioContext,
  note: (ctx: BaseAudioContext, dest: AudioNode, time: number, midi: number, vel: number, dur: number) => void,
): { gain: GainNode; end: number } {
  const gain = ac.createGain()
  gain.gain.value = 0
  gain.connect(parkSfxOut(ac))
  const beat = 60 / JASMINE_BPM
  let t = ac.currentTime + 0.08
  for (const [m, b] of JASMINE) {
    note(ac, gain, t, m + OCTAVE_UP, 0.62, Math.max(0.4, b * beat * 1.4))
    if (b >= 1) note(ac, gain, t + 0.012, m + OCTAVE_UP + 7, 0.18, b * beat)
    t += b * beat
  }
  return { gain, end: t + 1.5 }
}

/** 距离 → 音量（≤ 4 m 满，30 m 外静）。 */
export function musicGain(d: number): number {
  if (d <= 4) return 1
  if (d >= 30) return 0
  const k = (30 - d) / 26
  return k * k
}
