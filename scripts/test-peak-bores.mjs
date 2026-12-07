import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {carvePeak, peakBoreGeometry, setPeakBores} from '../web/src/peak-bores.ts'

// A straight bore 40 m along +x at floor 100, through a peak called 'hill'.
const bore = {
  way: 1,
  segment: 0,
  peakBore: true,
  peaks: ['hill'],
  mouths: [true, true],
  portals: [
    [0, 100, 0],
    [40, 100, 0],
  ],
  length: 40,
  halfWidth: 5,
  clearance: 5,
  approach: 0,
  stations: [
    [0, 100],
    [20, 100],
    [40, 100],
  ],
}

test('carves peak triangles inside the bore box and keeps the rest', () => {
  setPeakBores([bore])
  // Two flat triangles at y 102: one across the bore, one far away.
  const vertices = [
    [-10, 102, -20],
    [50, 102, -20],
    [20, 102, 30],
    [100, 102, 100],
    [110, 102, 100],
    [100, 102, 110],
  ]
  const carved = carvePeak('hill', [0, 1, 2, 3, 4, 5], i => [...vertices[i], i / 10])
  assert(carved)
  assert.deepEqual([...carved.kept], [3, 4, 5])
  assert.equal(carved.stride, 4)
  for (let at = 0; at < carved.pieces.length; at += carved.stride * 3) {
    const cx = (carved.pieces[at] + carved.pieces[at + 4] + carved.pieces[at + 8]) / 3,
      cz = (carved.pieces[at + 2] + carved.pieces[at + 6] + carved.pieces[at + 10]) / 3
    assert(!(cx > 0 && cx < 40 && Math.abs(cz) < 5), `piece centroid ${cx},${cz} inside the bore`)
  }
  // Above the roof (clearance + slab) nothing is cut; other peaks are untouched.
  assert.equal(
    carvePeak('hill', [0, 1, 2], i => [vertices[i][0], 120, vertices[i][2]]),
    null,
  )
  assert.equal(
    carvePeak('other', [0, 1, 2], i => vertices[i]),
    null,
  )
})

test('draws the bore shell per tile and cuts the ground under it', () => {
  const ground = new THREE.PlaneGeometry(256, 256, 64, 64)
  ground.rotateX(-Math.PI / 2)
  ground.translate(128, 101, 128)
  const before = ground.index.count
  const meshes = peakBoreGeometry({x: 0, z: -128}, [bore], ground)
  assert(meshes?.fringe)
  assert(ground.index.count < before)
  const floor = meshes.floor.geometry.getAttribute('position')
  for (let i = 0; i < floor.count; i++) assert(Math.abs(floor.getY(i) - 100.05) < 0.02)
  assert(
    meshes.walls.geometry.getAttribute('position').count > 0 &&
      meshes.stone.geometry.getAttribute('position').count > 0,
  )
  assert.equal(peakBoreGeometry({x: 1024, z: 1024}, [bore]), null)
})
