// IDOK-1146 账号与上传加固的纯逻辑单测：内存 SQLite 模拟 D1（批次 = 事务，changes() 原生可用）。
// npm run test:unit 会跑这个文件，不需要数据库服务或浏览器。
import assert from 'node:assert/strict'
import {createHash, timingSafeEqual} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {test} from 'node:test'
import {
  checkLoginIp,
  failedLoginIp,
  isUniqueViolation,
  limitIp,
  limitTarget,
  passwordHash,
  requestIp,
  reserveMail,
  SHARED_IP,
  SHARED_IP_FACTOR,
} from '../lib/auth.ts'
import {bindEmail, socialCallback, socialRegister} from '../lib/social.ts'
import {readCapped, sniffImage} from '../lib/upload.ts'

// 与 server/index.mjs 一致：Node 上补 Workers 的 crypto.subtle.timingSafeEqual
crypto.subtle.timingSafeEqual ??= (left, right) => left.byteLength === right.byteLength && timingSafeEqual(left, right)

const SCHEMA = `
CREATE TABLE rate_limits(key TEXT PRIMARY KEY,until INTEGER NOT NULL,hits INTEGER NOT NULL);
CREATE TABLE mail_events(ip TEXT NOT NULL,email TEXT NOT NULL,sent INTEGER NOT NULL);
CREATE TABLE users(id TEXT PRIMARY KEY,uid INTEGER,email TEXT UNIQUE NOT NULL,nickname TEXT NOT NULL DEFAULT '',salt TEXT NOT NULL DEFAULT '',
  digest TEXT NOT NULL DEFAULT '',verified INTEGER NOT NULL DEFAULT 0,role TEXT NOT NULL DEFAULT 'user',notify_email INTEGER NOT NULL DEFAULT 1,
  email_placeholder INTEGER NOT NULL DEFAULT 0,banned_at INTEGER NOT NULL DEFAULT 0,ban_reason TEXT NOT NULL DEFAULT '',failures INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,signup_method TEXT NOT NULL DEFAULT 'email');
CREATE TABLE sessions(digest TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE email_codes(email TEXT NOT NULL,purpose TEXT NOT NULL,digest TEXT NOT NULL,expires INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(email,purpose));
CREATE TABLE social_identities(type TEXT NOT NULL,social_uid TEXT NOT NULL,user_id TEXT NOT NULL,nickname TEXT NOT NULL DEFAULT '',faceimg TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,last_login_at INTEGER NOT NULL,PRIMARY KEY(type,social_uid));
CREATE UNIQUE INDEX social_owner ON social_identities(user_id,type);
CREATE TABLE social_states(state TEXT PRIMARY KEY,type TEXT NOT NULL,intent TEXT NOT NULL,user_id TEXT,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0,ip TEXT NOT NULL);
CREATE TABLE social_pending(token TEXT PRIMARY KEY,intent TEXT NOT NULL,type TEXT NOT NULL,social_uid TEXT NOT NULL,nickname TEXT NOT NULL DEFAULT '',
  faceimg TEXT NOT NULL DEFAULT '',user_id TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
`

/** 最小 D1 适配：prepare/bind/first/run/all + 原子 batch。 */
function d1() {
  const data = new DatabaseSync(':memory:')
  data.exec(SCHEMA)
  const exec = (sql, args) => {
    const statement = data.prepare(sql)
    if (/\bRETURNING\b/i.test(sql) || /^\s*(?:SELECT|WITH)\b/i.test(sql)) {
      const rows = statement.all(...args)
      return {results: rows, meta: {changes: rows.length}}
    }
    return {results: [], meta: {changes: Number(statement.run(...args).changes)}}
  }
  const prepare = (sql, args = []) => ({
    sql,
    args,
    bind: (...values) => prepare(sql, values),
    async run() {
      return exec(sql, args)
    },
    async all() {
      return exec(sql, args)
    },
    async first(column) {
      const row = exec(sql, args).results[0]
      return (column ? row?.[column] : row) ?? null
    },
  })
  return {
    data,
    prepare,
    async batch(statements) {
      data.exec('BEGIN')
      try {
        const results = statements.map(({sql, args}) => exec(sql, args))
        data.exec('COMMIT')
        return results
      } catch (error) {
        data.exec('ROLLBACK')
        throw error
      }
    },
    all: (sql, ...args) => data.prepare(sql).all(...args),
    get: (sql, ...args) => data.prepare(sql).get(...args),
  }
}
const sha = text => createHash('sha256').update(text).digest('hex')
const unix = () => Math.floor(Date.now() / 1000)
const silence = context => context.mock.method(console, 'log', () => {})

