/**
 * 月老阁（mantuoluo.yuelao）V3.2 极致东方美学 3D 视觉奇观与动态场景层（L2 · Three.js + 自定义 GLSL）。
 *
 * 三次绘制（双档均 ≤ 3 DC，零贴图占用，离阁心 >70 m / 移动 >40 m 整组隐藏 = 0 DC）：
 * 1. cutout（1 DC，共享 ctx.toon.slot('cutout', geo)）：
 *    - 岸上 4.1 m「三生同心月洞亭」（汉白玉须弥座 + 朱漆满月拱门 + 黛青瓦垄飞檐顶 + 16 枚显眼大尺寸玩家刻锁/祈福牌挂位 + 螺旋相扣双环红绳结）；
 *    - 东岸「三生缘镜留影台」（雕花紫檀月牙铜镜案，保留 exitHook）；
 *    - 队列旁 16 边微弧雕花油纸伞（LatheGeometry + 金骨 + 玉穗）；
 *    - 殿内供案雕花紫檀灵签筒（可摇晃竹签）+ 龙凤喜烛座；
 *    - 环岛灵湖 24 朵（移动 12 朵，左右严格对称）荷花水灯黛青荷叶托盘（严格避开月老堤 CAUSE）。
 * 2. radiance（1 DC，自定义五通道 GLSL ShaderMaterial，零阴影马赛克、零贴图）：
 *    - aMode 0：悬天玉月 · 鎏金星宿法阵（精准下压至 y=8.8 m 完整避开顶栏 HUD；白天玉金实体边、夜晚冷暖月辉、红鸾大典高饱和赤金血月 + 扩散莲华波）；
 *    - aMode 1：飞天流光红绫绕阁（56/28 段丝滑样条，锚定二三层飞檐向玉月飘扬，绝不戳水，丝绸暗金滚边 + 奔流金砂）；
 *    - aMode 2：殿内镂空祥云玉月背屏 + 悬浮双心灵珠 + 极柔和暖橘粉水面莲光倒影（花亮水暗、绝不发白发绿！）；
 *    - aMode 3：殿内倾泻至南阶的暖金体积霞光柱（白天清晰可见 God Rays）；
 *    - aMode 4：自发光温润粉玉荷花瓣（24/12 朵双层舒展莲瓣：根部桃红 -> 瓣尖樱白，夜里温润发光 1.4x，彻底杜绝黑紫三角块！）。
 * 3. particles（1 DC，0 三角面，THREE.Points 自定义 SDF 片元着色器）：
 *    - aKind 0：不对称飘落樱桃花瓣（带微心形瓣缺口，非正五角星雪花，立体旋转飘舞且避开正门匾额）；
 *    - aKind 1：暖橘红火焰孔明灯（大尺寸、朱红顶 -> 炽橘身 -> 金焰芯，常规静谧 6 盏，红鸾大典瞬间 90 盏齐升震撼霸屏！）；
 *    - aKind 2：灵湖金砂流萤与殿内檀香微尘。
 *
 * 红线：零八面体低模，零肤色十六进制，离园 dispose() 100% 释放，Node 单测环境安全运行。
 */
import * as THREE from 'three'
import { Bucket, CAM_CLEAR, CAM_CLEAR_GLSL, Kit, glowScale } from '../../../kit.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { hipShape, paintRoof } from '../../kits/chinese.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { YUELAO_BUDGET, YUELAO_COLORS, YUELAO_SITE, YUELAO_SPOTS, isClearOfCauseway } from './palette.ts'

export interface YuelaoSceneOpts {
  readonly toon: ModCtx['toon']
  readonly tier: 'desktop' | 'mobile'
}

export interface YuelaoLockVis {
  readonly slotIndex: number
  readonly kind: 'wood' | 'jade'
}

export interface YuelaoSceneState {
  readonly knotLocked: boolean
  readonly incenseGlow: number
  readonly tourActive: boolean
}

export interface YuelaoScene {
  readonly group: THREE.Group
  readonly stats: { readonly dc: number; readonly tri: number; readonly particleCount: number }
  readonly primaryMesh: THREE.Mesh
  spawnLantern(kind: 'lotus' | 'sky'): void
  triggerSky(level: 1 | 2 | 3, durationS?: number): void
  setKnot(locked: boolean): void
  syncLocks(locks: readonly YuelaoLockVis[]): void
  pulseShake(): void
  step(dt: number, t: number, night: number, px: number, pz: number, state: YuelaoSceneState): void
  reset(): void
  dispose(): void
}

const TAU = Math.PI * 2
const C = YUELAO_COLORS
const S = YUELAO_SITE
const SP = YUELAO_SPOTS

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

class RadianceBuilder {
  private readonly pos: number[] = []
  private readonly nor: number[] = []
  private readonly uv: number[] = []
  private readonly col: number[] = []
  private readonly mode: number[] = []
  private readonly seed: number[] = []
  private readonly tmpC = new THREE.Color()

  addQuad(
    cx: number, cy: number, cz: number,
    w: number, h: number,
    ry: number, rx: number,
    hex: number, modeVal: number, seedVal: number,
    rz = 0,
  ): number {
    const start = this.pos.length / 3
    const hw = w * 0.5
    const hh = h * 0.5
    const pts: readonly [number, number, number, number, number][] = [
      [-hw, -hh, 0, 0, 0],
      [hw, -hh, 0, 1, 0],
      [hw, hh, 0, 1, 1],
      [-hw, -hh, 0, 0, 0],
      [hw, hh, 0, 1, 1],
      [-hw, hh, 0, 0, 1],
    ]
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'))
    const v = new THREE.Vector3()
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(q).normalize()
    this.tmpC.setHex(hex)
    for (const [lx, ly, lz, u, vv] of pts) {
      v.set(lx, ly, lz).applyQuaternion(q)
      this.pos.push(cx + v.x, cy + v.y, cz + v.z)
      this.nor.push(n.x, n.y, n.z)
      this.uv.push(u, vv)
      this.col.push(this.tmpC.r, this.tmpC.g, this.tmpC.b)
      this.mode.push(modeVal)
      this.seed.push(seedVal)
    }
    return start
  }

  /** 添加自发光多层舒展荷花瓣（mode 4，底宽收圆、瓣尖舒展，彻底消灭夜黑塑料雪糕筒！）。 */
  addLotusPetals(cx: number, cy: number, cz: number, scale: number, yaw: number, mobile: boolean, seedVal: number): void {
    const outerN = mobile ? 5 : 6
    const innerN = mobile ? 4 : 5
    // 外层舒展莲瓣（倾角 -0.95 rad 优雅敞开）
    for (let i = 0; i < outerN; i++) {
      const a = yaw + (i / outerN) * TAU
      const dist = 0.25 * scale
      this.addQuad(
        cx + Math.sin(a) * dist,
        cy + 0.14 * scale,
        cz + Math.cos(a) * dist,
        0.26 * scale,
        0.30 * scale,
        a,
        -0.95,
        C.lotus.petal,
        4.0,
        seedVal + i * 0.07,
      )
    }
    // 内层含苞玉瓣（倾角 -0.45 rad 轻拢蕊心）
    for (let i = 0; i < innerN; i++) {
      const a = yaw + ((i + 0.5) / innerN) * TAU
      const dist = 0.14 * scale
      this.addQuad(
        cx + Math.sin(a) * dist,
        cy + 0.17 * scale,
        cz + Math.cos(a) * dist,
        0.20 * scale,
        0.25 * scale,
        a,
        -0.45,
        C.petals.cherry,
        4.0,
        seedVal + 0.5 + i * 0.07,
      )
    }
  }

  addFlatQuad(
    cx: number, cy: number, cz: number,
    w: number, d: number,
    hex: number, modeVal: number, seedVal: number,
  ): number {
    const start = this.pos.length / 3
    const hw = w * 0.5
    const hd = d * 0.5
    const pts: readonly [number, number, number, number][] = [
      [-hw, -hd, 0, 0],
      [hw, -hd, 1, 0],
      [hw, hd, 1, 1],
      [-hw, -hd, 0, 0],
      [hw, hd, 1, 1],
      [-hw, hd, 0, 1],
    ]
    this.tmpC.setHex(hex)
    for (const [lx, lz, u, vv] of pts) {
      this.pos.push(cx + lx, cy, cz + lz)
      this.nor.push(0, 1, 0)
      this.uv.push(u, vv)
      this.col.push(this.tmpC.r, this.tmpC.g, this.tmpC.b)
      this.mode.push(modeVal)
      this.seed.push(seedVal)
    }
    return start
  }

