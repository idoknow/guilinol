// IDOK-1149：相机包、在线名单、街头手机算浮层，全局热键（含快捷栏 1–5）被拦下；新手卡算触控 UI。
import assert from 'node:assert/strict'
import test from 'node:test'
import {isGlobalHotkeyBlocked, isModalOrOverlayOpen, isUiInteractiveTarget} from '../web/src/walk/input-guard.ts'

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
