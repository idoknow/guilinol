/**
 * 三多路三轮车行摆进世界（docs/tricycle-rental.md）：第一次走进 BUILD_M 才建棚子，离开 SHOW_M 整组隐藏；
 * 碰撞体跟着显隐挂上 / 撤下。整组高度取交车位地面（车停在那儿要贴地；分块没到就下帧再取）。
 */
import type * as T from 'three'
import {env} from '../../look/time'
import type {ObstacleVolumeSpec} from '../../walk/obstacle-volumes'
import {buildShed, type Shed} from './shed'
import {BAY, BUILD_M, COUNTER, RENTAL, SHOW_M, toLocal, toWorld} from './site'

const VOLUME_ID = 'stall-trike-rental'

export interface RentalShop {
  /** 每帧：玩家位置（世界 x, z）。 */
  tick(px: number, pz: number): void
  /** 地面高度（建好之后才有）。 */
  readonly groundY: number | null
  /** 玩家离柜台站位多远（水平 m）。 */
  counterDist(x: number, z: number): number
  dispose(): void
}

export function createRentalShop(
  scene: T.Scene,
  syncVolume: (spec: ObstacleVolumeSpec) => void,
  removeVolume: (id: string) => void,
  groundAt: (x: number, z: number) => number | undefined,
): RentalShop {
  let shed: Shed | null = null
  let groundY: number | null = null
  let shown = false

  const show = (on: boolean) => {
    if (!shed || on === shown) return
    shown = on
    shed.group.visible = on
    if (on && groundY != null)
      syncVolume({id: VOLUME_ID, origin: [RENTAL.x, groundY, RENTAL.z], rotationY: RENTAL.yaw, boxes: shed.boxes})
    else removeVolume(VOLUME_ID)
  }

  return {
    get groundY() {
      return groundY
    },
    tick(px, pz) {
      const d = Math.hypot(px - RENTAL.x, pz - RENTAL.z)
      if (!shed) {
        if (d > BUILD_M) return
        const b = toWorld(BAY.cx, BAY.cz)
        const y = groundAt(b.x, b.z)
        if (y == null || !Number.isFinite(y)) return
        groundY = y
        shed = buildShed()
        shed.group.position.set(RENTAL.x, y, RENTAL.z)
        shed.group.rotation.y = RENTAL.yaw
        shed.group.visible = false
        scene.add(shed.group)
      }
      show(d <= SHOW_M)
      if (shown) shed.setNight(env.night)
    },
    counterDist(x, z) {
      const l = toLocal(x, z)
      return Math.hypot(l.x - COUNTER.x, l.z - COUNTER.z)
    },
    dispose() {
      if (shown) removeVolume(VOLUME_ID)
      shown = false
      shed?.dispose()
      shed = null
    },
  }
}
