/**
 * IDOK-644 V1 多人房间（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 一个互动（抛绣球、套圈……）= 一间房。本机玩家只是座位之一：真人（local / remote）先进，开局前 NPC 补位。
 *
 * 阶段：open（等人）→ countdown（开局倒数，补 NPC）→ playing（交给小游戏）→ result（结算展示）→ open（清座、放回 NPC）。
 * - open：第一位真人入座起计 lobbyS；全体真人准备好可提前开。没有真人时不计时。
 * - countdown：一进来就按 npcFill 补 NPC（fill 回调供人，供不上就少几个；够 min 才开局，不够退回 open）。
 * - playing：外部小游戏跑，结束时调 `finish(rows)`。lateJoin = false 时开局后真人只能观战。
 * - 任何阶段真人走光：中止，放回 NPC，回到 open。
 * - 满座时真人可以顶掉最后入座的 NPC（bumped + released）。
 *
 * 所有变化都在下一次 `step()` 的事件表里吐出，宿主只认事件（放回游客、出 toast、开局建小游戏）。
 *
 * 联网设想（本轮只到接口）：权威端（host）跑房间，客户端把 join / leave / ready / input 发给它，
 * 权威端每次状态变化广播 `snapshot()`，客户端 `restore()` 只做显示。见文末 RoomMsg / applyRoomMsg / createLoopback。
 */

export type SeatKind = 'local' | 'remote' | 'npc'
export type RoomPhase = 'open' | 'countdown' | 'playing' | 'result'
export type JoinResult = 'ok' | 'full' | 'busy' | 'dup'

export interface RoomRules {
  /** 开局最少人数（含 NPC）。 */
  readonly min: number
  /** 座位数。 */
  readonly max: number
  /** 观众上限。 */
  readonly spectators: number
  /** 第一位真人入座后等多久开局（秒）。 */
  readonly lobbyS: number
  readonly countdownS: number
  readonly resultS: number
  /** 开局前 NPC 补到几人（≤ max）。 */
  readonly npcFill: number
  /** 开局后真人能否入座（顶 NPC）；V1 两个游戏都是 false。 */
  readonly lateJoin: boolean
}

export interface RoomSeat {
  readonly id: string
  readonly kind: SeatKind
  readonly name: string
  readonly ready: boolean
  /** 入座顺序（越大越晚）。 */
  readonly order: number
}

export interface ResultRow {
  readonly id: string
  readonly score: number
  /** 1 起，并列同名次。 */
  readonly rank: number
}

export type RoomEvent =
  | { readonly type: 'phase'; readonly phase: RoomPhase }
  | { readonly type: 'joined'; readonly id: string; readonly kind: SeatKind }
  | { readonly type: 'left'; readonly id: string; readonly kind: SeatKind }
  | { readonly type: 'bumped'; readonly id: string }
  | { readonly type: 'start'; readonly seed: number; readonly ids: readonly string[] }
  | { readonly type: 'end'; readonly rows: readonly ResultRow[] }
  /** 这些 NPC 不再占座，宿主放回人流。 */
  | { readonly type: 'released'; readonly ids: readonly string[] }
  | { readonly type: 'abort' }

export interface NpcOffer {
  readonly id: string
  readonly name: string
}

export interface RoomOptions {
  readonly rules: RoomRules
  /** 权威端 id（本机单人 = 'local'）。 */
  readonly host?: string
  /** 要 n 个 NPC：宿主从人流里借游客，返回实际借到的（可少于 n）。taken = 已在座 id。 */
  readonly fill?: (n: number, taken: ReadonlySet<string>) => readonly NpcOffer[]
  /** 开局种子来源；默认 全局随机数。 */
  readonly rng?: () => number
}

/** 可序列化快照（联网广播 / 断线重连）。 */
export interface RoomSnapshot {
  readonly v: 1
  readonly host: string
  readonly phase: RoomPhase
  readonly timer: number
  readonly seed: number
  readonly order: number
  readonly seats: readonly RoomSeat[]
  readonly spectators: readonly string[]
}

