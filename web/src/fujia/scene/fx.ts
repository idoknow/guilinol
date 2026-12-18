/** 粒子：火星 / 尘 / 烟火（点）、雾团 / 炊烟（面片）、桂花瓣、萤火、雨丝、光柱、脚下光环。 */
import * as THREE from 'three'
import {S, WATER_Y, isWaterAt} from './layout'
import {mistPuff, petal, softDot} from './textures'
import {type Bin, clamp, rng} from './util'

// 预处理指令必须独占一行：前后都换行，拼在 discard; 后面也安全
const OUT = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n'

interface Spark {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  age: number
  size: number
  r: number
  g: number
  b: number
  drag: number
  grav: number
  /** 只活一帧的常驻粒子：直接用这个透明度，不走生灭淡入淡出 */
  hold?: number
}

/** 点粒子池：additive 时是火星，否则是尘土 / 花瓣 */
class PointPool {
  readonly points: THREE.Points
  private geo: THREE.BufferGeometry
  private pos: Float32Array
  private col: Float32Array
  private size: Float32Array
  private list: Spark[] = []
  constructor(
    private max: number,
    map: THREE.Texture,
    additive: boolean,
    bin: Bin,
  ) {
    this.geo = bin.add(new THREE.BufferGeometry())
    this.pos = new Float32Array(max * 3)
    this.col = new Float32Array(max * 4)
    this.size = new Float32Array(max)
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage))
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage))
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage))
    this.geo.setDrawRange(0, 0)
    const mat = bin.add(
      new THREE.ShaderMaterial({
        uniforms: {uMap: {value: map}, uPx: {value: 600}},
        vertexShader: `attribute vec4 aColor; attribute float aSize; uniform float uPx; varying vec4 vC;
        void main(){ vC = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv; gl_PointSize = aSize * uPx / -mv.z; }`,
        fragmentShader: `uniform sampler2D uMap; varying vec4 vC;
        void main(){ vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(vC.rgb, vC.a * t.a); if (gl_FragColor.a < .01) discard; ${OUT} }`,
        transparent: true,
        depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      }),
    )
    this.points = new THREE.Points(this.geo, mat)
    this.points.frustumCulled = false
    this.points.renderOrder = 5
  }
  set px(v: number) {
    ;(this.points.material as THREE.ShaderMaterial).uniforms.uPx.value = v
  }
  emit(s: Omit<Spark, 'age'>): void {
    if (this.list.length >= this.max) this.list.shift()
    this.list.push({...s, age: 0})
  }
  update(dt: number): void {
    let n = 0
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i]
      s.age += dt
      if (s.age >= s.life) {
        this.list.splice(i, 1)
        continue
      }
      const k = Math.exp(-s.drag * dt)
      s.vx *= k
      s.vy = s.vy * k - s.grav * dt
      s.vz *= k
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.z += s.vz * dt
    }
    for (const s of this.list) {
      const t = s.age / s.life
      const a = s.hold ?? Math.min(1, t * 8) * (1 - t) * (1 - t)
      this.pos[n * 3] = s.x
      this.pos[n * 3 + 1] = s.y
      this.pos[n * 3 + 2] = s.z
      this.col[n * 4] = s.r
      this.col[n * 4 + 1] = s.g
      this.col[n * 4 + 2] = s.b
      this.col[n * 4 + 3] = a
      this.size[n] = s.hold === undefined ? s.size * (1 - t * 0.4) : s.size
      n++
    }
    this.geo.setDrawRange(0, n)
    for (const k of ['position', 'aColor', 'aSize'])
      (this.geo.attributes[k] as THREE.BufferAttribute).needsUpdate = true
  }
}

