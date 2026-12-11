/**
 * D式漂移电影级特效引擎（europe.kart/vfx）：合并 ≤ 3 DC，空闲时 0 DC。
 * - DC 1：统一 GPU 粒子（THREE.Points + 软粒子 GLSL）：漂移白烟/绯粉烟、钛合金火花（3 阶色 + 重力弹跳）、
 *   氮气光尘与尾流吸气风星、冲线礼炮金红白光屑（桌面 260 / 移动 110 粒，SoA 全复用，零运行时 GC）；
 * - DC 2：单张动态 BufferGeometry（透明双面顶点色 + aAlpha）：双后轮炭黑胎痕 RingBuffer（48/24 段 × 2 轮）、
 *   双排气管双层锥形氮气尾焰（非 Boost 塌缩零面积）、冲线 3D 翻滚礼炮彩带（56/24 片红金白）；
 * - DC 3：半透明香槟金菲涅尔幽灵影子车（仅幽灵挑战赛激活，平时 visible = false = 0 DC）。
 * Node 单测可导入（不触 WebGL / DOM）；不自建动画循环，帧由调用方主循环给；dispose 释放全部自有资源。
 */
import * as THREE from 'three'
import { Bucket, Kit, glowScale } from '../../../kit.ts'

const TAU = Math.PI * 2
const rnd = (): number => Math.random() // rng:visual
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export interface TrailStyle {
  sparkA: number
  sparkB: number
  smoke: number
  flameCore: number
  flameOuter: number
}

export interface BoostPose {
  wx: number
  wz: number
  yaw: number
  roll: number
  active: boolean
}

export interface GhostPose {
  x: number
  z: number
  yaw: number
  roll: number
}

export interface KartVfxStats {
  particles: number
  skidSegs: number
  confetti: number
  activeDc: number
}

export interface KartVfx {
  readonly group: THREE.Group
  setTrailStyle(style: TrailStyle): void
  emitDrift(wx: number, wz: number, yaw: number, speed: number, tier: 1 | 2 | 3, dt: number): void
  emitLaunchBurst(wx: number, wz: number, yaw: number): void
  emitSlipstream(wx: number, wz: number, yaw: number, speed: number, dt: number): void
  triggerFinishConfetti(gantryWx: number, gantryWz: number): void
  setGhostPose(pose: GhostPose | null, origin: readonly [number, number]): void
  update(dt: number, t: number, boostPose: BoostPose | null): void
  reset(): void
  dispose(): void
  stats(): KartVfxStats
}

// ── 粒子池（SoA，round-robin 覆写最旧，零每帧分配） ─────────────────────────

class Pool {
  readonly n: number
  alive = 0
  private cur = 0
  readonly px: Float32Array
  readonly py: Float32Array
  readonly pz: Float32Array
  readonly vx: Float32Array
  readonly vy: Float32Array
  readonly vz: Float32Array
  readonly life: Float32Array
  readonly ttl: Float32Array
  readonly kind: Float32Array
  readonly size: Float32Array
  readonly cr: Float32Array
  readonly cg: Float32Array
  readonly cb: Float32Array
  readonly gy: Float32Array

  constructor(n: number) {
    this.n = n
    this.px = new Float32Array(n)
    this.py = new Float32Array(n)
    this.pz = new Float32Array(n)
    this.vx = new Float32Array(n)
    this.vy = new Float32Array(n)
    this.vz = new Float32Array(n)
    this.life = new Float32Array(n)
    this.ttl = new Float32Array(n)
    this.kind = new Float32Array(n)
    this.size = new Float32Array(n)
    this.cr = new Float32Array(n)
    this.cg = new Float32Array(n)
    this.cb = new Float32Array(n)
    this.gy = new Float32Array(n)
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, ttl: number, kind: number, size: number, c: THREE.Color, gy: number): void {
    const i = this.cur
    this.cur = (i + 1) % this.n
    if (this.life[i] <= 0) this.alive++
    this.px[i] = x
    this.py[i] = y
    this.pz[i] = z
    this.vx[i] = vx
    this.vy[i] = vy
    this.vz[i] = vz
    this.life[i] = ttl
    this.ttl[i] = ttl
    this.kind[i] = kind
    this.size[i] = size
    this.cr[i] = c.r
    this.cg[i] = c.g
    this.cb[i] = c.b
    this.gy[i] = gy
  }

