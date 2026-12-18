/**
 * 一桌联机对局的事件记录：后台长轮询把服务端的有序事件收进来，对局流程按序号一条条取（next），
 * 轮到本机拿主意时把结果写在当前序号上（send）。写不进去说明这一格已经有人（托管）先写了，由调用方回去读。
 * 只是网络 IO，不是动画循环；帧照旧由主循环给。
 */
import {type Room, type RoomEvent, pollRoom, roomAct} from './api'

/** 房间没了、被请出桌，或者连不上太久 */
export class LinkLost extends Error {}

export interface Link {
  readonly id: string
  readonly me: number
  room(): Room
  /** 下一条事件，没到就等 */
  next(): Promise<RoomEvent>
  /** 下一条事件已经到了就看一眼，不取走 */
  peek(): RoomEvent | null
  /** 下一条要读的序号 */
  at(): number
  /** 写在当前序号上；被抢先了（含自己被托管）返回 false */
  send(kind: string, body: unknown): Promise<boolean>
  /** 本机正等着哪一座拿主意（-1 不等）：等太久对方又没碰屏幕，服务端就让 AI 代打 */
  waitFor(seat: number): void
  /** 本机刚弹出要拿主意的面板：没碰屏幕的时长从这里重新算 */
  fresh(): void
  /** 被托管后接回来 */
  back(): Promise<void>
  onRoom(cb: (room: Room) => void): void
  close(leave: boolean): void
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/** 开局后的事件记录：第 0 条是开局，从第 1 条接着读 */
export function openLink(start: Room): Link {
  const id = start.id
  const me = start.me
  let room = start
  let v = start.v
  let top = 0
  let cursor = 1
  let waiting = -1
  let closed = false
  let lost: LinkLost | null = null
  let lastInput = performance.now()
  const buf = new Map<number, RoomEvent>()
  const ctrl = new AbortController()
  const listeners: ((room: Room) => void)[] = []
  let wake: (() => void) | null = null
  const nudge = () => {
    const w = wake
    wake = null
    w?.()
  }
  const touched = () => {
    lastInput = performance.now()
  }
  window.addEventListener('pointerdown', touched, {passive: true, capture: true})
  window.addEventListener('keydown', touched, {passive: true, capture: true})

  function fail(code: string): void {
    lost ??= new LinkLost(code)
    nudge()
  }

  async function loop(): Promise<void> {
    let fails = 0
    while (!closed && !lost) {
      try {
        const r = await pollRoom(
          id,
          {after: top, v, wait: waiting, idle: (performance.now() - lastInput) / 1000},
          ctrl.signal,
        )
        fails = 0
        if (r.code !== 'OK' || !r.room) {
          fail(r.code)
          return
        }
        for (const e of r.events ?? [])
          if (e.n > top) {
            buf.set(e.n, e)
            top = e.n
          }
        room = r.room
        v = room.v
        for (const cb of listeners) cb(room)
        nudge()
      } catch {
        if (closed) return
        // 连不上：退避重试，两分钟都没通就算断了
        if (++fails > 14) {
          fail('OFFLINE')
          return
        }
        await sleep(Math.min(8000, 400 * 2 ** fails))
      }
    }
  }
  void loop()

  return {
    id,
    me,
    room: () => room,
    async next() {
      for (;;) {
        const e = buf.get(cursor)
        if (e) {
          buf.delete(cursor)
          cursor++
          return e
        }
        if (lost) throw lost
        if (closed) throw new LinkLost('CLOSED')
        await new Promise<void>(r => {
          wake = r
        })
      }
    },
    peek: () => buf.get(cursor) ?? null,
    at: () => cursor,
    async send(kind, body) {
      if (buf.has(cursor)) return false
      let fails = 0
      for (;;) {
        if (lost) throw lost
        if (closed) throw new LinkLost('CLOSED')
        try {
          const r = await roomAct({action: 'step', id, n: cursor, kind, body: body ?? null})
          if (r.code === 'OK') {
            if (cursor > top) top = cursor
            cursor++
            return true
          }
          if (r.code === 'CONFLICT' || r.code === 'TAKEN_OVER') return false
          fail(r.code)
          throw lost
        } catch (err) {
          if (err instanceof LinkLost) throw err
          // 没收到回音：可能已经写进去了，重发会得到 CONFLICT，调用方读回来认得出是自己这条
          if (++fails > 14) {
            fail('OFFLINE')
            throw lost
          }
          await sleep(Math.min(8000, 400 * 2 ** fails))
        }
      }
    },
    waitFor(seat) {
      waiting = seat
    },
    fresh: touched,
    async back() {
      touched()
      await roomAct({action: 'back', id}).catch(() => null)
    },
    onRoom(cb) {
      listeners.push(cb)
    },
    close(leave) {
      if (closed) return
      closed = true
      ctrl.abort()
      nudge()
      window.removeEventListener('pointerdown', touched, {capture: true})
      window.removeEventListener('keydown', touched, {capture: true})
      if (leave) void roomAct({action: 'leave', id}, true).catch(() => null)
    },
  }
}
