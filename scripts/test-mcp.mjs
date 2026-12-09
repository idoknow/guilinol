/**
 * MCP 端到端测试：真 HTTP 服务 + 真 PostgreSQL（测试库，绝不指向生产 glol）。
 *
 * 跑法：GLOL_TEST_DATABASE_URL=postgres://… node --import tsx scripts/test-mcp.mjs
 * 没有该变量时直接跳过（CI 里没有 PG 就不会误报失败）。
 */
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import pg from 'pg'
import {createMcpRoute} from '../server/mcp.mjs'
import {npcDefaults} from '../lib/npc.ts'
import {SCREEN_VIDEOS} from '../lib/square-screen.ts'

const url = process.env.GLOL_TEST_DATABASE_URL
if (!url) {
  console.log('skip: GLOL_TEST_DATABASE_URL 未设置')
  process.exit(0)
}
if (/\/glol(\?|$)/.test(url)) throw new Error('拒绝对生产库 glol 跑写测试')

const TOKEN = `test-token-${Math.random().toString(36).slice(2)}`
process.env.MCP_TOKEN = TOKEN
const pool = new pg.Pool({connectionString: url})
const unixNow = () => Math.floor(Date.now() / 1000)
const q = (strings, ...values) =>
  pool.query(
    strings.reduce((text, s, i) => text + s + (i < values.length ? `$${i + 1}` : ''), ''),
    values,
  )
