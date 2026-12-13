// 路边停车格（从 vehicles.ts 拆出）：路边停着的车按 128 m 一格存放，玩家附近 110 m 内的格子才挂进场景。
// 格里的车平时是轻量记录（Object3D，带 parkedModel），由 ParkedBatches 按车型合批绘制；
// 要单独画的（倒地、溜车、摔坏、个人车、别人的车）留成 Mesh 记录，批次跳过它们。
// 停着的汽车各有一个交通碰撞实体（traffic/contact 的 pickups），格子没载入时也在。
// 刚下车、车门还开着的车先留成 Mesh（门套件挂在它上面），开门动画播完再换回记录（hold / releaseHeld）。
// 拥有：格子、各格的合批视图、模型零件缓存、汽车碰撞句柄。电动车状态（bikeStates）归 vehicles.ts，这里只按记录搬运。
import * as T from 'three'
import {pickups, type Solid} from '../traffic/contact'
import {CAR_SCALE} from '../drive/scale'
import {ParkedBatches, parkedParts} from './parked-batches'
import {resetReparkedCarGroundState} from './parked-car-ground'

export type ParkedRow = [number, number, number, number, number]
export type ParkingSpawn = {
  kind: 'bike' | 'bicycle' | 'car'
  row: ParkedRow
  shared: boolean
  spawnKey?: string
  pickup?: () => void
  solid?: Solid
}
export type ParkingCell = {pending: ParkingSpawn[]; group?: T.Group}

