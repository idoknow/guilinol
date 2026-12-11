/**
 * 笑满天营业氛围总装：普通玩家进园默认 realtime（跟随真实北京时间 UTC+8，park-clock.ts），
 * ?mldMood=golden|bluehour|vintage|off 调试覆盖；?verify 无参保持 off 零回归。
 *
 * 1) 克制光照的电影滤镜 + 建筑夜景亮化（防人物发白 / 招牌色差）：
 *    - day：自然清新日光（sunPower ≤ 1.62 / hemi ≤ 0.90 / 零洗墙）；
 *    - dusk：柔和黄金晚霞（archWash ≤ 0.24）；
 *    - evening / fireworks / bluehour：蓝调夜色（sunUp = 0 + dome 太阳盘压净、archWash ≤ 0.58、
 *      6 道夜空追光束 alpha 0.84、42 盏祈愿天灯、灵湖烟花大秀 fireworks-show.ts + 整屏烟花色闪光）；
 *    预设与日轨见 mood-presets.ts，天穹园区补丁（大日轮 / 天色饱和 / 烟花天光）见 sky-patch.ts；
 *    - vintage：2005 胶片分色 + 纯 CSS 轻光学暗角；
 * 2) M5 灵湖水岸轻薄流动水雾（1 DC Shader 雾带）+ 路灯暖金萤火微粒（合进灯珠 Points，0 额外 DC）；
 * 3) 10 秒夜场预览（startPreview10s / onPreviewEnd）与 22:30 闭园返程（onForceExit）；
 * 4) 专用无遮挡灵湖亲水烟花观景点（WATERFRONT_VANTAGE）。
 */
import * as THREE from 'three'
import { atmo } from '../../../look/time'
import { REFLECT_LAYER, REFLECT_LEAN_LAYER } from '../build.ts'
import type { MldTier } from '../core/types.ts'
import { WATER_Y } from '../terrain.ts'
import type { ParkWater } from '../water.ts'
import { createFireworksShow } from './fireworks-show.ts'
import { createSunGlare } from './sun-glare.ts'
import {
  NIGHT_MOON_DIR, PHASE_PRESETS, PRESETS, blendPreset, clonePreset, dayPresetAtMinute, realtimePresetAt,
  type FestivalMoodId, type MoodPreset, type MutableMoodPreset,
} from './mood-presets.ts'
import { DEFAULT_LOCAL_TIME_MIN, PARK_OPEN_MIN, parkClockAt, parseBjTimeOverride, type ParkClockView } from './park-clock.ts'
import { applyParkSky, patchParkSky, resetParkSky, type ParkSkyUniforms } from './sky-patch.ts'
import type { ToonSet } from './toon.ts'

export type { FestivalMoodId } from './mood-presets.ts'
/** 玩家默认 realtime：跟随北京时间；其余为 URL / 调试固定滤镜。 */
export type FestivalMoodSetting = FestivalMoodId | 'realtime'

/** 灵湖无遮挡 120 m 开阔亲水观景机位（中国城西墙以西 11 m 纯开阔水岸，零左右墙体遮挡，正对烟花与全彩湖面倒影！）。 */
export const WATERFRONT_VANTAGE = { x: 117.0, z: 176.2, yaw: 0.02 } as const

export function readMoodFromUrl(): FestivalMoodSetting {
  if (typeof location === 'undefined') return 'off'
  const q = new URLSearchParams(location.search)
  const raw = q.get('mldMood')?.toLowerCase()
  if (raw === 'off' || raw === 'realtime' || raw === 'golden' || raw === 'bluehour' || raw === 'vintage') return raw
  if (q.has('mldBjTime')) return 'realtime'
  // ?verify 自动化基线验收未显式传 mldMood / mldBjTime 时保持 off（零回归）；普通玩家无参进园默认跟随北京时间！
  if (q.has('verify') || q.get('mldDiag') === '1') return 'off'
  return 'realtime'
}

function enableReflect(o: THREE.Object3D): void {
  o.layers.enable(REFLECT_LAYER)
  o.layers.enable(REFLECT_LEAN_LAYER)
}

/** 精致发光点精灵材质（锐利内核 + 克制柔晕，防过曝糊块）。 */
function createSparkMaterial(opts: { additive: boolean; coreSharp: number; maxPx: number; name: string }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: false,
    blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: false,
    uniforms: {
      uScale: { value: 420 },
      uGain: { value: 1 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aKind;
      attribute vec3 aColor;
      uniform float uScale;
      uniform float uTime;
      varying vec3 vColor;
      varying float vKind;
      varying float vTwinkle;
      void main() {
        vColor = aColor;
        vKind = aKind;
        vTwinkle = 0.80 + 0.20 * sin(uTime * 3.4 + aPhase * 6.28318);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float z = max(-mv.z, 1.2);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * uScale / z, 0.0, ${opts.maxPx.toFixed(1)});
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uGain;
      varying vec3 vColor;
      varying float vKind;
      varying float vTwinkle;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        if (r2 > 1.0) discard;
        float r = sqrt(r2);
        vec3 col = vColor;
        float a;
        if (vKind > 2.5) {
          // 孔明祈愿天灯：暖橘矩形纸灯芯 + 柔美外光晕
          float box = max(abs(uv.x) * 1.35, abs(uv.y) * 0.95);
          float body = 1.0 - smoothstep(0.32, 0.62, box);
          float glow = pow(max(0.0, 1.0 - r), 2.2) * 0.58;
          a = clamp((body * 0.92 + glow) * vTwinkle * uGain, 0.0, 0.96);
          col = mix(col, vec3(1.0, 0.95, 0.78), body * 0.55);
        } else if (vKind > 1.5) {
          // 细腻肥皂泡泡：纤细彩虹亮圈 + 微小高光点，中心全透明不糊镜头
          float ring = smoothstep(0.68, 0.90, r) * (1.0 - smoothstep(0.90, 1.0, r));
          float spec = exp(-dot(uv - vec2(-0.36, -0.36), uv - vec2(-0.36, -0.36)) * 26.0);
          a = (ring * 0.58 + spec * 0.85) * uGain;
          col = mix(col, vec3(1.0, 0.99, 1.0), spec * 0.85 + ring * 0.2);
        } else if (vKind > 0.5) {
          // 庆典小彩纸片
          float d = abs(uv.x) + abs(uv.y) * 1.3;
          if (d > 0.88) discard;
          a = (1.0 - smoothstep(0.60, 0.88, d)) * 0.88 * uGain;
          col *= (0.88 + 0.28 * vTwinkle);
        } else {
          // 锐利星火 / 精致小灯珠 / 纤细水珠
          float core = exp(-r2 * ${opts.coreSharp.toFixed(2)});
          float halo = pow(max(0.0, 1.0 - r), 2.8);
          a = clamp((halo * 0.52 + core * 0.72) * vTwinkle * uGain, 0.0, 0.95);
          col = mix(col, vec3(1.0, 0.97, 0.90), core * 0.32);
        }
        gl_FragColor = vec4(col * a, a);
      }
    `,
  })
}

// ── 1. 迪士尼级夜空扫射追光束（1 DC 柔和体积光锥，登水面反射！） ────────────

interface BeamSpec {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly height: number
  readonly rBot: number
  readonly rTop: number
  readonly color: number
  readonly speed: number
  readonly ampX: number
  readonly ampZ: number
  readonly phase: number
}

const SKY_BEAMS: readonly BeamSpec[] = [
  // 分布在灵湖两岸与城楼顶端，形成夜空交叉扫射光柱（同步映入灵湖镜面！）
  { x: 96,  y: 6,  z: 45,   height: 92,  rBot: 1.2, rTop: 9.6,  color: 0xffe296, speed: 0.42, ampX: 0.24, ampZ: 0.26, phase: 0.2 },
  { x: 146, y: 8,  z: 62,   height: 96,  rBot: 1.3, rTop: 10.2, color: 0xffa6ca, speed: 0.36, ampX: 0.28, ampZ: 0.28, phase: 1.5 },
  { x: 118, y: 8,  z: -20,  height: 104, rBot: 1.4, rTop: 11.2, color: 0x8ae4ff, speed: 0.31, ampX: 0.24, ampZ: 0.30, phase: 2.6 },
  { x: 76,  y: 8,  z: -62,  height: 90,  rBot: 1.2, rTop: 9.2,  color: 0xffd286, speed: 0.46, ampX: 0.28, ampZ: 0.22, phase: 3.7 },
  { x: 132, y: 15, z: 186,  height: 84,  rBot: 1.1, rTop: 8.6,  color: 0xffd07a, speed: 0.40, ampX: 0.22, ampZ: 0.25, phase: 4.8 },
  { x: 205, y: 8,  z: 92,   height: 88,  rBot: 1.2, rTop: 9.0,  color: 0xffb6d6, speed: 0.38, ampX: 0.24, ampZ: 0.28, phase: 5.5 },
]

function buildSkySearchlights(group: THREE.Group, mobile: boolean): {
  mesh: THREE.InstancedMesh
  mat: THREE.ShaderMaterial
  update: (t: number, strength: number) => void
} {
  const geo = new THREE.CylinderGeometry(1, 0.16, 1, mobile ? 12 : 16, 1, true)
  geo.translate(0, 0.5, 0)
  const mat = new THREE.ShaderMaterial({
    name: 'mld-mood-beams',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
    uniforms: { uStrength: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vY;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vCol;
      void main() {
        vY = uv.y;
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #else
          vCol = vec3(1.0, 0.88, 0.65);
        #endif
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = m * instanceMatrix;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        // 关键：锥柱非均匀缩放 (rTop≈10, height≈96) 会把锥面法线 y 分量拉大 10 倍导致边缘法线朝下变透明；
        // 取纯径向水平法线后再乘实例旋转矩阵，让夜空 6 道迪士尼式探照光柱清晰柔和！
        vN = normalize(mat3(m) * vec3(normal.x, 0.0, normal.z));
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      varying float vY;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vCol;
      void main() {
        // 边缘法线柔消 + 纵向柔和衰减，清晰通透的迪士尼式夜空体积探照光束（零硬边多边形感！）
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.45);
        float vertical = smoothstep(0.0, 0.07, vY) * pow(max(0.0, 1.0 - vY), 1.25);
        float a = edge * vertical * 0.54 * uStrength;
        if (a < 0.002) discard;
        gl_FragColor = vec4(vCol * a, a);
      }
    `,
  })

  const mesh = new THREE.InstancedMesh(geo, mat, SKY_BEAMS.length)
  mesh.name = 'mld-mood-beams'
  mesh.frustumCulled = false
  mesh.renderOrder = 5
  const c = new THREE.Color()
  for (let i = 0; i < SKY_BEAMS.length; i++) {
    c.setHex(SKY_BEAMS[i].color)
    mesh.setColorAt(i, c)
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  enableReflect(mesh)
  group.add(mesh)

  const m4 = new THREE.Matrix4()
  const pos = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const euler = new THREE.Euler()
  const scl = new THREE.Vector3()

  const update = (t: number, strength: number) => {
    mesh.visible = strength > 0.02
    if (!mesh.visible) return
    mat.uniforms.uStrength.value = strength
    for (let i = 0; i < SKY_BEAMS.length; i++) {
      const b = SKY_BEAMS[i]
      const rx = Math.sin(t * b.speed + b.phase) * b.ampX
      const rz = Math.cos(t * b.speed * 0.85 + b.phase) * b.ampZ
      euler.set(rx, 0, rz)
      quat.setFromEuler(euler)
      m4.compose(pos.set(b.x, b.y, b.z), quat, scl.set(b.rTop, b.height, b.rTop))
      mesh.setMatrixAt(i, m4)
    }
    mesh.instanceMatrix.needsUpdate = true
  }

  return { mesh, mat, update }
}

