import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'
import { buildHall, hat, stageMaterial } from './hall.ts'
import { loadMagician, type Figure } from './magician.ts'
import { castleSeat, hall } from './seat.ts'
import { mountShow } from './show.ts'
import { orb } from './stage.ts'

const egg = { x: 195.5, z: 96 }
const photo = { x: 220.5, z: 73 }
const plum = 0x603546
const wood = 0x583b32
const brass = 0xdba65b
const vertexCount = (b: Bucket) => b.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)

/** 合批几何里 [start, 末尾) 这段顶点整体上抬（悬球 / 蛋球的起落）。 */
function lifter(geometry: BufferGeometry, start: number) {
  const positions = geometry.getAttribute('position') as BufferAttribute
  const rest = positions.array.slice(start * 3)
  return (height: number) => {
    for (let i = start; i < positions.count; i++) positions.setY(i, rest[(i - start) * 3 + 1] + height)
    positions.clearUpdateRanges()
    positions.addUpdateRange(start * 3, (positions.count - start) * 3)
    positions.needsUpdate = true
  }
}

const mod: ParkMod = {
  id: 'west.castle',
  flow: { ...flow, seat: castleSeat },
  mount(ctx) {
    const bucket = new Bucket()
    const k = new Kit(bucket)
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

    // 悬球（厅里）、蛋球（场外）各自压在自己网格的末尾，单独上抬。
    const buildRoom = (figure: Figure | null) => {
      const hallBucket = new Bucket()
      const room = new Kit(hallBucket).at(hall.x, 0, hall.z, hall.yaw)
      buildHall(room, ctx.tier, figure)
      const orbStart = vertexCount(hallBucket)
      room.ball(brass, 0.22, orb.x, orb.y, orb.z, 10, 6)
      const g = hallBucket.build()!
      return { g, lift: lifter(g, orbStart) }
    }
    let { g: hallGeometry, lift: liftOrb } = buildRoom(null)
    const eggStart = vertexCount(bucket)
    trick.ball(brass, 0.105, 0, 1.03, 0, 8, 5)

    const geometry = bucket.build()!
    const liftEgg = lifter(geometry, eggStart)
    const group = new Group()
    // 场外道具、请上台动态件、大厅三个网格。演出段只画后两个，平时只画第一个：同屏仍是两次绘制。
    const outdoor = new Mesh(geometry, ctx.toon.slot('cutout', geometry))
    const show = mountShow(ctx)
    const room3d = new Mesh(hallGeometry, stageMaterial(ctx))
    room3d.name = 'west.castle:hall'
    room3d.visible = false
    group.add(outdoor, show.mesh, room3d)
    // 魔术师（桂林OL 角色）异步烘好后整厅重建一次、换几何；没烘好就空台，不画方块人。
    let gone = false
    void loadMagician(ctx.tier).then(f => {
      if (!f) return
      if (!gone) {
        const next = buildRoom(f)
        hallGeometry.dispose()
        hallGeometry = next.g
        liftOrb = next.lift
        room3d.geometry = hallGeometry
      }
      f.geometry.dispose()
    })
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
        room3d.visible = show.on()
        outdoor.visible = !show.inside()
        if (!group.visible) return
        // 魔杖尖上的悬球慢慢起落；揭牌时升到幕帘下，演完缓回原节奏。
        const k = show.ballUp()
        if (room3d.visible) liftOrb(0.2 * (1 - Math.cos(t * 1.5)) * (1 - k) + 0.42 * k)
        liftEgg(0.55 * Math.sin(Math.PI * elapsed / 3) ** 2)
      },
      reset() {
        show.reset()
        elapsed = 3
        room3d.visible = false
        outdoor.visible = true
        liftOrb(0)
        liftEgg(0)
      },
      dispose() {
        for (const prop of props) {
          const i = ctx.extra.indexOf(prop)
          if (i >= 0) ctx.extra.splice(i, 1)
        }
        gone = true
        geometry.dispose()
        hallGeometry.dispose()
        show.dispose()
        group.clear()
      },
    }
  },
}
export default mod
