import { BufferAttribute, Group, Mesh } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'
import { castleSeat, chair, columns, hall, rows, stageZ } from './seat.ts'
import { mountShow } from './show.ts'
import { stairs } from './stage.ts'

const egg = { x: 195.5, z: 96 }
const photo = { x: 220.5, z: 73 }
const plum = 0x603546
const wood = 0x583b32
const brass = 0xdba65b
const felt = 0x25202a
const vertexCount = (b: Bucket) => b.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)

function hat(k: Kit, y: number) {
  k.cyl(felt, 0.25, 0.25, 0.04, 10, 0, y, 0)
  k.cyl(felt, 0.16, 0.19, 0.22, 10, 0, y - 0.22, 0)
  k.cyl(brass, 0.18, 0.18, 0.035, 10, 0, y - 0.06, 0)
}

const mod: ParkMod = {
  id: 'west.castle',
  flow: { ...flow, seat: castleSeat },
  mount(ctx) {
    const bucket = new Bucket()
    const k = new Kit(bucket)
    const room = k.at(hall.x, 0, hall.z, hall.yaw)
    for (let row = 0; row < rows; row++) {
      const { y, z } = chair(row, 0)
      const width = columns * 0.75
      room.block(wood, width + 0.5, y - 0.35, 0.87, 0, 0, z)
      room.box(plum, width, 0.22, 0.48, 0, y - 0.11, z)
      room.box(wood, width, 0.43, 0.09, 0, y + 0.16, z + 0.24)
    }
    room.block(0x513e42, 0.12, 4.7, 10.4, 2.48, 0, -0.65)
    // 入厅侧墙中央留 1.4 m 门洞。
    room.block(0x513e42, 0.12, 4.7, 5.15, -2.48, 0, -3.275)
    room.block(0x513e42, 0.12, 4.7, 3.85, -2.48, 0, 2.625)
    room.block(0x513e42, 5, 4.7, 0.12, 0, 0, 4.48)
    room.box(0x392e32, 5, 0.12, 10.4, 0, 4.7, -0.65)
    room.block(wood, 4.3, 0.49, 1.55, 0, 0, stageZ)
    room.block(felt, 4.3, 4, 0.15, 0, 0, stageZ - 0.85)
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++)
        room.cyl(i % 2 ? 0x71344a : plum, 0.19, 0.24, 3.55, 6, side * (1.45 + i * 0.24), 0.49, stageZ - 0.45)
    }
    room.cyl(brass, 0.41, 0.25, 0.65, 8, 0, 0.49, stageZ)
    // V2 请上台：台口左侧两级木阶，侧走道下来就能上台。
    room.block(wood, stairs.w, stairs.step, 0.4, stairs.x, 0, stairs.front + 0.2)
    room.block(wood, stairs.w, stairs.step * 2, 0.2, stairs.x, 0, stairs.front + 0.1)
    hat(room.at(0, 0, stageZ), 1.35)

    const mouthX = hall.x - 6.2 * Math.cos(hall.yaw)
    const mouthZ = hall.z + 6.2 * Math.sin(hall.yaw)
    for (const [x, z] of [flow.load!, flow.unload!]) {
      const dx = x - mouthX, dz = z - mouthZ
      k.box(wood, 1.05, 0.12, Math.hypot(dx, dz), (mouthX + x) / 2, 0.32, (mouthZ + z) / 2, Math.atan2(dx, dz))
    }

    // 把演出帷幕束在现有牌坊柱迎客面，保留 3.2 m 净跨及原招牌。
    const arch = k.at(201.15, groundHeight(201.15, 94.71), 94.71, 0.43314)
    for (const side of [-1, 1]) {
      arch.box(plum, 0.4, 1.15, 0.07, side * 1.85, 1.96, 0.29)
      arch.box(plum, 0.27, 0.48, 0.08, side * 1.85, 1.16, 0.30)
      arch.box(brass, 0.33, 0.07, 0.1, side * 1.85, 1.42, 0.30)
    }

    const trick = k.at(egg.x, groundHeight(egg.x, egg.z), egg.z)
    trick.block(wood, 0.65, 0.77, 0.56)
    trick.box(plum, 0.76, 0.08, 0.65, 0, 0.8, 0)
    hat(trick, 1.06)

    const rack = k.at(photo.x, groundHeight(photo.x, photo.z), photo.z, 0.48)
    rack.block(wood, 0.52, 0.88, 0.4)
    rack.box(brass, 0.68, 0.54, 0.06, 0, 1.08, 0)
    rack.box(plum, 0.56, 0.43, 0.07, 0, 1.08, 0.01)
    rack.ball(brass, 0.09, 0, 1.12, 0.06, 6, 4)

    const stageStart = vertexCount(bucket)
    room.ball(brass, 0.22, 0, 1.67, stageZ, 10, 6)
    const eggStart = vertexCount(bucket)
    trick.ball(brass, 0.105, 0, 1.03, 0, 8, 5)

    const geometry = bucket.build()!
    const positions = geometry.getAttribute('position') as BufferAttribute
    const rest = positions.array.slice(stageStart * 3)
    function lift(start: number, end: number, height: number) {
      for (let i = start; i < end; i++) positions.setY(i, rest[(i - stageStart) * 3 + 1] + height)
      positions.addUpdateRange(start * 3, (end - start) * 3)
      positions.needsUpdate = true
    }
    const group = new Group()
    group.add(new Mesh(geometry, ctx.toon.slot('cutout', geometry)))
    const show = mountShow(ctx)
    group.add(show.mesh)
    group.userData.exitHook = { ...photo, yaw: 0.48, kind: 'photo' }
    const props = [egg, photo].map(p => ({ ...p, kind: 'circle' as const, r: 0.43, label: 'mod:west.castle' }))
    ctx.extra.push(...props)
    const distance = (p: typeof egg) => Math.hypot(ctx.player.x - p.x, ctx.player.z - p.z)
    const reachable = () => !ctx.blocked() && distance(egg) < 1.65
    let elapsed = 3
    return {
      group,
      busy: () => show.busy(),
      hud: () => show.hud() ?? (reachable() ? { prompt: '轻敲礼帽', act: '敲帽' } : null),
      takeToast: () => show.takeToast(),
      interact() {
        if (show.busy()) return show.press()
        if (!reachable()) return false
        if (elapsed >= 3) elapsed = 0
        return true
      },
      step(dt, t) {
        elapsed = Math.min(3, elapsed + dt)
        show.step(dt)
        group.visible = show.on() || Math.min(distance(egg), distance(photo), distance(hall)) <= (ctx.tier === 'mobile' ? 40 : 70)
        if (!group.visible) return
        positions.clearUpdateRanges()
        // 揭牌时悬球升到顶给帽里的牌让位，演完缓回原节奏。
        const k = show.ballUp()
        lift(stageStart, eggStart, 0.43 * (1 - Math.cos(t * 1.5)) * (1 - k) + 0.86 * k)
        lift(eggStart, positions.count, 0.55 * Math.sin(Math.PI * elapsed / 3) ** 2)
      },
      reset() {
        show.reset()
        elapsed = 3
        lift(stageStart, eggStart, 0)
        lift(eggStart, positions.count, 0)
      },
      dispose() {
        for (const prop of props) {
          const i = ctx.extra.indexOf(prop)
          if (i >= 0) ctx.extra.splice(i, 1)
        }
        geometry.dispose()
        show.dispose()
        group.clear()
      },
    }
  },
}
export default mod
