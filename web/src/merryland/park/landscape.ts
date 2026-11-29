/**
 * 园区大地：以灵湖为中心的极坐标地形（湖岸线精确、湖底下沉、园外缓丘）、动态水面（多向波 + 菲涅尔天光 + 日光闪烁 + 岸线拍浪，
 * 走宿主共享大气雾）、亲水石驳岸与环湖步道、迎宾大道与各片区铺装、兴安喀斯特峰丛三圈、绿篱与林带、路灯。
 */
import * as THREE from 'three'
import {
  MLD_BOUNDARY,
  MLD_BRIDGE,
  MLD_LAKE,
  MLD_PARK,
  MLD_PIER,
  MLD_ZONES,
  lakeRadius,
  lakeSignedDistance,
  type MldObstacle,
  type MldZoneId,
} from '../contract.ts'
import { insideBoundary, insideObstacle } from '../collision.ts'
import { atmo, env } from '../../look/time'
import { Bucket, Kit, T as M4, solidMaterial } from '../kit.ts'
import type { ParkBuild, TreeKind, TreeSpot } from './build.ts'
import { detailTexture, planarUv, seeded } from './build.ts'

const L = MLD_LAKE
// 环向分段 192 → 144：120 m 湖岸弦高误差 ≈ 3 cm（防掉水走解析岸线，不受影响），地面 / 水面 / 驳岸环带省约 4.5k 三角。
const ANG = 144
const TAU = Math.PI * 2

// ── 噪声 ────────────────────────────────────────────────────────────────

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453
  return s - Math.floor(s)
}

export function noise2(x: number, z: number): number {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = x - ix
  const fz = z - iz
  const ux = fx * fx * (3 - 2 * fx)
  const uz = fz * fz * (3 - 2 * fz)
  const a = hash2(ix, iz)
  const b = hash2(ix + 1, iz)
  const c = hash2(ix, iz + 1)
  const d = hash2(ix + 1, iz + 1)
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}

function polarPoint(theta: number, d: number): [number, number] {
  const r = Math.max(0, lakeRadius(theta) + d)
  return [L.cx + Math.cos(theta) * r, L.cz + Math.sin(theta) * r]
}

function boundaryE(x: number, z: number): number {
  const b = MLD_BOUNDARY
  const u = (x - b.cx) / b.rx
  const v = (z - b.cz) / b.rz
  return u * u + v * v
}

const smooth = (a: number, b: number, t: number) => {
  const c = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return c * c * (3 - 2 * c)
}

const col = new THREE.Color()
const col2 = new THREE.Color()

// ── 地形 ────────────────────────────────────────────────────────────────

// 湖底整片压在不透明水面之下（只有岸线附近的坡度影响水岸交线），6 → 4 环；
// 园内地面是平的（只有顶点色噪声），去掉 1.5 / 7 / 14 / 24 m 四环（岸边都被铺装盖住），共省约 1.7k 三角。
const UNDER = [
  [0, -2.6],
  [0.75, -2.15],
  [0.965, -1.05],
  [0.992, -0.72],
] as const
const OUTER = [0, 4, 10, 18, 32, 42, 55, 70, 90, 115, 145, 180, 220, 270, 330, 400, 500, 640, 820, 1050, 1350, 1750]

function outerHeight(x: number, z: number): number {
  const e = boundaryE(x, z)
  if (e < 1.3) return 0
  const n = noise2(x * 0.012, z * 0.012) * 0.7 + noise2(x * 0.035, z * 0.035) * 0.3
  return smooth(1.3, 5, e) * (3 + n * 9)
}

function buildGround(b: ParkBuild): void {
  const rings = UNDER.length + OUTER.length
  const pos = new Float32Array((ANG + 1) * rings * 3)
  const cols = new Float32Array((ANG + 1) * rings * 3)
  let o = 0
  for (let ri = 0; ri < rings; ri++) {
    for (let i = 0; i <= ANG; i++) {
      const th = (i / ANG) * TAU
      const R = lakeRadius(th)
      let x: number
      let z: number
      let y: number
      if (ri < UNDER.length) {
        const [f, h] = UNDER[ri]
        x = L.cx + Math.cos(th) * R * f
        z = L.cz + Math.sin(th) * R * f
        y = h
        col.setHex(0x26332c).lerp(col2.setHex(0x5a6248), f * f)
      } else {
        const d = OUTER[ri - UNDER.length]
        ;[x, z] = polarPoint(th, d)
        y = d < 1 ? 0.02 : outerHeight(x, z)
        const n = noise2(x * 0.06, z * 0.06)
        const m = noise2(x * 0.011 + 5, z * 0.011 - 3)
        col.setHex(0x6a9049).lerp(col2.setHex(0x8b9c55), m * 0.55).multiplyScalar(0.9 + n * 0.2)
        const e = boundaryE(x, z)
        if (e > 1.1) col.lerp(col2.setHex(0x587846), smooth(1.1, 2.2, e) * 0.7)
        if (d < 1) col.setHex(0x7a7c6c)
      }
      pos[o * 3] = x
      pos[o * 3 + 1] = y
      pos[o * 3 + 2] = z
      cols[o * 3] = col.r
      cols[o * 3 + 1] = col.g
      cols[o * 3 + 2] = col.b
      o++
    }
  }
  const index: number[] = []
  for (let ri = 0; ri < rings - 1; ri++) {
    for (let i = 0; i < ANG; i++) {
      const a = ri * (ANG + 1) + i
      const c = (ri + 1) * (ANG + 1) + i
      // θ 增大 = 俯视顺时针（x→z），(内θ, 内θ+1, 外θ) 的法线朝 +y。
      index.push(a, a + 1, c, a + 1, c + 1, c)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  // 草地细节：128² 线性灰度贴图乘在顶点色上（4 m 一周期），近看有草丛颗粒，远处 mip 平均成原色。
  planarUv(g, 4)
  const grass = detailTexture(128, drawGrass)
  b.textures.push(grass)
  const mat = solidMaterial({ roughness: 0.96 })
  mat.map = grass
  b.addMesh(g, mat, { name: 'mld-ground' })
}

/** 草地颗粒：近白底 + 随机短草叶笔触 + 少量暗斑（灰值 214–255、均值 ≈ 0.96，远处整体亮度基本不变；四边环绕无缝）。 */
function drawGrass(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = 'rgb(252,252,252)'
  ctx.fillRect(0, 0, w, h)
  const rnd = seeded(5150)
  for (let i = 0; i < 26; i++) {
    const v = 228 + Math.floor(rnd() * 17)
    ctx.fillStyle = `rgb(${v},${v},${v})`
    const x = rnd() * w
    const y = rnd() * h
    const r = 4 + rnd() * 9
    const rot = rnd() * Math.PI
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        ctx.beginPath()
        ctx.ellipse(x + ox, y + oy, r, r * 0.7, rot, 0, TAU)
        ctx.fill()
      }
    }
  }
  ctx.lineWidth = 1
  for (let i = 0; i < 520; i++) {
    const v = rnd() < 0.5 ? 214 + Math.floor(rnd() * 23) : 255
    ctx.strokeStyle = `rgb(${v},${v},${v})`
    const x = rnd() * w
    const y = rnd() * h
    const a = -Math.PI / 2 + (rnd() - 0.5) * 1.1
    const len = 2 + rnd() * 3.5
    const dx = Math.cos(a) * len
    const dy = Math.sin(a) * len
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        ctx.beginPath()
        ctx.moveTo(x + ox, y + oy)
        ctx.lineTo(x + ox + dx, y + oy + dy)
        ctx.stroke()
      }
    }
  }
}

