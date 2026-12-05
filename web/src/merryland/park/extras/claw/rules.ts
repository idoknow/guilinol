/**
 * 抓娃娃机规则（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 一台机器一局：aim（20 s 移爪）→ drop（下爪）→ close（合拢，判握力）→ lift（上提，可能滑落）
 * → carry（回出口）→ open（松手，娃娃掉进出口 = 抓中）→ done。
 * 机器局部系：原点 = 娃娃堆底面中心；+x 右、+z 朝玩家；y 向上。爪高 drop ∈ 0（顶）..1（贴堆）。
 */

export const CLAW = {
  aimS: 20,
  /** 龙门车速度（m/s）。 */
  speed: 0.32,
  /** 爪活动范围（机器局部）。 */
  minX: -0.36,
  maxX: 0.36,
  minZ: -0.32,
  maxZ: 0.3,
  /** 出口（前右角）中心与半径：爪回到这里松手。 */
  chute: [0.3, 0.26] as readonly [number, number],
  chuteR: 0.1,
  dropS: 1.1,
  closeS: 0.5,
  liftS: 1.0,
  openS: 0.4,
  doneS: 1.4,
  /** 能抓到的最远水平距离（爪心到娃娃心）。 */
  grabR: 0.13,
  /** 连续这么多次没抓中，下一爪满力（保夹）。 */
  pity: 8,
  /** 补货出金娃娃的概率。 */
  goldP: 1 / 40,
  /** 一次花多少奖券。 */
  cost: 2,
} as const

export type DollKind = 'dragon' | 'xiuqiu' | 'panda' | 'parrot' | 'gold'
export const DOLL_KINDS: readonly DollKind[] = ['dragon', 'xiuqiu', 'panda', 'parrot']
export const DOLL_NAME: Record<DollKind, string> = { dragon: '小龙', xiuqiu: '绣球娃娃', panda: '熊猫', parrot: '鹦鹉', gold: '金满地' }

export type Phase = 'aim' | 'drop' | 'close' | 'lift' | 'carry' | 'open' | 'done'

export interface Doll {
  kind: DollKind
  x: number
  z: number
  /** 离堆底高度（0 = 堆里；掉落中为负）。 */
  y: number
  state: 'pile' | 'held' | 'fall' | 'chute' | 'gone'
  vy: number
}

export type ClawEvent =
  | { readonly type: 'grip'; readonly ok: boolean; readonly kind: DollKind | null }
  | { readonly type: 'slip'; readonly kind: DollKind }
  | { readonly type: 'prize'; readonly kind: DollKind }
  | { readonly type: 'miss' }
  | { readonly type: 'done'; readonly won: boolean }

/** 种子 RNG（mulberry32）。 */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 抓牢概率：爪心离娃娃心 dist 米；金娃娃更滑；保夹满力。 */
export function grabChance(dist: number, kind: DollKind, pity = false): number {
  if (dist > CLAW.grabR) return 0
  if (pity) return 0.92
  const align = clamp(1 - dist / CLAW.grabR, 0, 1)
  const p = 0.06 + 0.54 * align - (kind === 'gold' ? 0.15 : 0)
  return clamp(p, 0.02, 0.95)
}

/** 堆里随机一个不压出口、不太挤的位置。 */
function spot(r: () => number, dolls: readonly Doll[]): [number, number] {
  let best: [number, number] = [0, 0]
  let bd = -1
  for (let k = 0; k < 12; k++) {
    const x = CLAW.minX + 0.04 + r() * (CLAW.maxX - CLAW.minX - 0.08)
    const z = CLAW.minZ + 0.04 + r() * (CLAW.maxZ - CLAW.minZ - 0.08)
    if (Math.hypot(x - CLAW.chute[0], z - CLAW.chute[1]) < CLAW.chuteR + 0.08) continue
    let d = 1
    for (const o of dolls) if (o.state === 'pile') d = Math.min(d, Math.hypot(x - o.x, z - o.z))
    if (d > bd) {
      bd = d
      best = [x, z]
    }
  }
  return best
}

export interface ClawGame {
  readonly dolls: readonly Doll[]
  readonly phase: Phase
  /** 爪位（机器局部 xz）、下放深度 0..1、合拢 0..1。 */
  readonly x: number
  readonly z: number
  readonly drop: number
  readonly grip: number
  readonly won: boolean
  /** aim 剩余秒数。 */
  timeLeft(): number
  /** 开一局（花券由调用方管）。 */
  start(): void
  /** 移爪输入（-1..1，+x 右、+z 朝玩家）。 */
  move(ix: number, iz: number): void
  /** 下爪。 */
  release(): boolean
  step(dt: number): ClawEvent[]
  /** 补货：堆里不足 n 个就补；返回是否补了金娃娃。 */
  restock(n: number, goldBoost?: number): boolean
  /** 探针：放一只金娃娃到堆里。 */
  forceGold(): void
  /** 连续未中次数。 */
  readonly misses: number
  /** 探针：下一爪必中不滑（截图复现）。 */
  rig(on: boolean): void
}