// ── 2. 落地灯柱锚定 + 彩旗 + 地标轮廓灯带 + 42 盏灵湖漂浮孔明祈愿天灯 ─────────

interface CatSpan {
  readonly a: readonly [number, number, number]
  readonly b: readonly [number, number, number]
  readonly sag: number
  readonly flags: number
  readonly bulbs: number
  readonly poles?: boolean
}

const CARNIVAL_SPANS: readonly CatSpan[] = [
  // 正门 A 票口队列大道（两端落地木柱）
  { a: [106.5, 5.8, 250.2], b: [112.0, 5.8, 258.2], sag: 0.62, flags: 13, bulbs: 12, poles: true },
  { a: [112.5, 5.8, 250.2], b: [118.5, 5.8, 258.2], sag: 0.62, flags: 13, bulbs: 12, poles: true },
  { a: [118.5, 5.8, 250.2], b: [124.0, 5.8, 258.2], sag: 0.62, flags: 13, bulbs: 12, poles: true },
  // 湖滨迎宾大道（东端收至 x≤104.8 避屋檐穿插）
  { a: [90.2, 5.9, 237.5], b: [98.4, 5.9, 235.5], sag: 0.66, flags: 14, bulbs: 13, poles: true },
  { a: [92.2, 5.9, 229.0], b: [100.4, 5.9, 227.0], sag: 0.66, flags: 14, bulbs: 13, poles: true },
  { a: [94.4, 5.9, 220.5], b: [102.6, 5.9, 218.5], sag: 0.66, flags: 14, bulbs: 13, poles: true },
  { a: [96.6, 5.9, 212.0], b: [104.8, 5.9, 210.0], sag: 0.66, flags: 14, bulbs: 13, poles: true },
  // 中国城精舍街
  { a: [162.0, 6.8, 187.2], b: [166.0, 6.8, 177.2], sag: 0.68, flags: 13, bulbs: 12 },
  { a: [173.0, 6.8, 185.2], b: [177.0, 6.8, 175.2], sag: 0.68, flags: 13, bulbs: 12 },
  { a: [184.0, 6.8, 183.2], b: [188.0, 6.8, 173.2], sag: 0.68, flags: 13, bulbs: 12 },
]

/** 地标轮廓暖金/糖果彩灯带（严格贴合 PLAN_BRIDGES 翡翠湾桥/彩虹桥实测栏杆 + 欢乐中国城真实朝西飞檐 + 过山车/蹦极塔）。 */
const CONTOUR_LINES: readonly { a: readonly [number, number, number]; b: readonly [number, number, number]; count: number; color: number; size: number }[] = [
  // 翡翠湾桥左右栏杆精确暖金灯串（PLAN_BRIDGES.emeraldBay [104,160]→[106.7,186.2]，deckY=1.6 + 栏顶 0.95）
  { a: [101.56, 2.55, 160.25], b: [104.28, 2.55, 186.47], count: 24, color: 0xffd87c, size: 0.52 },
  { a: [106.44, 2.55, 159.75], b: [109.15, 2.55, 185.97], count: 24, color: 0xffd87c, size: 0.52 },
  // 彩虹桥横跨灵湖中湾双侧暖金粉灯链（PLAN_BRIDGES.rainbow [94.9,41.4]→[128.84,29.38]，deckY=1.9 + 栏顶 1.0）
  { a: [95.74, 2.95, 43.76],   b: [129.68, 2.95, 31.74],  count: 26, color: 0xffcf78, size: 0.58 },
  { a: [94.06, 2.95, 39.04],   b: [128.00, 2.95, 27.02],  count: 26, color: 0xffb6d0, size: 0.58 },
  // 欢乐中国城三拱城楼西立面（x=128, z=186, yaw=-PI/2，宽 z∈[175,197]）双层飞檐暖金宫灯带
  { a: [124.2, 10.4, 175.2],   b: [124.2, 10.4, 196.8],   count: 22, color: 0xffbe5e, size: 0.56 },
  { a: [125.0, 15.6, 178.4],   b: [125.0, 15.6, 193.6],   count: 16, color: 0xffe28a, size: 0.56 },
  { a: [125.6, 20.2, 180.8],   b: [125.6, 20.2, 191.2],   count: 12, color: 0xffd274, size: 0.54 },
  // 破浪过山车斜坡提升段冰蓝追光灯带
  { a: [152.0, 5.0, 74.0],     b: [164.0, 22.0, 48.0],    count: 22, color: 0x70e8ff, size: 0.56 },
  // 蹦极塔竖向星河灯带
  { a: [96.0, 4.0, 45.0],      b: [96.0, 36.0, 45.0],     count: 20, color: 0xffb8d4, size: 0.58 },
]

const FLAG_PALETTE = [0xf2645a, 0xf6c945, 0x4cc489, 0x4b9ae8, 0xfff4de, 0xf27ea9, 0xf59942] as const

