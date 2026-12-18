// 富甲天下房间端到端：真实 Postgres + 真实 API 处理函数。npm run test:fujia-rooms（需要 docker）
// 覆盖：开桌 / 列表 / 进桌、密码房输错锁定、选角色与准备、房主开局写种子、事件按序号追加（抢写冲突）、
// 长轮询等到新事件、断线由 AI 托管与接回、卡在不碰屏幕的人身上由 AI 代打、房主离开换人、人走光收房、进别的桌自动离桌。
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import pg from 'pg'
import {onRequest} from '../functions/api/[[path]].ts'
import {defaultAvatar} from '../lib/avatar.ts'
import {hash} from '../lib/auth.ts'
import {database} from '../server/postgres.mjs'
import {fujiaRoomsStore} from '../server/fujia-rooms.mjs'

pg.types.setTypeParser(20, Number)
const ORIGIN = 'http://glol.test'

async function withDatabase(run) {
  const password = randomBytes(18).toString('hex')
  const container = execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '-d',
      '--label',
      'project=idoknow/guilinol',
      '-p',
      '127.0.0.1::5432',
      '-e',
      `POSTGRES_PASSWORD=${password}`,
      'postgres:16-alpine',
    ],
    {encoding: 'utf8'},
  ).trim()
  let pool
  try {
    const addr = execFileSync('docker', ['port', container, '5432/tcp'], {encoding: 'utf8'}).trim().split('\n')[0]
    const logs = () =>
      execFileSync('docker', ['logs', container], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
    for (let i = 0; i < 600 && !logs().includes('init process complete'); i++)
      await new Promise(r => setTimeout(r, 300))
    pool = new pg.Pool({connectionString: `postgres://postgres:${password}@${addr}/postgres`})
    pool.on('error', () => {})
    for (let attempt = 0; ; attempt++) {
      try {
        await pool.query('SELECT 1')
        break
      } catch (e) {
        if (attempt > 200) throw e
        await new Promise(r => setTimeout(r, 200))
      }
    }
    await pool.query(`CREATE TABLE users(id text PRIMARY KEY, uid integer, email text NOT NULL DEFAULT '', nickname text NOT NULL DEFAULT '',
      verified integer NOT NULL DEFAULT 1, role text NOT NULL DEFAULT 'user', notify_email integer NOT NULL DEFAULT 0,
      email_placeholder integer NOT NULL DEFAULT 0, banned_at bigint NOT NULL DEFAULT 0, ban_reason text);
      CREATE TABLE sessions(digest text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), expires bigint NOT NULL);`)
    const sql = await readFile('deploy/postgres/043-fujia-rooms.sql', 'utf8')
    await pool.query(sql)
    await pool.query(sql) // 可重复执行
    return await run(pool)
  } finally {
    await pool?.end()
    execFileSync('docker', ['stop', '-t', '1', container])
  }
}

