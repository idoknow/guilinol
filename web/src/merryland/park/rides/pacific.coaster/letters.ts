/**
 * 神秘单词 3D 灯泡字牌 + 车速风线（共 2 DC、约 300 三角；不在车上整组隐藏 0 DC）。
 *
 * - 字牌：乐园跑马灯招牌。深海蓝圆角牌（1 DC）+ 灯泡（与风线共用一个加色 InstancedMesh，1 DC）：
 *   字母灯泡按 5×7 笔画沿线排布，弹出时顺笔画逐颗点亮、外框灯泡跑马；消失时灯泡四散、牌面翻缩。
 *   落点：弹出瞬间按当时相机（自由视角也算）把 word.ts 给的 side / u / v 换算到视野内，距眼 10 m，
 *   高度约占画面 1/5（竖屏按宽度收）；之后挂在车头坐标系里随车走，并以 1.8 /s 缓追相机锚点——
 *   有惯性摆动、但始终留在视野里。
 * - 风线：车头坐标系里沿前进方向的细长光丝，相对车厢以车速后掠（= 静止空气的视差），
 *   45 km/h 起渐显、100 km/h 满；与字牌灯泡同一实例网格。
 * 全部矩阵在园区根局部（fxGroup）里由 CPU 合成，每帧一次上传。
 */
import * as THREE from 'three'
import type { LiveLetter, Mat4Like } from './gameplay.ts'
import type { LetterSlot } from './word.ts'

// ── 5×7 笔画字库（x 0..4、y 0..6 向上）：曲线用切角折线近似，灯泡沿线排 ──
type Stroke = readonly (readonly [number, number])[]
const O_RING: Stroke = [[1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 1], [3, 0], [1, 0]]
const P_BOWL: Stroke = [[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]]
export const GLYPHS: Readonly<Record<string, readonly Stroke[]>> = {
  A: [[[0, 0], [0, 4.5], [2, 6], [4, 4.5], [4, 0]], [[0, 2.5], [4, 2.5]]],
  B: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [0, 0]]],
  C: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1]]],
  D: [[[0, 0], [0, 6], [2.5, 6], [4, 4.5], [4, 1.5], [2.5, 0], [0, 0]]],
  E: [[[4, 6], [0, 6], [0, 0], [4, 0]], [[0, 3], [3, 3]]],
  F: [[[4, 6], [0, 6], [0, 0]], [[0, 3], [3, 3]]],
  G: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 3], [2, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[1, 6], [3, 6]], [[2, 6], [2, 0]], [[1, 0], [3, 0]]],
  J: [[[1, 6], [4, 6]], [[3, 6], [3, 1], [2, 0], [1, 0], [0, 1]]],
  K: [[[0, 0], [0, 6]], [[4, 6], [0, 2.5]], [[1.2, 3.5], [4, 0]]],
  L: [[[0, 6], [0, 0], [4, 0]]],
  M: [[[0, 0], [0, 6], [2, 3.5], [4, 6], [4, 0]]],
  N: [[[0, 0], [0, 6], [4, 0], [4, 6]]],
  O: [O_RING],
  P: [P_BOWL],
  Q: [O_RING, [[2.5, 1.5], [4, 0]]],
  R: [P_BOWL, [[2, 3], [4, 0]]],
  S: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 4], [1, 3], [3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  T: [[[0, 6], [4, 6]], [[2, 6], [2, 0]]],
  U: [[[0, 6], [0, 1], [1, 0], [3, 0], [4, 1], [4, 6]]],
  V: [[[0, 6], [2, 0], [4, 6]]],
  W: [[[0, 6], [1, 0], [2, 4], [3, 0], [4, 6]]],
  X: [[[0, 6], [4, 0]], [[4, 6], [0, 0]]],
  Y: [[[0, 6], [2, 3]], [[4, 6], [2, 3], [2, 0]]],
  Z: [[[0, 6], [4, 6], [0, 0], [4, 0]]],
}

