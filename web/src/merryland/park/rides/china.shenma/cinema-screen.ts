/**
 * 神马影院（china.shenma）2.0 厅内 4D 电影奇观系统（L2 · 仅进厅/演出段显，平时 0 DC / 0△）。
 *
 * 4 个极度精炼的渲染件，彻底替换旧版 6×3 马赛克银幕，把暗沉影厅升维为东方奇幻 4D 沉浸影城：
 * 1. `china.shenma-screen`（1 DC）：微弧巨幕（11.30 × 4.08 m）+ 实时全分辨率 GLSL 东方大片着色器
 *    （五幕剧情 + 四层视差桂林象鼻山喀斯特峰林 + 漓江镜面水波 + 流动云海 + 3D 穿云光环 + 次元破壁裂隙 + 千盏天灯 + 书法标题叠层）；
 * 2. `china.shenma-beams`（1 DC）：后墙放映窗射向银幕的 Additive 体积光锥与浮尘光雾（随影片色调与喝彩脉冲实时变色）；
 * 3. `china.shenma-fx`（1 DC）：全厅 GPU 立体粒子（放映金尘 / 喝彩声浪星火 / 12 槽 GPU 轨迹飞马金羽尾焰 / 满厅孔明灯与落羽雨）；
 * 4. `china.shenma-hall-deco`（1 DC）：银幕遮幅黑边 + 台口绒裙 + 侧阶梯走道 / 侧平台 / 后梯（踏步灯 + 铜扶手）+ 顶棚藻井金纹；开演关灯（rideT 6.5–9.5 s 压暗，31–33 s 回亮）。
 */
import * as THREE from 'three'
import {Bucket, Kit} from '../../../kit.ts'
import type {ModCtx} from '../../mods/host.ts'
import {groundHeight} from '../../terrain.ts'
import type {ShowId} from './catalog.ts'
import {SHOWS} from './catalog.ts'
import {HALL_PALETTE, SHOW_THEMES} from './art-palette.ts'
import {HALL, SITE} from './layout.ts'
import {STAIR, stairFloor} from './seat.ts'

const SCREEN_W = 11.34
const SCREEN_H = 4.06
const SCREEN_Y = HALL.SY
const SCREEN_Z0 = HALL.zbi + 0.22
const SCREEN_CURVE = 0.22
const TRAIL_SLOTS = 12

export interface RingUniform {
  readonly x: number
  readonly y: number
  /** 0 = 远方初现，1 = 正好穿屏；<= 0 表示隐藏。 */
  readonly progress: number
  readonly hit: number
}

export interface CinemaUpdate {
  readonly showId: ShowId
  readonly time: number
  readonly rideT: number
  readonly actId: number
  readonly actU: number
  readonly intensity: number
  readonly portalPulse: number
  readonly steerX: number
  readonly steerY: number
  readonly steerRoll: number
  readonly steerActive: number
  readonly beatFlash: number
  readonly ringFlash: number
  readonly finaleEnergy: number
  readonly charter: boolean
  readonly rings: readonly RingUniform[]
  /** 飞马是否处于厅内飞行状态（用于推送轨迹尾焰）。 */
  readonly horseFlying: boolean
  readonly horseWorldX: number
  readonly horseWorldY: number
  readonly horseWorldZ: number
  readonly horseScale: number
  readonly dt: number
}

export interface CinemaHallHandle {
  readonly group: THREE.Group
  readonly stats: {readonly dc: number; readonly tri: number}
  /** 控制全影厅容器（巨幕常驻遮盖旧马赛克，仅随总距离隐显）。 */
  setVisible(v: boolean): void
  /** 控制进厅后才开启的特效层（体积放映光锥 / GPU 粒子 / 描金画框，厅外 0 DC）。 */
  setEffectsVisible(v: boolean): void
  setOverlay(showId: ShowId, actId: number, charter: boolean, grade?: string | null): void
  resetTrail(): void
  update(u: CinemaUpdate): void
  dispose(): void
}

/** 构造微弧巨幕几何（局部系：面向 +z 观众席，中心 (0, SCREEN_Y, SCREEN_Z0)）。 */
function buildCurvedScreen(mobile: boolean): THREE.BufferGeometry {
  const segX = mobile ? 14 : 24
  const segY = mobile ? 4 : 6
  const g = new THREE.PlaneGeometry(SCREEN_W, SCREEN_H, segX, segY)
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const nx = x / (SCREEN_W * 0.5)
    // 左右边缘优雅向前微曲，100% 遮住后方旧马赛克且形成 IMAX 包裹感
    const z = SCREEN_Z0 + nx * nx * SCREEN_CURVE
    pos.setXYZ(i, x, y + SCREEN_Y, z)
  }
  g.computeVertexNormals()
  return g
}

/** 创建 1×1 透明兜底贴图（供 Node 单测无 DOM 时使用）。 */
function makeEmptyTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1)
  t.needsUpdate = true
  return t
}

