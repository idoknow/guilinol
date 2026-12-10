// 轿车前门开合套件（IDOK-1227 上下车动画）：从车壳里把左前门或右前门（门槛到腰线，车窗段到窗框上沿）
// 整块切出来做成能绕前缘铰链转的门扇，车壳原位收成零面积；门洞里露出深色车厢（地板、仪表台、方向盘、
// 前后座椅、内壁、顶棚、门框）。门扇用原车壳三角形，所以关门时和原车一模一样，换哪种车漆都对。
// 只在上下车那一两秒挂上（+2 个 draw call），平时零开销；玩家驾驶车（createDynamicCar 车身）、
// 停放的车和远端玩家的车（vehicleModel('car') 静态网格，几何已乘 CAR_SCALE）共用。
import * as T from 'three'
import {carSideProfile} from './car-models'
import {PartKit, TriSoup, type V3} from './vehicle-parts'
import {VEHICLE_MAT, type VehicleMatClass} from '../look/vehicle-material'

/** 车门侧：-1 左（驾驶员侧，车头朝 -z），1 右。 */
export type DoorSide = -1 | 1

/** 前门范围（车身坐标，未乘 CAR_SCALE）：A 柱根 z0 到 B 柱前缘 z1，门槛 ySill 以上；腰线以上只取车窗段 zGlass 之后。 */
const DOOR = {z0: -0.84, z1: 0.06, ySill: 0.215, zGlass: -0.55} as const
/** 铰链（竖直轴）离中心线的距离：门前缘外表面。 */
const HINGE_X = 0.9
/** 门扇厚度、全开角度（rad）。 */
const THICK = 0.045
export const DOOR_MAX_ANGLE = 1.08

const CABIN = 0x2b2e32,
  SEAT = 0x34363a,
  INK = 0x1a1c1f,
  JAMB = 0x26292d

const beltY = (z: number) => carSideProfile('sedan', z)[3][1]
const windowTop = (z: number) => carSideProfile('sedan', z)[6]

interface DoorCut {
  holed: T.BufferGeometry
  door: T.BufferGeometry
}

const cuts = new WeakMap<T.BufferGeometry, Map<DoorSide, DoorCut>>()
const cabins = new Map<DoorSide, T.BufferGeometry>()

function inDoor(side: DoorSide, x: number, y: number, z: number) {
  if (side * x < 0.5 || z < DOOR.z0 - 0.005 || z > DOOR.z1 + 0.005 || y < DOOR.ySill) return false
  if (y <= beltY(z) + 0.006) return true
  return z >= DOOR.zGlass - 0.005 && y <= windowTop(z)[1] + 0.003
}

/** 从车壳几何切出门扇（铰链坐标）并生成收起门区的车壳副本。`unit` 是几何已乘的缩放（静态网格 = CAR_SCALE）。 */
function cutDoor(source: T.BufferGeometry, side: DoorSide, unit: number): DoorCut {
  const src = source.index ? source.toNonIndexed() : source
  const holed = src === source ? source.clone() : src
  const pos = holed.attributes.position as T.BufferAttribute
  const col = holed.attributes.color as T.BufferAttribute | undefined
  const mat = holed.attributes.aMat as T.BufferAttribute | undefined
  const soup = new TriSoup()
  const tri: V3[] = []
  const tris: {v: V3[]; color: number; cls: VehicleMatClass}[] = []
  const tint = new T.Color()
  const hx = side * HINGE_X
  for (let f = 0; f + 2 < pos.count; f += 3) {
    let inside = true
    for (let k = 0; k < 3 && inside; k++)
      inside = inDoor(side, pos.getX(f + k) / unit, pos.getY(f + k) / unit, pos.getZ(f + k) / unit)
    if (!inside) continue
    tri.length = 0
    for (let k = 0; k < 3; k++)
      tri.push([pos.getX(f + k) / unit - hx, pos.getY(f + k) / unit, pos.getZ(f + k) / unit - DOOR.z0])
    if (col) tint.setRGB(col.getX(f), col.getY(f), col.getZ(f))
    else tint.set(0xffffff)
    const cls = (mat ? Math.round(mat.getX(f)) : VEHICLE_MAT.PAINT) as VehicleMatClass
    tris.push({v: [tri[0], tri[1], tri[2]], color: tint.getHex(), cls})
    const x = pos.getX(f),
      y = pos.getY(f),
      z = pos.getZ(f)
    for (let k = 1; k < 3; k++) pos.setXYZ(f + k, x, y, z)
  }
  pos.needsUpdate = true
  holed.computeBoundingSphere()

  // 外板原样搬过来；内板往车里退 THICK，深色内衬（车窗段只退 1 cm、保持玻璃）。
  const inward = (v: V3, glass: boolean): V3 => [v[0] - side * (glass ? 0.012 : THICK), v[1], v[2]]
  const edges = new Map<string, {a: V3; b: V3; c: V3; color: number; cls: VehicleMatClass; glass: boolean; n: number}>()
  const key = (v: V3) => `${v[0].toFixed(4)},${v[1].toFixed(4)},${v[2].toFixed(4)}`
  for (const t of tris) {
    const glass = t.cls === VEHICLE_MAT.GLASS
    const [a, b, c] = t.v
    soup.tri(a, b, c, t.color, t.cls)
    soup.tri(
      inward(a, glass),
      inward(c, glass),
      inward(b, glass),
      glass ? t.color : CABIN,
      glass ? t.cls : VEHICLE_MAT.TRIM,
    )
    for (const [p, q, r] of [
      [a, b, c],
      [b, c, a],
      [c, a, b],
    ] as const) {
      const k = key(p) < key(q) ? `${key(p)}|${key(q)}` : `${key(q)}|${key(p)}`
      const hit = edges.get(k)
      if (hit) hit.n++
      else edges.set(k, {a: p, b: q, c: r, color: t.color, cls: t.cls, glass, n: 1})
    }
  }
  // 只被一个三角形用到的边是门扇外缘：补上门边（下半门车漆，窗框深色）。
  for (const e of edges.values()) {
    if (e.n !== 1) continue
    const out: V3 = [(e.a[0] + e.b[0]) / 2 - e.c[0], (e.a[1] + e.b[1]) / 2 - e.c[1], (e.a[2] + e.b[2]) / 2 - e.c[2]]
    const glass = e.glass
    soup.quad(
      e.a,
      e.b,
      inward(e.b, glass),
      inward(e.a, glass),
      out,
      glass ? INK : e.color,
      glass ? VEHICLE_MAT.TRIM : e.cls,
    )
  }
  const door = soup.build(40)
  door.computeBoundingSphere()
  return {holed, door}
}