const STEP = 0.74
/** 沿笔画等距取灯泡位（网格单位），按书写顺序；与已有灯泡太近（< 0.5 步）的去重。 */
export function glyphBulbs(ch: string): [number, number][] {
  const strokes = GLYPHS[ch] ?? []
  const out: [number, number][] = []
  const push = (x: number, y: number): void => {
    for (const [px, py] of out) if (Math.hypot(px - x, py - y) < STEP * 0.5) return
    out.push([x, y])
  }
  for (const st of strokes) {
    push(st[0][0], st[0][1])
    for (let i = 1; i < st.length; i++) {
      const [ax, ay] = st[i - 1]
      const [bx, by] = st[i]
      const len = Math.hypot(bx - ax, by - ay)
      const n = Math.max(1, Math.round(len / STEP))
      for (let k = 1; k <= n; k++) push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n)
    }
  }
  return out
}

// ── 牌面尺寸（以牌高 = 1 为单位） ──
export const BOARD_W = 0.82
const BOARD_H = 1
const BOARD_D = 0.07
const CELL = 0.1
// 光晕互相叠成连续发光笔画，白热芯仍一颗颗可辨
const BULB = 0.17
const RIM_BULB = 0.085
const RIM_N = 26
const GLYPH_MAX = 40
const STREAK_N = 40
const STREAK_N_MOBILE = 24
/** 距眼（m）与画面占比。 */
export const SIGN_DIST = 10
const FOLLOW = 3.2
/** 方向最多落后视线 0.12 rad（约 7°）：高速翻转也留在画面里 */
const LAG_MAX = 0.12

export interface CamPose {
  /** 园区根局部。 */
  pos: THREE.Vector3
  quat: THREE.Quaternion
  fovDeg: number
  aspect: number
}

/** 视野落点（NDC）与牌高占画面比例：竖屏按宽度收，左右各留边、不压正中轨道。 */
export function signNdc(slot: Pick<LetterSlot, 'side' | 'u' | 'v'>, aspect: number): { nx: number; ny: number; hf: number } {
  const hf = Math.min(0.2, (0.34 * aspect) / BOARD_W)
  const halfW = (hf * BOARD_W) / aspect
  let xlo = 0.12 + halfW
  // 边缘留出缓追限角（LAG_MAX）的余量
  let xhi = 0.84 - halfW
  if (xhi < xlo) xlo = xhi = (xlo + xhi) / 2
  const ylo = -0.06 + hf
  const yhi = 0.76 - hf
  return { nx: slot.side * (xlo + (xhi - xlo) * slot.u), ny: ylo + (yhi - ylo) * slot.v, hf }
}

export interface CoasterLetterSign {
  readonly group: THREE.Group
  readonly tri: number
  /** 本趟字母落点表（null = 收起）。 */
  setPlan(letters: readonly LetterSlot[] | null): void
  /** 每帧：car = 车头姿态（园区根局部）；live = 当前字母；speedKmh 驱动风线。返回 true = 这一帧字母开始碎散（宿主放光点）。 */
  update(dt: number, t: number, car: Mat4Like | null, cam: CamPose | null, live: LiveLetter | null, speedKmh: number, night: number): boolean
  /** 字牌中心（园区根局部）。 */
  readonly center: THREE.Vector3
  dispose(): void
}

function glowTexture(): THREE.DataTexture {
  const N = 32
  const data = new Uint8Array(N * N * 4)
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const r = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2)
      const core = Math.max(0, 1 - r / 0.32)
      const halo = Math.max(0, 1 - r) ** 2.2
      const a = Math.min(1, core * 0.9 + halo * 0.75)
      const i = (y * N + x) * 4
      // 白热芯 → 暖色晕（颜色再乘实例色）
      data[i] = 255
      data[i + 1] = Math.round(255 * (0.82 + 0.18 * core))
      data[i + 2] = Math.round(255 * (0.6 + 0.4 * core))
      data[i + 3] = Math.round(255 * a)
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