test('requestIp ignores client-supplied headers unless the entry vouches for them', () => {
  const headers = {'X-Glol-Ip-Trusted': '1', 'CF-Connecting-IP': '192.0.2.7'}
  assert.equal(requestIp(new Request('https://x.test', {headers}), {}), null)
  assert.equal(requestIp(new Request('https://x.test', {headers}), {acceptsVerifiedIp: true}), '192.0.2.7')
  assert.equal(
    requestIp(new Request('https://x.test', {headers: {...headers, 'X-Glol-Ip-Trusted': '0'}}), {
      acceptsVerifiedIp: true,
    }),
    null,
  )
  assert.equal(
    requestIp(new Request('https://x.test', {headers: {...headers, 'CF-Connecting-IP': '<script>'}}), {
      acceptsVerifiedIp: true,
    }),
    null,
  )
})

test('missing IP is rate limited through one shared bucket instead of being exempt', async () => {
  const db = d1()
  for (let hit = 0; hit < 3 * SHARED_IP_FACTOR; hit++) await limitIp(db, 'code', null, 3, 900)
  await assert.rejects(limitIp(db, 'code', null, 3, 900), {status: 429})
  assert.equal(db.get('SELECT hits FROM rate_limits WHERE key=?', `code:${SHARED_IP}`).hits, 3 * SHARED_IP_FACTOR)
  // 可信 IP 仍按单 IP 阈值、各算各的
  for (let hit = 0; hit < 3; hit++) await limitIp(db, 'code', '192.0.2.1', 3, 900)
  await assert.rejects(limitIp(db, 'code', '192.0.2.1', 3, 900), {status: 429})
  await limitIp(db, 'code', '192.0.2.2', 3, 900)
})

test('failed logins without an IP lock only the targeted account, never everyone', async () => {
  const db = d1()
  for (let failure = 1; failure < 10; failure++) await failedLoginIp(db, null, 'Victim@x.test')
  await checkLoginIp(db, null, 'victim@x.test')
  await assert.rejects(failedLoginIp(db, null, ' victim@X.test '), {status: 429})
  await assert.rejects(checkLoginIp(db, null, 'victim@x.test'), {status: 429})
  // 其他账号不受影响：攻击者刷失败锁不住全服
  await checkLoginIp(db, null, 'someone-else@x.test')
  await failedLoginIp(db, null, 'someone-else@x.test')
  assert.equal(db.all("SELECT key FROM rate_limits WHERE key LIKE 'login-failed:shared%'").length, 0)
  // 单 IP 仍是 5 次
  for (let failure = 1; failure < 5; failure++) await failedLoginIp(db, '192.0.2.9', 'a@x.test')
  await assert.rejects(failedLoginIp(db, '192.0.2.9', 'b@x.test'), {status: 429})
})

test('code attempts without an IP are counted per target email', async () => {
  const db = d1()
  for (let hit = 0; hit < 3; hit++) await limitTarget(db, 'code', null, 'one@x.test', 3, 900)
  await assert.rejects(limitTarget(db, 'code', null, 'ONE@x.test', 3, 900), {status: 429})
  await limitTarget(db, 'code', null, 'two@x.test', 3, 900)
  await limitTarget(db, 'code', '192.0.2.3', 'one@x.test', 3, 900)
})

test('mail quota applies to requests without an IP', async () => {
  const db = d1()
  const max = 10 * SHARED_IP_FACTOR
  for (let index = 0; index < max - 1; index++)
    db.data.prepare('INSERT INTO mail_events VALUES(?,?,?)').run(SHARED_IP, `seed${index}@x.test`, unix())
  await reserveMail(db, 'last@x.test', null)
  await assert.rejects(reserveMail(db, 'one-more@x.test', null), {status: 429})
  await reserveMail(db, 'verified@x.test', '192.0.2.5')
})

test('unique violations are recognised for SQLite and Postgres (23505)', () => {
  assert.equal(
    isUniqueViolation(
      Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), {code: '23505'}),
    ),
    true,
  )
  assert.equal(isUniqueViolation({code: '23505'}), true)
  assert.equal(isUniqueViolation(new Error('UNIQUE constraint failed: users.email')), true)
  assert.equal(isUniqueViolation(new Error('connection terminated')), false)
})