/** 极坐标环带几何（d0..d1，顶面 y；可带内外立面）。 */
export function ringBand(d0: number, d1: number, yTop: number, yBottom: number | null, seg = ANG, from = 0, to = TAU): THREE.BufferGeometry {
  const pos: number[] = []
  const idx: number[] = []
  const push = (x: number, y: number, z: number) => {
    pos.push(x, y, z)
    return pos.length / 3 - 1
  }
  const rows: number[][] = []
  for (let i = 0; i <= seg; i++) {
    const th = from + ((to - from) * i) / seg
    const [x0, z0] = polarPoint(th, d0)
    const [x1, z1] = polarPoint(th, d1)
    const row = [push(x0, yTop, z0), push(x1, yTop, z1)]
    if (yBottom !== null) row.push(push(x0, yBottom, z0), push(x1, yBottom, z1), push(x0, yTop, z0), push(x1, yTop, z1))
    rows.push(row)
  }
  for (let i = 0; i < seg; i++) {
    const a = rows[i]
    const c = rows[i + 1]
    // 顶面：(内θ, 内θ+1, 外θ) 法线朝 +y（同地形绕序）
    idx.push(a[0], c[0], a[1], a[1], c[0], c[1])
    if (yBottom !== null) {
      // 内立面（朝湖心）与外立面
      idx.push(a[2], c[2], a[4], a[4], c[2], c[4])
      idx.push(a[3], a[5], c[3], c[3], a[5], c[5])
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

// ── 水面 ────────────────────────────────────────────────────────────────

export interface WaterHandle {
  material: THREE.ShaderMaterial
  update(night: number): void
}

function buildWater(b: ParkBuild): WaterHandle {
  // 水面是常高平面，岸距 aShore 沿径向线性、雾深 / 世界坐标都按透视正确插值，环带只为逼近岸线形状：9 → 5 带（省 1.15k 三角）。
  const F = [0, 0.55, 0.85, 0.96, 1.0, 1.025]
  const pos: number[] = []
  const shore: number[] = []
  for (const f of F) {
    for (let i = 0; i <= ANG; i++) {
      const th = (i / ANG) * TAU
      const R = lakeRadius(th)
      pos.push(L.cx + Math.cos(th) * R * f, L.waterY, L.cz + Math.sin(th) * R * f)
      shore.push(Math.max(0, (1 - f) * R))
    }
  }
  const idx: number[] = []
  for (let r = 0; r < F.length - 1; r++) {
    for (let i = 0; i < ANG; i++) {
      const a = r * (ANG + 1) + i
      const c = (r + 1) * (ANG + 1) + i
      idx.push(a, a + 1, c, a + 1, c + 1, c)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  g.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 1))
  g.setIndex(idx)
  g.computeBoundingSphere()

  const uniforms: Record<string, THREE.IUniform> = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    ...atmo,
    uTime: atmo.uTime,
    uSun: atmo.uSun,
    uSunColor: atmo.uSunColor,
    uDeep: { value: new THREE.Color(0x1c3a3a) },
    uShallow: { value: new THREE.Color(0x3f6f62) },
    uSkyLo: { value: new THREE.Color() },
    uSkyHi: { value: new THREE.Color() },
    uGlowA: { value: new THREE.Color(0xff6a9a) },
    uGlowB: { value: new THREE.Color(0xffc070) },
    uLit: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    fog: true,
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aShore;
      varying vec3 vWorld;
      varying float vShore;
      #include <fog_pars_vertex>
      void main() {
        vec3 transformed = position;
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vWorld = wp.xyz;
        vShore = aShore;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uLit;
      uniform vec3 uSun, uSunColor, uDeep, uShallow, uSkyLo, uSkyHi, uGlowA, uGlowB;
      varying vec3 vWorld;
      varying float vShore;
      #include <fog_pars_fragment>
      vec2 wave(vec2 p, vec2 d, float f, float a, float s) {
        return d * cos(dot(p, d) * f + uTime * s) * f * a;
      }
      void main() {
        vec2 p = vWorld.xz;
        vec2 g = wave(p, normalize(vec2(1.0, 0.3)), 0.32, 0.06, 1.05)
               + wave(p, normalize(vec2(-0.4, 1.0)), 0.57, 0.035, 1.55)
               + wave(p, normalize(vec2(0.7, -0.8)), 1.31, 0.014, 2.3)
               + wave(p, normalize(vec2(-0.9, -0.25)), 2.9, 0.0065, 3.2)
               + wave(p, normalize(vec2(0.2, 0.95)), 5.3, 0.0028, 4.1);
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 V = normalize(cameraPosition - vWorld);
        float ndv = max(dot(N, V), 0.0);
        float fres = 0.025 + 0.975 * pow(1.0 - ndv, 5.0);
        vec3 R = reflect(-V, N);
        vec3 sky = mix(uSkyLo, uSkyHi, pow(clamp(R.y, 0.0, 1.0), 0.55));
        vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 16.0, vShore));
        vec3 c = mix(body, sky, clamp(fres * 1.1, 0.0, 1.0));
        float spec = pow(max(dot(R, normalize(uSun)), 0.0), 420.0);
        c += uSunColor * spec * 1.8;
        float lap = smoothstep(1.6, 0.0, vShore) * (0.55 + 0.45 * sin(vShore * 7.0 - uTime * 1.7));
        c = mix(c, vec3(0.84, 0.87, 0.83), lap * 0.3 * (1.0 - uLit * 0.75));
        float wob = 0.6 + 0.4 * sin(p.x * 0.045 + uTime * 0.25) * sin(p.y * 0.06 - uTime * 0.18);
        c += uLit * (uGlowA * 0.045 * wob + uGlowB * 0.03 * (1.0 - wob));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
  b.addMesh(g, material, { name: 'mld-water' })
  const deep = new THREE.Color()
  return {
    material,
    update(night: number) {
      uniforms.uLit.value = night
      ;(uniforms.uSkyLo.value as THREE.Color).copy(env.horizon)
      ;(uniforms.uSkyHi.value as THREE.Color).copy(env.zenith)
      deep.copy(env.water).multiplyScalar(0.55)
      ;(uniforms.uDeep.value as THREE.Color).copy(deep).lerp(col.setHex(0x0f2430), night * 0.6)
      ;(uniforms.uShallow.value as THREE.Color).copy(env.water).lerp(col.setHex(0x3f6f62), 0.45).lerp(col.setHex(0x16303a), night * 0.7)
    },
  }
}

// ── 铺装 ────────────────────────────────────────────────────────────────

export interface Plaza {
  x: number
  z: number
  r: number
}

/** 片区小广场（与环湖步道之间有一条辐射步道）。 */
export const ZONE_PLAZAS: Partial<Record<MldZoneId, Plaza & { color: number }>> = {
  dream: { x: 108, z: -98, r: 24, color: 0xe2cfc0 },
  china: { x: -110, z: -104, r: 22, color: 0xaaa69c },
  west: { x: 158, z: 50, r: 22, color: 0xc4916a },
  pacific: { x: -120, z: 74, r: 26, color: 0xe0cc9c },
}

const PIRATE_DECK = { minX: -152, maxX: -124.5, minZ: -40, maxZ: -16 } as const

/** 某点是否落在铺装 / 构筑物占地（种树避让）。 */
export function pavedAt(x: number, z: number, pad = 0): boolean {
  const d = lakeSignedDistance(x, z)
  if (d < 3.5 + pad) return true
  if (d > 7.3 - pad && d < 14.7 + pad) return true
  if (Math.abs(x) < 8.6 + pad && z > 8 && z < 106) return true
  if (z > 84 - pad && z < 108 && Math.abs(x) < 27 + pad) return true
  if (z > 104 && Math.abs(x) < 48 + pad && z < 197) return true
  if (Math.abs(x) < 5 + pad && z < 9 && z > MLD_BRIDGE.north - 22) return true
  if (Math.hypot(x - MLD_PARK.drumPlaza.x, z - MLD_PARK.drumPlaza.z) < 13 + pad) return true
  if (x > PIRATE_DECK.minX - pad && x < PIRATE_DECK.maxX + pad && z > PIRATE_DECK.minZ - pad && z < PIRATE_DECK.maxZ + pad) return true
  for (const [id, p] of Object.entries(ZONE_PLAZAS)) {
    if (!p) continue
    if (Math.hypot(x - p.x, z - p.z) < p.r + pad) return true
    const sp = spokeFor(id as MldZoneId)
    if (sp && distToSegment(x, z, sp.a, sp.b) < 3 + pad) return true
  }
  return false
}

function distToSegment(x: number, z: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
}

function spokeFor(id: MldZoneId): { a: [number, number]; b: [number, number] } | null {
  const p = ZONE_PLAZAS[id]
  if (!p) return null
  const th = Math.atan2(p.z - L.cz, p.x - L.cx)
  return { a: polarPoint(th, 11), b: [p.x, p.z] }
}

function flatBox(k: Kit, c: number, x0: number, x1: number, z0: number, z1: number, top: number): void {
  k.box(c, x1 - x0, 0.06, z1 - z0, (x0 + x1) / 2, top - 0.03, (z0 + z1) / 2)
}

function disc(k: Kit, c: number, x: number, z: number, r: number, top: number, inner = 0, seg = 48): void {
  const g = inner > 0 ? new THREE.RingGeometry(inner, r, seg, 1) : new THREE.CircleGeometry(r, seg)
  g.rotateX(-Math.PI / 2)
  k.geo(c, g, x, top, z)
}

function buildPaving(b: ParkBuild): void {
  const pk = b.pave
  const lake = b.solid.lake
  // 亲水石驳岸（立面落进水里）+ 亲水步道 + 环湖步道（带路缘）
  lake.geo(0xbdb4a2, ringBand(-0.45, 0.3, 0.14, -0.95))
  pk.geo(0xcfc5b0, ringBand(0.3, 2.9, 0.05, null))
  pk.geo(0x9e9686, ringBand(7.55, 7.85, 0.08, null))
  pk.geo(0xbaa98e, ringBand(7.85, 14.15, 0.045, null))
  pk.geo(0x9e9686, ringBand(14.15, 14.45, 0.08, null))
  // 环湖步道中线细石带
  pk.geo(0xd3c4a6, ringBand(10.85, 11.15, 0.055, null))
  // 桥头连接段、迎宾大道（中轴赭金石带 + 两侧青石带）、门内小广场
  const bs = MLD_BRIDGE
  flatBox(pk, 0xb9ab92, -2.6, 2.6, bs.south - 0.5, bs.southShore + 8.2, 0.05)
  flatBox(pk, 0xb9ab92, -2.6, 2.6, bs.northShore - 8.2, bs.north + 0.5, 0.05)
  // 叠层高度彼此至少差 1 cm，远处也不 z-fight。
  flatBox(pk, 0xc8bba2, -6, 6, bs.southShore + 14, 104, 0.05)
  flatBox(pk, 0xc79a52, -0.7, 0.7, bs.southShore + 14.2, 104, 0.065)
  for (const s of [-1, 1]) flatBox(pk, 0x7f8f84, s * 5.4 - 0.3, s * 5.4 + 0.3, bs.southShore + 14.2, 104, 0.065)
  flatBox(pk, 0xc2b49b, -26, 26, 86, 106.5, 0.035)
  // 正门外迎宾广场（放射纹）+ 返程车道
  flatBox(pk, 0xc9bfaa, -47, 47, 109, 187.4, 0.04)
  flatBox(pk, 0x2f6a5a, -1.4, 1.4, 109, 145, 0.055)
  flatBox(pk, 0x2f6a5a, -1.4, 1.4, 159, 187.4, 0.055)
  for (const [r0, r1, c] of [[8.2, 9.6, 0xc79a52], [13, 13.6, 0x8f8676], [19.5, 20.6, 0xc79a52]] as const) disc(pk, c, MLD_PARK.welcomeBed.x, MLD_PARK.welcomeBed.z, r1, 0.07, r0, 64)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU
    const cx = MLD_PARK.welcomeBed.x + Math.cos(a) * 16.3
    const cz = MLD_PARK.welcomeBed.z + Math.sin(a) * 16.3
    pk.box(0x9a907f, 0.5, 0.06, 5.4, cx, 0.03, cz, Math.PI / 2 - a)
  }
  flatBox(pk, 0x9e9686, -18, 24, 187.4, 188, 0.15)
  flatBox(pk, 0x3b3e40, -18, 24, 188, 196, 0.035)
  for (const z of [188.35, 195.6]) flatBox(pk, 0xe0b43a, -16, 22, z - 0.07, z + 0.07, 0.042)
  for (let x = -14; x < 21; x += 3.2) flatBox(pk, 0xe0b43a, x, x + 1.6, 192.0 - 0.06, 192.0 + 0.06, 0.042)
  // 鼓楼小广场
  disc(pk, 0xb4a993, MLD_PARK.drumPlaza.x, MLD_PARK.drumPlaza.z, 13, 0.05, 0, 56)
  disc(pk, 0xc79a52, MLD_PARK.drumPlaza.x, MLD_PARK.drumPlaza.z, 9.4, 0.065, 8.6, 56)
  // 片区广场 + 辐射步道
  for (const [id, p] of Object.entries(ZONE_PLAZAS)) {
    if (!p) continue
    disc(pk, p.color, p.x, p.z, p.r, 0.058, 0, 56)
    disc(pk, 0x8f8676, p.x, p.z, p.r + 0.35, 0.07, p.r, 56)
    const sp = spokeFor(id as MldZoneId)
    if (!sp) continue
    const dx = sp.b[0] - sp.a[0]
    const dz = sp.b[1] - sp.a[1]
    const len = Math.hypot(dx, dz)
    pk.box(0xbaa98e, 5, 0.06, len, (sp.a[0] + sp.b[0]) / 2, 0.018, (sp.a[1] + sp.b[1]) / 2, Math.atan2(dx, dz))
  }
  // 海盗村木栈道平台
  const pd = PIRATE_DECK
  b.solid.pirate.box(0x8a6a48, pd.maxX - pd.minX, 0.2, pd.maxZ - pd.minZ, (pd.minX + pd.maxX) / 2, 0.0, (pd.minZ + pd.maxZ) / 2)
  for (let x = pd.minX + 0.6; x < pd.maxX; x += 1.2) b.solid.pirate.box(0x6f5238, 0.05, 0.02, pd.maxZ - pd.minZ, x, 0.105, (pd.minZ + pd.maxZ) / 2)
}

// ── 喀斯特峰丛 ───────────────────────────────────────────────────────────

function buildMountains(b: ParkBuild): void {
  // 6 点轮廓 × 7 段（原 8 × 8）：远景峰丛在 640 m 外剪影不变，单峰 112 → 70 三角。
  const prof = [
    [1, 0], [0.94, 0.22], [0.83, 0.52], [0.64, 0.78], [0.36, 0.95], [0, 1],
  ].map(([r, y]) => new THREE.Vector2(r, y))
  const lathe = new THREE.LatheGeometry(prof, 7)
  // 远圈（1400 m，雾中只剩剪影）与各圈簇拥小峰：5 点 × 6 段（48 三角）。
  const light = new THREE.LatheGeometry([prof[0], prof[1], prof[2], prof[4], prof[5]], 6)
  const bucket = new Bucket()
  const rng = seeded(8848)
  // 兴安峰丛：近圈墨绿、中圈青灰、远圈黛蓝（再交给大气雾层层淡出）；峰体瘦高（半径 ≈ 0.3–0.48 h）。
  const rings = [
    { r: 640, n: 26, h: [70, 170], w: [0.34, 0.48], c: 0x3f5a3c },
    { r: 960, n: 30, h: [120, 250], w: [0.32, 0.46], c: 0x4c6552 },
    { r: 1400, n: 32, h: [170, 340], w: [0.3, 0.44], c: 0x5c7383 },
  ]
  const peak = (x: number, z: number, h: number, w: number, color: THREE.Color, geo: THREE.BufferGeometry = lathe) => {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, outerHeight(x, z) - 4, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * 0.08, rng() * TAU, (rng() - 0.5) * 0.08)),
      new THREE.Vector3(w * (0.8 + rng() * 0.4), h, w * (0.8 + rng() * 0.4)),
    )
    bucket.add(geo, m, color)
  }
  for (const ring of rings) {
    for (let i = 0; i < ring.n; i++) {
      const a = (i / ring.n) * TAU + rng() * 0.18
      const rr = ring.r * (0.92 + rng() * 0.16)
      const h = ring.h[0] + rng() * (ring.h[1] - ring.h[0])
      const w = h * (ring.w[0] + rng() * (ring.w[1] - ring.w[0]))
      const x = Math.cos(a) * rr
      const z = MLD_BOUNDARY.cz + Math.sin(a) * rr
      col.setHex(ring.c).multiplyScalar(0.85 + rng() * 0.3)
      peak(x, z, h, w, col, ring.r >= 1400 ? light : lathe)
      // 主峰旁簇拥一座小峰
      if (rng() < 0.4) {
        const s = 0.35 + rng() * 0.3
        col.multiplyScalar(1.04)
        peak(x + (rng() - 0.5) * w * 2.2, z + (rng() - 0.5) * w * 2.2, h * s * 1.1, w * s, col, light)
      }
    }
  }
  const geo = bucket.build()
  lathe.dispose()
  light.dispose()
  const mat = solidMaterial({ roughness: 1 })
  b.addMesh(geo, mat, { name: 'mld-karst', cull: false })
}

