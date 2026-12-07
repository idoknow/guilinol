// IDOK-1150 后端一致性：真实 Postgres。npm run test:backend-consistency（需要 docker）
// 覆盖：合并账号时钱包/迷雾/落点/钓鱼/卡片已读一起搬（一个事务）、钓鱼榜不显示封禁账号、
// 会话续期等单行写不抢全局锁、上传途中退出卡在 shot_state=2 的反馈草稿可恢复、遥测限流满槽不全员 429。
// BENCH=1 时额外压一次「登录 + 续期 + 经济」并发写，打印改动前后的 p95。
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile, readdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {randomBytes, randomUUID} from 'node:crypto'
import pg from 'pg'
import {database} from '../server/postgres.mjs'
import {fishingStore} from '../server/fishing.mjs'
import {economyStore} from '../server/economy.mjs'
import {createRateLimiter} from '../server/telemetry.mjs'
import {adminMergeUsers} from '../lib/admin.ts'
import {onRequest} from '../functions/api/[[path]].ts'
import {hash} from '../lib/auth.ts'
import {waters, species} from '../web/src/fishing/config.ts'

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
    for (
      let wait = 0;
      wait < 600 &&
      !execFileSync('docker', ['logs', container], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).includes(
        'init process complete',
      );
      wait++
    )
      await new Promise(r => setTimeout(r, 300))
    pool = new pg.Pool({connectionString: `postgres://postgres:${password}@${addr}/postgres`, max: 20})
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
    // 公开仓库里的迁移按编号全部跑一遍（私有迁移不在这里，跳过依赖它们的失败）
    const files = (await readdir('deploy/postgres')).filter(f => /^\d{3}-.*\.sql$/.test(f)).sort()
    for (const f of files) {
      const started = Date.now()
      try {
        await pool.query(await readFile(`deploy/postgres/${f}`, 'utf8'))
      } catch (error) {
        if (f === '001-schema.sql') throw error
      }
      if (Date.now() - started > 2000) console.log(`# migration ${f} took ${Date.now() - started} ms`)
    }
    console.log('# schema ready')
    return await run(pool)
  } finally {
    await pool?.end()
    execFileSync('docker', ['stop', '-t', '1', container])
  }
}

const user = (pool, id, _uid, extra = {}) =>
  pool.query('INSERT INTO users(id,email,nickname,salt,digest,verified,banned_at) VALUES($1,$2,$1,$3,$3,1,$4)', [
    id,
    `${id.toLowerCase()}@example.test`,
    'x',
    extra.banned ? 1 : 0,
  ])
const save = money =>
  JSON.stringify({
    schemaVersion: 2,
    money,
    owned: [],
    spotsFound: [],
    missionsDone: [],
    updatedAt: 1,
    wardrobe: {ownedItemIds: [], ownedPresetIds: []},
  })

