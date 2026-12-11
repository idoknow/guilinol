import test from 'node:test'
import assert from 'node:assert/strict'
import {shouldResumeOnGesture, watchParkAudioCtx} from './ctx-life.ts'

function host() {
  const ls = new Map()
  return {
    ls,
    hidden: false,
    addEventListener(t, f) {
      ls.set(t, f)
    },
    removeEventListener(t) {
      ls.delete(t)
    },
    fire(t) {
      ls.get(t)?.({type: t})
    },
  }
}
function fakeCtx(state = 'suspended') {
  return {
    state,
    sampleRate: 44100,
    destination: {},
    resumes: 0,
    suspends: 0,
    primes: 0,
    resume() {
      this.resumes++
      this.state = 'running'
      return Promise.resolve()
    },
    suspend() {
      this.suspends++
      this.state = 'suspended'
      return Promise.resolve()
    },
    createBuffer() {
      return {}
    },
    createBufferSource() {
      const c = this
      return {
        connect() {},
        disconnect() {},
        start() {
          c.primes++
        },
      }
    },
  }
}
const tick = () => new Promise(r => setTimeout(r, 0))

test('shouldResumeOnGesture: 可见且没在跑（含 iOS interrupted）才恢复', () => {
  assert.equal(shouldResumeOnGesture('suspended', false), true)
  assert.equal(shouldResumeOnGesture('interrupted', false), true)
  assert.equal(shouldResumeOnGesture('running', false), false)
  assert.equal(shouldResumeOnGesture('closed', false), false)
  assert.equal(shouldResumeOnGesture('suspended', true), false)
})

test('触屏 touchend / pointerup 直接 resume（绕开缓存的挂起 Promise），只垫一次静音帧', async () => {
  const win = host()
  const doc = host()
  const ac = fakeCtx()
  const w = watchParkAudioCtx(() => ac, {win, doc})
  for (const t of ['pointerup', 'touchend', 'click', 'keydown']) assert.ok(win.ls.has(t), t)
  assert.ok(!win.ls.has('pointerdown'), 'pointerdown 不算触屏激活，不挂')
  win.fire('touchend')
  assert.equal(ac.resumes, 1)
  assert.equal(ac.state, 'running')
  win.fire('pointerup')
  assert.equal(ac.resumes, 1, '已在跑不重复 resume')
  ac.state = 'interrupted'
  win.fire('click')
  assert.equal(ac.resumes, 2)
  assert.equal(ac.primes, 1)
  w.dispose()
  assert.equal(win.ls.size, 0)
  assert.equal(doc.ls.size, 0)
})

test('切后台挂起、回前台只恢复自己挂起的那次', async () => {
  const win = host()
  const doc = host()
  const ac = fakeCtx('running')
  const w = watchParkAudioCtx(() => ac, {win, doc})
  doc.hidden = true
  doc.fire('visibilitychange')
  assert.equal(ac.suspends, 1)
  assert.equal(w.suspendedForHidden, true)
  win.fire('touchend')
  assert.equal(ac.resumes, 0, '后台不因手势恢复')
  doc.hidden = false
  doc.fire('visibilitychange')
  await tick()
  assert.equal(ac.resumes, 1)
  assert.equal(w.suspendedForHidden, false)
  // 别人挂起的（未登记）：回前台不擅自恢复
  ac.state = 'suspended'
  doc.hidden = true
  doc.fire('visibilitychange')
  doc.hidden = false
  doc.fire('visibilitychange')
  assert.equal(ac.resumes, 1)
  assert.equal(ac.suspends, 1)
  w.dispose()
})
