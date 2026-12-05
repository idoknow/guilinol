// V2 请上台的 3D 部分：举牌、四张大扑克（牌扇）、帽里升起的同牌、NPC 助手、台上光圈合成一个网格（与大厅同一份舞台自发光材质），
// 只改顶点位置 / 颜色做动画；不在本项目演出段时整网格隐藏。
import { BufferAttribute, Color, Mesh, Sphere, Vector3 } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import type { ModCtx } from '../../mods/host.ts'
import flow from './flow.ts'
import { stageMaterial } from './hall.ts'
import { hall, volunteer, world } from './seat.ts'
import {
  along, card, cardCount, cards, chair, columns, createShow, hatCard, npcSlots, pressShow, raiseFrom, rise, showBusy, showHud,
  showSeconds, spot, stepShow, tripLength, tripPath, vanish, type Show,
} from './stage.ts'

const id = 'west.castle'
const ivory = 0xeee3cc
const glow = new Color(0xffd27a)
const red = 0xb8352f
const ink = 0x2a2326
const brass = 0xdba65b
const wood = 0x583b32
const shirt = 0x3f6f8c
const pants = 0x3a3036
const skin = 0xe0b48f

interface Piece { start: number; end: number; ax: number; ay: number; az: number }

/** 帽里 / 牌架上的一张牌：牌身 + 1–4 个菱形花色（红黑相间），正面朝观众（局部 +z）。 */
function deck(k: Kit, i: number) {
  k.box(ivory, card.w, card.h, 0.025, 0, 0, 0)
  const pip = i % 2 ? ink : red
  const at = [[[0, 0]], [[0, 0.14], [0, -0.14]], [[-0.1, 0.16], [0, 0], [0.1, -0.16]], [[-0.09, 0.14], [0.09, 0.14], [-0.09, -0.14], [0.09, -0.14]]][i]
  for (const [x, y] of at) k.box(pip, 0.085, 0.085, 0.012, x, y, 0.016, 0, 0, Math.PI / 4)
}

function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const ease = (u: number) => {
  const x = Math.min(1, Math.max(0, u))
  return x * x * (3 - 2 * x)
}

