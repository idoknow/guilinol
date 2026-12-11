/**
 * D式漂移 · 高精卡丁车几何（europe.kart）：曲线雕塑车身（Extrude / Lathe / Tube）+ 车灯，双档面数预算。
 * createKartRigPatcher 原位热替换 lands/europe/karts.ts 的两张 InstancedMesh（0 新增 DC，保留 name 与 onBeforeRender）。
 * 坐标系与 karts.ts 严格一致：+z 车头、y=0 地面、总长 ≈2.08 m、总宽 ≈1.36 m，第一人称眼位 (0, 0.95, 0.04) 不被遮挡。
 * 涂装（livery）：白件 0xffffff 吃 instanceColor 队色 / 玩家定制色，辅件碳纤 / 哑银 / 黄铜 / 橡胶 / 卡钳红固定。
 */
import * as THREE from 'three'

export type KartTier = 'desktop' | 'mobile'

/** 涂装基色（白件吃实例色，其余为辅件固定色）。 */
export const KART_LIVERY = {
  base: 0xffffff,
  carbon: 0x1e2228,
  silver: 0xb8c0ca,
  brass: 0xcfa14a,
  rubber: 0x17181c,
  caliper: 0xd82824,
} as const

// ── 合批（非索引 position / normal / color，与 kit.Bucket 同口径线性顶点色） ──

export interface KartPart {
  geo: THREE.BufferGeometry
  color: number
  m?: THREE.Matrix4
  /** 功能分组标签（hero-rig 按段做逐帧动画 / 换色 / 显隐）。 */
  tags?: readonly string[]
}
export interface KartRange { start: number; count: number }
export interface KartMerged {
  geo: THREE.BufferGeometry
  ranges: Map<string, KartRange[]>
}

const ID = new THREE.Matrix4()

/** 合批并释放输入几何；ranges 记录每个 tag 的顶点段（可能多段）。 */
export function mergeKartParts(parts: readonly KartPart[]): KartMerged {
  let count = 0
  for (const p of parts) count += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const ranges = new Map<string, KartRange[]>()
  const nm = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const n = new THREE.Vector3()
  const c = new THREE.Color()
  let o = 0
  for (const p of parts) {
    const g = p.geo
    if (!g.attributes.normal) g.computeVertexNormals()
    const m = p.m ?? ID
    nm.getNormalMatrix(m)
    c.setHex(p.color)
    const P = g.attributes.position
    const N = g.attributes.normal
    const idx = g.index
    const len = idx ? idx.count : P.count
    const start = o
    for (let i = 0; i < len; i++) {
      const k = idx ? idx.getX(i) : i
      v.fromBufferAttribute(P, k).applyMatrix4(m)
      n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize()
      pos[o * 3] = v.x
      pos[o * 3 + 1] = v.y
      pos[o * 3 + 2] = v.z
      nor[o * 3] = n.x
      nor[o * 3 + 1] = n.y
      nor[o * 3 + 2] = n.z
      col[o * 3] = c.r
      col[o * 3 + 1] = c.g
      col[o * 3 + 2] = c.b
      o++
    }
    for (const tag of p.tags ?? []) {
      const list = ranges.get(tag) ?? []
      list.push({ start, count: o - start })
      ranges.set(tag, list)
    }
    g.dispose()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.computeBoundingSphere()
  geo.computeBoundingBox()
  return { geo, ranges }
}

// ── 几何工具 ──

function trs(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(sx, sy, sz),
  )
}
function mm(...ms: THREE.Matrix4[]): THREE.Matrix4 {
  const out = new THREE.Matrix4()
  for (const m of ms) out.multiply(m)
  return out
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d)
const lathe = (pts: readonly (readonly [number, number])[], seg: number) =>
  new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg)
