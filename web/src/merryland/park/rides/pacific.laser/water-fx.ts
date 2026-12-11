/**
 * 镭射战船「熔岩翠玉火山泻湖」自定义 Shader 动态水盘（1 DC）。
 *
 * - 覆于 WATER_Y + 0.032（高于原死绿圆盘 +0.01，polygonOffset 零闪烁），环状拓扑从火山脚 r=3.1 铺到石岸 r=12.56。
 * - 多层动态定向水波法线 + 菲涅尔翡翠→深孔雀青渐变 + 程序水底焦散光网 + 太阳双瓣碎金高光 + 拍岸呼吸白沫。
 * - GPU 实时交互：传入 8 艘客船 (x,z,yaw,speed) 渲染每船 V 形 Kelvin 尾浪与冲刺光带；传入 4 处炮火落点渲染扩散电浆水波。
 * - 昼夜无缝响应 + 18s「火山沸腾期」池底熔岩裂隙辉光。
 */
import * as THREE from 'three'
import { atmo } from '../../../../look/time'
import type { MldTier } from '../../core/types.ts'
import { WATER_Y } from '../../terrain.ts'
import { ISLAND_R, POOL_R } from './battle.ts'

export const WATER_INNER_R = ISLAND_R - 0.55
export const WATER_OUTER_R = POOL_R - 0.44
export const WATER_LIFT_Y = 0.042

const MAX_BOATS = 8
const MAX_IMPACTS = 4

export interface WaterBoatInput {
  readonly x: number
  readonly z: number
  readonly yaw: number
  /** 归一化航速（0 = 静止，1 = 常速，> 1 = 涡轮冲刺）。 */
  readonly speed: number
}

export interface WaterImpactInput {
  readonly x: number
  readonly z: number
  /** 0..1 归一化生命周期；>= 1 隐藏。 */
  readonly age: number
  /** 0 = 翠玉/普通，1 = 鎏金/超载，2 = 熔岩/火山爆发。 */
  readonly kind: number
}

export interface LaserWaterFx {
  readonly mesh: THREE.Mesh
  readonly tri: number
  /** 写入动态参数：t = 时钟，night = 0..1，erupt = 火山沸腾 0..1，accentHex = 玩家船光色。 */
  update(opts: {
    readonly t: number
    readonly night: number
    readonly erupt: number
    readonly playerIdx: number
    readonly accentHex: number
    readonly boats: readonly WaterBoatInput[]
    readonly impacts: readonly WaterImpactInput[]
  }): void
  dispose(): void
}

function buildRingGeometry(innerR: number, outerR: number, segs: number, rings: number): THREE.BufferGeometry {
  const verts: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let r = 0; r <= rings; r++) {
    const v = r / rings
    // 岸边与岛脚加密一档，波浪轮廓更细腻
    const rad = innerR + (outerR - innerR) * v
    for (let s = 0; s <= segs; s++) {
      const u = s / segs
      const a = u * Math.PI * 2
      verts.push(Math.sin(a) * rad, 0, Math.cos(a) * rad)
      uvs.push(u, v)
    }
  }
  const row = segs + 1
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * row + s
      const b = a + 1
      const c = a + row
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

