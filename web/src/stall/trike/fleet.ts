/**
 * 租出去的那辆三轮（docs/tricycle-rental.md）：放进停车格（沿用电动车的上下车、停放、碰撞），骑行时按位移转车轮，
 * 还车 / 没收时收回。一次只有一辆。车本身由载具系统（walk/vehicles.ts）拥有，这里只读位置、不改它的状态。
 */
import * as T from 'three'
import {isStrictMobileDevice} from '../../strict-mobile'
import type {BikeInstanceState} from '../../walk/vehicles'
import {createStallRig, type RigHandle} from '../base/rig'
import {createTrikeMesh, type TrikeMesh} from './model'

/** 载具系统里三轮要用到的几样（walk/vehicles.ts）。 */
export interface TrikeRides {
  readonly bike: T.Object3D | null
  placeLooseBike(mesh: T.Mesh, state: BikeInstanceState): void
  removeLooseBike(mesh: T.Mesh): boolean
}

const Q = new T.Quaternion()

/** 三轮的骑行手感：不侧倾不翘头（upright），起步肉一点，30 分钟租期内电量够用。 */
export const TRIKE_MODS = {upright: true, accelMul: 0.82, drainMul: 0.3} as const

export interface TrikeFleet {
  readonly mesh: T.Mesh | null
  /** 后斗上的摊位（翻盖、雨棚、招牌、挂点），跟车一起来去。 */
  readonly rig: RigHandle | null
  readonly leaseId: string
  /** 在 (x, y, z) 放一辆，`yaw` 是 rotation.y（车头 −Z）。已有一辆就先收回。 */
  spawn(rides: TrikeRides, leaseId: string, x: number, y: number, z: number, yaw: number): void
  /** 骑着的就是这辆。 */
  riding(rides: TrikeRides): boolean
  /** 车的世界位置（没有车返回 null）。 */
  where(out: T.Vector3): T.Vector3 | null
  /** 每帧：转车轮。 */
  tick(dt: number): void
  /** 收回：正骑着收不回，返回 false。 */
  recycle(rides: TrikeRides): boolean
  /** 收回之前回调（摆摊趁摊位骨架还在时收摊）。 */
  onRecycle: (() => void) | null
}

export function createTrikeFleet(): TrikeFleet {
  let cur: TrikeMesh | null = null
  let rig: RigHandle | null = null
  let leaseId = ''
  const pos = new T.Vector3()
  const last = new T.Vector3()
  let hasLast = false

  return {
    get mesh() {
      return cur?.mesh ?? null
    },
    get rig() {
      return rig
    },
    get leaseId() {
      return leaseId
    },
    onRecycle: null,
    spawn(rides, id, x, y, z, yaw) {
      if (cur && !this.recycle(rides)) return
      const t = createTrikeMesh({lid: false})
      rig = createStallRig({lite: isStrictMobileDevice()})
      t.mesh.add(rig.root)
      t.mesh.position.set(x, y, z)
      t.mesh.rotation.set(0, yaw, 0)
      const instanceId = `trike:${id}`
      Object.assign(t.mesh.userData, {
        ownership: 'test_ride',
        instanceId,
        shared: false,
        vehicleType: 'normal',
        ebikeTier: 'normal',
        battery: 100,
        durability: 100,
      })
      rides.placeLooseBike(t.mesh, {
        vehicleType: 'normal',
        ownership: 'test_ride',
        instanceId,
        batteryPct: 100,
        durabilityPct: 100,
        mods: {...TRIKE_MODS},
      })
      cur = t
      leaseId = id
      hasLast = false
    },
    riding(rides) {
      return !!cur && rides.bike === cur.mesh
    },
    where(out) {
      if (!cur) return null
      return cur.mesh.getWorldPosition(out)
    },
    tick(dt) {
      if (!cur || dt <= 0) return
      const m = cur.mesh
      m.getWorldPosition(pos)
      if (hasLast) {
        const yaw = m.getWorldQuaternion(Q).y
        // 车头 −Z：前进方向 (−sin yaw, −cos yaw)；四元数只取 y 分量估朝向足够（车不侧倾）
        const h = 2 * Math.atan2(yaw, Q.w)
        const v = (-(pos.x - last.x) * Math.sin(h) - (pos.z - last.z) * Math.cos(h)) / dt
        if (Math.abs(v) > 0.02 && Math.abs(v) < 40) cur.spin(v, dt)
      }
      last.copy(pos)
      hasLast = true
    },
    recycle(rides) {
      if (!cur) return true
      if (!rides.removeLooseBike(cur.mesh)) return false
      this.onRecycle?.()
      cur.mesh.removeFromParent()
      rig?.dispose()
      rig = null
      cur = null
      leaseId = ''
      return true
    },
  }
}
