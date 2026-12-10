// Landmark LOD0 triangles in world metres, as placed by web/src/landmarks.ts (position, rotation.y in degrees).
// Decoded like pipeline/glb-triangles.mjs: textures stripped, meshopt geometry decoded with three's GLTFLoader.
import {readFileSync, existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {Matrix4, Vector3} from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js'

async function parse(path) {
  const bytes = readFileSync(path),
    length = bytes.readUInt32LE(12)
  const model = JSON.parse(bytes.subarray(20, 20 + length).toString())
  for (const key of ['textures', 'images', 'materials']) delete model[key]
  for (const mesh of model.meshes ?? []) for (const primitive of mesh.primitives) delete primitive.material
  for (const key of ['extensionsUsed', 'extensionsRequired'])
    if (model[key]) model[key] = model[key].filter(name => name !== 'KHR_texture_basisu')
  const text = Buffer.from(JSON.stringify(model)),
    padded = Math.ceil(text.length / 4) * 4
  const header = Buffer.from(bytes.subarray(0, 20))
  header.writeUInt32LE(bytes.length - length + padded, 8)
  header.writeUInt32LE(padded, 12)
  const glb = Buffer.concat([header, text, Buffer.alloc(padded - text.length, 32), bytes.subarray(20 + length)])
  const {scene} = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length), '')
  return scene
}

/** {id, tris: Float32Array (9 per triangle, world metres), box: [minX, minZ, maxX, maxZ]} per landmark with a model. */
export async function landmarkTriangles(manifest, dir) {
  const out = []
  for (const entry of manifest.landmarks ?? []) {
    const path = `${dir}/${entry.file.replace(/^landmarks\//, '')}`
    if (!existsSync(path)) continue
    const scene = await parse(path)
    scene.position.fromArray(entry.position)
    scene.rotation.y = (entry.rotation * Math.PI) / 180
    scene.updateMatrixWorld(true)
    const hasLod0 = !!scene.getObjectByName('lod0'),
      coords = [],
      v = new Vector3(),
      m = new Matrix4()
    scene.traverse(node => {
      if (!node.isMesh) return
      let lod0 = false,
        skip = false
      for (let p = node; p; p = p.parent) {
        if (p.name.startsWith('lod0')) lod0 = true
        if (/^collision|^lod[12]/i.test(p.name)) skip = true
      }
      if (skip || (hasLod0 && !lod0)) return
      const index = node.geometry.index,
        position = node.geometry.getAttribute('position')
      for (let instance = 0; instance < (node.isInstancedMesh ? node.count : 1); instance++) {
        if (node.isInstancedMesh) {
          node.getMatrixAt(instance, m)
          m.premultiply(node.matrixWorld)
        } else m.copy(node.matrixWorld)
        for (let at = 0; at < (index?.count ?? position.count); at++)
          coords.push(
            ...v
              .fromBufferAttribute(position, index ? index.getX(at) : at)
              .applyMatrix4(m)
              .toArray(),
          )
      }
    })
    const tris = Float32Array.from(coords)
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity
    for (let i = 0; i < tris.length; i += 3) {
      x0 = Math.min(x0, tris[i])
      x1 = Math.max(x1, tris[i])
      z0 = Math.min(z0, tris[i + 2])
      z1 = Math.max(z1, tris[i + 2])
    }
    out.push({id: entry.id, tris, box: [x0, z0, x1, z1]})
  }
  return out
}

/** The triangles of every landmark that overlap tile (x, z, 256 m), world metres. */
export function tileLandmarkTris(landmarks, x, z) {
  const parts = []
  for (const lm of landmarks) {
    const [x0, z0, x1, z1] = lm.box
    if (x1 < x || x0 > x + 256 || z1 < z || z0 > z + 256) continue
    const t = lm.tris,
      keep = []
    for (let i = 0; i < t.length; i += 9) {
      const minX = Math.min(t[i], t[i + 3], t[i + 6]),
        maxX = Math.max(t[i], t[i + 3], t[i + 6]),
        minZ = Math.min(t[i + 2], t[i + 5], t[i + 8]),
        maxZ = Math.max(t[i + 2], t[i + 5], t[i + 8])
      if (maxX < x || minX > x + 256 || maxZ < z || minZ > z + 256) continue
      for (let k = 0; k < 9; k++) keep.push(t[i + k])
    }
    if (keep.length) parts.push(keep)
  }
  return Float32Array.from(parts.flat())
}

// The building audit uses these same transformed LOD0 surfaces. Boxes select candidates;
// projected triangles preserve courtyards and gaps inside a landmark's bounding box.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [world, dir] = process.argv.slice(2)
  const manifest = JSON.parse(readFileSync(`${world}/manifest.json`, 'utf8'))
  for (const landmark of await landmarkTriangles(manifest, dir)) {
    const footprints = []
    const t = landmark.tris
    for (let i = 0; i < t.length; i += 9) {
      const ax = t[i + 3] - t[i],
        ay = t[i + 4] - t[i + 1],
        az = t[i + 5] - t[i + 2]
      const bx = t[i + 6] - t[i],
        by = t[i + 7] - t[i + 1],
        bz = t[i + 8] - t[i + 2]
      const nx = ay * bz - az * by,
        ny = az * bx - ax * bz,
        nz = ax * by - ay * bx
      if (Math.abs(ny) < 1e-6 || Math.abs(ny) < Math.hypot(nx, ny, nz) * 0.5) continue
      footprints.push([t[i], t[i + 2], t[i + 3], t[i + 5], t[i + 6], t[i + 8]])
    }
    console.log(JSON.stringify({id: landmark.id, box: landmark.box, footprints}))
  }
}
