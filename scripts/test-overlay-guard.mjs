// IDOK-1149：相机包、在线名单、街头手机算浮层，全局热键（含快捷栏 1–5）被拦下；新手卡算触控 UI。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isGlobalHotkeyBlocked,
  isModalOrOverlayOpen,
  isMouseClickRetry,
  isPointerLockBlocked,
  isUiInteractiveTarget,
} from '../web/src/walk/input-guard.ts'

// 只认 selector 列表里出现的 `open` 那一项，足够检查选择器有没有登记。
const fakeDoc = open => ({
  body: {dataset: {}, hasAttribute: () => false},
  querySelector: selector => (open && selector.split(',').includes(open) ? {} : null),
  querySelectorAll: selector => (open && selector.split(',').includes(open) ? [{}] : []),
})

for (const open of ['.gear-mask:not([hidden])', '.mp-roster:not([hidden])', '.st-phone:not([hidden])']) {
  test(`${open} blocks global hotkeys`, () => {
    assert.equal(isModalOrOverlayOpen(fakeDoc(open)), true)
    assert.equal(isGlobalHotkeyBlocked(null, {doc: fakeDoc(open), allowPhoto: true}), true)
  })
}

test('nothing open: hotkeys pass', () => {
  assert.equal(isGlobalHotkeyBlocked(null, {doc: fakeDoc(null), allowPhoto: true}), false)
})

test('onboarding card is touch UI, so tapping it does not drag the camera', () => {
  const card = {closest: selector => (selector.split(',').includes('.nb-card') ? {} : null)}
  assert.equal(isUiInteractiveTarget(card), true)
})

// IDOK-1134：牌局只在 .cards-root 上切 hidden（cards/index.ts），内层 .cards-panel 永远不带 hidden。
// 旧选择器 .cards-panel:not([hidden]) 会在玩过一次牌后永久拦锁 + 拦 WASD；改认 .cards-root 后收起即放行。
test('IDOK-1134: a hidden cards-root leaves its inner panel non-blocking', () => {
  assert.equal(isModalOrOverlayOpen(fakeDoc('.cards-panel:not([hidden])')), false, 'panel alone must not block')
  assert.equal(isPointerLockBlocked(fakeDoc('.cards-panel:not([hidden])')), false)
  assert.equal(isModalOrOverlayOpen(fakeDoc('.cards-root:not([hidden])')), true, 'open root blocks')
  assert.equal(isPointerLockBlocked(fakeDoc('.cards-root:not([hidden])')), true)
})

// IDOK-1134：L 互动菜单承诺不暂停 / 不锁移动（interaction-menu.css），故不算弹层；开菜单时显式释放锁定，
// 菜单开着点画面仍可重新锁定。移动守卫与锁定守卫都必须放行 .im-menu。
test('IDOK-1134: the L interaction menu keeps movement and re-lock free', () => {
  assert.equal(isModalOrOverlayOpen(fakeDoc('.im-menu:not([hidden])')), false, 'movement not locked')
  assert.equal(isPointerLockBlocked(fakeDoc('.im-menu:not([hidden])')), false, 'canvas click may re-lock')
})

// IDOK-1134：新手引导 .coach.in 是真弹层，登记进守卫并在打开时释放锁定。
test('IDOK-1134: the coach tour blocks the pointer lock while shown', () => {
  assert.equal(isPointerLockBlocked(fakeDoc('.coach.in')), true)
  assert.equal(isModalOrOverlayOpen(fakeDoc('.coach.in')), true)
  assert.equal(isPointerLockBlocked(fakeDoc(null)), false)
})

// IDOK-1134：click 兜底只认真鼠标；触屏 / 触控笔 tap 的 button 也是 0，绝不能抢锁。
test('IDOK-1134: only a real mouse click retries the lock', () => {
  assert.equal(isMouseClickRetry({button: 0, pointerType: 'mouse'}, true, false), true)
  assert.equal(isMouseClickRetry({button: 0, pointerType: 'touch'}, false, false), false, 'finger tap')
  assert.equal(isMouseClickRetry({button: 0, pointerType: 'pen'}, false, false), false, 'stylus tap')
  assert.equal(isMouseClickRetry({button: 0, pointerType: 'mouse'}, true, true), false, 'touch UI')
  assert.equal(isMouseClickRetry({button: 2, pointerType: 'mouse'}, true, false), false, 'right button')
  // 旧浏览器 click 不带 pointerType 时回落到 pointerdown 记录的类型。
  assert.equal(isMouseClickRetry({button: 0}, true, false), true)
  assert.equal(isMouseClickRetry({button: 0}, false, false), false)
})
