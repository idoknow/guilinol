/**
 * 飞艇冲浪拾珠的场景件（three）。一个网格、一份 ctx.toon 自发光变体（自发光 = 顶点色），1 DC：
 * - 珍珠：三阶珠宝级顶点色渐变 + 平滑球心法线（normal 南海月珠 / gold 鎏金龙珠 1.16× / relic 星潮秘宝珠 1.28×）。
 *   桌面普通珠下铺浅水纹；金珠外圈悬浮倾斜鎏金宽环（t × 2.4 绕珠旋转）；秘宝珠双交叉鎏金宽环 +
 *   珠顶上方 0.38 m 悬浮低矮菱形钻石晶冠（高 0.26 m / 半径 0.14 m，柔和上下浮动，不做冲天光柱）。
 *   移动档只给稀有珠 6 段光环、秘宝珠晶冠，远距辨识度不丢。被拾走那一下：瞬间胀大 1.55× 爆金闪，
 *   沿高抛物线飞进匾上对应那盏灯（0.45 s），外环 / 晶冠在原处向外扩散消散。
 * - 灯格匾：珐琅深蓝底 + 抛光黄铜框 + 朱砂达标印，挂在乘坐相机左下（更靠左下角，完全让开前景河道）。
 *   每颗珠一盏灯，珠子飞到才亮；FEVER 期间匾框闪烁炽金，全船够数后整框恒亮暖金。顶点按 plaqueMatrix 逐帧变换。
 * - 水门：喷流起点统一到 stage.ts 双龙吐水嘴（WATER_Y + 2.72），够数时两股水从龙口交叉拱过船顶
 *   （翡翠青 / 冰白 / 暖金三色水珠，拱高 2.75 m，drawRange 收放），不再另建浮空喷嘴。
 * 不在本项目乘坐段整网格隐藏（0 DC / 0△）。坐标 = 园区 root 局部（与 surfPose 同系）。
 * 面数（hud-view.test.mjs 硬闸）：桌面 1504△ ≤ 2000、移动 824△ ≤ 1000。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { WATER_Y } from '../../terrain.ts'
import { pearlRarity, sample, worldOf, type Haul, type Pearl, type PearlRarity, type Route } from './haul.ts'
import { PEARL_Y } from './route.ts'

/** 三阶珠宝渐变 [顶, 腰, 底] 与显示倍率。 */
const PEARL_C: Readonly<Record<PearlRarity, readonly [number, number, number]>> = {
  normal: [0xfffef8, 0xc9f0e8, 0xe8c88c],
  gold: [0xfff7c8, 0xffd04a, 0xd87a1c],
  relic: [0xffffff, 0x68f0d8, 0xffcf4a],
}
const PEARL_S: Readonly<Record<PearlRarity, number>> = { normal: 1, gold: 1.16, relic: 1.28 }
/** 拾到那一下的金闪。 */
const PEARL_POP = 0xffe08a
const RIPPLE = 0xc8ece7
const HALO_GOLD = 0xffd95e
const HALO_RELIC = 0xffec8c
const CROWN_LO = 0xffcf4a
const CROWN_HI = 0x68f0d8
const BOARD = 0x1c2b55
const TRIM = 0xcfa14a
const TRIM_LIT = 0xffd27a
const TRIM_FEVER = 0xffe37a
const SOCKET_GOAL = 0x5a2418
const SOCKET_BONUS = 0x2c241e
const MINE = 0xffc94a
const CREW = 0xf2ead6
const FLASH = 0xffffff
const FLAG = 0xcf3a2b
const DROP = [0x88f2e8, 0xf4fcff, 0xffe296] as const

/**
 * 匾心（相机系：看 −z、+x 右、+y 上）：偏左 x、偏下 y、前距 d，匾面正对眼再侧转 ry 露出厚度。
 * 更精巧、更靠左下角，完全让开前景河道；柄长 post 伸出画面下沿。
 */
