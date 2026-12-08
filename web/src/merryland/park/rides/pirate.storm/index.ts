import { Group, Mesh, type BufferAttribute } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'
import { stormOrbitYaw } from './seat.ts'
import { stormSpin } from '../../lands/pirate/rides.ts'

const EGG = { x: 44.5, z: -19 }
const PHOTO = { x: 40, z: -21 }
const WOOD = 0x805639
const BRASS = 0xd7a434

const mod: ParkMod = {
  id: 'pirate.storm',
  flow: { ...flow, camera: { ...flow.camera, orbitYaw: stormOrbitYaw(stormSpin) } },
  mount(ctx) {
    const bucket = new Bucket()
    const k = new Kit(bucket)
    // 出口路肩的木夹样片架。底座只占 0.8 × 0.4 m。
    const photo = k.at(PHOTO.x, groundHeight(PHOTO.x, PHOTO.z), PHOTO.z, 0.8)
    photo.block(WOOD, 0.8, 0.95, 0.4, 0, 0, 0)
    photo.box(0x4c3529, 0.82, 0.62, 0.08, 0, 1.24, 0)
    for (const x of [-0.19, 0.19]) {
      photo.box(0xf3e6c5, 0.29, 0.36, 0.03, x, 1.23, 0.06)
      photo.box(0x246591, 0.24, 0.21, 0.03, x, 1.25, 0.08)
      photo.box(BRASS, 0.04, 0.09, 0.04, x, 1.43, 0.08)
    }

    // 牌坊旁的手摇浪箱，蓝白浪纹之间露出可摇摆的黄船。
    const y = groundHeight(EGG.x, EGG.z)
    const box = k.at(EGG.x, y, EGG.z)
    box.block(WOOD, 0.82, 0.86, 0.48, 0, 0, 0)
    box.box(0x245891, 0.9, 0.22, 0.52, 0, 0.94, 0)
    for (const x of [-0.28, 0, 0.28]) box.box(0xf0eadb, 0.18, 0.05, 0.04, x, 0.96, 0.27, 0, 0, 0.22)
    box.box(BRASS, 0.09, 0.16, 0.15, 0.49, 0.9, 0.07)
    const first = bucket.parts.reduce((sum, p) => sum + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
    const pivot = y + 1.2
    const ship = k.at(EGG.x, pivot, EGG.z)
    ship.box(0xe8b931, 0.65, 0.14, 0.27, 0, 0, 0)
    ship.box(WOOD, 0.04, 0.45, 0.04, -0.07, 0.22, 0)
    ship.box(0xece2bf, 0.25, 0.18, 0.025, 0.04, 0.3, 0)

    const geo = bucket.build()!
    const group = new Group()
    group.add(new Mesh(geo, ctx.toon.slot('cutout', geo)))
    group.userData.exitHook = { ...PHOTO, yaw: 0.8, kind: 'photo' }
    const pos = geo.getAttribute('position') as BufferAttribute
    const norm = geo.getAttribute('normal') as BufferAttribute
    const rest = pos.array.slice(first * 3)
    const normals = norm.array.slice(first * 3)
    const obstacles = [EGG, PHOTO].map(p => ({ kind: 'circle' as const, ...p, r: 0.5, label: 'mod:pirate.storm' }))
    ctx.extra.push(...obstacles)
    let time = 3
    const reach = () => !ctx.blocked() && Math.hypot(ctx.player.x - EGG.x, ctx.player.z - EGG.z) <= 1.55
    function rock(angle: number) {
      const c = Math.cos(angle), s = Math.sin(angle)
      for (let i = first; i < pos.count; i++) {
        const j = 3 * (i - first)
        const x = rest[j] - EGG.x, h = rest[j + 1] - pivot
        pos.setXY(i, EGG.x + c * x - s * h, pivot + s * x + c * h)
        norm.setXY(i, c * normals[j] - s * normals[j + 1], s * normals[j] + c * normals[j + 1])
      }
      for (const a of [pos, norm]) {
        a.clearUpdateRanges()
        a.addUpdateRange(3 * first, rest.length)
        a.needsUpdate = true
      }
    }
    return {
      group,
      hud: () => reach() ? { prompt: '摇动浪箱', act: '摇动' } : null,
      interact() {
        if (!reach()) return false
        time = 0
        return true
      },
      step(dt) {
        const distance = (p: typeof EGG) => Math.hypot(ctx.player.x - p.x, ctx.player.z - p.z)
        group.visible = Math.min(distance(EGG), distance(PHOTO)) <= (ctx.tier === 'mobile' ? 40 : 70)
        if (time >= 3) return
        time = Math.min(3, time + dt)
        rock(Math.sin(time * 8) * (1 - time / 3) ** 2 * 0.95)
      },
      reset() { time = 3; rock(0) },
      dispose() {
        for (const o of obstacles) {
          const i = ctx.extra.indexOf(o)
          if (i >= 0) ctx.extra.splice(i, 1)
        }
        geo.dispose()
        group.clear()
      },
    }
  },
}

export default mod
