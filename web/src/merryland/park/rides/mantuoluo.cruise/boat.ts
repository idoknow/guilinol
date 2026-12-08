import { Matrix4, Vector3, type BufferAttribute, type Points } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { MLD_CRUISE_BOAT as berth } from '../../../contract.ts'
import type { ParkBuild } from '../../build.ts'
import { registerSeat } from '../../life/seats.ts'
import { boatMatrix, cruiseSession, seatLocal } from './seat.ts'
import { CRUISE_ID } from './crew.ts'

export const ID = CRUISE_ID
const dock = boatMatrix(0, new Matrix4())
const inverseDock = dock.clone().invert()
const builds = new WeakMap<ParkBuild['toon'], ReturnType<typeof collectBoat>>()

// buildBridges 已放好黄瓦画舫，片区建造时尚未合批。泊位包络全在水上，
// 只接过这里的曼陀罗实体、船灯，保留九曲桥旁另一艘画舫及栈台。
function collectBoat(b: ParkBuild) {
  const bucket = new Bucket()
  const p = new Vector3()
  for (const source of [b.solid.mantuoluo.bucket, b.neon.bucket]) {
    for (let i = source.parts.length - 1; i >= 0; i--) {
      const part = source.parts[i]
      p.setFromMatrixPosition(part.m).applyMatrix4(inverseDock)
      if (Math.abs(p.x) > berth.hd || Math.abs(p.z) > berth.hw || p.y < -0.5 || p.y > 8.1) continue
      source.parts.splice(i, 1)
      // 打开中舱玻璃与岸侧裙板，在中央侧门进出；保留红柱和三段黄瓦屋面。
      const mid = Math.abs(p.z) < 0.01
      if (
        Math.abs(Math.abs(p.x) - 1.53 * berth.scale) < 0.02 ||
        (mid && Math.abs(Math.abs(p.x) - 1.5 * berth.scale) < 0.01 && (p.y > 3 || p.x < 0))
      )
        continue
      part.m.premultiply(inverseDock)
      bucket.parts.push(part)
    }
  }
  const k = new Kit(bucket)
  for (let i = 0; i < 24; i += 2) {
    seatLocal(i, p)
    k.box(0xa96739, 1.62, 0.16, 0.64, p.x + 0.43, p.y - 0.82, p.z)
    k.box(0x733624, 1.5, 0.36, 0.1, p.x + 0.43, p.y - 0.62, p.z - 0.29)
  }
  const run = cruiseSession()
  registerSeat(b, ID, run.seat)
  return { bucket, run, root: b.root }
}

export function takeMooredBoat(b: ParkBuild) {
  builds.set(b.toon, collectBoat(b))
}
export function boatFor(toon: ParkBuild['toon']) {
  return builds.get(toon)
}

// 共享光晕已合批，将泊位内四个灯笼的点随船移动，避免原地留下悬空灯影。
export function boatLights(points: Points | undefined) {
  const pos = points?.geometry.getAttribute('position') as BufferAttribute | undefined
  const size = points?.geometry.getAttribute('aSize') as BufferAttribute | undefined
  const lamps: { i: number; local: Vector3; size: number }[] = []
  const temp = new Vector3()
  if (pos && size)
    for (let i = 0; i < pos.count; i++) {
      temp.fromBufferAttribute(pos, i).applyMatrix4(inverseDock)
      if (
        Math.abs(Math.abs(temp.x) - 1.6 * berth.scale) < 0.01 &&
        Math.abs(Math.abs(temp.z) - 4.5 * berth.scale) < 0.01
      )
        lamps.push({ i, local: temp.clone(), size: size.getX(i) })
    }
  // glow：合影闪光（0–1），光晕临时放大。
  return (matrix: Matrix4, visible: boolean, glow = 0) => {
    if (!pos || !size || !lamps.length) return
    for (const lamp of lamps) {
      temp.copy(lamp.local).applyMatrix4(matrix)
      pos.setXYZ(lamp.i, temp.x, temp.y, temp.z)
      size.setX(lamp.i, visible ? lamp.size * (1 + 1.6 * glow) : 0)
    }
    pos.needsUpdate = size.needsUpdate = true
  }
}
