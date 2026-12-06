/**
 * D式漂移 V2 大奖赛计时牌 + 车头蓄力条（一张网格 = 1 DC，只改顶点色 / 蓄力条顶点位置，不用 DOM）。
 *
 * - 计时牌：挂在控制塔 KART_TOWER 西立面（迎着北直道开过来的车），黑底琥珀点阵：
 *     顶排五盏起跑灯（红灯逐盏亮、灯灭转绿闪一下）
 *     一行「圈 n/N」、一行「第 n 名」（汉字点阵静态只建亮点；数字 5×7 全点阵，暗点当底纹）
 * - 蓄力条：玩家车头罩上方一排 6 格，漂移时按蓄力逐格亮，蓄满白闪一下（不做粒子），冲刺时全亮。
 *   只画亮着的格（无底板、无暗格）：这个位置车身上什么都没有、第一人称也看不到车身，
 *   常驻的暗底板 + 暗格就是「车头前悬着一根棕木条」（12-05 修，见 PLAN.md「悬空木条」）。
 * 不在本项目乘坐时整张隐藏（插件 step 管）。三角数 ≈ 0.55k（两档同一份）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { KartPose } from '../../lands/europe/kart.ts'
import { KART_TOWER } from '../../lands/europe/kart.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { KART_C } from './layout.ts'

/** 牌面在塔西立面前 0.1 m（kart 局部 x），朝 −x。 */
const FACE_X = KART_TOWER.x - KART_TOWER.hw - 0.12
const PITCH = 0.065
const DOT = 0.05
const AMBER = 0xffa526
const DIM = 0x2b1a0e
const PLATE = 0x111318
const LAMP_OFF = 0x2a1210
const RED = 0xff2a1c
const GREEN = 0x35e070
const POD_ON = 0xffa020
const POD_HOT = 0xff6a20
const POD_FULL = 0xfff3c4
/** 蓄力格数（只画亮着的格；不亮的格塌成零面积）。 */
export const POD_N = 6
/** 蓄力条在车身局部的高度 / 前后（车头仪表位）。 */
const POD_Y = 0.62
const POD_Z = 0.95

const G_QUAN = [
  '###########',
  '#..#...#..#',
  '#...#.#...#',
  '#.#######.#',
  '#....#....#',
  '#.#######.#',
  '#...#.#...#',
  '#..#####..#',
  '#.#..#..#.#',
  '#....##...#',
  '###########',
]
const G_DI = [
  '.#...#.....',
  '####.####..',
  '#.#..#.#...',
  '..#######..',
  '......#..#.',
  '.########..',
  '.#....#....',
  '.#########.',
  '......#...#',
  '.....##..#.',
  '...##.#....',
]
const G_MING = [
  '....#......',
  '...######..',
  '..#....#...',
  '.#.#..#....',
  '....##.....',
  '..##.......',
  '.#########.',
  '#.#.....#..',
  '..#.....#..',
  '..#.....#..',
  '..#######..',
]
const G_SLASH = ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....']
/** 5×7 数字（行优先，# = 亮）。 */
export const DIGITS: readonly string[][] = [
  ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
]

export interface BoardShow {
  /** 起跑灯亮几盏（0–5）。 */
  readonly lit: number
  /** 灯灭后 1.5 s 内：五盏转绿。 */
  readonly green: boolean
  readonly lap: number
  readonly laps: number
  readonly rank: number
  /** 漂移蓄力 0–1。 */
  readonly charge: number
  readonly drift: boolean
  /** 刚蓄满的白闪窗口。 */
  readonly flash: boolean
  readonly boost: boolean
}

export interface Board {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  /** show = null：只留牌（灯灭、数字清空）；pose = 玩家车位姿（kart 局部），null = 蓄力条收起。 */
  update(show: BoardShow | null, pose: KartPose | null, t: number): void
  dispose(): void
}

