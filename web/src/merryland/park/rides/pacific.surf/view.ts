/**
 * 飞艇冲浪 V2 拾珠的场景件（three）。一个网格、一份 ctx.toon 自发光变体（自发光 = 顶点色），1 DC：
 * - 珍珠：沿航线的低多边形小球（世界坐标，轻轻起伏）；被拾走时上浮缩没，之后塌成一点。
 * - 船头灯格匾：木匾斜靠在船头盖板上、面朝乘客，顶沿低于前排眼位（不挡前方水道），每颗珠一盏灯。达标前的灯座暗红、
 *   之后的暗褐；你拾的亮金、同船拾的珠白，最新一盏白闪一下；全船够数后匾框转金。顶点按船体矩阵逐帧变换（船局部建模），
 *   偏航、侧倾一起跟。
 * - 水门：终点前水道两侧木栏上一对铜嘴，够数时两股水交叉拱过船顶（水珠排在网格末尾，drawRange 收放；做法同 dream.water）。
 * 不在本项目乘坐段整网格隐藏（0 DC / 0△）。坐标 = 园区 root 局部（与 surfPose 同系）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { WATER_Y } from '../../terrain.ts'
import { PEARL_R, sample, worldOf, type Haul, type Pearl, type Route } from './haul.ts'
import { PEARL_Y } from './route.ts'

const PEARL = 0xf3ecdc
/** 珍珠顶亮底暗（顶点色假高光，不加材质）。 */
const PEARL_TOP = 0xfffaf4
const PEARL_LOW = 0xcdb9a6
const BOARD = 0x3a2414
const TRIM = 0x6a4428
const TRIM_LIT = 0xffd27a
const SOCKET_GOAL = 0x5a2418
const SOCKET_BONUS = 0x2c241e
const MINE = 0xffc94a
const CREW = 0xf2ead6
const FLASH = 0xffffff
const FLAG = 0xd8282a
const BRASS = 0xc8973a
const DROP = [0xbfe9f5, 0xe9f8fb] as const

/** 匾心（船局部：+z 船头、+x 左舷；坐在 boats.ts 船头盖板上，顶沿 ≈ 1.27 低于前排眼位 1.37）、后仰角、每排灯数、行距。 */
const PLAQUE = { y: 1.17, z: 2.55, w: 1.09, tilt: -0.5, perRow: 9, row: 0.085, lampH: 0.06 } as const
const POP_T = 0.35
const FLASH_T = 0.35
/** 水门：嘴离航线中心、出水高、拱高（拱顶 ≈ 水面 + 2.35，高过乘客头顶约 0.9 m）、每股水珠数。 */
const ARCH = { off: 1.42, base: 0.5, top: 1.85 } as const
const DROPS = { desktop: 12, mobile: 7 } as const