let screenInvalidations = 0
const mcp = createMcpRoute({
  pool,
  live: async () => ({online: 42, mp: 7}),
  invalidateScreen: () => {
    screenInvalidations++
  },
})
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const request = new Request(`http://127.0.0.1${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
  })
  const response = await mcp(request)
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`

let calls = 0
const rpc = async (method, params, {token = TOKEN, id = 1, raw} = {}) => {
  calls++
  const res = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {'content-type': 'application/json', ...(token ? {authorization: `Bearer ${token}`} : {})},
    body: raw ?? JSON.stringify({jsonrpc: '2.0', id, method, params}),
  })
  const text = await res.text()
  return {status: res.status, body: text ? JSON.parse(text) : null}
}
const call = async (name, args = {}) => {
  const {body} = await rpc('tools/call', {name, arguments: args})
  assert.ok(body.result, `${name} 没有 result：${JSON.stringify(body)}`)
  assert.notEqual(body.result.isError, true, `${name} 返回错误：${body.result.content?.[0]?.text}`)
  const text = body.result.content[0].text
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
const callError = async (name, args) => {
  const {body} = await rpc('tools/call', {name, arguments: args})
  assert.equal(body.result?.isError, true, `${name} 本应失败却成功`)
  return body.result.content[0].text
}

// ---- 夹具 ------------------------------------------------------------
await pool.query(
  'TRUNCATE feedback, users, feedback_events, feedback_messages, feedback_photos, admin_audit, npc_settings CASCADE',
)
await q`
  INSERT INTO users(id,email,nickname,salt,digest,verified,uid,created_at) OVERRIDING SYSTEM VALUE
  VALUES('u1','a@example.test','测试员A','salt-u1','digest-u1',1,100001,unixepoch()-86400),
        ('u2','b@example.test','测试员B','salt-u2','digest-u2',0,100002,unixepoch()-86400)`
await q`
  INSERT INTO feedback(id,user_id,kind,title,body,status,lat,lon,created_at,updated_at)
  VALUES('f-1','u1','缺失建筑','象鼻山入口','入口朝向不对','submitted',25.28,110.3,unixepoch()-3600,unixepoch()-3600),
        ('f-2','u1','游戏 bug','卡进地下','刚出机场就掉下去了','reviewing',25.28,110.3,unixepoch()-7200,unixepoch()-7200),
        ('f-3','u2','其他','已关闭的','这条是终态','rejected',25.28,110.3,unixepoch()-9000,unixepoch()-9000)`
await q`INSERT INTO feedback_events(feedback_id,status,message,created_at) VALUES('f-1','submitted','提交',unixepoch()-3600)`
await q`INSERT INTO feedback_messages(feedback_id,author_kind,author_name,body,source,created_at) VALUES('f-1','user','测试员A','照片在附件','web',unixepoch()-3500)`
await q`INSERT INTO npc_settings(singleton,settings) VALUES(true,'{"carMin":1}') ON CONFLICT(singleton) DO UPDATE SET settings=excluded.settings`

const passed = []
const fail = []
const check = (name, fn) => {
  try {
    fn()
    passed.push(name)
  } catch (error) {
    fail.push([name, error.message])
  }
}
const checks = async fn => {
  try {
    await fn()
  } catch (error) {
    fail.push(['(block)', error.message])
  }
}

// ---- 协议 ------------------------------------------------------------
await checks(async () => {
  const res = await fetch(`${origin}/mcp`)
  check('GET 健康检查 200', () => assert.equal(res.status, 200))
})
await checks(async () => {
  const {status, body} = await rpc('tools/list', undefined, {token: null})
  check('无令牌 401', () => assert.equal(status, 401))
  check('无令牌错误码 -32001', () => assert.equal(body.error.code, -32001))
  const wrong = await rpc('tools/list', undefined, {token: 'wrong'})
  check('错误令牌被拒', () => assert.ok(wrong.body.error))
})
await checks(async () => {
  const {body} = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: {name: 't', version: '1'},
  })
  check('initialize 返回协议版本', () => assert.equal(body.result.protocolVersion, '2024-11-05'))
  check('initialize 声明 tools 能力', () => assert.ok(body.result.capabilities.tools))
  check('initialize serverInfo.name=glol', () => assert.equal(body.result.serverInfo.name, 'glol'))
})
await checks(async () => {
  calls++
  const res = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {'content-type': 'application/json', authorization: `Bearer ${TOKEN}`},
    body: JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
  })
  const notice = await res.text()
  check('通知返回 202', () => assert.equal(res.status, 202))
  check('通知无正文', () => assert.equal(notice, ''))
})
await checks(async () => {
  // 失败关闭：没有 MCP_TOKEN 时不能开放匿名写入。
  const saved = process.env.MCP_TOKEN
  delete process.env.MCP_TOKEN
  const {status, body} = await rpc('tools/list')
  process.env.MCP_TOKEN = saved
  check('缺令牌 503（失败关闭）', () => assert.equal(status, 503))
  check('缺令牌错误码 -32002', () => assert.equal(body.error.code, -32002))
})
await checks(async () => {
  const {body} = await rpc('ping')
  check('ping 返回空对象', () => assert.deepEqual(body.result, {}))
})
await checks(async () => {
  const {body} = await rpc('tools/list')
  const names = body.result.tools.map(tool => tool.name)
  const expected = [
    'feedback_list',
    'feedback_get',
    'feedback_reply',
    'feedback_set_status',
    'feedback_stats',
    'pending_messages',
    'site_stats',
    'users_search',
    'settings_get',
    'settings_set',
    'audit_tail',
    // 全量只读：目录 / 结构 / 查询 / 运维 / 运营 / 存储
    'db_tables',
    'db_schema',
    'db_query',
    'db_stats',
    'ops_status',
    'business_stats',
    'storage_stats',
    'live_status',
  ]
  check('tools/list 工具齐全', () => assert.deepEqual([...names].sort(), [...expected].sort()))
  check('每个工具都有 inputSchema', () =>
    assert.ok(body.result.tools.every(tool => tool.inputSchema?.type === 'object')),
  )
})
await checks(async () => {
  const {body} = await rpc('tools/call', {name: 'no_such_tool', arguments: {}})
  check('未知工具返回 isError', () => assert.equal(body.result.isError, true))
  const unknown = await rpc('nope/method')
  check('未知方法 -32601', () => assert.equal(unknown.body.error.code, -32601))
  const bad = await rpc('tools/list', undefined, {raw: '{bad json'})
  check('坏 JSON -32700', () => assert.equal(bad.body.error.code, -32700))
})
await checks(async () => {
  calls++
  const res = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json'},
    body: JSON.stringify([
      {jsonrpc: '2.0', id: 1, method: 'ping'},
      {jsonrpc: '2.0', id: 2, method: 'ping'},
    ]),
  })
  const body = await res.json()
  check('批量结果为数组且长度 2', () => assert.ok(Array.isArray(body) && body.length === 2))
})

