import * as THREE from 'three'
import { walkable } from '../../../collision.ts'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import type { ModCtx, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { tourSeat } from './seat.ts'

const id = 'mantuoluo.fuman'
const ink = 0x332d2a, wood = 0x714c32, stone = 0xc9c4b4
type Spot = { x: number; z: number; yaw: number }

// 园路边的陈设面向来客。验占地圆，也验伸手按 F 的落脚点。
function verge(ctx: ModCtx, x: number, z: number, outside: (x: number, z: number) => boolean): Spot | null {
  const edge = pathEdgeDist(ctx.paths ?? getPathQuery())
  for (let r = 1.8; r <= 8; r += 0.45) for (let i = 0; i < 32; i++) {
    const yaw = i * Math.PI / 16
    const dx = Math.sin(yaw), dz = Math.cos(yaw)
    const px = x - r * dx, pz = z - r * dz
    if (outside(px, pz) && edge(px, pz) >= 0.72 && edge(px, pz) < 2 &&
      walkable(px, pz, 0.8, ctx.extra) && walkable(px + dx * 1.25, pz + dz * 1.25, 0.4, ctx.extra)) {
      return { x: px, z: pz, yaw }
    }
  }
  return null
}

const mod: ParkMod = {
  id, flow: { ...flow, seat: tourSeat },
  mount(ctx) {
    const arch = { x: -120.58, z: -109.48 }
    const [ex, ez] = flow.exit!
    const desk = verge(ctx, ex, ez, (x, z) => x > ex + 0.5 && z > ez)
    const screen = verge(ctx, arch.x, arch.z, () => true)
    const spots = [desk, screen].filter((p): p is Spot => p !== null)
    const bucket = new Bucket()
    const kit = new Kit(bucket)
    const at = (p: Spot) => kit.at(p.x, groundHeight(p.x, p.z), p.z, p.yaw)
    if (screen) {
      const k = at(screen)
      // 排队口的小半窗，菱形窗心借景看阁。
      for (const side of [-1, 1]) k.block(ink, 0.12, 1.55, 0.16, side * 0.63, 0, 0)
      for (const y of [0.7, 1.54]) k.box(wood, 1.4, 0.11, 0.17, 0, y, 0)
      for (const side of [-1, 1]) for (const dy of [-1, 1]) {
        k.box(wood, 0.055, 0.58, 0.08, side * 0.2, 1.12 + dy * 0.19, 0, 0, 0, side * dy * Math.PI / 4)
      }
    }
    if (desk) {
      const k = at(desk)
      k.block(stone, 0.66, 0.74, 0.51)
      k.box(wood, 1.18, 0.12, 0.72, 0, 0.8, 0)
      k.box(0xdacba8, 0.92, 0.045, 0.61, 0, 0.88, 0)
      k.box(0x994331, 0.17, 0.14, 0.17, 0.43, 0.93, 0.2)
    }
    const start = bucket.parts.reduce((sum, p) => sum + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
    if (desk) {
      // 三笔小檐盖在纸面，按 F 后从纸色显为朱印，仍与案几合一网格。
      const k = at(desk)
      for (let i = 0; i < 3; i++) {
        k.box(0xdacba8, 0.59 - i * 0.12, 0.012, 0.045, -0.06, 0.91, 0.14 - i * 0.14)
        k.box(0xdacba8, 0.38 - i * 0.08, 0.012, 0.09, -0.06, 0.91, 0.2 - i * 0.14)
      }
    }
    const group = new THREE.Group()
    const geometry = bucket.build()
    if (geometry) group.add(new THREE.Mesh(geometry, ctx.toon.slot('cutout', geometry)))
    group.userData.exitHook = desk && { ...desk, kind: 'photo' }
    const own: MldObstacle[] = []
    for (const p of spots) own.push({ kind: 'box', x: p.x, z: p.z, rot: p.yaw, hw: 0.69, hd: 0.36, label: id + '-dress' })
    ctx.extra.push(...own)
    const canStamp = () => desk && !ctx.blocked() && Math.hypot(ctx.player.x - desk.x, ctx.player.z - desk.z) < 2.2
    const paint = (color: number) => {
      if (!geometry) return
      const inkColor = new THREE.Color(color)
      const attr = geometry.getAttribute('color')
      for (let i = start; i < attr.count; i++) attr.setXYZ(i, inkColor.r, inkColor.g, inkColor.b)
      attr.needsUpdate = true
    }
    let seconds = 0
    return {
      group,
      hud: () => canStamp() && seconds === 0 ? { prompt: '拓下楼影', act: '拓印' } : null,
      interact() {
        if (!canStamp() || seconds > 0) return false
        paint(0xad3526)
        seconds = 6
        return true
      },
      step(dt) {
        const radius = ctx.tier === 'mobile' ? 40 : 70
        group.visible = spots.some(p => Math.hypot(ctx.player.x - p.x, ctx.player.z - p.z) <= radius)
        if (seconds > 0) {
          seconds = Math.max(0, seconds - dt)
          if (!seconds) paint(0xdacba8)
        }
      },
      reset() { seconds = 0; paint(0xdacba8) },
      dispose() {
        for (const o of own) {
          const index = ctx.extra.indexOf(o)
          if (index >= 0) ctx.extra.splice(index, 1)
        }
        geometry?.dispose()
        group.clear()
      },
    }
  },
}
export default mod