  /** 推进并写入点缓冲；死槽位归零（加色黑 = 不可见）。 */
  step(dt: number, t: number, pos: Float32Array, col: Float32Array, size: Float32Array, kinds: Float32Array): void {
    let alive = 0
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue
      const L = this.life[i] - dt
      if (L <= 0) {
        this.life[i] = 0
        size[i] = 0
        col[i * 3] = 0
        col[i * 3 + 1] = 0
        col[i * 3 + 2] = 0
        continue
      }
      this.life[i] = L
      alive++
      const kd = this.kind[i]
      let vx = this.vx[i]
      let vy = this.vy[i]
      let vz = this.vz[i]
      if (kd < 0.5) {
        // 漂移软烟：强阻力 + 微浮力，膨胀云团
        const f = Math.max(0, 1 - 2.4 * dt)
        vx *= f
        vz *= f
        vy = vy * f + 0.4 * dt
      } else if (kd < 1.5) {
        // 火花：重力抛物线 + 撞地弹跳
        vy -= 9.8 * dt
        const f = Math.max(0, 1 - 0.4 * dt)
        vx *= f
        vz *= f
      } else if (kd < 2.5) {
        const f = Math.max(0, 1 - 1.6 * dt)
        vx *= f
        vz *= f
        vy = vy * f - 0.4 * dt
      } else {
        vy -= 3.2 * dt
        const f = Math.max(0, 1 - 0.6 * dt)
        vx *= f
        vz *= f
      }
      let x = this.px[i] + vx * dt
      let y = this.py[i] + vy * dt
      let z = this.pz[i] + vz * dt
      if (kd > 0.5 && kd < 1.5 && y < this.gy[i] && vy < 0) {
        y = this.gy[i]
        vy *= -0.42
        vx *= 0.7
        vz *= 0.7
      }
      this.vx[i] = vx
      this.vy[i] = vy
      this.vz[i] = vz
      this.px[i] = x
      this.py[i] = y
      this.pz[i] = z
      pos[i * 3] = x
      pos[i * 3 + 1] = y
      pos[i * 3 + 2] = z
      kinds[i] = kd
      const k = L / this.ttl[i]
      let a = k ** 1.3
      if (kd < 0.5) a *= 0.42
      else if (kd < 1.5) a = k ** 0.8
      else if (kd > 2.5) a *= 0.6 + 0.4 * Math.sin(t * 14 + i * 2.399)
      col[i * 3] = this.cr[i] * a
      col[i * 3 + 1] = this.cg[i] * a
      col[i * 3 + 2] = this.cb[i] * a
      size[i] = kd < 0.5 ? this.size[i] * (0.45 + 1.9 * (1 - k)) : this.size[i] * (0.4 + 0.6 * k)
    }
    this.alive = alive
  }

  clear(col: Float32Array, size: Float32Array): void {
    this.life.fill(0)
    this.alive = 0
    this.cur = 0
    col.fill(0)
    size.fill(0)
  }
}

// ── 工厂 ────────────────────────────────────────────────────────────────

