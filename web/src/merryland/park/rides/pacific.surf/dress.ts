import * as THREE from 'three'
import { PATTERN_INDEX } from '../../core/types.ts'
import type { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import type { Spot } from './layout.ts'

const BAMBOO = 0x9b7441
const BAMBOO_LIGHT = 0xc7a45b
const BOARD = [0xe85b35, 0x1c7890, 0xe7c84d] as const
const THATCH = 0x9f6339

function vertices(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** Low-poly bamboo rack, three hand-painted boards and a small thatch shade; one merged static draw call. */
export function drawRack(k: Kit, spot: Spot, mobile: boolean): { readonly egg: readonly [number, number]; readonly obstacle: { kind: 'box'; x: number; z: number; hw: number; hd: number; rot: number; label: string } } {
  const y = groundHeight(spot.x, spot.z)
  const p = k.at(spot.x, y, spot.z, spot.yaw)
  p.block(BAMBOO, 0.13, 2.2, 0.13, -0.9, 0, 0)
  p.block(BAMBOO, 0.13, 2.2, 0.13, 0.9, 0, 0)
  p.box(BAMBOO_LIGHT, 2.0, 0.14, 0.14, 0, 1.55, 0)
  p.box(BAMBOO, 2.0, 0.12, 0.12, 0, 0.25, 0)
  let egg: readonly [number, number] = [0, 0]
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 0.53
    const start = i === 1 ? vertices(k.bucket) : -1
    const board = new THREE.Shape()
    board.moveTo(0, 0.86)
    for (const [bx, by] of [[0.14, 0.65], [0.20, 0.14], [0.16, -0.57], [0.09, -0.81], [-0.09, -0.81], [-0.16, -0.57], [-0.20, 0.14], [-0.14, 0.65]]) board.lineTo(bx, by)
    board.closePath()
    p.geo(BOARD[i], new THREE.ExtrudeGeometry(board, { depth: 0.07, bevelEnabled: false }), x, 0.88, 0.12, 0, -0.1, (i - 1) * 0.06)
    if (i === 1) egg = [start, vertices(k.bucket)]
  }
  const roof = k.at(spot.x, y + 2.2, spot.z, spot.yaw)
  const thatch = roof.at()
  thatch.pat = PATTERN_INDEX.thatch
  thatch.cone(THATCH, 1.65, 0.75, mobile ? 5 : 7, 0, 0.1, 0)
  roof.box(BAMBOO, 2.4, 0.12, 0.16, 0, -0.3, 0)
  return {
    egg,
    obstacle: { kind: 'box', x: spot.x, z: spot.z, hw: 1.15, hd: 0.55, rot: spot.yaw, label: 'mod:pacific.surf' },
  }
}

/** Highlight the middle board in place when the guest taps the rack; no new material or draw call. */
export function createBoardEgg(geo: THREE.BufferGeometry, range: readonly [number, number]) {
  const attr = geo.getAttribute('color') as THREE.BufferAttribute
  const base = (attr.array as Float32Array).slice(range[0] * 3, range[1] * 3)
  const paint = (hex: number) => {
    const c = new THREE.Color(hex)
    const a = attr.array as Float32Array
    for (let i = range[0]; i < range[1]; i++) {
      a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b
    }
    attr.addUpdateRange(range[0] * 3, (range[1] - range[0]) * 3)
    attr.needsUpdate = true
  }
  return {
    paint,
    reset() {
      ;(attr.array as Float32Array).set(base, range[0] * 3)
      attr.addUpdateRange(range[0] * 3, (range[1] - range[0]) * 3)
      attr.needsUpdate = true
    },
  }
}