test('fujia rooms: lobby, lockstep log, takeover', async () =>
  withDatabase(async pool => {
    let now = 1_800_000_000_000
    // 假时钟：长轮询每等一拍就把钟往前拨
    const store = fujiaRoomsStore(
      pool,
      () => now,
      async ms => {
        now += ms
      },
    )
    const env = {DB: database(pool), fujiaRooms: store}
    const cookies = {}
    const users = ['A', 'B', 'C', 'D', 'E']
    for (const [i, id] of users.entries()) {
      await pool.query('INSERT INTO users(id,uid,nickname) VALUES($1,$2,$3)', [id, 200001 + i, `玩家${id}`])
      const token = randomBytes(32).toString('hex')
      cookies[id] = token
      await pool.query('INSERT INTO sessions VALUES($1,$2,$3)', [await hash(token), id, 4_000_000_000])
    }
    const call = async (user, method, path, body) => {
      const res = await onRequest({
        env,
        request: new Request(`${ORIGIN}/api/${path}`, {
          method,
          headers: {Origin: ORIGIN, Cookie: `glol_session=${cookies[user]}`, 'Content-Type': 'application/json'},
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      })
      return {status: res.status, body: await res.json()}
    }
    const act = async (user, body) => (await call(user, 'POST', 'fujia/rooms', body)).body
    const poll = async (user, id, after, v, extra = '') =>
      (await call(user, 'GET', `fujia/rooms/${id}?after=${after}&v=${v}${extra}`)).body
    const look = {avatar: defaultAvatar(1), outfit: {top: 'top_linen_shirt', bad: '<x>'}}

    // 没登录不给进
    const anon = await onRequest({env, request: new Request(`${ORIGIN}/api/fujia/rooms`)})
    assert.equal(anon.status, 401)
    // 跨站 POST 拦掉
    const cross = await onRequest({
      env,
      request: new Request(`${ORIGIN}/api/fujia/rooms`, {
        method: 'POST',
        headers: {Origin: 'http://evil.test', Cookie: `glol_session=${cookies.A}`},
        body: '{}',
      }),
    })
    assert.equal(cross.status, 403)

    // ── 公开房：开桌、列表、进桌 ──
    const made = await act('A', {action: 'create', look})
    assert.equal(made.code, 'OK')
    const id = made.room.id
    assert.match(id, /^\d{6}$/)
    assert.equal(made.room.me, 0)
    assert.equal(made.room.host, 0)
    assert.deepEqual(made.room.seats[0].look.outfit, {top: 'top_linen_shirt'})
    assert.equal(made.room.seats[0].name, '玩家A')
    assert.equal('user' in made.room.seats[0], false, '不把账号 id 发给别人')
    const listed = (await call('B', 'GET', 'fujia/rooms')).body
    assert.deepEqual(listed.rooms, [{id, locked: false, host: '玩家A', players: 1, mine: false, playing: false}])
    const joined = await act('B', {action: 'join', id, look})
    assert.equal(joined.code, 'OK')
    assert.equal(joined.room.me, 1)
    assert.equal((await act('B', {action: 'join', id})).room.me, 1, '重复进桌还是原来的座')

    // ── 选角色、准备、开局 ──
    assert.equal((await act('B', {action: 'seat', id, ready: true})).code, 'NO_ROLE')
    assert.equal((await act('A', {action: 'seat', id, role: 'raft'})).code, 'OK')
    assert.equal((await act('B', {action: 'seat', id, role: 'raft'})).code, 'ROLE_TAKEN')
    assert.equal((await act('B', {action: 'seat', id, role: 'nope'})).code, 'BAD_ROLE')
    assert.equal((await act('B', {action: 'seat', id, role: 'singer', ready: true})).code, 'OK')
    assert.equal((await act('B', {action: 'start', id})).code, 'NOT_HOST')
    assert.equal((await act('A', {action: 'start', id})).code, 'NOT_READY')
    // 房间变了，挂着的长轮询立刻回来
    const before = await poll('A', id, -1, 0)
    assert.equal(before.room.stage, 'waiting')
    const vA = before.room.v
    await act('A', {action: 'seat', id, ready: true})
    const woke = await poll('A', id, -1, vA)
    assert.notEqual(woke.room.v, vA)
    assert.equal(woke.room.seats[0].ready, true)
    const started = await act('A', {action: 'start', id})
    assert.equal(started.code, 'OK')
    assert.equal(started.room.stage, 'playing')
    assert.ok(started.room.seed > 0)
    assert.equal((await act('C', {action: 'join', id, look})).code, 'STARTED')
    // 开打以后：桌上的人列表里还看得到（刷新后能回去），外人看不到；回桌拿到的是对局中的房间
    assert.deepEqual(
      (await call('B', 'GET', 'fujia/rooms')).body.rooms.map(r => [r.id, r.mine, r.playing]),
      [[id, true, true]],
    )
    assert.equal(
      (await call('C', 'GET', 'fujia/rooms')).body.rooms.some(r => r.id === id),
      false,
    )
    assert.equal((await act('B', {action: 'join', id})).room.stage, 'playing')

    // ── 事件按序号追加 ──
    const p0 = await poll('B', id, -1, 0)
    assert.deepEqual(p0.events, [{n: 0, seat: 0, kind: 'start', body: {seed: started.room.seed}}])
    assert.equal((await act('A', {action: 'step', id, n: 1, kind: 'menu', body: 'roll'})).code, 'OK')
    const clash = await act('B', {action: 'step', id, n: 1, kind: 'menu', body: 'trade'})
    assert.deepEqual(clash, {code: 'CONFLICT', n: 1})
    assert.equal((await act('B', {action: 'step', id, n: 2, kind: 'start'})).code, 'BAD_KIND')
    assert.equal((await act('B', {action: 'step', id, n: 2, kind: 'menu', body: 'x'.repeat(3000)})).code, 'TOO_BIG')
    assert.equal((await act('C', {action: 'step', id, n: 2, kind: 'menu', body: 1})).code, 'NOT_SEATED')
    // 长轮询：没有新事件就挂到 HOLD 才回来（假时钟走过 20 s）
    const cur = await poll('B', id, 1, -1)
    const t0 = now
    const idle = await poll('B', id, 1, cur.room.v)
    assert.equal(idle.events.length, 0)
    assert.ok(now - t0 >= 20_000)

    // ── 断线托管、接回 ──
    now += 31_000
    const swept = await poll('A', id, 1, 0)
    assert.deepEqual(
      swept.events.map(e => [e.n, e.seat, e.kind]),
      [[2, 1, 'ai']],
    )
    assert.equal(swept.room.seats[1].gone, true)
    assert.equal((await act('B', {action: 'step', id, n: 3, kind: 'menu', body: 'roll'})).code, 'TAKEN_OVER')
    assert.deepEqual(await act('B', {action: 'back', id}), {code: 'OK', n: 3})
    const back = await poll('A', id, 2, 0)
    assert.deepEqual(
      back.events.map(e => [e.n, e.seat, e.kind]),
      [[3, 1, 'back']],
    )
    assert.equal(back.room.seats[1].gone, false)

    // ── 卡在 B 身上、B 一直没碰屏幕：A 等着 B，过了 75 s 且 B 60 s 没碰屏幕才由 AI 代打（两端照常每 ≤25 s 轮询一次） ──
    await poll('B', id, 3, 0, '&idle=0')
    const tick = async (dt, idleB) => {
      now += dt
      const a = await poll('A', id, 3, 0, '&wait=1')
      if (idleB !== undefined) await poll('B', id, 3, 0, `&idle=${idleB}`)
      return a.events.filter(e => e.kind === 'ai')
    }
    assert.deepEqual(await tick(25_000, 0), [])
    assert.deepEqual(await tick(25_000, 25), [])
    assert.deepEqual(await tick(25_000, 50), [])
    assert.deepEqual(await tick(10_000, 60), [], '卡了 85 s，但 B 60 s 前还碰过屏幕')
    const afk = await tick(5_000)
    assert.deepEqual(
      afk.map(e => [e.seat, e.kind, e.body]),
      [[1, 'ai', {afk: true}]],
    )
    assert.equal((await poll('B', id, 4, 0, '&wait=1')).room.seats[1].gone, true)
    await act('B', {action: 'back', id})

    // ── 进别的桌：原来这桌交给 AI ──
    const other = await act('B', {action: 'create', look, pin: '0427'})
    assert.equal(other.code, 'OK')
    const left = await poll('A', id, 5, 0)
    assert.deepEqual(
      left.events.map(e => [e.seat, e.kind]),
      [[1, 'ai']],
    )

    // ── 密码房：输错 5 次锁定 ──
    const pid = other.room.id
    assert.deepEqual(
      (await call('C', 'GET', 'fujia/rooms')).body.rooms.find(r => r.id === pid),
      {id: pid, locked: true, host: '玩家B', players: 1, mine: false, playing: false},
    )
    assert.equal((await act('B', {action: 'create', pin: '12a4'})).code, 'BAD_PIN')
    for (let i = 0; i < 4; i++) assert.equal((await act('C', {action: 'join', id: pid, pin: '1111'})).code, 'WRONG_PIN')
    assert.equal((await act('C', {action: 'join', id: pid, pin: '1111'})).code, 'LOCKED')
    assert.equal((await act('C', {action: 'join', id: pid, pin: '0427'})).code, 'LOCKED')
    assert.equal((await act('D', {action: 'join', id: pid, pin: '0427'})).code, 'OK')
    assert.equal((await act('E', {action: 'join', id: '999999'})).code, 'NO_ROOM')

    // ── 房主走了换人当；人走光收房；断线的让座 ──
    await act('B', {action: 'leave', id: pid})
    const after = await poll('D', pid, -1, 0)
    assert.equal(after.room.host, after.room.me)
    await act('E', {action: 'join', id: pid, pin: '0427'})
    now += 31_000
    const dropped = await poll('E', pid, -1, 0)
    assert.equal(dropped.room.seats.filter(Boolean).length, 1, 'D 心跳断了让座')
    assert.equal(dropped.room.host, dropped.room.me)
    await act('E', {action: 'leave', id: pid})
    assert.equal((await poll('E', pid, -1, 0)).code, 'NO_ROOM')

    // ── 散局 ──
    assert.equal((await act('A', {action: 'over', id})).code, 'OK')
    assert.equal((await poll('A', id, 99, 0)).room.stage, 'over')
  }))