export function createKartVfx(
  tier: 'desktop' | 'mobile',
  groundY: (x: number, z: number) => number,
  ghostGeo?: THREE.BufferGeometry | null,
): KartVfx {
  const mobile = tier === 'mobile'
  const N = mobile ? 110 : 260
  const SKID_SEGS = mobile ? 24 : 48
  const SKID_QUADS = SKID_SEGS * 2
  const SKID_V = SKID_QUADS * 6
  const SKID_TTL = mobile ? 3.5 : 5
  const FLAME_V = 72
  const CONF_N = mobile ? 24 : 56
  const CONF_V = CONF_N * 6
  const FLAME_OFF = SKID_V
  const CONF_OFF = SKID_V + FLAME_V
  const MESH_V = SKID_V + FLAME_V + CONF_V

  // ── DC 1：统一 GPU 粒子 ──
  const pool = new Pool(N)
  const pPos = new Float32Array(N * 3)
  const pCol = new Float32Array(N * 3)
  const pSize = new Float32Array(N)
  const pKind = new Float32Array(N)
  const pPhase = new Float32Array(N)
  for (let i = 0; i < N; i++) pPhase[i] = (i * 0.6180339) % 1
  const ptsGeo = new THREE.BufferGeometry()
  const pPosA = new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage)
  const pColA = new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage)
  const pSizeA = new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage)
  const pKindA = new THREE.BufferAttribute(pKind, 1).setUsage(THREE.DynamicDrawUsage)
  ptsGeo.setAttribute('position', pPosA)
  ptsGeo.setAttribute('color', pColA)
  ptsGeo.setAttribute('aSize', pSizeA)
  ptsGeo.setAttribute('aKind', pKindA)
  ptsGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhase, 1))
  ptsGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5)
  const ptsMat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 600 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aKind;
      attribute float aPhase;
      uniform float uScale, uTime;
      varying vec3 vColor;
      varying float vKind;
      varying float vTw;
      void main() {
        vColor = color;
        vKind = aKind;
        vTw = 0.82 + 0.18 * sin(uTime * 4.0 + aPhase * 43.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * uScale / max(0.5, -mv.z), 0.0, 150.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vKind;
      varying float vTw;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float a;
        if (vKind < 0.5) {
          a = pow(1.0 - r2, 2.0) * 0.62;
        } else if (vKind < 1.5) {
          a = exp(-r2 * 11.0) + exp(-r2 * 3.0) * 0.3;
        } else if (vKind < 2.5) {
          a = exp(-r2 * 7.0) + exp(-r2 * 2.2) * 0.4;
        } else {
          float star = pow(max(0.0, 1.0 - abs(p.x)), 14.0) + pow(max(0.0, 1.0 - abs(p.y)), 14.0);
          a = exp(-r2 * 9.0) + star * exp(-r2 * 2.0) * 0.5;
        }
        a *= vTw;
        gl_FragColor = vec4(vColor * a, a);
        #include <colorspace_fragment>
      }`,
  })
  const points = new THREE.Points(ptsGeo, ptsMat)
  points.name = 'europe.kart-vfx-pts'
  points.frustumCulled = false
  points.renderOrder = 7
  points.visible = false
  points.onBeforeRender = (renderer, _scene, camera) => {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      ptsMat.uniforms.uScale.value = glowScale(renderer, camera as THREE.PerspectiveCamera)
    }
  }

  // ── DC 2：胎痕 + 尾焰 + 彩带（单张动态几何，透明双面顶点色 + aAlpha） ──
  const mPos = new Float32Array(MESH_V * 3)
  const mCol = new Float32Array(MESH_V * 3)
  const mAlpha = new Float32Array(MESH_V)
  const meshGeo = new THREE.BufferGeometry()
  const mPosA = new THREE.BufferAttribute(mPos, 3).setUsage(THREE.DynamicDrawUsage)
  const mColA = new THREE.BufferAttribute(mCol, 3).setUsage(THREE.DynamicDrawUsage)
  const mAlphaA = new THREE.BufferAttribute(mAlpha, 1).setUsage(THREE.DynamicDrawUsage)
  meshGeo.setAttribute('position', mPosA)
  meshGeo.setAttribute('color', mColA)
  meshGeo.setAttribute('aAlpha', mAlphaA)
  meshGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5)
  const meshMat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {},
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vColor = color;
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        if (vAlpha < 0.004) discard;
        gl_FragColor = vec4(vColor, vAlpha);
        #include <colorspace_fragment>
      }`,
  })
  const dynMesh = new THREE.Mesh(meshGeo, meshMat)
  dynMesh.name = 'europe.kart-vfx-dyn'
  dynMesh.frustumCulled = false
  dynMesh.renderOrder = 6
  dynMesh.visible = false

  // ── DC 3：香槟金菲涅尔幽灵车 ──
  let ghostOwned = false
  let gGeo: THREE.BufferGeometry
  if (ghostGeo) {
    gGeo = ghostGeo
  } else {
    const gb = new Bucket()
    const gk = new Kit(gb)
    gk.box(0xffffff, 0.72, 0.2, 1.5, 0, 0.24, 0)
    gk.cone(0xffffff, 0.3, 0.5, 6, 0, 0.16, 0.85, 0, 1, 1)
    gk.box(0xffffff, 0.9, 0.05, 0.24, 0, 0.5, -0.72)
    gk.box(0xffffff, 0.06, 0.18, 0.06, -0.36, 0.38, -0.7)
    gk.box(0xffffff, 0.06, 0.18, 0.06, 0.36, 0.38, -0.7)
    for (const ex of [-1, 1]) {
      for (const ez of [-1, 1]) gk.cyl(0xffffff, 0.16, 0.16, 0.12, 8, ex * 0.52, 0.02, ez * 0.62, 0, 0, Math.PI / 2)
    }
    gGeo = gb.build()!
    ghostOwned = true
  }
  const ghostMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uColor: { value: new THREE.Color(0xe8c987) },
      uTime: { value: 0 },
      uAlpha: { value: 0.55 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      varying float vY;
      void main() {
        vN = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vV = normalize(-mv.xyz);
        vY = (modelMatrix * vec4(position, 1.0)).y;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime, uAlpha;
      varying vec3 vN;
      varying vec3 vV;
      varying float vY;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        float scan = 0.9 + 0.1 * sin(vY * 34.0 - uTime * 4.0);
        float a = (0.16 + 0.84 * f) * uAlpha * scan;
        vec3 c = uColor * (0.5 + 1.4 * f);
        gl_FragColor = vec4(c * a, a);
        #include <colorspace_fragment>
      }`,
  })
  const ghost = new THREE.Mesh(gGeo, ghostMat)
  ghost.name = 'europe.kart-vfx-ghost'
  ghost.rotation.order = 'YXZ'
  ghost.frustumCulled = false
  ghost.renderOrder = 7
  ghost.visible = false

  const group = new THREE.Group()
  group.name = 'europe.kart-vfx'
  group.add(points)
  group.add(dynMesh)
  group.add(ghost)

  // ── 调色（构造期一次性转线性；setTrailStyle 重写） ──
  const cSmoke = new THREE.Color(0xf3ece2)
  const cSmokePink = new THREE.Color(0xf2b3c4)
  const cSparkT1 = new THREE.Color()
  const cSparkT2 = new THREE.Color()
  const cSparkT3 = new THREE.Color()
  const cFlameCore = new THREE.Color(0xfff2c8)
  const cFlameOuter = new THREE.Color(0xff8a3d)
  const cNitro = new THREE.Color(0xbfe8ff)
  const cGold = new THREE.Color(0xf5b841)
  const cWhite = new THREE.Color(0xf4f1ea)
  const cCircus = new THREE.Color(0xcf3a2b)
  const cSkid = new THREE.Color(0x17171a)
  const cTmp = new THREE.Color()
  const cSparkCyan = new THREE.Color(0x4fd8ff)
  const confCols = [cCircus, cGold, cWhite]
  const setTrailStyle = (style: TrailStyle): void => {
    cSparkT1.setHex(style.sparkA)
    cSparkT2.setHex(style.sparkA).lerp(cTmp.setHex(style.sparkB), 0.65)
    cSparkT3.setHex(style.sparkB).lerp(cSparkCyan, 0.75)
    cSmoke.setHex(style.smoke)
    cFlameCore.setHex(style.flameCore)
    cFlameOuter.setHex(style.flameOuter)
  }
  setTrailStyle({ sparkA: 0xf5b841, sparkB: 0xff7a2a, smoke: 0xf3ece2, flameCore: 0xfff2c8, flameOuter: 0xff8a3d })

  // ── 胎痕 RingBuffer（每轮独立游标；段位置写入一次，透明度逐帧渐隐） ──
  const sBirth = new Float32Array(SKID_QUADS).fill(-1e9)
  const sGy = new Float32Array(SKID_QUADS)
  const sCursor = [0, 0]
  const lastX = [0, 0]
  const lastZ = [0, 0]
  const lastOk = [false, false]
  let clock = 0
  let skidAlive = 0
  const collapse = (off: number, count: number) => {
    for (let i = off; i < off + count; i++) {
      mPos[i * 3] = 0
      mPos[i * 3 + 1] = -100
      mPos[i * 3 + 2] = 0
      mAlpha[i] = 0
    }
  }
  collapse(0, MESH_V)

  // ── 彩带（SoA） ──
  const cX = new Float32Array(CONF_N)
  const cY = new Float32Array(CONF_N)
  const cZ = new Float32Array(CONF_N)
  const cVx = new Float32Array(CONF_N)
  const cVy = new Float32Array(CONF_N)
  const cVz = new Float32Array(CONF_N)
  const cAx = new Float32Array(CONF_N)
  const cAy = new Float32Array(CONF_N)
  const cWx = new Float32Array(CONF_N)
  const cWy = new Float32Array(CONF_N)
  const cLife = new Float32Array(CONF_N)
  const cTtl = new Float32Array(CONF_N)
  const cGy = new Float32Array(CONF_N)
  const cW = new Float32Array(CONF_N)
  const cH = new Float32Array(CONF_N)
  let confAlive = 0
  let flameOn = false
  let smokeAcc = 0
  let sparkAcc = 0
  let slipAcc = 0
  let disposed = false

  const gyAt = (x: number, z: number): number => {
    const y = groundY(x, z)
    return Number.isFinite(y) ? y : 0
  }

  // ── 发射接口 ──
  const emitDrift = (wx: number, wz: number, yaw: number, speed: number, tier: 1 | 2 | 3, dt: number): void => {
    if (disposed || !(dt > 0)) return
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    const rx = Math.cos(yaw)
    const rz = -Math.sin(yaw)
    const bx = wx - fx * 0.62
    const bz = wz - fz * 0.62
    const gy = gyAt(wx, wz)
    // 双后轮真实弧形胎印
    if (speed > 1) {
      for (let w = 0; w < 2; w++) {
        const e = w === 0 ? -1 : 1
        const cx = bx + rx * 0.5 * e
        const cz = bz + rz * 0.5 * e
        if (lastOk[w]) {
          const d = Math.hypot(cx - lastX[w], cz - lastZ[w])
          if (d >= 0.08 && d <= 2.5) {
            const slot = w * SKID_SEGS + sCursor[w]
            sCursor[w] = (sCursor[w] + 1) % SKID_SEGS
            sBirth[slot] = clock
            sGy[slot] = gyAt(cx, cz) + 0.068
            const hw = 0.07
            const v = slot * 6
            const ax0 = lastX[w] - rx * hw
            const az0 = lastZ[w] - rz * hw
            const ax1 = lastX[w] + rx * hw
            const az1 = lastZ[w] + rz * hw
            const bx0 = cx - rx * hw
            const bz0 = cz - rz * hw
            const bx1 = cx + rx * hw
            const bz1 = cz + rz * hw
            const y = sGy[slot]
            const P = mPos
            P[v * 3] = ax0; P[v * 3 + 1] = y; P[v * 3 + 2] = az0
            P[(v + 1) * 3] = bx0; P[(v + 1) * 3 + 1] = y; P[(v + 1) * 3 + 2] = bz0
            P[(v + 2) * 3] = bx1; P[(v + 2) * 3 + 1] = y; P[(v + 2) * 3 + 2] = bz1
            P[(v + 3) * 3] = ax0; P[(v + 3) * 3 + 1] = y; P[(v + 3) * 3 + 2] = az0
            P[(v + 4) * 3] = bx1; P[(v + 4) * 3 + 1] = y; P[(v + 4) * 3 + 2] = bz1
            P[(v + 5) * 3] = ax1; P[(v + 5) * 3 + 1] = y; P[(v + 5) * 3 + 2] = az1
            for (let j = 0; j < 6; j++) {
              mCol[(v + j) * 3] = cSkid.r
              mCol[(v + j) * 3 + 1] = cSkid.g
              mCol[(v + j) * 3 + 2] = cSkid.b
            }
          }
        }
        lastX[w] = cx
        lastZ[w] = cz
        lastOk[w] = true
      }
    }
    // 漂移软烟（白 / 绯粉膨胀云团）
    smokeAcc += dt * (5 + 7 * tier) * clamp(speed / 8, 0.2, 1)
    while (smokeAcc >= 1) {
      smokeAcc -= 1
      const e = rnd() < 0.5 ? -1 : 1
      cTmp.copy(cSmoke).lerp(cSmokePink, rnd() * 0.5)
      pool.spawn(
        bx + rx * 0.5 * e + (rnd() - 0.5) * 0.2, gy + 0.12, bz + rz * 0.5 * e + (rnd() - 0.5) * 0.2,
        -fx * 0.6 + (rnd() - 0.5) * 0.7, 0.5 + rnd() * 0.8, -fz * 0.6 + (rnd() - 0.5) * 0.7,
        0.7 + rnd() * 0.4, 0, 0.32 + rnd() * 0.2, cTmp, gy,
      )
    }
    // 钛合金火花（3 阶色：琥珀金 / 炽橙 / 星穹青蓝）
    sparkAcc += dt * 6 * tier * clamp(speed / 9, 0.2, 1)
    const sc = tier === 1 ? cSparkT1 : tier === 2 ? cSparkT2 : cSparkT3
    while (sparkAcc >= 1) {
      sparkAcc -= 1
      const e = rnd() < 0.5 ? -1 : 1
      pool.spawn(
        bx + rx * 0.52 * e, gy + 0.06, bz + rz * 0.52 * e,
        -fx * (1.5 + rnd() * 2.5) + rx * (rnd() - 0.5) * 3, 1 + rnd() * 2.4, -fz * (1.5 + rnd() * 2.5) + rz * (rnd() - 0.5) * 3,
        0.35 + rnd() * 0.35, 1, 0.1 + rnd() * 0.06, sc, gy,
      )
    }
  }

  const emitLaunchBurst = (wx: number, wz: number, yaw: number): void => {
    if (disposed) return
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    const rx = Math.cos(yaw)
    const rz = -Math.sin(yaw)
    const gy = gyAt(wx, wz)
    const n = mobile ? 12 : 26
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU
      const r = 0.6 + rnd() * 1.6
      cTmp.copy(i % 3 === 0 ? cWhite : cGold)
      pool.spawn(
        wx - fx * 0.9, gy + 0.15 + rnd() * 0.2, wz - fz * 0.9,
        -fx * (1 + rnd() * 2) + Math.cos(a) * r * rx, 0.8 + rnd() * 2, -fz * (1 + rnd() * 2) + Math.cos(a) * r * rz,
        0.4 + rnd() * 0.4, 2, 0.14 + rnd() * 0.1, cTmp, gy,
      )
    }
  }

  const emitSlipstream = (wx: number, wz: number, yaw: number, speed: number, dt: number): void => {
    if (disposed || !(dt > 0) || speed < 3) return
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    const rx = Math.cos(yaw)
    const rz = -Math.sin(yaw)
    const gy = gyAt(wx, wz)
    slipAcc += dt * 22 * clamp(speed / 10, 0, 1)
    while (slipAcc >= 1) {
      slipAcc -= 1
      const e = rnd() < 0.5 ? -1 : 1
      cTmp.copy(rnd() < 0.3 ? cGold : cNitro)
      pool.spawn(
        wx + rx * 0.75 * e + fx * (rnd() - 0.5), gy + 0.25 + rnd() * 0.3, wz + rz * 0.75 * e + fz * (rnd() - 0.5),
        -fx * speed * 0.6 + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.3, -fz * speed * 0.6 + (rnd() - 0.5) * 0.4,
        0.4 + rnd() * 0.4, 2, 0.09 + rnd() * 0.06, cTmp, gy,
      )
    }
  }

  const triggerFinishConfetti = (gantryWx: number, gantryWz: number): void => {
    if (disposed) return
    const gy = gyAt(gantryWx, gantryWz)
    for (let i = 0; i < CONF_N; i++) {
      cX[i] = gantryWx + (rnd() - 0.5) * 3.2
      cY[i] = gy + 3.4 + rnd() * 1.2
      cZ[i] = gantryWz + (rnd() - 0.5) * 1.6
      cVx[i] = (rnd() - 0.5) * 3.4
      cVy[i] = 1.2 + rnd() * 2.6
      cVz[i] = (rnd() - 0.5) * 2.4
      cAx[i] = rnd() * TAU
      cAy[i] = rnd() * TAU
      cWx[i] = (rnd() - 0.5) * 9
      cWy[i] = (rnd() - 0.5) * 7
      cTtl[i] = 3.2 + rnd() * 1.6
      cLife[i] = cTtl[i]
      cGy[i] = gy
      cW[i] = 0.07 + rnd() * 0.05
      cH[i] = 0.1 + rnd() * 0.07
      const c = confCols[i % 3]
      const v = CONF_OFF + i * 6
      for (let j = 0; j < 6; j++) {
        mCol[(v + j) * 3] = c.r
        mCol[(v + j) * 3 + 1] = c.g
        mCol[(v + j) * 3 + 2] = c.b
      }
    }
    confAlive = CONF_N
    // 礼炮金红白光屑
    const n = mobile ? 14 : 30
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU
      const r = 1 + rnd() * 2.6
      cTmp.copy(confCols[i % 3])
      pool.spawn(
        gantryWx, gy + 3.2, gantryWz,
        Math.cos(a) * r, 1.5 + rnd() * 2.5, Math.sin(a) * r,
        0.6 + rnd() * 0.5, 3, 0.13 + rnd() * 0.08, cTmp, gy,
      )
    }
  }

  const setGhostPose = (pose: GhostPose | null, origin: readonly [number, number]): void => {
    if (disposed) return
    if (!pose) {
      ghost.visible = false
      return
    }
    const wx = origin[0] + pose.x
    const wz = origin[1] + pose.z
    ghost.position.set(wx, gyAt(wx, wz) + 0.02, wz)
    ghost.rotation.y = pose.yaw
    ghost.rotation.z = pose.roll
    ghost.visible = true
  }

  // ── 尾焰（双排气 × 双层锥，非 Boost 塌缩零面积） ──
  const writeFlames = (bp: BoostPose | null, t: number) => {
    const on = !!bp && bp.active
    if (!on) {
      if (flameOn) {
        collapse(FLAME_OFF, FLAME_V)
        flameOn = false
      }
      return
    }
    flameOn = true
    const fx = Math.sin(bp.yaw)
    const fz = Math.cos(bp.yaw)
    const rx = Math.cos(bp.yaw)
    const rz = -Math.sin(bp.yaw)
    const gy = gyAt(bp.wx, bp.wz)
    const SEG = 6
    let v = FLAME_OFF
    for (let e = -1; e <= 1; e += 2) {
      const ox = bp.wx - fx * 1.02 + rx * 0.22 * e
      const oz = bp.wz - fz * 1.02 + rz * 0.22 * e
      const oy = gy + 0.2 + 0.22 * e * Math.sin(bp.roll)
      for (let layer = 0; layer < 2; layer++) {
        const core = layer === 1
        const pulse = 0.8 + 0.25 * Math.sin(t * 46 + e * 2.1 + layer)
        const len = (core ? 0.42 : 0.62) * pulse
        const r = core ? 0.055 : 0.11
        const ax = ox - fx * len
        const ay = oy + 0.1 * len
        const az = oz - fz * len
        const c = core ? cFlameCore : cFlameOuter
        const alpha = core ? 0.95 : 0.5 * (0.8 + 0.2 * Math.sin(t * 38 + e))
        for (let i = 0; i < SEG; i++) {
          const a0 = (i / SEG) * TAU
          const a1 = ((i + 1) / SEG) * TAU
          const x0 = ox + rx * r * Math.cos(a0)
          const z0 = oz + rz * r * Math.cos(a0)
          const y0 = oy + r * Math.sin(a0)
          const x1 = ox + rx * r * Math.cos(a1)
          const z1 = oz + rz * r * Math.cos(a1)
          const y1 = oy + r * Math.sin(a1)
          mPos[v * 3] = x0; mPos[v * 3 + 1] = y0; mPos[v * 3 + 2] = z0
          mPos[(v + 1) * 3] = x1; mPos[(v + 1) * 3 + 1] = y1; mPos[(v + 1) * 3 + 2] = z1
          mPos[(v + 2) * 3] = ax; mPos[(v + 2) * 3 + 1] = ay; mPos[(v + 2) * 3 + 2] = az
          for (let j = 0; j < 3; j++) {
            mCol[(v + j) * 3] = c.r
            mCol[(v + j) * 3 + 1] = c.g
            mCol[(v + j) * 3 + 2] = c.b
            mAlpha[v + j] = alpha
          }
          v += 3
        }
      }
    }
  }

  // ── 彩带推进（3D 翻滚 + 飘落 + 落地歇止） ──
  const stepConfetti = (dt: number, t: number) => {
    if (confAlive === 0) return
    let alive = 0
    for (let i = 0; i < CONF_N; i++) {
      const v = CONF_OFF + i * 6
      if (cLife[i] <= 0) continue
      const L = cLife[i] - dt
      if (L <= 0) {
        cLife[i] = 0
        collapse(v, 6)
        continue
      }
      cLife[i] = L
      alive++
      const grounded = cY[i] <= cGy[i] + 0.021 && cVy[i] <= 0
      if (!grounded) {
        cVy[i] -= 2.8 * dt
        cVx[i] += Math.sin(t * 5 + i * 1.7) * 0.5 * dt
        const f = Math.max(0, 1 - 1.4 * dt)
        cVx[i] *= f
        cVz[i] *= f
        cX[i] += cVx[i] * dt
        cY[i] += cVy[i] * dt
        cZ[i] += cVz[i] * dt
        if (cY[i] < cGy[i] + 0.02) {
          cY[i] = cGy[i] + 0.02
          cVy[i] = 0
        }
        cAx[i] += cWx[i] * dt
        cAy[i] += cWy[i] * dt
      } else {
        cVx[i] *= 0.6
        cVz[i] *= 0.6
        cWx[i] *= 0.9
        cWy[i] *= 0.9
      }
      const ca = Math.cos(cAx[i])
      const sa = Math.sin(cAx[i])
      const cb = Math.cos(cAy[i])
      const sb = Math.sin(cAy[i])
      // Ry(ax)·Rx(ay) 两列基向量：纸片平面随翻滚转
      const e1x = ca
      const e1y = 0
      const e1z = -sa
      const e2x = sa * sb
      const e2y = cb
      const e2z = ca * sb
      const w = cW[i]
      const h = cH[i]
      const x = cX[i]
      const y = cY[i]
      const z = cZ[i]
      const corner = (j: number, su: number, sv: number) => {
        mPos[(v + j) * 3] = x + e1x * w * su + e2x * h * sv
        mPos[(v + j) * 3 + 1] = y + e1y * w * su + e2y * h * sv
        mPos[(v + j) * 3 + 2] = z + e1z * w * su + e2z * h * sv
      }
      corner(0, -1, -1)
      corner(1, 1, -1)
      corner(2, 1, 1)
      corner(3, -1, -1)
      corner(4, 1, 1)
      corner(5, -1, 1)
      const a = Math.min(1, L / 0.6) * 0.95
      for (let j = 0; j < 6; j++) mAlpha[v + j] = a
    }
    confAlive = alive
  }

  // ── 主更新 ──
  const update = (dt: number, t: number, boostPose: BoostPose | null): void => {
    if (disposed || !(dt > 0)) return
    clock += dt
    ptsMat.uniforms.uTime.value = t
    ghostMat.uniforms.uTime.value = t
    pool.step(dt, t, pPos, pCol, pSize, pKind)
    // 胎痕渐隐
    let skids = 0
    for (let q = 0; q < SKID_QUADS; q++) {
      const age = clock - sBirth[q]
      const v = q * 6
      if (age >= 0 && age < SKID_TTL) {
        skids++
        const a = 0.55 * (1 - age / SKID_TTL) ** 1.2
        for (let j = 0; j < 6; j++) mAlpha[v + j] = a
      } else if (mAlpha[v] !== 0) {
        collapse(v, 6)
      }
    }
    skidAlive = skids
    writeFlames(boostPose, t)
    stepConfetti(dt, t)
    points.visible = pool.alive > 0
    dynMesh.visible = skidAlive > 0 || flameOn || confAlive > 0
    if (points.visible) {
      pPosA.needsUpdate = true
      pColA.needsUpdate = true
      pSizeA.needsUpdate = true
      pKindA.needsUpdate = true
    }
    if (dynMesh.visible) {
      mPosA.needsUpdate = true
      mColA.needsUpdate = true
      mAlphaA.needsUpdate = true
    }
  }

  const reset = (): void => {
    if (disposed) return
    pool.clear(pCol, pSize)
    sBirth.fill(-1e9)
    sCursor[0] = sCursor[1] = 0
    lastOk[0] = lastOk[1] = false
    skidAlive = 0
    cLife.fill(0)
    confAlive = 0
    flameOn = false
    smokeAcc = sparkAcc = slipAcc = 0
    collapse(0, MESH_V)
    ghost.visible = false
    points.visible = false
    dynMesh.visible = false
    pPosA.needsUpdate = true
    pColA.needsUpdate = true
    pSizeA.needsUpdate = true
    mPosA.needsUpdate = true
    mAlphaA.needsUpdate = true
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    ptsGeo.dispose()
    ptsMat.dispose()
    meshGeo.dispose()
    meshMat.dispose()
    ghostMat.dispose()
    if (ghostOwned) gGeo.dispose()
    group.clear()
  }

  const stats = (): KartVfxStats => ({
    particles: pool.alive,
    skidSegs: skidAlive,
    confetti: confAlive,
    activeDc: (points.visible ? 1 : 0) + (dynMesh.visible ? 1 : 0) + (ghost.visible ? 1 : 0),
  })

  return {
    group,
    setTrailStyle,
    emitDrift,
    emitLaunchBurst,
    emitSlipstream,
    triggerFinishConfetti,
    setGhostPose,
    update,
    reset,
    dispose,
    stats,
  }
}