/**
 * 光束：每段一条朝镜头的带子（亮芯 + 宽光晕，加法混合），光晕里有缓缓流动的尘粒。
 * 光路一变就从变的那块镜石往后「长」出去（reveal，米/秒），长到哪里才照亮哪里。
 * 折点、灯芯处各放一团光斑。
 */
import * as THREE from 'three'
import {COLORS} from '../cave/layout'
import type {BeamSeg} from '../play/light-path'
import {RD_NOISE_GLSL} from './glsl'
import type {LightUniforms} from './lights'

const MAX_SEG = 24
export const BEAM_GAIN = 3.2

const VERT = /* glsl */ `
uniform float rdWidth;
attribute vec3 aA;
attribute vec3 aB;
attribute vec3 aCol;
attribute vec2 aST;
attribute float aD0;
varying vec3 vCol;
varying float vSide;
varying float vDist;
varying float vLen;
void main() {
  vec3 ab = aB - aA;
  float len = max(length(ab), 1e-3);
  vec3 dir = ab / len;
  vec3 P = aA + ab * aST.y;
  vec3 toCam = normalize(cameraPosition - P);
  vec3 side = normalize(cross(dir, toCam));
  P += side * aST.x * rdWidth + dir * (aST.y * 2.0 - 1.0) * rdWidth * 0.35;
  vCol = aCol;
  vSide = aST.x;
  vDist = aD0 + aST.y * len;
  vLen = len;
  gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.0);
}
`

const FRAG = /* glsl */ `
${RD_NOISE_GLSL}
uniform float rdTime;
uniform float rdReveal;
uniform float rdCore;
varying vec3 vCol;
varying float vSide;
varying float vDist;
varying float vLen;
void main() {
  if (vDist > rdReveal) discard;
  float x = abs(vSide);
  float prof = rdCore > 0.5 ? smoothstep(1.0, 0.0, x) : exp(-x * x * 5.0) * (1.0 - x);
  float motes = rdCore > 0.5 ? 1.0 : 0.55 + 0.9 * pow(rdNoise(vec3(vDist * 2.6 - rdTime * 1.6, vSide * 3.0, rdTime * 0.3)), 3.0);
  float front = 1.0 + 3.0 * exp(-(rdReveal - vDist) * 1.5);
  vec3 c = vCol * prof * motes * front * (rdCore > 0.5 ? 2.4 : 0.42);
  gl_FragColor = vec4(c, 1.0);
}
`

function glowTexture(): THREE.Texture {
  const s = 64
  const data = new Uint8Array(s * s * 4)
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const d = Math.hypot(x - s / 2 + 0.5, y - s / 2 + 0.5) / (s / 2)
      const v = Math.max(0, 1 - d)
      const a = v ** 2.2 * 0.85 + v ** 10 * 0.15
      const i = (y * s + x) * 4
      data[i] = data[i + 1] = data[i + 2] = 255
      data[i + 3] = Math.round(a * 255)
    }
  const t = new THREE.DataTexture(data, s, s)
  t.needsUpdate = true
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearFilter
  return t
}

