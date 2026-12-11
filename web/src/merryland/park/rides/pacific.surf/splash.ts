/**
 * 飞艇冲浪 · 击水水花（12-10 重做，照实拍：船冲进池子，两侧炸起两扇白水墙，船头一道水帘立起来又拍回船上）。
 *
 * 3 条船轮流落水（每 20 s 一次），同一时刻最多一处，平时整组隐藏（0 DC）。落水那 1.9 s 共 2 DC：
 * ① 一张动态网格 = 两侧水墙 + 船头水帘 + 池面白圈（每帧重算约 120 个顶点）；② 水珠实例（桌面 36 / 手机 16 颗二十面体）。
 * 静态半透（0.78），不做透明度动画，只靠形变：升起 → 停住 → 塌落。随机数用确定性 LCG。
 * 材质：专用 Lambert 双面 + 0.45 自发光底亮（cutout 槽的墙脚 AO / 檐底压暗 / 近镜挖空会把立起来的水墙压成深灰板）。
 * 坐标 = 园区 root 局部（与 surfPose 同系）；锚点：水墙 / 水珠 = 落水点的水平坐标系（只取船的朝向），水帘 = 船体本身。
 */
import * as THREE from 'three'
import type {ToonSet} from '../../style/toon.ts'
import {WATER_Y} from '../../terrain.ts'
import {SURF_BOATS, SURF_T, surfU} from './timing.ts'

/** 一次击水水花持续秒数。 */
export const SPLASH_S = 1.9

type PoseFn = (t: number, boat: number, out: THREE.Matrix4) => void

export interface SurfSplash {
  readonly group: THREE.Group
  /** 每帧推进；返回此刻在击水的船号（-1 = 没有）。 */
  step(t: number, pose: PoseFn): number
  /** 当前（或最近一次）击水点（园区局部）。 */
  readonly at: THREE.Vector3
  /** 当前击水已过秒数（没有 = -1）。 */
  readonly tau: number
  readonly triangles: number
  dispose(): void
}

const AQUA = 0xbfe9f2
const FOAM = 0xffffff
const G = 9.8
/** 水花自发光底亮（顶点色 ×），背光面也是白水不是灰板。 */
const FOAM_LIFT = 0.45
/** 水花不透明度（静态，不做淡入淡出）。 */
const FOAM_OPACITY = 0.78

/** 水墙高度沿船身（s：0 = 船头 → 1 = 船尾）的包络。 */
const WING_A = [0.95, 1.0, 0.86, 0.6, 0.34] as const
const wingA = (s: number): number => {
  const x = Math.min(0.9999, Math.max(0, s)) * (WING_A.length - 1)
  const i = Math.floor(x)
  const f = x - i
  return WING_A[i]! * (1 - f) + WING_A[i + 1]! * f
}

const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}
const easeOut = (x: number): number => {
  const u = Math.min(1, Math.max(0, x))
  return 1 - (1 - u) * (1 - u)
}

