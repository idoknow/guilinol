/**
 * MldToon（ARCHITECTURE C1）：「官方手绘导览图活过来」的共享卡通材质。
 *
 * 实现：MeshLambertMaterial（vertexColors）+ onBeforeCompile 注入，保留 three 的太阳阴影 / 雾 / 半球光 / 实例化 / 倒影层全链路：
 * - 反照率：顶点色 × 饱和度 × 亮度上限（sRGB 0.85，防全白）× 程序纹样（aPat，世界坐标出图，按像素足迹与距离淡出为均色）；
 * - 直射：dotNL × 阴影 → 3 阶 ramp（边缘软化、保留 30 % 原渐变）；阴影系数 = directLight.color / 太阳原色（园区只有一盏方向光）；
 * - 天光：HemisphereLight 辐照 × 天 / 地色偏 × 影色（#5B5F9A，按受光档淡出）× AO（檐底、墙脚 0.5 m、可选 aAO 顶点通道）；
 * - 菲涅尔墨线：掠射角向墨色混合（水平面除外）；夜灯槽：自发光 = 顶点色 × 共享 uMldNight（ToonSet.setNight 每次入夜进度变化写一次，
 *   night / +pat / +ao / +pat+ao 四个变体同时生效；make() 出的专用夜光材质仍用各自的 emissiveIntensity）；
 * - 暗部提亮（IDOK-644 V2，见 style/DARKLIFT-PLAN.md）：双档凉棚底免檐底压暗并提天光，移动档馆内太阳置遮挡并补天光。
 *   移动档太阳方向由 core/park.ts placeSun → style/sun.ts aimSun 摆（同桌面口径），着色器不再另算。
 *
 * 宿主 installAtmosphere() 接管了 Material.prototype.onBeforeCompile（共享雾 / 大气 uniform），这里先链式调用再注入。
 * 缺属性不依赖 defaultAttributeValues（WebGL 通用顶点属性值是全局状态，会被别的程序改写）：按几何实际属性取变体，
 * 同「槽 × 属性组合」一份共享实例 —— 旧几何无 aPat 走无纹样变体，零额外 DC。
 */
import * as THREE from 'three'
import type { Hex, MaterialSlot, MldTier, PatternId, ToonShading } from '../core/types.ts'
import { PATTERN_INDEX } from '../core/types.ts'
import {
  MLD_INDOOR_MOBILE,
  MLD_SHADE,
  MLD_SUN_FALLBACK,
  MLD_SUN_MIN_Y,
  MLD_TOON,
  MLD_TOON_RAMP,
  MLD_UNDER_LIFT,
  type MldZone,
} from './palette.ts'
import { CAM_CLEAR, CAM_CLEAR_GLSL, CAM_CLEAR_NPC_GLSL } from '../../kit.ts'

/** aPat 顶点属性取值（Kit.pat）：唯一定义在 core/types.ts，这里转出。 */
export { PATTERN_INDEX }

/** 档位：URL `?mldTier=mobile|desktop` 优先，否则纯触屏（无精确指针）判移动档。 */
export function detectTier(): MldTier {
  try {
    if (typeof location !== 'undefined') {
      const q = new URLSearchParams(location.search).get('mldTier')
      if (q === 'mobile' || q === 'desktop') return q
    }
  } catch {
    // 非浏览器环境：走默认
  }
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches
  return coarse ? 'mobile' : 'desktop'
}

/** 太阳方向（世界空间，单位向量）：同 park.ts placeSun 口径（移动档 style/sun.ts aimSun 直接用它摆光源）；out 复用，零分配。 */
export function mldSunDir(src: { x: number; y: number; z: number }, out: THREE.Vector3): THREE.Vector3 {
  out.set(src.x, src.y, src.z)
  if (!(out.lengthSq() > 1e-8)) out.set(MLD_SUN_FALLBACK[0], MLD_SUN_FALLBACK[1], MLD_SUN_FALLBACK[2])
  out.normalize()
  if (out.y < MLD_SUN_MIN_Y) {
    const h = Math.hypot(out.x, out.z) || 1
    const k = Math.sqrt(1 - MLD_SUN_MIN_Y * MLD_SUN_MIN_Y) / h
    out.set(out.x * k, MLD_SUN_MIN_Y, out.z * k)
  }
  return out
}

/** 点 (x, y, z) 是否在区内（1 / 0），与 GLSL mldInZone 同式。 */
export function inZone(z: MldZone, x: number, y: number, zz: number): number {
  const dx = x - z.c[0]
  const dz = zz - z.c[1]
  const qx = Math.abs(dx * z.u[0] + dz * z.u[1])
  const qy = Math.abs(dx * -z.u[1] + dz * z.u[0])
  return qx <= z.half[0] && qy <= z.half[1] && y >= z.y[0] && y <= z.y[1] ? 1 : 0
}

// ── GLSL 字面量工具（ground.ts 共用） ────────────────────────────────────

export type RGB3 = readonly [number, number, number]

export function glslFloat(v: number): string {
  return (Number.isFinite(v) ? v : 0).toFixed(5)
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

export function hexToSrgb(hex: Hex): [number, number, number] {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]
}

/** sRGB 十六进制 → 线性 RGB；lift > 0 时先在 sRGB 下向白提亮。 */
export function linearRgb(hex: Hex, lift = 0): [number, number, number] {
  const s = hexToSrgb(hex)
  return [srgbToLinear(s[0] + (1 - s[0]) * lift), srgbToLinear(s[1] + (1 - s[1]) * lift), srgbToLinear(s[2] + (1 - s[2]) * lift)]
}

function glslVec2(v: readonly [number, number]): string {
  return `vec2(${glslFloat(v[0])}, ${glslFloat(v[1])})`
}

export function glslVec3(c: RGB3): string {
  return `vec3(${glslFloat(c[0])}, ${glslFloat(c[1])}, ${glslFloat(c[2])})`
}

export function glslColor(hex: Hex): string {
  return glslVec3(linearRgb(hex))
}

