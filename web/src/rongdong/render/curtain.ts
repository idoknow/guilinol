/**
 * 彩幔：从洞顶垂下的薄石幔，起褶、带一道道色带。光束穿过它就染成它的颜色（逻辑在 light-path.ts）。
 * 画法：正面照灯、背面透光（钙华薄片透光），光束穿过的那一片自己发光。
 */
import * as THREE from 'three'
import {ceilingY, floorY} from '../cave/field'
import {vnoise2} from '../cave/noise'
import {COLORS, FILTERS, type FilterDef} from '../cave/layout'
import {RD_HEAD_GLSL} from './glsl'
import type {LightUniforms} from './lights'

const VERT = /* glsl */ `
attribute float aH;
attribute float aF;
varying vec3 vW;
varying vec3 vN;
varying vec2 vUv;
varying float vH;
varying float vF;
void main() {
  vH = aH;
  vF = aF;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const FRAG = /* glsl */ `
${RD_HEAD_GLSL}
uniform vec3 rdTintC;
uniform float rdGlow;
varying vec3 vW;
varying vec3 vN;
varying vec2 vUv;
varying float vH;
varying float vF;
void main() {
  vec3 P = vW;
  vec3 V = normalize(cameraPosition - P);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  // 横向色带：一条深一条浅，像腊肉片（石幔常见的样子）
  float band = sin(vUv.y * 46.0 + rdNoise(vec3(vUv * vec2(3.0, 9.0), 1.0)) * 3.0) * 0.5 + 0.5;
  float band2 = smoothstep(0.55, 0.9, rdNoise(vec3(vUv.x * 2.0, vUv.y * 18.0, 3.0)));
  // vH：离幔底的高度（米）。上面是和洞顶一样的奶白流痕，底下 3.5 m 才出色
  float colorK = (1.0 - smoothstep(1.2, 4.2, vH)) * (0.55 + band * 0.45);
  float streak = rdNoise(vec3(P.x * 2.0, P.y * 0.25, P.z * 2.0));
  vec3 cream = vec3(0.8, 0.74, 0.62) * (0.8 + streak * 0.35);
  vec3 alb = mix(cream, mix(cream, rdTintC, 0.6) * (0.75 + band2 * 0.3), colorK);
  vec3 front = rdLit(P, N, V, alb, 0.45, 40.0, 1.0);
  // 背面透光：把法线翻过来再照一遍，染成幔的颜色（薄处透得多）
  vec3 back = rdLit(P, -N, V, vec3(1.0), 0.0, 8.0, 1.0) * mix(cream * 0.5, rdTintC, 0.35 + colorK * 0.65) * (0.45 + band * 0.4);
  // 光束穿过的地方：整片亮起来
  float glow = 0.0;
  for (int i = 0; i < RD_MAX_BEAMS; i++) {
    if (i >= rdBN) break;
    vec3 q = rdSegClosest(P, rdBA[i].xyz, rdBB[i].xyz);
    float d = length(q - P);
    glow += dot(rdBC[i].rgb, vec3(0.33)) * exp(-d * d * 1.6);
  }
  float edge = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
  vec3 col = front + back * 0.9 + rdTintC * (glow * 2.2 * (0.5 + band * 0.7) + rdGlow * 0.025 * colorK);
  col = rdAtmos(col, P);
  float fadeTop = vF * vF * (3.0 - 2.0 * vF);
  gl_FragColor = vec4(col * fadeTop, mix(0.97, 0.8, colorK) * (0.6 + 0.4 * edge) * fadeTop);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function curtainGeo(f: FilterDef): THREE.BufferGeometry {
  const cols = 96,
    rows = 30
  const [ax, az] = f.a,
    [bx, bz] = f.b
  const len = Math.hypot(bx - ax, bz - az)
  const tx = (bx - ax) / len,
    tz = (bz - az) / len
  const nx = -tz,
    nz = tx
  const pos: number[] = []
  const uv: number[] = []
  const hs: number[] = []
  const fades: number[] = []
  const FOLDS = 6
  // 两头各多伸出 0.6 m，再收窄成尖边
  for (let i = 0; i <= cols; i++) {
    const u = i / cols
    const s = -0.6 + u * (len + 1.2)
    // 平面上弯成一道弧
    const bow = Math.sin(Math.PI * u) * 0.45
    const bx0 = ax + tx * s + nx * bow,
      bz0 = az + tz * s + nz * bow
    const fy = floorY(bx0, bz0)
    const c = ceilingY(bx0, bz0)
    const roof = c === null ? fy + 9 : c + 0.4
    const top = Math.min(roof, fy + 11)
    const cut = roof > top + 0.2
    const taper = Math.sin(Math.PI * u)
    // 褶距、褶深都不均匀，免得像布帘
    const seed = f.a[0] * 1.7 + f.a[1]
    const crest = Math.cos(u * Math.PI * 2 * FOLDS + vnoise2(u * 2.2 + seed, 0.4) * 2.6)
    const amp = 0.55 + 0.9 * vnoise2(u * 3.1 + seed, 2.3)
    // 褶峰往下垂一个尖，褶谷往上收
    const bottom = fy + 0.55 + (1 - taper) ** 1.5 * 2.8 - Math.max(crest, 0) ** 3 * 0.35 + (1 - crest) * 0.12
    for (let j = 0; j <= rows; j++) {
      const v = j / rows
      const y = top + (bottom - top) * v
      const depth = (0.1 + 0.26 * v) * amp
      const fold =
        crest * depth + Math.sin(u * Math.PI * 2 * FOLDS * 2.6 + 1.3) * 0.035 + vnoise2(u * 9 + v * 2, v * 4) * 0.08
      pos.push(bx0 + nx * fold, y, bz0 + nz * fold)
      uv.push(u, v * ((top - bottom) / 6))
      hs.push(y - bottom)
      fades.push(cut ? Math.min(1, (top - y) / 3) : 1)
    }
  }
  const idx: number[] = []
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const a = i * (rows + 1) + j,
        b = (i + 1) * (rows + 1) + j
      idx.push(a, b, a + 1, b, b + 1, a + 1)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('aH', new THREE.Float32BufferAttribute(hs, 1))
  g.setAttribute('aF', new THREE.Float32BufferAttribute(fades, 1))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

export function buildCurtains(lights: LightUniforms, o: {maxLights: number; maxBeams: number}) {
  const group = new THREE.Group()
  const geos: THREE.BufferGeometry[] = []
  const mats: THREE.ShaderMaterial[] = []
  for (const f of FILTERS) {
    const g = curtainGeo(f)
    const c = COLORS[f.color]
    const m = new THREE.ShaderMaterial({
      defines: {RD_MAX_LIGHTS: o.maxLights, RD_MAX_BEAMS: o.maxBeams},
      uniforms: {...lights, rdTintC: {value: new THREE.Color(c[0], c[1], c[2])}, rdGlow: {value: 1}},
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      transparent: true,
    })
    m.onBeforeCompile = () => {}
    const mesh = new THREE.Mesh(g, m)
    mesh.renderOrder = 2
    group.add(mesh)
    geos.push(g)
    mats.push(m)
  }
  return {
    group,
    materials: mats,
    dispose(): void {
      for (const g of geos) g.dispose()
      for (const m of mats) m.dispose()
    },
  }
}
