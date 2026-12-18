/** 富甲天下房间接口：/api/fujia/rooms。服务端见 server/fujia-rooms.mjs，协议见 docs/fujia-board.md「房间联机」。 */
import type {SeatLook} from '../contract'
import type {RoleId} from '../roles'

export interface RoomSeat {
  uid: number
  name: string
  look: SeatLook | null
  role: RoleId | null
  ready: boolean
  /** 断线或离桌，由 AI 托管 */
  gone: boolean
}
export interface Room {
  id: string
  stage: 'waiting' | 'playing' | 'over'
  locked: boolean
  /** 房主坐哪一座 */
  host: number
  /** 我坐哪一座，-1 是不在桌上 */
  me: number
  /** 最后一条事件的序号 */
  n: number
  /** 房间版本：每变一次加一 */
  v: number
  seed: number | null
  seats: (RoomSeat | null)[]
}
export interface RoomEvent {
  n: number
  seat: number
  kind: string
  body: unknown
}
export interface RoomListing {
  id: string
  locked: boolean
  host: string
  players: number
  mine: boolean
  /** 已经开打（只会是自己坐着的那一桌） */
  playing: boolean
}
export interface Reply {
  code: string
  room?: Room
  n?: number
  events?: RoomEvent[]
}

const BASE = '/api/fujia/rooms'

/** 房间列表；没登录或接口不可用给 null */
export async function listRooms(): Promise<RoomListing[] | null> {
  try {
    const r = await fetch(BASE, {credentials: 'same-origin', cache: 'no-store'})
    if (!r.ok) return null
    return ((await r.json()) as {rooms: RoomListing[]}).rooms
  } catch {
    return null
  }
}

/** 开桌、进桌、选角色、开局、对局里的一步……网络断了抛错，业务拒绝看 code */
export async function roomAct(body: Record<string, unknown>, keepalive = false): Promise<Reply> {
  const r = await fetch(BASE, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    keepalive,
  })
  if (!r.ok) throw new Error(`fujia rooms ${r.status}`)
  return (await r.json()) as Reply
}

/** 长轮询：有新事件或房间变了就回来，最多挂 20 s */
export async function pollRoom(
  id: string,
  q: {after: number; v: number; wait?: number; idle?: number},
  signal?: AbortSignal,
): Promise<Reply> {
  const p = new URLSearchParams({after: String(q.after), v: String(q.v)})
  if (q.wait !== undefined && q.wait >= 0) p.set('wait', String(q.wait))
  if (q.idle !== undefined) p.set('idle', String(Math.round(q.idle)))
  const r = await fetch(`${BASE}/${id}?${p}`, {credentials: 'same-origin', cache: 'no-store', signal})
  if (!r.ok) throw new Error(`fujia rooms ${r.status}`)
  return (await r.json()) as Reply
}
