/**
 * 云霄青花 · 疯狂秋千（china.swing）极致震撼特效：≤ 2 DC / 0 粒子三角形。
 *
 * - 1 个 THREE.Points（星芒 + 柔光点精灵，加色）承接全部粒子：仅三类来源——
 *   (a) 乘坐高速（swingSpeed > 0.22）四档皮肤椅后流光拖尾（银白风丝 / 青花流云翼 / 鎏金凤凰长尾 / 哪吒风火轮星火）、
 *   (b) 穿环摘星冲刺巅峰瞬爆、(c) 青花盛典 6 发巨型牡丹 / 垂柳礼花（22 黄金角射线 × 6 梯度明珠，
 *   0/0.22/0.45/0.72 s 四枚错落 + 1.4/1.85 s 两枚压轴，白天可见、入夜全璀璨）。
 *   平时环境漂浮光斑 / 萤火虫 / 风屑一律不发射（禁装饰光斑铁律）。
 * - 1 个动态 Mesh（预分配 BufferGeometry + 双面加色自发光 ShaderMaterial）承接空中目标
 *   （琉璃星珠 / 祥云金灯双环 / 黄金飞鞋星芒光环）、乘坐态皮肤实体光翼 / 双风火轮，
 *   以及礼花炸开后的 3D 连续发光射线牡丹 / 垂柳（6 发 × 18 黄金角射线 × 2△ 流光彩带，0 新增 DC）；
 *   非乘坐且无烟花时 visible = false = 0 DC。
 * - 粒子槽分区固定（桌面 920 / 移动 360），环分段移动档缩减；零每帧对象分配，不自建动画循环。
 * - Node 单测可导入（不触 WebGL / DOM）；dispose 彻底释放几何与材质。
 */
import * as THREE from 'three'
import {disposeTree, glowScale, type LitMaterial} from '../../../kit.ts'
import {SWING_PALETTE as P} from './palette.ts'

export type WingSkinId = 'standard' | 'cloud' | 'phoenix' | 'nezha'
export type SkyTargetKind = 'star' | 'ring' | 'golden_slipper'
export type SwingBurstKind = 'star' | 'ring' | 'golden_slipper' | 'boost' | 'fever'

/** 空中目标：坐标相对秋千中心（x / z 水平偏移米，y 相对 originY 高度米）；hit 后不再绘制。 */
export interface SkyTarget {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly kind: SkyTargetKind
  readonly hit?: boolean
}

export interface SwingVfxUpdate {
  dt: number
  t: number
  night: number
  originX: number
  originY: number
  originZ: number
  swingSpeed: number
  riding: boolean
  fever: boolean
  boost01: number
  chairWorldPos: THREE.Vector3 | null
  chairWorldDir: THREE.Vector3 | null
  chairWorldRight: THREE.Vector3 | null
  skin: WingSkinId
  nearDistM: number
}

export interface SwingVfx {
  readonly group: THREE.Group
  /** 当前 ringsMesh 实际提交的三角形数（隐藏时 0；Points 恒 0 三角形）。 */
  readonly tri: number
  setSkin(skin: WingSkinId): void
  launchFirework(originX: number, originY: number, originZ: number): void
  burstAt(x: number, y: number, z: number, kind: SwingBurstKind): void
  syncTargets(
    targets: readonly SkyTarget[],
    originX: number,
    originY: number,
    originZ: number,
    t: number,
    riding: boolean,
  ): void
  update(opts: SwingVfxUpdate): void
  reset(): void
  dispose(): void
}

const TAU = Math.PI * 2
const rnd = (): number => Math.random() // rng:visual

// ── 通用瞬态粒子池（SoA，round-robin 覆写最旧，零每帧分配） ─────────────────

class Pool {
  readonly n: number
  alive = 0
  private cur = 0
  private readonly px: Float32Array
  private readonly py: Float32Array
  private readonly pz: Float32Array
  private readonly vx: Float32Array
  private readonly vy: Float32Array
  private readonly vz: Float32Array
  private readonly life: Float32Array
  private readonly ttl: Float32Array
  private readonly cr: Float32Array
  private readonly cg: Float32Array
  private readonly cb: Float32Array
  private readonly s0: Float32Array
  private readonly drag: Float32Array
  private readonly grav: Float32Array
  private readonly tw: Float32Array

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
    this.cr = new Float32Array(n)
    this.cg = new Float32Array(n)
    this.cb = new Float32Array(n)
    this.s0 = new Float32Array(n)
    this.drag = new Float32Array(n)
    this.grav = new Float32Array(n)
    this.tw = new Float32Array(n)
  }

  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    ttl: number,
    r: number,
    g: number,
    b: number,
    size: number,
    drag: number,
    grav: number,
    tw: number,
  ): void {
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
    this.cr[i] = r
    this.cg[i] = g
    this.cb[i] = b
    this.s0[i] = size
    this.drag[i] = drag
    this.grav[i] = grav
    this.tw[i] = tw
  }

  /** 推进并写入共享点缓冲 [off, off+n)；死槽位归零（加色黑 = 不可见）。 */
  step(dt: number, t: number, pos: Float32Array, col: Float32Array, size: Float32Array, off: number): void {
    if (this.alive === 0) return
    let alive = 0
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue
      const j = off + i
      const L = this.life[i] - dt
      if (L <= 0) {
        this.life[i] = 0
        size[j] = 0
        col[j * 3] = 0
        col[j * 3 + 1] = 0
        col[j * 3 + 2] = 0
        continue
      }
      this.life[i] = L
      alive++
      const f = Math.max(0, 1 - this.drag[i] * dt)
      const vx = this.vx[i] * f
      const vy = (this.vy[i] - this.grav[i] * dt) * f
      const vz = this.vz[i] * f
      this.vx[i] = vx
      this.vy[i] = vy
      this.vz[i] = vz
      const x = this.px[i] + vx * dt
      const y = this.py[i] + vy * dt
      const z = this.pz[i] + vz * dt
      this.px[i] = x
      this.py[i] = y
      this.pz[i] = z
      pos[j * 3] = x
      pos[j * 3 + 1] = y
      pos[j * 3 + 2] = z
      const k = L / this.ttl[i]
      const age = this.ttl[i] - L
      let a = k ** 1.4
      if (this.tw[i] > 0) a *= 0.55 + 0.45 * Math.sin(t * this.tw[i] + i * 2.399)
      if (age < 0.07) a *= 1.6
      col[j * 3] = this.cr[i] * a
      col[j * 3 + 1] = this.cg[i] * a
      col[j * 3 + 2] = this.cb[i] * a
      size[j] = this.s0[i] * (0.35 + 0.65 * k)
    }
    this.alive = alive
  }

  clear(col: Float32Array, size: Float32Array, off: number): void {
    this.life.fill(0)
    this.alive = 0
    this.cur = 0
    for (let i = 0; i < this.n; i++) {
      const j = off + i
      size[j] = 0
      col[j * 3] = 0
      col[j * 3 + 1] = 0
      col[j * 3 + 2] = 0
    }
  }
}

