/**
 * 笑满天 · 梦幻城堡（dream.castle）定制 GLSL 材质与高精程序纹理工厂。
 *
 * 复古皇家童话手绘质感：温润香槟金 / 珐琅靛蓝 / 宝石琉璃，昼夜（uNight）与三大主题
 * （uPrimary / uAccent / uBeam / uWater / uPortalDeep）全量平滑驱动，
 * uPulse = 互动涟漪爆发、uResonance = 游览共鸣强度。
 * 纹理由 Canvas 程序绘制（Node 无 document 时降级 2×2 DataTexture），dispose() 整组释放。
 */
import * as THREE from 'three'
import { CAM_CLEAR, CAM_CLEAR_GLSL, canvasTexture } from '../../../kit.ts'
import { CASTLE_THEMES, type CastleTheme } from './contract.ts'

export type CastleShaderTheme = Pick<CastleTheme, 'primary' | 'accent' | 'beam' | 'water' | 'portalDeep'>

export interface CastleShaderSet {
  /** 中庭鎏金星盘大理石地坪。 */
  readonly floorMat: THREE.ShaderMaterial
  /** 二层哥特彩绘琉璃玫瑰花窗。 */
  readonly roseWindowMat: THREE.ShaderMaterial
  /** 主门洞视差星穹深渊秘门（纯程序，无贴图）。 */
  readonly portalMat: THREE.ShaderMaterial
  /** 中央星辉水镜许愿泉动态水面。 */
  readonly waterMat: THREE.ShaderMaterial
  /** 丁达尔圣光束 + 暖金洗墙 + 皇家香槟丝带极光（加色）。 */
  readonly godRayMat: THREE.ShaderMaterial
  /** 浑天仪 / 皇冠吊灯 / 全息微缩城堡鎏金晶体。 */
  readonly crystalGoldMat: THREE.ShaderMaterial
  update(t: number, night: number, theme: CastleShaderTheme, pulse: number, resonance: number): void
  dispose(): void
}

// ── 共享 GLSL ────────────────────────────────────────────────────────────

const NOISE_GLSL = /* glsl */ `
float hash21( vec2 p ) {
  p = fract( p * vec2( 234.34, 435.345 ) );
  p += dot( p, p + 34.23 );
  return fract( p.x * p.y );
}
float vnoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = hash21( i ), b = hash21( i + vec2( 1.0, 0.0 ) );
  float c = hash21( i + vec2( 0.0, 1.0 ) ), d = hash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}
float fbm( vec2 p ) {
  float a = 0.5, s = 0.0;
  for ( int i = 0; i < CASTLE_OCT; i++ ) {
    s += a * vnoise( p );
    p = p * 2.03 + vec2( 11.7, 5.3 );
    a *= 0.5;
  }
  return s;
}
float starCell( vec2 q, float t, float density ) {
  vec2 id = floor( q ), f = fract( q ) - 0.5;
  float h = hash21( id );
  vec2 o = vec2( hash21( id + 13.1 ), hash21( id + 27.7 ) ) - 0.5;
  float d = length( f - o * 0.7 );
  float tw = 0.55 + 0.45 * sin( t * ( 1.5 + h * 3.0 ) + h * 40.0 );
  return pow( max( 0.0, 1.0 - d * 3.0 ), 5.0 ) * step( 1.0 - density, h ) * tw;
}
`

const THEME_UNIFORMS_GLSL = /* glsl */ `
uniform float uTime, uNight, uPulse, uResonance;
uniform vec3 uPrimary, uAccent, uBeam, uWater, uPortalDeep;
`