function boardGeometry(): THREE.BufferGeometry {
  const w = BOARD_W / 2
  const h = BOARD_H / 2
  const r = 0.1
  const s = new THREE.Shape()
  s.moveTo(-w + r, -h)
  s.lineTo(w - r, -h)
  s.quadraticCurveTo(w, -h, w, -h + r)
  s.lineTo(w, h - r)
  s.quadraticCurveTo(w, h, w - r, h)
  s.lineTo(-w + r, h)
  s.quadraticCurveTo(-w, h, -w, h - r)
  s.lineTo(-w, -h + r)
  s.quadraticCurveTo(-w, -h, -w + r, -h)
  const g = new THREE.ExtrudeGeometry(s, { depth: BOARD_D, bevelEnabled: false, curveSegments: 3 })
  g.translate(0, 0, -BOARD_D)
  g.deleteAttribute('uv')
  return g
}

/** 外框跑马灯泡位（牌面内缩 0.055，按周长等距）。 */
function rimBulbs(): [number, number][] {
  const w = BOARD_W / 2 - 0.055
  const h = BOARD_H / 2 - 0.055
  const per = 4 * (w + h)
  const out: [number, number][] = []
  for (let i = 0; i < RIM_N; i++) {
    let d = (i / RIM_N) * per
    if (d < 2 * w) out.push([-w + d, h])
    else if ((d -= 2 * w) < 2 * h) out.push([w, h - d])
    else if ((d -= 2 * h) < 2 * w) out.push([w - d, -h])
    else out.push([-w, -h + (d - 2 * w)])
  }
  return out
}

const easeOutBack = (x: number): number => {
  const c = 1.9
  const u = x - 1
  return 1 + (c + 1) * u * u * u + c * u * u
}

