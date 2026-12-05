import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { groundHeight } from '../../terrain.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'
import { tourSeat } from './seat.ts'

const wood = 0x563723, red = 0xb93027, gold = 0xd9ae57
const thread = { x: -71.6, z: -131.8 }
const photo = { x: -76.8, z: -158.1, yaw: -.55, kind: 'photo' }

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const kit = new Kit(bucket)
  const ground = (x: number, z: number) => kit.at(x, groundHeight(x, z), z)
  // 沿队列长边架油纸伞，伞骨在队列外，伞面挑过栏顶。
  for (const x of mobile ? [-65] : [-68, -62]) {
    const parasol = ground(x, -146.9 - (x + 65) * .414)
    parasol.cyl(wood, .07, .05, 2.65, 6)
    parasol.cone(0xbb6d47, 1.55, .55, 8, 0, 2.45)
    parasol.ball(gold, .09, 0, 3.02, 0, 6, 3)
  }

  const stand = ground(thread.x, thread.z)
  stand.block(0xcec8bb, 1.55, .22, .65)
  for (const e of [-1, 1]) stand.block(wood, .12, 1.65, .14, e * .62, .22)
  stand.box(wood, 1.48, .12, .18, 0, 1.84)

  const rack = ground(photo.x, photo.z).at(0, 0, 0, photo.yaw)
  rack.block(wood, .12, 1.15, .12)
  rack.box(wood, .7, .5, .08, 0, 1.3)
  rack.box(0xf3ddb8, .48, .34, .035, 0, 1.3, .06)

  // 两根红绳各绕一圈、垂一束穗。记录合批顶点范围，收拢后在横梁下扣成双环。
  const vertexCount = () => bucket.parts.reduce((sum, p) => sum + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
  const loops = ([-1, 1] as const).map(side => {
    const first = vertexCount()
    const tassel = stand.at(side * .44, 1.48, side * .04)
    tassel.geo(red, new THREE.TorusGeometry(.17, .035, 4, mobile ? 8 : 12))
    tassel.box(red, .045, .23, .045, 0, .24)
    tassel.box(gold, .085, .09, .08, 0, -.2)
    tassel.cone(red, .085, .23, 5, 0, -.47)
    return { first, stop: vertexCount(), side }
  })
  const geo = bucket.build()!
  const group = new THREE.Group()
  group.add(new THREE.Mesh(geo, ctx.toon.slot('cutout', geo)))
  group.userData.exitHook = photo
  const positions = geo.getAttribute('position') as THREE.BufferAttribute
  const rest = new Float32Array(positions.array.slice(loops[0].first * 3))
  let amount = 0, target = 0
  const near = () => !ctx.blocked() && Math.hypot(ctx.player.x - thread.x, ctx.player.z - thread.z) <= 1.8
  const draw = () => {
    for (const { first, stop, side } of loops) {
      for (let i = first; i < stop; i++) positions.setX(i, rest[(i - loops[0].first) * 3] - side * .33 * amount)
    }
    positions.needsUpdate = true
  }
  function visibility() {
    group.visible = Math.hypot(ctx.player.x - flow.stationBox.x, ctx.player.z - flow.stationBox.z) <= (mobile ? 40 : 70)
  }
  visibility()
  return {
    group,
    hud: () => near() ? { prompt: '同心红绳', act: target ? '解开' : '系结' } : null,
    interact() {
      if (!near()) return false
      target = 1 - target
      return true
    },
    step(dt) {
      visibility()
      if (!group.visible || target === amount) return
      amount += Math.sign(target - amount) * Math.min(Math.abs(target - amount), dt * 1.5)
      draw()
    },
    reset() { amount = target = 0; draw() },
    dispose() { geo.dispose() },
  }
}

const mod: ParkMod = { id: 'mantuoluo.yuelao', flow: { ...flow, seat: tourSeat }, mount }
export default mod
