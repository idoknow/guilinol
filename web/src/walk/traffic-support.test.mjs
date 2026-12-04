// IDOK-883: the support under a traffic wheel (`trafficSupportAt`) against the player's car support (`carSupportAt`).
import test from 'node:test'
import assert from 'node:assert/strict'
import {playerSupport, TRAFFIC_DECK_REACH} from './support.ts'

// A column of surfaces by kind; a ray from `origin` down `reach` hits the highest one in range.
const column = layers => playerSupport({
  surface: (x, z, kind, origin = 4000, reach = 6000) => {
    const ys = (layers[kind] ?? []).filter(y => y <= origin && y >= origin - reach)
    return ys.length ? {y: Math.max(...ys), slope: 0, thin: false} : null
  },
})

test('a lane on the ground over a tunnel stays on the ground, not on the tunnel floor below', () => {
  const s = column({road: [155.6], ground: [161]})
  assert.equal(s.carSupportAt(0, 0, 161).y, 155.6)
  assert.equal(s.trafficSupportAt(0, 0, 161).y, 161)
})

test('a lane baked on the ground under a low deck takes the deck', () => {
  const s = column({deck: [163.35], ground: [162.7]})
  assert.equal(s.carSupportAt(0, 0, 162.75).y, 162.7)
  assert.equal(s.trafficSupportAt(0, 0, 162.75).y, 163.35)
})

test('a deck higher than the reach is passed under; a road within the ray still wins over the ground', () => {
  const s = column({deck: [162.75 + TRAFFIC_DECK_REACH + .3], road: [162.8], ground: [162.6]})
  assert.equal(s.trafficSupportAt(0, 0, 162.75).y, 162.8)
})

test('with nothing within the ray, the highest road is still found', () => {
  const s = column({road: [151.2], ground: [149]})
  assert.equal(s.trafficSupportAt(0, 0, 145).y, 151.2)
})

test('a lane baked under its own road (road above the ray, within reach) takes the road, not the ground under it', () => {
  const s = column({road: [151.2], ground: [149]})
  assert.equal(s.trafficSupportAt(0, 0, 149).y, 151.2)
})
