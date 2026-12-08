// IDOK-1221 — cloud-session sync must abort reconciliation when economy settle fails,
// so the server never wipes a freshly bought (unsettled) vehicle from the garage.
// Run: node --import tsx --test scripts/test-cloud-settle-guard.mjs
import assert from 'node:assert/strict'
import {test} from 'node:test'

function setupGlobals(store, fetchImpl) {
  globalThis.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  }
  const win = new EventTarget()
  win.setTimeout = (...a) => globalThis.setTimeout(...a)
  win.clearTimeout = (...a) => globalThis.clearTimeout(...a)
  globalThis.window = win
  Object.defineProperty(globalThis, 'navigator', {value: {onLine: true}, configurable: true, writable: true})
  globalThis.document = {
    body: {dataset: {mode: 'walk'}},
    addEventListener() {},
    visibilityState: 'visible',
    hidden: false,
  }
  globalThis.fetch = fetchImpl
}

const SAVE_KEY = 'glol.save.v1'
const pendingSave = () =>
  JSON.stringify({
    schemaVersion: 2,
    money: 100,
    garage: {vehicles: [{modelId: 'ebike-1', boughtAt: Date.now()}]},
    economy: {
      txHistoryRing: [
        {idempotencyKey: 'purchase:ebike-1', kind: 'purchase', delta: -500, refId: 'vehicle:ebike-1', at: Date.now()},
      ],
    },
  })

test('IDOK-1221: settle failure aborts sync — no /api/me/save upload, local garage preserved', async () => {
  const store = new Map()
  store.set(SAVE_KEY, pendingSave())
  store.set('glol.economy.acked.u1', '[]')
  const meSaveCalls = []
  setupGlobals(store, async (path, init = {}) => {
    if (path === '/api/economy/settle') return new Response('boom', {status: 500})
    if (path === '/api/me/save') {
      meSaveCalls.push(init.method ?? 'GET')
      return new Response(JSON.stringify({save: null, revision: 1}), {status: 200})
    }
    return new Response('{}', {status: 200})
  })
  const {setCloudAccount} = await import('../web/src/game/cloud-session.ts')
  await setCloudAccount('u1')
  assert.deepEqual(meSaveCalls, [], 'settle failed -> reconciliation GET/PUT must not run')
  const after = JSON.parse(store.get(SAVE_KEY))
  assert.equal(after.garage.vehicles[0].modelId, 'ebike-1', 'local garage survives a failed settle')
  assert.equal(after.economy.txHistoryRing.length, 1, 'pending purchase ledger kept for next successful settle')
  setCloudAccount(null) // abort the pending reschedule timer
})

test('IDOK-1221 control: settle success proceeds to reconciliation GET', async () => {
  const store = new Map()
  store.set(SAVE_KEY, pendingSave())
  store.set('glol.economy.acked.u2', '[]')
  const meSaveCalls = []
  setupGlobals(store, async (path, init = {}) => {
    if (path === '/api/economy/settle') return new Response(JSON.stringify({results: []}), {status: 200})
    if (path === '/api/me/save') {
      meSaveCalls.push(init.method ?? 'GET')
      return new Response(JSON.stringify({save: null, revision: 1}), {status: 200})
    }
    return new Response('{}', {status: 200})
  })
  const {setCloudAccount} = await import('../web/src/game/cloud-session.ts')
  await setCloudAccount('u2')
  setCloudAccount(null)
  assert.ok(meSaveCalls.includes('GET'), 'settle succeeded -> reconciliation GET runs')
})