test('backend consistency', async () =>
  withDatabase(async pool => {
    const db = database(pool)
    await test('合并账号：钱包相加、子表数据保留，一个事务', async () => {
      for (const [id, uid] of [
        ['TARGET-01', 200001],
        ['SOURCE-01', 200002],
        ['ADMIN-001', 200003],
      ])
        await user(pool, id, uid)
      await pool.query(
        "INSERT INTO player_wallets(user_id,balance,updated_at) VALUES('TARGET-01',500,0),('SOURCE-01',300,0)",
      )
      await pool.query(`INSERT INTO player_ledger_txns(tx_id,user_id,idempotency_key,kind,delta,balance_after,ref_id,created_at,source,server_at)
      VALUES('opening:TARGET-01','TARGET-01','opening','opening',500,500,'opening:cloud_save',0,'opening',0),('opening:SOURCE-01','SOURCE-01','opening','opening',300,300,'opening:cloud_save',0,'opening',0)`)
      await pool.query(
        "INSERT INTO walk_fog(user_id,cells,count,updated_at,version) VALUES('TARGET-01','1,2,3',3,0,2),('SOURCE-01','3,4',2,0,2)",
      )
      await pool.query(`INSERT INTO walk_spot(user_id,mode,payload,saved_at,updated_at) VALUES
      ('TARGET-01','walk','{"t":1}',100,0),('SOURCE-01','walk','{"s":1}',200,0),('TARGET-01','tour','{"t":2}',300,0),('SOURCE-01','tour','{"s":2}',50,0),('SOURCE-01','drive','{"s":3}',10,0)`)
      const zone = waters[0],
        fish = species.find(s => zone.fish.includes(s.id))
      const shared = randomUUID()
      for (const [id, catchId] of [
        ['TARGET-01', shared],
        ['SOURCE-01', shared],
        ['SOURCE-01', randomUUID()],
        ['SOURCE-01', randomUUID()],
      ])
        await pool.query(
          'INSERT INTO fishing_catches(user_id,client_catch_id,zone_id,species_id,grade,weight,method) VALUES($1,$2,$3,$4,$5,1,$6)',
          [id, catchId, zone.id, fish.id, fish.grade, zone.methods[0]],
        )
      const cards = [randomUUID(), randomUUID()]
      for (const [i, card] of cards.entries())
        await pool.query(
          "INSERT INTO update_cards(id,slug,kind,title,summary,how_to,images,release_sha) VALUES($1,$2,'gameplay','t','s','h','[\"a\"]','x')",
          [card, `c${i}`],
        )
      await pool.query(
        "INSERT INTO update_card_views(user_id,card_id,action) VALUES('TARGET-01',$1,'viewed'),('SOURCE-01',$1,'skipped'),('SOURCE-01',$2,'viewed')",
        cards,
      )

      const res = await adminMergeUsers(db, 'ADMIN-001', 'TARGET-01', {from: 'SOURCE-01'})
      assert.equal(res.status, 200, await res.clone().text())
      const one = async (sql, args) => (await pool.query(sql, args)).rows
      assert.deepEqual(await one('SELECT user_id,balance FROM player_wallets ORDER BY user_id'), [
        {user_id: 'TARGET-01', balance: 800},
      ])
      const merge = await one(
        "SELECT kind,delta,balance_after,actor_id FROM player_ledger_txns WHERE idempotency_key='merge:SOURCE-01'",
      )
      assert.deepEqual(merge, [{kind: 'adjust', delta: 300, balance_after: 800, actor_id: 'ADMIN-001'}])
      assert.equal((await one("SELECT count(*)::int n FROM player_ledger_txns WHERE user_id='TARGET-01'"))[0].n, 3)
      assert.deepEqual(await one('SELECT user_id,cells,count FROM walk_fog'), [
        {user_id: 'TARGET-01', cells: '1,2,3,4', count: 4},
      ])
      assert.deepEqual(await one('SELECT mode,payload FROM walk_spot ORDER BY mode'), [
        {mode: 'drive', payload: '{"s":3}'},
        {mode: 'tour', payload: '{"t":2}'},
        {mode: 'walk', payload: '{"s":1}'},
      ])
      assert.deepEqual(
        (await one('SELECT DISTINCT user_id FROM walk_spot')).map(r => r.user_id),
        ['TARGET-01'],
      )
      assert.deepEqual(await one('SELECT user_id,count(*)::int n FROM fishing_catches GROUP BY user_id'), [
        {user_id: 'TARGET-01', n: 3},
      ])
      assert.deepEqual(
        await one('SELECT user_id,card_id,action FROM update_card_views ORDER BY card_id::text COLLATE "C"'),
        [cards[0], cards[1]].sort().map(card_id => ({user_id: 'TARGET-01', card_id, action: 'viewed'})),
      )
      assert.equal((await one("SELECT count(*)::int n FROM users WHERE id='SOURCE-01'"))[0].n, 0)
      const audit = (await one("SELECT detail FROM admin_audit WHERE action='merge_users'"))[0].detail
      assert.equal(audit.source_balance, 300)
    })

    await test('合并账号：target 没钱包时按自己的云存档补期初，再加上 from 的余额；任一步失败整体回滚', async () => {
      for (const [id, uid] of [
        ['TARGET-02', 200011],
        ['SOURCE-02', 200012],
      ])
        await user(pool, id, uid)
      await pool.query(
        "INSERT INTO player_saves(user_id,payload_json,client_updated_at,updated_at) VALUES('TARGET-02',$1,0,0)",
        [save(1000)],
      )
      await pool.query("INSERT INTO player_wallets(user_id,balance,updated_at) VALUES('SOURCE-02',99999000,0)")
      assert.equal((await adminMergeUsers(db, 'ADMIN-001', 'TARGET-02', {from: 'SOURCE-02'})).status, 200)
      assert.equal(
        (await pool.query("SELECT balance FROM player_wallets WHERE user_id='TARGET-02'")).rows[0].balance,
        99_999_999,
      )
      const rows = (
        await pool.query(
          "SELECT kind,delta,balance_after FROM player_ledger_txns WHERE user_id='TARGET-02' ORDER BY seq",
        )
      ).rows
      assert.deepEqual(rows, [
        {kind: 'opening', delta: 1000, balance_after: 1000},
        {kind: 'adjust', delta: 99_998_999, balance_after: 99_999_999},
      ])

      // 回滚：批次中途失败（这里用触发器模拟删除用户失败），钱包和迷雾都不动
      for (const [id, uid] of [
        ['TARGET-03', 200021],
        ['SOURCE-03', 200022],
      ])
        await user(pool, id, uid)
      await pool.query(
        "INSERT INTO player_wallets(user_id,balance,updated_at) VALUES('TARGET-03',10,0),('SOURCE-03',20,0)",
      )
      await pool.query("INSERT INTO walk_fog(user_id,cells,count,updated_at,version) VALUES('SOURCE-03','9',1,0,2)")
      await pool.query(`CREATE FUNCTION fail_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id='SOURCE-03' THEN RAISE EXCEPTION 'boom'; END IF; RETURN OLD; END $$;
      CREATE TRIGGER fail_delete BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION fail_delete()`)
      await assert.rejects(adminMergeUsers(db, 'ADMIN-001', 'TARGET-03', {from: 'SOURCE-03'}), /boom/)
      await pool.query('DROP TRIGGER fail_delete ON users')
      assert.deepEqual(
        (await pool.query("SELECT user_id,balance FROM player_wallets WHERE user_id LIKE '%-03' ORDER BY user_id"))
          .rows,
        [
          {user_id: 'SOURCE-03', balance: 20},
          {user_id: 'TARGET-03', balance: 10},
        ],
      )
      assert.deepEqual((await pool.query("SELECT user_id FROM walk_fog WHERE user_id LIKE '%-03'")).rows, [
        {user_id: 'SOURCE-03'},
      ])
      // 连接没有坏在池子里：之后的写照常
      assert.equal(
        (await db.prepare("UPDATE users SET nickname='ok' WHERE id=?").bind('TARGET-03').run()).meta.changes,
        1,
      )
    })

    await test('钓鱼榜不显示封禁账号，名次在过滤后排', async () => {
      await user(pool, 'FISH-OK-1', 200031)
      await user(pool, 'FISH-BAN-1', 200032, {banned: true})
      const zone = waters[0],
        fish = species.find(s => zone.fish.includes(s.id))
      for (const [id, n] of [
        ['FISH-BAN-1', 5],
        ['FISH-OK-1', 1],
      ])
        for (let i = 0; i < n; i++)
          await pool.query(
            'INSERT INTO fishing_catches(user_id,client_catch_id,zone_id,species_id,grade,weight,method) VALUES($1,$2,$3,$4,$5,1,$6)',
            [id, randomUUID(), zone.id, fish.id, fish.grade, zone.methods[0]],
          )
      const boards = await fishingStore(pool).boards(zone.id)
      const names = boards.global.topCount.map(r => r.nickname)
      assert.ok(names.includes('FISH-OK-1'))
      assert.ok(!names.includes('FISH-BAN-1'))
      assert.ok(!boards.zone.topCount.some(r => r.nickname === 'FISH-BAN-1'))
    })

    await test('会话续期不等全局锁；跨表写仍然串行', async () => {
      await user(pool, 'LOCK-USER', 200041)
      await pool.query("INSERT INTO sessions VALUES('lock-digest','LOCK-USER',2000000000)")
      const holder = await pool.connect()
      await holder.query('BEGIN')
      await holder.query('SELECT pg_advisory_xact_lock(907071)')
      try {
        const renewed = await Promise.race([
          db
            .prepare('UPDATE sessions SET expires=? WHERE digest=? AND expires>?')
            .bind(2000000001, 'lock-digest', 0)
            .run()
            .then(r => r.meta.changes),
          new Promise(resolve => setTimeout(() => resolve('blocked'), 1500)),
        ])
        assert.equal(renewed, 1)
        let done = false
        const blocked = db
          .prepare("UPDATE users SET nickname='x' WHERE id=? AND EXISTS(SELECT 1 FROM sessions WHERE user_id=?)")
          .bind('LOCK-USER', 'LOCK-USER')
          .run()
          .then(() => {
            done = true
          })
        await new Promise(r => setTimeout(r, 500))
        assert.equal(done, false)
        await holder.query('COMMIT')
        await blocked
        assert.equal(done, true)
      } finally {
        holder.release()
      }
    })

    await test('反馈草稿卡在 shot_state=2：5 分钟内无上传记录即可删除或重传', async () => {
      await user(pool, 'FEED-USER', 200051)
      const token = randomBytes(32).toString('hex')
      await pool.query('INSERT INTO sessions VALUES($1,$2,$3)', [await hash(token), 'FEED-USER', 2000000000])
      const stored = new Map()
      const env = {
        DB: db,
        FEEDBACK: {
          async put(key, body) {
            stored.set(key, body)
          },
          async get(key) {
            return stored.has(key) ? {body: stored.get(key)} : null
          },
          async delete() {},
        },
      }
      const call = (method, path, body, headers = {}) =>
        onRequest({
          env,
          request: new Request(`${ORIGIN}/api/${path}`, {
            method,
            headers: {Origin: ORIGIN, Cookie: `glol_session=${token}`, ...headers},
            body,
          }),
        })
      for (const id of ['draft-recent', 'draft-stale', 'draft-reupload'])
        await pool.query(
          "INSERT INTO feedback(id,user_id,kind,title,body,lat,lon,status,shot_state) VALUES($1,'FEED-USER','bug','t','b',0,0,'draft',2)",
          [id],
        )
      // 正在上传（刚记了一笔上传用量）：不能删
      await pool.query("INSERT INTO feedback_upload_usage VALUES('FEED-USER',unixepoch(),10)")
      assert.equal((await call('DELETE', 'feedback/draft-recent')).status, 409)
      // 上传记录已超过 5 分钟：锁失效，可以删、可以重传
      await pool.query('UPDATE feedback_upload_usage SET uploaded_at=uploaded_at-600')
      assert.equal((await call('DELETE', 'feedback/draft-stale')).status, 200)
      const jpeg = new Uint8Array([255, 216, 255, 0, 1])
      const put = await call('PUT', 'feedback/draft-reupload/view-shot', jpeg, {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(jpeg.length),
      })
      assert.equal(put.status, 200, await put.text())
      assert.equal(
        (await pool.query("SELECT shot_state FROM feedback WHERE id='draft-reupload'")).rows[0].shot_state,
        1,
      )
    })

    if (process.env.BENCH === '1')
      await test('并发写 p95（登录 + 续期 + 经济）', async () => {
        const users = Array.from({length: 40}, (_, i) => `BENCH-${String(i).padStart(4, '0')}`)
        for (const [i, id] of users.entries()) {
          await user(pool, id, 300000 + i)
          await pool.query('INSERT INTO sessions VALUES($1,$2,2000000000)', [`d-${id}`, id])
        }
        const economy = economyStore(pool)
        const legacyRenew = async digest => {
          // 改动前：单条续期也 BEGIN + 全局锁
          const client = await pool.connect()
          try {
            await client.query('BEGIN')
            await client.query('SELECT pg_advisory_xact_lock(907071)')
            await client.query('UPDATE sessions SET expires=$1 WHERE digest=$2 AND expires>$3', [2000000001, digest, 0])
            await client.query('COMMIT')
          } finally {
            client.release()
          }
        }
        const run = async legacy => {
          const ops = [],
            times = []
          for (let i = 0; i < 1200; i++) {
            const id = users[i % users.length]
            const kind = i % 4
            ops.push(async () => {
              const start = performance.now()
              if (kind === 0 || kind === 1)
                await (legacy
                  ? legacyRenew(`d-${id}`)
                  : db
                      .prepare('UPDATE sessions SET expires=? WHERE digest=? AND expires>?')
                      .bind(2000000001, `d-${id}`, 0)
                      .run())
              else if (kind === 2)
                await db
                  .prepare(
                    'INSERT INTO sessions(digest,user_id,expires) SELECT ?,id,? FROM users WHERE id=? AND banned_at=0',
                  )
                  .bind(randomUUID(), 2000000000, id)
                  .run()
              else await economy.adjust('ADMIN-001', id, 1, 'bench')
              times.push(performance.now() - start)
            })
          }
          const queue = [...ops]
          await Promise.all(
            Array.from({length: 16}, async () => {
              while (queue.length) await queue.shift()()
            }),
          )
          times.sort((a, b) => a - b)
          return {p50: times[Math.floor(times.length * 0.5)], p95: times[Math.floor(times.length * 0.95)]}
        }
        await run(false) // 预热
        const before = await run(true),
          after = await run(false)
        console.log(
          `p95 before=${before.p95.toFixed(1)}ms after=${after.p95.toFixed(1)}ms; p50 before=${before.p50.toFixed(1)}ms after=${after.p50.toFixed(1)}ms`,
        )
      })
  }))

test('遥测限流：表满时淘汰最旧的 IP，新 IP 仍能通过', () => {
  let now = 0
  const allow = createRateLimiter({max: 3, slots: 4, windowMs: 60000, clock: () => now})
  now = 1
  for (let i = 0; i < 4; i++) assert.equal(allow(`10.0.0.${i}`), true)
  assert.equal(allow('10.0.1.1'), true) // 改动前：满槽后所有新 IP 都 429
  assert.equal(allow('10.0.1.2'), true)
  for (let i = 0; i < 2; i++) assert.equal(allow('10.0.1.2'), true)
  assert.equal(allow('10.0.1.2'), false) // 单 IP 上限照旧
  now = 70000
  assert.equal(allow('10.0.1.2'), true) // 窗口过了重新计数
})
