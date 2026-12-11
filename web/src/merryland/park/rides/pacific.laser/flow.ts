import { deckById, localToWorld } from '../../../contract.ts'
import type { RideFlowConfig } from '../../mods/host.ts'

const deck = deckById('laser-dock')
if (deck?.kind !== 'rect') throw new Error('缺少镭射战船候船木台')
export const laserDock = deck

// 北端靠泊，南段留给折返队列。局部 +x 朝池。
export function dockPoint(x: number, z: number): [number, number] {
  const p = localToWorld(laserDock.x, laserDock.z, laserDock.rot, x, z)
  return [p.x, p.z]
}
/** 世界坐标是否在候船木台（含排队折返段）内，margin = 外扩米数。 */
export function onLaserDeck(wx: number, wz: number, margin = 0): boolean {
  const c = Math.cos(laserDock.rot)
  const s = Math.sin(laserDock.rot)
  const dx = wx - laserDock.x
  const dz = wz - laserDock.z
  return Math.abs(dx * c - dz * s) <= laserDock.hw + margin && Math.abs(dx * s + dz * c) <= laserDock.hd + margin
}
const [x, z] = dockPoint(0, 2 - deck.hd)
const flow = {
  stationBox: { x, z, hw: deck.hw, hd: 2, rot: deck.rot },
  load: dockPoint(deck.hw - 1.1, 1 - deck.hd),
  unload: dockPoint(-0.8, 0.65 - deck.hd),
  exit: [91, 94],
  camera: { mode: 'first', eyeY: 0, orbitM: 5 },
} as const satisfies RideFlowConfig

export default flow
