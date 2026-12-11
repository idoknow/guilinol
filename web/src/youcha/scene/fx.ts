/**
 * 店内特效：朝镜头的实例化面片（光晕、热气、火星、溅茶、撒料），锅边火舌。
 * 每类一个 draw call；粒子在 CPU 上推，写回实例属性。
 */
import * as THREE from 'three'

const BILLBOARD_VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iColor;
attribute vec2 iSize; // x: 尺寸（米）, y: 旋转
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vUv = uv;
  vColor = iColor;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  float c = cos(iSize.y), s = sin(iSize.y);
  vec2 p = mat2(c, s, -s, c) * position.xy * iSize.x;
  mv.xy += p;
  gl_Position = projectionMatrix * mv;
}`

const BILLBOARD_FRAG = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  float a = texture2D(map, vUv).a * vColor.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor.rgb * a, a);
  #include <colorspace_fragment>
}`

export interface Billboards {
  mesh: THREE.Mesh
  max: number
  pos: Float32Array
  color: Float32Array
  size: Float32Array
  /** 改完属性后标脏 */
  commit(count: number): void
  dispose(): void
}

/** additive = 光晕火星；否则预乘 alpha 普通混合（热气） */
export function billboards(max: number, map: THREE.Texture, additive: boolean): Billboards {
  const geo = new THREE.InstancedBufferGeometry()
  const quad = new THREE.PlaneGeometry(1, 1)
  geo.index = quad.index
  geo.setAttribute('position', quad.getAttribute('position'))
  geo.setAttribute('uv', quad.getAttribute('uv'))
  const pos = new Float32Array(max * 3)
  const color = new Float32Array(max * 4)
  const size = new Float32Array(max * 2)
  const aPos = new THREE.InstancedBufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const aColor = new THREE.InstancedBufferAttribute(color, 4).setUsage(THREE.DynamicDrawUsage)
  const aSize = new THREE.InstancedBufferAttribute(size, 2).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('iPos', aPos)
  geo.setAttribute('iColor', aColor)
  geo.setAttribute('iSize', aSize)
  geo.instanceCount = 0
  const mat = new THREE.ShaderMaterial({
    uniforms: {map: {value: map}},
    vertexShader: BILLBOARD_VERT,
    fragmentShader: BILLBOARD_FRAG,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.frustumCulled = false
  mesh.renderOrder = additive ? 4 : 3
  return {
    mesh,
    max,
    pos,
    color,
    size,
    commit(count) {
      geo.instanceCount = Math.min(max, count)
      aPos.needsUpdate = true
      aColor.needsUpdate = true
      aSize.needsUpdate = true
    },
    dispose() {
      quad.dispose()
      geo.dispose()
      mat.dispose()
    },
  }
}

interface Particle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  age: number
  life: number
  size: number
  grow: number
  rot: number
  spin: number
  r: number
  g: number
  b: number
  a: number
  drag: number
  lift: number
}

/** 一池粒子：生、推、写回 */
export class Particles {
  readonly bb: Billboards
  private list: Particle[] = []
  private readonly fadeIn: number
  constructor(max: number, map: THREE.Texture, additive: boolean, fadeIn = 0.15) {
    this.bb = billboards(max, map, additive)
    this.fadeIn = fadeIn
  }
  get mesh() {
    return this.bb.mesh
  }
  spawn(p: Partial<Particle> & {x: number; y: number; z: number; life: number}): void {
    if (this.list.length >= this.bb.max) this.list.shift()
    this.list.push({
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      size: 0.1,
      grow: 0,
      rot: 0,
      spin: 0,
      r: 1,
      g: 1,
      b: 1,
      a: 1,
      drag: 0,
      lift: 0,
      ...p,
    })
  }
  step(dt: number): void {
    const out: Particle[] = []
    for (const p of this.list) {
      p.age += dt
      if (p.age >= p.life) continue
      const k = Math.exp(-p.drag * dt)
      p.vx *= k
      p.vz *= k
      p.vy = p.vy * k + p.lift * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.z += p.vz * dt
      p.size += p.grow * dt
      p.rot += p.spin * dt
      out.push(p)
    }
    this.list = out
    const {pos, color, size} = this.bb
    let n = 0
    for (const p of out) {
      const t = p.age / p.life
      const fade = Math.min(1, t / this.fadeIn) * (1 - t) * (1 - t)
      pos[n * 3] = p.x
      pos[n * 3 + 1] = p.y
      pos[n * 3 + 2] = p.z
      color[n * 4] = p.r
      color[n * 4 + 1] = p.g
      color[n * 4 + 2] = p.b
      color[n * 4 + 3] = p.a * fade
      size[n * 2] = Math.max(0.001, p.size)
      size[n * 2 + 1] = p.rot
      n++
    }
    this.bb.commit(n)
  }
  clear(): void {
    this.list = []
    this.bb.commit(0)
  }
  dispose(): void {
    this.bb.dispose()
  }
}

/** 一组固定的光晕：位置、颜色、尺寸，强度可逐个改 */
export class Glows {
  readonly bb: Billboards
  private readonly base: number[][] = []
  constructor(map: THREE.Texture, items: {pos: THREE.Vector3Like; color: number; size: number}[]) {
    this.bb = billboards(items.length, map, true)
    const c = new THREE.Color()
    items.forEach((it, i) => {
      this.bb.pos.set([it.pos.x, it.pos.y, it.pos.z], i * 3)
      c.setHex(it.color, THREE.SRGBColorSpace)
      this.base.push([c.r, c.g, c.b])
      this.bb.size.set([it.size, 0], i * 2)
      this.set(i, 1)
    })
    this.bb.commit(items.length)
  }
  get mesh() {
    return this.bb.mesh
  }
  set(i: number, k: number, size?: number): void {
    const [r, g, b] = this.base[i]
    this.bb.color.set([r * k, g * k, b * k, 1], i * 4)
    if (size !== undefined) this.bb.size[i * 2] = size
  }
  move(i: number, p: THREE.Vector3Like): void {
    this.bb.pos.set([p.x, p.y, p.z], i * 3)
  }
  commit(): void {
    this.bb.commit(this.base.length)
  }
  dispose(): void {
    this.bb.dispose()
  }
}

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}`

/** 锅边火舌：开口圆筒，噪声往上卷，heat 0–1.3 控高矮亮暗 */
export function flameShell(
  radius: number,
  height: number,
): {mesh: THREE.Mesh; uniforms: {time: {value: number}; heat: {value: number}}; dispose(): void} {
  const geo = new THREE.CylinderGeometry(radius * 1.04, radius * 1.12, height, 48, 1, true)
  geo.translate(0, height / 2, 0)
  const uniforms = {time: {value: 0}, heat: {value: 0.4}}
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float time; uniform float heat;
      varying vec2 vUv;
      ${NOISE}
      void main() {
        vec2 p = vec2(vUv.x * 22.0, vUv.y * 2.2 - time * 2.6);
        float n = fbm(p) * 0.75 + fbm(p * 2.3 + 7.0) * 0.35;
        float h = vUv.y / max(0.12, heat * 0.85);
        float f = smoothstep(0.0, 0.35, n - h * 0.9);
        vec3 col = mix(vec3(1.0, 0.32, 0.05), vec3(1.0, 0.82, 0.42), f);
        col = mix(col, vec3(0.55, 0.08, 0.02), smoothstep(0.4, 1.0, h));
        float a = f * smoothstep(1.2, 0.2, h) * clamp(heat * 1.3, 0.0, 1.4);
        if (a < 0.01) discard;
        gl_FragColor = vec4(col * a * 1.6, a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.renderOrder = 2
  return {
    mesh,
    uniforms,
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}

/** 一束水流 / 茶流：从 a 到 b 的细锥，纹理往下滚 */
export function stream(color: number): {
  mesh: THREE.Mesh
  set(a: THREE.Vector3, b: THREE.Vector3, width: number, alpha: number): void
  tick(t: number): void
  dispose(): void
} {
  const geo = new THREE.CylinderGeometry(1, 0.7, 1, 10, 6, true)
  geo.translate(0, -0.5, 0)
  const uniforms = {
    time: {value: 0},
    color: {value: new THREE.Color().setHex(color, THREE.SRGBColorSpace)},
    alpha: {value: 1},
  }
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float time; uniform vec3 color; uniform float alpha;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      ${NOISE}
      void main() {
        float n = noise(vec2(vUv.x * 9.0, vUv.y * 14.0 + time * 9.0));
        float rim = pow(1.0 - abs(dot(vN, vV)), 2.0);
        vec3 c = color * (0.75 + 0.5 * n) + vec3(1.0, 0.95, 0.85) * rim * 0.45;
        float a = alpha * (0.72 + 0.28 * n);
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.visible = false
  mesh.renderOrder = 3
  const up = new THREE.Vector3(0, 1, 0)
  const d = new THREE.Vector3()
  return {
    mesh,
    set(a, b, width, alpha) {
      d.subVectors(a, b)
      const len = d.length()
      if (len < 1e-3 || width <= 0 || alpha <= 0.01) {
        mesh.visible = false
        return
      }
      mesh.visible = true
      mesh.position.copy(a)
      mesh.quaternion.setFromUnitVectors(up, d.normalize())
      mesh.scale.set(width, len, width)
      uniforms.alpha.value = alpha
    },
    tick(t) {
      uniforms.time.value = t
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}

/** 软边小圆点（热气、溅茶、撒料）：白色、边缘虚 */
export function puffTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d') as CanvasRenderingContext2D
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,255,0.9)')
  grad.addColorStop(0.45, 'rgba(255,255,255,0.45)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  return t
}

/** 实心小颗粒（花生、米花、葱花落进碗里那一下） */
export function dotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.fillStyle = '#fff'
  g.beginPath()
  g.arc(16, 16, 13, 0, Math.PI * 2)
  g.fill()
  return new THREE.CanvasTexture(c)
}
