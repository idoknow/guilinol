// IDOK-1212 — Primitive 3D geometries, extruded calligraphy template, and night-wash shader patchers.
import * as THREE from 'three'
import {shareAtmosphere} from '../look/atmosphere'
import {GUILIN_GLYPHS, type GlyphData} from './bus-stop-osmanthus-glyphs'

const COL_GLYPH_FRONT = 0xf4f3ed
const COL_GLYPH_SIDE = 0xa4aab0

/** Curved 3-blade leaf tuft (18 tris): arched elliptic leaves with slight V-fold for natural sun catches. */
export function buildLeafTuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = []
  const nrm: number[] = []
  const col: number[] = []
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3()
  const base = new THREE.Color(0xb8c2ac)
  const tip = new THREE.Color(0xffffff)

  const pushTri = (p0: number[], p1: number[], p2: number[], c0: THREE.Color, c1: THREE.Color, c2: THREE.Color) => {
    a.set(p0[0], p0[1], p0[2])
    b.set(p1[0], p1[1], p1[2]).sub(a)
    c.set(p2[0], p2[1], p2[2]).sub(a)
    b.cross(c).normalize()
    const pts = [p0, p1, p2]
    const cols = [c0, c1, c2]
    for (let i = 0; i < 3; i++) {
      pos.push(pts[i][0], pts[i][1], pts[i][2])
      nrm.push(b.x, b.y, b.z)
      col.push(cols[i].r, cols[i].g, cols[i].b)
    }
  }

  const blades: [number, number, number][] = [
    [0, 1.0, 0.14],
    [-0.58, 0.88, 0.08],
    [0.6, 0.84, 0.18],
  ]
  for (const [yaw, len, pitch] of blades) {
    const sy = Math.sin(yaw),
      cy = Math.cos(yaw)
    const pt = (lx: number, ly: number, lz: number) => {
      const z1 = lz + ly * pitch
      return [lx * cy + ly * sy, ly * cy * 0.65 + lz * 0.3, z1 + lx * sy * 0.2]
    }
    const L = 0.13 * len,
      W = 0.034 * len
    const pBase = pt(0, 0, -0.01)
    const pLeft = pt(-W, L * 0.45, 0.022)
    const pMid = pt(0, L * 0.48, 0.036)
    const pRight = pt(W, L * 0.45, 0.022)
    const pTip = pt(0, L, -0.005)
    pushTri(pBase, pLeft, pMid, base, tip, tip)
    pushTri(pBase, pMid, pRight, base, tip, tip)
    pushTri(pLeft, pTip, pMid, tip, tip, tip)
    pushTri(pMid, pTip, pRight, tip, tip, tip)
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

/**
 * Volumetric multi-floret cluster (~24 tris, unit radius ~0.075 m): 4 angled star-like mini blooms
 * with radially outward normals + subtle crevice darkening so close-ups look fluffy, never flat.
 */
export function buildFloretClusterGeometry(): THREE.BufferGeometry {
  const pos: number[] = []
  const nrm: number[] = []
  const col: number[] = []
  const dark = new THREE.Color(0xc5b8a4)
  const bright = new THREE.Color(0xffffff)
  const centerN = new THREE.Vector3()

  const addBloom = (ox: number, oy: number, oz: number, r: number, tiltX: number, tiltY: number) => {
    const rot = new THREE.Euler(tiltX, tiltY, ox * 9.3 + oy * 5.7)
    const q = new THREE.Quaternion().setFromEuler(rot)
    const v = new THREE.Vector3()
    const pt = (lx: number, ly: number, lz: number) => {
      v.set(lx, ly, lz).applyQuaternion(q)
      return [ox + v.x, oy + v.y, oz + v.z]
    }
    const pushTri = (p0: number[], p1: number[], p2: number[], c0: THREE.Color, c1: THREE.Color, c2: THREE.Color) => {
      const pts = [p0, p1, p2],
        cols = [c0, c1, c2]
      for (let i = 0; i < 3; i++) {
        pos.push(pts[i][0], pts[i][1], pts[i][2])
        centerN.set(pts[i][0], pts[i][1], pts[i][2] + 0.035).normalize()
        nrm.push(centerN.x, centerN.y, centerN.z)
        col.push(cols[i].r, cols[i].g, cols[i].b)
      }
    }
    const hub = pt(0, 0, (0.012 * r) / 0.045)
    for (let k = 0; k < 4; k++) {
      const a0 = k * (Math.PI / 2)
      const a1 = a0 + Math.PI * 0.22
      const a2 = a0 + Math.PI * 0.44
      const e0 = pt(Math.cos(a0) * r * 0.72, Math.sin(a0) * r * 0.72, 0.003)
      const tip = pt(Math.cos(a1) * r, Math.sin(a1) * r, 0.014)
      const e2 = pt(Math.cos(a2) * r * 0.72, Math.sin(a2) * r * 0.72, 0.003)
      pushTri(hub, e0, tip, dark, bright, bright)
      pushTri(hub, tip, e2, dark, bright, bright)
    }
  }

  addBloom(0, 0.008, 0.032, 0.048, 0.05, 0)
  addBloom(-0.038, -0.022, 0.012, 0.042, 0.45, -0.55)
  addBloom(0.038, -0.018, 0.012, 0.042, 0.42, 0.55)
  addBloom(0, 0.042, 0.008, 0.04, -0.52, 0.12)

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

/**
 * 112-tri 4-petal sculpted 丹桂 hero flower (unit diameter = 1.0 m, origin at center back, +Z forward):
 * transversely cupped overlapping rounded spoon petals + fluted warm-rust center calyx.
 */
export function buildHeroBlossomGeometry(): THREE.BufferGeometry {
  const pos: number[] = []
  const col: number[] = []
  const idx: number[] = []
  const cCore = new THREE.Color(0x9a3d06)
  const cCrease = new THREE.Color(0xc86208)
  const cPetal = new THREE.Color(0xe89416)
  const cRim = new THREE.Color(0xf2b938)
  const tmp = new THREE.Color()

  let vertOffset = 0
  const baseAngle = 0.34
  for (let p = 0; p < 4; p++) {
    const phi = baseAngle + p * (Math.PI / 2)
    const cp = Math.cos(phi),
      sp = Math.sin(phi)
    const zPairOffset = p % 2 === 0 ? 0.012 : -0.006
    const tilt = p % 2 === 0 ? 0.18 : 0.25
    const uSteps = 4,
      vSteps = 3

    for (let ui = 0; ui <= uSteps; ui++) {
      const u = ui / uSteps
      const r = 0.04 + u * 0.46
      const halfW = 0.225 * Math.sin(Math.PI * u ** 0.72) ** 0.76 + (1 - u) * 0.018
      for (let vi = 0; vi <= vSteps; vi++) {
        const vv = (vi / vSteps) * 2 - 1
        const across = vv * halfW
        const z =
          zPairOffset +
          0.018 +
          Math.sin(u * Math.PI * 0.78) * (0.075 + tilt * 0.06) +
          vv * vv * 0.038 * Math.sin(u * Math.PI)
        const px = r * cp - across * sp
        const py = r * sp + across * cp
        pos.push(px, py, z)
        if (u < 0.24) tmp.copy(cCore).lerp(cCrease, u / 0.24)
        else if (u < 0.72) tmp.copy(cCrease).lerp(cPetal, (u - 0.24) / 0.48)
        else tmp.copy(cPetal).lerp(cRim, (u - 0.72) / 0.28)
        col.push(tmp.r, tmp.g, tmp.b)
      }
    }

    const row = vSteps + 1
    for (let ui = 0; ui < uSteps; ui++) {
      for (let vi = 0; vi < vSteps; vi++) {
        const a = vertOffset + ui * row + vi
        const b = a + row
        const c = b + 1
        const d = a + 1
        idx.push(a, b, c, a, c, d)
      }
    }
    vertOffset += (uSteps + 1) * row
  }

  // Concave fluted center stamen bud dome (16 tris)
  const centerIdx = vertOffset
  pos.push(0, 0, 0.036)
  col.push(cCore.r * 1.05, cCore.g * 1.05, cCore.b * 1.05)
  const segs = 12
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2
    pos.push(Math.cos(a) * 0.062, Math.sin(a) * 0.062, 0.016)
    col.push(cCrease.r, cCrease.g, cCrease.b)
  }
  for (let i = 0; i < segs; i++) idx.push(centerIdx, centerIdx + 1 + i, centerIdx + 1 + ((i + 1) % segs))

  const nonIndexed = new THREE.BufferGeometry()
  nonIndexed.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  nonIndexed.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  nonIndexed.setIndex(idx)
  const triSoup = nonIndexed.toNonIndexed()
  nonIndexed.dispose()
  triSoup.computeVertexNormals()
  return triSoup
}

export type StaticGlyphMesh = {
  positions: Float32Array
  normals: Float32Array
  colors: Float32Array
  wash: Float32Array
  count: number
  unitWidth: number
}

function glyphToShapes(glyph: GlyphData): THREE.Shape[] {
  const shapes: THREE.Shape[] = []
  for (const poly of glyph.polys) {
    const s = new THREE.Shape()
    poly.outer.forEach(([x, y], i) => {
      if (i === 0) s.moveTo(x, y)
      else s.lineTo(x, y)
    })
    s.closePath()
    for (const hole of poly.holes) {
      const h = new THREE.Path()
      hole.forEach(([x, y], i) => {
        if (i === 0) h.moveTo(x, y)
        else h.lineTo(x, y)
      })
      h.closePath()
      s.holes.push(h)
    }
    shapes.push(s)
  }
  return shapes
}

export function buildGuilinCalligraphyTemplate(): StaticGlyphMesh {
  const gap = 0.065
  const totalUnitW = GUILIN_GLYPHS.gui.width + gap + GUILIN_GLYPHS.lin.width
  const guiGeo = new THREE.ExtrudeGeometry(glyphToShapes(GUILIN_GLYPHS.gui), {
    depth: 0.072,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 1,
    curveSegments: 1,
    steps: 1,
  })
  const linGeo = new THREE.ExtrudeGeometry(glyphToShapes(GUILIN_GLYPHS.lin), {
    depth: 0.072,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 1,
    curveSegments: 1,
    steps: 1,
  })
  const guiTri = guiGeo.index ? guiGeo.toNonIndexed() : guiGeo
  const linTri = linGeo.index ? linGeo.toNonIndexed() : linGeo
  const count = guiTri.attributes.position.count + linTri.attributes.position.count
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const wash = new Float32Array(count)
  const frontCol = new THREE.Color(COL_GLYPH_FRONT)
  const sideCol = new THREE.Color(COL_GLYPH_SIDE)

  let v = 0
  const copyPart = (geo: THREE.BufferGeometry, xOffset: number) => {
    const p = geo.attributes.position.array as Float32Array
    const n = geo.attributes.normal.array as Float32Array
    const cnt = geo.attributes.position.count
    for (let i = 0; i < cnt; i++, v++) {
      const o = i * 3,
        vo = v * 3
      positions[vo] = p[o] + xOffset - totalUnitW / 2
      positions[vo + 1] = p[o + 1] - 0.5
      positions[vo + 2] = p[o + 2]
      normals[vo] = n[o]
      normals[vo + 1] = n[o + 1]
      normals[vo + 2] = n[o + 2]
      const isFront = n[o + 2] > 0.55
      const c = isFront ? frontCol : sideCol
      colors[vo] = c.r
      colors[vo + 1] = c.g
      colors[vo + 2] = c.b
      wash[v] = isFront ? 0.72 : 0.3
    }
  }
  copyPart(guiTri, 0)
  copyPart(linTri, GUILIN_GLYPHS.gui.width + gap)
  guiGeo.dispose()
  linGeo.dispose()
  if (guiTri !== guiGeo) guiTri.dispose()
  if (linTri !== linGeo) linTri.dispose()
  return {positions, normals, colors, wash, count, unitWidth: totalUnitW}
}

export function patchInstancedOsmanthusMaterial(mat: THREE.MeshStandardMaterial, cacheKey: string) {
  mat.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aShade;\nattribute float aWash;\nvarying float vShade;\nvarying float vWash;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShade = aShade;\nvWash = aWash;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uNight;\nvarying float vShade;\nvarying float vWash;',
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\nfloat osmWashNight = smoothstep(0.22, 0.86, uNight);\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.78, 0.46) * (0.28 * vWash * osmWashNight);',
      )
  }
  mat.customProgramCacheKey = () => cacheKey
}

export function patchCraftOsmanthusMaterial(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = shader => {
    shareAtmosphere(shader)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aWash;\nattribute float aGlow;\nvarying float vWash;\nvarying float vGlow;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWash = aWash;\nvGlow = aGlow;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uNight;\nvarying float vWash;\nvarying float vGlow;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\nfloat lbNight = smoothstep(0.06, 0.72, uNight);\nfloat washNight = smoothstep(0.22, 0.86, uNight);\ntotalEmissiveRadiance += pow(diffuseColor.rgb, vec3(1.15)) * vec3(0.92, 0.96, 1.0) * (vGlow * lbNight);\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.88, 0.68) * (0.28 * vWash * washNight);',
      )
  }
  mat.customProgramCacheKey = () => 'guilinol-osmanthus-craft-v2'
}
