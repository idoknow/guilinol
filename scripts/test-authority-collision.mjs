#!/usr/bin/env node
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import R from '@dimforge/rapier3d-compat'

import {
  collisionPackDigest,
  createCollisionWorld,
  describeCollider,
  sealCollisionPack,
} from '../lib/sim/collision-world.mjs'

const MANIFEST = Object.freeze({
  version: 4,
  formatVersion: 9,
  bbox: [0, 0, 1, 1],
  extent: [-256, -256, 512, 512],
  chunkSize: 256,
  grid: 4,
  region: {local: [[-128, -128], [128, -128], [128, 128], [-128, 128], [-128, -128]], geographic: [], chunks: []},
  chunks: [{x: -256, z: -256, file: 'unit.glc', bytes: 1}],
  hashes: {'unit.glc': '12345678'},
})

const asBase64 = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')

async function unitPack(colliderSpecs) {
  return sealCollisionPack({
    schema: 'authority-collision/v1',
    rapier: '0.21.0',
    manifest: MANIFEST,
    source: {kind: 'shape-unit', manifestSha256: await collisionPackDigest(MANIFEST)},
    coverage: {kind: 'unit', center: [0, 0], radius: 128},
    physics: {gravity: [0, -20, 0], timestep: 1 / 60},
    actor: {
      halfHeight: 0.56,
      radius: 0.29,
      height: 1.7,
      controller: {
        offset: 0.025,
        up: [0, 1, 0],
        maxSlopeClimbAngle: 52 * Math.PI / 180,
        minSlopeSlideAngle: 52 * Math.PI / 180,
        autostep: [0.62, 0.08, false],
        snapToGround: 0.65,
        slideEnabled: true,
        normalNudgeFactor: 0.001,
      },
    },
    colliders: colliderSpecs,
    water: [],
    verification: {rays: []},
  })
}

await R.init()

test('actual shape descriptors round-trip through a sealed pack and Rapier world', async t => {
  const source = new R.World({x: 0, y: -20, z: 0})
  t.after(() => source.free())
  const triangleVertices = new Float32Array([-4, 3, -5, 4, 5, -5, 0, 4, 5])
  const triangleIndices = new Uint32Array([0, 1, 2])
  const sourceColliders = [
    source.createCollider(R.ColliderDesc.cuboid(3, 0.2, 2).setTranslation(1, 2, 3)),
    source.createCollider(R.ColliderDesc.cylinder(1.8, 0.42).setTranslation(-3, 11, 4)),
    source.createCollider(R.ColliderDesc.trimesh(triangleVertices, triangleIndices, R.TriMeshFlags.FIX_INTERNAL_EDGES).setTranslation(10, 20, 30)),
    source.createCollider(R.ColliderDesc.heightfield(1, 1, new Float32Array([1, 2, 3, 4]), {x: 8, y: 1, z: 8}, R.HeightFieldFlags.FIX_INTERNAL_EDGES).setTranslation(-7, -2, 9)),
  ]
  const colliders = sourceColliders.map((collider, index) => describeCollider(
    collider,
    ['sidewalk', 'tree', 'road', 'ground'][index],
    ['box', 'trunk', 'mesh', 'field'][index],
  ))
  const pack = await unitPack(colliders)
  assert.equal(Object.isFrozen(pack), true)
  assert.equal(Object.isFrozen(pack.colliders), true)
  assert.deepEqual(pack.colliders.map(spec => spec.type), ['cuboid', 'cylinder', 'trimesh', 'heightfield'])
  assert.deepEqual(pack.colliders.map(spec => spec.kind), ['sidewalk', 'tree', 'road', 'ground'])
  assert.equal(pack.colliders[2].vertices, asBase64(triangleVertices))
  assert.equal(pack.colliders[2].indices, asBase64(triangleIndices))
  assert.equal(pack.colliders[2].translation[1], 20)
  assert.equal(pack.colliders[3].flags, R.HeightFieldFlags.FIX_INTERNAL_EDGES)

  const collision = await createCollisionWorld(pack)
  t.after(() => collision.dispose())
  assert.deepEqual(collision.stats().types, {cuboid: 1, cylinder: 1, trimesh: 1, heightfield: 1})
  assert.deepEqual(collision.exportColliders(), colliders)
  assert.equal(collision.withinBounds(127, 127), true)
  assert.equal(collision.withinBounds(129, 0), false)
  assert.equal(collision.stats().actorCount, 0)
  assert.equal(pack.colliders[2].type, 'trimesh')
})