export interface HaulView {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  update(h: Haul, boat: THREE.Matrix4, t: number): void
  hide(): void
  dispose(): void
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export function createHaulView(ctx: ModCtx, route: Route, pearls: readonly Pearl[], target: number): HaulView {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const n = pearls.length

  // ── 珍珠（世界坐标）──
  const pearl0 = vcount(bucket)
  const centers: number[] = []
  for (const p of pearls) {
    const [x, z] = worldOf(route, p.s, p.lat)
    centers.push(x, PEARL_Y, z)
    k.ball(PEARL, PEARL_R, x, PEARL_Y, z, mobile ? 5 : 6, mobile ? 3 : 4)
  }
  const perPearl = n ? (vcount(bucket) - pearl0) / n : 0

  // ── 船头灯格匾（船局部）──
  const plaque0 = vcount(bucket)
  // 匾面朝乘客（局部 −z），顶沿向乘客后仰；灯从乘客看去自左（+x）往右排
  const b = k.at(0, PLAQUE.y, PLAQUE.z, 0, PLAQUE.tilt)
  const rows = Math.max(1, Math.ceil(n / PLAQUE.perRow))
  const cols = Math.min(n, PLAQUE.perRow)
  const H = rows * PLAQUE.row + 0.05
  b.box(BOARD, PLAQUE.w, H, 0.05, 0, 0, 0.04)
  const trim0 = vcount(bucket)
  b.box(TRIM, PLAQUE.w + 0.08, 0.05, 0.08, 0, H / 2 + 0.02, 0.04)
  b.box(TRIM, PLAQUE.w + 0.08, 0.05, 0.08, 0, -H / 2 - 0.02, 0.04)
  const trim1 = vcount(bucket)
  const lamp: number[] = []
  const pitch = (PLAQUE.w - 0.1) / cols
  const lampX = (i: number) => ((cols - 1) / 2 - (i % PLAQUE.perRow)) * pitch
  const lampY = (i: number) => ((rows - 1) / 2 - Math.floor(i / PLAQUE.perRow)) * PLAQUE.row
  for (let i = 0; i < n; i++) {
    lamp.push(vcount(bucket))
    b.plane(i < target ? SOCKET_GOAL : SOCKET_BONUS, pitch - 0.03, PLAQUE.lampH, lampX(i), lampY(i), -0.012, Math.PI)
  }
  // 够数那一盏的下沿钉一枚小红标
  if (target > 0 && target <= n) b.box(FLAG, 0.05, 0.018, 0.02, lampX(target - 1), lampY(target - 1) - PLAQUE.lampH / 2 - 0.006, -0.012)
  const plaque1 = vcount(bucket)

  // ── 水门：两只铜嘴（世界坐标）──
  const ax = sample(route, route.x, route.arch)
  const az = sample(route, route.z, route.arch)
  const arx = sample(route, route.rx, route.arch)
  const arz = sample(route, route.rz, route.arch)
  const nozzle = (side: number): [number, number] => [ax + arx * ARCH.off * side, az + arz * ARCH.off * side]
  for (const side of [-1, 1]) {
    const [nx, nz] = nozzle(side)
    k.cyl(BRASS, 0.09, 0.06, 0.38, 5, nx, WATER_Y + 0.3, nz)
  }
  // 水珠排最后：drawRange 收放
  const drop0 = vcount(bucket)
  const perJet = DROPS[ctx.tier]
  for (let i = 0; i < perJet * 2; i++) k.ball(DROP[i % 2], 0.12, 0, 0, 0, 5, 3, 1.35)
  const total = vcount(bucket)
  const perDrop = (total - drop0) / (perJet * 2)

  const g = bucket.build()
  let mesh: THREE.Mesh | null = null
  if (g) {
    ;(g.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.normal as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    const mat = ctx.toon.make
      ? ctx.toon.make({ key: 'surf-haul-glow', night: true, side: THREE.DoubleSide })
      : ctx.toon.slot('night', g)
    mat.emissiveIntensity = 0.5
    mesh = new THREE.Mesh(g, mat)
    mesh.name = 'pacific.surf-haul'
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.frustumCulled = false
    mesh.visible = false
    g.setDrawRange(0, drop0)
  }
  const pos = g ? (g.attributes.position as THREE.BufferAttribute) : null
  const nor = g ? (g.attributes.normal as THREE.BufferAttribute) : null
  const col = g ? (g.attributes.color as THREE.BufferAttribute) : null
  const P = pos ? (pos.array as Float32Array) : new Float32Array(0)
  const N = nor ? (nor.array as Float32Array) : new Float32Array(0)
  const C = col ? (col.array as Float32Array) : new Float32Array(0)
  // 原始顶点：珍珠 / 水珠存相对球心的偏移，匾存船局部坐标与法线
  const pearlOff = P.slice(pearl0 * 3, plaque0 * 3)
  for (let i = 0; i < n; i++) {
    for (let v = 0; v < perPearl; v++) {
      const j = (i * perPearl + v) * 3
      pearlOff[j] -= centers[i * 3]
      pearlOff[j + 1] -= centers[i * 3 + 1]
      pearlOff[j + 2] -= centers[i * 3 + 2]
    }
  }
  const tmpC = new THREE.Color()
  if (col) {
    const lo = new THREE.Color(PEARL_LOW)
    const mid = new THREE.Color(PEARL)
    const hi = new THREE.Color(PEARL_TOP)
    for (let v = 0; v < plaque0 - pearl0; v++) {
      const f = pearlOff[v * 3 + 1] / PEARL_R
      tmpC.copy(f < 0 ? lo : mid).lerp(f < 0 ? mid : hi, f < 0 ? f + 1 : f)
      C[(pearl0 + v) * 3] = tmpC.r
      C[(pearl0 + v) * 3 + 1] = tmpC.g
      C[(pearl0 + v) * 3 + 2] = tmpC.b
    }
  }
  const plaqueP = P.slice(plaque0 * 3, plaque1 * 3)
  const plaqueN = N.slice(plaque0 * 3, plaque1 * 3)
  const dropOff = P.slice(drop0 * 3, total * 3)
  const socket = C.slice(plaque0 * 3, plaque1 * 3)
  const paint = (v0: number, cnt: number, hex: number) => {
    tmpC.setHex(hex)
    for (let v = v0; v < v0 + cnt; v++) {
      C[v * 3] = tmpC.r
      C[v * 3 + 1] = tmpC.g
      C[v * 3 + 2] = tmpC.b
    }
  }
  const placePearl = (i: number, y: number, s: number) => {
    const cx = centers[i * 3]
    const cz = centers[i * 3 + 2]
    for (let v = 0; v < perPearl; v++) {
      const j = (i * perPearl + v) * 3
      const o = (pearl0 + i * perPearl + v) * 3
      P[o] = cx + pearlOff[j] * s
      P[o + 1] = y + pearlOff[j + 1] * s
      P[o + 2] = cz + pearlOff[j + 2] * s
    }
  }
  let colorKey = ''

  return {
    mesh,
    tri: Math.round(total / 3),
    update(h, boat, t) {
      if (!mesh || !pos || !nor || !col) return
      mesh.visible = true
      // 珍珠：漂着的轻轻起伏；刚拾走的上浮缩没；早拾走的塌成一点
      const gone = new Map<number, number>()
      for (const e of h.log) gone.set(e.i, e.T)
      for (let i = 0; i < n; i++) {
        const at = gone.get(i)
        if (at === undefined) placePearl(i, PEARL_Y + 0.03 * Math.sin(t * 2.2 + i * 1.7), 1)
        else {
          const k = (h.T - at) / POP_T
          if (k < 1) placePearl(i, PEARL_Y + 0.7 * k * (2 - k), 1 - k)
          else placePearl(i, PEARL_Y - 1, 0)
        }
      }
      // 匾：船局部 → 世界
      const e = boat.elements
      for (let v = 0; v < plaque1 - plaque0; v++) {
        const j = v * 3
        const x = plaqueP[j]
        const y = plaqueP[j + 1]
        const z = plaqueP[j + 2]
        const o = (plaque0 + v) * 3
        P[o] = e[0] * x + e[4] * y + e[8] * z + e[12]
        P[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
        P[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
        const a = plaqueN[j]
        const bb = plaqueN[j + 1]
        const c = plaqueN[j + 2]
        N[o] = e[0] * a + e[4] * bb + e[8] * c
        N[o + 1] = e[1] * a + e[5] * bb + e[9] * c
        N[o + 2] = e[2] * a + e[6] * bb + e[10] * c
      }
      // 灯：按拾取先后点亮
      const newest = h.log.length && h.T - h.log[h.log.length - 1].T < FLASH_T ? h.log.length - 1 : -1
      const reached = h.reached()
      const key = `${h.log.length}|${newest}|${reached ? 1 : 0}`
      if (key !== colorKey) {
        colorKey = key
        C.set(socket, plaque0 * 3)
        for (let i = 0; i < h.log.length && i < n; i++) paint(lamp[i], 6, i === newest ? FLASH : h.log[i].me ? MINE : CREW)
        if (reached) paint(trim0, trim1 - trim0, TRIM_LIT)
        col.clearUpdateRanges()
        col.addUpdateRange(plaque0 * 3, (plaque1 - plaque0) * 3)
        col.needsUpdate = true
      }
      // 水门
      const k = h.spray()
      if (k === null) g!.setDrawRange(0, drop0)
      else {
        g!.setDrawRange(0, total)
        const [lx, lz] = nozzle(-1)
        const [rx, rz] = nozzle(1)
        const grow = Math.min(1, k / 0.18)
        const fade = k > 0.82 ? (1 - k) / 0.18 : 1
        for (let d = 0; d < perJet * 2; d++) {
          const jet = d < perJet ? 0 : 1
          const u = ((t * 1.15 + (d % perJet) / perJet) % 1) * grow
          const [x0, z0, x1, z1] = jet ? [rx, rz, lx, lz] : [lx, lz, rx, rz]
          const along = jet ? 0.25 : -0.25
          const x = x0 + (x1 - x0) * u - arz * along
          const z = z0 + (z1 - z0) * u + arx * along
          const y = WATER_Y + ARCH.base + 4 * ARCH.top * u * (1 - u)
          const s = fade
          for (let v = 0; v < perDrop; v++) {
            const j = (d * perDrop + v) * 3
            const o = (drop0 + d * perDrop + v) * 3
            P[o] = x + dropOff[j] * s
            P[o + 1] = y + dropOff[j + 1] * s
            P[o + 2] = z + dropOff[j + 2] * s
          }
        }
      }
      pos.clearUpdateRanges()
      pos.addUpdateRange(pearl0 * 3, (total - pearl0) * 3)
      pos.needsUpdate = true
      nor.clearUpdateRanges()
      nor.addUpdateRange(plaque0 * 3, (plaque1 - plaque0) * 3)
      nor.needsUpdate = true
    },
    hide() {
      if (mesh) mesh.visible = false
      colorKey = ''
    },
    dispose() {
      g?.dispose()
    },
  }
}
