import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { frontToRoad } from '../../kits/legacy.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { SEGMENTS, RADIUS, rampPoint } from './seat.ts'

// 牌坊西南路肩，互动圈避开共享流程的 3.5 m 入队热区。
const knocker = { x: 8.8, z: -46.8 }
const standard = { x: 16, z: -43.55 }
const photo = { x: 14.45, z: -58.55, kind: 'photo', yaw: 0.8 }
const cream = 0xf0d6aa, brass = 0xc69848, timber = 0x885842

// 连续坡面与脚点用相同的弦段；扶手只设在外侧，厅心和顶层横桥保持通视。
function ramp(k: Kit, side: number, mobile: boolean) {
  const faces: number[] = []
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    for (const p of [a, b, c, a, c, d]) faces.push(p.x, p.y, p.z)
  }
  const lift = (p: THREE.Vector3, h: number) => new THREE.Vector3(p.x, p.y + h, p.z)
  for (let i = 0; i < SEGMENTS; i++) {
    const a = rampPoint(side, i, RADIUS - 0.38), b = rampPoint(side, i, RADIUS + 0.38)
    const c = rampPoint(side, i + 1, RADIUS + 0.38), d = rampPoint(side, i + 1, RADIUS - 0.38)
    quad(a, b, c, d)
    quad(b, lift(b, -0.075), lift(c, -0.075), c)
    if (!mobile) quad(d, lift(d, -0.075), lift(a, -0.075), a)
    // 面向行人的金色实木扶手，每四段一柱。
    if (i > 1) quad(lift(c, 0.53), lift(b, 0.53), lift(b, 0.62), lift(c, 0.62))
    if (i > 1 && i % (mobile ? 6 : 4) === 0) k.block(brass, 0.075, 0.62, 0.075, b.x, b.y, b.z)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(faces, 3))
  geo.computeVertexNormals()
  k.geo(timber, geo)
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket(), k = new Kit(bucket)
  const site = MLD_SITES.blueCastle
  const castle = k.at(site.x, groundHeight(site.x, site.z), site.z, frontToRoad(site.x, site.z, site.rot, site.hd))
  castle.m.scale(new THREE.Vector3(1, rideHeightK('marcoPlaza'), 1))
  for (const side of [-1, 1]) ramp(castle, side, mobile)
  const top = rampPoint(1, SEGMENTS)
  castle.box(cream, RADIUS * 2, 0.12, 0.8, 0, top.y - 0.06, top.z)
  for (const side of [-1, 1]) {
    castle.box(brass, (RADIUS - 0.50) * 2, 0.08, 0.06, 0, top.y + 0.58, top.z + side * 0.39)
    castle.block(brass, 0.07, 0.58, 0.07, 0, top.y, top.z + side * 0.39)
  }
  const rack = k.at(photo.x, groundHeight(photo.x, photo.z), photo.z, photo.yaw)
  rack.block(timber, 0.12, 1.12, 0.12)
  rack.box(brass, 0.64, 0.44, 0.08, 0, 1.16, 0)
  rack.box(cream, 0.32, 0.33, 0.03, 0, 1.16, 0.055, 0, 0, -0.12)

  // 队列长边的燕尾小旗，呼应塔尖。单柱贴在迷宫外侧。
  const flag = k.at(standard.x, groundHeight(standard.x, standard.z), standard.z)
  flag.cyl(brass, 0.06, 0.04, 2.05, 5, 0, 0, 0, 0, 0, 0, true)
  flag.box(brass, 0.68, 0.045, 0.05, 0.29, 1.91, 0)
  const outline = new THREE.Shape()
  outline.moveTo(0.05, 1.9)
  outline.lineTo(0.59, 1.9)
  outline.lineTo(0.59, 1.28)
  outline.lineTo(0.32, 1.42)
  outline.lineTo(0.05, 1.28)
  outline.closePath()
  flag.geo(0x994032, new THREE.ExtrudeGeometry(outline, { depth: 0.025, bevelEnabled: false }))
  flag.box(cream, 0.15, 0.15, 0.04, 0.32, 1.64, 0.012, 0, 0, Math.PI / 4)

  // 牌坊外侧的竹节叩门箱。敲门后熊猫从竹筒探头，再缩回筒内。
  const post = k.at(knocker.x, groundHeight(knocker.x, knocker.z), knocker.z, -1.3)
  post.cyl(0x64804e, 0.36, 0.35, 0.97, 8, 0, 0, 0, 0, 0, 0, true)
  for (const y of [0.14, 0.90]) post.cyl(brass, 0.38, 0.38, 0.055, 8, 0, y, 0, 0, 0, 0, true)
  post.geo(brass, new THREE.TorusGeometry(0.12, 0.03, 4, 8), 0, 0.66, 0.36)
  const first = bucket.parts.reduce((n, p) => n + (p.geo.index?.count ?? p.geo.attributes.position.count), 0)
  post.ball(0xfff8e7, 0.23, 0, 0.68, 0, 8, 4)
  for (const sign of [-1, 1]) {
    post.ball(0x292a30, 0.085, sign * 0.17, 0.85, 0, 5, 3)
    post.ball(0x292a30, 0.072, sign * 0.09, 0.70, 0.195, 5, 3, 1.1, 0.85, 0.4)
  }
  const geo = bucket.build()!
  const group = new THREE.Group()
  const mesh = new THREE.Mesh(geo, ctx.toon.slot('cutout', geo))
  // 螺旋坡道段短（< 1 m），过不了近圈挡镜筛：自报进 player 挡镜网格，环绕吊臂在坡面 / 扶手前收臂（不加绘制）
  mesh.userData.mldCamOcc = true
  group.add(mesh)
  group.userData.exitHook = photo
  group.userData.easterEgg = { ...knocker, kind: 'panda-knocker' }
  const props = [knocker, photo, standard].map(({ x, z }) => ({
    kind: 'circle' as const, x, z, r: 0.38, label: 'europe.panda-dress',
  }))
  ctx.extra.push(...props)
  const positions = geo.getAttribute('position') as THREE.BufferAttribute
  positions.setUsage(THREE.DynamicDrawUsage)
  const resting = new Float32Array(positions.count - first)
  for (let i = 0; i < resting.length; i++) resting[i] = positions.getY(first + i)
  const raise = (h: number) => {
    for (let i = 0; i < resting.length; i++) positions.setY(first + i, resting[i] + h)
    positions.clearUpdateRanges()
    positions.addUpdateRange(first * 3, resting.length * 3)
    positions.needsUpdate = true
  }
  const near = () => !ctx.blocked() && Math.hypot(ctx.player.x - knocker.x, ctx.player.z - knocker.z) <= 1.65
  const visibility = () => {
    const range = mobile ? 40 : 70
    group.visible = Math.min(Math.hypot(ctx.player.x - site.x, ctx.player.z - site.z),
      Math.hypot(ctx.player.x - knocker.x, ctx.player.z - knocker.z)) <= range
  }
  visibility()
  let elapsed = Infinity
  return {
    group,
    hud: () => near() ? { prompt: '竹节门环', act: '叩门' } : null,
    interact() {
      if (!near()) return false
      if (elapsed === Infinity) elapsed = 0
      return true
    },
    step(dt) {
      visibility()
      if (elapsed === Infinity) return
      elapsed += dt
      const f = Math.max(0, Math.min(1, elapsed / 0.45, (2.4 - elapsed) / 0.6))
      raise(0.51 * f * f * (3 - 2 * f))
      if (elapsed >= 2.4) elapsed = Infinity
    },
    reset() {
      elapsed = Infinity
      raise(0)
    },
    dispose() {
      for (const prop of props) {
        const i = ctx.extra.indexOf(prop)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      geo.dispose()
    },
  }
}

const mod: ParkMod = { id: 'europe.panda', flow, mount }
export default mod
