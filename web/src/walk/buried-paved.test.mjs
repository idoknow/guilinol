// IDOK-865: 被可见地表埋没的铺装不得压过 ground 成为 spawn / unstuck 落点（伏波山凉亭旁废铺装）。
import test from 'node:test'
import assert from 'node:assert/strict'
import {BURIED_PAVED_DROP, pickSpawnSupport, usablePaved} from './buried-paved.ts'

const paved = y => ({y, kind: 'sidewalk'})

test('a sidewalk buried 0.66 m under the visible grass is rejected as spawn/unstuck support', () => {
  assert.equal(usablePaved(paved(145.569), {y: 146.286}, false), null)
})

test('a road buried under terrain is rejected the same way', () => {
  assert.equal(usablePaved({y: 140.1, kind: 'road'}, {y: 146.286}, false), null)
})

test('a kerb lip within the drop threshold still wins over ground', () => {
  const sw = paved(146.2)
  assert.equal(usablePaved(sw, {y: 146.286}, false), sw)
})

test('exactly at the threshold is kept', () => {
  const sw = paved(146.286 - BURIED_PAVED_DROP)
  assert.equal(usablePaved(sw, {y: 146.286}, false), sw)
})

test('paved above the ground is kept', () => {
  const sw = paved(147)
  assert.equal(usablePaved(sw, {y: 146.286}, false), sw)
})

test('tunnel / underpass road below ground stays usable', () => {
  const road = {y: 140, kind: 'road'}
  assert.equal(usablePaved(road, {y: 146.286}, true), road)
})

test('without a ground hit the paved surface is kept', () => {
  const sw = paved(145.569)
  assert.equal(usablePaved(sw, null, false), sw)
})

test('no paved surface stays null', () => {
  assert.equal(usablePaved(null, {y: 146.286}, false), null)
})

const hit = (y, slope = 0) => ({y, slope})
const caster = layers => kind => layers[kind] ?? null

test('pickSpawnSupport: the buried fubo sidewalk loses to the visible grass (IDOK-865)', () => {
  const ground = hit(146.286, 0.2)
  const got = pickSpawnSupport(caster({sidewalk: hit(145.569), ground}), {}, -31.05, -669.36)
  assert.equal(got.support, ground)
  assert.equal(got.walk, null)
  assert.equal(got.paved, null)
})

test('pickSpawnSupport: a sidewalk lip within the threshold still wins', () => {
  const sw = hit(146.2)
  const got = pickSpawnSupport(caster({sidewalk: sw, ground: hit(146.286)}), {}, 0, 0)
  assert.equal(got.support, sw)
  assert.equal(got.walk, sw)
})

test('pickSpawnSupport: buried sidewalk falls through to a visible road', () => {
  const road = hit(146.2)
  const got = pickSpawnSupport(caster({sidewalk: hit(145.569), road, ground: hit(146.286)}), {}, 0, 0)
  assert.equal(got.walk, null)
  assert.equal(got.paved, road)
  assert.equal(got.support, road)
})

test('pickSpawnSupport: a bridge deck is exempt from the burial filter', () => {
  const deck = hit(150)
  const got = pickSpawnSupport(caster({deck, ground: hit(151)}), {}, 0, 0)
  assert.equal(got.support, deck)
})

test('pickSpawnSupport: unpaved ground stays the support', () => {
  const ground = hit(146.286)
  const got = pickSpawnSupport(caster({ground}), {}, 0, 0)
  assert.equal(got.support, ground)
  assert.equal(got.paved, null)
})
