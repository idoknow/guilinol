/**
 * 水：地下湖 + 边石坝一级级的浅池。静水当镜子：彩灯、光束在水里有倒影，
 * 不用反射贴图：对每盏灯把它按水面镜像，沿反射方向算光晕（glsl.ts 的 rdHalo），便宜也够亮。
 * 顶上的水滴按固定节奏落下，落点起涟漪；音效按同一张表（DRIPS）同步。
 */
import * as THREE from 'three'
import {ceilingY, floorY, lakeDist, terraceStep} from '../cave/field'
import {TERRACE, WATER_Y} from '../cave/layout'
import {RD_HEAD_GLSL} from './glsl'
import type {LightUniforms} from './lights'

/** 滴水点：x, z, 周期（秒）, 相位（秒） */
export const DRIPS: readonly [number, number, number, number][] = [
  [9.5, 16.5, 3.1, 0.4],
  [14.2, 10.8, 4.3, 1.7],
  [11.8, 19.6, 2.6, 2.2],
  [16.4, 15.2, 5.2, 0.9],
  [-9.4, 20.2, 3.7, 1.1],
  [-12.6, 17.6, 4.7, 3.0],
]
const G = 9.8

export function waterLevelAt(x: number, z: number): number | null {
  if (lakeDist(x, z) < 1.6) return WATER_Y
  const st = terraceStep(x, z)
  if (st >= 1) return st * TERRACE.step + 0.055
  return null
}

/** 某滴水的水滴高度和水面涟漪的年龄；音效、粒子、着色器一致 */
export function dripState(i: number, t: number): {age: number; y: number; tip: number; surface: number} {
  const [x, z, period, phase] = DRIPS[i]
  const surface = waterLevelAt(x, z) ?? floorY(x, z)
  const tip = (ceilingY(x, z) ?? surface + 8) - 0.05
  const tf = Math.sqrt((2 * (tip - surface)) / G)
  const age = (((t + phase) % period) + period) % period
  // 落水那一刻 age = 0：落下段在上一个周期末尾
  const fallT = age - (period - tf)
  const y = fallT > 0 ? tip - 0.5 * G * fallT * fallT : tip
  return {age, y, tip, surface}
}

const VERT = /* glsl */ `
attribute float aDepth;
attribute float aEdge;
varying vec3 vW;
varying float vDepth;
varying float vEdge;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vDepth = aDepth;
  vEdge = aEdge;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const FRAG = /* glsl */ `