// ---- 反馈读 ----------------------------------------------------------
await checks(async () => {
  const data = await call('feedback_list', {limit: 10})
  const ids = data.items.map(item => item.id)
  check('feedback_list 含全部夹具', () => assert.ok(['f-1', 'f-2', 'f-3'].every(id => ids.includes(id))))
  check('feedback_list 按时间倒序', () => assert.equal(ids[0], 'f-1'))
  check('feedback_list 状态中文', () =>
    assert.equal(data.items.find(i => i.id === 'f-1').status_label, '已收到，正在确认细节'),
  )
  check('feedback_list 带昵称', () => assert.equal(data.items.find(i => i.id === 'f-1').nickname, '测试员A'))
  check('feedback_list 带 uid', () => assert.equal(data.items.find(i => i.id === 'f-1').uid, '100001'))

  const byStatus = await call('feedback_list', {status: 'submitted,reviewing'})
  check('多状态过滤', () => assert.ok(!byStatus.items.map(i => i.id).includes('f-3')))
  const byKind = await call('feedback_list', {kind: '游戏 bug'})
  check('按类型过滤', () =>
    assert.deepEqual(
      byKind.items.map(i => i.id),
      ['f-2'],
    ),
  )
  const byWord = await call('feedback_list', {q: '象鼻山'})
  check('关键词过滤', () =>
    assert.deepEqual(
      byWord.items.map(i => i.id),
      ['f-1'],
    ),
  )
  // `%` / `_` 是 ILIKE 通配符：不转义的话搜 `%` 会把全部反馈都列出来。
  const wildcard = await call('feedback_list', {q: '%'})
  check('关键词 % 不当通配符', () => assert.equal(wildcard.items.length, 0))
  const underscore = await call('feedback_list', {q: '_'})
  check('关键词 _ 不当通配符', () => assert.equal(underscore.items.length, 0))
  const first = await call('feedback_list', {limit: 1})
  check('limit 生效', () => assert.equal(first.items.length, 1))
  check('返回 next_cursor', () => assert.ok(first.next_cursor))
  const next = await call('feedback_list', {limit: 1, cursor: first.next_cursor})
  check('游标翻页不重复', () => assert.notEqual(next.items[0]?.id, first.items[0].id))
})
await checks(async () => {
  const data = await call('feedback_get', {id: 'f-1'})
  check('feedback_get 正文', () => assert.equal(data.body, '入口朝向不对'))
  check('feedback_get uid', () => assert.equal(data.uid, '100001'))
  check('feedback_get 邮箱', () => assert.equal(data.email, 'a@example.test'))
  check('feedback_get 事件数', () => assert.equal(data.events.length, 1))
  check('feedback_get 消息数', () => assert.equal(data.messages.length, 1))
  const text = await callError('feedback_get', {id: 'nope'})
  check('不存在编号报错', () => assert.match(text, /没有这个编号/))
})
await checks(async () => {
  const data = await call('feedback_stats', {days: 7})
  check('feedback_stats 总数', () => assert.equal(data.totals.total, 3))
  check('feedback_stats 按状态', () => assert.equal(data.by_status.submitted, 1))
  check('feedback_stats 按类型', () => assert.equal(data.by_kind.缺失建筑, 1))
  const site = await call('site_stats')
  check('site_stats 用户数', () => assert.equal(site.users_total, 2))
  check('site_stats 复用在线口径', () => assert.deepEqual(site.live, {online: 42, mp: 7}))
  check('site_stats 待处理数', () => assert.equal(site.feedback_inbox, 1))
})
await checks(async () => {
  const data = await call('users_search', {q: '100002'})
  check('users_search 按 uid', () => assert.equal(data.items[0]?.nickname, '测试员B'))
  const byName = await call('users_search', {q: '测试员A'})
  check('users_search 按昵称', () => assert.equal(byName.items[0]?.uid, '100001'))
  check('users_search 反馈计数', () => assert.equal(byName.items[0]?.feedback_count, 2))
  const text = await callError('users_search', {q: ''})
  check('空查询被拒', () => assert.match(text, /缺少查询内容/))
})
await checks(async () => {
  const data = await call('users_search', {q: '%'})
  check('用户搜索 % 不当通配符', () => assert.equal(data.items.length, 0))
  const ok = await call('users_search', {q: '测试员A'})
  check('用户搜索正常命中', () => assert.equal(ok.items[0]?.uid, '100001'))
})
await checks(async () => {
  const data = await call('users_search', {q: '%'})
  check('用户搜索 % 不当通配符', () => assert.equal(data.items.length, 0))
})
await checks(async () => {
  const data = await call('pending_messages')
  check('pending_messages 列出未转发', () => assert.ok(data.items.some(m => m.feedback_id === 'f-1')))
})

