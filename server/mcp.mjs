/**
 * 网上桂林 MCP 服务（`POST /mcp`，JSON-RPC 2.0，无状态）。
 *
 * 设计约束：
 * 1. **无会话**。每个 HTTP 请求独立处理，不保存 McpServer 实例——网关是多进程/多副本，
 *    有状态传输会在滚动更新时断开。
 * 2. **鉴权前置**。除 `initialize` / `tools/list` / `ping` 外所有调用都要 Bearer 令牌；
 *    令牌只从 `MCP_TOKEN` 环境变量读，不回显、不落日志。未配置时**失败关闭**（503）。
 * 3. **写操作复用站点规则**。反馈状态机、设置校验、LangBot 推送都走站点既有实现，
 *    MCP 不另立一套，也不吞掉副作用。
 * 4. **审计**。回复、改状态、改设置都写 `admin_audit`，actor 固定为 `mcp`。
 */
import {randomUUID, timingSafeEqual} from 'node:crypto'
import {edges, appealEdges, APPEAL, TERMINAL_STATUSES, labels} from '../lib/feedback-contract.ts'
import {notifyFeedback} from '../lib/feedback-webhook.ts'
import {bucketStats} from './bucket.mjs'
import {validNpc, npcDefaults} from '../lib/npc.ts'
import {validScreenUpdate, normalizeScreen} from '../lib/square-screen.ts'
import {validGfx, gfxDefaults} from '../lib/gfx.ts'
import {validRules, smokeDefaults} from '../lib/smoke.ts'

const PROTOCOL_VERSION = '2024-11-05'
const SERVER_INFO = {name: 'glol', version: '1.0.0'}
const MAX_TOOL_TEXT = 24000
/** 请求体与批量上限：认证用户也不该能把进程内存吃满或占住事件循环。 */
const MAX_BODY_BYTES = 512 * 1024
const MAX_BATCH = 20
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
  })
const rpcError = (id, code, message) => json({jsonrpc: '2.0', id: id ?? null, error: {code, message}})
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

/** ILIKE 里 `%`/`_` 是通配符，用户输入必须转义，否则搜 `%` 会命中全部行。 */
const likeNeedle = (raw, max = 80) => {
  const escaped = String(raw).slice(0, max).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
  return `%${escaped}%`
}

const STATUS_LABEL = status => labels[status] ?? status

/** 业务性拒绝（参数不对、状态不允许）：不写 error 日志，避免正常拒绝刷屏。 */
class ToolError extends Error {}

/** 运行期故障（库挂了、SQL 错了）才算 error 日志。 */