function zoneDefines(prefix: string, zone: MldZone): string[] {
  return [
    `#define ${prefix}_C ${glslVec2(zone.c)}`,
    `#define ${prefix}_U ${glslVec2(zone.u)}`,
    `#define ${prefix}_H ${glslVec2(zone.half)}`,
    `#define ${prefix}_Y ${glslVec2(zone.y)}`,
  ]
}

/** 色偏乘子：sRGB 下由白向 hex 混 amount，转线性后按亮度归一（只偏色相、不改明度）。 */
export function tintMultiplier(hex: Hex, amount: number): [number, number, number] {
  const s = hexToSrgb(hex)
  const l = s.map(c => srgbToLinear(1 - amount * (1 - c)))
  const lum = Math.max(1e-4, 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2])
  return [l[0] / lum, l[1] / lum, l[2] / lum]
}

/** 线性色比值（色块乘子用）。 */
export function ratioRgb(hex: Hex, base: Hex): [number, number, number] {
  const a = linearRgb(hex)
  const b = linearRgb(base)
  return [a[0] / Math.max(1e-4, b[0]), a[1] / Math.max(1e-4, b[1]), a[2] / Math.max(1e-4, b[2])]
}

/** 哈希 / 值噪声（无 sin，移动端 highp 下大坐标稳定）。 */
export const MLD_GLSL_NOISE = /* glsl */ `
float mldH1( float p ) { p = fract( p * 0.1031 ); p *= p + 33.33; p *= p + p; return fract( p ); }
float mldH2( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * 0.1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
vec2 mldH22( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.xx + p3.yz ) * p3.zy ); }
float mldNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = mldH2( i );
  float b = mldH2( i + vec2( 1.0, 0.0 ) );
  float c = mldH2( i + vec2( 0.0, 1.0 ) );
  float d = mldH2( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}
`

// ── 着色器片段 ──────────────────────────────────────────────────────────

const VERT_PARS = /* glsl */ `
varying vec3 vMldW;
#ifdef MLD_PAT
attribute float aPat;
varying float vMldPat;
#endif
#ifdef MLD_AO_ATTR
attribute float aAO;
varying float vMldAO;
#endif
`

const VERT_MAIN = /* glsl */ `
{
  vec4 mldWp = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
  mldWp = instanceMatrix * mldWp;
  #endif
  vMldW = ( modelMatrix * mldWp ).xyz;
  #ifdef MLD_PAT
  vMldPat = aPat;
  #endif
  #ifdef MLD_AO_ATTR
  vMldAO = aAO;
  #endif
}
`

const FRAG_PATTERNS = /* glsl */ `
#if defined( MLD_PAT ) || defined( MLD_PAT_FIXED )
// 世界平面 uv：水平面取 xz；立面 / 坡面 u = 水平切向，v = 沿坡长度。
vec2 mldPlaneUv( vec3 p, vec3 n ) {
  float ay = abs( n.y );
  if ( ay > 0.985 ) return p.xz;
  vec2 h = normalize( n.xz );
  float u = dot( p.xz, vec2( - h.y, h.x ) );
  float v = ay < 0.7 ? p.y / sqrt( max( 1.0 - n.y * n.y, 1e-4 ) ) : - dot( p.xz, h ) / ay;
  return vec2( u, v );
}
// 错缝砌块：.x 灰缝（1 = 缝），.y 块哈希；shift < 0 = 逐行随机错缝。
vec2 mldBond( vec2 uv, vec2 size, float shift, vec2 mortar, vec2 fw ) {
  vec2 c = uv / size;
  float row = floor( c.y );
  c.x += shift < 0.0 ? mldH1( row * 1.37 + 0.71 ) : shift * row;
  vec2 f = abs( fract( c ) - 0.5 );
  vec2 a = max( fw / size, vec2( 1e-4 ) );
  vec2 j = smoothstep( vec2( 0.5 ) - mortar - a, vec2( 0.5 ) - mortar + a, f );
  return vec2( max( j.x, j.y ), mldH2( vec2( floor( c.x ), row ) ) );
}
// 返回反照率乘子（均值 ≈ 1）；像素足迹 > 单元 1/2 或距离 > MLD_FADE 时淡出为 1（= 均色）。
float mldPattern( int id, vec2 uv, vec2 fw, float dist ) {
  if ( id <= 0 ) return 1.0;
  float cell = 0.3;
  float m = 1.0;
  if ( id == 1 ) {
    // 瓦垄：0.32 m 一垄（筒瓦凸 / 板瓦凹），0.45 m 一道搭接阴影
    cell = 0.32;
    float x = fract( uv.x / 0.32 );
    float ridge = 0.5 + 0.5 * cos( ( x - 0.5 ) * 6.2831853 );
    float lap = 1.0 - smoothstep( 0.0, 0.2, fract( uv.y / 0.45 ) );
    m = 0.86 + 0.26 * ridge - 0.12 * lap;
  } else if ( id == 2 ) {
    // 砖缝：0.5 × 0.22 m 错缝
    cell = 0.22;
    vec2 b = mldBond( uv, vec2( 0.5, 0.22 ), 0.5, vec2( 0.035, 0.07 ), fw );
    m = mix( 1.03 + 0.12 * ( b.y - 0.5 ), 0.76, b.x );
  } else if ( id == 3 ) {
    // 木纹：0.2 m 宽板、2.4 m 一接头 + 顺纹细噪声
    cell = 0.2;
    vec2 b = mldBond( uv, vec2( 2.4, 0.2 ), -1.0, vec2( 0.004, 0.05 ), fw );
    float grain = mldNoise( vec2( uv.x * 1.3, uv.y * 24.0 + b.y * 17.0 ) );
    m = mix( 0.98 + 0.12 * ( b.y - 0.5 ) + 0.12 * ( grain - 0.5 ), 0.72, b.x );
  } else if ( id == 4 ) {
    // 茅草：竖向草茎 + 0.5 m 一层搭叠
    cell = 0.12;
    float s1 = mldNoise( vec2( uv.x * 9.0, uv.y * 0.8 ) );
    float s2 = mldNoise( vec2( uv.x * 23.0 + 5.0, uv.y * 1.9 ) );
    float lap = smoothstep( 0.0, 0.35, fract( uv.y / 0.5 ) );
    m = 0.8 + 0.16 * s1 + 0.1 * s2 + 0.1 * lap;
  } else if ( id == 5 ) {
    // 鱼鳞瓦：0.4 × 0.3 m 一片，隔行错半
    cell = 0.3;
    vec2 c = uv / vec2( 0.4, 0.3 );
    c.x += 0.5 * floor( c.y );
    vec2 f = fract( c );
    float d = length( ( f - vec2( 0.5, 1.0 ) ) * vec2( 1.3333, 1.0 ) );
    float aa = max( length( fw / vec2( 0.4, 0.3 ) ), 1e-4 );
    float arc = 1.0 - smoothstep( 0.05, 0.05 + aa, abs( d - 0.72 ) );
    float body = d < 0.72 ? 0.9 + 0.18 * ( d / 0.72 ) : 0.92;
    m = body * ( 1.0 - 0.3 * arc );
  } else if ( id == 6 ) {
    // 条石：1.1 × 0.45 m，逐行随机错缝，块间色差
    cell = 0.45;
    vec2 b = mldBond( uv, vec2( 1.1, 0.45 ), -1.0, vec2( 0.012, 0.03 ), fw );
    m = mix( 0.99 + 0.16 * ( b.y - 0.5 ), 0.72, b.x ) + 0.06 * ( mldNoise( uv * 2.7 ) - 0.5 );
  }
  float w = max( fw.x, fw.y );
  float fade = ( 1.0 - smoothstep( 0.2 * cell, 0.5 * cell, w ) ) * ( 1.0 - smoothstep( MLD_FADE * 0.55, MLD_FADE, dist ) );
  return mix( 1.0, m, fade );
}
#endif
`

