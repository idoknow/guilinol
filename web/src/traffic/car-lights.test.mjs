import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {CAR_KINDS} from '../walk/car-catalog.ts'
import {lensSurfaces} from '../walk/lens-surfaces.ts'
import {VEHICLE_MAT} from '../look/vehicle-material.ts'
import {carLights} from './car-lights.ts'
import {releaseSourceGeometry, trafficModels} from './models.ts'

test('灯面沿用 33 款车的灯罩和贴地矩阵，切换车型和远景后不残留旧灯', () => {
  const {geometries, far} = trafficModels()
  const camera = new T.PerspectiveCamera()
  camera.position.set(0, 1, -6)
  const scene = new T.Scene()
  const lights = carLights(scene, camera, geometries)
  const lamps = scene.getObjectByName('car lights (brake, indicators)')
  const glow = scene.getObjectByName('car light glow')
  const pose = new T.Matrix4()
    .makeRotationFromEuler(new T.Euler(0.14, -0.24, 0.11, 'YXZ'))
    .scale(new T.Vector3(0.82, 0.82, 0.82))
    .setPosition(1, 0.3, 0)
  const actor = {scale: 0.82, brake: true, indicator: 'hazard'}
  const draw = (geometry, t = 0) => {
    lights.begin(t)
    lights.add(actor, geometry, pose)
    lights.end()
  }
  const ray = new T.Raycaster()
  const mat = new T.MeshBasicMaterial({side: T.DoubleSide})
  for (const kind of CAR_KINDS) {
    const id = geometries.findIndex(g => g.name === kind)
    const body = geometries[id]
    const {aMask, position} = body.attributes
    const vertices = new Set()
    for (let i = 0; i < position.count; i++)
      if (aMask.getW(i) === VEHICLE_MAT.LAMP)
        vertices.add(new T.Vector3().fromBufferAttribute(position, i).toArray().join())
    const mesh = new T.Mesh(body, mat)
    for (const g of [body, geometries[far[id]]]) {
      const head = lensSurfaces(g, 'car', true),
        tail = lensSurfaces(g, 'car', false)
      for (const key of ['left', 'right']) {
        assert.ok(head[key].main.length && tail[key].main.length, g.name)
        if (g === body) assert.ok(tail[key].turn.length, g.name)
      }
    }
    const high = lensSurfaces(body, 'car', false).center
    assert.equal(high.length, 18, kind)
    // A rear window may slope sharply or end a metre short of the bumper. Check all four corners.
    const normal = new T.Triangle(...[0, 3, 6].map(i => new T.Vector3().fromArray(high, i))).getNormal(new T.Vector3())
    assert.ok(normal.z < 0, kind)
    for (let i = 0; i < high.length; i += 3) {
      ray.set(new T.Vector3().fromArray(high, i).addScaledVector(normal, 0.005), normal.clone().negate())
      const hit = ray.intersectObject(mesh).find(h => aMask.getW(h.face.a) !== VEHICLE_MAT.LAMP)
      assert.ok(hit && Math.abs(hit.distance - 0.005) < 0.006, kind)
    }
    draw(id)
    if (glow.count !== 4) draw(id, 1 / 3)
    assert.equal(glow.count, 4, kind)
    for (const slot of [0, 1, 2]) {
      assert.ok(lamps.getVisibleAt(slot))
      const actual = new T.Matrix4()
      lamps.getMatrixAt(slot, actual)
      assert.deepEqual(actual.elements, pose.elements.map(Math.fround))
      const {vertexStart, vertexCount} = lamps.getGeometryRangeAt(lamps.getGeometryIdAt(slot))
      assert.ok(vertexCount > 0)
      for (let i = vertexStart; i < vertexStart + vertexCount; i++) {
        const v = new T.Vector3().fromBufferAttribute(lamps.geometry.attributes.position, i)
        assert.ok(vertices.has(v.toArray().join()), kind)
        if (slot !== 0) assert.ok(slot === 1 ? v.x > 0 : v.x < 0, kind)
      }
    }
    assert.ok(geometries[far[id]].attributes.position.count / 3 < 380, kind)
  }
  releaseSourceGeometry(geometries)
  actor.indicator = 'none'
  draw(0)
  assert.equal(glow.count, 2)
  assert.equal(lamps.getVisibleAt(1), false)
  camera.position.z = -100
  draw(far[0])
  assert.equal(lamps.visible, false)
  assert.equal(glow.count, 2)
  camera.position.z = -190
  draw(far[0])
  assert.equal(glow.count, 0)
  lights.dispose()
  mat.dispose()
  assert.equal(scene.children.length, 0)
})