/** 面片粒子（不受点大小上限限制）：雾团、炊烟 */
class Billboards {
  readonly mesh: THREE.Mesh
  private off: Float32Array
  private data: Float32Array
  constructor(
    readonly max: number,
    map: THREE.Texture,
    bin: Bin,
  ) {
    const base = new THREE.PlaneGeometry(1, 1)
    const geo = bin.add(new THREE.InstancedBufferGeometry())
    geo.index = base.index
    geo.setAttribute('position', base.attributes.position)
    geo.setAttribute('uv', base.attributes.uv)
    this.off = new Float32Array(max * 3)
    this.data = new Float32Array(max * 4)
    geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(this.off, 3).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('aData', new THREE.InstancedBufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage))
    geo.instanceCount = 0
    const mat = bin.add(
      new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {uMap: {value: null}, uColor: {value: new THREE.Color(1, 1, 1)}},
        ]),
        vertexShader: `attribute vec3 aOff; attribute vec4 aData; varying vec2 vUv; varying float vA;
        #include <fog_pars_vertex>
        void main(){
          vUv = uv; vA = aData.y;
          float c = cos(aData.z), s = sin(aData.z);
          vec2 p = mat2(c, -s, s, c) * position.xy * aData.x;
          vec4 mvPosition = viewMatrix * vec4(aOff, 1.);
          mvPosition.xy += p;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
        fragmentShader: `uniform sampler2D uMap; uniform vec3 uColor; varying vec2 vUv; varying float vA;
        #include <fog_pars_fragment>
        void main(){ vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(uColor, t.a * vA); if (gl_FragColor.a < .005) discard; ${OUT}
        #include <fog_fragment>
        }`,
        transparent: true,
        depthWrite: false,
        fog: true,
      }),
    )
    mat.uniforms.uMap.value = map
    this.mesh = new THREE.Mesh(geo, mat)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 6
    base.dispose()
  }
  get color(): THREE.Color {
    return (this.mesh.material as THREE.ShaderMaterial).uniforms.uColor.value
  }
  set(i: number, x: number, y: number, z: number, size: number, alpha: number, rot: number): void {
    this.off[i * 3] = x
    this.off[i * 3 + 1] = y
    this.off[i * 3 + 2] = z
    this.data[i * 4] = size
    this.data[i * 4 + 1] = alpha
    this.data[i * 4 + 2] = rot
  }
  commit(n: number): void {
    const g = this.mesh.geometry as THREE.InstancedBufferGeometry
    g.instanceCount = n
    ;(g.attributes.aOff as THREE.BufferAttribute).needsUpdate = true
    ;(g.attributes.aData as THREE.BufferAttribute).needsUpdate = true
  }
}

export interface Fx {
  group: THREE.Group
  /** 一团火星 / 尘：kind spark 发光，dust 不发光 */
  burst(
    at: THREE.Vector3,
    color: THREE.ColorRepresentation,
    n: number,
    opts?: {speed?: number; up?: number; life?: number; size?: number; grav?: number; dust?: boolean; spread?: number},
  ): void
  /** 一缕雾卷（warp 用） */
  swirl(at: THREE.Vector3): void
  /** 光柱：返回控制器 */
  pillar(at: THREE.Vector3, color: THREE.ColorRepresentation, height: number): {set(v: number): void; remove(): void}
  /** 烟花 */
  firework(at: THREE.Vector3, color: THREE.ColorRepresentation): void
  /** 地面冲击波：一圈光环从 at 贴地往外扩到 radius 再散（落地、买地、大额过路钱） */
  wave(at: THREE.Vector3, color: THREE.ColorRepresentation, radius: number, ms?: number): void
  /** 一片只活这一帧的桂花瓣（旺季飘花这种常驻的，每帧在 update 之前补一片） */
  petal(x: number, y: number, z: number, size: number, dt: number, alpha?: number): void
  /** 当前棋子脚下的光环 */
  ring: THREE.Mesh
  update(
    dt: number,
    env: {
      night: number
      rain: number
      mist: number
      focus: THREE.Vector3
      camera: THREE.Camera
      pxScale: number
      smoke: THREE.Vector3[]
      lamps: THREE.Vector3[]
    },
  ): void
}

export function createFx(bin: Bin, density: number): Fx {
  const group = new THREE.Group()
  group.name = 'fx'
  const r = rng(77)
  const dotTex = bin.add(softDot()),
    petalTex = bin.add(petal()),
    puffTex = bin.add(mistPuff())
  const sparks = new PointPool(Math.round(900 * density) + 100, dotTex, true, bin)
  const dust = new PointPool(Math.round(500 * density) + 60, dotTex, false, bin)
  const petals = new PointPool(220, petalTex, false, bin)
  group.add(sparks.points, dust.points, petals.points)

  // 雾 + 炊烟 + 雾卷：一个面片池
  const MIST = Math.round(46 * Math.max(0.5, density)),
    SMOKE = 40,
    SWIRL = 30
  const bill = new Billboards(MIST + SMOKE + SWIRL, puffTex, bin)
  group.add(bill.mesh)
  const mist = Array.from({length: MIST}, () => {
    let x = 0,
      z = 0
    for (let k = 0; k < 30; k++) {
      x = (r() * 2 - 1) * 42 * S
      z = (r() * 2 - 1) * 74 * S
      if (isWaterAt(x, z) || r() < 0.3) break
    }
    return {x, z, y: 0.4 + r() * 2.2, s: 14 + r() * 16, rot: r() * 6, v: 0.3 + r() * 0.5, ph: r() * 6}
  })
  const smokes: {i: number; x: number; y: number; z: number; age: number; life: number; s: number}[] = []
  const swirls: {x: number; y: number; z: number; age: number; life: number; a: number; rad: number}[] = []
  let smokeClock = 0

  // 桂花瓣：常驻飘落
  const petalState = Array.from({length: Math.round(90 * density)}, () => ({
    x: (r() * 2 - 1) * 50 * S,
    y: 2 + r() * 18,
    z: (r() * 2 - 1) * 80 * S,
    ph: r() * 6,
  }))
  // 萤火
  const flies = Array.from({length: Math.round(70 * density)}, () => ({x: 0, y: 0, z: 0, ph: r() * 6, home: r()}))
  let fliesPlaced = false

  // 雨丝
  const RAIN = Math.round(1400 * Math.max(0.4, density))
  const rainPos = new Float32Array(RAIN * 6)
  const rainGeo = bin.add(new THREE.BufferGeometry())
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3).setUsage(THREE.DynamicDrawUsage))
  const rainMat = bin.add(
    new THREE.LineBasicMaterial({color: 0xbfd3e6, transparent: true, opacity: 0, depthWrite: false}),
  )
  const rain = new THREE.LineSegments(rainGeo, rainMat)
  rain.frustumCulled = false
  rain.renderOrder = 7
  const drops = Array.from({length: RAIN}, () => ({x: (r() * 2 - 1) * 60, y: r() * 40, z: (r() * 2 - 1) * 60}))
  group.add(rain)

  // 脚下光环
  const ringGeo = bin.add(new THREE.RingGeometry(1.5, 1.9, 40))
  ringGeo.rotateX(-Math.PI / 2)
  const ringMat = bin.add(
    new THREE.MeshBasicMaterial({
      color: 0xffd38a,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )
  const ring = new THREE.Mesh(ringGeo, ringMat)
  ring.renderOrder = 4
  group.add(ring)

  // 光柱
  const pillarGeo = bin.add(new THREE.CylinderGeometry(1, 1, 1, 24, 1, true))
  pillarGeo.translate(0, 0.5, 0)
  const pillars = new Set<THREE.Mesh>()

  // 冲击波：6 个圈轮着用，同一时刻最多 6 道
  const waveGeo = bin.add(new THREE.RingGeometry(0.9, 1, 56).rotateX(-Math.PI / 2))
  const waves = Array.from({length: 6}, () => {
    const mat = bin.add(
      new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    )
    const m = new THREE.Mesh(waveGeo, mat)
    m.visible = false
    m.renderOrder = 9
    group.add(m)
    return {m, mat, age: 0, life: 0, rad: 1}
  })
  let waveNext = 0

  let clock = 0
  const fx: Fx = {
    group,
    ring,
    burst(at, color, n, o = {}) {
      const c = new THREE.Color(color)
      const pool = o.dust ? dust : sparks
      const N = Math.max(1, Math.round(n * (o.dust ? 1 : density)))
      for (let i = 0; i < N; i++) {
        const a = r() * Math.PI * 2,
          sp = (o.speed ?? 4) * (0.4 + r() * 0.8)
        const spread = o.spread ?? 1
        pool.emit({
          x: at.x + (r() - 0.5) * spread * 0.4,
          y: at.y,
          z: at.z + (r() - 0.5) * spread * 0.4,
          vx: Math.cos(a) * sp,
          vy: (o.up ?? 3) * (0.5 + r()),
          vz: Math.sin(a) * sp,
          life: (o.life ?? 0.9) * (0.6 + r() * 0.6),
          size: (o.size ?? 0.35) * (0.6 + r() * 0.8),
          r: c.r,
          g: c.g,
          b: c.b,
          drag: o.dust ? 3.5 : 1.6,
          grav: o.grav ?? 6,
        })
      }
    },
    swirl(at) {
      for (let i = 0; i < 12; i++)
        swirls.push({
          x: at.x,
          y: at.y,
          z: at.z,
          age: -i * 0.03,
          life: 1.1,
          a: (i / 12) * Math.PI * 2,
          rad: 1 + r() * 1.5,
        })
      while (swirls.length > SWIRL) swirls.shift()
    },
    wave(at, color, radius, ms = 650) {
      const w = waves[waveNext++ % waves.length]
      w.m.position.copy(at).y += 0.08
      w.mat.color.set(color)
      w.age = 0
      w.life = ms / 1000
      w.rad = radius
      w.m.visible = true
    },
    pillar(at, color, height) {
      const mat = bin.add(
        new THREE.ShaderMaterial({
          uniforms: {uColor: {value: new THREE.Color(color)}, uA: {value: 0}},
          vertexShader:
            'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
          fragmentShader: `uniform vec3 uColor; uniform float uA; varying vec2 vUv;
          void main(){ float edge = sin(vUv.x * 3.14159 * 2.) * .5 + .5; float a = pow(max(1. - vUv.y, 0.), 1.6) * uA * (.55 + .45 * edge); gl_FragColor = vec4(uColor * 2.2, a); ${OUT} }`,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      )
      const m = new THREE.Mesh(pillarGeo, mat)
      m.position.copy(at)
      m.scale.set(0.9, height, 0.9)
      m.renderOrder = 8
      group.add(m)
      pillars.add(m)
      return {
        set(v) {
          mat.uniforms.uA.value = v
          m.visible = v > 0.002
        },
        remove() {
          group.remove(m)
          pillars.delete(m)
          mat.dispose()
        },
      }
    },
    firework(at, color) {
      const c = new THREE.Color(color)
      const N = Math.round(70 * Math.max(0.5, density))
      for (let i = 0; i < N; i++) {
        const u = r() * 2 - 1,
          a = r() * Math.PI * 2,
          s = Math.sqrt(1 - u * u),
          sp = 7 + r() * 3
        sparks.emit({
          x: at.x,
          y: at.y,
          z: at.z,
          vx: Math.cos(a) * s * sp,
          vy: u * sp + 2,
          vz: Math.sin(a) * s * sp,
          life: 1.4 + r() * 0.6,
          size: 0.7,
          r: c.r,
          g: c.g,
          b: c.b,
          drag: 1.2,
          grav: 4,
        })
      }
    },
    petal(x, y, z, size, dt, alpha = 1) {
      const life = 0.0001 + dt * 1.01
      petals.emit({x, y, z, vx: 0, vy: 0, vz: 0, life, size, r: 1, g: 0.8, b: 0.34, drag: 0, grav: 0, hold: alpha})
    },
    update(dt, env) {
      clock += dt
      for (const w of waves) {
        if (!w.m.visible) continue
        w.age += dt
        const k = Math.min(1, w.age / w.life)
        // 先冲出去再慢下来，越往外越淡
        w.m.scale.setScalar(Math.max(0.01, w.rad * (1 - (1 - k) ** 3)))
        w.mat.opacity = (1 - k) ** 1.4 * 1.3
        if (k >= 1) w.m.visible = false
      }
      sparks.px = dust.px = petals.px = env.pxScale
      sparks.update(dt)
      dust.update(dt)

      // 桂花瓣：缓缓打旋飘
      for (const p of petalState) {
        p.y -= dt * 0.9
        p.x += Math.sin(clock * 0.7 + p.ph) * dt * 1.2 + dt * 0.6
        p.z += Math.cos(clock * 0.5 + p.ph) * dt * 0.8
        if (p.y < WATER_Y + 0.3) {
          p.y = 14 + r() * 8
          p.x = env.focus.x + (r() * 2 - 1) * 40
          p.z = env.focus.z + (r() * 2 - 1) * 40
        }
        petals.emit({
          x: p.x,
          y: p.y,
          z: p.z,
          vx: 0,
          vy: 0,
          vz: 0,
          life: 0.0001 + dt * 1.01,
          size: 0.55,
          r: 1,
          g: 0.82,
          b: 0.36,
          drag: 0,
          grav: 0,
        })
      }
      // 萤火：夜里绕着灯点和水边飞
      if (env.night > 0.4 && env.lamps.length) {
        if (!fliesPlaced) {
          for (const f of flies) {
            const l = env.lamps[Math.floor(f.home * env.lamps.length)]
            f.x = l.x + (r() - 0.5) * 8
            f.y = l.y + r() * 2
            f.z = l.z + (r() - 0.5) * 8
          }
          fliesPlaced = true
        }
        const a = (env.night - 0.4) / 0.6
        for (const f of flies) {
          f.x += Math.sin(clock * 0.8 + f.ph * 3) * dt * 0.8
          f.z += Math.cos(clock * 0.6 + f.ph * 2) * dt * 0.8
          f.y += Math.sin(clock * 1.3 + f.ph) * dt * 0.4
          const blink = Math.max(0, Math.sin(clock * 2.2 + f.ph * 5)) * a
          sparks.emit({
            x: f.x,
            y: f.y,
            z: f.z,
            vx: 0,
            vy: 0,
            vz: 0,
            life: 0.0001 + dt * 1.01,
            size: 0.45 * blink + 0.01,
            r: 0.85,
            g: 1,
            b: 0.45,
            drag: 0,
            grav: 0,
          })
        }
      }
      petals.update(dt)

      // 雾团 + 晨雾 + 天气雾
      let n = 0
      bill.color.setRGB(1, 1, 1).multiplyScalar(1 - env.night * 0.6)
      const mistA = clamp(env.mist)
      // 入盘后镜头贴地：雾团缩小，离镜头近的淡掉，不然整屏发白
      const cp = env.camera.position
      const low = clamp(cp.y / 40, 0.35, 1)
      for (const m of mist) {
        const drift = Math.sin(clock * 0.05 * m.v + m.ph) * 4
        const x = m.x + drift
        const near = clamp((Math.hypot(x - cp.x, m.z - cp.z) - 8 * low) / (30 * low))
        bill.set(
          n++,
          x,
          m.y * low + Math.sin(clock * 0.2 + m.ph) * 0.3,
          m.z,
          m.s * low,
          mistA * (0.3 + 0.25 * low) * near * near,
          m.rot + clock * 0.01 * m.v,
        )
      }
      // 炊烟
      smokeClock += dt
      if (smokeClock > 0.35 && env.smoke.length) {
        smokeClock = 0
        const s = env.smoke[Math.floor(r() * env.smoke.length)]
        smokes.push({i: 0, x: s.x, y: s.y, z: s.z, age: 0, life: 4 + r() * 2, s: 0.8 + r() * 0.5})
        while (smokes.length > SMOKE) smokes.shift()
      }
      for (let i = smokes.length - 1; i >= 0; i--) {
        const s = smokes[i]
        s.age += dt
        if (s.age > s.life) {
          smokes.splice(i, 1)
          continue
        }
        const t = s.age / s.life
        bill.set(
          n++,
          s.x + t * 2.5,
          s.y + t * 5,
          s.z - t,
          s.s * (1 + t * 3),
          (1 - t) * Math.min(1, t * 6) * 0.5 * (1 - env.rain * 0.6),
          t * 2,
        )
      }
      for (let i = swirls.length - 1; i >= 0; i--) {
        const s = swirls[i]
        s.age += dt
        if (s.age > s.life) {
          swirls.splice(i, 1)
          continue
        }
        if (s.age < 0) continue
        const t = s.age / s.life,
          a = s.a + t * 5
        bill.set(
          n++,
          s.x + Math.cos(a) * s.rad * (1 + t),
          s.y + t * 2.2,
          s.z + Math.sin(a) * s.rad * (1 + t),
          3 + t * 5,
          (1 - t) * Math.min(1, t * 5) * 0.9,
          a,
        )
      }
      bill.commit(n)

      // 雨
      rainMat.opacity = env.rain * 0.45
      rain.visible = env.rain > 0.02
      if (rain.visible) {
        for (let i = 0; i < RAIN; i++) {
          const d = drops[i]
          d.y -= dt * 38
          if (d.y < -1) {
            d.y = 30 + r() * 10
            d.x = (r() * 2 - 1) * 60
            d.z = (r() * 2 - 1) * 60
          }
          const x = env.focus.x + d.x,
            z = env.focus.z + d.z
          const o = i * 6
          rainPos[o] = x
          rainPos[o + 1] = d.y
          rainPos[o + 2] = z
          rainPos[o + 3] = x - 0.25
          rainPos[o + 4] = d.y + 1.3
          rainPos[o + 5] = z - 0.1
        }
        ;(rainGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true
      }

      // 光环呼吸
      ringMat.opacity = 0.35 + Math.sin(clock * 3) * 0.15
      ring.scale.setScalar(1 + Math.sin(clock * 3) * 0.05)
    },
  }
  return fx
}
