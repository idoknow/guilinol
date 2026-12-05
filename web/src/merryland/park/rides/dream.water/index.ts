import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { MLD_SITES } from '../../../contract.ts'
import { waterBucketTip, WATER_BUCKET } from '../../life/ride-phase.ts'
import { groundHeight } from '../../terrain.ts'
import type { ParkMod, ModCtx } from '../../mods/host.ts'
import flow from './flow.ts'

const site = MLD_SITES.waterWorld
const wet = { x: site.x, z: -40 }
const photo = { x: 271, z: -58, yaw: 0, kind: 'photo' }
const blue = 0x278bb9
const white = 0xfff7df
const pink = 0xe87398

function mount(ctx: ModCtx) {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const onGround = (x: number, z: number, yaw = 0) => k.at(x, groundHeight(x, z), z, yaw)

  // 遮阳帆用迷宫东侧外栏作支点，檐下留足人物净高。
  const awning = onGround(269.76, -46.12, -Math.PI / 45)
  for (const z of [-2.4, 2.4]) {
    awning.cyl(0x98683d, 0.1, 0.08, 2.95, 6, 0, 0, z)
    awning.box(0x98683d, 2.4, 0.09, 0.09, -1.05, 2.87, z)
  }
  for (let i = 0; i < 5; i++) awning.box(i % 2 ? white : blue, 2.45, 0.09, 1, -1.05, 2.98, i - 2, 0, 0, 0.07)

  const booth = onGround(photo.x, photo.z)
  booth.block(blue, 1.35, 0.95, 0.62)
  booth.box(white, 1.48, 0.12, 0.76, 0, 1, 0)
  for (const x of [-0.55, 0.55]) booth.block(0xa57647, 0.09, 1.95, 0.09, x, 0, -0.22)
  booth.box(pink, 1.58, 0.13, 0.9, 0, 1.99, 0)
  booth.box(white, 0.46, 0.4, 0.05, 0, 1.34, -0.2)
  booth.box(blue, 0.37, 0.26, 0.05, 0, 1.37, -0.16)

  const pad = onGround(wet.x, wet.z)
  pad.cyl(blue, 0.9, 0.9, 0.045, 12)
  pad.cyl(white, 0.73, 0.73, 0.05, 12)
  pad.ball(blue, 0.32, 0, 0.06, 0, 8, 3, 0.12, 0.9, 1.32)
  for (const x of [-1, 1]) pad.cyl(pink, 0.13, 0.08, 0.32, 6, x, 0, 0)

  // 动态水珠排在同一批次末尾。顶点保留水珠自身大小，只更新平移。
  const firstDrop = bucket.parts.reduce((sum, p) => sum + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
  const count = mobile ? 8 : 16
  for (let i = 0; i < count; i++) k.ball(i % 2 ? 0x72d8f5 : 0xcaeff8, 0.09, 0, 0, 0, 5, 3, 1.8)
  const geometry = bucket.build()!
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute
  geometry.setDrawRange(0, firstDrop)
  pos.setUsage(THREE.DynamicDrawUsage)
  const drops = (pos.array as Float32Array).slice(firstDrop * 3)
  const perDrop = drops.length / (3 * count)
  const group = new THREE.Group()
  const mesh = new THREE.Mesh(geometry, ctx.toon.slot('cutout', geometry))
  mesh.frustumCulled = false
  group.add(mesh)
  group.userData.exitHook = photo
  group.userData.easterEgg = { ...wet, kind: 'bucket-splash' }
  let armed = false
  let toast: string | null = null
  let spraying = false
  let time = 0
  const padY = groundHeight(wet.x, wet.z)
  const waterLevel = groundHeight(site.x, site.z) + 0.48
  const near = () => !ctx.blocked() && Math.hypot(ctx.player.x - wet.x, ctx.player.z - wet.z) <= 1.45
  return {
    group,
    hud: () => near() ? {
      prompt: armed ? `大水桶还有 ${Math.ceil((WATER_BUCKET.fill + WATER_BUCKET.cycle - time % WATER_BUCKET.cycle) % WATER_BUCKET.cycle)} 秒翻倒` : 'F 试试湿身踏板',
      act: '踩踏板',
    } : null,
    interact() {
      if (!near()) return false
      armed = true
      return true
    },
    step(_dt: number, t: number) {
      time = t
      group.visible = Math.hypot(ctx.player.x - site.x, ctx.player.z - site.z) < (mobile ? 40 : 70)
      if (!near()) armed = false
      if (!group.visible) return
      const pouring = waterBucketTip(t) > Math.PI / 3
      if (!pouring) spraying = false
      if (armed && pouring) {
        spraying = true
        toast = '哗——被大水桶浇了个透！'
        armed = false
      }

      const active = spraying ? count : pouring ? count / 2 : 0
      geometry.setDrawRange(0, firstDrop + active * perDrop)
      if (!active) return
      for (let i = 0; i < active; i++) {
        const u = (t * 1.35 + i / count) % 1
        const side = i % 2 ? 1 : -1
        const nozzle = i >= count / 2
        const x = nozzle ? wet.x + side * (1 - u) : site.x + side * 0.55
        const y = nozzle ? padY + 0.32 + 1.8 * Math.sin(Math.PI * u) : waterLevel + 15 * (1 - u * u)
        const z = nozzle ? wet.z : site.z + 2.5 + u * 1.8
        for (let j = i * perDrop; j < (i + 1) * perDrop; j++) {
          pos.setXYZ(firstDrop + j, x + drops[j * 3], y + drops[j * 3 + 1], z + drops[j * 3 + 2])
        }
      }
      pos.clearUpdateRanges()
      pos.addUpdateRange(firstDrop * 3, active * perDrop * 3)
      pos.needsUpdate = true
    },
    takeToast() { const message = toast; toast = null; return message },
    reset() { armed = false; spraying = false; toast = null },
    dispose() { geometry.dispose(); group.clear() },
  }
}
const mod: ParkMod = { id: 'dream.water', flow, mount }
export default mod