export function createMcpRoute({pool, live, invalidateScreen = () => {}, webhookEnv = () => ({})}) {
  const token = () => process.env.MCP_TOKEN || ''

  // ---- 数据查询 -------------------------------------------------------

  async function feedbackStats(days = 7) {
    const since = Math.max(1, Math.min(365, Number(days) || 7))
    // 一条 SQL 出全部数字：两次查询各有自己的快照，并发提交会让细分和总数互相矛盾。
    const {rows} = await pool.query(
      `WITH windowed AS (
         SELECT status, kind FROM feedback WHERE created_at > unixepoch() - $1 * 86400
       )
       SELECT
         (SELECT count(*)::int FROM windowed) AS total,
         (SELECT count(*)::int FROM windowed WHERE status IN ('submitted','approved','need_info')) AS inbox,
         (SELECT count(*)::int FROM feedback_messages WHERE created_at > unixepoch() - $1 * 86400) AS messages,
         (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
            FROM (SELECT status, count(*)::int AS n FROM windowed GROUP BY 1) s) AS by_status,
         (SELECT coalesce(jsonb_object_agg(kind, n), '{}'::jsonb)
            FROM (SELECT kind, count(*)::int AS n FROM windowed GROUP BY 1) k) AS by_kind`,
      [since],
    )
    const row = rows[0]
    return {
      days: since,
      by_status: row.by_status,
      by_kind: row.by_kind,
      totals: {total: row.total, inbox: row.inbox, messages: row.messages},
    }
  }

  async function siteStats() {
    const {rows} = await pool.query(
      `SELECT count(*)::int AS users_total,
              count(*) FILTER (WHERE verified=1)::int AS users_verified,
              count(*) FILTER (WHERE created_at>=unixepoch()-86400)::int AS users_new_24h,
              count(*) FILTER (WHERE banned_at<>0)::int AS users_banned,
              (SELECT count(*)::int FROM feedback WHERE status IN ('submitted','approved','need_info')) AS feedback_inbox
       FROM users`,
    )
    let presence = null
    try {
      presence = (await live?.()) ?? null
    } catch {
      presence = null
    }
    return {...rows[0], live: presence}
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
      args.push(likeNeedle(q))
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
    if (!row) throw new ToolError('没有这个编号的反馈')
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
      // 图片本体要管理员会话才能取（/api/feedback/<id>/photos/<n>），这里给清单 + 取图路径，
      // 不要让人以为工具返回了图片。
      photos: photos.map(photo => ({...photo, url: `/api/feedback/${row.id}/photos/${photo.n}`})),
      events,
      messages,
      view,
    }
  }

  /** 校验一次状态转移是否合法。站点状态机是唯一权威，MCP 不另立一套。 */
  function assertTransition(detail, target) {
    if (!target) throw new ToolError('缺少目标状态')
    if (detail.status === target) return false
    const table = detail.kind === APPEAL ? appealEdges : edges
    const allowed = table[detail.status] ?? []
    if (!allowed.includes(target)) {
      throw new ToolError(
        `状态 ${detail.status}（${STATUS_LABEL(detail.status)}）不能直接变成 ${target}；可选：${allowed.join('/') || '无'}`,
      )
    }
    return true
  }

  /**
   * 解封必须走 `admin/appeal-resolve`（先让联机服放人，再落库）。
   * MCP 直接把申诉写成 `unbanned` 只会让工单看起来结案、玩家仍在封禁里。
   */
  function assertNotUnban(detail, target) {
    if (detail.kind === APPEAL && target === 'unbanned') {
      throw new ToolError('解封不能只改反馈状态：请用后台「一键解封并回复申诉」，它才会真正让联机服放人')
    }
  }

  /** 状态变化后推给 LangBot 插件（替代插件轮询）。推送失败不影响主流程。 */
  function pushStatus(detail, status) {
    try {
      notifyFeedback(
        {...webhookEnv(), ...process.env},
        {
          id: detail.id,
          kind: detail.kind,
          title: detail.title,
          body: detail.body,
          status,
          updated_at: Math.floor(Date.now() / 1000),
          submitter_nickname: detail.nickname,
          submitter_uid: detail.uid,
        },
      )
    } catch {
      /* 推送永远不该拖垮写操作 */
    }
  }

  async function feedbackReply({id, body, author = '协调人', close, status, message, request_id}) {
    const text = String(body ?? '').trim()
    if (!text) throw new ToolError('回复内容不能为空')
    if (text.length > 1000) throw new ToolError('回复内容最多 1000 字')
    const detail = await feedbackGet(id)
    if (TERMINAL_STATUSES.includes(detail.status))
      throw new ToolError(`这条反馈已经是终态（${detail.status}），不能再回复`)
    if (detail.status === 'draft') throw new ToolError('草稿不能回复')
    const targetStatus = String(close || status || '').trim()
    // 先在写任何东西之前校验目标状态：否则「回复成功、改状态非法」时回复已落库，
    // 工具却返回错误，调用方重试会变成玩家收到两条一样的回复。
    if (targetStatus) {
      assertTransition(detail, targetStatus)
      assertNotUnban(detail, targetStatus)
    }
    const note = targetStatus
      ? String(message ?? '').trim() || `管理员通过 MCP 标记为 ${STATUS_LABEL(targetStatus)}`
      : ''
    if (note.length > 2000) throw new ToolError('说明最多 2000 字')
    // request_id 让重试幂等：网络超时重发不会再多出一条一样的回复。
    const source = request_id ? `mcp:${String(request_id).slice(0, 64)}` : `mcp:${randomUUID()}`
    const client = await pool.connect()
    let changed = false
    try {
      await client.query('BEGIN')
      // 行锁 + 事务内复查：读到状态到插入回复之间，别的进程可能刚把它关掉。
      const {rows: locked} = await client.query('SELECT status FROM feedback WHERE id=$1 FOR UPDATE', [detail.id])
      const current = locked[0]
      if (!current) throw new ToolError('没有这个编号的反馈')
      if (TERMINAL_STATUSES.includes(current.status) || current.status === 'draft') {
        throw new ToolError(`这条反馈现在是 ${current.status}，不能回复`)
      }
      const {rowCount: inserted} = await client.query(
        `INSERT INTO feedback_messages(feedback_id,author_kind,author_name,body,source,relayed_at)
         VALUES($1,'agent',$2,$3,$4,unixepoch()) ON CONFLICT(feedback_id,source) DO NOTHING`,
        [detail.id, String(author).slice(0, 20), text, source],
      )
      if (targetStatus && current.status !== targetStatus) {
        const {rowCount} = await client.query(
          `UPDATE feedback SET status=$1, updated_at=unixepoch(),
                  submitted_at=CASE WHEN status='draft' THEN unixepoch() ELSE submitted_at END
           WHERE id=$2 AND status=$3`,
          [targetStatus, detail.id, current.status],
        )
        if (!rowCount) throw new ToolError('状态已被其他操作改动，请重新读取后再试')
        await client.query('INSERT INTO feedback_events(feedback_id,status,message) VALUES($1,$2,$3)', [
          detail.id,
          targetStatus,
          note,
        ])
        changed = true
      }
      await client.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp','feedback.reply','feedback',$1,$2)`,
        [detail.id, JSON.stringify({chars: text.length, author, deduped: !inserted, status: targetStatus || null})],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
    if (changed) pushStatus(detail, targetStatus)
    return {
      ok: true,
      id: detail.id,
      replied: true,
      status_after: changed ? targetStatus : detail.status,
    }
  }

  async function feedbackSetStatus({id, status, message}) {
    const target = String(status ?? '').trim()
    if (!target) throw new ToolError('缺少目标状态')
    const detail = await feedbackGet(id)
    if (!assertTransition(detail, target)) return {ok: true, id: detail.id, status: target, changed: false}
    assertNotUnban(detail, target)
    const note = String(message ?? '').trim() || `管理员通过 MCP 标记为 ${STATUS_LABEL(target)}`
    if (note.length > 2000) throw new ToolError('说明最多 2000 字')
    const client = await pool.connect()
    let from = detail.status
    try {
      await client.query('BEGIN')
      const {rows: locked} = await client.query('SELECT status FROM feedback WHERE id=$1 FOR UPDATE', [detail.id])
      const current = locked[0]
      if (!current) throw new ToolError('没有这个编号的反馈')
      // 并发下别人已经改成目标状态：不报错、不重复写事件，结果一致就算成功。
      if (current.status === target) {
        await client.query('ROLLBACK')
        return {ok: true, id: detail.id, status: target, changed: false}
      }
      from = current.status
      const {rowCount} = await client.query(
        `UPDATE feedback SET status=$1, updated_at=unixepoch(),
                submitted_at=CASE WHEN status='draft' THEN unixepoch() ELSE submitted_at END
         WHERE id=$2 AND status=$3`,
        [target, detail.id, current.status],
      )
      if (!rowCount) throw new ToolError('状态已被其他操作改动，请重新读取后再试')
      await client.query('INSERT INTO feedback_events(feedback_id,status,message) VALUES($1,$2,$3)', [
        detail.id,
        target,
        note,
      ])
      await client.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp','feedback.status','feedback',$1,$2)`,
        [detail.id, JSON.stringify({from: current.status, to: target})],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
    pushStatus(detail, target)
    return {ok: true, id: detail.id, from, status: target, changed: true}
  }

  async function usersSearch({q, limit = 20}) {
    const take = Math.max(1, Math.min(50, Number(limit) || 20))
    const needle = String(q ?? '').trim()
    if (!needle) throw new ToolError('缺少查询内容（支持 UID / 昵称 / 邮箱）')
    const asUid = /^\d{1,10}$/.test(needle) ? Number(needle) : null
    const {rows} = await pool.query(
      `SELECT id,uid,nickname,email,verified,role,created_at,banned_at,ban_reason,
              (SELECT count(*)::int FROM feedback f WHERE f.user_id=users.id) AS feedback_count
       FROM users
       WHERE ($1::bigint IS NOT NULL AND uid=$1) OR nickname ILIKE $2 OR email ILIKE $2
       ORDER BY created_at DESC LIMIT $3`,
      [asUid, likeNeedle(needle, 60), take],
    )
    return {items: rows}
  }

  async function settingsGet({scope}) {
    const name = String(scope ?? '').trim()
    if (name === 'npc') {
      const {rows} = await pool.query('SELECT settings FROM npc_settings WHERE singleton')
      const stored = rows[0]?.settings
      return {scope: 'npc', value: validNpc(stored) ? stored : npcDefaults}
    }
    if (name === 'screen' || name === 'gfx' || name === 'smoke') {
      const action = name === 'screen' ? 'screen.settings' : name === 'gfx' ? 'gfx.settings' : 'smoke.settings'
      const {rows} = await pool.query(
        'SELECT detail, created_at FROM admin_audit WHERE action=$1 ORDER BY id DESC LIMIT 1',
        [action],
      )
      const detail = rows[0]?.detail
      // 与站点读接口同一兜底：大屏 normalize、画质过校验、烟雾补 catalogVersion 与新增品牌。
      const value =
        name === 'screen'
          ? normalizeScreen(detail ? {...detail, updatedAt: Number(rows[0].created_at) * 1000} : null)
          : name === 'gfx'
            ? validGfx(detail)
              ? detail
              : gfxDefaults
            : detail?.catalogVersion === 2
              ? detail
              : {
                  ...(detail ?? smokeDefaults),
                  // 旧版只可能存原始六个品牌；补上新默认，否则会被当成已迁移、永久缺品牌。
                  brands: [...(detail?.brands ?? []), ...smokeDefaults.brands.slice(6)],
                  catalogVersion: 2,
                }
      return {scope: name, value, updated_at: rows[0]?.created_at ?? null}
    }
    throw new ToolError('scope 只支持 npc / screen / gfx / smoke')
  }

  /** 写设置：audit + 写入必须同一事务，避免审计和生效状态对不上。 */
  async function writeSetting(action, targetType, detail) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
         VALUES('mcp',$1,$2,'settings',$3)`,
        [action, targetType, JSON.stringify(detail)],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  }

  async function settingsSet({scope, value}) {
    const name = String(scope ?? '').trim()
    if (!value || typeof value !== 'object') throw new ToolError('value 必须是对象')
    if (name === 'npc') {
      if (!validNpc(value)) throw new ToolError('NPC 设置校验失败')
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(
          'insert into npc_settings(singleton,settings) values(true,$1) on conflict(singleton) do update set settings=excluded.settings',
          [value],
        )
        // 站点自己的 npcAdmin 不写审计；MCP 是外部入口，留痕便于回溯是谁改的。
        await client.query(
          `INSERT INTO admin_audit(actor_id,action,target_type,target_id,detail)
           VALUES('mcp','npc.settings','npc','settings',$1)`,
          [JSON.stringify(value)],
        )
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    } else if (name === 'screen') {
      if (!validScreenUpdate(value)) throw new ToolError('广场大屏设置校验失败')
      await writeSetting('screen.settings', 'square-screen', value)
      // 站点读大屏有 5 秒进程内缓存（readScreen）。写完必须主动失效，
      // 否则通过 MCP 改的开关机最多要等 5 秒才在广场上生效。
      invalidateScreen()
    } else if (name === 'gfx') {
      if (!validGfx(value)) throw new ToolError('画质设置校验失败')
      await writeSetting('gfx.settings', 'gfx', value)
    } else if (name === 'smoke') {
      if (!validRules(value)) throw new ToolError('烟雾设置校验失败')
      await writeSetting('smoke.settings', 'smoke', {...value, catalogVersion: 2})
    } else {
      throw new ToolError('scope 只支持 npc / screen / gfx / smoke')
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
         -- 已结案的反馈不该再进待处理队列：站点 bridge/pending 也是这么过滤的。
         AND f.status NOT IN ('draft','live','resolved','rejected','duplicate','unbanned','upheld')
       ORDER BY m.id DESC LIMIT $1`,
      [take],
    )
    return {items: rows}
  }

  // ---- 全量数据（只读） -------------------------------------------------
  // 这一段只读：不写库、不改状态。写库的工具仍然是 feedback_* / settings_set。
  // 目标是「站点里有什么就能查到什么」——65 张表不可能一个表一个工具，所以给
  // 目录（db_tables）、结构（db_schema）和受限的只读查询（db_query），再配运维/运营汇总。

  /** 凭据类列一律打码：这里给的是「看数据」，不是「拿密码」。 */
  const SECRET_COLUMN = /(?:^|_)(?:salt|digest|password|passwd|token|secret|api_key|access_key|private_key)$/i
  // 单个字段先截断：FETCH 限的是行数，不限值大小，一列 50 MB 的 text 照样能把进程撑爆。
  const MAX_CELL_CHARS = 4000
  const MAX_RESULT_CHARS = 200_000
  const maskRow = row => {
    const out = {}
    for (const [key, value] of Object.entries(row)) {
      if (SECRET_COLUMN.test(key) && value !== null && value !== '') {
        out[key] = '***'
        continue
      }
      out[key] =
        typeof value === 'string' && value.length > MAX_CELL_CHARS
          ? `${value.slice(0, MAX_CELL_CHARS)}…（共 ${value.length} 字符，已截断）`
          : value
    }
    return out
  }
  const quoteIdent = name => `"${String(name).replace(/"/g, '""')}"`

  // 公网令牌一旦泄露，也不该能靠刷请求把连接池打满或把库压死：
  // 单进程 60 秒内 240 次调用封顶，只读查询同时最多 3 条。
  const RATE_WINDOW_MS = 60_000
  const RATE_MAX = 240
  const MAX_DB_INFLIGHT = 3
  let rateHits = []
  let dbInFlight = 0
  function takeQuota() {
    const now = Date.now()
    rateHits = rateHits.filter(at => now - at < RATE_WINDOW_MS)
    if (rateHits.length >= RATE_MAX) return false
    rateHits.push(now)
    return true
  }
  // 只读事务挡得住写，但挡不住「读文件 / 连别的库 / 杀会话 / 占锁」这类副作用函数。
  // 正则跑在去掉反斜杠的文本上，避免 `pg_read_fil\0065` 这种拼写绕过。
  const UNSAFE_SQL =
    /\b(pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|dblink|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|set_config|pg_rotate_logfile|pg_advisory_xact_lock|pg_advisory_xact_lock_shared|pg_advisory_unlock|pg_advisory_unlock_all|pg_advisory_unlock_shared|pg_try_advisory_lock|pg_try_advisory_lock_shared|pg_advisory_lock|pg_advisory_lock_shared)\b/i

  // 凭据列：查询里点名就拒绝。按输出列名打码挡不住 `select digest as x` / `row_to_json(users)`，
  // 所以这里要求 SQL 本身不出现这些列（`select *` 仍然可以，靠输出打码兜住）。
  const CREDENTIAL_IDENT =
    /\b(salt|digest|password|passwd|password_hash|token|secret|api_key|access_key|private_key)\b/i

  /**
   * 语句分隔符检测：带引号的字符串、标识符和注释里的分号不是分隔符，
   * 直接 `text.includes(';')` 会把 `where body like '%;%'` 这种正常查询判死。
   */
  function hasStatementSeparator(sql) {
    let quote = null
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i]
      if (quote) {
        if (ch === quote) {
          if (sql[i + 1] === quote) i++
          else quote = null
        }
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch
        continue
      }
      if (ch === '-' && sql[i + 1] === '-') {
        const end = sql.indexOf('\n', i)
        if (end === -1) return false
        i = end
        continue
      }
      if (ch === '/' && sql[i + 1] === '*') {
        const end = sql.indexOf('*/', i + 2)
        if (end === -1) return false
        i = end + 1
        continue
      }
      if (ch === ';') return true
    }
    return false
  }

  async function dbTables({q, exact = false} = {}) {
    const needle = q ? likeNeedle(q) : null
    const {rows} = await pool.query(
      `SELECT c.relname AS table,
              (SELECT count(*)::int FROM information_schema.columns col
                WHERE col.table_schema = 'public' AND col.table_name = c.relname) AS columns,
              c.reltuples::bigint AS est_rows,
              pg_total_relation_size(c.oid)::bigint AS bytes,
              obj_description(c.oid, 'pg_class') AS note
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','p','m')
          ${needle ? 'AND c.relname ILIKE $1' : ''}
        ORDER BY pg_total_relation_size(c.oid) DESC`,
      needle ? [needle] : [],
    )
    // 精确行数要逐表 count(*)：表名来自系统目录，不是用户输入。
    if (exact) {
      for (const row of rows) {
        // bigint：int4 在 21 亿行时溢出，精确计数不能只在中小表上正确。
        const {
          rows: [count],
        } = await pool.query(`SELECT count(*)::bigint AS n FROM public.${quoteIdent(row.table)}`)
        row.exact_rows = count.n
      }
    }
    return {count: rows.length, tables: rows}
  }

  async function dbSchema({table} = {}) {
    const name = String(table ?? '').trim()
    if (!name) throw new ToolError('请给 table（先调用 db_tables 找表名）')
    // 存在性检查、列、索引、外键必须在同一个可重复读快照里：部署迁移改表结构时，
    // 分开查会拿到「表还在、列没了」这种混合版本。
    const client = await pool.connect()
    let columns, indexes, foreign
    try {
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      await client.query("SET LOCAL statement_timeout = '5000'")
      const {rows: found} = await client.query(
        `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
        [name],
      )
      if (!found.length) throw new ToolError(`没有这张表：${name}`)
      columns = await client.query(
        `SELECT column_name, data_type, is_nullable, column_default, character_maximum_length
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1
          ORDER BY ordinal_position`,
        [name],
      )
      indexes = await client.query(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1`,
        [name],
      )
      foreign = await client.query(
        `SELECT kcu.column_name, ccu.table_name AS references_table, ccu.column_name AS references_column
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
           JOIN information_schema.constraint_column_usage ccu
             ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
          WHERE tc.table_schema = 'public' AND tc.table_name = $1 AND tc.constraint_type = 'FOREIGN KEY'`,
        [name],
      )
      await client.query('COMMIT')
    } catch (error) {
      try {
        await client.query('ROLLBACK')
      } catch {}
      throw error
    } finally {
      client.release()
    }
    return {
      table: name,
      columns: columns.rows,
      indexes: indexes.rows.map(r => r.indexdef),
      foreign_keys: foreign.rows,
    }
  }

  /**
   * 只读查询。用户 SQL 原样交给 Postgres（不拼接、不改写），靠三层约束兜住：
   * 1. 单条语句（拒绝中途的分号）；
   * 2. `BEGIN TRANSACTION READ ONLY`——写库语句直接被库拒绝（SQLSTATE 25006）；
   * 3. 游标 `FETCH n+1`——行数在服务端截断，不会把整表拉进内存。
   */
  async function dbQuery({sql, max_rows = 200} = {}) {
    const text = String(sql ?? '')
      .trim()
      .replace(/;\s*$/, '')
    if (!text) throw new ToolError('sql 不能为空')
    if (text.length > 8000) throw new ToolError('sql 太长（上限 8000 字符）')
    if (hasStatementSeparator(text)) throw new ToolError('一次只能跑一条语句')
    // PostgreSQL 的 Unicode 转义标识符（U&"..."）能把禁用的函数名拼出来，正则匹配不到。
    if (/U&/i.test(text)) throw new ToolError('不支持 Unicode 转义标识符')
    const head = text
      .replace(/^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, '')
      .slice(0, 8)
      .toUpperCase()
    if (!/^(SELECT|WITH|TABLE|VALUES)/.test(head)) throw new ToolError('只允许只读查询：SELECT / WITH / TABLE / VALUES')
    const flattened = text.replace(/\\/g, '')
    if (UNSAFE_SQL.test(flattened)) throw new ToolError('查询里出现了不允许的函数（读文件/连库/杀会话/占锁这类）')
    if (CREDENTIAL_IDENT.test(text)) throw new ToolError('凭据列（salt/digest/token/secret 等）不允许查询')
    if (dbInFlight >= MAX_DB_INFLIGHT) throw new ToolError('并发只读查询已达上限，请稍后重试')
    const take = Math.max(1, Math.min(1000, Number(max_rows) || 200))
    dbInFlight += 1
    let client
    try {
      client = await pool.connect()
      await client.query('BEGIN TRANSACTION READ ONLY')
      await client.query("SET LOCAL statement_timeout = '5000'")
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '20000'")
      await client.query(`DECLARE mcp_cursor NO SCROLL CURSOR FOR ${text}`)
      const {rows} = await client.query(`FETCH ${take + 1} FROM mcp_cursor`)
      await client.query('CLOSE mcp_cursor')
      await client.query('COMMIT')
      const sliced = rows.slice(0, take)
      // 再按总字节收口：慢网络下 1000 行大 JSON 一样会撑爆会话上下文。
      const kept = []
      let size = 0
      for (const row of sliced.map(maskRow)) {
        const rowSize = JSON.stringify(row).length
        if (kept.length && size + rowSize > MAX_RESULT_CHARS) break
        kept.push(row)
        size += rowSize
      }
      const truncated = rows.length > take || kept.length < sliced.length
      return {count: kept.length, truncated, rows: kept}
    } catch (error) {
      try {
        await client?.query('ROLLBACK')
      } catch {}
      if (error?.code === '25006') throw new ToolError('只读：这条语句试图写库')
      if (error?.code === '57014') throw new ToolError('查询超过 5 秒被取消，请加过滤条件或先聚合')
      throw error
    } finally {
      dbInFlight -= 1
      client?.release()
    }
  }

  /**
   * 联机服实时状态（运维）。rt 的 /admin/state 一次给 160 KB 以上（玩家/事件/聊天/活动），
   * 直接返回会把会话撑爆，所以按 section 取、按 limit 截，并默认去掉 ip / 设备指纹。
   */
  async function liveStatus({sections = 'server,players', limit = 20, include_identity = false} = {}) {
    const token = process.env.RT_ADMIN_TOKEN
    if (!token) throw new ToolError('RT_ADMIN_TOKEN 未配置，读不到联机服状态')
    // 内部地址只从部署配置来：本仓库公开发布，不能把集群主机名写进源码（AGENTS.md 仓库边界）。
    const base = process.env.RT_INTERNAL_URL
    if (!base) throw new ToolError('RT_INTERNAL_URL 未配置，读不到联机服状态')
    const response = await fetch(`${base}/admin/state`, {
      headers: {'X-Admin-Token': token},
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    })
    if (!response.ok) throw new ToolError(`联机服返回 ${response.status}`)
    const body = await response.json()
    const take = Math.max(1, Math.min(200, Number(limit) || 20))
    const wanted = String(sections)
      .split(',')
      .map(section => section.trim())
      .filter(Boolean)
    const out = {}
    for (const section of wanted) {
      const value = body?.[section]
      if (section === 'server') {
        out.server = value ?? null
        continue
      }
      if (!Array.isArray(value)) {
        if (value !== undefined) out[section] = value
        continue
      }
      // 只有显式 true 才给身份字段：字符串 "false" 在 JS 里是真值，不能直接拿它判。
      const withIdentity = include_identity === true
      const rowsInSection = withIdentity
        ? value
        : value.filter(row => !String(row?.type ?? '').includes('session-device'))
      out[section] = {
        total: rowsInSection.length,
        items: rowsInSection.slice(0, take).map(row => {
          const copy = {...row}
          if (!withIdentity) {
            // rt 用 id 表示会话/槽位标识，和 sessionId 是同一件事，一起删。
            // ua 也是设备指纹的一部分，默认一样不给。
            for (const key of ['ip', 'nodeIp', 'fp', 'sessionId', 'id', 'value', 'ua']) delete copy[key]
          }
          return copy
        }),
      }
    }
    return out
  }

  async function dbStats() {
    const {
      rows: [size],
    } = await pool.query(
      `SELECT pg_size_pretty(pg_database_size(current_database())) AS size,
              pg_database_size(current_database())::bigint AS bytes,
              current_setting('max_connections')::int AS max_connections`,
    )
    const [connections, biggest, slow, locks, statements] = await Promise.all([
      pool.query(
        `SELECT coalesce(state, 'unknown') AS state, count(*)::int AS n
           FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1 ORDER BY 2 DESC`,
      ),
      pool.query(
        `SELECT c.relname AS table, c.reltuples::bigint AS est_rows,
                pg_size_pretty(pg_total_relation_size(c.oid)) AS size,
                pg_total_relation_size(c.oid)::bigint AS bytes,
                s.n_dead_tup::bigint AS dead_rows, s.last_autovacuum
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
          WHERE n.nspname = 'public' AND c.relkind IN ('r','p','m')
          ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 12`,
      ),
      pool.query(
        `SELECT pid, round(extract(epoch FROM (now() - query_start))::numeric, 1) AS seconds,
                state, left(query, 160) AS query
           FROM pg_stat_activity
          WHERE datname = current_database() AND state <> 'idle' AND query_start < now() - interval '10 seconds'
          ORDER BY query_start LIMIT 10`,
      ),
      pool.query(`SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`),
      pool
        .query(
          `SELECT left(query, 160) AS query,
                  sum(calls)::bigint AS calls,
                  round(sum(total_exec_time)::numeric, 1) AS total_ms,
                  round(avg(mean_exec_time)::numeric, 1) AS mean_ms,
                  round(max(max_exec_time))::int AS max_ms
             FROM pg_stat_statements
            WHERE query NOT ILIKE '%pg_stat_statements%'
            GROUP BY 1
            ORDER BY 3 DESC NULLS LAST LIMIT 10`,
        )
        .catch(() => ({rows: null, unavailable: true})),
    ])
    return {
      database: size,
      connections: connections.rows,
      waiting_locks: locks.rows[0]?.waiting ?? 0,
      biggest_tables: biggest.rows,
      slow_queries: slow.rows,
      statement_stats: statements.rows ?? 'pg_stat_statements 未安装',
    }
  }

  async function opsStatus({storage = true} = {}) {
    const memory = process.memoryUsage()
    const [
      {
        rows: [db],
      },
      {
        rows: [queues],
      },
      bucket,
    ] = await Promise.all([
      pool.query(
        `SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size,
                (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections,
                (SELECT count(*)::int FROM pg_locks WHERE NOT granted) AS waiting_locks,
                (SELECT count(*)::int FROM pg_stat_activity
                  WHERE datname = current_database() AND state <> 'idle'
                    AND query_start < now() - interval '10 seconds') AS slow_queries`,
      ),
      pool.query(
        `SELECT (SELECT count(*)::int FROM feedback_mail) AS bridge_queue,
                (SELECT count(*)::int FROM feedback_messages
                  WHERE relayed_at IS NULL AND author_kind <> 'agent') AS unrelayed_messages,
                (SELECT count(*)::int FROM feedback WHERE status IN ('submitted','approved','need_info')) AS feedback_inbox,
                (SELECT count(*)::int FROM mp_sessions WHERE left_at IS NULL AND last_seen > now() - interval '5 minutes') AS players_online,
                (SELECT count(*)::int FROM rate_limits WHERE until > unixepoch()) AS rate_limited_keys`,
      ),
      storage && process.env.S3_ENDPOINT ? bucketStats(process.env.S3_ENDPOINT).catch(() => null) : null,
    ])
    let presence = null
    try {
      presence = (await live?.()) ?? null
    } catch {
      presence = null
    }
    return {
      runtime: {
        pid: process.pid,
        uptime_s: Math.round(process.uptime()),
        node: process.version,
        rss_mb: Number((memory.rss / 1048576).toFixed(1)),
        heap_used_mb: Number((memory.heapUsed / 1048576).toFixed(1)),
        build: process.env.BUILD_SHA || process.env.GIT_SHA || null,
      },
      database: db,
      queues,
      presence,
      storage: bucket ?? 'S3_ENDPOINT 未配置或读取失败',
    }
  }

  /** 运营概览：同一窗口内的用户、活跃、经济、反馈、在线，一次快照。 */
  async function businessStats({days = 1} = {}) {
    const window = Math.max(1, Math.min(90, Number(days) || 1))
    const {rows} = await pool.query(
      `WITH span AS (SELECT ($1::int * 86400) AS seconds)
       SELECT
         (SELECT count(*)::int FROM users) AS users_total,
         (SELECT count(*)::int FROM users WHERE created_at >= unixepoch() - (SELECT seconds FROM span)) AS users_new,
         -- 与窗口有重叠就算活跃：窗口开始前进来、窗口内还在线的也要算，否则会低报。
         (SELECT count(DISTINCT uid)::int FROM mp_sessions
           WHERE joined_at <= now()
             AND coalesce(left_at, now()) >= now() - ((SELECT seconds FROM span) || ' seconds')::interval) AS players_active,
         (SELECT coalesce(sum(balance), 0)::bigint FROM player_wallets) AS money_total,
         (SELECT count(*)::int FROM player_ledger_txns
           WHERE created_at >= unixepoch() - (SELECT seconds FROM span)) AS ledger_txns,
         (SELECT coalesce(sum(delta), 0)::bigint FROM player_ledger_txns
           WHERE created_at >= unixepoch() - (SELECT seconds FROM span)) AS money_flow,
         (SELECT count(*)::int FROM feedback
           WHERE created_at >= unixepoch() - (SELECT seconds FROM span)) AS feedback_new,
         (SELECT count(*)::int FROM feedback WHERE status IN ('submitted','approved','need_info')) AS feedback_inbox,
         (SELECT coalesce(sum(online), 0)::int FROM mp_online_hour
           WHERE ts > now() - ((SELECT seconds FROM span) || ' seconds')::interval) AS player_hours,
         (SELECT count(*)::int FROM fishing_catches
           WHERE caught_at > now() - ((SELECT seconds FROM span) || ' seconds')::interval) AS fishing_catches,
         -- mp_cheat_events.at 存的是毫秒，和 unixepoch() 的秒直接比会把旧事件全算进来。
         (SELECT count(*)::int FROM mp_cheat_events
           WHERE at >= (extract(epoch FROM now()) * 1000)::bigint - (SELECT seconds FROM span) * 1000) AS cheat_events
       FROM span`,
      [window],
    )
    const row = rows[0]
    let presence = null
    try {
      presence = (await live?.()) ?? null
    } catch {
      presence = null
    }
    return {days: window, ...row, live: presence}
  }

  async function storageStats({prefix, limit = 20000} = {}) {
    const endpoint = process.env.S3_ENDPOINT
    if (!endpoint) throw new ToolError('S3_ENDPOINT 未配置，读不到对象存储')
    const capped = Math.max(1, Math.min(20000, Number(limit) || 20000))
    return bucketStats(endpoint, undefined, {prefix: prefix ? String(prefix) : '', limit: capped})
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
      description: '取单条反馈的全部信息：正文、照片清单、状态时间线、对话记录、游戏视角、工单与 PR。',
      inputSchema: {
        type: 'object',
        properties: {id: {type: 'string', description: '反馈编号（UUID）'}},
        required: ['id'],
      },
    },
    {
      name: 'feedback_reply',
      description: '以协调人身份回复反馈；可选 close/status 一并改状态。传 request_id 可让重试幂等。',
      inputSchema: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          body: {type: 'string', description: '回复内容，最多 1000 字'},
          author: {type: 'string', description: '显示名，默认「协调人」'},
          close: {type: 'string', description: '回复后要改成的状态，如 live / rejected / duplicate'},
          status: {type: 'string', description: '同 close，二者取其一'},
          message: {type: 'string', description: '状态说明（写进时间线），最多 2000 字'},
          request_id: {type: 'string', description: '幂等键：同一次重试请复用'},
        },
        required: ['id', 'body'],
      },
    },
    {
      name: 'feedback_set_status',
      description:
        '按站点状态机改反馈状态（不可跳级；事件会进时间线，need_info/live 等会触发给玩家的邮件）。封禁申诉的解封不走这里。',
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
    {
      name: 'db_tables',
      description:
        '站点数据库目录：全部业务表、列数、行数估计、占用大小。不知道数据在哪张表时先调这个，再用 db_schema / db_query。exact=true 会逐表精确计数（慢）。',
      inputSchema: {
        type: 'object',
        properties: {
          q: {type: 'string', description: '按表名过滤'},
          exact: {type: 'boolean', description: '是否精确 count(*)，默认 false'},
        },
      },
    },
    {
      name: 'db_schema',
      description: '单表结构：列名/类型/可空/默认值、索引、外键。',
      inputSchema: {
        type: 'object',
        properties: {table: {type: 'string', description: '表名'}},
        required: ['table'],
      },
    },
    {
      name: 'db_query',
      description:
        '只读 SQL 查询（SELECT / WITH / TABLE / VALUES），5 秒超时，行数在服务端截断。凭据类列（salt/digest/password/token/secret）自动打码。',
      inputSchema: {
        type: 'object',
        properties: {
          sql: {type: 'string', description: '单条只读 SQL，不要带结尾分号'},
          max_rows: {type: 'number', description: '最多返回行数，1-1000，默认 200'},
        },
        required: ['sql'],
      },
    },
    {
      name: 'db_stats',
      description: '数据库运维指标：库大小、连接分布、最大的表与死行数、超过 10 秒的慢查询、等待中的锁、最耗时的语句。',
      inputSchema: {type: 'object', properties: {}},
    },
    {
      name: 'ops_status',
      description: '运维总览：进程运行时长/内存、数据库大小与连接、待推送队列与未转发消息、在线玩家、对象存储用量。',
      inputSchema: {
        type: 'object',
        properties: {storage: {type: 'boolean', description: '是否统计对象存储（默认 true）'}},
      },
    },
    {
      name: 'business_stats',
      description:
        '运营概览（默认近 1 天，最长 90 天）：新增用户、活跃玩家、钱包总额与流水、新增反馈与积压、游戏时长、钓鱼次数、作弊事件、当前在线。',
      inputSchema: {type: 'object', properties: {days: {type: 'number'}}},
    },
    {
      name: 'live_status',
      description:
        '联机服实时状态：进程（在线/峰值/内存）、玩家坐标与状态、封禁、事件、聊天、活动。按 sections 选段（server,players,bans,events,chat,activities），limit 截条数；默认不带 IP 和设备指纹。',
      inputSchema: {
        type: 'object',
        properties: {
          sections: {type: 'string', description: '逗号分隔，默认 server,players'},
          limit: {type: 'number', description: '每个列表最多返回多少条，1-200，默认 20'},
          include_identity: {type: 'boolean', description: '是否返回 ip / fp / sessionId，默认 false'},
        },
      },
    },
    {
      name: 'storage_stats',
      description: '对象存储用量：对象数、总字节、按前缀分组的前 12 项。',
      inputSchema: {
        type: 'object',
        properties: {
          prefix: {type: 'string', description: '只看某个前缀，如 fb/'},
          limit: {type: 'number', description: '最多列举多少个对象，默认 20000'},
        },
      },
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
    db_tables: dbTables,
    db_schema: dbSchema,
    db_query: dbQuery,
    db_stats: () => dbStats(),
    ops_status: opsStatus,
    business_stats: businessStats,
    storage_stats: storageStats,
    live_status: liveStatus,
  }

  return async function mcpRoute(request) {
    if (request.method === 'GET') return json({ok: true, server: SERVER_INFO})
    if (request.method !== 'POST') return json({error: 'method'}, 405)
    // 未配置令牌时**失败关闭**：宁可 503 也不能让公网匿名调用能写反馈/改设置。
    if (!token()) {
      return json(
        {jsonrpc: '2.0', id: null, error: {code: -32002, message: 'server not configured: MCP_TOKEN missing'}},
        503,
      )
    }
    if (!authorized(request, token())) {
      return json({jsonrpc: '2.0', id: null, error: {code: -32001, message: 'unauthorized'}}, 401)
    }
    const declared = Number(request.headers.get('content-length') || 0)
    if (declared > MAX_BODY_BYTES) {
      return json({jsonrpc: '2.0', id: null, error: {code: -32003, message: 'request too large'}}, 413)
    }
    let raw
    try {
      raw = await request.text()
    } catch {
      return rpcError(null, -32700, 'parse error')
    }
    if (raw.length > MAX_BODY_BYTES) {
      return json({jsonrpc: '2.0', id: null, error: {code: -32003, message: 'request too large'}}, 413)
    }
    let payload
    try {
      payload = JSON.parse(raw)
    } catch {
      return rpcError(null, -32700, 'parse error')
    }
    const batch = Array.isArray(payload) ? payload : [payload]
    if (batch.length > MAX_BATCH) {
      return json({jsonrpc: '2.0', id: null, error: {code: -32003, message: `batch limit ${MAX_BATCH}`}}, 413)
    }
    const replies = []
    for (const message of batch) {
      if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
        replies.push({jsonrpc: '2.0', id: null, error: {code: -32600, message: 'invalid request'}})
        continue
      }
      const {id, method, params} = message
      // 通知没有 id：按 spec 既不执行也不回包——写操作绝不能靠通知触发。
      if (id === undefined || id === null) continue
      // 配额按「每条 JSON-RPC 调用」计：按 HTTP 请求计的话，一个 20 条的批次能放大 20 倍。
      if (!takeQuota()) {
        replies.push({jsonrpc: '2.0', id, error: {code: -32005, message: 'too many requests'}})
        continue
      }
      try {
        if (method === 'initialize') {
          replies.push({
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: {tools: {listChanged: false}},
              serverInfo: SERVER_INFO,
            },
          })
          continue
        }
        if (method === 'notifications/initialized' || method === 'initialized') {
          replies.push({jsonrpc: '2.0', id, result: {}})
          continue
        }
        if (method === 'ping') {
          replies.push({jsonrpc: '2.0', id, result: {}})
          continue
        }
        if (method === 'tools/list') {
          replies.push({jsonrpc: '2.0', id, result: {tools}})
          continue
        }
        if (method === 'tools/call') {
          const name = params?.name
          const handler = handlers[name]
          if (typeof handler !== 'function') throw new ToolError(`未知工具：${name}`)
          const value = await handler(params?.arguments ?? {})
          replies.push({jsonrpc: '2.0', id, result: {content: [{type: 'text', text: clip(value)}]}})
          continue
        }
        replies.push({jsonrpc: '2.0', id, error: {code: -32601, message: `method not found: ${method}`}})
      } catch (error) {
        // 业务性拒绝（参数/状态不对）是正常结果，不写日志；运行期故障（库挂了、SQL 错了）
        // 必须留在服务端，否则工具反复失败运维完全看不见。
        if (!(error instanceof ToolError)) {
          console.error(`[mcp] ${method}/${params?.name ?? ''} failed:`, error?.code ?? error?.message ?? String(error))
        }
        replies.push({
          jsonrpc: '2.0',
          id,
          result: {isError: true, content: [{type: 'text', text: `错误：${error.message}`}]},
        })
      }
    }
    if (!replies.length) return new Response(null, {status: 202})
    return json(Array.isArray(payload) ? replies : replies[0])
  }
}
