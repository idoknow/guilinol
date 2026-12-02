import {test} from 'node:test'
import assert from 'node:assert/strict'
import {isThirdPartyWebViewError} from '../web/src/lib/error-normalize.ts'

test('UC tagName failures require injected frames and no local frame', () => {
  const message = "undefined is not an object (evaluating 'a.tagName.match')"
  const injected = 'match@ucbrowser_script.js:12:3'
  globalThis.location = new URL('https://glol.example')
  try {
    for (const [stack, expected] of [[injected,true], ['',false],
      [injected+'\nboot@https://glol.example/app.js:1:1',false], [injected+'\n at /assets/index.js:1:1',false]]) {
      assert.equal(isThirdPartyWebViewError({message,stack}),expected)
    }
  } finally { delete globalThis.location }
})
