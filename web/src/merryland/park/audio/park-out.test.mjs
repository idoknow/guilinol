import test from 'node:test'
import assert from 'node:assert/strict'
import {bgmCarryWeights} from './mix.ts'
import {PARK_BGM_DUCK_DB, PARK_SYNTH_NOISE, parkBgmDuckOn, parkSfxOut, setParkBgmDuck} from './park-out.ts'

const hasBgm = land => land !== 'bridge'

test('过桥：无曲区域的权重交给上一片区，不再静音', () => {
  const onBridge = bgmCarryWeights({bridge: 1}, hasBgm, 'china')
  assert.deepEqual(onBridge.weights, {china: 1})
  assert.equal(onBridge.orphan, 1)
  assert.equal(onBridge.top, null)

  const leaving = bgmCarryWeights({china: 0.3, bridge: 0.7}, hasBgm, 'gate')
  assert.equal(leaving.top, 'china')
  assert.ok(Math.abs((leaving.weights.china ?? 0) - 1) < 1e-9)
  assert.ok(Math.abs(leaving.orphan - 0.7) < 1e-9)

  const normal = bgmCarryWeights({china: 0.5, gate: 0.5}, hasBgm, null)
  assert.deepEqual(normal.weights, {china: 0.5, gate: 0.5})
  assert.equal(normal.orphan, 0)

  // 开局就在桥上、没有上一片区：保持旧行为（不出曲），不报错
  const cold = bgmCarryWeights({bridge: 1}, hasBgm, null)
  assert.deepEqual(cold.weights, {})
  assert.equal(cold.orphan, 0)
})

test('设施噪声默认关、BGM 让位 -10 dB', () => {
  assert.equal(PARK_SYNTH_NOISE, 0)
  assert.equal(PARK_BGM_DUCK_DB, -10)
  setParkBgmDuck(true)
  assert.equal(parkBgmDuckOn(), true)
  setParkBgmDuck(false)
  assert.equal(parkBgmDuckOn(), false)
})

function fakeCtx() {
  const node = () => ({
    gain: {
      value: 1,
      setTargetAtTime(v) {
        this.value = v
      },
    },
    connect(to) {
      this.to = to
      return to
    },
  })
  return {
    state: 'running',
    currentTime: 0,
    destination: {id: 'dest'},
    createGain: node,
    createDynamicsCompressor() {
      return {
        ...node(),
        threshold: {value: 0},
        knee: {value: 0},
        ratio: {value: 0},
        attack: {value: 0},
        release: {value: 0},
      }
    },
  }
}

test('设施音效总线：同一 ctx 一条，推子跟主城总音量 / 静音即时走', () => {
  const store = new Map([['glol.masterVolume', '0.5']])
  const ls = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  }
  const prevLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'localStorage', {value: ls, configurable: true, writable: true})
  Object.defineProperty(globalThis, 'window', {value: new EventTarget(), configurable: true, writable: true})
  try {
    const ac = fakeCtx()
    const bus = parkSfxOut(ac)
    assert.equal(parkSfxOut(ac), bus)
    assert.equal(bus.gain.value, 0.5)
    // 推子 → 限幅 → destination
    assert.equal(bus.to.to, ac.destination)

    store.set('glol.rideSoundMuted', '1')
    globalThis.window.dispatchEvent(new Event('glol:ride-sound'))
    assert.equal(bus.gain.value, 0)

    store.delete('glol.rideSoundMuted')
    store.set('glol.masterVolume', '0.8')
    globalThis.window.dispatchEvent(new Event('glol:master-volume'))
    assert.equal(bus.gain.value, 0.8)

    // 没有 createGain 的极简假 ctx：直接给 destination
    const bare = {destination: {id: 'bare'}}
    assert.equal(parkSfxOut(bare), bare.destination)
  } finally {
    if (prevLs) Object.defineProperty(globalThis, 'localStorage', prevLs)
    else delete globalThis.localStorage
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin)
    else delete globalThis.window
  }
})