export function createBeams(lights: LightUniforms, maxBeams: number) {
  const n = MAX_SEG * 4
  const aA = new Float32Array(n * 3),
    aB = new Float32Array(n * 3),
    aCol = new Float32Array(n * 3),
    aST = new Float32Array(n * 2),
    aD0 = new Float32Array(n)
  const idx: number[] = []
  for (let s = 0; s < MAX_SEG; s++) {
    const b = s * 4
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2)
    const st = [-1, 0, 1, 0, -1, 1, 1, 1]
    for (let k = 0; k < 8; k++) aST[b * 2 + k] = st[k]
  }
  const g = new THREE.BufferGeometry()
  const attr = (name: string, arr: Float32Array, size: number) => {
    const a = new THREE.BufferAttribute(arr, size)
    a.setUsage(THREE.DynamicDrawUsage)
    g.setAttribute(name, a)
    return a
  }
  const at = {A: attr('aA', aA, 3), B: attr('aB', aB, 3), C: attr('aCol', aCol, 3), D: attr('aD0', aD0, 1)}
  g.setAttribute('aST', new THREE.BufferAttribute(aST, 2))
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
  g.setIndex(idx)
  g.setDrawRange(0, 0)
  const reveal = {value: 0}
  const mk = (width: number, core: number) => {
    const m = new THREE.ShaderMaterial({
      uniforms: {rdTime: lights.rdTime, rdReveal: reveal, rdWidth: {value: width}, rdCore: {value: core}},
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    m.onBeforeCompile = () => {}
    return m
  }
  const core = mk(0.028, 1),
    halo = mk(0.42, 0)
  const coreMesh = new THREE.Mesh(g, core),
    haloMesh = new THREE.Mesh(g, halo)
  coreMesh.frustumCulled = haloMesh.frustumCulled = false
  coreMesh.renderOrder = haloMesh.renderOrder = 5

  // 光斑
  const tex = glowTexture()
  const flares: THREE.Sprite[] = []
  const group = new THREE.Group()
  group.add(haloMesh, coreMesh)
  for (let i = 0; i < 16; i++) {
    const m = new THREE.SpriteMaterial({
      map: tex,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    })
    m.onBeforeCompile = () => {}
    const s = new THREE.Sprite(m)
    s.visible = false
    s.renderOrder = 6
    flares.push(s)
    group.add(s)
  }

  let segs: BeamSeg[] = []
  let dists: number[] = []
  let total = 0
  /** 换一条光路。from = 从第几米开始重新长（前面那段不变的照旧亮着） */
  function set(next: BeamSeg[], keep: number): void {
    segs = next.slice(0, MAX_SEG)
    dists = []
    let d = 0
    segs.forEach((s, i) => {
      dists.push(d)
      const c = COLORS[s.color]
      for (let k = 0; k < 4; k++) {
        const v = i * 4 + k
        aA.set(s.a, v * 3)
        aB.set(s.b, v * 3)
        aCol[v * 3] = c[0] * BEAM_GAIN
        aCol[v * 3 + 1] = c[1] * BEAM_GAIN
        aCol[v * 3 + 2] = c[2] * BEAM_GAIN
        aD0[v] = d
      }
      d += Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2])
    })
    total = d
    reveal.value = Math.min(reveal.value, keep)
    for (const a of Object.values(at)) a.needsUpdate = true
    g.setDrawRange(0, segs.length * 6)
  }

  /** 往前长；把已长出的部分写进灯光 uniforms（光束照亮洞壁） */
  function update(dt: number, speed = 38): void {
    reveal.value = Math.min(total + 1, reveal.value + dt * speed)
    let nb = 0
    let fi = 0
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]
      const d0 = dists[i]
      if (d0 >= reveal.value) break
      const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2])
      const k = Math.min(1, (reveal.value - d0) / Math.max(len, 1e-3))
      const c = COLORS[s.color]
      if (nb < maxBeams) {
        lights.rdBA.value[nb].set(s.a[0], s.a[1], s.a[2], 0)
        lights.rdBB.value[nb].set(
          s.a[0] + (s.b[0] - s.a[0]) * k,
          s.a[1] + (s.b[1] - s.a[1]) * k,
          s.a[2] + (s.b[2] - s.a[2]) * k,
          0,
        )
        lights.rdBC.value[nb].set(c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, 0)
        nb++
      }
      // 光斑：每段终点（折点 / 落点）
      if (k >= 1 && fi < flares.length) {
        const f = flares[fi++]
        f.visible = true
        f.position.set(s.b[0], s.b[1], s.b[2])
        const big = i === segs.length - 1 ? 0.8 : 0.5
        f.scale.setScalar(big)
        ;(f.material as THREE.SpriteMaterial).color.setRGB(c[0] * 1.5, c[1] * 1.5, c[2] * 1.5)
      }
    }
    lights.rdBN.value = nb
    for (; fi < flares.length; fi++) flares[fi].visible = false
  }

  return {
    group,
    set,
    update,
    get reveal() {
      return reveal.value
    },
    get total() {
      return total
    },
    dispose(): void {
      g.dispose()
      core.dispose()
      halo.dispose()
      tex.dispose()
      for (const f of flares) (f.material as THREE.SpriteMaterial).dispose()
    },
  }
}