export interface SessionRoom {
  readonly rules: RoomRules
  readonly host: string
  readonly phase: RoomPhase
  /** 本局种子（playing / result 有效）。 */
  readonly seed: number
  seats(): readonly RoomSeat[]
  seat(id: string): RoomSeat | null
  spectators(): readonly string[]
  /** 在座的真人数。 */
  humans(): number
  /** 当前限时阶段剩余秒；open 无真人 / playing = 0。 */
  remaining(): number
  join(id: string, kind: SeatKind, name: string): JoinResult
  leave(id: string): boolean
  setReady(id: string, ready: boolean): boolean
  watch(id: string): boolean
  unwatch(id: string): boolean
  step(dt: number): readonly RoomEvent[]
  /** 小游戏结束：playing → result。 */
  finish(rows: readonly ResultRow[]): boolean
  /** 立即清房（离园）：返回放回的 NPC id。 */
  abort(): readonly string[]
  snapshot(): RoomSnapshot
  restore(s: RoomSnapshot): void
}

const isHuman = (k: SeatKind) => k !== 'npc'

export function createSessionRoom(o: RoomOptions): SessionRoom {
  const rules = o.rules
  if (rules.min < 1 || rules.max < rules.min) throw new RangeError(`RoomRules: min ${rules.min} / max ${rules.max}`)
  const host = o.host ?? 'local'
  const rng = o.rng ?? Math.random // rng:module
  let phase: RoomPhase = 'open'
  let timer = 0
  let seed = 0
  let order = 0
  let seats: RoomSeat[] = []
  let watchers: string[] = []
  const pending: RoomEvent[] = []

  const emit = (e: RoomEvent) => pending.push(e)
  const humans = () => seats.reduce((n, s) => n + (isHuman(s.kind) ? 1 : 0), 0)
  const setPhase = (p: RoomPhase, t: number) => {
    phase = p
    timer = t
    emit({ type: 'phase', phase: p })
  }
  const releaseNpcs = () => {
    const ids = seats.filter(s => s.kind === 'npc').map(s => s.id)
    seats = seats.filter(s => s.kind !== 'npc')
    if (ids.length) emit({ type: 'released', ids })
    return ids
  }
  const reset = () => {
    const ids = releaseNpcs()
    seats = []
    watchers = []
    setPhase('open', 0)
    return ids
  }
  const fillNpcs = () => {
    const want = Math.min(rules.max, Math.max(rules.min, rules.npcFill)) - seats.length
    if (want <= 0 || !o.fill) return
    const taken = new Set(seats.map(s => s.id))
    for (const offer of o.fill(want, taken).slice(0, want)) {
      if (taken.has(offer.id)) continue
      taken.add(offer.id)
      seats.push({ id: offer.id, kind: 'npc', name: offer.name, ready: true, order: ++order })
      emit({ type: 'joined', id: offer.id, kind: 'npc' })
    }
  }
  const allReady = () => seats.every(s => !isHuman(s.kind) || s.ready)

  return {
    rules,
    host,
    get phase() {
      return phase
    },
    get seed() {
      return seed
    },
    seats: () => seats,
    seat: id => seats.find(s => s.id === id) ?? null,
    spectators: () => watchers,
    humans,
    remaining() {
      if (phase === 'playing') return 0
      if (phase === 'open' && humans() === 0) return 0
      return Math.max(0, timer)
    },
    join(id, kind, name) {
      if (seats.some(s => s.id === id)) return 'dup'
      if (phase === 'result' || (phase === 'playing' && (!rules.lateJoin || kind === 'npc'))) return 'busy'
      if (seats.length >= rules.max) {
        if (!isHuman(kind)) return 'full'
        let victim: RoomSeat | null = null
        for (const s of seats) if (s.kind === 'npc' && (!victim || s.order > victim.order)) victim = s
        if (!victim) return 'full'
        seats = seats.filter(s => s !== victim)
        emit({ type: 'bumped', id: victim.id })
        emit({ type: 'released', ids: [victim.id] })
      }
      const firstHuman = isHuman(kind) && humans() === 0
      seats.push({ id, kind, name, ready: kind === 'npc', order: ++order })
      watchers = watchers.filter(w => w !== id)
      emit({ type: 'joined', id, kind })
      if (phase === 'open' && firstHuman) timer = rules.lobbyS
      return 'ok'
    },
    leave(id) {
      const s = seats.find(x => x.id === id)
      if (!s) return false
      seats = seats.filter(x => x !== s)
      emit({ type: 'left', id, kind: s.kind })
      if (s.kind === 'npc') emit({ type: 'released', ids: [id] })
      if (isHuman(s.kind) && humans() === 0 && phase !== 'open') {
        emit({ type: 'abort' })
        reset()
      } else if (isHuman(s.kind) && humans() === 0) {
        timer = 0
      }
      return true
    },
    setReady(id, ready) {
      const i = seats.findIndex(s => s.id === id)
      if (i < 0 || !isHuman(seats[i].kind)) return false
      seats[i] = { ...seats[i], ready }
      return true
    },
    watch(id) {
      if (watchers.includes(id) || seats.some(s => s.id === id)) return true
      if (watchers.length >= rules.spectators) return false
      watchers = [...watchers, id]
      return true
    },
    unwatch(id) {
      const n = watchers.length
      watchers = watchers.filter(w => w !== id)
      return watchers.length !== n
    },
    step(dt) {
      const d = Math.max(0, dt)
      if (phase === 'open') {
        if (humans() > 0) {
          timer -= d
          if (timer <= 0 || allReady()) {
            setPhase('countdown', rules.countdownS)
            fillNpcs()
          }
        }
      } else if (phase === 'countdown') {
        timer -= d
        if (timer <= 0) {
          if (seats.length < rules.min) {
            // 人不够（游客借不到）：退回大厅重新等。
            releaseNpcs()
            setPhase('open', humans() > 0 ? rules.lobbyS : 0)
          } else {
            seed = (Math.floor(rng() * 0xffffffff) >>> 0) || 1
            setPhase('playing', 0)
            emit({ type: 'start', seed, ids: seats.map(s => s.id) })
          }
        }
      } else if (phase === 'result') {
        timer -= d
        if (timer <= 0) reset()
      }
      return pending.splice(0, pending.length)
    },
    finish(rows) {
      if (phase !== 'playing') return false
      emit({ type: 'end', rows })
      setPhase('result', rules.resultS)
      return true
    },
    abort() {
      if (phase !== 'open' || seats.length) emit({ type: 'abort' })
      return reset()
    },
    snapshot: () => ({ v: 1, host, phase, timer, seed, order, seats: seats.map(s => ({ ...s })), spectators: [...watchers] }),
    restore(s) {
      if (s.v !== 1) throw new TypeError(`RoomSnapshot v${String(s.v)}`)
      phase = s.phase
      timer = s.timer
      seed = s.seed
      order = s.order
      seats = s.seats.map(x => ({ ...x }))
      watchers = [...s.spectators]
      pending.length = 0
    },
  }
}

