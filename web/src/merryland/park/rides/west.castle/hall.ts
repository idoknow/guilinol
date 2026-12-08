// 魔术城堡演出大厅的静止部分：厅壳（只朝厅里的墙）、观众席、舞台、台口幕框、台上布景、魔术师。
// 整厅一个网格，用带自发光的 toon 变体：自发光 = 顶点色 × stageGlow，亮色的台面 / 幕 / 牌自然亮、深色的观众席和墙几乎不发光，
// 不加实时光源、不做全屏后处理。只在本项目演出段显示（大厅在城堡里，场外看不见）。
import { CircleGeometry, Vector3 } from 'three'
import type { Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import type { Figure } from './magician.ts'
import { chair, columns, rows } from './seat.ts'
import { fan, hatTop, magician, stageBack, stageFront, stageTop, stageZ, stairs } from './stage.ts'

const plum = 0x603546
const wood = 0x583b32
const brass = 0xdba65b
const shell = 0x3a2b33
const ivory = 0xeee3cc
const red = 0xb8352f
const ink = 0x2a2326
const felt = 0x25202a
const velvet = [0x8a2a3a, 0x6c1f2d] as const

/** 帽口朝上的礼帽（y = 帽口高）。 */
export function hat(k: Kit, y: number) {
  k.cyl(felt, 0.25, 0.25, 0.04, 9, 0, y, 0)
  k.cyl(felt, 0.16, 0.19, 0.22, 9, 0, y - 0.22, 0)
  k.cyl(brass, 0.18, 0.18, 0.035, 9, 0, y - 0.06, 0)
}

/** 魔术师头上的小礼帽、手里的魔杖（局部系同 Figure）；面数计入 magician.ts propTris。 */
function dress(k: Kit, f: Figure) {
  const [x, y, z] = f.crown
  k.cyl(ink, 0.17, 0.17, 0.014, 8, x, y - 0.05, z)
  k.cyl(ink, 0.1, 0.108, 0.19, 8, x, y - 0.045, z)
  k.cyl(red, 0.104, 0.104, 0.035, 8, x, y - 0.03, z, 0, 0, 0, true)
  const grip = new Vector3(...f.grip), tip = new Vector3(...f.tip)
  k.beam(ink, grip.clone().lerp(tip, -0.25), tip.clone().lerp(grip, 0.16), 0.022)
  k.beam(ivory, tip.clone().lerp(grip, 0.16), tip, 0.026)
}

/** 台上自发光强度（顶点色 × 此值，叠在 toon 受光上）。 */
export const stageGlow = 0.5
export function stageMaterial(ctx: ModCtx) {
  const m = ctx.toon.make({ key: 'castle-stage-glow', night: true, soffit: true, clear: true })
  m.emissiveIntensity = stageGlow
  return m
}

/** 大厅静止件（大厅局部系 room）；mobile 少几道褶幕。只给厅里看的面尽量用单面板。figure = 烘好的魔术师（没有就空台）。 */
export function buildHall(room: Kit, tier: 'desktop' | 'mobile', figure: Figure | null = null) {
  const H = 4.64, W = 2.42, back = 4.42, mid = (stageFront + stageBack) / 2, len = back - stageBack
  // 观众席八排。
  for (let row = 0; row < rows; row++) {
    const { y, z } = chair(row, 0)
    const width = columns * 0.75
    room.block(wood, width + 0.5, y - 0.35, 0.87, 0, 0, z)
    room.box(plum, width, 0.22, 0.48, 0, y - 0.11, z)
    room.box(wood, width, 0.43, 0.09, 0, y + 0.16, z + 0.24)
  }
  // 厅壳：墙、地毯、顶棚都只朝厅里一面（环绕镜头退到墙外时透过墙看得见厅里）。
  room.plane(0x3d222a, W * 2, len, 0, 0.01, (back + stageBack) / 2, 0, -Math.PI / 2)
  room.plane(0x241d22, W * 2, len, 0, H, (back + stageBack) / 2, 0, Math.PI / 2)
  room.plane(shell, len, H, W, H / 2, (back + stageBack) / 2, -Math.PI / 2)
  // 入厅侧墙中央留 1.4 m 门洞，洞上门楣。
  room.plane(shell, -0.7 - stageBack, H, -W, H / 2, (stageBack - 0.7) / 2, Math.PI / 2)
  room.plane(shell, back - 0.7, H, -W, H / 2, (back + 0.7) / 2, Math.PI / 2)
  room.plane(shell, 1.4, H - 2.4, -W, (H + 2.4) / 2, 0, Math.PI / 2)
  room.plane(shell, W * 2, H, 0, H / 2, back, Math.PI)
  room.plane(0x2c1b22, W * 2, H, 0, H / 2, stageBack, 0)
  // 对侧墙同位置一扇假门；两扇门都包黄铜门框，左右对称。
  room.plane(0x241a20, 1.4, 2.4, W - 0.01, 1.2, 0, -Math.PI / 2)
  for (const s of [-1, 1]) {
    for (const z of [-0.73, 0.73]) room.box(brass, 0.06, 2.43, 0.06, s * (W - 0.02), 1.215, z)
    room.box(brass, 0.06, 0.06, 1.52, s * (W - 0.02), 2.43, 0)
    // 两侧各两盏暗壁灯（暖色板，不是实时光源）。
    for (const z of [-1.6, 2.4]) room.plane(0xe7bd72, 0.13, 0.2, s * (W - 0.01), 2.6, z, -s * Math.PI / 2)
  }
  // 舞台：台身 + 亮台面 + 帽前光池，台口黄铜压边、正中两级木阶、两侧三盏一组脚灯。
  room.block(wood, W * 2, stageTop, stageFront - stageBack, 0, 0, mid)
  room.plane(0x9c6c48, W * 2, stageFront - stageBack, 0, stageTop + 0.003, mid, 0, -Math.PI / 2)
  room.geo(0xf3d9a4, new CircleGeometry(0.95, 14), -0.15, stageTop + 0.006, mid, 0, -Math.PI / 2)
  room.box(brass, W * 2, 0.04, 0.05, 0, stageTop - 0.02, stageFront + 0.025)
  room.block(wood, stairs.w, stairs.step, stairs.depth, stairs.x, 0, stairs.front + stairs.depth / 2)
  room.block(wood, stairs.w, stairs.step * 2, stairs.depth / 2, stairs.x, 0, stairs.front + stairs.depth / 4)
  for (const x of [-1.6, -1.15, -0.7, 0.7, 1.15, 1.6]) room.plane(0xffe1a0, 0.16, 0.08, x, stageTop + 0.03, stageFront - 0.05, 0, -0.5)
  // 台口幕框：两根立柱 + 楣，黄铜压边；楣下一道幕帘，两侧大幕束起。
  for (const s of [-1, 1]) {
    room.block(plum, 0.47, H, 0.22, s * (W - 0.235), 0, stageFront - 0.11)
    room.box(brass, 0.04, H - 0.9 - stageTop, 0.24, s * (W - 0.49), stageTop + (H - 0.9 - stageTop) / 2, stageFront - 0.11)
    room.plane(velvet[0], 0.62, 1.7, s * 1.62, H - 0.9 - 0.85, stageFront - 0.3)
    room.plane(velvet[1], 0.3, 1.55, s * 1.78, stageTop + 0.775, stageFront - 0.29)
    room.box(brass, 0.36, 0.07, 0.06, s * 1.76, stageTop + 1.55, stageFront - 0.28)
  }
  room.box(plum, W * 2 - 0.94, 0.9, 0.22, 0, H - 0.45, stageFront - 0.11)
  room.box(brass, W * 2 - 0.94, 0.05, 0.24, 0, H - 0.9, stageFront - 0.11)
  room.plane(velvet[0], W * 2 - 0.94, 0.32, 0, H - 0.9 - 0.16, stageFront - 0.24)
  room.box(brass, W * 2 - 0.94, 0.04, 0.05, 0, H - 0.9 - 0.32, stageFront - 0.24)
  // 满台褶幕（深浅两色、前后错开）。
  const pleats = tier === 'mobile' ? 8 : 12
  for (let i = 0; i < pleats; i++) {
    const w = (W * 2) / pleats
    room.plane(velvet[i % 2], w, H - stageTop, -W + w * (i + 0.5), (H + stageTop) / 2, stageBack + (i % 2 ? 0.1 : 0.04))
  }
  // 台中黄铜高脚架托着帽口朝上的礼帽；帽后立杆顶上张开牌扇（牌在演出网格里）；帽左后方魔术师（桂林OL 角色，加载好才有）。
  const stand = hatTop - 0.22
  room.cyl(brass, 0.26, 0.14, 0.06, 6, 0, stageTop, stageZ)
  room.box(brass, 0.06, stand - stageTop - 0.09, 0.06, 0, (stand + stageTop + 0.03) / 2, stageZ)
  room.cyl(brass, 0.2, 0.2, 0.03, 8, 0, stand - 0.03, stageZ)
  hat(room.at(0, 0, stageZ), hatTop)
  room.block(brass, 0.05, fan.y - stageTop, 0.05, fan.x, stageTop, fan.z - 0.05)
  room.box(brass, 0.12, 0.12, 0.05, fan.x, fan.y, fan.z - 0.03, 0, 0, Math.PI / 4)
  if (figure) {
    const m = room.at(magician.x, stageTop, magician.z, magician.yaw)
    m.geo(0xffffff, figure.geometry, 0, 0, 0, 0, 0, 0, 1, false)
    dress(m, figure)
  }
}
