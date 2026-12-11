/**
 * 随身特效系统（L1）：本机和别的玩家走同一条路——每人一个「佩戴者」，按公开佩戴状态（WearPublic）画环绕 / 拖尾 / 宠物 / 路标。
 *
 * - 本机：收藏 / 佩戴存 localStorage（wear-catalog.ts），点卡 tap() 改完 rev+1，publicState() 就是要同步出去的包；
 * - 别人：upsertRemote(包) 校验后收，moveRemote() 喂位置；3 s 没位置更新就收掉；
 * - 预算：粒子全进一个池（1 次 DC）；宠物 / 彩绸各 1 次 DC，就近封顶（WEAR_CAP）；路标每款 1 个 InstancedMesh 全员共用、环形复用；远处的人降频 / 不发（wearRate）；
 * - 乘坐中 / 身体藏起（pose = null）：本机全部收起，不发粒子。
 * - 粒子抖动只是画面：用本模块自己的 LCG，不进模拟、不碰 全局随机数。
 */
import * as THREE from 'three'
import {
  WEAR_BY_ID,
  WEAR_CAP,
  WEAR_LOD,
  WEAR_POOL,
  WEAR_SLOT_BLOCK,
  acceptWearPublic,
  loadWear,
  pathDrops,
  pickNearest,
  sanitizeWearPublic,
  saveWear,
  tapWear,
  wearPublic,
  wearRate,
  type WearPublic,
  type WearResult,
  type WearState,
  type WearStore,
} from './wear-catalog.ts'
import { WEAR_SHAPE, createWearFx, type WearShape } from './wear-fx.ts'
import { createPetKit, type PetKind, type PetMesh } from './wear-pets.ts'
import { createRibbon, type Ribbon } from './wear-ribbon.ts'
import { createMirrorDiscs } from './wear-mirror.ts'
import { PATH_SPEC, createPathMarks, type PathKind } from './wear-path.ts'

export interface WearPose {
  readonly x: number
  /** 脚底高度（园区局部）。 */
  readonly y: number
  readonly z: number
  /** 朝向：前方 = (sin h, cos h)。 */
  readonly heading: number
}

interface PetState {
  readonly mesh: PetMesh
  readonly kind: PetKind
  x: number
  y: number
  z: number
  yaw: number
  ph: number
  /** 小动作计时（鸬鹚绕圈 / 锦鲤跃起）。 */
  actT: number
  act: number
  ang: number
  cx: number
  cz: number
}

interface Wearer {
  readonly who: string
  readonly local: boolean
  pub: WearPublic
  x: number
  y: number
  z: number
  heading: number
  px: number
  pz: number
  spd: number
  mx: number
  mz: number
  /** 本帧走了几米（传送记 0）。 */
  moved: number
  /** 路标：累计路程 / 下一座落哪边。 */
  pathAcc: number
  pathSide: number
  seen: number
  dist: number
  hidden: boolean
  readonly seed: number
  aAcc: number
  tAcc: number
  pAcc: number
  stepAcc: number
  stepSide: number
  bigT: number
  rippleT: number
  silkT: number
  /** 脚下水镜淡入（象山水月）。 */
  mirA: number
  block: number
  pet: PetState | null
  ribbon: Ribbon | null
  /** 模拟玩家（?verify 压测）：绕 (cx, cz) 走圈。 */
  sim?: { cx: number; cz: number; r: number; w: number; a: number }
}

export interface WearStats {
  readonly wearers: number
  readonly pets: number
  readonly ribbons: number
  readonly blocks: number
  readonly particles: number
  readonly pool: number
  readonly drawCalls: number
  readonly mirrors: number
  /** 路标还立着的座数（全员合计）。 */
  readonly marks: number
  /** 本系统每帧 CPU 耗时（毫秒，指数平均）。 */
  readonly stepMs: number
  readonly local: WearPublic
  readonly petTris: Readonly<Record<PetKind, number>>
  readonly pathTris: Readonly<Record<PathKind, number>>
}

export interface WearSystem {
  readonly root: THREE.Group
  readonly state: WearState
  tap(id: string, spend: (n: number, reason: string) => number | null, balance: () => number): WearResult
  publicState(): WearPublic
  /** 收别人的佩戴包（先校验、旧包不收）。 */
  upsertRemote(raw: unknown): boolean
  moveRemote(who: string, x: number, y: number, z: number, heading: number): void
  dropRemote(who: string): void
  /** ?verify 压测：n 个模拟玩家戴满四栏、绕 (cx, cz) 半径 r 走圈。 */
  simulate(n: number, cx: number, cy: number, cz: number, r: number): number
  /** 刚戴上：身边一圈亮一下（本机反馈）。 */
  flourish(id: string): void
  step(dt: number, elapsed: number, night: number, sun: THREE.Vector3, local: WearPose | null): void
  stats(): WearStats
  dispose(): void
}

const OSM_COLORS = [0xf2b324, 0xffc93c, 0xffe08a, 0xf6a21e] as const
/** 角度差折到 (-π, π]。 */
const wrapA = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))

