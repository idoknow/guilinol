import * as THREE from 'three'

/**
 * 台面上的点击区：在 `rig.counter` 局部坐标里登记一个个盒子，射线进来先转到局部坐标再算交点。
 * 不建隐形网格、不进场景，命中只是几次 `Ray.intersectBox`。
 */
export interface HitZone<Id extends string = string> {
  id: Id
  box: THREE.Box3
  /** 同一条射线命中多个时，优先级高的赢（小盒子盖在大盒子上时用）。 */
  priority: number
  /** 竖直圆柱（锅、桶）：盒子只当包围盒，命中按圆柱算，免得方角挡住后面的东西。 */
  cyl?: {x: number; z: number; r: number}
}

export class HitZones<Id extends string = string> {
  readonly zones: HitZone<Id>[] = []
  private readonly inv = new THREE.Matrix4()
  private readonly ray = new THREE.Ray()
  private readonly hit = new THREE.Vector3()

  constructor(private readonly root: THREE.Object3D) {}

  /** 登记一个盒子：中心、尺寸都是台面局部坐标（米）。同一个 id 可以登记多次。 */
  add(id: Id, center: readonly [number, number, number], size: readonly [number, number, number], priority = 0): void {
    const c = new THREE.Vector3(...center),
      h = new THREE.Vector3(...size).multiplyScalar(0.5)
    this.zones.push({id, box: new THREE.Box3(c.clone().sub(h), c.add(h)), priority})
  }

  /** 登记一个竖直圆柱：底面中心 (x, y0, z)、半径、高。 */
  addCyl(id: Id, base: readonly [number, number, number], r: number, h: number, priority = 0): void {
    const [x, y, z] = base
    this.zones.push({
      id,
      box: new THREE.Box3(new THREE.Vector3(x - r, y, z - r), new THREE.Vector3(x + r, y + h, z + r)),
      priority,
      cyl: {x, z, r},
    })
  }

  remove(id: Id): void {
    for (let i = this.zones.length - 1; i >= 0; i--) if (this.zones[i].id === id) this.zones.splice(i, 1)
  }

  /** 世界射线 → 台面局部射线。 */
  local(ray: THREE.Ray, out = this.ray): THREE.Ray {
    this.root.updateWorldMatrix(true, false)
    this.inv.copy(this.root.matrixWorld).invert()
    return out.copy(ray).applyMatrix4(this.inv)
  }

  /** 最近（同距离比优先级）的命中；`point` 是局部坐标交点。 */
  pick(ray: THREE.Ray): {id: Id; point: THREE.Vector3} | null {
    const r = this.local(ray)
    let best: HitZone<Id> | null = null
    let bestD = Infinity
    const p = new THREE.Vector3()
    for (const z of this.zones) {
      if (!r.intersectBox(z.box, this.hit)) continue
      if (z.cyl && !hitCylinder(r, z.box, z.cyl, this.hit)) continue
      const d = this.hit.distanceTo(r.origin) - z.priority * 0.05
      if (d < bestD) {
        bestD = d
        best = z
        p.copy(this.hit)
      }
    }
    return best ? {id: best.id, point: p} : null
  }

  /** 射线和台面上方某个高度的水平面的交点（局部坐标），拖东西时用。 */
  onPlane(ray: THREE.Ray, y: number, out = new THREE.Vector3()): THREE.Vector3 | null {
    const r = this.local(ray)
    if (Math.abs(r.direction.y) < 1e-4) return null
    const t = (y - r.origin.y) / r.direction.y
    if (t < 0) return null
    return r.at(t, out)
  }
}

/** 射线和竖直圆柱（侧面 + 顶盖）最近的交点；没有返回 false。 */
function hitCylinder(r: THREE.Ray, box: THREE.Box3, c: {x: number; z: number; r: number}, out: THREE.Vector3): boolean {
  const o = r.origin,
    d = r.direction
  const y0 = box.min.y,
    y1 = box.max.y
  let best = Infinity
  // 侧面
  const ox = o.x - c.x,
    oz = o.z - c.z
  const a = d.x * d.x + d.z * d.z
  if (a > 1e-9) {
    const b = 2 * (ox * d.x + oz * d.z),
      cc = ox * ox + oz * oz - c.r * c.r
    const disc = b * b - 4 * a * cc
    if (disc >= 0) {
      const sq = Math.sqrt(disc)
      for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
        if (t < 0 || t >= best) continue
        const y = o.y + d.y * t
        if (y >= y0 && y <= y1) best = t
      }
    }
  }
  // 顶盖
  if (Math.abs(d.y) > 1e-9) {
    const t = (y1 - o.y) / d.y
    if (t >= 0 && t < best) {
      const x = ox + d.x * t,
        z = oz + d.z * t
      if (x * x + z * z <= c.r * c.r) best = t
    }
  }
  if (best === Infinity) return false
  r.at(best, out)
  return true
}
