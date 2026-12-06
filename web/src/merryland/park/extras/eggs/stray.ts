/**
 * 彩蛋 9 · 绣球砸中（L1）：抢绣球场上没开局时，彩楼偶尔「失手」——一颗绣球飞出场外，
 * 落到附近路人或玩家身边。玩家站在落点旁按 F 接住 = 奖券 +1；没人接就被身边的路人捡起来举一下。
 *
 * 概率：每 8 秒掷一次骰（种子可复现，logic.xiuqiuStray），中了才飞，飞完冷却 40 秒；玩家不在附近不掷。
 * 开没开局读小游戏目录的旁听口 xiuqiuTap（只读）；绣球外形照小游戏同款配色，进合批网格。
 */
import * as THREE from 'three'
import { floorAt, isWater, walkable } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import type { GuestAgent } from '../../core/types.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { XIUQIU_SITE } from '../../play/games/sites.ts'
import { xiuqiuTap } from '../../play/games/xiuqiu/view.ts'
import { kitPiece, type Batch, type Piece } from './batch.ts'
import { STRAY, strayCatchable, xiuqiuStray, type EggTier } from './logic.ts'

const CN = MLD_LAND_PALETTE.china
const GOLD = MLD_LAND_PALETTE.gate.accent[1]
const SILK = CN.accent[2]
const BALL = CN.accent[3]

type Phase = 'idle' | 'fly' | 'ground' | 'held'

export interface StrayEgg {
  /** 场心（显示半径判定 / 取景）。 */
  readonly home: { readonly x: number; readonly z: number }
  readonly phase: Phase
  readonly triangles: number
  /** 落点（飞行中 / 落地后）。 */
  readonly land: { x: number; z: number } | null
  /** 目标是玩家自己吗。 */
  readonly forMe: boolean
  /** 玩家此刻能接吗（HUD / F 用）。 */
  catchable(px: number, pz: number): boolean
  /** F 接球；成功返回 true。 */
  grab(): boolean
  /** 返回本帧要说的 toast（或 null）。 */
  step(dt: number, px: number, pz: number, blocked: boolean, show: boolean): string | null
  /** 验收探针：立刻朝玩家（或最近路人）扔一个。 */
  force(px: number, pz: number, me?: boolean): boolean
  reset(): void
}

const m = new THREE.Matrix4()
const q = new THREE.Quaternion()
const e = new THREE.Euler()
const v = new THREE.Vector3()
const one = new THREE.Vector3(1, 1, 1)