export function createSurfSplash(toon: ToonSet, mobile: boolean): SurfSplash {
  const WC = mobile ? 6 : 9
  const WR = 4
  const CC = mobile ? 5 : 7
  const CR = 4
  const RS = mobile ? 10 : 16
  const nWing = 2 * WC * WR
  const nCur = CC * CR
  const nRing = RS * 2
  const nV = nWing + nCur + nRing

  // 确定性随机（水墙 / 水帘顶的参差、水珠初速）
  let seed = 0x5eed51
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const wingJag = Array.from({length: 2 * WC}, () => 1 + (rnd() - 0.5) * 0.3)
  const curJag = Array.from({length: CC}, () => 1 + (rnd() - 0.5) * 0.34)

  // ── 网格：位置每帧重算；颜色 / 索引一次建好 ──
  const pos = new Float32Array(nV * 3)
  const col = new Float32Array(nV * 3)
  const idx: number[] = []
  const cA = new THREE.Color(AQUA)
  const cF = new THREE.Color(FOAM)
  const cTmp = new THREE.Color()
  const paint = (v: number, k: number) => {
    cTmp.copy(cA).lerp(cF, k)
    col[v * 3] = cTmp.r
    col[v * 3 + 1] = cTmp.g
    col[v * 3 + 2] = cTmp.b
  }
  const grid = (base: number, cols: number, rows: number) => {
    for (let i = 0; i < cols - 1; i++) {
      for (let j = 0; j < rows - 1; j++) {
        const a = base + i * rows + j
        const b = a + rows
        idx.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) paint(base + i * rows + j, Math.min(1, (j / (rows - 1)) * 1.4))
  }
  grid(0, WC, WR)
  grid(WC * WR, WC, WR)
  grid(nWing, CC, CR)
  const r0 = nWing + nCur
  for (let i = 0; i < RS; i++) {
    const a = r0 + i * 2
    const b = r0 + ((i + 1) % RS) * 2
    idx.push(a, b, a + 1, b, b + 1, a + 1)
    paint(a, 1)
    paint(a + 1, 0.35)
  }
  const geo = new THREE.BufferGeometry()
  const posAttr = new THREE.BufferAttribute(pos, 3)
  posAttr.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posAttr)
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  const mat = toon.make({key: 'surf-splash', night: true, side: THREE.DoubleSide, clear: true})
  mat.emissiveIntensity = FOAM_LIFT
  // 水是透的：前排隔着水帘还看得见池子和对岸
  mat.transparent = true
  mat.opacity = FOAM_OPACITY
  mat.depthWrite = false
  const sheet = new THREE.Mesh(geo, mat)
  sheet.name = 'mld-surf-splash'
  sheet.frustumCulled = false
  sheet.matrixAutoUpdate = false
  sheet.castShadow = false

  // ── 水珠 ──
  const N = mobile ? 16 : 36
  const dGeo = new THREE.IcosahedronGeometry(1, 0)
  const dCol = new Float32Array(dGeo.getAttribute('position').count * 3).fill(1)
  dGeo.setAttribute('color', new THREE.BufferAttribute(dCol, 3))
  const drops = new THREE.InstancedMesh(dGeo, mat, N)
  drops.name = 'mld-surf-drops'
  drops.frustumCulled = false
  drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  drops.castShadow = false
  // 初速（落水点水平系：+z 船前进方向、+x 左舷）：三分之一从船头抛过船顶淋到前两排，其余从两舷甩出去
  const P0 = new Float32Array(N * 3)
  const V0 = new Float32Array(N * 3)
  const SZ = new Float32Array(N)
  const DL = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const rain = i % 3 === 0
    const e = i % 2 === 0 ? 1 : -1
    if (rain) {
      P0[i * 3] = (rnd() - 0.5) * 1.8
      P0[i * 3 + 1] = 0.6
      P0[i * 3 + 2] = 3.0
      V0[i * 3] = (rnd() - 0.5) * 0.8
      V0[i * 3 + 1] = 5.2 + rnd() * 1.3
      V0[i * 3 + 2] = 2.8 + rnd() * 1.4
    } else {
      P0[i * 3] = e * (1.15 + rnd() * 0.5)
      P0[i * 3 + 1] = 0.3
      P0[i * 3 + 2] = -1 + rnd() * 4
      V0[i * 3] = e * (1.4 + rnd() * 2.4)
      V0[i * 3 + 1] = 3.6 + rnd() * 4
      V0[i * 3 + 2] = 0.8 + rnd() * 3.2
    }
    SZ[i] = rain ? 0.03 + rnd() * 0.03 : 0.05 + rnd() * 0.06
    DL[i] = rnd() * 0.14
  }

  const group = new THREE.Group()
  group.name = 'mld-surf-splash-root'
  group.add(sheet, drops)
  group.visible = false

  const bodyM = new THREE.Matrix4()
  const anchor = new THREE.Matrix4()
  const wingM = new THREE.Matrix4()
  const im = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const at = new THREE.Vector3()
  const ringC = new THREE.Vector3()
  let tauNow = -1

  /** 船 b 在 t 时刻的水平系（位置 + 朝向，不带俯仰 / 侧倾）。 */
  const levelAt = (pose: PoseFn, t: number, b: number, out: THREE.Matrix4): THREE.Matrix4 => {
    pose(t, b, bodyM)
    const e = bodyM.elements
    out.makeRotationY(Math.atan2(e[8], e[10]))
    out.setPosition(e[12], e[13], e[14])
    return out
  }

  const put = (k: number, m: THREE.Matrix4, x: number, y: number, z: number) => {
    v.set(x, y, z).applyMatrix4(m)
    pos[k * 3] = v.x
    pos[k * 3 + 1] = v.y
    pos[k * 3 + 2] = v.z
  }

  function draw(tau: number, t0: number, b: number, pose: PoseFn): void {
    // ① 两侧水墙：锚在落水后 0.35 s 内的船位（先随船冲一段，再留在池里），升 0.3 s → 停到 0.6 s → 1.3 s 塌落
    levelAt(pose, t0, b, anchor)
    at.setFromMatrixPosition(anchor)
    levelAt(pose, t0 + Math.min(tau, 0.35), b, wingM)
    const rise = easeOut(tau / 0.3)
    const fall = smooth((tau - 0.6) / 1.3)
    const hK = rise * (1 - fall) ** 1.4
    const outK = (0.55 + 0.45 * rise) * (1 + 0.55 * fall)
    const sink = 0.25 * fall
    for (let side = 0; side < 2; side++) {
      const e = side === 0 ? 1 : -1
      for (let i = 0; i < WC; i++) {
        const s = i / (WC - 1)
        const a = wingA(s)
        const z = 2.9 - 4.6 * s
        for (let j = 0; j < WR; j++) {
          const h = j / (WR - 1)
          const jag = j === WR - 1 ? wingJag[side * WC + i]! : 1
          const x = e * (1.12 + 1.9 * a * h ** 1.3 * outK)
          const y = 0.12 - sink + 3.1 * a * Math.sin((h * Math.PI) / 2) * jag * hK
          put(side * WC * WR + i * WR + j, wingM, x, y, z + 0.5 * h * hK)
        }
      }
    }
    // ② 船头水帘：贴船体，0.22 s 立起（两边 2.4 m、中间约 1 m，U 形），停到 0.5 s，0.6 s 内往船里拍倒（绕底边往后翻 77°、边翻边矮）
    pose(t0 + tau, b, bodyM)
    const cg = easeOut(tau / 0.22)
    const cc = smooth((tau - 0.5) / 0.6)
    const phi = cc * 1.35
    const cs = Math.cos(phi)
    const sn = Math.sin(phi)
    const cH = tau < 1.1 ? cg * (1 - 0.6 * cc) : 0
    for (let i = 0; i < CC; i++) {
      const x0 = -1.15 + (2.3 * i) / (CC - 1)
      for (let j = 0; j < CR; j++) {
        const h = j / (CR - 1)
        const jag = j === CR - 1 ? curJag[i]! : 1
        // 船头劈水：中间 0.4、两边 1.0 的 U 形包络
        const wing = 0.4 + 0.6 * (Math.abs(x0) / 1.15) ** 1.6
        const dy = 2.4 * h * jag * cH * wing
        const dz = (0.55 * h - 0.25 * h * h) * cH
        put(nWing + i * CR + j, bodyM, x0 * (1 + 0.15 * h), 0.1 + dy * cs + dz * sn, 3.05 + dz * cs - dy * sn)
      }
    }
    // ③ 池面白圈：落水点前 1.5 m 起，向外扩到约 5 m，边扩边变细
    ringC.set(0, 0, 1.5).applyMatrix4(anchor)
    const rr = 1.2 + 3.8 * (1 - Math.exp(-2.2 * tau))
    const rw = Math.max(0.02, 0.65 * (1 - tau / SPLASH_S))
    const ry = WATER_Y + 0.04
    for (let i = 0; i < RS; i++) {
      const a = (i / RS) * Math.PI * 2
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const k = r0 + i * 2
      pos[k * 3] = ringC.x + ca * rr
      pos[k * 3 + 1] = ry
      pos[k * 3 + 2] = ringC.z + sa * rr
      pos[(k + 1) * 3] = ringC.x + ca * (rr + rw)
      pos[(k + 1) * 3 + 1] = ry
      pos[(k + 1) * 3 + 2] = ringC.z + sa * (rr + rw)
    }
    posAttr.needsUpdate = true
    geo.computeVertexNormals()

    // ④ 水珠：落水点水平系里抛物线，落回水面就收
    const shrink = Math.min(1, (SPLASH_S - tau) / 0.4)
    for (let i = 0; i < N; i++) {
      const tt = tau - DL[i]!
      const y = P0[i * 3 + 1]! + V0[i * 3 + 1]! * tt - 0.5 * G * tt * tt
      let sc = SZ[i]! * shrink
      if (tt < 0 || (y < 0.15 && tt > 0.2)) sc = 0
      v.set(P0[i * 3]! + V0[i * 3]! * tt, y, P0[i * 3 + 2]! + V0[i * 3 + 2]! * tt).applyMatrix4(anchor)
      im.makeScale(sc || 1e-4, sc || 1e-4, sc || 1e-4)
      im.setPosition(v)
      drops.setMatrixAt(i, im)
    }
    drops.instanceMatrix.needsUpdate = true
  }

  const tris = (idx.length + N * dGeo.getAttribute('position').count) / 3

  return {
    group,
    at,
    get tau() {
      return tauNow
    },
    triangles: tris,
    step(t, pose) {
      let boat = -1
      let tau = -1
      for (let b = 0; b < SURF_BOATS; b++) {
        const d = surfU(t, b) - SURF_T.splash
        if (d >= 0 && d < SPLASH_S) {
          boat = b
          tau = d
          break
        }
      }
      tauNow = tau
      group.visible = boat >= 0
      if (boat >= 0) draw(tau, t - tau, boat, pose)
      return boat
    },
    dispose() {
      geo.dispose()
      dGeo.dispose()
      drops.dispose()
      group.clear()
    },
  }
}