// ---- 通知与限额 ------------------------------------------------------
await checks(async () => {
  // 通知（无 id）按 spec 既不执行也不回包：写操作绝不能靠通知触发。
  calls++
  const res = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {'content-type': 'application/json', authorization: `Bearer ${TOKEN}`},
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {name: 'feedback_reply', arguments: {id: 'f-1', body: '通知不该落库'}},
    }),
  })
  const text = await res.text()
  check('通知返回 202', () => assert.equal(res.status, 202))
  check('通知无正文', () => assert.equal(text, ''))
  const after = await call('feedback_get', {id: 'f-1'})
  check('通知未写入消息', () => assert.ok(!after.messages.some(m => m.body === '通知不该落库')))
})
await checks(async () => {
  calls++
  const big = JSON.stringify({jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(600 * 1024)})
  const res = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {'content-type': 'application/json', authorization: `Bearer ${TOKEN}`},
    body: big,
  })
  check('超大请求 413', () => assert.equal(res.status, 413))
})
await checks(async () => {
  calls++
  const many = Array.from({length: 21}, (_, i) => ({jsonrpc: '2.0', id: i + 1, method: 'ping'}))
  const res = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {'content-type': 'application/json', authorization: `Bearer ${TOKEN}`},
    body: JSON.stringify(many),
  })
  check('超批量 413', () => assert.equal(res.status, 413))
})
await checks(async () => {
  // 解封不能只改状态：必须走 admin/appeal-resolve，否则玩家还在封禁里。
  await q`INSERT INTO feedback(id,user_id,kind,title,body,status,lat,lon,created_at,updated_at)
          VALUES('a-1','u1','封禁申诉','我被封了','求解封','submitted',25.28,110.3,unixepoch()-600,unixepoch()-600)`
  const text = await callError('feedback_set_status', {id: 'a-1', status: 'unbanned'})
  check('申诉解封被拒', () => assert.match(text, /一键解封|appeal-resolve/))
  const after = await call('feedback_get', {id: 'a-1'})
  check('申诉状态未被改', () => assert.equal(after.status, 'submitted'))
  await q`DELETE FROM feedback WHERE id='a-1'`
})

