// IDOK-1149：未采样会话里 instrument() 返回的每帧回调不能移除 webglcontextlost 监听。
import assert from 'node:assert/strict'
import test from 'node:test'

test('unsampled sessions keep the context-lost listener after frames are sampled', async () => {
  globalThis.window ??= globalThis // telemetry 在 node 里没有浏览器环境，等同未采样
  const {instrument} = await import('../web/src/telemetry.ts')
  const canvas = new EventTarget()
  const renderer = {domElement: canvas, capabilities: {isWebGL2: true}}
  const sample = instrument(renderer, () => ({mode: 'walk'}))
  for (let i = 0; i < 3; i++) sample(i * 16, new Float64Array(12))
  const lost = new Event('webglcontextlost', {cancelable: true})
  canvas.dispatchEvent(lost)
  assert.equal(lost.defaultPrevented, true, 'the browser is still allowed to restore the context')
})