const COMMON_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vLocal;
varying vec3 vRel;
varying vec3 vViewT;
void main() {
  vUv = uv;
  vLocal = position;
  vec4 lp = vec4( position, 1.0 );
  vec3 ln = normal;
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
    ln = mat3( instanceMatrix ) * ln;
  #endif
  vec4 wp = modelMatrix * lp;
  vWorld = wp.xyz;
  vRel = wp.xyz - modelMatrix[3].xyz;
  vNormalW = normalize( mat3( modelMatrix ) * ln );
  vec3 vd = normalize( cameraPosition - wp.xyz );
  vViewT = normalize( vd * mat3( modelMatrix ) );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

// ── 程序纹理（确定性种子，Node 降级） ────────────────────────────────────

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 中庭星盘大理石：象牙大理石底 + 珐琅靛蓝星盘 + 黄铜十二宫环 + 罗盘放射金线 + 四角卷草纹。 */
function paintFloor(ctx: CanvasRenderingContext2D, s: number): void {
  const rand = seeded(20261207)
  const cx = s / 2, cy = s / 2
  ctx.fillStyle = '#f4ead2'
  ctx.fillRect(0, 0, s, s)
  // 大理石暖斑
  for (let i = 0; i < 14; i++) {
    const x = rand() * s, y = rand() * s, r = (0.08 + rand() * 0.2) * s
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(226,210,178,${0.10 + rand() * 0.12})`)
    g.addColorStop(1, 'rgba(226,210,178,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // 大理石细纹
  ctx.lineCap = 'round'
  for (let i = 0; i < 46; i++) {
    ctx.strokeStyle = `rgba(178,162,132,${0.05 + rand() * 0.10})`
    ctx.lineWidth = (0.0015 + rand() * 0.004) * s
    let x = rand() * s, y = rand() * s
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let k = 0; k < 4; k++) {
      const nx = x + (rand() - 0.5) * 0.34 * s, ny = y + (rand() - 0.5) * 0.34 * s
      ctx.quadraticCurveTo(x + (rand() - 0.5) * 0.16 * s, y + (rand() - 0.5) * 0.16 * s, nx, ny)
      x = nx; y = ny
    }
    ctx.stroke()
  }
  // 外框双线金边
  ctx.strokeStyle = '#b98d3e'
  ctx.lineWidth = 0.014 * s
  ctx.strokeRect(0.030 * s, 0.030 * s, 0.940 * s, 0.940 * s)
  ctx.strokeStyle = '#e6b856'
  ctx.lineWidth = 0.005 * s
  ctx.strokeRect(0.052 * s, 0.052 * s, 0.896 * s, 0.896 * s)
  // 四角卷草纹
  const scroll = (ox: number, oy: number, mx: number, my: number) => {
    ctx.save()
    ctx.translate(ox, oy)
    ctx.scale(mx, my)
    ctx.strokeStyle = '#cfa14a'
    ctx.lineWidth = 0.006 * s
    for (let k = 0; k < 3; k++) {
      const o = 0.075 * s + k * 0.028 * s
      ctx.beginPath()
      ctx.moveTo(o, 0.062 * s)
      ctx.bezierCurveTo(o + 0.055 * s, 0.062 * s, o + 0.075 * s, o + 0.04 * s, o + 0.03 * s, o + 0.055 * s)
      ctx.bezierCurveTo(o + 0.005 * s, o + 0.062 * s, o + 0.002 * s, o + 0.03 * s, o + 0.024 * s, o + 0.032 * s)
      ctx.stroke()
    }
    ctx.fillStyle = '#e6b856'
    ctx.beginPath()
    ctx.arc(0.075 * s, 0.075 * s, 0.008 * s, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  scroll(0, 0, 1, 1)
  scroll(s, 0, -1, 1)
  scroll(0, s, 1, -1)
  scroll(s, s, -1, -1)
  // 罗盘放射金线（8 长 + 16 短）
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2
    const long = k % 3 === 0
    const r0 = 0.125 * s, r1 = (long ? 0.435 : 0.375) * s
    const g = ctx.createLinearGradient(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
    g.addColorStop(0, 'rgba(207,161,74,0.85)')
    g.addColorStop(1, 'rgba(207,161,74,0.06)')
    ctx.strokeStyle = g
    ctx.lineWidth = (long ? 0.006 : 0.003) * s
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1)
    ctx.stroke()
  }
  // 珐琅靛蓝星盘
  const disc = ctx.createRadialGradient(cx, cy, 0.02 * s, cx, cy, 0.345 * s)
  disc.addColorStop(0, '#24365f')
  disc.addColorStop(0.75, '#1c2b55')
  disc.addColorStop(1, '#111a36')
  ctx.fillStyle = disc
  ctx.beginPath()
  ctx.arc(cx, cy, 0.345 * s, 0, Math.PI * 2)
  ctx.fill()
  // 盘面星屑
  for (let i = 0; i < 110; i++) {
    const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 0.32 * s
    ctx.fillStyle = rand() > 0.7 ? `rgba(255,223,138,${0.35 + rand() * 0.5})` : `rgba(247,237,213,${0.2 + rand() * 0.45})`
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, (0.0012 + rand() * 0.0022) * s, 0, Math.PI * 2)
    ctx.fill()
  }
  // 黄铜同心环
  const rings: Array<[number, number, string]> = [
    [0.345, 0.010, '#cfa14a'],
    [0.318, 0.004, '#e6b856'],
    [0.238, 0.005, '#cfa14a'],
    [0.128, 0.006, '#e6b856'],
  ]
  for (const [r, w, c] of rings) {
    ctx.strokeStyle = c
    ctx.lineWidth = w * s
    ctx.beginPath()
    ctx.arc(cx, cy, r * s, 0, Math.PI * 2)
    ctx.stroke()
  }
  // 十二宫分格 + 徽记 + 60 刻度
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    ctx.strokeStyle = 'rgba(230,184,86,0.8)'
    ctx.lineWidth = 0.0035 * s
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * 0.238 * s, cy + Math.sin(a) * 0.238 * s)
    ctx.lineTo(cx + Math.cos(a) * 0.318 * s, cy + Math.sin(a) * 0.318 * s)
    ctx.stroke()
    const ga = a + Math.PI / 12, gr = 0.278 * s
    const gx = cx + Math.cos(ga) * gr, gy = cy + Math.sin(ga) * gr
    ctx.save()
    ctx.translate(gx, gy)
    ctx.rotate(ga + Math.PI / 2)
    ctx.fillStyle = '#ffdf8a'
    ctx.beginPath()
    const d = 0.011 * s
    if (k % 2 === 0) {
      ctx.moveTo(0, -d); ctx.lineTo(d * 0.7, 0); ctx.lineTo(0, d); ctx.lineTo(-d * 0.7, 0)
    } else {
      for (let p = 0; p < 5; p++) {
        const sa = -Math.PI / 2 + (p * 4 * Math.PI) / 5
        const px = Math.cos(sa) * d, py = Math.sin(sa) * d
        if (p === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
      }
    }
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
  for (let k = 0; k < 60; k++) {
    const a = (k / 60) * Math.PI * 2
    ctx.strokeStyle = 'rgba(207,161,74,0.65)'
    ctx.lineWidth = 0.0018 * s
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * 0.322 * s, cy + Math.sin(a) * 0.322 * s)
    ctx.lineTo(cx + Math.cos(a) * 0.338 * s, cy + Math.sin(a) * 0.338 * s)
    ctx.stroke()
  }
  // 中心八芒金星 + 象牙芯
  ctx.fillStyle = '#ffdf8a'
  ctx.beginPath()
  for (let p = 0; p < 16; p++) {
    const a = (p / 16) * Math.PI * 2 - Math.PI / 2
    const r = (p % 2 === 0 ? 0.105 : 0.042) * s
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r
    if (p === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = '#b98d3e'
  ctx.lineWidth = 0.003 * s
  ctx.stroke()
  ctx.fillStyle = '#fff6e3'
  ctx.beginPath()
  ctx.arc(cx, cy, 0.020 * s, 0, Math.PI * 2)
  ctx.fill()
}

/** 12 瓣法式哥特玫瑰花窗：金边花萼 + 宝石玻璃分格 + 黑铅条 + 中心黄金太阳星徽。 */
function paintRose(ctx: CanvasRenderingContext2D, s: number): void {
  const rand = seeded(8842)
  const cx = s / 2, cy = s / 2
  const LEAD = '#181210'
  const gems = ['#2b4fa8', '#c85574', '#2b9c8f', '#e8a33c']
  const gemsLit = ['#5d82d8', '#e88ca8', '#54c4b2', '#ffcf7a']
  ctx.fillStyle = LEAD
  ctx.fillRect(0, 0, s, s)
  // 外圈金边花萼（24 瓣扇贝）
  ctx.fillStyle = '#cfa14a'
  ctx.beginPath()
  ctx.arc(cx, cy, 0.492 * s, 0, Math.PI * 2)
  ctx.fill()
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2
    ctx.fillStyle = k % 2 === 0 ? '#e6b856' : '#b98d3e'
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * 0.462 * s, cy + Math.sin(a) * 0.462 * s, 0.030 * s, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = LEAD
  ctx.beginPath()
  ctx.arc(cx, cy, 0.448 * s, 0, Math.PI * 2)
  ctx.fill()
  // 12 瓣宝石玻璃
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 - Math.PI / 2
    const gi = k % 4
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(a)
    const g = ctx.createLinearGradient(0.13 * s, 0, 0.44 * s, 0)
    g.addColorStop(0, gemsLit[gi])
    g.addColorStop(0.55, gems[gi])
    g.addColorStop(1, gems[gi])
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(0.135 * s, 0)
    ctx.quadraticCurveTo(0.24 * s, -0.085 * s, 0.365 * s, -0.062 * s)
    ctx.quadraticCurveTo(0.442 * s, -0.028 * s, 0.442 * s, 0)
    ctx.quadraticCurveTo(0.442 * s, 0.028 * s, 0.365 * s, 0.062 * s)
    ctx.quadraticCurveTo(0.24 * s, 0.085 * s, 0.135 * s, 0)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = LEAD
    ctx.lineWidth = 0.012 * s
    ctx.stroke()
    // 玻璃内部高光弧 + 细纹
    ctx.strokeStyle = 'rgba(255,246,227,0.22)'
    ctx.lineWidth = 0.006 * s
    ctx.beginPath()
    ctx.moveTo(0.17 * s, -0.018 * s)
    ctx.quadraticCurveTo(0.28 * s, -0.055 * s, 0.38 * s, -0.032 * s)
    ctx.stroke()
    for (let v = 0; v < 3; v++) {
      ctx.strokeStyle = `rgba(255,255,255,${0.04 + rand() * 0.05})`
      ctx.lineWidth = 0.003 * s
      ctx.beginPath()
      const yy = (rand() - 0.5) * 0.07 * s
      ctx.moveTo(0.16 * s, yy)
      ctx.quadraticCurveTo(0.29 * s, yy + (rand() - 0.5) * 0.03 * s, 0.42 * s, yy * 0.4)
      ctx.stroke()
    }
    // 瓣尖三叶饰
    ctx.fillStyle = gemsLit[(gi + 2) % 4]
    ctx.beginPath()
    ctx.arc(0.408 * s, 0, 0.016 * s, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = LEAD
    ctx.lineWidth = 0.006 * s
    ctx.stroke()
    ctx.restore()
  }
  // 铅条放射骨架
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 - Math.PI / 2 + Math.PI / 12
    ctx.strokeStyle = LEAD
    ctx.lineWidth = 0.010 * s
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * 0.115 * s, cy + Math.sin(a) * 0.115 * s)
    ctx.lineTo(cx + Math.cos(a) * 0.448 * s, cy + Math.sin(a) * 0.448 * s)
    ctx.stroke()
  }
  // 内环 12 小圆宝石
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 - Math.PI / 2 + Math.PI / 12
    const px = cx + Math.cos(a) * 0.185 * s, py = cy + Math.sin(a) * 0.185 * s
    const gi = (k + 1) % 4
    const g = ctx.createRadialGradient(px - 0.006 * s, py - 0.006 * s, 0, px, py, 0.026 * s)
    g.addColorStop(0, gemsLit[gi])
    g.addColorStop(1, gems[gi])
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(px, py, 0.026 * s, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = LEAD
    ctx.lineWidth = 0.007 * s
    ctx.stroke()
  }
  // 中心黄金太阳星徽
  const sun = ctx.createRadialGradient(cx, cy, 0, cx, cy, 0.115 * s)
  sun.addColorStop(0, '#fff6e3')
  sun.addColorStop(0.4, '#ffdf8a')
  sun.addColorStop(1, '#cfa14a')
  ctx.fillStyle = sun
  ctx.beginPath()
  for (let p = 0; p < 16; p++) {
    const a = (p / 16) * Math.PI * 2 - Math.PI / 2
    const r = (p % 2 === 0 ? 0.148 : 0.096) * s
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r
    if (p === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = LEAD
  ctx.lineWidth = 0.009 * s
  ctx.stroke()
  ctx.fillStyle = '#fff6e3'
  ctx.beginPath()
  ctx.arc(cx, cy, 0.030 * s, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#b98d3e'
  ctx.lineWidth = 0.005 * s
  ctx.stroke()
}

/** Canvas 高精纹理；Node 无 document 时降级 2×2 DataTexture（不报错）。 */
function paintedTexture(size: number, paint: (ctx: CanvasRenderingContext2D, s: number) => void, fallback: number): THREE.Texture {
  if (typeof document === 'undefined') {
    const c = new THREE.Color(fallback)
    const data = new Uint8Array(2 * 2 * 4)
    for (let i = 0; i < 4; i++) {
      data[i * 4] = Math.round(c.r * 255)
      data[i * 4 + 1] = Math.round(c.g * 255)
      data[i * 4 + 2] = Math.round(c.b * 255)
      data[i * 4 + 3] = 255
    }
    const tex = new THREE.DataTexture(data, 2, 2)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.magFilter = THREE.LinearFilter
    tex.minFilter = THREE.LinearFilter
    tex.needsUpdate = true
    return tex
  }
  return canvasTexture(size, size, (ctx, w) => paint(ctx, w))
}

// ── 工厂 ─────────────────────────────────────────────────────────────────

export function createCastleShaders(tier: 'desktop' | 'mobile'): CastleShaderSet {
  const desktop = tier === 'desktop'
  const texSize = desktop ? 512 : 256
  const theme0 = CASTLE_THEMES[0]

  const shared = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uPulse: { value: 0 },
    uResonance: { value: 0 },
    uPrimary: { value: new THREE.Color(theme0.primary) },
    uAccent: { value: new THREE.Color(theme0.accent) },
    uBeam: { value: new THREE.Color(theme0.beam) },
    uWater: { value: new THREE.Color(theme0.water) },
    uPortalDeep: { value: new THREE.Color(theme0.portalDeep) },
    uMldClearP: CAM_CLEAR.uMldClearP,
    uMldClearF: CAM_CLEAR.uMldClearF,
  }
  const defines = { CASTLE_OCT: desktop ? 4 : 3, CASTLE_LAYERS: desktop ? 4 : 3 }

  const floorTex = paintedTexture(texSize, paintFloor, 0xf4ead2)
  const roseTex = paintedTexture(texSize, paintRose, 0xe6b856)

  // 1. 中庭鎏金星盘大理石地坪
  const floorMat = new THREE.ShaderMaterial({
    defines,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: { ...shared, uMap: { value: floorTex } },
    vertexShader: COMMON_VERT,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      ${THEME_UNIFORMS_GLSL}
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying vec3 vRel;
      ${NOISE_GLSL}
      ${CAM_CLEAR_GLSL}
      void main() {
        if ( mldClearCut( vWorld ) ) discard;
        vec3 tex = texture2D( uMap, vUv ).rgb;
        vec3 V = normalize( cameraPosition - vWorld );
        float fres = pow( 1.0 - clamp( dot( normalize( vNormalW ), V ), 0.0, 1.0 ), 3.0 );
        // 石纹微光泽
        float grain = fbm( vWorld.xz * 2.6 );
        float sheen = pow( grain, 3.0 ) * 0.10 + fres * 0.07;
        vec3 c = tex * mix( 1.0, 0.46, uNight ) + uAccent * sheen * mix( 0.55, 1.0, uNight );
        // 中心向外扩散的互动鎏金涟漪（uPulse 1→0 时环外扩并淡出）
        float rr = length( vRel.xz );
        float ringR = ( 1.0 - uPulse ) * 7.2;
        float ring = exp( -pow( ( rr - ringR ) * 1.5, 2.0 ) )
                   + 0.5 * exp( -pow( ( rr - ringR * 0.62 ) * 2.0, 2.0 ) );
        c += uAccent * ring * uPulse * 0.9;
        // 共鸣时罗盘辐条微微流转
        vec2 p = vUv * 2.0 - 1.0;
        float spokes = 0.5 + 0.5 * sin( atan( p.y, p.x ) * 12.0 + uTime * 0.4 );
        c += uPrimary * spokes * uResonance * 0.06 * ( 1.0 - smoothstep( 0.1, 0.7, length( p ) ) );
        // 夜晚边缘星阵微发光（克制不过曝）
        float edge = smoothstep( 0.62, 0.94, max( abs( p.x ), abs( p.y ) ) );
        float stars = starCell( vUv * 44.0, uTime, 0.10 );
        c += mix( uAccent, vec3( 1.0, 0.96, 0.86 ), 0.4 ) * stars * edge * uNight * 0.45;
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })

  // 2. 哥特彩绘琉璃玫瑰花窗
  const roseWindowMat = new THREE.ShaderMaterial({
    defines,
    fog: false,
    side: THREE.DoubleSide,
    uniforms: { ...shared, uMap: { value: roseTex } },
    vertexShader: COMMON_VERT,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      ${THEME_UNIFORMS_GLSL}
      varying vec2 vUv;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${CAM_CLEAR_GLSL}
      void main() {
        if ( mldClearCut( vWorld ) ) discard;
        vec3 tex = texture2D( uMap, vUv ).rgb;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length( p );
        float lum = dot( tex, vec3( 0.299, 0.587, 0.114 ) );
        // 宝石玻璃随时间缓缓流转的温润光晕
        float flow = fbm( vUv * 5.0 + vec2( uTime * 0.05, -uTime * 0.035 ) );
        float shimmer = 0.82 + 0.36 * flow;
        // 白天透晨光，夜里如圣殿彩灯 backlight
        vec3 back = mix( vec3( 1.06, 0.98, 0.86 ), uBeam * 1.25 + vec3( 0.14 ), uNight );
        vec3 c = tex * back * shimmer;
        c += tex * pow( lum, 2.0 ) * ( 0.22 + 0.85 * uNight );
        // 中心圣光晕（uResonance 爆亮）
        float halo = exp( -r * 2.6 );
        c += uAccent * halo * ( 0.16 + 0.45 * uNight + 1.05 * uResonance );
        c *= 1.0 + uResonance * 0.8;
        // 主题轻染：宝石色向主题色微微靠拢，铅条保持深黑
        c = mix( c, c * ( uPrimary * 0.6 + vec3( 0.55 ) ), 0.22 * smoothstep( 0.12, 0.5, lum ) );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })

  // 3. 主门洞视差星穹深渊秘门（纯程序分层视差）
  const portalMat = new THREE.ShaderMaterial({
    defines,
    fog: false,
    side: THREE.DoubleSide,
    uniforms: { ...shared },
    vertexShader: COMMON_VERT,
    fragmentShader: /* glsl */ `
      ${THEME_UNIFORMS_GLSL}
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vViewT;
      ${NOISE_GLSL}
      ${CAM_CLEAR_GLSL}
      void main() {
        if ( mldClearCut( vWorld ) ) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length( p );
        // 哥特拱轮廓（下方矩形 + 上方半圆拱）
        float spring = 0.28;
        vec2 ap = vec2( p.x, max( p.y - spring, 0.0 ) / ( 1.0 - spring ) );
        float ad = length( ap );
        float mask = 1.0 - smoothstep( 0.94, 1.0, ad );
        float trim = smoothstep( 0.88, 0.94, ad ) * ( 1.0 - smoothstep( 0.97, 1.03, ad ) );
        // 深空银河星漩（缓缓旋转）
        float rot = uTime * 0.02;
        mat2 rm = mat2( cos( rot ), sin( rot ), -sin( rot ), cos( rot ) );
        float ang = atan( p.y, p.x ) + uTime * 0.06 + r * 2.6;
        float arms = 0.5 + 0.5 * sin( ang * 2.0 - r * 7.0 );
        vec3 col = uPortalDeep * 0.55;
        col += mix( uPortalDeep, uPrimary, 0.65 ) * arms * exp( -r * 1.3 ) * 0.55;
        col += uAccent * exp( -r * 2.2 ) * ( 0.32 + 0.5 * uResonance );
        col += mix( vec3( 1.0, 0.96, 0.86 ), uAccent, 0.5 )
             * starCell( rm * p * 22.0, uTime, 0.16 + 0.08 * uResonance ) * ( 0.4 + 0.6 * uNight );
        // 4 层视差：星云 + 哥特金拱纵深廊柱剪影（由深到浅叠加）
        vec2 vd = vViewT.xy / max( 0.25, abs( vViewT.z ) );
        for ( int i = CASTLE_LAYERS - 1; i >= 0; i-- ) {
          float fi = float( i );
          float d = 0.06 + fi * 0.14;
          vec2 q = p * ( 1.0 + fi * 0.30 ) + vd * d;
          float n = fbm( q * ( 2.0 + fi ) + vec2( fi * 9.7, uTime * ( 0.015 + fi * 0.008 ) ) );
          vec3 neb = mix( uPortalDeep, uPrimary, n * n * 0.7 ) + uAccent * pow( n, 4.0 ) * 0.35;
          // 尖拱廊柱：每层重复拱洞，柱体为暗剪影、洞口缘描金
          float cell = fract( q.x * ( 1.5 + fi * 0.5 ) + 0.5 ) - 0.5;
          float archTop = ( 0.15 - fi * 0.05 ) + ( 0.55 - fi * 0.06 ) * ( 1.0 - pow( abs( cell ) / 0.36, 1.6 ) );
          float opening = smoothstep( 0.0, 0.06, archTop - q.y ) * ( 1.0 - smoothstep( 0.30, 0.36, abs( cell ) ) );
          float colMask = 1.0 - opening;
          float rim = opening * ( 1.0 - opening ) * 4.0;
          vec3 layerCol = neb * mix( 1.0, 0.16, colMask )
                        + uPrimary * rim * ( 0.35 + 0.35 * uNight + 0.4 * uPulse );
          float alpha = clamp( colMask * ( 0.55 + 0.12 * fi ) + n * 0.10, 0.0, 1.0 );
          col = mix( col, layerCol, alpha );
        }
        // 许愿脉冲：门内星穹绽放
        col += uAccent * uPulse * exp( -r * 1.8 ) * 0.6;
        // 门框流金微芒
        float frameGlow = trim * ( 0.7 + 0.3 * sin( uTime * 1.3 + p.y * 4.0 ) );
        vec3 stone = uPortalDeep * 0.30;
        vec3 c = mix( stone, col, mask ) + uPrimary * frameGlow * ( 0.8 + 0.5 * uNight );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })

  // 4. 中央星辉水镜许愿泉
  const waterMat = new THREE.ShaderMaterial({
    defines,
    fog: false,
    uniforms: { ...shared },
    vertexShader: COMMON_VERT,
    fragmentShader: /* glsl */ `
      ${THEME_UNIFORMS_GLSL}
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying vec3 vRel;
      ${NOISE_GLSL}
      ${CAM_CLEAR_GLSL}
      float waveH( vec2 q, float t ) {
        float rr = length( q );
        float h = sin( rr * 24.0 - t * 2.1 ) * 0.45 + sin( rr * 43.0 - t * 3.4 ) * 0.20;
        h += sin( q.x * 17.0 + t * 1.3 ) * 0.18 + sin( ( q.x * 0.7 + q.y ) * 23.0 - t * 1.8 ) * 0.15;
        h += sin( q.y * 29.0 + t * 2.6 ) * 0.10;
        return h;
      }
      void main() {
        if ( mldClearCut( vWorld ) ) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length( p );
        float t = uTime;
        // 同心扩散波 + 交叉细涟漪 → 解析法线扰动
        float e = 0.03;
        float h0 = waveH( p, t );
        float hx = waveH( p + vec2( e, 0.0 ), t );
        float hy = waveH( p + vec2( 0.0, e ), t );
        vec3 n = normalize( vec3( ( h0 - hx ) / e * 0.035, 1.0, ( h0 - hy ) / e * 0.035 ) );
        vec3 N = normalize( mix( vNormalW, n, 0.85 ) );
        vec3 V = normalize( cameraPosition - vWorld );
        float fres = pow( 1.0 - clamp( dot( N, V ), 0.0, 1.0 ), 3.0 );
        // 菲涅尔天空 / 金辉反射
        vec3 skyDay = mix( uWater, vec3( 0.62, 0.78, 0.92 ), 0.55 );
        vec3 skyNight = uPortalDeep * 0.9 + uWater * 0.18;
        vec3 sky = mix( skyDay, skyNight, uNight );
        vec3 deep = mix( uWater * 0.55, uPortalDeep * 0.6, uNight );
        vec3 c = mix( deep, sky, 0.25 + 0.6 * fres );
        vec3 L = normalize( vec3( 0.4, 0.8, 0.35 ) );
        vec3 H = normalize( L + V );
        c += uAccent * pow( max( dot( N, H ), 0.0 ), 110.0 ) * mix( 0.38, 0.52, uNight );
        // 焦散星点网格（压制中心过曝，保深邃水波质感）
        vec2 cq = p * 9.0 + vec2( t * 0.12, -t * 0.09 );
        float caustic = starCell( cq, t * 0.8, 0.48 );
        c += mix( uAccent, vec3( 1.0, 0.95, 0.8 ), 0.35 ) * caustic * ( 0.18 + 0.28 * uNight );
        // 许愿脉冲：整池水镜绽放金色星澜（严格以水面圆心扩散）
        float rr = r * 1.35;
        float ringR = ( 1.0 - uPulse ) * 1.55;
        float ring = exp( -pow( ( rr - ringR ) * 6.0, 2.0 ) ) * uPulse;
        c += uAccent * ring * 0.85 + uAccent * uPulse * caustic * 1.1;
        // 波峰细金线 + 池缘
        c += uAccent * pow( clamp( h0 * 0.5 + 0.5, 0.0, 1.0 ), 8.0 ) * 0.12;
        float rim = smoothstep( 0.86, 0.98, r );
        c = mix( c, mix( uWater, uAccent, 0.3 ) * 0.8, rim * 0.5 );
        // 电影级 Reinhard 软压，彻底杜绝夜场与许愿脉冲时的泉心白斑过曝
        c = c / ( vec3( 1.0 ) + c * 0.48 );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })

  // 5. 丁达尔圣光束 + 暖金洗墙 + 皇家香槟丝带极光
  const godRayMat = new THREE.ShaderMaterial({
    defines,
    fog: false,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    uniforms: { ...shared },
    vertexShader: COMMON_VERT,
    fragmentShader: /* glsl */ `
      ${THEME_UNIFORMS_GLSL}
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vUv;
        // 边缘柔和羽化（共鸣时束体放宽，杜绝生硬亮条）
        float across = pow( 1.0 - abs( p.x * 2.0 - 1.0 ), mix( 2.3, 1.35, uResonance ) );
        float fall = pow( clamp( p.y, 0.0, 1.0 ), 1.35 ) * smoothstep( 1.0, 0.94, p.y );
        // 纵向空气尘埃流动
        float dust = 0.65 + 0.5 * fbm( vec2( p.x * 3.0, p.y * 2.0 - uTime * 0.10 ) );
        dust *= 0.88 + 0.12 * sin( p.x * 36.0 + uTime * 0.6 );
        // 视向菲涅尔防硬边穿帮
        vec3 V = normalize( cameraPosition - vWorld );
        float fade = smoothstep( 0.10, 0.52, abs( dot( normalize( vNormalW ), V ) ) );
        float g = mix( 0.19, 0.54, uNight ) * ( 1.0 + uResonance * 1.35 );
        vec3 col = mix( uBeam, uAccent, 0.3 + 0.3 * sin( uTime * 0.2 ) );
        // 极克制皇家香槟丝带极光（仅夜晚）
        float rib = sin( p.x * 6.0 + uTime * 0.35 + sin( p.y * 4.0 + uTime * 0.22 ) * 1.2 );
        float ribbon = pow( 0.5 + 0.5 * rib, 3.0 ) * uNight * 0.18;
        col += mix( uPrimary, uAccent, 0.5 + 0.5 * sin( p.y * 3.0 + uTime * 0.15 ) ) * ribbon;
        float a = clamp( across * fall * dust * fade * g, 0.0, 0.85 );
        gl_FragColor = vec4( col * a, a );
        #include <colorspace_fragment>
      }`,
  })

  // 6. 鎏金晶体（浑天仪 / 皇冠吊灯 / 全息微缩城堡）
  const crystalGoldMat = new THREE.ShaderMaterial({
    defines,
    fog: false,
    uniforms: { ...shared },
    vertexShader: COMMON_VERT,
    fragmentShader: /* glsl */ `
      ${THEME_UNIFORMS_GLSL}
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying vec3 vLocal;
      ${NOISE_GLSL}
      ${CAM_CLEAR_GLSL}
      void main() {
        if ( mldClearCut( vWorld ) ) discard;
        vec3 N = normalize( vNormalW );
        vec3 V = normalize( cameraPosition - vWorld );
        float ndv = clamp( dot( N, V ), 0.0, 1.0 );
        float fres = pow( 1.0 - ndv, 2.2 );
        // 抛光黄铜 ↔ 月白水晶双色渐变
        float band = 0.5 + 0.5 * sin( vLocal.y * 3.0 + vLocal.x * 1.5 + uTime * 0.35 );
        vec3 moon = mix( vec3( 0.93, 0.94, 1.0 ), uAccent, 0.25 );
        vec3 base = mix( uPrimary * 0.85, moon, band * 0.55 );
        vec3 L = normalize( vec3( 0.45, 0.85, 0.3 ) );
        float diff = 0.55 + 0.45 * clamp( dot( N, L ), 0.0, 1.0 );
        vec3 c = base * diff * mix( 1.0, 0.55, uNight );
        // 掠射角流金菲涅尔
        c += uAccent * fres * ( 0.55 + 0.75 * uNight );
        vec3 H = normalize( L + V );
        c += uAccent * pow( max( dot( N, H ), 0.0 ), 60.0 ) * 0.8;
        // uPulse 脉冲流光（沿高度行进的光带）
        float trav = fract( vLocal.y * 0.7 - uTime * 0.6 );
        float streak = pow( smoothstep( 0.0, 0.5, trav ) * smoothstep( 1.0, 0.5, trav ), 3.0 );
        c += uAccent * streak * uPulse * 1.4;
        // 夜晚晶体内辉
        float glow = 0.5 + 0.5 * sin( uTime * 0.8 + vLocal.y * 2.0 );
        c += mix( uPrimary, uAccent, 0.6 ) * glow * uNight * 0.22;
        c *= 1.0 + uResonance * 0.35;
        // 晶面细闪
        float sp = step( 0.985, hash21( floor( vLocal.xz * 14.0 ) + floor( vLocal.y * 14.0 ) ) );
        c += vec3( 1.0, 0.97, 0.85 ) * sp * ( 0.3 + 0.7 * uNight ) * ( 0.5 + 0.5 * sin( uTime * 3.0 + vLocal.y * 20.0 ) );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })

  const materials = [floorMat, roseWindowMat, portalMat, waterMat, godRayMat, crystalGoldMat]
  const textures: THREE.Texture[] = [floorTex, roseTex]
  const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

  return {
    floorMat,
    roseWindowMat,
    portalMat,
    waterMat,
    godRayMat,
    crystalGoldMat,
    update(t, night, theme, pulse, resonance) {
      shared.uTime.value = t
      shared.uNight.value = clamp01(night)
      shared.uPulse.value = clamp01(pulse)
      shared.uResonance.value = clamp01(resonance)
      shared.uPrimary.value.setHex(theme.primary)
      shared.uAccent.value.setHex(theme.accent)
      shared.uBeam.value.setHex(theme.beam)
      shared.uWater.value.setHex(theme.water)
      shared.uPortalDeep.value.setHex(theme.portalDeep)
    },
    dispose() {
      for (const m of materials) m.dispose()
      for (const t of textures) t.dispose()
    },
  }
}