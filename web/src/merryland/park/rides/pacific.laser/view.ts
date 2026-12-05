/**
 * 镭射战船 V2 对战的场景件（three）：火山岛顶四面计分灯笼匾 + 激光弹道 + 命中闪 + 自己船头的准星点。
 *
 * 一个网格、一份 ctx.toon 自发光变体（自发光 = 顶点色），1 DC：
 * - 计分匾：四面各 8 列灯格（一列一艘，座位号从左到右），灯数 = 命中数，超过一屏换亮色再叠一层；自己那列绿灯，
 *   别人琥珀灯；列底小灯：领先的红、自己的绿；刚中的那盏白闪一下。只在变了的时候改顶点色。
 * - 弹道 / 命中闪 / 准星：预留在网格末尾的退化四边形，开火时逐帧改写顶点（双十字面），平时塌成一点。
 * 不在本项目乘坐段整网格隐藏（0 DC / 0△）。坐标 = 园区 root 局部（与 laserPose 同系）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { WATER_Y } from '../../terrain.ts'
import { LASER_CAPACITY } from './seat.ts'
import { SHOT_KEEP, aim, type Battle } from './battle.ts'

/** 计分匾每列灯数。 */
export const ROWS = { desktop: 10, mobile: 6 } as const
/** 匾心离水面高度。 */
export const BOARD_Y = 4.3

const C = (hex: number) => new THREE.Color(hex)
const OFF = C(0x2a1c12)
const NPC_LIT = C(0xffa224)
const NPC_LIT2 = C(0xfff0a8)
const ME_LIT = C(0x5cff7a)
const ME_LIT2 = C(0xe4ffd8)
const FLASH = C(0xffffff)
const BASE_DIM = C(0x4a3a28)
const BASE_LEAD = C(0xff3a22)
const BEAM_ME = C(0x6dff8a)
const BEAM_NPC = C(0xff4030)
const HIT = C(0xfff2b8)
const SIGHT_ON = C(0x6dff8a)
const SIGHT_OFF = C(0x7a5a34)

const SIGHT_AT = [4, 7, 10] as const