const tube = (pts: readonly (readonly [number, number, number])[], seg: number, radial: number, r: number) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z))), seg, r, radial, false)
const extrude = (shape: THREE.Shape, depth: number, bevel: number, bevelSeg: number, curveSeg: number) =>
  new THREE.ExtrudeGeometry(shape, {
    depth, steps: 1, curveSegments: curveSeg,
    bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.85, bevelSegments: bevelSeg,
  })

/** 五辐条平面（xy 平面、法线 +z，与轮圈环同朝向）：每辐 2 △，凹面轮毂的轻量辐条。 */
function spokes(rIn: number, rOut: number, halfW: number, n = 5): THREE.BufferGeometry {
  const pos = new Float32Array(n * 6 * 3)
  const nor = new Float32Array(n * 6 * 3)
  let o = 0
  const put = (x: number, y: number, z: number) => {
    pos[o * 3] = x; pos[o * 3 + 1] = y; pos[o * 3 + 2] = z
    nor[o * 3] = 0; nor[o * 3 + 1] = 0; nor[o * 3 + 2] = 1
    o++
  }
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const ca = Math.cos(a), sa = Math.sin(a)
    const px = -sa * halfW, py = ca * halfW
    const x0 = ca * rIn, y0 = sa * rIn
    const x1 = ca * rOut, y1 = sa * rOut
    put(x0 + px, y0 + py, 0); put(x1 + px, y1 + py, 0); put(x1 - px, y1 - py, 0)
    put(x0 + px, y0 + py, 0); put(x1 - px, y1 - py, 0); put(x0 - px, y0 - py, 0)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  return g
}

/** 侧面拱弧轮廓（u = 世界 z，v = 世界 y）挤出后旋转使挤出方向朝世界 x。 */
function sideExtrudeM(depth: number, x = 0): THREE.Matrix4 {
  return mm(trs(x + depth / 2, 0, 0), trs(0, 0, 0, 0, -Math.PI / 2))
}
/** 平面轮廓（u = 世界 x，v = 世界 z）挤出成水平壳体（底面落在 baseY）。 */
function planExtrudeM(depth: number, bevel: number, baseY: number): THREE.Matrix4 {
  return mm(trs(0, baseY + depth + bevel, 0), trs(0, 0, 0, Math.PI / 2))
}

// ── 高精车身 ──

export interface KartGeoOpts { wing?: boolean; crown?: boolean }
export interface KartGeoSet {
  body: THREE.BufferGeometry
  lights: THREE.BufferGeometry
  triBody: number
  triLights: number
}

/** 车轮（宽胎 + 凹面五辐 + 鲜红卡钳）；返回部件列表。 */
function wheelParts(x: number, z: number, r: number, w: number, desktop: boolean): KartPart[] {
  const L = KART_LIVERY
  const seg = desktop ? 14 : 10
  const out = Math.sign(x)
  const faceX = x + out * (w / 2 + 0.002)
  const faceM = trs(faceX, r, z, 0, out * Math.PI / 2)
  const parts: KartPart[] = [
    { geo: new THREE.CylinderGeometry(r, r, w, seg, 1, true), color: L.rubber, m: mm(trs(x, r, z), trs(0, 0, 0, 0, 0, Math.PI / 2)) },
    { geo: new THREE.RingGeometry(r * 0.55, r, seg), color: L.rubber, m: faceM },
    { geo: spokes(r * 0.16, r * 0.53, 0.024), color: 0xeef2f7, m: mm(faceM, trs(0, 0, 0.004)) },
    { geo: new THREE.CircleGeometry(0.035, 6), color: 0xffe082, m: mm(faceM, trs(0, 0, 0.006)) },
    { geo: box(0.05, 0.075, 0.045), color: L.caliper, m: trs(x, r * 0.72, z - r * 0.3) },
  ]
  if (desktop) {
    parts.push(
      { geo: new THREE.CircleGeometry(r, seg), color: L.rubber, m: trs(x - out * (w / 2 + 0.002), r, z, 0, -out * Math.PI / 2) },
      { geo: new THREE.RingGeometry(r * 0.49, r * 0.59, 10), color: 0xdce4ee, m: mm(faceM, trs(0, 0, 0.002)) },
    )
  }
  return parts
}

