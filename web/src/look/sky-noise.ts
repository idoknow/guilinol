// Deterministic seamless tileable 3D Perlin-Worley volumetric cloud texture generator (Horizon / RDR2 Nubis recipe).
// Generates ONE compact 48x48x48 RGBA THREE.Data3DTexture (~442 KB VRAM, ~15 ms CPU once, 0 external files):
// - R: Perlin-Worley base cloud density (puffy organic cauliflower masses, zero straight Voronoi walls)
// - G: Medium-frequency inverted 3D Worley FBM (sculpted cumulus domes & storm mammatus pouches)
// - B: High-frequency inverted 3D Worley detail (crisp ragged fire-cloud & cumulus edges)
// - A: Multi-octave 3D smooth FBM (feathered cirrus brushstrokes, valley mist & translucent moon-halo veils)
import * as THREE from 'three'

const VOL_SIZE = 48

function hash3i(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return (h ^ (h >>> 16)) >>> 0
}

function wrap(i: number, p: number): number {
  const m = i % p
  return m < 0 ? m + p : m
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10)
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x))
}

function remap(v: number, lo: number, hi: number, nLo: number, nHi: number): number {
  return nLo + ((v - lo) * (nHi - nLo)) / (hi - lo)
}

// 12 classic 3D Perlin unit-ish gradient vectors
const GRADS: readonly [number, number, number][] = [
  [1, 1, 0],
  [-1, 1, 0],
  [1, -1, 0],
  [-1, -1, 0],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
  [0, 1, 1],
  [0, -1, 1],
  [0, 1, -1],
  [0, -1, -1],
]

function tilePerlin3(x: number, y: number, z: number, period: number, seed: number): number {
  const px = x * period
  const py = y * period
  const pz = z * period
  const x0 = Math.floor(px)
  const y0 = Math.floor(py)
  const z0 = Math.floor(pz)
  const fx = px - x0
  const fy = py - y0
  const fz = pz - z0
  const u = fade(fx)
  const v = fade(fy)
  const w = fade(fz)

  const ix0 = wrap(x0, period)
  const iy0 = wrap(y0, period)
  const iz0 = wrap(z0, period)
  const ix1 = wrap(x0 + 1, period)
  const iy1 = wrap(y0 + 1, period)
  const iz1 = wrap(z0 + 1, period)

  const dotG = (ix: number, iy: number, iz: number, dx: number, dy: number, dz: number): number => {
    const g = GRADS[hash3i(ix, iy, iz, seed) % 12]
    return g[0] * dx + g[1] * dy + g[2] * dz
  }

  const n000 = dotG(ix0, iy0, iz0, fx, fy, fz)
  const n100 = dotG(ix1, iy0, iz0, fx - 1, fy, fz)
  const n010 = dotG(ix0, iy1, iz0, fx, fy - 1, fz)
  const n110 = dotG(ix1, iy1, iz0, fx - 1, fy - 1, fz)
  const n001 = dotG(ix0, iy0, iz1, fx, fy, fz - 1)
  const n101 = dotG(ix1, iy0, iz1, fx - 1, fy, fz - 1)
  const n011 = dotG(ix0, iy1, iz1, fx, fy - 1, fz - 1)
  const n111 = dotG(ix1, iy1, iz1, fx - 1, fy - 1, fz - 1)

  const nx00 = lerp(n000, n100, u)
  const nx10 = lerp(n010, n110, u)
  const nx01 = lerp(n001, n101, u)
  const nx11 = lerp(n011, n111, u)
  return clamp01(lerp(lerp(nx00, nx10, v), lerp(nx01, nx11, v), w) * 0.58 + 0.5)
}

interface WorleyGrid {
  period: number
  pts: Float32Array
}

function buildWorleyGrid(period: number, seed: number): WorleyGrid {
  const count = period * period * period
  const pts = new Float32Array(count * 3)
  for (let z = 0; z < period; z++) {
    for (let y = 0; y < period; y++) {
      for (let x = 0; x < period; x++) {
        const idx = ((z * period + y) * period + x) * 3
        pts[idx] = (hash3i(x, y, z, seed + 11) & 0xffff) / 65536
        pts[idx + 1] = (hash3i(x, y, z, seed + 29) & 0xffff) / 65536
        pts[idx + 2] = (hash3i(x, y, z, seed + 53) & 0xffff) / 65536
      }
    }
  }
  return {period, pts}
}

