/**
 * 真人座拿主意的通道。单机：0 号座弹面板，其余是 AI。
 * 联机：本机的座弹面板，结果写进事件记录；别人的座照记录读回来；AI 座各端按同一颗种子自己算。
 *
 * 记录里还夹着三种插话：ai（某座断线或太久没动，从这里起由 AI 代打）、back（接回来）、turn（对齐标记）。
 * 各端只在固定的位置读记录（某座拿主意、托管座的回合开头），所以插话在各端生效的位置一样，局面不会分叉。
 * 不能按「已经收到了」去提前读：各端收到的快慢不同。
 */
import type {Game} from '../rules'
import type {RoomEvent} from './api'
import {type Link, LinkLost} from './link'

/** 一连串操作里的一下：记进去了返回 true；false 是本机这座已经被托管，这一下作废 */
export type Emit = (kind: string, body?: unknown) => Promise<boolean>

export interface Seats {
  /** 本机这个人坐哪一座（单机是 0） */
  me: number
  online: boolean
  /** 这一座现在由本机的人操作 */
  mine(seat: number): boolean
  /** 真人拿一个主意：本机的弹面板，别人的照记录；托管了就按 AI 算 */
  ask<T>(seat: number, kind: string, local: () => Promise<T>, ai: () => T): Promise<T>
  /** 一连串操作（经营、凑钱、交易）：本机的开面板、每一下先 emit 再生效；别人的照记录逐条 replay，读到 done 为止 */
  live(
    seat: number,
    local: (emit: Emit) => Promise<void>,
    replay: (kind: string, body: unknown) => Promise<void>,
  ): Promise<void>
  /** 托管座的回合开头：各端在这里对一下记录，接回才有机会生效 */
  mark(seat: number): Promise<void>
}

type Step = <T>(p: Promise<T>) => Promise<T>

export function soloSeats(g: Game, me: number, step: Step): Seats {
  return {
    me,
    online: false,
    mine: seat => seat === me && !g.seats[seat].ai,
    ask: (seat, _kind, local, ai) => (g.seats[seat].ai ? Promise.resolve(ai()) : step(local())),
    live: (seat, local) => (g.seats[seat].ai ? Promise.resolve() : local(async () => true)),
    mark: async () => {},
  }
}

export interface NetHooks {
  step: Step
  /** 开局时有人坐的座 */
  humans: readonly boolean[]
  /** 某座被托管（on）或接回（!on） */
  notice(seat: number, on: boolean): void
  /** 正等着哪一座拿主意（-1 不等了） */
  waiting(seat: number): void
  /** 进桌时记录已经写到第几条：回到打了一半的桌，这之前的照记录快放补上，包括本机自己做过的主意 */
  history: number
  /** 快放开始 / 补完 */
  rush(on: boolean): void
  /** 本机这座在服务端已被托管：收起开着的面板 */
  dismiss(): void
}

const desync = () => new LinkLost('DESYNC')
const GONE = Symbol('gone')
const isInterrupt = (e: RoomEvent) => e.kind === 'ai' || e.kind === 'back'

