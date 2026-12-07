// IDOK-1156 Module E: Deterministic near-field instanced Guilin waterfront groundcover (2 draw calls/tile).
// Places subtropical riverbank reed/sedge tufts & smooth wet karst shore cobbles along natural unpaved water edges,
// strictly skipping roads, sidewalks, bluestone plazas (`IDOK-1039`), decks, and building footprints.
// Currently scoped to the downtown waterfront showcase corridor (`SHOWCASE_BOUNDS`); set `GROUNDCOVER_FULL_CITY = true`
// once approved to roll out across all river & lakefront chunks city-wide.
import * as THREE from 'three'
import {shareAtmosphere} from './atmosphere'
import {materialOverhaulUniforms} from './material-overhaul'
import {hdMaterialSet} from './hd-materials'

const GROUNDCOVER_FULL_CITY = true
const SHOWCASE_BOUNDS = {minX: -1160, maxX: -80, minZ: -320, maxZ: 1240}

function hashU32(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

let sharedReedGeo: THREE.BufferGeometry | null = null
let sharedReedMat: THREE.MeshStandardMaterial | null = null
let sharedStoneGeo: THREE.BufferGeometry | null = null
let sharedStoneMat: THREE.MeshStandardMaterial | null = null

function getReedAssets(): {geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial} {
  if (sharedReedGeo && sharedReedMat) return {geo: sharedReedGeo, mat: sharedReedMat}

  // 7 arched botanical sedge/reed blades fanning naturally from root crown (3 segments per blade -> 42 tris/tuft)
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const bladeCount = 7
  const segs = 3
  const baseCol = new THREE.Color(0x3e5c2c)
  const midCol = new THREE.Color(0x64833e)
  const tipCol = new THREE.Color(0x95aa56)
  const tmpCol = new THREE.Color()

  for (let b = 0; b < bladeCount; b++) {
    const az = (b / bladeCount) * Math.PI * 2 + (b % 2) * 0.24
    const cosA = Math.cos(az),
      sinA = Math.sin(az)
    const tx = -sinA,
      tz = cosA
    const h = 0.72 + (b % 3) * 0.22
    const lean = 0.24 + (b % 2) * 0.16
    const w0 = 0.082
    const r0 = 0.05 + (b % 3) * 0.04
    const baseVert = positions.length / 3

    for (let s = 0; s <= segs; s++) {
      const t = s / segs
      const bend = t * t * lean
      const cx = cosA * (r0 + bend)
      const cz = sinA * (r0 + bend)
      const cy = Math.sin(t * Math.PI * 0.52) * h
      const halfW = w0 * (1 - t * 0.86)
      tmpCol.copy(t < 0.5 ? baseCol : midCol).lerp(t < 0.5 ? midCol : tipCol, t < 0.5 ? t * 2 : (t - 0.5) * 2)
      const nx = cosA * 0.35,
        ny = 0.92,
        nz = sinA * 0.35
      for (const side of [-1, 1]) {
        positions.push(cx + tx * halfW * side, cy, cz + tz * halfW * side)
        normals.push(nx, ny, nz)
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b)
      }
    }
    for (let s = 0; s < segs; s++) {
      const i0 = baseVert + s * 2
      indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeBoundingSphere()

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.74,
    metalness: 0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.54,
  })
  mat.customProgramCacheKey = () => 'idok1156-waterfront-reeds-v2'
  mat.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    Object.assign(shader.uniforms, materialOverhaulUniforms)
    const uTimeDecl = shader.vertexShader.includes('uniform float uTime') ? '' : 'uniform float uTime;\n'
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${uTimeDecl}uniform float uMaterialOverhaul;\nvarying float vReedDist;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 reedWorld0 = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
float sway = sin(uTime * 1.65 + reedWorld0.x * 0.45 + reedWorld0.z * 0.37) * 0.045 * transformed.y * transformed.y;
transformed.x += sway;
transformed.z += sway * 0.65;
if (uMaterialOverhaul < 0.5) transformed *= 0.0001;`,
      )
      .replace('#include <project_vertex>', `#include <project_vertex>\nvReedDist = -mvPosition.z;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uMaterialOverhaul;\nvarying float vReedDist;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if (uMaterialOverhaul < 0.5 || vReedDist > 78.0) discard;
float rFade = smoothstep(52.0, 76.0, vReedDist);
if (rFade > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`,
      )
      .replace(
        '#include <opaque_fragment>',
        `#if NUM_HEMI_LIGHTS > 0
outgoingLight = max(outgoingLight, diffuseColor.rgb * (hemisphereLights[0].skyColor * 0.65 + hemisphereLights[0].groundColor * 0.35) * 0.24);
#endif
#include <opaque_fragment>`,
      )
  }

  sharedReedGeo = geo
  sharedReedMat = mat
  return {geo, mat}
}