function buildBuntingBulbsAndLanterns(group: THREE.Group, mobile: boolean): {
  bulbsMat: THREE.ShaderMaterial
  updateFlags: (t: number, lanternStrength: number, fireflyStrength: number) => void
} {
  const flagGeo = new THREE.BufferGeometry()
  flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.17, 0, 0,
     0.17, 0, 0,
     0.0, -0.44, 0.03,
  ], 3))
  flagGeo.computeVertexNormals()
  const flagMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0x281c12),
    emissiveIntensity: 0.16,
  })

  const stride = mobile ? 2 : 1
  const flagRecords: { x: number; y: number; z: number; yaw: number; phase: number; color: number }[] = []
  const bulbPos: number[] = []
  const bulbCol: number[] = []
  const bulbSize: number[] = []
  const bulbPhase: number[] = []
  const bulbKind: number[] = []
  const poleAnchors: [number, number, number][] = []

  const cWarm = new THREE.Color(0xffe09c)
  const cRose = new THREE.Color(0xffb8c8)
  const cGold = new THREE.Color(0xffc966)
  const cTmp = new THREE.Color()

  let fi = 0
  for (const sp of CARNIVAL_SPANS) {
    const dx = sp.b[0] - sp.a[0]
    const dz = sp.b[2] - sp.a[2]
    const yaw = Math.atan2(dx, dz)
    if (sp.poles) poleAnchors.push([sp.a[0], sp.a[1], sp.a[2]], [sp.b[0], sp.b[1], sp.b[2]])
    for (let i = 1; i <= sp.flags; i += stride) {
      const u = i / (sp.flags + 1)
      const sag = sp.sag * 4 * u * (1 - u)
      flagRecords.push({
        x: sp.a[0] + dx * u,
        y: sp.a[1] + (sp.b[1] - sp.a[1]) * u - sag,
        z: sp.a[2] + dz * u,
        yaw,
        phase: fi * 0.53,
        color: FLAG_PALETTE[fi % FLAG_PALETTE.length],
      })
      fi++
    }
    for (let i = 0; i <= sp.bulbs; i += stride) {
      const u = i / sp.bulbs
      const sag = sp.sag * 4 * u * (1 - u)
      bulbPos.push(sp.a[0] + dx * u, sp.a[1] + (sp.b[1] - sp.a[1]) * u - sag + 0.03, sp.a[2] + dz * u)
      const c = i % 5 === 0 ? cRose : i % 2 === 0 ? cWarm : cGold
      bulbCol.push(c.r, c.g, c.b)
      bulbSize.push(i % 4 === 0 ? 0.34 : 0.26)
      bulbPhase.push((bulbSize.length * 0.37) % 1)
      bulbKind.push(0)
    }
  }

  // 地标轮廓灯带合进同一 Points 批（0 额外 DC！）
  for (const ln of CONTOUR_LINES) {
    cTmp.setHex(ln.color)
    const step = mobile ? 2 : 1
    for (let i = 0; i < ln.count; i += step) {
      const u = i / Math.max(1, ln.count - 1)
      bulbPos.push(
        ln.a[0] + (ln.b[0] - ln.a[0]) * u,
        ln.a[1] + (ln.b[1] - ln.a[1]) * u,
        ln.a[2] + (ln.b[2] - ln.a[2]) * u,
      )
      bulbCol.push(cTmp.r, cTmp.g, cTmp.b)
      bulbSize.push(ln.size)
      bulbPhase.push((i * 0.19) % 1)
      bulbKind.push(0)
    }
  }

  // 旋转木马皇冠跑马灯圈（18 颗暖金/粉蓝交替）
  const carN = mobile ? 10 : 18
  for (let i = 0; i < carN; i++) {
    const a = (i / carN) * Math.PI * 2
    bulbPos.push(211.4 + Math.cos(a) * 9.6, 5.4, 75.3 + Math.sin(a) * 9.6)
    const c = i % 2 === 0 ? cGold : cRose
    bulbCol.push(c.r, c.g, c.b)
    bulbSize.push(0.42)
    bulbPhase.push(i / carN)
    bulbKind.push(0)
  }

  // 暖木落地庆典灯柱
  if (poleAnchors.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.055, 0.075, 1, 6)
    poleGeo.translate(0, 0.5, 0)
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x6b3f28 })
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, poleAnchors.length)
    poles.name = 'mld-mood-poles'
    poles.frustumCulled = false
    const pm = new THREE.Matrix4()
    const pp = new THREE.Vector3()
    const pq = new THREE.Quaternion()
    const ps = new THREE.Vector3()
    for (let i = 0; i < poleAnchors.length; i++) {
      const [px, py, pz] = poleAnchors[i]
      pm.compose(pp.set(px, -0.3, pz), pq, ps.set(1, py + 0.45, 1))
      poles.setMatrixAt(i, pm)
    }
    poles.instanceMatrix.needsUpdate = true
    group.add(poles)
  }

  // 热气球内部暖火苗核
  const burnerStart = bulbPos.length / 3
  for (let i = 0; i < BALLOON_SPECS.length; i++) {
    const b = BALLOON_SPECS[i]
    bulbPos.push(b.x, b.y - b.r * 0.72, b.z)
    bulbCol.push(1.0, 0.72, 0.34)
    bulbSize.push(b.r * 0.44)
    bulbPhase.push(i * 0.21)
    bulbKind.push(0)
  }

  // 42 盏灵湖缓缓升空的祈愿孔明天灯（aKind = 3，国风浪漫奇观，0 额外 DC + 自动倒映灵湖！）
  const lanternStart = bulbPos.length / 3
  const lanternCount = mobile ? 20 : 42
  const lanternBase: { x: number; y: number; z: number; ph: number; speed: number; sz: number }[] = []
  let lSeed = 9021
  const lRand = () => {
    lSeed = (lSeed * 1664525 + 1013904223) >>> 0
    return lSeed / 4294967296
  }
  for (let i = 0; i < lanternCount; i++) {
    const lx = 58 + lRand() * 82
    const lz = -35 + lRand() * 175
    const ly = 5 + lRand() * 34
    const sz = 0.85 + lRand() * 0.55
    lanternBase.push({ x: lx, y: ly, z: lz, ph: lRand() * Math.PI * 2, speed: 0.45 + lRand() * 0.45, sz })
    bulbPos.push(lx, ly, lz)
    bulbCol.push(1.0, 0.64 + lRand() * 0.16, 0.24)
    bulbSize.push(sz)
    bulbPhase.push(lRand())
    bulbKind.push(3)
  }

  // 路灯周围微弱暖金萤火微粒（合进同一 Points 批，0 额外 DC；黄昏 / 夜场显现）
  const fireflyStart = bulbPos.length / 3
  const fireflyBase: { x: number; y: number; z: number; ph: number; r: number }[] = []
  const flyPerPole = mobile ? 1 : 2
  for (const [px, py, pz] of poleAnchors) {
    for (let k = 0; k < flyPerPole; k++) {
      const ph = (fireflyBase.length * 0.71) % 1
      fireflyBase.push({ x: px, y: py, z: pz, ph: ph * Math.PI * 2, r: 0.5 + (fireflyBase.length % 3) * 0.3 })
      bulbPos.push(px, py, pz)
      bulbCol.push(1.0, 0.84, 0.46)
      bulbSize.push(0.16)
      bulbPhase.push(ph)
      bulbKind.push(0)
    }
  }

  const buntingMesh = new THREE.InstancedMesh(flagGeo, flagMat, flagRecords.length)
  buntingMesh.name = 'mld-mood-bunting'
  buntingMesh.frustumCulled = false
  const col = new THREE.Color()
  const mat4 = new THREE.Matrix4()
  const posV = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const euler = new THREE.Euler()
  const scaleV = new THREE.Vector3(1, 1, 1)
  for (let i = 0; i < flagRecords.length; i++) {
    const f = flagRecords[i]
    col.setHex(f.color)
    buntingMesh.setColorAt(i, col)
    euler.set(0.08, f.yaw, 0)
    quat.setFromEuler(euler)
    mat4.compose(posV.set(f.x, f.y, f.z), quat, scaleV)
    buntingMesh.setMatrixAt(i, mat4)
  }
  if (buntingMesh.instanceColor) buntingMesh.instanceColor.needsUpdate = true
  buntingMesh.instanceMatrix.needsUpdate = true
  enableReflect(buntingMesh)
  group.add(buntingMesh)

  const bulbGeo = new THREE.BufferGeometry()
  const bulbPosAttr = new THREE.Float32BufferAttribute(bulbPos, 3)
  const bulbSizeAttr = new THREE.Float32BufferAttribute(bulbSize, 1)
  bulbGeo.setAttribute('position', bulbPosAttr)
  bulbGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(bulbCol, 3))
  bulbGeo.setAttribute('aSize', bulbSizeAttr)
  bulbGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(bulbPhase, 1))
  bulbGeo.setAttribute('aKind', new THREE.Float32BufferAttribute(bulbKind, 1))
  const bulbsMat = createSparkMaterial({ additive: true, coreSharp: 6.8, maxPx: 20, name: 'mld-mood-bulbs' })
  const bulbs = new THREE.Points(bulbGeo, bulbsMat)
  bulbs.name = 'mld-mood-bulbs'
  bulbs.frustumCulled = false
  bulbs.renderOrder = 6
  enableReflect(bulbs)
  group.add(bulbs)

  const updateFlags = (t: number, lanternStrength: number, fireflyStrength: number) => {
    for (let i = 0; i < flagRecords.length; i++) {
      const f = flagRecords[i]
      const flutter = Math.sin(t * 2.5 + f.phase) * 0.22
      euler.set(flutter, f.yaw, Math.cos(t * 1.8 + f.phase) * 0.07)
      quat.setFromEuler(euler)
      mat4.compose(posV.set(f.x, f.y, f.z), quat, scaleV)
      buntingMesh.setMatrixAt(i, mat4)
    }
    buntingMesh.instanceMatrix.needsUpdate = true
    for (let i = 0; i < BALLOON_SPECS.length; i++) {
      const b = BALLOON_SPECS[i]
      const bob = Math.sin(t * 0.45 + i * 1.3) * 1.1
      bulbPosAttr.setY(burnerStart + i, b.y + bob - b.r * 0.72)
    }
    for (let i = 0; i < lanternCount; i++) {
      const L = lanternBase[i]
      const idx = lanternStart + i
      if (lanternStrength <= 0.01) {
        bulbSizeAttr.setX(idx, 0)
      } else {
        const h = 4.5 + ((L.y - 4.5 + t * L.speed) % 36)
        bulbPosAttr.setXYZ(idx, L.x + Math.sin(t * 0.35 + L.ph) * 2.2, h, L.z + Math.cos(t * 0.28 + L.ph) * 2.2)
        bulbSizeAttr.setX(idx, L.sz * lanternStrength)
      }
    }
    for (let i = 0; i < fireflyBase.length; i++) {
      const F = fireflyBase[i]
      const idx = fireflyStart + i
      if (fireflyStrength <= 0.01) {
        bulbSizeAttr.setX(idx, 0)
      } else {
        bulbPosAttr.setXYZ(
          idx,
          F.x + Math.sin(t * 0.9 + F.ph) * F.r,
          F.y + 0.35 + Math.sin(t * 1.3 + F.ph * 2.1) * 0.45,
          F.z + Math.cos(t * 0.8 + F.ph) * F.r,
        )
        bulbSizeAttr.setX(idx, 0.16 * fireflyStrength)
      }
    }
    bulbPosAttr.needsUpdate = true
    bulbSizeAttr.needsUpdate = true
  }

  return { bulbsMat, updateFlags }
}

