/** 镭射战船 `pacific.laser`：码头排队区热带陈设与可互动靶岛彩蛋。 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'

const RIDE_ID = 'pacific.laser'
const HIDE_M = { desktop: 70, mobile: 40 } as const
const EGG: readonly [number, number] = [126, 46]

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  // Dockside low poly tiki marker and paired surfboards. One shared cutout mesh/material.
  const y = groundHeight(113.4, 48.2)
  k.block(0x6b4226, 0.44, 1.5, 0.38, 113.4, y + 0.75, 48.2)
  k.cone(0xe8662a, 0.38, 0.42, mobile ? 5 : 6, 113.4, y + 1.68, 48.2)
  k.box(0xf4efe6, 0.07, 0.06, 0.04, 113.29, y + 1.04, 48.4)
  k.box(0xf4efe6, 0.07, 0.06, 0.04, 113.51, y + 1.04, 48.4)
  for (let i = 0; i < 2; i++) {
    const x = 115.3 + i * 0.55
    k.box(i ? 0xe8662a : 0x2f8fc8, 0.18, 1.9, 0.08, x, y + 0.95, 47.8, -0.12 + i * 0.24)
    k.box(0xf4efe6, 0.19, 0.12, 0.09, x, y + 0.48, 47.8, -0.12 + i * 0.24)
  }
  // Easter egg: F on dock activates target island's three-color beacon sequence.
  const eggY = groundHeight(110.8, 48.4)
  k.cyl(0x6b4226, 0.13, 0.13, 1.0, 5, 110.8, eggY + 0.5, 48.4)
  k.ball(0x2aff6a, 0.24, 110.8, eggY + 1.12, 48.4, mobile ? 5 : 6, 4)

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const geo = bucket.build()
  const mesh = geo ? new THREE.Mesh(geo, ctx.toon.slot('cutout', geo)) : null
  if (mesh) {
    mesh.name = `${RIDE_ID}-dress`
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
  }
  group.userData.budget = { dc: mesh ? 1 : 0, tri: geo?.index ? geo.index.count / 3 : (geo?.attributes.position.count ?? 0) / 3 }
  group.userData.easterEgg = { x: 110.8, z: 48.4, kind: 'target-salute' }
  group.userData.exitHook = { x: 115.8, z: 43.4, kind: 'photo' }
  const toasts: string[] = []
  let lit = false
  const nearEgg = () => Math.hypot(ctx.player.x - 110.8, ctx.player.z - 48.4) < 2.2 && !ctx.blocked()
  return {
    group,
    hud: () => nearEgg() ? { prompt: '镭射靶灯', act: '试射' } : null,
    interact() {
      if (!nearEgg()) return false
      lit = !lit
      const colors = [0xff2a2a, 0x2aff6a, 0xffe14a]
      const color = new THREE.Color(colors[lit ? 0 : 2])
      const C = geo?.getAttribute('color') as THREE.BufferAttribute | undefined
      if (C) {
        const p = geo!.getAttribute('position')
        const a = C.array as Float32Array
        const center = new THREE.Vector3(110.8, eggY + 1.12, 48.4)
        for (let i = 0; i < p.count; i++) {
          const v = new THREE.Vector3().fromBufferAttribute(p, i)
          if (v.distanceTo(center) < 0.3) { a[i * 3] = color.r; a[i * 3 + 1] = color.g; a[i * 3 + 2] = color.b }
        }
        C.needsUpdate = true
      }
      toasts.push(lit ? '靶岛三色灯亮起，下一艘战船收到挑战。' : '靶岛灯光回到待机。')
      return true
    },
    step() {
      const d = Math.min(Math.hypot(ctx.player.x - 113.4, ctx.player.z - 48.2), Math.hypot(ctx.player.x - 110.8, ctx.player.z - 48.4))
      group.visible = d < HIDE_M[ctx.tier]
    },
    takeToast: () => toasts.shift() ?? null,
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