test('tampering and non-current Rapier packs are rejected before construction', async () => {
  const pack = await unitPack([{type: 'cuboid', kind: 'ground', halfExtents: [2, 0.1, 2], translation: [0, 0, 0], rotation: [0, 0, 0, 1]}])
  const changed = structuredClone(pack)
  changed.colliders[0].halfExtents[1] = 10
  await assert.rejects(() => createCollisionWorld(changed), /integrity/i)
  const wrongRapier = structuredClone(pack)
  wrongRapier.rapier = '0.20.0'
  await assert.rejects(() => createCollisionWorld(wrongRapier), /integrity|Rapier/i)
})

test('shared world leases move independently without colliding with another actor capsule', async t => {
  const pack = await unitPack([])
  const collision = await createCollisionWorld(pack)
  t.after(() => collision.dispose())
  const spawn = {x: 0, y: 4, z: 0, yaw: 0}
  const first = await collision.createWorldLease({spawn, worldId: 'region-instance-a'})
  const second = await collision.createWorldLease({spawn, worldId: 'region-instance-a'})
  t.after(() => { first.dispose(); second.dispose() })
  assert.equal(collision.stats().actorCount, 2)
  assert.equal(first.world, second.world)
  for (const lease of [first, second]) {
    const move = lease.computeMovement({x: 1, y: 0, z: 0})
    assert.ok(Math.abs(move.x - 1) < 1e-6, `actor capsule blocked another lease: ${JSON.stringify(move)}`)
    lease.applyMovement(move)
  }
  first.dispose()
  second.dispose()
  assert.equal(collision.stats().actorCount, 0)
  assert.equal(collision.stats().colliders, 0)
})

test('water cells use the original tile coordinates and sentinel/depth rules', async t => {
  const water = new Int16Array(4225).fill(-32768)
  const terrain = new Int16Array(4225).fill(1400)
  water[0] = 1500
  water[1] = 1404
  water[65] = 1600
  const pack = await unitPack([])
  const editable = structuredClone(pack)
  editable.water.push({file: 'unit.glc', x: 0, z: 0, water: asBase64(water), terrain: asBase64(terrain)})
  const sealed = await sealCollisionPack((({integrity, ...rest}) => rest)(editable))
  const collision = await createCollisionWorld(sealed)
  t.after(() => collision.dispose())
  assert.equal(collision.waterAt(0, 0), 150)
  assert.equal(collision.waterAt(4, 0), null)
  assert.equal(collision.waterAt(0, 4), 160)
  assert.equal(collision.waterAt(8, 0), null)
})

const packPath = process.env.AUTHORITY_COLLISION_PACK ?? process.argv.find(arg => arg.startsWith('--pack='))?.slice('--pack='.length)
test('browser-created real city pack rebuilds and matches source ray samples', {skip: !packPath}, async t => {
  const pack = JSON.parse(await readFile(packPath, 'utf8'))
  assert.equal(pack.source.kind, 'createPhysics')
  assert.ok(pack.manifest.chunks.length > 0)
  assert.ok(pack.colliders.length > 10)
  assert.ok(pack.colliders.some(spec => spec.type === 'heightfield'), 'real terrain fields were flattened or dropped')
  assert.ok(pack.colliders.some(spec => spec.type === 'trimesh'), 'real road/building meshes were flattened or dropped')
  assert.ok(pack.colliders.some(spec => spec.type === 'cuboid'), 'real barriers/building volumes were dropped')
  assert.ok(pack.colliders.some(spec => spec.indices?.length > 100), 'real pack has no substantial mesh geometry')
  assert.ok(pack.verification.rays.length >= 3, 'real source did not provide collision verification rays')
  const collision = await createCollisionWorld(pack, {trusted: true, expectedSource: 'createPhysics'})
  t.after(() => collision.dispose())
  assert.deepEqual(collision.exportColliders(), pack.colliders)
  for (const sample of pack.verification.rays) {
    const hit = collision.castSample(sample)
    assert.ok(hit, `source ray has no hit in rebuilt world: ${sample.kind}/${sample.source}`)
    assert.ok(Math.abs(hit.timeOfImpact - sample.timeOfImpact) < 1e-3,
      `${sample.kind}/${sample.source}: source ${sample.timeOfImpact}, rebuilt ${hit.timeOfImpact}`)
    assert.equal(hit.kind, sample.kind)
    assert.ok(Math.abs(hit.point[1] - sample.point[1]) < 1e-3)
  }
  console.log('REAL_COLLISION', JSON.stringify({...collision.stats(), rays: pack.verification.rays.length, manifestSha256: pack.source.manifestSha256}))
})
