/**
 * Apple 设备判定与画质默认档的回归测试。
 *
 * 重点覆盖「iPad 伪装成 Mac」：iPadOS 13+ 的 UA 是 Macintosh，
 * 只查 UA 会把 iPad 当成 Mac，这正是线上 iPad 落到 mid 档、
 * 渲染 298,882 三角形然后连续丢失 WebGL 上下文的根因。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

// 判定函数读的是 navigator，测试里塞一个可控对象。
// Node 的全局 navigator 只有 getter，必须用 defineProperty 覆盖。
function withNavigator(props, fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: props, configurable: true, writable: true })
  try {
    return fn()
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor)
    else delete globalThis.navigator
  }
}

// 每个用例都重新 import，避免模块级缓存。
async function apple() {
  const mod = await import(`./apple-device.ts?t=${Math.random()}`)
  return mod
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1'
const IPAD_LEGACY = 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'
// iPadOS 13+ 的真实 UA：看起来就是 Mac，只能靠 maxTouchPoints 区分。
const IPAD_MODERN = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15'
const MAC_REAL = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'

test('iPhone 识别为 Apple', async () => {
  const { isApplePlatform } = await apple()
  withNavigator({ userAgent: IPHONE, maxTouchPoints: 5 }, () => {
    assert.equal(isApplePlatform(), true)
  })
})

test('旧 UA 的 iPad 识别为 Apple', async () => {
  const { isApplePlatform } = await apple()
  withNavigator({ userAgent: IPAD_LEGACY, maxTouchPoints: 5 }, () => {
    assert.equal(isApplePlatform(), true)
  })
})

test('iPadOS 13+ 伪装成 Mac 也要识别为 Apple', async () => {
  const { isApplePlatform } = await apple()
  // 关键用例：UA 与真 Mac 完全一致，只有 maxTouchPoints 能区分。
  withNavigator({ userAgent: IPAD_MODERN, maxTouchPoints: 5 }, () => {
    assert.equal(isApplePlatform(), true)
  })
})

test('真 Mac 也归入 Apple（Apple GPU 共享内存）', async () => {
  const { isApplePlatform } = await apple()
  withNavigator({ userAgent: MAC_REAL, maxTouchPoints: 0 }, () => {
    assert.equal(isApplePlatform(), true)
  })
})

test('Windows 不是 Apple', async () => {
  const { isApplePlatform } = await apple()
  withNavigator({ userAgent: WINDOWS, maxTouchPoints: 0 }, () => {
    assert.equal(isApplePlatform(), false)
  })
})

test('Android 不是 Apple', async () => {
  const { isApplePlatform } = await apple()
  withNavigator({ userAgent: ANDROID, maxTouchPoints: 5 }, () => {
    assert.equal(isApplePlatform(), false)
  })
})

test('macOS 上的 Chrome 不算 Apple GPU', async () => {
  const { isApplePlatform } = await apple()
  // 非 WebKit 的 Mac 浏览器不保证走 Apple GPU，维持原档位。
  const macChrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  withNavigator({ userAgent: macChrome, maxTouchPoints: 0 }, () => {
    assert.equal(isApplePlatform(), false)
  })
})

test('isAppleMobileGpu 只认真正拿触屏的 Apple 设备', async () => {
  const { isAppleMobileGpu } = await apple()
  withNavigator({ userAgent: IPAD_MODERN, maxTouchPoints: 5 }, () => {
    assert.equal(isAppleMobileGpu(), true)
  })
  withNavigator({ userAgent: MAC_REAL, maxTouchPoints: 0 }, () => {
    assert.equal(isAppleMobileGpu(), false)
  })
})

test('navigator 缺失时不抛错', async () => {
  const { isApplePlatform, isAppleMobileGpu } = await apple()
  const saved = globalThis.navigator
  delete globalThis.navigator
  try {
    assert.equal(isApplePlatform(), false)
    assert.equal(isAppleMobileGpu(), false)
  } finally {
    globalThis.navigator = saved
  }
})
