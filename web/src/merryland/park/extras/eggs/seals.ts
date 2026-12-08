/**
 * 彩蛋 5 · 隐藏印章（L1）：三个角落各藏一座小石印台（印 + 印泥 + 宣纸）。走近按 F 盖印，
 * 印章抬起、落纸、留下红印；每枚 toast 报进度并指下一枚在哪，三枚集齐给提示 + 奖券。
 * 持久化复用 play/stamps 的 createStampBook（独立键，不混进 22 印），奖券走 play/glol-link。
 * 声音：印面贴上纸那一帧（logic.ts sealHit）一声「咚」（eggs/audio.ts stamp）。
 */
import * as THREE from 'three'
import { floorAt } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { T, mul } from '../../../kit.ts'
import { browserStampStorage, createStampBook, type StampStorage } from '../../play/stamps.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { EGG_SPOTS, SEAL_IDS, SEAL_PRESS, SEAL_REWARD_TICKETS, SEAL_STORAGE_KEY, sealHit, sealToast, type EggTier, type SealSpot } from './logic.ts'
import type { EggSound } from './audio.ts'

const STONE = 0x9a948a
const STONE_L = 0xb9b2a5
const CINNABAR = 0xb8322c
const PAPER = 0xf4efe2
const PAD = 0x7a1f1d
const WOOD = 0x6b4a30

const TOP = 0.92
const REST = new THREE.Vector3(-0.2, TOP + 0.052, 0)
const PRESS = new THREE.Vector3(0.18, TOP + 0.012, 0.02)

interface Station {
  readonly spot: SealSpot
  readonly x: number
  readonly z: number
  /** rotation.y（局部 +z 朝园路）。 */
  readonly ry: number
  readonly W: THREE.Matrix4
  readonly base: Piece
  readonly seal: Piece
  readonly mark: Piece
  t: number
}

export interface SealsEgg {
  readonly stations: readonly Station[]
  readonly triangles: number
  /** 玩家在哪座印台旁（可 F）。 */
  nearest(px: number, pz: number, reach: number): Station | null
  hud(s: Station): { prompt: string; act: string }
  /** F 盖印，返回 toast。 */
  stamp(s: Station): string
  got(): readonly string[]
  step(dt: number, px: number, pz: number, showM: number): void
  reset(): void
}

