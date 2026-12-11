/**
 * 福满云天 · 电影级定制 GLSL 材质库（mantuoluo.fuman 专用）。
 *
 * 五套 ShaderMaterial：青绿金箔照壁 / 织锦鎏金地毯 / 孔明天灯 SSS / 丁达尔光柱流雾 / 鎏金萤火点精灵。
 * 色彩锚定东方古典：矿物石青石绿、宣纸暖米、故宫朱砂、陈旧鎏金、墨黛（sRGB 经 toon.linearRgb 转线性，
 * 输出统一走 #include <tonemapping_fragment> + <colorspace_fragment>；加色光效按 kit 惯例只走 colorspace）。
 *
 * - 不透明近景材质（照壁 / 地毯）接 kit.CAM_CLEAR 让镜，贴镜头不挡玩家。
 * - uTime / uNight / uResonance / uFestival 由持有者经 updateFumanShaders() 逐帧写入；
 *   实例级 onBeforeCompile 在宿主 installAtmosphere 合并 atmo 后恢复自有 uniform 引用，避免被共享对象覆盖。
 * - 点精灵 uScale 喂 kit.glowScale(renderer, camera)。
 * - Node（无 document）下照壁印纹贴图退回 2×2 DataTexture，全部工厂可安全构造。
 * - 释放走 disposeShaderMaterial()：连同 userData.ownedTex 一起释放，零 GPU 泄漏。
 */
import * as THREE from 'three'
import {CAM_CLEAR, CAM_CLEAR_GLSL} from '../../../kit.ts'
import {MLD_GLSL_NOISE, glslColor} from '../../style/toon.ts'

// ── 古典色板（GLSL 线性色字面量） ────────────────────────────────────────

const C_PAPER = glslColor(0xeadfc8) // 宣纸暖米
const C_AZURITE = glslColor(0x1f5c5e) // 矿物石青
const C_MALACHITE = glslColor(0x2c7a6b) // 矿物石绿
const C_JADE = glslColor(0x4f9e85) // 浅石绿 / 青玉
const C_CINNABAR = glslColor(0x9e2a22) // 故宫朱砂（深）
const C_VERMILION = glslColor(0xc83e2b) // 朱砂（亮）
const C_GOLD = glslColor(0xd8a441) // 陈旧鎏金
const C_GOLD_HI = glslColor(0xf7d683) // 赤金高光
const C_INK = glslColor(0x1d242b) // 墨黛
const C_MARBLE = glslColor(0xf1ebdd) // 汉白玉暖白

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)

/**
 * 宿主 installAtmosphere 把 Material.prototype.onBeforeCompile 换成 Object.assign(uniforms, atmo)，
 * 会覆盖同名 uTime / uNight。这里链式调用宿主后把自有 uniform 引用恢复回去，持有者写入始终生效。
 */
function guardUniforms(mat: THREE.ShaderMaterial, own: Readonly<Record<string, THREE.IUniform>>): void {
  mat.onBeforeCompile = (shader, renderer) => {
    THREE.Material.prototype.onBeforeCompile.call(mat, shader, renderer)
    Object.assign(shader.uniforms, own)
  }
}

// ── 1. 照壁《千里灵湖 · 百福云天》 ───────────────────────────────────────

/**
 * 512×384 程序印纹遮罩贴图（故宫宋画金碧青绿卷轴口径）：
 * R = 双道金线画框 + 四角回纹 + 底部中央三层飞檐灵湖宝塔线描；
 * G = 左上竖排题跋「千里灵湖 · 百福云天」+ 右上「福」方印 + 左右云纹边饰（画幅中央 85% 留给山水）；
 * B = 灵湖细水波纹 + 水面上升的微雕天灯点影。
 * 纯通道遮罩（NoColorSpace，不做 sRGB 解码），颜色全在片元里按古典色板赋。
 * Node 无 document 时退回 2×2 全零 DataTexture（遮罩全 0，山峦云海照常渲染）。
 */
function makeSealTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat)
    tex.colorSpace = THREE.NoColorSpace
    tex.needsUpdate = true
    return tex
  }
  const w = 512
  const h = 384
  const totalH = 480
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = totalH
  const ctx = canvas.getContext('2d')
  if (ctx) {
    // 确定性抖动（正弦哈希，可复现，不走随机源）
    const jit = (i: number, k: number): number => {
      const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453
      return s - Math.floor(s)
    }
    ctx.clearRect(0, 0, w, totalH)
    // R：双道金线边框 + 角饰
    ctx.strokeStyle = '#ff0000'
    ctx.lineWidth = 3
    ctx.strokeRect(8.5, 8.5, w - 17, h - 17)
    ctx.lineWidth = 1.4
    ctx.strokeRect(17.5, 17.5, w - 35, h - 35)
    for (const [cx, cy] of [
      [17.5, 17.5],
      [w - 17.5, 17.5],
      [17.5, h - 17.5],
      [w - 17.5, h - 17.5],
    ] as const) {
      const sx = cx < w / 2 ? 1 : -1
      const sy = cy < h / 2 ? 1 : -1
      ctx.beginPath()
      ctx.moveTo(cx + sx * 4, cy + sy * 14)
      ctx.lineTo(cx + sx * 4, cy + sy * 4)
      ctx.lineTo(cx + sx * 14, cy + sy * 4)
      ctx.stroke()
    }
    // R：灵湖三层飞檐宝塔线描（居底中）
    ctx.lineWidth = 2
    const px = w / 2
    const py = 328
    ctx.beginPath()
    ctx.moveTo(px - 62, py)
    ctx.lineTo(px + 62, py) // 台基
    for (const [ry, rw, rh] of [
      [-6, 44, 26],
      [-38, 34, 22],
      [-66, 24, 18],
    ] as const) {
      const by = py + ry
      ctx.moveTo(px - rw, by)
      ctx.quadraticCurveTo(px - rw * 0.55, by - rh * 0.28, px, by - rh) // 左翘檐
      ctx.quadraticCurveTo(px + rw * 0.55, by - rh * 0.28, px + rw, by) // 右翘檐
      ctx.moveTo(px - rw * 0.62, by)
      ctx.lineTo(px + rw * 0.62, by)
    }
    for (const dx of [-30, -10, 10, 30]) {
      ctx.moveTo(px + dx, py)
      ctx.lineTo(px + dx, py - 30) // 柱
    }
    ctx.moveTo(px, py - 84)
    ctx.lineTo(px, py - 96) // 宝顶
    ctx.stroke()
    // G：左上竖排题跋 +右上「福」方印 + 左右细腻云纹边饰（中央 85% 画幅完整留给青绿金箔山水）
    ctx.fillStyle = '#00ff00'
    ctx.strokeStyle = '#00ff00'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const kai = '"Kaiti SC","STKaiti","KaiTi","Noto Serif CJK SC",serif'
    ctx.font = `bold 21px ${kai}`
    for (const [text, cx, y0] of [['千里灵湖', 52, 48], ['百福云天', 82, 62]] as const) {
      for (let i = 0; i < text.length; i++) {
        ctx.globalAlpha = 0.8 + 0.2 * jit(i, cx)
        ctx.fillText(text[i], cx, y0 + i * 27)
      }
    }
    ctx.globalAlpha = 0.92
    ctx.lineWidth = 2.4
    ctx.strokeRect(w - 76.5, 34.5, 40, 40)
    ctx.font = `bold 27px ${kai}`
    ctx.fillText('福', w - 56, 56)
    ctx.lineWidth = 1
    for (const sx of [24.5, w - 24.5]) {
      const dir = sx < w / 2 ? 1 : -1
      for (let i = 0; i < 7; i++) {
        const cy2 = 66 + i * 40
        ctx.globalAlpha = 0.38 + 0.22 * jit(i, sx)
        ctx.beginPath()
        ctx.moveTo(sx, cy2 + 10)
        ctx.quadraticCurveTo(sx + dir * 7, cy2 + 4, sx + dir * 5, cy2 - 3)
        ctx.quadraticCurveTo(sx + dir * 3, cy2 - 9, sx - dir * 2, cy2 - 6)
        ctx.quadraticCurveTo(sx - dir * 5, cy2 - 3, sx - dir, cy2 + 1)
        ctx.stroke()
      }
    }
    // B：灵湖细水波纹 + 水面上升的微雕天灯点影
    ctx.strokeStyle = '#0000ff'
    ctx.lineWidth = 1.2
    for (let k = 0; k < 5; k++) {
      const y = 344 + k * 7
      ctx.globalAlpha = 0.55 - k * 0.08
      ctx.beginPath()
      for (let x = 26; x <= w - 26; x += 4) {
        const yy = y + Math.sin(x * 0.055 + k * 1.7) * 2.2
        if (x === 26) ctx.moveTo(x, yy)
        else ctx.lineTo(x, yy)
      }
      ctx.stroke()
    }
    ctx.fillStyle = '#0000ff'
    for (let i = 0; i < 14; i++) {
      const lx = 60 + jit(i, 7) * (w - 120)
      const ly2 = 262 + jit(i, 13) * 74
      const rr = 1.2 + jit(i, 29) * 1.6
      ctx.globalAlpha = 0.3 + 0.45 * jit(i, 41)
      ctx.beginPath()
      ctx.ellipse(lx, ly2, rr, rr * 1.35, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    // 底部 96px（y∈[384,480] → GL vUv.y∈[0,0.20]）：正门「福满云天」夜景自发光金字匾额遮罩（0 额外 DC！）
    // R = 双道鎏金匾框 + 四角回纹，G = 粗楷「福 满 云 天」四字
    ctx.globalAlpha = 1
    ctx.strokeStyle = '#ff0000'
    ctx.lineWidth = 5
    ctx.strokeRect(10.5, h + 8.5, w - 21, 96 - 17)
    ctx.lineWidth = 2
    ctx.strokeRect(20.5, h + 16.5, w - 41, 96 - 33)
    ctx.fillStyle = '#00ff00'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 54px ${kai}`
    const pChars = '福满云天'
    for (let i = 0; i < 4; i++) {
      ctx.fillText(pChars[i], 102 + i * 102, h + 50)
    }
    ctx.globalAlpha = 1
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.NoColorSpace
  tex.anisotropy = 4
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.needsUpdate = true
  return tex
}

const MURAL_FRAG = /* glsl */ `
uniform float uTime, uNight, uResonance, uFestival;
uniform sampler2D uTex;
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
${CAM_CLEAR_GLSL}
${MLD_GLSL_NOISE}
#define C_PAPER ${C_PAPER}
#define C_AZURITE ${C_AZURITE}
#define C_MALACHITE ${C_MALACHITE}
#define C_JADE ${C_JADE}
#define C_CINNABAR ${C_CINNABAR}
#define C_GOLD ${C_GOLD}
#define C_GOLD_HI ${C_GOLD_HI}
#define C_INK ${C_INK}
// 桂林喀斯特峰丛：解析高斯圆峰叠加（平滑无马赛克），细噪声扰脊。
float karst( float x, float seed ) {
  float hgt = 0.0;
  for ( int i = 0; i < 6; i++ ) {
    float fi = float( i );
    float cx = mldH1( seed + fi * 7.31 );
    float w = 0.045 + 0.085 * mldH1( seed + fi * 3.77 );
    float a = 0.40 + 0.60 * mldH1( seed + fi * 9.13 );
    float d = ( x - cx ) / w;
    hgt = max( hgt, a * exp( - d * d ) );
  }
  return hgt * ( 0.92 + 0.16 * mldNoise( vec2( x * 26.0, seed ) ) );
}
// 一叠山峦：fwidth 抗锯齿轮廓 + 山体明暗 + 山脊金线。
vec3 ridgeLayer( vec3 col, float x, float y, float base, float amp, float seed, vec3 tint, float haze, float goldK ) {
  float hgt = base + amp * karst( x, seed );
  float aa = fwidth( y ) * 1.5 + 1e-4;
  float m = 1.0 - smoothstep( hgt - aa, hgt + aa, y );
  vec3 body = mix( tint, C_PAPER, haze );
  body *= 0.72 + 0.40 * smoothstep( base - amp * 0.2, hgt, y );
  col = mix( col, body, m );
  col += C_GOLD_HI * exp( - abs( y - hgt ) * 240.0 ) * goldK;
  return col;
}
// 山腰云带：高斯截面 × 双层流动噪声。
float cloudBand( float x, float y, float center, float thick, float speed, float seed ) {
  float n = mldNoise( vec2( x * 3.0 + uTime * speed, seed ) ) * 0.6
          + mldNoise( vec2( x * 7.0 - uTime * speed * 1.7, seed + 4.0 ) ) * 0.4;
  float d = ( y - center - 0.05 * ( n - 0.5 ) ) / thick;
  return exp( - d * d ) * smoothstep( 0.28, 0.72, n );
}
void main() {
  if ( mldClearCut( vW ) ) discard;
  // vUv.y < 0.20：正门「福满云天」自发光鎏金御匾（与照壁共用 DC2，日夜与双端皆清晰璀璨！）
  if ( vUv.y < 0.20 ) {
    vec3 pMask = texture2D( uTex, vUv ).rgb;
    vec3 bg = mix( vec3( 0.025, 0.038, 0.068 ), vec3( 0.012, 0.018, 0.036 ), uNight );
    vec3 frameCol = C_GOLD * mix( 0.90, 1.08, uNight );
    vec3 txtCol = mix( C_GOLD, C_GOLD_HI, 0.55 + 0.35 * uNight ) * mix( 1.08, 1.65, uNight );
    vec3 pcol = mix( bg, frameCol, pMask.r * 0.88 );
    pcol = mix( pcol, txtCol, pMask.g );
    pcol += C_GOLD_HI * pMask.g * ( 0.12 + 0.42 * uNight );
    gl_FragColor = vec4( pcol, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  vec2 uv = vec2( vUv.x, clamp( ( vUv.y - 0.20 ) / 0.80, 0.0, 1.0 ) );
  // 共鸣点亮波前：自下而上、由中心向外；uResonance = 0 时 lit 恒为 0（绝不过曝成白字墙）
  float dC = length( ( uv - vec2( 0.5, 0.06 ) ) * vec2( 0.95, 1.15 ) );
  float front = uResonance * 1.45;
  float lit = ( 1.0 - smoothstep( max( 0.0, front - 0.24 ), front + 0.02, dC ) ) * step( 0.01, uResonance );
  float ring = exp( - pow( ( dC - front ) * 9.0, 2.0 ) ) * step( 0.01, uResonance ) * ( 1.0 - smoothstep( 1.30, 1.45, front ) );
  // a) 古绢暖金米色绢本：经纬纤维 + 细颗粒 + 四角暖暗角
  float fib = mldNoise( uv * vec2( 420.0, 30.0 ) ) * 0.5 + mldNoise( uv * vec2( 30.0, 380.0 ) ) * 0.5;
  float grain = mldNoise( uv * vec2( 900.0, 700.0 ) );
  float vig = smoothstep( 0.32, 0.78, distance( uv, vec2( 0.5 ) ) );
  vec3 col = C_PAPER * vec3( 0.95, 0.89, 0.78 ) * ( 0.93 + 0.10 * fib + 0.04 * grain ) * ( 1.0 - 0.26 * vig );
  // 中上方金色朝阳 / 明月光晕 + 斜向金纱辉光（压在山峦之后）
  float sunD = distance( uv, vec2( 0.76, 0.80 ) );
  col += C_GOLD_HI * exp( - sunD * sunD * 110.0 ) * ( 0.42 + 0.18 * uNight );
  col += C_GOLD * exp( - sunD * sunD * 16.0 ) * 0.14;
  float gauze = exp( - pow( ( uv.x * 0.55 + uv.y - 1.24 ) * 3.0, 2.0 ) );
  col += C_GOLD_HI * gauze * 0.05;
  // b) 四叠桂林喀斯特青绿金碧峰峦：远山淡石青 → 翡翠石绿 → 深青绿金脊 → 近景墨黛奇峰
  float goldK = 0.10 + 0.35 * uFestival + 0.22 * uNight + 0.55 * lit;
  col = ridgeLayer( col, uv.x, uv.y, 0.56, 0.16, 11.7, C_AZURITE, 0.68, goldK * 0.35 );
  col = ridgeLayer( col, uv.x, uv.y, 0.44, 0.20, 47.3, C_MALACHITE, 0.34, goldK * 0.6 );
  // 山腰乳白金边云海（两层缓流，夹在山叠之间）
  float cloud1 = cloudBand( uv.x, uv.y, 0.46, 0.050, 0.020, 5.0 );
  col = mix( col, mix( C_PAPER, C_GOLD_HI, 0.25 + 0.2 * uNight ), clamp( cloud1, 0.0, 1.0 ) * 0.5 );
  col += C_GOLD_HI * cloud1 * 0.08;
  col = ridgeLayer( col, uv.x, uv.y, 0.30, 0.24, 83.1, mix( C_MALACHITE, C_AZURITE, 0.62 ), 0.10, goldK );
  float cloud2 = cloudBand( uv.x, uv.y, 0.32, 0.055, -0.013, 29.0 );
  col = mix( col, mix( C_PAPER, C_GOLD_HI, 0.22 + 0.2 * uNight ), clamp( cloud2, 0.0, 1.0 ) * 0.45 );
  col += C_GOLD_HI * cloud2 * 0.06;
  col = ridgeLayer( col, uv.x, uv.y, 0.18, 0.20, 129.7, mix( C_AZURITE, C_INK, 0.68 ), 0.0, goldK * 0.7 );
  // 灵湖水面（近山脚以下）：细波纹 + 金波
  float lake = 1.0 - smoothstep( 0.14, 0.20, uv.y );
  vec3 water = mix( C_PAPER, C_JADE, 0.34 ) * ( 0.9 + 0.1 * mldNoise( uv * vec2( 6.0, 40.0 ) ) );
  col = mix( col, water, lake * 0.85 );
  float rip = sin( uv.y * 230.0 + mldNoise( vec2( uv.x * 8.0, uTime * 0.15 ) ) * 6.0 + uTime * 0.8 );
  col += C_GOLD_HI * pow( max( rip, 0.0 ), 8.0 ) * lake * ( 0.06 + 0.45 * lit + 0.25 * uNight );
  // 印纹遮罩：采样顶部 384px 照壁区（vUv.y ∈ [0.20, 1.00]）
  vec3 mask = texture2D( uTex, vec2( uv.x, 0.20 + uv.y * 0.80 ) ).rgb;
  float b = min( min( uv.x, 1.0 - uv.x ), min( uv.y, 1.0 - uv.y ) );
  float frameZone = 1.0 - smoothstep( 0.045, 0.075, b );
  float frame = mask.r * frameZone;
  float arch = mask.r * ( 1.0 - frameZone );
  col = mix( col, C_GOLD * ( 0.85 + 0.5 * uNight + 0.4 * uFestival ), frame * 0.9 );
  col = mix( col, mix( C_INK, C_GOLD, 0.35 + 0.5 * lit ), arch * 0.8 );
  col += C_GOLD_HI * arch * lit * 0.35;
  // G 分区：右上福印（朱砂）/ 左右云纹边饰（鎏金）/ 左上题跋（墨黛 → 流金）
  float sealZone = step( 0.83, uv.x ) * ( 1.0 - step( 0.935, uv.x ) ) * step( 0.78, uv.y );
  float edgeZone = ( 1.0 - smoothstep( 0.035, 0.075, min( uv.x, 1.0 - uv.x ) ) ) * ( 1.0 - sealZone );
  float insc = mask.g * ( 1.0 - sealZone ) * ( 1.0 - edgeZone );
  float sealM = mask.g * sealZone;
  float cloudEdge = mask.g * edgeZone;
  // 未共鸣：题跋深墨黛 + 微金、福印纯正故宫朱砂；共鸣点亮后才叠暖金流光
  col = mix( col, mix( mix( C_INK, C_GOLD, 0.12 ), C_GOLD_HI, lit * 0.85 ), insc * 0.92 );
  col = mix( col, C_CINNABAR * ( 1.0 + 0.15 * uNight + 0.45 * lit ), sealM * 0.9 );
  col = mix( col, C_GOLD * ( 0.7 + 0.5 * uNight + 0.3 * uFestival ), cloudEdge * 0.45 );
  float sealGlow = insc * 0.06 + ( insc + sealM ) * ( lit * ( 0.8 + 0.25 * sin( uTime * 1.7 + uv.y * 18.0 ) ) + ring * 0.9 );
  col += mix( C_GOLD, C_GOLD_HI, lit ) * sealGlow * ( 0.75 + 0.45 * uNight + 0.35 * uFestival );
  col += C_GOLD_HI * mask.b * ( 0.10 + 0.5 * lit );
  // 室内光影融合：拉开日夜氛围差——白日 0.68 透亮矿物颜料，入夜 0.42 叠深暖烛光内透
  col *= mix( 0.68, 0.42, uNight );
  col += mix( C_PAPER, C_GOLD, 0.55 ) * uNight * 0.16 * ( 1.0 - vig );
  // d) 视角联动金箔微闪：精细网格哈希 × 视线相位
  vec3 V = normalize( cameraPosition - vW );
  float h = mldH2( floor( uv * vec2( 360.0, 270.0 ) ) );
  float tw = pow( 0.5 + 0.5 * sin( uTime * 2.4 + h * 61.7 + V.x * 14.0 + V.y * 9.0 ), 10.0 );
  col += C_GOLD_HI * step( 0.975, h ) * tw * ( 0.25 + 0.75 * uFestival + 0.5 * uNight ) * 0.8;
  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/** 背墙动态青绿金箔照壁（覆盖原三颗黑球位）。不透明，接 CAM_CLEAR 让镜。 */
export function createMuralMaterial(): THREE.ShaderMaterial {
  const tex = makeSealTexture()
  const own: Record<string, THREE.IUniform> = {
    uTime: {value: 0},
    uNight: {value: 0},
    uResonance: {value: 0},
    uFestival: {value: 0},
    uTex: {value: tex},
  }
  const mat = new THREE.ShaderMaterial({
    name: 'fuman-mural',
    fog: false,
    uniforms: {...own, uMldClearP: CAM_CLEAR.uMldClearP, uMldClearF: CAM_CLEAR.uMldClearF},
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vW;
      varying vec3 vN;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        vW = wp.xyz;
        vN = normalize( mat3( modelMatrix ) * normal );
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: MURAL_FRAG,
  })
  mat.userData.ownedTex = tex
  guardUniforms(mat, own)
  return mat
}

// ── 2. 首层地毯 + 汉白玉地砖 ─────────────────────────────────────────────

const CARPET_FRAG = /* glsl */ `
uniform float uTime, uNight, uResonance, uFestival;
varying vec2 vUv;
varying vec3 vW;
varying vec3 vT;
${CAM_CLEAR_GLSL}
${MLD_GLSL_NOISE}
#define C_PAPER ${C_PAPER}
#define C_AZURITE ${C_AZURITE}
#define C_MALACHITE ${C_MALACHITE}
#define C_JADE ${C_JADE}
#define C_CINNABAR ${C_CINNABAR}
#define C_VERMILION ${C_VERMILION}
#define C_GOLD ${C_GOLD}
#define C_GOLD_HI ${C_GOLD_HI}
#define C_MARBLE ${C_MARBLE}
#define PI 3.14159265
void main() {
  if ( mldClearCut( vW ) ) discard;
  vec2 p = ( vUv - 0.5 ) * 2.0;
  float r = length( p );
  // a) 外圈汉白玉：细石缝 + 逐砖色差 + 自然石脉（全 smoothstep 抗锯齿）
  vec2 grid = vUv * 13.0;
  vec2 f = fract( grid );
  float fw = max( fwidth( grid.x ), fwidth( grid.y ) );
  float e = min( min( f.x, 1.0 - f.x ), min( f.y, 1.0 - f.y ) );
  float joint = 1.0 - smoothstep( 0.012, 0.030 + fw, e );
  float tileH = mldH2( floor( grid ) );
  float veinN = mldNoise( vUv * vec2( 5.0, 22.0 ) + tileH * 11.0 );
  float vein = smoothstep( 0.46, 0.50, veinN ) * ( 1.0 - smoothstep( 0.50, 0.54, veinN ) );
  vec3 marble = C_MARBLE * ( 0.95 + 0.08 * tileH + 0.03 * mldNoise( vUv * 60.0 ) );
  marble = mix( marble, mix( C_MARBLE, C_AZURITE, 0.35 ), vein * 0.35 );
  marble *= 1.0 - joint * 0.22;
  // b) 中央朱砂织锦御毯
  float dRect = max( abs( p.x ) / 0.68, abs( p.y + 0.03 ) / 0.76 );
  float aaR = fwidth( dRect ) * 1.5 + 1e-4;
  float carpet = 1.0 - smoothstep( 1.0 - aaR, 1.0 + aaR, dRect );
  float weave = mldNoise( vUv * vec2( 340.0, 340.0 ) );
  float damask = mldNoise( vUv * vec2( 9.0, 9.0 ) );
  float swirl = smoothstep( 0.55, 0.72, mldNoise( vUv * vec2( 16.0, 16.0 ) + 3.7 ) );
  vec3 silk = C_CINNABAR * ( 0.86 + 0.10 * weave + 0.07 * ( damask - 0.5 ) );
  silk = mix( silk, C_VERMILION, swirl * 0.12 );
  vec3 col = mix( marble, silk, carpet );
  // 双道回字鎏金边纹（两道金线 + 间带方阵回纹）
  float ring1 = exp( - pow( ( dRect - 0.965 ) * 95.0, 2.0 ) );
  float ring2 = exp( - pow( ( dRect - 0.885 ) * 95.0, 2.0 ) );
  float band = smoothstep( 0.895, 0.905, dRect ) * ( 1.0 - smoothstep( 0.945, 0.955, dRect ) );
  float key = step( 0.35, fract( p.x * 22.0 ) ) * step( 0.35, fract( p.y * 22.0 ) );
  float border = clamp( ring1 + ring2 + band * key * 0.8, 0.0, 1.0 ) * carpet;
  float goldK = 0.75 + 0.55 * uNight + 0.4 * uFestival;
  col = mix( col, C_GOLD * goldK, border * 0.9 );
  // 八角青玉鎏金云莲罗盘（直径约 2.6 m，按 10 m 厅面 uv）
  float ang = atan( p.y, p.x );
  float octD = r * cos( PI / 8.0 ) / cos( mod( ang, PI / 4.0 ) - PI / 8.0 );
  float R = 0.27;
  float aaO = fwidth( octD ) * 1.5 + 1e-4;
  float jade = ( 1.0 - smoothstep( R - aaO, R + aaO, octD ) ) * carpet;
  vec3 jadeCol = mix( C_MALACHITE, C_AZURITE, 0.5 ) * ( 0.85 + 0.3 * mldNoise( p * 18.0 ) );
  float petal = pow( 0.5 + 0.5 * cos( ang * 8.0 ), 3.0 );
  float petalZone = smoothstep( R * 0.25, R * 0.55, octD ) * ( 1.0 - smoothstep( R * 0.80, R * 0.95, octD ) );
  jadeCol = mix( jadeCol, C_JADE, petal * petalZone * 0.5 );
  col = mix( col, jadeCol, jade );
  float gRing = exp( - pow( ( octD - R ) * 70.0, 2.0 ) ) + 0.8 * exp( - pow( ( octD - R * 0.62 ) * 90.0, 2.0 ) );
  float dash = step( 0.55, fract( ang / 6.2831853 * 24.0 - uTime * 0.03 ) ) * exp( - pow( ( octD - R * 0.82 ) * 110.0, 2.0 ) );
  float lotus = exp( - pow( octD / ( R * 0.22 ), 2.0 ) );
  col += C_GOLD * ( gRing + dash * 0.7 ) * carpet * goldK;
  col += C_GOLD_HI * lotus * carpet * ( 0.35 + 0.65 * uNight );
  // 室内光影融合：拉开日夜对比——白日阳光通透明快（0.90），入夜沉静墨绒（0.24）反衬暖金灯晕与莲台辉光
  col *= mix( vec3( 0.90, 0.88, 0.85 ), vec3( 0.24, 0.22, 0.28 ), uNight );
  // c) 暖灯晕光池：中央莲台 + 四角宫灯；共鸣金涟漪自中心外扩
  float corners = 0.0;
  for ( int i = 0; i < 4; i++ ) {
    vec2 c = vec2( i < 2 ? -0.80 : 0.80, ( i == 0 || i == 2 ) ? -0.86 : 0.86 );
    corners += exp( - dot( p - c, p - c ) * 22.0 );
  }
  float pool = ( exp( - r * r * 7.0 ) * 0.95 + corners * 0.60 ) * ( 0.12 + 0.88 * uNight );
  float ph = fract( uTime * 0.30 );
  float ripple = exp( - pow( ( r - ph * 1.5 ) * 8.0, 2.0 ) ) * ( 1.0 - ph ) * uResonance;
  vec3 amber = mix( C_GOLD, C_GOLD_HI, 0.35 );
  col += amber * pool * 0.62 * ( col + vec3( 0.10 ) );
  col += amber * ripple * 0.30;
  // d) 视角丝绸各向异性高光（Kajiya-Kay 近似，沿经线方向）
  vec3 V = normalize( cameraPosition - vW );
  vec3 H = normalize( V + vec3( 0.25, 0.90, 0.35 ) );
  vec3 T = normalize( vT );
  float sinTH = sqrt( max( 0.0, 1.0 - pow( dot( T, H ), 2.0 ) ) );
  col += C_GOLD_HI * pow( sinTH, 30.0 ) * carpet * 0.10 * ( 0.5 + 0.5 * uNight );
  col += C_PAPER * pow( sinTH, 14.0 ) * ( 1.0 - carpet ) * 0.03;
  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/**
 * 首层地面精装：vUv 须铺满整个厅面（约 10 m 见方口径）。
 * 持有网格设 receiveShadow = false —— 材质不含阴影采样，根治桌面阴影锯齿块。
 */
export function createCarpetMaterial(): THREE.ShaderMaterial {
  const own: Record<string, THREE.IUniform> = {
    uTime: {value: 0},
    uNight: {value: 0},
    uResonance: {value: 0},
    uFestival: {value: 0},
  }
  const mat = new THREE.ShaderMaterial({
    name: 'fuman-carpet',
    fog: false,
    uniforms: {...own, uMldClearP: CAM_CLEAR.uMldClearP, uMldClearF: CAM_CLEAR.uMldClearF},
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vW;
      varying vec3 vT;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        vW = wp.xyz;
        vT = mat3( modelMatrix ) * vec3( 1.0, 0.0, 0.0 );
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: CARPET_FRAG,
  })
  guardUniforms(mat, own)
  return mat
}

// ── 3. 孔明祈福天灯（InstancedMesh + SSS） ───────────────────────────────

const LANTERN_FRAG = /* glsl */ `
uniform float uTime, uNight, uFestival;
varying vec2 vUv;
varying vec3 vTone;
varying vec3 vGlow;
varying vec3 vW;
varying vec3 vN;
varying vec3 vLocal;
${MLD_GLSL_NOISE}
#define C_GOLD ${C_GOLD}
#define C_GOLD_HI ${C_GOLD_HI}
void main() {
  float hgt = clamp( vUv.y, 0.0, 1.0 );
  float lit = clamp( vGlow.y, 0.0, 1.0 );
  float phase = vGlow.x;
  // 3–5 Hz 烛火呼吸摇曳（双正弦叠加，逐灯相位错开）
  float flick = 0.86 + 0.11 * sin( uTime * 19.0 + phase * 6.2831853 ) + 0.05 * sin( uTime * 29.0 + phase * 13.7 );
  // 次表面散射近似：底部烛芯炽热白金核 → 向上过渡到丝绸主色
  float core = exp( - pow( ( hgt - 0.10 ) * 3.6, 2.0 ) );
  vec3 candle = vec3( 1.0, 0.62, 0.24 );
  vec3 hot = vec3( 1.0, 0.90, 0.66 );
  vec3 transmit = ( vTone * 1.35 + candle * core * 1.6 + hot * pow( core, 3.0 ) * 1.2 ) * flick;
  vec3 day = vTone * ( 0.72 + 0.28 * hgt ) + candle * core * 0.42 * lit;
  float glowK = mix( 0.62, 1.0, uNight ) * lit;
  vec3 col = mix( day, vTone * 0.18 + transmit * ( 0.65 + 0.40 * uFestival ), glowK );
  // 顶沿灯骨剪影：竖向骨肋 + 顶口压深
  float rib = 0.5 + 0.5 * cos( atan( vLocal.x, vLocal.z ) * 8.0 );
  float topDark = smoothstep( 0.82, 1.0, hgt );
  col *= 1.0 - topDark * ( 0.42 + 0.26 * rib );
  col *= 1.0 - 0.30 * ( 1.0 - smoothstep( 0.0, 0.05, hgt ) );
  // 边缘暖金 Fresnel 丝绸轮廓
  vec3 V = normalize( cameraPosition - vW );
  float fres = pow( 1.0 - clamp( dot( normalize( vN ), V ), 0.0, 1.0 ), 2.5 );
  col += mix( C_GOLD, C_GOLD_HI, 0.4 ) * fres * ( 0.28 + 0.72 * uNight * lit );
  // 传说品阶（z ≥ 2.5）：灯身流转金龙云纹流光
  if ( vGlow.z >= 2.5 ) {
    float a = atan( vLocal.x, vLocal.z );
    float flow = mldNoise( vec2( a * 2.0 + uTime * 0.25, hgt * 5.0 - uTime * 0.12 ) ) * 0.65
               + mldNoise( vec2( a * 5.0 - uTime * 0.18, hgt * 11.0 + uTime * 0.09 ) ) * 0.35;
    float stream = smoothstep( 0.55, 0.80, flow ) * smoothstep( 0.18, 0.38, hgt ) * ( 1.0 - smoothstep( 0.72, 0.94, hgt ) );
    col += C_GOLD_HI * stream * ( 0.35 + 0.85 * uNight ) * lit;
  }
  // 顶限柔压防多灯重叠爆成纯白块，保留温润丝绸暖金质感
  col = min( col, vec3( 1.18, 0.96, 0.68 ) );
  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/**
 * 孔明天灯次表面散射材质。几何带 uv（y: 0 底 → 1 顶）；实例属性：
 * - aTone：丝绸主色（线性 RGB，用 toon.linearRgb 备色）；
 * - aGlow：x = 相位 0..1，y = 亮灭强度 / 可见缩放（0 收拢隐形），z = 品阶 0..3。
 */
export function createLanternMaterial(): THREE.ShaderMaterial {
  const own: Record<string, THREE.IUniform> = {
    uTime: {value: 0},
    uNight: {value: 0},
    uFestival: {value: 0},
  }
  const mat = new THREE.ShaderMaterial({
    name: 'fuman-lantern',
    fog: false,
    uniforms: {...own},
    vertexShader: /* glsl */ `
      attribute vec3 aTone;
      attribute vec3 aGlow;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vTone;
      varying vec3 vGlow;
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vLocal;
      void main() {
        vUv = uv;
        vTone = aTone;
        vGlow = aGlow;
        vLocal = position;
        float vis = smoothstep( 0.0, 0.12, aGlow.y );
        vec4 lp = vec4( position * vis, 1.0 );
        mat3 nm = mat3( modelMatrix );
        #ifdef USE_INSTANCING
        lp = instanceMatrix * lp;
        nm = nm * mat3( instanceMatrix );
        #endif
        vec4 wp = modelMatrix * lp;
        // 微风缓摆（幅度厘米级，只动展示层）
        wp.xyz += vec3( sin( uTime * 0.6 + aGlow.x * 6.2831853 ), 0.0, cos( uTime * 0.53 + aGlow.x * 4.0 ) ) * 0.015 * vis;
        vW = wp.xyz;
        vN = normalize( nm * normal );
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: LANTERN_FRAG,
  })
  guardUniforms(mat, own)
  return mat
}

// ── 4. 丁达尔光柱 + 云海流雾 ─────────────────────────────────────────────

const VOLUMETRIC_FRAG = /* glsl */ `
uniform float uTime, uNight, uResonance, uFestival;
varying vec3 vColor;
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
varying float vKind;
varying float vPhase;
${MLD_GLSL_NOISE}
void main() {
  vec3 V = normalize( cameraPosition - vW );
  float ndv = abs( dot( normalize( vN ), V ) );
  // 宽柔渐隐：光柱只做空气中极淡暖金微尘光雾，绝不洗白照壁
  float vFade = smoothstep( 0.0, 0.30, vUv.y ) * ( 1.0 - smoothstep( 0.55, 1.0, vUv.y ) );
  float hFade = smoothstep( 0.0, 0.28, vUv.x ) * ( 1.0 - smoothstep( 0.72, 1.0, vUv.x ) );
  float a;
  if ( vKind < 0.5 ) {
    // 丁达尔光柱：纵向缓流光尘（极淡）
    float soft = pow( ndv, 1.6 );
    float streak = mldNoise( vec2( vUv.x * 5.0 + vPhase * 9.0, vUv.y * 2.0 - uTime * 0.045 ) );
    float dust = mldNoise( vec2( vUv.x * 34.0, vUv.y * 9.0 - uTime * 0.20 + vPhase * 23.0 ) );
    a = soft * vFade * hFade * ( 0.5 + 0.5 * streak ) * ( 0.82 + 0.18 * dust );
    a *= mix( 0.085, 0.055, uNight ) * ( 1.0 + 0.5 * uFestival + 0.35 * uResonance );
  } else {
    // 云海流雾：强羽化边缘 + 整圈无缝周期打散噪声，彻底杜绝夜景“白色玻璃套圈”感
    float soft = pow( ndv, 1.45 );
    float ang = vUv.x * 6.2831853;
    vec2 ringP = vec2( cos( ang ), sin( ang ) );
    float n = mldNoise( ringP * 2.4 + vec2( uTime * 0.035, vUv.y * 1.8 + vPhase * 5.0 ) ) * 0.60
            + mldNoise( ringP * 5.2 - vec2( uTime * 0.055, vUv.y * 3.2 + vPhase * 2.0 ) ) * 0.40;
    float cFade = smoothstep( 0.0, 0.42, vUv.y ) * ( 1.0 - smoothstep( 0.58, 1.0, vUv.y ) );
    a = soft * cFade * smoothstep( 0.42, 0.86, n );
    a *= mix( 0.13, 0.10, uNight ) * ( 1.0 + 0.20 * uFestival );
  }
  gl_FragColor = vec4( vColor * a, a );
  #include <colorspace_fragment>
}
`

/**
 * 体积光 / 流雾轻纱（加色）。几何带顶点色（暖金阳光 / 温润玉金白云海，线性）、uv、
 * aKind（0 = 丁达尔光柱，1 = 云海流雾）、aPhase。
 */
export function createVolumetricMaterial(): THREE.ShaderMaterial {
  const own: Record<string, THREE.IUniform> = {
    uTime: {value: 0},
    uNight: {value: 0},
    uResonance: {value: 0},
    uFestival: {value: 0},
  }
  const mat = new THREE.ShaderMaterial({
    name: 'fuman-volumetric',
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {...own},
    vertexShader: /* glsl */ `
      attribute float aKind;
      attribute float aPhase;
      varying vec3 vColor;
      varying vec2 vUv;
      varying vec3 vW;
      varying vec3 vN;
      varying float vKind;
      varying float vPhase;
      void main() {
        vColor = color;
        vUv = uv;
        vKind = aKind;
        vPhase = aPhase;
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        vW = wp.xyz;
        vN = normalize( mat3( modelMatrix ) * normal );
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: VOLUMETRIC_FRAG,
  })
  guardUniforms(mat, own)
  return mat
}

// ── 5. 鎏金萤火 / 檀香火星 / 放灯金雨（THREE.Points） ────────────────────

const PARTICLE_FRAG = /* glsl */ `
uniform float uTime, uNight, uResonance;
varying vec3 vColor;
varying float vPhase;
varying float vKind;
varying float vNear;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot( p, p );
  if ( r2 > 1.0 || vNear <= 0.001 ) discard;
  float i;
  if ( vKind < 0.5 ) {
    // 萤火金尘：指数光核 + 柔晕 + 轻星芒，白日近隐
    float tw = 0.55 + 0.45 * sin( uTime * 2.8 + vPhase * 43.0 );
    float core = exp( - r2 * 9.0 );
    float halo = exp( - r2 * 2.4 ) * 0.35;
    float star = ( exp( - abs( p.x ) * 16.0 ) * exp( - abs( p.y ) * 4.0 )
                 + exp( - abs( p.y ) * 16.0 ) * exp( - abs( p.x ) * 4.0 ) ) * 0.15;
    i = ( core + halo + star ) * tw * mix( 0.34, 1.0, uNight );
  } else if ( vKind < 1.5 ) {
    // 金箔花瓣：翻滚薄片 + 翻转瞬间镜面金闪
    float a = uTime * ( 1.2 + fract( vPhase * 7.0 ) * 1.4 ) + vPhase * 40.0;
    float ca = cos( a ), sa = sin( a );
    vec2 q = mat2( ca, - sa, sa, ca ) * p;
    float flake = ( 1.0 - smoothstep( 0.55, 0.75, abs( q.x ) ) ) * ( 1.0 - smoothstep( 0.30, 0.50, abs( q.y ) ) );
    float glint = pow( max( 0.0, cos( a * 2.0 + vPhase * 20.0 ) ), 6.0 );
    i = flake * ( 0.35 + 0.85 * glint ) * mix( 0.70, 1.0, uNight );
  } else {
    // 祈福星爆：亮核 + 十字星芒，随共鸣增辉
    float pulse = 0.7 + 0.3 * sin( uTime * 3.0 + vPhase * 50.0 );
    float core = exp( - r2 * 12.0 );
    float rays = exp( - abs( p.x ) * 10.0 ) * exp( - abs( p.y ) * 2.2 )
               + exp( - abs( p.y ) * 10.0 ) * exp( - abs( p.x ) * 2.2 );
    i = ( core * 1.2 + rays * 0.5 * pulse ) * ( 0.35 + 0.65 * uResonance );
  }
  i *= vNear;
  gl_FragColor = vec4( vColor * i, i );
  #include <colorspace_fragment>
}
`

/**
 * GPU 点精灵（0 三角形 1 draw call）。几何带 position / color（线性）/ aSize / aPhase /
 * aKind（0 = 萤火金尘，1 = 飘落花瓣金箔，2 = 祈福星爆）。
 * uScale 每帧喂 kit.glowScale(renderer, camera)（或经 updateFumanShaders 的 scale）。
 */
export function createParticleMaterial(): THREE.ShaderMaterial {
  const own: Record<string, THREE.IUniform> = {
    uTime: {value: 0},
    uScale: {value: 600},
    uNight: {value: 0},
    uResonance: {value: 0},
  }
  const mat = new THREE.ShaderMaterial({
    name: 'fuman-particle',
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {...own},
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aKind;
      uniform float uTime, uScale;
      varying vec3 vColor;
      varying float vPhase;
      varying float vKind;
      varying float vNear;
      void main() {
        vColor = color;
        vPhase = aPhase;
        vKind = aKind;
        vec3 p = position;
        float ph = aPhase * 6.2831853;
        if ( aKind < 0.5 ) {
          p += vec3( sin( uTime * 0.7 + ph * 3.0 ), sin( uTime * 0.9 + ph * 5.0 ) * 0.6, cos( uTime * 0.6 + ph * 4.0 ) ) * 0.10;
        } else if ( aKind < 1.5 ) {
          p.x += sin( uTime * 0.8 + ph ) * 0.12;
          p.z += cos( uTime * 0.63 + ph * 2.0 ) * 0.10;
        } else {
          p *= 1.0 + 0.06 * sin( uTime * 2.2 + ph );
        }
        vec4 mv = modelViewMatrix * vec4( p, 1.0 );
        vNear = smoothstep( 0.6, 2.2, - mv.z );
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp( aSize * uScale / max( 0.5, - mv.z ), 0.0, 64.0 );
      }`,
    fragmentShader: PARTICLE_FRAG,
  })
  guardUniforms(mat, own)
  return mat
}

// ── 统一更新与释放 ───────────────────────────────────────────────────────

export interface FumanShaderState {
  /** 秒（展示时钟，持有者自增）。 */
  time?: number
  /** 入夜进度 0..1。 */
  night?: number
  /** 全阁祈福共鸣 0..1。 */
  resonance?: number
  /** 盛典金辉 0..1。 */
  festival?: number
  /** 点精灵屏幕尺度（kit.glowScale）。 */
  scale?: number
}

/** 逐帧驱动一组福满材质：只写各自声明过的 uniform，0..1 量自动钳位。 */
export function updateFumanShaders(materials: Iterable<THREE.Material>, state: FumanShaderState): void {
  for (const m of materials) {
    if (!(m instanceof THREE.ShaderMaterial)) continue
    const u = m.uniforms
    if (state.time !== undefined && u.uTime && Number.isFinite(state.time)) u.uTime.value = state.time
    if (state.night !== undefined && u.uNight) u.uNight.value = clamp01(state.night)
    if (state.resonance !== undefined && u.uResonance) u.uResonance.value = clamp01(state.resonance)
    if (state.festival !== undefined && u.uFestival) u.uFestival.value = clamp01(state.festival)
    if (state.scale !== undefined && u.uScale && Number.isFinite(state.scale)) u.uScale.value = Math.max(1, state.scale)
  }
}

/** 彻底释放：userData.ownedTex（单张或数组）连同材质本体，零 GPU 泄漏。 */
export function disposeShaderMaterial(mat: THREE.Material): void {
  const owned = mat.userData.ownedTex as THREE.Texture | readonly THREE.Texture[] | undefined
  if (owned instanceof THREE.Texture) owned.dispose()
  else if (owned) for (const t of owned) t.dispose()
  mat.userData.ownedTex = undefined
  mat.dispose()
}