/** 绘制电影中文书法片头 / 幕次诗签 / 至尊包场烫金印记的透明叠加 Canvas。 */
function createOverlayCanvas(mobile: boolean): {
  tex: THREE.Texture
  redraw(showId: ShowId, actId: number, charter: boolean, grade?: string | null): void
  dispose(): void
} {
  if (typeof document === 'undefined') {
    const tex = makeEmptyTexture()
    return {tex, redraw() {}, dispose: () => tex.dispose()}
  }
  const w = mobile ? 512 : 1024
  const h = mobile ? 192 : 384
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.generateMipmaps = false
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter

  let lastKey = ''
  const ACT_TITLES = [
    '序幕 · 画卷初启',
    '一幕 · 烟雨漓江',
    '二幕 · 天马破壁',
    '三幕 · 九霄穿云',
    '终幕 · 万灯满堂彩',
  ] as const

  const redraw = (showId: ShowId, actId: number, charter: boolean, grade?: string | null) => {
    const key = `${showId}|${actId}|${charter ? 1 : 0}|${grade ?? ''}`
    if (key === lastKey || !ctx) return
    lastKey = key
    ctx.clearRect(0, 0, w, h)
    const meta = SHOWS.find(s => s.id === showId) ?? (SHOWS[0] as (typeof SHOWS)[number])
    const sc = w / 1024

    // 顶部极细电影宽银幕描金装饰线（仅序幕与终幕显现）
    if (actId === 0 || actId === 4) {
      ctx.save()
      // 顶部与底部安全框线（留足 16% 左右安全边距，绝不裁字）
      ctx.strokeStyle = 'rgba(242, 206, 128, 0.52)'
      ctx.lineWidth = 2 * sc
      ctx.beginPath()
      ctx.moveTo(164 * sc, 56 * sc)
      ctx.lineTo(860 * sc, 56 * sc)
      ctx.moveTo(164 * sc, 328 * sc)
      ctx.lineTo(860 * sc, 328 * sc)
      ctx.stroke()

      // 电影正中大标题（紧凑安全字号，任意视角 100% 完整）
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.shadowColor = 'rgba(8, 14, 28, 0.92)'
      ctx.shadowBlur = 16 * sc
      ctx.fillStyle = '#fff6e0'
      ctx.font = `700 ${Math.round(42 * sc)}px "Hiragino Sans GB","PingFang SC","Songti SC",serif`
      ctx.fillText(actId === 0 ? meta.title : grade ? `满堂彩 · ${grade} 典藏` : '万灯归江 · 谢幕', w * 0.5, 162 * sc)

      // 诗意副题
      ctx.fillStyle = '#ecd088'
      ctx.font = `500 ${Math.round(19 * sc)}px "Hiragino Sans GB","PingFang SC",sans-serif`
      ctx.fillText(meta.poem, w * 0.5, 220 * sc)

      // 右侧朱砂方印（收进安全区内）
      const sx = 720 * sc
      const sy = 136 * sc
      const ss = 46 * sc
      ctx.shadowBlur = 0
      ctx.fillStyle = '#cf3a2b'
      ctx.fillRect(sx, sy, ss, ss)
      ctx.strokeStyle = '#f7edd5'
      ctx.lineWidth = 2.2 * sc
      ctx.strokeRect(sx + 3 * sc, sy + 3 * sc, ss - 6 * sc, ss - 6 * sc)
      ctx.fillStyle = '#fff7e6'
      ctx.font = `700 ${Math.round(25 * sc)}px "Hiragino Sans GB","PingFang SC",serif`
      ctx.fillText(meta.seal, sx + ss * 0.5, sy + ss * 0.52)

      // 至尊包场烫金印记
      if (charter) {
        ctx.fillStyle = 'rgba(28, 43, 85, 0.88)'
        ctx.fillRect(366 * sc, 266 * sc, 292 * sc, 36 * sc)
        ctx.strokeStyle = '#f2ca6b'
        ctx.lineWidth = 2 * sc
        ctx.strokeRect(368 * sc, 268 * sc, 288 * sc, 32 * sc)
        ctx.fillStyle = '#ffe9a8'
        ctx.font = `700 ${Math.round(17 * sc)}px "Hiragino Sans GB","PingFang SC",sans-serif`
        ctx.fillText('贵宾尊享 · 天马至尊包场', w * 0.5, 285 * sc)
      }
      ctx.restore()
    } else {
      // 幕间左上安全区诗签（带深蓝半透明暗衬，永不被明亮光环吞字）
      ctx.save()
      const label = ACT_TITLES[actId] ?? ''
      ctx.font = `700 ${Math.round(20 * sc)}px "Hiragino Sans GB","PingFang SC",sans-serif`
      const tw = ctx.measureText(label).width
      ctx.fillStyle = 'rgba(12, 20, 42, 0.72)'
      ctx.fillRect(40 * sc, 24 * sc, tw + 28 * sc, 34 * sc)
      ctx.strokeStyle = 'rgba(226, 184, 96, 0.65)'
      ctx.lineWidth = 1.5 * sc
      ctx.strokeRect(40 * sc, 24 * sc, tw + 28 * sc, 34 * sc)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#fff5dc'
      ctx.fillText(label, 54 * sc, 42 * sc)
      if (charter) {
        const cl = '至尊包场 · 典藏盛典'
        ctx.font = `700 ${Math.round(17 * sc)}px "Hiragino Sans GB","PingFang SC",sans-serif`
        const cw = ctx.measureText(cl).width
        const rx = (1024 - 40) * sc - (cw + 26 * sc)
        ctx.fillStyle = 'rgba(12, 20, 42, 0.76)'
        ctx.fillRect(rx, 24 * sc, cw + 26 * sc, 34 * sc)
        ctx.strokeStyle = '#f2ca6b'
        ctx.strokeRect(rx, 24 * sc, cw + 26 * sc, 34 * sc)
        ctx.textAlign = 'right'
        ctx.fillStyle = '#ffe9a8'
        ctx.fillText(cl, (1024 - 53) * sc, 42 * sc)
      }
      ctx.restore()
    }
    tex.needsUpdate = true
  }

  redraw('lijiang', 0, false, null)
  return {tex, redraw, dispose: () => tex.dispose()}
}

// ── 巨幕实时东方奇幻大片 GLSL ───────────────────────────────────────────────

const SCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const SCREEN_FRAG = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uRideT;
uniform float uActId;
uniform float uActU;
uniform float uIntensity;
uniform float uPortal;
uniform float uBeatFlash;
uniform float uRingFlash;
uniform float uFinale;
uniform float uCharter;
uniform vec3 uSteer; // (x, y, roll)
uniform float uSteerOn;
uniform vec4 uRing0; // (x, y, progress, hit)
uniform vec4 uRing1;
uniform vec4 uRing2;
uniform sampler2D uOverlay;
uniform float uOverlayAlpha;

uniform vec3 uSkyTop;
uniform vec3 uSkyMid;
uniform vec3 uSkyHor;
uniform vec3 uMtnFar;
uniform vec3 uMtnMid;
uniform vec3 uMtnNear;
uniform vec3 uWaterDeep;
uniform vec3 uWaterSpec;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform vec3 uAccent;
uniform vec3 uAccentHot;

varying vec2 vUv;

float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.52;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = m * p * 2.02 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}

// 桂林喀斯特独立奇峰轮廓（圆顶陡崖，绝不像锯齿折线）
float karstHeight(float x, float freq, float seed) {
  float k = x * freq + seed;
  float id = floor(k);
  float f = fract(k) - 0.5;
  float r = h21(vec2(id, seed));
  float w = 0.22 + 0.22 * h21(vec2(id + 13.0, seed));
  float peak = exp(-(f * f) / (w * w)) * (0.45 + 0.55 * r);
  // 邻峰叠加平滑山谷
  float idL = id - 1.0;
  float fL = f + 1.0;
  float peakL = exp(-(fL * fL) / 0.14) * (0.35 + 0.5 * h21(vec2(idL, seed)));
  float idR = id + 1.0;
  float fR = f - 1.0;
  float peakR = exp(-(fR * fR) / 0.14) * (0.35 + 0.5 * h21(vec2(idR, seed)));
  return max(peak, max(peakL, peakR));
}

// 桂林标志象鼻山剪影（放大清晰比例 + 通透水月洞圆拱）
float elephantHill(vec2 p) {
  vec2 q = p - vec2(0.42, 0.0);
  float body = exp(-pow(q.x * 2.1, 2.0)) * 0.34 + exp(-pow((q.x + 0.22) * 4.0, 2.0)) * 0.23;
  float sil = smoothstep(body + 0.006, body - 0.005, q.y) * step(0.0, q.y);
  // 水月洞拱门镂空（透出明亮江面天光，辨识度拉满）
  float arch = length((q - vec2(-0.14, 0.055)) * vec2(1.0, 1.3));
  float hole = smoothstep(0.064, 0.074, arch);
  return sil * hole;
}

// 祥云穿云光环绘制（3D 透视放大逼近）
vec3 drawRing(vec2 p, vec4 ring, vec3 accent, vec3 hot) {
  if (ring.z <= 0.02 || ring.z > 1.12) return vec3(0.0);
  float z = ring.z;
  float scale = mix(0.06, 0.34, z * z);
  vec2 c = vec2(ring.x * 0.96, ring.y * 0.72) * mix(0.45, 1.0, z);
  vec2 d = p - c;
  float dist = length(d);
  float ang = atan(d.y, d.x);
  // 祥云花瓣微弧外圈
  float r = scale * (1.0 + 0.055 * sin(ang * 8.0 + uTime * 3.0));
  float rim = exp(-pow((dist - r) / (0.012 + 0.014 * z), 2.0));
  float inner = exp(-pow((dist - r * 0.78) / 0.008, 2.0)) * 0.55;
  float alpha = smoothstep(0.02, 0.22, z) * (1.0 - smoothstep(0.96, 1.12, z));
  vec3 col = mix(accent, hot, 0.45 + 0.55 * ring.w);
  return col * (rim * 1.15 + inner) * alpha;
}