const PLAQUE = { x: -0.88, y: -0.64, d: 1.84, ry: 0.24, w: 0.56, perRow: 9, row: 0.068, lampH: 0.044, post: 0.65 } as const
/** 珠的显示半径（拾取判定仍按 haul.ts PEARL_R）、球心离水面、起伏幅度；每档球面分段；水纹内外径。 */
const VIS_R = 0.17
const FLOAT_Y = 0.1
const BOB = 0.04
const SEG = { desktop: [6, 4], mobile: [5, 3] } as const
const RING = { desktop: [0.22, 0.29], mobile: null } as const
/** 拾到后珠子飞进匾上那盏灯（秒）；灯在珠子到时白闪放大（秒）。 */
const FLY_T = 0.45
const FLASH_T = 0.4
/** 水门：嘴离航线中心、出水高（与 stage.ts 双龙吐水嘴齐平）、拱高、每股水珠数。 */
const ARCH = { off: 1.42, base: 2.72, top: 2.75 } as const
const DROPS = { desktop: 14, mobile: 8 } as const

export interface HaulView {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  /** plaque = 灯格匾的世界矩阵（plaqueMatrix）。 */
  update(h: Haul, plaque: THREE.Matrix4, t: number): void
  hide(): void
  dispose(): void
}

const _q = new THREE.Quaternion()
const _eu = new THREE.Euler(0, 0, 0, 'YXZ')
const _p = new THREE.Vector3()
const _up = new THREE.Vector3()
const _ry = new THREE.Matrix4()
const _sc = new THREE.Matrix4()

/** 灯格匾的世界矩阵：按乘坐相机（眼位 eye、朝向 dir，同 ride-camera 第一视角的 yaw / pitch、无滚转）挂在相机系 PLAQUE 处。
 * 窄屏（如 390×844 竖屏）按 62° 垂直 FOV 的水平可视半宽夹紧匾位并缩小，保证整匾落在左下视口内。 */
export function plaqueMatrix(eye: THREE.Vector3, dir: THREE.Vector3, out: THREE.Matrix4): THREE.Matrix4 {
  _eu.set(Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), Math.atan2(-dir.x, -dir.z), 0)
  _q.setFromEuler(_eu)
  const aspect = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerWidth / window.innerHeight : 16 / 9
  const halfW = PLAQUE.d * Math.tan((31 * Math.PI) / 180) * aspect
  const px = Math.max(PLAQUE.x, -(halfW - 0.24))
  const s = aspect < 0.8 ? 0.72 : 1
  _p.set(px, PLAQUE.y, -PLAQUE.d).applyQuaternion(_q).add(eye)
  _up.set(0, 1, 0).applyQuaternion(_q)
  // lookAt：局部 +z 由眼指向匾，匾面（局部 −z）正对眼
  out.lookAt(_p, eye, _up).multiply(_ry.makeRotationY(PLAQUE.ry))
  if (s !== 1) out.multiply(_sc.makeScale(s, s, s))
  return out.setPosition(_p)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** 悬浮光环：绕珠心旋转的倾斜细环（RingGeometry 在 XY 平面，先绕 X 倾 tilt 再绕 Y 转）。 */
interface Halo {
  readonly i: number
  readonly v0: number
  readonly cnt: number
  readonly cosT: number
  readonly sinT: number
  readonly dir: number
  readonly phase: number
}
/** 秘宝珠晶冠：低矮菱形钻石（8 经 2 纬低段球 = 双八棱锥，16 △，平滑法线），悬停在珠顶上方 hover 米，柔和上下浮动。 */
interface Crown {
  readonly i: number
  readonly v0: number
  readonly cnt: number
}
const CROWN = { r: 0.14, hh: 0.13, hover: 0.38 } as const

