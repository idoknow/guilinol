import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {EXPLORE_LANDMARKS} from '../achievements/catalog.ts'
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

function forwardDotTarget(fromX, fromZ, toX, toZ, yaw) {
  // Guilin walker/camera forward sightline points along (-sin(yaw), -cos(yaw)).
  const fx = -Math.sin(yaw)
  const fz = -Math.cos(yaw)
  const dx = toX - fromX
  const dz = toZ - fromZ
  const len = Math.hypot(dx, dz)
  return (fx * dx + fz * dz) / len
}

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    clear: () => map.clear(),
  }
}

test('all Seven Star Park scenic sites and leisure hooks stay inside OSM park polygon and outside campus quiet zones & arterials', () => {
  assert.equal(QIXING_SITES.length, 6)
  const ids = new Set()
  for (const site of QIXING_SITES) {
    assert.ok(!ids.has(site.id), `duplicate site id ${site.id}`)
    ids.add(site.id)
    assert.equal(isInsideQixingPark(site.x, site.z), true, `site ${site.id} must be inside OSM park polygon`)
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
    assert.equal(isInsideQixingPark(hook.x, hook.z), true, `hook ${hook.id} must be inside OSM park polygon`)
    assert.equal(isPointInQuietZone(hook.x, hook.z, 25), false, `hook ${hook.id} must stay >25m clear of campus quiet zones`)
  }

  // Surrounding urban arterials and Longyin Primary campus must stay outside park polygon
  for (const [label, x, z] of [
    ['Longyin Primary', 905.5, 1052.4],
    ['Ziyou Rd NW', 250.0, 310.0],
    ['Longyin Rd SW', 180.0, 930.0],
    ['Qixing Rd South', 750.0, 985.0],
    ['Qixia Rd North', 400.0, 120.0],
  ]) {
    assert.equal(isInsideQixingPark(x, z), false, `${label} (${x}, ${z}) must stay outside Seven Star Park`)
  }
})

test('yawToTarget faces every scenic site lookAt along (-sin(yaw), -cos(yaw)) and none of the 6 site centers are masked by rest hooks', () => {
  for (const site of QIXING_SITES) {
    const yaw = yawToTarget(site.x, site.z, site.lookAt[0], site.lookAt[2])
    const dot = forwardDotTarget(site.x, site.z, site.lookAt[0], site.lookAt[2], yaw)
    assert.ok(dot > 0.9999, `site ${site.id} forward sightline must face lookAt (dot=${dot})`)
    assert.equal(
      findNearestQixingRest(site.x, site.z),
      null,
      `site ${site.id} center (${site.x}, ${site.z}) must not be masked by any rest hook`,
    )
    const found = findNearestQixingSite(site.x, site.z)
    assert.equal(found?.site.id, site.id)
  }

  const atLansheng = findNearestQixingRest(654, 636)
  assert.equal(atLansheng?.hook.id, 'rest-lansheng-pavilion')
  assert.equal(nextQixingSite('huaqiao-east').id, 'huaxia-plaza')
  assert.equal(nextQixingSite('guihai-beilin').id, 'huaqiao-east')
})

test('EXPLORE_LANDMARKS qixing covers all 6 park sites including Guihai west gate without hitting Li River west bank or Longyin Primary', () => {
  const qx = EXPLORE_LANDMARKS.find(l => l.id === 'qixing')
  assert.ok(qx, 'qixing explore landmark must exist')
  const hits = (x, z) =>
    Math.hypot(x - qx.x, z - qx.z) <= qx.r ||
    Boolean(qx.extraZones?.some(ez => Math.hypot(x - ez.x, z - ez.z) <= ez.r))

  for (const site of QIXING_SITES) {
    assert.equal(hits(site.x, site.z), true, `EXPLORE_LANDMARKS qixing must cover site ${site.id}`)
  }
  assert.equal(hits(-20, 690), false, 'must not trigger on Li River west bank')
  assert.equal(hits(905.5, 1052.4), false, 'must not trigger inside Longyin Primary')
})