// 银幕内飞驰天马剪影（序幕与破壁前从画卷深处冲出）
float pegasusSilhouette(vec2 p, float t) {
  float flap = sin(t * 9.5);
  // 身体与扬颈
  float body = smoothstep(0.075, 0.062, length((p - vec2(0.0, 0.0)) * vec2(0.75, 1.45)));
  float neck = smoothstep(0.05, 0.038, length((p - vec2(0.08, 0.055)) * vec2(1.4, 0.9)));
  float head = smoothstep(0.038, 0.028, length((p - vec2(0.125, 0.095)) * vec2(0.95, 1.3)));
  // 展翅弧线
  vec2 wl = p - vec2(-0.02, 0.035);
  float wingCurve = wl.y - (0.04 + flap * 0.045) * sin(clamp((-wl.x) * 6.5, 0.0, 3.14));
  float wing = smoothstep(0.055, 0.025, abs(wingCurve)) * smoothstep(0.04, -0.02, wl.x) * smoothstep(-0.26, -0.14, wl.x);
  // 飘尾
  vec2 tl = p - vec2(-0.09, -0.005);
  float tail = smoothstep(0.026, 0.012, abs(tl.y - 0.02 * sin(tl.x * 22.0 + t * 8.0))) * smoothstep(0.01, -0.02, tl.x) * smoothstep(-0.18, -0.10, tl.x);
  return clamp(max(max(body, neck), max(head, max(wing, tail))), 0.0, 1.0);
}