// ── 工厂 ────────────────────────────────────────────────────────────────

export function createSwingVfx(mobile: boolean): SwingVfx {
  // 粒子槽分区：皮肤拖尾 / 瞬爆 / 烟花（6 发 × 3 点升空拖尾固定位 + 22 射线 × 6 明珠放射牡丹垂柳）
  const TRAIL_N = mobile ? 80 : 230
  const BURST_N = mobile ? 60 : 130
  const FW_N = mobile ? 220 : 560
  const N = TRAIL_N + BURST_N + FW_N
  const TRAIL_OFF = 0
  const BURST_OFF = TRAIL_N
  const FW_OFF = BURST_OFF + BURST_N
  const FW_TRAIL = 18

  const pos = new Float32Array(N * 3)
  const col = new Float32Array(N * 3)
  const size = new Float32Array(N)
  const phase = new Float32Array(N)
  for (let i = 0; i < N; i++) phase[i] = (i * 0.6180339) % 1

  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const colA = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage)
  const sizeA = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('color', colA)
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, 0), 400)

  // 星芒 + 柔和光晕点精灵（kit.glowMaterial 同款昼夜自适应，白天 uDay 也可见）
  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uTime: {value: 0},
      uLit: {value: 0},
      uAlpha: {value: 1},
      uDay: {value: 0.28},
      uScale: {value: 600},
      uSize: {value: 1},
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      uniform float uScale, uSize, uTime;
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vColor = color;
        vTw = 0.85 + 0.15 * sin(uTime * 3.3 + aPhase * 41.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(aSize * uSize * uScale / max(0.5, -mv.z), 0.0, 160.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLit, uDay, uAlpha;
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * 10.5);
        float halo = exp(-r2 * 2.2) * 0.46;
        float star = (pow(max(0.0, 1.0 - abs(p.x)), 16.0) + pow(max(0.0, 1.0 - abs(p.y)), 16.0)) * exp(-r2 * 1.8) * 0.55;
        float a = (core + halo + star) * mix(uDay, 1.0, uLit) * vTw * uAlpha;
        vec3 c = vColor * a;
        // 温和限幅：高亮核保持清晰，峰值软压缩，杜绝加色堆叠爆白
        c = c / (1.0 + 0.55 * max(c - 0.62, 0.0));
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  }) as LitMaterial
  const points = new THREE.Points(geo, mat)
  points.name = 'china.swing-vfx-pts'
  points.frustumCulled = false
  points.renderOrder = 7
  points.visible = false
  points.onBeforeRender = (renderer, _scene, camera) => {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera)
      mat.uniforms.uScale.value = glowScale(renderer, camera as THREE.PerspectiveCamera)
  }

  // ── ringsMesh：空中目标 + 皮肤实体（预分配动态三角形缓冲） ──
  const RING_SEG = mobile ? 14 : 24
  const WHEEL_SEG = mobile ? 10 : 18
  const MAX_TARGETS = 12
  // 容量 = 12 环目标 + 风火轮 + 6 发 × 18 射线 × 2△ 礼花光束（桌面 4392 / 移动 2856 顶点峰值）
  const TRI_CAP = mobile ? 1024 : 1600
  const rp = new Float32Array(TRI_CAP * 9)
  const rc = new Float32Array(TRI_CAP * 9)
  const rph = new Float32Array(TRI_CAP * 3)
  const ringsGeo = new THREE.BufferGeometry()
  const rpA = new THREE.BufferAttribute(rp, 3).setUsage(THREE.DynamicDrawUsage)
  const rcA = new THREE.BufferAttribute(rc, 3).setUsage(THREE.DynamicDrawUsage)
  const rphA = new THREE.BufferAttribute(rph, 1).setUsage(THREE.DynamicDrawUsage)
  ringsGeo.setAttribute('position', rpA)
  ringsGeo.setAttribute('color', rcA)
  ringsGeo.setAttribute('aPhase', rphA)
  ringsGeo.setDrawRange(0, 0)
  ringsGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, 0), 400)
  const ringsMat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uTime: {value: 0},
      uLit: {value: 0},
      uDay: {value: 0.9},
      uAlpha: {value: 1},
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying vec3 vColor;
      varying float vPhase;
      void main() {
        vColor = color;
        vPhase = aPhase;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uLit, uDay, uAlpha;
      varying vec3 vColor;
      varying float vPhase;
      void main() {
        float pulse = 0.82 + 0.18 * sin(uTime * 2.6 + vPhase * 6.2831853);
        vec3 c = vColor * pulse * mix(uDay, 1.3, uLit) * uAlpha;
        float a = clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0);
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  }) as LitMaterial
  const ringsMesh = new THREE.Mesh(ringsGeo, ringsMat)
  ringsMesh.name = 'china.swing-vfx-rings'
  ringsMesh.frustumCulled = false
  ringsMesh.renderOrder = 6
  ringsMesh.visible = false

  const group = new THREE.Group()
  group.name = 'china.swing-vfx'
  group.add(points)
  group.add(ringsMesh)

  // ── 调色（构造期一次性转线性） ──
  const C = (hex: number): THREE.Color => new THREE.Color(hex)
  const cFwTip = C(0xfff3c4)
  const cFwGold = C(0xffbe42)
  const cFwBlue = C(0x3a8cff)
  const cFly = C(P.waveGold)
  const cLamp = C(P.lampGold)
  const cSilver = C(P.fxWindSilver)
  const cJade = C(P.fxStarJade)
  const cCyan = C(P.fxCloudCyan)
  const cWhite = C(P.porcWhite)
  const cWash = C(P.cobaltWash)
  const cCobalt = C(P.cobaltMid)
  const cGold = C(P.fxRingGold)
  const cGoldB = C(P.goldBright)
  const cPhGold = C(P.fxPhoenixGold)
  const cFlame = C(P.fxPhoenixFlame)
  const cAmber = C(P.peacockAmber)
  const cNzGold = C(P.fxNezhaGold)
  const cNzFire = C(P.fxNezhaFire)
  const cPink = C(P.slipperSole)
  const cLake = C(P.peacockLake)
  const cPlume = C(P.peacockPlume)
  const cCrimson = C(P.peacockCrimson)

  const trail = new Pool(TRAIL_N)
  const burst = new Pool(BURST_N)
  const fwSpark = new Pool(FW_N - FW_TRAIL)
  const FW_SPARK_OFF = FW_OFF + FW_TRAIL

  // ── 烟花调度：6 发错落固定编排（中/左/右/前/后/压轴），确保 4–6 发同时在视口内舒展绽放不重叠 ──
  const SHELLS = 6
  const SHELL_AT = [0, 0.1, 0.2, 0.3, 0.72, 1.0]
  const SHELL_POS: readonly (readonly [number, number, number])[] = [
    [0, 17.5, 0],
    [-6.5, 15.6, -4.5],
    [6.5, 15.8, 4.5],
    [-3.5, 14.4, 6.2],
    [4.8, 16.6, -5.2],
    [0.5, 18.6, 1.5],
  ]
  const shAt = new Float32Array(SHELLS)
  const shX = new Float32Array(SHELLS)
  const shZ = new Float32Array(SHELLS)
  const shH = new Float32Array(SHELLS)
  const shR = new Float32Array(SHELLS)
  const shDone = new Uint8Array(SHELLS)
  const RISE_S = 0.55
  // 3D 双段强重力垂柳 / 牡丹礼花：14 黄金角射线 × 2 曲段，FW_G=9.6 下垂 3+ 米呈现鲜明垂柳伞弧
  const FW_BEAM_RAYS = 14
  const FW_BEAM_S = 2.5
  const FW_G = 9.6
  let fwActive = false
  let fwT = 0
  let fwOx = 0
  let fwOy = 0
  let fwOz = 0
  const FW_END = 1.85 + RISE_S + 3.9

  // 放射射线梯度：同一径向上外尖 → 内芯的速度排布（一眼可辨的完整放射星轨）
  const PEARL_K = [1.0, 0.86, 0.72, 0.58, 0.44, 0.3]

  function fwShellBurst(s: number): void {
    const x = fwOx + shX[s]
    const y = fwOy + shH[s]
    const z = fwOz + shZ[s]
    const rays = mobile ? 11 : 22
    const pearls = mobile ? 3 : 6
    const tipBase = s >= 4 ? 12.5 : 11.5
    for (let r = 0; r < rays; r++) {
      // 黄金角螺旋均匀球面射线：束束分明，绝不散点成雪花
      const u = 1 - (2 * (r + 0.5)) / rays
      const a = r * 2.3999632 + s * 1.7
      const rr = Math.sqrt(Math.max(0, 1 - u * u))
      const dx = rr * Math.cos(a)
      const dy = u
      const dz = rr * Math.sin(a)
      // 尖端速度定爆发半径 ≈ 7–9 m（v0 / drag），尾珠重力下垂成垂柳弧线
      const tip = tipBase + rnd() * 3
      for (let k = 0; k < pearls; k++) {
        const ki = mobile ? (k === 0 ? 0 : k === 1 ? 2 : 5) : k
        const speed = tip * PEARL_K[ki]
        const gain = 1 - ki * 0.1
        // 尖端耀眼暖白金 → 中段鎏金 / 青花宝石蓝交替双层牡丹 → 尾部柔和暖金垂柳下坠
        const c = ki === 0 ? cFwTip : ki <= 2 ? (r % 2 === 0 ? cFwGold : cFwBlue) : ki === 3 ? cLamp : ki === 4 ? cFly : cGold
        const ttl = (1.9 + rnd() * 0.5) * (1 - ki * 0.06)
        const grav = ki <= 2 ? 2.4 : 2.4 + (ki - 2) * 0.27
        fwSpark.spawn(
          x,
          y,
          z,
          dx * speed,
          dy * speed,
          dz * speed,
          ttl,
          c.r * gain,
          c.g * gain,
          c.b * gain,
          6.8 - ki * 0.44,
          1.6,
          grav,
          ki >= 3 ? 26 : 14,
        )
      }
    }
  }

  function launchFirework(originX: number, originY: number, originZ: number): void {
    fwOx = originX
    fwOy = originY
    fwOz = originZ
    fwT = 0
    fwActive = true
    for (let s = 0; s < SHELLS; s++) {
      shAt[s] = SHELL_AT[s]
      const sp = SHELL_POS[s]
      shX[s] = sp[0]
      shH[s] = sp[1]
      shZ[s] = sp[2]
      // 爆发半径 7.2–9.2 m，结合 FW_G=9.6 下垂成硕大垂柳牡丹伞盖，4–6 发左右舒展同框
      shR[s] = 7.2 + (s % 3) * 0.9
      shDone[s] = 0
    }
  }

  // ── 瞬爆 ──
  function burstAt(x: number, y: number, z: number, kind: SwingBurstKind): void {
    const count = mobile
      ? kind === 'fever'
        ? 28
        : kind === 'boost'
          ? 12
          : 20
      : kind === 'fever'
        ? 70
        : kind === 'boost'
          ? 30
          : kind === 'golden_slipper'
            ? 56
            : kind === 'ring'
              ? 48
              : 40
    for (let k = 0; k < count; k++) {
      let dx: number
      let dy: number
      let dz: number
      if (kind === 'ring') {
        const a = (k / count) * TAU + rnd() * 0.1
        dx = Math.cos(a)
        dy = (rnd() - 0.5) * 0.35
        dz = Math.sin(a)
      } else {
        const u = rnd() * 2 - 1
        const a = rnd() * TAU
        const rr = Math.sqrt(Math.max(0, 1 - u * u))
        dx = rr * Math.cos(a)
        dy = u
        dz = rr * Math.sin(a)
      }
      let c: THREE.Color
      let speed: number
      let ttl: number
      let drag: number
      let grav: number
      let tw: number
      let sz: number
      if (kind === 'star') {
        c = k % 3 === 0 ? cWhite : k % 2 === 0 ? cJade : cGold
        speed = 3 + rnd() * 3
        ttl = 0.85 + rnd() * 0.3
        drag = 2.2
        grav = 1.2
        tw = 20
        sz = 3.2
      } else if (kind === 'ring') {
        c = k % 3 === 0 ? cGoldB : k % 2 === 0 ? cGold : cLamp
        speed = 5 + rnd() * 2
        ttl = 0.95 + rnd() * 0.3
        drag = 1.8
        grav = 0.8
        tw = 16
        sz = 3.4
      } else if (kind === 'golden_slipper') {
        c = k % 4 === 0 ? cPink : k % 3 === 0 ? cWhite : k % 2 === 0 ? cGoldB : cGold
        speed = 4 + rnd() * 4
        ttl = 1.1 + rnd() * 0.35
        drag = 2
        grav = 1.5
        tw = 26
        sz = 3.6
      } else if (kind === 'boost') {
        c = k % 2 === 0 ? cCyan : cSilver
        speed = 6 + rnd() * 3
        ttl = 0.45 + rnd() * 0.2
        drag = 3
        grav = 0.3
        tw = 0
        sz = 2.8
      } else {
        // fever：孔雀开屏全釉彩
        c =
          k % 6 === 0
            ? cLake
            : k % 6 === 1
              ? cJade
              : k % 6 === 2
                ? cPlume
                : k % 6 === 3
                  ? cAmber
                  : k % 6 === 4
                    ? cCrimson
                    : cGoldB
        speed = 5 + rnd() * 5
        ttl = 1.25 + rnd() * 0.4
        drag = 1.9
        grav = 1.1
        tw = 18
        sz = 3.8
      }
      burst.spawn(x, y, z, dx * speed, dy * speed, dz * speed, ttl, c.r, c.g, c.b, sz, drag, grav, tw)
    }
  }

  // ── ringsMesh 三角形写入（frame 基向量 + 局部坐标，零分配） ──
  let vc = 0
  let targetVerts = 0
  let bx = 0
  let by = 0
  let bz = 0
  let ux = 1
  let uy = 0
  let uz = 0
  let vx = 0
  let vy = 1
  let vz = 0
  let wx = 0
  let wy = 0
  let wz = 1
  let sc = 1

  function frame(cx: number, cy: number, cz: number, ry: number, rx: number, s: number): void {
    bx = cx
    by = cy
    bz = cz
    sc = s
    const cY = Math.cos(ry)
    const sY = Math.sin(ry)
    const cX = Math.cos(rx)
    const sX = Math.sin(rx)
    ux = cY
    uy = 0
    uz = -sY
    vx = sY * sX
    vy = cX
    vz = cY * sX
    wx = sY * cX
    wy = -sX
    wz = cY * cX
  }

  function put(lx: number, ly: number, lz: number, r: number, g: number, b: number, ph: number): void {
    const i3 = vc * 3
    rp[i3] = bx + (ux * lx + vx * ly + wx * lz) * sc
    rp[i3 + 1] = by + (uy * lx + vy * ly + wy * lz) * sc
    rp[i3 + 2] = bz + (uz * lx + vz * ly + wz * lz) * sc
    rc[i3] = r
    rc[i3 + 1] = g
    rc[i3 + 2] = b
    rph[vc] = ph
    vc++
  }

  function tri(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    x3: number,
    y3: number,
    z3: number,
    c: THREE.Color,
    gain: number,
    ph: number,
  ): void {
    const r = c.r * gain
    const g = c.g * gain
    const b = c.b * gain
    put(x1, y1, z1, r, g, b, ph)
    put(x2, y2, z2, r, g, b, ph)
    put(x3, y3, z3, r, g, b, ph)
  }

  function quad(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    x3: number,
    y3: number,
    z3: number,
    x4: number,
    y4: number,
    z4: number,
    c: THREE.Color,
    gain: number,
    ph: number,
  ): void {
    tri(x1, y1, z1, x2, y2, z2, x3, y3, z3, c, gain, ph)
    tri(x1, y1, z1, x3, y3, z3, x4, y4, z4, c, gain, ph)
  }

  /** 发光八面菱星（琉璃星珠）：8 △，呼吸 + 自转。 */
  function gem(cx: number, cy: number, cz: number, s: number, ry: number, ph: number): void {
    frame(cx, cy, cz, ry, 0, s)
    const h = 1.45
    for (let k = 0; k < 4; k++) {
      const a0 = (k / 4) * TAU
      const a1 = ((k + 1) / 4) * TAU
      const x0 = Math.cos(a0)
      const z0 = Math.sin(a0)
      const x1 = Math.cos(a1)
      const z1 = Math.sin(a1)
      tri(0, h, 0, x0, 0, z0, x1, 0, z1, k % 2 === 0 ? cAmber : cJade, 0.58, ph)
      tri(0, -h, 0, x1, 0, z1, x0, 0, z0, k % 2 === 0 ? cGold : cJade, 0.5, ph)
    }
  }

  /** 双层旋转发光金环（祥云金灯环）：2 × seg × 2 △。 */
  function ringPair(cx: number, cy: number, cz: number, R: number, t: number, ph: number): void {
    for (let layer = 0; layer < 2; layer++) {
      const rr = layer === 0 ? R : R * 0.78
      const w = layer === 0 ? 0.11 : 0.08
      frame(cx, cy, cz, layer === 0 ? t * 1.1 : -t * 0.85, layer === 0 ? 0.5 : -0.62, 1)
      for (let k = 0; k < RING_SEG; k++) {
        const a0 = (k / RING_SEG) * TAU
        const a1 = ((k + 1) / RING_SEG) * TAU
        const c0 = Math.cos(a0)
        const s0 = Math.sin(a0)
        const c1 = Math.cos(a1)
        const s1 = Math.sin(a1)
        const c = k % 2 === 0 ? cGoldB : cLamp
        quad(
          (rr - w) * c0,
          0,
          (rr - w) * s0,
          (rr + w) * c0,
          0,
          (rr + w) * s0,
          (rr + w) * c1,
          0,
          (rr + w) * s1,
          (rr - w) * c1,
          0,
          (rr - w) * s1,
          c,
          1.05,
          ph + k / RING_SEG,
        )
      }
    }
  }

  /** 旋转金色星芒光环（传说黄金飞鞋）：8 芒星扇 16 △ + 反转光环 + 中心小菱星。 */
  function slipperHalo(cx: number, cy: number, cz: number, t: number, ph: number): void {
    frame(cx, cy, cz, t * 1.6, 0.35, 1)
    const spikes = 8
    for (let k = 0; k < spikes; k++) {
      const ao = (k / spikes) * TAU
      const am = ((k + 0.5) / spikes) * TAU
      const an = ((k + 1) / spikes) * TAU
      const ox = Math.cos(ao) * 1.3
      const oz = Math.sin(ao) * 1.3
      const mx = Math.cos(am) * 0.55
      const mz = Math.sin(am) * 0.55
      const nx = Math.cos(an) * 1.3
      const nz = Math.sin(an) * 1.3
      tri(0, 0, 0, ox, 0, oz, mx, 0, mz, k % 2 === 0 ? cGold : cGoldB, 1.15, ph + k / spikes)
      tri(0, 0, 0, mx, 0, mz, nx, 0, nz, k % 2 === 0 ? cGoldB : cGold, 1.15, ph + k / spikes)
    }
    frame(cx, cy, cz, -t * 1.1, -0.3, 1)
    for (let k = 0; k < 16; k++) {
      const a0 = (k / 16) * TAU
      const a1 = ((k + 1) / 16) * TAU
      quad(
        1.42 * Math.cos(a0),
        0,
        1.42 * Math.sin(a0),
        1.56 * Math.cos(a0),
        0,
        1.56 * Math.sin(a0),
        1.56 * Math.cos(a1),
        0,
        1.56 * Math.sin(a1),
        1.42 * Math.cos(a1),
        0,
        1.42 * Math.sin(a1),
        cGoldB,
        0.95,
        ph + k / 16,
      )
    }
    gem(cx, cy, cz, 0.24, t * 2.2, ph)
  }

  /**
   * 3D 连续发光射线牡丹 / 垂柳礼花（复用 ringsMesh，0 新增 DC）：
   * 每枚已炸开礼花沿 18 条黄金角方向画细长流光彩带，内段暖白金 → 末段鎏金 / 青花宝石蓝交替，
   * 头尾双半径 + 重力下弯成垂柳弧，20 m 外一眼可辨硕大牡丹与垂柳形态。
   */
  function fwBeams(): void {
    frame(0, 0, 0, 0, 0, 1)
    for (let s = 0; s < SHELLS; s++) {
      const age = fwT - shAt[s] - RISE_S
      if (age < 0 || age > FW_BEAM_S) continue
      const cx = fwOx + shX[s]
      const cy = fwOy + shH[s]
      const cz = fwOz + shZ[s]
      const R = shR[s]
      const fade = age < 0.12 ? 1.2 : Math.max(0, 1 - (age - 0.12) / (FW_BEAM_S - 0.12))
      const hw = (0.19 + 0.08 * (1 - age / FW_BEAM_S)) * 0.5
      const a0 = age * 0.2
      const am = age * 0.62
      const r1 = R * (1 - Math.exp(-1.7 * age))
      const rm = R * (1 - Math.exp(-1.7 * am))
      const r0 = R * (1 - Math.exp(-1.7 * a0))
      const droop1 = -0.5 * FW_G * age * age
      const droopM = -0.5 * FW_G * am * am
      const droop0 = -0.5 * FW_G * a0 * a0
      const g0 = fade * 1.1
      const gm = fade * 1.02
      const g1 = fade * 0.9
      const tr = cFwTip.r * g0
      const tg = cFwTip.g * g0
      const tb = cFwTip.b * g0
      for (let r = 0; r < FW_BEAM_RAYS; r++) {
        const u = 1 - (2 * (r + 0.5)) / FW_BEAM_RAYS
        const a = r * 2.3999632 + s * 1.7
        const rr = Math.sqrt(Math.max(0, 1 - u * u))
        const dx = rr * Math.cos(a)
        const dy = u
        const dz = rr * Math.sin(a)
        let sx = dz
        let sz = -dx
        const sl = Math.hypot(sx, sz)
        if (sl < 1e-3) {
          sx = 1
          sz = 0
        } else {
          sx /= sl
          sz /= sl
        }
        const ox = sx * hw
        const oz = sz * hw
        const oxm = ox * 0.85
        const ozm = oz * 0.85
        const ox1 = ox * 0.45
        const oz1 = oz * 0.45
        const x0 = cx + dx * r0
        const y0 = cy + dy * r0 + droop0
        const z0 = cz + dz * r0
        const xm = cx + dx * rm
        const ym = cy + dy * rm + droopM
        const zm = cz + dz * rm
        const x1 = cx + dx * r1
        const y1 = cy + dy * r1 + droop1
        const z1 = cz + dz * r1
        const head = r % 2 === 0 ? cFwGold : cFwBlue
        const mr = head.r * gm
        const mg = head.g * gm
        const mb = head.b * gm
        const hr = cFwGold.r * g1
        const hg = cFwGold.g * g1
        const hb = cFwGold.b * g1
        const ph = (r * 0.618 + s * 0.37) % 1
        // 段 1（花芯 → 牡丹中弧）：暖白金 → 青花蓝 / 鎏金
        put(x0 - ox, y0, z0 - oz, tr, tg, tb, ph)
        put(x0 + ox, y0, z0 + oz, tr, tg, tb, ph)
        put(xm + oxm, ym, zm + ozm, mr, mg, mb, ph)
        put(x0 - ox, y0, z0 - oz, tr, tg, tb, ph)
        put(xm + oxm, ym, zm + ozm, mr, mg, mb, ph)
        put(xm - oxm, ym, zm - ozm, mr, mg, mb, ph)
        // 段 2（牡丹中弧 → 垂柳下垂尖）：自然下垂成真实垂柳礼花弧线
        put(xm - oxm, ym, zm - ozm, mr, mg, mb, ph)
        put(xm + oxm, ym, zm + ozm, mr, mg, mb, ph)
        put(x1 + ox1, y1, z1 + oz1, hr, hg, hb, ph)
        put(xm - oxm, ym, zm - ozm, mr, mg, mb, ph)
        put(x1 + ox1, y1, z1 + oz1, hr, hg, hb, ph)
        put(x1 - ox1, y1, z1 - oz1, hr, hg, hb, ph)
      }
    }
  }

  /** 皮肤实体光翼 / 风火轮：基向量直接取椅子世界朝向（x = right，y = up，z = dir）。 */
  function chairFrame(p: THREE.Vector3, right: THREE.Vector3, dir: THREE.Vector3): void {
    bx = p.x
    by = p.y
    bz = p.z
    sc = 1
    ux = right.x
    uy = right.y
    uz = right.z
    vx = 0
    vy = 1
    vz = 0
    wx = dir.x
    wy = dir.y
    wz = dir.z
  }

  function wings(t: number, right: THREE.Vector3, dir: THREE.Vector3, p: THREE.Vector3, phoenix: boolean): void {
    chairFrame(p, right, dir)
    const feathers = 4
    for (let side = -1; side <= 1; side += 2) {
      const flap = Math.sin(t * (phoenix ? 4.2 : 5.2) + side) * 0.13
      for (let f = 0; f < feathers; f++) {
        // phoenix：4 片后掠鎏金赤焰长凤羽，翼展 0.55..1.35 m、沿 -dir 舒展 0.55..2.3 m，9.6 m 环绕机位醒目
        const span = phoenix ? 0.55 + f * (0.8 / 3) : 0.5 + f * 0.3
        // 羽片整体沿 -dir 后移：局部 z ≤ -0.35，第一视角零遮挡
        const sweep = phoenix ? 0.55 + f * (1.75 / 3) : 0.6 + f * 0.24
        const lift = 0.08 + f * (phoenix ? 0.16 : 0.11) + flap
        const c = phoenix ? (f === 0 ? cPhGold : f === 1 ? cFlame : f === 2 ? cAmber : cFlame) : f < 2 ? cCyan : cWhite
        const w0 = phoenix ? 0.16 : 0.11
        quad(
          side * 0.32,
          0.06,
          -0.35,
          side * 0.32,
          0.06,
          -0.35 - w0,
          side * span,
          lift,
          -sweep - w0 * 0.5,
          side * span,
          lift,
          -sweep + w0 * 0.5,
          c,
          phoenix ? 0.58 : 0.42,
          f / feathers + (side > 0 ? 0.5 : 0),
        )
      }
    }
  }

  function nezhaWheels(t: number, right: THREE.Vector3, p: THREE.Vector3): void {
    for (let side = -1; side <= 1; side += 2) {
      const cx = p.x + right.x * 0.45 * side
      const cy = p.y - 0.55
      const cz = p.z + right.z * 0.45 * side
      frame(cx, cy, cz, t * 11 * side, 0, 1)
      for (let k = 0; k < WHEEL_SEG; k++) {
        const a0 = (k / WHEEL_SEG) * TAU
        const a1 = ((k + 1) / WHEEL_SEG) * TAU
        const c = k % 2 === 0 ? cNzGold : cNzFire
        quad(
          0.28 * Math.cos(a0),
          0,
          0.28 * Math.sin(a0),
          0.36 * Math.cos(a0),
          0,
          0.36 * Math.sin(a0),
          0.36 * Math.cos(a1),
          0,
          0.36 * Math.sin(a1),
          0.28 * Math.cos(a1),
          0,
          0.28 * Math.sin(a1),
          c,
          1.1,
          k / WHEEL_SEG,
        )
      }
      for (let k = 0; k < 6; k++) {
        const a0 = (k / 6) * TAU
        const am = ((k + 0.5) / 6) * TAU
        const a1 = ((k + 1) / 6) * TAU
        tri(
          0,
          0,
          0,
          0.24 * Math.cos(a0),
          0,
          0.24 * Math.sin(a0),
          0.1 * Math.cos(am),
          0,
          0.1 * Math.sin(am),
          cNzFire,
          0.9,
          k / 6,
        )
        tri(
          0,
          0,
          0,
          0.1 * Math.cos(am),
          0,
          0.1 * Math.sin(am),
          0.24 * Math.cos(a1),
          0,
          0.24 * Math.sin(a1),
          cNzGold,
          0.9,
          k / 6,
        )
      }
    }
  }

  function syncTargets(
    targets: readonly SkyTarget[],
    originX: number,
    originY: number,
    originZ: number,
    t: number,
    riding: boolean,
  ): void {
    if (!riding) {
      targetVerts = 0
      ringsMesh.visible = false
      return
    }
    vc = 0
    const n = Math.min(targets.length, MAX_TARGETS)
    for (let i = 0; i < n; i++) {
      const tg = targets[i]
      if (tg.hit === true) continue
      const cx = originX + tg.x
      const cy = originY + tg.y + Math.sin(t * 1.3 + i * 1.7) * 0.15
      const cz = originZ + tg.z
      const ph = (i * 0.618) % 1
      if (tg.kind === 'star') gem(cx, cy, cz, 0.24 * (1 + 0.1 * Math.sin(t * 2.2 + i)), t * 0.9 + i, ph)
      else if (tg.kind === 'ring') ringPair(cx, cy, cz, 0.95 * (1 + 0.05 * Math.sin(t * 1.8 + i)), t + i * 0.7, ph)
      else slipperHalo(cx, cy, cz, t + i * 0.9, ph)
    }
    targetVerts = vc
    ringsMesh.visible = vc > 0
  }

  // ── 皮肤拖尾发射 ──
  let skin: WingSkinId = 'standard'
  let emitAcc = 0

  function emitTrail(dt: number, t: number, opts: SwingVfxUpdate): void {
    const p = opts.chairWorldPos
    const dir = opts.chairWorldDir
    const right = opts.chairWorldRight
    if (!p || !dir || !right) return
    const sk = opts.skin
    // 速度门控：仅乘坐高速（swingSpeed > 0.22）发射椅后流光，停站 / 起步 / 平时一律 0 粒子
    const moveK = Math.max(0, Math.min(1, (opts.swingSpeed - 0.22) / 0.38))
    if (moveK <= 0) return
    const baseRate = sk === 'standard' ? 70 : sk === 'cloud' ? 110 : sk === 'phoenix' ? 72 : 130
    const rate = baseRate * moveK * (mobile ? 0.42 : 1) * (1 + opts.boost01 * 0.8) * (opts.fever ? 1.45 : 1)
    emitAcc += dt * rate
    let nEmit = Math.floor(emitAcc)
    emitAcc -= nEmit
    if (nEmit > 24) nEmit = 24
    for (let e = 0; e < nEmit; e++) {
      const j1 = rnd() - 0.5
      const j2 = rnd() - 0.5
      const j3 = rnd()
      if (sk === 'standard') {
        trail.spawn(
          p.x + j1 * 0.24,
          p.y + j2 * 0.3,
          p.z + j3 * 0.24 - 0.12,
          -dir.x * 0.6 + j1 * 0.4,
          0.25 + j2 * 0.3,
          -dir.z * 0.6 + j3 * 0.4,
          0.5 + j3 * 0.2,
          cSilver.r,
          cSilver.g,
          cSilver.b,
          2.2,
          1.2,
          -0.1,
          0,
        )
      } else if (sk === 'cloud') {
        const side = e % 2 === 0 ? 1 : -1
        const span = 0.5 + j3 * 0.9
        const c = e % 4 < 2 ? cCyan : cWhite
        trail.spawn(
          p.x + right.x * span * side - dir.x * 0.72,
          p.y + 0.12 + j3 * 0.4,
          p.z + right.z * span * side - dir.z * 0.72,
          -dir.x * 1.2 + right.x * side * 0.5,
          0.3 + j1 * 0.3,
          -dir.z * 1.2 + right.z * side * 0.5,
          0.62 + j3 * 0.2,
          c.r,
          c.g,
          c.b,
          2.6,
          1.4,
          -0.15,
          0,
        )
      } else if (sk === 'phoenix') {
        const layer = e % 3
        const c = layer === 0 ? cPhGold : layer === 1 ? cFlame : cAmber
        // 金红火星流光丝带：alpha 峰压至 0.42，椅背后方 0.72 m 生成，绝不糊脸爆白
        trail.spawn(
          p.x + right.x * j1 * 0.9 - dir.x * 0.72,
          p.y + j2 * 0.5 + 0.05,
          p.z + right.z * j1 * 0.9 - dir.z * 0.72,
          -dir.x * (1.4 + j3),
          0.35 + j2 * 0.4,
          -dir.z * (1.4 + j3),
          1.05 + j3 * 0.25,
          c.r * 0.42,
          c.g * 0.42,
          c.b * 0.42,
          layer === 0 ? 3.0 : 2.4,
          0.7,
          layer === 1 ? -0.45 : 0.25,
          layer === 2 ? 12 : 0,
        )
      } else {
        const side = e % 2 === 0 ? 1 : -1
        const a = t * 14 + j3 * TAU
        const ca = Math.cos(a) * 0.34
        const sa = Math.sin(a) * 0.34
        const c = e % 4 < 2 ? cNzGold : cNzFire
        trail.spawn(
          p.x + right.x * 0.45 * side + dir.x * (ca - 0.72),
          p.y - 0.55 + sa,
          p.z + right.z * 0.45 * side + dir.z * (ca - 0.72),
          -dir.x * 2.4 - dir.z * sa * 4,
          -0.4 + ca * 2,
          -dir.z * 2.4 + dir.x * sa * 4,
          0.4 + j3 * 0.2,
          c.r,
          c.g,
          c.b,
          2.4,
          1.6,
          1.5,
          18,
        )
      }
    }
  }

  function zeroFwTrails(): void {
    for (let i = 0; i < FW_TRAIL; i++) {
      const j = FW_OFF + i
      size[j] = 0
      col[j * 3] = 0
      col[j * 3 + 1] = 0
      col[j * 3 + 2] = 0
    }
  }

  function stepFireworks(dt: number): void {
    if (!fwActive) return
    fwT += dt
    if (fwT > FW_END) {
      fwActive = false
      zeroFwTrails()
      return
    }
    for (let s = 0; s < SHELLS; s++) {
      const lt = fwT - shAt[s]
      const base = FW_OFF + s * 3
      if (lt >= 0 && lt < RISE_S) {
        // 升空：头亮尾暗，ease-out 减速到炸点
        for (let i = 0; i < 3; i++) {
          const tt = Math.max(0, lt - i * 0.07)
          const kk = 1 - (1 - tt / RISE_S) ** 2
          const j = base + i
          pos[j * 3] = fwOx + shX[s] + Math.sin(tt * 9 + s) * 0.15
          pos[j * 3 + 1] = fwOy + 1 + (shH[s] - 1) * kk
          pos[j * 3 + 2] = fwOz + shZ[s]
          const a = (1 - i / 3) * 0.9
          col[j * 3] = a
          col[j * 3 + 1] = 0.82 * a
          col[j * 3 + 2] = 0.55 * a
          size[j] = i === 0 ? 4.5 : 3 * (1 - i / 3)
        }
      } else {
        for (let i = 0; i < 3; i++) {
          const j = base + i
          size[j] = 0
          col[j * 3] = 0
          col[j * 3 + 1] = 0
          col[j * 3 + 2] = 0
        }
        if (lt >= RISE_S && shDone[s] === 0) {
          shDone[s] = 1
          fwShellBurst(s)
        }
      }
    }
  }

  function update(opts: SwingVfxUpdate): void {
    const {dt, t, night} = opts
    mat.uniforms.uTime.value = t
    mat.uniforms.uLit.value = night
    ringsMat.uniforms.uTime.value = t
    ringsMat.uniforms.uLit.value = night
    skin = opts.skin

    if (opts.riding) emitTrail(dt, t, opts)
    else emitAcc = 0
    trail.step(dt, t, pos, col, size, TRAIL_OFF)
    burst.step(dt, t, pos, col, size, BURST_OFF)
    stepFireworks(dt)
    fwSpark.step(dt, t, pos, col, size, FW_SPARK_OFF)

    const active = trail.alive > 0 || burst.alive > 0 || fwSpark.alive > 0 || fwActive
    points.visible = active
    if (points.visible) {
      posA.needsUpdate = true
      colA.needsUpdate = true
      sizeA.needsUpdate = true
    }

    if (opts.riding || fwActive) {
      vc = opts.riding ? targetVerts : 0
      if (opts.riding) {
        const p = opts.chairWorldPos
        const dir = opts.chairWorldDir
        const right = opts.chairWorldRight
        if (p && dir && right) {
          if (skin === 'cloud') wings(t, right, dir, p, false)
          else if (skin === 'phoenix') wings(t, right, dir, p, true)
          else if (skin === 'nezha') nezhaWheels(t, right, p)
        }
      }
      if (fwActive) fwBeams()
      ringsGeo.setDrawRange(0, vc)
      rpA.needsUpdate = true
      rcA.needsUpdate = true
      rphA.needsUpdate = true
      ringsMesh.visible = vc > 0
    } else {
      ringsMesh.visible = false
    }
  }

  function reset(): void {
    trail.clear(col, size, TRAIL_OFF)
    burst.clear(col, size, BURST_OFF)
    fwSpark.clear(col, size, FW_SPARK_OFF)
    zeroFwTrails()
    fwActive = false
    fwT = 0
    emitAcc = 0
    targetVerts = 0
    vc = 0
    ringsGeo.setDrawRange(0, 0)
    points.visible = false
    ringsMesh.visible = false
    skin = 'standard'
    posA.needsUpdate = true
    colA.needsUpdate = true
    sizeA.needsUpdate = true
  }

  return {
    group,
    get tri(): number {
      return ringsMesh.visible ? Math.round(vc / 3) : 0
    },
    setSkin(s: WingSkinId): void {
      skin = s
    },
    launchFirework,
    burstAt,
    syncTargets,
    update,
    reset,
    dispose(): void {
      disposeTree(group)
    },
  }
}