const FRAG_FOOT = /* glsl */ `
#ifdef MLD_AO_FOOT
uniform sampler2D uMldHeight;
uniform vec4 uMldHeightXf;
uniform vec2 uMldHeightRange;
// 墙脚压暗：离地 0.5 m 内 MLD_BASE_DARK，2.5 m 内再轻收；朝上的面（台面 / 甲板）不压。
float mldFootAO( vec3 w, vec3 n ) {
  vec2 uv = ( w.xz - uMldHeightXf.xy ) * uMldHeightXf.zw;
  float inside = step( 0.0, uv.x ) * step( uv.x, 1.0 ) * step( 0.0, uv.y ) * step( uv.y, 1.0 ) * step( 1e-6, uMldHeightRange.y );
  float g = uMldHeightRange.x + textureLod( uMldHeight, clamp( uv, 0.0, 1.0 ), 0.0 ).r * uMldHeightRange.y;
  float h = w.y - g;
  float side = 1.0 - smoothstep( 0.55, 0.85, n.y );
  float dark = MLD_BASE_DARK * ( 1.0 - smoothstep( 0.05, 0.55, h ) ) + 0.04 * ( 1.0 - smoothstep( 0.5, 2.5, h ) );
  return 1.0 - dark * side * inside;
}
#endif
`

const FRAG_PARS = /* glsl */ `
varying vec3 vMldW;
#ifdef MLD_PAT
varying float vMldPat;
#endif
#ifdef MLD_AO_ATTR
varying float vMldAO;
#endif
#ifdef MLD_NIGHT_SHARED
uniform float uMldNight;
#endif
uniform vec4 uMldMoodWash;
uniform vec4 uMldFilm;
// M1 半 PBR 工艺（x = 高光/软过渡, y = 微法线凹凸, z = 夜窗格, w = 路灯暖光池；默认全 0 = 基线零变化）
uniform vec4 uMldCraft;
float mldCraftSoft = 0.0;
float mldSunVis = 1.0;
// 立面世界 uv（u = 水平切向, v = 世界 y）：夜窗格用，不依赖纹样变体。
vec2 mldCraftUv( vec3 p, vec3 n ) {
  vec2 h = n.xz;
  float hl = length( h );
  h = hl > 1e-4 ? h / hl : vec2( 1.0, 0.0 );
  return vec2( dot( p.xz, vec2( - h.y, h.x ) ), p.y );
}
#define MLD_LUMA vec3( 0.2126, 0.7152, 0.0722 )
${MLD_GLSL_NOISE}
${FRAG_PATTERNS}
${FRAG_FOOT}
float mldInZone( vec3 w, vec2 c, vec2 u, vec2 h, vec2 y ) {
  vec2 d = w.xz - c;
  vec2 q = abs( vec2( dot( d, u ), dot( d, vec2( - u.y, u.x ) ) ) );
  return step( q.x, h.x ) * step( q.y, h.y ) * step( y.x, w.y ) * step( w.y, y.y );
}
`

