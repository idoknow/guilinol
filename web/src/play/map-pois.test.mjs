import assert from 'node:assert/strict'
import test from 'node:test'
import {helipad} from '../helicopter/site.ts'
import {collectMapPois, formatPoiDistance, MAP_VENUES} from './map-pois.ts'

test('MAP_VENUES includes central square sightseeing helicopter at helipad coordinates', () => {
  const heli = MAP_VENUES.find(v => v.id === 'helicopter')
  assert.ok(heli, 'helicopter venue should exist')
  assert.equal(heli.label, '观光直升机')
  assert.equal(heli.glyph, '机')
  assert.equal(heli.x, helipad.x)
  assert.equal(heli.z, helipad.z)
  assert.match(heli.sub, /中心广场/)
})

test('collectMapPois collects shops, venues (including helicopter), docks, fishing shores, and only unlocked spots', () => {
  const lockedPois = collectMapPois({
    contains: () => true,
    unlocked: () => false,
    stamps: new Set(),
  })
  assert.ok(lockedPois.some(p => p.id === 'venue:helicopter' && p.group === 'venue'))
  assert.ok(lockedPois.some(p => p.id === 'venue:mifen'))
  assert.ok(lockedPois.some(p => p.id === 'venue:drinks'))
  assert.ok(lockedPois.some(p => p.group === 'dock'))
  assert.ok(lockedPois.some(p => p.group === 'fish'))
  assert.equal(lockedPois.filter(p => p.group === 'spot').length, 0)

  const unlockedPois = collectMapPois({
    contains: () => true,
    unlocked: () => true,
    stamps: new Set(['elephant']),
  })
  const elephant = unlockedPois.find(p => p.id === 'spot:elephant')
  assert.ok(elephant, 'unlocked spot should appear')
  assert.equal(elephant.done, true)
  assert.ok(unlockedPois.filter(p => p.group === 'spot').length > 0)
})

test('formatPoiDistance formats meters and kilometers cleanly', () => {
  assert.equal(formatPoiDistance(4), '10 m')
  assert.equal(formatPoiDistance(124), '120 m')
  assert.equal(formatPoiDistance(995), '1000 m')
  assert.equal(formatPoiDistance(1240), '1.2 km')
  assert.equal(formatPoiDistance(12400), '12 km')
})