// ── 绿篱、路灯 ───────────────────────────────────────────────────────────

/** 园林灯：青铜灯杆 + 方灯笼头，入夜暖光 + 地面光池。 */
export function lamp(b: ParkBuild, x: number, z: number, h = 3.6, warm = 0xffd49a, k: Kit = b.solid.common): void {
  // 灯座无端盖（底贴地、顶口收到 0.065 刚好包住灯杆），每盏省 12 三角 × ~90 盏。
  k.cyl(0x2c3431, 0.12, 0.065, 0.35, 6, x, 0, z, 0, 0, 0, true)
  k.cyl(0x343c38, 0.06, 0.05, h - 0.3, 5, x, 0.35, z, 0, 0, 0, true)
  k.box(0x2c3431, 0.46, 0.06, 0.46, x, h + 0.02, z)
  k.cone(0x2c3431, 0.38, 0.28, 4, x, h + 0.52, z, Math.PI / 4)
  b.neon.phase = hash2(x, z)
  b.neon.box(warm, 0.3, 0.46, 0.3, x, h + 0.29, z)
  b.glows.add(x, h + 0.3, z, warm, 1.25, hash2(z, x))
  b.pools.plane(warm, 8.5, 8.5, x, 0.09, z, 0, -Math.PI / 2)
  b.extra.push({ kind: 'circle', x, z, r: 0.14, label: 'lamp' })
}