function getStoneAssets(): {geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial} {
  if (sharedStoneGeo && sharedStoneMat) return {geo: sharedStoneGeo, mat: sharedStoneMat}

  // Smooth river-worn flattened karst boulder (larger organic rounded shore rock, no high-freq gravel sparkle)
  const geo = new THREE.IcosahedronGeometry(0.36, 1)
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i)
    const n = 1 + 0.12 * Math.sin(x * 8.3 + z * 7.7) + 0.06 * Math.cos(y * 10.1 - x * 6.4)
    pos.setXYZ(i, x * 1.25 * n, y * 0.52 * n + 0.05, z * 0.94 * n)
  }
  geo.computeVertexNormals()
  geo.computeBoundingSphere()

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.44,
    metalness: 0.0,
    envMapIntensity: 0.42,
  })
  mat.customProgramCacheKey = () => 'idok1156-waterfront-stones-v2'
  mat.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    const hdLime = hdMaterialSet('limestone')
    Object.assign(shader.uniforms, materialOverhaulUniforms, {
      uHdLimeColor: hdLime.color,
      uHdLimeArm: hdLime.arm,
      uHdLimeReady: hdLime.ready,
    })
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uMaterialOverhaul;\nvarying float vStoneDist;\nvarying vec3 vStoneW;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 stW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
vStoneW = stW.xyz;
if (uMaterialOverhaul < 0.5) transformed *= 0.0001;`,
      )
      .replace('#include <project_vertex>', '#include <project_vertex>\nvStoneDist = -mvPosition.z;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uMaterialOverhaul;\nuniform sampler2D uHdLimeColor, uHdLimeArm;\nuniform bool uHdLimeReady;\nvarying float vStoneDist;\nvarying vec3 vStoneW;\nfloat stHdRough;',
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if (uMaterialOverhaul < 0.5 || vStoneDist > 85.0) discard;
float sFade = smoothstep(58.0, 84.0, vStoneDist);
if (sFade > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
stHdRough = -1.0;
if (uHdLimeReady && vStoneDist < 72.0) {
  vec2 stUv = vec2(vStoneW.x + vStoneW.y * 0.45, vStoneW.z - vStoneW.y * 0.35) * 0.55;
  vec3 lAlb = texture2D(uHdLimeColor, stUv).rgb;
  vec3 lArm = texture2D(uHdLimeArm, stUv).rgb;
  float lLum = dot(lAlb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb *= clamp(0.70 + lAlb * 0.75 + lLum * 0.70, 0.65, 1.45) * mix(1.0, lArm.r, 0.42);
  stHdRough = clamp(lArm.g * 0.68, 0.28, 0.66);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
if (stHdRough >= 0.0) roughnessFactor = mix(roughnessFactor, stHdRough, 0.65);`,
      )
  }

  sharedStoneGeo = geo
  sharedStoneMat = mat
  return {geo, mat}
}

export interface TileGroundcoverHandle {
  readonly group: THREE.Group
  dispose(): void
}