/** 3 阶 ramp 直射（替换 RE_Direct_Lambert），并记下受光档 mldLit 供影色混合。 */
const FRAG_RAMP = /* glsl */ `
float mldLit = 1.0;
float mldRamp( float l ) {
  float s = MLD_BAND_SOFT;
#if MLD_BANDS == 3
  float b = mix( MLD_R_SHADOW, MLD_R_MID, smoothstep( MLD_R_T1 - s, MLD_R_T1 + s, l ) );
  b = mix( b, MLD_R_LIT, smoothstep( MLD_R_T2 - s, MLD_R_T2 + s, l ) );
#else
  float b = mix( MLD_R_SHADOW, MLD_R_LIT, smoothstep( MLD_R_T12 - s, MLD_R_T12 + s, l ) );
#endif
  return mix( b, l, MLD_R_KEEP );
}
void RE_Direct_MldToon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
#if NUM_DIR_LIGHTS > 0
  vec3 sunColor = directionalLights[ 0 ].color;
  bool mldSun = dot( directLight.direction, directionalLights[ 0 ].direction ) > 0.99999;
#else
  vec3 sunColor = directLight.color;
  bool mldSun = false;
#endif
  // 非太阳光（点光 / 第二盏平行光）：原样 Lambert，不进 ramp、不改 mldLit。
  if ( ! mldSun ) {
    reflectedLight.directDiffuse += dotNL * directLight.color * BRDF_Lambert( material.diffuseColor );
    return;
  }
  float peak = max( max( sunColor.r, sunColor.g ), max( sunColor.b, 1e-5 ) );
  float sh = clamp( max( max( directLight.color.r, directLight.color.g ), directLight.color.b ) / peak, 0.0, 1.0 );
#ifdef MLD_INDOOR
  sh *= 1.0 - mldInZone( vMldW, MLD_IN_C, MLD_IN_U, MLD_IN_H, MLD_IN_Y );
#endif
  float band = mldRamp( dotNL * sh );
  // M1：漆面 / 设备（pid 0）向连续光照软混合，软化 3 阶硬断层（uMldCraft.x = 0 时逐位不变）。
  band = mix( band, dotNL * sh * MLD_R_LIT, 0.5 * mldCraftSoft * uMldCraft.x );
  mldLit = clamp( band / MLD_R_LIT, 0.0, 1.0 );
  mldSunVis = sh;
  reflectedLight.directDiffuse += band * sunColor * BRDF_Lambert( material.diffuseColor );
}
#undef RE_Direct
#define RE_Direct RE_Direct_MldToon
`

function albedoStage(hook: string | undefined): string {
  return /* glsl */ `
vec3 mldN = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
${hook ? `{\n${hook}\n}` : ''}
{
  vec3 mldA = max( diffuseColor.rgb, vec3( 0.0 ) );
  float mldL = dot( mldA, MLD_LUMA );
  mldA = max( mix( vec3( mldL ), mldA, MLD_SAT ), vec3( 0.0 ) );
  mldL = dot( mldA, MLD_LUMA );
  diffuseColor.rgb = mldA * min( 1.0, MLD_ALBEDO_MAX / max( mldL, 1e-4 ) );
}
#if defined( MLD_PAT ) || defined( MLD_PAT_FIXED )
vec2 mldUv = mldPlaneUv( vMldW, mldN );
vec2 mldFw = fwidth( mldUv );
#ifdef MLD_PAT_FIXED
int mldPid = MLD_PAT_FIXED;
#else
int mldPid = int( vMldPat + 0.5 );
#endif
float mldDist = length( vMldW - cameraPosition );
float mldPatV = mldPattern( mldPid, mldUv, mldFw, mldDist );
#else
vec2 mldUv = vec2( 0.0 );
vec2 mldFw = vec2( 1.0 );
int mldPid = 0;
float mldDist = length( vMldW - cameraPosition );
float mldPatV = 1.0;
#endif
diffuseColor.rgb *= mldPatV;
#ifndef MLD_NO_WASH
if ( uMldCraft.x > 0.001 ) {
  mldCraftSoft = mldPid == 0 ? 1.0 : 0.0;
  float mldCraNear = ( 1.0 - smoothstep( MLD_FADE * 0.55, MLD_FADE, mldDist ) ) * uMldCraft.x;
  // 砖石 / 条石 / 木头：细颗粒肌理 + 缝隙微对比（近处才显，远处随像素足迹淡出）
  if ( mldPid == 2 || mldPid == 3 || mldPid == 6 ) {
    float mldGrain = mldNoise( mldUv * 38.0 ) - 0.5;
    diffuseColor.rgb *= 1.0 + mldGrain * 0.14 * mldCraNear * ( 1.0 - smoothstep( 0.06, 0.22, max( mldFw.x, mldFw.y ) ) );
  }
  // 程序微法线：纹样明暗当高度场，屏幕空间偏导求坡向扰动法线（瓦垄 / 砖缝 / 木纹立刻有 3D 凹凸转折）
  if ( uMldCraft.y > 0.001 && mldPid > 0 ) {
    float mldHx = dFdx( mldPatV );
    float mldHy = dFdy( mldPatV );
    vec3 mldSx = dFdx( - vViewPosition );
    vec3 mldSy = dFdy( - vViewPosition );
    vec3 mldR1 = cross( mldSy, normal );
    vec3 mldR2 = cross( normal, mldSx );
    float mldDet = dot( mldSx, mldR1 );
    vec3 mldSlope = sign( mldDet ) * ( mldHx * mldR1 + mldHy * mldR2 ) / max( abs( mldDet ), 1e-10 );
    float mldSl = length( mldSlope );
    mldSlope *= min( mldSl, 2.4 ) / max( mldSl, 1e-6 );
    normal = normalize( normal - mldSlope * ( 0.16 * uMldCraft.y * mldCraNear ) );
  }
}
#endif
#if defined( MLD_NIGHT_SHARED )
totalEmissiveRadiance = vec3( uMldNight ) * diffuseColor.rgb;
#elif defined( MLD_NIGHT )
totalEmissiveRadiance *= diffuseColor.rgb;
#endif
`
}

const FRAG_TINT = /* glsl */ `
{
  vec3 mldHemi = mix( MLD_HEMI_G, MLD_HEMI_S, 0.5 + 0.5 * mldN.y );
  vec3 mldShade = mix( MLD_SHADE_T, vec3( 1.0 ), mldLit );
  float mldAo = 1.0;
  float mldLift = 1.0;
  #ifdef MLD_AO_ATTR
  mldAo *= mix( 1.0, vMldAO, MLD_AO_K );
  #endif
  #ifdef MLD_SOFFIT
  float mldDown = smoothstep( 0.25, 0.9, - mldN.y );
  float mldUnder = mldDown * mldInZone( vMldW, MLD_UNDER_C, MLD_UNDER_U, MLD_UNDER_H, MLD_UNDER_Y );
  mldAo *= 1.0 - MLD_SOFFIT_K * mldDown * ( 1.0 - mldUnder );
  mldLift *= mix( 1.0, MLD_UNDER_K, mldUnder );
  #endif
  #ifdef MLD_INDOOR
  mldLift *= mix( 1.0, MLD_IN_K, mldInZone( vMldW, MLD_IN_C, MLD_IN_U, MLD_IN_H, MLD_IN_Y ) );
  #endif
  #ifdef MLD_AO_FOOT
  float mldFoot = mldFootAO( vMldW, mldN );
  #else
  float mldFoot = 1.0;
  #endif
  reflectedLight.indirectDiffuse *= mldHemi * mldShade * ( mldAo * mldFoot ) * mldLift;
  reflectedLight.directDiffuse *= mix( 1.0, mldAo, 0.5 ) * mldFoot;
}
`