const vcount = (b: Bucket): number => {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export function createBoard(ctx: Pick<ModCtx, 'toon'>): Board {
  const [cx, cz] = KART_C
  const wx = cx + FACE_X
  const tz = cz + KART_TOWER.z
  const gy = groundHeight(cx + KART_TOWER.x, tz)
  const bucket = new Bucket()
  // 牌面局部系：原点 = 牌面中心（塔西立面外），ry = −π/2 → 局部 +z 朝 −x（迎车），局部 +x = 世界 +z（字从左往右）
  const k = new Kit(bucket).at(wx, gy, tz, -Math.PI / 2)
  k.box(PLATE, 2.75, 2.2, 0.06, 0, 4.08, -0.05)
  k.box(0x8b9099, 2.85, 0.06, 0.1, 0, 5.2, -0.05)
  k.box(0x8b9099, 2.85, 0.06, 0.1, 0, 2.96, -0.05)

  const z0 = 0.0
  const lamps: { v0: number; v1: number }[] = []
  for (let i = 0; i < 5; i++) {
    const v0 = vcount(bucket)
    k.plane(LAMP_OFF, 0.24, 0.24, (i - 2) * 0.42, 4.88, z0)
    lamps.push({ v0, v1: vcount(bucket) })
  }
  /** 一格点阵：左上角 (x0, y0)，返回每个点的顶点段（亮点才建 = 静态字；all = 数字全点阵）。 */
  const glyph = (rows: readonly string[], x0: number, y0: number, all: boolean, base: number) => {
    const out: { v0: number; on: boolean[] } = { v0: vcount(bucket), on: [] }
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const on = rows[r][c] === '#'
        if (!on && !all) continue
        k.plane(all ? DIM : base, DOT, DOT, x0 + c * PITCH, y0 - r * PITCH, z0)
        out.on.push(on)
      }
    }
    return out
  }
  // 行一「圈 n/N」：11 + 2 + 5 + 1 + 5 + 1 + 5 = 30 列
  const w1 = 30 * PITCH
  let x = -w1 / 2 + DOT / 2
  const y1 = 4.58
  glyph(G_QUAN, x, y1, false, AMBER)
  x += 13 * PITCH
  const dLap = glyph(DIGITS[1], x, y1 - 2 * PITCH, true, AMBER)
  x += 6 * PITCH
  glyph(G_SLASH, x, y1 - 2 * PITCH, false, AMBER)
  x += 6 * PITCH
  const dLaps = glyph(DIGITS[1], x, y1 - 2 * PITCH, true, AMBER)
  // 行二「第 n 名」：11 + 2 + 5 + 2 + 11 = 31 列
  const w2 = 31 * PITCH
  x = -w2 / 2 + DOT / 2
  const y2 = 3.76
  glyph(G_DI, x, y2, false, AMBER)
  x += 13 * PITCH
  const dRank = glyph(DIGITS[1], x, y2 - 2 * PITCH, true, AMBER)
  x += 7 * PITCH
  glyph(G_MING, x, y2, false, AMBER)
  // 蓄力条：6 格（位置每帧按玩家车位姿重写；不亮 = 塌成零面积）
  const pod0 = vcount(bucket)
  for (let i = 0; i < POD_N; i++) k.plane(POD_ON, 0.01, 0.01, 0, 0, 0)
  const total = vcount(bucket)
  const tri = Math.round(total / 3)

  const g = bucket.build()
  if (!g) return { mesh: null, tri: 0, update() {}, dispose() {} }
  // 包围球罩住整个场地（蓄力条跟着车满场跑）
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, gy + 2, cz), 48)
  const pos = g.attributes.position as THREE.BufferAttribute
  const col = g.attributes.color as THREE.BufferAttribute
  pos.setUsage(THREE.DynamicDrawUsage)
  col.setUsage(THREE.DynamicDrawUsage)
  const mat = ctx.toon.make
    ? ctx.toon.make({ key: 'kart-race-board-glow', night: true, side: THREE.DoubleSide })
    : ctx.toon.slot('night', g)
  mat.emissiveIntensity = 0.9
  const mesh = new THREE.Mesh(g, mat)
  mesh.name = 'europe.kart-race-board'
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  mesh.visible = false

  const tmp = new THREE.Color()
  const P = pos.array as Float32Array
  const C = col.array as Float32Array
  let dirty0 = Infinity
  let dirty1 = -1
  const fill = (v0: number, v1: number, hex: number) => {
    tmp.setHex(hex)
    for (let v = v0; v < v1; v++) {
      if (C[v * 3] === tmp.r && C[v * 3 + 1] === tmp.g && C[v * 3 + 2] === tmp.b) continue
      C[v * 3] = tmp.r
      C[v * 3 + 1] = tmp.g
      C[v * 3 + 2] = tmp.b
      dirty0 = Math.min(dirty0, v)
      dirty1 = Math.max(dirty1, v + 1)
    }
  }
  const digit = (d: { v0: number; on: boolean[] }, n: number) => {
    const rows = n >= 0 && n <= 9 ? DIGITS[n] : null
    for (let i = 0; i < d.on.length; i++) {
      const r = Math.floor(i / 5)
      const c = i % 5
      fill(d.v0 + i * 6, d.v0 + i * 6 + 6, rows && rows[r][c] === '#' ? AMBER : DIM)
    }
  }
  // 蓄力条几何：车局部 (lx, ly, lz) → 世界；面朝车手（DoubleSide 不管绕序）
  let podUp = false
  const quadAt = (v0: number, p: KartPose, lx: number, ly: number, lz: number, w: number, h: number) => {
    const s = Math.sin(p.yaw)
    const c = Math.cos(p.yaw)
    const cr = Math.cos(p.roll)
    const sr = Math.sin(p.roll)
    const bx = cx + p.x
    const bz = cz + p.z
    const by = groundHeight(bx, bz) + 0.045
    // 车局部 +x（横）→ 世界 (c, 0, −s)，+z（前）→ (s, 0, c)；侧倾只转横向
    const corner = (dx: number, dy: number, o: number) => {
      const X = lx + dx
      const Y = ly + dy
      P[o] = bx + X * cr * c + lz * s
      P[o + 1] = by + Y + X * sr
      P[o + 2] = bz - X * cr * s + lz * c
    }
    const hw = w / 2
    const hh = h / 2
    const L = [[-hw, hh], [-hw, -hh], [hw, hh], [-hw, -hh], [hw, -hh], [hw, hh]] as const
    for (let i = 0; i < 6; i++) corner(L[i][0], L[i][1], (v0 + i) * 3)
  }
  const collapse = (v0 = pod0, v1 = total) => {
    for (let v = v0; v < v1; v++) {
      P[v * 3] = cx
      P[v * 3 + 1] = gy
      P[v * 3 + 2] = cz
    }
  }
  collapse()

  return {
    mesh,
    tri,
    update(show, pose, t) {
      dirty0 = Infinity
      dirty1 = -1
      const lit = show ? show.lit : 0
      for (let i = 0; i < lamps.length; i++) fill(lamps[i].v0, lamps[i].v1, show?.green ? GREEN : i < lit ? RED : LAMP_OFF)
      digit(dLap, show ? show.lap : -1)
      digit(dLaps, show ? show.laps : -1)
      digit(dRank, show ? show.rank : -1)
      if (show && pose && (show.drift || show.flash || show.boost)) {
        // 车头仪表位：眼前 0.9 m、低 0.33 m，6 格共宽 0.24 m（约 15° 视角），落在提示条上方不挡路；只画亮格
        const n = show.boost || show.flash ? POD_N : Math.floor(show.charge * POD_N + 1e-6)
        const blink = Math.floor(t / 0.08) % 2 === 0
        for (let i = 0; i < POD_N; i++) {
          const v0 = pod0 + i * 6
          if (i >= n) {
            collapse(v0, v0 + 6)
            continue
          }
          quadAt(v0, pose, (i - (POD_N - 1) / 2) * 0.041, POD_Y, POD_Z, 0.032, 0.03)
          fill(v0, v0 + 6, show.boost ? POD_FULL : show.flash ? (blink ? POD_FULL : POD_ON) : n >= POD_N ? POD_HOT : POD_ON)
        }
        pos.clearUpdateRanges()
        pos.addUpdateRange(pod0 * 3, (total - pod0) * 3)
        pos.needsUpdate = true
        podUp = true
      } else if (podUp) {
        collapse()
        pos.clearUpdateRanges()
        pos.addUpdateRange(pod0 * 3, (total - pod0) * 3)
        pos.needsUpdate = true
        podUp = false
      }
      if (dirty1 > dirty0) {
        col.clearUpdateRanges()
        col.addUpdateRange(dirty0 * 3, (dirty1 - dirty0) * 3)
        col.needsUpdate = true
      }
    },
    dispose() {
      g.dispose()
    },
  }
}
