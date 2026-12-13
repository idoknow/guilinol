import * as THREE from 'three'
import type {StallClick, StallMark} from '../../../contract'
import type {HitZones} from './hit'

/**
 * 把 `HitZones` 的点击区交给底座的「能点的东西」（`host.clicks`）：
 * 每个 id 一组隐形命中网格（盒子 / 圆柱，跟 `HitZones` 判定一样大，底座准星拿它打射线），
 * 外加一个看得见的空锚点（光圈和标注挂在它上面；可以挂在会动的物件上，光圈跟着走）。
 * 螺蛳粉、烧烤共用。
 */
export interface ClickSpec<Id extends string> {
  id: Id
  text: string
  /** 桌面键帽。 */
  key?: string
  /** 光圈半径（米）。 */
  r: number
  /** 锚点：台面局部坐标，或挂到某个物件下的局部坐标（`on`）。 */
  at: readonly [number, number, number]
  on?: THREE.Object3D
}

export class Clickables<Id extends string> {
  private readonly owned: THREE.Object3D[] = []
  private readonly geos: THREE.BufferGeometry[] = []
  private readonly mat = new THREE.MeshBasicMaterial({colorWrite: false, depthWrite: false})
  private readonly hits = new Map<Id, THREE.Group>()
  private readonly anchors = new Map<Id, THREE.Object3D>()
  private specs: ClickSpec<Id>[] = []

  constructor(
    private readonly counter: THREE.Object3D,
    zones: HitZones<Id>,
  ) {
    for (const z of zones.zones) {
      let g = this.hits.get(z.id)
      if (!g) {
        g = new THREE.Group()
        g.name = `hit-${z.id}`
        counter.add(g)
        this.owned.push(g)
        this.hits.set(z.id, g)
      }
      const size = z.box.getSize(new THREE.Vector3())
      const c = z.box.getCenter(new THREE.Vector3())
      const geo = z.cyl
        ? new THREE.CylinderGeometry(z.cyl.r, z.cyl.r, size.y, 14)
        : new THREE.BoxGeometry(size.x, size.y, size.z)
      this.geos.push(geo)
      const m = new THREE.Mesh(geo, this.mat)
      m.position.copy(c)
      m.visible = false
      g.add(m)
    }
  }

  /** 登记光圈 / 标注锚点。同 id 再登记会替换。 */
  set(list: readonly ClickSpec<Id>[]): void {
    for (const s of list) {
      let a = this.anchors.get(s.id)
      if (!a) {
        a = new THREE.Object3D()
        a.name = `anchor-${s.id}`
        this.anchors.set(s.id, a)
        this.owned.push(a)
      }
      ;(s.on ?? this.counter).add(a)
      a.position.set(s.at[0], s.at[1], s.at[2])
    }
    const ids = new Set(list.map(s => s.id))
    this.specs = [...this.specs.filter(s => !ids.has(s.id)), ...list]
  }

  anchor(id: Id): THREE.Object3D {
    const a = this.anchors.get(id)
    if (!a) throw new Error(`no anchor ${id}`)
    return a
  }

  /** 给底座的整张表（顺序 = 登记顺序）。 */
  list(): StallClick[] {
    return this.specs.map(s => ({
      id: s.id,
      at: this.anchor(s.id),
      hit: this.hits.get(s.id),
      r: s.r,
      text: s.text,
      key: s.key,
    }))
  }

  /** 这一步要点的：名字 + 键帽标在锚点上方。 */
  mark(id: Id, text: string, key?: string, lift = 0.06): StallMark {
    return {id, at: this.anchor(id), lift, text, key}
  }

  dispose(): void {
    for (const o of this.owned) o.removeFromParent()
    for (const g of this.geos) g.dispose()
    this.mat.dispose()
  }
}