/**
 * 雕塑级卡丁车：前鼻锥 / 侧箱 / 桶形座椅 / 引擎舱 / 双炮筒排气 / 扩散器 / 防滚架 / GT 尾翼 / 宽胎五辐 / 赛盘基底。
 * 桌面 triBody+triLights ≤ 2200，移动 ≤ 900；白件吃实例队色。
 */
export function buildHighDetailKartGeo(tier: KartTier, opts?: KartGeoOpts): KartGeoSet {
  const D = tier === 'desktop'
  const L = KART_LIVERY
  const wing = opts?.wing ?? D
  const crown = opts?.crown ?? false
  const body: KartPart[] = []
  const lights: KartPart[] = []

  // 底盘
  body.push({ geo: box(1.02, 0.045, 1.9), color: L.carbon, m: trs(0, 0.05, 0) })

  // 1) 流线前鼻锥：侧面拱弧挤出 + 平滑倒角
  const nose = new THREE.Shape()
  nose.moveTo(0.34, 0.08)
  nose.quadraticCurveTo(0.62, 0.1, 0.79, 0.24)
  nose.quadraticCurveTo(0.91, 0.31, 0.975, 0.255)
  nose.lineTo(0.975, 0.15)
  nose.quadraticCurveTo(0.72, 0.085, 0.34, 0.08)
  body.push({ geo: extrude(nose, 0.4, 0.032, D ? 2 : 1, D ? 3 : 2), color: L.base, m: sideExtrudeM(0.4) })
  // 前扰流下唇
  body.push({ geo: box(0.62, 0.028, 0.2), color: L.carbon, m: trs(0, 0.065, 0.9, 0.1) })
  // 前弧形防撞管
  body.push({
    geo: tube([[-0.55, 0.14, 0.76], [-0.42, 0.15, 0.93], [0, 0.16, 0.97], [0.42, 0.15, 0.93], [0.55, 0.14, 0.76]], D ? 8 : 4, D ? 5 : 4, 0.032),
    color: L.rubber,
  })
  // 椭圆赛号底牌（碳底 + 黄铜圈）
  const plateM = mm(trs(0, 0.265, 0.82, -1.2), trs(0, 0, 0, 0, 0, 0, 0.15, 0.11, 1))
  body.push({ geo: new THREE.CircleGeometry(1, D ? 12 : 8), color: L.carbon, m: plateM })
  if (D) body.push({ geo: new THREE.RingGeometry(0.9, 1, 12), color: L.brass, m: mm(plateM, trs(0, 0, 0.001)) })

  // 2) 双侧空气动力学侧箱（梯形斜切 + 倒角，内收留出外露宽胎霸气姿态）
  const podPts: readonly (readonly [number, number])[] = [[0.28, -0.5], [0.54, -0.42], [0.56, 0.1], [0.42, 0.34], [0.28, 0.3]]
  for (const side of [1, -1]) {
    const pts = side > 0 ? podPts : podPts.map(([u, v]) => [-u, v] as const).reverse()
    const sh = new THREE.Shape()
    sh.moveTo(pts[0][0], pts[0][1])
    for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1])
    sh.closePath()
    body.push({ geo: extrude(sh, 0.19, 0.024, 1, 1), color: L.base, m: planExtrudeM(0.19, 0.024, 0.1) })
    body.push({ geo: box(0.15, 0.09, 0.05), color: L.carbon, m: trs(side * 0.46, 0.235, 0.345) })
    if (D) body.push({ geo: box(0.018, 0.075, 0.28), color: L.silver, m: trs(side * 0.575, 0.3, -0.08, 0, -side * 0.12) })
  }

  // 3) 桶形赛车座椅（坐垫 + 环抱靠背 + 护肩侧翼）
  const pan = new THREE.Shape()
  pan.moveTo(-0.19, -0.22)
  pan.lineTo(0.19, -0.22)
  pan.quadraticCurveTo(0.22, 0, 0.19, 0.2)
  pan.lineTo(-0.19, 0.2)
  pan.quadraticCurveTo(-0.22, 0, -0.19, -0.22)
  body.push({ geo: extrude(pan, 0.05, D ? 0.016 : 0, 1, D ? 3 : 2), color: L.carbon, m: mm(planExtrudeM(0.05, D ? 0.016 : 0, 0.125), trs(0, 0, -0.02)) })
  const back = new THREE.Shape()
  back.moveTo(-0.16, 0.18)
  back.quadraticCurveTo(-0.24, 0.4, -0.28, 0.58)
  back.lineTo(-0.345, 0.6)
  back.quadraticCurveTo(-0.33, 0.36, -0.24, 0.16)
  back.closePath()
  body.push({ geo: extrude(back, 0.4, D ? 0.024 : 0, 1, D ? 4 : 2), color: L.carbon, m: sideExtrudeM(0.4) })
  if (D) {
    for (const side of [1, -1]) {
      body.push({
        geo: lathe([[0, 0], [0.06, 0.03], [0.055, 0.12], [0, 0.19]], 6),
        color: L.carbon, m: trs(side * 0.195, 0.42, -0.24, -0.25),
      })
    }
  }

  // 4) 引擎舱 + 双炮筒排气 + 扩散器 + 防滚架
  body.push({ geo: box(0.32, 0.2, 0.24), color: L.silver, m: trs(0, 0.3, -0.7) })
  body.push({ geo: box(0.36, 0.018, 0.26), color: L.carbon, m: trs(0, 0.36, -0.7) })
  if (D) body.push({ geo: box(0.36, 0.018, 0.26), color: L.carbon, m: trs(0, 0.42, -0.7) })
  body.push({ geo: new THREE.CylinderGeometry(0.07, 0.08, 0.1, D ? 8 : 6), color: L.silver, m: trs(0, 0.47, -0.7) })
  for (const side of [1, -1]) {
    body.push({
      geo: tube([[side * 0.1, 0.36, -0.8], [side * 0.15, 0.44, -0.9], [side * 0.17, 0.52, -0.99]], D ? 5 : 3, D ? 5 : 4, 0.034),
      color: L.silver,
    })
    body.push({ geo: new THREE.CylinderGeometry(0.042, 0.042, 0.05, D ? 8 : 6, 1, true), color: L.silver, m: trs(side * 0.175, 0.545, -1.005, -0.9) })
  }
  body.push({ geo: box(0.5, 0.03, 0.2), color: L.carbon, m: trs(0, 0.085, -0.95, 0.18) })
  for (const fx of [-0.18, 0, 0.18]) body.push({ geo: box(0.016, 0.09, 0.2), color: L.carbon, m: trs(fx, 0.12, -0.95, 0.18) })
  body.push({
    geo: tube([[-0.22, 0.34, -0.42], [-0.18, 0.66, -0.46], [0, 0.76, -0.47], [0.18, 0.66, -0.46], [0.22, 0.34, -0.42]], D ? 8 : 5, D ? 5 : 4, 0.026),
    color: L.silver,
  })

  // 5) 双片 GT 尾翼（端板 + 双鹅颈支架）
  if (wing) {
    body.push({ geo: box(0.96, 0.022, 0.2), color: L.base, m: trs(0, 0.585, -0.9, -0.16) })
    body.push({ geo: box(0.96, 0.018, 0.1), color: L.base, m: trs(0, 0.645, -0.975, -0.38) })
    const end = new THREE.Shape()
    end.moveTo(-0.8, 0.52)
    end.lineTo(-1.02, 0.52)
    end.lineTo(-1.02, 0.7)
    end.quadraticCurveTo(-0.9, 0.71, -0.8, 0.66)
    end.closePath()
    for (const side of [1, -1]) {
      body.push({ geo: extrude(end, 0.016, 0.006, 1, 2), color: L.carbon, m: sideExtrudeM(0.016, side * 0.485) })
      body.push({ geo: box(0.03, 0.2, 0.05), color: L.silver, m: trs(side * 0.16, 0.48, -0.88, 0.15) })
    }
  }

  // 冠军黄铜冠徽记（选装）
  if (crown) {
    body.push({ geo: lathe([[0.05, 0], [0.062, 0.012], [0.055, 0.035], [0.066, 0.05]], 8), color: L.brass, m: trs(0, 0.265, 0.84) })
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2
      body.push({ geo: new THREE.ConeGeometry(0.012, 0.032, 4), color: L.brass, m: trs(Math.cos(a) * 0.055, 0.33, 0.84 + Math.sin(a) * 0.055) })
    }
  }

  // 6) 四轮（前 r=0.195 / 后宽胎 r=0.225，清晰外露于内收侧箱之外，姿态低趴宽体且总半宽 ≤ 0.68 m）
  body.push(...wheelParts(0.565, 0.62, 0.195, 0.2, D))
  body.push(...wheelParts(-0.565, 0.62, 0.195, 0.2, D))
  body.push(...wheelParts(0.558, -0.62, 0.225, 0.22, D))
  body.push(...wheelParts(-0.558, -0.62, 0.225, 0.22, D))

  // 7) 方向盘柱 + 复古赛盘基底（驾驶舱内，不挡前方视野）
  body.push({ geo: new THREE.CylinderGeometry(0.02, 0.024, 0.22, 6), color: L.carbon, m: trs(0, 0.48, 0.4, -0.785) })
  const wheelM = trs(0, 0.54, 0.34, -1.05)
  body.push({ geo: lathe([[0.09, -0.015], [0.12, -0.012], [0.12, 0.012], [0.09, 0.015]], D ? 8 : 6), color: L.rubber, m: wheelM })
  for (const a of D ? [0, 2.094, 4.189] : [0, Math.PI]) {
    body.push({ geo: box(0.1, 0.014, 0.02), color: L.silver, m: mm(wheelM, trs(0, 0, 0, 0, a), trs(0.05, 0, 0)) })
  }
  if (D) body.push({ geo: new THREE.CylinderGeometry(0.028, 0.028, 0.02, 6), color: L.brass, m: wheelM })
  else body.push({ geo: new THREE.CircleGeometry(0.028, 6), color: L.brass, m: mm(wheelM, trs(0, 0.011, 0, -Math.PI / 2)) })

  // 车灯（night 槽）：前双圆复古 GP 炮筒暖白大灯（桌面含碳纤灯筒，移动档省面留纯透镜）/ 翼缘示宽条 / 贯穿绯红尾灯 / F1 雨灯
  for (const side of [1, -1]) {
    if (D) body.push({ geo: new THREE.CylinderGeometry(0.058, 0.062, 0.09, 10), color: L.carbon, m: trs(side * 0.27, 0.24, 0.92, Math.PI / 2) })
    lights.push({ geo: new THREE.CircleGeometry(0.052, D ? 10 : 8), color: 0xfff2cc, m: trs(side * 0.27, 0.24, 0.968) })
    lights.push({ geo: box(0.28, 0.032, 0.02), color: 0xff2a20, m: trs(side * 0.23, 0.35, -1.045) })
    if (wing && D) lights.push({ geo: box(0.09, 0.014, 0.012), color: 0xffb03a, m: trs(side * 0.44, 0.6, -0.9) })
  }
  lights.push({ geo: box(0.16, 0.016, 0.02), color: 0xff2a20, m: trs(0, 0.35, -1.045) })
  lights.push({ geo: box(0.045, 0.045, 0.018), color: 0xff5040, m: trs(0, 0.26, -1.05) })

  const b = mergeKartParts(body)
  const l = mergeKartParts(lights)
  return {
    body: b.geo,
    lights: l.geo,
    triBody: b.geo.attributes.position.count / 3,
    triLights: l.geo.attributes.position.count / 3,
  }
}

