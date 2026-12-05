/**
 * 彩蛋 10 · 套圈大奖（L1）：套圈摊一局里自己三个圈都套中最远那根签柱 → 摊边铜锣自己敲三下（顶点色闪），
 * 后栏顶上新加的头奖架上那只棕熊晃两晃、栽下来，一路翻滚到柜台前坐好。
 *
 * 摊位实际落点 / 每一投从小游戏目录的旁听口 ringTap 读（只读回调）；锣、架、熊都进合批网格。
 * 摊上没有摊主（V1 就没放人），按人物红线不新捏人：锣是挂在前立杆上的自动小锤。没有给插件用的一次性音效口，锣不出声（见 PLAN）。
 */
import * as THREE from 'three'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { groundHeight } from '../../terrain.ts'
import { ringTap } from '../../play/games/ringtoss/view.ts'
import type { RingSite } from '../../play/games/sites.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { JACKPOT, jackpotTally, ringJackpot, type EggTier, type JackpotTally } from './logic.ts'

const DR = MLD_LAND_PALETTE.dream
const TRIM = DR.trim
const TEAL = DR.primary[3]
const BROWN = 0x9a6a3e
const MUZZLE = 0xe8cda6
const NOSE = 0x2e2420
const BOW = DR.accent[1]
/** 头奖背板：明黄（棕熊压在上面最显眼）。 */
const BOARD = DR.accent[3]
const BRASS = 0xc9973a
const BRASS_D = 0x8a6326
const WOOD = 0x7a5235
const MALLET = 0xc8323a
/** 锣闪光峰值色（线性 rgb）。 */
const FLASH = new THREE.Color(0xfff1b8)
const GONG_C = new THREE.Color(BRASS)

/** 熊在架上 / 停下的位置（摊位局部，+z 朝玩家）。 */
const BEAR_X = 1.7
const BEAR_R = 0.36
/** 套圈柜台台面顶（小游戏 view：中心 0.95、厚 0.06）。 */
const COUNTER_TOP = 0.98

export interface JackpotEgg {
  readonly ready: boolean
  readonly triangles: number
  readonly tally: JackpotTally
  /** 大奖序列已播多久（秒，< 0 = 没在播）。 */
  readonly t: number
  /** 世界坐标：柜台中心。 */
  readonly at: { x: number; z: number } | null
  /** 返回本帧 toast。 */
  step(dt: number, px: number, pz: number, show: boolean): string | null
  /** 验收探针：直接触发。 */
  fire(): void
  /** 截图取景：站在柜台前 dist 米、偏 side 米处面向后栏，返回 [x, z, yaw]。 */
  view(dist?: number, side?: number): [number, number, number] | null
  reset(): void
  dispose(): void
}

const m = new THREE.Matrix4()
const ml = new THREE.Matrix4()
const q = new THREE.Quaternion()
const e = new THREE.Euler()
const v = new THREE.Vector3()
const s1 = new THREE.Vector3(1, 1, 1)
const sv = new THREE.Vector3()

const easeOut = (u: number) => 1 - (1 - u) * (1 - u)

