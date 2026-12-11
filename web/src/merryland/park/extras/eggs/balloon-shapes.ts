/**
 * 气球造型（L1）：14 款图鉴造型的 3D 外观、四档材质、手持 / 放飞小动作。
 *
 * - 几何 / 材质按款式缓存共用（同款多颗、远端玩家放飞都不重复建），离园 dispose() 一次释放；
 * - 四档一眼分得出：街口 = 哑光乳胶小圆脸；精品 = 透明波波内封小景；珍藏 = 镜面铝箔造型 + 金闪；
 *   传世 = 1.9 倍大体量、条纹 / 镀金、会动的部件 + 背后金色光晕；
 * - 绳结在局部 (0, tieY, 0)，group 已按档位缩放（tieY / radius 是未缩放值，乘 scale 才是米）。
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { TIER_INFO, type BalloonCatalogItem, type BalloonTier } from './balloon-catalog.ts'

const GLOSS_VERT = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocal;
void main() {
  vLocal = position;
  vec4 wp = modelMatrix * vec4( position, 1.0 );
  vWorldPos = wp.xyz;
  vNormalW = normalize( mat3( modelMatrix ) * normal );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

/** 乳胶 / 铝箔共用：uMetallic 0 = 哑光乳胶，1 = 镜面铝箔；uStripe = 竖条纹数；uGlitter = 金闪强度。 */
const GLOSS_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uAccent;
uniform float uMetallic;
uniform float uStripe;
uniform float uGlitter;
uniform float uDark;
uniform float uClock;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocal;
float hash3( vec3 p ) { return fract( sin( dot( p, vec3( 12.9898, 78.233, 45.164 ) ) ) * 43758.5453 ); }
void main() {
  vec3 N = normalize( vNormalW );
  if ( !gl_FrontFacing ) N = -N;
  vec3 V = normalize( cameraPosition - vWorldPos );
  vec3 L = normalize( vec3( 0.48, 0.82, 0.36 ) );
  float ndl = dot( N, L ) * 0.5 + 0.5;
  float ndv = clamp( abs( dot( N, V ) ), 0.0, 1.0 );
  float fres = pow( 1.0 - ndv, 2.3 );
  vec3 H = normalize( V + L );
  vec3 albedo = uColor;
  if ( uStripe > 0.5 ) {
    float a = atan( vLocal.z, vLocal.x ) / 6.28318 + 0.5;
    albedo = mix( uColor, uAccent, step( 0.5, fract( a * uStripe ) ) );
  }
  vec3 R = reflect( -V, N );
  float envBand = smoothstep( -0.15, 0.55, R.y );
  vec3 skyEnv = mix( vec3( 0.24, 0.30, 0.40 ), vec3( 0.85, 0.94, 1.00 ), envBand );
  skyEnv = mix( skyEnv, vec3( 0.16, 0.22, 0.44 ), uDark );
  vec3 base = albedo * ( 0.40 + 0.64 * ndl );
  base = mix( base, base * ( 0.45 + 0.85 * skyEnv ) + uAccent * ( 0.22 + 0.32 * fres ), uMetallic );
  float specSharp = pow( clamp( dot( N, H ), 0.0, 1.0 ), mix( 40.0, 128.0, uMetallic ) );
  float specBroad = pow( clamp( dot( N, H ), 0.0, 1.0 ), 10.0 );
  vec3 irid = 0.5 + 0.5 * cos( 6.28318 * ( fres * 0.9 + uClock * 0.06 + vec3( 0.0, 0.33, 0.67 ) ) );
  vec3 col = base
    + irid * fres * mix( 0.10, 0.50, uMetallic )
    + vec3( 1.0, 0.99, 0.96 ) * ( specSharp * mix( 0.55, 1.6, uMetallic ) + specBroad * mix( 0.10, 0.26, uMetallic ) );
  if ( uGlitter > 0.0 ) {
    float g = hash3( floor( vLocal * 70.0 ) + floor( uClock * 5.0 ) );
    col += vec3( 1.0, 0.92, 0.7 ) * smoothstep( 0.965, 1.0, g ) * uGlitter * ( 0.9 + 1.2 * fres );
  }
  col += mix( albedo, uAccent, 0.42 ) * ( 0.18 + 0.44 * fres ) * uDark;
  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const BOBO_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uAccent;
uniform float uDark;
uniform float uClock;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocal;
void main() {
  vec3 N = normalize( vNormalW );
  vec3 V = normalize( cameraPosition - vWorldPos );
  vec3 L = normalize( vec3( 0.48, 0.82, 0.36 ) );
  float ndv = clamp( abs( dot( N, V ) ), 0.0, 1.0 );
  float fres = pow( 1.0 - ndv, 2.1 );
  vec3 H = normalize( V + L );
  float spec = pow( clamp( dot( N, H ), 0.0, 1.0 ), 84.0 );
  vec3 irid = 0.5 + 0.5 * cos( 6.28318 * ( fres * 1.15 + uClock * 0.12 + vec3( 0.0, 0.33, 0.67 ) ) );
  vec3 rimCol = mix( uColor, irid, 0.5 ) * ( 0.85 + 0.5 * uDark );
  vec3 col = rimCol + vec3( 1.0 ) * spec * 1.35 + uAccent * fres * ( 0.28 + 0.65 * uDark );
  float alpha = clamp( 0.14 + fres * 0.66 + spec * 0.72, 0.12, 0.92 );
  gl_FragColor = vec4( col, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export interface BalloonVisual {
  /** 已按档位缩放的根组。 */
  readonly group: THREE.Group
  /** 绳结局部 y（未缩放）。 */
  readonly tieY: number
  /** 水平半径（未缩放，防穿插用）。 */
  readonly radius: number
  /** 档位缩放。 */
  readonly scale: number
  /** 小动作（眨眼 / 摆尾 / 转轮 / 火苗…），只改本体子节点的变换。 */
  animate(t: number, dt: number, seed: number): void
}

export interface BalloonShapeKit {
  /** still = 远端放飞用：不跑动作，整颗按材质并成最少几块（只往天上飘，看不清眨眼扇耳）。 */
  build(item: BalloonCatalogItem, still?: boolean): BalloonVisual
  /** 每帧一次：共享时间 / 夜色 uniform。 */
  tick(t: number, night: number): void
  /** 绳子材质：街口 / 精品白棉线，珍藏金线，传世朱红丝带。 */
  ropeMat(tier: BalloonTier): THREE.Material
  /** 绳子粗细（米）。 */
  ropeRadius(tier: BalloonTier): number
  dispose(): void
}

type Anim = (t: number, dt: number, seed: number) => void
interface Built {
  readonly tieY: number
  readonly radius: number
  readonly anim?: Anim
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

export function createBalloonShapeKit(lo: boolean): BalloonShapeKit {
  // 不叫 uTime / uNight：与全局 atmo 同名会被 installAtmosphere 换掉（见 wear-path.ts）
  const uClock = { value: 0 }
  const uDark = { value: 0 }
  const geos = new Map<string, THREE.BufferGeometry>()
  const mats = new Map<string, THREE.Material>()
  const tex: THREE.Texture[] = []
  const seg = (hi: number, low: number) => (lo ? low : hi)

  const geo = (key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry => {
    let g = geos.get(key)
    if (!g) {
      g = make()
      geos.set(key, g)
    }
    return g
  }
  const mat = <M extends THREE.Material>(key: string, make: () => M): M => {
    let m = mats.get(key) as M | undefined
    if (!m) {
      m = make()
      mats.set(key, m)
    }
    return m
  }
  const gloss = (hex: number, accent: number, metallic: number, glitter = 0, stripe = 0, side: THREE.Side = THREE.FrontSide) =>
    mat(`g:${hex}:${accent}:${metallic}:${glitter}:${stripe}:${side}`, () => new THREE.ShaderMaterial({
      name: 'mld-balloon-gloss',
      vertexShader: GLOSS_VERT,
      fragmentShader: GLOSS_FRAG,
      side,
      uniforms: {
        uColor: { value: new THREE.Color(hex) },
        uAccent: { value: new THREE.Color(accent) },
        uMetallic: { value: metallic },
        uStripe: { value: stripe },
        uGlitter: { value: glitter },
        uDark,
        uClock,
      },
    }))
  const bobo = (hex: number, accent: number) =>
    mat(`b:${hex}:${accent}`, () => new THREE.ShaderMaterial({
      name: 'mld-balloon-bobo',
      vertexShader: GLOSS_VERT,
      fragmentShader: BOBO_FRAG,
      uniforms: { uColor: { value: new THREE.Color(hex) }, uAccent: { value: new THREE.Color(accent) }, uDark, uClock },
      transparent: true,
      depthWrite: false,
    }))
  const flat = (hex: number) => mat(`f:${hex}`, () => new THREE.MeshBasicMaterial({ color: hex }))
  const glow = (hex: number, opacity = 0.85) =>
    mat(`a:${hex}:${opacity}`, () => new THREE.MeshBasicMaterial({
      color: hex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }))
  const soft = (hex: number, opacity: number) =>
    mat(`s:${hex}:${opacity}`, () => new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity, depthWrite: false }))

  // ── 共用几何 ──
  const sphere = (r: number, w = seg(20, 12), h = seg(14, 9)) => geo(`sph:${r}:${w}:${h}`, () => new THREE.SphereGeometry(r, w, h))
  const dot = () => sphere(0.024, 8, 6)
  const cyl = (rt: number, rb: number, h: number, n = 10) => geo(`cyl:${rt}:${rb}:${h}:${n}`, () => new THREE.CylinderGeometry(rt, rb, h, n))
  const cone = (r: number, h: number, n = 8) => geo(`cone:${r}:${h}:${n}`, () => new THREE.ConeGeometry(r, h, n))
  const box = (x: number, y: number, z: number) => geo(`box:${x}:${y}:${z}`, () => new THREE.BoxGeometry(x, y, z))
  const arc = (r: number, tube: number) => geo(`arc:${r}:${tube}`, () => new THREE.TorusGeometry(r, tube, 4, 10, Math.PI))
  // 星屑：4 经 2 纬低段球（8 △ 与原面数一致；flat 无光材质下剪影不变）
  const star = () => geo('star', () => new THREE.SphereGeometry(0.044, 4, 2))

  const lathe = (key: string, prof: (u: number) => [number, number], n: number, around: number) =>
    geo(key, () => {
      const pts: THREE.Vector2[] = []
      for (let i = 0; i <= n; i++) {
        const [r, y] = prof(i / n)
        pts.push(new THREE.Vector2(Math.max(0.001, r), y))
      }
      const g = new THREE.LatheGeometry(pts, around)
      g.computeVertexNormals()
      return g
    })

  /** 气球口小嘴（所有乳胶 / 波波款的绳结上方）。 */
  const nozzle = (g: THREE.Group, y: number, hex: number) => {
    const m = new THREE.Mesh(cone(0.035, 0.05, 6), gloss(hex, hex, 0.05))
    m.position.set(0, y + 0.02, 0)
    m.rotation.x = Math.PI
    g.add(m)
  }
  const add = (g: THREE.Object3D, geom: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx) => {
    const mesh = new THREE.Mesh(geom, m)
    mesh.position.set(x, y, z)
    mesh.scale.set(sx, sy, sz)
    g.add(mesh)
    return mesh
  }
  const eyes = (g: THREE.Group, y: number, z: number, dx: number, s = 1) => {
    const out: THREE.Mesh[] = []
    for (const sx of [-1, 1]) {
      const e = add(g, dot(), flat(0x1d2433), sx * dx, y, z, 1.05 * s, 1.35 * s, 0.7 * s)
      add(g, dot(), flat(0xffffff), sx * dx - 0.008, y + 0.012, z + 0.012, 0.35 * s)
      out.push(e)
    }
    return out
  }
  const blink = (eye: readonly THREE.Mesh[], t: number, seed: number, s = 1) => {
    const k = (t * 0.37 + seed * 0.13) % 1
    const y = k > 0.965 ? 0.15 : 1.35
    for (const e of eye) e.scale.y = y * s
  }

  // ── 14 款造型 ──
  const builders: Record<string, (g: THREE.Group, it: BalloonCatalogItem) => Built> = {
    // 街口 · 漓江小水滴：上尖下圆的水滴，圆眼笑脸
    drop(g, it) {
      const body = lathe('drop', u => {
        if (u < 0.45) {
          const a = (u / 0.45) * Math.PI * 0.5
          return [0.25 * Math.sin(a), -0.02 - 0.23 * Math.cos(a)]
        }
        const v = (u - 0.45) / 0.55
        return [0.25 * Math.pow(1 - v, 1.25) * (1 + 0.12 * Math.sin(v * Math.PI)), -0.02 + v * 0.44]
      }, seg(18, 12), seg(20, 12))
      add(g, body, gloss(it.color, it.accent, 0.08))
      const e = eyes(g, 0.02, 0.232, 0.075)
      const smile = add(g, arc(0.04, 0.008), flat(0x1d2433), 0, -0.045, 0.238)
      smile.rotation.z = Math.PI
      add(g, sphere(0.05, 10, 8), flat(0xffffff), -0.11, 0.09, 0.17, 0.6, 1, 0.4)
      nozzle(g, -0.25, it.color)
      return { tieY: -0.29, radius: 0.25, anim: (t, _dt, s) => blink(e, t, s) }
    },
    // 街口 · 罗汉果：圆滚滚棕绿果子，眯眼，顶上绿蒂
    luohan(g, it) {
      add(g, sphere(0.24), gloss(it.color, it.accent, 0.06, 0, 12), 0, 0, 0, 1, 0.94, 1)
      add(g, cyl(0.03, 0.04, 0.07, 8), flat(0x5c7a2a), 0, 0.245, 0)
      const leaf = add(g, sphere(0.06, 8, 6), flat(0x6f9a36), 0.06, 0.26, 0, 1.4, 0.3, 0.7)
      leaf.rotation.z = -0.4
      for (const sx of [-1, 1]) {
        const lid = add(g, arc(0.03, 0.007), flat(0x2a1d14), sx * 0.075, 0.03, 0.222)
        lid.rotation.z = 0
      }
      const m = add(g, arc(0.028, 0.007), flat(0x2a1d14), 0, -0.04, 0.226)
      m.rotation.z = Math.PI
      nozzle(g, -0.23, it.color)
      return { tieY: -0.27, radius: 0.24 }
    },
    // 街口 · 桂花糕团子：扁圆米色团子，脸红，顶上撒桂花
    tuanzi(g, it) {
      add(g, sphere(0.24), gloss(it.color, it.accent, 0.05), 0, 0, 0, 1.12, 0.8, 1.05)
      for (let i = 0; i < 6; i++) {
        const a = i * 2.3
        const f = add(g, star(), flat(0xf2a516), Math.cos(a) * 0.1, 0.17, Math.sin(a) * 0.1 - 0.02, 0.55)
        f.rotation.set(a, a * 0.7, 0)
      }
      const e = eyes(g, 0.03, 0.245, 0.085)
      for (const sx of [-1, 1]) add(g, sphere(0.04, 10, 6), flat(0xf59a8c), sx * 0.15, -0.02, 0.205, 1, 0.55, 0.3)
      const m = add(g, arc(0.025, 0.007), flat(0x3a2414), 0, -0.035, 0.25)
      m.rotation.z = Math.PI
      nozzle(g, -0.19, it.color)
      return { tieY: -0.23, radius: 0.27, anim: (t, _dt, s) => blink(e, t, s) }
    },
    // 街口 · 象鼻小象：灰蓝圆头、两只扇耳、卷鼻（象鼻山）
    calf(g, it) {
      add(g, sphere(0.23), gloss(it.color, it.accent, 0.08), 0, 0, 0, 1, 0.95, 0.92)
      const ears: THREE.Mesh[] = []
      for (const sx of [-1, 1]) {
        const ear = add(g, sphere(0.15, 12, 8), gloss(it.color, it.accent, 0.08), sx * 0.21, 0.03, -0.04, 0.28, 1, 0.9)
        ears.push(ear)
      }
      const trunk = geo('calf-trunk', () => new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([v3(0, -0.04, 0.19), v3(0, -0.12, 0.27), v3(0, -0.15, 0.36), v3(0, -0.09, 0.41)]),
        12, 0.04, 6, false,
      ))
      add(g, trunk, gloss(it.color, it.accent, 0.08))
      const e = eyes(g, 0.05, 0.2, 0.08)
      nozzle(g, -0.22, it.color)
      return {
        tieY: -0.26,
        radius: 0.27,
        anim: (t, _dt, s) => {
          blink(e, t, s)
          const f = Math.sin(t * 3.1 + s) * 0.25
          ears[0]!.rotation.y = f
          ears[1]!.rotation.y = -f
        },
      }
    },
    // 精品 · 渔火星夜波波：透明泡里一叶竹筏、一盏渔火、绕着转的星
    'bobo-raft'(g, it) {
      const inner = new THREE.Group()
      add(inner, box(0.2, 0.018, 0.08), flat(0x8a5a2b), 0, -0.07, 0)
      for (let i = -2; i <= 2; i++) add(inner, cyl(0.009, 0.009, 0.085, 5), flat(0xb07a3c), i * 0.04, -0.058, 0).rotation.x = Math.PI / 2
      add(inner, cyl(0.004, 0.004, 0.16, 4), flat(0x5a3a1c), 0.06, 0.01, 0)
      add(inner, sphere(0.032, 10, 8), glow(0xffb84a, 0.95), 0.06, 0.09, 0)
      add(inner, sphere(0.05, 10, 8), glow(0xff9a2a, 0.35), 0.06, 0.09, 0)
      const stars = new THREE.Group()
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2
        const s = add(stars, star(), flat(i % 2 ? 0xfff1b0 : it.accent), Math.cos(a) * 0.17, 0.03 + (i % 3) * 0.04, Math.sin(a) * 0.17, 0.7)
        s.rotation.set(a, i, 0)
      }
      inner.add(stars)
      g.add(inner)
      const shell = add(g, sphere(0.285, seg(24, 16), seg(18, 12)), bobo(it.color, it.accent), 0, 0.02, 0)
      shell.renderOrder = 8
      nozzle(g, -0.27, 0xdfe8ff)
      return {
        tieY: -0.31,
        radius: 0.29,
        anim: (t, dt) => {
          stars.rotation.y += dt * 0.9
          inner.rotation.z = Math.sin(t * 1.3) * 0.08
        },
      }
    },
    // 精品 · 金桂封存波波：透明泡里一簇金桂 + 暖光灯丝
    'bobo-osmanthus'(g, it) {
      const inner = new THREE.Group()
      const coil = geo('coil', () => {
        const pts: THREE.Vector3[] = []
        for (let i = 0; i <= 40; i++) {
          const t = i / 40
          const a = t * Math.PI * 6
          const r = Math.sin(t * Math.PI) * 0.17
          pts.push(v3(Math.cos(a) * r, -0.2 + t * 0.42, Math.sin(a) * r))
        }
        return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 44, 0.007, 4, false)
      })
      add(inner, coil, flat(0xfff0b2))
      for (let i = 0; i < 12; i++) {
        const a = i * 2.4
        const r = 0.05 + (i % 4) * 0.03
        const f = add(inner, star(), flat(i % 3 ? 0xf6b324 : 0xffe07a), Math.cos(a) * r, -0.08 + (i / 12) * 0.18, Math.sin(a) * r, 0.8)
        f.rotation.set(a, i, a * 0.5)
      }
      add(inner, cyl(0.006, 0.006, 0.2, 4), flat(0x6b4a22), 0, -0.04, 0).rotation.z = 0.3
      g.add(inner)
      const shell = add(g, sphere(0.285, seg(24, 16), seg(18, 12)), bobo(it.color, it.accent), 0, 0.02, 0)
      shell.renderOrder = 8
      nozzle(g, -0.27, 0xfff6d8)
      return { tieY: -0.31, radius: 0.29, anim: (_t, dt) => { inner.rotation.y += dt * 0.7 } }
    },
    // 精品 · 壮乡绣球波波：透明泡里一颗红金绣球 + 流苏
    'bobo-xiuqiu'(g, it) {
      const inner = new THREE.Group()
      const ball = geo('xiuqiu', () => {
        const base = new THREE.IcosahedronGeometry(0.11, 1).toNonIndexed()
        const n = base.attributes.position!.count
        const col = new Float32Array(n * 3)
        const pal = [new THREE.Color(0xd8282e), new THREE.Color(0xf2c14e), new THREE.Color(0x2f8a4e), new THREE.Color(0xd8282e)]
        for (let f = 0; f < n / 3; f++) {
          const c = pal[(f * 7 + (f >> 2)) % pal.length]!
          for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (f * 3 + k) * 3)
        }
        base.setAttribute('color', new THREE.BufferAttribute(col, 3))
        return base
      })
      add(inner, ball, mat('xiuqiu-m', () => new THREE.MeshBasicMaterial({ vertexColors: true })), 0, 0.03, 0)
      add(inner, cone(0.03, 0.1, 8), flat(0xd8282e), 0, -0.13, 0).rotation.x = Math.PI
      add(inner, cyl(0.004, 0.004, 0.05, 4), flat(0xf2c14e), 0, -0.07, 0)
      for (const sx of [-1, 1]) {
        const rb = add(inner, box(0.02, 0.12, 0.004), flat(0xd8282e), sx * 0.05, -0.12, 0)
        rb.rotation.z = sx * 0.3
      }
      g.add(inner)
      const shell = add(g, sphere(0.285, seg(24, 16), seg(18, 12)), bobo(it.color, it.accent), 0, 0.02, 0)
      shell.renderOrder = 8
      nozzle(g, -0.27, 0xffe2e0)
      return { tieY: -0.31, radius: 0.29, anim: (t, dt) => { inner.rotation.y += dt * 0.8; inner.rotation.z = Math.sin(t * 1.7) * 0.12 } }
    },
    // 珍藏 · 桂林米粉碗：青花边白瓷碗、卤肉花生葱花辣椒、冒热气
    'foil-noodle'(g, it) {
      const bowl = lathe('bowl', u => {
        const a = u * Math.PI * 0.5
        return [0.08 + 0.24 * Math.sin(a), -0.17 + 0.24 * (1 - Math.cos(a)) * 0.95]
      }, seg(10, 7), seg(22, 14))
      add(g, bowl, gloss(it.color, it.accent, 0.72, 0.5, 0, THREE.DoubleSide))
      add(g, geo('bowl-rim', () => new THREE.TorusGeometry(0.315, 0.022, 6, seg(28, 16))), gloss(it.accent, 0x9fc4ff, 0.85, 0.5), 0, 0.058, 0).rotation.x = Math.PI / 2
      add(g, geo('bowl-band', () => new THREE.TorusGeometry(0.2, 0.012, 4, seg(24, 14))), gloss(it.accent, 0x9fc4ff, 0.85), 0, -0.06, 0).rotation.x = Math.PI / 2
      add(g, cyl(0.1, 0.11, 0.04, 14), gloss(it.color, it.accent, 0.6), 0, -0.19, 0)
      add(g, geo('soup', () => new THREE.CircleGeometry(0.3, seg(22, 14))), flat(0xf0dcae), 0, 0.045, 0).rotation.x = -Math.PI / 2
      const noodles = geo('noodles', () => new THREE.TorusKnotGeometry(0.13, 0.022, seg(64, 36), 4, 3, 7))
      add(g, noodles, gloss(0xf6ead0, 0xffffff, 0.2), 0, 0.07, 0, 1, 0.28, 1)
      for (let i = 0; i < 3; i++) add(g, box(0.09, 0.018, 0.06), gloss(0x7a3b1c, 0xc07040, 0.3), -0.12 + i * 0.07, 0.1, 0.08 - i * 0.05).rotation.y = i
      for (let i = 0; i < 5; i++) add(g, sphere(0.022, 8, 6), flat(0xc98a4a), 0.1 + (i % 2) * 0.04, 0.1, -0.1 + i * 0.035)
      for (let i = 0; i < 6; i++) add(g, cyl(0.012, 0.012, 0.025, 6), flat(0x4caf3c), -0.05 + Math.cos(i * 2) * 0.12, 0.1, Math.sin(i * 2) * 0.12)
      add(g, cone(0.022, 0.08, 6), flat(0xe0301e), 0.14, 0.1, 0.12).rotation.z = Math.PI / 2
      const steam: THREE.Mesh[] = []
      for (let i = 0; i < 3; i++) steam.push(add(g, sphere(0.06, 10, 8), soft(0xffffff, 0.42), -0.08 + i * 0.08, 0.2, 0))
      return {
        tieY: -0.22,
        radius: 0.34,
        anim: t => {
          for (let i = 0; i < steam.length; i++) {
            const k = (t * 0.45 + i / 3) % 1
            const s = steam[i]!
            s.position.y = 0.14 + k * 0.32
            s.position.x = -0.08 + i * 0.08 + Math.sin(t * 2 + i) * 0.03
            s.scale.setScalar(0.5 + k * 0.9 - (k > 0.75 ? (k - 0.75) * 3.6 : 0))
          }
        },
      }
    },
    // 珍藏 · 皮索大头：天蓝熊头 + 圆耳 + 奶白吻部 + P 标帽，会眨眼
    'foil-pixel'(g) {
      const fur = gloss(0x3ea4f4, 0xb8e6ff, 0.78, 0.5)
      const capM = gloss(0x1b3b78, 0x6ea6ff, 0.72, 0.5)
      add(g, sphere(0.27), fur, 0, 0.01, 0, 1.06, 0.96, 0.76)
      for (const sx of [-1, 1]) add(g, sphere(0.095, 12, 10), fur, sx * 0.22, 0.22, -0.02, 1, 1, 0.6)
      const e = eyes(g, 0.04, 0.2, 0.09, 1.2)
      add(g, sphere(0.09, 12, 10), gloss(0xfff4e0, 0xffffff, 0.35), 0, -0.05, 0.18, 1.15, 0.85, 0.7)
      add(g, dot(), flat(0x182232), 0, -0.02, 0.245)
      const cap = add(g, geo('pix-cap', () => new THREE.SphereGeometry(0.24, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.45)), capM, 0, 0.09, -0.01)
      cap.rotation.x = -0.14
      const visor = add(g, geo('pix-visor', () => new THREE.CylinderGeometry(0.18, 0.21, 0.03, 12, 1, false, -0.7, 1.4)), capM, 0, 0.18, 0.13)
      visor.rotation.x = 0.2
      add(g, box(0.05, 0.07, 0.01), flat(0xffffff), 0, 0.2, 0.2).rotation.x = -0.5
      return { tieY: -0.3, radius: 0.32, anim: (t, _dt, s) => blink(e, t, s, 1.2) }
    },
    // 珍藏 · 灵湖胖锦鲤：红白锦鲤，摆尾、扇胸鳍
    'foil-koi'(g) {
      const red = gloss(0xf44632, 0xffd24a, 0.82, 0.5)
      const white = gloss(0xfff8ee, 0xffd6b0, 0.72, 0.5)
      const gold = gloss(0xffcb3c, 0xfff6b8, 0.88, 0.5)
      const body = sphere(0.22, 18, 12)
      const fin = cone(0.11, 0.24, 6)
      add(g, body, white, 0, 0.02, 0.04, 0.86, 0.95, 1.5)
      add(g, body, red, 0, 0.12, 0.1, 0.72, 0.58, 0.9)
      add(g, body, red, 0.06, 0.03, -0.14, 0.5, 0.5, 0.6)
      add(g, fin, gold, 0, 0.24, 0, 0.32, 0.9, 1.1).rotation.x = -0.5
      const e = eyes(g, 0.06, 0.3, 0.1)
      for (const ey of e) ey.position.z = 0.29
      add(g, geo('koi-mouth', () => new THREE.TorusGeometry(0.03, 0.01, 4, 10)), red, 0, -0.01, 0.36)
      const tail = new THREE.Group()
      tail.position.set(0, 0.02, -0.28)
      for (const sy of [-0.07, 0.07]) {
        const lobe = add(tail, fin, red, 0, sy, -0.1, 0.25, 1.05, 0.95)
        lobe.rotation.x = Math.PI * 0.5 + (sy > 0 ? -0.38 : 0.38)
      }
      g.add(tail)
      const pecs: THREE.Mesh[] = []
      for (const sx of [-1, 1]) {
        const p = add(g, fin, gold, sx * 0.17, -0.06, 0.12, 0.2, 0.6, 0.5)
        p.rotation.z = sx * 1.1
        pecs.push(p)
      }
      return {
        tieY: -0.22,
        radius: 0.3,
        anim: (t, _dt, s) => {
          tail.rotation.y = Math.sin(t * 5.2 + s) * 0.42
          const f = Math.sin(t * 6.1 + s) * 0.35
          pecs[0]!.rotation.y = f
          pecs[1]!.rotation.y = -f
          blink(e, t, s)
        },
      }
    },
    // 珍藏 · 迷你摩天轮：金银轮圈、八根辐条、六个彩色吊厢（一直转，吊厢保持正）
    'foil-wheel'(g, it) {
      const rimM = gloss(it.color, it.accent, 0.9, 0.5)
      const wheel = new THREE.Group()
      add(wheel, geo('wheel-rim', () => new THREE.TorusGeometry(0.26, 0.018, 6, seg(36, 20))), rimM)
      add(wheel, geo('wheel-rim2', () => new THREE.TorusGeometry(0.2, 0.01, 4, seg(30, 18))), rimM)
      for (let i = 0; i < 8; i++) {
        const s = add(wheel, box(0.012, 0.52, 0.012), rimM)
        s.rotation.z = (i / 8) * Math.PI
      }
      add(wheel, sphere(0.04, 10, 8), gloss(0xd8402e, 0xffc070, 0.8))
      const cabins: THREE.Mesh[] = []
      const pal = [0xd8402e, 0x2f63b8, 0xf2c14e, 0x3aa86b, 0xf08a3c, 0x5fb8e8]
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2
        const c = add(wheel, box(0.07, 0.06, 0.06), flat(pal[i]!), Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0)
        cabins.push(c)
      }
      wheel.position.y = 0.04
      g.add(wheel)
      for (const sx of [-1, 1]) {
        const leg = add(g, box(0.018, 0.36, 0.018), gloss(0xe8ecf2, 0xffffff, 0.85), sx * 0.08, -0.13, 0)
        leg.rotation.z = sx * 0.24
      }
      add(g, box(0.26, 0.025, 0.06), gloss(0x2f63b8, 0x9fc4ff, 0.8), 0, -0.3, 0)
      return {
        tieY: -0.32,
        radius: 0.3,
        anim: (_t, dt) => {
          wheel.rotation.z += dt * 0.6
          // 吊厢跟着轮子转，自身反转同样角度，始终竖直
          for (const c of cabins) c.rotation.z = -wheel.rotation.z
        },
      }
    },
    // 传世 · 城堡热气球：红金竖条大气囊、吊篮上一座小城堡、喷灯火苗一跳一跳
    'legend-airship'(g, it) {
      const env = lathe('airship', u => {
        // 底部开口 → 最宽 → 圆顶
        const y = -0.24 + u * 0.78
        let r: number
        if (u < 0.55) r = 0.1 + 0.25 * Math.sin((u / 0.55) * Math.PI * 0.5)
        else r = 0.35 * Math.sqrt(Math.max(0, 1 - Math.pow((u - 0.55) / 0.45, 2)))
        return [r, y]
      }, seg(20, 12), seg(28, 16))
      add(g, env, gloss(it.color, it.accent, 0.3, 0.6, 12))
      add(g, geo('air-band', () => new THREE.TorusGeometry(0.338, 0.016, 4, seg(32, 18))), gloss(0xf2c14e, 0xfff0b0, 0.9, 0.8), 0, 0.19, 0).rotation.x = Math.PI / 2
      add(g, geo('air-mouth', () => new THREE.TorusGeometry(0.1, 0.012, 4, 16)), gloss(0xf2c14e, 0xfff0b0, 0.9), 0, -0.24, 0).rotation.x = Math.PI / 2
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4
        const l = add(g, cyl(0.004, 0.004, 0.17, 3), flat(0x5a3a1c), Math.cos(a) * 0.085, -0.33, Math.sin(a) * 0.085)
        l.rotation.set(Math.sin(a) * 0.14, 0, -Math.cos(a) * 0.14)
      }
      add(g, cyl(0.08, 0.065, 0.09, 10), gloss(0xa8743a, 0xd8a868, 0.15), 0, -0.46, 0)
      add(g, geo('basket-rim', () => new THREE.TorusGeometry(0.08, 0.01, 4, 12)), flat(0x7a4a20), 0, -0.415, 0).rotation.x = Math.PI / 2
      // 小城堡
      add(g, cyl(0.028, 0.03, 0.08, 8), flat(0xf4eee0), 0, -0.37, 0)
      add(g, cone(0.04, 0.06, 8), flat(0x2f4f9e), 0, -0.3, 0)
      for (const sx of [-1, 1]) {
        add(g, cyl(0.016, 0.018, 0.05, 6), flat(0xf4eee0), sx * 0.045, -0.385, 0.02)
        add(g, cone(0.024, 0.04, 6), flat(0x2f4f9e), sx * 0.045, -0.34, 0.02)
      }
      add(g, box(0.035, 0.022, 0.002), flat(0xd8282e), 0.018, -0.255, 0)
      const flame = add(g, cone(0.035, 0.11, 8), glow(0xffa040, 0.9), 0, -0.19, 0)
      const core = add(g, cone(0.018, 0.07, 6), glow(0xfff0a0, 0.95), 0, -0.2, 0)
      return {
        tieY: -0.51,
        radius: 0.35,
        anim: (t, _dt, s) => {
          const f = 0.75 + 0.35 * Math.abs(Math.sin(t * 9 + s)) + 0.15 * Math.sin(t * 23 + s * 3)
          flame.scale.set(1, f, 1)
          core.scale.set(1, f * 0.9, 1)
        },
      }
    },
    // 传世 · 象鼻神象：银身金冠的大象头，扇耳、卷鼻会动，额前一颗红宝石
    'legend-elephant'(g, it) {
      const skin = gloss(it.color, it.accent, 0.82, 0.7)
      const goldM = gloss(0xf2c14e, 0xfff0b0, 0.92, 1)
      add(g, sphere(0.3, seg(24, 14), seg(18, 10)), skin, 0, 0, 0, 1, 0.94, 0.9)
      const ears: THREE.Group[] = []
      for (const sx of [-1, 1]) {
        const ear = new THREE.Group()
        ear.position.set(sx * 0.24, 0.04, -0.06)
        add(ear, sphere(0.25, seg(16, 10), seg(10, 7)), skin, sx * 0.12, 0, 0, 0.22, 1, 0.95)
        add(ear, sphere(0.2, seg(12, 8), seg(8, 6)), gloss(0xf2b8b0, 0xffe0d8, 0.4), sx * 0.13, -0.01, 0.03, 0.12, 0.8, 0.75)
        add(ear, geo('ear-rim', () => new THREE.TorusGeometry(0.235, 0.01, 4, 20)), goldM, sx * 0.12, 0, 0).rotation.y = Math.PI / 2
        g.add(ear)
        ears.push(ear)
      }
      // 卷鼻：5 节逐级弯曲
      const trunkRoot = new THREE.Group()
      trunkRoot.position.set(0, -0.06, 0.24)
      g.add(trunkRoot)
      const joints: THREE.Group[] = []
      let parent: THREE.Object3D = trunkRoot
      for (let i = 0; i < 5; i++) {
        const j = new THREE.Group()
        if (i > 0) j.position.y = -0.085
        const r = 0.07 - i * 0.008
        add(j, cyl(r - 0.006, r, 0.095, 10), skin, 0, -0.045, 0)
        if (i === 1 || i === 3) add(j, geo(`trunk-ring${i}`, () => new THREE.TorusGeometry(r - 0.002, 0.008, 4, 12)), goldM, 0, -0.04, 0).rotation.x = Math.PI / 2
        parent.add(j)
        joints.push(j)
        parent = j
      }
      add(joints[4]!, sphere(0.04, 8, 6), skin, 0, -0.1, 0)
      const e = eyes(g, 0.06, 0.255, 0.12, 1.3)
      for (const sx of [-1, 1]) add(g, cone(0.025, 0.12, 8), gloss(0xfffaf0, 0xffffff, 0.5), sx * 0.09, -0.12, 0.2).rotation.set(1.9, 0, -sx * 0.3)
      // 金冠 + 红宝石 + 额饰
      add(g, geo('crown', () => new THREE.CylinderGeometry(0.15, 0.17, 0.07, 14, 1, true)), goldM, 0, 0.25, 0.02).rotation.x = -0.25
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2
        add(g, cone(0.025, 0.07, 5), goldM, Math.cos(a) * 0.15, 0.31, Math.sin(a) * 0.15 + 0.02)
      }
      add(g, sphere(0.04, 12, 8), glow(0xe8202a, 1), 0, 0.17, 0.27)
      add(g, sphere(0.06, 10, 8), glow(0xff4a3a, 0.3), 0, 0.17, 0.27)
      add(g, box(0.2, 0.03, 0.02), goldM, 0, 0.12, 0.27).rotation.x = -0.4
      nozzle(g, -0.27, it.color)
      return {
        tieY: -0.31,
        radius: 0.5,
        anim: (t, _dt, s) => {
          const f = Math.sin(t * 2.4 + s) * 0.32
          ears[0]!.rotation.y = -f
          ears[1]!.rotation.y = f
          for (let i = 0; i < joints.length; i++) joints[i]!.rotation.x = -0.18 - 0.22 * (i / 4) + Math.sin(t * 1.8 + s - i * 0.6) * 0.16 * (1 + i * 0.3)
          blink(e, t, s, 1.3)
        },
      }
    },
  }

  // ── 档位饰件：领结 / 传世光晕 ──
  let haloTex: THREE.Texture | null = null
  const halo = () => {
    if (!haloTex) {
      const c = typeof document !== 'undefined' ? document.createElement('canvas') : null
      if (c) {
        c.width = c.height = 128
        const x = c.getContext('2d')!
        const gr = x.createRadialGradient(64, 64, 18, 64, 64, 64)
        gr.addColorStop(0, 'rgba(255,226,150,0)')
        gr.addColorStop(0.55, 'rgba(255,214,120,0.55)')
        gr.addColorStop(0.72, 'rgba(255,240,190,0.9)')
        gr.addColorStop(1, 'rgba(255,200,90,0)')
        x.fillStyle = gr
        x.fillRect(0, 0, 128, 128)
        haloTex = new THREE.CanvasTexture(c)
      } else {
        haloTex = new THREE.Texture()
      }
      haloTex.colorSpace = THREE.SRGBColorSpace
      tex.push(haloTex)
    }
    return mat('halo', () => new THREE.SpriteMaterial({
      map: haloTex,
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.75,
    }))
  }
  const bow = (g: THREE.Group, tier: BalloonTier, y: number) => {
    if (tier === 1) return
    const hex = tier === 2 ? 0xfff8ee : tier === 3 ? 0xf2c14e : 0xd8282e
    const m = flat(hex)
    for (const sx of [-1, 1]) {
      const w = add(g, cone(0.04, 0.07, 4), m, sx * 0.04, y, 0, tier === 4 ? 1.5 : 1)
      w.rotation.z = sx * Math.PI * 0.5
    }
    add(g, dot(), tier === 4 ? flat(0xf2c14e) : m, 0, y, 0, tier === 4 ? 1.6 : 1.1)
    if (tier === 4) {
      for (const sx of [-1, 1]) {
        const t = add(g, box(0.022, 0.14, 0.004), flat(0xd8282e), sx * 0.03, y - 0.08, 0)
        t.rotation.z = sx * 0.2
      }
    }
  }

  // ── 合批：不动的零件按材质并成一块（一颗气球几个 DC，而不是三十几个）──
  // 哪些零件会动：首次建这款时把动作函数空跑 12 s，变换 / 显隐变过的节点算「活节点」。
  // 每个自己不动的网格挂到最近的活祖先（没有就是气球根）下，同一挂点、同材质、同属性的并成一份几何，跟着挂点一起动；
  // 自己会动的网格（眨眼、扇耳…）原样保留。按款缓存（造型是确定的，同款第二次直接复用）。
  const ATTRS = ['position', 'normal', 'uv', 'color'] as const
  interface Baked {
    readonly statics: ReadonlySet<number>
    readonly parts: readonly { readonly at: number; readonly geo: THREE.BufferGeometry; readonly mat: THREE.Material }[]
  }
  const baked = new Map<string, Baked>()
  const flatVC = () => mat('flat-vc', () => new THREE.MeshBasicMaterial({ vertexColors: true }))
  const nodesOf = (g: THREE.Object3D) => {
    const out: THREE.Object3D[] = []
    g.traverse(o => out.push(o))
    return out
  }
  const pose = (o: THREE.Object3D) => [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray(), o.visible ? 1 : 0]
  const inv = new THREE.Matrix4()
  const rel = new THREE.Matrix4()
  const bakeOf = (id: string, g: THREE.Group, anim: Anim | undefined): Baked => {
    const hit = baked.get(id)
    if (hit) return hit
    const nodes = nodesOf(g)
    const base = nodes.map(pose)
    const moved = new Set<THREE.Object3D>([g])
    if (anim) {
      for (let i = 0; i <= 240; i++) {
        anim(i * 0.05, 0.05, 1.3)
        for (let k = 1; k < nodes.length; k++) {
          const n = nodes[k]!
          if (moved.has(n)) continue
          if (pose(n).some((v, j) => Math.abs(v - base[k]![j]!) > 1e-6)) moved.add(n)
        }
      }
      // 还原到建模姿态再并
      for (let k = 1; k < nodes.length; k++) {
        const b = base[k]!
        const n = nodes[k]!
        n.position.set(b[0]!, b[1]!, b[2]!)
        n.quaternion.set(b[3]!, b[4]!, b[5]!, b[6]!)
        n.scale.set(b[7]!, b[8]!, b[9]!)
        n.visible = b[10] === 1
      }
    }
    g.updateMatrixWorld(true)
    const statics = new Set<number>()
    const buckets = new Map<string, { at: number; mat: THREE.Material; geos: THREE.BufferGeometry[] }>()
    nodes.forEach((o, k) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || Array.isArray(m.material) || moved.has(m) || !m.visible) return
      let anchor: THREE.Object3D = m.parent ?? g
      while (!moved.has(anchor) && anchor.parent) anchor = anchor.parent
      const at = nodes.indexOf(anchor)
      statics.add(k)
      const src = m.geometry
      const mm = m.material
      // 不透明纯色件（眼珠、嘴、饰条…）改走一份顶点色材质：颜色写进几何，同挂点的全并成一块
      const vc = mm instanceof THREE.MeshBasicMaterial && !mm.transparent && !mm.map && mm.side === THREE.FrontSide
      const useMat = vc ? flatVC() : mm
      const names = vc ? (['position', 'color'] as const).slice() : ATTRS.filter(a => src.getAttribute(a))
      const key = `${at}|${useMat.uuid}|${names.join(',')}`
      let b = buckets.get(key)
      if (!b) buckets.set(key, (b = { at, mat: useMat, geos: [] }))
      const c = src.index ? src.toNonIndexed() : src.clone()
      if (vc) {
        const n = c.getAttribute('position').count
        const had = mm.vertexColors ? c.getAttribute('color') : null
        const col = new Float32Array(n * 3)
        for (let v = 0; v < n; v++) {
          col[v * 3] = mm.color.r * (had ? had.getX(v) : 1)
          col[v * 3 + 1] = mm.color.g * (had ? had.getY(v) : 1)
          col[v * 3 + 2] = mm.color.b * (had ? had.getZ(v) : 1)
        }
        c.setAttribute('color', new THREE.BufferAttribute(col, 3))
      }
      for (const a of Object.keys(c.attributes)) if (!(names as readonly string[]).includes(a)) c.deleteAttribute(a)
      c.clearGroups()
      rel.multiplyMatrices(inv.copy(anchor.matrixWorld).invert(), m.matrixWorld)
      b.geos.push(c.applyMatrix4(rel))
    })
    const parts: { at: number; geo: THREE.BufferGeometry; mat: THREE.Material }[] = []
    let i = 0
    for (const b of buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0]! : mergeGeometries(b.geos)
      if (b.geos.length > 1) for (const x of b.geos) x.dispose()
      if (!merged) continue
      geos.set(`bake:${id}:${i++}`, merged)
      parts.push({ at: b.at, geo: merged, mat: b.mat })
    }
    const out = { statics, parts }
    baked.set(id, out)
    return out
  }
  const bake = (id: string, g: THREE.Group, anim: Anim | undefined) => {
    const b = bakeOf(id, g, anim)
    const nodes = nodesOf(g)
    for (const p of b.parts) {
      const m = new THREE.Mesh(p.geo, p.mat)
      m.name = 'baked'
      ;(nodes[p.at] ?? g).add(m)
    }
    for (const k of b.statics) nodes[k]?.removeFromParent()
  }

  const ropeMats: Record<BalloonTier, THREE.Material> = {
    1: new THREE.MeshLambertMaterial({ color: 0xf4efe6 }),
    2: new THREE.MeshLambertMaterial({ color: 0xfff8ee }),
    3: new THREE.MeshLambertMaterial({ color: 0xe8b84a, emissive: 0x3a2a08 }),
    4: new THREE.MeshLambertMaterial({ color: 0xc8202a, emissive: 0x3a0808 }),
  }

  return {
    build(item, still = false) {
      const g = new THREE.Group()
      g.name = `mld-balloon-${item.id}`
      const make = builders[item.shape] ?? builders.drop!
      const b = make(g, item)
      bow(g, item.tier, b.tieY + 0.035)
      bake(still ? `${item.id}:still` : item.id, g, still ? undefined : b.anim)
      if (TIER_INFO[item.tier].halo) {
        const s = new THREE.Sprite(halo())
        s.scale.setScalar(b.radius * 3.4)
        s.position.set(0, 0.04, -0.06)
        s.renderOrder = 6
        g.add(s)
      }
      const scale = TIER_INFO[item.tier].scale
      g.scale.setScalar(scale)
      return {
        group: g,
        tieY: b.tieY,
        radius: b.radius,
        scale,
        animate: (!still && b.anim) || (() => {}),
      }
    },
    tick(t, night) {
      uClock.value = t
      uDark.value = night
    },
    ropeMat: tier => ropeMats[tier],
    ropeRadius: tier => (tier === 4 ? 0.012 : tier === 3 ? 0.008 : 0.0065),
    dispose() {
      for (const g of geos.values()) g.dispose()
      for (const m of mats.values()) m.dispose()
      for (const m of Object.values(ropeMats)) m.dispose()
      for (const t of tex) t.dispose()
      geos.clear()
      mats.clear()
      baked.clear()
    },
  }
}
