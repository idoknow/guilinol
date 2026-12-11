/**
 * 抓娃娃机场景件（L2 · THREE）：一排 4 台 + 顶棚 + 招牌 + 娃娃堆 + 爪。
 *
 * DC：桌面 3 = toon 合批（静态件在缓冲头、爪 / 娃娃 / 闪灯在后，每帧只传脏段）+ 玻璃（半透明一片）+ 夜灯珠；
 *     移动 2 = 去玻璃。castShadow 全关；超显示半径由 index.ts 整组隐藏。
 * 娃娃同一拓扑不同色：换款只改颜色段（batch.recolor）。
 */
import * as THREE from 'three'
import { Bucket, Kit, T, mul, triangleCount } from '../../../kit.ts'
import type { MldObstacle } from '../../../contract.ts'
import type { ToonSet } from '../../style/toon.ts'
import type { MldTier } from '../../core/types.ts'
import { groundHeight } from '../../terrain.ts'
import { paintSign } from '../shooting/sign.ts'
import { DynBatch, DynPiece } from './batch.ts'
import { CLAW, type ClawGame, type DollKind } from './rules.ts'
import { CLAW_SITE, MACHINE_X, footprints, siteRy, toWorld } from './site.ts'

const LACQUER = 0xa62a26
const LACQUER_DK = 0x5e1a16
const GOLD = 0xd6a944
const BRASS = 0xb88a3a
const CREAM = 0xf1e4c8
const INK = 0x2a2420
const TILE = 0x4b5058
const WOOD = 0x6a4128
const JADE = 0x7fae96
const STEEL = 0x9aa0a6

/** 机器局部高度：柜面（娃娃堆底）/ 龙门顶 / 灯箱。 */
const PILE_Y = 0.86
const TOP_Y = 1.8
const DOLL_R = 0.07
/** 爪心比娃娃心高多少时正好抓住。 */
const HUB_OVER = 0.13
const LIFT_H = 0.62

const PAL: Record<DollKind, readonly number[]> = {
  panda: [0xf3eee4, 0xf3eee4, INK, 0xf3eee4, INK, INK],
  dragon: [0xc8322b, 0xc8322b, GOLD, GOLD, GOLD, GOLD],
  xiuqiu: [0xd23a32, 0xf4d9c0, INK, GOLD, 0xd23a32, 0xd23a32],
  parrot: [0x4f9a5a, 0xc8322b, 0xf2cc4a, 0xf2cc4a, 0x3c6fb0, INK],
  gold: [0xf0c04a, 0xf6d46a, 0xc8322b, 0xfff2b0, 0xf0c04a, 0xc8322b],
}

/** 小公仔：身、头、耳 ×2、肚兜、手 ×2、眼 ×2（同一拓扑，颜色按款）。 */
function doll(k: Kit, pal: readonly number[], lo: boolean): void {
  const w = lo ? 5 : 6
  const h = lo ? 3 : 4
  k.ball(pal[0]!, 0.062, 0, -0.012, 0, w, h, 0.92)
  k.ball(pal[1]!, 0.05, 0, 0.074, 0.004, w, h)
  for (const s of [-1, 1]) {
    k.ball(pal[2]!, 0.019, s * 0.036, 0.114, 0, 4, 3)
    k.box(pal[4]!, 0.028, 0.05, 0.028, s * 0.06, 0.0, 0.012, 0, 0, s * 0.55)
    if (!lo) k.box(pal[5]!, 0.012, 0.014, 0.006, s * 0.018, 0.08, 0.052)
  }
  k.ball(pal[3]!, 0.036, 0, -0.008, 0.042, 4, 3, 1.05, 1, 0.45)
}

export interface ClawView {
  readonly group: THREE.Group
  readonly obstacles: readonly MldObstacle[]
  readonly triangles: number
  readonly drawCalls: number
  /** 第 i 台：机器局部 → 园区局部。 */
  machine(i: number): THREE.Matrix4
  /** 第 i 台机位视角（园区局部）：眼位与看点。 */
  eye(i: number): { eye: THREE.Vector3; look: THREE.Vector3 }
  /** 每帧：各台局面（null = 闲置，用待机局面）、闪灯强度 0..1。 */
  step(dt: number, games: readonly (ClawGame | null)[], flash: readonly number[]): void
  dispose(): void
}

