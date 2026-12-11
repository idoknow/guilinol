/**
 * 笑满天 · 梦幻城堡 高精 3D 雕塑与建筑精装构建器。
 *
 * 桌面 8 DC：静态城堡合批 / 场外陈设合批 / 星盘地坪 / 水镜 / 玫瑰窗 / 秘门 / 圣光束 / 动态实例。
 * 移动 6 DC：地坪烘入静态合批、省略光幕，动态雕塑自动降分段。
 * 全部动态奇观（浑天仪、吊灯、全息城堡、星轨环、踏光条）共用一个 InstancedMesh：
 * 单位几何 = 细 Torus 环 + 中心 Icosahedron 星核，环实例自带嵌套晶核，零额外 DC。
 */
import * as THREE from 'three'
import { Bucket, Kit, T, mul, triangleCount } from '../../../kit.ts'
import { CASTLE_ANCHORS, CASTLE_ORIGIN, CASTLE_PALETTE, CASTLE_PROPS, STAR_CUES } from './contract.ts'
import type { CastleShaderSet } from './shaders.ts'

export interface CastleSceneState {
  readonly night: number
  readonly chapter: number
  readonly resonance: number
  readonly pulse: number
  readonly activeCueIdx: number
  readonly litSteps: number
  readonly tourActive: boolean
  readonly sovereign: boolean
  readonly themePrimary: number
  readonly themeAccent: number
}

export interface CastleSceneRig {
  readonly group: THREE.Group
  readonly castleGroup: THREE.Group
  readonly propsGroup: THREE.Group
  readonly stats: { readonly drawCalls: number; readonly triangles: number }
  update(dt: number, t: number, state: CastleSceneState): void
  setVisible(castleVis: boolean, propsVis: boolean, innerVis?: boolean): void
  dispose(): void
}

const P = CASTLE_PALETTE
const A = CASTLE_ANCHORS

// ── 小工具 ──────────────────────────────────────────────────────────────

type V2 = readonly [number, number]

function latheGeo(pts: readonly V2[], seg: number, phiStart = 0, phiLength = Math.PI * 2): THREE.LatheGeometry {
  return new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg, phiStart, phiLength)
}

function starShape(ro: number, ri: number, n: number): THREE.Shape {
  const s = new THREE.Shape()
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? ro : ri
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) s.moveTo(x, y)
    else s.lineTo(x, y)
  }
  s.closePath()
  return s
}

/** 哥特尖券轮廓：宽 w、直段 straight、尖顶 peak。 */
function gothicShape(w: number, straight: number, peak: number): THREE.Shape {
  const hw = w / 2
  const s = new THREE.Shape()
  s.moveTo(-hw, 0)
  s.lineTo(-hw, straight)
  s.quadraticCurveTo(-hw, peak * 0.86, 0, peak)
  s.quadraticCurveTo(hw, peak * 0.86, hw, straight)
  s.lineTo(hw, 0)
  s.closePath()
  return s
}

interface MergePart {
  g: THREE.BufferGeometry
  m: THREE.Matrix4
}