${RD_HEAD_GLSL}
uniform vec4 rdDrip[6];
varying vec3 vW;
varying float vDepth;
varying float vEdge;
float rdRaySeg(vec3 ro, vec3 rd, vec3 a, vec3 b) {
  vec3 ba = b - a;
  vec3 w0 = a - ro;
  float A = dot(ba, ba), B = dot(ba, rd), D = dot(ba, w0), E = dot(rd, w0);
  float den = max(A - B * B, 1e-4);
  float u = clamp((B * E - D) / den, 0.0, 1.0);
  vec3 sp = a + ba * u;
  float s = max(dot(rd, sp - ro), 0.0);
  return length(sp - (ro + rd * s));
}
void main() {
  vec3 P = vW;
  vec3 V = normalize(cameraPosition - P);
  float t = rdTime;
  vec3 q = vec3(P.x * 1.3, t * 0.25, P.z * 1.3);
  float e = 0.06;
  float n0 = rdNoise(q);
  vec2 g = vec2(rdNoise(q + vec3(e, 0.0, 0.0)) - n0, rdNoise(q + vec3(0.0, 0.0, e)) - n0) / e * 0.018;
  for (int i = 0; i < 6; i++) {
    vec4 D = rdDrip[i];
    vec2 dv = P.xz - D.xy;
    float d = length(dv);
    float age = mod(t + D.w, D.z);
    float r = age * 0.8;
    float ring = exp(-(d - r) * (d - r) * 28.0) * exp(-age * 1.3);
    g += dv / max(d, 1e-3) * sin((d - r) * 26.0) * ring * 0.4;
  }
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float cosT = max(dot(N, V), 0.0);
  float F = 0.03 + 0.97 * pow(1.0 - cosT, 5.0);
  vec3 R = reflect(-V, N);
  vec3 refl = vec3(0.0);
  for (int i = 0; i < RD_MAX_LIGHTS; i++) {
    if (i >= rdLN) break;
    vec3 L = rdL[i].xyz;
    L.y = 2.0 * P.y - L.y;
    vec3 C = rdLC[i].rgb;
    refl += rdHalo(P, R, 60.0, L, rdL[i].w * 1.6, C) * 0.05;
    vec3 l = L - P;
    float dl = length(l);
    refl += C * pow(max(dot(R, l / dl), 0.0), 220.0) * 3.0 * rdWin(dl, abs(rdL[i].w) * 2.2);
  }
  {
    vec3 L = rdLamp.xyz;
    L.y = 2.0 * P.y - L.y;
    vec3 l = L - P;
    float dl = length(l);
    refl += rdLampC * pow(max(dot(R, l / dl), 0.0), 160.0) * 2.0 * rdWin(dl, rdLamp.w * 2.0);
    refl += rdHalo(P, R, 30.0, L, rdLamp.w, rdLampC) * 0.04;
  }
  for (int i = 0; i < RD_MAX_BEAMS; i++) {
    if (i >= rdBN) break;
    vec3 a = rdBA[i].xyz, b = rdBB[i].xyz;
    a.y = 2.0 * P.y - a.y;
    b.y = 2.0 * P.y - b.y;
    float d = rdRaySeg(P, R, a, b);
    refl += rdBC[i].rgb * (exp(-d * d * 60.0) * 1.2 + 0.08 / (1.0 + d * d * 12.0));
  }
  float depthA = clamp(0.2 + vDepth * 1.1, 0.2, 0.93);
  vec3 deep = vec3(0.002, 0.012, 0.014) + rdAmb * 0.5;
  float Fw = max(F, 0.12);
  vec3 col = deep * depthA * (1.0 - Fw) + refl * Fw;
  float a = clamp(depthA * (1.0 - Fw) + Fw, 0.0, 1.0);
  float dist = length(cameraPosition - P);
  col *= exp(-dist * rdFogD);
  // 池边一圈淡出：网格在两级池之间是锯齿断开的，不淡出会像一片片碎瓷
  float rim = smoothstep(0.3, 0.95, vEdge);
  gl_FragColor = vec4(col * rim, a * rim);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function buildWater(lights: LightUniforms, o: {maxLights: number; maxBeams: number}) {
  const step = 0.25
  const pos: number[] = []
  const depth: number[] = []
  const edge: number[] = []
  const idx: number[] = []
  const boxes: [number, number, number, number][] = [
    [2, 23, 3, 26],
    [-19, 2, 9, 31],
  ]
  for (const [x0, x1, z0, z1] of boxes) {
    const nx = Math.ceil((x1 - x0) / step) + 1,
      nz = Math.ceil((z1 - z0) / step) + 1
    const base = pos.length / 3
    const lvl: (number | null)[] = []
    const wet: boolean[] = []
    for (let k = 0; k < nz; k++)
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * step,
          z = z0 + k * step
        const w = waterLevelAt(x, z)
        const f = floorY(x, z)
        lvl.push(w)
        wet.push(w !== null && w > f + 0.004)
        pos.push(x, w ?? -50, z)
        depth.push(w === null ? 0 : Math.max(0, w - f))
      }
    const at = (i: number, k: number): number => i + nx * k
    // 每个点周围 8 格里同一级、有水的占几成：1 是池心，越靠池边越小
    for (let k = 0; k < nz; k++)
      for (let i = 0; i < nx; i++) {
        const l = lvl[at(i, k)]
        let same = 0
        if (l !== null)
          for (let dk = -1; dk <= 1; dk++)
            for (let di = -1; di <= 1; di++) {
              if (!di && !dk) continue
              const ii = i + di,
                kk = k + dk
              if (ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue
              const o = lvl[at(ii, kk)]
              if (o !== null && Math.abs(o - l) <= 0.01 && wet[at(ii, kk)]) same++
            }
        edge.push(same / 8)
      }
    const tri = (a: number, b: number, c: number): void => {
      const la = lvl[a],
        lb = lvl[b],
        lc = lvl[c]
      if (la === null || lb === null || lc === null) return
      if (Math.abs(la - lb) > 0.01 || Math.abs(la - lc) > 0.01) return
      if (!wet[a] && !wet[b] && !wet[c]) return
      idx.push(base + a, base + c, base + b)
    }
    for (let k = 0; k < nz - 1; k++)
      for (let i = 0; i < nx - 1; i++) {
        tri(at(i, k), at(i + 1, k), at(i + 1, k + 1))
        tri(at(i, k), at(i + 1, k + 1), at(i, k + 1))
      }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1))
  g.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 1))
  g.setIndex(idx)
  g.computeBoundingSphere()
  const m = new THREE.ShaderMaterial({
    defines: {RD_MAX_LIGHTS: o.maxLights, RD_MAX_BEAMS: o.maxBeams},
    uniforms: {...lights, rdDrip: {value: DRIPS.map(([x, z, p, ph]) => new THREE.Vector4(x, z, p, ph))}},
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  })
  m.onBeforeCompile = () => {}
  const mesh = new THREE.Mesh(g, m)
  mesh.renderOrder = 1

  // 水滴：每滴一颗亮点，位置每帧按 dripState 算
  const dg = new THREE.BufferGeometry()
  const dp = new Float32Array(DRIPS.length * 3)
  dg.setAttribute('position', new THREE.BufferAttribute(dp, 3))
  const dm = new THREE.PointsMaterial({
    color: new THREE.Color(1.6, 1.5, 1.35),
    size: 0.05,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  dm.onBeforeCompile = () => {}
  const drops = new THREE.Points(dg, dm)
  drops.frustumCulled = false

  const group = new THREE.Group()
  group.add(mesh, drops)
  return {
    group,
    material: m,
    update(t: number): void {
      for (let i = 0; i < DRIPS.length; i++) {
        const s = dripState(i, t)
        dp[i * 3] = DRIPS[i][0]
        dp[i * 3 + 1] = s.y
        dp[i * 3 + 2] = DRIPS[i][1]
      }
      ;(dg.attributes.position as THREE.BufferAttribute).needsUpdate = true
    },
    dispose(): void {
      g.dispose()
      m.dispose()
      dg.dispose()
      dm.dispose()
    },
  }
}
