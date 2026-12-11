/**
 * 进门桂花 · 地面花毯（L1 · THREE）：三棵古树下一层落花，1 个 draw call。
 *
 * - 几何：每棵树一块贴地网格（顶点按 floorAt 逐点贴，坡面不悬空不穿地），往下风处偏一点。
 * - 着色：世界坐标撒格子，每格按「厚度 × 离树远近 × 大块噪声」决定有没有一朵四瓣小桂花；底下再铺一层淡金底色，
 *   厚了像一层毯。远处格子小于约 1 px 时换成平均色，不闪。
 * - 厚度 uFill 由 spec.carpetStep 推进（人在门区慢慢积、摇一次厚一截、起风添一点）。
 * - 夜里：落花微亮，冠下一圈暖光（冠面金桂自发光照下来的意思），不挂额外灯。
 */
import * as THREE from 'three'
import { floorAt } from '../../../../collision.ts'
import type { MldTier } from '../../../core/types.ts'
import { GUST } from './spec.ts'
import type { OsmTreeSpot } from './tree.ts'

/** 花毯半径（米，缩放 1）与下风偏移。 */
export const OSM_CARPET = { r: 4.8, off: 0.9, lift: 0.045 } as const

export interface OsmCarpet {
  readonly mesh: THREE.Mesh
  readonly fill: Float32Array
  step(night: number, visible: boolean): void
  dispose(): void
}

const VERT = /* glsl */ `
attribute float aTree;
varying vec3 vW;
varying float vTree;
#include <fog_pars_vertex>
void main() {
  vW = position;
  vTree = aTree;
  vec3 transformed = position;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const FRAG = /* glsl */ `
uniform vec4 uTrees[3];
uniform vec3 uFill;
uniform float uOsmNight;
uniform vec2 uOff;
varying vec3 vW;
varying float vTree;
#include <fog_pars_fragment>

float h2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float n2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec3 gold(float k) {
  vec3 c;
  if (k < 0.12) c = vec3(0.9, 0.45, 0.16);
  else if (k < 0.2) c = vec3(0.96, 0.9, 0.7);
  else if (k < 0.34) c = vec3(0.74, 0.5, 0.2);
  else c = mix(vec3(0.95, 0.65, 0.18), vec3(1.0, 0.82, 0.34), (k - 0.34) / 0.66);
  return pow(c, vec3(2.2));
}

// 一层格子：格宽 cell 米，花半径 0.016–0.03 米；只查最近的 2×2 格（花不超过半格）
void layer(vec2 w, float cell, float dens, float salt, inout float cov, inout vec3 col) {
  vec2 g = w / cell;
  vec2 gi = floor(g);
  vec2 o = step(0.5, fract(g)) - 1.0;
  for (int j = 0; j < 2; j++) {
    for (int i = 0; i < 2; i++) {
      vec2 c = gi + o + vec2(float(i), float(j));
      if (h2(c + salt) > dens) continue;
      vec2 ctr = c + vec2(h2(c + salt + 31.7), h2(c + salt + 57.1));
      vec2 q = (g - ctr) * cell;
      float k = h2(c + salt + 11.9);
      float rot = k * 6.2831853;
      q = vec2(q.x * cos(rot) - q.y * sin(rot), q.x * sin(rot) + q.y * cos(rot));
      float rad = mix(0.03, 0.052, fract(k * 7.3));
      float r = length(q) / rad;
      float th = atan(q.y, q.x);
      float d = r / (0.55 + 0.45 * abs(cos(2.0 * th)));
      float cv = 1.0 - smoothstep(0.72, 1.0, d);
      if (cv > cov) {
        cov = cv;
        col = gold(k) * mix(0.82, 1.06, 1.0 - d * 0.5);
      }
    }
  }
}

