import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {isPointInQuietZone} from '../game/quiet-zones.ts'
import {
  QIXING_LEISURE_HOOKS,
  QIXING_SITES,
  findNearestQixingRest,
  findNearestQixingSite,
  isInsideQixingPark,
  nextQixingSite,
  yawToTarget,
} from './sites.ts'
import {mountQixingPark} from './index.ts'

test('all Seven Star Park scenic sites and leisure hooks stay inside park bounds and outside campus quiet zones', () => {
  assert.equal(QIXING_SITES.length, 6)
  const ids = new Set()
  for (const site of QIXING_SITES) {
    assert.ok(!ids.has(site.id), `duplicate site id ${site.id}`)
    ids.add(site.id)
    assert.equal(isInsideQixingPark(site.x, site.z), true, `site ${site.id} must be inside park`)
    assert.equal(isPointInQuietZone(site.x, site.z, 25), false, `site ${site.id} must stay >25m clear of campus quiet zones`)
    assert.equal([...site.seal].length, 1, `site ${site.id} seal must be a single CJK glyph`)
  }

  const hookIds = new Set()
  const activeHooks = QIXING_LEISURE_HOOKS.filter(h => h.enabled)
  const reservedHooks = QIXING_LEISURE_HOOKS.filter(h => !h.enabled)
  assert.ok(activeHooks.length >= 4, 'at least 4 active rest hooks')
  assert.ok(reservedHooks.length >= 3, 'at least 3 reserved casual gameplay hooks')
  for (const hook of QIXING_LEISURE_HOOKS) {
    assert.ok(!hookIds.has(hook.id), `duplicate hook id ${hook.id}`)
    hookIds.add(hook.id)
    assert.equal(isInsideQixingPark(hook.x, hook.z), true, `hook ${hook.id} must be inside park`)
    assert.equal(isPointInQuietZone(hook.x, hook.z, 25), false, `hook ${hook.id} must stay >25m clear of campus quiet zones`)
  }

  // Longyin Primary campus center must explicitly fail park containment
  assert.equal(isInsideQixingPark(905.5, 1052.4), false)
})

test('spatial lookup prioritizes pavilion rest hooks up close and cycles scenic sites deterministically', () => {
  const atPlaza = findNearestQixingSite(571, 407)
  assert.equal(atPlaza?.site.id, 'huaxia-plaza')
  assert.equal(findNearestQixingRest(571, 407), null)

  const atLansheng = findNearestQixingRest(654, 636)
  assert.equal(atLansheng?.hook.id, 'rest-lansheng-pavilion')

  assert.equal(nextQixingSite('huaqiao-east').id, 'huaxia-plaza')
  assert.equal(nextQixingSite('guihai-beilin').id, 'huaqiao-east')

  const yaw = yawToTarget(868, 839, 828.5, 797.1)
  assert.ok(Number.isFinite(yaw))
})

test('mountQixingPark runs zero-cost outside park, records visits, aligns view, and restores stamina at rest hooks', () => {
  const prevWin = globalThis.window
  const prevStorage = globalThis.localStorage
  const storage = new Map()
  const events = []
  const target = new EventTarget()
  globalThis.localStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
    clear: () => storage.clear(),
  }
  globalThis.window = {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: ev => {
      events.push(ev.type)
      return target.dispatchEvent(ev)
    },
  }

  let pos = {x: -863, y: 155, z: 133} // Central plaza (outside park)
  let faced = null
  let staminaRecovered = 0
  const toasts = []

  const ctrl = mountQixingPark({
    getPlayerPos: () => pos,
    isWalkingOnFoot: () => true,
    isUiBlocked: () => false,
    faceWalker: (yaw, pitch) => {
      faced = {yaw, pitch}
    },
    recoverStamina: () => {
      staminaRecovered++
      return true
    },
    showToast: msg => toasts.push(msg),
  })

  try {
    ctrl.step(0.2)
    assert.equal(ctrl.getProbe().insidePark, false)
    assert.equal(ctrl.getProbe().prompt, null)

    // Walk into Huaxia Light Plaza
    pos = {x: 571, y: 155.2, z: 407}
    ctrl.step(0.2)
    let probe = ctrl.getProbe()
    assert.equal(probe.insidePark, true)
    assert.equal(probe.prompt?.kind, 'site')
    assert.equal(probe.prompt?.id, 'huaxia-plaza')
    assert.equal(probe.visitedCount, 1)

    // Trigger scenic view framing
    assert.equal(ctrl.getProbe().trigger(), true)
    probe = ctrl.getProbe()
    assert.equal(probe.panelOpen, true)
    assert.equal(probe.activeSiteId, 'huaxia-plaza')
    assert.ok(faced && Number.isFinite(faced.yaw))
    assert.ok(events.includes('qixing:view'))

    // Walk to Lansheng Pavilion rest bench
    ctrl.getProbe().close()
    pos = {x: 654, y: 155.8, z: 636}
    ctrl.step(0.2)
    probe = ctrl.getProbe()
    assert.equal(probe.prompt?.kind, 'rest')
    assert.equal(probe.prompt?.id, 'rest-lansheng-pavilion')
    assert.equal(ctrl.getProbe().trigger(), true)
    assert.equal(staminaRecovered, 1)
    assert.equal(toasts.length, 1)
    assert.ok(events.includes('qixing:hook'))
  } finally {
    ctrl.dispose()
    globalThis.window = prevWin
    globalThis.localStorage = prevStorage
  }
})

test('qixing CSS and module obey Guilin design rules (no rAF, no gradients, no emojis)', () => {
  const css = readFileSync(new URL('./qixing.css', import.meta.url), 'utf8')
  const ts = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
  assert.equal(/linear-gradient|radial-gradient|conic-gradient/.test(css), false, 'no CSS gradients')
  assert.equal(/requestAnimationFrame|setAnimationLoop/.test(ts), false, 'no private rAF loops')
  assert.equal(/\p{Extended_Pictographic}/u.test(ts + css), false, 'no emoji decorations')
})
