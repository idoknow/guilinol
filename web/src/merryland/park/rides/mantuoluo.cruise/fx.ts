/**
 * 笑满天·游湖码头（mantuoluo.cruise）自定义 GLSL 水波尾迹、GPU 多形态粒子与三幕水景剧场（L2 · THREE）。
 *
 * 精修要点（结合实机审片报告）：
 * 1) 彻底修复停泊时跃波金鲤在码头侧 (side=-1) 穿破水泥地面的穿模：停泊态 (speed01 < 0.15) 金鲤仅在开阔湖侧 (side=+1, x=5.5..8.4) 跃波，绝不碰栈台！
 * 2) 浮莲河灯视觉放大 2.6×（粒子尺寸 5.8 + 暖金莲瓣晕染，3D 九瓣浮莲放大 1.7× + 暖琥珀自发光灯芯），停泊尊享档在开阔湖侧即刻伴船浮灯！
 * 3) 压降 DC：particles 不重复入倒影层（省 1 倒影 DC），金鲤与九瓣浮莲仅在开阔航行或升级御舟近观时显示，整园 0 冗余 DC。
 */
import * as THREE from 'three'
import { Bucket, Kit, glowScale } from '../../../kit.ts'
import type { ToonSet } from '../../style/toon.ts'
import { WATER_Y } from '../../terrain.ts'
import type { CruiseTierId } from './economy.ts'
import { boatMatrix } from './seat.ts'

export interface CruiseFx {
  readonly group: THREE.Group
  readonly triFx: number
  /** 在船舷侧放下一盏发光祈愿荷花灯（停泊时默认放向开阔湖侧 +1，防穿入栈台）。 */
  dropLantern(boatMat: THREE.Matrix4, side?: number): void
  /** 在画舫双翼燃放一轮黄金瀑布冷焰火礼花。 */
  launchFirework(boatMat: THREE.Matrix4, tier: CruiseTierId, burstCount?: number): void
  /** 在锦鲤桨处迸出一圈暖金流萤。 */
  burstPaddleSparkles(x: number, y: number, z: number): void
  step(opts: {
    dt: number
    t: number
    rt: number
    riding: boolean
    boatVisible: boolean
    boatMat: THREE.Matrix4
    speed01: number
    night: number
    tier: CruiseTierId
    flash: number
  }): { readonly koiSplash: boolean }
  reset(): void
  dispose(): void
}

const TIER_IDX: Readonly<Record<CruiseTierId, number>> = { standard: 0, royal: 1, celestial: 2 }