/** 电动车按停放坐标（0.1 m 网格）记状态的键。 */
export const bikeCoordKey = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`

const CELL_SIZE = 128
const NONE: readonly T.Object3D[] = []

export interface ParkingDeps<S> {
  /** 可见格子挂到这里。 */
  group: T.Group
  /** 步行模式开着（vehicles 的 active）：这时新停进还没显示的格子要立刻挂上。 */
  isActive(): boolean
  makeMesh(kind: string, paint?: number, options?: {shared?: boolean}): T.Mesh
  bikeStates: WeakMap<T.Object3D, S>
  bikeCoordStates: Map<string, S>
  /** 车记录换了对象（Mesh ⇄ 记录）后，共享电单车占用要跟到新对象上。 */
  rebind(record: T.Object3D): void
  /** 载入格子时生成一辆路边电动车（vehicles 的 addBike，会调回 store）。 */
  spawnBike(x: number, y: number, z: number, angle: number, paint: number, shared: boolean, spawnKey?: string): void
}

export function createParkingCells<S>(deps: ParkingDeps<S>) {
  const {group, bikeStates, bikeCoordStates} = deps
  const cells = new Map<string, ParkingCell>()
  const visibleCells = new Set<T.Group>()
  const parkedCells = new WeakMap<T.Group, ParkedBatches>()
  const pickupHandles = new WeakMap<T.Object3D, () => void>()
  const pickupSolids = new WeakMap<T.Object3D, Solid>()
  const models = new Map<string, ReturnType<typeof parkedParts>>()
  /** 下车开门期间保持 Mesh 形态的车。 */
  const held = new Set<T.Object3D>()

  /** 格子的合批视图（格子组建出来时就有）。 */
  function batchesOf(cell: T.Group) {
    let batches = parkedCells.get(cell)
    if (!batches) {
      batches = new ParkedBatches()
      parkedCells.set(cell, batches)
    }
    return batches
  }

  function groupOf(cell: ParkingCell) {
    if (!cell.group) {
      cell.group = new T.Group()
      batchesOf(cell.group)
    }
    return cell.group
  }

  function marker(kind: string, paint: number, shared = false) {
    const key = `${kind}:${paint}:${shared}`
    if (!models.has(key)) models.set(key, parkedParts(deps.makeMesh(kind, paint, {shared})))
    const record = new T.Object3D()
    record.name = kind
    record.userData = {parkedModel: key, paint, shared}
    return record
  }

  function takeRecord(record: T.Object3D) {
    pickupHandles.get(record)?.()
    held.delete(record)
    if (record instanceof T.Mesh) return record
    const mesh = deps.makeMesh(record.name, record.userData.paint, {shared: record.userData.shared})
    mesh.position.copy(record.position)
    mesh.quaternion.copy(record.quaternion)
    Object.assign(mesh.userData, record.userData)
    const saved = bikeStates.get(record)
    if (saved) bikeStates.set(mesh, saved)
    const cell = record.parent as T.Group
    cell.remove(record)
    refreshBatch(cell)
    return mesh
  }

  function refreshBatch(cell: T.Group) {
    const visible = new Map<string, T.Object3D[]>()
    for (const record of cell.children) {
      const key = record.userData.farModel || record.userData.parkedModel
      if (!record.visible || !key || record instanceof T.Mesh) continue
      const records = visible.get(key)
      if (records) records.push(record)
      else visible.set(key, [record])
    }
    batchesOf(cell).sync(visible, models)
  }

  function parkingCell(x: number, z: number) {
    const key = `${Math.floor(x / CELL_SIZE)},${Math.floor(z / CELL_SIZE)}`
    let cell = cells.get(key)
    if (!cell) {
      cell = {pending: []}
      cells.set(key, cell)
    }
    return cell
  }

  function store(mesh: T.Object3D, pickup?: () => void, solid?: Solid) {
    // IDOK-1226：停放的电动车/自行车也有碰撞体积（滑行中的除外）；倒地车高度降到 .5 可跳越。
    if (mesh.name === 'car' || ((mesh.name === 'bike' || mesh.name === 'bicycle') && !mesh.userData.rolling)) {
      const car = mesh.name === 'car'
      const carSolid = solid ?? {
        x: mesh.position.x,
        y: mesh.position.y,
        z: mesh.position.z,
        yaw: mesh.rotation.y,
        // 商用三轮（docs/tricycle-rental.md）后斗宽，碰撞体按整车放大
        halfWidth: car ? 0.9 * CAR_SCALE : mesh.userData.trike ? 0.62 : 0.33,
        halfLength: car ? 2.12 * CAR_SCALE : mesh.userData.trike ? 1.25 : 0.85,
        height: car ? 1.5 : mesh.userData.downed ? 0.5 : 1.15,
      }
      pickupHandles.get(mesh)?.()
      pickupSolids.set(mesh, carSolid)
      pickupHandles.set(mesh, pickup ?? pickups.add(carSolid))
    }
    const cell = groupOf(parkingCell(mesh.position.x, mesh.position.z))
    mesh.updateMatrix()
    cell.add(mesh)
  }

  /** 摘出格子，连同汽车的碰撞实体（溜车停下后在新位置重挂，原地不留实体）。 */
  function detachMeshFromCells(mesh: T.Mesh | null) {
    if (!mesh) return
    pickupHandles.get(mesh)?.()
    pickupHandles.delete(mesh)
    pickupSolids.delete(mesh)
    const oldKey = mesh.userData.coordKey as string | undefined
    if (oldKey) bikeCoordStates.delete(oldKey)
    const curKey = bikeCoordKey(mesh.position.x, mesh.position.z)
    if (curKey !== oldKey && bikeCoordStates.get(curKey) === bikeStates.get(mesh)) {
      bikeCoordStates.delete(curKey)
    }
    bikeStates.delete(mesh)
    mesh.parent?.remove(mesh)
  }

  function showCell(cell: T.Group) {
    if (visibleCells.has(cell)) return
    visibleCells.add(cell)
    group.add(cell, batchesOf(cell).view)
  }

  const batchable = (mesh: T.Object3D) =>
    !!mesh.userData.parkedModel && !mesh.userData.downed && !mesh.userData.rolling && !mesh.userData.damaged

  /** 单画的 Mesh 换成同位置、同状态的批次记录；Mesh 从格里摘掉。 */
  function toRecord(mesh: T.Object3D) {
    const record = marker(mesh.name, mesh.userData.paint, mesh.userData.shared)
    const parkedModel = record.userData.parkedModel
    record.position.copy(mesh.position)
    record.quaternion.copy(mesh.quaternion)
    Object.assign(record.userData, mesh.userData)
    record.userData.parkedModel = parkedModel
    const saved = bikeStates.get(mesh)
    if (saved) bikeStates.set(record, saved)
    mesh.removeFromParent()
    return record
  }

  function attachMeshToCell(mesh: T.Mesh) {
    const batch = batchable(mesh) && !held.has(mesh)
    if (batch) {
      // 换成批次记录前先撤掉 Mesh 的碰撞实体，store 会给记录重挂（IDOK-1226 停放车碰撞）
      pickupHandles.get(mesh)?.()
      pickupHandles.delete(mesh)
      pickupSolids.delete(mesh)
    }
    const record = batch ? toRecord(mesh) : mesh
    resetReparkedCarGroundState(record)
    deps.rebind(record)
    store(record)
    const cell = record.parent as T.Group
    if (deps.isActive()) showCell(cell)
    refreshBatch(cell)
  }

  /**
   * 开门动画播完：hold 过、还停在格里的车换回批次记录，碰撞实体原样转给记录（不新建、不漏删）。
   * 返回换下来的 Mesh；已被摘走（重新上车、交给共乘）的只从集合里去掉。
   */
  function releaseHeld(): readonly T.Object3D[] {
    if (held.size === 0) return NONE
    const released: T.Object3D[] = []
    for (const mesh of held) {
      const cell = mesh.parent as T.Group | null
      if (!cell || !parkedCells.has(cell) || !batchable(mesh)) continue
      const pickup = pickupHandles.get(mesh)
      const solid = pickupSolids.get(mesh)
      pickupHandles.delete(mesh)
      pickupSolids.delete(mesh)
      const record = toRecord(mesh)
      deps.rebind(record)
      store(record, pickup, solid)
      refreshBatch(cell)
      released.push(mesh)
    }
    held.clear()
    return released
  }

  function loadParkingCell(cell: ParkingCell) {
    if (cell.pending.length === 0) return groupOf(cell)
    for (const {kind, row, shared, pickup, solid, spawnKey} of cell.pending) {
      const [x, y, z, angle, paint] = row
      if (kind === 'bike') {
        deps.spawnBike(x, y, z, angle, paint, shared, spawnKey)
      } else {
        const mesh = marker(kind, paint)
        mesh.position.set(x, y, z)
        mesh.rotation.y = angle
        mesh.userData.bakedY = y
        mesh.userData.spawnCoordKey = spawnKey
        store(mesh, pickup, solid)
      }
    }
    cell.pending.length = 0
    const loaded = groupOf(cell)
    loaded.userData.batchReady = false
    return loaded
  }

  return {
    marker,
    takeRecord,
    parkingCell,
    store,
    detachMeshFromCells,
    attachMeshToCell,
    /** 下车开门期间这辆车留成 Mesh 单画（门套件挂在它上面），releaseHeld 时再换回批次记录。 */
    hold(mesh: T.Object3D | null) {
      if (mesh instanceof T.Mesh) held.add(mesh)
    },
    releaseHeld,
    /** 所有格子（含还没载入的 pending 生成点）。 */
    cells: () => cells.values(),
    /** 远景等额外车型的零件（批次用），第一次用到时生成。 */
    ensureModel(key: string, build: () => T.Mesh) {
      if (!models.has(key)) models.set(key, parkedParts(build()))
    },
    /** 记录在原地挪了（贴地），这一型下次同步要重写矩阵。 */
    invalidate(cell: T.Group, key: string) {
      batchesOf(cell).invalidate(key)
    },
    solidOf: (record: T.Object3D) => pickupSolids.get(record),
    /** `cell` 是停车格就重排它的批次（记录已从格里摘掉时用）。 */
    refreshCell(cell: T.Group | null) {
      if (cell && parkedCells.has(cell)) refreshBatch(cell)
    },
    /** 撤掉可见格子里离 (x, z) 最近（< maxDist）的一辆 `name` 车，连同碰撞实体；返回撤掉的记录。 */
    removeNearest(name: string, x: number, z: number, maxDist: number) {
      let best: T.Object3D | null = null
      let bestD = maxDist
      for (const cell of visibleCells)
        for (const child of cell.children) {
          const d = Math.hypot(child.position.x - x, child.position.z - z)
          if (child.name === name && d < bestD) {
            best = child
            bestD = d
          }
        }
      if (!best) return null
      const cell = best.parent as T.Group
      pickupHandles.get(best)?.()
      held.delete(best)
      cell.remove(best)
      refreshBatch(cell)
      return best
    },
    /**
     * 玩家 (x, z) 周围 radius 内的格子：载入、挂进场景，逐格调 `visit`（返回 true 表示格里有记录变了显隐或模型）；
     * 变了或刚载入的格子重排批次。出了范围的格子从场景摘下。
     */
    showAround(x: number, z: number, radius: number, visit: (cell: T.Group) => boolean) {
      const nextCells = new Set<T.Group>()
      for (let col = Math.floor((x - radius) / CELL_SIZE); col <= Math.floor((x + radius) / CELL_SIZE); col++) {
        for (let row = Math.floor((z - radius) / CELL_SIZE); row <= Math.floor((z + radius) / CELL_SIZE); row++) {
          const parking = cells.get(`${col},${row}`)
          if (!parking) continue
          const cell = loadParkingCell(parking)
          nextCells.add(cell)
          showCell(cell)
          if (visit(cell) || !cell.userData.batchReady) {
            refreshBatch(cell)
            cell.userData.batchReady = true
          }
        }
      }
      for (const cell of visibleCells) {
        if (!nextCells.has(cell)) {
          group.remove(cell, batchesOf(cell).view)
          visibleCells.delete(cell)
        }
      }
    },
  }
}
