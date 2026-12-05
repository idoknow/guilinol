/**
 * 威尼斯商店 `europe.venice`（欧洲岛，kind = stall）V1 项目插件。
 *
 * 商店不走乘坐框架（不围栏、无队）：按 F 进店 = 旧会话里的第一视角逛店，路线在 ./seat.ts（橱窗 → 货架 → 柜台 → 原门出）。
 * 本文件：
 * - 店内陈设网格（./dress.ts drawInterior）：只在玩家进店（门廊内）时显示；
 * - 门前面具展架 + 彩蛋「换面具」：走近 F，面罩依次换红 / 蓝 / 绿，第 4 次换成金面具并轻轻跳一下；
 * - 出口外照片取件点 V2 钩子（`group.userData.exitHook`，挂在门前广场边，不占路）。
 * 预算：展架网格常驻 1 DC（≈ 0.2k△）；店内网格进店才画（桌面再 +1 DC ≈ 1.1k△，移动进店时藏展架 → 仍 1 DC）。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { frontToRoad } from '../../kits/legacy.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { drawInterior, drawStandBase, drawStandHead, drawStandTrim } from './dress.ts'
import flow from './flow.ts'
import {
  chooseStand, type Frame, HIDE_M, MASK_COLORS, MASK_GOLD_AT, MASK_TOASTS, MOD_LABEL, nearShop, RIDE_ID, toWorld,
} from './layout.ts'
import { noteApproach, resetSeat } from './seat.ts'

const INTERACT_M = 2.0
const HOP_S = 1.0
const HOP_M = 0.22

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const ph = MLD_SITES.pinkHouse
  const frame: Frame = { x: ph.x, z: ph.z, ry: frontToRoad(ph.x, ph.z, ph.rot, ph.hd), hw: ph.hw, hd: ph.hd }
  const gy = groundHeight(ph.x, ph.z)

  // 店内网格
  const ib = new Bucket()
  drawInterior(new Kit(ib).at(ph.x, gy, ph.z, frame.ry), frame, mobile)
  const ig = ib.build()
  const interior = ig ? new THREE.Mesh(ig, ctx.toon.slot('cutout', ig)) : null

  // 门前展架
  const spot = chooseStand(frame, (x, z, r) => isWater(x, z) || insideObstacle(x, z, r, ctx.extra) !== null)
  const sb = new Bucket()
  const sk = new Kit(sb).at(spot.x, groundHeight(spot.x, spot.z), spot.z, frame.ry)
  drawStandBase(sk, mobile)
  const h0 = vcount(sb)
  drawStandHead(sk, mobile)
  const h1 = vcount(sb)
  drawStandTrim(sk, mobile)
  const h2 = vcount(sb)
  const sg = sb.build()
  const stand = sg ? new THREE.Mesh(sg, ctx.toon.slot('cutout', sg)) : null
  const own: MldObstacle[] = [{ kind: 'circle', x: spot.x, z: spot.z, r: 0.38, label: MOD_LABEL }]
  ctx.extra.push(...own)

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  for (const m of [interior, stand]) {
    if (!m) continue
    m.matrixAutoUpdate = false
    m.castShadow = false
    meshes.push(m)
    group.add(m)
  }
  if (interior) interior.name = `${RIDE_ID}-interior`
  if (stand) stand.name = `${RIDE_ID}-stand`

  // 取件点钩子（V2）：展架另一侧门前广场边，不压路
  const [hx, hz] = toWorld(frame, spot.lx < 0 ? 5.6 : -5.6, 5.2)
  group.userData.exitHook = { x: hx, z: hz, kind: 'photo' }
  group.userData.easterEgg = { x: spot.x, z: spot.z, kind: 'carnival-mask' }

  // 面具彩蛋：面罩球（h0..h1）改色、整套面具（h0..h2）跳一下
  const colorA = stand ? (stand.geometry.attributes.color as THREE.BufferAttribute) : null
  const posA = stand ? (stand.geometry.attributes.position as THREE.BufferAttribute) : null
  colorA?.setUsage(THREE.DynamicDrawUsage)
  posA?.setUsage(THREE.DynamicDrawUsage)
  const baseY = posA ? (posA.array as Float32Array).slice(h0 * 3, h2 * 3).filter((_, i) => i % 3 === 1) : null
  const paint = (hex: number) => {
    if (!colorA) return
    const c = new THREE.Color(hex)
    const a = colorA.array as Float32Array
    for (let i = h0; i < h1; i++) {
      a[i * 3] = c.r
      a[i * 3 + 1] = c.g
      a[i * 3 + 2] = c.b
    }
    colorA.clearUpdateRanges()
    colorA.addUpdateRange(h0 * 3, (h1 - h0) * 3)
    colorA.needsUpdate = true
  }
  const lift = (dy: number) => {
    if (!posA || !baseY) return
    const a = posA.array as Float32Array
    for (let i = 0; i < h2 - h0; i++) a[(h0 + i) * 3 + 1] = baseY[i] + dy
    posA.clearUpdateRanges()
    posA.addUpdateRange(h0 * 3, (h2 - h0) * 3)
    posA.needsUpdate = true
  }

  let presses = 0
  let hop = 0
  const toasts: string[] = []
  const near = () => Math.hypot(ctx.player.x - spot.x, ctx.player.z - spot.z) < INTERACT_M && !ctx.blocked()
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    hud: () => (near() ? { prompt: presses % MASK_COLORS.length === MASK_GOLD_AT - 1 ? 'F 换金面具' : 'F 换面具', act: '换' } : null),
    interact() {
      if (!near()) return false
      const i = presses % MASK_COLORS.length
      presses++
      paint(MASK_COLORS[i])
      toasts.push(MASK_TOASTS[i])
      if (i === MASK_GOLD_AT - 1) hop = HOP_S
      return true
    },
    step(dt, t) {
      const { x, z } = ctx.player
      noteApproach(x, z, t)
      const d = Math.hypot(x - ph.x, z - ph.z)
      group.visible = d < hideM
      const inside = nearShop(frame, x, z)
      if (interior) interior.visible = inside
      // 移动档：进店时藏展架，保持 1 DC
      if (stand) stand.visible = !(mobile && inside)
      if (hop > 0) {
        hop = Math.max(0, hop - dt)
        lift(Math.sin((1 - hop / HOP_S) * Math.PI) * HOP_M)
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      presses = 0
      hop = 0
      toasts.length = 0
      paint(MASK_COLORS[0])
      lift(0)
      resetSeat()
    },
    dispose() {
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
      resetSeat()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