test('mountQixingPark yields KeyE to rescue, blocks double-fire, merges cross-tab visits, faces lookAt, and recovers stamina', () => {
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevStorage = globalThis.localStorage
  const storage = makeStorage()
  const events = []
  const listeners = []
  globalThis.localStorage = storage
  globalThis.document = {
    body: {dataset: {}, hasAttribute: () => false},
    activeElement: null,
    querySelector: () => null,
  }
  globalThis.window = {
    addEventListener: (type, fn) => listeners.push({type, fn}),
    removeEventListener: (type, fn) => {
      const idx = listeners.findIndex(l => l.type === type && l.fn === fn)
      if (idx >= 0) listeners.splice(idx, 1)
    },
    dispatchEvent: ev => {
      events.push(ev.type)
      return true
    },
  }

  let pos = {x: -863, y: 155, z: 133}
  let rescueReady = false
  let faced = null
  let staminaRecovered = 0
  const toasts = []

  const ctrl = mountQixingPark({
    getPlayerPos: () => pos,
    isWalkingOnFoot: () => true,
    isUiBlocked: () => false,
    canRescue: () => rescueReady,
    faceWalker: (yaw, pitch) => {
      faced = {yaw, pitch}
    },
    recoverStamina: () => {
      staminaRecovered++
      return true
    },
    showToast: msg => toasts.push(msg),
  })

  function fireKeyE() {
    let defaultPrevented = false
    let stopped = false
    const ev = {
      code: 'KeyE',
      repeat: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: null,
      get defaultPrevented() {
        return defaultPrevented
      },
      preventDefault() {
        defaultPrevented = true
      },
      stopImmediatePropagation() {
        stopped = true
      },
    }
    let downstreamFired = false
    for (const l of [...listeners]) {
      if (l.type === 'keydown') l.fn(ev)
      if (stopped) break
    }
    if (!stopped && !defaultPrevented) downstreamFired = true
    return {defaultPrevented, stopped, downstreamFired}
  }

  try {
    ctrl.step(0.2)
    assert.equal(ctrl.getProbe().insidePark, false)
    assert.equal(ctrl.getProbe().prompt, null)

    // Verify every single scenic site center surfaces kind='site'
    for (const site of QIXING_SITES) {
      pos = {x: site.x, y: 155.5, z: site.z}
      ctrl.step(0.2)
      const p = ctrl.getProbe().prompt
      assert.equal(p?.kind, 'site', `site ${site.id} center must prompt kind='site'`)
      assert.equal(p?.id, site.id)
    }

    // Cross-tab union merge: simulate another tab writing guihai-beilin after clearing visits
    storage.setItem('glol.qixing.visits', JSON.stringify(['guihai-beilin']))
    pos = {x: 571, y: 155.2, z: 407}
    ctrl.step(0.2)

    // When a rescue target is available, KeyE MUST yield to rescue (do not open panel or swallow key)
    rescueReady = true
    const rescueRes = fireKeyE()
    assert.equal(rescueRes.defaultPrevented, false, 'must yield KeyE when rescue target is active')
    assert.equal(ctrl.getProbe().panelOpen, false)

    // When no rescue target is active, KeyE triggers scenic framing, faces lookAt, and stops propagation
    rescueReady = false
    const siteRes = fireKeyE()
    assert.equal(siteRes.defaultPrevented, true)
    assert.equal(siteRes.stopped, true, 'must stopImmediatePropagation to prevent KeyE double-fire')
    assert.equal(ctrl.getProbe().panelOpen, true)
    assert.equal(ctrl.getProbe().activeSiteId, 'huaxia-plaza')
    const huaxia = QIXING_SITES.find(s => s.id === 'huaxia-plaza')
    assert.ok(faced && forwardDotTarget(571, 407, huaxia.lookAt[0], huaxia.lookAt[2], faced.yaw) > 0.9999)
    assert.ok(events.includes('qixing:view'))

    // Cross-tab union merge: Tab B writes a different site to localStorage after Tab A booted;
    // when Tab A visits a new site later, saveVisits must preserve both without clobbering Tab B.
    const tabStorage = makeStorage()
    globalThis.localStorage = tabStorage
    let tabAPos = {x: 571, y: 155.2, z: 407} // huaxia-plaza
    const tabA = mountQixingPark({
      getPlayerPos: () => tabAPos,
      isWalkingOnFoot: () => true,
      isUiBlocked: () => false,
      faceWalker: () => {},
      recoverStamina: () => true,
      showToast: () => {},
    })
    tabA.step(0.2) // saves ['huaxia-plaza']
    // Simulate Tab B writing ['guihai-beilin'] concurrently
    tabStorage.setItem('glol.qixing.visits', JSON.stringify(['guihai-beilin']))
    // Tab A now walks to a brand-new site (camel-lookout) and persists
    tabAPos = {x: 868, y: 158.3, z: 839}
    tabA.step(0.2)
    const persisted = JSON.parse(tabStorage.getItem('glol.qixing.visits') || '[]')
    assert.ok(
      persisted.includes('guihai-beilin') && persisted.includes('huaxia-plaza') && persisted.includes('camel-lookout'),
      `expected cross-tab union to keep all 3 visits, got ${JSON.stringify(persisted)}`,
    )
    tabA.dispose()
    globalThis.localStorage = storage

    // Walk inside Lansheng Pavilion rest radius -> prompts rest & recovers stamina
    ctrl.getProbe().close()
    pos = {x: 654, y: 155.8, z: 636}
    ctrl.step(0.2)
    assert.equal(ctrl.getProbe().prompt?.kind, 'rest')
    assert.equal(ctrl.getProbe().prompt?.id, 'rest-lansheng-pavilion')
    assert.equal(ctrl.getProbe().trigger(), true)
    assert.equal(staminaRecovered, 1)
    assert.equal(toasts.length, 1)
    assert.ok(events.includes('qixing:hook'))
  } finally {
    ctrl.dispose()
    globalThis.window = prevWin
    globalThis.document = prevDoc
    globalThis.localStorage = prevStorage
  }
})

test('qixing CSS and module obey Guilin design rules (no rAF, no gradients, no emojis, hotbar clearance)', () => {
  const css = readFileSync(new URL('./qixing.css', import.meta.url), 'utf8')
  const ts = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
  assert.equal(/linear-gradient|radial-gradient|conic-gradient/.test(css), false, 'no CSS gradients')
  assert.equal(/requestAnimationFrame|setAnimationLoop/.test(ts), false, 'no private rAF loops')
  assert.equal(/\p{Extended_Pictographic}/u.test(ts + css), false, 'no emoji decorations')
  assert.ok(css.includes('body[data-hotbar="on"]'), 'must clear desktop/mobile walking hotbar')
})
