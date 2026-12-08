// IDOK-1216 mascot suit: geometry budget, skin data sanity, and the controller wrapper hiding / restoring the figure.
// node --import tsx --test web/src/walk/mascot-suit.test.mjs
import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as T from 'three'
import {OUTFIT_ITEMS_BY_ID, OUTFIT_PRESETS} from '../game/catalog.ts'
import {createMascotSuitMesh, isMascotSuit, MASCOT_SUITS, mascotSuitStats, withMascotSuit} from './mascot-suit.ts'

const JOINTS = {
  pelvis: [0, 0.917, -0.05],
  spine_01: [0, 1.017, -0.024],
  spine_02: [0, 1.14, -0.009],
  spine_03: [0, 1.282, -0.013],
  neck_01: [0, 1.452, -0.051],
  head: [0, 1.568, 0.011],
  upperarm_l: [0.174, 1.446, -0.065],
  lowerarm_l: [0.47, 1.444, -0.073],
  hand_l: [0.75, 1.439, -0.068],
  upperarm_r: [-0.174, 1.446, -0.065],
  lowerarm_r: [-0.47, 1.444, -0.073],
  hand_r: [-0.75, 1.439, -0.068],
  thigh_l: [0.089, 0.932, 0.001],
  calf_l: [0.089, 0.526, 0.019],
  foot_l: [0.089, 0.098, -0.048],
  ball_l: [0.089, 0.015, 0.113],
  thigh_r: [-0.089, 0.932, 0.001],
  calf_r: [-0.089, 0.526, 0.019],
  foot_r: [-0.089, 0.098, -0.048],
  ball_r: [-0.089, 0.015, 0.113],
}

function rig(scale = 1) {
  const bones = Object.entries(JOINTS).map(([name, p]) => {
    const b = new T.Bone()
    b.name = name
    b.position.set(p[0] * scale, p[1] * scale, p[2] * scale)
    return b
  })
  const root = new T.Group()
  for (const b of bones) root.add(b)
  root.updateMatrixWorld(true)
  const skeleton = new T.Skeleton(bones)
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 0, 1, 0, 1, 0, 0], 3))
  geo.setAttribute('skinIndex', new T.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4))
  geo.setAttribute('skinWeight', new T.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4))
  const base = new T.SkinnedMesh(geo, new T.MeshBasicMaterial())
  root.add(base)
  base.bind(skeleton)
  return {root, base, skeleton}
}

test('the costume is a free default-owned top + preset, flagged out of random mixes', () => {
  assert.ok(isMascotSuit('top_naiwa_suit') && !isMascotSuit('top_default_tee') && !isMascotSuit(undefined))
  for (const id of Object.keys(MASCOT_SUITS)) {
    const item = OUTFIT_ITEMS_BY_ID[id]
    assert.equal(item?.slot, 'top')
    assert.equal(item?.costume, true)
    // free and owned from the start so it shows up in the character editor (IDOK-1216)
    assert.equal(item.defaultOwned, true)
    assert.ok(OUTFIT_PRESETS.some(p => p.items.top === id && p.defaultOwned === true))
  }
})

test('suit geometry: budget, normalised weights, valid bones and indices', () => {
  const {skeleton} = rig()
  const stats = mascotSuitStats('top_naiwa_suit', skeleton)
  assert.ok(stats)
  assert.ok(stats.vertices < 14000, `vertices ${stats.vertices}`)
  assert.ok(stats.triangles < 26000, `triangles ${stats.triangles}`)
  const mesh = createMascotSuitMesh('top_naiwa_suit', rig().base)
  const g = mesh.geometry
  const si = g.getAttribute('skinIndex'),
    sw = g.getAttribute('skinWeight'),
    pos = g.getAttribute('position')
  for (let i = 0; i < sw.count; i++) {
    const s = sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i)
    assert.ok(Math.abs(s - 1) < 1e-4, `weights at ${i} sum ${s}`)
    for (const k of [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)]) assert.ok(k >= 0 && k < skeleton.bones.length)
  }
  const idx = g.index
  for (let i = 0; i < idx.count; i++) assert.ok(idx.getX(i) < pos.count)
  g.computeBoundingBox()
  const bb = g.boundingBox
  assert.ok(bb.min.y > -0.01 && bb.max.y < 1.8 && bb.max.y > 1.7, `height ${bb.min.y}..${bb.max.y}`)
  // front of the belly faces +z (outward normals)
  let best = -1,
    bestZ = -Infinity
  for (let i = 0; i < pos.count; i++)
    if (Math.abs(pos.getY(i) - 1) < 0.02 && pos.getZ(i) > bestZ) {
      bestZ = pos.getZ(i)
      best = i
    }
  assert.ok(g.getAttribute('normal').getZ(best) > 0.8)
})

test('smaller bodies get a scaled suit', () => {
  const {skeleton} = rig(0.9)
  const mesh = createMascotSuitMesh('top_naiwa_suit', rig(0.9).base)
  mesh.geometry.computeBoundingBox()
  assert.ok(mesh.geometry.boundingBox.max.y < 1.65)
  assert.ok(mascotSuitStats('top_naiwa_suit', skeleton))
})

test('wrapper hides the human parts while worn and restores them after', () => {
  const {root, base} = rig()
  const face = new T.Group()
  face.name = 'creator-face'
  const hat = new T.Mesh()
  hat.name = 'outfit_hat_guilin_cap'
  root.add(face, hat)
  let applied = {top: 'top_default_tee'}
  const inner = {
    applyEquipped(e) {
      applied = {...e}
      root.userData.appliedOutfit = applied
      base.geometry.setDrawRange(0, Infinity)
      hat.visible = true
    },
    setRidingEbike() {},
    setAutoHelmet() {},
    setPreview() {},
    clearPreview() {},
    getSnapshot: () => ({}),
    dispose() {},
  }
  const ctrl = withMascotSuit(inner, root, base)
  ctrl.applyEquipped({top: 'top_naiwa_suit'})
  assert.ok(root.getObjectByName('mascot-suit'))
  assert.equal(base.geometry.drawRange.count, 0)
  assert.equal(face.visible, false)
  assert.equal(hat.visible, false)
  ctrl.applyEquipped({top: 'top_default_tee'})
  assert.equal(root.getObjectByName('mascot-suit'), undefined)
  assert.equal(base.geometry.drawRange.count, Infinity)
  assert.equal(face.visible, true)
  assert.equal(hat.visible, true)
  ctrl.applyEquipped({top: 'top_naiwa_suit'})
  ctrl.dispose()
  assert.equal(root.getObjectByName('mascot-suit'), undefined)
  assert.equal(face.visible, true)
})