function buildHedge(b: ParkBuild): void {
  const k = b.solid.common
  const B = MLD_BOUNDARY
  // 120 → 100 段：每段约 14 m，弦高 ≈ 0.11 m，远看仍是圆滑的园界绿篱。
  const n = 100
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU
    const a1 = ((i + 1) / n) * TAU
    const p0 = new THREE.Vector3(B.cx + Math.cos(a0) * (B.rx + 1.4), 0, B.cz + Math.sin(a0) * (B.rz + 1.4))
    const p1 = new THREE.Vector3(B.cx + Math.cos(a1) * (B.rx + 1.4), 0, B.cz + Math.sin(a1) * (B.rz + 1.4))
    const len = p0.distanceTo(p1)
    const mid = p0.clone().add(p1).multiplyScalar(0.5)
    k.box(i % 2 ? 0x3b6a3a : 0x426f3e, 1.3, 1.7, len + 0.3, mid.x, 0.85, mid.z, Math.atan2(p1.x - p0.x, p1.z - p0.z))
  }
}

/**
 * 视线走廊（湖岸 → 目标中心）：环湖路灯沿环向让开，片区广场灯与树不落进走廊。
 * 四条片区辐射轴（中国城牌坊「欢」字、梦幻门、西部 / 南太门牌）+ 旋转木马（偏离梦幻轴约 18 m，单列一条）。
 */