export interface BattleView {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  readonly rows: number
  /** 逐帧：按对战状态写灯色 / 弹道 / 准星；(px, pz) = 池心（对战坐标是池心相对）。 */
  update(b: Battle, px: number, pz: number): void
  hide(): void
  dispose(): void
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export function createBattleView(ctx: ModCtx, cx: number, cz: number): BattleView {
  const mobile = ctx.tier === 'mobile'
  const rows = ROWS[ctx.tier]
  const bucket = new Bucket()
  const y0 = WATER_Y + BOARD_Y
  const k = new Kit(bucket).at(cx, y0, cz)

  // ── 灯笼匾：桅杆 + 方匣 + 黄顶 + 四面灯格 ──
  const colW = 0.31
  const rowH = 0.13
  const W = LASER_CAPACITY * colW + 0.3
  const H = rows * rowH + 0.42
  k.cyl(0x4a3524, 0.13, 0.1, BOARD_Y - 2.1 - H / 2, mobile ? 5 : 6, 0, -(BOARD_Y - 2.1), 0)
  k.box(0x241c16, W, H, W, 0, 0, 0)
  k.box(0xe0b020, W + 0.16, 0.12, W + 0.16, 0, H / 2 + 0.06, 0)
  k.box(0xe0b020, W + 0.1, 0.08, W + 0.1, 0, -H / 2 - 0.04, 0)
  /** lamp[face][col][row] / base[face][col]：顶点起点（每盏 6 个顶点）。 */
  const lamp: number[][][] = []
  const base: number[][] = []
  for (let f = 0; f < 4; f++) {
    const face = k.at(0, 0, 0, (f * Math.PI) / 2)
    const z = W / 2 + 0.012
    lamp.push([])
    base.push([])
    for (let c = 0; c < LASER_CAPACITY; c++) {
      const x = (c - (LASER_CAPACITY - 1) / 2) * colW
      lamp[f].push([])
      for (let r = 0; r < rows; r++) {
        lamp[f][c].push(vcount(bucket))
        face.plane(OFF.getHex(), colW - 0.06, rowH - 0.035, x, -H / 2 + 0.33 + r * rowH, z)
      }
      base[f].push(vcount(bucket))
      face.plane(BASE_DIM.getHex(), colW - 0.06, 0.07, x, -H / 2 + 0.14, z)
    }
  }
  const staticEnd = vcount(bucket)

  // ── 动态段：每艘一束弹道（两片十字）+ 一团命中闪（两片十字）+ 三颗准星点 ──
  const beam0 = vcount(bucket)
  for (let i = 0; i < LASER_CAPACITY * 4; i++) k.plane(0xffffff, 0.01, 0.01, 0, 0, 0)
  const sight0 = vcount(bucket)
  for (let i = 0; i < SIGHT_AT.length; i++) k.plane(SIGHT_OFF.getHex(), 0.01, 0.01, 0, 0, 0)
  const total = vcount(bucket)

  const g = bucket.build()
  let mesh: THREE.Mesh | null = null
  if (g) {
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, WATER_Y + 2.5, cz), 16)
    ;(g.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    const mat = ctx.toon.make
      ? ctx.toon.make({ key: 'laser-battle-glow', night: true, side: THREE.DoubleSide })
      : ctx.toon.slot('night', g)
    mat.emissiveIntensity = 0.9
    mesh = new THREE.Mesh(g, mat)
    mesh.name = 'pacific.laser-battle'
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.visible = false
  }
  const pos = g ? (g.attributes.position as THREE.BufferAttribute) : null
  const col = g ? (g.attributes.color as THREE.BufferAttribute) : null
  // 动态段起点前的坐标都是静态的：塌掉的弹道 / 准星初始化成一点
  const collapse = (from: number, n: number) => {
    if (!pos) return
    const a = pos.array as Float32Array
    for (let v = from; v < from + n; v++) {
      a[v * 3] = cx
      a[v * 3 + 1] = y0
      a[v * 3 + 2] = cz
    }
  }
  collapse(beam0, total - beam0)

  const paint = (v0: number, n: number, c: THREE.Color) => {
    const a = col!.array as Float32Array
    for (let v = v0; v < v0 + n; v++) {
      a[v * 3] = c.r
      a[v * 3 + 1] = c.g
      a[v * 3 + 2] = c.b
    }
  }
  /** 一片四边形（6 顶点）：p ± u·w 到 q ± u·w。 */
  const quad = (v0: number, px: number, py: number, pz: number, qx: number, qy: number, qz: number, ux: number, uy: number, uz: number, w: number) => {
    const a = pos!.array as Float32Array
    const P = [
      [px - ux * w, py - uy * w, pz - uz * w],
      [px + ux * w, py + uy * w, pz + uz * w],
      [qx + ux * w, qy + uy * w, qz + uz * w],
      [qx - ux * w, qy - uy * w, qz - uz * w],
    ]
    const order = [0, 1, 2, 0, 2, 3]
    for (let s = 0; s < 6; s++) {
      const p = P[order[s]]
      const j = (v0 + s) * 3
      a[j] = p[0]
      a[j + 1] = p[1]
      a[j + 2] = p[2]
    }
  }

  let colorKey = ''
  const lastHits = new Array<number>(LASER_CAPACITY).fill(0)
  const blinkT = new Array<number>(LASER_CAPACITY).fill(-Infinity)

