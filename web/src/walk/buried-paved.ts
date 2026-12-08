// IDOK-865: 铺装面低于可见地表超过该值即被地形埋没（m），不能压过 ground 成为落点 / 复位目标。
import {tunnelFloor, underpassFloor} from '../tunnels'
import type {Manifest} from '../world'

export const BURIED_PAVED_DROP = 0.15

type Hit = {y: number; slope: number}

export function usablePaved<T extends {y: number}>(
  paved: T | null,
  ground: {y: number} | null,
  inBore: boolean,
): T | null {
  if (paved && ground && !inBore && ground.y - paved.y > BURIED_PAVED_DROP + 1e-6) return null
  return paved
}

// 隧道 / 地道里的路面本来就在地表下，埋没判定只适用于露天铺装。
export function inBoreAt(manifest: Manifest, x: number, z: number, foot: number) {
  return (
    tunnelFloor(manifest.tunnels, x, z, foot) !== undefined ||
    underpassFloor(manifest.groundCutouts, manifest.shizijieUnderpass, x, z, foot) !== undefined
  )
}

// spawn / unstuck 共用的落点支撑选择：桥面优先，其次人行道 / 车行道，但被可见地表埋没的废铺装让位给 ground。
// 人行道被埋没时还要继续查车行道，不能短路跳过下方可见路面。
export function pickSpawnSupport(
  at: (kind: 'deck' | 'sidewalk' | 'road' | 'ground') => Hit | null,
  manifest: Manifest,
  x: number,
  z: number,
) {
  const deck = at('deck')
  let walk: Hit | null = deck
  let paved: Hit | null = deck
  let groundTop: Hit | null = null
  if (!deck) {
    const swRaw = at('sidewalk')
    if (swRaw) {
      groundTop = at('ground')
      walk = usablePaved(swRaw, groundTop, inBoreAt(manifest, x, z, swRaw.y))
      paved = walk
    }
    if (!walk) {
      const rdRaw = at('road')
      if (rdRaw) {
        groundTop ??= at('ground')
        paved = usablePaved(rdRaw, groundTop, inBoreAt(manifest, x, z, rdRaw.y))
      }
    }
  }
  return {deck, walk, paved, support: paved ?? groundTop ?? at('ground')}
}
