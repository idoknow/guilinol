// 富甲天下房间：开桌（公开 / 密码）、等人上桌、选角色、准备、房主开局；开局后各端照同一条有序事件记录锁步推进。
// 服务端只管座位、心跳和事件顺序，不跑规则：每一步怎么走由各端按同一颗种子算。见 docs/fujia-board.md「房间联机」。
import {createHash, randomInt} from 'node:crypto'
import {sanitizeAvatar} from '../lib/avatar.ts'
import {ROLE_IDS} from '../web/src/fujia/roles.ts'

/** 心跳断了多久算走了：等人时让座，开局后由 AI 托管 */
const STALE = 30_000
/** 对局卡在某个真人座上多久、他又多久没碰过屏幕，就由 AI 代打 */
const STALL = 75_000
const AFK = 60_000
/** 长轮询最多挂多久、多久看一次库 */
const HOLD = 20_000
const TICK = 600
const MAX_BODY = 2048
const MAX_EVENTS = 20_000
const MAX_MISS = 5
/** 开局后没动静多久收房；散局后留多久 */
const IDLE = 2 * 3600_000
const OVER = 10 * 60_000
const RESERVED = new Set(['start', 'ai', 'back'])

const pinHash = (id, pin) => createHash('sha256').update(`${id}:${pin}`).digest('hex')
const outfitOf = raw => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [k, v] of Object.entries(raw).slice(0, 16))
    if (/^[a-z_]{1,24}$/.test(k) && typeof v === 'string' && /^[\w-]{1,64}$/.test(v)) out[k] = v
  return out
}
const lookOf = raw => {
  const avatar = sanitizeAvatar(raw?.avatar)
  return avatar ? {avatar, outfit: outfitOf(raw?.outfit)} : null
}
const nameOf = user => [...String(user.nickname || `玩家${user.uid}`)].slice(0, 12).join('')

class Refusal extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