export function createSealsEgg(batch: Batch, o: { tier: EggTier; extra: MldObstacle[]; facePath: (x: number, z: number) => number; storage?: StampStorage | null; sound?: EggSound }): SealsEgg {
  const lo = o.tier === 'mobile'
  const storage = o.storage === undefined ? browserStampStorage() : o.storage
  const book = createStampBook(storage, SEAL_STORAGE_KEY, new Set(SEAL_IDS))
  const link = createLocalLink(storage)

  const stations: Station[] = EGG_SPOTS.seals.map(spot => {
    const ry = o.facePath(spot.x, spot.z)
    const W = T(spot.x, floorAt(spot.x, spot.z), spot.z, ry)
    const base = kitPiece(batch, k => {
      k.block(STONE, 0.95, 0.12, 0.7, 0, -0.3, 0)
      k.block(STONE, 0.72, TOP - 0.06 + 0.3, 0.5, 0, -0.24, 0)
      k.block(STONE_L, 0.86, 0.06, 0.6, 0, TOP - 0.06, 0)
      // 宣纸 + 印泥盒
      k.box(PAPER, 0.3, 0.008, 0.3, PRESS.x, TOP + 0.004, PRESS.z)
      k.cyl(WOOD, 0.13, 0.13, 0.04, lo ? 8 : 12, REST.x, TOP, REST.z)
      k.cyl(PAD, 0.11, 0.11, 0.012, lo ? 8 : 12, REST.x, TOP + 0.04, REST.z)
      // 正面小刻纹（三道横线）
      for (let i = 0; i < 3; i++) k.box(STONE_L, 0.4 - i * 0.08, 0.03, 0.02, 0, 0.35 + i * 0.12, 0.25)
    })
    base.place(W)
    const seal = kitPiece(batch, k => {
      k.block(CINNABAR, 0.16, 0.16, 0.16, 0, 0, 0)
      k.block(CINNABAR, 0.1, 0.06, 0.1, 0, 0.16, 0)
      k.ball(CINNABAR, 0.06, 0, 0.26, 0, lo ? 6 : 8, 4)
    })
    const mark = kitPiece(batch, k => {
      k.box(0xc8282a, 0.15, 0.004, 0.15, 0, 0, 0)
      k.box(PAPER, 0.09, 0.005, 0.02, 0, 0.001, -0.02)
      k.box(PAPER, 0.02, 0.005, 0.09, 0.02, 0.001, 0.01)
    })
    mark.place(mul(W, T(PRESS.x, TOP + 0.0105, PRESS.z)))
    o.extra.push({ kind: 'circle', x: spot.x, z: spot.z, r: 0.5, label: `eggs:${spot.id}` })
    return { spot, x: spot.x, z: spot.z, ry, W, base, seal, mark, t: -1 }
  })

  let tris = 0
  for (const s of stations) tris += s.base.triangles + s.seal.triangles + s.mark.triangles
  const lp = new THREE.Vector3()
  const m = new THREE.Matrix4()
  const tm = new THREE.Matrix4()

  /** 盖印动作：0–0.3 s 抬起挪到纸上，0.3–0.45 压下（0.45 印面贴纸），0.45–0.9 抬起回印泥。 */
  const { downS, hitS } = SEAL_PRESS
  function sealPos(t: number): THREE.Vector3 {
    if (t < 0) return lp.copy(REST)
    if (t < downS) {
      const k = t / downS
      return lp.lerpVectors(REST, PRESS, k).setY(REST.y + (PRESS.y + 0.08 - REST.y) * k + Math.sin(k * Math.PI) * 0.18)
    }
    if (t < hitS) return lp.copy(PRESS).setY(PRESS.y + 0.08 * (1 - (t - downS) / (hitS - downS)))
    const k = Math.min(1, (t - hitS) / 0.45)
    return lp.lerpVectors(PRESS, REST, k).setY(PRESS.y + (REST.y - PRESS.y) * k + Math.sin(k * Math.PI) * 0.18)
  }

  return {
    stations,
    triangles: tris,
    nearest(px, pz, reach) {
      let best: Station | null = null
      let bd = reach
      for (const s of stations) {
        const d = Math.hypot(px - s.x, pz - s.z)
        if (d <= bd) {
          bd = d
          best = s
        }
      }
      return best
    },
    hud(s) {
      return book.has(s.spot.id) ? { prompt: `再盖一次 · ${s.spot.name}`, act: '盖印' } : { prompt: `发现隐藏印章 · ${s.spot.name}`, act: '盖印' }
    },
    stamp(s) {
      s.t = 0
      const fresh = book.collect(s.spot.id)
      const got = book.list()
      if (!fresh) return `${s.spot.name} 已盖过 · 隐藏印章 ${got.length}/${stations.length}`
      if (got.length >= stations.length) {
        link.grantTickets(SEAL_REWARD_TICKETS, 'eggs.seals')
        link.achievement('eggs.seals')
      }
      return sealToast(s.spot.id, got)
    },
    got: () => book.list(),
    step(dt, px, pz, showM) {
      for (const s of stations) {
        const show = Math.hypot(px - s.x, pz - s.z) <= showM
        if (s.t >= 0) {
          const t0 = s.t
          s.t += dt
          // 印面贴纸这一帧「咚」
          if (o.sound && sealHit(t0, s.t)) o.sound.stamp(Math.hypot(px - s.x, pz - s.z))
          if (s.t > SEAL_PRESS.endS) s.t = -1
        }
        s.base.show = show
        s.seal.show = show
        // 盖过的纸上一直留着印；本次盖印在压下那一刻显出来
        s.mark.show = show && book.has(s.spot.id) && (s.t < 0 || s.t >= 0.38)
        if (!show) continue
        const p = sealPos(s.t)
        m.copy(s.W).multiply(tm.makeTranslation(p.x, p.y, p.z))
        s.seal.place(m)
      }
    },
    reset() {
      for (const s of stations) s.t = -1
    },
  }
}