export function createStrayEgg(batch: Batch, opt: { tier: EggTier; extra: readonly MldObstacle[]; agents: readonly GuestAgent[]; seed: number }): StrayEgg {
  const lo = opt.tier === 'mobile'
  const court = XIUQIU_SITE.court
  const [cx, cz] = court.at
  const [rx, rz] = court.rack
  const rl = Math.hypot(cx - rx, cz - rz) || 1
  /** 出手点：彩楼栏杆前沿上方。 */
  const from = { x: rx + ((cx - rx) / rl) * 0.9, y: floorAt(rx, rz) + 2.9, z: rz + ((cz - rz) / rl) * 0.9 }

  const ball: Piece = kitPiece(batch, k => {
    k.ball(BALL, 0.2, 0, 0, 0, lo ? 7 : 9, lo ? 5 : 6)
    k.box(GOLD, 0.42, 0.05, 0.05, 0, 0, 0)
    k.box(GOLD, 0.05, 0.05, 0.42, 0, 0, 0)
    k.box(SILK, 0.05, 0.42, 0.02, 0.06, -0.38, 0, 0, 0, 0.2)
    k.box(GOLD, 0.05, 0.36, 0.02, -0.06, -0.34, 0, 0, 0, -0.25)
  })
  ball.show = false

  let phase: Phase = 'idle'
  let t = 0
  let win = 0
  let k = 0
  let cool = 0
  let forMe = false
  let agent: GuestAgent | null = null
  let land: { x: number; z: number; y: number } | null = null
  let spin = 0
  /** 举起来的是谁（玩家 / 路人）。 */
  let holder: (() => { readonly x: number; readonly z: number }) | null = null
  let me = { x: 0, z: 0 }

  const outside = (x: number, z: number) => Math.hypot(x - cx, z - cz) > court.r + 0.4
  const ringOk = (x: number, z: number) => {
    const d = Math.hypot(x - cx, z - cz)
    return d >= court.r + STRAY.ringMin && d <= court.r + STRAY.ringMax
  }

  /** 目标身边找个落点：先朝场子那侧偏，再绕一圈找能站、在场外、不在水里的点。 */
  const besideOf = (x: number, z: number): { x: number; z: number; y: number } | null => {
    const base = Math.atan2(cx - x, cz - z)
    for (const da of [0.5, -0.5, 1.2, -1.2, 2, -2, Math.PI]) {
      const a = base + da
      const px = x + Math.sin(a) * STRAY.besideM
      const pz = z + Math.cos(a) * STRAY.besideM
      if (!outside(px, pz) || isWater(px, pz) || !walkable(px, pz, 0.25, opt.extra)) continue
      return { x: px, z: pz, y: floorAt(px, pz) + 0.2 }
    }
    return null
  }

  const launch = (px: number, pz: number, wantMe: boolean | null): boolean => {
    let target: { x: number; z: number } | null = null
    agent = null
    if (wantMe !== false && ringOk(px, pz)) {
      target = { x: px, z: pz }
      forMe = true
    } else if (wantMe !== true) {
      let bd = Infinity
      for (const a of opt.agents) {
        if (a.activity !== 'walk' && a.activity !== 'linger') continue
        if (!ringOk(a.x, a.z)) continue
        const d = Math.hypot(a.x - px, a.z - pz)
        if (d < bd && d < 24) {
          bd = d
          agent = a
        }
      }
      if (agent) {
        target = { x: agent.x, z: agent.z }
        forMe = false
      }
    }
    if (!target) return false
    land = besideOf(target.x, target.z)
    if (!land) return false
    phase = 'fly'
    t = 0
    ball.show = true
    return true
  }

  const place = (x: number, y: number, z: number, rx_: number, ry: number) => {
    e.set(rx_, ry, 0, 'YXZ')
    q.setFromEuler(e)
    m.compose(v.set(x, y, z), q, one)
    ball.place(m)
  }

  const ballPos = () => {
    if (!land) return { x: 0, y: 0, z: 0 }
    if (phase === 'fly') {
      const u = Math.min(1, t / STRAY.flyS)
      const peak = Math.max(from.y, land.y) + STRAY.arcM
      // 两段抛物线拼一条：起点 → 顶点 → 落点（顶点在 45% 处）
      const x = from.x + (land.x - from.x) * u
      const z = from.z + (land.z - from.z) * u
      const a = 0.45
      const y = u < a ? from.y + (peak - from.y) * (1 - ((a - u) / a) ** 2) : peak - (peak - land.y) * ((u - a) / (1 - a)) ** 2
      return { x, y, z }
    }
    return { x: land.x, y: land.y, z: land.z }
  }

  return {
    home: { x: cx, z: cz },
    get phase() {
      return phase
    },
    get triangles() {
      return ball.triangles
    },
    get land() {
      return land
    },
    get forMe() {
      return forMe
    },
    catchable(px, pz) {
      if (!land || (phase !== 'fly' && phase !== 'ground')) return false
      const p = ballPos()
      return strayCatchable(phase, t, Math.hypot(px - p.x, pz - p.z))
    },
    grab() {
      if (!this.catchable(me.x, me.z)) return false
      phase = 'held'
      t = 0
      holder = () => me
      return true
    },
    step(dt, px, pz, blocked, show) {
      me = { x: px, z: pz }
      cool = Math.max(0, cool - dt)
      spin += dt
      let say: string | null = null
      if (phase === 'idle') {
        ball.show = false
        const dist = Math.hypot(px - cx, pz - cz)
        if (!blocked && show && !xiuqiuTap.live && cool <= 0 && dist <= STRAY.nearM) {
          win += dt
          if (win >= STRAY.windowS) {
            win = 0
            if (xiuqiuStray(opt.seed, k++) && launch(px, pz, null)) say = forMe ? '彩楼上失手了，绣球朝你飞过来——按 F 接住' : null
          }
        } else win = 0
        return say
      }
      // 开局了：场外这颗收掉
      if (xiuqiuTap.live && phase !== 'held') {
        phase = 'idle'
        ball.show = false
        cool = STRAY.coolS
        return null
      }
      t += dt
      ball.show = show
      if (phase === 'fly') {
        const p = ballPos()
        place(p.x, p.y, p.z, spin * 6, spin * 4)
        if (t >= STRAY.flyS) {
          phase = 'ground'
          t = 0
        }
      } else if (phase === 'ground' && land) {
        // 落地弹一下、滚半步
        const b = Math.max(0, 1 - t / 0.5)
        const hop = Math.abs(Math.sin(t * 9)) * 0.28 * b * b
        place(land.x, land.y + hop, land.z, spin * 3 * b, spin)
        if (!forMe && agent && t >= STRAY.pickS) {
          phase = 'held'
          t = 0
          const a = agent
          holder = () => a
          if (Math.hypot(px - land.x, pz - land.z) < 14) say = '绣球飞出了场，路过的游客顺手接住了'
        } else if (t > STRAY.waitS) {
          phase = 'idle'
          ball.show = false
          cool = STRAY.coolS
        }
      } else if (phase === 'held' && holder) {
        const h = holder()
        const y = floorAt(h.x, h.z) + 2.0 + Math.sin(t * 7) * 0.04
        place(h.x, y, h.z, 0, spin * 1.5)
        if (t >= STRAY.heldS) {
          phase = 'idle'
          ball.show = false
          cool = STRAY.coolS
          holder = null
        }
      }
      return say
    },
    force(px, pz, wantMe = true) {
      if (phase !== 'idle') return false
      me = { x: px, z: pz }
      return launch(px, pz, wantMe)
    },
    reset() {
      phase = 'idle'
      ball.show = false
      t = 0
      win = 0
      cool = 0
      holder = null
    },
  }
}