const SIGHT_AXES: readonly { th: number; a: [number, number]; b: [number, number] }[] = [
  ...Object.values(ZONE_PLAZAS).flatMap(p => (p ? [{ x: p.x, z: p.z }] : [])),
  { x: MLD_PARK.carousel.x, z: MLD_PARK.carousel.z },
].map(t => {
  const th = Math.atan2(t.z - L.cz, t.x - L.cx)
  const b: [number, number] = [t.x, t.z]
  return { th, a: polarPoint(th, 0), b }
})

function buildLamps(b: ParkBuild): void {
  // 环湖步道两侧交错
  const per = 56
  // 片区轴线（湖岸 → 广场中心）：轴上 4.5 m 内的环湖灯沿环向让开，不再挡中国城牌坊「欢」字、梦幻门 / 旋转木马与西部辐射步道口。
  const axes = SIGHT_AXES
  const nearAxis = (x: number, z: number, r: number) => axes.find(ax => distToSegment(x, z, ax.a, ax.b) < r)
  for (let i = 0; i < per; i++) {
    let th = (i / per) * TAU + 0.02
    const d = i % 2 ? 7.2 : 14.85
    let [x, z] = polarPoint(th, d)
    // 逐条让开（梦幻轴与木马视线相距仅 ~11 m，推开一条后再查一遍，8 步仍贴线就不放这盏）。
    let hit = nearAxis(x, z, 4.5)
    for (let k = 0; k < 8 && hit; k++) {
      const dir = Math.sign(Math.atan2(Math.sin(th - hit.th), Math.cos(th - hit.th))) || 1
      th += dir * 0.035
      ;[x, z] = polarPoint(th, d)
      hit = nearAxis(x, z, 4.5)
    }
    if (hit) continue
    if (Math.abs(x) < 7 && (z > MLD_BRIDGE.north - 4 && z < MLD_BRIDGE.south + 4)) continue
    if (x > MLD_PIER.minX - 3 && x < MLD_PIER.maxX && z > MLD_PIER.minZ - 3 && z < MLD_PIER.maxZ + 3) continue
    if (insideObstacle(x, z, 0.8)) continue
    lamp(b, x, z)
  }
  // 迎宾大道
  for (let z = 22; z < 100; z += 13) for (const s of [-1, 1]) lamp(b, s * 7.4, z, 4.2)
  // 门外广场与返程站
  for (const [x, z] of [[-30, 116], [30, 116], [-36, 150], [36, 150], [-30, 178], [30, 178], [-12, 184], [16, 184]] as const) lamp(b, x, z, 4.4)
  // 片区广场
  for (const p of Object.values(ZONE_PLAZAS)) {
    if (!p) continue
    // 朝灵湖的入口方向留给门牌，不放灯。
    const toLake = Math.atan2(L.cz - p.z, L.cx - p.x)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3
      const da = Math.atan2(Math.sin(a - toLake), Math.cos(a - toLake))
      if (Math.abs(da) < 0.45) continue
      const x = p.x + Math.cos(a) * (p.r - 1.2)
      const z = p.z + Math.sin(a) * (p.r - 1.2)
      // 梦幻广场西沿那盏原在（86, −105），离「湖心 → 旋转木马」视线仅 2.4 m，正挡木马：视线走廊内不放灯。
      if (!insideObstacle(x, z, 0.8) && !nearAxis(x, z, 3.5)) lamp(b, x, z, 3.8)
    }
  }
}

