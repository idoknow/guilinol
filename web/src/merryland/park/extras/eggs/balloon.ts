/**
 * 彩蛋 8 · 气球工坊与许愿放飞（L1）：
 * - 14 款四档气球（街口 / 精品 / 珍藏 / 传世），造型与材质见 balloon-shapes.ts，档位越高体量越大、动作越多、特效越足；
 * - 单手最多牵 7 只，每只 14 节 Verlet 柔绳，系在右手掌心；大球绳更长、互相按真实半径分开，不穿插；
 * - 牵满 5 只给浮空（宿主 setBalloonLift）；
 * - 放飞：本机按 G 和别的玩家的放飞事件（balloon-wish.ts）走同一个 playWish()：按档位上升、拖尾、到顶炸花，
 *   传世档另有地面金圈、二段礼花；同时多场放飞时粒子按 fxShare 摊薄，粒子池固定容量（balloon-fx.ts）。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, type MldObstacle } from '../../../contract.ts'
import type { Batch } from './batch.ts'
import {
  BALLOON,
  BALLOON_SOURCES,
  REACH2_M,
  balloonBuy,
  balloonClear,
  balloonState,
  type BalloonState,
  type EggTier,
  type Float3,
} from './logic.ts'
import {
  BALLOON_BY_ID,
  BALLOON_CATALOG,
  FLOAT_MIN_BALLOONS,
  MAX_BOUQUET,
  TIER_INFO,
  leadBalloon,
  riseDist,
  riseFactor,
  type BalloonCatalogItem,
  type BalloonTier,
} from './balloon-catalog.ts'
import { createBalloonShapeKit, type BalloonVisual } from './balloon-shapes.ts'
import { createBalloonFx } from './balloon-fx.ts'
import { FLYING_CAP, fxCount, fxShare, remoteDetail, type BalloonWishEvent, type WishOrigin } from './balloon-wish.ts'

export interface BalloonPlayer {
  readonly x: number
  readonly z: number
  readonly heading?: number
  readonly concealed?: boolean
  /** 宿主相机（坐着乘坐时手藏起来，放飞起点改用相机前方）。 */
  readonly camera?: THREE.Camera
  pose?(): { readonly y: number }
  /** 实时手腕/掌心园区局部系坐标（只读无副作用）。 */
  handAnchor?(side: 'r' | 'l', out: THREE.Vector3): boolean
}

/** 手里这一束（发事件用）。 */
export interface BouquetSnapshot {
  readonly items: readonly string[]
  /** 整套「五彩浮空束」都还在手里时给套装 id（档位按套装算）。 */
  readonly bundle: string | null
  /** 放手点（园区局部系）。 */
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface BalloonEgg {
  readonly state: BalloonState
  readonly triangles: number
  /** 挂入园区场景的根组（手里的气球、柔绳、放飞中的气球、特效粒子；离园由 dispose 释放）。 */
  readonly stringMesh: THREE.Group
  /** 离玩家最近、够得着的气球摊（没有 = null）。 */
  stall(px: number, pz: number): { x: number; z: number } | null
  readonly stalls: readonly { readonly x: number; readonly z: number; readonly r: number }[]
  /** 兼容旧调用：F 快速免费领一颗街口气球。 */
  buy(): 'bought' | 'have'
  /** 按图鉴款式添加（套装一次加满多颗），返回实际新增数量。 */
  addItem(itemId: string): number
  count(): number
  /** 手里最高档（空手 0）。 */
  tierNow(): BalloonTier | 0
  hasPixelSsr(): boolean
  liftLevel(): number
  /** 当前领头气球名（toast / 票根用）。 */
  colorName(): string
  /** 手里这一束的快照（空手 null）。 */
  snapshot(): BouquetSnapshot | null
  /**
   * 演一场放飞。origin='local'：把手里这一束放出去（ev 由 snapshot 生成）；'remote'：在 ev 位置按款式现建气球放飞，
   * 远近 / 同时在飞数量决定建模型还是只出炸花。返回实际飞起来的气球数。
   */
  playWish(ev: BalloonWishEvent, origin: WishOrigin, viewer: { readonly x: number; readonly z: number }): number
  /** 正在天上的放飞场数 / 气球数 / 活粒子数（验收）。 */
  flying(): { events: number; balloons: number; particles: number }
  step(dt: number, night?: number, t?: number): void
  reset(): void
  dispose(): void
}

const SEGMENTS = 14
const NODES = SEGMENTS + 1
const RADIAL = 4
const ROPE_SLACK = 1.07
const BODY_RADIUS = 0.35
const HAND_CLEAR_RADIUS = 0.2
const BALL_BODY_RADIUS = 0.52

/** 到顶炸花初速（米/秒）。 */
const BURST_SPEED: Readonly<Record<BalloonTier, number>> = { 1: 1.6, 2: 2.6, 3: 3.4, 4: 4.4 }
/** 分层伞状槽位：[扇角, 扇半径, 手到绳结长]。 */
const SLOTS: readonly (readonly [number, number, number])[] = [
  [0.0, 0.0, 1.94],
  [0.10, 0.82, 1.2],
  [2.19, 0.82, 1.32],
  [4.29, 0.82, 1.24],
  [1.15, 0.90, 2.24],
  [3.24, 0.90, 2.32],
  [5.34, 0.90, 2.2],
]

const _handV = new THREE.Vector3()
const _camV = new THREE.Vector3()
const _camF = new THREE.Vector3()
const _tanV = new THREE.Vector3()
const _sideA = new THREE.Vector3()
const _sideB = new THREE.Vector3()
const _refX = new THREE.Vector3(1, 0, 0)
const _refZ = new THREE.Vector3(0, 0, 1)

type P3 = { x: number; y: number; z: number }

function repelBody(p: P3, cx: number, cz: number, y0: number, y1: number, rad: number, outX: number, outZ: number): void {
  if (p.y < y0 || p.y > y1) return
  const dx = p.x - cx
  const dz = p.z - cz
  const d = Math.hypot(dx, dz)
  if (d >= rad) return
  if (d < 1e-4) {
    p.x = cx + outX * rad
    p.z = cz + outZ * rad
  } else {
    const s = rad / d
    p.x = cx + dx * s
    p.z = cz + dz * s
  }
}

function buildRopeGeometry(): THREE.BufferGeometry {
  const vCount = NODES * RADIAL
  const indices: number[] = []
  for (let s = 0; s < SEGMENTS; s++) {
    const a = s * RADIAL
    const b = (s + 1) * RADIAL
    for (let r = 0; r < RADIAL; r++) {
      const r1 = (r + 1) % RADIAL
      indices.push(a + r, b + r, b + r1, a + r, b + r1, a + r1)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vCount * 3), 3).setUsage(THREE.DynamicDrawUsage))
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vCount * 3), 3).setUsage(THREE.DynamicDrawUsage))
  geo.setIndex(indices)
  return geo
}

