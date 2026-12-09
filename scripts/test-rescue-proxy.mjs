// rescue-proxy 的单测：令牌闸门、白名单、转发头、请求体上限。
// 用法：node --import tsx scripts/test-rescue-proxy.mjs（不需要数据库）
import http from 'node:http'
import {rescueProxy} from '../server/rescue-proxy.mjs'

const seen = []
const upstream = http.createServer((req, res) => {
  let raw = ''
  req.on('data', chunk => (raw += chunk))
  req.on('end', () => {
    seen.push({url: req.url, method: req.method, token: req.headers['x-admin-token'], body: raw})
    res.writeHead(200, {'content-type': 'application/json'})
    res.end(JSON.stringify({ok: true, echo: req.url}))
  })
})
await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
const port = upstream.address().port

const env = {RT_ADMIN_TOKEN: 'secret-token', RT_INTERNAL_URL: `http://127.0.0.1:${port}`}
const call = (path, {token = 'secret-token', method = 'POST', body = '{}', e = env} = {}) =>
  rescueProxy(
    new Request(`http://local${path}`, {
      method,
      headers: {'x-admin-token': token, 'content-type': 'application/json'},
      body: method === 'POST' ? body : undefined,
    }),
    new URL(`http://local${path}`),
    e,
  )

let pass = 0,
  fail = 0
const check = (name, ok) => {
  if (ok) {
    pass++
    console.log(`  ok  ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}`)
  }
}

let res = await call('/api/admin/rescue/apply', {e: {RT_INTERNAL_URL: env.RT_INTERNAL_URL}})
check('未配置令牌时 503 失败关闭', res.status === 503)

res = await call('/api/admin/rescue/apply', {token: 'wrong'})
check('错误令牌 403', res.status === 403)

res = await call('/api/admin/rescue/apply', {token: ''})
check('缺令牌 403', res.status === 403)

res = await call('/api/admin/rescue/state')
check('白名单之外 404', res.status === 404)

res = await call('/api/admin/rescue/apply', {method: 'DELETE'})
check('非 GET/POST 405', res.status === 405)

res = await call('/api/admin/rescue/apply', {body: '{"uid":"999999999","home":true}'})
check('合法请求转发成功', res.status === 200)
const last = seen.at(-1)
check('上游路径是 /admin/rescue/apply', last?.url === '/admin/rescue/apply')
check('转发带的是服务端令牌，不是客户端那份', last?.token === 'secret-token')
check('请求体原样转发', last?.body === '{"uid":"999999999","home":true}')

res = await call('/api/admin/rescue/pending', {method: 'GET'})
check('GET pending 也通', res.status === 200 && seen.at(-1)?.method === 'GET')

res = await call('/api/admin/rescue/apply', {body: 'x'.repeat(70 * 1024)})
check('超 64 KB 请求体 413', res.status === 413)

res = await call('/api/admin/rescue/apply', {e: {RT_ADMIN_TOKEN: 'secret-token'}})
check('RT_INTERNAL_URL 未配置时 503', res.status === 503)

upstream.close()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