// ---- 反馈写 ----------------------------------------------------------
await checks(async () => {
  const data = await call('feedback_reply', {id: 'f-1', body: '已经修复，请回站点确认'})
  check('回复成功', () => assert.equal(data.replied, true))
  const after = await call('feedback_get', {id: 'f-1'})
  const last = after.messages.at(-1)
  check('回复 author_kind=agent', () => assert.equal(last.author_kind, 'agent'))
  check('回复正文落库', () => assert.equal(last.body, '已经修复，请回站点确认'))
  check('回复写 relayed_at', () => assert.ok(last.relayed_at))
  const audit = await call('audit_tail', {limit: 20})
  check('审计含 feedback.reply', () =>
    assert.ok(audit.items.some(i => i.action === 'feedback.reply' && i.actor_id === 'mcp')),
  )
})
await checks(async () => {
  // 同秒多条：只用 created_at 当游标会互相顶掉，必须用 (created_at,id) 复合游标。
  const sameSecond = unixNow()
  await q`INSERT INTO feedback(id,user_id,kind,title,body,status,lat,lon,created_at,updated_at)
          VALUES('g-1','u2','其他','同秒A','a','reviewing',25.28,110.3,${sameSecond},${sameSecond}),
                ('g-2','u2','其他','同秒B','b','reviewing',25.28,110.3,${sameSecond},${sameSecond})`
  const first = await call('feedback_list', {limit: 1})
  const seen = [first.items[0].id]
  let cursor = first.next_cursor
  while (cursor && seen.length < 4) {
    const page = await call('feedback_list', {limit: 1, cursor})
    seen.push(page.items[0].id)
    cursor = page.next_cursor
  }
  check('同秒多条不漏', () => assert.ok(seen.includes('g-1') && seen.includes('g-2'), seen.join(',')))
  check('翻页无重复', () => assert.equal(new Set(seen).size, seen.length))
  await q`DELETE FROM feedback WHERE id IN ('g-1','g-2')`
})
await checks(async () => {
  // 回复+非法目标状态：必须先校验再写，不能出现「报错但回复已落库」。
  const before = (await call('feedback_get', {id: 'f-2'})).messages.length
  const text = await callError('feedback_reply', {id: 'f-2', body: '这条不该落库', close: 'bogus'})
  check('回复+非法状态报错', () => assert.match(text, /不能直接变成/))
  const after = (await call('feedback_get', {id: 'f-2'})).messages.length
  check('非法状态时回复未落库', () => assert.equal(after, before))
})
await checks(async () => {
  // 网络超时重发同一条回复：request_id 相同就不该多出一条。
  const before = (await call('feedback_get', {id: 'f-2'})).messages.length
  const first = await call('feedback_reply', {id: 'f-2', body: '重试幂等测试', request_id: 'retry-1'})
  const second = await call('feedback_reply', {id: 'f-2', body: '重试幂等测试', request_id: 'retry-1'})
  const after = await call('feedback_get', {id: 'f-2'})
  check('幂等键复用成功', () => assert.equal(first.ok && second.ok, true))
  check('幂等键只写一条', () => assert.equal(after.messages.length, before + 1))
})
await checks(async () => {
  const text = await callError('feedback_reply', {id: 'f-3', body: '终态不该能回'})
  check('终态拒绝回复', () => assert.match(text, /终态/))
  const empty = await callError('feedback_reply', {id: 'f-1', body: '   '})
  check('空回复被拒', () => assert.match(empty, /不能为空/))
})
await checks(async () => {
  const text = await callError('feedback_set_status', {id: 'f-1', status: 'live'})
  check('状态机拒绝跳级', () => assert.match(text, /不能直接变成/))
  const data = await call('feedback_set_status', {id: 'f-1', status: 'need_info', message: '需要更多照片'})
  check('合法转移 submitted→need_info', () => assert.equal(data.status, 'need_info'))
  const after = await call('feedback_get', {id: 'f-1'})
  check('状态写入时间线', () => assert.equal(after.events.at(-1).status, 'need_info'))
  check('时间线带说明', () => assert.equal(after.events.at(-1).message, '需要更多照片'))
  const again = await call('feedback_set_status', {id: 'f-1', status: 'need_info'})
  check('同状态幂等', () => assert.equal(again.changed, false))
  const replied = await call('feedback_reply', {id: 'f-1', body: '照片够了，进入建模', close: 'live'})
  check('回复并改状态', () => assert.equal(replied.status_after, 'live'))
  const bogus = await callError('feedback_set_status', {id: 'f-2', status: 'bogus'})
  check('非法目标状态被拒', () => assert.match(bogus, /不能直接变成/))
})