/** 1. 船行 Kelvin V-Wake 水波泡沫 + 随档位变幻的水下液金流光（1 DC，靠岸侧柔和收束绝不溢上码头）。 */
function createWakeMesh(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  const geo = new THREE.PlaneGeometry(20, 46, 1, 1)
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, 0.14, -7)

  const mat = new THREE.ShaderMaterial({
    name: 'mld-pools-cruise-wake',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uCruiseTime: { value: 0 },
      uSpeed: { value: 0 },
      uCruiseNight: { value: 0 },
      uTier: { value: 0 },
      uFlash: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocal;
      #include <fog_pars_vertex>
      void main() {
        vec3 transformed = position;
        vLocal = vec2(transformed.x, transformed.z);
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uCruiseTime, uSpeed, uCruiseNight, uTier, uFlash;
      varying vec2 vLocal;
      #include <fog_pars_fragment>

      float h2(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y);
      }

      void main() {
        float x = vLocal.x;
        float z = vLocal.y;
        float ax = abs(x);
        float spd = clamp(uSpeed, 0.0, 1.0);

        // 停泊时裁剪左舷靠码头一侧（x < -3.2），严防尾迹漫到石砌栈台底下！开航后自然全展开
        float pierClip = mix(smoothstep(-3.35, -2.55, x), 1.0, smoothstep(0.05, 0.25, spd));

        vec2 hullP = vec2(x / 2.75, z / 10.2);
        float hullR = length(hullP);
        float outsideHull = smoothstep(0.88, 1.04, hullR);

        float mooredRing = exp(-pow((hullR - 1.1) * 3.2, 2.0)) * (0.5 + 0.5 * sin(hullR * 18.0 - uCruiseTime * 2.2));
        float noiseA = n2(vec2(x * 1.4, z * 0.8 + uCruiseTime * (0.6 + spd * 3.8)));
        float noiseB = n2(vec2(x * 3.1 - uCruiseTime * 0.4, z * 1.9 + uCruiseTime * (1.1 + spd * 5.2)));

        // Kelvin V 型尾迹（宽臂清晰液金水波，满速拉出 28m 璀璨倒 V 浪带）
        float aft = 10.6 - z;
        float inAft = smoothstep(-0.4, 1.6, aft) * smoothstep(39.0, 19.0, aft);
        float spread = 2.0 + aft * 0.25;
        float armDist = abs(ax - spread);
        float arm = exp(-pow(armDist / (1.15 + aft * 0.055), 2.0));
        float ripple = 0.62 + 0.38 * sin(armDist * 4.4 - uCruiseTime * (2.8 + spd * 4.8) + noiseA * 3.0);
        float vWake = arm * inAft * ripple * spd * (0.65 + 0.35 * noiseB);

        // 船尾翻涌尾流泡沫带
        float sternAft = -8.4 - z;
        float sternIn = smoothstep(-0.4, 1.2, sternAft) * smoothstep(22.0, 3.5, sternAft);
        float sternCore = exp(-pow(ax / (2.15 + sternAft * 0.11), 2.0)) * sternIn * spd * (0.58 + 0.42 * noiseA * noiseB);

        // 船艏破浪弧沫（迎面清晰白玉浪花 + 船艏双弧波纹，满速劈波斩浪！）
        float bowDist = length(vec2(x * 0.72, (z - 10.75) * 0.95));
        float bowArc = exp(-pow((length(vec2(x * 0.65, (z - 10.6) * 0.9)) - 2.15) / 0.85, 2.0)) * smoothstep(8.2, 10.4, z);
        float bowFoam = clamp(exp(-pow(bowDist / 2.1, 2.0)) * (0.55 + 0.45 * noiseB) + bowArc * 0.9, 0.0, 1.0) * (0.22 + 0.88 * spd);

        float foam = clamp((mooredRing * 0.28 + vWake * 1.15 + sternCore * 1.05 + bowFoam * 1.15) * outsideHull, 0.0, 0.98);

        // 水下灯影光晕（按画舫三档 + 昼夜演化：清风暖玉 / 鎏金液金尾带 / 星河绯金流波）
        float haloRing = exp(-pow((hullR - 1.18) * 1.25, 2.0)) * outsideHull;
        float goldTrail = (vWake * 1.25 + sternCore * 1.42 + bowFoam * 0.68) * (0.45 + 0.55 * smoothstep(0.1, 1.0, uTier));
        float tierGlowK = mix(0.38 + 0.48 * uCruiseNight, 0.85 + 0.25 * uCruiseNight, clamp(uTier * 0.5, 0.0, 1.0));
        float glow = clamp((haloRing * 0.58 + goldTrail * 1.15) * tierGlowK + haloRing * uFlash * 0.55, 0.0, 1.0);

        vec3 foamDay = vec3(0.92, 0.97, 0.96);
        vec3 foamNight = vec3(0.84, 0.9, 0.96);
        vec3 baseFoam = mix(foamDay, foamNight, uCruiseNight);

        vec3 glowStd = vec3(0.95, 0.74, 0.36);
        vec3 glowRoyal = vec3(1.0, 0.78, 0.28);
        vec3 glowCel = mix(vec3(1.0, 0.8, 0.32), vec3(0.98, 0.46, 0.26), 0.32 + 0.26 * sin(z * 0.26 + uCruiseTime * 2.0));
        vec3 glowCol = uTier < 0.5 ? glowStd : (uTier < 1.5 ? glowRoyal : glowCel);

        vec3 col = mix(baseFoam, glowCol, clamp(glow * 1.25, 0.0, 0.94));
        col += glowCol * goldTrail * (0.28 + 0.24 * uCruiseNight);

        float alpha = clamp(max(foam * 0.82, glow * 0.84), 0.0, 0.9) * pierClip;
        float edge = smoothstep(10.0, 8.0, ax) * smoothstep(-30.0, -24.0, z) * smoothstep(16.0, 13.0, z);
        alpha *= edge;
        if (alpha < 0.004) discard;

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-pools-cruise-wake'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.renderOrder = 5
  return { mesh, mat }
}

interface Particle {
  active: boolean
  kind: number // 0=spark/firefly/spray, 1=lotus lantern, 2=firework star, 3=petal
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  life: number
  size: number
  phase: number
  r: number
  g: number
  b: number
  drag: number
  grav: number
}

/** 2. 统一多形态 GPU 粒子池（放大 2.6× 璀璨荷花灯 + 锐利十字星芒冷焰火 + 金桂花雨，1 DC）。 */
function createParticleSystem(mobile: boolean): {
  points: THREE.Points
  spawn: (p: Omit<Particle, 'active' | 'age'>) => void
  step: (dt: number, t: number, night: number) => void
  clear: () => void
  dispose: () => void
} {
  const cap = mobile ? 180 : 420
  const pool: Particle[] = Array.from({ length: cap }, (_, i) => ({
    active: false,
    kind: 0,
    x: 0,
    y: -100,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 1,
    size: 0,
    phase: (i * 0.6180339) % 1,
    r: 1,
    g: 0.82,
    b: 0.45,
    drag: 0.5,
    grav: 0,
  }))
  let cursor = 0

  const pos = new Float32Array(cap * 3)
  const col = new Float32Array(cap * 3)
  const size = new Float32Array(cap)
  const phase = new Float32Array(cap)
  const kind = new Float32Array(cap)

  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const colA = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage)
  const sizeA = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  const kindA = new THREE.BufferAttribute(kind, 1).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('aColor', colA)
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  geo.setAttribute('aKind', kindA)
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(-20, 4, -190), 140)

  const mat = new THREE.ShaderMaterial({
    name: 'mld-neon-cruise-fx',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uScale: { value: 460 },
      uCruiseTime: { value: 0 },
      uGain: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aPhase;
      attribute float aKind;
      attribute vec3 aColor;
      uniform float uScale, uCruiseTime;
      varying vec3 vColor;
      varying float vKind;
      varying float vTw;
      void main() {
        vColor = aColor;
        vKind = aKind;
        vTw = 0.82 + 0.18 * sin(uCruiseTime * 4.2 + aPhase * 6.28318);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float z = max(-mv.z, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * uScale / z, 0.0, 78.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uGain;
      varying vec3 vColor;
      varying float vKind;
      varying float vTw;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(uv, uv);
        if (r2 > 1.0) discard;
        float r = sqrt(r2);
        vec3 c = vColor;
        float a = 0.0;
        if (vKind > 2.5) {
          float d = abs(uv.x) * 1.15 + abs(uv.y) * 0.9;
          if (d > 0.85) discard;
          a = (1.0 - smoothstep(0.45, 0.85, d)) * 0.72 * vTw;
        } else if (vKind > 1.5) {
          // 璀璨纯金星芒冷焰火（保留暖金饱和度防惨白）
          float core = exp(-r2 * 10.5);
          float crossRay = exp(-abs(uv.x) * 11.0) * exp(-abs(uv.y) * 2.6) + exp(-abs(uv.y) * 11.0) * exp(-abs(uv.x) * 2.6);
          float halo = pow(max(0.0, 1.0 - r), 2.2) * 0.62;
          a = clamp((core * 0.94 + crossRay * 0.56 + halo) * vTw, 0.0, 0.96);
          c = mix(c, vec3(1.0, 0.93, 0.72), core * 0.36);
        } else if (vKind > 0.5) {
          // 璀璨六瓣祈愿荷花灯（清晰莲瓣轮廓 + 暖金烛火 + 湖面强暖晕）
          float ang = atan(uv.y, uv.x);
          float petal = 0.7 + 0.24 * cos(ang * 6.0);
          float body = 1.0 - smoothstep(petal * 0.42, petal, r);
          float wick = exp(-r2 * 12.5);
          float waterAura = pow(max(0.0, 1.0 - r), 1.8) * 0.78;
          a = clamp((body * 0.84 + wick * 0.96 + waterAura) * vTw, 0.0, 0.98);
          c = mix(c, vec3(1.0, 0.92, 0.64), wick * 0.68);
        } else {
          float core = exp(-r2 * 9.0);
          float halo = pow(max(0.0, 1.0 - r), 2.4) * 0.52;
          a = clamp((core * 0.82 + halo) * vTw, 0.0, 0.9);
        }
        a *= uGain;
        gl_FragColor = vec4(c * a, a);
        #include <colorspace_fragment>
      }
    `,
  })

  const points = new THREE.Points(geo, mat)
  points.name = 'mld-neon-cruise-fx'
  points.frustumCulled = false
  points.renderOrder = 6
  points.onBeforeRender = (renderer, _scene, camera) => {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      mat.uniforms.uScale.value = glowScale(renderer, camera as THREE.PerspectiveCamera) * 1.12
    }
  }

  function spawn(p: Omit<Particle, 'active' | 'age'>): void {
    let slot = -1
    for (let i = 0; i < cap; i++) {
      const idx = (cursor + i) % cap
      if (!pool[idx]!.active) {
        slot = idx
        break
      }
    }
    if (slot < 0) {
      slot = cursor % cap
      for (let i = 0; i < cap; i++) {
        const idx = (cursor + i) % cap
        if (pool[idx]!.kind !== 1 || pool[idx]!.age > pool[idx]!.life * 0.5) {
          slot = idx
          break
        }
      }
    }
    cursor = (slot + 1) % cap
    const dst = pool[slot]!
    dst.active = true
    dst.kind = p.kind
    dst.x = p.x
    dst.y = p.y
    dst.z = p.z
    dst.vx = p.vx
    dst.vy = p.vy
    dst.vz = p.vz
    dst.age = 0
    dst.life = Math.max(0.1, p.life)
    dst.size = p.size
    dst.phase = p.phase
    dst.r = p.r
    dst.g = p.g
    dst.b = p.b
    dst.drag = p.drag
    dst.grav = p.grav
  }

  function step(dt: number, t: number, night: number): void {
    mat.uniforms.uCruiseTime.value = t
    mat.uniforms.uGain.value = 0.78 + 0.22 * night
    let anyActive = false
    for (let i = 0; i < cap; i++) {
      const p = pool[i]!
      if (!p.active) {
        size[i] = 0
        continue
      }
      p.age += dt
      if (p.age >= p.life) {
        p.active = false
        size[i] = 0
        continue
      }
      anyActive = true
      const damp = Math.exp(-p.drag * dt)
      p.vx *= damp
      p.vy = p.vy * damp - p.grav * dt
      p.vz *= damp
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.z += p.vz * dt

      if (p.kind === 1) {
        if (p.y < WATER_Y + 0.22) {
          p.y = WATER_Y + 0.22 + Math.sin(t * 2.4 + p.phase * 12) * 0.055
          p.vy = 0
          p.grav = 0
          p.vx *= Math.exp(-0.85 * dt)
          p.vz *= Math.exp(-0.85 * dt)
        }
      } else if (p.kind === 3) {
        p.x += Math.sin(t * 1.9 + p.phase * 15) * 0.35 * dt
        p.z += Math.cos(t * 1.5 + p.phase * 11) * 0.35 * dt
        if (p.y < WATER_Y + 0.08) p.age = p.life
      }

      const u = p.age / p.life
      const fadeIn = Math.min(1, u * 7)
      const fadeOut = p.kind === 1 ? 1 - Math.max(0, (u - 0.8) / 0.2) : Math.pow(1 - u, 1.35)
      const alpha = fadeIn * fadeOut
      pos[i * 3] = p.x
      pos[i * 3 + 1] = p.y
      pos[i * 3 + 2] = p.z
      col[i * 3] = p.r * alpha
      col[i * 3 + 1] = p.g * alpha
      col[i * 3 + 2] = p.b * alpha
      size[i] = p.size * (0.45 + 0.55 * alpha)
      kind[i] = p.kind
    }
    points.visible = anyActive
    if (anyActive) {
      posA.needsUpdate = true
      colA.needsUpdate = true
      sizeA.needsUpdate = true
      kindA.needsUpdate = true
    }
  }

  function clear(): void {
    for (let i = 0; i < cap; i++) {
      pool[i]!.active = false
      size[i] = 0
    }
    sizeA.needsUpdate = true
    points.visible = false
  }

  return {
    points,
    spawn,
    step,
    clear,
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}

/** 曼妙躬身流线跃波金鲤（尖吻弧额 + 流线纺锤鱼身 + 宽展薄纱双叉新月金尾与舒展胸鳍，远近皆一眼认出锦鲤剪影）。 */
function buildKoiGeo(mobile: boolean): THREE.BufferGeometry {
  const b = new Bucket()
  const k = new Kit(b)
  const seg = mobile ? 6 : 8
  const s = 1.15
  // 流畅鱼吻与鱼首（收尖微拱，告别圆筒感）
  k.cyl(0xffc43c, 0.115 * s, 0.032 * s, 0.22 * s, seg, 0, 0.01 * s, 0.44 * s, 0, Math.PI / 2 - 0.18, 0)
  // 4 段纺锤渐细躬身锦鲤躯干（朱红+鎏金+珠白腹斑）
  k.cyl(0xe84a28, 0.138 * s, 0.115 * s, 0.26 * s, seg, 0, 0.05 * s, 0.22 * s, 0, Math.PI / 2 - 0.08, 0)
  k.cyl(0xffce48, 0.118 * s, 0.138 * s, 0.28 * s, seg, 0, 0.05 * s, -0.04 * s, 0, Math.PI / 2 + 0.06, 0)
  k.cyl(0xfff1d6, 0.072 * s, 0.115 * s, 0.26 * s, seg, 0, -0.01 * s, -0.28 * s, 0, Math.PI / 2 + 0.18, 0)
  k.cyl(0xe8502c, 0.028 * s, 0.07 * s, 0.24 * s, seg, 0, -0.08 * s, -0.5 * s, 0, Math.PI / 2 + 0.28, 0)
  // 飘逸宽大鎏金双叉新月尾鳍 + 柔长背鳍 + 宽展羽状胸鳍（远观清晰鱼鳍鱼尾轮廓！）
  k.box(0xffe074, 0.024 * s, 0.3 * s, 0.42 * s, 0, 0.04 * s, -0.78 * s, 0, 0.48)
  k.box(0xffe074, 0.024 * s, 0.3 * s, 0.42 * s, 0, -0.2 * s, -0.78 * s, 0, -0.48)
  k.box(0xffc23e, 0.022 * s, 0.22 * s, 0.44 * s, 0, 0.21 * s, -0.02 * s, 0, -0.22)
  for (const side of [-1, 1]) {
    k.box(0xffe074, 0.34 * s, 0.022 * s, 0.24 * s, side * 0.24 * s, -0.05 * s, 0.12 * s, side * 0.48, 0.26)
  }
  return b.build()!
}

/** 秀雅向上微拢的九瓣宫廷浮莲灯台（精致 1.8m 珠宝比例 + 花瓣向上捧抱暖金莲灯芯，彻底告别倒扣平板帐篷感！）。 */
function buildLotusDaisGeo(mobile: boolean): THREE.BufferGeometry {
  const b = new Bucket()
  const k = new Kit(b)
  const petals = mobile ? 6 : 8
  const sc = 1.02
  // 贴水深翠碧玉荷叶托盘
  k.cyl(0x1b4e3c, 0.88 * sc, 0.94 * sc, 0.055, mobile ? 8 : 12, 0, 0, 0)
  // 外层粉玉瓣 & 内层暖金瓣：正倾角向上合拢捧抱花心，如真莲盛放！
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2
    k.box(0xf4b6c0, 0.25 * sc, 0.4 * sc, 0.048, Math.sin(a) * 0.44 * sc, 0.22 * sc, Math.cos(a) * 0.44 * sc, a, 0.56)
    const ia = a + Math.PI / petals
    k.box(0xffd888, 0.19 * sc, 0.34 * sc, 0.042, Math.sin(ia) * 0.26 * sc, 0.27 * sc, Math.cos(ia) * 0.26 * sc, ia, 0.28)
  }
  // 中央暖金莲蓬烛芯 + 琥珀珠灯
  k.cyl(0xffd668, 0.15 * sc, 0.18 * sc, 0.22 * sc, 6, 0, 0.12 * sc, 0)
  k.ball(0xffec9e, 0.15 * sc, 0, 0.3 * sc, 0, 6, 5)
  return b.build()!
}

interface LotusAnchor {
  readonly x: number
  readonly z: number
  readonly phase: number
}

function computeMidLakeLotuses(): LotusAnchor[] {
  const out: LotusAnchor[] = []
  const m = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const times = [15.8, 19.0, 22.2]
  times.forEach((rt, idx) => {
    boatMatrix(rt, m)
    for (const side of [-1, 1]) {
      p.set(side * 8.4, 0, 0).applyMatrix4(m)
      out.push({ x: p.x, z: p.z, phase: idx * 1.1 + (side > 0 ? 0.5 : 0) })
    }
  })
  return out
}

export function createCruiseFx(toon: ToonSet, mobile: boolean): CruiseFx {
  const group = new THREE.Group()
  group.name = 'mld-solid-cruise-fx-root'

  const wake = createWakeMesh()
  const particles = createParticleSystem(mobile)

  const koiGeo = buildKoiGeo(mobile)
  const koiCount = mobile ? 4 : 6
  const koiMesh = new THREE.InstancedMesh(koiGeo, toon.slot('toon', koiGeo), koiCount)
  koiMesh.name = 'mld-solid-cruise-lake'
  koiMesh.frustumCulled = false
  koiMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  koiMesh.visible = false

  const lotusAnchors = computeMidLakeLotuses()
  const lotusGeo = buildLotusDaisGeo(mobile)
  const lotusMat = toon.slot('night', lotusGeo)
  const lotusMesh = new THREE.InstancedMesh(lotusGeo, lotusMat, lotusAnchors.length)
  lotusMesh.name = 'mld-solid-cruise-lotus'
  lotusMesh.frustumCulled = false
  lotusMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  lotusMesh.visible = false

  group.add(wake.mesh, particles.points, koiMesh, lotusMesh)

  const tmpV = new THREE.Vector3()
  const tmpM = new THREE.Matrix4()
  const tmpQ = new THREE.Quaternion()
  const tmpE = new THREE.Euler()
  const tmpS = new THREE.Vector3(1, 1, 1)
  const tmpC = new THREE.Color()

  let fireflyAcc = 0
  let petalAcc = 0
  let seed = 0x51a7f3
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const koiWasAir = new Array<boolean>(koiCount).fill(false)

  function dropLantern(boatMat: THREE.Matrix4, side = 1): void {
    const zOff = (rnd() - 0.5) * 11.0
    tmpV.set(side * (3.6 + rnd() * 2.6), 1.25, zOff).applyMatrix4(boatMat)
    const vx = boatMat.elements[0]! * side * (1.2 + rnd() * 0.9)
    const vz = boatMat.elements[2]! * side * (1.2 + rnd() * 0.9)
    const palette = [0xffb852, 0xff8c68, 0xffd86e, 0xff9e44]
    tmpC.setHex(palette[Math.floor(rnd() * palette.length)]!)
    particles.spawn({
      kind: 1,
      x: tmpV.x,
      y: tmpV.y,
      z: tmpV.z,
      vx,
      vy: 0.55,
      vz,
      life: 18,
      size: 9.2,
      phase: rnd(),
      r: tmpC.r,
      g: tmpC.g,
      b: tmpC.b,
      drag: 0.55,
      grav: 3.6,
    })
    for (let i = 0; i < 4; i++) {
      particles.spawn({
        kind: 0,
        x: tmpV.x,
        y: WATER_Y + 0.28,
        z: tmpV.z,
        vx: (rnd() - 0.5) * 1.4,
        vy: 0.9 + rnd() * 0.9,
        vz: (rnd() - 0.5) * 1.4,
        life: 1.2,
        size: 1.35,
        phase: rnd(),
        r: 1.0,
        g: 0.84,
        b: 0.44,
        drag: 1.1,
        grav: 2.1,
      })
    }
  }

  /** 对称双翼黄金冷焰火瀑布（船舷两翼喷涌金瀑 + 檐上对称凌空金菊礼花，纯正暖金绯金零冷青）。 */
  function launchFirework(boatMat: THREE.Matrix4, tier: CruiseTierId, burstCount = 2): void {
    const pairCount = Math.max(1, Math.min(3, Math.round(burstCount)))
    const colors =
      tier === 'celestial'
        ? [0xffdc6e, 0xffa634, 0xfff0ba, 0xff683c]
        : tier === 'royal'
          ? [0xffd45c, 0xff9e38, 0xffeaa8]
          : [0xffce62, 0xf6907c, 0xffe8b4]

    // 世界系船体三轴（列主序：右轴 e0..e2，上轴 e4..e6，前轴 e8..e10）
    const rx = boatMat.elements[0]!, rz = boatMat.elements[2]!
    const fx = boatMat.elements[8]!, fz = boatMat.elements[10]!

    // 1) 船舷对称双翼「黄金冷焰火喷泉瀑布」（从两舷护栏向外弧形喷射垂落湖面！）
    const stations: readonly number[] = mobile ? [-3.4, 3.4] : [-4.5, 0, 4.5]
    const fountainPerSide = mobile ? 8 : 16
    for (const side of [-1, 1]) {
      for (const zLoc of stations) {
        tmpV.set(side * 3.18, 2.35, zLoc).applyMatrix4(boatMat)
        for (let i = 0; i < fountainPerSide; i++) {
          const outSpd = 2.4 + rnd() * 2.4
          const fwdSpd = (rnd() - 0.5) * 1.6
          const vy = 5.4 + rnd() * 3.4
          tmpC.setHex(colors[i % colors.length]!)
          particles.spawn({
            kind: 2,
            x: tmpV.x,
            y: tmpV.y,
            z: tmpV.z,
            vx: rx * side * outSpd + fx * fwdSpd,
            vy,
            vz: rz * side * outSpd + fz * fwdSpd,
            life: 1.85 + rnd() * 0.85,
            size: 4.8 + rnd() * 2.2,
            phase: rnd(),
            r: tmpC.r,
            g: tmpC.g,
            b: tmpC.b,
            drag: 0.72,
            grav: 5.4,
          })
        }
      }
    }

    // 2) 飞檐上方对称双翼「凌空金菊礼花」（左右严格对称，高度压至 6.6..8.4m 完美框住重檐）
    const perBurst = mobile ? 12 : 28
    for (let p = 0; p < pairCount; p++) {
      const zLocal = (p - (pairCount - 1) * 0.5) * 4.6
      const h = 6.6 + p * 0.95
      const spreadX = 5.4 + p * 0.85
      for (const side of [-1, 1]) {
        tmpV.set(side * spreadX, h, zLocal).applyMatrix4(boatMat)
        const cx = tmpV.x
        const cy = tmpV.y
        const cz = tmpV.z
        for (let i = 0; i < perBurst; i++) {
          const theta = (i / perBurst) * Math.PI * 2 + rnd() * 0.2
          const phi = (rnd() - 0.28) * Math.PI * 0.62
          const spd = 3.2 + rnd() * 4.2
          tmpC.setHex(colors[i % colors.length]!)
          particles.spawn({
            kind: 2,
            x: cx,
            y: cy,
            z: cz,
            vx: Math.cos(theta) * Math.cos(phi) * spd,
            vy: Math.sin(phi) * spd + 1.4,
            vz: Math.sin(theta) * Math.cos(phi) * spd,
            life: 2.1 + rnd() * 1.0,
            size: 5.0 + rnd() * 2.2,
            phase: rnd(),
            r: tmpC.r,
            g: tmpC.g,
            b: tmpC.b,
            drag: 1.0,
            grav: 2.6,
          })
        }
      }
    }
  }

  function burstPaddleSparkles(x: number, y: number, z: number): void {
    const n = mobile ? 10 : 18
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.2
      const sp = 0.7 + rnd() * 1.3
      particles.spawn({
        kind: 0,
        x,
        y,
        z,
        vx: Math.cos(a) * sp,
        vy: 0.8 + rnd() * 1.2,
        vz: Math.sin(a) * sp,
        life: 1.1 + rnd() * 0.6,
        size: 1.15 + rnd() * 0.6,
        phase: rnd(),
        r: 1.0,
        g: 0.82,
        b: 0.34,
        drag: 1.3,
        grav: 1.1,
      })
    }
  }

  function step(opts: {
    dt: number
    t: number
    rt: number
    riding: boolean
    boatVisible: boolean
    boatMat: THREE.Matrix4
    speed01: number
    night: number
    tier: CruiseTierId
    flash: number
  }): { readonly koiSplash: boolean } {
    const { dt, t, rt, riding, boatVisible, boatMat, speed01, night, tier, flash } = opts
    const tierNum = TIER_IDX[tier]
    const openWater = speed01 >= 0.15

    wake.mesh.visible = boatVisible
    if (boatVisible) {
      wake.mesh.matrix.copy(boatMat)
      wake.mesh.matrixWorldNeedsUpdate = true
      wake.mat.uniforms.uCruiseTime.value = t
      wake.mat.uniforms.uSpeed.value = speed01
      wake.mat.uniforms.uCruiseNight.value = night
      wake.mat.uniforms.uTier.value = tierNum
      wake.mat.uniforms.uFlash.value = flash
    }

    if (boatVisible && dt > 0) {
      fireflyAcc += dt * (2.5 + tierNum * 2.5 + speed01 * 4.0)
      while (fireflyAcc >= 1) {
        fireflyAcc -= 1
        // 停泊时萤火偏湖侧 (+1)，绝不乱飘进石栈台地下
        const side = openWater ? (rnd() > 0.5 ? 1 : -1) : 1
        tmpV.set(side * (3.1 + rnd() * 2.5), 0.9 + rnd() * 3.8, (rnd() - 0.5) * 18).applyMatrix4(boatMat)
        particles.spawn({
          kind: 0,
          x: tmpV.x,
          y: tmpV.y,
          z: tmpV.z,
          vx: (rnd() - 0.5) * 0.5,
          vy: 0.15 + rnd() * 0.35,
          vz: (rnd() - 0.5) * 0.5,
          life: 1.8 + rnd() * 1.4,
          size: 0.9 + rnd() * 0.65,
          phase: rnd(),
          r: 1.0,
          g: 0.8 + rnd() * 0.12,
          b: 0.38,
          drag: 0.5,
          grav: -0.05,
        })
      }

      const wantPetals = (riding && rt >= 22 && rt <= 33) || tier === 'celestial'
      if (wantPetals) {
        petalAcc += dt * (tier === 'celestial' ? 8 : 5)
        while (petalAcc >= 1) {
          petalAcc -= 1
          const xOff = openWater ? (rnd() - 0.5) * 14 : rnd() * 9 - 2
          tmpV.set(xOff, 5.2 + rnd() * 3.2, (rnd() - 0.5) * 20).applyMatrix4(boatMat)
          const isPeach = rnd() > 0.6
          particles.spawn({
            kind: 3,
            x: tmpV.x,
            y: tmpV.y,
            z: tmpV.z,
            vx: (rnd() - 0.5) * 0.6,
            vy: -0.55 - rnd() * 0.35,
            vz: (rnd() - 0.5) * 0.6,
            life: 4.5 + rnd() * 2.0,
            size: 1.15 + rnd() * 0.55,
            phase: rnd(),
            r: 0.98,
            g: isPeach ? 0.68 : 0.82,
            b: isPeach ? 0.74 : 0.36,
            drag: 0.3,
            grav: 0.08,
          })
        }
      }
    }

    // 跃波金鲤：开阔航行两侧皆跃；停泊在码头时严格布在船首尾开阔水角与湖侧（全员 signedLand=-8, deck=false，零穿水泥且码头立见！）
    const mooredKoiPos: readonly (readonly [number, number])[] = [
      [2.4, 12.2],
      [4.4, 10.6],
      [2.2, -12.0],
      [4.2, -10.4],
      [6.0, 2.8],
      [6.0, -2.8],
    ]
    let koiSplash = false
    const showKoi = boatVisible && (openWater || tier !== 'standard')
    koiMesh.visible = showKoi
    if (showKoi) {
      const boatYaw = Math.atan2(boatMat.elements[8]!, boatMat.elements[10]!)
      for (let i = 0; i < koiCount; i++) {
        const period = 4.2 + (i % 3) * 0.75
        const u = ((t + i * 1.15) % period) / period
        if (u < 0.64) {
          const s = u / 0.64
          const jumpH = (1.85 + (i % 2) * 0.65) * 4 * s * (1 - s)
          let xLocal: number
          let zLocal: number
          if (openWater) {
            const side = i % 2 === 0 ? -1 : 1
            xLocal = side * (4.6 + (i % 2) * 1.6)
            zLocal = -4.2 + (i % 3) * 4.4 + (s - 0.5) * 4.8
          } else {
            const mp = mooredKoiPos[i % mooredKoiPos.length]!
            xLocal = mp[0]
            zLocal = mp[1] + (s - 0.5) * 3.2
          }
          const pitch = -Math.atan2(4 * (1 - 2 * s) * 1.85, 4.4)
          tmpV.set(xLocal, jumpH - 0.08, zLocal).applyMatrix4(boatMat)
          tmpE.set(pitch, boatYaw, Math.sin(s * Math.PI * 3) * 0.2, 'YXZ')
          tmpQ.setFromEuler(tmpE)
          tmpS.setScalar(1.22 + (tierNum > 0 ? 0.16 : 0))
          tmpM.compose(tmpV, tmpQ, tmpS)
          koiMesh.setMatrixAt(i, tmpM)
          if (!koiWasAir[i]) {
            koiWasAir[i] = true
            koiSplash = true
            for (let k = 0; k < 4; k++) {
              particles.spawn({
                kind: 0,
                x: tmpV.x,
                y: WATER_Y + 0.18,
                z: tmpV.z,
                vx: (rnd() - 0.5) * 1.6,
                vy: 1.4 + rnd() * 1.1,
                vz: (rnd() - 0.5) * 1.6,
                life: 0.75,
                size: 1.15,
                phase: rnd(),
                r: 1.0,
                g: 0.9,
                b: 0.68,
                drag: 1.1,
                grav: 3.6,
              })
            }
          }
        } else {
          if (koiWasAir[i]) koiWasAir[i] = false
          tmpM.makeScale(0, 0, 0)
          koiMesh.setMatrixAt(i, tmpM)
        }
      }
      koiMesh.instanceMatrix.needsUpdate = true
    }

    // 湖心九瓣浮莲灯阵（航行时布置在湖心两翼；停泊尊享档布在船首/船尾开阔水角，码头侧无需绕船即可一眼望见浮莲金波！）
    const mooredLotusPos: readonly (readonly [number, number])[] = [
      [2.2, 12.6],
      [4.5, 11.4],
      [2.0, -12.4],
      [4.4, -11.2],
      [5.8, 3.5],
      [5.8, -3.5],
    ]
    const showLotus = riding || (boatVisible && tier !== 'standard')
    lotusMesh.visible = showLotus
    if (showLotus) {
      for (let i = 0; i < lotusAnchors.length; i++) {
        const a = lotusAnchors[i]!
        const bob = Math.sin(t * 1.4 + a.phase) * 0.07
        const sc = 1.0 + 0.14 * tierNum + 0.05 * Math.sin(t * 2.1 + a.phase)
        tmpE.set(0, t * 0.18 + a.phase, 0)
        tmpQ.setFromEuler(tmpE)
        tmpS.setScalar(sc)
        if (!openWater) {
          const mp = mooredLotusPos[i % mooredLotusPos.length]!
          tmpV.set(mp[0], 0.08 + bob, mp[1]).applyMatrix4(boatMat)
        } else {
          tmpV.set(a.x, WATER_Y + 0.08 + bob, a.z)
        }
        tmpM.compose(tmpV, tmpQ, tmpS)
        lotusMesh.setMatrixAt(i, tmpM)
        // 为每座莲台补一簇低频暖金湖面灯晕粒子（夜间水光璨璨，0 新增 DC！）
        if (dt > 0 && rnd() < dt * (1.2 + night * 1.6)) {
          particles.spawn({
            kind: 1,
            x: tmpV.x,
            y: tmpV.y + 0.48,
            z: tmpV.z,
            vx: 0,
            vy: 0.05,
            vz: 0,
            life: 1.5,
            size: 8.2,
            phase: a.phase,
            r: 1.0,
            g: 0.78,
            b: 0.34,
            drag: 2.0,
            grav: 0,
          })
        }
      }
      lotusMesh.instanceMatrix.needsUpdate = true
    }

    particles.step(dt, t, night)
    return { koiSplash }
  }

  const triFx =
    2 +
    Math.round(koiGeo.attributes.position.count / 3) * koiCount +
    Math.round(lotusGeo.attributes.position.count / 3) * lotusAnchors.length

  return {
    group,
    triFx,
    dropLantern,
    launchFirework,
    burstPaddleSparkles,
    step,
    reset() {
      particles.clear()
      koiWasAir.fill(false)
      koiMesh.visible = false
      lotusMesh.visible = false
    },
    dispose() {
      wake.mesh.geometry.dispose()
      wake.mat.dispose()
      particles.dispose()
      koiGeo.dispose()
      lotusGeo.dispose()
      group.clear()
    },
  }
}