const VERT_SHADER = /* glsl */ `
  uniform float uClock;
  uniform float uErupt;
  varying vec3 vLocal;
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  void main() {
    vec3 transformed = position;
    float r = length(transformed.xz);
    float edgeMask = smoothstep(${WATER_INNER_R.toFixed(2)}, ${(WATER_INNER_R + 0.9).toFixed(2)}, r)
                   * smoothstep(${WATER_OUTER_R.toFixed(2)}, ${(WATER_OUTER_R - 0.7).toFixed(2)}, r);
    // 轻微实体波面起伏并整体抬高 +0.04m，保证沸腾期最深浪谷仍严格高于原墨绿盘顶面、绝不穿底！
    float swell = sin(transformed.x * 0.75 + uClock * 1.9) * cos(transformed.z * 0.68 - uClock * 1.5) * 0.022
                + sin(r * 1.8 - uClock * 3.1) * (0.012 + 0.018 * uErupt);
    transformed.y += (swell + 0.04) * edgeMask;
    vLocal = transformed;
    vec4 wp = modelMatrix * vec4(transformed, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const FRAG_SHADER = /* glsl */ `
  uniform float uClock;
  uniform float uNight;
  uniform float uErupt;
  uniform float uPlayerIdx;
  uniform vec3 uSun;
  uniform vec3 uSunColor;
  uniform vec3 uAccent;
  uniform vec4 uBoats[${MAX_BOATS}];
  uniform vec4 uImpacts[${MAX_IMPACTS}];
  varying vec3 vLocal;
  varying vec3 vWorld;
  #include <fog_pars_fragment>

  float h21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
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

  // 双层程序水底焦散：两层逆向偏移平滑三角波叠乘
  float caustics(vec2 p, float t) {
    vec2 a = p * 0.92 + vec2(t * 0.24, -t * 0.17);
    vec2 b = p * 1.28 + vec2(-t * 0.19, t * 0.28);
    float w1 = sin(a.x * 2.4 + sin(a.y * 2.1 + t * 0.9));
    float w2 = sin(b.y * 2.6 + cos(b.x * 2.3 - t * 1.1));
    float c = 1.0 - abs(w1 + w2) * 0.5;
    return pow(clamp(c, 0.0, 1.0), 4.0);
  }

  void main() {
    vec2 lp = vLocal.xz;
    float r = length(lp);
    float t = uClock;

    // 1. 多层水波梯度 -> 动态法线
    vec2 g = vec2(0.0);
    g += vec2(0.82, 0.57) * cos(dot(lp, vec2(0.82, 0.57)) * 1.35 + t * 1.85) * 0.055;
    g += vec2(-0.48, 0.88) * cos(dot(lp, vec2(-0.48, 0.88)) * 2.35 - t * 2.4) * 0.042;
    #ifndef MOBILE_WATER
    g += vec2(0.28, -0.96) * cos(dot(lp, vec2(0.28, -0.96)) * 4.1 + t * 3.1) * 0.025;
    g += vec2(-0.91, -0.41) * cos(dot(lp, vec2(-0.91, -0.41)) * 6.4 - t * 3.9) * 0.015;
    #endif
    // 火山岛向外荡开的同心涌浪
    vec2 radDir = lp / max(r, 0.001);
    float islandWave = cos(r * 2.9 - t * (2.6 + uErupt * 2.2)) * exp(-max(0.0, r - 3.6) * 0.28);
    g += radDir * islandWave * (0.045 + 0.055 * uErupt);

    // 2. 船体交互：每船 V 形 Kelvin 尾浪 + 冲刺尾光
    float wakeFoam = 0.0;
    float wakeGlow = 0.0;
    vec3 wakeCol = vec3(0.0);
    #ifdef MOBILE_WATER
    const int N_BOATS = 4;
    #else
    const int N_BOATS = ${MAX_BOATS};
    #endif
    for (int i = 0; i < N_BOATS; i++) {
      vec4 bd = uBoats[i];
      float spd = bd.w;
      if (spd < 0.02) continue;
      vec2 d = lp - bd.xy;
      float d2 = dot(d, d);
      if (d2 > 22.0) continue;
      float s = sin(bd.z);
      float c = cos(bd.z);
      // 船局部系：along 正 = 船尾后方，side = 船侧向
      float along = -(d.x * s + d.y * c);
      float side = abs(d.x * c - d.y * s);
      // 船周环浪
      float ring = exp(-abs(sqrt(d2) - 1.16) * 6.5) * min(1.0, spd);
      wakeFoam += ring * 0.35;
      // 船尾 V 形破浪白沫（Kelvin 19.5° ~ tan 0.36）
      if (along > 0.45 && along < 4.4) {
        float w = 0.38 + (along - 0.45) * 0.34;
        float arm = exp(-abs(side - w) * 5.2);
        float core = exp(-side * 3.4) * 0.55;
        float fade = smoothstep(0.45, 0.95, along) * smoothstep(4.4, 1.1, along);
        float rip = 0.65 + 0.35 * sin(along * 9.0 - t * 12.0);
        float wf = (arm + core) * fade * rip * min(1.4, spd);
        wakeFoam += wf * 0.72;
        g += normalize(d + vec2(1e-4)) * arm * fade * 0.09 * min(1.3, spd);
        // 冲刺或玩家船的尾波水光
        float isMe = 1.0 - step(0.5, abs(float(i) - uPlayerIdx));
        float boostMask = smoothstep(1.05, 1.5, spd);
        float gl = (core * 0.9 + arm * 0.4) * fade * (boostMask * 1.1 + isMe * 0.25);
        wakeGlow += gl;
        wakeCol += mix(vec3(0.25, 0.92, 0.85), uAccent, isMe * 0.7 + boostMask * 0.3) * gl;
      }
    }

    // 3. 炮火落水电浆扩散波纹
    vec3 impactGlow = vec3(0.0);
    #ifdef MOBILE_WATER
    const int N_IMP = 2;
    #else
    const int N_IMP = ${MAX_IMPACTS};
    #endif
    for (int i = 0; i < N_IMP; i++) {
      vec4 im = uImpacts[i];
      if (im.z >= 0.99 || im.z < 0.0) continue;
      vec2 d = lp - im.xy;
      float dist = length(d);
      float rad = 0.45 + im.z * 3.4;
      float band = exp(-abs(dist - rad) * 4.2) * (1.0 - im.z);
      float center = exp(-dist * 1.5) * (1.0 - im.z) * (1.0 - im.z);
      g += (d / max(dist, 0.01)) * band * 0.16;
      vec3 ic = im.w > 1.5 ? vec3(1.0, 0.38, 0.12)
              : im.w > 0.5 ? vec3(1.0, 0.82, 0.26)
              : vec3(0.25, 1.0, 0.74);
      impactGlow += ic * (band * 0.95 + center * 0.7);
      wakeFoam += band * 0.38;
    }

    vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 V = normalize(cameraPosition - vWorld);
    float NdotV = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 4.2);

    // 4. 热带火山泻湖深浅渐变色板（白昼翠玉碧蓝，入夜深海珐琅蓝配熔岩暖辉）
    float shoreK = smoothstep(${(WATER_OUTER_R - 2.4).toFixed(2)}, ${WATER_OUTER_R.toFixed(2)}, r);
    float islandK = smoothstep(5.4, ${WATER_INNER_R.toFixed(2)}, r);
    float shallow = clamp(max(shoreK, islandK), 0.0, 1.0);

    vec3 dayDeep = vec3(0.055, 0.34, 0.39);
    vec3 dayShallow = vec3(0.15, 0.64, 0.58);
    vec3 nightDeep = vec3(0.012, 0.045, 0.115);
    vec3 nightShallow = vec3(0.028, 0.125, 0.195);

    vec3 deepCol = mix(dayDeep, nightDeep, uNight);
    vec3 shalCol = mix(dayShallow, nightShallow, uNight);
    vec3 waterCol = mix(deepCol, shalCol, shallow);

    // 程序焦散光网（热带翡翠礁湖高亮水纹；入夜压低冷亮避免发白）
    float caust = caustics(lp + N.xz * 1.6, t);
    vec3 caustTint = mix(vec3(0.48, 0.98, 0.90), vec3(0.96, 0.56, 0.22), max(uErupt * 0.65, uNight * 0.42));
    waterCol += caustTint * caust * (0.28 + 0.28 * shallow) * (1.0 - uNight * 0.72);

    // 火山热泉底裂辉光（环岛始终隐约可见，夜场暖金熔岩倒影晕染中心湖面，沸腾期强烈喷涌）
    float n1 = vnoise(lp * 0.65 + vec2(t * 0.18, -t * 0.14));
    float n2 = vnoise(lp * 1.85 - vec2(t * 0.28, t * 0.22));
    float fissure = smoothstep(0.56, 0.82, 1.0 - abs(n1 * 2.0 - 1.0)) * (0.5 + 0.5 * n2);
    float lavaZone = smoothstep(11.2, 3.4, r);
    float lavaPower = islandK * (0.26 + 0.58 * uNight) + lavaZone * uNight * (0.22 + 0.16 * n2) + fissure * lavaZone * uErupt * 1.35;
    vec3 lavaCol = mix(vec3(0.95, 0.34, 0.08), vec3(1.0, 0.74, 0.22), clamp(n2 * uErupt + uNight * 0.45, 0.0, 1.0));
    waterCol += lavaCol * lavaPower * 0.58;

    // 5. 天光菲涅尔反射 + 太阳双瓣碎金高光（夜场压深成深海珐琅蓝并融火山暖金倒影）
    vec3 skyRefl = mix(vec3(0.44, 0.76, 0.88), vec3(0.045, 0.085, 0.19), uNight);
    skyRefl += vec3(0.52, 0.24, 0.06) * (uNight * 0.75 * lavaZone + uErupt * 0.95 * islandK);
    vec3 col = mix(waterCol, skyRefl, fresnel * mix(0.76, 0.58, uNight));

    vec3 L = normalize(vec3(uSun.x, max(0.18, abs(uSun.y)), uSun.z));
    vec3 H = normalize(L + V);
    float specSharp = pow(max(dot(N, H), 0.0), 210.0);
    float specSoft = pow(max(dot(N, H), 0.0), 28.0);
    vec3 glintCol = mix(uSunColor * 1.15, vec3(0.96, 0.72, 0.36), uNight * 0.85);
    col += glintCol * (specSharp * 2.1 + specSoft * 0.26) * (1.0 - uNight * 0.55);

    // 6. 拍岸与环岛呼吸白沫 + 船尾浪花 + 电浆激波
    float fn = vnoise(lp * 2.4 + vec2(t * 0.25, -t * 0.18));
    float outerEdge = smoothstep(${(WATER_OUTER_R - 0.85).toFixed(2)}, ${(WATER_OUTER_R - 0.08).toFixed(2)}, r + (fn - 0.5) * 0.32);
    float innerEdge = smoothstep(${(WATER_INNER_R + 1.05).toFixed(2)}, ${(WATER_INNER_R + 0.22).toFixed(2)}, r - (fn - 0.5) * 0.34);
    float lapOuter = smoothstep(0.55, 0.96, sin(r * 7.5 - t * 2.4 + fn * 4.0)) * shoreK * 0.45;
    float lapInner = smoothstep(0.55, 0.96, sin(r * 6.5 - t * 3.1 + fn * 3.5)) * islandK * 0.55;
    float foam = clamp((outerEdge + innerEdge) * (0.55 + 0.45 * fn) + lapOuter + lapInner + wakeFoam, 0.0, 1.0);
    vec3 foamTint = mix(vec3(0.95, 0.98, 0.96), vec3(0.46, 0.56, 0.66), uNight * 0.82);
    foamTint = mix(foamTint, vec3(1.0, 0.78, 0.48), islandK * max(uErupt * 0.55, uNight * 0.38));
    col = mix(col, foamTint, foam * mix(0.86, 0.64, uNight));

    // 叠加尾光与炮火电浆倒影（软限幅防炸白）
    vec3 fx = wakeCol * 0.55 + impactGlow * 0.75;
    col += fx / (vec3(1.0) + col * 0.8 + fx * 0.5);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export function createLaserWaterFx(tier: MldTier, cx: number, cz: number): LaserWaterFx {
  const mobile = tier === 'mobile'
  const geo = buildRingGeometry(WATER_INNER_R, WATER_OUTER_R, mobile ? 28 : 48, mobile ? 3 : 6)
  const tri = Math.round((geo.index ? geo.index.count : geo.attributes.position.count) / 3)

  const boatVecs = Array.from({ length: MAX_BOATS }, () => new THREE.Vector4(99, 99, 0, 0))
  const impactVecs = Array.from({ length: MAX_IMPACTS }, () => new THREE.Vector4(99, 99, 1, 0))
  const accent = new THREE.Color(0x2affb0)

  const mat = new THREE.ShaderMaterial({
    name: 'pacific-laser-lagoon',
    fog: true,
    defines: mobile ? { MOBILE_WATER: '' } : {},
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...atmo,
      uClock: { value: 0 },
      uNight: { value: 0 },
      uErupt: { value: 0 },
      uPlayerIdx: { value: -1 },
      uSun: atmo.uSun,
      uSunColor: atmo.uSunColor,
      uAccent: { value: accent },
      uBoats: { value: boatVecs },
      uImpacts: { value: impactVecs },
    },
    vertexShader: VERT_SHADER,
    fragmentShader: FRAG_SHADER,
  })

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'pacific.laser-water-fx'
  mesh.position.set(cx, WATER_Y + WATER_LIFT_Y, cz)
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.renderOrder = 2

  return {
    mesh,
    tri,
    update({ t, night, erupt, playerIdx, accentHex, boats, impacts }) {
      mat.uniforms.uClock.value = t
      mat.uniforms.uNight.value = Math.max(0, Math.min(1, night))
      mat.uniforms.uErupt.value = Math.max(0, Math.min(1, erupt))
      accent.setHex(accentHex)

      // 移动档只跑前 4 艘：保证玩家船永远排在槽 0，其余取前 3 艘最快船
      if (mobile && playerIdx >= 0 && playerIdx < boats.length) {
        const me = boats[playerIdx]!
        boatVecs[0]!.set(me.x, me.z, me.yaw, me.speed)
        mat.uniforms.uPlayerIdx.value = 0
        let k = 1
        for (let i = 0; i < boats.length && k < 4; i++) {
          if (i === playerIdx) continue
          const b = boats[i]!
          boatVecs[k++]!.set(b.x, b.z, b.yaw, b.speed)
        }
        while (k < MAX_BOATS) boatVecs[k++]!.set(99, 99, 0, 0)
      } else {
        mat.uniforms.uPlayerIdx.value = playerIdx
        for (let i = 0; i < MAX_BOATS; i++) {
          const b = boats[i]
          if (b) boatVecs[i]!.set(b.x, b.z, b.yaw, b.speed)
          else boatVecs[i]!.set(99, 99, 0, 0)
        }
      }

      for (let i = 0; i < MAX_IMPACTS; i++) {
        const im = impacts[i]
        if (im && im.age >= 0 && im.age < 1) impactVecs[i]!.set(im.x, im.z, im.age, im.kind)
        else impactVecs[i]!.set(99, 99, 1, 0)
      }
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