function updateRopeTube(geo: THREE.BufferGeometry, nodes: readonly P3[], radius: number): void {
  const pAttr = geo.attributes.position as THREE.BufferAttribute
  const nAttr = geo.attributes.normal as THREE.BufferAttribute
  const pArr = pAttr.array as Float32Array
  const nArr = nAttr.array as Float32Array
  for (let i = 0; i < NODES; i++) {
    const a = nodes[Math.max(0, i - 1)]!
    const b = nodes[Math.min(NODES - 1, i + 1)]!
    _tanV.set(b.x - a.x, b.y - a.y, b.z - a.z)
    if (_tanV.lengthSq() < 1e-8) _tanV.set(0, 1, 0)
    else _tanV.normalize()
    const ref = Math.abs(_tanV.y) < 0.9 ? _refX : _refZ
    _sideA.crossVectors(_tanV, ref).normalize()
    _sideB.crossVectors(_tanV, _sideA).normalize()
    const c = nodes[i]!
    for (let r = 0; r < RADIAL; r++) {
      const ang = (r / RADIAL) * Math.PI * 2
      const cs = Math.cos(ang), sn = Math.sin(ang)
      const nx = _sideA.x * cs + _sideB.x * sn
      const ny = _sideA.y * cs + _sideB.y * sn
      const nz = _sideA.z * cs + _sideB.z * sn
      const vIdx = (i * RADIAL + r) * 3
      pArr[vIdx] = c.x + nx * radius
      pArr[vIdx + 1] = c.y + ny * radius
      pArr[vIdx + 2] = c.z + nz * radius
      nArr[vIdx] = nx
      nArr[vIdx + 1] = ny
      nArr[vIdx + 2] = nz
    }
  }
  pAttr.needsUpdate = true
  nAttr.needsUpdate = true
  geo.computeBoundingSphere()
}

/** 单球弹簧跟随（尊重每颗气球各自的绳长）。 */
function bouquetFollow(b: Float3, target: P3, hand: P3, floorY: number, maxRope: number, dt: number): void {
  const h = Math.min(Math.max(dt, 0), 0.05)
  const ax = (target.x - b.x) * BALLOON.k - b.vx * BALLOON.damp
  const ay = (target.y - b.y) * BALLOON.k - b.vy * BALLOON.damp
  const az = (target.z - b.z) * BALLOON.k - b.vz * BALLOON.damp
  b.vx += ax * h; b.vy += ay * h; b.vz += az * h
  b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h
  const minY = floorY + BALLOON.minY
  if (b.y < minY) { b.y = minY; if (b.vy < 0) b.vy = 0 }
  const dx = b.x - hand.x, dy = b.y - hand.y, dz = b.z - hand.z
  const d = Math.hypot(dx, dy, dz)
  const cap = maxRope + 0.36
  if (d > cap) {
    const s = cap / d
    b.x = hand.x + dx * s
    b.y = Math.max(minY, hand.y + dy * s)
    b.z = hand.z + dz * s
  }
}