  return {
    mesh,
    tri: Math.round(total / 3),
    rows,
    update(b, px, pz) {
      if (!mesh || !pos || !col) return
      mesh.visible = true
      col.clearUpdateRanges()
      const T = b.T
      // ── 计分匾 ──
      for (let i = 0; i < LASER_CAPACITY; i++) {
        if (b.boats[i].hits > lastHits[i]) blinkT[i] = T
        lastHits[i] = b.boats[i].hits
      }
      const top = Math.max(...b.boats.map(x => x.hits))
      const blinkOn = blinkT.map(t0 => T - t0 < 0.4)
      const key = `${lastHits.join(',')}|${blinkOn.map(x => (x ? 1 : 0)).join('')}`
      if (key !== colorKey) {
        colorKey = key
        for (let c = 0; c < LASER_CAPACITY; c++) {
          const h = lastHits[c]
          const me = c === b.slot
          for (let r = 0; r < rows; r++) {
            const level = h > r ? Math.floor((h - 1 - r) / rows) + 1 : 0
            const newest = blinkOn[c] && r === (h - 1) % rows
            const cc = newest ? FLASH : level === 0 ? OFF : level === 1 ? (me ? ME_LIT : NPC_LIT) : me ? ME_LIT2 : NPC_LIT2
            for (let f = 0; f < 4; f++) paint(lamp[f][c][r], 6, cc)
          }
          const bc = top > 0 && h === top ? BASE_LEAD : me ? ME_LIT : BASE_DIM
          for (let f = 0; f < 4; f++) paint(base[f][c], 6, bc)
        }
        col.addUpdateRange(0, staticEnd * 3)
      }
      // ── 弹道 + 命中闪 ──
      const hy = WATER_Y + 0.75
      for (let i = 0; i < LASER_CAPACITY; i++) {
        const v = beam0 + i * 24
        let shot = null
        for (let s = b.shots.length - 1; s >= 0; s--) if (b.shots[s].from === i) {
          shot = b.shots[s]
          break
        }
        const age = shot ? (T - shot.t) / SHOT_KEEP : 1
        if (!shot || age >= 1) {
          collapse(v, 24)
          continue
        }
        const ax = px + shot.ax
        const az = pz + shot.az
        const bx = px + shot.bx
        const bz = pz + shot.bz
        const ay = WATER_Y + 0.95
        const by = shot.to >= 0 ? hy : WATER_Y + 0.9
        const w = 0.06 * (1 - age)
        const dx = bx - ax
        const dz = bz - az
        const L = Math.hypot(dx, dz) || 1
        quad(v, ax, ay, az, bx, by, bz, 0, 1, 0, w)
        quad(v + 6, ax, ay, az, bx, by, bz, -dz / L, 0, dx / L, w)
        const bc = i === b.slot ? BEAM_ME : BEAM_NPC
        paint(v, 12, bc)
        if (shot.to >= 0) {
          const s = 0.55 * (1 - age * 0.6)
          quad(v + 12, bx, by - s, bz, bx, by + s, bz, -dz / L, 0, dx / L, s * 0.5)
          quad(v + 18, bx - (dx / L) * s, by, bz - (dz / L) * s, bx + (dx / L) * s, by, bz + (dz / L) * s, 0, 1, 0, s * 0.5)
          paint(v + 12, 12, HIT)
        } else collapse(v + 12, 12)
      }
      // ── 准星：自己船头前三颗点，对上了变绿 ──
      if (b.slot >= 0 && (b.phase() === 'fight' || b.phase() === 'launch')) {
        const me = b.boats[b.slot]
        const on = b.phase() === 'fight' && aim(b.boats, b.slot).to >= 0
        const fx = Math.sin(me.yaw)
        const fz = Math.cos(me.yaw)
        for (let s = 0; s < SIGHT_AT.length; s++) {
          const d = SIGHT_AT[s]
          const x = px + me.x + fx * d
          const z = pz + me.z + fz * d
          const r = 0.09 + s * 0.03
          quad(sight0 + s * 6, x, WATER_Y + 0.95 - r, z, x, WATER_Y + 0.95 + r, z, -fz, 0, fx, r)
          paint(sight0 + s * 6, 6, on ? SIGHT_ON : SIGHT_OFF)
        }
      } else collapse(sight0, total - sight0)
      pos.clearUpdateRanges()
      pos.addUpdateRange(beam0 * 3, (total - beam0) * 3)
      pos.needsUpdate = true
      col.addUpdateRange(beam0 * 3, (total - beam0) * 3)
      col.needsUpdate = true
    },
    hide() {
      if (mesh) mesh.visible = false
      colorKey = ''
      lastHits.fill(0)
      blinkT.fill(-Infinity)
    },
    dispose() {
      g?.dispose()
    },
  }
}