  /** 高平滑丝绸飘带（56/28 段，彻底无多边形折角）。 */
  addRibbon(
    curve: THREE.CatmullRomCurve3,
    segs: number,
    widthStart: number,
    widthMid: number,
    widthEnd: number,
    hex: number,
    seedVal: number,
  ): void {
    this.tmpC.setHex(hex)
    const up = new THREE.Vector3(0, 1, 0)
    const side = new THREE.Vector3()
    const tang = new THREE.Vector3()
    const norm = new THREE.Vector3()
    const lefts: THREE.Vector3[] = []
    const rights: THREE.Vector3[] = []
    const norms: THREE.Vector3[] = []
    const us: number[] = []
    for (let i = 0; i <= segs; i++) {
      const u = i / segs
      const pt = curve.getPoint(u)
      curve.getTangent(u, tang).normalize()
      side.crossVectors(tang, up)
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
      else side.normalize()
      const twist = Math.sin(u * Math.PI * 1.8 + seedVal * 5.0) * 0.38
      norm.crossVectors(side, tang).normalize()
      const ct = Math.cos(twist)
      const st = Math.sin(twist)
      const sx = side.x * ct + norm.x * st
      const sy = side.y * ct + norm.y * st
      const sz = side.z * ct + norm.z * st
      const nx = norm.x * ct - side.x * st
      const ny = norm.y * ct - side.y * st
      const nz = norm.z * ct - side.z * st
      // 纺锤形宽窄渐变：两端收尖羽化、中段飘逸宽展
      const w = u < 0.5
        ? widthStart + (widthMid - widthStart) * Math.sin(u * Math.PI)
        : widthEnd + (widthMid - widthEnd) * Math.sin(u * Math.PI)
      const hw = w * 0.5
      lefts.push(new THREE.Vector3(pt.x - sx * hw, pt.y - sy * hw, pt.z - sz * hw))
      rights.push(new THREE.Vector3(pt.x + sx * hw, pt.y + sy * hw, pt.z + sz * hw))
      norms.push(new THREE.Vector3(nx, ny, nz).normalize())
      us.push(u)
    }
    const pushV = (p: THREE.Vector3, n: THREE.Vector3, u: number, v: number) => {
      this.pos.push(p.x, p.y, p.z)
      this.nor.push(n.x, n.y, n.z)
      this.uv.push(u, v)
      this.col.push(this.tmpC.r, this.tmpC.g, this.tmpC.b)
      this.mode.push(1.0)
      this.seed.push(seedVal)
    }
    for (let i = 0; i < segs; i++) {
      const l0 = lefts[i], r0 = rights[i], l1 = lefts[i + 1], r1 = rights[i + 1]
      const n0 = norms[i], n1 = norms[i + 1]
      const u0 = us[i], u1 = us[i + 1]
      pushV(l0, n0, u0, 0)
      pushV(r0, n0, u0, 1)
      pushV(r1, n1, u1, 1)
      pushV(l0, n0, u0, 0)
      pushV(r1, n1, u1, 1)
      pushV(l1, n1, u1, 0)
    }
  }

  addBeamCone(
    tx: number, ty: number, tz: number, rTop: number,
    bx: number, by: number, bz: number, rBot: number,
    segs: number, hex: number, seedVal: number,
  ): void {
    this.tmpC.setHex(hex)
    const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) => {
      this.pos.push(x, y, z)
      this.nor.push(nx, ny, nz)
      this.uv.push(u, v)
      this.col.push(this.tmpC.r, this.tmpC.g, this.tmpC.b)
      this.mode.push(3.0)
      this.seed.push(seedVal)
    }
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU
      const a1 = ((i + 1) / segs) * TAU
      const c0 = Math.cos(a0), s0 = Math.sin(a0)
      const c1 = Math.cos(a1), s1 = Math.sin(a1)
      const u0 = i / segs, u1 = (i + 1) / segs
      const b0x = bx + c0 * rBot, b0z = bz + s0 * rBot
      const b1x = bx + c1 * rBot, b1z = bz + s1 * rBot
      const t0x = tx + c0 * rTop, t0z = tz + s0 * rTop
      const t1x = tx + c1 * rTop, t1z = tz + s1 * rTop
      push(b0x, by, b0z, c0, 0.15, s0, u0, 0)
      push(b1x, by, b1z, c1, 0.15, s1, u1, 0)
      push(t1x, ty, t1z, c1, 0.15, s1, u1, 1)
      push(b0x, by, b0z, c0, 0.15, s0, u0, 0)
      push(t1x, ty, t1z, c1, 0.15, s1, u1, 1)
      push(t0x, ty, t0z, c0, 0.15, s0, u0, 1)
    }
  }

  addOrb(
    cx: number, cy: number, cz: number,
    r: number, wSeg: number, hSeg: number,
    hex: number, modeVal: number, seedVal: number,
  ): number {
    const start = this.pos.length / 3
    const g = new THREE.SphereGeometry(r, wSeg, hSeg)
    const P = g.attributes.position
    const N = g.attributes.normal
    const U = g.attributes.uv
    const idx = g.index
    const len = idx ? idx.count : P.count
    this.tmpC.setHex(hex)
    for (let i = 0; i < len; i++) {
      const k = idx ? idx.getX(i) : i
      this.pos.push(cx + P.getX(k), cy + P.getY(k), cz + P.getZ(k))
      this.nor.push(N.getX(k), N.getY(k), N.getZ(k))
      this.uv.push(U.getX(k), U.getY(k))
      this.col.push(this.tmpC.r, this.tmpC.g, this.tmpC.b)
      this.mode.push(modeVal)
      this.seed.push(seedVal)
    }
    g.dispose()
    return start
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aMode', new THREE.Float32BufferAttribute(this.mode, 1))
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(this.seed, 1))
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(S.x, 8, S.z), 48)
    return g
  }
}

