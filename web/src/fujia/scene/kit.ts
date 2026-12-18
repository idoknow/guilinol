/** 模型零件：盒、坡顶、塔檐、喀斯特峰、带洞山体剖面。全部顶点色 + 可选「窗光」属性，最后合并成少数几个网格。 */
import * as THREE from 'three'
import {mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type {Shared} from './board'
import {gableGeo} from './popup'
import {fbm, noise, rng} from './util'

/** glow：0 不亮；1 夜里窗格亮；2 夜里整面泛光（塔、洞口、灯笼） */
export class Parts {
  private list: THREE.BufferGeometry[] = []
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private e = new THREE.Euler()
  private s = new THREE.Vector3()
  private p = new THREE.Vector3()

  add(
    g0: THREE.BufferGeometry,
    color: THREE.ColorRepresentation,
    glow = 0,
    x = 0,
    y = 0,
    z = 0,
    ry = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    rx = 0,
    rz = 0,
  ): void {
    const g = g0.index ? g0.toNonIndexed() : g0
    if (g !== g0) g0.dispose()
    this.e.set(rx, ry, rz)
    this.m.compose(this.p.set(x, y, z), this.q.setFromEuler(this.e), this.s.set(sx, sy, sz))
    g.applyMatrix4(this.m)
    const n = g.attributes.position.count
    if (!g.attributes.color) {
      const c = new THREE.Color(color),
        a = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) {
        a[i * 3] = c.r
        a[i * 3 + 1] = c.g
        a[i * 3 + 2] = c.b
      }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3))
    }
    if (!g.attributes.glow) g.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(n).fill(glow), 1))
    if (g.attributes.uv) g.deleteAttribute('uv')
    g.computeVertexNormals()
    this.list.push(g)
  }

  /** 盒子，底面在 y */
  box(
    w: number,
    h: number,
    d: number,
    color: THREE.ColorRepresentation,
    x: number,
    y: number,
    z: number,
    ry = 0,
    glow = 0,
  ): void {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(0, h / 2, 0)
    this.add(g, color, glow, x, y, z, ry)
  }

  /** 双坡顶，屋脊沿本地 x；底面在 y，带出檐 */
  gable(
    w: number,
    d: number,
    h: number,
    color: THREE.ColorRepresentation,
    x: number,
    y: number,
    z: number,
    ry = 0,
    eave = 0.22,
  ): void {
    // 三角形朝外、底板朝下：材质只画正面，底板朝上会和楼顶面贴在同一高度抢深度
    this.add(gableGeo(w, d, h, eave), color, 0, x, y, z, ry)
  }

  /** 翘檐：上小下大的薄台，sides 4 = 歇山感，8 = 塔 */
  eave(
    r: number,
    h: number,
    color: THREE.ColorRepresentation,
    x: number,
    y: number,
    z: number,
    sides = 8,
    ry = 0,
    glow = 0,
  ): void {
    const g = new THREE.CylinderGeometry(r * 0.55, r, h, sides, 1)
    g.translate(0, h / 2, 0)
    this.add(g, color, glow, x, y, z, ry + Math.PI / sides)
  }

  cyl(
    rt: number,
    rb: number,
    h: number,
    color: THREE.ColorRepresentation,
    x: number,
    y: number,
    z: number,
    sides = 8,
    glow = 0,
    ry = 0,
  ): void {
    const g = new THREE.CylinderGeometry(rt, rb, h, sides, 1)
    g.translate(0, h / 2, 0)
    this.add(g, color, glow, x, y, z, ry)
  }

  ball(
    r: number,
    color: THREE.ColorRepresentation,
    x: number,
    y: number,
    z: number,
    glow = 0,
    sy = 1,
    detail = 0,
  ): void {
    this.add(new THREE.IcosahedronGeometry(r, detail), color, glow, x, y, z, 0, 1, sy, 1)
  }

  get count(): number {
    return this.list.length
  }

  build(): THREE.BufferGeometry | null {
    if (!this.list.length) return null
    let n = 0
    for (const g of this.list) n += g.attributes.position.count
    const pos = new Float32Array(n * 3),
      nor = new Float32Array(n * 3),
      col = new Float32Array(n * 3),
      glow = new Float32Array(n)
    let o = 0
    for (const g of this.list) {
      const c = g.attributes.position.count
      pos.set(g.attributes.position.array as Float32Array, o * 3)
      nor.set(g.attributes.normal.array as Float32Array, o * 3)
      col.set(g.attributes.color.array as Float32Array, o * 3)
      glow.set(g.attributes.glow.array as Float32Array, o)
      o += c
      g.dispose()
    }
    this.list = []
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    g.setAttribute('glow', new THREE.BufferAttribute(glow, 1))
    g.computeBoundingSphere()
    return g
  }
}