const FRAG_INK = /* glsl */ `
#ifdef MLD_INK
{
  float mldNdv = clamp( dot( normal, geometryViewDir ), 0.0, 1.0 );
  float mldRim = ( 1.0 - smoothstep( 0.0, 0.34, mldNdv ) ) * ( 1.0 - smoothstep( 0.6, 0.92, abs( mldN.y ) ) );
  outgoingLight = mix( outgoingLight, MLD_INK_COLOR, mldRim * MLD_INK );
  #ifndef MLD_NO_WASH
  // 建筑夜景洗墙暖光 + 飞檐暖金轮廓边（uMldMoodWash.w > 0 才生效，基线零变化）；
  // 高亮度保护：浅色墙面 / 招牌底色不再被洗白（人物材质走 MLD_NO_WASH 完全免疫）。
  if ( uMldMoodWash.w > 0.001 ) {
    float mldWashGuard = 1.0 - smoothstep( 0.55, 0.85, dot( diffuseColor.rgb, MLD_LUMA ) );
    float mldWall = 1.0 - smoothstep( 0.36, 0.78, abs( mldN.y ) );
    float mldH = max( 0.0, vMldW.y - 151.5 );
    float mldUplight = ( exp( - mldH * 0.068 ) + 0.30 * smoothstep( 2.8, 13.5, mldH ) * exp( - mldH * 0.045 ) ) * mldWall;
    float mldRimGlow = pow( 1.0 - mldNdv, 2.3 ) * ( 0.38 + 0.62 * mldWall );
    outgoingLight += diffuseColor.rgb * uMldMoodWash.rgb * ( mldUplight * 1.05 + mldRimGlow * 0.56 ) * uMldMoodWash.w * mldWashGuard;
  }
  #endif
}
#endif
#ifndef MLD_NO_WASH
// M1 材质物理分级高光 + 天光菲涅尔：琉璃瓦 / 鱼鳞瓦（1, 5）Blinn-Phong 太阳镜面 + 天空光泽；
// 漆面 / 设备（0）柔和缎面菲涅尔；砖石 / 条石 / 木头（2, 3, 6）压低高光只留颗粒肌理。
if ( uMldCraft.x > 0.001 ) {
  float mldNdvC = clamp( dot( normal, geometryViewDir ), 0.0, 1.0 );
  float mldFresC = pow( 1.0 - mldNdvC, 3.0 );
  float mldGlaze = ( mldPid == 1 || mldPid == 5 ) ? 1.0 : 0.0;
  float mldRoughM = ( mldPid == 2 || mldPid == 3 || mldPid == 6 ) ? 1.0 : 0.0;
  float mldSpecP = mix( mix( 16.0, 80.0, mldGlaze ), 9.0, mldRoughM );
  float mldSpecK = mix( mix( 0.06, 0.40, mldGlaze ), 0.03, mldRoughM );
  float mldSheenK = mix( mix( 0.10, 0.26, mldGlaze ), 0.045, mldRoughM );
  #if NUM_DIR_LIGHTS > 0
  vec3 mldHv = normalize( directionalLights[ 0 ].direction + geometryViewDir );
  vec3 mldSpecC = directionalLights[ 0 ].color * ( pow( max( dot( normal, mldHv ), 0.0 ), mldSpecP ) * mldSpecK * mldSunVis );
  #else
  vec3 mldSpecC = vec3( 0.0 );
  #endif
  #if NUM_HEMI_LIGHTS > 0
  vec3 mldSkyC = hemisphereLights[ 0 ].skyColor;
  #else
  vec3 mldSkyC = vec3( 0.45, 0.58, 0.72 );
  #endif
  outgoingLight += ( mldSpecC + mldSkyC * ( mldFresC * mldSheenK ) * ( 0.45 + 0.55 * mldSunVis ) ) * uMldCraft.x;
}
// M1 夜间建筑透光小窗格：垂直外立面错落暖黄窗（部分亮部分暗 + 十字窗棂），过亮白墙与人物不加。
if ( uMldCraft.z > 0.01 ) {
  float mldWallC = 1.0 - smoothstep( 0.36, 0.78, abs( mldN.y ) );
  float mldWinK = mldWallC * ( 1.0 - smoothstep( 0.42, 0.72, dot( diffuseColor.rgb, MLD_LUMA ) ) ) * uMldCraft.z;
  if ( mldWinK > 0.003 ) {
    vec2 mldWuv = mldCraftUv( vMldW, mldN );
    float mldHb = mldWuv.y - 151.5;
    float mldHGate = smoothstep( 0.9, 1.8, mldHb ) * ( 1.0 - smoothstep( 12.0, 16.0, mldHb ) );
    vec2 mldWg = vec2( mldWuv.x / 1.7, mldHb / 2.9 );
    float mldWnear = 1.0 - smoothstep( 0.22, 0.5, fwidth( mldWg.x ) );
    vec2 mldWc = floor( mldWg );
    vec2 mldWf = fract( mldWg );
    float mldOn = step( 0.55, mldH2( mldWc + 17.3 ) );
    vec2 mldWm = smoothstep( vec2( 0.24, 0.26 ), vec2( 0.30, 0.32 ), mldWf ) * ( vec2( 1.0 ) - smoothstep( vec2( 0.70, 0.72 ), vec2( 0.76, 0.78 ), mldWf ) );
    vec2 mldBar = abs( mldWf - 0.5 );
    float mldPane = 1.0 - 0.8 * ( 1.0 - smoothstep( 0.015, 0.035, min( mldBar.x, mldBar.y ) ) );
    float mldWarmV = 0.55 + 0.45 * mldH2( mldWc + 3.1 );
    float mldWinM = mldWm.x * mldWm.y * mldPane * mldOn * mldWarmV * mldHGate * mldWnear;
    outgoingLight += vec3( 1.0, 0.62, 0.27 ) * ( mldWinM * mldWinK * 0.85 );
  }
}
// M1 夜间路灯暖光池：水平路面 / 广场大半径柔琥珀光晕（克制不泛白，告别地面白漆感）。
if ( uMldCraft.w > 0.01 ) {
  float mldFlatC = smoothstep( 0.68, 0.9, mldN.y );
  if ( mldFlatC > 0.003 ) {
    vec2 mldLp = vMldW.xz / 13.0;
    vec2 mldLc = floor( mldLp );
    vec2 mldLj = ( mldH22( mldLc + 5.7 ) - 0.5 ) * 0.56;
    vec2 mldLd = ( fract( mldLp ) - 0.5 - mldLj ) * 13.0;
    float mldPool = exp( - dot( mldLd, mldLd ) * 0.042 );
    float mldPoolGuard = 1.0 - smoothstep( 0.45, 0.85, dot( diffuseColor.rgb, MLD_LUMA ) ) * 0.58;
    outgoingLight += vec3( 1.0, 0.62, 0.22 ) * ( mldPool * mldFlatC * uMldCraft.w * 0.26 * mldPoolGuard ) * diffuseColor.rgb;
  }
}
#endif
if ( uMldFilm.w > 0.001 ) {
  // 2005 富士复古胶片分色：暖琥珀高光、清透胶片青暗部、克制抬黑位拉开老照片年代反差
  float mldFL = dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 mldWarmHi = vec3( 1.0 + uMldFilm.x, 1.0 + uMldFilm.x * 0.42, 1.0 - uMldFilm.x * 0.58 );
  vec3 mldCoolLo = vec3( 1.0 - uMldFilm.y * 0.48, 1.0 + uMldFilm.y * 0.22, 1.0 + uMldFilm.y * 0.62 );
  vec3 mldGraded = outgoingLight * mix( mldCoolLo, mldWarmHi, smoothstep( 0.14, 0.68, mldFL ) ) + vec3( uMldFilm.z );
  outgoingLight = mix( outgoingLight, mldGraded, uMldFilm.w );
}
`

