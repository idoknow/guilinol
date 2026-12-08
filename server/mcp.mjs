/**
 * 网上桂林 MCP 服务（`POST /mcp`，JSON-RPC 2.0，无状态）。
 *
 * 设计约束：
 * 1. **无会话**。每个 HTTP 请求独立处理，不保存 McpServer 实例——网关是多进程/多副本，
 *    有状态传输会在滚动更新时断开。
 * 2. **鉴权前置**。除了 `initialize` / `tools/list` / `ping`，所有调用都要 Bearer 令牌；
 *    令牌只从 `MCP_TOKEN` 环境变量读，不回显、不落日志。
 * 3. **写操作复用站点规则**。反馈状态机、设置校验都 import 自 `lib/`，MCP 不得另立一套。
 * 4. **审计**。回复、改状态、改设置都写 `admin_audit`，actor 固定为 `mcp`。
 */
import {randomUUID, timingSafeEqual} from 'node:crypto'
import {edges, appealEdges, APPEAL, TERMINAL_STATUSES, labels} from '../lib/feedback-contract.ts'
import {validNpc, npcDefaults} from '../lib/npc.ts'
import {validScreenUpdate, normalizeScreen} from '../lib/square-screen.ts'
import {validGfx, gfxDefaults} from '../lib/gfx.ts'
import {validRules, smokeDefaults} from '../lib/smoke.ts'

const PROTOCOL_VERSION = '2024-11-05'
const SERVER_INFO = {name: 'glol', version: '1.0.0'}
const MAX_TOOL_TEXT = 24000
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
  })
const rpcError = (id, code, message, data) =>
  json({jsonrpc: '2.0', id: id ?? null, error: {code, message, ...(data ? {data} : {})}})
/** 工具结果统一走 text 内容块；超长就截断，避免一次把会话上下文撑爆。 */
const clip = value => {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 1)
  return text.length > MAX_TOOL_TEXT ? `${text.slice(0, MAX_TOOL_TEXT)}\n…（已截断）` : text
}

