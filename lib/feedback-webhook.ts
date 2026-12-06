/**
 * 反馈出站推送（Webhook）。
 *
 * 站点在反馈状态变化时**主动**把记录 POST 给 LangBot 插件，
 * 取代过去「插件每 120 秒拉一次 /api/bridge/pending」的轮询。
 *
 * 设计要点：
 *  - 这是纯增量模块，只有在配置了 LANGBOT_WEBHOOK_URL 时才会发出请求；
 *    没配置时函数立刻返回，行为与未接入前完全一致。
 *  - 推送失败绝不影响业务主流程：调用点已经 await 过数据库写入，
 *    这里用 fire-and-forget + catch 兜住，饿了就让日志说话。
 *  - 重试一次就够了。插件侧有去重（id + status），重复推送是安全的，
 *    真正危险的是一推送就把用户卡在「提交中」，所以这里不阻塞、不抛错。
 */

export interface FeedbackWebhookRow {
  id: string
  kind?: string | null
  title?: string | null
  body?: string | null
  status?: string | null
  updated_at?: number | null
  submitter_nickname?: string | null
  submitter_uid?: number | null
}

export interface WebhookConfig {
  url: string
  token: string
  timeoutMs?: number
}

/** 从环境变量读出 webhook 配置；没配就返回 null（等于功能关闭）。 */
export function webhookConfig(env: Record<string, unknown>): WebhookConfig | null {
  const url = String(env.LANGBOT_WEBHOOK_URL ?? '').trim()
  const token = String(env.LANGBOT_WEBHOOK_TOKEN ?? '').trim()
  if (!url || !token) return null
  // 只允许 https，避免令牌在明文通道上裸奔。
  if (!/^https:\/\//i.test(url) && !/^http:\/\/127\.0\.0\.1(:\d+)?\//i.test(url)) return null
  const timeoutMs = Number(env.LANGBOT_WEBHOOK_TIMEOUT_MS ?? 3000)
  return { url, token, timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 3000 }
}

/**
 * 只把插件需要的字段发出去，不外泄 body 全文以外的任何内部列。
 *
 * `seq` 是（同一 id 的）状态转换版本号：两次状态变化几乎同时发生时，
 * 各自的投递可能乱序到达。带上单调递增的版本，接收端就能丢掉旧的那条。
 */
export function toWebhookPayload(row: FeedbackWebhookRow) {
  return {
    id: row.id,
    kind: row.kind ?? '',
    title: String(row.title ?? '').slice(0, 200),
    body: String(row.body ?? ''),
    status: row.status ?? '',
    updated_at: Number(row.updated_at ?? 0),
    // 用 updated_at 当版本：它由数据库在每次变更时写新值，天然单调。
    seq: Number(row.updated_at ?? 0),
    submitter_nickname: row.submitter_nickname ?? null,
    submitter_uid: row.submitter_uid ?? null,
  }
}

/**
 * 推一条反馈给插件。**永远不抛错**。
 *
 * @returns 是否成功送达（失败只影响返回值，不影响调用方）
 */
export async function deliverFeedback(
  env: Record<string, unknown>,
  row: FeedbackWebhookRow,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const cfg = webhookConfig(env)
  if (!cfg) return false

  const attempt = async (): Promise<boolean> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 3000)
    try {
      const response = await fetchImpl(cfg.url, {
        method: 'POST',
        // 关键：禁止跟随重定向。默认的 follow 会把 x-glol-token 一起带到新目标
        //（可能是别人的域名），等于把令牌交出去。
        redirect: 'manual',
        headers: {
          'content-type': 'application/json',
          // 插件侧用同一个头名做校验（x-glol-token）。
          'x-glol-token': cfg.token,
          'user-agent': 'guilinol-feedback-webhook/1.0',
        },
        body: JSON.stringify(toWebhookPayload(row)),
        signal: controller.signal,
      })
      // 3xx 一律当失败：不跟、也不把令牌发第二遍。
      if (response.status >= 300 && response.status < 400) return false
      return response.ok
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  // 一次重试：网络抖动很常见，两次都失败就交给下一轮状态变化。
  if (await attempt()) return true
  return attempt()
}

/** Cloudflare Workers 的执行上下文；只用到 waitUntil。 */
export interface WaitUntilLike {
  waitUntil(promise: Promise<unknown>): void
}

/**
 * 后台推送：把投递注册到请求生命周期，避免响应返回后运行时提前结束。
 *
 * 不 await 是为了不拖慢用户提交；但**必须** waitUntil，否则 Cloudflare
 * 可能在整个 fetch 完成前就回收这次调用，LangBot 收不到状态更新。
 */
export function notifyFeedback(
  env: Record<string, unknown>,
  row: FeedbackWebhookRow,
  ctx?: WaitUntilLike,
  fetchImpl: typeof fetch = fetch,
): void {
  if (!webhookConfig(env)) return
  const task = deliverFeedback(env, row, fetchImpl)
    .then((ok) => {
      // 两次都失败要留痕：否则「推送挂了」在线上完全不可见。
      if (!ok) {
        console.warn(
          `[feedback-webhook] delivery failed id=${row.id} status=${row.status ?? ''}`,
        )
      }
    })
    .catch(() => {
      /* deliverFeedback 内部已兜底，这里只防最后一道 */
    })
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(task)
    return
  }
  // 没有执行上下文（本地脚本或旧调用点）时退回微任务，至少不阻塞当前请求。
  queueMicrotask(() => {
    void task
  })
}