async function account(db, {id, email, placeholder = 0, password = 'old-password-123'}) {
  const salt = '00'.repeat(16)
  db.data
    .prepare('INSERT INTO users(id,email,nickname,salt,digest,verified,email_placeholder) VALUES(?,?,?,?,?,1,?)')
    .run(id, email, id, salt, await passwordHash(password, salt), placeholder)
  const token = sha(`token:${id}`).slice(0, 64)
  db.data.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(token), id, unix() + 3600)
  return token
}
const bind = (db, token, body) =>
  bindEmail(
    {EMAIL_DEV_LOG: '1'},
    db,
    new Request('https://x.test/api/auth/email/bind', {
      method: 'POST',
      headers: {Cookie: `glol_session=${token}`},
    }),
    body,
  )
const issueCode = (db, email, code = '123456') =>
  db.data
    .prepare('INSERT OR REPLACE INTO email_codes VALUES(?,?,?,?,0)')
    .run(email, 'verify', sha(`${email}:verify:${code}`), unix() + 600)

test('bindEmail: accounts with a real email need the current password', async context => {
  silence(context)
  const db = d1()
  const token = await account(db, {id: 'real', email: 'real@x.test'})
  await assert.rejects(bind(db, token, {email: 'new@x.test'}), {status: 403, code: 'password_required'})
  await assert.rejects(bind(db, token, {email: 'new@x.test', current_password: 'wrong-password'}), {status: 403})
  const sent = await bind(db, token, {email: 'new@x.test', current_password: 'old-password-123'})
  assert.equal((await sent.json()).needs_code, true)
})

test('bindEmail: email_taken only after the code checks out; new password revokes other sessions', async context => {
  silence(context)
  const db = d1()
  await account(db, {id: 'owner', email: 'taken@x.test'})
  const token = await account(db, {id: 'social', email: 'qq.abc@social.invalid', placeholder: 1})
  // 发码阶段不泄露邮箱是否已注册
  assert.equal((await (await bind(db, token, {email: 'taken@x.test'})).json()).needs_code, true)
  issueCode(db, 'taken@x.test')
  await assert.rejects(bind(db, token, {email: 'taken@x.test', code: '000000'}), {status: 400, code: 'invalid_code'})
  issueCode(db, 'taken@x.test')
  await assert.rejects(bind(db, token, {email: 'taken@x.test', code: '123456'}), {status: 409, code: 'email_taken'})

  db.data.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha('other-device'), 'social', unix() + 3600)
  issueCode(db, 'mine@x.test')
  const done = await bind(db, token, {email: 'mine@x.test', code: '123456', password: 'a-much-longer-passphrase'})
  assert.equal((await done.json()).password_set, true)
  assert.deepEqual(
    db.all('SELECT digest FROM sessions WHERE user_id=?', 'social').map(row => row.digest),
    [sha(token)],
  )
  assert.equal(db.get('SELECT email_placeholder FROM users WHERE id=?', 'social').email_placeholder, 0)
})

const socialEnv = {
  SOCIAL_APPID: 'app',
  SOCIAL_APPKEY: 'key',
  SOCIAL_ENABLED: 'qq,wx',
  SOCIAL_REDIRECT: 'https://x.test/api/auth/social/callback',
  SOCIAL_HOST: 'https://social.test',
  EMAIL_DEV_LOG: '1',
}

test('socialRegister writes activation, binding and session atomically', async context => {
  silence(context)
  const db = d1()
  const salt = '00'.repeat(16)
  db.data
    .prepare('INSERT INTO users(id,email,nickname,salt,digest,verified) VALUES(?,?,?,?,?,0)')
    .run('fresh', 'fresh@x.test', 'fresh', salt, await passwordHash('register-password-1', salt))
  // 同一账号已绑过另一个 QQ（user_id+type 唯一）：写绑定会撞约束，整批必须回滚
  db.data
    .prepare('INSERT INTO social_identities VALUES(?,?,?,?,?,?,?)')
    .run('qq', 'existing-uid', 'fresh', '', '', 0, 0)
  const pending = 'a'.repeat(64)
  db.data
    .prepare('INSERT INTO social_pending VALUES(?,?,?,?,?,?,?,?,0)')
    .run(sha(pending), 'register', 'qq', 'second-uid-123', 'q', '', '', unix() + 300)
  issueCode(db, 'fresh@x.test')
  const request = () =>
    new Request('https://x.test/api/auth/social/register', {
      method: 'POST',
      headers: {Cookie: `glol_social_pending=${pending}`},
    })
  const body = {email: 'fresh@x.test', password: 'register-password-1', code: '123456'}
  await assert.rejects(socialRegister(socialEnv, db, request(), body), {status: 409, code: 'conflict'})
  assert.equal(db.get('SELECT verified FROM users WHERE id=?', 'fresh').verified, 0)
  assert.equal(db.get('SELECT used FROM social_pending').used, 0)
  assert.equal(db.all('SELECT * FROM sessions').length, 0)

  db.data.exec("DELETE FROM social_identities WHERE social_uid='existing-uid'")
  issueCode(db, 'fresh@x.test')
  const ok = await socialRegister(socialEnv, db, request(), body)
  assert.equal(ok.status, 200)
  assert.equal(db.get('SELECT verified FROM users WHERE id=?', 'fresh').verified, 1)
  assert.equal(db.get('SELECT user_id FROM social_identities WHERE social_uid=?', 'second-uid-123').user_id, 'fresh')
  assert.equal(db.all('SELECT * FROM sessions WHERE user_id=?', 'fresh').length, 1)
  // 重放同一个 pending：不会再建会话
  issueCode(db, 'fresh@x.test')
  await assert.rejects(socialRegister(socialEnv, db, request(), body), error => error.status >= 400)
  assert.equal(db.all('SELECT * FROM sessions WHERE user_id=?', 'fresh').length, 1)
})