export function createHaulView(ctx: ModCtx, route: Route, pearls: readonly Pearl[], target: number): HaulView {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const n = pearls.length
  const rarity = pearls.map((_, i) => pearlRarity(i, n))

  // ── 珍珠（世界坐标，三阶倍率烘进几何）──
  const pearl0 = vcount(bucket)
  const centers: number[] = []
  const baseY = PEARL_Y - 0.06 + FLOAT_Y
  const [sw, sh] = SEG[ctx.tier]
  for (let i = 0; i < n; i++) {
    const p = pearls[i]!
    const [x, z] = worldOf(route, p.s, p.lat)
    centers.push(x, baseY, z)
    k.ball(PEARL_C[rarity[i]!][1], VIS_R * PEARL_S[rarity[i]!], x, baseY, z, sw, sh)
  }
  const perPearl = n ? (vcount(bucket) - pearl0) / n : 0

  // ── 水纹（桌面档普通珠）：每颗珠下一圈扁环 ──
  const ring0 = vcount(bucket)
  const ringR = RING[ctx.tier]
  const ringY = PEARL_Y - 0.06 + 0.03
  const rippleIdx: number[] = []
  if (ringR) {
    for (let i = 0; i < n; i++) {
      if (rarity[i] !== 'normal') continue
      rippleIdx.push(i)
      k.geo(RIPPLE, new THREE.RingGeometry(ringR[0], ringR[1], 6, 1).rotateX(-Math.PI / 2), centers[i * 3]!, ringY, centers[i * 3 + 2]!)
    }
  }
  const perRing = rippleIdx.length ? (vcount(bucket) - ring0) / rippleIdx.length : 0

  // ── 稀有珠光环 / 晶冠 ──
  const halo0 = vcount(bucket)
  const halos: Halo[] = []
  const addHalo = (i: number, r0: number, r1: number, seg: number, tilt: number, dir: number, phase: number, color: number) => {
    const v0 = vcount(bucket)
    k.geo(color, new THREE.RingGeometry(r0, r1, seg, 1), centers[i * 3]!, baseY, centers[i * 3 + 2]!)
    halos.push({ i, v0, cnt: vcount(bucket) - v0, cosT: Math.cos(tilt), sinT: Math.sin(tilt), dir, phase })
  }
  for (let i = 0; i < n; i++) {
    const r = rarity[i]!
    if (r === 'normal') continue
    if (mobile) addHalo(i, r === 'gold' ? 0.25 : 0.3, r === 'gold' ? 0.35 : 0.42, 6, 0.9, 1, i * 1.3, r === 'gold' ? HALO_GOLD : HALO_RELIC)
    else if (r === 'gold') addHalo(i, 0.25, 0.35, 8, 0.9, 1, i * 1.3, HALO_GOLD)
    else {
      addHalo(i, 0.3, 0.42, 8, 0.8, 1, i * 1.3, HALO_RELIC)
      addHalo(i, 0.3, 0.42, 8, -0.8, -1, i * 1.3 + Math.PI / 2, HALO_RELIC)
    }
  }
  const crown0 = vcount(bucket)
  const crowns: Crown[] = []
  const crownY = baseY + VIS_R * PEARL_S.relic + CROWN.hover
  for (let i = 0; i < n; i++) {
    if (rarity[i] !== 'relic') continue
    const v0 = vcount(bucket)
    const g = new THREE.SphereGeometry(1, 8, 2)
    g.scale(CROWN.r, CROWN.hh, CROWN.r)
    k.geo(CROWN_LO, g, centers[i * 3]!, crownY, centers[i * 3 + 2]!)
    crowns.push({ i, v0, cnt: vcount(bucket) - v0 })
  }

  // ── 珐琅灯格匾（匾局部）──
  const plaque0 = vcount(bucket)
  // 匾面朝眼（局部 −z）；灯从眼看去自左（+x）往右排
  const b = k.at(0, 0, 0, 0, 0)
  const rows = Math.max(1, Math.ceil(n / PLAQUE.perRow))
  const cols = Math.min(n, PLAQUE.perRow)
  const H = rows * PLAQUE.row + 0.05
  b.box(BOARD, PLAQUE.w, H, 0.05, 0, 0, 0.04)
  b.box(TRIM, 0.04, PLAQUE.post, 0.04, 0, -H / 2 - PLAQUE.post / 2, 0.05)
  const trim0 = vcount(bucket)
  b.box(TRIM, PLAQUE.w + 0.08, 0.05, 0.08, 0, H / 2 + 0.02, 0.04)
  b.box(TRIM, PLAQUE.w + 0.08, 0.05, 0.08, 0, -H / 2 - 0.02, 0.04)
  b.box(TRIM, 0.05, H + 0.08, 0.08, PLAQUE.w / 2 + 0.02, 0, 0.04)
  b.box(TRIM, 0.05, H + 0.08, 0.08, -PLAQUE.w / 2 - 0.02, 0, 0.04)
  const trim1 = vcount(bucket)
  const lamp: number[] = []
  const pitch = (PLAQUE.w - 0.08) / cols
  const lampX = (i: number) => ((cols - 1) / 2 - (i % PLAQUE.perRow)) * pitch
  const lampY = (i: number) => ((rows - 1) / 2 - Math.floor(i / PLAQUE.perRow)) * PLAQUE.row
  for (let i = 0; i < n; i++) {
    lamp.push(vcount(bucket))
    b.plane(i < target ? SOCKET_GOAL : SOCKET_BONUS, pitch - 0.03, PLAQUE.lampH, lampX(i), lampY(i), -0.012, Math.PI)
  }
  // 够数那一盏的下沿钉一枚朱砂达标印
  if (target > 0 && target <= n) b.box(FLAG, 0.05, 0.018, 0.02, lampX(target - 1), lampY(target - 1) - PLAQUE.lampH / 2 - 0.006, -0.012)
  const plaque1 = vcount(bucket)

  // ── 水门：喷流从 stage.ts 双龙吐水嘴（WATER_Y + 2.72）喷出，不另建浮空喷嘴 ──
  const ax = sample(route, route.x, route.arch)
  const az = sample(route, route.z, route.arch)
  const arx = sample(route, route.rx, route.arch)
  const arz = sample(route, route.rz, route.arch)
  const nozzle = (side: number): [number, number] => [ax + arx * ARCH.off * side, az + arz * ARCH.off * side]
  // 水珠排最后：drawRange 收放，三色交替
  const drop0 = vcount(bucket)
  const perJet = DROPS[ctx.tier]
  for (let i = 0; i < perJet * 2; i++) k.ball(DROP[i % 3]!, 0.12, 0, 0, 0, 4, 3, 1.35)
  const total = vcount(bucket)
  const perDrop = (total - drop0) / (perJet * 2)

  const g = bucket.build()
  let mesh: THREE.Mesh | null = null
  if (g) {
    ;(g.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    ;(g.attributes.normal as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    const mat = ctx.toon.make
      ? ctx.toon.make({ key: 'surf-haul-glow', night: true, side: THREE.DoubleSide })
      : ctx.toon.slot('night', g)
    mat.emissiveIntensity = 0.62
    mesh = new THREE.Mesh(g, mat)
    mesh.name = 'pacific.surf-haul'
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.frustumCulled = false
    mesh.visible = false
    g.setDrawRange(0, drop0)
  }
  const pos = g ? (g.attributes.position as THREE.BufferAttribute) : null
  const nor = g ? (g.attributes.normal as THREE.BufferAttribute) : null
  const col = g ? (g.attributes.color as THREE.BufferAttribute) : null
  const P = pos ? (pos.array as Float32Array) : new Float32Array(0)
  const N = nor ? (nor.array as Float32Array) : new Float32Array(0)
  const C = col ? (col.array as Float32Array) : new Float32Array(0)
  // 原始顶点：珍珠 / 水纹 / 光环 / 晶冠 / 水珠存相对中心的偏移，匾存匾局部坐标与法线
  const pearlOff = P.slice(pearl0 * 3, ring0 * 3)
  const ringOff = P.slice(ring0 * 3, halo0 * 3)
  const haloOff = P.slice(halo0 * 3, crown0 * 3)
  const haloN = N.slice(halo0 * 3, crown0 * 3)
  const crownOff = P.slice(crown0 * 3, plaque0 * 3)
  for (let i = 0; i < n; i++) {
    for (let v = 0; v < perPearl; v++) {
      const j = (i * perPearl + v) * 3
      pearlOff[j]! -= centers[i * 3]!
      pearlOff[j + 1]! -= centers[i * 3 + 1]!
      pearlOff[j + 2]! -= centers[i * 3 + 2]!
    }
  }
  rippleIdx.forEach((pi, slot) => {
    for (let v = 0; v < perRing; v++) {
      const j = (slot * perRing + v) * 3
      ringOff[j]! -= centers[pi * 3]!
      ringOff[j + 1]! -= ringY
      ringOff[j + 2]! -= centers[pi * 3 + 2]!
    }
  })
  for (const ha of halos) {
    for (let v = 0; v < ha.cnt; v++) {
      const j = (ha.v0 - halo0 + v) * 3
      haloOff[j]! -= centers[ha.i * 3]!
      haloOff[j + 1]! -= baseY
      haloOff[j + 2]! -= centers[ha.i * 3 + 2]!
    }
  }
  for (const cr of crowns) {
    for (let v = 0; v < cr.cnt; v++) {
      const j = (cr.v0 - crown0 + v) * 3
      crownOff[j]! -= centers[cr.i * 3]!
      crownOff[j + 1]! -= crownY
      crownOff[j + 2]! -= centers[cr.i * 3 + 2]!
    }
  }
  const tmpC = new THREE.Color()
  if (col && nor) {
    // 平滑法线（低面数轮廓、圆润明暗）+ 三阶珠宝顶点色渐变
    const grad = (Object.keys(PEARL_C) as PearlRarity[]).map(
      r => PEARL_C[r].map(c => new THREE.Color(c)) as [THREE.Color, THREE.Color, THREE.Color],
    )
    const gradOf = (r: PearlRarity) => grad[r === 'gold' ? 1 : r === 'relic' ? 2 : 0]!
    for (let v = 0; v < ring0 - pearl0; v++) {
      const [cHi, cMid, cLo] = gradOf(rarity[Math.floor(v / perPearl)] ?? 'normal')
      const ox = pearlOff[v * 3]!
      const oy = pearlOff[v * 3 + 1]!
      const oz = pearlOff[v * 3 + 2]!
      const l = Math.hypot(ox, oy, oz) || 1
      const o = (pearl0 + v) * 3
      N[o] = ox / l
      N[o + 1] = oy / l
      N[o + 2] = oz / l
      const f = oy / l
      tmpC.copy(f < 0 ? cLo : cMid).lerp(f < 0 ? cMid : cHi, f < 0 ? f + 1 : f)
      C[o] = tmpC.r
      C[o + 1] = tmpC.g
      C[o + 2] = tmpC.b
    }
    // 秘宝晶冠：底鎏金 → 顶琉璃翡翠
    {
      const lo = new THREE.Color(CROWN_LO)
      const hi = new THREE.Color(CROWN_HI)
      for (const cr of crowns) {
        for (let v = 0; v < cr.cnt; v++) {
          const f = Math.min(1, Math.max(0, (crownOff[(cr.v0 - crown0 + v) * 3 + 1]! + CROWN.hh) / (2 * CROWN.hh)))
          tmpC.copy(lo).lerp(hi, f)
          const o = (cr.v0 + v) * 3
          C[o] = tmpC.r
          C[o + 1] = tmpC.g
          C[o + 2] = tmpC.b
        }
      }
    }
  }
  const pearlC = C.slice(pearl0 * 3, ring0 * 3)
  const plaqueP = P.slice(plaque0 * 3, plaque1 * 3)
  const plaqueN = N.slice(plaque0 * 3, plaque1 * 3)
  const dropOff = P.slice(drop0 * 3, total * 3)
  const socket = C.slice(plaque0 * 3, plaque1 * 3)
  const paint = (v0: number, cnt: number, hex: number) => {
    tmpC.setHex(hex)
    for (let v = v0; v < v0 + cnt; v++) {
      C[v * 3] = tmpC.r
      C[v * 3 + 1] = tmpC.g
      C[v * 3 + 2] = tmpC.b
    }
  }
  const placePearl = (i: number, y: number, s: number, cx = centers[i * 3]!, cz = centers[i * 3 + 2]!) => {
    for (let v = 0; v < perPearl; v++) {
      const j = (i * perPearl + v) * 3
      const o = (pearl0 + i * perPearl + v) * 3
      P[o] = cx + pearlOff[j]! * s
      P[o + 1] = y + pearlOff[j + 1]! * s
      P[o + 2] = cz + pearlOff[j + 2]! * s
    }
  }
  const placeRing = (slot: number, s: number) => {
    const pi = rippleIdx[slot]!
    const cx = centers[pi * 3]!
    const cz = centers[pi * 3 + 2]!
    for (let v = 0; v < perRing; v++) {
      const j = (slot * perRing + v) * 3
      const o = (ring0 + slot * perRing + v) * 3
      P[o] = cx + ringOff[j]! * s
      P[o + 1] = ringY
      P[o + 2] = cz + ringOff[j + 2]! * s
    }
  }
  // 灯心（匾局部）：最新一盏放大用
  const lampC = lamp.map(v0 => {
    let x = 0
    let y = 0
    let z = 0
    for (let v = v0 - plaque0; v < v0 - plaque0 + 6; v++) {
      x += plaqueP[v * 3]!
      y += plaqueP[v * 3 + 1]!
      z += plaqueP[v * 3 + 2]!
    }
    return [x / 6, y / 6, z / 6] as const
  })
  let colorKey = ''

  return {
    mesh,
    tri: Math.round(total / 3),
    update(h, plaque, t) {
      if (!mesh || !pos || !nor || !col) return
      mesh.visible = true
      const e = plaque.elements
      // 珍珠：漂着的轻轻起伏。拾到那一下：瞬间胀大 1.55× 爆金闪，沿高抛物线飞进匾上第 j 盏灯（j = 拾取先后），
      // 越飞越小；水纹 / 光环 / 晶冠在原处向外扩散消散。早拾走的塌成一点。
      const gone = new Map<number, number>()
      h.log.forEach((p, j) => gone.set(p.i, j))
      const flyK = (i: number): number | null => {
        const j = gone.get(i)
        if (j === undefined) return null
        return (h.T - h.log[j]!.T) / FLY_T
      }
      for (let i = 0; i < n; i++) {
        const ph = t * 2.2 + i * 1.7
        const k = flyK(i)
        if (k === null) {
          placePearl(i, baseY + BOB * Math.sin(ph), 1)
          continue
        }
        if (k >= 1 || gone.get(i)! >= n) {
          placePearl(i, baseY - 1, 0)
          continue
        }
        const c = lampC[gone.get(i)!]!
        const bx = e[0]! * c[0] + e[4]! * c[1] + e[8]! * c[2] + e[12]!
        const by = e[1]! * c[0] + e[5]! * c[1] + e[9]! * c[2] + e[13]!
        const bz = e[2]! * c[0] + e[6]! * c[1] + e[10]! * c[2] + e[14]!
        const ax = centers[i * 3]!
        const az = centers[i * 3 + 2]!
        const u = k * k * (3 - 2 * k)
        const lift = 1.5 * 4 * u * (1 - u)
        const sw = k < 0.18 ? 1 + (0.55 / 0.18) * k : 1.55 - 1.25 * ((k - 0.18) / 0.82)
        placePearl(i, baseY + (by - baseY) * u + lift, sw, ax + (bx - ax) * u, az + (bz - az) * u)
      }
      for (let slot = 0; slot < rippleIdx.length; slot++) {
        const k = flyK(rippleIdx[slot]!)
        if (k === null) placeRing(slot, 1 + 0.07 * Math.sin(t * 2.2 + rippleIdx[slot]! * 1.7 + 1.2))
        else if (k >= 1) placeRing(slot, 0)
        else placeRing(slot, k < 0.7 ? 1 + 2.4 * k : (1 + 2.4 * 0.7) * (1 - (k - 0.7) / 0.3))
      }
      // 光环：绕珠心旋转（t × 2.4），拾走后向外扩散消散
      for (const ha of halos) {
        const i = ha.i
        const cx = centers[i * 3]!
        const cz = centers[i * 3 + 2]!
        const k = flyK(i)
        let s = 1 + 0.05 * Math.sin(t * 3 + i)
        let cy = baseY + BOB * Math.sin(t * 2.2 + i * 1.7)
        if (k !== null) {
          cy = baseY
          s = k >= 1 ? 0 : k < 0.7 ? 1 + 2.2 * k : (1 + 2.2 * 0.7) * (1 - (k - 0.7) / 0.3)
        }
        const a = t * 2.4 * ha.dir + ha.phase
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        for (let v = 0; v < ha.cnt; v++) {
          const j = (ha.v0 - halo0 + v) * 3
          const x = haloOff[j]!
          const y1 = haloOff[j + 1]! * ha.cosT
          const z1 = haloOff[j + 1]! * ha.sinT
          const o = (ha.v0 + v) * 3
          P[o] = cx + (x * ca + z1 * sa) * s
          P[o + 1] = cy + y1 * s
          P[o + 2] = cz + (-x * sa + z1 * ca) * s
          const nx = haloN[j]!
          const ny1 = haloN[j + 1]! * ha.cosT
          const nz1 = haloN[j + 1]! * ha.sinT
          N[o] = nx * ca + nz1 * sa
          N[o + 1] = ny1
          N[o + 2] = -nx * sa + nz1 * ca
        }
      }
      // 晶冠：柔和上下浮动 + 微呼吸；拾走后向外扩散消散
      for (const cr of crowns) {
        const i = cr.i
        const cx = centers[i * 3]!
        const cz = centers[i * 3 + 2]!
        const k = flyK(i)
        let s = 1 + 0.06 * Math.sin(t * 3.1 + i * 2.1)
        let dy = 0.05 * Math.sin(t * 2.2 + i * 1.7)
        if (k !== null) {
          dy = 0
          s = k >= 1 ? 0 : k < 0.7 ? 1 + 2 * k : (1 + 2 * 0.7) * (1 - (k - 0.7) / 0.3)
        }
        for (let v = 0; v < cr.cnt; v++) {
          const j = (cr.v0 - crown0 + v) * 3
          const o = (cr.v0 + v) * 3
          P[o] = cx + crownOff[j]! * s
          P[o + 1] = crownY + dy + crownOff[j + 1]! * s
          P[o + 2] = cz + crownOff[j + 2]! * s
        }
      }
      // 匾：匾局部 → 世界。第 j 盏在珠子飞到时（拾到后 FLY_T）才亮，白闪并绕灯心放大 FLASH_T
      let lit = 0
      let newest = -1
      for (let j = 0; j < h.log.length && j < n; j++) {
        const age = h.T - h.log[j]!.T
        if (age < FLY_T) break
        lit = j + 1
        if (age < FLY_T + FLASH_T) newest = j
      }
      const pop0 = newest >= 0 ? lamp[newest]! - plaque0 : -1
      const popS = newest >= 0 ? 1 + 0.7 * Math.sin((Math.PI * (h.T - h.log[newest]!.T - FLY_T)) / FLASH_T) : 1
      for (let v = 0; v < plaque1 - plaque0; v++) {
        const j = v * 3
        let x = plaqueP[j]!
        let y = plaqueP[j + 1]!
        let z = plaqueP[j + 2]!
        if (pop0 >= 0 && v >= pop0 && v < pop0 + 6) {
          const c = lampC[newest]!
          x = c[0] + (x - c[0]) * popS
          y = c[1] + (y - c[1]) * popS
          z = c[2] + (z - c[2]) * popS - 0.006
        }
        const o = (plaque0 + v) * 3
        P[o] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!
        P[o + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!
        P[o + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!
        const a = plaqueN[j]!
        const bb = plaqueN[j + 1]!
        const c = plaqueN[j + 2]!
        N[o] = e[0]! * a + e[4]! * bb + e[8]! * c
        N[o + 1] = e[1]! * a + e[5]! * bb + e[9]! * c
        N[o + 2] = e[2]! * a + e[6]! * bb + e[10]! * c
      }
      // 灯：按拾取先后、珠子飞到才点亮；拾走的珠转金。FEVER 匾框闪炽金，达标恒亮暖金。
      const reached = h.reached()
      const feverPhase = !reached && h.feverT > 0 ? Math.floor(t * 6) % 2 : 0
      const key = `${h.log.length}|${lit}|${newest}|${reached ? 1 : 0}|${feverPhase}`
      if (key !== colorKey) {
        colorKey = key
        C.set(pearlC, pearl0 * 3)
        for (const p of h.log) paint(pearl0 + p.i * perPearl, perPearl, PEARL_POP)
        C.set(socket, plaque0 * 3)
        for (let i = 0; i < lit; i++) paint(lamp[i]!, 6, i === newest ? FLASH : h.log[i]!.me ? MINE : CREW)
        if (reached) paint(trim0, trim1 - trim0, TRIM_LIT)
        else if (feverPhase === 1) paint(trim0, trim1 - trim0, TRIM_FEVER)
        col.clearUpdateRanges()
        col.addUpdateRange(pearl0 * 3, (plaque1 - pearl0) * 3)
        col.needsUpdate = true
      }
      // 水门
      const k = h.spray()
      if (k === null) g!.setDrawRange(0, drop0)
      else {
        g!.setDrawRange(0, total)
        const [lx, lz] = nozzle(-1)
        const [rx, rz] = nozzle(1)
        const grow = Math.min(1, k / 0.18)
        const fade = k > 0.82 ? (1 - k) / 0.18 : 1
        for (let d = 0; d < perJet * 2; d++) {
          const jet = d < perJet ? 0 : 1
          const u = ((t * 1.15 + (d % perJet) / perJet) % 1) * grow
          const [x0, z0, x1, z1] = jet ? [rx, rz, lx, lz] : [lx, lz, rx, rz]
          const along = jet ? 0.25 : -0.25
          const x = x0! + (x1! - x0!) * u - arz * along
          const z = z0! + (z1! - z0!) * u + arx * along
          const y = WATER_Y + ARCH.base + 4 * ARCH.top * u * (1 - u)
          const s = fade
          for (let v = 0; v < perDrop; v++) {
            const j = (d * perDrop + v) * 3
            const o = (drop0 + d * perDrop + v) * 3
            P[o] = x + dropOff[j]! * s
            P[o + 1] = y + dropOff[j + 1]! * s
            P[o + 2] = z + dropOff[j + 2]! * s
          }
        }
      }
      pos.clearUpdateRanges()
      pos.addUpdateRange(pearl0 * 3, (total - pearl0) * 3)
      pos.needsUpdate = true
      nor.clearUpdateRanges()
      nor.addUpdateRange(halo0 * 3, (plaque1 - halo0) * 3)
      nor.needsUpdate = true
    },
    hide() {
      if (mesh) mesh.visible = false
      colorKey = ''
    },
    dispose() {
      g?.dispose()
    },
  }
}