// ── 联网适配设想（接主城 net 前的最小骨架） ─────────────────────────────

/** 客户端 → 权威端（input 由小游戏自己解释）；权威端 → 客户端只发 snap。 */
export type RoomMsg =
  | { readonly t: 'join'; readonly id: string; readonly name: string }
  | { readonly t: 'leave'; readonly id: string }
  | { readonly t: 'ready'; readonly id: string; readonly ready: boolean }
  | { readonly t: 'input'; readonly id: string; readonly data: unknown }
  | { readonly t: 'snap'; readonly room: string; readonly snap: RoomSnapshot }

export interface RoomTransport {
  send(msg: RoomMsg): void
  /** 返回退订函数。 */
  listen(cb: (msg: RoomMsg) => void): () => void
}

/** 权威端收到客户端消息：join / leave / ready 落到房间；input 原样交还给调用方（转给小游戏）。 */
export function applyRoomMsg(room: SessionRoom, msg: RoomMsg): JoinResult | boolean | { readonly id: string; readonly data: unknown } {
  switch (msg.t) {
    case 'join':
      return room.join(msg.id, 'remote', msg.name)
    case 'leave':
      return room.leave(msg.id)
    case 'ready':
      return room.setReady(msg.id, msg.ready)
    case 'input':
      return room.seat(msg.id) ? { id: msg.id, data: msg.data } : false
    case 'snap':
      return false
  }
}

/** 本地回环：两端互发（单测 / 单机联调用；接主城 net 时换成 ws 实现）。 */
export function createLoopback(): readonly [RoomTransport, RoomTransport] {
  const subs: [Set<(m: RoomMsg) => void>, Set<(m: RoomMsg) => void>] = [new Set(), new Set()]
  const end = (me: 0 | 1): RoomTransport => ({
    send: msg => {
      const copy = JSON.parse(JSON.stringify(msg)) as RoomMsg
      for (const cb of subs[me === 0 ? 1 : 0]) cb(copy)
    },
    listen: cb => {
      subs[me].add(cb)
      return () => subs[me].delete(cb)
    },
  })
  return [end(0), end(1)]
}