/** 合并非索引 BufferGeometry（position / normal / uv 齐平），输入几何展开后即释放。 */
function mergeParts(parts: readonly MergePart[]): THREE.BufferGeometry {
  const expanded: { g: THREE.BufferGeometry; m: THREE.Matrix4 }[] = []
  let count = 0
  for (const p of parts) {
    const g = p.g.index ? p.g.toNonIndexed() : p.g
    if (g !== p.g) p.g.dispose()
    if (!g.attributes.normal) g.computeVertexNormals()
    count += g.attributes.position.count
    expanded.push({ g, m: p.m })
  }
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const nm = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const n = new THREE.Vector3()
  let o = 0
  for (const { g, m } of expanded) {
    const PA = g.attributes.position
    const NA = g.attributes.normal
    const UA = g.attributes.uv
    nm.getNormalMatrix(m)
    for (let i = 0; i < PA.count; i++) {
      v.fromBufferAttribute(PA, i).applyMatrix4(m)
      n.fromBufferAttribute(NA, i).applyMatrix3(nm).normalize()
      pos[o * 3] = v.x
      pos[o * 3 + 1] = v.y
      pos[o * 3 + 2] = v.z
      nor[o * 3] = n.x
      nor[o * 3 + 1] = n.y
      nor[o * 3 + 2] = n.z
      uv[o * 2] = UA ? UA.getX(i) : 0
      uv[o * 2 + 1] = UA ? UA.getY(i) : 0
      o++
    }
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  out.computeBoundingSphere()
  return out
}

const RX_FLAT = -Math.PI / 2

// ── 工厂 ────────────────────────────────────────────────────────────────

export function buildCastleScene(opts: {
  tier: 'desktop' | 'mobile'
  toonSlot: (geo: THREE.BufferGeometry) => THREE.Material
  shaders: CastleShaderSet
  gy: number
  bookY: number
  photoY: number
}): CastleSceneRig {
  const D = opts.tier === 'desktop'
  const { shaders, gy, bookY, photoY } = opts
  const LATHE = D ? 14 : 8
  const LATHE_FINE = D ? 16 : 10
  const ARC = D ? 14 : 8
  const TOR = D ? 12 : 6

  const group = new THREE.Group()
  group.name = 'mld-dream-castle'
  const castleGroup = new THREE.Group()
  castleGroup.name = 'mld-dream-castle-castle'
  castleGroup.position.set(CASTLE_ORIGIN.x, gy, CASTLE_ORIGIN.z)
  const innerGroup = new THREE.Group()
  innerGroup.name = 'mld-dream-castle-inner'
  castleGroup.add(innerGroup)
  const propsGroup = new THREE.Group()
  propsGroup.name = 'mld-dream-castle-props'
  group.add(castleGroup, propsGroup)

  const owned: THREE.BufferGeometry[] = []
  const temps: THREE.BufferGeometry[] = []
  const keep = <G extends THREE.BufferGeometry>(g: G): G => {
    temps.push(g)
    return g
  }
  /** 自定义几何入桶（owned = false，模板统一在 build 后释放）。 */
  const put = (k: Kit, g: THREE.BufferGeometry, c: number, m: THREE.Matrix4): void => {
    k.bucket.add(g, mul(k.m, m), c, k.phase, false)
  }

  // ── 模块 1：城堡局部系静态精雕合批 ────────────────────────────────────
  const cb = new Bucket()
  const ck = new Kit(cb)

  // 中央星辉水镜泉精雕石台 (0, 0, 2.2)，最大外径 1.62 m。
  const fountain = ck.at(0, 0, A.fountain.z)
  const basinPts: V2[] = [[0, 0], [0.66, 0], [0.7, 0.07], [0.5, 0.14], [0.52, 0.3], [1.12, 0.42], [1.56, 0.5], [1.62, 0.57], [1.55, 0.62], [1.4, 0.56], [1.32, 0.5]]
  put(fountain, keep(latheGeo(basinPts, LATHE_FINE)), P.warmStone, T(0, 0, 0))
  put(fountain, keep(new THREE.TorusGeometry(1.5, 0.035, 3, ARC)), P.gold, T(0, 0.585, 0, 0, RX_FLAT))
  const spouts = D ? 8 : 6
  const spoutCone = keep(new THREE.ConeGeometry(0.07, 0.16, 6).translate(0, 0.08, 0))
  const spoutBall = keep(new THREE.SphereGeometry(0.05, D ? 5 : 4, 3))
  for (let i = 0; i < spouts; i++) {
    const a = (i / spouts) * Math.PI * 2
    const x = Math.cos(a) * 1.44
    const z = Math.sin(a) * 1.44
    put(fountain, spoutCone, P.goldBright, T(x, 0.6, z, -a))
    put(fountain, spoutBall, P.brass, T(x, 0.74, z))
  }
  // 中央雕花水柱套柱（包覆 y 0.5..2.1 原光秃柱）。
  const shaftPts: V2[] = [[0.14, 0.5], [0.2, 0.56], [0.13, 0.72], [0.16, 1.1], [0.12, 1.5], [0.18, 1.86], [0.24, 2.0], [0.3, 2.06]]
  put(fountain, keep(latheGeo(shaftPts, D ? 12 : 8)), P.cream, T(0, 0, 0))
  put(fountain, keep(new THREE.CylinderGeometry(0.2, 0.2, 0.06, D ? 12 : 8)), P.gold, T(0, 1.13, 0))
  // 上盆多瓣石台。
  const upperPts: V2[] = [[0.1, 2.06], [0.42, 2.08], [0.6, 2.12], [0.62, 2.17], [0.55, 2.19], [0.5, 2.14]]
  put(fountain, keep(latheGeo(upperPts, D ? 14 : 8)), P.warmStone, T(0, 0, 0))

  // 主门凯旋星穹门框 (0, 0, -1.42)，绝不超出 z = -0.95。
  const gate = ck.at(0, 0, -1.42)
  const gateColPts: V2[] = [[0.16, 0], [0.2, 0.08], [0.13, 0.2], [0.15, 1.4], [0.12, 2.3], [0.19, 2.5], [0.24, 2.62], [0.15, 2.7]]
  const gateCol = keep(latheGeo(gateColPts, D ? 12 : 6))
  for (const sx of [-1, 1]) put(gate, gateCol, P.cream, T(sx * 1.5, 0, 0.12))
  const archOuter = gothicShape(3.3, 2.7, 4.1)
  archOuter.holes.push(new THREE.Path(gothicShape(2.62, 2.55, 3.82).getPoints(D ? 6 : 3)))
  const archGeo = keep(new THREE.ExtrudeGeometry(archOuter, { depth: 0.12, bevelEnabled: false, curveSegments: D ? 6 : 3 }))
  put(gate, archGeo, P.gold, T(0, 0, 0.02))
  const crestGeo = keep(new THREE.ExtrudeGeometry(starShape(0.3, 0.13, 5), { depth: 0.07, bevelEnabled: false }))
  put(gate, crestGeo, P.goldBright, T(0, 4.28, 0.06))
  // 双座宫廷铸铜落地星灯柱。
  const lampPts: V2[] = [[0.12, 0], [0.15, 0.05], [0.07, 0.14], [0.06, 1.5], [0.11, 1.62], [0.05, 1.7]]
  const lampGeo = keep(latheGeo(lampPts, D ? 10 : 6))
  const lampStar = keep(new THREE.SphereGeometry(0.11, D ? 6 : 5, D ? 4 : 3))
  for (const sx of [-1, 1]) {
    put(gate, lampGeo, P.bronze, T(sx * 1.95, 0, 0.3))
    put(gate, lampStar, P.amber, T(sx * 1.95, 1.82, 0.3))
  }

  // 前门迎客凯旋星冠拱廊 (0, 0, 6.18)：门洞 3.8 m 净宽、4.3 m 招牌不遮挡。
  const front = ck.at(0, 0, A.frontArch.z)
  const frontColPts: V2[] = [[0.18, 0], [0.22, 0.1], [0.14, 0.24], [0.15, 2.6], [0.12, 3.7], [0.2, 3.9], [0.26, 4.05], [0.16, 4.15]]
  const frontCol = keep(latheGeo(frontColPts, D ? 12 : 6))
  for (const sx of [-1, 1]) {
    put(front, frontCol, P.cream, T(sx * A.frontArch.halfSpan, 0, 0))
    put(front, keep(new THREE.CylinderGeometry(0.24, 0.28, 0.14, D ? 10 : 6)), P.gold, T(sx * A.frontArch.halfSpan, 4.12, 0))
  }
  const crownArc = keep(new THREE.TorusGeometry(A.frontArch.halfSpan, 0.07, 3, ARC, Math.PI * 0.62))
  put(front, crownArc, P.gold, T(0, 4.32, 0, 0, 0, Math.PI * 0.19))
  put(front, keep(new THREE.ExtrudeGeometry(starShape(0.26, 0.11, 5), { depth: 0.06, bevelEnabled: false })), P.goldBright, T(0, 5.16, 0))

  // 中庭宫廷拱廊与丝绒鎏金壁饰（左右内墙 x = ±6.42，z 0.8..5.0）。
  const pilPts: V2[] = [[0.14, 0], [0.17, 0.1], [0.1, 0.22], [0.11, 2.6], [0.17, 2.78], [0.12, 2.9]]
  const pilaster = keep(latheGeo(pilPts, D ? 10 : 4))
  const drapeGeo = keep(new THREE.CylinderGeometry(0.3, 0.34, 1.7, D ? 6 : 4, 1, true, 0, Math.PI))
  const sconceCone = keep(new THREE.ConeGeometry(0.07, 0.14, 5).translate(0, 0.07, 0))
  const sconceBall = keep(new THREE.SphereGeometry(0.055, 4, 3))
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = 1.2 + i * 1.6
      put(ck, pilaster, P.cream, T(sx * 6.42, 0, z))
      put(ck, drapeGeo, P.velvetCrimson, T(sx * 6.36, 1.0, z + 0.78, sx > 0 ? Math.PI : 0))
      put(ck, sconceCone, P.brass, T(sx * 6.32, 2.95, z))
      put(ck, sconceBall, P.amber, T(sx * 6.32, 3.1, z))
    }
  }
  // 二层阳台前沿鎏金星徽栏饰 (y 4.2, z 0.80)。
  const badgeGeo = keep(new THREE.ExtrudeGeometry(starShape(0.11, 0.05, 5), { depth: 0.04, bevelEnabled: false }))
  const badges = D ? 8 : 6
  for (let i = 0; i < badges; i++) {
    const x = -A.balcony.halfW + ((i + 0.5) / badges) * A.balcony.halfW * 2
    put(ck, badgeGeo, P.goldBright, T(x, A.balcony.y + 0.42, A.balcony.z + 0.05))
  }
  put(ck, keep(new THREE.CylinderGeometry(0.035, 0.035, A.balcony.halfW * 2, D ? 8 : 5)), P.gold, T(0, A.balcony.y + 0.55, A.balcony.z + 0.05, 0, 0, Math.PI / 2))

  // 玫瑰花窗外圈精雕鎏金轮环 (0, 6.9, -1.37)。
  const roseRing = ck.at(0, A.roseWindow.y, -1.37)
  put(roseRing, keep(new THREE.TorusGeometry(1.44, 0.06, 3, D ? 24 : 14)), P.gold, T(0, 0, 0))
  put(roseRing, keep(new THREE.TorusGeometry(0.5, 0.04, 3, D ? 16 : 8)), P.goldBright, T(0, 0, 0.01))
  const spokes = D ? 8 : 6
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2
    put(roseRing, keep(new THREE.BoxGeometry(0.05, 0.9, 0.04)), P.brass, T(Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0.005, 0, 0, a - Math.PI / 2))
  }

  // 移动档：星盘大理石地坪烘入静态合批（省 1 DC）。
  if (!D) {
    const floorKit = ck.at(0, 0.095, A.floor.z)
    put(floorKit, keep(new THREE.CircleGeometry(6.1, 10)), P.warmStone, T(0, 0, 0, 0, RX_FLAT, 0, 1, 0.58, 1))
    put(floorKit, keep(new THREE.TorusGeometry(3.1, 0.05, 3, 10)), P.gold, T(0, 0.005, 0, 0, RX_FLAT))
    put(floorKit, keep(new THREE.TorusGeometry(1.9, 0.04, 3, 10)), P.brass, T(0, 0.005, 0, 0, RX_FLAT))
  }

  const castleGeo = cb.build()!
  owned.push(castleGeo)
  const castleMesh = new THREE.Mesh(castleGeo, opts.toonSlot(castleGeo))
  castleMesh.name = 'mld-castle-sculpt'
  castleGroup.add(castleMesh)

  // ── 模块 2：场外陈设静态精雕合批（世界系） ────────────────────────────
  const pb = new Bucket()
  const pk = new Kit(pb)

  // 出口皇家巴洛克打卡花门（底座 r ≤ 0.48 m）。
  const photo = pk.at(CASTLE_PROPS.photo.x, photoY, CASTLE_PROPS.photo.z, CASTLE_PROPS.photo.yaw)
  const photoColPts: V2[] = [[0.09, 0], [0.11, 0.05], [0.06, 0.12], [0.065, 1.5], [0.11, 1.62], [0.07, 1.72]]
  const photoCol = keep(latheGeo(photoColPts, D ? 10 : 6))
  for (const sx of [-1, 1]) put(photo, photoCol, P.cream, T(sx * 0.36, 0, 0))
  const scrollArc = keep(new THREE.TorusGeometry(0.4, 0.045, 3, ARC, Math.PI))
  put(photo, scrollArc, P.gold, T(0, 1.72, 0))
  put(photo, keep(new THREE.TorusGeometry(0.46, 0.03, 3, ARC, Math.PI)), P.goldBright, T(0, 1.76, 0))
  put(photo, keep(new THREE.ExtrudeGeometry(starShape(0.14, 0.06, 5), { depth: 0.04, bevelEnabled: false })), P.velvetRose, T(0, 2.24, 0))
  put(photo, keep(new THREE.TorusGeometry(0.44, 0.025, 3, D ? 18 : 10)), P.gold, T(0, 0.02, 0, 0, RX_FLAT))

  // 牌坊巨型魔法立体书雕花底座与弧面翻开大典（气势 1.8×，底座 r ≤ 0.48 m）。
  const book = pk.at(CASTLE_PROPS.book.x, bookY, CASTLE_PROPS.book.z)
  const bookBasePts: V2[] = [[0.42, 0], [0.46, 0.06], [0.34, 0.14], [0.26, 0.5], [0.3, 0.72], [0.38, 0.8], [0.3, 0.86]]
  put(book, keep(latheGeo(bookBasePts, D ? 8 : 6)), P.warmStone, T(0, 0, 0))
  put(book, keep(new THREE.CylinderGeometry(0.09, 0.12, 0.5, D ? 8 : 6)), P.brass, T(0, 0.86, 0))
  // 厚金书脊。
  put(book, keep(new THREE.CylinderGeometry(0.07, 0.07, 1.16, D ? 8 : 6)), P.gold, T(0, 1.32, 0, 0, 0, Math.PI / 2))
  // 左右两翼优雅上翘的弧面羊皮大书卷（多段曲面 + 层叠金箔页缘）。
  const pagePts: V2[] = [[0.06, 0], [0.4, 0.05], [0.66, 0.16], [0.78, 0.32], [0.82, 0.44]]
  const pageGeo = keep(latheGeo(pagePts, D ? 8 : 5, -0.55, 1.1))
  const pageEdge = keep(latheGeo([[0.78, 0.3], [0.84, 0.42], [0.86, 0.46]], D ? 8 : 5, -0.55, 1.1))
  for (const sx of [-1, 1]) {
    put(book, pageGeo, P.ivory, T(0, 1.3, 0, sx > 0 ? 0 : Math.PI, 0, sx * 0.1))
    put(book, pageEdge, P.goldBright, T(0, 1.31, 0, sx > 0 ? 0 : Math.PI, 0, sx * 0.1))
    put(book, keep(new THREE.BoxGeometry(0.5, 0.05, 0.9)), P.velvetRose, T(sx * 0.34, 1.26, 0, 0, 0, sx * 0.12))
  }

  const propsGeo = pb.build()!
  owned.push(propsGeo)
  const propsMesh = new THREE.Mesh(propsGeo, opts.toonSlot(propsGeo))
  propsMesh.name = 'mld-castle-props-sculpt'
  propsGroup.add(propsMesh)

  // ── 模块 3：中庭鎏金星盘大理石地坪（进中庭分级显隐，远距 0 DC） ─────
  if (D) {
    const floorGeo = new THREE.PlaneGeometry(12.6, 7.2)
    owned.push(floorGeo)
    const floor = new THREE.Mesh(floorGeo, shaders.floorMat)
    floor.name = 'mld-castle-floor'
    floor.rotation.x = RX_FLAT
    floor.position.set(0, 0.095, A.floor.z)
    innerGroup.add(floor)
  }

  // ── 模块 4：动态水镜许愿泉水面（下盆 + 上盆合并 1 DC） ────────────────
  const waterGeo = mergeParts([
    { g: new THREE.CircleGeometry(A.fountain.waterR, D ? 32 : 20), m: T(0, A.fountain.waterY, A.fountain.z, 0, RX_FLAT) },
    { g: new THREE.CircleGeometry(0.58, 20), m: T(0, 2.13, A.fountain.z, 0, RX_FLAT) },
  ])
  owned.push(waterGeo)
  const water = new THREE.Mesh(waterGeo, shaders.waterMat)
  water.name = 'mld-castle-water'
  innerGroup.add(water)

  // ── 模块 5：教堂级哥特彩绘琉璃玫瑰花窗（外景亦可见） ────────────────────
  const roseGeo = new THREE.CircleGeometry(A.roseWindow.r, D ? 32 : 20)
  owned.push(roseGeo)
  const rose = new THREE.Mesh(roseGeo, shaders.roseWindowMat)
  rose.name = 'mld-castle-rose'
  rose.position.set(A.roseWindow.x, A.roseWindow.y, A.roseWindow.z)
  castleGroup.add(rose)

  // ── 模块 6：视差星穹深渊秘门（哥特尖券，UV 归一化 0..1） ──────────────
  const portalGeo = new THREE.ShapeGeometry(gothicShape(2.44, 2.55, 3.7), D ? 8 : 4)
  {
    const pa = portalGeo.attributes.position
    const ua = portalGeo.attributes.uv
    for (let i = 0; i < pa.count; i++) {
      ua.setXY(i, (pa.getX(i) + 1.22) / 2.44, pa.getY(i) / 3.7)
    }
  }
  owned.push(portalGeo)
  const portal = new THREE.Mesh(portalGeo, shaders.portalMat)
  portal.name = 'mld-castle-portal'
  portal.position.set(A.portal.x, A.portal.y, A.portal.z)
  innerGroup.add(portal)

  // ── 模块 7：中庭斜射丁达尔圣光束 + 极克制主塔香槟丝带极光（砍除硬边外墙片） ──
  {
    const beamFrom = new THREE.Vector3(0, 6.9, -1.35)
    const beamTo = new THREE.Vector3(0, 1.3, 2.2)
    const beamDir = new THREE.Vector3().subVectors(beamFrom, beamTo)
    const beamLen = beamDir.length()
    const beamQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), beamDir.normalize())
    const beamMid = new THREE.Vector3().addVectors(beamFrom, beamTo).multiplyScalar(0.5)
    const beamM = new THREE.Matrix4().compose(beamMid, beamQ, new THREE.Vector3(1, 1, 1))
    const rayParts: MergePart[] = [
      { g: new THREE.CylinderGeometry(0.24, 1.42, beamLen, D ? 14 : 8, 1, true), m: beamM },
    ]
    if (D) {
      rayParts.push(
        { g: new THREE.CylinderGeometry(0.11, 0.82, beamLen, 10, 1, true), m: beamM },
      )
    }
    const rayGeo = mergeParts(rayParts)
    owned.push(rayGeo)
    const rays = new THREE.Mesh(rayGeo, shaders.godRayMat)
    rays.name = 'mld-castle-rays'
    rays.renderOrder = 4
    innerGroup.add(rays)
  }

  // ── 模块 7B：中庭悬浮皇家水晶流光主吊灯（双冠环 + 12 晶柱 + 中心星核） ──
  const chandParts: MergePart[] = [
    { g: new THREE.TorusGeometry(1.85, 0.065, 6, D ? 24 : 14), m: T(0, 0.22, 0, 0, RX_FLAT) },
    { g: new THREE.TorusGeometry(1.12, 0.055, 6, D ? 20 : 12), m: T(0, -0.18, 0, 0, RX_FLAT) },
    { g: new THREE.IcosahedronGeometry(0.32, 0), m: T(0, -0.05, 0) },
    { g: new THREE.CylinderGeometry(0.04, 0.04, 1.5, 6), m: T(0, 0.95, 0) },
  ]
  const dropN = D ? 12 : 6
  for (let i = 0; i < dropN; i++) {
    const a = (i / dropN) * Math.PI * 2
    const rx = Math.cos(a), rz = Math.sin(a)
    chandParts.push(
      { g: new THREE.ConeGeometry(0.08, 0.46, 5), m: T(rx * 1.85, -0.05, rz * 1.85, 0, Math.PI) },
      { g: new THREE.ConeGeometry(0.065, 0.34, 5), m: T(rx * 1.12, -0.4, rz * 1.12, 0, Math.PI) },
    )
  }
  const chandGeo = mergeParts(chandParts)
  owned.push(chandGeo)
  const chandelier = new THREE.Mesh(chandGeo, shaders.crystalGoldMat)
  chandelier.name = 'mld-castle-chandelier'
  chandelier.position.set(A.chandelier.x, A.chandelier.y, A.chandelier.z)
  innerGroup.add(chandelier)

  // ── 模块 7C：牌坊立体书悬浮全息微缩星辉城堡（放大 2.0× 抬高越过肩头与栏杆） ──
  const holoParts: MergePart[] = [
    { g: new THREE.TorusGeometry(0.95, 0.032, 5, D ? 22 : 14), m: T(0, -0.34, 0, 0, RX_FLAT) },
    { g: new THREE.TorusGeometry(0.84, 0.022, 4, D ? 20 : 12), m: T(0, 0.16, 0, 0.5, 0.45) },
    { g: new THREE.CylinderGeometry(0.2, 0.25, 0.96, D ? 10 : 6), m: T(0, 0.14, 0) },
    { g: new THREE.ConeGeometry(0.32, 0.68, D ? 10 : 6), m: T(0, 0.96, 0) },
    { g: new THREE.IcosahedronGeometry(0.11, 0), m: T(0, 1.38, 0) },
  ]
  for (const [tx, tz] of [[-0.46, -0.38], [0.46, -0.38], [-0.46, 0.38], [0.46, 0.38]] as const) {
    holoParts.push(
      { g: new THREE.CylinderGeometry(0.11, 0.135, 0.6, 6), m: T(tx, -0.04, tz) },
      { g: new THREE.ConeGeometry(0.17, 0.4, 6), m: T(tx, 0.46, tz) },
    )
  }
  const holoGeo = mergeParts(holoParts)
  owned.push(holoGeo)
  const holoCastle = new THREE.Mesh(holoGeo, shaders.crystalGoldMat)
  holoCastle.name = 'mld-castle-holo-book'
  holoCastle.position.set(CASTLE_PROPS.book.x, bookY + 1.92, CASTLE_PROPS.book.z)
  propsGroup.add(holoCastle)

  // ── 模块 8：动态奇观旋转雕塑（单 InstancedMesh：浑天仪 + 10星轨环 + 24踏光条） ──
  const unitGeo = mergeParts([
    { g: new THREE.TorusGeometry(1, 0.036, 4, TOR), m: new THREE.Matrix4() },
    { g: new THREE.IcosahedronGeometry(0.22 / 0.92, 0), m: new THREE.Matrix4() },
  ])
  owned.push(unitGeo)

  const INST = 41
  const im = new THREE.InstancedMesh(unitGeo, shaders.crystalGoldMat, INST)
  im.name = 'mld-castle-crystal'
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  im.frustumCulled = false
  group.add(im)

  // 实例索引段。
  const I_ASTRO = 0 // 0..2 三重浑天环
  const I_ORBIT = 3 // 3..6 绕环星点
  const I_CUE = 7   // 7..16 10 枚星轨共鸣环
  const I_STEP = 17 // 17..40 24 级踏光星条

  const castleOff = new THREE.Vector3(CASTLE_ORIGIN.x, gy, CASTLE_ORIGIN.z)
  const astroC = new THREE.Vector3(0, A.fountain.astrolabeY, A.fountain.z).add(castleOff)
  const cuePos = STAR_CUES.map(c => new THREE.Vector3(c.pos[0], c.pos[1], c.pos[2]).add(castleOff))
  const stepPos: THREE.Vector3[] = []
  for (const sx of [A.stairs.leftX, A.stairs.rightX]) {
    for (let i = 0; i < A.stairs.count; i++) {
      const z = A.stairs.zStart + ((A.stairs.zEnd - A.stairs.zStart) * (i + 0.5)) / A.stairs.count
      const y = (A.stairs.yEnd * (i + 1)) / A.stairs.count + 0.03
      stepPos.push(new THREE.Vector3(sx, y, z).add(castleOff))
    }
  }

  const _m = new THREE.Matrix4()
  const _e = new THREE.Euler()
  const _q = new THREE.Quaternion()
  const _v = new THREE.Vector3()
  const _s = new THREE.Vector3()
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)

  let castleVis = true
  let innerVis = true
  let propsVis = true
  let lastT = 0
  let lastState: CastleSceneState = {
    night: 0, chapter: 0, resonance: 0, pulse: 0, activeCueIdx: -1, litSteps: 0,
    tourActive: false, sovereign: false, themePrimary: P.gold, themeAccent: P.goldBright,
  }

  const setInst = (i: number, pos: THREE.Vector3, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number): void => {
    _e.set(rx, ry, rz, 'YXZ')
    _q.setFromEuler(_e)
    _m.compose(pos, _q, _s.set(sx, sy, sz))
    im.setMatrixAt(i, _m)
  }

  function writeMatrices(t: number, st: CastleSceneState): void {
    const reso = Math.min(1, Math.max(0, st.resonance))
    const pulse = Math.min(1, Math.max(0, st.pulse))
    const chapter = Math.min(3, Math.max(0, Math.round(st.chapter)))
    const night = Math.min(1, Math.max(0, st.night))

    // 浑天仪：三重倾角互异镂空环，双轴旋转，共振加速；主吊灯优雅慢旋浮沉。
    const spin = 1 + reso * 0.9
    if (castleVis) {
      chandelier.rotation.y = t * 0.18
      chandelier.position.y = A.chandelier.y + Math.sin(t * 0.7) * 0.06
      setInst(I_ASTRO, astroC, 0.55, t * 0.6 * spin, 0, 0.92, 0.92, 0.92)
      setInst(I_ASTRO + 1, astroC, 0, -t * 0.45 * spin, 0.95, 0.68, 0.68, 0.68)
      setInst(I_ASTRO + 2, astroC, -0.7, t * 0.85 * spin, 0.3, 0.45, 0.45, 0.45)
      for (let k = 0; k < 4; k++) {
        const a = t * 1.1 + (k * Math.PI) / 2
        _v.set(astroC.x + Math.cos(a) * 0.78, astroC.y + Math.sin(a * 2) * 0.14, astroC.z + Math.sin(a) * 0.78)
        const r = 0.06 + night * 0.02
        setInst(I_ORBIT + k, _v, a, a * 0.7, 0, r, r, r)
      }
      // 10 枚星轨共鸣光环：激活环随 pulse 缩放脉动。
      for (let k = 0; k < STAR_CUES.length; k++) {
        if (!st.tourActive) {
          im.setMatrixAt(I_CUE + k, ZERO)
          continue
        }
        const active = k === st.activeCueIdx
        const r = active ? 0.34 * (1 + 0.42 * pulse) + reso * 0.06 : 0.24 + 0.02 * Math.sin(t * 2 + k)
        setInst(I_CUE + k, cuePos[k], RX_FLAT + 0.15, t * 0.4 + k, 0, r, r, r)
      }
      // 24 级踏光星条：已踩亮显形，未踩隐藏。
      const lit = Math.min(24, Math.max(0, Math.round(st.litSteps)))
      for (let k = 0; k < 24; k++) {
        if (k >= lit) {
          im.setMatrixAt(I_STEP + k, ZERO)
          continue
        }
        const fresh = k === lit - 1 ? 1 + 0.25 * pulse : 1
        setInst(I_STEP + k, stepPos[k], RX_FLAT, 0, 0, 0.42 * fresh, 0.11 * fresh, 0.05)
      }
    } else {
      for (let i = 0; i < INST; i++) im.setMatrixAt(i, ZERO)
    }

    // 牌坊立体书悬浮全息微缩星辉城堡：零分配更新旋转与浮沉。
    if (propsVis) {
      const bob = Math.sin(t * 0.9 + chapter * 1.1) * 0.09 + chapter * 0.05
      holoCastle.position.y = bookY + 1.92 + bob
      holoCastle.rotation.y = t * (0.38 + 0.08 * chapter) * (st.sovereign ? 1.45 : 1)
      const hs = 1 + chapter * 0.05 + pulse * 0.08
      holoCastle.scale.set(hs, hs, hs)
    }
    im.instanceMatrix.needsUpdate = true
    im.visible = castleVis && innerVis
  }

  writeMatrices(0, lastState)

  for (const g of temps) g.dispose()
  temps.length = 0

  // ── 真实精确统计 ──────────────────────────────────────────────────────
  let drawCalls = 0
  group.traverse(o => {
    if ((o as THREE.Mesh).isMesh) drawCalls++
  })
  const stats = { drawCalls, triangles: triangleCount(group) }

  return {
    group,
    castleGroup,
    propsGroup,
    stats,
    update(_dt: number, t: number, state: CastleSceneState): void {
      lastT = t
      lastState = state
      writeMatrices(t, state)
    },
    setVisible(cv: boolean, pv: boolean, iv: boolean = cv): void {
      castleVis = cv
      propsVis = pv
      innerVis = iv
      castleGroup.visible = cv
      innerGroup.visible = cv && iv
      propsGroup.visible = pv
      writeMatrices(lastT, lastState)
    },
    dispose(): void {
      im.dispose()
      for (const g of owned) g.dispose()
      owned.length = 0
      group.clear()
      group.removeFromParent()
    },
  }
}