void main() {
  // 宽银幕归一化坐标（保持画面比例不拉伸）
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * vec2(2.78, 1.0);

  // 玩家御风压弯带来的电影运镜微倾与平移
  float roll = -uSteer.z * 0.22;
  float cr = cos(roll);
  float sr = sin(roll);
  vec2 camP = mat2(cr, -sr, sr, cr) * p;
  camP.x -= uSteer.x * 0.24;
  camP.y -= uSteer.y * 0.12;

  float speed = mix(0.18, 0.85, uIntensity);
  float travel = uRideT * speed + uTime * 0.06;
  float horizon = -0.06 - uSteer.y * 0.08 + 0.03 * sin(uRideT * 0.25);

  // ── 1. 东方天穹与日月光轮 ──
  float skyT = clamp((camP.y - horizon) * 1.45, 0.0, 1.0);
  vec3 sky = mix(uSkyHor, uSkyMid, smoothstep(0.0, 0.45, skyT));
  sky = mix(sky, uSkyTop, smoothstep(0.35, 1.0, skyT));
  // 宣纸微肌理（低频温和，杜绝 AI 塑料平整梯度）
  float paper = (fbm(uv * vec2(16.0, 6.0)) - 0.5) * 0.045;
  sky += paper;

  // 日轮 / 满月 + 主题适配光晕（冷蓝夜空用银白冰蓝月华，绝不给深蓝夜空打暖黄光晕致蓝+黄变泥黄！）
  vec2 sunPos = vec2(-0.22 - uSteer.x * 0.10, horizon + 0.28 + 0.03 * sin(uRideT * 0.2));
  float sd = length(camP - sunPos);
  float isCoolNight = smoothstep(0.06, 0.16, uSkyTop.b - uSkyTop.r);
  vec3 discCol = mix(uAccentHot, vec3(0.90, 0.96, 1.0), isCoolNight);
  vec3 haloCol = mix(uAccent, uWaterSpec, isCoolNight);
  float sunDisc = smoothstep(0.072, 0.062, sd);
  float sunHalo = exp(-sd * 8.5) * 0.24 + exp(-sd * 3.8) * 0.06;
  sky += discCol * sunDisc * 0.72 + haloCol * sunHalo * (0.58 + uBeatFlash * 0.16);

  // ── 2. 星海流光（在三幕/终幕或夜映/赤焰更璀璨） ──
  float starMask = smoothstep(0.18, 0.65, skyT) * (0.35 + 0.65 * max(uFinale, uIntensity));
  vec2 sg = floor(camP * vec2(26.0, 26.0));
  float sh = h21(sg);
  if (sh > 0.945) {
    vec2 sf = fract(camP * vec2(26.0, 26.0)) - 0.5;
    float tw = 0.55 + 0.45 * sin(uTime * 4.2 + sh * 60.0);
    sky += uAccentHot * smoothstep(0.18, 0.0, length(sf)) * tw * starMask * 0.85;
  }

  // ── 3. 四层视差桂林喀斯特山水 + 象鼻山标志剪影 ──
  vec3 col = sky;
  float hFar = karstHeight(camP.x + travel * 0.14, 0.95, 3.1) * 0.34;
  float mFar = smoothstep(horizon + hFar + 0.008, horizon + hFar - 0.006, camP.y) * step(horizon, camP.y);
  // 远山云岚淡出
  float mistFar = smoothstep(horizon, horizon + 0.14, camP.y);
  col = mix(col, mix(uSkyHor, uMtnFar, 0.45 + 0.55 * mistFar), mFar);

  float hMid = karstHeight(camP.x + travel * 0.32, 1.25, 11.7) * 0.29;
  float mMid = smoothstep(horizon + hMid + 0.007, horizon + hMid - 0.005, camP.y) * step(horizon, camP.y);
  // 山脊逆金边
  float rimMid = smoothstep(0.018, 0.0, abs(camP.y - (horizon + hMid))) * step(horizon + 0.02, camP.y);
  vec3 midCol = mix(uSkyHor * 0.85, uMtnMid, smoothstep(horizon, horizon + 0.11, camP.y)) + uAccent * rimMid * 0.32;
  col = mix(col, midCol, mMid);

  // 标志性象鼻山（清晰深翠墨影，透亮水月洞在黄金分割位一眼辨认）
  vec2 eleP = vec2(camP.x + sin(uRideT * 0.12) * 0.18, camP.y - horizon);
  float ele = elephantHill(eleP);
  col = mix(col, uMtnNear * 0.85, ele * 0.96);

  // 近景青绿峰林（高潮穿梭速度极强）
  float hNear = karstHeight(camP.x + travel * 0.68, 1.55, 29.4) * 0.22;
  // 中央江道开阔，峰林主要在两侧掠过，构图纵深感炸裂
  hNear *= smoothstep(0.18, 0.88, abs(camP.x));
  float mNear = smoothstep(horizon + hNear + 0.006, horizon + hNear - 0.004, camP.y) * step(horizon, camP.y);
  col = mix(col, uMtnNear, mNear * 0.94);

  // ── 4. 漓江镜面水波倒影 ──
  if (camP.y < horizon) {
    float wy = horizon - camP.y;
    float persp = 1.0 / max(0.06, wy + 0.08);
    float ripple = sin(camP.x * 18.0 + persp * 3.6 - uTime * 3.4) * 0.014 * (0.4 + wy);
    float ripple2 = fbm(vec2(camP.x * 5.0 + ripple * 12.0, persp * 1.4 - travel * 1.8));
    // 倒影山色 + 日月金鳞
    float reflMtn = karstHeight(camP.x + ripple + travel * 0.32, 1.25, 11.7) * 0.24;
    float inRefl = smoothstep(reflMtn + 0.02, reflMtn - 0.02, wy);
    vec3 water = mix(uWaterDeep, uSkyMid * 0.65, exp(-wy * 3.2));
    water = mix(water, uMtnMid * 0.55, inRefl * 0.52);
    // 粼粼金银波路径（克制高光防过曝）
    float glints = exp(-pow((camP.x - sunPos.x + ripple * 2.2) / (0.14 + wy * 0.55), 2.0));
    float sparkle = smoothstep(0.60, 0.86, ripple2) * glints;
    water += uWaterSpec * (glints * 0.16 + sparkle * 0.55) * (0.85 + uBeatFlash * 0.25);
    col = water;
  }

  // ── 5. 流动体积云海与御风穿云速度感 ──
  vec2 cloudUv = vec2(camP.x * 1.6 + travel * 0.55, (camP.y - horizon) * 3.8);
  float cNoise = fbm(cloudUv);
  float cloudBand = exp(-pow((camP.y - horizon - 0.04) * 5.2, 2.0));
  float cloudAlpha = smoothstep(0.42, 0.78, cNoise) * cloudBand * 0.68;
  vec3 cloudCol = mix(uCloudShade, uCloudLit, smoothstep(0.42, 0.76, cNoise + 0.12));
  col = mix(col, cloudCol, cloudAlpha);

  // ── 6. 银幕内飞驰天马剪影（序幕到二幕破壁前从远方疾驰逼近） ──
  float horseApproach = smoothstep(3.0, 14.3, uRideT) * (1.0 - smoothstep(14.5, 15.2, uRideT));
  if (horseApproach > 0.01) {
    float hs = mix(0.28, 1.45, horseApproach * horseApproach);
    vec2 hp = (camP - vec2(-0.35 * (1.0 - horseApproach), horizon + 0.18 + 0.05 * sin(uTime * 3.0))) / hs;
    float sil = pegasusSilhouette(hp, uTime);
    vec3 hCol = mix(uAccent, uAccentHot, 0.65 + 0.35 * horseApproach);
    col = mix(col, hCol * 1.15, sil * 0.92);
    col += uAccentHot * exp(-length(hp) * 3.2) * horseApproach * 0.35;
  }

  // ── 7. 御风穿云金色祥云光环 + 领航神马光迹（三幕核心互动可视化） ──
  if (uSteerOn > 0.01) {
    vec3 ringsCol = drawRing(p, uRing0, uAccent, uAccentHot)
                  + drawRing(p, uRing1, uAccent, uAccentHot)
                  + drawRing(p, uRing2, uAccent, uAccentHot);
    col += ringsCol * uSteerOn;
    // 领航御风金翼光标（精致双羽弧，随 WASD 丝滑跟手，与光环落点 1:1 对齐）
    vec2 cur = vec2(uSteer.x * 0.96, uSteer.y * 0.72);
    vec2 cd = p - cur;
    float wingMark = exp(-pow((abs(cd.x) - 0.055) * 34.0, 2.0)) * exp(-pow((cd.y - abs(cd.x) * 0.35) * 44.0, 2.0));
    float centerDot = exp(-length(cd) * 36.0);
    col += uAccentHot * (wingMark * 0.72 + centerDot * 0.95) * uSteerOn;
  }

  // ── 8. 千盏孔明灯升空（终幕 & 满堂彩核心奇观） ──
  float lanternAmt = max(uFinale, smoothstep(27.0, 31.0, uRideT) * 0.85);
  if (lanternAmt > 0.02) {
    // 14 盏精致晶莹孔明灯（紧致暖橙灯芯 + 克制外晕，绝不把深蓝月夜四沿洗成泥黄灰雾）
    for (int i = 0; i < 14; i++) {
      float fi = float(i);
      float lx = (h21(vec2(fi, 7.3)) - 0.5) * 2.15 + 0.04 * sin(uTime * 0.9 + fi * 2.1);
      float ly = fract(h21(vec2(fi, 19.1)) + uTime * (0.04 + 0.028 * h21(vec2(fi, 3.7)))) * 0.88 - 0.36;
      float ld = length((p - vec2(lx, ly)) * vec2(1.25, 0.78));
      float sz = mix(0.011, 0.020, h21(vec2(fi, 31.2)));
      float glowL = exp(-ld / (sz * 1.05)) * 0.20 + smoothstep(sz, sz * 0.32, ld) * 0.82;
      col += mix(vec3(0.95, 0.48, 0.12), vec3(1.0, 0.90, 0.62), smoothstep(sz * 1.1, 0.0, ld)) * glowL * lanternAmt * 0.55;
    }
  }

  // ── 9. 次元破壁金墨裂隙（克制光焰峰值，保留清晰山水与天马层次） ──
  if (uPortal > 0.01) {
    float pd = length(p * vec2(0.82, 1.0));
    float ang = atan(p.y, p.x);
    float ringR = mix(0.05, 0.78, uPortal);
    float shock = exp(-pow((pd - ringR) * 16.0, 2.0)) * (1.0 - uPortal * 0.35);
    float rays = pow(max(0.0, 0.5 + 0.5 * cos(ang * 12.0 + uTime * 5.0)), 4.0) * exp(-pd * 3.4);
    float core = exp(-pd * 6.0) * sin(uPortal * 3.14159);
    col += uAccentHot * (shock * 0.65 + rays * 0.25 + core * 0.55) * uPortal;
  }

  // ── 10. 喝彩共振金环波 & 穿云冲刺速度光（严禁全屏铺黄染色污染夜空！） ──
  if (uBeatFlash > 0.01) {
    float br = (1.0 - uBeatFlash) * 1.35;
    float wave = exp(-pow((length(p) - br) * 16.0, 2.0)) * uBeatFlash;
    col += uAccentHot * wave * 0.55;
  }
  if (uRingFlash > 0.01) {
    float rAng = atan(p.y, p.x);
    float streak = pow(0.5 + 0.5 * cos(rAng * 24.0 + uTime * 8.0), 4.0);
    float edge = smoothstep(0.95, 1.48, length(p)) * streak;
    col += uAccentHot * edge * uRingFlash * 0.28;
  }

  // 至尊包场：仅 0.7% 宽锐利鎏金细内描边，绝不铺脏黄雾边污染黑曜/月夜纯净度
  if (uCharter > 0.5) {
    float bx = abs(uv.x - 0.5);
    float by = abs(uv.y - 0.5);
    float lineX = smoothstep(0.004, 0.0, abs(bx - 0.486)) * step(by, 0.478);
    float lineY = smoothstep(0.006, 0.0, abs(by - 0.476)) * step(bx, 0.488);
    float crisp = max(lineX, lineY);
    col = mix(col, vec3(0.95, 0.81, 0.48), crisp * 0.78);
  }

  // ── 11. 电影级纯净冷深暗角与帷幕开合（四沿压向主题深色，绝不发泥黄） ──
  float edgeDist = dot((uv - 0.5) * vec2(1.22, 1.32), (uv - 0.5) * vec2(1.22, 1.32));
  float edgeDark = smoothstep(0.22, 0.78, edgeDist);
  col = mix(col, uSkyTop * 0.42, edgeDark * 0.58);
  // 序幕开场帷幕缓启（0..2.2s）
  float curtain = smoothstep(0.0, 2.2, uRideT);
  float openMask = smoothstep(curtain * 0.55 + 0.01, curtain * 0.55 - 0.04, abs(uv.x - 0.5));
  col *= mix(0.22, 1.0, max(openMask, smoothstep(2.0, 3.0, uRideT)));

  // ── 12. 书法标题 / 诗签 / 包场印记叠层 + 电影胶片防过曝色调映射 ──
  col = col / (vec3(1.0) + col * 0.42);
  vec4 ov = texture2D(uOverlay, uv);
  col = mix(col, ov.rgb, ov.a * uOverlayAlpha);
  gl_FragColor = vec4(min(col, vec3(0.96)), 1.0);
}
`

// ── 体积放映光锥 GLSL（从后墙放映窗斜射巨幕 + 中轴天窗柔光束） ──────────────

function buildBeamGeometry(): THREE.BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const side: number[] = []

  const addQuad = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    s: number,
  ) => {
    const pts = [a, b, c, a, c, d] as const
    const uvs = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ] as const
    for (let i = 0; i < 6; i++) {
      const [px, py, pz] = pts[i] as readonly [number, number, number]
      const [pu, pv] = uvs[i] as readonly [number, number]
      pos.push(px, py, pz)
      uv.push(pu, pv)
      side.push(s)
    }
  }

  // 主放映窗光锥（起点 = 片区后墙放映窗 (-2.5, 5.9, 4.98)，终点 = 巨幕四周）
  const ox = -2.5
  const oy = HALL.Y0 + 5.0
  const oz = HALL.zF - 0.42
  const sw = SCREEN_W * 0.48
  const sh = SCREEN_H * 0.44
  const sz = SCREEN_Z0 + 0.35
  const tl: [number, number, number] = [-sw, SCREEN_Y + sh, sz]
  const tr: [number, number, number] = [sw, SCREEN_Y + sh, sz]
  const br: [number, number, number] = [sw, SCREEN_Y - sh, sz]
  const bl: [number, number, number] = [-sw, SCREEN_Y - sh, sz]
  const pTL: [number, number, number] = [ox - 0.36, oy + 0.16, oz]
  const pTR: [number, number, number] = [ox + 0.36, oy + 0.16, oz]
  const pBR: [number, number, number] = [ox + 0.36, oy - 0.16, oz]
  const pBL: [number, number, number] = [ox - 0.36, oy - 0.16, oz]

  // 四棱锥外罩 + 两条交叉中轴体片（任意角度看都有厚重体积感！）
  addQuad(pTL, pTR, tr, tl, 1.0)
  addQuad(pBL, pBR, br, bl, 0.7)
  addQuad(pTL, pBL, bl, tl, 0.85)
  addQuad(pTR, pBR, br, tr, 0.85)
  addQuad([ox, oy + 0.16, oz], [ox, oy - 0.16, oz], [0, SCREEN_Y - sh, sz], [0, SCREEN_Y + sh, sz], 0.9)
  addQuad([ox - 0.36, oy, oz], [ox + 0.36, oy, oz], [sw, SCREEN_Y, sz], [-sw, SCREEN_Y, sz], 0.9)

  // 舞台前银幕漫射柔光片（让舞台与红幕泛起电影屏幕反光）
  addQuad(
    [-6.0, HALL.Y0 + 0.65, sz + 0.12],
    [6.0, HALL.Y0 + 0.65, sz + 0.12],
    [6.6, HALL.Y0 + 0.65, sz + 2.4],
    [-6.6, HALL.Y0 + 0.65, sz + 2.4],
    0.55,
  )

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('aWeight', new THREE.Float32BufferAttribute(side, 1))
  return g
}

const BEAM_VERT = /* glsl */ `
attribute float aWeight;
varying vec2 vUv;
varying float vWeight;
void main() {
  vUv = uv;
  vWeight = aWeight;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const BEAM_FRAG = /* glsl */ `
precision mediump float;
uniform float uTime;
uniform vec3 uTint;
uniform float uEnergy;
varying vec2 vUv;
varying float vWeight;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  // 横向柔边（边缘归零，彻底消除几何棱角）
  float across = sin(vUv.x * 3.1415926);
  across = pow(max(0.0, across), 1.85);
  // 沿光线方向柔和衰减（放映口浓、银幕端散）
  float along = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
  // 流动光尘噪波
  float dust = 0.72 + 0.28 * noise(vec2(vUv.x * 5.0 + uTime * 0.08, vUv.y * 4.0 - uTime * 0.28));
  float alpha = across * along * dust * vWeight * (0.046 + uEnergy * 0.036);
  gl_FragColor = vec4(uTint * (0.85 + uEnergy * 0.32), alpha);
}
`

// ── GPU 立体粒子系统（1 DC · 光尘 / 喝彩星火 / 飞马轨迹金羽尾焰 / 满厅孔明灯） ──

function buildFxGeometry(mobile: boolean): THREE.BufferGeometry {
  const nDust = mobile ? 60 : 140
  const nCheer = mobile ? 70 : 160
  const nTrail = mobile ? 60 : 150
  const nLantern = mobile ? 90 : 190
  const total = nDust + nCheer + nTrail + nLantern

  const pos = new Float32Array(total * 3)
  const seed = new Float32Array(total * 4) // (kind, phase, size, rand)
  let s = 0x91e7a
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  let idx = 0
  const push = (x: number, y: number, z: number, kind: number, phase: number, size: number) => {
    pos[idx * 3] = x
    pos[idx * 3 + 1] = y
    pos[idx * 3 + 2] = z
    seed[idx * 4] = kind
    seed[idx * 4 + 1] = phase
    seed[idx * 4 + 2] = size
    seed[idx * 4 + 3] = rnd()
    idx++
  }

  // kind 0: 放映光束金尘（影厅局部系）
  for (let i = 0; i < nDust; i++) {
    push((rnd() - 0.5) * 12.5, HALL.Y0 + 1.2 + rnd() * 4.6, HALL.zbi + 0.9 + rnd() * 11.2, 0, rnd(), 2.2 + rnd() * 2.8)
  }
  // kind 1: 喝彩声浪 & 观众席祈福星火
  for (let i = 0; i < nCheer; i++) {
    push((rnd() - 0.5) * 12.2, HALL.Y0 + 0.9 + rnd() * 1.4, -2.2 + rnd() * 6.2, 1, rnd(), 4.5 + rnd() * 4.5)
  }
  // kind 2: 神马翼尖金羽轨迹尾焰（由 uTrail[12] 驱动）
  for (let i = 0; i < nTrail; i++) {
    push((rnd() - 0.5) * 1.2, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.8, 2, i / nTrail, 5.2 + rnd() * 5.0)
  }
  // kind 3: 终幕与高潮满厅孔明灯与落羽星雨
  for (let i = 0; i < nLantern; i++) {
    push((rnd() - 0.5) * 14.5, HALL.Y0 + 0.8 + rnd() * 5.0, HALL.zbi + 1.2 + rnd() * 11.0, 3, rnd(), 6.5 + rnd() * 7.5)
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, HALL.SY, -1.5), 18)
  return g
}