export function mountShow(ctx: ModCtx) {
  const pool = ctx.tier === 'mobile' ? 6 : 9
  const bucket = new Bucket()
  const room = new Kit(bucket).at(hall.x, 0, hall.z, hall.yaw)
  const count = () => bucket.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
  const piece = (ax: number, ay: number, az: number, draw: (k: Kit) => void): Piece => {
    const start = count()
    draw(room.at(ax, ay, az))
    return { start, end: count(), ax, ay, az }
  }

  const placards = Array.from({ length: pool }, (_, j) => piece(0, 0, 0, k => {
    k.box(wood, 0.035, 0.46, 0.035, 0, 0.23, 0)
    k.box(j ? ivory : brass, 0.28, 0.2, 0.03, 0, 0.52, 0)
  }))
  const deckPieces = cards.map((c, i) => piece(c.x, c.y, c.z, k => deck(k.at(0, 0, 0, 0, 0, c.roll), i)))
  const bodies = deckPieces.map(p => p.start)
  const twins = cards.map((_, i) => piece(hatCard.x, hatCard.y0, hatCard.z, k => deck(k, i)))
  const halo = piece(spot[0], 0.49, spot[2], k => k.cyl(0xf3dba5, 0.32, 0.32, 0.012, 10, 0, 0.002, 0))
  const helper = piece(0, 0, 0, k => {
    for (const side of [-1, 1]) {
      k.block(pants, 0.13, 0.8, 0.16, side * 0.09, 0, 0)
      k.block(shirt, 0.09, 0.52, 0.11, side * 0.25, 0.82, 0)
    }
    k.block(shirt, 0.38, 0.56, 0.22, 0, 0.78, 0)
    k.ball(skin, 0.13, 0, 1.5, 0, 6, 4)
    k.ball(0x2b211d, 0.135, 0, 1.56, 0.02, 6, 3, 0.7)
  })

  const geometry = bucket.build()!
  // 部件会走遍整个大厅：包围球罩住大厅，免得被视锥裁掉。
  geometry.boundingSphere = new Sphere(new Vector3(hall.x, 2, hall.z), 9)
  const pos = geometry.getAttribute('position') as BufferAttribute
  const nor = geometry.getAttribute('normal') as BufferAttribute
  const col = geometry.getAttribute('color') as BufferAttribute
  const restP = pos.array.slice(), restN = nor.array.slice(), restC = col.array.slice()
  const mesh = new Mesh(geometry, stageMaterial(ctx))
  mesh.name = 'west.castle:show'
  mesh.visible = false

  const hc = Math.cos(hall.yaw), hs = Math.sin(hall.yaw)
  const anchor = new Vector3()
  /** 部件绕自身锚点缩放 s、转 yaw，再平移到大厅局部 (x, y, z)。 */
  function place(p: Piece, x: number, y: number, z: number, s: number, yaw = 0) {
    world(p.ax, p.ay, p.az, anchor)
    const ox = hc * (x - p.ax) + hs * (z - p.az), oz = -hs * (x - p.ax) + hc * (z - p.az), oy = y - p.ay
    const c = Math.cos(yaw), si = Math.sin(yaw)
    for (let i = p.start; i < p.end; i++) {
      const rx = restP[i * 3] - anchor.x, ry = restP[i * 3 + 1] - anchor.y, rz = restP[i * 3 + 2] - anchor.z
      pos.setXYZ(i, anchor.x + ox + s * (c * rx + si * rz), anchor.y + oy + s * ry, anchor.z + oz + s * (-si * rx + c * rz))
      const nx = restN[i * 3], nz = restN[i * 3 + 2]
      nor.setXYZ(i, c * nx + si * nz, restN[i * 3 + 1], -si * nx + c * nz)
    }
  }
  const home = (p: Piece, s: number) => place(p, p.ax, p.ay, p.az, s)

  let show: Show = createShow()
  let active = false
  let clock = 0
  let npcs: number[] = []
  let rand = Math.random
  let toast: string | null = null
  let told = false
  let ball = 0
  const up = new Float32Array(pool)
  const hi = new Float32Array(cardCount)
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  const at = [0, 0, 0]
  const now = () => ctx.ride?.()
  const riding = () => {
    const r = now()
    return !!r && r.id === id && r.stage === 'ride'
  }
  /** 本班同场的游客：框架让乘坐中的游客停在上座点、隐去不画。 */
  const riders = () => {
    let n = 0
    for (const a of ctx.agents ?? []) if (a.activity === 'ride' && Math.hypot(a.x - flow.load![0], a.z - flow.load![1]) < 1.5) n++
    return Math.min(n, 39)
  }

  function paint(dt: number) {
    // 举牌：玩家那块（0 号，黄铜色）按 F 立起；游客的错开 0.5 s 一块块举。
    for (let j = 0; j < pool; j++) {
      const slot = j === 0 ? now()?.slot ?? 0 : show.raisers[j - 1]
      const want = show.phase === 'raise' && (j === 0 ? show.raised : j - 1 < show.raisers.length && clock >= raiseFrom + 0.4 + 0.5 * j)
      if (slot === undefined) up[j] = 0
      const k = ease(up[j])
      if (k <= 0 || slot === undefined) home(placards[j], 0)
      else {
        const c = chair(Math.floor(slot / columns), slot % columns)
        place(placards[j], c.x + 0.24, c.y + 0.5 - 0.25 * (1 - k), c.z - 0.08, k)
      }
      up[j] = Math.min(1, Math.max(0, up[j] + (want ? 1 : -1) * dt / 0.25))
    }
    // 牌：高亮那张顺牌扇方向抽出一截、放大、牌身泛暖光；选定后缩没。
    for (let i = 0; i < cardCount; i++) {
      const target = show.phase === 'pick' && show.hi === i ? 1 : 0
      hi[i] += (target - hi[i]) * (1 - Math.exp(-dt * 12))
      const c = cards[i]
      const gone = show.chosen === i ? vanish(show) : 1
      place(deckPieces[i], c.x - Math.sin(c.roll) * 0.14 * hi[i], c.y + Math.cos(c.roll) * 0.14 * hi[i], c.z + 0.06 * hi[i], (1 + 0.1 * hi[i]) * gone)
      for (let v = bodies[i]; v < bodies[i] + 36; v++) {
        col.setXYZ(v, restC[v * 3] + (glow.r - restC[v * 3]) * hi[i], restC[v * 3 + 1] + (glow.g - restC[v * 3 + 1]) * hi[i], restC[v * 3 + 2] + (glow.b - restC[v * 3 + 2]) * hi[i])
      }
      const r = show.chosen === i ? rise(show) : 0
      if (r <= 0) home(twins[i], 0)
      else place(twins[i], hatCard.x, hatCard.y0 + (hatCard.y1 - hatCard.y0) * r, hatCard.z, Math.min(1, r * 3), (1 - r) * Math.PI * 2)
    }
    // 台上光圈：助手站上台就亮。
    const len = show.slot >= 0 ? tripLength(show.slot) : 1
    const onStage = show.who && show.d >= len - 0.6 ? ease((show.d - len + 0.6) / 0.6) : 0
    place(halo, halo.ax, halo.ay, halo.az, onStage)
    // NPC 助手：从座位起身、沿过道上台、回座后隐去；玩家上台时由座位函数接管玩家自己。
    if (show.who === 'npc' && show.d > 0) {
      const pts = tripPath(show.slot)
      const [fx, fz] = along(pts, show.d, at)
      const first = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2])
      const back = show.phase === 'back' || show.phase === 'done'
      let yaw = Math.atan2(-(back ? -fx : fx), -(back ? -fz : fz))
      if (show.d >= len - 1e-3) {
        const k = show.phase === 'pick' ? cards[show.hi] : { x: hatCard.x, z: hatCard.z }
        yaw = Math.atan2(-(k.x - at[0]), -(k.z - at[2]))
      }
      if (show.d < first) yaw = 0
      const walking = show.phase === 'go' || show.phase === 'back'
      place(helper, at[0], at[1] - 1.6 + (walking ? 0.03 * Math.abs(Math.sin(clock * 9)) : 0), at[2], ease(show.d / first), yaw)
    } else home(helper, 0)
    pos.needsUpdate = true
    nor.needsUpdate = true
    col.needsUpdate = true
  }

  function stop() {
    active = false
    mesh.visible = false
    volunteer.slot = -1
    volunteer.d = 0
    volunteer.look = -1
    volunteer.back = false
  }

  return {
    mesh,
    on: () => active,
    /** 已走进大厅（入场前段、散场后段仍在洞口附近）。 */
    inside: () => active && clock > 4 && clock < showSeconds - 4,
    busy: () => active && riding() && showBusy(show),
    hud: () => (active && riding() ? showHud(show) : null),
    press: () => pressShow(show),
    takeToast() {
      const t = toast
      toast = null
      return t
    },
    /** 揭牌时悬球升顶的比例。 */
    ballUp: () => ball,
    step(dt: number) {
      const on = riding()
      if (on && !active) {
        active = true
        clock = 0
        show = createShow()
        told = false
        rand = mulberry((Math.random() * 2 ** 32) >>> 0)
        npcs = npcSlots(riders(), now()!.slot)
        up.fill(0)
        hi.fill(0)
        mesh.visible = true
      } else if (!on && active) stop()
      ball = Math.min(1, Math.max(0, ball + (active && show.revealT >= 0 ? 1 : -1) * dt / 0.6))
      if (!active) return
      clock += dt
      // 同班游客陆续落座：举手窗开前一直重数。
      if (show.phase === 'wait') npcs = npcSlots(riders(), now()!.slot)
      stepShow(show, dt, clock, { playerSlot: now()!.slot, npcs, rand, maxRaisers: pool - 1 })
      volunteer.slot = show.who === 'player' ? show.slot : -1
      volunteer.d = show.d
      volunteer.look = show.phase === 'pick' ? show.hi : show.revealT >= 0 ? -1 : 1
      volunteer.back = show.phase === 'back' || show.phase === 'done'
      if (show.assisted && !told && rise(show) >= 1) {
        told = true
        toast = link.achievement('merryland.castle.assist') ? '猜中了，就是你那张 · 解锁「魔术助手」' : '猜中了，就是你那张'
      }
      paint(dt)
    },
    reset() {
      stop()
      show = createShow()
      ball = 0
      toast = null
    },
    dispose() {
      stop()
      geometry.dispose()
    },
  }
}
