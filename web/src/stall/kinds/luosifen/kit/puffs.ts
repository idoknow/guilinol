import * as THREE from 'three'

/**
 * 摊位的烟、汽、味、火星：一张实例化面片（一次 draw call），CPU 推进固定池子，面片在顶点着色器里朝向镜头。
 *
 * 形状：
 *  - soft：软圆团（蒸汽、炭烟），带噪声破边；
 *  - wisp：气味团，软团里叠几道波纹（螺蛳粉的「味」，一眼能认出不是烟）；
 *  - spark：沿速度拉长的亮点（炭火星、油爆），加法混合时用。
 * 随机数用自带的线性同余序列，不碰全局随机（录制回放不受影响，也不用打视觉随机标记）。
 */
export type PuffShape = 'soft' | 'wisp' | 'spark'

export interface PuffSpawn {
  pos: THREE.Vector3Like
  vel: THREE.Vector3Like
  life: number
  size0: number
  size1: number
  color: THREE.Color
  alpha: number
  /** 速度每秒衰减比例（0..1）。 */
  drag?: number
  /** 向上浮力 m/s²。 */
  buoy?: number
  /** 随风程度 0..1。 */
  windy?: number
  /** 自转 rad/s。 */
  spin?: number
  /** 沿速度拉长（spark 用），1 = 不拉。 */
  stretch?: number
  /** 寿命末尾的颜色（烟：出炉时被炭火映红，往上变灰）。不填 = 一直是 color。 */
  color1?: THREE.Color
}

interface Slot {
  alive: boolean
  t: number
  life: number
  p: THREE.Vector3
  v: THREE.Vector3
  size0: number
  size1: number
  color: THREE.Color
  alpha: number
  drag: number
  buoy: number
  windy: number
  spin: number
  rot: number
  seed: number
  stretch: number
  color1: THREE.Color
  ramp: boolean
}

const SHAPE_CODE: Record<PuffShape, number> = {soft: 0, wisp: 1, spark: 2}

export class Puffs {
  readonly mesh: THREE.Mesh
  private slots: Slot[] = []
  private next = 0
  private rngState: number
  private readonly aPos: THREE.InstancedBufferAttribute
  private readonly aCol: THREE.InstancedBufferAttribute
  private readonly aMisc: THREE.InstancedBufferAttribute
  private readonly uTime = {value: 0}
  private readonly tmp = new THREE.Vector3()
  private readonly tmpC = new THREE.Color()