export function buildTileWaterfrontGroundcover(
  tileX: number,
  tileZ: number,
  segments: number,
  step: number,
  water: Int16Array,
  underlay: Int16Array,
  terrainLevel: (lx: number, lz: number) => number,
  surfaceAt: (wx: number, wz: number) => number[],
): TileGroundcoverHandle | null {
  const tileMaxX = tileX + segments * step
  const tileMaxZ = tileZ + segments * step
  if (
    !GROUNDCOVER_FULL_CITY &&
    (tileMaxX < SHOWCASE_BOUNDS.minX ||
      tileX > SHOWCASE_BOUNDS.maxX ||
      tileMaxZ < SHOWCASE_BOUNDS.minZ ||
      tileZ > SHOWCASE_BOUNDS.maxZ)
  ) {
    return null
  }

  const stride = segments + 1
  const reeds: {lx: number; ly: number; lz: number; yaw: number; sx: number; sy: number; tint: number}[] = []
  const stones: {lx: number; ly: number; lz: number; yaw: number; sx: number; sy: number; sz: number; shade: number}[] =
    []
  const MAX_REEDS = 260
  const MAX_STONES = 180

  for (let row = 1; row < segments; row++) {
    for (let col = 1; col < segments; col++) {
      const at = row * stride + col
      if (water[at] > 0) continue

      // Must be directly adjacent to at least one wet cell (true shoreline rim!)
      let waterDeci = 0
      let waterDirX = 0
      let waterDirZ = 0
      for (const [dc, dr] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const wNb = water[(row + dr) * stride + (col + dc)]
        if (wNb > 0) {
          waterDeci = Math.max(waterDeci, wNb)
          waterDirX += dc
          waterDirZ += dr
        }
      }
      if (waterDeci <= 0) continue

      const baseLx = col * step
      const baseLz = row * step
      const wx0 = tileX + baseLx
      const wz0 = tileZ + baseLz
      if (
        !GROUNDCOVER_FULL_CITY &&
        (wx0 < SHOWCASE_BOUNDS.minX ||
          wx0 > SHOWCASE_BOUNDS.maxX ||
          wz0 < SHOWCASE_BOUNDS.minZ ||
          wz0 > SHOWCASE_BOUNDS.maxZ)
      ) {
        continue
      }

      const waterY = waterDeci / 10
      const groundY = underlay[at] / 10
      const hAbove = groundY - waterY
      // Natural riparian toe/bank (skip sheer cliff/floodwalls or sculpted pagoda island)
      if (hAbove < -0.15 || hAbove > 2.45) continue
      if (Math.hypot(wx0 + 977, wz0 - 631) < 52) continue
      const slopeCheck =
        Math.abs(underlay[at + 1] - underlay[at - 1]) / (20 * step) +
        Math.abs(underlay[at + stride] - underlay[at - stride]) / (20 * step)
      if (slopeCheck > 0.92) continue

      // Skip paved streets, sidewalks, bluestone plazas, medians, railways
      if (surfaceAt(wx0, wz0).length > 0) continue

      const dirLen = Math.hypot(waterDirX, waterDirZ) || 1
      const toWaterX = waterDirX / dirLen
      const toWaterZ = waterDirZ / dirLen

      // Spawn lush clustered reed tufts along the gentle water-edge toe
      const h0 = hashU32(wx0, wz0, 17)
      if (reeds.length < MAX_REEDS && h0 < 0.8) {
        const clusterN = h0 < 0.4 ? 4 : 2
        for (let k = 0; k < clusterN && reeds.length < MAX_REEDS; k++) {
          const j1 = hashU32(wx0, wz0, 41 + k * 7)
          const j2 = hashU32(wx0, wz0, 73 + k * 11)
          const j3 = hashU32(wx0, wz0, 109 + k * 13)
          const lx = Math.max(1, Math.min(segments * step - 1, baseLx + toWaterX * (0.4 + j1 * 2.2) + (j2 - 0.5) * 2.8))
          const lz = Math.max(1, Math.min(segments * step - 1, baseLz + toWaterZ * (0.4 + j1 * 2.2) + (j3 - 0.5) * 2.8))
          if (surfaceAt(tileX + lx, tileZ + lz).length > 0) continue
          const ly = terrainLevel(lx, lz)
          if (ly < waterY - 0.08 || ly > waterY + 1.15) continue
          const locSlope =
            Math.hypot(
              terrainLevel(lx + 0.8, lz) - terrainLevel(lx - 0.8, lz),
              terrainLevel(lx, lz + 0.8) - terrainLevel(lx, lz - 0.8),
            ) / 1.6
          if (locSlope > 0.98) continue
          reeds.push({
            lx,
            ly: ly - 0.05,
            lz,
            yaw: j1 * Math.PI * 2,
            sx: 0.9 + j2 * 0.72,
            sy: 0.86 + j3 * 0.82,
            tint: j2,
          })
        }
      }

      // Spawn smooth damp karst shore boulders gently spaced along the 0..0.55m water toe
      const hS = hashU32(wx0, wz0, 211)
      if (stones.length < MAX_STONES && hS < 0.52) {
        const j1 = hashU32(wx0, wz0, 241)
        const j2 = hashU32(wx0, wz0, 277)
        const lx = Math.max(1, Math.min(segments * step - 1, baseLx + toWaterX * (1.2 + j1 * 1.9) + (j2 - 0.5) * 2.2))
        const lz = Math.max(1, Math.min(segments * step - 1, baseLz + toWaterZ * (1.2 + j1 * 1.9) + (hS - 0.26) * 4.5))
        if (surfaceAt(tileX + lx, tileZ + lz).length > 0) continue
        const ly = terrainLevel(lx, lz)
        const locSlopeS =
          Math.hypot(
            terrainLevel(lx + 0.8, lz) - terrainLevel(lx - 0.8, lz),
            terrainLevel(lx, lz + 0.8) - terrainLevel(lx, lz - 0.8),
          ) / 1.6
        if (ly >= waterY - 0.08 && ly <= waterY + 0.55 && locSlopeS <= 1.05) {
          stones.push({
            lx,
            ly: ly - 0.04,
            lz,
            yaw: j1 * Math.PI * 2,
            sx: 0.95 + j1 * 1.15,
            sy: 0.6 + j2 * 0.55,
            sz: 0.9 + j2 * 1.05,
            shade: hashU32(wx0, wz0, 313),
          })
        }
      }
    }
  }

  if (reeds.length === 0 && stones.length === 0) return null

  const group = new THREE.Group()
  group.name = 'waterfront-groundcover'
  const dummy = new THREE.Object3D()
  const tmpCol = new THREE.Color()
  const meshes: THREE.InstancedMesh[] = []

  if (reeds.length > 0) {
    const {geo, mat} = getReedAssets()
    const mesh = new THREE.InstancedMesh(geo, mat, reeds.length)
    mesh.frustumCulled = true
    mesh.castShadow = false
    mesh.receiveShadow = false
    for (let i = 0; i < reeds.length; i++) {
      const r = reeds[i]
      dummy.position.set(r.lx, r.ly, r.lz)
      dummy.rotation.set(0, r.yaw, 0)
      dummy.scale.set(r.sx, r.sy, r.sx)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      tmpCol.setRGB(0.84 + r.tint * 0.26, 0.9 + r.tint * 0.16, 0.8 + (1 - r.tint) * 0.18)
      mesh.setColorAt(i, tmpCol)
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
    group.add(mesh)
    meshes.push(mesh)
  }

  if (stones.length > 0) {
    const {geo, mat} = getStoneAssets()
    const mesh = new THREE.InstancedMesh(geo, mat, stones.length)
    mesh.frustumCulled = true
    mesh.castShadow = false
    mesh.receiveShadow = true
    for (let i = 0; i < stones.length; i++) {
      const s = stones[i]
      dummy.position.set(s.lx, s.ly, s.lz)
      dummy.rotation.set(0, s.yaw, 0)
      dummy.scale.set(s.sx, s.sy, s.sz)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      const v = 0.2 + s.shade * 0.18
      tmpCol.setRGB(v * 0.94, v * 0.99, v * 0.9)
      mesh.setColorAt(i, tmpCol)
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
    group.add(mesh)
    meshes.push(mesh)
  }

  return {
    group,
    dispose() {
      for (const m of meshes) m.dispose()
    },
  }
}