export function createWearSystem(tier: 'desktop' | 'mobile', store?: WearStore | null): WearSystem {
  const lo = tier === 'mobile'
  const state = loadWear(store)
  let rev = 1
  const fx = createWearFx(lo ? WEAR_POOL.mobile : WEAR_POOL.desktop, WEAR_CAP.orbits[tier], WEAR_SLOT_BLOCK)
  const pets = createPetKit(lo)
  const root = new THREE.Group()
  root.name = 'mld-wear-root'
  root.add(fx.points)
  const mirror = createMirrorDiscs(WEAR_CAP.orbits[tier])
  root.add(mirror.mesh)
  const paths = createPathMarks(lo)
  root.add(paths.group)
  let stepMs = 0
  const blocks: (Wearer | null)[] = Array.from({ length: WEAR_CAP.orbits[tier] }, () => null)
  const wearers = new Map<string, Wearer>()
  const rateScale = lo ? 0.6 : 1
  let elapsedNow = 0
  let nightNow = 0

  let seed = 0x3c6ef372
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const hash = (n: number) => {
    const s = Math.sin(n * 12.9898) * 43758.5453
    return s - Math.floor(s)
  }

  const make = (who: string, local: boolean, pub: WearPublic, x: number, y: number, z: number, heading: number): Wearer => ({
    who,
    local,
    pub,
    x,
    y,
    z,
    heading,
    px: x,
    pz: z,
    spd: 0,
    mx: Math.sin(heading),
    mz: Math.cos(heading),
    moved: 0,
    pathAcc: 0,
    pathSide: 1,
    seen: elapsedNow,
    dist: 0,
    hidden: false,
    seed: (who.length * 7.31 + [...who].reduce((s, ch) => s + ch.charCodeAt(0), 0) * 0.37) % 6.2832,
    aAcc: 0,
    tAcc: 0,
    pAcc: 0,
    stepAcc: 0,
    stepSide: 1,
    bigT: 3,
    rippleT: 0,
    silkT: 0,
    mirA: 0,
    block: -1,
    pet: null,
    ribbon: null,
  })

  const freePet = (w: Wearer) => {
    if (!w.pet) return
    root.remove(w.pet.mesh.mesh)
    w.pet.mesh.dispose()
    w.pet = null
  }
  const freeRibbon = (w: Wearer) => {
    if (!w.ribbon) return
    root.remove(w.ribbon.mesh)
    w.ribbon.dispose()
    w.ribbon = null
  }
  const freeBlock = (w: Wearer) => {
    if (w.block < 0) return
    fx.clearBlock(w.block)
    blocks[w.block] = null
    w.block = -1
  }
  const drop = (w: Wearer) => {
    freePet(w)
    freeRibbon(w)
    freeBlock(w)
    wearers.delete(w.who)
  }

  // ── 发粒子小工具 ──
  const emitN = (acc: number, perSec: number, dt: number, rate: number, f: () => void): number => {
    let a = acc + perSec * rate * rateScale * dt
    let k = 0
    while (a >= 1 && k < 10) {
      a -= 1
      k++
      f()
    }
    return a >= 1 ? 0 : a
  }
  const ring = (x: number, y: number, z: number, hex: number, n: number, speed: number, size: number, life: number, shape: WearShape = WEAR_SHAPE.glow) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      fx.emit(x, y, z, Math.cos(a) * speed, 0.05, Math.sin(a) * speed, hex, size, life, shape, 0, 0.9)
    }
  }
  const burst = (x: number, y: number, z: number, hex: number, n: number, speed: number, size: number, life: number, shape: WearShape) => {
    for (let i = 0; i < n; i++) {
      const yy = 1 - ((i + 0.5) / n) * 2
      const r = Math.sqrt(1 - yy * yy)
      const a = i * 2.39996 + rnd()
      fx.emit(x, y, z, Math.cos(a) * r * speed, yy * speed * 0.8 + speed * 0.35, Math.sin(a) * r * speed, hex, size, life, shape, 1.2, 1.3, (rnd() - 0.5) * 5, i % 2 === 0)
    }
  }

  // ── 环绕 ──
  const _v = new THREE.Vector3()
  const auraStep = (w: Wearer, id: string, t: number, dt: number, rate: number) => {
    const fy = w.y
    if (id === 'aura-osmanthus') {
      w.aAcc = emitN(w.aAcc, 14, dt, rate, () => {
        const a = rnd() * Math.PI * 2
        const r = 0.25 + rnd() * 1.05
        fx.emit(
          w.x + Math.cos(a) * r + w.mx * w.spd * 0.45,
          fy + 2.2 + rnd() * 0.6,
          w.z + Math.sin(a) * r + w.mz * w.spd * 0.45,
          Math.sin(t + a) * 0.22,
          -(0.45 + rnd() * 0.35),
          Math.cos(t * 0.8 + a) * 0.22,
          OSM_COLORS[(rnd() * 4) | 0]!,
          0.085 + rnd() * 0.045,
          3.2,
          WEAR_SHAPE.flower,
          0.05,
          0.3,
          (rnd() - 0.5) * 4,
        )
      })
      return
    }
    if (id === 'aura-firefly') {
      const fly = (j: number, out: THREE.Vector3) => {
        const h1 = hash(j * 3.1 + w.seed)
        const h2 = hash(j * 5.7 + w.seed * 2)
        const h3 = hash(j * 9.3 + w.seed * 3)
        const r = 0.45 + 0.55 * h1 + Math.sin(t * 0.9 + j) * 0.12
        const a = t * (0.45 + 0.55 * h2) * (j % 2 ? 1 : -1) + j * 2.4
        return out.set(w.x + Math.cos(a) * r, fy + 0.4 + 1.6 * h3 + Math.sin(t * 1.3 + j) * 0.18, w.z + Math.sin(a) * r)
      }
      if (w.block >= 0) {
        // 14 只萤火，每只两格：外晕 + 亮芯（白天靠深黄芯看得见，入夜外晕放大）
        const b = w.block * WEAR_SLOT_BLOCK
        const nn = Math.min(1, nightNow)
        for (let j = 0; j < 14; j++) {
          fly(j, _v)
          const blink = (0.55 - 0.3 * nn) + (0.45 + 0.3 * nn) * Math.max(0, Math.sin(t * (1.6 + hash(j + w.seed) * 1.5) + j * 1.7)) ** 0.6
          fx.setFixed(b + j * 2, _v.x, _v.y, _v.z, 0xd8f06a, 0.28 + 0.12 * nn, blink * (0.5 + 0.25 * nn), WEAR_SHAPE.glow)
          fx.setFixed(b + j * 2 + 1, _v.x, _v.y, _v.z, j % 3 === 0 ? 0xffc81a : 0xb8dc1e, 0.1, blink, WEAR_SHAPE.glow)
        }
      }
      // 第二层：萤火掠过留下的短余光
      w.aAcc = emitN(w.aAcc, 10, dt, rate, () => {
        fly((rnd() * 14) | 0, _v)
        fx.emit(_v.x, _v.y, _v.z, 0, 0.05, 0, 0xd8f06a, 0.07, 0.8, WEAR_SHAPE.glow, 0, 2)
      })
      return
    }
    if (id === 'aura-moon') {
      const was = w.bigT
      w.bigT -= dt
      let pulse = 0
      if (w.bigT < 0) {
        const u = -w.bigT / 1.2
        if (u >= 1) w.bigT = 8
        else pulse = Math.sin(Math.PI * u)
      }
      if (was > 0 && w.bigT <= 0 && rate > 0) {
        // 月华满身：新月洒一把星 + 脚下大水纹
        burst(w.x, fy + 2.28, w.z, 0xffd36a, Math.round(24 * rate), 1.6, 0.1, 1.4, WEAR_SHAPE.star)
        ring(w.x, fy + 0.05, w.z, 0x9fd4ff, Math.round(26 * rate), 1.6, 0.1, 1.6)
      }
      if (w.block >= 0) {
        const b = w.block * WEAR_SLOT_BLOCK
        const RA = 1.0 * (1 + pulse * 0.55)
        for (let j = 0; j < 14; j++) {
          const a = t * 0.8 + (j / 14) * Math.PI * 2
          fx.setFixed(b + j, w.x + Math.cos(a) * RA, fy + 1.02 + Math.sin(a * 2 + t) * 0.05, w.z + Math.sin(a) * RA, j % 2 ? 0xf2c14e : 0xffd98a, j % 2 ? 0.24 : 0.13, 0.95, j % 2 ? WEAR_SHAPE.star : WEAR_SHAPE.glow, t * 1.5 + j)
        }
        const tilt = 0.44
        const spin = t * 0.3
        for (let j = 0; j < 10; j++) {
          const a = -t * 0.5 + (j / 10) * Math.PI * 2
          const lx = Math.cos(a) * 1.22
          const lz0 = Math.sin(a) * 1.22
          const ly = lz0 * Math.sin(tilt)
          const lz = lz0 * Math.cos(tilt)
          const x = lx * Math.cos(spin) - lz * Math.sin(spin)
          const z = lx * Math.sin(spin) + lz * Math.cos(spin)
          fx.setFixed(b + 14 + j, w.x + x, fy + 1.3 + ly, w.z + z, 0x5aaee0, 0.19, 0.92, WEAR_SHAPE.star, -t * 2 + j)
        }
        const my = fy + 2.28 + Math.sin(t * 1.2) * 0.06
        fx.setFixed(b + 26, w.x, my, w.z, 0xffe6a0, 1.25 + pulse * 0.5, 0.3 + pulse * 0.25, WEAR_SHAPE.glow)
        fx.setFixed(b + 24, w.x, my, w.z, 0xffd36a, (lo ? 0.72 : 0.8) * (1 + pulse * 0.25), 1, WEAR_SHAPE.moon, 0.5 + Math.sin(t * 0.5) * 0.1)
      }
      // 新月落星
      w.aAcc = emitN(w.aAcc, 6, dt, rate, () => {
        fx.emit(w.x + (rnd() - 0.5) * 0.5, fy + 2.15, w.z + (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.2, -0.3, (rnd() - 0.5) * 0.2, 0xffd98a, 0.08, 1.6, WEAR_SHAPE.star, 0.15, 0.4, 0, true)
      })
      // 脚下水镜（wear-mirror.ts）之外，再从水面冒几点月光
      w.rippleT -= dt
      if (w.rippleT <= 0 && rate > 0) {
        w.rippleT = 0.5
        const a = rnd() * Math.PI * 2
        const r = 0.3 + rnd() * 1.2
        fx.emit(w.x + Math.cos(a) * r, fy + 0.06, w.z + Math.sin(a) * r, 0, 0.55, 0, 0xcfeeff, 0.1, 1.2, WEAR_SHAPE.glow, -0.1, 0.6, 0, true)
      }
    }
  }

  // ── 拖尾 ──
  const trailStep = (w: Wearer, id: string, t: number, dt: number, rate: number) => {
    const fy = w.y
    const moving = w.spd > 0.5
    const rx = -w.mz
    const rz = w.mx
    if (id === 'trail-petal' || id === 'trail-splash') {
      if (!moving || rate <= 0) return
      const stride = id === 'trail-petal' ? 0.55 : 0.5
      w.stepAcc += w.spd * dt
      while (w.stepAcc >= stride) {
        w.stepAcc -= stride
        w.stepSide = -w.stepSide
        const sx = w.x + rx * w.stepSide * 0.12 - w.mx * 0.1
        const sz = w.z + rz * w.stepSide * 0.12 - w.mz * 0.1
        if (id === 'trail-petal') {
          for (let k = 0; k < 3; k++) fx.emit(sx + (rnd() - 0.5) * 0.12, fy + 0.04, sz + (rnd() - 0.5) * 0.12, 0, 0, 0, OSM_COLORS[k % 4]!, 0.1, 2.6, WEAR_SHAPE.flower, 0, 4, 0)
          fx.emit(sx, fy + 0.1, sz, (rnd() - 0.5) * 0.3, 0.6, (rnd() - 0.5) * 0.3, 0xffe08a, 0.08, 1.2, WEAR_SHAPE.flower, 0.3, 0.6, 3)
        } else {
          ring(sx, fy + 0.04, sz, 0x9fd4ff, lo ? 9 : 14, 0.95, 0.1, 0.8)
          for (let k = 0; k < 7; k++) {
            const s = (rnd() - 0.5) * 1.2
            const back = 0.6 + rnd() * 0.7
            fx.emit(sx, fy + 0.08, sz, -w.mx * back + rx * s, 1.6 + rnd() * 1.0, -w.mz * back + rz * s, k % 2 ? 0x5aaee0 : 0x9fd4ff, 0.12, 0.75, WEAR_SHAPE.drop, 7, 0.3)
          }
        }
      }
      if (id === 'trail-splash' && w.spd > 3) {
        w.tAcc = emitN(w.tAcc, 6, dt, rate, () => {
          fx.emit(w.x - w.mx * 0.3 + (rnd() - 0.5) * 0.3, fy + 0.15, w.z - w.mz * 0.3 + (rnd() - 0.5) * 0.3, 0, 0.3, 0, 0xe8f6ff, 0.12, 0.5, WEAR_SHAPE.glow, -0.2, 1.5)
        })
      }
      return
    }
    if (id === 'trail-silk') {
      const rb = w.ribbon
      if (!rb) return
      // 沿绸洒金星：走动时多、站着少
      w.tAcc = emitN(w.tAcc, moving ? 12 : 3, dt, rate, () => {
        rb.point(Math.floor(rb.n / 3 + rnd() * (rb.n * 2) / 3), _v)
        fx.emit(_v.x, _v.y, _v.z, (rnd() - 0.5) * 0.3, 0.2 + rnd() * 0.2, (rnd() - 0.5) * 0.3, 0xf2c14e, 0.09, 1.1, WEAR_SHAPE.star, 0.4, 1, 0, true)
      })
      if (w.block >= 0) {
        const b = w.block * WEAR_SLOT_BLOCK
        fx.setFixed(b + 25, rb.tail.x, rb.tail.y, rb.tail.z, 0xd8282e, 0.24, 1, WEAR_SHAPE.xiuqiu, t * 2.2)
      }
      // 每 7 s 绣球抖一下：金星 + 红花
      w.silkT += dt
      if (w.silkT >= 7 && rate > 0) {
        w.silkT = 0
        burst(rb.tail.x, rb.tail.y, rb.tail.z, 0xf2c14e, Math.round(14 * rate), 1.4, 0.09, 1.1, WEAR_SHAPE.star)
        burst(rb.tail.x, rb.tail.y, rb.tail.z, 0xd8282e, Math.round(8 * rate), 1.0, 0.11, 1.6, WEAR_SHAPE.flower)
      }
    }
  }

  // ── 宠物 ──
  const petStep = (w: Wearer, p: PetState, t: number, dt: number, rate: number, sun: THREE.Vector3, night: number) => {
    const fx0 = Math.sin(w.heading)
    const fz0 = Math.cos(w.heading)
    const rx = -fz0
    const rz = fx0
    const k = 1 - Math.exp(-dt * 5)
    p.ph += dt
    const m = p.mesh.mesh
    if (p.kind === 'pet-luohan') {
      const tx = w.x - rx * 0.55 - fx0 * 0.55
      const tz = w.z - rz * 0.55 - fz0 * 0.55
      const ox = p.x
      const oz = p.z
      p.x += (tx - p.x) * k
      p.z += (tz - p.z) * k
      const v = Math.hypot(p.x - ox, p.z - oz) / Math.max(dt, 1e-3)
      p.ang += dt * (v > 0.3 ? 9 : 3.2)
      const hop = Math.abs(Math.sin(p.ang))
      p.y = w.y + (v > 0.3 ? hop * 0.22 : hop ** 6 * 0.09)
      // 跑着朝跑的方向，停下慢慢转头看主人
      const want = v > 0.3 ? Math.atan2(p.x - ox, p.z - oz) : Math.atan2(w.x - p.x, w.z - p.z)
      p.yaw += wrapA(want - p.yaw) * Math.min(1, dt * (v > 0.3 ? 12 : 3))
      const sq = 1 - 0.1 * (1 - hop)
      m.scale.set(1.25 / Math.sqrt(sq), 1.25 * sq, 1.25 / Math.sqrt(sq))
      m.position.set(p.x, p.y, p.z)
      m.rotation.set(0, p.yaw, 0)
      p.mesh.setAngles(Math.sin(t * 7) * 0.35, 0, 0)
    } else if (p.kind === 'pet-cormorant') {
      p.actT -= dt
      if (p.actT <= -3) p.actT = 9 + hash(w.seed + t) * 3
      const circling = p.actT < 0
      let tx: number
      let ty: number
      let tz: number
      if (circling) {
        const a = -p.actT * 2.1 + w.seed
        tx = w.x + Math.cos(a) * 1.5
        tz = w.z + Math.sin(a) * 1.5
        ty = w.y + 1.9 + Math.sin(a * 2) * 0.25
        // 第二层：掠过时甩下的水珠
        w.pAcc = emitN(w.pAcc, 8, dt, rate, () => fx.emit(p.x, p.y - 0.05, p.z, (rnd() - 0.5) * 0.3, -0.2, (rnd() - 0.5) * 0.3, 0xcfeeff, 0.07, 0.8, WEAR_SHAPE.drop, 5, 0.3))
      } else {
        tx = w.x + rx * 0.5 - fx0 * 0.12
        tz = w.z + rz * 0.5 - fz0 * 0.12
        ty = w.y + 1.62 + Math.sin(t * 1.6 + w.seed) * 0.08
      }
      const ox = p.x
      const oz = p.z
      const kk = circling ? 1 - Math.exp(-dt * 7) : k
      p.x += (tx - p.x) * kk
      p.y += (ty - p.y) * kk
      p.z += (tz - p.z) * kk
      const vx = p.x - ox
      const vz = p.z - oz
      const v = Math.hypot(vx, vz) / Math.max(dt, 1e-3)
      if (v > 0.25) p.yaw = Math.atan2(vx, vz)
      else p.yaw = w.heading
      const fast = circling || v > 1.5
      p.ang += dt * (fast ? 11 : 7)
      const s = 0.2 + Math.sin(p.ang) * (fast ? 0.85 : 0.5)
      m.position.set(p.x, p.y + Math.sin(p.ang) * 0.02, p.z)
      m.rotation.set(fast ? 0.12 : 0, p.yaw, circling ? -0.35 : 0, 'YXZ')
      m.scale.setScalar(1.35)
      p.mesh.setAngles(-s, s, Math.sin(t * 3) * 0.15)
    } else {
      // 空游锦鲤：绕身游，过一阵跃一下
      p.cx += (w.x - p.cx) * (1 - Math.exp(-dt * 6))
      p.cz += (w.z - p.cz) * (1 - Math.exp(-dt * 6))
      p.ang += dt * 0.95
      p.actT -= dt
      let leap = 0
      if (p.actT < 0) {
        const u = -p.actT / 1.4
        if (u >= 1) {
          p.actT = 7
          if (rate > 0) {
            ring(p.x, p.y, p.z, 0xcfeeff, Math.round(16 * rate), 1.2, 0.07, 0.9)
            for (let i = 0; i < Math.round(12 * rate); i++) {
              const a = (i / 12) * Math.PI * 2
              fx.emit(p.x, p.y, p.z, Math.cos(a) * 0.9, 1.6 + rnd(), Math.sin(a) * 0.9, i % 2 ? 0x7cc4ec : 0xe8f6ff, 0.1, 0.9, WEAR_SHAPE.drop, 6, 0.3)
            }
          }
        } else leap = Math.sin(Math.PI * u)
      }
      const R = 1.35 - leap * 0.3
      p.x = p.cx + Math.cos(p.ang) * R
      p.z = p.cz + Math.sin(p.ang) * R
      p.y = w.y + 1.35 + Math.sin(p.ang * 2) * 0.2 + leap * 0.95
      // 切线方向（逆时针绕）：前方 = d/da (cos a, sin a) = (-sin a, cos a)
      p.yaw = Math.atan2(-Math.sin(p.ang), Math.cos(p.ang))
      m.position.set(p.x, p.y, p.z)
      m.rotation.set(-Math.cos(Math.PI * Math.min(1, Math.max(0, -p.actT / 1.4))) * leap * 0.6, p.yaw, -0.22, 'YXZ')
      m.scale.setScalar(1.4)
      const fin = 0.3 + Math.sin(t * 5) * 0.25
      p.mesh.setAngles(-fin, fin, Math.sin(t * 7 + w.seed) * 0.5)
      // 泡泡 + 尾后金星
      const fx1 = Math.sin(p.yaw)
      const fz1 = Math.cos(p.yaw)
      w.pAcc = emitN(w.pAcc, 10, dt, rate, () => {
        if (rnd() < 0.5) fx.emit(p.x + fx1 * 0.4, p.y, p.z + fz1 * 0.4, 0, 0.1, 0, 0xdff4ff, 0.07 + rnd() * 0.04, 1.6, WEAR_SHAPE.bubble, -0.35, 0.8)
        else fx.emit(p.x - fx1 * 0.45, p.y, p.z - fz1 * 0.45, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2, 0xffd36a, 0.08, 0.9, WEAR_SHAPE.star, 0, 1.2, 0, true)
      })
    }
    p.mesh.setLight(sun, night)
  }

  const ensurePet = (w: Wearer, kind: PetKind | null) => {
    if (w.pet && w.pet.kind !== kind) freePet(w)
    if (!kind || w.pet) return
    const mesh = pets.make(kind)
    const fx0 = Math.sin(w.heading)
    const fz0 = Math.cos(w.heading)
    w.pet = { mesh, kind, x: w.x - fx0 * 0.6, y: w.y + (kind === 'pet-luohan' ? 0 : 1.6), z: w.z - fz0 * 0.6, yaw: w.heading, ph: 0, actT: kind === 'pet-koi' ? 4 : 6, act: 0, ang: w.seed, cx: w.x, cz: w.z }
    root.add(mesh.mesh)
  }
  const ensureRibbon = (w: Wearer, on: boolean) => {
    if (!on) {
      freeRibbon(w)
      return
    }
    if (w.ribbon) return
    const it = WEAR_BY_ID.get('trail-silk')!
    w.ribbon = createRibbon(lo, it.color, it.accent)
    w.ribbon.reset(w.x, w.y + 1.32, w.z)
    root.add(w.ribbon.mesh)
  }
  /** 在 (x, z) 落一座路标，side +1 右 / -1 左（相对前进方向 m）。 */
  const plant = (kind: PathKind, w: Wearer, bx: number, bz: number, side: number, t: number) => {
    const sp = PATH_SPEC[kind]
    const rx = -w.mz
    const rz = w.mx
    const x = bx + rx * side * sp.side
    const z = bz + rz * side * sp.side
    const y = w.y
    if (kind === 'path-sprout') {
      const s = 1.35 + rnd() * 0.3
      paths.spawn(kind, x, y, z, rnd() * 6.283, s, t)
      for (let k = 0; k < 3; k++) fx.emit(x, y + 0.36 * s, z, (rnd() - 0.5) * 0.6, 0.9 + rnd() * 0.5, (rnd() - 0.5) * 0.6, OSM_COLORS[(rnd() * 4) | 0]!, 0.07, 0.9, WEAR_SHAPE.flower, 1.6, 1.2, 2)
    } else if (kind === 'path-lantern') {
      // 灯杆横臂朝路中线挑出来
      const yaw = Math.atan2(side * w.mx, side * w.mz)
      const s = 1.35
      paths.spawn(kind, x, y, z, yaw, s, t)
      const lx = x + Math.cos(yaw) * 0.18 * s
      const lz = z - Math.sin(yaw) * 0.18 * s
      burst(lx, y + 0.55 * s, lz, 0xffd36a, 5, 0.8, 0.07, 0.6, WEAR_SHAPE.star)
    } else {
      const s = 1.1 + rnd() * 0.35
      paths.spawn(kind, x, y, z, Math.atan2(side * w.mx, side * w.mz) + (rnd() - 0.5) * 0.8, s, t)
      ring(x, y + 0.05, z, 0x8fd6c8, lo ? 8 : 12, 1.1, 0.1, 0.8)
      for (let k = 0; k < 4; k++) fx.emit(x + (rnd() - 0.5) * 0.4, y + 0.1, z + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 1.2, 1.8 + rnd(), (rnd() - 0.5) * 1.2, k % 2 ? 0x63b2a6 : 0xa8e0d6, 0.1, 0.7, WEAR_SHAPE.drop, 7, 0.3)
    }
  }
  const pathStep = (w: Wearer, kind: PathKind, t: number) => {
    const sp = PATH_SPEC[kind]
    const r = pathDrops(w.pathAcc, w.moved, sp.gap)
    w.pathAcc = r.acc
    for (let k = 0; k < r.n; k++) {
      const back = (r.n - 1 - k) * sp.gap + r.acc
      const bx = w.x - w.mx * back
      const bz = w.z - w.mz * back
      if (sp.both) {
        plant(kind, w, bx, bz, 1, t)
        plant(kind, w, bx, bz, -1, t)
      } else {
        plant(kind, w, bx, bz, w.pathSide, t)
        w.pathSide = -w.pathSide
      }
    }
  }

  const needsBlock = (w: Wearer) => w.pub.aura === 'aura-firefly' || w.pub.aura === 'aura-moon' || w.pub.trail === 'trail-silk'

  const localPub = () => wearPublic('local', state, rev)

  const sys: WearSystem = {
    root,
    state,
    tap(id, spend, balance) {
      const res = tapWear(state, id, spend, balance)
      if (res.act !== 'none') {
        rev++
        saveWear(state, store)
        const me = wearers.get('local')
        if (me) me.pub = localPub()
      }
      return res
    },
    publicState: localPub,
    upsertRemote(raw) {
      const pub = sanitizeWearPublic(raw)
      if (!pub || pub.who === 'local') return false
      const w = wearers.get(pub.who)
      if (w) {
        if (!acceptWearPublic(w.pub, pub)) return false
        w.pub = pub
        return true
      }
      wearers.set(pub.who, make(pub.who, false, pub, 0, -999, 0, 0))
      return true
    },
    moveRemote(who, x, y, z, heading) {
      const w = wearers.get(who)
      if (!w || w.local) return
      if (w.y < -900) {
        w.px = x
        w.pz = z
      }
      w.x = x
      w.y = y
      w.z = z
      w.heading = heading
      w.seen = elapsedNow
    },
    dropRemote(who) {
      const w = wearers.get(who)
      if (w && !w.local) drop(w)
    },
    simulate(n, cx, cy, cz, r) {
      const ids = (slot: 'aura' | 'trail' | 'pet' | 'path') => [...WEAR_BY_ID.values()].filter(v => v.slot === slot).map(v => v.id)
      const au = ids('aura')
      const tr = ids('trail')
      const pe = ids('pet')
      const pa = ids('path')
      for (const w of [...wearers.values()]) if (w.sim) drop(w)
      for (let i = 0; i < n; i++) {
        const who = `sim${i}`
        const pub: WearPublic = { who, aura: au[i % 3]!, trail: tr[(i + 1) % 3]!, pet: pe[(i + 2) % 3]!, path: pa[(i + 1) % 3]!, rev: 1 }
        const a = (i / Math.max(1, n)) * Math.PI * 2
        const rr = r * (0.55 + 0.45 * ((i * 7) % 5) / 4)
        const w = make(who, false, pub, cx + Math.cos(a) * rr, cy, cz + Math.sin(a) * rr, a)
        w.sim = { cx, cz, r: rr, w: (i % 2 ? 1 : -1) * (0.9 + (i % 3) * 0.5) / rr, a }
        wearers.set(who, w)
      }
      return n
    },
    flourish(id) {
      const me = wearers.get('local')
      const it = WEAR_BY_ID.get(id)
      if (!me || !it || me.hidden) return
      if (it.slot === 'path') {
        // 原地站着也先立一对，看得见戴上了什么
        plant(id as PathKind, me, me.x + me.mx * 0.6, me.z + me.mz * 0.6, 1, elapsedNow)
        plant(id as PathKind, me, me.x + me.mx * 0.6, me.z + me.mz * 0.6, -1, elapsedNow)
      }
      ring(me.x, me.y + 0.08, me.z, it.accent, it.rank === 3 ? 28 : 16, 1.3, 0.1, 1.1)
      burst(me.x, me.y + 1.2, me.z, it.color, it.rank === 3 ? 30 : it.rank === 2 ? 18 : 10, 1.3, 0.1, 1.2, it.slot === 'aura' && id === 'aura-osmanthus' ? WEAR_SHAPE.flower : WEAR_SHAPE.star)
    },
    step(dt, elapsed, night, sun, local) {
      const t0 = performance.now()
      elapsedNow = elapsed
      nightNow = night
      const h = Math.min(Math.max(dt, 0), 0.05)
      // 本机
      let me = wearers.get('local')
      if (!me && local) {
        me = make('local', true, localPub(), local.x, local.y, local.z, local.heading)
        wearers.set('local', me)
      }
      if (me) {
        me.hidden = !local
        if (local) {
          me.x = local.x
          me.y = local.y
          me.z = local.z
          me.heading = local.heading
          me.seen = elapsed
        }
      }
      const lx = me?.x ?? 0
      const lz = me?.z ?? 0
      // 模拟玩家走圈；过期的远端收掉
      for (const w of [...wearers.values()]) {
        if (w.sim) {
          w.sim.a += w.sim.w * h
          w.x = w.sim.cx + Math.cos(w.sim.a) * w.sim.r
          w.z = w.sim.cz + Math.sin(w.sim.a) * w.sim.r
          w.heading = Math.atan2(-Math.sin(w.sim.a) * Math.sign(w.sim.w), Math.cos(w.sim.a) * Math.sign(w.sim.w))
          w.seen = elapsed
        } else if (!w.local && elapsed - w.seen > 3) {
          drop(w)
          continue
        }
        // 速度 / 前进方向
        const dx = w.x - w.px
        const dz = w.z - w.pz
        const d = Math.hypot(dx, dz)
        const v = h > 0 ? d / h : 0
        w.moved = 0
        if (v > 30) {
          // 传送：不算速度，绸子重摆，路标不补
          w.spd = 0
          w.ribbon?.reset(w.x, w.y + 1.32, w.z)
          if (w.pet) {
            w.pet.x = w.x
            w.pet.z = w.z
            w.pet.cx = w.x
            w.pet.cz = w.z
          }
        } else {
          w.spd += (v - w.spd) * Math.min(1, h * 8)
          w.moved = d
          if (d > 1e-4) {
            w.mx = dx / d
            w.mz = dz / d
          }
        }
        w.px = w.x
        w.pz = w.z
        w.dist = w.local ? 0 : Math.hypot(w.x - lx, w.z - lz)
        if (w.y < -900) w.hidden = true
        else if (!w.local) w.hidden = false
      }
      // 就近封顶：常驻格 / 宠物 / 彩绸
      const list = [...wearers.values()].filter(w => !w.hidden)
      const dists = list.map(w => w.dist)
      const locals = list.map(w => w.local)
      const pick = (want: (w: Wearer) => boolean, cap: number, maxM: number) => {
        const sub = list.map((w, i) => (want(w) ? i : -1)).filter(i => i >= 0)
        const sel = pickNearest(sub.map(i => dists[i]!), sub.map(i => locals[i]!), cap, maxM)
        return new Set(sel.map(j => list[sub[j]!]!))
      }
      const blockSet = pick(needsBlock, blocks.length, WEAR_LOD.half)
      const petSet = pick(w => !!w.pub.pet, WEAR_CAP.pets[tier], WEAR_LOD.pets[tier])
      const ribSet = pick(w => w.pub.trail === 'trail-silk', WEAR_CAP.ribbons[tier], WEAR_LOD.pets[tier])
      for (const w of wearers.values()) {
        if (!blockSet.has(w)) freeBlock(w)
        else if (w.block >= 0) fx.clearBlock(w.block)
      }
      for (const w of blockSet) {
        if (w.block >= 0) continue
        const free = blocks.indexOf(null)
        if (free < 0) break
        blocks[free] = w
        w.block = free
      }
      for (const w of wearers.values()) {
        const rate = w.hidden ? 0 : wearRate(w.dist, w.local)
        // 宠物
        ensurePet(w, petSet.has(w) ? (w.pub.pet as PetKind | null) : null)
        if (w.pet) petStep(w, w.pet, elapsed, h, rate, sun, night)
        // 彩绸
        ensureRibbon(w, ribSet.has(w))
        if (w.ribbon) {
          const fx0 = Math.sin(w.heading)
          const fz0 = Math.cos(w.heading)
          w.ribbon.step(h, w.x - fx0 * 0.14, w.y + 1.32, w.z - fz0 * 0.14, -fx0, -fz0, w.y, elapsed, w.seed, night)
        }
        // 路标：本机全程；别人在近处才落（手机更近）
        if (w.pub.path && !w.hidden && (w.local || w.dist <= (lo ? WEAR_LOD.full : WEAR_LOD.half))) pathStep(w, w.pub.path as PathKind, elapsed)
        else w.pathAcc = 0
        if (rate <= 0 && w.block < 0) continue
        if (w.pub.aura) auraStep(w, w.pub.aura, elapsed, h, rate)
        if (w.pub.trail) trailStep(w, w.pub.trail, elapsed, h, rate)
      }
      // 象山水月：脚下水镜（随常驻格就近封顶）
      let mk = 0
      for (const w of wearers.values()) {
        const on = w.block >= 0 && w.pub.aura === 'aura-moon' && !w.hidden
        w.mirA = on ? Math.min(1, w.mirA + h * 2) : 0
        if (on) mirror.set(mk++, w.x, w.y, w.z, w.seed, w.mirA)
      }
      mirror.commit(mk, elapsed, night)
      paths.step(elapsed, sun, night)
      fx.step(h, night)
      stepMs += (performance.now() - t0 - stepMs) * 0.1
    },
    stats() {
      let p = 0
      let r = 0
      for (const w of wearers.values()) {
        if (w.pet) p++
        if (w.ribbon) r++
      }
      return {
        wearers: wearers.size,
        pets: p,
        ribbons: r,
        blocks: blocks.filter(Boolean).length,
        particles: fx.alive(),
        pool: fx.capacity,
        drawCalls: (fx.points.visible ? 1 : 0) + (mirror.mesh.visible ? 1 : 0) + paths.drawCalls + p + r,
        mirrors: mirror.mesh.count,
        marks: paths.alive(elapsedNow),
        stepMs: +stepMs.toFixed(3),
        local: localPub(),
        petTris: { 'pet-luohan': pets.triangles('pet-luohan'), 'pet-cormorant': pets.triangles('pet-cormorant'), 'pet-koi': pets.triangles('pet-koi') },
        pathTris: { 'path-sprout': paths.triangles('path-sprout'), 'path-lantern': paths.triangles('path-lantern'), 'path-karst': paths.triangles('path-karst') },
      }
    },
    dispose() {
      for (const w of [...wearers.values()]) drop(w)
      root.remove(fx.points)
      root.remove(mirror.mesh)
      root.remove(paths.group)
      fx.dispose()
      mirror.dispose()
      paths.dispose()
      pets.dispose()
    },
  }
  return sys
}