export function createCoasterLetterSign(mobile: boolean): CoasterLetterSign {
  const group = new THREE.Group()
  group.name = 'pacific.coaster-word'
  group.visible = false
  group.userData.mldKeep = true

  const boardMat = new THREE.MeshStandardMaterial({ color: 0x16244c, roughness: 0.55, metalness: 0.15, emissive: 0x142144, emissiveIntensity: 0.8 })
  const board = new THREE.Mesh(boardGeometry(), boardMat)
  board.matrixAutoUpdate = false
  board.frustumCulled = false
  board.visible = false
  board.userData.mldFx = true // 动态牌：不进远景代理烘焙

  const streakN = mobile ? STREAK_N_MOBILE : STREAK_N
  const glowN = GLYPH_MAX + RIM_N + streakN
  const tex = glowTexture()
  const glowMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  })
  const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowMat, glowN)
  glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  glow.frustumCulled = false
  glow.renderOrder = 3
  // 字母灯泡是玩法信息：加色混合也不让降档 fxCut 藏掉
  glow.userData.mldKeep = true
  glow.count = 0
  const black = new THREE.Color(0, 0, 0)
  for (let i = 0; i < glowN; i++) glow.setColorAt(i, black)
  group.add(board, glow)

  const rim = rimBulbs()
  let plan: readonly LetterSlot[] | null = null
  let cur = -1
  let bulbs: [number, number][] = []
  let size = 1
  let prevPhase = ''
  const off = new THREE.Vector3()
  const dir = new THREE.Vector3(0, 0, -1)
  const center = new THREE.Vector3()
  const carM = new THREE.Matrix4()
  const signM = new THREE.Matrix4()
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const sway = new THREE.Quaternion()
  const e = new THREE.Euler()
  const v = new THREE.Vector3()
  const sc = new THREE.Vector3()
  const col = new THREE.Color()
  const base = new THREE.Matrix4().makeRotationX(-Math.PI / 2)

  // 风线参数（固定种子，纯视觉）
  const streaks = Array.from({ length: streakN }, (_, i) => {
    const h = (k: number): number => {
      const x = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453
      return x - Math.floor(x)
    }
    // 角度避开正下方（车厢 / 轨道）：−40° .. 220°
    return { th: (-40 + 260 * h(1)) * (Math.PI / 180), r: 1.5 + 4.2 * h(2), ph: h(3), mul: 0.8 + 0.5 * h(4), w: 0.022 + 0.03 * h(5) }
  })
  const EYE_Y = 1.56
  const EYE_Z = 1.56
  const Z_FAR = 28
  const SPAN = 36

  const writeStreaks = (start: number, t: number, kmh: number): number => {
    const level = Math.min(1, Math.max(0, (kmh - 45) / 55))
    if (level <= 0.01) return start
    const vms = kmh / 3.6
    const len = Math.min(3.4, Math.max(0.7, vms * 0.11))
    let n = start
    for (const s of streaks) {
      const z = Z_FAR - ((s.ph * SPAN + t * vms * s.mul) % SPAN)
      const zc = EYE_Z + z
      const ends = Math.min(1, (Z_FAR - z) / 6) * Math.min(1, (z + 8) / 5)
      if (ends <= 0) continue
      const x = Math.cos(s.th) * s.r
      const y = EYE_Y + Math.sin(s.th) * s.r
      m.makeRotationZ(s.th + Math.PI / 2)
      m.multiply(base)
      m.scale(sc.set(s.w * (1 + level * 0.6), len * s.mul, 1))
      m.setPosition(x, y, zc)
      m.premultiply(carM)
      glow.setMatrixAt(n, m)
      const a = level * ends * 0.5
      col.setRGB(0.62 * a, 0.86 * a, a)
      glow.setColorAt(n, col)
      n++
    }
    return n
  }

  const spawn = (i: number, cam: CamPose): void => {
    const slot = plan?.[i]
    if (!slot) return
    cur = i
    bulbs = glyphBulbs(slot.char).slice(0, GLYPH_MAX)
    const { nx, ny, hf } = signNdc(slot, cam.aspect)
    const tanY = Math.tan((cam.fovDeg * Math.PI) / 360)
    const tanX = tanY * cam.aspect
    // 相机系方向（单位向量）：牌永远在这条视线上、离眼 SIGN_DIST
    off.set(nx * tanX, ny * tanY, -1).normalize()
    size = 2 * hf * tanY * SIGN_DIST
    dir.copy(off).applyQuaternion(cam.quat)
  }

  const hideAll = (): void => {
    group.visible = false
    board.visible = false
    glow.count = 0
    cur = -1
    prevPhase = ''
  }

  return {
    group,
    get tri() {
      return (board.visible ? (board.geometry.index ? board.geometry.index.count : board.geometry.attributes.position.count) / 3 : 0) + glow.count * 2
    },
    center,
    setPlan(p) {
      plan = p
      hideAll()
    },
    update(dt, t, car, cam, live, speedKmh, night) {
      if (!car || !plan) {
        hideAll()
        return false
      }
      const ce = carM.elements
      for (let i = 0; i < 16; i++) ce[i] = car[i]
      let n = 0
      let burst = false
      if (live && cam) {
        if (live.index !== cur) spawn(live.index, cam)
        // 方向缓追（球面上插值，不穿镜头）+ 限角：有惯性、永不出画
        v.copy(off).applyQuaternion(cam.quat)
        dir.lerp(v, 1 - Math.exp(-Math.max(0, dt) * FOLLOW)).normalize()
        const lag = dir.angleTo(v)
        if (lag > LAG_MAX) dir.lerp(v, 1 - LAG_MAX / lag).normalize()
        center.copy(dir).multiplyScalar(SIGN_DIST).add(cam.pos)
        const ph = live.phase
        const k = live.k
        if (ph === 'out' && prevPhase !== 'out') burst = true
        prevPhase = ph
        // 朝向 = 相机朝向（牌面正对镜头）+ 轻摆
        const sw = ph === 'out' ? k * k * 1.6 : 0
        e.set(Math.sin(t * 1.7 + cur) * 0.05, Math.sin(t * 1.3 + cur * 2) * 0.08 + sw, Math.sin(t * 2.1 + cur) * 0.04 - sw * 0.4)
        q.copy(cam.quat).multiply(sway.setFromEuler(e))
        const pop = ph === 'in' ? Math.max(0.001, easeOutBack(k)) : ph === 'out' ? Math.max(0.001, (1 - k) ** 0.8) : 1
        signM.compose(center, q, sc.setScalar(size))
        board.matrix.copy(signM).multiply(m.makeScale(pop, pop, pop))
        board.matrixWorldNeedsUpdate = true
        board.visible = true
        // 白天别成黑洞：自发光托住深海蓝；夜里压一点让灯泡更跳
        boardMat.emissiveIntensity = 0.85 - 0.3 * night
        // 字母灯泡：弹出时顺笔画逐颗点亮；停留时微闪；消失时四散后熄
        const total = bulbs.length
        const lit = ph === 'in' ? k * 1.35 : 1.35
        const fade = ph === 'out' ? (1 - k) ** 1.5 : 1
        const warm = 1.15 + 0.35 * night
        for (let i = 0; i < total; i++) {
          if (i / total > lit) continue
          const [gx, gy] = bulbs[i]
          let bx = (gx - 2) * CELL
          let by = (gy - 3) * CELL - 0.02
          let bz = 0.012
          let bs = BULB
          if (ph === 'out') {
            const a = Math.atan2(by, bx) + i * 0.7
            const d = k * k * 0.9
            bx += Math.cos(a) * d
            by += Math.sin(a) * d
            bz += k * 0.5
            bs *= 1 - k * 0.5
          }
          const tw = ph === 'hold' ? 0.86 + 0.14 * Math.sin(t * 11 + i * 1.9) : 1
          m.makeScale(bs * pop, bs * pop, 1)
          m.setPosition(bx * pop, by * pop, bz)
          m.premultiply(signM)
          glow.setMatrixAt(n, m)
          const a = tw * fade * warm
          col.setRGB(1.0 * a, 0.84 * a, 0.5 * a)
          glow.setColorAt(n, col)
          n++
        }
        // 外框跑马：红 / 奶白交替，三格一组流动
        const step = Math.floor(t * 9)
        for (let i = 0; i < rim.length; i++) {
          const [rx, ry] = rim[i]
          const on = (i + step) % 3 === 0
          const a = (on ? 1 : 0.32) * fade * (ph === 'in' ? Math.min(1, k * 2) : 1) * (0.95 + 0.3 * night)
          m.makeScale(RIM_BULB * pop, RIM_BULB * pop, 1)
          m.setPosition(rx * pop, ry * pop, 0.01)
          m.premultiply(signM)
          glow.setMatrixAt(n, m)
          if (i % 2 === 0) col.setRGB(1.0 * a, 0.36 * a, 0.24 * a)
          else col.setRGB(1.0 * a, 0.9 * a, 0.68 * a)
          glow.setColorAt(n, col)
          n++
        }
      } else {
        board.visible = false
        cur = -1
        prevPhase = ''
      }
      n = writeStreaks(n, t, speedKmh)
      glow.count = n
      group.visible = n > 0 || board.visible
      if (n > 0) {
        glow.instanceMatrix.needsUpdate = true
        if (glow.instanceColor) glow.instanceColor.needsUpdate = true
      }
      return burst
    },
    dispose() {
      group.removeFromParent()
      board.geometry.dispose()
      boardMat.dispose()
      glow.geometry.dispose()
      glowMat.dispose()
      tex.dispose()
      glow.dispose()
    },
  }
}