// ── 树木（实例化） ──────────────────────────────────────────────────────

const CLEAR: readonly { x: number; z: number; r: number }[] = [
  { x: MLD_PARK.wheel.x, z: MLD_PARK.wheel.z, r: 24 },
  { x: MLD_PARK.carousel.x, z: MLD_PARK.carousel.z, r: 13 },
  { x: MLD_PARK.chinaTower.x, z: MLD_PARK.chinaTower.z, r: 24 },
  { x: MLD_PARK.chinaGate.x, z: MLD_PARK.chinaGate.z, r: 11 },
  { x: MLD_PARK.saloon.x, z: MLD_PARK.saloon.z, r: 13 },
  { x: MLD_PARK.lighthouse.x, z: MLD_PARK.lighthouse.z, r: 8 },
  { x: -156, z: -10, r: 9 },
  { x: -160, z: -46, r: 8 },
  { x: -152, z: 58, r: 8 },
  { x: MLD_PARK.gate.x, z: MLD_PARK.gate.z, r: 26 },
  { x: MLD_PARK.drumPlaza.x, z: MLD_PARK.drumPlaza.z, r: 15 },
  ...MLD_PARK.mesas.map(m => ({ x: m.x, z: m.z, r: m.r + 4 })),
  /** 西部矿山车轨道走廊。 */
  { x: 204, z: 52, r: 36 },
  /** 各片区入口门牌（广场临湖沿、两柱 ±3.3 m）：灌木 / 棕榈不再贴柱脚、不挡门。 */
  ...Object.values(ZONE_PLAZAS).flatMap(p => {
    if (!p) return []
    const th = Math.atan2(p.z - L.cz, p.x - L.cx)
    return [{ x: p.x - Math.cos(th) * (p.r - 1.5), z: p.z - Math.sin(th) * (p.r - 1.5), r: 6.5 }]
  }),
  /** 海盗栈桥入口门牌：东西两侧让出入园视线（原棕榈挡门）。 */
  { x: MLD_PIER.minX + 0.6, z: (MLD_PIER.minZ + MLD_PIER.maxZ) / 2, r: 10 },
  /** 环湖步道 → 旋转木马视线走廊（步道外沿到梦幻广场边之间的草地）：不种树。 */
  ...[0.32, 0.46, 0.6].map(f => {
    const ax = SIGHT_AXES[SIGHT_AXES.length - 1]
    return { x: ax.a[0] + (ax.b[0] - ax.a[0]) * f, z: ax.a[1] + (ax.b[1] - ax.a[1]) * f, r: 4.5 }
  }),
]