interface Held {
  readonly item: BalloonCatalogItem
  /** 生效档位（套装里的球按套装档）。 */
  readonly tier: BalloonTier
  /** 来自哪个套装（整套放飞按套装算档）。 */
  readonly via: string | null
  readonly visual: BalloonVisual
  readonly ropeGeo: THREE.BufferGeometry
  readonly ropeMesh: THREE.Mesh
  readonly pos: Float3
  readonly nodes: P3[]
  readonly prevNodes: P3[]
  readonly fanAngle: number
  readonly fanRadius: number
  /** 手到绳结长（米）。 */
  readonly ropeLen: number
  /** 绳结到球心（米）。 */
  readonly lift: number
  /** 防穿插半径（米）。 */
  readonly rad: number
  fxClock: number
  initialized: boolean
}

interface Flight {
  readonly tier: BalloonTier
  readonly accent: number
  readonly visual: BalloonVisual
  readonly ropeGeo: THREE.BufferGeometry
  readonly ropeMesh: THREE.Mesh
  readonly ropeR: number
  readonly lift: number
  readonly tail: number
  x: number; y: number; z: number
  readonly seed: number
  fxClock: number
}

interface Show {
  readonly ev: BalloonWishEvent
  readonly tier: BalloonTier
  readonly flights: Flight[]
  /** 只出炸花（远端远处 / 同时在飞太多）：炸点按事件位置推算。 */
  readonly fxOnly: boolean
  readonly ox: number
  readonly oy: number
  readonly oz: number
  readonly windX: number
  readonly windZ: number
  age: number
  readonly flightS: number
  burst: 0 | 1 | 2
  topX: number
  topY: number
  topZ: number
}

