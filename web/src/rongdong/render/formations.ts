/**
 * 洞穴沉积：钟乳石、石笋、鹅管、穴珠（实例化）和石柱（每根单独车出来）。
 * 摆放全用确定性随机（noise.ts 的 seq），每次进洞长得一样；钟乳石尖离地 ≥ 2.4 m，不挡人也不挡光。
 */
import * as THREE from 'three'
import {ceilingY, floorY, lakeDist, wallField} from '../cave/field'
import {MIRRORS, PILLARS, SOURCE, SPECIMENS, TARGETS, type Vec2} from '../cave/layout'
import {seq, vnoise2, vnoise3} from '../cave/noise'
import type {LightUniforms} from './lights'
import {rockMaterial} from './rock'

export interface Obstacle {
  x: number
  z: number
  r: number
}

interface MatOpts {
  maxLights: number
  maxBeams: number
  detail: boolean
  lowPower: boolean
}

/** 车床轮廓 + 每顶点噪声起伏，做出不那么规整的锥 */
function lathe(profile: [number, number][], seg: number, seed: number, wob: number, flutes = 0): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y))
  const g = new THREE.LatheGeometry(pts, seg)
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i)
    const r = Math.hypot(x, z)
    if (r < 1e-5) continue
    const a = Math.atan2(z, x)
    let k = 1 + vnoise3(x * 2.1 + seed, y * 1.7, z * 2.1) * wob
    if (flutes) k += Math.sin(a * flutes + vnoise2(y * 0.8, seed) * 2) * 0.05
    pos.setXYZ(i, x * k, y, z * k)
  }
  g.computeVertexNormals()
  return g
}

function stalactiteGeo(seed: number): THREE.BufferGeometry {
  // 轮廓从尖（y = -1）往上到根（埋进顶 0.3 m）；几道细环是一圈圈生长纹
  const prof: [number, number][] = []
  const n = 18
  for (let i = n; i >= 0; i--) {
    const t = i / n
    const ring = 1 + Math.sin(t * 22 + seed) * 0.05 * (1 - t)
    prof.push([Math.max(0.015, (1 - t) ** 1.45 * ring * (t < 0.08 ? 1.25 - t * 3 : 1)), -t])
  }
  prof.push([1.3, 0.3])
  const g = lathe(prof, 9, seed, 0.18)
  // 车床 uv.y 是尖 0 → 根 1，翻成根 0、尖 1（着色器按它算尖上的湿亮）
  const uv = g.attributes.uv as THREE.BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
  return g
}

function stalagmiteGeo(seed: number): THREE.BufferGeometry {
  const prof: [number, number][] = [[1.4, -0.3]]
  const n = 14
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const ring = 1 + Math.sin(t * 15 + seed) * 0.07
    // 顶是钝圆的：滴水落地，从下往上堆
    prof.push([Math.max(0.02, (1 - t ** 2.4) ** 0.55 * ring), t])
  }
  prof.push([0.0, 1.0])
  return lathe(prof, 10, seed, 0.22)
}

/** 石柱：上下喇叭口、中段收腰、竖向流槽 */
function columnGeo(r0: number, h: number, seed: number): THREE.BufferGeometry {
  const prof: [number, number][] = []
  const n = 48
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const base = 1 + 0.9 * Math.exp(-t * 9)
    const top = 1 + 0.75 * Math.exp(-(1 - t) * 8)
    const waist = 1 - 0.28 * Math.sin(Math.PI * t)
    const bulge = 1 + Math.sin(t * 13 + seed) * 0.06 + Math.sin(t * 31 + seed * 2) * 0.03
    prof.push([r0 * base * top * waist * bulge, t * h])
  }
  return lathe(prof, 30, seed, 0.14, 9)
}