const FX_VERT = /* glsl */ `
attribute vec4 aSeed; // (kind, phase, size, rand)
uniform float uTime;
uniform float uBeatFlash;
uniform float uFinale;
uniform float uTrailActive;
uniform float uScalePx;
uniform vec4 uTrail[${TRAIL_SLOTS}]; // 局部空间轨迹点 (lx, ly, lz, horseScale)

varying float vKind;
varying float vAlpha;
varying float vRand;

void main() {
  float kind = aSeed.x;
  float ph = aSeed.y;
  float sz = aSeed.z;
  float rn = aSeed.w;
  vKind = kind;
  vRand = rn;

  vec3 p = position;
  float alpha = 0.0;

  if (kind < 0.5) {
    // 0: 光束微尘
    p.x += sin(uTime * 0.45 + ph * 18.0) * 0.35;
    p.y += sin(uTime * 0.32 + rn * 24.0) * 0.25;
    p.z += cos(uTime * 0.38 + ph * 14.0) * 0.3;
    alpha = 0.32 + 0.25 * sin(uTime * 2.2 + ph * 20.0);
  } else if (kind < 1.5) {
    // 1: 喝彩声浪升腾星火
    float rise = (1.0 - uBeatFlash) * (1.8 + rn * 2.8);
    p.y += rise;
    p.x += sin(uTime * 4.5 + ph * 16.0) * 0.28 * (1.0 - uBeatFlash);
    p.z -= (1.0 - uBeatFlash) * 1.4;
    alpha = uBeatFlash * smoothstep(0.0, 0.25, uBeatFlash) * (0.6 + 0.4 * rn);
    sz *= 0.8 + 0.7 * uBeatFlash;
  } else if (kind < 2.5) {
    // 2: 神马翼尖金羽尾焰（沿 uTrail 环形采样）
    float ft = ph * float(${TRAIL_SLOTS - 1});
    int idx = int(floor(ft));
    vec4 tp = uTrail[0];
    for (int k = 1; k < ${TRAIL_SLOTS}; k++) {
      if (k == idx) tp = uTrail[k];
    }
    float spread = 0.22 + ph * 1.15;
    float wingSide = rn > 0.5 ? 1.0 : -1.0;
    vec3 jitter = vec3(
      wingSide * (0.45 + 0.65 * rn) * tp.w + sin(uTime * 6.0 + ph * 25.0) * spread * 0.45,
      position.y * spread - ph * 0.55,
      position.z * spread
    );
    p = tp.xyz + jitter;
    alpha = uTrailActive * (1.0 - ph) * (1.0 - ph) * 0.95;
    sz *= mix(1.3, 0.45, ph);
  } else {
    // 3: 终幕满厅升腾孔明灯与落羽雨
    float loopY = fract(ph + uTime * (0.065 + 0.055 * rn));
    p.y = ${HALL.Y0.toFixed(2)} + 0.9 + loopY * 4.9;
    p.x += sin(uTime * 0.9 + rn * 22.0) * 0.45;
    p.z += cos(uTime * 0.7 + ph * 18.0) * 0.35;
    float env = sin(loopY * 3.14159);
    alpha = uFinale * env * 0.62;
  }

  vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = max(1.8, -mv.z);
  float maxPx = kind > 2.5 ? 13.5 : 18.0;
  gl_PointSize = clamp((sz * uScalePx) / dist, 1.5, maxPx) * step(0.015, alpha);
}
`

