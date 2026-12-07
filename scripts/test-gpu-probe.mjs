import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  browserGuide,
  detectBrowser,
  isMobileDevice,
  isSoftwareRenderer,
  resetWebGL2Probe,
  supportsWebGL2,
} from '../web/src/lib/gpu-probe.ts'

const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
test('software renderer strings from prod telemetry', () => {
  assert.ok(isSoftwareRenderer('ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)'))
  assert.ok(isSoftwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'))
  assert.ok(isSoftwareRenderer('llvmpipe (LLVM 15.0.6, 256 bits)'))
  assert.ok(!isSoftwareRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)'))
  assert.ok(!isSoftwareRenderer('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)'))
})
test('browser detection', () => {
  assert.equal(detectBrowser(WIN + ' Edg/131.0.0.0'), 'edge')
  assert.equal(detectBrowser(WIN, {brands: [{brand: 'Google Chrome'}, {brand: 'Chromium'}]}), 'chrome')
  assert.equal(detectBrowser(WIN), 'chrome')
  assert.equal(detectBrowser(WIN + ' QQBrowser/13.0'), 'qq')
  assert.equal(detectBrowser(WIN + ' SE 2.X MetaSr 1.0'), 'sogou')
  assert.equal(detectBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'), 'firefox')
  assert.equal(detectBrowser(WIN + ' OPR/115.0.0.0'), 'opera')
  assert.equal(browserGuide('edge').url, 'edge://settings/system/manageSystem')
  assert.equal(browserGuide('chrome').url, 'chrome://settings/system')
})
test('phones are skipped', () => {
  assert.ok(isMobileDevice('Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile Safari/537.36'))
  assert.ok(isMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'))
  assert.ok(isMobileDevice(WIN, {mobile: true}))
  assert.ok(!isMobileDevice(WIN))
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
  assert.ok(isMobileDevice(MAC, null, false, 5), 'iPadOS desktop site with a trackpad is a tablet')
  assert.ok(!isMobileDevice(MAC, null, false, 0), 'a real Mac is a desktop')
  assert.ok(!isMobileDevice(WIN, null, true, 0), 'coarse-only without touch hardware stays desktop')
  assert.ok(isMobileDevice(WIN, null, true, 10), 'touch-only device with desktop UA is skipped')
})
test('supportsWebGL2 reflects the first probe and caches it (IDOK-1182)', () => {
  const stub = result => {
    globalThis.document = {createElement: () => ({getContext: () => result})}
  }
  // Chrome 100 / 老系统 WebView：拿不到 webgl2 上下文，进场必须被拦下。
  resetWebGL2Probe()
  stub(null)
  assert.equal(supportsWebGL2(), false)
  // 缓存：第二次探测不再建上下文（换成会返回上下文的桩也不影响本次页面会话的结论）。
  stub({getExtension: () => ({loseContext: () => {}})})
  assert.equal(supportsWebGL2(), false)
  // 重置后按新桩重新判定，并释放那次用完就扔的上下文。
  resetWebGL2Probe()
  const released = []
  stub({getExtension: () => ({loseContext: () => released.push('lost')})})
  assert.equal(supportsWebGL2(), true)
  assert.deepEqual(released, ['lost'])
  resetWebGL2Probe()
  delete globalThis.document
})
