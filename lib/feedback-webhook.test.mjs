// 反馈出站推送（Webhook）测试：配置解析、载荷形状、鉴权头、重试、失败不抛错。
// 运行：node --import tsx --test lib/feedback-webhook.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deliverFeedback, notifyFeedback, toWebhookPayload, webhookConfig } from './feedback-webhook.ts'

const ENV = {
  LANGBOT_WEBHOOK_URL: 'https://cloud.langbot.app/plugins/webhooks/abc/feedback',
  LANGBOT_WEBHOOK_TOKEN: 'secret-token',
}

/** 记录调用参数的假 fetch。 */
function fakeFetch({ status = 200, failTimes = 0 } = {}) {
  const calls = []
  let n = 0
  const impl = async (url, init) => {
    n += 1
    calls.push({ url, init })
    if (n <= failTimes) throw new Error('network down')
    return { ok: status >= 200 && status < 300 }
  }
  return { impl, calls }
}

test('没配 URL 或令牌时视为关闭', () => {
  assert.equal(webhookConfig({}), null)
  assert.equal(webhookConfig({ LANGBOT_WEBHOOK_URL: 'https://x/y' }), null)
  assert.equal(webhookConfig({ LANGBOT_WEBHOOK_TOKEN: 't' }), null)
})

test('只接受 https（以及本机回环）', () => {
  assert.equal(webhookConfig({ ...ENV, LANGBOT_WEBHOOK_URL: 'http://evil.example/x' }), null)
  assert.ok(webhookConfig({ ...ENV, LANGBOT_WEBHOOK_URL: 'http://127.0.0.1:8080/x' }))
  assert.ok(webhookConfig(ENV))
})

test('载荷只含插件需要的字段', () => {
  const payload = toWebhookPayload({
    id: 'fb-1',
    kind: '故障报告',
    title: 'T',
    body: 'B',
    status: 'submitted',
    updated_at: 123,
    submitter_nickname: 'Waffing',
    submitter_uid: 970001,
  })
  assert.deepEqual(Object.keys(payload).sort(), [
    'body',
    'id',
    'kind',
    'status',
    'submitter_nickname',
    'submitter_uid',
    'title',
    'updated_at',
  ])
  assert.equal(payload.id, 'fb-1')
  assert.equal(payload.status, 'submitted')
})

test('标题超长会截断，避免撑爆消息', () => {
  const payload = toWebhookPayload({ id: 'x', title: 'A'.repeat(500) })
  assert.equal(payload.title.length, 200)
})

test('带上 x-glol-token 头（插件按同名头校验）', async () => {
  const { impl, calls } = fakeFetch()
  const ok = await deliverFeedback(ENV, { id: 'fb-1', status: 'submitted' }, impl)
  assert.equal(ok, true)
  assert.equal(calls.length, 1)
  const headers = calls[0].init.headers
  assert.equal(headers['x-glol-token'], 'secret-token')
  assert.match(headers['content-type'], /application\/json/)
  assert.match(calls[0].init.body, /"id":"fb-1"/)
})

test('第一次失败会重试一次', async () => {
  const { impl, calls } = fakeFetch({ failTimes: 1 })
  const ok = await deliverFeedback(ENV, { id: 'fb-1', status: 'submitted' }, impl)
  assert.equal(ok, true)
  assert.equal(calls.length, 2, '应该尝试两次')
})

test('两次都失败返回 false，但不抛错', async () => {
  const { impl, calls } = fakeFetch({ failTimes: 5 })
  const ok = await deliverFeedback(ENV, { id: 'fb-1' }, impl)
  assert.equal(ok, false)
  assert.equal(calls.length, 2)
})

test('HTTP 非 2xx 视为失败', async () => {
  const { impl } = fakeFetch({ status: 500 })
  const ok = await deliverFeedback(ENV, { id: 'fb-1' }, impl)
  assert.equal(ok, false)
})

test('没配置时 deliverFeedback 不发请求', async () => {
  const { impl, calls } = fakeFetch()
  const ok = await deliverFeedback({}, { id: 'fb-1' }, impl)
  assert.equal(ok, false)
  assert.equal(calls.length, 0)
})

test('notifyFeedback 不会阻塞调用方', async () => {
  let resolved = false
  const slow = () =>
    new Promise((r) => setTimeout(() => {
      resolved = true
      r({ ok: true })
    }, 200))

  const started = Date.now()
  notifyFeedback(ENV, { id: 'fb-1' }, slow)
  const elapsed = Date.now() - started
  assert.ok(elapsed < 50, `调用方被阻塞了 ${elapsed}ms`)
  assert.equal(resolved, false, '推送应还在后台进行')
})

test('notifyFeedback 在未配置时什么都不做', async () => {
  const { impl, calls } = fakeFetch()
  notifyFeedback({}, { id: 'fb-1' }, impl)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(calls.length, 0)
})