/** 种树避让：铺装、静态障碍、已登记的附加障碍（地标构件、路灯、先种下的树干）。 */
function treeFree(extra: readonly MldObstacle[], x: number, z: number, pad: number): boolean {
  if (!insideBoundary(x, z, 3)) return false
  if (pavedAt(x, z, pad)) return false
  if (insideObstacle(x, z, pad + 1, extra)) return false
  for (const c of CLEAR) if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return false
  return true
}

function scatterTrees(b: ParkBuild): void {
  const rng = seeded(1644)
  const T = b.trees
  const spot = (kind: TreeKind, x: number, z: number, s: number, tint: number, trunk = 0, y?: number) => {
    const t: TreeSpot = { x, z, s, rot: rng() * TAU, tint, y }
    T[kind].push(t)
    if (trunk > 0) b.extra.push({ kind: 'circle', x, z, r: trunk * s, label: `tree-${kind}` })
  }
  const zoneOf = (x: number, z: number) => {
    let best: MldZoneId | null = null
    let bd = Infinity
    for (const zn of MLD_ZONES) {
      const d = Math.hypot(x - zn.x, z - zn.z)
      if (d < zn.r * 1.25 && d < bd) {
        bd = d
        best = zn.id
      }
    }
    return best
  }
  // 非重点散植减量（三角预算）：阔叶 100 → 64、棕榈 46 → 34、灌木 80 → 44；地标周边与大道花境不减。
  const N_ROUND = 64
  const N_PALM = 34
  const N_BUSH = 44
  let tries = 0
  while ((T.round.length < N_ROUND || T.palm.length < N_PALM || T.bush.length < N_BUSH) && tries++ < 9000) {
    const a = rng() * TAU
    const rr = Math.sqrt(rng())
    const x = MLD_BOUNDARY.cx + Math.cos(a) * MLD_BOUNDARY.rx * rr
    const z = MLD_BOUNDARY.cz + Math.sin(a) * MLD_BOUNDARY.rz * rr
    const zone = zoneOf(x, z)
    const tropical = zone === 'pacific' || zone === 'pirate' || (z > -6 && z < 40 && Math.abs(x) > 40 && lakeSignedDistance(x, z) < 26)
    if (tropical && T.palm.length < N_PALM) {
      if (treeFree(b.extra, x, z, 1.2)) spot('palm', x, z, 0.85 + rng() * 0.45, 0.9 + rng() * 0.2, 0.4)
      continue
    }
    if (zone === 'west') {
      if (T.bush.length < N_BUSH && treeFree(b.extra, x, z, 0.8)) spot('bush', x, z, 0.7 + rng() * 0.6, 0.72 + rng() * 0.15)
      continue
    }
    if (rng() < 0.42) {
      if (T.bush.length < N_BUSH && treeFree(b.extra, x, z, 0.6)) spot('bush', x, z, 0.6 + rng() * 0.7, 0.85 + rng() * 0.3)
    } else if (T.round.length < N_ROUND && treeFree(b.extra, x, z, 2)) {
      spot('round', x, z, 0.85 + rng() * 0.55, 0.85 + rng() * 0.3, 0.42)
    }
  }
  // 园外林带（不进碰撞；绿篱外、峰丛前的远景，70 → 52 株）
  for (let i = 0; i < 52; i++) {
    const a = (i / 52) * TAU + rng() * 0.08
    const e = 1.035 + rng() * 0.32
    const x = MLD_BOUNDARY.cx + Math.cos(a) * MLD_BOUNDARY.rx * Math.sqrt(e)
    const z = MLD_BOUNDARY.cz + Math.sin(a) * MLD_BOUNDARY.rz * Math.sqrt(e)
    spot(rng() < 0.8 ? 'conifer' : 'round', x, z, 1.2 + rng() * 0.9, 0.8 + rng() * 0.25)
  }
  // 大道花境与正门花坛
  const flowers = [0xe8536a, 0xf2b33d, 0xf27e9e, 0xffffff, 0xb57ee0, 0xf06a3a]
  let fi = 0
  for (let z = 18; z < 100; z += 2.6) {
    for (const s of [-1, 1]) {
      const m = (((z - 22) % 13) + 13) % 13
      if (m < 1.4 || m > 11.6) continue
      spot('flower', s * 7.2, z, 0.9, flowers[fi++ % flowers.length])
      // 花境后衬灌木隔株一棵（花株不减）
      if (fi % 2 === 0) spot('bush', s * 8.1, z + 1.3, 0.62, 0.9)
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      for (const dz of [-0.5, 0.5]) spot('flower', s * 11 + (i - 4) * 1.1 + dz * 0.5, MLD_PARK.gate.z + 12 + dz, 1.0, flowers[(i + (s > 0 ? 2 : 0) + (dz > 0 ? 3 : 0)) % flowers.length], 0, 0.42)
    }
  }
  const wb = MLD_PARK.welcomeBed
  for (const [r, n] of [[1.8, 6], [3.6, 11], [5.4, 16]] as const) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU
      const fx = wb.x + Math.cos(a) * r
      const fz = wb.z + Math.sin(a) * r
      if (fz < wb.z - 4.2) continue // 北侧景墙
      spot('flower', fx, fz, 1.1, flowers[(Math.round(r) + i) % flowers.length], 0, 0.47)
    }
  }
}

