// IDOK-758 acceptance for 桂林中学·临桂校区 (guizhong_lingui).
// Static checks on the packed GLB and the gameplay registries, then the geometric checks in
// pipeline/check_guizhong_lingui.py (building outlines vs survey, track, residual world buildings).
// Run: node --import tsx scripts/verify-guizhong-lingui.mjs   (needs gltfpack on PATH or GLTFPACK, and raw/)
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {QUIET_ZONES, getQuietZoneAt} from '../web/src/game/quiet-zones.ts'
import {CAMPUS_RETURN, campusReturn} from '../web/src/drone/campus-return.ts'
import {mapLandmarks} from '../web/src/play/map-landmarks.ts'

const ID = 'guizhong_lingui'
const glb = readFileSync(`public/landmarks/${ID}.glb`)
const jsonLength = glb.readUInt32LE(12)
const doc = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'))
const bin = glb.subarray(20 + jsonLength + 8)
const nodes = doc.nodes.map(n => n.name ?? '')

// LOD nodes and a collision body
for (const lod of ['lod0', 'lod1', 'lod2']) assert.ok(nodes.includes(lod), `missing ${lod}`)
assert.ok(nodes.some(n => n.startsWith('collision')), 'missing collision body')

// Draw calls per LOD = primitives under that LOD's children (budget 6)
const byName = Object.fromEntries(doc.nodes.map((n, i) => [n.name, i]))
const drawCalls = {}
for (const lod of ['lod0', 'lod1', 'lod2']) {
  const count = i => (doc.nodes[i].mesh === undefined ? 0 : doc.meshes[doc.nodes[i].mesh].primitives.length)
    + (doc.nodes[i].children ?? []).reduce((sum, c) => sum + count(c), 0)
  drawCalls[lod] = count(byName[lod])
  assert.ok(drawCalls[lod] > 0, `${lod} has no geometry`)
  assert.ok(drawCalls[lod] <= 6, `${lod} draw calls ${drawCalls[lod]} > 6`)
}

// Textures: KTX2 only, longest side <= 1024
const textures = (doc.images ?? []).map(image => {
  const view = doc.bufferViews[image.bufferView]
  const header = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + 28)
  assert.equal(image.mimeType, 'image/ktx2')
  return [header.readUInt32LE(20), header.readUInt32LE(24)]
})
for (const [w, h] of textures) assert.ok(Math.max(w, h) <= 1024, `texture ${w}x${h} > 1024`)

// Registry: landmark entry, car-free quiet zone, open campus (no drone hand-back), map entry outside the gate
const entry = JSON.parse(readFileSync('pipeline/landmarks.json', 'utf8')).find(e => e.id === ID)
assert.ok(entry && entry.schoolGround && entry.collision === 'mesh' && entry.replace?.polygon && entry.flatten?.polygon)
const site = JSON.parse(readFileSync(`pipeline/data/landmarks/${ID}-site.json`, 'utf8'))
assert.deepEqual(entry.replace.polygon, site.coverage, 'replace polygon must be the 757 cull region')
assert.deepEqual(entry.flatten.polygon, site.coverage, 'flatten polygon must be the 757 cull region')
const zone = QUIET_ZONES.find(z => z.id === ID)
assert.ok(zone, 'quiet zone missing')
assert.equal(CAMPUS_RETURN[ID], undefined, 'open campus must not hand drone wrecks back to the street')
const [cx, cz] = zone.polygon.reduce(([x, z], p) => [x + p[0] / zone.polygon.length, z + p[1] / zone.polygon.length], [0, 0])
assert.equal(getQuietZoneAt(cx, cz, 0)?.id, ID)
assert.equal(campusReturn(cx, cz), null)
const map = mapLandmarks.find(m => m.id === 'guizhong-lingui')
assert.ok(map && map.name === '桂林中学·临桂校区')
assert.equal(getQuietZoneAt(map.x, map.z, 5), null, 'teleport must land outside the campus gate')

// Geometry: outlines vs survey, track, residual world buildings
const py = spawnSync('uv', ['run', '--locked', 'python', 'pipeline/check_guizhong_lingui.py'], {encoding: 'utf8', maxBuffer: 1 << 26})
const report = JSON.parse(py.stdout.trim().split('\n').at(-1))
const worst = [...report.buildings].sort((a, b) => b.p95M - a.p95M)[0]
console.log(JSON.stringify({drawCalls, textures, buildings: report.buildingCount, worstOutline: worst,
  trackOuter: report.trackOuter, residualWorldBuildings: report.residualWorldBuildings, failures: report.failures}))
assert.equal(report.buildingCount.model, site.buildings.length)
assert.deepEqual(report.failures, [])
assert.equal(py.status, 0)
console.log('guizhong_lingui verify OK')