// ── 材质工厂 ────────────────────────────────────────────────────────────

export interface ToonOptions {
  /** 程序缓存键（同键 = 同着色器 = 同一共享实例）。 */
  readonly key: string
  readonly side?: THREE.Side
  /** 读顶点属性 aPat（几何须带该属性）。 */
  readonly pattern?: boolean
  /** 全部片元固定纹样（驳岸条石 / 铺装贴片砖缝）。 */
  readonly fixedPattern?: PatternId
  /** 读顶点属性 aAO（几何须带该属性；1 = 不压暗）。 */
  readonly aoAttr?: boolean
  readonly ink?: boolean
  /** 墙脚 0.5 m 压暗（需 ToonSet.setHeightField）。 */
  readonly footAO?: boolean
  /** 法线朝下的面（檐底 / 桥底）压暗。 */
  readonly soffit?: boolean
  /** 自发光 = 顶点色 × emissiveIntensity。 */
  readonly night?: boolean
  /** 与 night 同用：强度改读共享 uMldNight（随 ToonSet.setNight 日夜插值），emissiveIntensity 读写都指向它。 */
  readonly sharedNight?: boolean
  readonly polygonOffset?: readonly [number, number]
  /** 片元全局段（uniform / 函数），可用 mldH* / mldNoise。 */
  readonly fragmentPars?: string
  /** main 内、调色之前改写 diffuseColor.rgb 的代码块（可用 vMldW / mldN）。 */
  readonly albedo?: string
  readonly uniforms?: Readonly<Record<string, THREE.IUniform>>
  /** 近镜头让镜：贴镜头（≤ 1.2 m）/ 落在相机→玩家视锥里（只挖和玩家屏幕轮廓重叠的部分）的片元抖动丢弃（kit.mldClearCut）。 */
  readonly clear?: boolean
  /** 让镜变体（IDOK-644 阶段 1）：'npc' = 去相机→玩家视锥、近裁让镜收窄 0.55 m（kit.CAM_CLEAR_NPC_GLSL）；缺省 'default'。 */
  readonly clearMode?: 'default' | 'npc'
  /** M1：免疫建筑洗墙 / 夜窗格 / 路灯光池与半 PBR 工艺（人物 NPC / 角色材质用，注入 #define MLD_NO_WASH）。 */
  readonly noMoodWash?: boolean
}

export interface ToonUniforms {
  readonly uMldHeight: THREE.IUniform<THREE.Texture | null>
  readonly uMldHeightXf: THREE.IUniform<THREE.Vector4>
  readonly uMldHeightRange: THREE.IUniform<THREE.Vector2>
  /** night 槽共享自发光强度（白天 0 → 全夜 NIGHT_SLOT_GLOW.night）。 */
  readonly uMldNight: THREE.IUniform<number>
  readonly uMldMoodWash: THREE.IUniform<THREE.Vector4>
  readonly uMldFilm: THREE.IUniform<THREE.Vector4>
  /** M1 半 PBR 工艺（x = 高光/软过渡, y = 微法线凹凸, z = 夜窗格, w = 路灯光池；默认全 0 = 基线零变化）。 */
  readonly uMldCraft: THREE.IUniform<THREE.Vector4>
}