// ---- 设置 ------------------------------------------------------------
await checks(async () => {
  const npc = await call('settings_get', {scope: 'npc'})
  check('settings_get npc', () => assert.equal(npc.value.carMin, 1))
  const text = await callError('settings_get', {scope: 'bogus'})
  check('settings_get 非法 scope', () => assert.match(text, /只支持/))

  const badNpc = await callError('settings_set', {scope: 'npc', value: {carMin: -5}})
  check('npc 校验失败被拒', () => assert.match(badNpc, /校验失败/))
  const before = await call('settings_get', {scope: 'gfx'})
  const badGfx = await callError('settings_set', {scope: 'gfx', value: {nope: 1}})
  check('gfx 校验失败被拒', () => assert.match(badGfx, /校验失败/))
  const after = await call('settings_get', {scope: 'gfx'})
  check('gfx 未被污染', () => assert.deepEqual(after.value, before.value))

  const npcValue = {...npcDefaults, carMin: 2, carMax: 3, volume: 0.5}
  const saved = await call('settings_set', {scope: 'npc', value: npcValue})
  check('settings_set npc 成功', () => assert.equal(saved.ok, true))
  const npcAfter = await call('settings_get', {scope: 'npc'})
  check('settings_set npc 生效', () => assert.equal(npcAfter.value.carMax, 3))
  const audit = await call('audit_tail', {limit: 30})
  check('npc 写入留审计', () => assert.ok(audit.items.some(i => i.action === 'npc.settings' && i.actor_id === 'mcp')))

  const video = SCREEN_VIDEOS.at(-1).id
  const screen = await call('settings_set', {scope: 'screen', value: {power: false, video}})
  check('settings_set screen 成功', () => assert.equal(screen.ok, true))
  const screenAfter = await call('settings_get', {scope: 'screen'})
  check('settings_set screen 生效', () => assert.equal(screenAfter.value.power, false))
  check('settings_set screen 视频生效', () => assert.equal(screenAfter.value.video, video))
  // 站点读大屏有 5 秒进程内缓存：MCP 写完必须让缓存失效，否则广场要等一轮才变。
  check('settings_set screen 触发缓存失效', () => assert.ok(screenInvalidations >= 1))
  check('settings_get screen 归一化带 updatedAt', () => assert.ok(Number.isFinite(screenAfter.value.updatedAt)))
  const bad = await callError('settings_set', {scope: 'screen', value: {power: true, video: 'nope'}})
  check('screen 未知视频被拒', () => assert.match(bad, /校验失败/))
})