export function createClaw(opts: { seed: number; dolls: number }): ClawGame {
  const r = rng(opts.seed)
  const dolls: Doll[] = []
  let phase: Phase = 'done'
  let t = 0
  let aimLeft = 0
  let x = 0
  let z = 0
  let drop = 0
  let grip = 0
  let ix = 0
  let iz = 0
  let held: Doll | null = null
  let slipAt = -1
  let won = false
  let misses = 0
  let goldOut = false
  let rigged = false

  /** 娃娃槽位数固定（视图按槽位建网格）：建满后只复用 gone 槽。 */
  const add = (kind: DollKind): boolean => {
    const free = dolls.find(d => d.state === 'gone')
    if (!free && dolls.length >= opts.dolls) return false
    const [px, pz] = spot(r, dolls)
    const d: Doll = free ?? { kind, x: 0, z: 0, y: 0, state: 'pile', vy: 0 }
    d.kind = kind
    d.x = px
    d.z = pz
    d.y = 0
    d.vy = 0
    d.state = 'pile'
    if (!free) dolls.push(d)
    return true
  }
  for (let i = 0; i < opts.dolls; i++) add(DOLL_KINDS[i % DOLL_KINDS.length]!)

  const game: ClawGame = {
    dolls,
    get phase() {
      return phase
    },
    get x() {
      return x
    },
    get z() {
      return z
    },
    get drop() {
      return drop
    },
    get grip() {
      return grip
    },
    get won() {
      return won
    },
    get misses() {
      return misses
    },
    timeLeft: () => (phase === 'aim' ? Math.max(0, aimLeft) : 0),
    start() {
      phase = 'aim'
      t = 0
      aimLeft = CLAW.aimS
      x = CLAW.chute[0]
      z = CLAW.chute[1]
      drop = 0
      grip = 0
      held = null
      won = false
    },
    move(a, b) {
      ix = clamp(a, -1, 1)
      iz = clamp(b, -1, 1)
    },
    release() {
      if (phase !== 'aim') return false
      phase = 'drop'
      t = 0
      return true
    },
    restock(n, goldBoost = 1) {
      let gold = false
      while (dolls.filter(d => d.state === 'pile' || d.state === 'held').length < n) {
        const g = !goldOut && r() < CLAW.goldP * goldBoost
        if (!add(g ? 'gold' : DOLL_KINDS[Math.floor(r() * DOLL_KINDS.length)]!)) break
        if (g) {
          goldOut = true
          gold = true
        }
      }
      return gold
    },
    rig(on) {
      rigged = on
    },
    forceGold() {
      if (goldOut) return
      goldOut = true
      const d = dolls.filter(o => o.state === 'pile' && o.kind !== 'gold')
      const pick = d[Math.floor(r() * d.length)]
      if (pick) pick.kind = 'gold'
      else add('gold')
    },
    step(dt) {
      const ev: ClawEvent[] = []
      t += dt
      // 掉落中的娃娃：抛物线落回堆或落进出口
      for (const d of dolls) {
        if (d.state !== 'fall' && d.state !== 'chute') continue
        d.vy -= 9.8 * dt
        d.y += d.vy * dt
        if (d.state === 'fall' && d.y <= 0) {
          d.y = 0
          d.vy = 0
          d.state = 'pile'
        } else if (d.state === 'chute' && d.y < -14) d.state = 'gone'
      }
      if (phase === 'aim') {
        aimLeft -= dt
        x = clamp(x + ix * CLAW.speed * dt, CLAW.minX, CLAW.maxX)
        z = clamp(z + iz * CLAW.speed * dt, CLAW.minZ, CLAW.maxZ)
        if (aimLeft <= 0) game.release()
      } else if (phase === 'drop') {
        drop = clamp(t / CLAW.dropS, 0, 1)
        if (t >= CLAW.dropS) {
          phase = 'close'
          t = 0
        }
      } else if (phase === 'close') {
        grip = clamp(t / CLAW.closeS, 0, 1)
        if (t >= CLAW.closeS) {
          let best: Doll | null = null
          let bd = Infinity
          for (const d of dolls) {
            if (d.state !== 'pile') continue
            const dd = Math.hypot(d.x - x, d.z - z)
            if (dd < bd) {
              bd = dd
              best = d
            }
          }
          const p = best ? (rigged && bd <= CLAW.grabR ? 1 : grabChance(bd, best.kind, misses >= CLAW.pity)) : 0
          rigged = false
          const roll = r()
          if (best && roll < p) {
            held = best
            slipAt = -1
          } else if (best && bd <= CLAW.grabR && roll < p + 0.35) {
            // 夹起来又滑掉：上提途中某处松手
            held = best
            slipAt = 0.25 + r() * 0.55
          } else held = null
          if (held) held.state = 'held'
          ev.push({ type: 'grip', ok: !!held && slipAt < 0, kind: held ? held.kind : null })
          phase = 'lift'
          t = 0
        }
      } else if (phase === 'lift') {
        const k = clamp(t / CLAW.liftS, 0, 1)
        drop = 1 - k
        if (held && slipAt >= 0 && k >= slipAt) {
          held.state = 'fall'
          held.y = (1 - k) * 0 + k * 0.62
          held.vy = 0
          ev.push({ type: 'slip', kind: held.kind })
          held = null
        }
        if (t >= CLAW.liftS) {
          phase = 'carry'
          t = 0
        }
      } else if (phase === 'carry') {
        const dx = CLAW.chute[0] - x
        const dz = CLAW.chute[1] - z
        const d = Math.hypot(dx, dz)
        const s = CLAW.speed * 1.2 * dt
        if (d <= s) {
          x = CLAW.chute[0]
          z = CLAW.chute[1]
          phase = 'open'
          t = 0
        } else {
          x += (dx / d) * s
          z += (dz / d) * s
        }
      } else if (phase === 'open') {
        grip = clamp(1 - t / CLAW.openS, 0, 1)
        if (t >= CLAW.openS * 0.5 && held) {
          held.state = 'chute'
          held.x = CLAW.chute[0]
          held.z = CLAW.chute[1]
          held.y = 0.62
          held.vy = 0
          won = true
          misses = 0
          if (held.kind === 'gold') goldOut = false
          ev.push({ type: 'prize', kind: held.kind })
          held = null
        }
        if (t >= CLAW.openS) {
          if (!won) {
            misses++
            ev.push({ type: 'miss' })
          }
          phase = 'done'
          t = 0
          ev.push({ type: 'done', won })
        }
      }
      if (held) {
        held.x = x
        held.z = z
        held.y = (1 - drop) * 0.62
      }
      return ev
    },
  }
  return game
}

