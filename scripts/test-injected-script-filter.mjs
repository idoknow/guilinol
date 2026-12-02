// IDOK-792 C：壳浏览器注入脚本（UC ucbrowser_script.js）的错误只能按「栈里全是它自己的帧」过滤，
// 带本站 origin 帧的同类错误必须照常上报，否则会误杀真实 bug。
import assert from 'node:assert/strict'
import test from 'node:test'
import {isInjectedBrowserScriptError} from '../web/src/lib/error-normalize.ts'

const ORIGIN = 'https://glol.rcpd.cc'

test('UC 注入脚本抛的错按栈识别', () => {
  const uc = new Error("TypeError: undefined is not an object (evaluating 'a.tagName.match')")
  uc.stack = [
    "TypeError: undefined is not an object (evaluating 'a.tagName.match')",
    '    at ucbrowser_script.js:94:461',
    '    at ucbrowser_script.js:113:479',
    '    at ucbrowser_script.js:116:364',
  ].join('\n')
  assert.equal(isInjectedBrowserScriptError(uc, ORIGIN), true)
})

test('带本站帧的同类错误不被过滤', () => {
  const ours = new Error("TypeError: undefined is not an object (evaluating 'a.tagName.match')")
  ours.stack = [
    "TypeError: undefined is not an object (evaluating 'a.tagName.match')",
    '    at render https://glol.rcpd.cc/assets/index-abc123.js:24:813',
    '    at ucbrowser_script.js:94:461',
  ].join('\n')
  assert.equal(isInjectedBrowserScriptError(ours, ORIGIN), false)
})

test('非 Error 输入不误判', () => {
  assert.equal(isInjectedBrowserScriptError(null), false)
  assert.equal(isInjectedBrowserScriptError(undefined), false)
  assert.equal(isInjectedBrowserScriptError('ucbrowser_script.js'), false)
})