function authorized(request, token) {
  if (!token) return false
  const header = request.headers.get('authorization') || ''
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  const supplied = match?.[1]?.trim() || request.headers.get('x-api-key')?.trim() || ''
  if (!supplied) return false
  const a = Buffer.from(supplied),
    b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

const STATUS_LABEL = status => labels[status] ?? status

export function createMcpRoute({pool, live, invalidateScreen = () => {}}) {
  const token = () => process.env.MCP_TOKEN || ''

  // ---- 数据查询 -------------------------------------------------------

  async function feedbackStats(days = 7) {
    const since = Math.max(1, Math.min(365, Number(days) || 7))
    const {rows} = await pool.query(
      `SELECT status, kind, count(*)::int AS n FROM feedback
       WHERE created_at > unixepoch() - $1 * 86400 GROUP BY 1,2 ORDER BY 3 DESC`,
      [since],
    )
    const byStatus = {},
      byKind = {}
    for (const row of rows) {
      byStatus[row.status] = (byStatus[row.status] ?? 0) + row.n
      byKind[row.kind] = (byKind[row.kind] ?? 0) + row.n
    }
    const {rows: totals} = await pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status IN ('submitted','approved','need_info'))::int AS inbox,
              (SELECT count(*)::int FROM feedback_messages WHERE created_at > unixepoch() - $1 * 86400) AS messages
       FROM feedback WHERE created_at > unixepoch() - $1 * 86400`,
      [since],
    )
    return {days: since, by_status: byStatus, by_kind: byKind, totals: totals[0]}
  }

  async function siteStats() {
    const {rows} = await pool.query(
      `SELECT count(*)::int AS users_total,
              count(*) FILTER (WHERE verified=1)::int AS users_verified,
              count(*) FILTER (WHERE created_at>=unixepoch()-86400)::int AS users_new_24h,
              count(*) FILTER (WHERE banned_at<>0)::int AS users_banned
       FROM users`,
    )
    const {rows: pending} = await pool.query(
      `SELECT count(*)::int AS n FROM feedback WHERE status IN ('submitted','approved','need_info')`,
    )
    let presence = null
    try {
      presence = (await live?.()) ?? null
    } catch {
      presence = null
    }
    return {...rows[0], feedback_inbox: pending[0]?.n ?? 0, live: presence}
  }

  async function feedbackList({status, kind, q, limit = 30, cursor} = {}) {
    const take = Math.max(1, Math.min(100, Number(limit) || 30))
    const where = [],
      args = []
    if (status) {
      const list = String(status)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
      if (list.length) {
        args.push(list)
        where.push(`f.status = ANY($${args.length})`)
      }
    }
    if (kind) {
      args.push(String(kind))
      where.push(`f.kind = $${args.length}`)
    }
    if (q) {
      args.push(`%${String(q).slice(0, 80)}%`)
      where.push(`(f.title ILIKE $${args.length} OR f.body ILIKE $${args.length})`)
    }
    if (cursor) {
      // 复合游标 "created_at:id"：只用 created_at 的话，同一秒提交的多条会互相顶掉。
      const [rawAt, rawId] = String(cursor).split(':')
      const at = Number(rawAt),
        id = String(rawId ?? '')
      if (Number.isFinite(at) && id) {
        args.push(at, id)
        where.push(
          `(f.created_at < $${args.length - 1} OR (f.created_at = $${args.length - 1} AND f.id < $${args.length}))`,
        )
      }
    }
    args.push(take + 1)
    const {rows} = await pool.query(
      `SELECT f.id, f.kind, f.title, f.status, f.created_at, f.submitted_at, f.updated_at,
              left(coalesce(f.body,''), 400) AS body, f.multica_issue, f.pr_url, u.uid, u.nickname
       FROM feedback f LEFT JOIN users u ON u.id=f.user_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY f.created_at DESC, f.id DESC LIMIT $${args.length}`,
      args,
    )
    const items = rows.slice(0, take).map(row => ({
      id: row.id,
      title: row.title,
      kind: row.kind,
      status: row.status,
      status_label: STATUS_LABEL(row.status),
      uid: row.uid,
      nickname: row.nickname,
      created_at: row.created_at,
      updated_at: row.updated_at,
      multica_issue: row.multica_issue,
      pr_url: row.pr_url,
      body: row.body,
    }))
    const last = items.at(-1)
    return {
      items,
      next_cursor: rows.length > take && last ? `${last.created_at}:${last.id}` : null,
    }
  }

  async function feedbackGet(id) {
    const {rows} = await pool.query(
      `SELECT f.*, u.uid, u.nickname, u.email, u.role
       FROM feedback f LEFT JOIN users u ON u.id=f.user_id WHERE f.id=$1`,
      [String(id)],
    )
    const row = rows[0]
    if (!row) throw new Error('没有这个编号的反馈')
    const [{rows: events}, {rows: messages}, {rows: photos}] = await Promise.all([
      pool.query('SELECT id,status,message,created_at FROM feedback_events WHERE feedback_id=$1 ORDER BY id', [row.id]),
      pool.query(
        'SELECT id,author_kind,author_name,body,created_at,relayed_at FROM feedback_messages WHERE feedback_id=$1 ORDER BY id',
        [row.id],
      ),
      pool.query('SELECT n,bytes,mime,view_label FROM feedback_photos WHERE feedback_id=$1 ORDER BY n', [row.id]),
    ])
    let view = null
    try {
      view = row.view_json ? JSON.parse(row.view_json) : null
    } catch {
      view = null
    }
    if (view) delete view.diagnostic
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      status: row.status,
      status_label: STATUS_LABEL(row.status),
      uid: row.uid,
      nickname: row.nickname,
      email: row.email,
      role: row.role,
      lat: row.lat,
      lon: row.lon,
      heading: row.heading,
      landmark_id: row.landmark_id,
      multica_issue: row.multica_issue,
      pr_url: row.pr_url,
      credit: row.credit,
      ban_record_id: row.ban_record_id,
      created_at: row.created_at,
      submitted_at: row.submitted_at,
      updated_at: row.updated_at,
      has_view_shot: row.shot_state === 1,
      photos,
      events,
      messages,
      view,
    }
  }

  async function feedbackReply({id, body, author = '协调人', close, status, message}) {
    const text = String(body ?? '').trim()
    if (!text) throw new Error('回复内容不能为空')
    if (text.length > 1000) throw new Error('回复内容最多 1000 字')
    const detail = await feedbackGet(id)
    if (TERMINAL_STATUSES.includes(detail.status)) throw new Error(`这条反馈已经是终态（${detail.status}），不能再回复`)
    if (detail.status === 'draft') throw new Error('草稿不能回复')
    // 先在写任何东西之前校验目标状态。否则「回复成功、改状态非法」时回复已经落库，
    // 工具却返回错误，调用方会当成整条失败而重试，玩家收到重复回复。
    const targetStatus = close || status
    if (targetStatus) assertTransition(detail, String(targetStatus).trim())
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO feedback_messages(feedback_id,author_kind,author_name,body,source,relayed_at)
         VALUES($1,'agent',$2,$3,$4,unixepoch())`,
        [detail.id, String(author).slice(0, 20), text, `mcp:${randomUUID()}`],
      )
      await client.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp','feedback.reply','feedback',$1,$2)`,
        [detail.id, JSON.stringify({chars: text.length, author})],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
    let changed = null
    if (targetStatus) changed = await feedbackSetStatus({id: detail.id, status: targetStatus, message})
    return {ok: true, id: detail.id, replied: true, status_after: changed?.status ?? detail.status}
  }

  /** 校验一次状态转移是否合法。站点状态机是唯一权威，MCP 不另立一套。 */
  function assertTransition(detail, target) {
    if (!target) throw new Error('缺少目标状态')
    if (detail.status === target) return false
    const table = detail.kind === APPEAL ? appealEdges : edges
    const allowed = table[detail.status] ?? []
    if (!allowed.includes(target)) {
      throw new Error(
        `状态 ${detail.status}（${STATUS_LABEL(detail.status)}）不能直接变成 ${target}；可选：${allowed.join('/') || '无'}`,
      )
    }
    return true
  }

  async function feedbackSetStatus({id, status, message}) {
    const target = String(status ?? '').trim()
    if (!target) throw new Error('缺少目标状态')
    const detail = await feedbackGet(id)
    if (!assertTransition(detail, target)) return {ok: true, id: detail.id, status: target, changed: false}
    const note = String(message ?? '').trim() || `管理员通过 MCP 标记为 ${STATUS_LABEL(target)}`
    if (note.length > 2000) throw new Error('说明最多 2000 字')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const {rowCount} = await client.query(
        `UPDATE feedback SET status=$1, updated_at=unixepoch(),
                submitted_at=CASE WHEN status='draft' THEN unixepoch() ELSE submitted_at END
         WHERE id=$2 AND status=$3`,
        [target, detail.id, detail.status],
      )
      if (!rowCount) throw new Error('状态已被其他操作改动，请重新读取后再试')
      await client.query('INSERT INTO feedback_events(feedback_id,status,message) VALUES($1,$2,$3)', [
        detail.id,
        target,
        note,
      ])
      await client.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp','feedback.status','feedback',$1,$2)`,
        [detail.id, JSON.stringify({from: detail.status, to: target})],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
    return {ok: true, id: detail.id, from: detail.status, status: target, changed: true}
  }

  async function usersSearch({q, limit = 20}) {
    const take = Math.max(1, Math.min(50, Number(limit) || 20))
    const needle = String(q ?? '').trim()
    if (!needle) throw new Error('缺少查询内容（支持 UID / 昵称 / 邮箱）')
    const asUid = /^\d{1,10}$/.test(needle) ? Number(needle) : null
    const {rows} = await pool.query(
      `SELECT id,uid,nickname,email,verified,role,created_at,banned_at,ban_reason,
              (SELECT count(*)::int FROM feedback f WHERE f.user_id=users.id) AS feedback_count
       FROM users
       WHERE ($1::bigint IS NOT NULL AND uid=$1) OR nickname ILIKE $2 OR email ILIKE $2
       ORDER BY created_at DESC LIMIT $3`,
      [asUid, `%${needle.slice(0, 60)}%`, take],
    )
    return {items: rows}
  }

  async function settingsGet({scope}) {
    const name = String(scope ?? '').trim()
    if (name === 'npc') {
      const {rows} = await pool.query('SELECT settings FROM npc_settings WHERE singleton')
      return {scope: 'npc', value: rows[0]?.settings ?? npcDefaults}
    }
    if (name === 'screen' || name === 'gfx' || name === 'smoke') {
      const action = name === 'screen' ? 'screen.settings' : name === 'gfx' ? 'gfx.settings' : 'smoke.settings'
      const {rows} = await pool.query(
        'SELECT detail, created_at FROM admin_audit WHERE action=$1 ORDER BY id DESC LIMIT 1',
        [action],
      )
      const detail = rows[0]?.detail
      // 与站点读接口保持同一兜底：大屏 normalize、画质过校验、烟雾补 catalogVersion。
      const value =
        name === 'screen'
          ? normalizeScreen(detail ? {...detail, updatedAt: Number(rows[0].created_at) * 1000} : null)
          : name === 'gfx'
            ? validGfx(detail)
              ? detail
              : gfxDefaults
            : detail?.catalogVersion === 2
              ? detail
              : {...(detail ?? smokeDefaults), catalogVersion: 2}
      return {scope: name, value, updated_at: rows[0]?.created_at ?? null}
    }
    throw new Error('scope 只支持 npc / screen / gfx / smoke')
  }

  async function settingsSet({scope, value}) {
    const name = String(scope ?? '').trim()
    if (!value || typeof value !== 'object') throw new Error('value 必须是对象')
    if (name === 'npc') {
      if (!validNpc(value)) throw new Error('NPC 设置校验失败')
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(
          'insert into npc_settings(singleton,settings) values(true,$1) on conflict(singleton) do update set settings=excluded.settings',
          [value],
        )
        // 站点自己的 npcAdmin 不写审计（直接 upsert）；MCP 是外部入口，留痕便于回溯是谁改的。
        await client.query(
          `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
           VALUES('mcp','npc.settings','npc','settings',$1)`,
          [JSON.stringify(value)],
        )
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    } else if (name === 'screen') {
      if (!validScreenUpdate(value)) throw new Error('广场大屏设置校验失败')
      await pool.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp','screen.settings','square-screen','settings',$1)`,
        [JSON.stringify(value)],
      )
      // 站点读大屏有 5 秒进程内缓存（readScreen）。这里必须主动失效，否则
      // 通过 MCP 改的开关机最多要等 5 秒才在广场上生效。
      invalidateScreen()
    } else if (name === 'gfx') {
      if (!validGfx(value)) throw new Error('画质设置校验失败')
      await pool.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp','gfx.settings','gfx','settings',$1)`,
        [JSON.stringify(value)],
      )
    } else if (name === 'smoke') {
      if (!validRules(value)) throw new Error('烟雾设置校验失败')
      await pool.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp','smoke.settings','smoke','settings',$1)`,
        [JSON.stringify({...value, catalogVersion: 2})],
      )
    } else {
      throw new Error('scope 只支持 npc / screen / gfx / smoke')
    }
    return {ok: true, scope: name, applied: await settingsGet({scope: name})}
  }

  async function auditTail({limit = 30}) {
    const take = Math.max(1, Math.min(100, Number(limit) || 30))
    const {rows} = await pool.query(
      `SELECT id,actor_id,action,target_type,target_id,detail,created_at
       FROM admin_audit ORDER BY id DESC LIMIT $1`,
      [take],
    )
    return {items: rows}
  }

  async function pendingMessages({limit = 30}) {
    const take = Math.max(1, Math.min(100, Number(limit) || 30))
    const {rows} = await pool.query(
      `SELECT m.id, m.feedback_id, m.author_kind, m.author_name, left(m.body,300) AS body, m.created_at,
              f.title, f.status
       FROM feedback_messages m JOIN feedback f ON f.id=m.feedback_id
       WHERE m.relayed_at IS NULL AND m.author_kind<>'agent'
       ORDER BY m.id DESC LIMIT $1`,
      [take],
    )
    return {items: rows}
  }

  const tools = [
    {
      name: 'feedback_list',
      description: '列出反馈（支持按状态/类型/关键词过滤，按时间倒序，游标分页）。',
      inputSchema: {
        type: 'object',
        properties: {
          status: {type: 'string', description: '状态，可用逗号分隔多个，如 submitted,need_info'},
          kind: {type: 'string', description: '类型，如 缺失建筑 / 游戏 bug / 封禁申诉'},
          q: {type: 'string', description: '标题或正文关键词'},
          limit: {type: 'number', description: '返回条数，1-100，默认 30'},
          cursor: {type: 'string', description: '上一页返回的 next_cursor'},
        },
      },
    },
    {
      name: 'feedback_get',
      description: '取单条反馈的全部信息：正文、照片、状态时间线、对话记录、游戏视角、工单与 PR。',
      inputSchema: {
        type: 'object',
        properties: {id: {type: 'string', description: '反馈编号（UUID）'}},
        required: ['id'],
      },
    },
    {
      name: 'feedback_reply',
      description: '以协调人身份回复反馈；可选 close/status 一并改状态（等同回复后关闭）。',
      inputSchema: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          body: {type: 'string', description: '回复内容，最多 1000 字'},
          author: {type: 'string', description: '显示名，默认「协调人」'},
          close: {type: 'string', description: '回复后要改成的状态，如 live / rejected / duplicate'},
          status: {type: 'string', description: '同 close，二者取其一'},
          message: {type: 'string', description: '状态说明（写进时间线），最多 2000 字'},
        },
        required: ['id', 'body'],
      },
    },
    {
      name: 'feedback_set_status',
      description: '按站点状态机改反馈状态（不可跳级；事件会进时间线，need_info/live 等会触发给玩家的邮件）。',
      inputSchema: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          status: {type: 'string', description: '目标状态'},
          message: {type: 'string', description: '写进时间线的说明'},
        },
        required: ['id', 'status'],
      },
    },
    {
      name: 'feedback_stats',
      description: '反馈统计：按状态/类型的数量与总量（近 N 天，默认 7）。',
      inputSchema: {type: 'object', properties: {days: {type: 'number'}}},
    },
    {
      name: 'pending_messages',
      description: '还没转发到 Multica 的玩家/管理员消息（协调人待处理队列）。',
      inputSchema: {type: 'object', properties: {limit: {type: 'number'}}},
    },
    {
      name: 'site_stats',
      description: '站点概览：用户总数/已验证/24h 新增/封禁数、待处理反馈数、在线人数（含联机）。',
      inputSchema: {type: 'object', properties: {}},
    },
    {
      name: 'users_search',
      description: '按 UID / 昵称 / 邮箱搜用户，返回角色、注册时间、封禁状态与该用户的反馈数。',
      inputSchema: {
        type: 'object',
        properties: {q: {type: 'string'}, limit: {type: 'number'}},
        required: ['q'],
      },
    },
    {
      name: 'settings_get',
      description: '读取运行设置：npc / screen（广场大屏）/ gfx（画质）/ smoke（烟雾）。',
      inputSchema: {
        type: 'object',
        properties: {scope: {type: 'string', enum: ['npc', 'screen', 'gfx', 'smoke']}},
        required: ['scope'],
      },
    },
    {
      name: 'settings_set',
      description: '修改运行设置（同一套校验；写 admin_audit，actor=mcp）。',
      inputSchema: {
        type: 'object',
        properties: {
          scope: {type: 'string', enum: ['npc', 'screen', 'gfx', 'smoke']},
          value: {type: 'object', description: '完整设置对象（不是补丁）'},
        },
        required: ['scope', 'value'],
      },
    },
    {
      name: 'audit_tail',
      description: '最近的后台操作审计（含 MCP 自己的写入）。',
      inputSchema: {type: 'object', properties: {limit: {type: 'number'}}},
    },
  ]

  const handlers = {
    feedback_list: feedbackList,
    feedback_get: ({id}) => feedbackGet(id),
    feedback_reply: feedbackReply,
    feedback_set_status: feedbackSetStatus,
    feedback_stats: ({days}) => feedbackStats(days),
    pending_messages: pendingMessages,
    site_stats: () => siteStats(),
    users_search: usersSearch,
    settings_get: settingsGet,
    settings_set: settingsSet,
    audit_tail: auditTail,
  }

  return async function mcpRoute(request) {
    if (request.method === 'GET') return json({ok: true, server: SERVER_INFO})
    if (request.method !== 'POST') return json({error: 'method'}, 405)
    const open = !token()
    // 未配置令牌时**失败关闭**：宁可 503 也不能让公网匿名调用能写反馈/改设置。
    if (open) {
      return json(
        {jsonrpc: '2.0', id: null, error: {code: -32002, message: 'server not configured: MCP_TOKEN missing'}},
        503,
      )
    }
    if (!authorized(request, token())) {
      return json({jsonrpc: '2.0', id: null, error: {code: -32001, message: 'unauthorized'}}, 401)
    }
    let payload
    try {
      payload = await request.json()
    } catch {
      return rpcError(null, -32700, 'parse error')
    }
    const batch = Array.isArray(payload) ? payload : [payload]
    const replies = []
    for (const message of batch) {
      if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
        replies.push({jsonrpc: '2.0', id: null, error: {code: -32600, message: 'invalid request'}})
        continue
      }
      const {id, method, params} = message
      // 通知没有 id：执行但不回包（spec）。
      const isNotification = id === undefined || id === null
      try {
        if (method === 'initialize') {
          replies.push({
            jsonrpc: '2.0',
            id: id ?? null,
            result: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: {tools: {listChanged: false}},
              serverInfo: SERVER_INFO,
            },
          })
          continue
        }
        if (method === 'notifications/initialized' || method === 'initialized') {
          if (!isNotification) replies.push({jsonrpc: '2.0', id, result: {}})
          continue
        }
        if (method === 'ping') {
          if (!isNotification) replies.push({jsonrpc: '2.0', id, result: {}})
          continue
        }
        if (method === 'tools/list') {
          replies.push({jsonrpc: '2.0', id: id ?? null, result: {tools}})
          continue
        }
        if (method === 'tools/call') {
          const name = params?.name
          const handler = handlers[name]
          if (!handler) throw Object.assign(new Error(`未知工具：${name}`), {code: -32602})
          const args = params?.arguments ?? {}
          const value = await handler(args)
          replies.push({
            jsonrpc: '2.0',
            id: id ?? null,
            result: {content: [{type: 'text', text: clip(value)}]},
          })
          continue
        }
        if (isNotification) continue
        replies.push({
          jsonrpc: '2.0',
          id,
          error: {code: -32601, message: `method not found: ${method}`},
        })
      } catch (error) {
        if (isNotification) continue
        replies.push({
          jsonrpc: '2.0',
          id: id ?? null,
          result: {isError: true, content: [{type: 'text', text: `错误：${error.message}`}]},
        })
      }
    }
    if (!replies.length) return new Response(null, {status: 202})
    return json(Array.isArray(payload) ? replies : replies[0])
  }
}