test('socialCallback matches the newest state first and redirects banned owners', async context => {
  silence(context)
  const db = d1()
  context.mock.method(globalThis, 'fetch', async () =>
    Response.json({code: 0, type: 'qq', social_uid: 'qq-user-uid-1', nickname: 'n', faceimg: ''}),
  )
  const older = 'b'.repeat(64),
    newer = 'c'.repeat(64)
  db.data.prepare('INSERT INTO social_states VALUES(?,?,?,?,?,0,?)').run(older, 'qq', 'login', null, unix() + 600, '')
  db.data
    .prepare('INSERT INTO social_states VALUES(?,?,?,?,?,0,?)')
    .run(newer, 'qq', 'register', null, unix() + 600, '')
  const callback = cookie =>
    socialCallback(
      socialEnv,
      db,
      new Request('https://x.test/api/auth/social/callback?type=qq&code=abcdefgh', {headers: {Cookie: cookie}}),
    )
  const first = await callback(`glol_social=${older}.${newer}`)
  assert.equal(new URL(first.headers.get('Location')).search, '?social=confirm')
  assert.equal(db.get('SELECT used FROM social_states WHERE state=?', newer).used, 1)
  assert.equal(db.get('SELECT used FROM social_states WHERE state=?', older).used, 0)
  assert.equal(db.get('SELECT intent FROM social_pending').intent, 'register')

  await account(db, {id: 'banned', email: 'banned@x.test'})
  db.data.exec("UPDATE users SET banned_at=1,ban_reason='test' WHERE id='banned'")
  db.data
    .prepare('INSERT INTO social_identities VALUES(?,?,?,?,?,?,?)')
    .run('qq', 'qq-user-uid-1', 'banned', '', '', 0, 0)
  const denied = await callback(`glol_social=${older}`)
  assert.equal(denied.status, 302)
  assert.equal(new URL(denied.headers.get('Location')).search, '?social=banned')
  // 当前会话属于被封账号时同样走重定向
  const bannedSession = sha('token:banned').slice(0, 64)
  db.data
    .prepare('INSERT INTO social_states VALUES(?,?,?,?,?,0,?)')
    .run('d'.repeat(64), 'qq', 'login', null, unix() + 600, '')
  const viaSession = await callback(`glol_social=${'d'.repeat(64)}; glol_session=${bannedSession}`)
  assert.equal(new URL(viaSession.headers.get('Location')).search, '?social=banned')
})

const streamOf = chunks =>
  new ReadableStream({
    pull(controller) {
      const next = chunks.shift()
      if (next) controller.enqueue(next)
      else controller.close()
    },
  })
const upload = (chunks, headers = {}) =>
  new Request('https://x.test/u', {method: 'PUT', body: streamOf(chunks), duplex: 'half', headers})

test('readCapped counts real bytes, not the declared length', async () => {
  assert.equal((await readCapped(upload([new Uint8Array(4), new Uint8Array(4)]), 8)).length, 8)
  await assert.rejects(readCapped(upload([new Uint8Array(6), new Uint8Array(6)]), 8), {status: 413})
  await assert.rejects(readCapped(upload([new Uint8Array(1)], {'Content-Length': '9'}), 8), {status: 413})
})

test('sniffImage recognises real image headers only', () => {
  const bytes = (...values) => Uint8Array.from(values)
  const text = value => new TextEncoder().encode(value)
  assert.equal(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg')
  assert.equal(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), 'image/png')
  assert.equal(sniffImage(text('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp')
  assert.equal(sniffImage(text('\0\0\0\x18ftypheic\0\0\0\0')), 'image/heic')
  assert.equal(sniffImage(text('<svg onload=alert(1)>')), null)
  assert.equal(sniffImage(text('GIF89a')), null)
})