void main() {
  int i = int(vTree + 0.5);
  vec4 T = uTrees[i];
  float fill = i == 0 ? uFill.x : (i == 1 ? uFill.y : uFill.z);
  float R = ${OSM_CARPET.r.toFixed(2)} * T.w;
  vec2 rel = vW.xz - T.xz - uOff * T.w;
  float rn = length(rel) / R;
  float edge = rn + (n2(vW.xz * 0.9) - 0.5) * 0.38 + (n2(vW.xz * 3.1) - 0.5) * 0.1;
  float dens = fill * (1.0 - smoothstep(0.3, 1.0, edge));
  dens *= 0.7 + 0.6 * n2(vW.xz * 0.45 + 7.0);
  dens = clamp(dens, 0.0, 1.0);
  if (dens < 0.01) discard;
  float cov = 0.0;
  vec3 col = gold(0.6);
  layer(vW.xz, CELL, dens, 0.0, cov, col);
  #ifdef TWO_LAYERS
  layer(vW.xz + 0.031, CELL * 0.83, dens * 0.8, 91.0, cov, col);
  #endif
  // 远处格子太小：换平均色
  float px = length(fwidth(vW.xz)) / CELL;
  float lod = smoothstep(0.3, 0.75, px);
  cov = mix(cov, 0.0, lod);
  // 底色：厚处铺一层淡金（毯感）
  float base = dens * mix(0.34, 0.62, lod);
  vec3 baseCol = gold(0.55) * 0.9;
  float a = max(cov, base);
  vec3 c = cov >= base ? col : baseCol;
  // 冠下略暗（树荫），夜里落花微亮
  float under = 1.0 - smoothstep(0.0, 0.85, length(vW.xz - T.xz) / R);
  vec3 lit = c * mix(vec3(0.95, 0.91, 0.82), vec3(0.2, 0.22, 0.3), uOsmNight) * (1.0 - under * 0.28 * (1.0 - uOsmNight));
  lit += c * uOsmNight * 0.5;
  // 冠下暖光圈（加色，夜里）
  vec3 warm = pow(vec3(1.0, 0.72, 0.36), vec3(2.2)) * under * under * uOsmNight * 0.3;
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a + warm, a);
}
`

export interface OsmCarpetOptions {
  readonly tier: MldTier
  readonly trees: readonly OsmTreeSpot[]
  /** 初始厚度。 */
  readonly fill: number
}

export function createOsmCarpet(o: OsmCarpetOptions): OsmCarpet {
  const lo = o.tier === 'mobile'
  const N = lo ? 12 : 16
  const off = new THREE.Vector2(Math.cos(GUST.dir), Math.sin(GUST.dir)).multiplyScalar(OSM_CARPET.off)
  const pos: number[] = []
  const tree: number[] = []
  const idx: number[] = []
  o.trees.forEach((t, ti) => {
    const R = OSM_CARPET.r * t.s * 1.08
    const cx = t.x + off.x * t.s
    const cz = t.z + off.y * t.s
    const base = pos.length / 3
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const x = cx + (i / N - 0.5) * 2 * R
        const z = cz + (j / N - 0.5) * 2 * R
        pos.push(x, floorAt(x, z) + OSM_CARPET.lift, z)
        tree.push(ti)
      }
    }
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        // 四角都在圆外的格子不要
        const cxs = [i, i + 1].map(v => (v / N - 0.5) * 2)
        const czs = [j, j + 1].map(v => (v / N - 0.5) * 2)
        let inside = false
        for (const a of cxs) for (const b of czs) if (Math.hypot(a, b) < 1.02) inside = true
        if (!inside) continue
        const v = base + j * (N + 1) + i
        idx.push(v, v + N + 1, v + 1, v + 1, v + N + 1, v + N + 2)
      }
    }
  })
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('aTree', new THREE.Float32BufferAttribute(tree, 1))
  geo.setIndex(idx)
  geo.computeBoundingSphere()

  const fill = new Float32Array(3).fill(o.fill)
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTrees: { value: [0, 1, 2].map(i => (o.trees[i] ? new THREE.Vector4(o.trees[i]!.x, o.trees[i]!.y, o.trees[i]!.z, o.trees[i]!.s) : new THREE.Vector4(0, -1e4, 0, 1))) },
      uFill: { value: new THREE.Vector3(o.fill, o.fill, o.fill) },
      uOsmNight: { value: 0 },
      uOff: { value: off },
    },
  ])
  const mat = new THREE.ShaderMaterial({
    name: `mld-eggs-osm-carpet:${o.tier}`,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    defines: lo ? { CELL: '0.13' } : { CELL: '0.11', TWO_LAYERS: '' },
    fog: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-eggs-osm-carpet'
  mesh.renderOrder = 2
  mesh.receiveShadow = false
  const U = mat.uniforms as unknown as { uFill: { value: THREE.Vector3 }; uOsmNight: { value: number } }
  return {
    mesh,
    fill,
    step(night, visible) {
      mesh.visible = visible
      U.uOsmNight.value = night
      U.uFill.value.set(fill[0]!, fill[1]!, fill[2]!)
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