/** 创建五通道东方神韵自定义 ShaderMaterial（玉月/血月 + 丝滑红绫 + 殿内背屏/柔和水光 + 霞光柱 + 发光荷花瓣）。 */
function createRadianceMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uCeremony: { value: 0 },
      uIncense: { value: 0 },
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: /* glsl */ `
      attribute float aMode;
      attribute float aSeed;
      uniform float uTime;
      uniform float uCeremony;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vMode;
      varying float vSeed;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vColor = color;
        vMode = aMode;
        vSeed = aSeed;
        vec3 p = position;
        // Mode 1: 飞天红绫柔波飘动（锚定飞檐端、尾端轻盈飘展）
        if (aMode > 0.5 && aMode < 1.5) {
          float pin = smoothstep(0.0, 0.18, uv.x);
          float speed = 1.55 + uCeremony * 1.5;
          float amp = (0.20 + uCeremony * 0.16) * pin;
          float w1 = sin(uv.x * 7.2 - uTime * speed + aSeed * 6.2831);
          float w2 = cos(uv.x * 13.0 - uTime * (speed * 1.25) + aSeed * 11.3) * 0.30;
          p += normal * (w1 + w2) * amp;
          p.y += sin(uv.x * 4.5 - uTime * 1.0 + aSeed * 9.0) * 0.11 * pin;
        }
        // Mode 2: 殿内悬浮灵珠呼吸
        if (aMode > 1.5 && aMode < 2.5 && aSeed > 10.0 && aSeed < 15.0) {
          p.y += sin(uTime * 2.2) * 0.055;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform float uCeremony;
      uniform float uIncense;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vMode;
      varying float vSeed;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      ${CAM_CLEAR_GLSL}

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        return vnoise(p) * 0.58 + vnoise(p * 2.13 + 3.7) * 0.28 + vnoise(p * 4.31 - 1.9) * 0.14;
      }

      void main() {
        if (mldClearCut(vWorldPos)) discard;
        vec3 col = vColor;
        float alpha = 0.0;

        if (vMode < 0.5) {
          // ── Mode 0: 悬天玉月 / 三生红鸾赤金血月 · 鎏金星宿法阵 ──
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x);

          // 实感玉月盘 (r < 0.56)：白天清晰玉金古画月，夜景清辉满月，大典瞬间幻化赤金血月！
          float disc = 1.0 - smoothstep(0.52, 0.565, r);
          float maria = fbm(p * 3.8 + vec2(0.5, -0.3));
          vec3 dayJade = mix(vec3(0.99, 0.93, 0.78), vec3(0.90, 0.74, 0.44), smoothstep(0.28, 0.56, r));
          vec3 nightMoon = mix(vec3(1.0, 0.97, 0.88), vec3(0.93, 0.84, 0.66), smoothstep(0.20, 0.56, r));
          // 红鸾大典：中心炽金暖橙(#FF8844) -> 中段烈朱赤红(#E62E24) -> 边缘绛红血月(#9C1414)
          vec3 crimsonCore = vec3(1.0, 0.56, 0.28);
          vec3 crimsonMid = vec3(0.91, 0.19, 0.14);
          vec3 crimsonEdge = vec3(0.62, 0.08, 0.09);
          vec3 bloodMoon = mix(crimsonCore, crimsonMid, smoothstep(0.06, 0.36, r));
          bloodMoon = mix(bloodMoon, crimsonEdge, smoothstep(0.36, 0.56, r));

          vec3 moonBase = mix(dayJade, nightMoon, uNight);
          moonBase = mix(moonBase, bloodMoon, uCeremony);
          vec3 moonTex = moonBase * (0.86 + 0.20 * maria);

          // 鎏金实体月环边缘（白昼/夜晚/血月均锐利饱满！）
          float rim = exp(-pow((r - 0.555) * 20.0, 2.0));
          float halo = exp(-r * r * 2.4) * (0.28 + 0.44 * uNight + 0.82 * uCeremony);

          // 内环：十二时辰金纹
          float a1 = ang + uTime * (0.10 + uCeremony * 0.24);
          float ring1 = smoothstep(0.020, 0.004, abs(r - 0.68));
          float ticks1 = smoothstep(0.040, 0.005, abs(r - 0.68)) * smoothstep(0.66, 0.90, cos(a1 * 12.0));
          float arc1 = smoothstep(0.015, 0.002, abs(r - 0.75)) * smoothstep(-0.1, 0.35, sin(a1 * 4.0));

          // 外环：二十八星宿金轨
          float a2 = ang - uTime * (0.07 + uCeremony * 0.20);
          float ring2 = smoothstep(0.016, 0.003, abs(r - 0.86));
          float stars = smoothstep(0.034, 0.005, abs(r - 0.86)) * smoothstep(0.78, 0.97, cos(a2 * 28.0));
          float outerArc = smoothstep(0.011, 0.002, abs(r - 0.94)) * smoothstep(0.0, 0.42, cos(a2 * 8.0));

          // 红鸾大典双层扩散赤金莲华星浪
          float wA = fract(r * 2.0 - uTime * 0.55);
          float cerWave = uCeremony * smoothstep(0.16, 0.0, abs(wA - 0.5)) * (1.0 - r) * 0.95;
          float cerPetals = uCeremony * smoothstep(0.028, 0.004, abs(r - (0.63 + 0.08 * cos(ang * 8.0 + uTime * 0.45)))) * 1.0;

          float sweep = 0.80 + 0.35 * sin(ang * 2.0 - uTime * 1.5);
          vec3 giltCol = mix(vec3(0.84, 0.60, 0.22), vec3(1.0, 0.82, 0.36), clamp(uNight * 0.7 + uCeremony, 0.0, 1.0));
          vec3 haloCol = mix(moonBase, vec3(0.95, 0.24, 0.14), uCeremony * 0.92);
          float runes = clamp(ring1 * 0.85 + ticks1 * 0.98 + arc1 * 0.72 + ring2 * 0.78 + stars * 1.15 + outerArc * 0.58 + cerPetals, 0.0, 1.45) * sweep;

          col = moonTex * disc + giltCol * (rim * 0.95 + runes * 1.12 + cerWave) + haloCol * halo * (0.68 + uCeremony * 0.32);
          float discAlpha = mix(0.84, 0.95, uNight);
          discAlpha = mix(discAlpha, 0.99, uCeremony);
          alpha = clamp(disc * discAlpha + rim * 0.78 + halo * (0.44 + uCeremony * 0.22) + runes * 0.88 + cerWave, 0.0, 0.99);

        } else if (vMode < 1.5) {
          // ── Mode 1: 飞天红绫绕阁（哑光真丝朱砂 + 细腻暗金滚边 + 柔羽边缘，彻底去尖折硬边！）──
          float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
          float sideDist = abs(vUv.y - 0.5) * 2.0;
          float goldTrim = smoothstep(0.74, 0.88, sideDist) * (1.0 - smoothstep(0.88, 0.98, sideDist));
          float silkFold = 0.84 + 0.16 * sin(vUv.x * 16.0 - uTime * 1.6 + vUv.y * 3.6 + vSeed * 7.0);
          float flow = fract(vUv.x * 2.0 - uTime * (0.24 + uCeremony * 0.48) + vSeed);
          float streak = exp(-pow((flow - 0.5) * 8.0, 2.0)) * (0.45 + 0.55 * cos((vUv.y - 0.5) * 6.2831));
          float glitter = smoothstep(0.80, 0.96, vnoise(vec2(vUv.x * 30.0 - uTime * 1.5, vUv.y * 7.0 + vSeed * 13.0)));

          vec3 silkCol = vColor * silkFold;
          vec3 goldCol = vec3(0.94, 0.72, 0.28);
          col = mix(silkCol, goldCol, clamp(goldTrim * 0.62 + streak * (0.34 + uCeremony * 0.56) + glitter * 0.28, 0.0, 0.90));
          col *= (0.94 + uNight * 0.28 + uCeremony * 0.54);
          alpha = edgeFade * (0.76 + goldTrim * 0.12 + uCeremony * 0.10) * (1.0 - smoothstep(0.82, 1.0, sideDist));

        } else if (vMode < 2.5) {
          // ── Mode 2: 殿内祥云背屏(seed<1) / 极柔和暖橘粉水面倒影(seed 1..9) / 灵珠与灯蕊(seed>=10) ──
          if (vSeed < 1.0) {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            if (r > 1.0) discard;
            float ang = atan(p.y, p.x);
            float coreGlow = exp(-r * r * 3.6);
            float aRot = ang + uTime * 0.14;
            float spokes = smoothstep(0.55, 0.95, cos(aRot * 16.0)) * smoothstep(0.28, 0.42, r) * (1.0 - smoothstep(0.78, 0.90, r));
            float outerRing = smoothstep(0.03, 0.005, abs(r - 0.84)) + smoothstep(0.025, 0.005, abs(r - 0.42));
            float lotusRim = smoothstep(0.04, 0.008, abs(r - (0.64 + 0.06 * cos(ang * 8.0 - uTime * 0.1))));
            float boost = 1.05 + uIncense * 0.24 + uCeremony * 0.45;
            vec3 warmGold = vec3(1.0, 0.78, 0.36);
            vec3 warmRed = vec3(0.94, 0.34, 0.22);
            col = mix(warmRed, warmGold, clamp(coreGlow * 0.8 + outerRing + lotusRim, 0.0, 1.0)) * boost;
            alpha = clamp((coreGlow * 0.55 + spokes * 0.50 + outerRing * 0.84 + lotusRim * 0.74) * (0.82 + uNight * 0.18), 0.0, 0.95);
          } else if (vSeed < 10.0) {
            // 严控「花亮水暗」：极柔和暖琥珀橘光圈贴合荷叶水面，绝不发白发绿！
            vec2 p = vUv * 2.0 - 1.0;
            float r2 = dot(p, p);
            if (r2 > 1.0) discard;
            float r = sqrt(r2);
            float ripple = 0.86 + 0.14 * sin(r * 13.0 - uTime * 2.0 + vSeed * 4.0);
            float softGlow = exp(-r2 * 3.4) * ripple;
            vec3 waterReflect = mix(vec3(0.96, 0.44, 0.24), vec3(1.0, 0.64, 0.26), exp(-r2 * 2.8));
            col = waterReflect * (0.95 + uCeremony * 0.28);
            alpha = softGlow * mix(0.12, 0.30 + uCeremony * 0.10, uNight);
          } else if (vSeed >= 29.5) {
            // 莲蕊暖金心火（泪滴柔和烛焰，花心最亮！）
            vec2 q = vUv * 2.0 - 1.0;
            q.x *= mix(1.0, 1.85, clamp((q.y + 0.4) * 0.7, 0.0, 1.0));
            float r2 = dot(q, q);
            if (r2 > 1.0) discard;
            float flicker = 0.90 + 0.12 * sin(uTime * 6.5 + vSeed * 2.7);
            float core = exp(-r2 * 5.2);
            float halo = pow(1.0 - r2, 1.8) * 0.72;
            col = mix(vec3(1.0, 0.60, 0.22), vec3(1.0, 0.90, 0.58), core) * (1.12 + uNight * 0.52 + uCeremony * 0.40) * flicker;
            alpha = clamp((core + halo) * (0.86 + uNight * 0.14), 0.0, 0.98);
          } else {
            // 悬浮同心灵珠 / 喜烛焰 / 宫灯（带垂直暖光渐变，告别死平单色球！）
            float pulse = 0.90 + 0.14 * sin(uTime * 3.4 + vSeed * 2.1);
            vec3 V = normalize(cameraPosition - vWorldPos);
            float rim = 0.55 + 0.45 * abs(dot(normalize(vWorldNormal), V));
            vec3 gradCol = mix(vec3(1.0, 0.76, 0.36), vColor, smoothstep(0.15, 0.85, vUv.y));
            col = gradCol * (1.10 + uNight * 0.45 + uCeremony * 0.45 + uIncense * 0.15) * pulse;
            alpha = clamp(0.88 * rim + 0.12, 0.0, 0.98);
          }

        } else if (vMode < 3.5) {
          // ── Mode 3: 殿内暖金体积霞光柱（白天清晰可辨、夜晚圣洁辉煌！）──
          vec3 V = normalize(cameraPosition - vWorldPos);
          float edgeSoft = pow(abs(dot(normalize(vWorldNormal), V)), 1.35);
          float vertFade = smoothstep(0.0, 0.26, vUv.y) * smoothstep(1.0, 0.58, vUv.y);
          float shimmer = 0.88 + 0.12 * sin(vUv.x * 18.84 + uTime * 0.9);
          col = vec3(1.0, 0.86, 0.54) * (1.15 + uIncense * 0.22 + uCeremony * 0.45);
          alpha = edgeSoft * vertFade * shimmer * (0.24 + uNight * 0.14 + uIncense * 0.05 + uCeremony * 0.14);

        } else {
          // ── Mode 4: 自发光温润粉玉荷花瓣（夜里保持桃花暖粉质感，告别过曝白纸花！）──
          vec2 p = vUv * 2.0 - 1.0; // y: -1底 -> +1瓣尖
          float halfW = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159) * (1.0 - 0.18 * vUv.y);
          float edge = abs(p.x) / max(0.05, halfW);
          if (edge > 1.0 || vUv.y < 0.02 || vUv.y > 0.98) discard;
          float feather = 1.0 - smoothstep(0.84, 1.0, edge);
          // 根部暖桃红(#DF4675) -> 中段柔粉(#F684A8) -> 瓣尖暖樱粉(#FFDDE6)，夜里控亮度不发白
          vec3 basePink = vec3(0.88, 0.27, 0.46);
          vec3 midPink = vec3(0.96, 0.52, 0.66);
          vec3 tipPink = vec3(1.0, 0.85, 0.89);
          vec3 petalC = mix(basePink, midPink, smoothstep(0.0, 0.55, vUv.y));
          petalC = mix(petalC, tipPink, smoothstep(0.55, 1.0, vUv.y));
          float innerCandle = exp(-vUv.y * 2.4) * (0.28 + uNight * 0.58 + uCeremony * 0.35);
          col = petalC * (0.90 + uNight * 0.14 + uCeremony * 0.18) + vec3(1.0, 0.66, 0.26) * innerCandle * 0.48;
          alpha = feather * 0.95;
        }

        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}

/** 创建 GPU 粒子着色器：不对称樱桃花瓣 / 暖橘红大孔明灯 / 金砂流萤（0 三角面）。 */
function createParticleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    fog: false,
    uniforms: {
      uScale: { value: 600 },
      uTime: { value: 0 },
      uNight: { value: 0 },
      uCeremony: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aKind;
      attribute float aRot;
      attribute float aAlpha;
      uniform float uScale;
      uniform float uTime;
      varying vec3 vColor;
      varying float vKind;
      varying float vRot;
      varying float vAlpha;
      void main() {
        vColor = color;
        vKind = aKind;
        vRot = aRot;
        vAlpha = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = max(0.8, -mv.z);
        gl_PointSize = clamp(aSize * uScale / dist, 0.0, 110.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform float uCeremony;
      varying vec3 vColor;
      varying float vKind;
      varying float vRot;
      varying float vAlpha;

      void main() {
        if (vAlpha <= 0.01) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;

        if (vKind < 0.5) {
          // ── aKind 0: 真实不对称单瓣樱桃花剪影（一端微尖、一端花瓣轻缺口，绝非正五角星雪花！）──
          float c = cos(vRot), s = sin(vRot);
          vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          // 随旋转做微透视压扁，呈现空中3D翻滚感
          float tumble = 0.58 + 0.42 * abs(sin(vRot * 0.7));
          q.x /= tumble;
          // 椭圆形花瓣主体 + 顶部轻心形缺口
          vec2 e = vec2(q.x * 1.45, q.y * 1.08);
          float notch = smoothstep(0.32, 0.78, q.y) * exp(-q.x * q.x * 26.0) * 0.24;
          float d = length(e) + notch;
          float mask = 1.0 - smoothstep(0.68, 0.84, d);
          if (mask < 0.02) discard;
          vec3 deepPink = vec3(0.94, 0.42, 0.58);
          vec3 col = mix(deepPink, vColor, smoothstep(-0.5, 0.65, q.y));
          col *= (0.98 + uNight * 0.28 + uCeremony * 0.25);
          gl_FragColor = vec4(col, mask * vAlpha * 0.92);

        } else if (vKind < 1.5) {
          // ── aKind 1: 饱满上红下金祈福孔明灯（鲜明朱红顶罩 -> 暖橘腰 -> 金黄烛火底，绝不发白成黄块！）──
          vec2 q = vec2(p.x, -p.y);
          float halfW = mix(0.26, 0.48, clamp((q.y + 0.62) / 1.24, 0.0, 1.0));
          vec2 d = abs(vec2(q.x, q.y - 0.04)) - vec2(halfW, 0.52);
          float boxSdf = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - 0.14;
          float body = 1.0 - smoothstep(-0.04, 0.06, boxSdf);
          float halo = exp(-dot(p, p) * 2.4) * (0.42 + uNight * 0.38 + uCeremony * 0.32);
          float flicker = 0.88 + 0.12 * sin(uTime * 8.5 + vRot * 19.0);
          float flame = exp(-dot(q - vec2(0.0, -0.36), q - vec2(0.0, -0.36)) * 13.0) * flicker;
          // 上深朱红(#BD2816) -> 中橘红(#F05A1C) -> 底暖金(#FFE078)，加轻微垂向灯骨阴影
          float rib = 0.90 + 0.10 * cos(q.x * 9.0);
          vec3 topCrimson = vec3(0.74, 0.16, 0.09);
          vec3 midAmber = vec3(0.95, 0.38, 0.12);
          vec3 botGold = vec3(1.0, 0.86, 0.44);
          vec3 paperCol = mix(botGold, midAmber, smoothstep(-0.42, 0.02, q.y));
          paperCol = mix(paperCol, topCrimson, smoothstep(0.02, 0.52, q.y)) * rib;
          vec3 col = paperCol * body + vec3(1.0, 0.92, 0.58) * flame * 0.68 + vec3(0.92, 0.30, 0.10) * halo * 0.62;
          float alpha = clamp((body * 0.96 + halo * 0.44) * vAlpha, 0.0, 0.98);
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(col, alpha);

        } else {
          // ── aKind 2: 灵湖金砂流萤 / 殿内檀香微尘 ──
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float core = exp(-r2 * 10.0);
          float halo = exp(-r2 * 2.8) * 0.48;
          float tw = 0.72 + 0.28 * sin(uTime * 3.8 + vRot * 25.0);
          float a = (core + halo) * tw * vAlpha * (0.55 + uNight * 0.45 + uCeremony * 0.35);
          gl_FragColor = vec4(vColor * (1.2 + uNight * 0.3), clamp(a, 0.0, 0.95));
        }
        #include <colorspace_fragment>
      }
    `,
  })
}