export function fujiaRoomsStore(pool, clock = Date.now, wait = ms => new Promise(r => setTimeout(r, ms))) {
  /** 在一把房间锁里干活：读出整行，改完写回 */
  async function locked(id, run) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(4302, hashtext($1))', [id])
      const row = (await client.query('SELECT * FROM fujia_rooms WHERE id=$1', [id])).rows[0] ?? null
      const out = await run(client, row)
      await client.query('COMMIT')
      return out
    } catch (error) {
      await client.query('ROLLBACK')
      if (error instanceof Refusal) return {code: error.code}
      throw error
    } finally {
      client.release()
    }
  }

  async function save(client, row, now) {
    const r = await client.query(
      'UPDATE fujia_rooms SET seats=$2, stage=$3, misses=$4, n=$5, updated_at=$6, host=$7, v=v+1 WHERE id=$1 RETURNING v',
      [row.id, JSON.stringify(row.seats), row.stage, JSON.stringify(row.misses), row.n, now, row.host],
    )
    row.v = r.rows[0].v
  }

  async function append(client, row, seat, kind, body, now) {
    if (row.n + 1 >= MAX_EVENTS) throw new Refusal('TOO_LONG')
    row.n += 1
    await client.query('INSERT INTO fujia_events(room_id,n,seat,kind,body,at) VALUES($1,$2,$3,$4,$5,$6)', [
      row.id,
      row.n,
      seat,
      kind,
      body === undefined ? null : JSON.stringify(body),
      now,
    ])
  }

  /** 心跳断了的座位：等人时让座（房主走了就换人当，没人了就收房），开局后由 AI 托管 */
  async function sweep(client, row, now) {
    let changed = false
    if (row.stage === 'waiting') {
      row.seats = row.seats.map(s => {
        if (s && s.seen < now - STALE) {
          changed = true
          return null
        }
        return s
      })
      if (!row.seats.some(Boolean)) {
        await client.query('DELETE FROM fujia_rooms WHERE id=$1', [row.id])
        return null
      }
      if (!row.seats.some(s => s?.user === row.host)) row.host = row.seats.find(Boolean).user
    } else if (row.stage === 'playing') {
      for (const [i, s] of row.seats.entries())
        if (s && !s.gone && s.seen < now - STALE) {
          s.gone = true
          await append(client, row, i, 'ai', undefined, now)
          changed = true
        }
      if (row.seats.every(s => !s || s.gone)) {
        row.stage = 'over'
        changed = true
      }
    }
    return changed
  }

  /** 先给来的人记心跳，再收拾断线的座位，有变动就写回；房间没人了返回 null */
  async function fresh(client, row, now, user) {
    const me = row.seats.find(s => s?.user === user)
    if (me) me.seen = now
    const changed = await sweep(client, row, now)
    if (changed === null) return null
    if (changed) await save(client, row, now)
    return row
  }

  function view(row, user) {
    const me = row.seats.findIndex(s => s?.user === user)
    return {
      id: row.id,
      stage: row.stage,
      locked: !!row.pin,
      host: row.seats.findIndex(s => s?.user === row.host),
      me,
      n: row.n,
      v: row.v,
      seed: row.stage === 'waiting' ? null : Number(row.seed),
      seats: row.seats.map(
        s => s && {uid: s.uid, name: s.name, look: s.look, role: s.role, ready: s.ready, gone: !!s.gone},
      ),
    }
  }

  /** 这个账号在别的桌上：等人的让座，开局的交给 AI */
  async function leaveOthers(user, keep) {
    const {rows} = await pool.query(
      "SELECT id FROM fujia_rooms WHERE stage<>'over' AND id<>$2 AND seats @> $1::jsonb",
      [JSON.stringify([{user}]), keep ?? ''],
    )
    for (const {id} of rows) await leave(user, id)
  }

  async function leave(user, id) {
    return locked(id, async (client, row) => {
      if (!row) return {code: 'OK'}
      const now = clock()
      const i = row.seats.findIndex(s => s?.user === user)
      if (i < 0) return {code: 'OK'}
      if (row.stage === 'waiting') {
        row.seats[i] = null
        if (!row.seats.some(Boolean)) {
          await client.query('DELETE FROM fujia_rooms WHERE id=$1', [id])
          return {code: 'OK'}
        }
        if (row.host === user) row.host = row.seats.find(Boolean).user
      } else if (row.stage === 'playing' && !row.seats[i].gone) {
        row.seats[i].gone = true
        await append(client, row, i, 'ai', undefined, now)
        if (row.seats.every(s => !s || s.gone)) row.stage = 'over'
      }
      await save(client, row, now)
      return {code: 'OK'}
    })
  }

  async function list(user) {
    const now = clock()
    await pool.query("DELETE FROM fujia_rooms WHERE updated_at<$1 OR (stage='over' AND updated_at<$2)", [
      now - IDLE,
      now - OVER,
    ])
    // 等人的桌，加上自己坐着、正在打的那一桌（刷新、掉线后能回去接着打）
    const {rows} = await pool.query(
      `SELECT id, stage, pin IS NOT NULL AS locked, seats, host FROM fujia_rooms
        WHERE (stage='waiting' AND EXISTS (SELECT 1 FROM jsonb_array_elements(seats) s WHERE (s->>'seen')::bigint>$1))
          OR (stage='playing' AND seats @> $2::jsonb)
        ORDER BY created_at DESC LIMIT 30`,
      [now - STALE, JSON.stringify([{user}])],
    )
    return {
      rooms: rows.map(r => ({
        id: r.id,
        locked: r.locked,
        host: r.seats.find(s => s?.user === r.host)?.name ?? '',
        players: r.seats.filter(Boolean).length,
        mine: r.seats.some(s => s?.user === user),
        playing: r.stage === 'playing',
      })),
    }
  }

  const seatOf = (user, look, now) => ({
    user: user.id,
    uid: Number(user.uid),
    name: nameOf(user),
    look,
    role: null,
    ready: false,
    seen: now,
    input: now,
    gone: false,
  })

  async function create(user, body) {
    const look = lookOf(body.look)
    const pin = body.pin == null || body.pin === '' ? null : String(body.pin)
    if (pin !== null && !/^\d{4}$/.test(pin)) return {code: 'BAD_PIN'}
    await leaveOthers(user.id, null)
    const now = clock()
    for (let attempt = 0; attempt < 8; attempt++) {
      const id = String(randomInt(100000, 1000000))
      const seats = [seatOf(user, look, now), null, null, null]
      const r = await pool.query(
        `INSERT INTO fujia_rooms(id,host,pin,seats,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5)
          ON CONFLICT(id) DO NOTHING RETURNING *`,
        [id, user.id, pin && pinHash(id, pin), JSON.stringify(seats), now],
      )
      if (r.rows[0]) return {code: 'OK', room: view(r.rows[0], user.id)}
    }
    return {code: 'BUSY'}
  }

  async function join(user, body) {
    const id = String(body.id ?? '')
    if (!/^\d{6}$/.test(id)) return {code: 'NO_ROOM'}
    await leaveOthers(user.id, id)
    return locked(id, async (client, row) => {
      const now = clock()
      if (!row || !(await fresh(client, row, now, user.id))) return {code: 'NO_ROOM'}
      const at = row.seats.findIndex(s => s?.user === user.id)
      if (at >= 0) return {code: 'OK', room: view(row, user.id)}
      if (row.stage !== 'waiting') return {code: 'STARTED'}
      if (row.pin) {
        const misses = Number(row.misses[user.id] ?? 0)
        if (misses >= MAX_MISS) return {code: 'LOCKED'}
        if (pinHash(id, String(body.pin ?? '')) !== row.pin) {
          row.misses[user.id] = misses + 1
          await client.query('UPDATE fujia_rooms SET misses=$2 WHERE id=$1', [id, JSON.stringify(row.misses)])
          return {code: misses + 1 >= MAX_MISS ? 'LOCKED' : 'WRONG_PIN'}
        }
      }
      const free = row.seats.indexOf(null)
      if (free < 0) return {code: 'FULL'}
      row.seats[free] = seatOf(user, lookOf(body.look), now)
      await save(client, row, now)
      return {code: 'OK', room: view(row, user.id)}
    })
  }

  /** 选角色、准备：只在等人时 */
  async function seat(user, body) {
    return locked(String(body.id ?? ''), async (client, row) => {
      const now = clock()
      if (!row) return {code: 'NO_ROOM'}
      const i = row.seats.findIndex(s => s?.user === user.id)
      if (i < 0) return {code: 'NOT_SEATED'}
      if (row.stage !== 'waiting') return {code: 'STARTED'}
      const me = row.seats[i]
      if (body.role !== undefined) {
        const role = body.role === null ? null : String(body.role)
        if (role !== null && !ROLE_IDS.includes(role)) return {code: 'BAD_ROLE'}
        if (role !== null && row.seats.some((s, j) => j !== i && s?.role === role)) return {code: 'ROLE_TAKEN'}
        me.role = role
        if (!role) me.ready = false
      }
      if (body.ready !== undefined) {
        if (body.ready && !me.role) return {code: 'NO_ROLE'}
        me.ready = !!body.ready
      }
      me.seen = now
      await save(client, row, now)
      return {code: 'OK', room: view(row, user.id)}
    })
  }

  /** 房主开局：至少两个真人、人人选好角色点了准备。种子在这里定，写成第 0 条事件 */
  async function start(user, body) {
    return locked(String(body.id ?? ''), async (client, row) => {
      const now = clock()
      if (!row) return {code: 'NO_ROOM'}
      if (row.host !== user.id) return {code: 'NOT_HOST'}
      if (row.stage !== 'waiting') return {code: 'STARTED'}
      if (!(await fresh(client, row, now, user.id))) return {code: 'NO_ROOM'}
      const people = row.seats.filter(Boolean)
      if (people.length < 2) return {code: 'ALONE'}
      if (people.some(s => !s.ready || !s.role)) return {code: 'NOT_READY'}
      row.stage = 'playing'
      row.seed = randomInt(1, 0x7fffffff)
      for (const s of people) s.seen = s.input = now
      await client.query('UPDATE fujia_rooms SET seed=$2 WHERE id=$1', [row.id, row.seed])
      await append(
        client,
        row,
        row.seats.findIndex(s => s?.user === user.id),
        'start',
        {seed: row.seed},
        now,
      )
      await save(client, row, now)
      return {code: 'OK', room: view(row, user.id)}
    })
  }

  /** 对局里的一步：n 必须正好接在最后一条后面，不然说明别人（或托管）先写了，回去读了再说 */
  async function step(user, body) {
    const kind = String(body.kind ?? '')
    if (!/^[a-z]{2,12}$/.test(kind) || RESERVED.has(kind)) return {code: 'BAD_KIND'}
    if (JSON.stringify(body.body ?? null).length > MAX_BODY) return {code: 'TOO_BIG'}
    return locked(String(body.id ?? ''), async (client, row) => {
      const now = clock()
      if (!row) return {code: 'NO_ROOM'}
      const i = row.seats.findIndex(s => s?.user === user.id)
      if (i < 0) return {code: 'NOT_SEATED'}
      if (row.stage !== 'playing') return {code: 'NOT_PLAYING'}
      if (row.seats[i].gone) return {code: 'TAKEN_OVER', n: row.n}
      if (body.n !== row.n + 1) return {code: 'CONFLICT', n: row.n}
      await append(client, row, i, kind, body.body ?? null, now)
      row.seats[i].seen = row.seats[i].input = now
      await save(client, row, now)
      return {code: 'OK', n: row.n}
    })
  }

  /** 被托管的人回来接手：插在记录末尾，各端读到这一条时把这座换回真人 */
  async function back(user, body) {
    return locked(String(body.id ?? ''), async (client, row) => {
      const now = clock()
      if (!row) return {code: 'NO_ROOM'}
      const i = row.seats.findIndex(s => s?.user === user.id)
      if (i < 0) return {code: 'NOT_SEATED'}
      if (row.stage !== 'playing') return {code: 'NOT_PLAYING'}
      if (!row.seats[i].gone) return {code: 'OK', n: row.n}
      row.seats[i].gone = false
      row.seats[i].seen = row.seats[i].input = now
      await append(client, row, i, 'back', undefined, now)
      await save(client, row, now)
      return {code: 'OK', n: row.n}
    })
  }

  async function over(user, body) {
    return locked(String(body.id ?? ''), async (client, row) => {
      if (!row?.seats.some(s => s?.user === user.id)) return {code: 'OK'}
      if (row.stage === 'playing') {
        row.stage = 'over'
        await save(client, row, clock())
      }
      return {code: 'OK'}
    })
  }

  async function act(user, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return {code: 'BAD_INPUT'}
    switch (body.action) {
      case 'create':
        return create(user, body)
      case 'join':
        return join(user, body)
      case 'leave':
        return leave(user.id, String(body.id ?? ''))
      case 'seat':
        return seat(user, body)
      case 'start':
        return start(user, body)
      case 'step':
        return step(user, body)
      case 'back':
        return back(user, body)
      case 'over':
        return over(user, body)
      default:
        return {code: 'BAD_INPUT'}
    }
  }

  /**
   * 长轮询：先记心跳、收拾断线的座位，再等到有新事件或房间变了（最多 HOLD）。
   * waitSeat：这一端正等着哪一座拿主意；idle：这一端多少秒没碰屏幕。卡太久又没人碰屏幕，就由 AI 代打。
   */
  async function poll(user, id, after, v, waitSeat, idle) {
    const first = await locked(id, async (client, row) => {
      const now = clock()
      if (!row || !(await fresh(client, row, now, user))) return {code: 'NO_ROOM'}
      const i = row.seats.findIndex(s => s?.user === user)
      if (i < 0) return {code: 'NOT_SEATED'}
      const me = row.seats[i]
      if (Number.isFinite(idle)) me.input = Math.max(me.input ?? 0, now - Math.max(0, idle) * 1000)
      const stuck = row.seats[waitSeat]
      if (
        row.stage === 'playing' &&
        waitSeat !== i &&
        stuck &&
        !stuck.gone &&
        now - Number(row.updated_at) > STALL &&
        now - (stuck.input ?? 0) > AFK
      ) {
        stuck.gone = true
        await append(client, row, waitSeat, 'ai', {afk: true}, now)
        await save(client, row, now)
      } else await client.query('UPDATE fujia_rooms SET seats=$2 WHERE id=$1', [id, JSON.stringify(row.seats)])
      return {code: 'OK'}
    })
    if (first.code !== 'OK') return first
    const until = clock() + HOLD
    for (;;) {
      const r = (await pool.query('SELECT n, v FROM fujia_rooms WHERE id=$1', [id])).rows[0]
      if (!r) return {code: 'NO_ROOM'}
      if (r.n > after || r.v !== v || clock() >= until) break
      await wait(TICK)
    }
    const row = (await pool.query('SELECT * FROM fujia_rooms WHERE id=$1', [id])).rows[0]
    if (!row) return {code: 'NO_ROOM'}
    const {rows} = await pool.query(
      'SELECT n, seat, kind, body FROM fujia_events WHERE room_id=$1 AND n>$2 ORDER BY n LIMIT 400',
      [id, after],
    )
    return {code: 'OK', room: view(row, user), events: rows}
  }

  return {list, act, poll}
}
