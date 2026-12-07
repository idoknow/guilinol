import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

const { default: flow } = await import('./flow.ts')

test('V2-CAMFIX 2A 惊涛骇浪环绕臂长收紧至 [3, 3.6] m，避免停站贴招牌', () => {
  assert.ok(flow.camera, `flow.camera 不应为空，实际为 ${String(flow.camera)}`)
  const orbitM = flow.camera.orbitM
  assert.equal(typeof orbitM, 'number', `flow.camera.orbitM 应为数值，实际为 ${typeof orbitM}`)
  assert.ok(orbitM <= 3.6 && orbitM >= 3, `flow.camera.orbitM 应落在 [3, 3.6]，实际为 ${orbitM}`)
})