const FX_FRAG = /* glsl */ `
precision mediump float;
uniform vec3 uTint;
uniform vec3 uHot;
varying float vKind;
varying float vAlpha;
varying float vRand;

void main() {
  if (vAlpha < 0.015) discard;
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;

  float core = 0.0;
  vec3 col = mix(uTint, uHot, vRand * 0.65);

  if (vKind > 2.5) {
    // 孔明灯精致灯笼轮廓（锐利橘金小灯芯 + 极克制微晕，绝不洗脏深蓝月夜四沿）
    vec2 lc = vec2(c.x * 1.55, c.y);
    float body = smoothstep(0.28, 0.10, length(lc));
    float halo = exp(-d * 11.5) * 0.14;
    core = body + halo;
    col = mix(vec3(0.96, 0.46, 0.10), vec3(1.0, 0.90, 0.62), body);
  } else {
    // 星芒流光点
    float star = exp(-d * 6.5) + exp(-abs(c.x) * 14.0) * exp(-abs(c.y) * 5.0) * 0.45 + exp(-abs(c.y) * 14.0) * exp(-abs(c.x) * 5.0) * 0.45;
    core = star * (1.0 - smoothstep(0.36, 0.5, d));
  }
  gl_FragColor = vec4(col, vAlpha * clamp(core, 0.0, 1.0));
}
`

// ── 影厅遮幅黑边 + 台口绒裙 + 走道暖地灯（1 DC） ──────────────────────────────

/** 影厅陈设自发光：散场 / 进场亮度、开演关灯后亮度。 */
const DECO_LIT = 0.52
const DECO_DIM = 0.1

function buildHallDeco(ctx: ModCtx, mobile: boolean): {mesh: THREE.Mesh | null; tri: number} {
  const b = new Bucket()
  const k = new Kit(b)
  const zFrame = SCREEN_Z0 + 0.36
  const hw = SCREEN_W * 0.5 + 0.16
  const hh = SCREEN_H * 0.5 + 0.12

  // 银幕遮幅黑边（真影院的哑光黑框，压住画面边缘）+ 一道细古铜线；左右遮光绒幕翼板封到内侧墙 ±8.64，不透外墙
  const MASK = 0x0b0a0c
  const LINE = 0x8a6a34
  k.box(MASK, SCREEN_W + 0.5, 0.2, 0.08, 0, SCREEN_Y + hh + 0.04, zFrame)
  k.box(MASK, SCREEN_W + 0.5, 0.2, 0.08, 0, SCREEN_Y - hh - 0.04, zFrame)
  k.box(LINE, SCREEN_W + 0.5, 0.022, 0.1, 0, SCREEN_Y + hh + 0.15, zFrame)
  k.box(LINE, SCREEN_W + 0.5, 0.022, 0.1, 0, SCREEN_Y - hh - 0.15, zFrame)
  for (const sx of [-1, 1] as const) {
    k.box(0x2a090c, 2.75, 5.55, 0.14, sx * 7.28, HALL.Y0 + 2.78, HALL.zbi + 0.24)
    k.box(MASK, 0.2, SCREEN_H + 0.48, 0.08, sx * (hw + 0.04), SCREEN_Y, zFrame)
    k.box(LINE, 0.022, SCREEN_H + 0.52, 0.1, sx * (hw + 0.15), SCREEN_Y, zFrame)
  }
  // 台口绒裙：盖住舞台黑立面（台高 0.6、台口 z = zbi + 1.4），上沿接片区那道金线；桌面加暗褶
  const zA = HALL.zbi + 1.42
  k.box(0x3a0c10, 14, 0.56, 0.03, 0, HALL.Y0 + 0.3, zA)
  if (!mobile) for (let i = 0; i < 14; i++) k.box(0x2a080b, 0.12, 0.54, 0.04, -6.5 + i, HALL.Y0 + 0.3, zA + 0.005)

  // 侧阶梯走道 + 侧平台 + 后梯（seat.ts STAIR 同一组数，进出场走位一级级踩在上面）：台阶同座排立面暗色，
  // 每级前沿一道暖琥珀踏步灯（暗场认路，只是一片朝上的面），外沿 / 后沿铜扶手高 0.9 m
  const STEP = 0x2a2226
  const NOSE = HALL_PALETTE.lanternWarm
  // 扶手用暗铜（自发光材质下 brassGold 整根发亮，像塑料黄管），踏步灯才是亮的
  const RAIL = 0x6b5128
  const RH = 0.9
  const sw = STAIR.ax1 - STAIR.ax0
  const ld = STAIR.lz1 - STAIR.lz0
  const bw = (STAIR.ax0 - STAIR.bx0) / STAIR.bsteps
  const bd = STAIR.bz1 - STAIR.bz0
  const bz = (STAIR.bz0 + STAIR.bz1) / 2
  const up = -Math.PI / 2
  for (const sx of [-1, 1] as const) {
    const cx = sx * STAIR.ax
    for (let i = 1; i <= STAIR.treads; i++) {
      const z0 = STAIR.z0 + i * STAIR.tread
      const top = i * STAIR.rise
      k.block(STEP, sw, top, STAIR.tread, cx, HALL.Y0, z0 + STAIR.tread / 2)
      k.plane(NOSE, sw - 0.14, 0.05, cx, HALL.Y0 + top + 0.004, z0 + 0.03, 0, up)
    }
    k.block(STEP, sw, STAIR.lh, ld, cx, HALL.Y0, (STAIR.lz0 + STAIR.lz1) / 2)
    k.plane(NOSE, sw - 0.14, 0.05, cx, HALL.Y0 + STAIR.lh + 0.004, STAIR.lz0 + 0.03, 0, up)
    for (let j = 1; j <= STAIR.bsteps; j++) {
      const top = j * STAIR.rise
      k.block(STEP, bw, top, bd, sx * (STAIR.bx0 + bw * (j - 0.5)), HALL.Y0, bz)
      k.plane(NOSE, 0.05, bd - 0.14, sx * (STAIR.bx0 + bw * (j - 1) + 0.03), HALL.Y0 + top + 0.004, bz, 0, up)
    }
    // 扶手：侧阶梯走道外沿（随台阶斜上）→ 平台外沿 → 平台后沿；后梯后沿（隔开后横道）
    const xo = sx * (STAIR.ax1 - 0.04)
    const sz = STAIR.lz0 - STAIR.z0
    k.box(
      RAIL,
      0.05,
      0.05,
      Math.hypot(sz, STAIR.lh),
      xo,
      HALL.Y0 + RH + STAIR.lh / 2,
      (STAIR.z0 + STAIR.lz0) / 2,
      0,
      -Math.atan2(STAIR.lh, sz),
    )
    k.box(RAIL, 0.05, 0.05, ld, xo, HALL.Y0 + STAIR.lh + RH, (STAIR.lz0 + STAIR.lz1) / 2)
    k.box(RAIL, sw, 0.05, 0.05, cx, HALL.Y0 + STAIR.lh + RH, STAIR.lz1 - 0.04)
    const bx = STAIR.ax0 - STAIR.bx0
    k.box(
      RAIL,
      Math.hypot(bx, STAIR.lh),
      0.05,
      0.05,
      sx * (STAIR.bx0 + bx / 2),
      HALL.Y0 + RH + STAIR.lh / 2,
      STAIR.bz1 - 0.04,
      0,
      0,
      sx * Math.atan2(STAIR.lh, bx),
    )
    if (!mobile) {
      // 立柱：扶手两端与转角
      const post = (x: number, z: number, base: number) => k.box(RAIL, 0.045, RH, 0.045, x, HALL.Y0 + base + RH / 2, z)
      post(xo, STAIR.z0 + 0.03, 0)
      post(xo, 0, stairFloor(0))
      post(xo, STAIR.lz1 - 0.04, STAIR.lh)
      post(sx * (STAIR.bx0 + 0.03), STAIR.bz1 - 0.04, 0)
    }
  }

  // 顶棚中式鎏金藻井星框
  if (!mobile) {
    const cy = HALL.Y0 + 5.52
    const cz = -1.6
    k.box(HALL_PALETTE.brassGold, 9.4, 0.05, 0.12, 0, cy, cz - 3.6)
    k.box(HALL_PALETTE.brassGold, 9.4, 0.05, 0.12, 0, cy, cz + 3.6)
    for (const sx of [-1, 1] as const) k.box(HALL_PALETTE.brassGold, 0.12, 0.05, 7.2, sx * 4.7, cy, cz)
  }

  const g = b.build()
  if (!g) return {mesh: null, tri: 0}
  const mat = ctx.toon.make({key: 'shenma-hall-deco', night: true, soffit: true, clear: true})
  mat.emissiveIntensity = DECO_LIT
  const mesh = new THREE.Mesh(g, mat)
  mesh.name = 'china.shenma-hall-deco'
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  return {mesh, tri: Math.round(g.attributes.position.count / 3)}
}

