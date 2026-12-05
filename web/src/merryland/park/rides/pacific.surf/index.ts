/** 飞艇冲浪 V1：围合由 flow 配置驱动；本插件提供队列陈设、出口取件钩子位与专属浪板彩蛋。 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { createBoardEgg, drawRack } from './dress.ts'
import { MOD_LABEL, RIDE_ID, chooseRack } from './layout.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const
const INTERACT_M = 2.2

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const spot = chooseRack(ctx.extra, [120, 14.5])
  const bucket = new Bucket()
  const kit = new Kit(bucket)
  const rack = drawRack(kit, spot, mobile)
  const own: MldObstacle[] = [rack.obstacle]
  const [photoX, photoZ] = [125, 15] as const
  const photo = kit.at(photoX, groundHeight(photoX, photoZ), photoZ)
  photo.block(0x956037, 0.14, 1.1, 0.14, 0, 0, 0)
  photo.box(0xb78954, 0.72, 0.54, 0.12, 0, 1.22, 0)
  photo.box(0xf8eac6, 0.48, 0.35, 0.03, 0, 1.22, 0.075)
  own.push({ kind: 'circle', x: photoX, z: photoZ, r: 0.36, label: MOD_LABEL })
  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const geometry = bucket.build() ?? new THREE.BufferGeometry()
  const mesh = new THREE.Mesh(geometry, ctx.toon.slot('cutout', geometry))
  mesh.name = `${RIDE_ID}-queue-dress`
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  group.add(mesh)
  ctx.extra.push(...own)

  const egg = createBoardEgg(geometry, rack.egg)
  const toasts: string[] = []
  let flash = 0
  let lit = false
  const nearRack = () => Math.hypot(ctx.player.x - spot.x, ctx.player.z - spot.z) <= INTERACT_M

  // V2 photo pickup position sits outside the one-way exit gate.
  group.userData.exitHook = { x: photoX, z: photoZ, kind: 'photo' }
  group.userData.easterEgg = { x: spot.x, z: spot.z, kind: 'wave-board' }

  return {
    group,
    hud: () => nearRack() && !ctx.blocked() ? { prompt: '摸一摸浪板', act: '摸' } : null,
    interact() {
      if (!nearRack() || ctx.blocked()) return false
      lit = !lit
      flash = 0.85
      if (lit) {
        egg.paint(0xffcf54)
        toasts.push('浪板翻出一枚金色小浪花')
      } else egg.reset()
      return true
    },
    step(dt) {
      const d = Math.hypot(ctx.player.x - spot.x, ctx.player.z - spot.z)
      group.visible = d < HIDE_M[ctx.tier]
      if (flash > 0) {
        flash = Math.max(0, flash - dt)
        if (flash === 0 && lit) { lit = false; egg.reset() }
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      lit = false
      flash = 0
      egg.reset()
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