function placeInstances(
  geo: THREE.BufferGeometry[],
  mats: THREE.Material,
  list: THREE.Matrix4[],
  group: THREE.Group,
): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = []
  geo.forEach((g, vi) => {
    const mine = list.filter((_, i) => i % geo.length === vi)
    if (!mine.length) return
    const m = new THREE.InstancedMesh(g, mats, mine.length)
    mine.forEach((mx, i) => {
      m.setMatrixAt(i, mx)
    })
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
    m.frustumCulled = false
    group.add(m)
    out.push(m)
  })
  return out
}

const near = (x: number, z: number, list: readonly {p: Vec2}[], r: number): boolean =>
  list.some(n => Math.hypot(n.p[0] - x, n.p[1] - z) < r)

export function buildFormations(lights: LightUniforms, o: MatOpts) {
  const group = new THREE.Group()
  const obstacles: Obstacle[] = []
  const base = {maxLights: o.maxLights, maxBeams: o.maxBeams, detail: o.detail, uv: true}
  const dripMat = rockMaterial(lights, {...base, kind: 'drip'})
  const wallMat = rockMaterial(lights, {...base, kind: 'wall'})
  const pearlMat = rockMaterial(lights, {...base, kind: 'pearl', uv: false})
  const geos: THREE.BufferGeometry[] = []
  const nodes = [...MIRRORS, ...TARGETS, SOURCE]
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const mk = (x: number, y: number, z: number, rot: number, sx: number, sy: number, sz: number): THREE.Matrix4 =>
    m4.clone().compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, rot).clone(), new THREE.Vector3(sx, sy, sz))

  // ── 钟乳石 ──
  const rnd = seq(20261217)
  const tites: THREE.Matrix4[] = []
  const maxTites = o.lowPower ? 220 : 420
  const tryTite = (x: number, z: number, scale: number): void => {
    const c = ceilingY(x, z)
    if (c === null) return
    const f = floorY(x, z)
    const room = c - f - 2.4
    if (room < 0.3) return
    const cluster = vnoise2(x * 0.22 + 4, z * 0.22 - 2)
    if (rnd() > 0.35 + cluster * 0.55) return
    const r = rnd()
    const L = Math.min(room, (0.35 + r * r * 3.4) * scale)
    const R = 0.05 + L * 0.085 + rnd() * 0.04
    tites.push(mk(x, c + 0.05, z, rnd() * 6.283, R, L, R))
  }
  for (let z = -14; z <= 30 && tites.length < maxTites; z += 0.95)
    for (let x = -26; x <= 26 && tites.length < maxTites; x += 0.95)
      tryTite(x + (rnd() - 0.5) * 0.8, z + (rnd() - 0.5) * 0.8, 1)
  for (let z = -48; z < -14 && tites.length < maxTites; z += 0.8)
    for (let x = -5; x <= 5; x += 0.9) tryTite(x + (rnd() - 0.5) * 0.7, z + (rnd() - 0.5) * 0.6, 0.55)
  const titeGeo = [stalactiteGeo(1.3), stalactiteGeo(4.1), stalactiteGeo(7.7)]
  geos.push(...titeGeo)
  placeInstances(titeGeo, dripMat, tites, group)

  // ── 石笋：贴着洞壁长，离谜题节点、主路远一点 ──
  const mites: THREE.Matrix4[] = []
  const maxMites = o.lowPower ? 90 : 160
  for (let z = -40; z <= 30 && mites.length < maxMites; z += 0.85)
    for (let x = -26; x <= 26 && mites.length < maxMites; x += 0.85) {
      const px = x + (rnd() - 0.5) * 0.7,
        pz = z + (rnd() - 0.5) * 0.7
      const f = floorY(px, pz)
      const w = wallField(px, f + 1.0, pz)
      if (w > -0.45 || w < -2.6) continue
      if (lakeDist(px, pz) < 0.4) continue
      if (near(px, pz, nodes, 2.6)) continue
      if (pz < -12 && Math.abs(px) < 1.6) continue
      if (rnd() > 0.42 + vnoise2(px * 0.3, pz * 0.3) * 0.4) continue
      const c = ceilingY(px, pz)
      const r = rnd()
      const H = Math.min(0.3 + r * r * 2.6, c === null ? 3 : (c - f) * 0.5)
      const R = 0.1 + H * 0.12 + rnd() * 0.05
      mites.push(mk(px, f - 0.05, pz, rnd() * 6.283, R, H, R))
      if (R > 0.16) obstacles.push({x: px, z: pz, r: R * 1.05})
    }
  const miteGeo = [stalagmiteGeo(2.2), stalagmiteGeo(5.6)]
  geos.push(...miteGeo)
  placeInstances(miteGeo, wallMat, mites, group)

  // ── 石柱（擎天柱等，也是挡光的柱子） ──
  for (const [i, pl] of PILLARS.entries()) {
    const [x, z] = pl.p
    const f = floorY(x, z)
    const c = ceilingY(x, z)
    const top = c === null ? f + 16 : c + 0.9
    const g = columnGeo(pl.r * 0.62, top - f + 0.6, i * 3.7 + 1)
    geos.push(g)
    const mesh = new THREE.Mesh(g, wallMat)
    mesh.position.set(x, f - 0.6, z)
    group.add(mesh)
    obstacles.push({x, z, r: pl.r * 0.95})
  }

  // ── 鹅管：入洞廊顶上一簇细管 ──
  const goose = SPECIMENS.find(s => s.id === 'goose') ?? SPECIMENS[0]
  const tubes: THREE.Matrix4[] = []
  for (let i = 0; i < (o.lowPower ? 28 : 56); i++) {
    const x = goose.p[0] + (rnd() - 0.5) * 3.2,
      z = goose.p[2] + (rnd() - 0.5) * 3.6
    const c = ceilingY(x, z)
    if (c === null) continue
    const L = Math.min(0.25 + rnd() * 1.3, c - floorY(x, z) - 2.3)
    if (L < 0.15) continue
    const R = 0.012 + rnd() * 0.01
    tubes.push(mk(x, c + 0.1, z, 0, R, L + 0.1, R))
  }
  const tubeGeo = new THREE.CylinderGeometry(1, 0.9, 1, 7, 6, true)
  tubeGeo.translate(0, -0.5, 0)
  // 圆柱 uv.y 是从下到上 0→1，翻成根 0、尖 1，和钟乳石一致
  const tuv = tubeGeo.attributes.uv as THREE.BufferAttribute
  for (let i = 0; i < tuv.count; i++) tuv.setY(i, 1 - tuv.getY(i))
  geos.push(tubeGeo)
  placeInstances([tubeGeo], dripMat, tubes, group)

  // ── 穴珠：边石坝最高一级水池里 ──
  const pearl = SPECIMENS.find(s => s.id === 'pearl') ?? SPECIMENS[0]
  const pearls: THREE.Matrix4[] = []
  for (let i = 0; i < 46; i++) {
    const a = rnd() * 6.283,
      d = Math.sqrt(rnd()) * 0.9
    const x = pearl.p[0] + Math.cos(a) * d,
      z = pearl.p[2] + Math.sin(a) * d
    const r = 0.025 + rnd() * rnd() * 0.06
    pearls.push(mk(x, floorY(x, z) + r * 0.55, z, 0, r, r * 0.92, r))
  }
  const pearlGeo = new THREE.IcosahedronGeometry(1, 2)
  geos.push(pearlGeo)
  placeInstances([pearlGeo], pearlMat, pearls, group)

  return {
    group,
    obstacles,
    materials: [dripMat, wallMat, pearlMat],
    dispose(): void {
      for (const g of geos) g.dispose()
      dripMat.dispose()
      wallMat.dispose()
      pearlMat.dispose()
      for (const c of group.children)
        if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose()
    },
  }
}