/** night 槽入夜自发光：白天 0、全夜 0.9 × 顶点色（core/park.ts syncNight → ToonSet.setNight 驱动；移动档夜灯 kits/night-lamp.ts 同式同 uniform）。 */
export const NIGHT_SLOT_GLOW = { day: 0, night: 0.9 } as const

function defineBlock(sh: ToonShading, o: ToonOptions): string {
  const R = MLD_TOON_RAMP
  const L = [
    '#define MLD_TOON 1',
    `#define MLD_BANDS ${sh.bands}`,
    `#define MLD_BAND_SOFT ${glslFloat(sh.bandSoft)}`,
    `#define MLD_R_T1 ${glslFloat(R.t1)}`,
    `#define MLD_R_T2 ${glslFloat(R.t2)}`,
    `#define MLD_R_T12 ${glslFloat((R.t1 + R.t2) / 2)}`,
    `#define MLD_R_SHADOW ${glslFloat(R.shadow)}`,
    `#define MLD_R_MID ${glslFloat(R.mid)}`,
    `#define MLD_R_LIT ${glslFloat(R.lit)}`,
    `#define MLD_R_KEEP ${glslFloat(R.keep)}`,
    `#define MLD_SAT ${glslFloat(sh.saturation)}`,
    `#define MLD_ALBEDO_MAX ${glslFloat(srgbToLinear(MLD_SHADE.albedoMax))}`,
    `#define MLD_SHADE_T ${glslVec3(tintMultiplier(sh.shadowTint, MLD_SHADE.shadowTintMix))}`,
    `#define MLD_HEMI_S ${glslVec3(tintMultiplier(sh.hemiSky, MLD_SHADE.hemiTintMix))}`,
    `#define MLD_HEMI_G ${glslVec3(tintMultiplier(sh.hemiGround, MLD_SHADE.hemiTintMix))}`,
    `#define MLD_AO_K ${glslFloat(sh.aoStrength)}`,
    `#define MLD_BASE_DARK ${glslFloat(sh.baseDarken)}`,
    `#define MLD_SOFFIT_K ${glslFloat(MLD_SHADE.soffitDarken)}`,
    `#define MLD_FADE ${glslFloat(sh.patternFadeM)}`,
    `#define MLD_INK_COLOR ${glslColor(sh.inkColor)}`,
  ]
  if (o.ink && sh.rimInk > 0) L.push(`#define MLD_INK ${glslFloat(sh.rimInk)}`)
  if (o.pattern) L.push('#define MLD_PAT')
  if (o.fixedPattern && o.fixedPattern !== 'none') L.push(`#define MLD_PAT_FIXED ${PATTERN_INDEX[o.fixedPattern]}`)
  if (o.aoAttr) L.push('#define MLD_AO_ATTR')
  if (o.footAO) L.push('#define MLD_AO_FOOT')
  if (o.soffit) {
    L.push('#define MLD_SOFFIT', ...zoneDefines('MLD_UNDER', MLD_UNDER_LIFT.zone), `#define MLD_UNDER_K ${glslFloat(MLD_UNDER_LIFT.k)}`)
  }
  if (o.night) L.push('#define MLD_NIGHT')
  if (o.night && o.sharedNight) L.push('#define MLD_NIGHT_SHARED')
  if (o.noMoodWash) L.push('#define MLD_NO_WASH')
  return L.join('\n') + '\n'
}

function inject(src: string, anchor: string, before: string, after: string): string {
  if (!src.includes(anchor)) {
    console.warn(`[mld-toon] 着色器锚点缺失：${anchor}`)
    return src
  }
  return src.replace(anchor, () => `${before}${anchor}${after}`)
}

export function createToonMaterial(tier: MldTier, opts: ToonOptions, shared: ToonUniforms): THREE.MeshLambertMaterial {
  const sh = MLD_TOON[tier]
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: opts.side ?? THREE.FrontSide })
  mat.name = `mld-toon:${opts.key}`
  if (opts.polygonOffset) {
    mat.polygonOffset = true
    mat.polygonOffsetFactor = opts.polygonOffset[0]
    mat.polygonOffsetUnits = opts.polygonOffset[1]
  }
  if (opts.night) {
    mat.emissive.setHex(0xffffff)
    if (opts.sharedNight) {
      // 读写都落到共享 uniform：旧代码按材质读写 emissiveIntensity（猜灯谜纸面、ParkBuild.emissive）仍成立。
      const u = shared.uMldNight
      Object.defineProperty(mat, 'emissiveIntensity', {
        configurable: true,
        enumerable: true,
        get: () => u.value,
        set: (v: number) => { u.value = v },
      })
    } else {
      mat.emissiveIntensity = 0
    }
  }
  const mobileDefs = tier === 'mobile'
    ? [
      '#define MLD_INDOOR',
      ...zoneDefines('MLD_IN', MLD_INDOOR_MOBILE.zone),
      `#define MLD_IN_K ${glslFloat(MLD_INDOOR_MOBILE.k)}`,
    ].join('\n') + '\n'
    : ''
  const defs = defineBlock(sh, opts) + mobileDefs
  const extra = opts.uniforms ?? {}
  mat.onBeforeCompile = (shader, renderer) => {
    THREE.Material.prototype.onBeforeCompile.call(mat, shader, renderer)
    Object.assign(shader.uniforms, shared, extra)
    if (opts.clear) Object.assign(shader.uniforms, CAM_CLEAR)
    let v = shader.vertexShader
    v = inject(v, '#include <common>', '', `\n${VERT_PARS}`)
    v = inject(v, '#include <worldpos_vertex>', '', `\n${VERT_MAIN}`)
    shader.vertexShader = defs + v
    let f = shader.fragmentShader
    const clearGlsl = opts.clearMode === 'npc' ? CAM_CLEAR_NPC_GLSL : CAM_CLEAR_GLSL
    f = inject(f, '#include <common>', '', `\n${FRAG_PARS}\n${opts.fragmentPars ?? ''}\n${opts.clear ? clearGlsl : ''}\n`)
    if (opts.clear) f = inject(f, '#include <clipping_planes_fragment>', '', '\nif ( mldClearCut( vMldW ) ) discard;\n')
    f = inject(f, '#include <lights_lambert_pars_fragment>', '', `\n${FRAG_RAMP}`)
    f = inject(f, '#include <emissivemap_fragment>', '', `\n${albedoStage(opts.albedo)}`)
    f = inject(f, '#include <lights_fragment_end>', '', `\n${FRAG_TINT}`)
    f = inject(f, '#include <opaque_fragment>', `${FRAG_INK}\n`, '')
    shader.fragmentShader = defs + f
  }
  const key = `mld-toon-v1|${tier}|${opts.key}${opts.clear ? (opts.clearMode === 'npc' ? '|clrnpc' : '|clr') : ''}${opts.noMoodWash ? '|nowash' : ''}`
  mat.customProgramCacheKey = () => key
  return mat
}