/** 钱包：奖券 = 共用钱包余额 − 本机已花（glol-link 没有扣券接口）；每次入园首抓免费。 */
export interface ClawWallet {
  balance(): number
  /** 付一局：成功返回 'free' | 'paid'，不够返回 null。 */
  pay(): 'free' | 'paid' | null
  /** 入园复位（首抓免费）。 */
  reset(): void
}

export const CLAW_SPENT_KEY = 'mld.claw.spent.v1'

export interface KV {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
}

export function createWallet(total: () => number, kv: KV | null): ClawWallet {
  let mem = 0
  let free = true
  const spent = (): number => {
    try {
      const v = Number(kv?.getItem(CLAW_SPENT_KEY) ?? mem)
      return Number.isFinite(v) && v >= 0 ? v : 0
    } catch {
      return mem
    }
  }
  const setSpent = (v: number) => {
    mem = v
    try {
      kv?.setItem(CLAW_SPENT_KEY, String(v))
    } catch {
      /* 只记内存 */
    }
  }
  const balance = () => Math.max(0, total() - spent())
  return {
    balance,
    pay() {
      if (free) {
        free = false
        return 'free'
      }
      if (balance() < CLAW.cost) return null
      setSpent(spent() + CLAW.cost)
      return 'paid'
    },
    reset() {
      free = true
    },
  }
}

/** NPC 手感：瞄向一只娃娃，带 σ 米的手抖；返回目标爪位。 */
export function botTarget(game: ClawGame, r: () => number, sigma = 0.045): [number, number] {
  const pile = game.dolls.filter(d => d.state === 'pile')
  const d = pile[Math.floor(r() * pile.length)]
  const g = () => (r() + r() + r() - 1.5) * sigma * 1.4
  if (!d) return [0, 0]
  return [clamp(d.x + g(), CLAW.minX, CLAW.maxX), clamp(d.z + g(), CLAW.minZ, CLAW.maxZ)]
}