export function netSeats(g: Game, link: Link, o: NetHooks): Seats {
  const me = link.me
  const {step} = o

  let behind = link.at() <= o.history
  if (behind) o.rush(true)
  /** 读下一条；读过历史的最后一条就停快放 */
  async function read(): Promise<RoomEvent> {
    const e = await step(link.next())
    if (behind && link.at() > o.history) {
      behind = false
      o.rush(false)
    }
    return e
  }

  // 服务端说本机这座被托管了：面板收起，正等着的那一步交给 AI
  let wasGone = false
  let waiters: (() => void)[] = []
  link.onRoom(r => {
    const now = !!r.seats[me]?.gone
    if (now && !wasGone) {
      o.dismiss()
      const w = waiters
      waiters = []
      for (const f of w) f()
    }
    wasGone = now
  })
  const gone = () =>
    new Promise<typeof GONE>(r => {
      if (link.room().seats[me]?.gone) r(GONE)
      else waiters.push(() => r(GONE))
    })

  function interrupt(e: RoomEvent): boolean {
    if (!isInterrupt(e)) return false
    const s = g.seats[e.seat]
    if (!s) throw desync()
    const on = e.kind === 'ai'
    if (s.ai !== on) {
      s.ai = on
      o.notice(e.seat, on)
    }
    return true
  }

  /**
   * 轮到本机这座：记录里已经到了的插话先读掉。别人在这一步 pull 也会先读到同一段，
   * 读到本机这座被托管就停，跟 pull 停的位置一样
   */
  async function settle(): Promise<void> {
    for (let e = link.peek(); e && isInterrupt(e) && !g.seats[me].ai; e = link.peek()) interrupt(await read())
  }

  /** 本机这座被托管：读到那条 ai 为止。此刻别人都在等本机这一步，记录里只会有插话 */
  async function untilAi(): Promise<void> {
    while (!g.seats[me].ai) if (!interrupt(await read())) throw desync()
  }

  /** 本机这座的一步写进记录；被托管了返回 false */
  async function commit(kind: string, body: unknown): Promise<boolean> {
    for (;;) {
      if (g.seats[me].ai) return false
      if (await step(link.send(kind, body))) return true
      const e = await read()
      if (interrupt(e)) continue
      // 上一回其实写进去了，只是没收到回音
      if (e.seat === me && e.kind === kind) return true
      throw desync()
    }
  }

  /** 别人的座：读记录，读到这一座的这一步为止；中途被托管就按 AI 算 */
  async function pull<T>(seat: number, kind: string, ai: () => T): Promise<T> {
    link.waitFor(seat)
    o.waiting(seat)
    try {
      for (;;) {
        const e = await read()
        if (interrupt(e)) {
          if (g.seats[seat].ai) return ai()
          continue
        }
        if (e.seat === seat && e.kind === kind) return e.body as T
        throw desync()
      }
    } finally {
      link.waitFor(-1)
      o.waiting(-1)
    }
  }

  return {
    me,
    online: true,
    mine: seat => seat === me && !g.seats[seat].ai,
    async ask(seat, kind, local, ai) {
      if (g.seats[seat].ai) return ai()
      if (seat !== me) return pull(seat, kind, ai)
      // 补历史：自己以前拿过的主意照记录读
      while (behind) {
        const e = await read()
        if (interrupt(e)) {
          if (g.seats[me].ai) return ai()
          continue
        }
        if (e.seat === me && e.kind === kind) return e.body as ReturnType<typeof ai>
        throw desync()
      }
      await settle()
      if (g.seats[me].ai) return ai()
      link.fresh()
      const v = await step(Promise.race([local(), gone()]))
      if (v === GONE) {
        await untilAi()
        return ai()
      }
      return (await commit(kind, v ?? null)) ? v : ai()
    },
    async live(seat, local, replay) {
      if (g.seats[seat].ai) return
      if (seat === me) {
        // 补历史：自己以前那几下照记录重放；补完了还没收尾，就接着开面板
        while (behind) {
          if (g.seats[me].ai) return
          const e = await read()
          if (interrupt(e)) continue
          if (e.seat !== me) throw desync()
          if (e.kind === 'done') return
          await replay(e.kind, e.body)
        }
        await settle()
        if (g.seats[me].ai) return
        link.fresh()
        // 不跟「被托管」赛跑：面板会被 dismiss 收起，之后每一下 emit 都会在 commit 里读到那条 ai
        let on = true
        await local(async (kind, body) => {
          if (on) on = await commit(kind, body ?? null)
          return on
        })
        if (on) await commit('done', null)
        return
      }
      // 照记录重放；replay 里也可能读记录（交易要等对方回话），所以每一条前都看一眼是不是已经托管了
      for (;;) {
        if (g.seats[seat].ai) return
        link.waitFor(seat)
        o.waiting(seat)
        const e = await read().finally(() => {
          link.waitFor(-1)
          o.waiting(-1)
        })
        if (interrupt(e)) continue
        if (e.seat !== seat) throw desync()
        if (e.kind === 'done') return
        await replay(e.kind, e.body)
      }
    },
    async mark(seat) {
      if (!o.humans[seat] || !g.seats[seat].ai) return
      // 谁先到谁写；写不进去就读，读到别人写的那一条也算
      for (;;) {
        if (await step(link.send('turn', seat))) return
        const e = await read()
        if (interrupt(e)) continue
        if (e.kind === 'turn' && e.body === seat) return
        throw desync()
      }
    },
  }
}