// ── 共享材质组 ──────────────────────────────────────────────────────────

export interface ToonSet {
  readonly tier: MldTier
  readonly shading: ToonShading
  readonly uniforms: ToonUniforms
  /** 三槽无附加属性的共享实例。 */
  readonly toon: THREE.MeshLambertMaterial
  readonly cutout: THREE.MeshLambertMaterial
  readonly night: THREE.MeshLambertMaterial
  /** 槽位共享实例；给几何时按其 aPat / aAO 属性取对应变体（同组合全园共享一份）。 */
  slot(slot: MaterialSlot, geo?: THREE.BufferGeometry | null): THREE.MeshLambertMaterial
  /** 专用变体（地面 / 天际线 / 驳岸 / 铺装贴片），同 key 复用。 */
  make(opts: ToonOptions): THREE.MeshLambertMaterial
  /** 入夜进度 0–1 → night 槽共享自发光（写一次，四个变体同时生效）。 */
  setNight(night: number): void
  /** 墙脚 AO 用地面高度场（世界坐标矩形 + 世界 y = lo + r × span）。 */
  setHeightField(tex: THREE.Texture, x0: number, z0: number, width: number, depth: number, lo: number, span: number): void
  /** 氛围滤镜建筑洗墙光 + 2005 胶片分色（默认全 0，基线零变化）。 */
  setMoodGrade(washR: number, washG: number, washB: number, washStrength: number, filmAmber: number, filmTeal: number, filmLift: number, filmStrength: number): void
  /** M1 半 PBR 工艺：pbrMix 高光/软过渡、microNormal 微法线凹凸、nightWindow 夜窗格、lampPool 路灯光池（各 0–1，默认全 0 = 基线零变化）。 */
  setCraft(pbrMix: number, microNormal: number, nightWindow: number, lampPool: number): void
  readonly materials: () => readonly THREE.MeshLambertMaterial[]
}

const SLOT_OPTIONS: Readonly<Record<MaterialSlot, Omit<ToonOptions, 'key'>>> = {
  toon: { ink: true, footAO: true, soffit: true, clear: true },
  cutout: { ink: true, footAO: true, soffit: true, side: THREE.DoubleSide, clear: true },
  night: { night: true, sharedNight: true, soffit: true, clear: true },
}

export function createToonSet(tier: MldTier = detectTier()): ToonSet {
  const uniforms: ToonUniforms = {
    uMldHeight: { value: null },
    uMldHeightXf: { value: new THREE.Vector4(0, 0, 1, 1) },
    uMldHeightRange: { value: new THREE.Vector2(0, 0) },
    uMldNight: { value: NIGHT_SLOT_GLOW.day },
    uMldMoodWash: { value: new THREE.Vector4(0, 0, 0, 0) },
    uMldFilm: { value: new THREE.Vector4(0, 0, 0, 0) },
    uMldCraft: { value: new THREE.Vector4(0, 0, 0, 0) },
  }
  const cache = new Map<string, THREE.MeshLambertMaterial>()
  const make = (opts: ToonOptions): THREE.MeshLambertMaterial => {
    let m = cache.get(opts.key)
    if (!m) {
      m = createToonMaterial(tier, opts, uniforms)
      cache.set(opts.key, m)
    }
    return m
  }
  const slot = (s: MaterialSlot, geo?: THREE.BufferGeometry | null): THREE.MeshLambertMaterial => {
    const pat = Boolean(geo && geo.hasAttribute('aPat'))
    const ao = Boolean(geo && geo.hasAttribute('aAO'))
    return make({ ...SLOT_OPTIONS[s], key: `${s}${pat ? '+pat' : ''}${ao ? '+ao' : ''}`, pattern: pat, aoAttr: ao })
  }
  return {
    tier,
    shading: MLD_TOON[tier],
    uniforms,
    toon: slot('toon'),
    cutout: slot('cutout'),
    night: slot('night'),
    slot,
    make,
    setNight(night) {
      const n = Number.isFinite(night) ? Math.min(1, Math.max(0, night)) : 0
      uniforms.uMldNight.value = NIGHT_SLOT_GLOW.day + (NIGHT_SLOT_GLOW.night - NIGHT_SLOT_GLOW.day) * n
    },
    setHeightField(tex, x0, z0, width, depth, lo, span) {
      uniforms.uMldHeight.value = tex
      uniforms.uMldHeightXf.value.set(x0, z0, 1 / Math.max(1e-3, width), 1 / Math.max(1e-3, depth))
      uniforms.uMldHeightRange.value.set(lo, span)
    },
    setMoodGrade(washR, washG, washB, washStrength, filmAmber, filmTeal, filmLift, filmStrength) {
      uniforms.uMldMoodWash.value.set(washR, washG, washB, washStrength)
      uniforms.uMldFilm.value.set(filmAmber, filmTeal, filmLift, filmStrength)
    },
    setCraft(pbrMix, microNormal, nightWindow, lampPool) {
      const c = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)
      uniforms.uMldCraft.value.set(c(pbrMix), c(microNormal), c(nightWindow), c(lampPool))
    },
    materials: () => [...cache.values()],
  }
}
