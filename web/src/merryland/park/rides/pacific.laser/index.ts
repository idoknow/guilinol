import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight, WATER_Y } from '../../terrain.ts'
import { rect, sweep } from '../../lands/pacific/track.ts'
import { berthAngle, LASER_CAPACITY, LASER_RADIUS } from './seat.ts'
import flow from './flow.ts'

const pool = MLD_SITES.laserPool
// 牌坊东侧路肩，避开队列与牌坊正前方的通道。
const signal = { x: 85.6, z: 95.1 }
const photo = { x: 93.8, z: 84.8, kind: 'photo' }
const signalColors = [0x2aff6a, 0xffda39, 0xff4a32]

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  // 西岸弧形浮桥：八个泊位沿外圈排开，踏面与原木台齐平。
  const arc: THREE.Vector3[] = []
  const pierRadius = LASER_RADIUS + 2.4
  for (let i = 0; i <= LASER_CAPACITY; i++) {
    const a = berthAngle(i - 0.5)
    arc.push(new THREE.Vector3(pool.x + pierRadius * Math.sin(a), WATER_Y, pool.z + pierRadius * Math.cos(a)))
  }
  k.geo(0x97643e, sweep(arc, rect(-1.25, 1.25, 0.71, 0.89)), 0, 0, 0)

  // 航标式试射柱与照片夹，使用与黄艇一致的黄黑色带。
  const post = k.at(signal.x, groundHeight(signal.x, signal.z), signal.z)
  post.cyl(0x805337, 0.24, 0.18, 1.35, 6)
  post.cyl(0xefbd35, 0.24, 0.23, 0.14, 6, 0, 0.85)
  post.cyl(0x343436, 0.21, 0.21, 0.16, 6, 0, 1.35)
  const rack = k.at(photo.x, groundHeight(photo.x, photo.z), photo.z, -0.45)
  rack.block(0x774832, 0.18, 1.2, 0.18)
  rack.box(0xeebf47, 0.82, 0.54, 0.08, 0, 1.25, 0)
  rack.box(0xfff1c9, 0.28, 0.36, 0.03, 0, 1.25, 0.05, 0, 0, -0.1)

  // 两只信号灯连续写在合并几何末尾，互动只更新灯珠顶点色。
  const firstLamp = bucket.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
  post.ball(signalColors[0], 0.21, 0, 1.68, 0, mobile ? 5 : 8, 4)
  k.ball(signalColors[0], 0.42, pool.x, WATER_Y + 3.55, pool.z, mobile ? 6 : 8, 5)
  const geo = bucket.build()!
  const mesh = new THREE.Mesh(geo, ctx.toon.slot('cutout', geo))
  const group = new THREE.Group()
  group.add(mesh)
  group.userData.exitHook = photo
  group.userData.easterEgg = { ...signal, kind: 'target-salute' }
  group.userData.budget = { dc: 1, tri: geo.attributes.position.count / 3 }
  const colors = geo.getAttribute('color') as THREE.BufferAttribute
  let phase = 0
  let toast: string | null = null
  const setPhase = (next: number) => {
    phase = next
    const color = new THREE.Color(signalColors[next])
    for (let i = firstLamp; i < colors.count; i++) colors.setXYZ(i, color.r, color.g, color.b)
    colors.needsUpdate = true
  }
  const near = () => !ctx.blocked() && Math.hypot(ctx.player.x - signal.x, ctx.player.z - signal.z) <= 2
  const visibility = () => {
    group.visible = Math.hypot(ctx.player.x - flow.stationBox.x, ctx.player.z - flow.stationBox.z) <= (mobile ? 40 : 70)
  }
  visibility()
  return {
    group,
    hud: () => near() ? { prompt: '镭射靶灯', act: '试射' } : null,
    interact() {
      if (!near()) return false
      setPhase((phase + 1) % signalColors.length)
      toast = '靶岛亮起了同色回信。'
      return true
    },
    step: visibility,
    takeToast() {
      const message = toast
      toast = null
      return message
    },
    reset() {
      setPhase(0)
      toast = null
    },
    dispose() { geo.dispose() },
  }
}

const mod: ParkMod = { id: 'pacific.laser', flow, mount }
export default mod