  constructor(max: number, shape: PuffShape, opts: {additive?: boolean; seed?: number; name?: string} = {}) {
    this.rngState = (opts.seed ?? 1) >>> 0
    const base = new THREE.PlaneGeometry(1, 1)
    const geo = new THREE.InstancedBufferGeometry()
    geo.index = base.index
    geo.setAttribute('position', base.getAttribute('position'))
    geo.setAttribute('uv', base.getAttribute('uv'))
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage)
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage)
    this.aMisc = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aPos', this.aPos)
    geo.setAttribute('aCol', this.aCol)
    geo.setAttribute('aMisc', this.aMisc)
    geo.instanceCount = 0
    for (let i = 0; i < max; i++) {
      this.slots.push({
        alive: false,
        t: 0,
        life: 1,
        p: new THREE.Vector3(),
        v: new THREE.Vector3(),
        size0: 0,
        size1: 0,
        color: new THREE.Color(),
        alpha: 0,
        drag: 0,
        buoy: 0,
        windy: 0,
        spin: 0,
        rot: 0,
        seed: 0,
        stretch: 1,
        color1: new THREE.Color(),
        ramp: false,
      })
    }
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {uTime: this.uTime},
      defines: {SHAPE: SHAPE_CODE[shape]},
      vertexShader: `
        attribute vec4 aPos; attribute vec4 aCol; attribute vec4 aMisc;
        varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vLife;
        void main(){
          vUv = uv; vCol = aCol; vSeed = aMisc.y; vLife = aMisc.z;
          vec4 mv = modelViewMatrix * vec4(aPos.xyz, 1.0);
          vec2 c = position.xy;
          #if SHAPE == 2
            c.y *= aMisc.w;
          #endif
          float s = sin(aMisc.x), k = cos(aMisc.x);
          c = vec2(c.x * k - c.y * s, c.x * s + c.y * k);
          mv.xy += c * aPos.w;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vLife;
        float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
          return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.), f.x), f.y); }
        void main(){
          vec2 p = vUv * 2. - 1.;
          float r = length(p);
          float a;
          #if SHAPE == 2
            a = smoothstep(1.0, 0.0, r) ; a *= a;
          #else
            float edge = n2(p * 2.3 + vSeed * 17.0 + uTime * 0.35) * 0.45 + n2(p * 5.1 - vSeed * 9.0) * 0.2;
            a = smoothstep(1.0, 0.15, r + edge * 0.55 - 0.18);
            #if SHAPE == 1
              float w = 0.0;
              for (int i = 0; i < 3; i++) {
                float fi = float(i);
                float y = (fi - 1.0) * 0.38 + sin(p.x * 3.4 + vSeed * 6.0 + uTime * 2.6 + fi * 1.7) * 0.16;
                w += smoothstep(0.075, 0.0, abs(p.y - y)) * smoothstep(0.95, 0.4, abs(p.x));
              }
              a = a * 0.38 + w * a * 0.9;
            #endif
          #endif
          a *= vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb, a);
        }`,
    })
    this.mesh = new THREE.Mesh(geo, mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 6
    this.mesh.name = opts.name ?? 'stall-puffs'
  }

  /** 0..1 伪随机。 */
  rnd(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0
    return this.rngState / 4294967296
  }

  /** -1..1 伪随机。 */
  sym(): number {
    return this.rnd() * 2 - 1
  }

  spawn(s: PuffSpawn): void {
    const slot = this.slots[this.next]
    this.next = (this.next + 1) % this.slots.length
    slot.alive = true
    slot.t = 0
    slot.life = Math.max(0.05, s.life)
    slot.p.set(s.pos.x, s.pos.y, s.pos.z)
    slot.v.set(s.vel.x, s.vel.y, s.vel.z)
    slot.size0 = s.size0
    slot.size1 = s.size1
    slot.color.copy(s.color)
    slot.alpha = s.alpha
    slot.drag = s.drag ?? 0.6
    slot.buoy = s.buoy ?? 0
    slot.windy = s.windy ?? 0.5
    slot.spin = s.spin ?? 0
    slot.rot = this.rnd() * Math.PI * 2
    slot.seed = this.rnd()
    slot.stretch = s.stretch ?? 1
    slot.ramp = !!s.color1
    if (s.color1) slot.color1.copy(s.color1)
  }

  /** wind：本地坐标里风吹去的方向 × 风速（m/s）。 */
  update(dt: number, wind: THREE.Vector3, time: number): void {
    this.uTime.value = time
    let n = 0
    const pos = this.aPos.array as Float32Array
    const col = this.aCol.array as Float32Array
    const misc = this.aMisc.array as Float32Array
    for (const s of this.slots) {
      if (!s.alive) continue
      s.t += dt
      if (s.t >= s.life) {
        s.alive = false
        continue
      }
      const damp = Math.max(0, 1 - s.drag * dt)
      s.v.multiplyScalar(damp)
      s.v.y += s.buoy * dt
      this.tmp.copy(wind).multiplyScalar(s.windy * dt * 0.9)
      s.v.add(this.tmp)
      s.p.addScaledVector(s.v, dt)
      s.rot += s.spin * dt
      const k = s.t / s.life
      const fade = Math.min(1, k / 0.12) * (1 - smooth(0.55, 1, k))
      const size = s.size0 + (s.size1 - s.size0) * Math.sqrt(k)
      pos[n * 4] = s.p.x
      pos[n * 4 + 1] = s.p.y
      pos[n * 4 + 2] = s.p.z
      pos[n * 4 + 3] = size
      const c = s.ramp ? this.tmpC.copy(s.color).lerp(s.color1, smooth(0, 0.7, k)) : s.color
      col[n * 4] = c.r
      col[n * 4 + 1] = c.g
      col[n * 4 + 2] = c.b
      col[n * 4 + 3] = s.alpha * fade
      misc[n * 4] = s.stretch > 1 ? Math.atan2(-s.v.x, s.v.y) : s.rot
      misc[n * 4 + 1] = s.seed
      misc[n * 4 + 2] = k
      misc[n * 4 + 3] = s.stretch
      n++
    }
    const geo = this.mesh.geometry as THREE.InstancedBufferGeometry
    geo.instanceCount = n
    if (n) {
      for (const a of [this.aPos, this.aCol, this.aMisc]) {
        a.clearUpdateRanges()
        a.addUpdateRange(0, n * 4)
        a.needsUpdate = true
      }
    }
  }

  get alive(): number {
    return (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount
  }

  clear(): void {
    for (const s of this.slots) s.alive = false
    ;(this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = 0
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
    this.mesh.removeFromParent()
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