// ── 2b. M5 灵湖水岸轻薄流动水雾层（1 DC 半透明 Shader 雾带，贴湖面缓慢流动，0 硬边） ──

function buildLakeMist(group: THREE.Group, mobile: boolean): {
  mesh: THREE.Mesh
  mat: THREE.ShaderMaterial
  update: (t: number, strength: number) => void
} {
  const geo = new THREE.PlaneGeometry(104, 210, mobile ? 10 : 18, mobile ? 20 : 34)
  geo.rotateX(-Math.PI / 2)
  const mat = new THREE.ShaderMaterial({
    name: 'mld-mood-mist',
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uStrength: { value: 0 },
      uCool: { value: new THREE.Color(0x8ea6c8) },
      uWarm: { value: new THREE.Color(0xffc890) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying float vH;
      void main() {
        vUv = uv;
        vec3 p = position;
        float w = sin(p.x * 0.11 + uTime * 0.16) * cos(p.z * 0.07 - uTime * 0.11);
        float w2 = sin((p.x + p.z) * 0.05 + uTime * 0.07);
        vH = 0.5 + 0.5 * (w * 0.6 + w2 * 0.4);
        p.y += 0.15 + vH * 2.25;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uStrength;
      uniform vec3 uCool;
      uniform vec3 uWarm;
      varying vec2 vUv;
      varying float vH;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 3; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; }
        return s;
      }
      void main() {
        vec2 edge = smoothstep(0.0, 0.18, vUv) * (1.0 - smoothstep(0.82, 1.0, vUv));
        float e = edge.x * edge.y;
        vec2 q = vUv * vec2(6.0, 12.0);
        float n = fbm(q + vec2(uTime * 0.05, uTime * 0.022));
        float n2 = fbm(q * 2.3 - vec2(uTime * 0.034, 0.0));
        float body = smoothstep(0.38, 0.78, n * 0.72 + n2 * 0.38);
        float a = body * e * (0.35 + 0.65 * vH) * 0.16 * uStrength;
        if (a < 0.003) discard;
        vec3 col = mix(uCool, uWarm, 0.3 + 0.4 * n2);
        gl_FragColor = vec4(col, a);
      }
    `,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-mood-mist'
  mesh.position.set(102, WATER_Y, 46)
  mesh.frustumCulled = false
  mesh.renderOrder = 4
  group.add(mesh)
  const update = (t: number, strength: number) => {
    mesh.visible = strength > 0.02
    if (!mesh.visible) return
    mat.uniforms.uTime.value = t
    mat.uniforms.uStrength.value = strength
  }
  return { mesh, mat, update }
}

// ── 3. 灵湖上空 5 只平滑织物热气球（24 段曲面 + 吊绳 + 完整倒影） ────────────

interface BalloonSpec {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly r: number
  readonly cA: number
  readonly cB: number
  readonly band: number
}

const BALLOON_SPECS: readonly BalloonSpec[] = [
  { x: 64,  y: 23, z: 122, r: 3.6, cA: 0xe85d56, cB: 0xf6ebd6, band: 0xf0be42 },
  { x: 132, y: 27, z: 96,  r: 4.1, cA: 0x4b9ae8, cB: 0xf8ebbc, band: 0xed7ba6 },
  { x: 46,  y: 26, z: 36,  r: 4.2, cA: 0x48ba84, cB: 0xf7efe0, band: 0xf09c48 },
  { x: 146, y: 31, z: 18,  r: 4.5, cA: 0xeb84ae, cB: 0xebe2f7, band: 0xf2c85b },
  { x: 96,  y: 34, z: -42, r: 4.9, cA: 0xed8842, cB: 0xf7eee0, band: 0x47b8e0 },
]

function buildHotAirBalloons(group: THREE.Group, mobile: boolean): {
  root: THREE.Group
  update: (t: number, night: number) => void
} {
  const root = new THREE.Group()
  root.name = 'mld-mood-balloons'
  const segs = mobile ? 16 : 24
  const profile: readonly (readonly [number, number])[] = [
    [0.01, 1.05], [0.34, 0.98], [0.64, 0.84], [0.88, 0.60], [1.00, 0.30],
    [0.95, -0.02], [0.78, -0.34], [0.54, -0.62], [0.32, -0.84], [0.22, -0.94],
  ]

  const pos: number[] = []
  const norm: number[] = []
  const col: number[] = []
  const c1 = new THREE.Color(), c2 = new THREE.Color(), cBand = new THREE.Color()
  const cBasket = new THREE.Color(0x8a5b32), cRope = new THREE.Color(0x4a3424), cShade = new THREE.Color()
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3(), vD = new THREE.Vector3()
  const nA = new THREE.Vector3(), nB = new THREE.Vector3(), nC = new THREE.Vector3(), nD = new THREE.Vector3()

  const pushSmoothQuad = (
    a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3,
    na: THREE.Vector3, nb: THREE.Vector3, nc: THREE.Vector3, nd: THREE.Vector3,
    cc: THREE.Color,
  ) => {
    pos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z)
    norm.push(na.x, na.y, na.z, nc.x, nc.y, nc.z, nb.x, nb.y, nb.z)
    col.push(cc.r, cc.g, cc.b, cc.r, cc.g, cc.b, cc.r, cc.g, cc.b)
    pos.push(b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z)
    norm.push(nb.x, nb.y, nb.z, nc.x, nc.y, nc.z, nd.x, nd.y, nd.z)
    col.push(cc.r, cc.g, cc.b, cc.r, cc.g, cc.b, cc.r, cc.g, cc.b)
  }

  for (const sp of BALLOON_SPECS) {
    c1.setHex(sp.cA); c2.setHex(sp.cB); cBand.setHex(sp.band)
    for (let r = 0; r < profile.length - 1; r++) {
      const [r0, y0] = profile[r]
      const [r1, y1] = profile[r + 1]
      const isBand = r === 4
      const vShade = 0.84 + 0.16 * ((y0 + 1) * 0.5)
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2
        const a1 = ((s + 1) / segs) * Math.PI * 2
        const ca0 = Math.cos(a0), sa0 = Math.sin(a0), ca1 = Math.cos(a1), sa1 = Math.sin(a1)
        vA.set(sp.x + ca0 * r0 * sp.r, sp.y + y0 * sp.r, sp.z + sa0 * r0 * sp.r)
        vB.set(sp.x + ca1 * r0 * sp.r, sp.y + y0 * sp.r, sp.z + sa1 * r0 * sp.r)
        vC.set(sp.x + ca0 * r1 * sp.r, sp.y + y1 * sp.r, sp.z + sa0 * r1 * sp.r)
        vD.set(sp.x + ca1 * r1 * sp.r, sp.y + y1 * sp.r, sp.z + sa1 * r1 * sp.r)
        nA.set(ca0, y0 * 0.65, sa0).normalize(); nB.set(ca1, y0 * 0.65, sa1).normalize()
        nC.set(ca0, y1 * 0.65, sa0).normalize(); nD.set(ca1, y1 * 0.65, sa1).normalize()
        cShade.copy(isBand ? cBand : (s & 1) === 0 ? c1 : c2).multiplyScalar(vShade)
        pushSmoothQuad(vA, vB, vC, vD, nA, nB, nC, nD, cShade)
      }
    }
    const bw = sp.r * 0.22, bh = sp.r * 0.26, by0 = sp.y - sp.r * 1.44, by1 = by0 + bh, skirtY = sp.y - sp.r * 0.94
    const pts = [
      new THREE.Vector3(sp.x - bw, by0, sp.z - bw), new THREE.Vector3(sp.x + bw, by0, sp.z - bw),
      new THREE.Vector3(sp.x + bw, by0, sp.z + bw), new THREE.Vector3(sp.x - bw, by0, sp.z + bw),
      new THREE.Vector3(sp.x - bw, by1, sp.z - bw), new THREE.Vector3(sp.x + bw, by1, sp.z - bw),
      new THREE.Vector3(sp.x + bw, by1, sp.z + bw), new THREE.Vector3(sp.x - bw, by1, sp.z + bw),
    ]
    const nUp = new THREE.Vector3(0, 1, 0)
    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4
      const nSide = new THREE.Vector3().subVectors(pts[kn], pts[k]).cross(nUp).normalize()
      pushSmoothQuad(pts[4 + k], pts[4 + kn], pts[k], pts[kn], nSide, nSide, nSide, nSide, cBasket)
      const top = new THREE.Vector3(pts[4 + k].x, skirtY, pts[4 + k].z)
      const off = new THREE.Vector3(0.05, 0, 0.05)
      pushSmoothQuad(top, top.clone().add(off), pts[4 + k], pts[4 + k].clone().add(off), nSide, nSide, nSide, nSide, cRope)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: new THREE.Color(0xffaa5a), emissiveIntensity: 0.05 })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-mood-balloons-mesh'
  mesh.frustumCulled = false
  enableReflect(mesh)
  root.add(mesh)
  group.add(root)

  return {
    root,
    update(t, night) {
      root.position.y = Math.sin(t * 0.45) * 1.1
      mat.emissiveIntensity = 0.04 + night * 0.28
    },
  }
}

// ── 5. 灵湖三簇音乐喷泉水柱（登水面反射）──────────────────────────────────

const FOUNTAINS: readonly { x: number; z: number; scale: number }[] = [
  { x: 112, z: 146, scale: 1.0 },
  { x: 96,  z: 98,  scale: 1.22 }, // 南中灵湖亲水视角正中水幕喷泉！
  { x: 74,  z: 44,  scale: 1.15 },
]

function buildLakeFountains(group: THREE.Group, mobile: boolean): {
  mat: THREE.ShaderMaterial
  update: (t: number, tintA: number, tintB: number, night: number) => void
} {
  const jetsPer = mobile ? 9 : 13
  const dotsPerJet = mobile ? 20 : 28
  const total = FOUNTAINS.length * jetsPer * dotsPerJet
  const pos = new Float32Array(total * 3)
  const col = new Float32Array(total * 3)
  const size = new Float32Array(total)
  const phase = new Float32Array(total)
  const kind = new Float32Array(total)
  for (let i = 0; i < total; i++) {
    phase[i] = (i * 0.27) % 1
    kind[i] = 0
  }

  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const colA = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage)
  const sizeA = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('aColor', colA)
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1))

  const mat = createSparkMaterial({ additive: true, coreSharp: 6.2, maxPx: 13, name: 'mld-mood-fountain' })
  const points = new THREE.Points(geo, mat)
  points.name = 'mld-mood-fountain'
  points.frustumCulled = false
  points.renderOrder = 6
  enableReflect(points)
  group.add(points)

  const cA = new THREE.Color(), cB = new THREE.Color(), cM = new THREE.Color()

  const update = (t: number, tintA: number, tintB: number, night: number) => {
    mat.uniforms.uTime.value = t
    mat.uniforms.uGain.value = 0.54 + night * 0.14
    cA.setHex(tintA); cB.setHex(tintB)
    let idx = 0
    for (let f = 0; f < FOUNTAINS.length; f++) {
      const fn = FOUNTAINS[f]
      const pulse = 0.85 + 0.22 * Math.sin(t * 1.4 + f * 1.5)
      for (let j = 0; j < jetsPer; j++) {
        const isCenter = j === 0
        const ang = ((j - 1) / Math.max(1, jetsPer - 1)) * Math.PI * 2 + t * 0.14
        const reach = isCenter ? 0.35 : 8.2 * fn.scale
        const maxH = (isCenter ? 15.5 : 9.4) * fn.scale * pulse
        for (let d = 0; d < dotsPerJet; d++) {
          const u = ((d / dotsPerJet) + t * 0.52 + j * 0.05) % 1
          const h = 4 * u * (1 - u) * maxH
          const r = u * reach
          pos[idx * 3] = fn.x + Math.cos(ang) * r
          pos[idx * 3 + 1] = WATER_Y + 0.25 + h
          pos[idx * 3 + 2] = fn.z + Math.sin(ang) * r
          cM.copy(isCenter ? cA : cB).lerp(cA, 1 - u * 0.55)
          const a = (0.38 + 0.62 * Math.sin(u * Math.PI)) * (isCenter ? 1.08 : 0.86)
          col[idx * 3] = cM.r * a; col[idx * 3 + 1] = cM.g * a; col[idx * 3 + 2] = cM.b * a
          size[idx] = (isCenter ? 1.22 : 0.88) * (0.72 + 0.45 * u)
          idx++
        }
      }
    }
    posA.needsUpdate = true
    colA.needsUpdate = true
    sizeA.needsUpdate = true
  }

  return { mat, update }
}

// ── 6. 入园 3 秒迎宾彩纸高潮 + 精致浮空小泡泡 + 空气金粉 ────────────────────

function buildCelebrationAir(group: THREE.Group, mobile: boolean): {
  points: THREE.Points
  mat: THREE.ShaderMaterial
  update: (t: number, night: number, bubblesOn: boolean, arrivalBoost: number) => void
} {
  const count = mobile ? 140 : 280
  const basePos = new Float32Array(count * 3)
  const pos = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const size = new Float32Array(count)
  const baseSize = new Float32Array(count)
  const phase = new Float32Array(count)
  const kind = new Float32Array(count)

  const zones = [
    { x0: 88, x1: 124, z0: 242, z1: 259, yMin: 2.3, ySpan: 5.8 },
    { x0: 90, x1: 108, z0: 204, z1: 240, yMin: 2.4, ySpan: 6.0 },
  ]
  const confettiHex = [0xff6b8b, 0xffd94a, 0x5ad496, 0x5caeff, 0xffa44a, 0xfff8ea]
  const c = new THREE.Color()
  let seed = 4201
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }

  for (let i = 0; i < count; i++) {
    const z = zones[i % zones.length]
    const x = z.x0 + rand() * (z.x1 - z.x0)
    const y = z.yMin + rand() * z.ySpan
    const zz = z.z0 + rand() * (z.z1 - z.z0)
    basePos[i * 3] = pos[i * 3] = x
    basePos[i * 3 + 1] = pos[i * 3 + 1] = y
    basePos[i * 3 + 2] = pos[i * 3 + 2] = zz
    phase[i] = rand()
    const r = rand()
    if (r < 0.24) {
      kind[i] = 2
      c.setHex(r < 0.12 ? 0xc2f2ff : 0xffdcf2)
      baseSize[i] = 0.14 + rand() * 0.10
    } else if (r < 0.68) {
      kind[i] = 1
      c.setHex(confettiHex[i % confettiHex.length])
      baseSize[i] = 0.16 + rand() * 0.10
    } else {
      kind[i] = 0
      c.setHex(0xffe6a8)
      baseSize[i] = 0.18 + rand() * 0.14
    }
    size[i] = baseSize[i]
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b
  }

  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const sizeA = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3))
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1))

  const mat = createSparkMaterial({ additive: false, coreSharp: 6.5, maxPx: 14, name: 'mld-mood-air' })
  const points = new THREE.Points(geo, mat)
  points.name = 'mld-mood-air'
  points.frustumCulled = false
  points.renderOrder = 7
  group.add(points)

  const update = (t: number, night: number, bubblesOn: boolean, arrivalBoost: number) => {
    mat.uniforms.uTime.value = t
    mat.uniforms.uGain.value = 0.82 + night * 0.12 + arrivalBoost * 0.22
    const speedK = 1 + arrivalBoost * 1.4
    for (let i = 0; i < count; i++) {
      const ph = phase[i] * Math.PI * 2
      const k = kind[i]
      const bx = basePos[i * 3]
      const by = basePos[i * 3 + 1]
      const bz = basePos[i * 3 + 2]
      size[i] = !bubblesOn && k > 1.5 ? 0 : baseSize[i] * (1 + arrivalBoost * 0.28)
      if (k > 1.5) {
        const h = 2.2 + ((by - 2.2 + t * 0.55 * speedK) % 6.0)
        pos[i * 3] = bx + Math.sin(t * 1.1 + ph) * 0.55
        pos[i * 3 + 1] = h
        pos[i * 3 + 2] = bz + Math.cos(t * 0.9 + ph) * 0.55
      } else if (k > 0.5) {
        const h = 2.2 + (((by - 2.2 - t * 0.62 * speedK) % 6.0) + 6.0) % 6.0
        pos[i * 3] = bx + Math.sin(t * 1.6 + ph) * 0.65
        pos[i * 3 + 1] = h
        pos[i * 3 + 2] = bz + Math.cos(t * 1.3 + ph) * 0.50
      } else {
        pos[i * 3] = bx + Math.sin(t * 0.55 + ph) * 0.45
        pos[i * 3 + 1] = by + Math.sin(t * 0.7 + ph) * 0.35
        pos[i * 3 + 2] = bz + Math.cos(t * 0.5 + ph) * 0.45
      }
    }
    posA.needsUpdate = true
    sizeA.needsUpdate = true
  }

  return { points, mat, update }
}

// ── 控制器总装 ─────────────────────────────────────────────────────────────

export interface FestivalMoodHost {
  readonly tier: MldTier
  readonly root: THREE.Group
  readonly dome: THREE.Mesh & { update(): void }
  readonly sun: THREE.DirectionalLight
  readonly hemi: THREE.HemisphereLight
  readonly water: ParkWater
  readonly toon: ToonSet
  readonly onTrack?: (obj: THREE.Object3D, label: string) => void
  readonly onTeleport?: (x: number, z: number, yaw?: number) => void
}

export interface FestivalMoodController {
  /** 当前生效的滤镜 id（realtime 按北京时间映射；票根 / 暗角用）。 */
  readonly mode: FestivalMoodId
  /** 原始设定（realtime = 跟随北京时间）。 */
  readonly setting: FestivalMoodSetting
  readonly active: boolean
  readonly nightOverride: number | null
  readonly sunDirOverride: THREE.Vector3 | null
  /** 本机试玩是否开启园区时间调控（生产为 false；DEV / 4180 本地测服为 true）。 */
  readonly timeControlEnabled: boolean
  setMode(mode: FestivalMoodSetting): void
  /** 当前北京时间营业视图（?mldBjTime / 本机时间调控优先）。 */
  getClockView(): ParkClockView
  /** 本机时间调控状态：当前分钟数 [0, 1440)、是否处于自定义调时、是否暂停流动。 */
  getTimeControlState(): { readonly minutes: number; readonly custom: boolean; readonly paused: boolean }
  /** 设置园内时间（分钟数 0..1439；传 null 回到真实北京时间 UTC+8）。 */
  setTimeMinutes(minutes: number | null): void
  /** 暂停或恢复自定义时间流动（回到实时时自动为 false）。 */
  setTimePaused(paused: boolean): void
  /** 立即切到蓝调烟花盛典 10 秒；已在预览中 / 烟花正上演时返回 false。 */
  startPreview10s(): boolean
  /** 预览剩余秒数（向上取整；0 = 不在预览）。 */
  getPreviewRemainingS(): number
  /** 10 秒预览自然结束（平滑切回实时）时回调一次。 */
  onPreviewEnd(cb: () => void): void
  /** 北京时间进入 22:30–05:59 闭园段时回调一次（是否真返程由 runtime 决定）。 */
  onForceExit(cb: () => void): void
  triggerArrival(): void
  triggerFinale(): void
  goWaterfront(): void
  applyFrame(t: number, renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void
  step(t: number): void
  dispose(): void
}

export function createFestivalMood(host: FestivalMoodHost): FestivalMoodController {
  /** 本机试玩时间调控：DEV 默认开启，guilinol-local-vite.ts 为 4180 置 true；生产构建固定 false。 */
  const localTimeControl = Boolean(import.meta.env.DEV)
  const searchStr = typeof location !== 'undefined' ? location.search : ''
  const isVerify =
    typeof location !== 'undefined' &&
    (new URLSearchParams(searchStr).has('verify') || new URLSearchParams(searchStr).get('mldDiag') === '1')
  let setting: FestivalMoodSetting = readMoodFromUrl()
  const mobile = host.tier === 'mobile'
  const sunVec = new THREE.Vector3()
  const tmpColor = new THREE.Color()
  const tmpShallow = new THREE.Color()
  const tmpDeep = new THREE.Color()
  let arrivalEndAt = typeof performance !== 'undefined' ? performance.now() + 3500 : 0
  let finaleEndAt = 0

  // ── 北京时间营业闭环 + 本机默认 10:00 调时 + 10s 夜场预览 ──────────────
  const urlBjOverride = parseBjTimeOverride(searchStr)
  let customBaseMin: number | null =
    urlBjOverride !== null ? urlBjOverride : localTimeControl && !isVerify ? DEFAULT_LOCAL_TIME_MIN : null
  let customAnchorMs = Date.now()
  let customPaused = urlBjOverride !== null
  const activeOverrideMin = (): number | null => {
    if (customBaseMin === null) return null
    if (customPaused) return customBaseMin
    return (((customBaseMin + Math.max(0, Date.now() - customAnchorMs) / 60_000) % 1440) + 1440) % 1440
  }
  const clockView = () => parkClockAt(Date.now(), activeOverrideMin())
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : 0)
  let previewEndAt = 0
  const previewActive = () => previewEndAt > nowMs()
  const previewEndCbs: (() => void)[] = []
  const forceExitCbs: (() => void)[] = []
  let forceExitFired = false

  // 时段过渡复用缓冲（零每帧分配）：白天日轨 / 日→黄昏 / 黄昏→夜 都写进这里（纯函数见 mood-presets.ts）。
  const scratch = clonePreset(PHASE_PRESETS.day)

  const targetPreset = (): MoodPreset | null => {
    if (previewActive()) return PHASE_PRESETS.fireworks
    if (setting === 'off') return null
    if (setting === 'realtime') {
      const cv = clockView()
      const exactMin = cv.msOfDay / 60_000
      // 本机调时拖到 06:00–09:59 晨光区时展示真实朝阳过渡，而非漆黑闭园夜色
      if (localTimeControl && customBaseMin !== null && exactMin >= 360 && exactMin < PARK_OPEN_MIN) {
        return dayPresetAtMinute(exactMin, scratch)
      }
      return realtimePresetAt(exactMin, cv.phase, scratch)
    }
    return PRESETS[setting]
  }
  const effectiveId = (): FestivalMoodId => {
    if (previewActive()) return 'bluehour'
    if (setting !== 'realtime') return setting
    const cv = clockView()
    if (localTimeControl && customBaseMin !== null && cv.minutes >= 360 && cv.minutes < PARK_OPEN_MIN) return 'off'
    return cv.phase === 'day' ? 'off' : cv.phase === 'dusk' ? 'golden' : 'bluehour'
  }

  let cur: MutableMoodPreset | null = null
  let lastT = -1

  let atmoSaved = false
  const skyOrig: Record<string, THREE.Color | undefined> = {}
  const skyLocal = {
    zenith: new THREE.Color(),
    horizon: new THREE.Color(),
    glow: new THREE.Color(),
    cloudLit: new THREE.Color(),
    cloudShade: new THREE.Color(),
  }
  // 园区专属 sky-overhaul 参数：入园把天穹材质里共享的 uSkyMood / uSkyCloud / uDay* 等槽位换成本地对象
  // （只换 uniforms 字典条目，不改 look/**、不重编译 shader），主城阴雾 / 蓝调 / 风暴不再漏进笑满天天空；出园换回。
  const skyFx = {
    uSkyMood: { value: new THREE.Vector4() },
    uSkyCloud: { value: new THREE.Vector4() },
    uSkyFx: { value: new THREE.Vector4() },
    uDayZenith: { value: new THREE.Vector4() },
    uDayHorizon: { value: new THREE.Vector4() },
    uDayCloudLit: { value: new THREE.Vector4() },
    uDayCloudMid: { value: new THREE.Vector4() },
    uDayCloudShd: { value: new THREE.Vector4() },
    uLunarParams: { value: new THREE.Vector4(0.64, 0, 0.55, 0.45) },
    uMoonDir: { value: new THREE.Vector3(NIGHT_MOON_DIR[0], NIGHT_MOON_DIR[1], NIGHT_MOON_DIR[2]).normalize() },
    uDayCloudFx: { value: new THREE.Vector4(0, 0, 1, 1) },
  }
  type SkyFxKey = keyof typeof skyFx
  const SKY_FX_KEYS = Object.keys(skyFx) as SkyFxKey[]
  const skyFxOrig: Partial<Record<SkyFxKey, THREE.IUniform>> = {}
  let skyFxBound = false
  const skyLin = new THREE.Color()
  const skyLin2 = new THREE.Color()
  const bindSkyFx = (du: Record<string, THREE.IUniform>) => {
    if (skyFxBound) return
    for (const k of SKY_FX_KEYS) {
      if (!du[k]) continue
      skyFxOrig[k] = du[k]
      du[k] = skyFx[k]
    }
    skyFxBound = true
  }
  const unbindSkyFx = () => {
    if (!skyFxBound) return
    const du = (host.dome.material as THREE.ShaderMaterial).uniforms
    if (du) for (const k of SKY_FX_KEYS) if (skyFxOrig[k]) du[k] = skyFxOrig[k]
    skyFxBound = false
  }
  const updateSkyFx = (p: MoodPreset | MutableMoodPreset) => {
    // 夜色权重：skyNight 0.3 → 0.9 渐入园区深蓝天顶 / 地平线覆盖（白天为 0，走干净瑞利蓝天）
    const nk = Math.min(1, Math.max(0, (p.skyNight - 0.3) / 0.6))
    const oCloud = skyFxOrig.uSkyCloud?.value as THREE.Vector4 | undefined
    const oFx = skyFxOrig.uSkyFx?.value as THREE.Vector4 | undefined
    const oDay = skyFxOrig.uDayCloudFx?.value as THREE.Vector4 | undefined
    skyFx.uSkyMood.value.set(p.skyMood[0], p.skyMood[1], p.skyMood[2], p.skyMood[3])
    skyFx.uSkyCloud.value.set(0, p.cloudCover, p.cirrus, oCloud ? oCloud.w : 0)
    skyFx.uSkyFx.value.set(oFx ? oFx.x : 0, oFx ? oFx.y : 0, (p.skyMood[0] * 0.45 + p.skyMood[1]) * (1 - nk), 0)
    skyFx.uDayCloudFx.value.set(oDay ? oDay.x : 0, oDay ? oDay.y : 0, 1, p.cloudThick)
    skyFx.uLunarParams.value.w = p.starBoost
    skyLin.setHex(p.skyZenith)
    skyFx.uDayZenith.value.set(skyLin.r, skyLin.g, skyLin.b, nk * 0.85)
    // 黄昏（twilight）同样借 uDay* 覆盖：蜜桃地平线 + 暖金云边，压掉内置晚霞的紫粉 venus 带
    const tw = p.skyMood[0] * (1 - nk)
    const horW = Math.max(nk * 0.7, tw * 0.6)
    const cloudW = Math.max(nk * 0.75, tw * 0.35)
    skyLin.setHex(p.skyHorizon)
    skyFx.uDayHorizon.value.set(skyLin.r, skyLin.g, skyLin.b, horW)
    skyLin.setHex(p.cloudLit)
    skyLin2.setHex(p.cloudShade)
    skyFx.uDayCloudLit.value.set(skyLin.r, skyLin.g, skyLin.b, cloudW)
    skyFx.uDayCloudShd.value.set(skyLin2.r, skyLin2.g, skyLin2.b, cloudW)
    skyLin.lerp(skyLin2, 0.5)
    skyFx.uDayCloudMid.value.set(skyLin.r, skyLin.g, skyLin.b, cloudW)
  }
  // 夜间加色光池（build.ts 'mld-pools' 路灯光池 + 园门返程巴士 'mld-return-bus' 车头洗地光）叠在暖地面上易冲白：
  // 园内运行时把这些 washMaterial 的 uGain 收到 0.55 倍，出园还原（只在找到时遍历一次，逐帧零分配）。
  const washTargets: { u: THREE.IUniform; base: number }[] = []
  let washFound = 0
  let washTries = 0
  const collectWash = (o: THREE.Object3D | undefined) => {
    o?.traverse((c) => {
      const u = ((c as THREE.Mesh).material as THREE.ShaderMaterial | undefined)?.uniforms
      if (!u?.uGain || !u.uKind || u.uKind.value !== 0 || !('uMap' in u)) return
      if (!washTargets.some((t) => t.u === u.uGain)) washTargets.push({ u: u.uGain, base: u.uGain.value as number })
    })
  }
  const tameWash = (k: number) => {
    if (washFound !== 3 && washTries <= 900 && washTries++ % 60 === 0) {
      const top = host.root.parent ?? host.root
      if (!(washFound & 1)) {
        const o = top.getObjectByName('mld-pools')
        if (o) { collectWash(o); washFound |= 1 }
      }
      if (!(washFound & 2)) {
        const o = top.getObjectByName('mld-return-bus') ?? top.getObjectByName('merryland-bus')
        if (o) { collectWash(o); washFound |= 2 }
      }
    }
    for (const t of washTargets) t.u.value = t.base * k
  }
  const saved = {
    hazeNear: new THREE.Color(),
    hazeFar: new THREE.Color(),
    horizon: new THREE.Color(),
    fog: new THREE.Vector4(),
    grade: new THREE.Vector2(),
    sun: new THREE.Vector3(),
    night: 0,
  }
  const syncBodyAttr = (m: FestivalMoodId) => {
    if (typeof document !== 'undefined') {
      if (m === 'off') delete document.body.dataset.mldMood
      else document.body.dataset.mldMood = m
    }
  }

  // 天穹园区补丁（一次重编译）：夜场压净太阳盘、白昼大日轮 + 日冕、天色饱和、烟花天光；出园复位中性。
  let skyU: ParkSkyUniforms | null = null
  const patchDomeDisc = () => {
    if (!skyU) skyU = patchParkSky(host.dome.material as THREE.ShaderMaterial)
  }

  const saveAtmo = () => {
    if (atmoSaved) return
    atmoSaved = true
    saved.hazeNear.copy(atmo.uHazeNear.value)
    saved.hazeFar.copy(atmo.uHazeFar.value)
    saved.horizon.copy(atmo.uHorizon.value)
    saved.fog.copy(atmo.uFog.value)
    saved.grade.copy(atmo.uGrade.value)
    saved.sun.copy(atmo.uSun.value)
    saved.night = atmo.uNight.value
    const du = (host.dome.material as THREE.ShaderMaterial).uniforms
    if (du) {
      for (const k of ['zenith', 'horizon', 'glow', 'cloudLit', 'cloudShade'] as const) {
        if (du[k]?.value instanceof THREE.Color) skyOrig[k] = du[k].value
      }
    }
  }
  const restoreAtmo = () => {
    host.toon.setMoodGrade(0, 0, 0, 0, 0, 0, 0, 0)
    host.toon.setCraft(0, 0, 0, 0)
    syncBodyAttr('off')
    if (skyU) resetParkSky(skyU)
    unbindSkyFx()
    for (const t of washTargets) t.u.value = t.base
    if (!atmoSaved) return
    atmo.uHazeNear.value.copy(saved.hazeNear)
    atmo.uHazeFar.value.copy(saved.hazeFar)
    atmo.uHorizon.value.copy(saved.horizon)
    atmo.uFog.value.copy(saved.fog)
    atmo.uGrade.value.copy(saved.grade)
    atmo.uSun.value.copy(saved.sun)
    atmo.uNight.value = saved.night
    const du = (host.dome.material as THREE.ShaderMaterial).uniforms
    if (du) {
      for (const k of ['zenith', 'horizon', 'glow', 'cloudLit', 'cloudShade'] as const) {
        if (du[k] && skyOrig[k]) du[k].value = skyOrig[k]
      }
    }
  }

  let group: THREE.Group | null = null
  let beams: ReturnType<typeof buildSkySearchlights> | null = null
  let bunting: ReturnType<typeof buildBuntingBulbsAndLanterns> | null = null
  let balloons: ReturnType<typeof buildHotAirBalloons> | null = null
  let fireworks: ReturnType<typeof createFireworksShow> | null = null
  let sunGlare: ReturnType<typeof createSunGlare> | null = null
  let camRef: THREE.Camera | null = null
  const camLocal = new THREE.Vector3()
  let fountains: ReturnType<typeof buildLakeFountains> | null = null
  let air: ReturnType<typeof buildCelebrationAir> | null = null
  let mist: ReturnType<typeof buildLakeMist> | null = null

  const ensureProps = () => {
    if (group) return
    group = new THREE.Group()
    group.name = 'mld-festival-mood'
    beams = buildSkySearchlights(group, mobile)
    bunting = buildBuntingBulbsAndLanterns(group, mobile)
    balloons = buildHotAirBalloons(group, mobile)
    fireworks = createFireworksShow(group, mobile)
    sunGlare = createSunGlare(group)
    fountains = buildLakeFountains(group, mobile)
    air = buildCelebrationAir(group, mobile)
    mist = buildLakeMist(group, mobile)
    host.root.add(group)
    host.onTrack?.(group, 'festival-mood')
  }

  if (setting !== 'off') {
    ensureProps()
    syncBodyAttr(effectiveId())
  }

  const applyEnv = (p: MoodPreset | MutableMoodPreset) => {
    saveAtmo()
    patchDomeDisc()
    syncBodyAttr(effectiveId())
    // 烟花闪光（上一帧汇总的线性 RGB）：环境光 / 雾 / 天穹 / 水面整屏随烟花颜色闪
    const fl = fireworks && cur ? fireworks.flash.rgb : null
    const fr = fl ? fl.r : 0, fg = fl ? fl.g : 0, fb = fl ? fl.b : 0
    host.sun.color.setHex(p.sunColor)
    host.sun.intensity = p.sunPower
    host.hemi.color.setHex(p.hemiSky)
    host.hemi.groundColor.setHex(p.hemiGround)
    host.hemi.intensity = p.hemiPower
    if (fl) {
      const k = 1 / Math.max(0.4, p.hemiPower)
      host.hemi.color.r += fr * 0.8 * k; host.hemi.color.g += fg * 0.8 * k; host.hemi.color.b += fb * 0.8 * k
      host.hemi.groundColor.r += fr * 0.5 * k; host.hemi.groundColor.g += fg * 0.5 * k; host.hemi.groundColor.b += fb * 0.5 * k
    }

    const du = (host.dome.material as THREE.ShaderMaterial).uniforms
    if (du) {
      skyLocal.zenith.setHex(p.skyZenith)
      skyLocal.horizon.setHex(p.skyHorizon)
      skyLocal.glow.setHex(p.skyGlow)
      skyLocal.cloudLit.setHex(p.cloudLit)
      skyLocal.cloudShade.setHex(p.cloudShade)
      if (du.zenith) du.zenith.value = skyLocal.zenith
      if (du.horizon) du.horizon.value = skyLocal.horizon
      if (du.glow) du.glow.value = skyLocal.glow
      if (du.cloudLit) du.cloudLit.value = skyLocal.cloudLit
      if (du.cloudShade) du.cloudShade.value = skyLocal.cloudShade
      if (du.sunUp) du.sunUp.value = p.sunUp
      if (du.cover) du.cover.value = p.cloudCover
      if (du.uNight) du.uNight.value = p.skyNight
      if (skyU) applyParkSky(skyU, p, fr, fg, fb, fireworks ? fireworks.flash.dir : null)
      bindSkyFx(du)
      if (skyFxBound) updateSkyFx(p)
    }
    tameWash(0.55)

    // 天穹 / 云 / 水面高光用 skySunDir（黄昏贴地红日），场景受光仍按 sunDir（防低角度平地发灰）
    atmo.uSun.value.set(p.skySunDir[0], p.skySunDir[1], p.skySunDir[2]).normalize()
    atmo.uNight.value = p.skyNight
    // 雾在色彩编码之后混合（look/atmosphere fog_fragment），雾色须是显示空间值：按 Linear 口径直存 hex，
    // 避免 sRGB→linear 二次压暗成灰雾；谷底雾增益 uFog.y 由园区接管，主城阴 / 雾天增益不再漏进园内。
    atmo.uHazeNear.value.setHex(p.hazeNear, THREE.LinearSRGBColorSpace)
    atmo.uHazeFar.value.setHex(p.hazeFar, THREE.LinearSRGBColorSpace)
    atmo.uHorizon.value.setHex(p.hazeHorizon, THREE.LinearSRGBColorSpace)
    if (fl) {
      atmo.uHazeNear.value.r += fr * 0.08; atmo.uHazeNear.value.g += fg * 0.08; atmo.uHazeNear.value.b += fb * 0.08
      atmo.uHazeFar.value.r += fr * 0.14; atmo.uHazeFar.value.g += fg * 0.14; atmo.uHazeFar.value.b += fb * 0.14
      atmo.uHorizon.value.r += fr * 0.2; atmo.uHorizon.value.g += fg * 0.2; atmo.uHorizon.value.b += fb * 0.2
    }
    atmo.uFog.value.x = p.fogDist
    atmo.uFog.value.y = p.fogBoost
    atmo.uGrade.value.set(p.gradeSat, p.gradeContrast)

    host.toon.setMoodGrade(
      p.archWash[0], p.archWash[1], p.archWash[2], p.archWash[3],
      p.filmGrade[0], p.filmGrade[1], p.filmGrade[2], p.filmGrade[3],
    )
    const nightK = Math.min(1, Math.max(0, (p.night - 0.30) / 0.55))
    host.toon.setCraft(1.0, 0.92, nightK * 0.92, nightK * 0.85)

    tmpColor.setHex(p.waterSky)
    tmpColor.r += fr * 0.55; tmpColor.g += fg * 0.55; tmpColor.b += fb * 0.55
    tmpShallow.setHex(p.waterShallow)
    tmpDeep.setHex(p.waterDeep)
    host.water.setMoodTint?.(tmpColor, p.waterGlint, p.waterLampGlow, tmpShallow, tmpDeep, p.waterFireworkRefl)
  }

  const ctrl: FestivalMoodController = {
    get mode() {
      return effectiveId()
    },
    get setting() {
      return setting
    },
    get active() {
      return setting !== 'off' || previewActive()
    },
    get nightOverride() {
      const p = cur ?? targetPreset()
      return p ? p.night : null
    },
    get sunDirOverride() {
      const p = cur ?? targetPreset()
      if (!p) return null
      return sunVec.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize()
    },
    get timeControlEnabled() {
      return localTimeControl
    },
    setMode(next) {
      setting = next
      if (next !== 'off' || previewActive()) {
        ensureProps()
        if (group) group.visible = true
        syncBodyAttr(effectiveId())
      } else {
        if (group) group.visible = false
        restoreAtmo()
        cur = null
      }
    },
    getClockView: clockView,
    getTimeControlState() {
      const cv = clockView()
      return { minutes: cv.minutes, custom: customBaseMin !== null, paused: customBaseMin !== null && customPaused }
    },
    setTimeMinutes(minutes) {
      previewEndAt = 0
      if (minutes === null || !Number.isFinite(minutes)) {
        customBaseMin = null
        customPaused = false
      } else {
        customBaseMin = (((minutes % 1440) + 1440) % 1440)
        customAnchorMs = Date.now()
      }
      if (setting === 'off') {
        setting = 'realtime'
        ensureProps()
        if (group) group.visible = true
      }
      syncBodyAttr(effectiveId())
    },
    setTimePaused(paused) {
      if (customBaseMin === null) {
        if (!paused) return
        customBaseMin = clockView().msOfDay / 60_000
        customAnchorMs = Date.now()
        customPaused = true
        return
      }
      if (paused && !customPaused) {
        customBaseMin = activeOverrideMin() ?? customBaseMin
        customPaused = true
      } else if (!paused && customPaused) {
        customAnchorMs = Date.now()
        customPaused = false
      }
    },
    startPreview10s() {
      if (previewActive() || clockView().fireworksLive) return false
      previewEndAt = nowMs() + 10_000
      ensureProps()
      if (group) group.visible = true
      syncBodyAttr(effectiveId())
      return true
    },
    getPreviewRemainingS() {
      return Math.max(0, Math.ceil((previewEndAt - nowMs()) / 1000))
    },
    onPreviewEnd(cb) {
      previewEndCbs.push(cb)
    },
    onForceExit(cb) {
      forceExitCbs.push(cb)
    },
    triggerArrival() {
      if (typeof performance !== 'undefined') arrivalEndAt = performance.now() + 3500
    },
    triggerFinale() {
      if (typeof performance !== 'undefined') finaleEndAt = performance.now() + 14000
    },
    goWaterfront() {
      host.onTeleport?.(WATERFRONT_VANTAGE.x, WATERFRONT_VANTAGE.z, WATERFRONT_VANTAGE.yaw)
    },
    step(t) {
      const now = nowMs()
      if (previewEndAt > 0 && now >= previewEndAt) {
        previewEndAt = 0
        for (const cb of previewEndCbs) cb()
      }
      const cv = clockView()
      if (cv.phase !== 'closed') forceExitFired = false
      else if (!forceExitFired && !previewActive() && !localTimeControl) {
        forceExitFired = true
        for (const cb of forceExitCbs) cb()
      }
      if (!cur) return
      if (group) group.visible = true
      const arrivalBoost = arrivalEndAt > now ? Math.min(1, (arrivalEndAt - now) / 3500) : 0
      const finaleBoost = finaleEndAt > now ? Math.min(1.25, (finaleEndAt - now) / 1500) : 0
      beams?.update(t, cur.beamStrength)
      bunting?.updateFlags(t, cur.lanternStrength, cur.fireflyStrength)
      if (bunting) {
        bunting.bulbsMat.uniforms.uTime.value = t
        bunting.bulbsMat.uniforms.uGain.value = cur.bulbBoost
      }
      balloons?.update(t, cur.night)
      if (fireworks) {
        const cam = camRef ? host.root.worldToLocal(camLocal.copy(camRef.position)) : null
        fireworks.update(t, cv.msOfDay, cur.fireworksStrength, previewActive() ? 1 : Math.min(1, finaleBoost), cam)
      }
      fountains?.update(t, cur.fountainTint[0], cur.fountainTint[1], cur.night)
      air?.update(t, cur.night, cur.bubblesOn, arrivalBoost)
      mist?.update(t, cur.mistStrength)
    },
    applyFrame(t, renderer, camera) {
      camRef = camera
      const tgt = targetPreset()
      if (tgt) {
        if (!cur) cur = clonePreset(tgt)
        else {
          const dt = lastT >= 0 ? Math.min(0.1, Math.max(0, t - lastT)) : 0.016
          blendPreset(cur, tgt, 1 - Math.exp(-dt / 0.85))
        }
        applyEnv(cur)
        sunGlare?.sync(cur, camera, t)
        const h = renderer.domElement.height || 720
        const scale = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)))
        if (bunting) bunting.bulbsMat.uniforms.uScale.value = scale
        if (fireworks) fireworks.setViewport(scale, h)
        if (fountains) fountains.mat.uniforms.uScale.value = scale
        if (air) air.mat.uniforms.uScale.value = scale
      } else if (cur) {
        if (group) group.visible = false
        restoreAtmo()
        cur = null
      }
      lastT = t
      this.step(t)
    },
    dispose() {
      restoreAtmo()
      previewEndAt = 0
      previewEndCbs.length = 0
      forceExitCbs.length = 0
      cur = null
      if (typeof window !== 'undefined') delete (window as unknown as Record<string, unknown>).__mldMood
      group = null
      beams = null
      bunting = null
      balloons = null
      fireworks = null
      sunGlare = null
      camRef = null
      fountains = null
      air = null
      mist = null
    },
  }

  if (typeof window !== 'undefined') {
    ;(window as unknown as Record<string, unknown>).__mldMood = {
      get: () => setting,
      set: (m: FestivalMoodSetting) => ctrl.setMode(m),
      goWaterfront: () => ctrl.goWaterfront(),
      finale: () => ctrl.triggerFinale(),
      clock: () => ctrl.getClockView(),
      preview: () => ctrl.startPreview10s(),
      timeState: () => ctrl.getTimeControlState(),
      setTime: (v: number | string | null) => {
        if (typeof v === 'string') {
          const parsed = parseBjTimeOverride(`mldBjTime=${v}`)
          ctrl.setTimeMinutes(parsed)
        } else {
          ctrl.setTimeMinutes(v)
        }
      },
      setPaused: (on: boolean) => ctrl.setTimePaused(Boolean(on)),
    }
  }
  return ctrl
}
