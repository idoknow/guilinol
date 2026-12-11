/**
 * D式漂移 · 玩家专属动态英雄车套件（europe.kart）：叠加在热替换高精车身上的近景挂件。
 * 单张合批网格（桌面 / 移动均 1 DC，≤ 预算）：
 * - GT 蝴蝶方向盘：随 steer 绕盘轴真实旋转 ±0.62 rad，顶部 7 颗 LED 转速灯按速度 / 蓄力 绿→琥珀→红→闪白；
 * - 定制 livery：鼻锥双拉花条 / 高尾翼 / 冠军黄铜冠徽记，setLivery 实时换色与显隐；
 * - 4 只轮毂装饰盘：随车速真实自转，前轮随 steer 偏转 ±0.35 rad。
 * 动画走顶点级变换（只写动态段），材质用 ToonSet 共享 toon 槽，dispose 不释放共享材质。
 */
import * as THREE from 'three'
import type { ToonSet } from '../../style/toon.ts'
import { KART_LIVERY, mergeKartParts, type KartPart, type KartRange, type KartTier } from './kart-mesh.ts'

export interface HeroLivery {
  primary: number
  stripe: number
  accent: number
  rim: number
  hasGtWing: boolean
  hasCrown: boolean
}
export interface HeroPose { x: number; z: number; yaw: number; roll: number }
export interface HeroState {
  speed: number
  steer: number
  charge: number
  driftTier: number
  boost: boolean
  visible: boolean
}
export interface HeroRig {
  readonly group: THREE.Group
  readonly tri: number
  setLivery(opts: HeroLivery): void
  update(pose: HeroPose | null, worldOrigin: readonly [number, number], groundY: number, dt: number, state: HeroState): void
  dispose(): void
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const clamp01 = (v: number) => clamp(v, 0, 1)

function trs(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(1, 1, 1),
  )
}
function mm(...ms: THREE.Matrix4[]): THREE.Matrix4 {
  const out = new THREE.Matrix4()
  for (const m of ms) out.multiply(m)
  return out
}

/** 方向盘中心与盘轴（车身局部）：盘面朝驾驶员倾斜。 */
const STEER_C = new THREE.Vector3(0, 0.56, 0.34)
const STEER_AXIS = new THREE.Vector3(0, 0.522, -0.852).normalize()
const STEER_MAX = 0.62
const WHEEL_STEER_MAX = 0.35

/** 四轮轴心 / 半径 / 外侧面（与 kart-mesh 车轮一致）。 */
const WHEELS = [
  { tag: 'wFR', c: new THREE.Vector3(0.565, 0.195, 0.62), r: 0.195, faceX: 0.67, front: true },
  { tag: 'wFL', c: new THREE.Vector3(-0.565, 0.195, 0.62), r: 0.195, faceX: -0.67, front: true },
  { tag: 'wRR', c: new THREE.Vector3(0.558, 0.225, -0.62), r: 0.225, faceX: 0.673, front: false },
  { tag: 'wRL', c: new THREE.Vector3(-0.558, 0.225, -0.62), r: 0.225, faceX: -0.673, front: false },
] as const

const LED_N = 7
const LED_OFF = 0x1a1e24
const LED_GREEN = 0x2fd84a
const LED_AMBER = 0xffb020
const LED_RED = 0xff2a20
const LED_WHITE = 0xffffff