/** 门洞里看到的车厢：地板、仪表台和方向盘、前排两座、后排长凳、两侧下半内壁、B 柱内侧、顶棚、门框。 */
function cabinGeometry(side: DoorSide) {
  const soup = new TriSoup(),
    M = VEHICLE_MAT
  const zFront = -0.8,
    zBack = 0.92,
    zs = [zFront, -0.55, -0.25, DOOR.z1, 0.16, 0.58, zBack]
  const floorY = 0.24,
    wallX = 0.78
  soup.quad(
    [-wallX, floorY, zFront],
    [wallX, floorY, zFront],
    [wallX, floorY, zBack],
    [-wallX, floorY, zBack],
    [0, 1, 0],
    CABIN,
    M.TRIM,
  )
  // 前围（仪表台下面）
  soup.quad(
    [-wallX, floorY, zFront],
    [wallX, floorY, zFront],
    [wallX, 0.86, zFront],
    [-wallX, 0.86, zFront],
    [0, 0, 1],
    CABIN,
    M.TRIM,
  )
  for (let i = 0; i < zs.length - 1; i++) {
    const a = zs[i],
      b = zs[i + 1]
    // 下半内壁：对侧整段；开门这侧只补 B 柱之后（后门内侧）。
    for (const s of [-1, 1] as const) {
      if (s === side && b <= DOOR.z1 + 1e-4) continue
      soup.quad(
        [s * wallX, floorY, a],
        [s * wallX, beltY(a) - 0.02, a],
        [s * wallX, beltY(b) - 0.02, b],
        [s * wallX, floorY, b],
        [-s, 0, 0],
        CABIN,
        M.TRIM,
      )
    }
    // 顶棚：贴着窗框上沿往里 3 cm（前挡风玻璃段不铺，免得从玻璃外面露出来）
    if (a < -0.26) continue
    const ta = windowTop(a),
      tb = windowTop(b)
    const ya = Math.min(ta[1] - 0.035, 1.39),
      yb = Math.min(tb[1] - 0.035, 1.39)
    soup.quad(
      [-(ta[0] - 0.03), ya, a],
      [ta[0] - 0.03, ya, a],
      [tb[0] - 0.03, yb, b],
      [-(tb[0] - 0.03), yb, b],
      [0, -1, 0],
      CABIN,
      M.TRIM,
    )
  }
  // 门框：A 柱根和 B 柱前脸，从车壳外表面往里 8 cm，门槛到窗框上沿，朝向门洞。
  for (const [z, dir] of [
    [DOOR.z0 + 0.002, 1],
    [DOOR.z1 - 0.002, -1],
  ] as const) {
    const sec = carSideProfile('sedan', z).slice(0, 7)
    for (let j = 0; j < sec.length - 1; j++) {
      const [x0, y0] = sec[j],
        [x1, y1] = sec[j + 1]
      if (z < DOOR.zGlass && y0 > beltY(z) + 0.01) continue
      const color = y0 >= beltY(z) - 0.01 ? INK : JAMB
      soup.quad(
        [side * x0, y0, z],
        [side * x1, y1, z],
        [side * (x1 - 0.08), y1, z],
        [side * (x0 - 0.08), y0, z],
        [0, 0, dir],
        color,
        M.TRIM,
      )
    }
  }
  const kit = new PartKit()
  kit.push(soup.build(35))
  // 仪表台、方向盘（驾驶员永远在左侧）、换挡杆
  kit.box(1.5, 0.22, 0.36, 0, 0.8, -0.62, CABIN, M.TRIM)
  kit.box(1.4, 0.05, 0.12, 0, 0.92, -0.72, INK, M.TRIM, -0.3)
  kit.add(new T.TorusGeometry(0.15, 0.022, 6, 16), INK, M.TRIM, -0.42, 0.86, -0.42, -0.45)
  kit.box(0.05, 0.05, 0.24, -0.42, 0.82, -0.5, INK, M.TRIM, -0.45)
  kit.box(0.08, 0.16, 0.08, 0, 0.5, -0.32, INK, M.TRIM)
  // 前排两座
  for (const x of [-0.42, 0.42]) {
    kit.box(0.46, 0.2, 0.46, x, 0.34, -0.16, CABIN, M.TRIM)
    kit.box(0.46, 0.1, 0.48, x, 0.48, -0.16, SEAT, M.TRIM)
    kit.box(0.46, 0.56, 0.1, x, 0.76, 0.06, SEAT, M.TRIM, 0.16)
    kit.box(0.24, 0.14, 0.08, x, 1.1, 0.12, SEAT, M.TRIM, 0.16)
  }
  // 后排长凳与靠背
  kit.box(1.36, 0.19, 0.44, 0, 0.34, 0.62, CABIN, M.TRIM)
  kit.box(1.36, 0.12, 0.46, 0, 0.47, 0.62, SEAT, M.TRIM)
  kit.box(1.36, 0.5, 0.1, 0, 0.74, 0.86, SEAT, M.TRIM, 0.18)
  // B 柱内侧（腰线到车顶），挡住从车里往外看时被剔掉的柱子背面
  for (const s of [-1, 1] as const) kit.box(0.07, 0.52, 0.1, s * 0.74, 1.16, 0.11, JAMB, M.TRIM)
  const g = kit.merge()
  g.computeBoundingSphere()
  return g
}

