/**
 * 飞艇冲浪 V2 拾珠的场景件（three）。一个网格、一份 ctx.toon 自发光变体（自发光 = 顶点色），1 DC：
 * - 珍珠：沿航线半浮在水面的圆珠（世界坐标，轻轻起伏）。法线按球心改成平滑、顶点色上珠白下淡金，自发光，夜里也亮；
 *   桌面档珠下再铺一圈浅水纹。被拾走那一下：胀大转金、沿弧线飞进匾上对应那盏灯（0.45 s），水纹在原处荡开收掉。
 * - 灯格匾：小木匾挂在乘坐相机左下（seat.ts surfView 复本，相机系偏左偏下、1.75 m 前，长柄从画面下沿伸上来），
 *   机位朝哪看它都在画面左下、提示条之上，不挡前方水道；每颗珠一盏灯，珠子飞到才亮。达标前的灯座暗红、之后的暗褐；
 *   你拾的亮金、同船拾的珠白，刚亮那盏放大白闪；全船够数后匾框转金。顶点按 plaqueMatrix 逐帧变换（匾局部建模）。
 * - 水门：终点前水道两侧木栏上一对铜嘴，够数时两股水交叉拱过船顶（水珠排在网格末尾，drawRange 收放；做法同 dream.water）。
 * 不在本项目乘坐段整网格隐藏（0 DC / 0△）。坐标 = 园区 root 局部（与 surfPose 同系）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { WATER_Y } from '../../terrain.ts'
import { sample, worldOf, type Haul, type Pearl, type Route } from './haul.ts'
import { PEARL_Y } from './route.ts'

const PEARL = 0xf8f1e4
/** 珍珠顶珠白、底淡金（顶点色 + 平滑法线，不加材质）。 */
const PEARL_TOP = 0xfffdf8
const PEARL_LOW = 0xf0d2a0
/** 拾到那一下的金闪。 */
const PEARL_POP = 0xffe08a
const RIPPLE = 0xc8ece7
const BOARD = 0x3a2414
const TRIM = 0x6a4428
const TRIM_LIT = 0xffd27a
const SOCKET_GOAL = 0x5a2418
const SOCKET_BONUS = 0x2c241e
const MINE = 0xffc94a
const CREW = 0xf2ead6
const FLASH = 0xffffff
const FLAG = 0xd8282a
const BRASS = 0xc8973a
const DROP = [0xbfe9f5, 0xe9f8fb] as const

/**
 * 匾心（相机系：看 −z、+x 右、+y 上）：偏左 x、偏下 y、前距 d，匾面正对眼再侧转 ry 露出厚度。
 * 1200×704 横屏 vFOV 62° 里落在左下 x ≈ 200–460、y ≈ 480–615（底部提示条之上、F 提示左边）；竖屏放宽 FOV 后仍在左下。
 * 柄长 post 伸出画面下沿。
 */
const PLAQUE = { x: -0.81, y: -0.58, d: 1.75, ry: 0.2, w: 0.62, perRow: 9, row: 0.075, lampH: 0.05, post: 0.7 } as const
/** 珠的显示半径（拾取判定仍按 haul.ts PEARL_R）、球心离水面、起伏幅度；每档球面分段；水纹内外径。 */
const VIS_R = 0.17
const FLOAT_Y = 0.1
const BOB = 0.04
const SEG = { desktop: [8, 5], mobile: [6, 4] } as const
const RING = { desktop: [0.22, 0.29], mobile: null } as const
/** 拾到后珠子飞进匾上那盏灯（秒）；灯在珠子到时白闪放大（秒）。 */
const FLY_T = 0.45
const FLASH_T = 0.4
/** 水门：嘴离航线中心、出水高、拱高（拱顶 ≈ 水面 + 2.9，高过拾珠机位约 0.4 m）、每股水珠数。 */
const ARCH = { off: 1.42, base: 0.5, top: 2.4 } as const
const DROPS = { desktop: 11, mobile: 6 } as const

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