export function createHeroRig(toon: ToonSet, tier: KartTier): HeroRig {
  const D = tier === 'desktop'
  const L = KART_LIVERY
  const parts: KartPart[] = []

  // ── GT 蝴蝶方向盘（平底竞赛造型 + 黄铜回正环 + 7 颗 LED） ──
  const baseM = mm(trs(STEER_C.x, STEER_C.y, STEER_C.z), trs(0, 0, 0, 0.55), trs(0, 0, 0, 0, Math.PI))
  const rimPts: [number, number, number][] = [
    [0, 0.115, 0], [0.075, 0.105, 0], [0.112, 0.05, 0], [0.105, -0.02, 0], [0.065, -0.07, 0],
    [0, -0.078, 0], [-0.065, -0.07, 0], [-0.105, -0.02, 0], [-0.112, 0.05, 0], [-0.075, 0.105, 0],
  ]
  parts.push({
    geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rimPts.map(([x, y, z]) => new THREE.Vector3(x, y, z)), true), D ? 16 : 10, 0.017, D ? 5 : 4, true),
    color: L.rubber, m: baseM, tags: ['steer'],
  })
  parts.push({
    geo: new THREE.LatheGeometry([[0.032, -0.008], [0.05, -0.005], [0.05, 0.005], [0.032, 0.008]].map(([r, y]) => new THREE.Vector2(r, y)), D ? 8 : 6),
    color: L.brass, m: mm(baseM, trs(0, 0, 0.012, Math.PI / 2)), tags: ['steer'],
  })
  parts.push({ geo: new THREE.BoxGeometry(0.2, 0.018, 0.016), color: L.silver, m: mm(baseM, trs(0, 0.01, 0)), tags: ['steer'] })
  parts.push({ geo: new THREE.BoxGeometry(0.018, 0.09, 0.016), color: L.silver, m: mm(baseM, trs(0, 0.055, 0)), tags: ['steer'] })
  parts.push({ geo: new THREE.CircleGeometry(0.042, 8), color: L.carbon, m: mm(baseM, trs(0, 0, 0.009)), tags: ['steer'] })
  for (let i = 0; i < LED_N; i++) {
    const a = ((150 - i * 20) * Math.PI) / 180
    parts.push({
      geo: new THREE.PlaneGeometry(0.017, 0.012),
      color: LED_OFF,
      m: mm(baseM, trs(Math.cos(a) * 0.094, Math.sin(a) * 0.094, 0.02, 0, 0, a - Math.PI / 2)),
      tags: ['steer', 'led'],
    })
  }

  // ── 鼻锥双道拉花条 ──
  for (const side of [1, -1]) {
    parts.push({ geo: new THREE.BoxGeometry(0.045, 0.012, 0.36), color: L.base, m: trs(side * 0.075, 0.21, 0.72, -0.3), tags: ['stripe'] })
  }

  // ── 专属高尾翼（主翼 + 端板 + 鹅颈支架） ──
  parts.push({ geo: new THREE.BoxGeometry(1.0, 0.024, 0.22), color: L.base, m: trs(0, 0.66, -0.92, -0.18), tags: ['wing', 'wingMain'] })
  parts.push({ geo: new THREE.BoxGeometry(1.0, 0.018, 0.1), color: L.base, m: trs(0, 0.72, -0.99, -0.4), tags: ['wing', 'wingMain'] })
  for (const side of [1, -1]) {
    parts.push({ geo: new THREE.BoxGeometry(0.018, 0.2, 0.26), color: L.carbon, m: trs(side * 0.5, 0.66, -0.92), tags: ['wing', 'accent'] })
    parts.push({ geo: new THREE.BoxGeometry(0.03, 0.28, 0.05), color: L.silver, m: trs(side * 0.16, 0.52, -0.9, 0.15), tags: ['wing'] })
  }

  // ── 冠军黄铜冠徽记 ──
  parts.push({
    geo: new THREE.LatheGeometry([[0.05, 0], [0.062, 0.012], [0.055, 0.035], [0.066, 0.05]].map(([r, y]) => new THREE.Vector2(r, y)), 8),
    color: L.brass, m: trs(0, 0.26, 0.82), tags: ['crown'],
  })
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    parts.push({ geo: new THREE.ConeGeometry(0.012, 0.032, 4), color: L.brass, m: trs(Math.cos(a) * 0.055, 0.325, 0.82 + Math.sin(a) * 0.055), tags: ['crown'] })
  }

  // ── 4 只轮毂装饰盘（叠加在车轮外侧） ──
  for (const w of WHEELS) {
    const out = Math.sign(w.faceX)
    const faceM = trs(w.faceX, w.c.y, w.c.z, 0, out * Math.PI / 2)
    parts.push({ geo: new THREE.RingGeometry(w.r * 0.48, w.r * 0.6, D ? 12 : 8), color: L.silver, m: faceM, tags: ['rim', w.tag] })
    parts.push({ geo: spokeGeo(w.r * 0.14, w.r * 0.56, 0.018), color: L.silver, m: mm(faceM, trs(0, 0, 0.003)), tags: ['rim', w.tag] })
    parts.push({ geo: new THREE.CircleGeometry(0.03, 6), color: L.brass, m: mm(faceM, trs(0, 0, 0.005)), tags: [w.tag] })
  }

  const merged = mergeKartParts(parts)
  const geo = merged.geo
  const ranges = merged.ranges
  const posAttr = geo.attributes.position as THREE.BufferAttribute
  const norAttr = geo.attributes.normal as THREE.BufferAttribute
  const colAttr = geo.attributes.color as THREE.BufferAttribute
  const basePos = new Float32Array(posAttr.array)
  const baseNor = new Float32Array(norAttr.array)

  const mesh = new THREE.Mesh(geo, toon.slot('toon', geo))
  mesh.name = 'mld-kart-hero-mesh'
  mesh.castShadow = false
  mesh.receiveShadow = false
  const group = new THREE.Group()
  group.name = 'mld-kart-hero'
  group.rotation.order = 'YXZ'
  group.add(mesh)

  let disposed = false
  let t = 0
  const wheelAng = [0, 0, 0, 0]
  let lastSteer = NaN
  let lastWheelSteer = NaN
  let lastLedKey = ''
  let wingOn = true
  let crownOn = true
  const tmpM = new THREE.Matrix4()
  const tmpR = new THREE.Matrix4()
  const tmpN = new THREE.Matrix3()
  const tmpV = new THREE.Vector3()
  const tmpC = new THREE.Color()
  const centroid = new THREE.Vector3()

  const segsOf = (tag: string): KartRange[] => ranges.get(tag) ?? []

  /** 把 base 顶点按矩阵变换写入当前段（位置 + 法线）。 */
  const applySegs = (segs: readonly KartRange[], m: THREE.Matrix4) => {
    tmpN.getNormalMatrix(m)
    const pa = posAttr.array as Float32Array
    const na = norAttr.array as Float32Array
    for (const s of segs) {
      for (let i = s.start; i < s.start + s.count; i++) {
        tmpV.set(basePos[i * 3], basePos[i * 3 + 1], basePos[i * 3 + 2]).applyMatrix4(m)
        pa[i * 3] = tmpV.x; pa[i * 3 + 1] = tmpV.y; pa[i * 3 + 2] = tmpV.z
        tmpV.set(baseNor[i * 3], baseNor[i * 3 + 1], baseNor[i * 3 + 2]).applyMatrix3(tmpN).normalize()
        na[i * 3] = tmpV.x; na[i * 3 + 1] = tmpV.y; na[i * 3 + 2] = tmpV.z
      }
    }
  }

  const paintSegs = (segs: readonly KartRange[], hex: number) => {
    tmpC.setHex(hex)
    const ca = colAttr.array as Float32Array
    for (const s of segs) {
      for (let i = s.start; i < s.start + s.count; i++) {
        ca[i * 3] = tmpC.r; ca[i * 3 + 1] = tmpC.g; ca[i * 3 + 2] = tmpC.b
      }
    }
    colAttr.needsUpdate = true
  }

  /** 显隐：隐藏时把整段顶点收拢到段质心（退化三角形，不产生像素）。 */
  const setSegsVisible = (segs: readonly KartRange[], on: boolean) => {
    const pa = posAttr.array as Float32Array
    for (const s of segs) {
      if (on) {
        for (let i = s.start; i < s.start + s.count; i++) {
          pa[i * 3] = basePos[i * 3]; pa[i * 3 + 1] = basePos[i * 3 + 1]; pa[i * 3 + 2] = basePos[i * 3 + 2]
        }
      } else {
        centroid.set(0, 0, 0)
        for (let i = s.start; i < s.start + s.count; i++) centroid.add(tmpV.set(basePos[i * 3], basePos[i * 3 + 1], basePos[i * 3 + 2]))
        centroid.multiplyScalar(1 / s.count)
        for (let i = s.start; i < s.start + s.count; i++) {
          pa[i * 3] = centroid.x; pa[i * 3 + 1] = centroid.y; pa[i * 3 + 2] = centroid.z
        }
      }
    }
    posAttr.needsUpdate = true
  }

  const setLivery = (o: HeroLivery) => {
    if (disposed) return
    paintSegs(segsOf('stripe'), o.stripe)
    paintSegs(segsOf('accent'), o.accent)
    paintSegs(segsOf('wingMain'), o.primary)
    paintSegs(segsOf('rim'), o.rim)
    if (o.hasGtWing !== wingOn) {
      wingOn = o.hasGtWing
      setSegsVisible(segsOf('wing'), wingOn)
    }
    if (o.hasCrown !== crownOn) {
      crownOn = o.hasCrown
      setSegsVisible(segsOf('crown'), crownOn)
    }
  }
  setLivery({ primary: 0xd8262a, stripe: L.base, accent: L.carbon, rim: L.silver, hasGtWing: true, hasCrown: false })

  const update = (pose: HeroPose | null, worldOrigin: readonly [number, number], groundY: number, dt: number, state: HeroState) => {
    if (disposed) return
    if (!pose || !state.visible) {
      group.visible = false
      return
    }
    group.visible = true
    group.position.set(worldOrigin[0] + pose.x, groundY, worldOrigin[1] + pose.z)
    group.rotation.set(0, pose.yaw, pose.roll)
    const step = clamp(dt, 0, 0.1)
    t += step
    const speed = Math.max(0, state.speed)
    const steer = clamp(state.steer, -1, 1)

    // 方向盘：绕盘轴 ±0.62 rad
    const steerAng = steer * STEER_MAX
    if (steerAng !== lastSteer) {
      lastSteer = steerAng
      tmpM.makeTranslation(STEER_C.x, STEER_C.y, STEER_C.z)
      tmpR.makeRotationAxis(STEER_AXIS, steerAng)
      tmpM.multiply(tmpR)
      tmpR.makeTranslation(-STEER_C.x, -STEER_C.y, -STEER_C.z)
      tmpM.multiply(tmpR)
      applySegs(segsOf('steer'), tmpM)
      posAttr.needsUpdate = true
      norAttr.needsUpdate = true
    }

    // 轮毂：随速自转，前轮随 steer 偏转
    let spun = steerAng !== lastWheelSteer
    lastWheelSteer = steerAng
    for (let i = 0; i < WHEELS.length; i++) {
      const w = WHEELS[i]
      const ang = wheelAng[i] + (speed / w.r) * step
      if (ang !== wheelAng[i]) spun = true
      wheelAng[i] = ang
      const yaw = w.front ? steer * WHEEL_STEER_MAX : 0
      tmpM.makeTranslation(w.c.x, w.c.y, w.c.z)
      if (yaw !== 0) {
        tmpR.makeRotationY(yaw)
        tmpM.multiply(tmpR)
      }
      tmpR.makeRotationX(-ang)
      tmpM.multiply(tmpR)
      tmpR.makeTranslation(-w.c.x, -w.c.y, -w.c.z)
      tmpM.multiply(tmpR)
      applySegs(segsOf(w.tag), tmpM)
    }
    if (spun) {
      posAttr.needsUpdate = true
      norAttr.needsUpdate = true
    }

    // LED 转速灯：绿 → 琥珀 → 红 → 闪白
    const f = clamp01(speed / 16 + state.charge * 0.25 + state.driftTier * 0.08 + (state.boost ? 0.3 : 0))
    const lit = Math.round(f * LED_N)
    const flash = f >= 0.999 && Math.sin(t * 28) > 0
    const ledKey = `${lit}|${flash}`
    if (ledKey !== lastLedKey) {
      lastLedKey = ledKey
      const segs = segsOf('led')
      for (let i = 0; i < segs.length && i < LED_N; i++) {
        const hex = flash ? LED_WHITE : i < lit ? (i < 3 ? LED_GREEN : i < 5 ? LED_AMBER : LED_RED) : LED_OFF
        paintSegs([segs[i]], hex)
      }
    }
  }

  return {
    group,
    get tri() {
      return posAttr.count / 3
    },
    setLivery,
    update,
    dispose() {
      if (disposed) return
      disposed = true
      geo.dispose()
      group.removeFromParent()
    },
  }
}

/** 五辐条平面（xy 平面、法线 +z）：每辐 2 △。 */
function spokeGeo(rIn: number, rOut: number, halfW: number, n = 5): THREE.BufferGeometry {
  const pos = new Float32Array(n * 6 * 3)
  const nor = new Float32Array(n * 6 * 3)
  let o = 0
  const put = (x: number, y: number) => {
    pos[o * 3] = x; pos[o * 3 + 1] = y; pos[o * 3 + 2] = 0
    nor[o * 3] = 0; nor[o * 3 + 1] = 0; nor[o * 3 + 2] = 1
    o++
  }
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const ca = Math.cos(a), sa = Math.sin(a)
    const px = -sa * halfW, py = ca * halfW
    const x0 = ca * rIn, y0 = sa * rIn
    const x1 = ca * rOut, y1 = sa * rOut
    put(x0 + px, y0 + py); put(x1 + px, y1 + py); put(x1 - px, y1 - py)
    put(x0 + px, y0 + py); put(x1 - px, y1 - py); put(x0 - px, y0 - py)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  return g
}