function cabinFor(side: DoorSide) {
  let g = cabins.get(side)
  if (!g) {
    g = cabinGeometry(side)
    cabins.set(side, g)
  }
  return g
}

function cutFor(source: T.BufferGeometry, side: DoorSide, unit: number) {
  let bySide = cuts.get(source)
  if (!bySide) {
    bySide = new Map()
    cuts.set(source, bySide)
  }
  let cut = bySide.get(side)
  if (!cut) {
    cut = cutDoor(source, side, unit)
    bySide.set(side, cut)
  }
  return cut
}

/** 铰链、门把手（关门状态）在车身坐标里的位置（未乘缩放），给角色走位用。 */
export const DOOR_POINTS = {
  hingeX: HINGE_X,
  hingeZ: DOOR.z0,
  length: DOOR.z1 - DOOR.z0,
  handleZ: -0.12,
  handleY: 0.79,
} as const

export interface CarDoorRig {
  readonly side: DoorSide
  /** 0 关 → 1 全开 */
  set(open: number): void
  /** 门把手当前的世界坐标（随门转）。 */
  handle(out: T.Vector3): T.Vector3
  /** 收起门扇与车厢，车壳还原。 */
  close(): void
}

/**
 * 给一辆轿车挂上可开的前门。`mesh` 是车身网格（几何为车身坐标，车头朝 -z），`unit` 是几何里已经乘上的缩放
 * （createDynamicCar 车身 = 1，vehicleModel 静态车 = CAR_SCALE）。门扇、车厢共用车身材质。
 */
export function openCarDoor(mesh: T.Mesh, side: DoorSide, unit: number): CarDoorRig {
  let source = mesh.geometry
  let cut = cutFor(source, side, unit)
  const holder = new T.Group()
  holder.name = 'car-door-kit'
  holder.scale.setScalar(unit)
  const material = mesh.material
  const hinge = new T.Group()
  hinge.position.set(side * HINGE_X, 0, DOOR.z0)
  const doorMesh = new T.Mesh(cut.door, material)
  const cabin = new T.Mesh(cabinFor(side), material)
  doorMesh.castShadow = cabin.castShadow = false
  hinge.add(doorMesh)
  const grip = new T.Object3D()
  grip.position.set(side * 0.05, DOOR_POINTS.handleY, DOOR_POINTS.handleZ - DOOR.z0)
  hinge.add(grip)
  holder.add(hinge, cabin)
  mesh.add(holder)
  mesh.geometry = cut.holed
  let closed = false
  const sync = () => {
    // 车漆在动画中途被换（setPaint）：按新车壳重新切门。
    if (mesh.geometry === cut.holed) return
    source = mesh.geometry
    cut = cutFor(source, side, unit)
    doorMesh.geometry = cut.door
    mesh.geometry = cut.holed
  }
  return {
    side,
    set(open: number) {
      if (closed) return
      sync()
      hinge.rotation.y = side * DOOR_MAX_ANGLE * Math.max(0, Math.min(1.08, open))
    },
    handle(out: T.Vector3) {
      mesh.updateWorldMatrix(true, true)
      return grip.getWorldPosition(out)
    },
    close() {
      if (closed) return
      closed = true
      if (mesh.geometry === cut.holed) mesh.geometry = source
      holder.removeFromParent()
    },
  }
}