/** 灯格匾的世界矩阵：按乘坐相机（眼位 eye、朝向 dir，同 ride-camera 第一视角的 yaw / pitch、无滚转）挂在相机系 PLAQUE 处。 */
export function plaqueMatrix(eye: THREE.Vector3, dir: THREE.Vector3, out: THREE.Matrix4): THREE.Matrix4 {
  _eu.set(Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), Math.atan2(-dir.x, -dir.z), 0)
  _q.setFromEuler(_eu)
  _p.set(PLAQUE.x, PLAQUE.y, -PLAQUE.d).applyQuaternion(_q).add(eye)
  _up.set(0, 1, 0).applyQuaternion(_q)
  // lookAt：局部 +z 由眼指向匾，匾面（局部 −z）正对眼
  out.lookAt(_p, eye, _up).multiply(_ry.makeRotationY(PLAQUE.ry))
  return out.setPosition(_p)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export function createHaulView(ctx: ModCtx, route: Route, pearls: readonly Pearl[], target: number): HaulView {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const n = pearls.length

  // ── 珍珠（世界坐标）──
  const pearl0 = vcount(bucket)
  const centers: number[] = []
  const baseY = PEARL_Y - 0.06 + FLOAT_Y
  const [sw, sh] = SEG[ctx.tier]
  for (const p of pearls) {
    const [x, z] = worldOf(route, p.s, p.lat)
    centers.push(x, baseY, z)
    k.ball(PEARL, VIS_R, x, baseY, z, sw, sh)
  }
  const perPearl = n ? (vcount(bucket) - pearl0) / n : 0
  // 水纹（桌面档）：每颗珠下一圈扁环
  const ring0 = vcount(bucket)
  const ringR = RING[ctx.tier]
  const ringY = PEARL_Y - 0.06 + 0.03
  if (ringR) for (let i = 0; i < n; i++) k.geo(RIPPLE, new THREE.RingGeometry(ringR[0], ringR[1], 6, 1).rotateX(-Math.PI / 2), centers[i * 3], ringY, centers[i * 3 + 2])
  const perRing = n && ringR ? (vcount(bucket) - ring0) / n : 0

  // ── 灯格匾（匾局部）──
  const plaque0 = vcount(bucket)
  // 匾面朝眼（局部 −z）；灯从眼看去自左（+x）往右排
  const b = k.at(0, 0, 0, 0, 0)
  const rows = Math.max(1, Math.ceil(n / PLAQUE.perRow))
  const cols = Math.min(n, PLAQUE.perRow)
  const H = rows * PLAQUE.row + 0.05
  b.box(BOARD, PLAQUE.w, H, 0.05, 0, 0, 0.04)
  b.box(TRIM, 0.045, PLAQUE.post, 0.045, 0, -H / 2 - PLAQUE.post / 2, 0.05)
  const trim0 = vcount(bucket)
  b.box(TRIM, PLAQUE.w + 0.08, 0.05, 0.08, 0, H / 2 + 0.02, 0.04)
  b.box(TRIM, PLAQUE.w + 0.08, 0.05, 0.08, 0, -H / 2 - 0.02, 0.04)
  const trim1 = vcount(bucket)
  const lamp: number[] = []
  const pitch = (PLAQUE.w - 0.08) / cols
  const lampX = (i: number) => ((cols - 1) / 2 - (i % PLAQUE.perRow)) * pitch
  const lampY = (i: number) => ((rows - 1) / 2 - Math.floor(i / PLAQUE.perRow)) * PLAQUE.row
  for (let i = 0; i < n; i++) {
    lamp.push(vcount(bucket))
    b.plane(i < target ? SOCKET_GOAL : SOCKET_BONUS, pitch - 0.03, PLAQUE.lampH, lampX(i), lampY(i), -0.012, Math.PI)
  }
  // 够数那一盏的下沿钉一枚小红标
  if (target > 0 && target <= n) b.box(FLAG, 0.05, 0.018, 0.02, lampX(target - 1), lampY(target - 1) - PLAQUE.lampH / 2 - 0.006, -0.012)
  const plaque1 = vcount(bucket)

  // ── 水门：两只铜嘴（世界坐标）──
  const ax = sample(route, route.x, route.arch)
  const az = sample(route, route.z, route.arch)
  const arx = sample(route, route.rx, route.arch)
  const arz = sample(route, route.rz, route.arch)
  const nozzle = (side: number): [number, number] => [ax + arx * ARCH.off * side, az + arz * ARCH.off * side]
  for (const side of [-1, 1]) {
    const [nx, nz] = nozzle(side)
    k.cyl(BRASS, 0.09, 0.06, 0.38, 5, nx, WATER_Y + 0.3, nz)
  }
  // 水珠排最后：drawRange 收放
  const drop0 = vcount(bucket)
  const perJet = DROPS[ctx.tier]
  for (let i = 0; i < perJet * 2; i++) k.ball(DROP[i % 2], 0.12, 0, 0, 0, 4, 3, 1.35)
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
  // 原始顶点：珍珠 / 水纹 / 水珠存相对中心的偏移，匾存匾局部坐标与法线
  const pearlOff = P.slice(pearl0 * 3, ring0 * 3)
  const ringOff = P.slice(ring0 * 3, plaque0 * 3)
  for (let i = 0; i < n; i++) {
    for (let v = 0; v < perPearl; v++) {
      const j = (i * perPearl + v) * 3
      pearlOff[j] -= centers[i * 3]
      pearlOff[j + 1] -= centers[i * 3 + 1]
      pearlOff[j + 2] -= centers[i * 3 + 2]
    }
    for (let v = 0; v < perRing; v++) {
      const j = (i * perRing + v) * 3
      ringOff[j] -= centers[i * 3]
      ringOff[j + 1] -= ringY
      ringOff[j + 2] -= centers[i * 3 + 2]
    }
  }
  const tmpC = new THREE.Color()
  if (col && nor) {
    // 平滑法线（低面数轮廓、圆润明暗）+ 上珠白下淡金
    const lo = new THREE.Color(PEARL_LOW)
    const mid = new THREE.Color(PEARL)
    const hi = new THREE.Color(PEARL_TOP)
    for (let v = 0; v < ring0 - pearl0; v++) {
      const ox = pearlOff[v * 3]
      const oy = pearlOff[v * 3 + 1]
      const oz = pearlOff[v * 3 + 2]
      const l = Math.hypot(ox, oy, oz) || 1
      const o = (pearl0 + v) * 3
      N[o] = ox / l
      N[o + 1] = oy / l
      N[o + 2] = oz / l
      const f = oy / l
      tmpC.copy(f < 0 ? lo : mid).lerp(f < 0 ? mid : hi, f < 0 ? f + 1 : f)
      C[o] = tmpC.r
      C[o + 1] = tmpC.g
      C[o + 2] = tmpC.b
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
  const placePearl = (i: number, y: number, s: number, cx = centers[i * 3], cz = centers[i * 3 + 2]) => {
    for (let v = 0; v < perPearl; v++) {
      const j = (i * perPearl + v) * 3
      const o = (pearl0 + i * perPearl + v) * 3
      P[o] = cx + pearlOff[j] * s
      P[o + 1] = y + pearlOff[j + 1] * s
      P[o + 2] = cz + pearlOff[j + 2] * s
    }
  }
  const placeRing = (i: number, s: number) => {
    const cx = centers[i * 3]
    const cz = centers[i * 3 + 2]
    for (let v = 0; v < perRing; v++) {
      const j = (i * perRing + v) * 3
      const o = (ring0 + i * perRing + v) * 3
      P[o] = cx + ringOff[j] * s
      P[o + 1] = ringY
      P[o + 2] = cz + ringOff[j + 2] * s
    }
  }
  // 灯心（匾局部）：最新一盏放大用
  const lampC = lamp.map(v0 => {
    let x = 0
    let y = 0
    let z = 0
    for (let v = v0 - plaque0; v < v0 - plaque0 + 6; v++) {
      x += plaqueP[v * 3]
      y += plaqueP[v * 3 + 1]
      z += plaqueP[v * 3 + 2]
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
      // 珍珠：漂着的轻轻起伏、水纹微微呼吸。拾到那一下：珠子胀大转金，沿弧线飞进匾上第 j 盏灯（j = 拾取先后），
      // 越飞越小；水纹在原处荡开收掉。早拾走的塌成一点。
      const gone = new Map<number, number>()
      h.log.forEach((p, j) => gone.set(p.i, j))
      for (let i = 0; i < n; i++) {
        const j = gone.get(i)
        const ph = t * 2.2 + i * 1.7
        if (j === undefined) {
          placePearl(i, baseY + BOB * Math.sin(ph), 1)
          placeRing(i, 1 + 0.07 * Math.sin(ph + 1.2))
          continue
        }
        const k = (h.T - h.log[j].T) / FLY_T
        if (k >= 1 || j >= n) {
          placePearl(i, baseY - 1, 0)
          placeRing(i, 0)
          continue
        }
        const c = lampC[j]
        const bx = e[0] * c[0] + e[4] * c[1] + e[8] * c[2] + e[12]
        const by = e[1] * c[0] + e[5] * c[1] + e[9] * c[2] + e[13]
        const bz = e[2] * c[0] + e[6] * c[1] + e[10] * c[2] + e[14]
        const ax = centers[i * 3]
        const az = centers[i * 3 + 2]
        const u = k * k * (3 - 2 * k)
        const lift = 1.1 * 4 * u * (1 - u)
        const sw = k < 0.18 ? 1 + 2.5 * k : 1.45 - 1.15 * ((k - 0.18) / 0.82)
        placePearl(i, baseY + (by - baseY) * u + lift, sw, ax + (bx - ax) * u, az + (bz - az) * u)
        placeRing(i, k < 0.7 ? 1 + 2.4 * k : (1 + 2.4 * 0.7) * (1 - (k - 0.7) / 0.3))
      }
      // 匾：匾局部 → 世界。第 j 盏在珠子飞到时（拾到后 FLY_T）才亮，白闪并绕灯心放大 FLASH_T
      let lit = 0
      let newest = -1
      for (let j = 0; j < h.log.length && j < n; j++) {
        const age = h.T - h.log[j].T
        if (age < FLY_T) break
        lit = j + 1
        if (age < FLY_T + FLASH_T) newest = j
      }
      const pop0 = newest >= 0 ? lamp[newest] - plaque0 : -1
      const popS = newest >= 0 ? 1 + 0.7 * Math.sin((Math.PI * (h.T - h.log[newest].T - FLY_T)) / FLASH_T) : 1
      for (let v = 0; v < plaque1 - plaque0; v++) {
        const j = v * 3
        let x = plaqueP[j]
        let y = plaqueP[j + 1]
        let z = plaqueP[j + 2]
        if (pop0 >= 0 && v >= pop0 && v < pop0 + 6) {
          const c = lampC[newest]
          x = c[0] + (x - c[0]) * popS
          y = c[1] + (y - c[1]) * popS
          z = c[2] + (z - c[2]) * popS - 0.006
        }
        const o = (plaque0 + v) * 3
        P[o] = e[0] * x + e[4] * y + e[8] * z + e[12]
        P[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
        P[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
        const a = plaqueN[j]
        const bb = plaqueN[j + 1]
        const c = plaqueN[j + 2]
        N[o] = e[0] * a + e[4] * bb + e[8] * c
        N[o + 1] = e[1] * a + e[5] * bb + e[9] * c
        N[o + 2] = e[2] * a + e[6] * bb + e[10] * c
      }
      // 灯：按拾取先后、珠子飞到才点亮；拾走的珠转金
      const reached = h.reached()
      const key = `${h.log.length}|${lit}|${newest}|${reached ? 1 : 0}`
      if (key !== colorKey) {
        colorKey = key
        C.set(pearlC, pearl0 * 3)
        for (const p of h.log) paint(pearl0 + p.i * perPearl, perPearl, PEARL_POP)
        C.set(socket, plaque0 * 3)
        for (let i = 0; i < lit; i++) paint(lamp[i], 6, i === newest ? FLASH : h.log[i].me ? MINE : CREW)
        if (reached) paint(trim0, trim1 - trim0, TRIM_LIT)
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
          const x = x0 + (x1 - x0) * u - arz * along
          const z = z0 + (z1 - z0) * u + arx * along
          const y = WATER_Y + ARCH.base + 4 * ARCH.top * u * (1 - u)
          const s = fade
          for (let v = 0; v < perDrop; v++) {
            const j = (d * perDrop + v) * 3
            const o = (drop0 + d * perDrop + v) * 3
            P[o] = x + dropOff[j] * s
            P[o + 1] = y + dropOff[j + 1] * s
            P[o + 2] = z + dropOff[j + 2] * s
          }
        }
      }
      pos.clearUpdateRanges()
      pos.addUpdateRange(pearl0 * 3, (total - pearl0) * 3)
      pos.needsUpdate = true
      nor.clearUpdateRanges()
      nor.addUpdateRange(plaque0 * 3, (plaque1 - plaque0) * 3)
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