// ---- 全量数据（只读） --------------------------------------------------
await checks(async () => {
  const tables = await call('db_tables')
  const listed = tables.tables.map(t => t.table)
  check('db_tables 列出 users / feedback', () => {
    assert.ok(listed.includes('users'))
    assert.ok(listed.includes('feedback'))
  })
  check('db_tables 每张表都有列数', () => assert.ok(tables.tables.every(t => t.columns > 0)))

  const filtered = await call('db_tables', {q: 'feedback'})
  check('db_tables 按名字过滤', () => {
    assert.ok(filtered.tables.length > 0, '过滤结果为空时 every() 会假通过')
    assert.ok(filtered.tables.every(t => t.table.includes('feedback')))
  })

  const schema = await call('db_schema', {table: 'users'})
  check('db_schema 出列定义', () => assert.ok(schema.columns.some(c => c.column_name === 'digest')))
  check('db_schema 出索引', () => assert.ok(schema.indexes.length > 0))
  const missing = await callError('db_schema', {table: 'nope_nope'})
  check('db_schema 未知表报错', () => assert.match(missing, /没有这张表/))

  const one = await call('db_query', {sql: 'select id, email from users order by id', max_rows: 1})
  check('db_query 按 max_rows 截断', () => {
    assert.equal(one.rows.length, 1)
    assert.equal(one.truncated, true)
  })
  const small = await call('db_query', {sql: 'select count(*)::int as n from users'})
  check('db_query 小结果不截断', () => assert.equal(small.truncated, false))

  const write = await callError('db_query', {sql: "update users set role='admin'"})
  check('db_query 拒绝写语句', () => assert.match(write, /只读/))
  const multi = await callError('db_query', {sql: 'select 1; select 2'})
  check('db_query 拒绝多语句', () => assert.match(multi, /一条语句/))
  const unsafe = await callError('db_query', {sql: 'select pg_sleep(30)'})
  check('db_query 拒绝副作用函数', () => assert.match(unsafe, /不允许的函数/))

  const masked = await call('db_query', {sql: 'select * from users order by id limit 1'})
  check('db_query 打码 salt / digest', () => {
    assert.equal(masked.rows[0].salt, '***')
    assert.equal(masked.rows[0].digest, '***')
  })
  check('db_query 普通列不打码', () => assert.match(masked.rows[0].email, /@example\.test$/))
  const creds = await callError('db_query', {sql: 'select digest as x from users'})
  check('db_query 点名凭据列被拒', () => assert.match(creds, /凭据列/))
  const unicode = await callError('db_query', {sql: 'select U&"pg_read_fil\\0065"()'})
  check('db_query 拒绝 Unicode 转义标识符', () => assert.match(unicode, /Unicode 转义/))
  const quoted = await call('db_query', {sql: "select ';' as semi"})
  check('db_query 字符串里的分号不算多语句', () => assert.equal(quoted.rows[0].semi, ';'))

  const stats = await call('db_stats')
  check('db_stats 出库大小', () => assert.ok(typeof stats.database.size === 'string' && stats.database.size.length > 0))
  check('db_stats 出连接分布', () => assert.ok(Array.isArray(stats.connections) && stats.connections.length > 0))

  const ops = await call('ops_status', {storage: false})
  check('ops_status 出进程指标', () => {
    assert.ok(ops.runtime.uptime_s >= 0)
    assert.ok(ops.runtime.rss_mb > 0)
  })
  check('ops_status 出队列数字', () => assert.ok(Number.isInteger(ops.queues.feedback_inbox)))

  const biz = await call('business_stats', {days: 7})
  // 夹具固定：2 个用户，3 条反馈（f-1/f-2/f-3）都在 7 天窗口内。
  check('business_stats 用户数与夹具一致', () => assert.equal(biz.users_total, 2))
  check('business_stats 反馈数与夹具一致', () => assert.equal(biz.feedback_new, 3))

  if (!process.env.RT_ADMIN_TOKEN) {
    const live = await callError('live_status', {})
    check('live_status 未配置时明确报错', () => assert.match(live, /RT_ADMIN_TOKEN/))
  }

  if (process.env.S3_ENDPOINT) {
    const storage = await call('storage_stats')
    check('storage_stats 出对象数', () => assert.ok(Number.isInteger(storage.objects)))
  } else {
    const storage = await callError('storage_stats', {})
    check('storage_stats 未配置时明确报错', () => assert.match(storage, /S3_ENDPOINT/))
  }
})

// ---- 汇总 ------------------------------------------------------------
server.close()
await pool.end()
for (const [name, message] of fail) console.log(`✗ ${name}: ${message}`)
const total = passed.length + fail.length
console.log(`\n${passed.length}/${total} passed, ${calls} HTTP calls`)
process.exit(fail.length ? 1 : 0)