function makeParasolCanopy(radius: number, height: number, radialSegs: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, height),
    new THREE.Vector2(radius * 0.28, height * 0.82),
    new THREE.Vector2(radius * 0.62, height * 0.48),
    new THREE.Vector2(radius * 0.88, height * 0.16),
    new THREE.Vector2(radius, 0),
  ]
  return new THREE.LatheGeometry(pts, radialSegs)
}

interface Range {
  readonly first: number
  readonly stop: number
}

interface LockSlotMeta extends Range {
  readonly cx: number
  readonly cy: number
  readonly cz: number
}

interface DynamicPart {
  readonly kind: 'lotus' | 'sky'
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  maxAge: number
}

export function createYuelaoScene(opts: YuelaoSceneOpts): YuelaoScene {
  const mobile = opts.tier === 'mobile'
  const rand = mulberry32(0x6449e1a0)
  const bucket = new Bucket()
  const kit = new Kit(bucket)
  const rad = new RadianceBuilder()
  const gy = (x: number, z: number) => groundHeight(x, z)
  const siteY = gy(S.x, S.z)

  // ── 1. 队列旁精雕弧面油纸伞（16/10 边微弧顶 + 伞骨 + 宝顶 + 玉穗）────────
  const parasolXs = mobile ? SP.parasolXsMobile : SP.parasolXsDesktop
  for (const px of parasolXs) {
    const pz = -146.9 - (px + 65) * 0.414
    const p = kit.at(px, gy(px, pz), pz)
    p.block(C.architecture.marble, 0.38, 0.18, 0.38, 0, 0, 0)
    p.cyl(C.architecture.wood, 0.065, 0.052, 2.72, 8, 0, 0.18, 0)
    p.geo(C.architecture.lacquer, makeParasolCanopy(1.62, 0.58, mobile ? 10 : 16), 0, 2.52, 0)
    p.cyl(C.architecture.gilt, 0.12, 0.05, 0.22, 8, 0, 3.08, 0)
    p.ball(C.architecture.gilt, 0.09, 0, 3.32, 0, 8, 5)
    const ribN = mobile ? 4 : 6
    for (let i = 0; i < ribN; i++) {
      const a = (i / ribN) * TAU
      const ex = Math.sin(a) * 1.54
      const ez = Math.cos(a) * 1.54
      p.box(C.architecture.gilt, 0.025, 0.22, 0.025, ex, 2.40, ez)
      p.ball(C.ribbon.cinnabar, 0.045, ex, 2.26, ez, 5, 4)
    }
  }

  // ── 2. 岸上 4.1 m 宏伟「三生同心月洞亭」(-71.6, -131.8) ──────────────────
  const pavX = SP.pavilion.x
  const pavZ = SP.pavilion.z
  const pavY = gy(pavX, pavZ)
  const pav = kit.at(pavX, pavY, pavZ)
  const pavStone = pav.at()
  pavStone.pat = PATTERN_INDEX.ashlar
  pavStone.block(C.architecture.marble, 2.85, 0.16, 1.35, 0, 0, 0)
  pavStone.block(C.architecture.marble, 2.55, 0.12, 1.12, 0, 0.16, 0)
  const pavWood = pav.at()
  pavWood.pat = PATTERN_INDEX.wood
  for (const sx of [-1.14, 1.14]) {
    for (const sz of [-0.36, 0.36]) {
      pavWood.cyl(C.architecture.lacquer, 0.085, 0.075, 2.75, 8, sx, 0.28, sz)
    }
  }
  pavWood.box(C.architecture.wood, 2.68, 0.16, 0.94, 0, 2.98, 0)
  pav.box(C.architecture.gilt, 2.74, 0.04, 0.98, 0, 2.89, 0)
  const archSegs = mobile ? 10 : 14
  const archR = 0.88
  const archCy = 1.66
  for (let i = 0; i < archSegs; i++) {
    const a0 = -Math.PI * 0.12 + (i / archSegs) * Math.PI * 1.24
    const a1 = -Math.PI * 0.12 + ((i + 1) / archSegs) * Math.PI * 1.24
    const am = (a0 + a1) * 0.5
    const segLen = archR * (a1 - a0) + 0.04
    pav.box(C.architecture.lacquer, 0.09, segLen, 0.18, Math.cos(am) * archR, archCy + Math.sin(am) * archR, 0, 0, 0, am)
    if (!mobile) {
      pav.box(C.architecture.gilt, 0.025, segLen, 0.20, Math.cos(am) * (archR - 0.05), archCy + Math.sin(am) * (archR - 0.05), 0, 0, 0, am)
    }
  }
  // 黛青瓦垄飞檐亭顶（去死黑、带 tile-rows 纹样）
  paintRoof(
    pav,
    { ...hipShape(3.55, 2.15, 1.1), h: 0.92, curl: 0.22, flare: 0.16, thick: 0.12, rows: mobile ? 1 : 2, cols: mobile ? 2 : 4 },
    { tile: C.architecture.tile, under: C.architecture.lacquer, ridge: C.architecture.tile },
    0, 3.06, 0,
  )
  pav.cyl(C.architecture.gilt, 0.10, 0.04, 0.28, 6, 0, 3.96, 0)
  pav.ball(C.architecture.gilt, 0.11, 0, 4.26, 0, 7, 5)
  for (const sx of [-1.45, 1.45]) {
    pav.cyl(C.architecture.gilt, 0.02, 0.02, 0.36, 4, sx, 2.66, 0)
    pav.cyl(C.architecture.gilt, 0.11, 0.11, 0.06, 6, sx, 2.64, 0)
    pav.cyl(C.architecture.gilt, 0.11, 0.11, 0.06, 6, sx, 2.26, 0)
    rad.addOrb(pavX + sx, pavY + 2.45, pavZ, 0.18, 8, 6, C.ribbon.cinnabar, 2.0, 21 + sx)
  }
  // 左右外翼 4 面高挂鎏金祈福牌（让出 ±0.92..±1.24 黄金展位给玩家 16 枚自刻玉锁木牌！）
  for (const sx of [-1.42, 1.42]) {
    for (const ly of [1.45, 2.05]) {
      pav.box(C.architecture.gilt, 0.16, 0.28, 0.032, sx, ly, -0.44)
      pav.box(C.ribbon.cinnabar, 0.036, 0.16, 0.022, sx, ly - 0.21, -0.44)
    }
    // 两侧锁墙柔暖背灯晕，防北向背光吃暗玉锁
    rad.addQuad(pavX + sx * 0.76, pavY + 1.85, pavZ - 0.55, 0.88, 1.75, 0, 0, C.lotus.core, 2.0, 3.5)
  }

  // ── 3. 东岸「三生缘镜留影台」(-76.8, -158.1) ───────────────────────────
  const mirX = SP.mirror.x
  const mirZ = SP.mirror.z
  const mirY = gy(mirX, mirZ)
  const mir = kit.at(mirX, mirY, mirZ, SP.mirror.yaw)
  mir.block(C.architecture.marble, 0.92, 0.18, 0.56, 0, 0, 0)
  mir.block(C.architecture.wood, 0.72, 0.78, 0.42, 0, 0.18, 0)
  mir.box(C.architecture.lacquer, 0.88, 0.08, 0.52, 0, 0.98, 0)
  mir.box(C.architecture.gilt, 0.92, 0.03, 0.55, 0, 1.03, 0)
  mir.geo(C.architecture.gilt, new THREE.TorusGeometry(0.42, 0.042, 5, mobile ? 10 : 16), 0, 1.48, 0)
  mir.geo(C.architecture.paper, new THREE.CircleGeometry(0.39, mobile ? 10 : 16), 0, 1.48, 0.01)
  mir.box(C.architecture.wood, 0.12, 0.36, 0.12, -0.32, 1.18, 0, 0, 0, -0.25)
  mir.box(C.architecture.wood, 0.12, 0.36, 0.12, 0.32, 1.18, 0, 0, 0, 0.25)
  rad.addOrb(mirX, mirY + 1.48, mirZ, 0.12, 6, 5, C.moon.dayJade, 2.0, 26)

  // ── 4. 殿内神韵覆雕 + 祥云背屏 + 悬浮双心灵珠 + 白天清晰倾斜霞光束 ──────
  const shrine = kit.at(S.x, siteY, S.z)
  const tableZ = -1.20
  const tableTopY = S.plinthY + 0.86
  for (const sx of [-0.55, 0.55]) {
    shrine.cyl(C.architecture.gilt, 0.10, 0.06, 0.14, 8, sx, tableTopY, tableZ)
    rad.addOrb(S.x + sx, siteY + tableTopY + 0.42, S.z + tableZ, 0.09, 7, 5, C.lotus.core, 2.0, 16 + sx)
  }
  shrine.box(C.architecture.gilt, 1.62, 0.05, 0.04, 0, tableTopY - 0.02, tableZ + 0.34)
  // 殿内祥云鎏金大背屏
  rad.addQuad(S.x, siteY + 3.18, S.z - 2.50, 2.85, 2.85, 0, 0, C.architecture.gilt, 2.0, 0.2)
  // 悬浮双心灵珠
  rad.addOrb(S.x, siteY + 2.38, S.z + tableZ, 0.17, 10, 8, C.ribbon.cinnabar, 2.0, 12.0)
  rad.addOrb(S.x, siteY + 2.38, S.z + tableZ, 0.25, 10, 8, C.architecture.gilt, 2.0, 12.5)
  // 主殿垂落暖金霞光光柱 + 2 道向正门台阶倾斜倾泻的 God Rays 体积霞光
  rad.addBeamCone(
    S.x, siteY + 4.80, S.z - 1.70, 0.72,
    S.x, siteY + S.plinthY + 0.05, S.z - 1.35, 1.85,
    mobile ? 10 : 14, C.moon.dayJade, 1.0,
  )
  rad.addBeamCone(
    S.x - 0.35, siteY + 3.70, S.z + 1.85, 0.32,
    S.x - 0.55, siteY + 0.15, S.z + 4.95, 1.15,
    8, C.moon.dayJade, 1.3,
  )
  rad.addBeamCone(
    S.x + 0.35, siteY + 3.70, S.z + 1.85, 0.32,
    S.x + 0.55, siteY + 0.15, S.z + 4.95, 1.15,
    8, C.moon.dayJade, 1.6,
  )

  // ── 5. 环岛灵湖 24 / 12 朵左右严格对称的「自发光粉玉荷花水灯」──────────────
  // 彻底解决「花黑水亮倒挂」和「移动端左黑右白不对称」：
  // 实体荷叶进 cutout，多层发光莲瓣进 radiance(Mode 4)，水面倒影严控柔暖橘粉 (<= 1.6*scale)！
  const pairsWant = (mobile ? YUELAO_BUDGET.lotusCount.mobile : YUELAO_BUDGET.lotusCount.desktop) / 2
  const lotusSpots: { x: number; z: number; scale: number }[] = []
  let seedIdx = 0
  const baseAngles = [0.68, 0.98, 1.32, 1.68, 2.05, 2.42, 2.78, 0.82, 1.18, 1.54, 1.92, 2.28]
  for (let p = 0; p < pairsWant && p < baseAngles.length; p++) {
    const a = baseAngles[p]
    const r = p % 2 === 0 ? 10.6 + (p % 3) * 0.9 : 13.4 + (p % 3) * 0.8
    for (const side of [-1, 1] as const) {
      const ang = side * a
      let wx = S.x + Math.sin(ang) * r
      let wz = S.z + Math.cos(ang) * r
      if (!isClearOfCauseway(wx, wz, 1.6)) {
        // 顺势外移一点避开长堤，同时保持同侧存在感
        const ang2 = side * (a + 0.28)
        wx = S.x + Math.sin(ang2) * (r + 0.8)
        wz = S.z + Math.cos(ang2) * (r + 0.8)
        if (!isClearOfCauseway(wx, wz, 1.5)) continue
      }
      const scale = 0.96 + ((p + (side > 0 ? 1 : 0)) % 3) * 0.16
      lotusSpots.push({ x: wx, z: wz, scale })
      // 黛青荷叶托盘进 cutout（仅 6-8 △）
      kit.at(wx, S.waterY + 0.02, wz).geo(C.lotus.leaf, new THREE.CircleGeometry(0.58 * scale, mobile ? 6 : 8).rotateX(-Math.PI / 2), 0, 0, 0)
      // 温润自发光粉玉双层花瓣进 radiance(Mode 4)
      rad.addLotusPetals(wx, S.waterY + 0.03, wz, scale, rand() * TAU, mobile, seedIdx * 0.13)
      // 莲蕊暖金心火（泪滴柔焰）
      rad.addQuad(wx, S.waterY + 0.24 * scale, wz, 0.26 * scale, 0.30 * scale, 0, 0, C.lotus.core, 2.0, 30 + seedIdx)
      rad.addQuad(wx, S.waterY + 0.24 * scale, wz, 0.26 * scale, 0.30 * scale, Math.PI * 0.5, 0, C.lotus.core, 2.0, 30 + seedIdx)
      // 极柔和暖橘粉水面柔光池（严控直径 1.65 * scale，花亮水暗！）
      rad.addFlatQuad(wx, S.waterY + 0.04, wz, 1.65 * scale, 1.65 * scale, C.lotus.core, 2.0, 2.0 + (seedIdx % 7))
      seedIdx++
    }
  }

  // ── 6. 倚檐偏悬玉月 / 赤金血月 · 鎏金星宿法阵（移出二层塔身遮挡，100% 完整悬于阁右开阔夜空！）──
  // 桌面偏移 (+5.2, +8.6, -4.8) 直径 6.4m，移动竖屏 (+2.6, +9.4, -4.8) 直径 5.2m，避开屋檐与顶栏 HUD！
  rad.addQuad(
    S.x + (mobile ? 2.6 : 5.2),
    siteY + (mobile ? 9.4 : 8.6),
    S.z - 4.8,
    mobile ? 5.2 : 6.4,
    mobile ? 5.2 : 6.4,
    0.24,
    -0.04,
    C.moon.dayJade,
    0.0,
    0.0,
  )

  // ── 7. 飞天流光红绫绕阁（丝滑单拱舒展升腾，彻底消除中段 U 形急折，绝不戳水！）──
  const ribbonN = mobile ? YUELAO_BUDGET.ribbonCount.mobile : YUELAO_BUDGET.ribbonCount.desktop
  const ribbonSegs = mobile ? 26 : 46
  for (let i = 0; i < ribbonN; i++) {
    const side = i % 2 === 0 ? -1 : 1
    const tierIdx = Math.floor(i / 2)
    const startA = side * (1.02 + tierIdx * 0.42)
    const sweep = side * (1.12 + tierIdx * 0.22)
    const pts: THREE.Vector3[] = []
    for (let k = 0; k <= 6; k++) {
      const u = k / 6
      const a = startA + sweep * u
      const r = 4.8 + Math.sin(u * Math.PI) * (2.6 + tierIdx * 0.7) + (1 - u) * 1.1
      const y = siteY + 2.3 + tierIdx * 1.25 + u * (7.2 + tierIdx * 0.85) + Math.sin(u * Math.PI) * 0.45
      pts.push(new THREE.Vector3(S.x + Math.sin(a) * r, y, S.z + Math.cos(a) * r))
    }
    const curve = new THREE.CatmullRomCurve3(pts)
    rad.addRibbon(curve, ribbonSegs, 0.14, 0.48, 0.10, i % 3 === 2 ? C.ribbon.goldEdge : C.ribbon.cinnabar, i * 0.173)
  }

  // ── 8. 动态顶点尾段（全部合进同一个 cutout 网格，0 额外 DC！）────────────────
  // (a) 月洞亭中央大型双环同心红绸结（按 F 优雅螺旋相扣）
  const loops = ([-1, 1] as const).map(side => {
    const first = vcount(bucket)
    const t = pav.at(side * 0.38, 1.88, side * 0.05)
    t.geo(C.ribbon.cinnabar, new THREE.TorusGeometry(0.22, 0.042, mobile ? 5 : 6, mobile ? 8 : 12))
    t.box(C.ribbon.cinnabar, 0.05, 0.32, 0.05, 0, 0.34, 0)
    t.cyl(C.architecture.gilt, 0.06, 0.06, 0.10, 6, 0, -0.25, 0)
    t.cone(C.ribbon.cinnabar, 0.095, 0.28, 5, 0, -0.56, 0)
    return { first, stop: vcount(bucket), side }
  })

  // (b) 殿内供案雕花紫檀灵签筒
  const shakerPos = { x: S.x + 0.44, y: siteY + tableTopY, z: S.z + tableZ + 0.05 }
  const shakerStart = vcount(bucket)
  {
    const sh = kit.at(shakerPos.x, shakerPos.y, shakerPos.z)
    sh.cyl(C.architecture.wood, 0.09, 0.105, 0.34, 8, 0, 0, 0)
    sh.cyl(C.architecture.gilt, 0.108, 0.108, 0.03, 8, 0, 0.30, 0)
    sh.cyl(C.architecture.gilt, 0.096, 0.096, 0.03, 8, 0, 0.04, 0)
    const stickN = mobile ? 5 : 8
    for (let i = 0; i < stickN; i++) {
      const a = (i / stickN) * TAU
      sh.box(i === 0 ? C.architecture.gilt : C.architecture.paper, 0.016, 0.26, 0.012, Math.cos(a) * 0.045, 0.38 + (i % 3) * 0.025, Math.sin(a) * 0.045, a, 0.14)
    }
  }
  const shakerStop = vcount(bucket)

  // (c) 16 个超大醒目玩家刻锁挂位（外移至 ±0.92..±1.24 黄金展位，彻底避开主角背影与内环遮挡！）
  const lockSlots: LockSlotMeta[] = []
  for (let i = 0; i < 16; i++) {
    const side = i % 2 === 0 ? -1 : 1
    const row = Math.floor(i / 2) % 4
    const col = Math.floor(i / 8)
    const lx = pavX + side * (0.92 + col * 0.30)
    const ly = pavY + 1.15 + row * 0.46
    const lz = pavZ - 0.50 - col * 0.04
    const first = vcount(bucket)
    const lk = kit.at(lx, ly, lz)
    lk.box(C.architecture.gilt, 0.22, 0.34, 0.055, 0, 0, 0)
    lk.box(C.ribbon.cinnabar, 0.055, 0.22, 0.032, 0, -0.26, 0)
    lk.plane(C.architecture.gilt, 0.11, 0.11, 0, 0.21, 0)
    lockSlots.push({ first, stop: vcount(bucket), cx: lx, cy: ly, cz: lz })
  }

  const cutoutGeo = bucket.build()!
  cutoutGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(S.x, 4, S.z), 48)
  const cutoutPos = cutoutGeo.getAttribute('position') as THREE.BufferAttribute
  const cutoutCol = cutoutGeo.getAttribute('color') as THREE.BufferAttribute
  cutoutPos.setUsage(THREE.DynamicDrawUsage)
  cutoutCol.setUsage(THREE.DynamicDrawUsage)
  const dynStart = loops[0].first
  const restDynPos = new Float32Array((cutoutPos.array as Float32Array).slice(dynStart * 3))
  const cutoutMat = opts.toon.slot('cutout', cutoutGeo)
  const cutoutMesh = new THREE.Mesh(cutoutGeo, cutoutMat)
  cutoutMesh.name = 'mantuoluo.yuelao:cutout'
  cutoutMesh.castShadow = false
  cutoutMesh.receiveShadow = false

  // ── 9. 多通道神韵 Mesh (DC 2) ────────────────────────────────────────────
  const radGeo = rad.build()
  const radMat = createRadianceMaterial()
  const radMesh = new THREE.Mesh(radGeo, radMat)
  radMesh.name = 'mantuoluo.yuelao:radiance'
  radMesh.castShadow = false
  radMesh.receiveShadow = false
  radMesh.renderOrder = 4

  // ── 10. GPU 樱桃花瓣 + 暖橘红大孔明灯 + 金萤粒子系统 (DC 3, 0 三角面) ──────
  const pCount = mobile ? YUELAO_BUDGET.particleCount.mobile : YUELAO_BUDGET.particleCount.desktop
  const petalEnd = Math.floor(pCount * 0.56)
  const lanternEnd = Math.floor(pCount * 0.84) // 拉高孔明灯池容量：桌面 ~106 盏、移动 ~45 盏！
  const pPos = new Float32Array(pCount * 3)
  const pCol = new Float32Array(pCount * 3)
  const pSize = new Float32Array(pCount)
  const pKind = new Float32Array(pCount)
  const pRot = new Float32Array(pCount)
  const pAlpha = new Float32Array(pCount)
  const pPhase = new Float32Array(pCount)
  const pRadius = new Float32Array(pCount)
  const pSpeed = new Float32Array(pCount)

  const petalCols = [new THREE.Color(C.petals.blush), new THREE.Color(C.petals.cherry), new THREE.Color(C.petals.paleGold)]
  const lanternCol = new THREE.Color(C.lotus.core)
  const fireflyCol = new THREE.Color(C.moon.dayJade)

  for (let i = 0; i < pCount; i++) {
    pPhase[i] = rand() * TAU
    pRot[i] = rand() * TAU
    if (i < petalEnd) {
      pKind[i] = 0
      pRadius[i] = 4.6 + rand() * 14.0
      pSpeed[i] = 0.55 + rand() * 0.65
      pPos[i * 3] = S.x + Math.sin(pPhase[i]) * pRadius[i]
      pPos[i * 3 + 1] = siteY + 1.0 + rand() * 8.5
      pPos[i * 3 + 2] = S.z + Math.cos(pPhase[i]) * pRadius[i]
      const c = petalCols[i % petalCols.length]
      pCol[i * 3] = c.r
      pCol[i * 3 + 1] = c.g
      pCol[i * 3 + 2] = c.b
      pSize[i] = 0.58 + rand() * 0.42
      pAlpha[i] = 0.88
    } else if (i < lanternEnd) {
      pKind[i] = 1
      pRadius[i] = 6.2 + rand() * 11.0
      pSpeed[i] = 0.48 + rand() * 0.65
      // 孔明灯分近中远三层错落分布在阁周左右与天际
      pPos[i * 3] = S.x + Math.sin(pPhase[i]) * pRadius[i]
      pPos[i * 3 + 1] = siteY + 1.4 + rand() * 14.5
      pPos[i * 3 + 2] = S.z + Math.cos(pPhase[i]) * pRadius[i]
      pCol[i * 3] = lanternCol.r
      pCol[i * 3 + 1] = lanternCol.g
      pCol[i * 3 + 2] = lanternCol.b
      // 大尺寸饱满孔明灯（1.2..2.05，彻底告别小白像素块！）
      pSize[i] = 1.20 + rand() * 0.85
      pAlpha[i] = i < petalEnd + (mobile ? 4 : 6) ? 0.94 : 0.0
    } else {
      pKind[i] = 2
      const atPav = i % 3 === 0
      pRadius[i] = atPav ? 0.6 + rand() * 2.4 : 4.2 + rand() * 12.5
      pSpeed[i] = 0.4 + rand() * 0.6
      const bx = atPav ? pavX : S.x
      const bz = atPav ? pavZ : S.z
      pPos[i * 3] = bx + Math.sin(pPhase[i]) * pRadius[i]
      pPos[i * 3 + 1] = (atPav ? pavY : siteY) + 0.7 + rand() * 3.8
      pPos[i * 3 + 2] = bz + Math.cos(pPhase[i]) * pRadius[i]
      pCol[i * 3] = fireflyCol.r
      pCol[i * 3 + 1] = fireflyCol.g
      pCol[i * 3 + 2] = fireflyCol.b
      pSize[i] = 0.28 + rand() * 0.22
      pAlpha[i] = 0.85
    }
  }

  const pGeo = new THREE.BufferGeometry()
  const pPosA = new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage)
  const pRotA = new THREE.BufferAttribute(pRot, 1).setUsage(THREE.DynamicDrawUsage)
  const pAlphaA = new THREE.BufferAttribute(pAlpha, 1).setUsage(THREE.DynamicDrawUsage)
  pGeo.setAttribute('position', pPosA)
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3))
  pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1))
  pGeo.setAttribute('aKind', new THREE.BufferAttribute(pKind, 1))
  pGeo.setAttribute('aRot', pRotA)
  pGeo.setAttribute('aAlpha', pAlphaA)
  pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(S.x, 8, S.z), 50)
  const pMat = createParticleMaterial()
  const particles = new THREE.Points(pGeo, pMat)
  particles.name = 'mantuoluo.yuelao:particles'
  particles.frustumCulled = false
  particles.renderOrder = 6
  particles.onBeforeRender = (renderer, _scene, camera) => {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      pMat.uniforms.uScale.value = glowScale(renderer, camera as THREE.PerspectiveCamera) * 4.2
    }
  }

  const group = new THREE.Group()
  group.name = 'mod:mantuoluo.yuelao'
  group.add(cutoutMesh, radMesh, particles)
  group.userData.exitHook = { x: SP.mirror.x, z: SP.mirror.z, yaw: SP.mirror.yaw, kind: 'photo' }

  let knotAmount = 0
  let knotTarget = 0
  let shakeTime = 0
  let skyLevel: 0 | 1 | 2 | 3 = 0
  let skyRemain = 0
  let ceremonyBlend = 0
  const spawned: DynamicPart[] = []
  const lockMap = new Map<number, 'wood' | 'jade'>()

  const woodCol = new THREE.Color(0xd93829) // 高亮帝王朱砂木牌
  const jadeCol = new THREE.Color(0x66e8bc) // 明亮翠玉同心锁（背光下依然一眼可辨！）

  function applyKnot(): void {
    const k = knotAmount * knotAmount * (3 - 2 * knotAmount)
    if (k <= 0) {
      for (const { first, stop } of loops) {
        for (let i = first; i < stop; i++) {
          const b = (i - dynStart) * 3
          cutoutPos.setXYZ(i, restDynPos[b], restDynPos[b + 1], restDynPos[b + 2])
        }
      }
      cutoutPos.needsUpdate = true
      return
    }
    const tilt = k * 0.34
    const ct = Math.cos(tilt)
    const st = Math.sin(tilt)
    for (const { first, stop, side } of loops) {
      const cx = pavX + side * 0.38
      const cy = pavY + 1.88
      const cz = pavZ + side * 0.05
      for (let i = first; i < stop; i++) {
        const b = (i - dynStart) * 3
        const rx = restDynPos[b] - cx
        const ry = restDynPos[b + 1] - cy
        const rz = restDynPos[b + 2] - cz
        const nx = rx * ct - rz * st * side
        const nz = rx * st * side + rz * ct
        cutoutPos.setXYZ(i, cx - side * 0.30 * k + nx, cy + ry + 0.04 * k, cz + nz)
      }
    }
    cutoutPos.needsUpdate = true
  }

  function applyShaker(dt: number, t: number): void {
    if (shakeTime <= 0) return
    shakeTime = Math.max(0, shakeTime - dt)
    const amp = Math.min(1, shakeTime / 0.85)
    const ang = Math.sin(t * 28.0) * 0.24 * amp
    const ca = Math.cos(ang)
    const sa = Math.sin(ang)
    const lift = amp > 0.1 ? Math.sin(amp * Math.PI) * 0.09 : 0
    for (let i = shakerStart; i < shakerStop; i++) {
      const b = (i - dynStart) * 3
      const rx = restDynPos[b] - shakerPos.x
      const ry = restDynPos[b + 1] - shakerPos.y
      const rz = restDynPos[b + 2] - shakerPos.z
      cutoutPos.setXYZ(i, shakerPos.x + rx * ca - ry * sa, shakerPos.y + rx * sa + ry * ca + lift, shakerPos.z + rz)
    }
    cutoutPos.needsUpdate = true
  }

  function applyLocks(): void {
    for (let slotIdx = 0; slotIdx < lockSlots.length; slotIdx++) {
      const slot = lockSlots[slotIdx]
      const kind = lockMap.get(slotIdx)
      const s = kind ? 1 : 0
      const col = kind === 'jade' ? jadeCol : woodCol
      for (let i = slot.first; i < slot.stop; i++) {
        const b = (i - dynStart) * 3
        cutoutPos.setXYZ(
          i,
          slot.cx + (restDynPos[b] - slot.cx) * s,
          slot.cy + (restDynPos[b + 1] - slot.cy) * s,
          slot.cz + (restDynPos[b + 2] - slot.cz) * s,
        )
        if (kind) cutoutCol.setXYZ(i, col.r, col.g, col.b)
      }
    }
    cutoutPos.needsUpdate = true
    cutoutCol.needsUpdate = true
  }
  applyLocks()

  function stepParticles(dt: number, t: number, night: number): void {
    const storm = skyLevel >= 1 ? 1.0 : 0.0
    const grand = skyLevel >= 3 ? 1.0 : 0.0
    const baseLanterns = mobile ? 4 : 6
    const lanternCap = lanternEnd - petalEnd
    const activeLanterns = skyLevel >= 3
      ? lanternCap
      : skyLevel >= 2
        ? Math.floor(lanternCap * 0.65)
        : skyLevel >= 1
          ? Math.floor(lanternCap * 0.35)
          : Math.min(lanternCap, baseLanterns + Math.round(night * 3))

    for (let k = spawned.length - 1; k >= 0; k--) {
      const d = spawned[k]
      d.age += dt
      d.x += d.vx * dt
      d.y += d.vy * dt
      d.z += d.vz * dt
      if (d.age >= d.maxAge) spawned.splice(k, 1)
    }

    // 1. 樱桃花瓣立体风吹飘落（避开正南门匾小盒，绝不挡「月老阁」三字）
    const fallBoost = 1 + storm * 0.6 + grand * 0.55
    for (let i = 0; i < petalEnd; i++) {
      const idx = i * 3
      pPos[idx + 1] -= pSpeed[i] * fallBoost * dt
      pPos[idx] += (0.32 + Math.sin(t * 0.9 + pPhase[i]) * 0.45) * dt
      pPos[idx + 2] += Math.cos(t * 0.75 + pPhase[i] * 1.3) * 0.32 * dt
      pRot[i] += (1.35 + (i % 5) * 0.30) * dt
      if (pPos[idx + 1] < siteY + 0.25) {
        const a = pPhase[i] + t * 0.13
        const r = pRadius[i]
        pPos[idx] = S.x + Math.sin(a) * r
        pPos[idx + 1] = siteY + 7.5 + (i % 7) * 0.85
        pPos[idx + 2] = S.z + Math.cos(a) * r
      }
      const dx = Math.abs(pPos[idx] - S.x)
      const dz = pPos[idx + 2] - S.z
      const overPlaque = dx < 2.2 && dz > 2.0 && dz < 6.0 && pPos[idx + 1] > 3.2 && pPos[idx + 1] < 5.6
      pAlpha[i] = overPlaque ? 0.0 : (storm > 0 || i % 3 !== 0 ? 0.90 : 0.0)
    }

    // 2. 暖橘红大孔明灯扶摇升空（大典时桌面 ~106 盏、移动 ~45 盏满天灯海！）
    for (let j = 0; j < lanternCap; j++) {
      const i = petalEnd + j
      const idx = i * 3
      if (j < spawned.length) {
        const d = spawned[j]
        pPos[idx] = d.x + Math.sin(t * 1.6 + j) * 0.16
        pPos[idx + 1] = d.y
        pPos[idx + 2] = d.z + Math.cos(t * 1.3 + j) * 0.16
        pAlpha[i] = Math.sin(Math.min(1, d.age / d.maxAge) * Math.PI) * 0.98
        continue
      }
      const on = j < activeLanterns
      const ldx = Math.abs(pPos[idx] - S.x)
      const ldz = pPos[idx + 2] - S.z
      const overPagodaCore = ldx < 2.8 && ldz > -2.5 && ldz < 3.8 && pPos[idx + 1] > siteY + 4.5 && pPos[idx + 1] < siteY + 11.5
      const targetA = on && !overPagodaCore ? 0.96 : 0
      pAlpha[i] += (targetA - pAlpha[i]) * Math.min(1, dt * 3.0)
      if (pAlpha[i] > 0.01 || on) {
        pPos[idx + 1] += pSpeed[i] * (0.68 + grand * 0.55) * dt
        pPos[idx] += Math.sin(t * 0.55 + pPhase[i]) * 0.28 * dt
        pPos[idx + 2] += Math.cos(t * 0.48 + pPhase[i]) * 0.22 * dt
        if (pPos[idx + 1] > siteY + 17.5) {
          const a = pPhase[i] + t * 0.09
          pPos[idx] = S.x + Math.sin(a) * pRadius[i]
          pPos[idx + 1] = siteY + 1.2 + (j % 5) * 0.5
          pPos[idx + 2] = S.z + Math.cos(a) * pRadius[i]
        }
      }
    }

    // 3. 金砂流萤微荡
    for (let i = lanternEnd; i < pCount; i++) {
      const idx = i * 3
      const atPav = i % 3 === 0
      const bx = atPav ? pavX : S.x
      const bz = atPav ? pavZ : S.z
      const a = pPhase[i] + t * 0.18 * (i % 2 === 0 ? 1 : -1)
      pPos[idx] = bx + Math.sin(a) * pRadius[i]
      pPos[idx + 1] = (atPav ? pavY : siteY) + 0.9 + ((i * 0.37) % 3.6) + Math.sin(t * 1.4 + pPhase[i]) * 0.32
      pPos[idx + 2] = bz + Math.cos(a) * pRadius[i]
    }

    pPosA.needsUpdate = true
    pRotA.needsUpdate = true
    pAlphaA.needsUpdate = true
  }

  const hideDist = mobile ? YUELAO_BUDGET.hideDist.mobile : YUELAO_BUDGET.hideDist.desktop
  const totalTri = Math.round(cutoutPos.count / 3 + radGeo.getAttribute('position').count / 3)

  return {
    group,
    primaryMesh: cutoutMesh,
    stats: { dc: 3, tri: totalTri, particleCount: pCount },
    spawnLantern(kind) {
      const angle = rand() * TAU
      const r = kind === 'lotus' ? 9.5 + rand() * 3.5 : 4.2 + rand() * 6.0
      spawned.push({
        kind,
        x: S.x + Math.sin(angle) * r,
        y: kind === 'lotus' ? S.waterY + 0.35 : siteY + 1.8,
        z: S.z + Math.cos(angle) * r,
        vx: Math.cos(angle) * (kind === 'lotus' ? 0.38 : 0.22),
        vy: kind === 'lotus' ? 0.04 : 1.05,
        vz: -Math.sin(angle) * (kind === 'lotus' ? 0.38 : 0.22),
        age: 0,
        maxAge: kind === 'lotus' ? 14 : 16,
      })
      if (spawned.length > 16) spawned.shift()
    },
    triggerSky(level, durationS) {
      const dur = durationS ?? (level === 3 ? 18 : level === 2 ? 12 : 8)
      if (level >= skyLevel || skyRemain <= 0) skyLevel = level
      skyRemain = Math.max(skyRemain, dur)
      if (level >= 2) {
        for (let i = 0; i < (level === 3 ? 10 : 4); i++) this.spawnLantern('sky')
      }
    },
    setKnot(locked) {
      knotTarget = locked ? 1 : 0
    },
    syncLocks(locks) {
      lockMap.clear()
      for (const l of locks) {
        if (l.slotIndex >= 0 && l.slotIndex < lockSlots.length) lockMap.set(l.slotIndex, l.kind)
      }
      applyLocks()
    },
    pulseShake() {
      shakeTime = 0.85
    },
    step(dt, t, night, px, pz, state) {
      const dSite = Math.hypot(px - S.x, pz - S.z)
      const dPav = Math.hypot(px - pavX, pz - pavZ)
      group.visible = Math.min(dSite, dPav) <= hideDist
      if (!group.visible) return

      if (knotTarget !== knotAmount) {
        knotAmount += Math.sign(knotTarget - knotAmount) * Math.min(Math.abs(knotTarget - knotAmount), dt * 1.65)
        applyKnot()
      }
      if (shakeTime > 0) applyShaker(dt, t)

      if (skyRemain > 0) {
        skyRemain = Math.max(0, skyRemain - dt)
        if (skyRemain === 0) skyLevel = 0
      }
      const targetCeremony = skyLevel === 3 ? 1 : skyLevel === 2 ? 0.55 : skyLevel === 1 ? 0.22 : 0
      ceremonyBlend += (targetCeremony - ceremonyBlend) * Math.min(1, dt * 3.2)

      radMat.uniforms.uTime.value = t
      radMat.uniforms.uNight.value = night
      radMat.uniforms.uCeremony.value = ceremonyBlend
      radMat.uniforms.uIncense.value = state.incenseGlow

      pMat.uniforms.uTime.value = t
      pMat.uniforms.uNight.value = night
      pMat.uniforms.uCeremony.value = ceremonyBlend

      stepParticles(dt, t, night)
    },
    reset() {
      knotAmount = 0
      knotTarget = 0
      shakeTime = 0
      skyLevel = 0
      skyRemain = 0
      ceremonyBlend = 0
      spawned.length = 0
      applyKnot()
    },
    dispose() {
      cutoutGeo.dispose()
      radGeo.dispose()
      radMat.dispose()
      pGeo.dispose()
      pMat.dispose()
      group.clear()
    },
  }
}