/** 顶点色材质 + 夜里窗格 / 泛光；lit 是额外常亮（地标亮灯） */
export function glowMaterial(
  shared: Shared,
  extra?: {lit: {value: number}; dead?: {value: number}},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: 0.88, metalness: 0})
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNight = shared.night
    sh.uniforms.uRain = shared.rain
    sh.uniforms.uLit = extra?.lit ?? {value: 0}
    sh.uniforms.uDead = extra?.dead ?? {value: 0}
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;\nvarying vec3 vWp;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvGlow = glow;\nvWp = (modelMatrix * vec4(transformed, 1.)).xyz;',
      )
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uNight, uRain, uLit, uDead;\nvarying float vGlow;\nvarying vec3 vWp;\nfloat gh(vec3 p){return fract(sin(dot(floor(p), vec3(12.9898, 78.233, 37.719))) * 43758.5453);}',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .4, uRain * .7);\ndiffuseColor.rgb *= 1. - uRain * .2;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float on = max(uNight, uLit) * (1. - uDead);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.3, .59, .11))) * .9, uDead);
        if (vGlow > .5 && vGlow < 1.5) {
          // 一层（0.72）一排窗、横向 0.7 一扇：小沙盘上窗太密像写字楼
          vec3 q = vWp * vec3(1.42, 1.39, 1.42);
          float u = q.x + q.z;
          // 窗只开在立面上：平顶、楼板顶、墙头这些朝天的面不画，不然屋顶上一片斜条纹跟着镜头闪
          vec3 nW = normalize(cross(dFdx(vWp), dFdy(vWp)));
          float upright = 1. - smoothstep(.3, .5, abs(nW.y));
          // 窗格按像素宽度柔边；远到一格不足两三个像素时退成平均亮度，不然镜头一动满城窗户爬闪。
          // 宽度给个下限：smoothstep 两端相等时结果未定义，有的显卡会出噪点
          float fu = max(fwidth(u), 1e-4), fv = max(fwidth(q.y), 1e-4);
          float wx = smoothstep(.3 - fu, .3 + fu, fract(u)) * (1. - smoothstep(.72 - fu, .72 + fu, fract(u)));
          float wy = smoothstep(.35 - fv, .35 + fv, fract(q.y)) * (1. - smoothstep(.78 - fv, .78 + fv, fract(q.y)));
          float lit = step(.3, gh(vec3(floor(u), floor(q.y), 0.)));
          float far = smoothstep(.3, .8, max(fu, fv));
          float win = mix(wx * wy * lit, .126, far);
          totalEmissiveRadiance += vec3(1., .62, .28) * win * upright * on * 2.2;
          // 白天也看得见窗：玻璃比墙暗一截、偏冷，远了退成淡淡一层；夜里交给上面的窗光
          float pane = mix(wx * wy, .3, far) * upright * (1. - on);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.36, .42, .5), pane * .75);
        } else if (vGlow > 1.5) {
          totalEmissiveRadiance += diffuseColor.rgb * on * (vGlow - 1.) * 1.3;
        }`,
      )
  }
  return mat
}

// ───────────── 喀斯特峰 ─────────────

const LIME = new THREE.Color('#bdb7a6'),
  LIME2 = new THREE.Color('#a7a192')
const GREEN = [
  new THREE.Color('#4d6b39'),
  new THREE.Color('#5d7d42'),
  new THREE.Color('#3f5c33'),
  new THREE.Color('#6a8848'),
]
const tmp = new THREE.Color()

/** 给山体刷顶点色：大部分绿植，陡处和噪声处露灰白石壁 */
export function paintRock(g: THREE.BufferGeometry, seed: number, cliff = 0.5): void {
  const p = g.attributes.position,
    n = g.attributes.normal
  const a = new Float32Array(p.count * 3)
  let minY = Infinity,
    maxY = -Infinity
  for (let i = 0; i < p.count; i++) {
    minY = Math.min(minY, p.getY(i))
    maxY = Math.max(maxY, p.getY(i))
  }
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    const t = (y - minY) / (maxY - minY || 1)
    const steep = n ? 1 - Math.abs(n.getY(i)) : 0.5
    const v = fbm(x * 0.9 + seed, y * 0.7 + z * 0.9, 3)
    const g0 = GREEN[Math.abs(Math.floor((v + 1) * 2 + seed)) % 4]
    tmp.copy(g0)
    if (v + steep * cliff > 0.55 || (t > 0.15 && t < 0.85 && v > 0.3)) tmp.copy(v > 0.45 ? LIME : LIME2)
    if (t < 0.08) tmp.multiplyScalar(0.75)
    const j = 1 + noise(x * 2 + seed, z * 2) * 0.06
    a[i * 3] = tmp.r * j
    a[i * 3 + 1] = tmp.g * j
    a[i * 3 + 2] = tmp.b * j
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3))
}

/** 按位置确定的抖动：同一位置抖同样的量，非索引几何也不开裂 */
export function jitter(g: THREE.BufferGeometry, amp: number, seed: number, keepBase = true): void {
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    if (keepBase && y < 0.01) continue
    const k = Math.round(x * 100) * 0.173 + Math.round(y * 100) * 0.311 + Math.round(z * 100) * 0.097 + seed
    p.setXYZ(i, x + Math.sin(k * 12.9) * amp, y + Math.sin(k * 7.3) * amp * 0.6, z + Math.sin(k * 5.1) * amp)
  }
  g.computeVertexNormals()
}

/** 峰体：旋转剖面，type 0 塔峰、1 圆丘、2 斜峰、3 尖峰；单位高约 1 */
export function peakGeometry(type: number, seed: number): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = []
  const N = 14
  for (let i = 0; i <= N; i++) {
    const y = i / N
    let r: number
    if (type === 0) r = 0.42 * (1 - y ** 3.2) ** 0.55 * (1 - 0.18 * y) + 0.02
    else if (type === 1) r = 0.62 * (1 - y ** 1.8) ** 0.6 + 0.02
    else if (type === 2) r = 0.46 * (1 - y ** 2.4) ** 0.5 * (1 - 0.3 * y) + 0.02
    else r = 0.38 * (1 - y) ** 0.8 * (1 + 0.3 * Math.sin(y * 3)) + 0.02
    if (i === 0) r *= 1.12
    pts.push(new THREE.Vector2(i === N ? 0 : r, y))
  }
  let g: THREE.BufferGeometry = new THREE.LatheGeometry(pts, 12)
  g.deleteAttribute('uv')
  g.deleteAttribute('normal')
  g = mergeVertices(g)
  // 竖向溶沟：喀斯特峰的侧壁是一道道竖纹
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    const th = Math.atan2(z, x)
    const k =
      1 +
      (0.08 * Math.sin(th * 5 + seed) + 0.05 * Math.sin(th * 11 + seed * 2.3)) *
        Math.sin(Math.min(1, y * 1.6) * Math.PI)
    p.setXYZ(i, x * k + (type === 2 ? y * y * 0.22 : 0), y, z * k)
  }
  jitter(g, 0.03, seed)
  paintRock(g, seed)
  return g.toNonIndexed()
}

/** 带洞 / 带缺口的山体剖面：shape 是竖着的轮廓（x 横、y 上），沿 z 挤出 depth */
export function silhouette(
  outline: [number, number][],
  holes: [number, number][][],
  depth: number,
  seed: number,
  cliff = 0.6,
): THREE.BufferGeometry {
  const s = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)))
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))))
  let g: THREE.BufferGeometry = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.3,
    bevelSize: 0.5,
    bevelSegments: 2,
    curveSegments: 6,
  })
  g.translate(0, 0, -depth / 2)
  g = g.index ? g.toNonIndexed() : g
  g.deleteAttribute('uv')
  jitter(g, 0.09, seed, false)
  paintRock(g, seed, cliff)
  return g
}

export const circle = (cx: number, cy: number, r: number, n = 14): [number, number][] =>
  Array.from({length: n}, (_, i) => {
    const a = (-i / n) * Math.PI * 2
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as [number, number]
  })

export {rng}