// Fast tileable 3D inverted Worley F1 (1 = puff center, 0 = puff crease) using precomputed feature points
function sampleWorley3(grid: WorleyGrid, x: number, y: number, z: number): number {
  const p = grid.period
  const pts = grid.pts
  const px = x * p
  const py = y * p
  const pz = z * p
  const cx = Math.floor(px)
  const cy = Math.floor(py)
  const cz = Math.floor(pz)
  const fx = px - cx
  const fy = py - cy
  const fz = pz - cz

  let minD2 = 2.0
  for (let dz = -1; dz <= 1; dz++) {
    const gz = wrap(cz + dz, p)
    const gzOff = gz * p
    for (let dy = -1; dy <= 1; dy++) {
      const gy = wrap(cy + dy, p)
      const gyOff = (gzOff + gy) * p
      for (let dx = -1; dx <= 1; dx++) {
        const gx = wrap(cx + dx, p)
        const idx = (gyOff + gx) * 3
        const rx = dx + pts[idx] - fx
        const ry = dy + pts[idx + 1] - fy
        const rz = dz + pts[idx + 2] - fz
        const d2 = rx * rx + ry * ry + rz * rz
        if (d2 < minD2) minD2 = d2
      }
    }
  }
  return clamp01(1.0 - Math.sqrt(minD2) * 0.96)
}

let cachedTexture: THREE.Data3DTexture | null = null

export function getCloudVolumeTexture(): THREE.Data3DTexture {
  if (cachedTexture) return cachedTexture

  const N = VOL_SIZE
  const voxelCount = N * N * N
  const chR = new Float32Array(voxelCount)
  const chG = new Float32Array(voxelCount)
  const chB = new Float32Array(voxelCount)
  const chA = new Float32Array(voxelCount)

  // Precompute periodic Worley grids (tiny arrays, makes 48^3 generation ~18ms total!)
  const w4 = buildWorleyGrid(4, 101)
  const w6 = buildWorleyGrid(6, 211)
  const w8 = buildWorleyGrid(8, 307)
  const w12 = buildWorleyGrid(12, 409)

  const invN = 1 / N
  let vIdx = 0
  for (let z = 0; z < N; z++) {
    const fz = (z + 0.5) * invN
    for (let y = 0; y < N; y++) {
      const fy = (y + 0.5) * invN
      for (let x = 0; x < N; x++) {
        const fx = (x + 0.5) * invN

        // Multi-octave tileable 3D Perlin FBM
        const p4 = tilePerlin3(fx, fy, fz, 4, 17)
        const p8 = tilePerlin3(fx, fy, fz, 8, 37)
        const p16 = tilePerlin3(fx, fy, fz, 16, 73)
        const perlinFbm = p4 * 0.56 + p8 * 0.29 + p16 * 0.15

        // Multi-octave tileable 3D inverted Worley cauliflower puffs
        const wor4 = sampleWorley3(w4, fx, fy, fz)
        const wor6 = sampleWorley3(w6, fx, fy, fz)
        const wor8 = sampleWorley3(w8, fx, fy, fz)
        const wor12 = sampleWorley3(w12, fx, fy, fz)

        const worleyFbm = wor4 * 0.54 + wor8 * 0.3 + wor12 * 0.16
        chR[vIdx] = remap(perlinFbm, -(1.0 - worleyFbm) * 0.85, 1.0, 0.0, 1.0)
        chG[vIdx] = wor6 * 0.64 + wor12 * 0.36
        chB[vIdx] = wor12 * 0.76 + p16 * 0.24
        chA[vIdx] = perlinFbm * 0.66 + tilePerlin3(fx, fy, fz, 12, 97) * 0.34
        vIdx++
      }
    }
  }

  // Normalize each channel across full [0..1] range so 3D cauliflower clouds have razor-crisp density & contrast!
  const normalizeChannel = (arr: Float32Array): [number, number] => {
    let lo = Infinity
    let hi = -Infinity
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i]
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    return [lo, Math.max(hi - lo, 1e-4)]
  }
  const [rLo, rSpan] = normalizeChannel(chR)
  const [gLo, gSpan] = normalizeChannel(chG)
  const [bLo, bSpan] = normalizeChannel(chB)
  const [aLo, aSpan] = normalizeChannel(chA)

  const data = new Uint8Array(voxelCount * 4)
  let ptr = 0
  for (let i = 0; i < voxelCount; i++) {
    data[ptr++] = Math.round(clamp01((chR[i] - rLo) / rSpan) * 255)
    data[ptr++] = Math.round(clamp01((chG[i] - gLo) / gSpan) * 255)
    data[ptr++] = Math.round(clamp01((chB[i] - bLo) / bSpan) * 255)
    data[ptr++] = Math.round(clamp01((chA[i] - aLo) / aSpan) * 255)
  }

  const tex = new THREE.Data3DTexture(data, N, N, N)
  tex.format = THREE.RGBAFormat
  tex.type = THREE.UnsignedByteType
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.wrapR = THREE.RepeatWrapping
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  cachedTexture = tex
  return tex
}

export function disposeCloudVolumeTexture(): void {
  cachedTexture?.dispose()
  cachedTexture = null
}