export function createJackpotEgg(batch: Batch, opt: { tier: EggTier; me: string }): JackpotEgg {
  const site: RingSite | null = ringTap.site
  const lo = opt.tier === 'mobile'
  const tally = jackpotTally()
  let t = -1
  let pending = -1
  let say: string | null = null
  let shown = false

  if (!site) {
    return {
      ready: false,
      triangles: 0,
      tally,
      t: -1,
      at: null,
      step: () => null,
      fire() {},
      view: () => null,
      reset() {},
      dispose() {},
    }
  }

  const [ox, oz] = site.counter
  const gy = groundHeight(ox, oz)
  const ry = Math.atan2(-site.n[0], -site.n[1])
  const W = site.lanes * site.laneGap + 0.4
  const hw = W / 2
  const D = site.depth
  /** 摊位局部 → 园区（park root 下）矩阵。 */
  const S = new THREE.Matrix4().compose(new THREE.Vector3(ox, gy, oz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), s1)
  const local = (x: number, y: number, z: number, rx: number, ryl: number, rz: number, sc = 1) => {
    e.set(rx, ryl, rz, 'YXZ')
    q.setFromEuler(e)
    ml.compose(v.set(x, y, z), q, sv.set(sc, sc, sc))
    return m.multiplyMatrices(S, ml)
  }
  const toWorld = (lx: number, lz: number): [number, number] => [ox + lx * Math.cos(ry) + lz * Math.sin(ry), oz - lx * Math.sin(ry) + lz * Math.cos(ry)]

  // ── 头奖架：后栏立杆之间加一块顶板（高过原奖品架上的粉熊） ──
  const SHELF_Y = 2.15
  const shelf = kitPiece(batch, k => {
    k.box(TRIM, W - 0.12, 0.08, 0.38, 0, SHELF_Y, -D + 0.07)
    // 前沿挡条（正面看得出是块架子）+ 两头托架
    k.box(TEAL, W - 0.12, 0.12, 0.03, 0, SHELF_Y - 0.01, -D + 0.27)
    for (const sx of [-1, 1]) k.box(TEAL, 0.06, 0.24, 0.3, sx * (hw - 0.1), SHELF_Y - 0.15, -D + 0.07)
    // 头奖背板：熊身后一块带边框的板，告诉人「这只是头奖」
    k.box(TRIM, 1.0, 0.82, 0.04, BEAR_X, SHELF_Y + 0.45, -D - 0.1)
    k.box(BOARD, 0.88, 0.7, 0.02, BEAR_X, SHELF_Y + 0.45, -D - 0.07)
  })
  shelf.place(S)

  // ── 棕熊：原点 = 身体中心（翻滚绕它转） ──
  const bear = kitPiece(batch, k => {
    const w = lo ? 6 : 8
    const h = lo ? 4 : 6
    k.ball(BROWN, 0.25, 0, -0.1, 0, w, h, 1.05)
    k.ball(BROWN, 0.18, 0, 0.27, 0.02, w, h)
    for (const sx of [-1, 1]) {
      k.ball(BROWN, 0.065, sx * 0.13, 0.42, 0, 5, 3)
      k.ball(BROWN, 0.08, sx * 0.22, -0.04, 0.07, 5, 3, 1.3)
      k.ball(BROWN, 0.09, sx * 0.12, -0.3, 0.15, 5, 3, 0.8)
    }
    k.ball(MUZZLE, 0.075, 0, 0.24, 0.17, 5, 3, 0.8)
    if (!lo) k.ball(NOSE, 0.03, 0, 0.27, 0.24, 4, 3)
    k.box(BOW, 0.18, 0.07, 0.05, 0, 0.09, 0.2)
  })

  // ── 铜锣：挂在左前立杆伸出的木臂上（摊位局部 x = −hw 外侧） ──
  const GX = -(hw + 0.03)
  const ARM_Y = 2.45
  const GONG_Z = 0.55
  const HAMMER_Z = 0.95
  const frame = kitPiece(batch, k => {
    k.box(WOOD, 0.05, 0.05, 0.85, GX, ARM_Y, 0.58)
    k.box(WOOD, 0.05, 0.05, 0.05, GX, ARM_Y - 0.05, 0.2)
  })
  frame.place(S)
  const gong = kitPiece(batch, k => {
    // 原点 = 挂钩；锣面朝 +z（玩家）
    k.box(BRASS_D, 0.012, 0.1, 0.012, -0.12, -0.05, 0)
    k.box(BRASS_D, 0.012, 0.1, 0.012, 0.12, -0.05, 0)
    k.cyl(BRASS, 0.21, 0.21, 0.035, lo ? 10 : 14, 0, -0.27, -0.02, 0, Math.PI / 2)
    k.ball(BRASS_D, 0.06, 0, -0.27, 0.03, 6, 4, 1, 1, 0.5)
  })
  const hammer = kitPiece(batch, k => {
    // 原点 = 转轴；锤头朝下
    k.box(WOOD, 0.025, 0.42, 0.025, 0, -0.21, 0)
    k.ball(MALLET, 0.06, 0, -0.44, 0, 6, 4, 1, 1.3)
  })
  const gongBase = Float32Array.from(gong.col)

  const all = [shelf, bear, frame, gong, hammer]
  const setShow = (s: boolean) => {
    for (const p of all) p.show = s
  }
  setShow(false)

  /** 熊的姿态（序列 tt 秒；tt < 0 = 在架上）。 */
  const bearPose = (tt: number) => {
    const z0 = -D + 0.08
    const yShelf = SHELF_Y + 0.04 + BEAR_R
    const zLand = z0 + 0.8
    /** 滚到柜台背后停住，再一蹦坐上台面（台面顶 0.98、进深中心 z 0）。 */
    const zStop = -0.62
    const ySit = COUNTER_TOP + BEAR_R
    const yRoll = 0.04 + 0.3
    const R = (zStop - zLand) / (4 * Math.PI - Math.PI / 2)
    const tw = JACKPOT.wobbleS
    const tf = JACKPOT.fallS
    const tr = JACKPOT.rollS
    const th = JACKPOT.hopS
    if (tt < 0) return local(BEAR_X, yShelf, z0, 0, 0, 0)
    if (tt < tw) {
      // 晃：左右摇两下、越摇越大
      const u = tt / tw
      return local(BEAR_X, yShelf, z0, 0.12 * u, 0, Math.sin(u * Math.PI * 4) * 0.22 * u)
    }
    if (tt < tw + tf) {
      // 栽下来：先往前一探，抛物线落到地垫，同时往前翻 90°
      const u = (tt - tw) / tf
      const z = z0 + (zLand - z0) * u
      const y = yShelf + (yRoll - yShelf) * u * u + Math.sin(u * Math.PI) * 0.18
      return local(BEAR_X, y, z, (Math.PI / 2) * easeOut(u), 0, 0)
    }
    if (tt < tw + tf + tr) {
      // 滚：减速往柜台滚，转角 = 路程 / 半径，停下时正好翻回正坐
      const u = (tt - tw - tf) / tr
      const z = zLand + (zStop - zLand) * easeOut(u)
      const phi = Math.PI / 2 + (z - zLand) / R
      const y = yRoll + Math.abs(Math.sin(phi)) * 0.04 + (BEAR_R + 0.04 - yRoll) * u * u * u
      return local(BEAR_X, y, z, phi, 0, 0)
    }
    if (tt < tw + tf + tr + th) {
      // 蹦：从柜台背后抛上台面，空中往前点一下头
      const u = (tt - tw - tf - tr) / th
      const y0 = BEAR_R + 0.04
      const y = y0 + (ySit - y0) * u + Math.sin(u * Math.PI) * 0.45
      return local(BEAR_X, y, zStop + (0 - zStop) * u, Math.sin(u * Math.PI) * 0.35, 0, 0)
    }
    // 坐好：轻轻一颠
    const u = Math.min(1, (tt - tw - tf - tr - th) / 0.4)
    return local(BEAR_X, ySit + Math.sin(u * Math.PI) * 0.05 * (1 - u), 0, 0, 0, 0)
  }

  const gongPose = (tt: number) => {
    // 每一下：锤后摆 → 砸 → 回弹；锣被砸后小晃
    let ham = 0
    let sway = 0
    let flash = 0
    for (const at of JACKPOT.gongS) {
      const u = tt - at
      if (u < 0 || u > 0.45) continue
      if (u < 0.12) ham = -0.5 * (u / 0.12)
      else if (u < 0.2) ham = -0.5 + 1.48 * ((u - 0.12) / 0.08)
      else ham = 0.98 * Math.max(0, 1 - (u - 0.2) / 0.25)
      if (u >= 0.2) {
        const k = u - 0.2
        sway = Math.sin(k * 30) * 0.12 * Math.exp(-k * 6)
        flash = Math.max(flash, Math.exp(-k * 7))
      }
    }
    // 最后一下之后的余晃 / 余光
    const last = JACKPOT.gongS[JACKPOT.gongS.length - 1]! + 0.2
    if (tt > last + 0.25) {
      const k = tt - last
      sway = Math.sin(k * 30) * 0.12 * Math.exp(-k * 6)
      flash = Math.exp(-k * 7)
    }
    return { ham, sway, flash }
  }

  let lastFlash = -1
  const applyGong = (tt: number) => {
    const g = tt >= 0 ? gongPose(tt) : { ham: 0, sway: 0, flash: 0 }
    gong.place(local(GX, ARM_Y - 0.03, GONG_Z, g.sway, 0, 0))
    hammer.place(local(GX, ARM_Y - 0.03, HAMMER_Z, g.ham, 0, 0))
    const f = Math.round(g.flash * 20) / 20
    if (f !== lastFlash) {
      lastFlash = f
      // 锣面 / 锣脐往亮金白插值；挂绳不动
      for (let i = 0; i < gong.n; i++) {
        const r = gongBase[i * 3]!
        const gg = gongBase[i * 3 + 1]!
        const b = gongBase[i * 3 + 2]!
        // 只闪锣身（亮度接近铜色的顶点）
        const brass = Math.abs(r - GONG_C.r) + Math.abs(gg - GONG_C.g) + Math.abs(b - GONG_C.b) < 0.05
        const k = brass ? f : f * 0.5
        gong.col[i * 3] = r + (FLASH.r - r) * k
        gong.col[i * 3 + 1] = gg + (FLASH.g - gg) * k
        gong.col[i * 3 + 2] = b + (FLASH.b - b) * k
      }
      gong.colDirty = true
    }
  }

  const home = () => {
    t = -1
    pending = -1
    bear.place(bearPose(-1))
    applyGong(-1)
  }
  home()

  ringTap.onFx = fx => {
    if (ringJackpot(tally, fx, opt.me)) pending = JACKPOT.delayS
  }
  ringTap.onClear = () => {
    tally.far = 0
    tally.fired = false
  }

  const endS = JACKPOT.wobbleS + JACKPOT.fallS + JACKPOT.rollS + JACKPOT.hopS + 0.4
  const BEAR_DELAY = 0.5

  return {
    ready: true,
    get triangles() {
      return all.reduce((s, p) => s + p.triangles, 0)
    },
    tally,
    get t() {
      return t
    },
    at: { x: ox, z: oz },
    step(dt, px, pz, show) {
      say = null
      if (show !== shown) {
        shown = show
        setShow(show)
      }
      if (pending >= 0) {
        pending -= dt
        if (pending < 0) {
          t = 0
          say = '三个圈全套在最远那根！锣响了，头奖熊滚下来了'
        }
      }
      if (t >= 0) {
        t += dt
        applyGong(t)
        const bt = t - BEAR_DELAY
        bear.place(bearPose(bt < 0 ? -1 : Math.min(bt, endS)))
        if (t > endS + BEAR_DELAY + 1.5) {
          // 播完：熊留在柜台前，等玩家走远再回架
          t = -2
        }
      } else if (t === -2 && Math.hypot(px - ox, pz - oz) > JACKPOT.resetM) home()
      return say
    },
    fire() {
      home()
      pending = 0
    },
    view(dist = 3.2, side = 0) {
      const [x, z] = toWorld(side, dist)
      // 面朝后栏（看向局部 −z）：玩家 yaw 约定 = 相机朝 (−sin, −cos)，局部 −z 的世界方向 = (−sin ry, −cos ry)
      return [x, z, ry]
    },
    reset() {
      tally.far = 0
      tally.fired = false
      home()
    },
    dispose() {
      if (ringTap.onFx) ringTap.onFx = null
      if (ringTap.onClear) ringTap.onClear = null
    },
  }
}
