// IDOK-1221 — cloud-session sync must skip reconciliation only on a TRANSIENT economy settle failure
// (network/timeout/5xx/429), so the server never wipes a freshly bought (unsettled) vehicle from the garage.
// A permanent 4xx must NOT block sync forever, and a transient failure must NOT trigger a 350 ms retry storm.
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

// Drive one account sync with a given settle status; returns the call counters and the imported module.
async function runSettle(owner, settleStatus, {waitMs = 0} = {}) {
  const store = new Map()
  store.set(SAVE_KEY, pendingSave())
  store.set(`glol.economy.acked.${owner}`, '[]')
  const settleCalls = []
  const meSaveCalls = []
  setupGlobals(store, async (path, init = {}) => {
    if (path === '/api/economy/settle') {
      settleCalls.push(init.method ?? 'POST')
      return settleStatus === 200
        ? new Response(JSON.stringify({results: []}), {status: 200})
        : new Response('err', {status: settleStatus})
    }
    if (path === '/api/me/save') {
      meSaveCalls.push(init.method ?? 'GET')
      return new Response(JSON.stringify({save: null, revision: 1}), {status: 200})
    }
    return new Response('{}', {status: 200})
  })
  const mod = await import('../web/src/game/cloud-session.ts')
  await mod.setCloudAccount(owner)
  if (waitMs) await new Promise(r => setTimeout(r, waitMs))
  const after = JSON.parse(store.get(SAVE_KEY))
  mod.setCloudAccount(null) // clear the 30 s interval / any timer
  return {settleCalls, meSaveCalls, after}
}

test('IDOK-1221: settle 500 (transient) skips reconciliation, preserves garage, and does NOT re-sync within 350 ms', async () => {
  const {settleCalls, meSaveCalls, after} = await runSettle('u1', 500, {waitMs: 400})
  assert.deepEqual(meSaveCalls, [], 'transient settle failure -> no /api/me/save GET/PUT')
  assert.equal(settleCalls.length, 1, 'no 350 ms retry storm: settle runs once, not again within 350 ms')
  assert.equal(after.garage.vehicles[0].modelId, 'ebike-1', 'local garage survives a failed settle')
  assert.equal(after.economy.txHistoryRing.length, 1, 'pending purchase ledger kept for next successful settle')
})

test('IDOK-1221: settle 429 (transient) also skips reconciliation', async () => {
  const {meSaveCalls} = await runSettle('u2', 429)
  assert.deepEqual(meSaveCalls, [], '429 is transient -> reconciliation skipped this round')
})

test('IDOK-1221: settle 400 (permanent) still reconciles — sync is not blocked forever', async () => {
  const {meSaveCalls} = await runSettle('u3', 400)
  assert.ok(meSaveCalls.includes('GET'), 'permanent 4xx -> reconciliation GET still runs')
})

test('IDOK-1221 control: settle success proceeds to reconciliation GET', async () => {
  const {meSaveCalls} = await runSettle('u4', 200)
  assert.ok(meSaveCalls.includes('GET'), 'settle succeeded -> reconciliation GET runs')
})