/** 双面叶片（两张背靠背的平面，FrontSide 材质下正反都可见）：a → b，宽 w，叶面朝上。 */
function frond(bucket: Bucket, c: number, a: THREE.Vector3, b: THREE.Vector3, w: number, plane: THREE.BufferGeometry): void {
  const dir = new THREE.Vector3().subVectors(b, a)
  const len = dir.length()
  dir.normalize()
  const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0))
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
  side.normalize()
  const nrm = new THREE.Vector3().crossVectors(side, dir).normalize()
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5)
  const up = new THREE.Matrix4().makeBasis(side.clone().multiplyScalar(w), dir.clone().multiplyScalar(len), nrm).setPosition(mid)
  const down = new THREE.Matrix4().makeBasis(side.clone().multiplyScalar(-w), dir.clone().multiplyScalar(len), nrm.clone().negate()).setPosition(mid)
  bucket.add(plane, up, c)
  bucket.add(plane, down, c)
}

/**
 * 低模树（实例化，单棵三角数：圆冠 54、棕榈 86、针叶 46、灌木 36、花 28），
 * 整片树林 ≈ 14k 三角。
 */
function treeGeometry(kind: TreeKind): THREE.BufferGeometry {
  const bucket = new Bucket()
  const k = new Kit(bucket)
  // 轻量树冠：主冠 ico1（80 面）→ 十二面体（36 面，低多边形剪影仍圆润）；椰果 / 花头 ico0（20）→ 八面体（8）。
  const dode = new THREE.DodecahedronGeometry(1, 0)
  const octa = new THREE.OctahedronGeometry(1, 0)
  const plane = new THREE.PlaneGeometry(1, 1)
  switch (kind) {
    case 'round':
      k.cyl(0x5d4532, 0.26, 0.17, 2.7, 5, 0, 0, 0, 0, 0, 0, true)
      bucket.add(dode, M4(0, 3.95, 0, 0.3, 0, 0, 2.25, 1.85, 2.25), 0x4f7d3f)
      // 侧冠 ico0（20）→ 八面体（8）：大半埋进主冠，只露出一个错角的冠包。
      bucket.add(octa, M4(0.95, 4.75, 0.35, 0.7, 0.35, 0.25, 1.4, 1.15, 1.4), 0x5f8d48)
      break
    case 'palm': {
      let x = 0
      let y = 0
      const lean = 0.1
      for (let i = 0; i < 3; i++) {
        const seg = 2.25
        k.cyl(i % 2 ? 0x8a6d4a : 0x7a6043, 0.2 - i * 0.03, 0.17 - i * 0.03, seg + 0.05, 5, x, y, 0, 0, 0, -lean * (i + 1), true)
        x += Math.sin(lean * (i + 1)) * seg
        y += Math.cos(lean * (i + 1)) * seg
      }
      const top = new THREE.Vector3(x, y + 0.05, 0)
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + 0.25
        const mid = new THREE.Vector3(x + Math.cos(a) * 1.6, y + 0.4, Math.sin(a) * 1.6)
        const tip = new THREE.Vector3(x + Math.cos(a) * 3.1, y - 0.85, Math.sin(a) * 3.1)
        frond(bucket, i % 2 ? 0x4f8a3c : 0x5e9a44, top, mid, 0.62, plane)
        frond(bucket, i % 2 ? 0x4a8238 : 0x579140, mid, tip, 0.48, plane)
      }
      bucket.add(octa, M4(x, y - 0.12, 0, 0, 0, 0, 0.32, 0.28, 0.32), 0x6a5530)
      break
    }
    case 'conifer':
      k.cyl(0x5a4433, 0.2, 0.14, 1.4, 5, 0, 0, 0, 0, 0, 0, true)
      k.cone(0x355a36, 2.0, 3.0, 6, 0, 1.0)
      k.cone(0x3b6239, 1.6, 2.7, 6, 0, 2.6, 0, 0.5)
      k.cone(0x416b3d, 1.1, 2.4, 6, 0, 4.0, 0, 1.0)
      break
    case 'bush':
      // 两球（56）→ 单个压扁十二面体（36），与圆冠同一低多边形语汇。
      bucket.add(dode, M4(0.1, 0.56, 0.05, 0.4, 0, 0, 1.0, 0.66, 0.92), 0x527f40)
      break
    case 'flower':
      k.ball(0x3f6a35, 0.5, 0, 0.2, 0, 5, 3, 0.5)
      bucket.add(octa, M4(0, 0.46, 0, 0, 0, 0, 0.4, 0.24, 0.4), 0xffffff)
      break
  }
  const geo = bucket.build() ?? new THREE.BufferGeometry()
  dode.dispose()
  octa.dispose()
  plane.dispose()
  return geo
}

function buildTrees(b: ParkBuild): void {
  const mat = solidMaterial({ roughness: 0.88 })
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const c = new THREE.Color()
  for (const kind of ['round', 'palm', 'conifer', 'bush', 'flower'] as const) {
    const spots = b.trees[kind]
    if (!spots.length) continue
    const geo = treeGeometry(kind)
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length)
    mesh.name = `mld-trees-${kind}`
    spots.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot)
      m.compose(new THREE.Vector3(t.x, t.y ?? outerHeight(t.x, t.z), t.z), q, new THREE.Vector3(t.s, t.s, t.s))
      mesh.setMatrixAt(i, m)
      if (kind === 'flower') c.setHex(t.tint)
      else c.setScalar(t.tint)
      mesh.setColorAt(i, c)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
    b.root.add(mesh)
  }
}

export interface LandscapeHandle {
  water: WaterHandle
}

export function buildLandscape(b: ParkBuild): LandscapeHandle {
  buildGround(b)
  const water = buildWater(b)
  buildPaving(b)
  buildMountains(b)
  buildHedge(b)
  buildLamps(b)
  return { water }
}

/** 最后种树：需要所有地标先把占地登记进 b.extra。 */
export function plantTrees(b: ParkBuild): void {
  scatterTrees(b)
  buildTrees(b)
}
