/** 蹦极跳：轻量排队遮阳、出口照片亭 V2 钩子、可互动的回弹绳铃彩蛋。 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const RIDE = 'pacific.bungee'
const EGG: readonly [number, number] = [90.4, 44.1]
const PHOTO: readonly [number, number] = [90.2, 39.1]
const HIDE = { desktop: 70, mobile: 40 } as const

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const kit = new Kit(bucket)
  // 排队入口侧的竹杆遮阳架：顶面木片稀疏，避开片区已有图腾和冲浪板陈设。
  const qx = 92.1, qz = 45.3, qy = groundHeight(qx, qz)
  for (const dx of [-1.65, 1.65]) for (const dz of [-1.05, 1.05]) {
    kit.block(0x6e472d, 0.12, 2.35, 0.12, qx + dx, qy, qz + dz)
  }
  for (let i = 0; i < (mobile ? 4 : 7); i++) {
    const x = qx - 1.75 + (i + 0.5) * (3.5 / (mobile ? 4 : 7))
    kit.box(i % 2 ? 0x9c7045 : 0xb28656, 0.42, 0.12, 2.35, x, qy + 2.25, qz)
  }
  // 彩蛋：木架上的回弹绳铃。F 触发铃锤摆动和提示，专属蹦极玩法。
  kit.block(0x6e472d, 0.9, 0.12, 0.55, EGG[0], groundHeight(...EGG), EGG[1])
  kit.block(0xb28656, 0.68, 0.55, 0.12, EGG[0], groundHeight(...EGG) + 0.12, EGG[1] + 0.16)
  kit.cyl(0xd9a441, 0.18, 0.14, 0.34, mobile ? 5 : 7, EGG[0], groundHeight(...EGG) + 0.42, EGG[1] - 0.12)
  kit.cyl(0x5f4630, 0.035, 0.035, 0.42, 5, EGG[0], groundHeight(...EGG) + 0.77, EGG[1] - 0.12, 0, 0, Math.PI / 6)
  kit.ball(0xc8402a, 0.09, EGG[0], groundHeight(...EGG) + 0.54, EGG[1] - 0.12, 6, 4)
  // 出口外照片取件点占位（无文案，供 V2 接照片功能）。
  const px = PHOTO[0], pz = PHOTO[1], py = groundHeight(px, pz)
  for (const dx of [-0.72, 0.72]) for (const dz of [-0.48, 0.48]) kit.block(0x6e472d, 0.1, 1.9, 0.1, px + dx, py, pz + dz)
  kit.box(0x9c7045, 1.8, 0.1, 1.25, px, py + 2, pz)
  kit.box(0x7d3929, 1.35, 0.7, 0.12, px, py + 1.15, pz - 0.42)
  const geo = bucket.build()
  const group = new THREE.Group()
  group.name = `mod:${RIDE}`
  const mesh = geo ? new THREE.Mesh(geo, ctx.toon.slot('cutout', geo)) : null
  if (mesh) { mesh.name = `${RIDE}-dress`; mesh.matrixAutoUpdate = false; mesh.castShadow = false; group.add(mesh) }
  group.userData.exitHook = { x: px, z: pz, kind: 'photo' }
  group.userData.easterEgg = { x: EGG[0], z: EGG[1], kind: 'rebound-rope-bell' }
  const toasts: string[] = []
  let hits = 0
  return {
    group,
    hud() {
      const d = Math.hypot(ctx.player.x - EGG[0], ctx.player.z - EGG[1])
      return d < 2.2 ? { prompt: 'F 轻敲绳铃', act: '敲铃' } : null
    },
    interact() {
      if (Math.hypot(ctx.player.x - EGG[0], ctx.player.z - EGG[1]) >= 2.2) return false
      hits++
      toasts.push(hits % 2 ? '绳铃一响，塔顶的绳子跟着弹了一下。' : '铃声沿着绳子传上塔顶，又轻轻回弹。')
      return true
    },
    step(_dt, _t, _night) {
      const d = Math.min(Math.hypot(ctx.player.x - qx, ctx.player.z - qz), Math.hypot(ctx.player.x - EGG[0], ctx.player.z - EGG[1]), Math.hypot(ctx.player.x - px, ctx.player.z - pz))
      group.visible = d < HIDE[ctx.tier]
    },
    takeToast: () => toasts.shift() ?? null,
    reset() { hits = 0; toasts.length = 0 },
    dispose() { mesh?.geometry.dispose(); group.clear() },
  }
}

const mod: ParkMod = { id: RIDE, flow, mount }
export default mod