// ── 原位热替换（0 新增 DC） ──

export interface KartPatchResult { patched: boolean; bodyMesh: THREE.InstancedMesh | null }
export interface KartRigPatcher {
  sync(sceneRoot: THREE.Object3D | null, playerInstanceIdx: number | null, playerColorHex: number | null): KartPatchResult
  restore(): void
}

const RIG_NAME = 'mld-europe-karts'
const BODY_NAME = 'mld-europe-karts-body'
const LIGHTS_NAME = 'mld-europe-karts-lights'

/** 查找并原位替换 mld-europe-karts 的 body / lights 几何；restore() 100% 还原原几何与原队色。 */
export function createKartRigPatcher(tier: KartTier): KartRigPatcher {
  let built: KartGeoSet | null = null
  let saved: {
    bodyMesh: THREE.InstancedMesh
    lightsMesh: THREE.InstancedMesh
    bodyGeo: THREE.BufferGeometry
    lightsGeo: THREE.BufferGeometry
    colors: Float32Array | null
  } | null = null
  let lastIdx: number | null = null
  let lastHex: number | null = null
  const tmp = new THREE.Color()

  const writeColors = (idx: number | null, hex: number | null) => {
    if (!saved) return
    const mesh = saved.bodyMesh
    if (idx !== lastIdx || hex !== lastHex) {
      if (!mesh.instanceColor && idx != null && hex != null) {
        for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, tmp.setHex(0xffffff))
      }
      if (mesh.instanceColor) {
        if (saved.colors) mesh.instanceColor.array.set(saved.colors)
        if (idx != null && hex != null && idx >= 0 && idx < mesh.count) mesh.setColorAt(idx, tmp.setHex(hex))
        mesh.instanceColor.needsUpdate = true
      }
      lastIdx = idx
      lastHex = hex
    }
  }

  const restore = () => {
    if (!saved) return
    saved.bodyMesh.geometry = saved.bodyGeo
    saved.lightsMesh.geometry = saved.lightsGeo
    if (saved.colors && saved.bodyMesh.instanceColor) {
      saved.bodyMesh.instanceColor.array.set(saved.colors)
      saved.bodyMesh.instanceColor.needsUpdate = true
    } else if (!saved.colors) {
      saved.bodyMesh.instanceColor = null
    }
    built?.body.dispose()
    built?.lights.dispose()
    built = null
    saved = null
    lastIdx = null
    lastHex = null
  }

  return {
    sync(sceneRoot, playerInstanceIdx, playerColorHex) {
      if (!sceneRoot) return { patched: false, bodyMesh: null }
      const rig = sceneRoot.name === RIG_NAME ? sceneRoot : sceneRoot.getObjectByName(RIG_NAME)
      if (!rig) return { patched: false, bodyMesh: null }
      const bodyMesh = rig.getObjectByName(BODY_NAME)
      const lightsMesh = rig.getObjectByName(LIGHTS_NAME)
      if (!(bodyMesh instanceof THREE.InstancedMesh) || !(lightsMesh instanceof THREE.InstancedMesh)) {
        return { patched: false, bodyMesh: null }
      }
      if (saved && saved.bodyMesh !== bodyMesh) restore()
      if (!saved) {
        built = buildHighDetailKartGeo(tier)
        saved = {
          bodyMesh,
          lightsMesh,
          bodyGeo: bodyMesh.geometry,
          lightsGeo: lightsMesh.geometry,
          colors: bodyMesh.instanceColor ? new Float32Array(bodyMesh.instanceColor.array) : null,
        }
        bodyMesh.geometry = built.body
        lightsMesh.geometry = built.lights
        lastIdx = null
        lastHex = null
      }
      writeColors(playerInstanceIdx, playerColorHex)
      return { patched: true, bodyMesh }
    },
    restore,
  }
}