export function createBalloonEgg(_batch: Batch, opt: { player: BalloonPlayer; tier: EggTier; extra: readonly MldObstacle[] }): BalloonEgg {
  const lo = opt.tier === 'mobile'
  const pl = opt.player
  const stalls = opt.extra
    .filter(o => o.kind === 'circle' && BALLOON_SOURCES.includes(o.label ?? ''))
    .map(o => ({ x: o.x, z: o.z, r: o.kind === 'circle' ? o.r : 0.5 }))

  const state = balloonState()
  const kit = createBalloonShapeKit(lo)
  const fx = createBalloonFx(lo)
  const cap = lo ? FLYING_CAP.mobile : FLYING_CAP.desktop
  const root = new THREE.Group()
  root.name = 'mld-balloon-root'
  root.add(fx.points)

  const knotGeo = new THREE.SphereGeometry(0.024, 8, 6)
  const palmKnot = new THREE.Mesh(knotGeo, kit.ropeMat(1))
  palmKnot.name = 'mld-balloon-knot'
  palmKnot.visible = false
  root.add(palmKnot)

  const bouquet: Held[] = []
  const shows: Show[] = []
  let flyingN = 0
  let swayClock = 0

  const syncLegacyState = () => {
    state.has = bouquet.length > 0
    if (bouquet.length > 0) state.color = bouquet.length % BALLOON.colors.length
  }

  const makeRope = (tier: BalloonTier) => {
    const ropeGeo = buildRopeGeometry()
    const ropeMesh = new THREE.Mesh(ropeGeo, kit.ropeMat(tier))
    ropeMesh.name = 'mld-balloon-rope'
    ropeMesh.frustumCulled = false
    return { ropeGeo, ropeMesh }
  }
  const dropHeld = (ab: Held) => {
    root.remove(ab.visual.group)
    root.remove(ab.ropeMesh)
    ab.ropeGeo.dispose()
  }
  const dropFlight = (f: Flight) => {
    root.remove(f.visual.group)
    root.remove(f.ropeMesh)
    f.ropeGeo.dispose()
    flyingN--
  }

  const spawnOne = (item: BalloonCatalogItem, via: BalloonCatalogItem | null): boolean => {
    if (bouquet.length >= MAX_BOUQUET) {
      // 满 7 颗替掉最早那颗，总能换上新买的
      dropHeld(bouquet.shift()!)
    }
    const used = new Set(bouquet.map(b => b.fanAngle))
    const slot = SLOTS.find(s => !used.has(s[0])) ?? SLOTS[bouquet.length % SLOTS.length]!
    const [fanAngle, fanRadius, slotLen] = slot
    const visual = kit.build(item)
    const { ropeGeo, ropeMesh } = makeRope(item.tier)
    root.add(visual.group)
    root.add(ropeMesh)
    const tier = (via ? Math.max(item.tier, via.tier) : item.tier) as BalloonTier
    const nodes = Array.from({ length: NODES }, () => ({ x: pl.x, y: 1.5, z: pl.z }))
    const prevNodes = Array.from({ length: NODES }, () => ({ x: pl.x, y: 1.5, z: pl.z }))
    bouquet.push({
      item,
      tier,
      via: via?.id ?? null,
      visual,
      ropeGeo,
      ropeMesh,
      pos: { x: pl.x, y: 2.2, z: pl.z, vx: 0, vy: 0, vz: 0 },
      nodes,
      prevNodes,
      fanAngle,
      fanRadius: fanRadius * (0.85 + 0.15 * visual.scale),
      ropeLen: slotLen + (visual.scale - 1) * 0.55,
      lift: -visual.tieY * visual.scale,
      rad: visual.radius * visual.scale,
      fxClock: 0,
      initialized: false,
    })
    syncLegacyState()
    return true
  }

  const addItem = (itemId: string): number => {
    const item = BALLOON_BY_ID.get(itemId)
    if (!item) return 0
    if (item.bundle && item.bundle.length > 0) {
      let added = 0
      for (const bid of item.bundle) {
        const sub = BALLOON_BY_ID.get(bid)
        if (sub && spawnOne(sub, item)) added++
      }
      return added
    }
    return spawnOne(item, null) ? 1 : 0
  }

  /** 手里的放手点：手藏起来（坐着乘坐）时取相机前方 2.2 m、略低处。 */
  const launchPoint = (out: P3): void => {
    if (pl.concealed && pl.camera) {
      pl.camera.getWorldPosition(_camV)
      pl.camera.getWorldDirection(_camF)
      out.x = _camV.x + _camF.x * 2.2
      out.y = _camV.y - MLD_PARK_Y + _camF.y * 2.2 - 0.25
      out.z = _camV.z + _camF.z * 2.2
      return
    }
    if (pl.handAnchor?.('r', _handV)) {
      out.x = _handV.x
      out.y = _handV.y
      out.z = _handV.z
      return
    }
    out.x = pl.x
    out.y = (pl.pose ? pl.pose().y - MLD_PARK_Y : 0) + 1.0
    out.z = pl.z
  }

  const flight = (visual: BalloonVisual, tier: BalloonTier, accent: number, x: number, y: number, z: number, seed: number): Flight => {
    const { ropeGeo, ropeMesh } = makeRope(tier)
    root.add(visual.group)
    root.add(ropeMesh)
    flyingN++
    return {
      tier,
      accent,
      visual,
      ropeGeo,
      ropeMesh,
      ropeR: kit.ropeRadius(tier),
      lift: -visual.tieY * visual.scale,
      tail: 0.9 + visual.scale * 0.35,
      x, y, z,
      seed,
      fxClock: 0,
    }
  }

  /** 放手瞬间：珍藏手边一圈金光；传世脚下金圈 + 一柱上冲金星。 */
  const launchFx = (tier: BalloonTier, x: number, y: number, z: number, fy: number, share: number) => {
    const T = TIER_INFO[tier]
    if (tier === 2) fx.burst(x, y + 0.3, z, 0xfff1c0, fxCount(8, lo, share), 1.2, 0.1, 0.7)
    if (T.ring > 0 && tier === 3) fx.ring(x, y + 0.2, z, 0xf2c14e, fxCount(T.ring / 2, lo, share), 2.2, 0.12, 0.8)
    if (T.ground > 0) {
      fx.ring(x, fy + 0.08, z, 0xf2c14e, fxCount(T.ground, lo, share), 3.4, 0.2, 1.2)
      const col = fxCount(14, lo, share)
      for (let i = 0; i < col; i++) {
        const a = i * 2.39996
        fx.emit(x + Math.cos(a) * 0.25, fy + 0.2, z + Math.sin(a) * 0.25, Math.cos(a) * 0.3, 3.5 + (i % 4) * 0.8, Math.sin(a) * 0.3, i % 2 ? 0xffe9a0 : 0xd8282e, 0.16, 1.1, 1.2, 0.6, true)
      }
    }
  }

  /** 到顶炸花：档位定颗数 / 速度 / 礼环 / 二段。 */
  const finale = (s: Show, second: boolean, share: number) => {
    const T = TIER_INFO[s.tier]
    const lead = (s.ev.bundle ? BALLOON_BY_ID.get(s.ev.bundle) : undefined) ?? leadBalloon(s.ev.items.map(id => BALLOON_BY_ID.get(id)).filter((b): b is BalloonCatalogItem => !!b))
    const hex = lead?.accent ?? 0xffd858
    if (!second) {
      fx.burst(s.topX, s.topY, s.topZ, hex, fxCount(T.burst, lo, share), BURST_SPEED[s.tier], s.tier >= 3 ? 0.2 : 0.15, 1.2 + s.tier * 0.15, s.ev.seed % 7)
      if (T.ring > 0) fx.ring(s.topX, s.topY, s.topZ, s.tier === 4 ? 0xd8282e : 0xf2c14e, fxCount(T.ring, lo, share), BURST_SPEED[s.tier] * 0.9, 0.17, 1.3)
      if (s.tier === 1) fx.burst(s.topX, s.topY, s.topZ, 0xffffff, fxCount(4, lo, share), 0.8, 0.1, 0.5)
    } else {
      fx.burst(s.topX, s.topY + 1.2, s.topZ, 0xf2c14e, fxCount(T.second, lo, share), BURST_SPEED[4] * 1.15, 0.22, 1.8, (s.ev.seed % 11) + 0.5)
      // 金闪雨：慢慢飘落
      const rain = fxCount(16, lo, share)
      for (let i = 0; i < rain; i++) {
        const a = i * 2.39996
        const r = 0.6 + (i % 5) * 0.45
        fx.emit(s.topX + Math.cos(a) * r, s.topY + 1.2, s.topZ + Math.sin(a) * r, Math.cos(a) * 0.4, -0.2, Math.sin(a) * 0.4, 0xffe9a0, 0.12, 2.6, 0.25, 0.4, true)
      }
    }
  }

  return {
    state,
    triangles: 420,
    stringMesh: root,
    stalls,
    stall(px, pz) {
      let best: { x: number; z: number } | null = null
      let best2 = Infinity
      for (const s of stalls) {
        const d2 = (px - s.x) ** 2 + (pz - s.z) ** 2
        const lim = REACH2_M.balloon + s.r
        if (d2 <= lim * lim && d2 < best2) {
          best2 = d2
          best = { x: s.x, z: s.z }
        }
      }
      return best
    },
    buy() {
      if (bouquet.length === 0) {
        const r = balloonBuy(state, Math.round(pl.x * 31 + pl.z * 17) ^ 0x6a11)
        const starters = BALLOON_CATALOG.filter(b => b.tier === 1)
        spawnOne(starters[Math.abs(Math.round(pl.x + pl.z)) % starters.length]!, null)
        return r
      }
      return 'have'
    },
    addItem,
    count: () => bouquet.length,
    tierNow: () => bouquet.reduce<BalloonTier | 0>((t, b) => (b.tier > t ? b.tier : t), 0),
    hasPixelSsr: () => bouquet.some(b => b.item.pixelSsr || (b.via && BALLOON_BY_ID.get(b.via)?.pixelSsr)) || bouquet.length >= FLOAT_MIN_BALLOONS,
    liftLevel: () => (bouquet.length >= MAX_BOUQUET ? 1.25 : bouquet.length >= FLOAT_MIN_BALLOONS ? 1.0 : 0),
    colorName() {
      if (bouquet.length === 0) return '心愿气球'
      const viaId = bouquet.find(b => b.via)?.via
      const lead = viaId && bouquet.filter(b => b.via === viaId).length === BALLOON_BY_ID.get(viaId)?.bundle?.length
        ? BALLOON_BY_ID.get(viaId)!
        : leadBalloon(bouquet.map(b => b.item))!
      return bouquet.length >= 2 ? `${lead.name}等${bouquet.length}球` : lead.name
    },
    snapshot() {
      if (bouquet.length === 0) return null
      let bundle: string | null = null
      const viaId = bouquet.find(b => b.via)?.via
      if (viaId) {
        const need = BALLOON_BY_ID.get(viaId)?.bundle ?? []
        if (need.length > 0 && need.every(id => bouquet.some(b => b.via === viaId && b.item.id === id))) bundle = viaId
      }
      const p = { x: 0, y: 0, z: 0 }
      launchPoint(p)
      return { items: bouquet.map(b => b.item.id), bundle, x: p.x, y: p.y, z: p.z }
    },
    playWish(ev, origin, viewer) {
      const share = fxShare(shows.length + 1)
      const fy = pl.pose ? pl.pose().y - MLD_PARK_Y : ev.y - 1
      const groundY = origin === 'local' ? fy : ev.y - 1.0
      const wa = (ev.seed % 628) / 100
      const base = {
        ev,
        tier: ev.tier,
        flights: [] as Flight[],
        ox: ev.x,
        oy: ev.y,
        oz: ev.z,
        windX: Math.cos(wa) * 0.5,
        windZ: Math.sin(wa) * 0.5,
        age: 0,
        flightS: TIER_INFO[ev.tier].flightS,
        burst: 0 as 0 | 1 | 2,
        topX: ev.x,
        topY: ev.y,
        topZ: ev.z,
      }
      if (origin === 'local') {
        if (bouquet.length === 0) return 0
        const hidden = !!pl.concealed
        const s: Show = { ...base, fxOnly: false }
        for (let i = 0; i < bouquet.length; i++) {
          const ab = bouquet[i]!
          dropHeld(ab)
          if (hidden || !ab.initialized) {
            // 手藏着时这一束没在画面上：从相机前方的放手点按扇形重新摆开
            const a = ab.fanAngle
            ab.pos.x = ev.x + Math.cos(a) * ab.fanRadius * 0.7
            ab.pos.y = ev.y + ab.lift + ab.ropeLen * 0.45
            ab.pos.z = ev.z + Math.sin(a) * ab.fanRadius * 0.7
          }
          s.flights.push(flight(ab.visual, ab.tier, ab.item.accent, ab.pos.x, ab.pos.y, ab.pos.z, ev.seed * 0.001 + i * 1.73))
        }
        bouquet.length = 0
        palmKnot.visible = false
        syncLegacyState()
        shows.push(s)
        launchFx(ev.tier, ev.x, ev.y, ev.z, groundY, share)
        return s.flights.length
      }
      const d = Math.hypot(ev.x - viewer.x, ev.z - viewer.z)
      const detail = remoteDetail(d, flyingN, cap)
      if (detail === 'none') return 0
      const s: Show = { ...base, fxOnly: detail === 'fx' }
      if (!s.fxOnly) {
        const items = ev.items.map(id => BALLOON_BY_ID.get(id)).filter((b): b is BalloonCatalogItem => !!b)
        const bundle = ev.bundle ? BALLOON_BY_ID.get(ev.bundle) : undefined
        for (let i = 0; i < items.length && flyingN < cap; i++) {
          const it = items[i]!
          const v = kit.build(it, true)
          const [a, r, len] = SLOTS[i % SLOTS.length]!
          const tier = (bundle ? Math.max(bundle.tier, it.tier) : it.tier) as BalloonTier
          s.flights.push(flight(v, tier, it.accent, ev.x + Math.cos(a) * r * 0.7, ev.y + len * 0.45 - v.tieY * v.scale, ev.z + Math.sin(a) * r * 0.7, ev.seed * 0.001 + i * 1.73))
        }
      }
      shows.push(s)
      launchFx(ev.tier, ev.x, ev.y, ev.z, groundY, share)
      return s.flights.length
    },
    flying: () => ({ events: shows.length, balloons: flyingN, particles: fx.alive() }),
    step(dt, night = 0, t = swayClock) {
      const h = Math.min(Math.max(dt, 0), 0.05)
      swayClock += h
      const time = t || swayClock
      kit.tick(time, night)
      fx.step(h, night)
      const share = fxShare(shows.length)

      // 1. 放飞中的气球：按档位上升、随风飘、拖尾；到时炸花
      for (let si = shows.length - 1; si >= 0; si--) {
        const s = shows[si]!
        s.age += h
        const T = TIER_INFO[s.tier]
        let sx = 0, sy = 0, sz = 0
        for (const f of s.flights) {
          const k = f.seed
          f.y += (T.riseMps * riseFactor(T, s.age) + Math.sin(s.age * 1.6 + k) * 0.4) * h
          f.x += (Math.sin(s.age * 1.1 + k * 2.1) * 0.9 + s.windX) * h
          f.z += (Math.cos(s.age * 0.9 + k * 1.7) * 0.75 + s.windZ) * h
          const g = f.visual.group
          g.position.set(f.x, f.y, f.z)
          g.rotation.set(Math.sin(s.age * 1.8 + k) * 0.12, s.age * 0.45 + k, Math.cos(s.age * 1.5 + k) * 0.1)
          f.visual.animate(time, h, k)
          const tieY = f.y - f.lift
          const tail: P3[] = []
          for (let n = 0; n < NODES; n++) {
            const frac = n / SEGMENTS
            tail.push({
              x: f.x + Math.sin(time * 3.8 + k + frac * 4.5) * 0.12 * frac,
              y: tieY - frac * f.tail,
              z: f.z + Math.cos(time * 3.2 + k + frac * 4.0) * 0.12 * frac,
            })
          }
          updateRopeTube(f.ropeGeo, tail, f.ropeR)
          if (T.trailS > 0) {
            f.fxClock -= h
            if (f.fxClock <= 0) {
              f.fxClock = T.trailS / share
              fx.emit(f.x, tieY, f.z, 0, -0.4, 0, f.tier === 4 ? 0xffe9a0 : 0xf2c14e, f.tier === 4 ? 0.14 : 0.1, 1.1, 0.2, 0.5, true)
            }
          }
          sx += f.x; sy += f.y; sz += f.z
        }
        if (s.flights.length > 0) {
          s.topX = sx / s.flights.length
          s.topY = sy / s.flights.length
          s.topZ = sz / s.flights.length
        } else {
          s.topX = s.ox + s.windX * s.age
          s.topY = s.oy + 1.6 + riseDist(T, s.age)
          s.topZ = s.oz + s.windZ * s.age
        }
        if (s.burst === 0 && s.age >= s.flightS) {
          s.burst = 1
          finale(s, false, share)
          for (const f of s.flights) dropFlight(f)
          s.flights.length = 0
        }
        if (s.burst === 1 && T.second > 0 && s.age >= s.flightS + 0.45) {
          s.burst = 2
          finale(s, true, share)
        }
        if (s.age >= s.flightS + (T.second > 0 ? 0.5 : 0)) shows.splice(si, 1)
      }

      if (bouquet.length === 0) return

      const hide = !!pl.concealed
      palmKnot.visible = !hide
      if (hide) {
        for (const ab of bouquet) {
          ab.visual.group.visible = false
          ab.ropeMesh.visible = false
        }
        return
      }

      const fy = pl.pose ? pl.pose().y - MLD_PARK_Y : 0
      const head = pl.heading ?? 0
      const rx = -Math.cos(head)
      const rz = Math.sin(head)
      const fx0 = Math.sin(head)
      const fz0 = Math.cos(head)

      let handX = pl.x + rx * 0.28 + fx0 * 0.06
      let handY = fy + 0.96
      let handZ = pl.z + rz * 0.28 + fz0 * 0.06
      if (pl.handAnchor?.('r', _handV)) {
        handX = _handV.x
        handY = _handV.y
        handZ = _handV.z
      }
      palmKnot.position.set(handX, handY, handZ)

      const bodyY0 = fy + 0.18
      const bodyY1 = fy + 1.88
      const hand = { x: handX, y: handY, z: handZ }

      // 2. 手里每颗：弹簧跟随、按真实半径互相分开、14 段 Verlet 柔绳
      for (let idx = 0; idx < bouquet.length; idx++) {
        const ab = bouquet[idx]!
        const a = ab.fanAngle + head * 0.35
        const fanX = Math.cos(a) * ab.fanRadius
        const fanZ = Math.sin(a) * ab.fanRadius
        const swayX = Math.sin(swayClock * 1.45 + idx * 1.7) * 0.11
        const swayZ = Math.cos(swayClock * 1.2 + idx * 2.1) * 0.11
        const swayY = Math.sin(swayClock * 1.9 + idx * 1.3) * 0.065

        const target = {
          x: handX + rx * 0.44 - fx0 * 0.14 + fanX + swayX,
          y: Math.max(handY + ab.ropeLen * 0.88 + ab.lift, fy + BALLOON.minY + 0.22) + swayY,
          z: handZ + rz * 0.44 - fz0 * 0.14 + fanZ + swayZ,
        }

        if (!ab.initialized) {
          ab.pos.x = target.x
          ab.pos.y = target.y
          ab.pos.z = target.z
          ab.pos.vx = ab.pos.vy = ab.pos.vz = 0
          const botY = ab.pos.y - ab.lift
          for (let i = 0; i < NODES; i++) {
            const frac = i / SEGMENTS
            ab.nodes[i]!.x = ab.prevNodes[i]!.x = handX + (ab.pos.x - handX) * frac
            ab.nodes[i]!.y = ab.prevNodes[i]!.y = handY + (botY - handY) * frac
            ab.nodes[i]!.z = ab.prevNodes[i]!.z = handZ + (ab.pos.z - handZ) * frac
          }
          ab.initialized = true
        }

        bouquetFollow(ab.pos, target, hand, fy, ab.ropeLen + ab.lift, h)
        for (let pass = 0; pass < 3; pass++) {
          for (let j = 0; j < idx; j++) {
            const other = bouquet[j]!
            const minD = ab.rad + other.rad + 0.06
            const ddx = ab.pos.x - other.pos.x
            const ddy = ab.pos.y - other.pos.y
            const ddz = ab.pos.z - other.pos.z
            const dd = Math.hypot(ddx, ddy, ddz)
            if (dd < minD) {
              const nx = dd > 1e-4 ? ddx / dd : Math.cos(ab.fanAngle)
              const ny = dd > 1e-4 ? ddy / dd : 0.25
              const nz = dd > 1e-4 ? ddz / dd : Math.sin(ab.fanAngle)
              const push = (minD - dd) * 0.85
              ab.pos.x += nx * push
              ab.pos.y += ny * push * 0.55
              ab.pos.z += nz * push
            }
          }
        }
        repelBody(ab.pos, pl.x, pl.z, fy + 0.1, fy + 2.02 + ab.lift, Math.max(BALL_BODY_RADIUS, ab.rad + 0.2), rx, rz)

        const dxB = ab.pos.x - handX
        const dyB = ab.pos.y - ab.lift - handY
        const dzB = ab.pos.z - handZ
        const distB = Math.hypot(dxB, dyB, dzB)
        const maxSpan = Math.hypot(ab.ropeLen, ab.fanRadius + 0.45 + ab.rad)
        if (distB > maxSpan) {
          const k = maxSpan / distB
          ab.pos.x = handX + dxB * k
          ab.pos.y = handY + dyB * k + ab.lift
          ab.pos.z = handZ + dzB * k
        }

        const g = ab.visual.group
        g.visible = true
        g.position.set(ab.pos.x, ab.pos.y, ab.pos.z)
        const tiltX = Math.max(-0.28, Math.min(0.28, (ab.pos.z - handZ) * 0.22))
        const tiltZ = Math.max(-0.28, Math.min(0.28, -(ab.pos.x - handX) * 0.22))
        g.rotation.set(tiltX, head + Math.sin(swayClock * 0.8 + idx) * 0.28, tiltZ)
        ab.visual.animate(time, h, idx * 1.3)

        // 手持档位光：珍藏偶尔落金闪，传世一直洒金粉
        const T = TIER_INFO[ab.tier]
        if (T.holdFxS > 0) {
          ab.fxClock -= h
          if (ab.fxClock <= 0) {
            ab.fxClock = T.holdFxS * (lo ? 2 : 1)
            const ang = Math.random() * Math.PI * 2 // rng:visual
            const rr = ab.rad * (0.5 + Math.random() * 0.6) // rng:visual
            fx.emit(ab.pos.x + Math.cos(ang) * rr, ab.pos.y - ab.lift * 0.3, ab.pos.z + Math.sin(ang) * rr, 0, -0.25, 0, ab.tier === 4 ? 0xffe9a0 : 0xf2c14e, ab.tier === 4 ? 0.11 : 0.09, 1.4, 0.15, 0.4, true)
          }
        }

        // Verlet 14 段柔绳
        const topX = ab.pos.x
        const topY = ab.pos.y - ab.lift
        const topZ = ab.pos.z
        const restSpan = Math.max(Math.hypot(topX - handX, topY - handY, topZ - handZ) * ROPE_SLACK, ab.ropeLen * 0.95)
        const segLen = restSpan / SEGMENTS
        const damp = 0.87
        const windX = (Math.sin(swayClock * 1.9 + idx) * 0.26 + rx * 0.16) * h * h
        const windZ = (Math.cos(swayClock * 1.5 + idx) * 0.22 + rz * 0.16) * h * h
        const gravY = -0.35 * h * h
        const nodes = ab.nodes
        const prev = ab.prevNodes
        nodes[0]!.x = prev[0]!.x = handX
        nodes[0]!.y = prev[0]!.y = handY
        nodes[0]!.z = prev[0]!.z = handZ
        nodes[NODES - 1]!.x = prev[NODES - 1]!.x = topX
        nodes[NODES - 1]!.y = prev[NODES - 1]!.y = topY
        nodes[NODES - 1]!.z = prev[NODES - 1]!.z = topZ
        for (let i = 1; i < NODES - 1; i++) {
          const cur = nodes[i]!, prv = prev[i]!
          const vx = (cur.x - prv.x) * damp
          const vy = (cur.y - prv.y) * damp
          const vz = (cur.z - prv.z) * damp
          prv.x = cur.x; prv.y = cur.y; prv.z = cur.z
          cur.x += vx + windX
          cur.y += vy + gravY
          cur.z += vz + windZ
        }
        for (let iter = 0; iter < 5; iter++) {
          nodes[0]!.x = handX; nodes[0]!.y = handY; nodes[0]!.z = handZ
          nodes[NODES - 1]!.x = topX; nodes[NODES - 1]!.y = topY; nodes[NODES - 1]!.z = topZ
          for (let i = 0; i < SEGMENTS; i++) {
            const a2 = nodes[i]!, b2 = nodes[i + 1]!
            const dx = b2.x - a2.x, dy = b2.y - a2.y, dz = b2.z - a2.z
            const d = Math.hypot(dx, dy, dz) || 1e-5
            const diff = (d - segLen) / d
            if (i === 0) {
              b2.x -= dx * diff; b2.y -= dy * diff; b2.z -= dz * diff
            } else if (i === SEGMENTS - 1) {
              a2.x += dx * diff; a2.y += dy * diff; a2.z += dz * diff
            } else {
              const half = diff * 0.5
              a2.x += dx * half; a2.y += dy * half; a2.z += dz * half
              b2.x -= dx * half; b2.y -= dy * half; b2.z -= dz * half
            }
          }
          for (let i = 1; i < NODES - 1; i++) {
            const frac = i / SEGMENTS
            const rad = HAND_CLEAR_RADIUS + (BODY_RADIUS - HAND_CLEAR_RADIUS) * Math.min(1, frac * 2.5)
            repelBody(nodes[i]!, pl.x, pl.z, bodyY0, bodyY1, rad, rx, rz)
          }
        }
        for (let i = 1; i < NODES - 1; i++) {
          const p0 = nodes[i - 1]!, p1 = nodes[i]!, p2 = nodes[i + 1]!
          p1.x = p1.x * 0.68 + (p0.x + p2.x) * 0.16
          p1.y = p1.y * 0.68 + (p0.y + p2.y) * 0.16
          p1.z = p1.z * 0.68 + (p0.z + p2.z) * 0.16
        }
        ab.ropeMesh.visible = true
        updateRopeTube(ab.ropeGeo, nodes, kit.ropeRadius(ab.item.tier))
      }
      syncLegacyState()
    },
    reset() {
      balloonClear(state)
      for (const ab of bouquet) dropHeld(ab)
      bouquet.length = 0
      for (const s of shows) for (const f of s.flights) dropFlight(f)
      shows.length = 0
      palmKnot.visible = false
      syncLegacyState()
    },
    dispose() {
      for (const ab of bouquet) dropHeld(ab)
      bouquet.length = 0
      for (const s of shows) for (const f of s.flights) dropFlight(f)
      shows.length = 0
      root.remove(fx.points)
      fx.dispose()
      knotGeo.dispose()
      kit.dispose()
    },
  }
}