export function createCinemaHall(ctx: ModCtx): CinemaHallHandle {
  const mobile = ctx.tier === 'mobile'
  const hallY = groundHeight(SITE.x, SITE.z)
  const group = new THREE.Group()
  group.name = 'china.shenma-cinema'
  group.position.set(SITE.x, hallY, SITE.z)
  group.rotation.y = SITE.rot
  group.updateMatrix()
  group.matrixAutoUpdate = false
  // 巨幕常驻显示以 100% 永久覆盖旧 6×3 彩色马赛克，特效子件（光锥/粒子/描金框）平时隐藏 0 DC
  group.visible = true

  // 用于把飞马世界坐标逆变换回影厅局部系，供粒子轨迹使用
  const invHall = new THREE.Matrix4()
    .makeTranslation(SITE.x, hallY, SITE.z)
    .multiply(new THREE.Matrix4().makeRotationY(SITE.rot))
    .invert()
  const tmpLocal = new THREE.Vector3()

  // 1. 微弧巨幕
  const screenGeo = buildCurvedScreen(mobile)
  const overlay = createOverlayCanvas(mobile)
  const initTheme = SHOW_THEMES.lijiang
  const screenMat = new THREE.ShaderMaterial({
    name: 'china.shenma-screen-mat',
    vertexShader: SCREEN_VERT,
    fragmentShader: SCREEN_FRAG,
    uniforms: {
      uTime: {value: 0},
      uRideT: {value: 0},
      uActId: {value: 0},
      uActU: {value: 0},
      uIntensity: {value: 0.25},
      uPortal: {value: 0},
      uBeatFlash: {value: 0},
      uRingFlash: {value: 0},
      uFinale: {value: 0},
      uCharter: {value: 0},
      uSteer: {value: new THREE.Vector3()},
      uSteerOn: {value: 0},
      uRing0: {value: new THREE.Vector4(0, 0, -1, 0)},
      uRing1: {value: new THREE.Vector4(0, 0, -1, 0)},
      uRing2: {value: new THREE.Vector4(0, 0, -1, 0)},
      uOverlay: {value: overlay.tex},
      uOverlayAlpha: {value: 1},
      uSkyTop: {value: new THREE.Color(initTheme.skyTop)},
      uSkyMid: {value: new THREE.Color(initTheme.skyMid)},
      uSkyHor: {value: new THREE.Color(initTheme.skyHorizon)},
      uMtnFar: {value: new THREE.Color(initTheme.mountainFar)},
      uMtnMid: {value: new THREE.Color(initTheme.mountainMid)},
      uMtnNear: {value: new THREE.Color(initTheme.mountainNear)},
      uWaterDeep: {value: new THREE.Color(initTheme.waterDeep)},
      uWaterSpec: {value: new THREE.Color(initTheme.waterSpec)},
      uCloudLit: {value: new THREE.Color(initTheme.cloudLit)},
      uCloudShade: {value: new THREE.Color(initTheme.cloudShade)},
      uAccent: {value: new THREE.Color(initTheme.accent)},
      uAccentHot: {value: new THREE.Color(initTheme.accentHot)},
    },
  })
  const screenMesh = new THREE.Mesh(screenGeo, screenMat)
  screenMesh.name = 'china.shenma-screen'
  screenMesh.matrixAutoUpdate = false
  screenMesh.castShadow = false
  group.add(screenMesh)

  // 2. 体积放映光锥
  const beamGeo = buildBeamGeometry()
  const beamMat = new THREE.ShaderMaterial({
    name: 'china.shenma-beam-mat',
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: {value: 0},
      uTint: {value: new THREE.Color(initTheme.beamTint)},
      uEnergy: {value: 0.2},
    },
  })
  const beamMesh = new THREE.Mesh(beamGeo, beamMat)
  beamMesh.name = 'china.shenma-beams'
  beamMesh.matrixAutoUpdate = false
  beamMesh.castShadow = false
  beamMesh.renderOrder = 2
  beamMesh.visible = false
  group.add(beamMesh)

  // 3. GPU 立体粒子
  const fxGeo = buildFxGeometry(mobile)
  const trailArr = Array.from({length: TRAIL_SLOTS}, () => new THREE.Vector4(0, HALL.SY, HALL.zbi + 0.8, 1))
  const fxMat = new THREE.ShaderMaterial({
    name: 'china.shenma-fx-mat',
    vertexShader: FX_VERT,
    fragmentShader: FX_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: {value: 0},
      uBeatFlash: {value: 0},
      uFinale: {value: 0},
      uTrailActive: {value: 0},
      uScalePx: {value: mobile ? 140 : 210},
      uTrail: {value: trailArr},
      uTint: {value: new THREE.Color(initTheme.particleTint)},
      uHot: {value: new THREE.Color(initTheme.accentHot)},
    },
  })
  const fxPoints = new THREE.Points(fxGeo, fxMat)
  fxPoints.name = 'china.shenma-fx'
  fxPoints.matrixAutoUpdate = false
  fxPoints.frustumCulled = false
  fxPoints.renderOrder = 3
  fxPoints.visible = false
  group.add(fxPoints)

  // 4. 影厅描金云纹框与地灯（进厅显，厅外 0 DC）
  const deco = buildHallDeco(ctx, mobile)
  if (deco.mesh) {
    deco.mesh.visible = false
    group.add(deco.mesh)
  }

  const screenTri = Math.round((screenGeo.index ? screenGeo.index.count : screenGeo.attributes.position.count) / 3)
  const beamTri = Math.round(beamGeo.attributes.position.count / 3)
  const totalTri = screenTri + beamTri + deco.tri
  const totalDc = 3 + (deco.mesh ? 1 : 0)

  let lastShow: ShowId | null = null
  let trailAcc = 0
  let trailEnergy = 0

  const applyTheme = (showId: ShowId) => {
    if (showId === lastShow) return
    lastShow = showId
    const t = SHOW_THEMES[showId] ?? SHOW_THEMES.lijiang
    screenMat.uniforms.uSkyTop.value.setHex(t.skyTop)
    screenMat.uniforms.uSkyMid.value.setHex(t.skyMid)
    screenMat.uniforms.uSkyHor.value.setHex(t.skyHorizon)
    screenMat.uniforms.uMtnFar.value.setHex(t.mountainFar)
    screenMat.uniforms.uMtnMid.value.setHex(t.mountainMid)
    screenMat.uniforms.uMtnNear.value.setHex(t.mountainNear)
    screenMat.uniforms.uWaterDeep.value.setHex(t.waterDeep)
    screenMat.uniforms.uWaterSpec.value.setHex(t.waterSpec)
    screenMat.uniforms.uCloudLit.value.setHex(t.cloudLit)
    screenMat.uniforms.uCloudShade.value.setHex(t.cloudShade)
    screenMat.uniforms.uAccent.value.setHex(t.accent)
    screenMat.uniforms.uAccentHot.value.setHex(t.accentHot)
    beamMat.uniforms.uTint.value.setHex(t.beamTint)
    fxMat.uniforms.uTint.value.setHex(t.particleTint)
    fxMat.uniforms.uHot.value.setHex(t.accentHot)
  }

  const resetTrail = () => {
    trailAcc = 0
    trailEnergy = 0
    for (const v of trailArr) v.set(0, HALL.SY, HALL.zbi + 0.8, 1)
  }

  const setRingU = (u: THREE.Vector4, r: RingUniform | undefined) => {
    if (!r) u.set(0, 0, -1, 0)
    else u.set(r.x, r.y, r.progress, r.hit)
  }

  return {
    group,
    stats: {dc: totalDc, tri: totalTri},
    setVisible(v) {
      group.visible = v
    },
    setEffectsVisible(v) {
      beamMesh.visible = v
      fxPoints.visible = v
      if (deco.mesh) deco.mesh.visible = v
    },
    setOverlay(showId, actId, charter, grade) {
      overlay.redraw(showId, actId, charter, grade)
    },
    resetTrail,
    update(u) {
      applyTheme(u.showId)
      const su = screenMat.uniforms
      su.uTime.value = u.time
      su.uRideT.value = u.rideT
      su.uActId.value = u.actId
      su.uActU.value = u.actU
      su.uIntensity.value = u.intensity
      su.uPortal.value = u.portalPulse
      su.uBeatFlash.value = u.beatFlash
      su.uRingFlash.value = u.ringFlash
      su.uFinale.value = u.finaleEnergy
      su.uCharter.value = u.charter ? 1 : 0
      su.uSteer.value.set(u.steerX, u.steerY, u.steerRoll)
      su.uSteerOn.value = u.steerActive
      setRingU(su.uRing0.value, u.rings[0])
      setRingU(su.uRing1.value, u.rings[1])
      setRingU(su.uRing2.value, u.rings[2])
      // 序幕后段渐隐标题，终幕缓现致谢；幕间幕名只在换幕头两秒多淡入淡出，之后让画面自己说话
      const ovAlpha =
        u.actId === 0
          ? 1 - THREE.MathUtils.smoothstep(u.rideT, 7.2, 9.2)
          : u.actId === 4
            ? THREE.MathUtils.smoothstep(u.rideT, 30.0, 31.4)
            : 0.78 * THREE.MathUtils.smoothstep(u.actU, 0, 0.06) * (1 - THREE.MathUtils.smoothstep(u.actU, 0.24, 0.4))
      su.uOverlayAlpha.value = ovAlpha

      // 开演关灯：观众进场走位（2.2 m/s，约 8–13 s 坐好）期间灯亮着，序幕末 6.5–9.5 s 压到 0.1（踏步灯照路），片尾 31–33 s 回亮
      if (deco.mesh) {
        const sm = THREE.MathUtils.smoothstep
        const dark = sm(u.rideT, 6.5, 9.5) * (1 - sm(u.rideT, 31.0, 33.0))
        ;(deco.mesh.material as THREE.MeshLambertMaterial).emissiveIntensity = DECO_LIT - (DECO_LIT - DECO_DIM) * dark
      }
      beamMat.uniforms.uTime.value = u.time
      beamMat.uniforms.uEnergy.value = Math.min(0.65, u.intensity * 0.32 + u.beatFlash * 0.35 + u.portalPulse * 0.35)

      // 推进飞马 GPU 轨迹环形缓冲
      if (u.horseFlying) {
        tmpLocal.set(u.horseWorldX, u.horseWorldY, u.horseWorldZ).applyMatrix4(invHall)
        trailEnergy = Math.min(1, trailEnergy + u.dt * 4.5)
        trailAcc += u.dt
        if (trailAcc >= 0.035) {
          trailAcc = 0
          for (let i = TRAIL_SLOTS - 1; i > 0; i--)
            (trailArr[i] as THREE.Vector4).copy(trailArr[i - 1] as THREE.Vector4)
        }
        ;(trailArr[0] as THREE.Vector4).set(tmpLocal.x, tmpLocal.y + 0.9 * u.horseScale, tmpLocal.z, u.horseScale)
      } else {
        trailEnergy = Math.max(0, trailEnergy - u.dt * 2.0)
      }

      fxMat.uniforms.uTime.value = u.time
      fxMat.uniforms.uBeatFlash.value = Math.max(u.beatFlash, u.ringFlash * 0.85)
      fxMat.uniforms.uFinale.value = Math.max(u.finaleEnergy, u.actId === 4 ? 0.65 : u.intensity * 0.18)
      fxMat.uniforms.uTrailActive.value = trailEnergy
    },
    dispose() {
      screenGeo.dispose()
      screenMat.dispose()
      overlay.dispose()
      beamGeo.dispose()
      beamMat.dispose()
      fxGeo.dispose()
      fxMat.dispose()
      deco.mesh?.geometry.dispose()
      group.clear()
    },
  }
}