export function createClawView(toon: ToonSet, tier: MldTier, idle: readonly ClawGame[]): ClawView {
  const mobile = tier === 'mobile'
  const S = CLAW_SITE
  const group = new THREE.Group()
  group.name = 'extra:claw'
  const gy = groundHeight(S.origin[0], S.origin[1])
  const ry = siteRy(S)
  const base = T(S.origin[0], gy, S.origin[1], ry)
  const mats = MACHINE_X.map(x => mul(base, T(x, 0.06, S.machineZ)))
  const hw = S.halfW
  const hd = S.halfD
  const order = [...MACHINE_X.keys()].sort((a, b) => MACHINE_X[a]! - MACHINE_X[b]!)
  const chars = '抓娃娃机'

  // ── 静态件（合批头）+ 夜灯珠 + 玻璃 ──
  const batch = new DynBatch()
  const nb = new Bucket()
  const gb = new Bucket()
  const stat = batch.draw(k0 => {
    const k = k0.at(S.origin[0], gy, S.origin[1], ry)
    const kn = new Kit(nb).at(S.origin[0], gy, S.origin[1], ry)
    const kg = new Kit(gb).at(S.origin[0], gy, S.origin[1], ry)
    // 台基
    k.block(0x8a8178, 6.7, 0.06, 1.5, 0, 0, 0.8)
    for (let i = 0; i < MACHINE_X.length; i++) {
      const m = k.at(MACHINE_X[i]!, 0.06, S.machineZ)
      m.block(LACQUER_DK, hw * 2 + 0.04, 0.08, hd * 2 + 0.04)
      m.block(LACQUER, hw * 2, PILE_Y - 0.06, hd * 2)
      m.box(GOLD, hw * 2 + 0.02, 0.03, hd * 2 + 0.02, 0, PILE_Y - 0.06, 0)
      // 出奖口（前右）+ 投币口 + 操作台 + 摇杆 + 按钮
      m.box(INK, 0.26, 0.22, 0.02, CLAW.chute[0], 0.2, hd + 0.005)
      m.box(GOLD, 0.3, 0.03, 0.03, CLAW.chute[0], 0.325, hd + 0.01)
      m.box(GOLD, 0.05, 0.08, 0.02, -0.3, 0.5, hd + 0.01)
      m.box(WOOD, hw * 2, 0.06, 0.2, 0, PILE_Y - 0.1, hd + 0.08, 0, 0.18)
      if (!mobile) {
        m.cyl(INK, 0.012, 0.012, 0.09, 5, -0.18, PILE_Y - 0.08, hd + 0.08)
        m.ball(0xc8322b, 0.028, -0.18, PILE_Y + 0.02, hd + 0.08, 6, 4)
        m.cyl(GOLD, 0.03, 0.03, 0.03, 6, 0.12, PILE_Y - 0.08, hd + 0.08)
      }
      // 娃娃堆底 + 出口围框
      const p = m.at(0, PILE_Y - 0.06, 0)
      p.block(CREAM, hw * 2 - 0.04, 0.04, hd * 2 - 0.04)
      const [cx, cz] = CLAW.chute
      const cr = CLAW.chuteR
      p.box(INK, cr * 2, 0.01, cr * 2, cx, 0.045, cz)
      for (const [dx, dz, w, d] of [[0, -cr, cr * 2, 0.02], [-cr, 0, 0.02, cr * 2]] as const) p.block(BRASS, w, 0.1, d, cx + dx, 0.04, cz + dz)
      // 玻璃罩框：四角柱 + 背板 + 龙门导轨
      const tall = TOP_Y - PILE_Y + 0.06
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.block(GOLD, 0.04, tall, 0.04, sx * (hw - 0.02), 0, sz * (hd - 0.02))
      p.box(JADE, hw * 2 - 0.06, tall, 0.02, 0, tall / 2, -hd + 0.02)
      for (const sx of [-1, 1]) m.box(STEEL, 0.03, 0.03, hd * 2 - 0.06, sx * (hw - 0.06), TOP_Y, 0)
      // 灯箱 + 瓦檐
      m.block(LACQUER, hw * 2 + 0.02, 0.34, hd * 2 + 0.02, 0, TOP_Y + 0.02)
      m.box(CREAM, hw * 2 - 0.16, 0.24, 0.02, 0, TOP_Y + 0.19, hd + 0.02)
      m.cone(TILE, 0.78, 0.2, 4, 0, TOP_Y + 0.36, 0, Math.PI / 4, 1, 0.93)
      m.box(GOLD, hw * 2 + 0.08, 0.03, hd * 2 + 0.08, 0, TOP_Y + 0.36, 0)
      const ch = chars[order.indexOf(i)]!
      paintSign(m.at(0, 0, hd + 0.035, Math.PI), ch, 0xb3261e, mobile ? 10 : 14, 0.2, TOP_Y + 0.19, 0)
      // 夜灯珠：灯箱前沿一排
      const kk = kn.at(MACHINE_X[i]!, 0.06, S.machineZ)
      const nBulb = mobile ? 4 : 7
      for (let b = 0; b < nBulb; b++) kk.ball(b % 2 ? GOLD : 0xffe7a8, 0.02, -hw + 0.06 + (b * (hw * 2 - 0.12)) / (nBulb - 1), TOP_Y + 0.33, hd + 0.03, 4, 3)
      // 玻璃：前 / 左 / 右三片
      if (!mobile) {
        const g = kg.at(MACHINE_X[i]!, 0.06 + PILE_Y - 0.06, S.machineZ)
        g.plane(0xffffff, hw * 2 - 0.06, tall, 0, tall / 2, hd - 0.02, 0)
        for (const sx of [-1, 1]) g.plane(0xffffff, hd * 2 - 0.06, tall, sx * (hw - 0.02), tall / 2, 0, sx * Math.PI / 2)
      }
    }
    // 顶棚：两根柱 + 斜檐 + 红梁 + 匾
    for (const sx of [-1, 1]) k.block(LACQUER, 0.12, 2.46, 0.12, sx * 3.25, 0, 1.55)
    k.box(TILE, 6.9, 0.06, 1.8, 0, 2.52, 0.85, 0, -0.12)
    k.box(LACQUER, 6.8, 0.12, 0.1, 0, 2.42, 1.58)
    k.box(GOLD, 6.8, 0.03, 0.11, 0, 2.35, 1.58)
    const pk = k.at(0, 2.72, 1.62)
    pk.box(LACQUER_DK, 1.62, 0.44, 0.06)
    pk.box(GOLD, 1.5, 0.34, 0.065)
    pk.box(LACQUER, 1.42, 0.27, 0.07)
    paintSign(pk.at(0, 0, 0.04, Math.PI), '抓娃娃', GOLD, mobile ? 12 : 18, 0.22, 0, 0)
    // 顶棚灯串
    const n = mobile ? 8 : 16
    for (let b = 0; b < n; b++) kn.ball(b % 3 === 0 ? 0xff6a4a : 0xffd27a, 0.03, -3.2 + (b * 6.4) / (n - 1), 2.33, 1.64, 4, 3)
  })
  stat.set(new THREE.Matrix4())

  // ── 动态件：每台龙门横梁 / 小车 / 吊绳 / 爪毂 / 三爪、娃娃槽、灯箱闪片 ──
  const perDoll = mobile ? 3 : 6
  interface Rig {
    bar: DynPiece
    cart: DynPiece
    cable: DynPiece
    hub: DynPiece
    prongs: DynPiece[]
    dolls: DynPiece[]
    kinds: (DollKind | null)[]
    flash: DynPiece
  }
  const kindCol = new Map<DollKind, Float32Array>()
  const templ = (kind: DollKind): Float32Array => {
    let c = kindCol.get(kind)
    if (!c) {
      const b = new Bucket()
      doll(new Kit(b), PAL[kind], mobile)
      const g = b.build()!
      c = new DynPiece(g).col
      g.dispose()
      kindCol.set(kind, c)
    }
    return c
  }
  const rigs: Rig[] = MACHINE_X.map(() => ({
    bar: batch.draw(k => k.box(STEEL, hw * 2 - 0.1, 0.03, 0.04)),
    cart: batch.draw(k => {
      k.box(INK, 0.1, 0.05, 0.1)
      k.box(GOLD, 0.06, 0.02, 0.06, 0, -0.035, 0)
    }),
    cable: batch.draw(k => k.box(INK, 0.01, 1, 0.01, 0, -0.5, 0)),
    hub: batch.draw(k => k.cyl(GOLD, 0.045, 0.035, 0.06, 6, 0, -0.03, 0)),
    prongs: [0, 1, 2].map(() =>
      batch.draw(k => {
        k.box(STEEL, 0.014, 0.11, 0.014, 0, -0.055, 0)
        k.box(STEEL, 0.014, 0.014, 0.04, 0, -0.11, 0.016)
      }),
    ),
    dolls: Array.from({ length: perDoll }, () => batch.draw(k => doll(k, PAL.panda, mobile))),
    kinds: Array.from({ length: perDoll }, () => null),
    flash: batch.draw(k => k.box(0xfff0a0, hw * 2 - 0.12, 0.22, 0.012, 0, 0, 0)),
  }))
  const dyn = batch.build(g => toon.slot('toon', g), 'claw:batch')
  group.add(dyn)

  const ng = nb.build()
  const bulbs = ng ? new THREE.Mesh(ng, toon.slot('night', ng)) : null
  if (bulbs) {
    bulbs.name = 'claw:bulbs'
    group.add(bulbs)
  }
  let glass: THREE.Mesh | null = null
  let glassMat: THREE.Material | null = null
  const gg = gb.build()
  if (gg) {
    glassMat = new THREE.MeshBasicMaterial({ color: 0xe6f4f1, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.FrontSide })
    glass = new THREE.Mesh(gg, glassMat)
    glass.name = 'claw:glass'
    glass.renderOrder = 2
    group.add(glass)
  }
  for (const m of [dyn, bulbs, glass]) {
    if (!m) continue
    m.castShadow = false
    m.receiveShadow = false
    m.matrixAutoUpdate = false
    m.updateMatrix()
  }

  const tmp = new THREE.Matrix4()
  const m2 = new THREE.Matrix4()
  const place = (p: DynPiece, mm: THREE.Matrix4, x: number, y: number, z: number, ry2 = 0, rx = 0, rz = 0, sy = 1) => {
    tmp.multiplyMatrices(mm, T(x, y, z, ry2, rx, rz, 1, sy, 1))
    if (p.on && p.m.equals(tmp)) return
    p.set(tmp)
  }
  let clock = 0

  const view: ClawView = {
    group,
    obstacles: footprints(S),
    get triangles() {
      return triangleCount(group)
    },
    get drawCalls() {
      return [dyn, bulbs, glass].filter(Boolean).length
    },
    machine: i => mats[i]!,
    eye(i) {
      const mm = mats[i]!
      return {
        eye: new THREE.Vector3(0, PILE_Y + 1.62, hd + 1.55).applyMatrix4(mm),
        look: new THREE.Vector3(0, PILE_Y - 0.16, -0.02).applyMatrix4(mm),
      }
    },
    step(dt, games, flash) {
      clock += dt
      for (let i = 0; i < rigs.length; i++) {
        const r = rigs[i]!
        const g = games[i] ?? idle[i]!
        const mm = mats[i]!
        const top = TOP_Y
        const hubY = PILE_Y + DOLL_R + HUB_OVER + (1 - g.drop) * LIFT_H
        place(r.bar, mm, 0, top - 0.04, g.z)
        place(r.cart, mm, g.x, top - 0.07, g.z)
        const len = Math.max(0.02, top - 0.1 - hubY)
        place(r.cable, mm, g.x, top - 0.1, g.z, 0, 0, 0, len)
        place(r.hub, mm, g.x, hubY, g.z)
        const open = 0.62 - g.grip * 0.5
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2
          m2.multiplyMatrices(mm, T(g.x, hubY - 0.05, g.z, a))
          tmp.multiplyMatrices(m2, T(0, 0, -0.035, 0, open))
          r.prongs[k]!.set(tmp.clone())
        }
        for (let d = 0; d < r.dolls.length; d++) {
          const p = r.dolls[d]!
          const o = g.dolls[d]
          if (!o || o.state === 'gone') {
            p.hide()
            continue
          }
          if (r.kinds[d] !== o.kind) {
            r.kinds[d] = o.kind
            batch.recolor(p, templ(o.kind))
          }
          if (o.state === 'chute' && o.y < -0.45) {
            // 出奖口托盘
            place(p, mm, CLAW.chute[0], 0.12 + DOLL_R, hd + 0.08, 0.3 + d)
            continue
          }
          const y = PILE_Y + DOLL_R + Math.max(o.y, o.state === 'chute' ? -0.4 : 0)
          const wob = o.state === 'held' ? Math.sin(clock * 9 + d) * 0.12 : 0
          place(p, mm, o.x, y, o.z, d * 1.7 + (o.state === 'pile' ? 0.4 : 0), 0, wob)
        }
        const f = flash[i] ?? 0
        if (f > 0 && Math.sin(clock * 26) > -0.2) place(r.flash, mm, 0, TOP_Y + 0.19, hd + 0.045)
        else r.flash.hide()
      }
      batch.flush()
    },
    dispose() {
      batch.dispose()
      bulbs?.geometry.dispose()
      glass?.geometry.dispose()
      glassMat?.dispose()
      group.removeFromParent()
    },
  }
  return view
}
