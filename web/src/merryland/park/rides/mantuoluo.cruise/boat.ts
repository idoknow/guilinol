import { Matrix4, Vector3, type BufferAttribute, type Points } from 'three'
import { MLD_CRUISE_BOAT as berth } from '../../../contract.ts'
import type { ParkBuild } from '../../build.ts'
import { registerSeat } from '../../life/seats.ts'
import { CRUISE_ID } from './crew.ts'
import { boatMatrix, cruiseSession } from './seat.ts'

export const ID = CRUISE_ID
const dock = boatMatrix(0, new Matrix4())
const inverseDock = dock.clone().invert()
const builds = new WeakMap<ParkBuild['toon'], ReturnType<typeof collectBoat>>()

/**
 * buildBridges 预置的方块静态画舫在片区合批前由本函数彻底剥离清空（仅清除泊位包络内，
 * 保留九曲桥旁另一艘画舫与栈台），再由 sculpt.ts 在挂载时替换为博物馆级精雕皇家画舫。
 */
function collectBoat(b: ParkBuild) {
  const p = new Vector3()
  for (const source of [b.solid.mantuoluo.bucket, b.neon.bucket]) {
    for (let i = source.parts.length - 1; i >= 0; i--) {
      const part = source.parts[i]!
      p.setFromMatrixPosition(part.m).applyMatrix4(inverseDock)
      if (Math.abs(p.x) > berth.hd || Math.abs(p.z) > berth.hw || p.y < -0.5 || p.y > 8.1) continue
      source.parts.splice(i, 1)
    }
  }
  const run = cruiseSession()
  registerSeat(b, ID, run.seat)
  return { run, root: b.root }
}

export function takeMooredBoat(b: ParkBuild) {
  builds.set(b.toon, collectBoat(b))
}
export function boatFor(toon: ParkBuild['toon']) {
  return builds.get(toon)
}

/** 共享光晕已合批：将泊位内四盏灯笼光晕点随精雕画舫同步移动，升舱或合影闪光时同步放大。 */
export function boatLights(points: Points | undefined) {
  const pos = points?.geometry.getAttribute('position') as BufferAttribute | undefined
  const size = points?.geometry.getAttribute('aSize') as BufferAttribute | undefined
  const lamps: { i: number; local: Vector3; size: number }[] = []
  const temp = new Vector3()
  if (pos && size) {
    for (let i = 0; i < pos.count; i++) {
      temp.fromBufferAttribute(pos, i).applyMatrix4(inverseDock)
      if (
        Math.abs(Math.abs(temp.x) - 1.6 * berth.scale) < 0.01 &&
        Math.abs(Math.abs(temp.z) - 4.5 * berth.scale) < 0.01
      ) {
        lamps.push({ i, local: temp.clone(), size: size.getX(i) })
      }
    }
  }
  return (matrix: Matrix4, visible: boolean, glow = 0, boost = 1) => {
    if (!pos || !size || !lamps.length) return
    for (const lamp of lamps) {
      temp.copy(lamp.local).applyMatrix4(matrix)
      pos.setXYZ(lamp.i, temp.x, temp.y, temp.z)
      size.setX(lamp.i, visible ? lamp.size * boost * (1 + 1.6 * glow) : 0)
    }
    pos.needsUpdate = size.needsUpdate = true
  }
}
