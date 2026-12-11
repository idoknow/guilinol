/**
 * 极限旋转（china.spin）场边陈设（静态 1 DC + 夜灯 1 DC + 招牌 1 DC）：
 * 重檐花伞廊（排队区遮阳、挂宫灯）、出口「极限留影」取相车（车上抓拍在这领）、不倒翁须弥座。
 * 12-10 撤掉入口铜锣亭和「尊享大秀」立牌（不卖座位）。
 *
 * 严禁出现肤色 hex 或八面体几何（通过全园 no-blocky.test.mjs 扫描）。
 */
import * as THREE from 'three'
import type {MldObstacle} from '../../../contract.ts'
import type {Kit} from '../../../kit.ts'
import {hipShape, paintRoof, type RoofPaint} from '../../kits/chinese.ts'
import {groundHeight} from '../../terrain.ts'
import {MOD_LABEL, type Spot} from './layout.ts'

export const SPIN_PAL = {
  lacquer: 0xb82824,
  lacquerDeep: 0x7c1c19,
  gold: 0xd9a53f,
  goldHi: 0xf4cc68,
  bronze: 0x8a642c,
  jadeRoof: 0x1b6d54,
  jadeDark: 0x134a39,
  underRoof: 0xc95a2b,
  navy: 0x1c2b55,
  cream: 0xf5ebd4,
  lanternWarm: 0xffe08a,
  lanternCore: 0xffd268,
  marble: 0xe6dfd1,
  stone: 0xb7afa0,
  stoneDark: 0x888176,
  wood: 0x5c3920,
  ink: 0x241f24,
  paperRed: 0xd6372a,
  paperGold: 0xefb44c,
} as const

const CART_ROOF: RoofPaint = {
  tile: SPIN_PAL.jadeRoof,
  under: SPIN_PAL.underRoof,
  ridge: SPIN_PAL.gold,
}

const CANOPY_H = 2.85
export const PLINTH_H = 0.62

/** 一盏精雕六角朱红鎏金暖光宫灯（灯笼芯写入 lit 夜间自发光槽！）。 */
function drawLantern(k: Kit, lit: Kit, x: number, y: number, z: number, mobile: boolean): void {
  const seg = mobile ? 5 : 6
  const l = k.at(x, y, z)
  const ll = lit.at(x, y, z)
  l.cyl(SPIN_PAL.gold, 0.014, 0.014, 0.14, 4, 0, -0.14, 0)
  l.cone(SPIN_PAL.lacquerDeep, 0.17, 0.08, seg, 0, -0.17, 0)
  ll.cyl(SPIN_PAL.lanternCore, 0.13, 0.12, 0.22, seg, 0, -0.39, 0)
  l.cyl(SPIN_PAL.gold, 0.145, 0.145, 0.028, seg, 0, -0.19, 0, 0, 0, 0, true)
  l.cyl(SPIN_PAL.gold, 0.135, 0.135, 0.028, seg, 0, -0.39, 0, 0, 0, 0, true)
  if (!mobile) l.cyl(SPIN_PAL.lacquer, 0.025, 0.01, 0.14, 4, 0, -0.52, 0)
}

/** 重檐描金油纸花伞 + 垂坠暖金夜灯宫灯（局部 +z = 朝迷宫走道）。 */
export function drawParasolCorridor(k: Kit, lit: Kit, s: Spot, mobile: boolean): void {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const pl = lit.at(s.x, y, s.z, s.ry)

  // 八角青石基墩 + 鎏金束腰箍
  p.cyl(SPIN_PAL.stone, 0.34, 0.28, 0.18, 6, 0, 0, 0)
  p.cyl(SPIN_PAL.marble, 0.27, 0.24, 0.12, 6, 0, 0.18, 0)
  p.cyl(SPIN_PAL.gold, 0.26, 0.26, 0.035, 6, 0, 0.28, 0, 0, 0, 0, true)

  // 朱漆竹节斜杆（挑出罩住走道）
  const tilt = Math.atan2(0.92, CANOPY_H)
  const stick = p.at(0, 0.26, 0, 0, tilt)
  stick.cyl(SPIN_PAL.lacquerDeep, 0.052, 0.044, CANOPY_H + 0.08, 5, 0, 0, 0)
  if (!mobile) {
    for (const h of [0.9, 1.85]) stick.cyl(SPIN_PAL.gold, 0.06, 0.06, 0.045, 5, 0, h, 0, 0, 0, 0, true)
  }

  // 重檐八瓣描金花伞冠（内衬暖光入夜微亮）
  const c = stick.at(0, CANOPY_H - 0.34, 0)
  const seg = mobile ? 6 : 8
  c.cone(SPIN_PAL.paperRed, 1.85, 0.58, seg, 0, 0, 0)
  if (!mobile) c.cone(SPIN_PAL.paperGold, 1.76, 0.52, seg, 0, -0.04, 0, Math.PI / seg)
  c.cyl(SPIN_PAL.gold, 1.86, 1.86, 0.065, seg, 0, -0.02, 0, 0, 0, 0, true)
  c.cone(SPIN_PAL.jadeRoof, 0.72, 0.3, seg, 0, 0.44, 0)
  c.ball(SPIN_PAL.goldHi, 0.095, 0, 0.78, 0, 5, 3)

  // 伞檐下垂挂夜亮暖金宫灯
  const tipZ = Math.sin(tilt) * (CANOPY_H - 0.34)
  const tipY = 0.26 + Math.cos(tilt) * (CANOPY_H - 0.34) - 0.04
  drawLantern(p, pl, 0, tipY, tipZ + 1.38, mobile)
  if (!mobile) drawLantern(p, pl, 0, tipY, tipZ - 1.24, false)
}

/** 出口「极限留影画舫车」（青石地垫台 + 琉璃绿重檐 + 夜亮灯箱橱窗 + 黄铜大画幅拍立得）。 */
export function drawPhotoStageCart(k: Kit, lit: Kit, s: Spot, mobile: boolean): MldObstacle {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const pl = lit.at(s.x, y, s.z, s.ry)
  const W = 1.88
  const D = 0.96

  // 青石地垫台（彻底垫平与路缘过渡，消除车轮陷进土埂穿模！）
  p.block(SPIN_PAL.stoneDark, W + 0.65, 0.08, D + 0.55, 0, 0, 0)
  p.block(SPIN_PAL.marble, W + 0.45, 0.05, D + 0.38, 0, 0.08, 0)

  const baseY = 0.13
  p.block(SPIN_PAL.wood, W, 0.72, D, 0, baseY + 0.24, 0)
  p.box(SPIN_PAL.lacquer, W - 0.16, 0.5, D + 0.03, 0, baseY + 0.6, 0)
  p.box(SPIN_PAL.gold, W + 0.04, 0.05, D + 0.06, 0, baseY + 0.3, 0)
  p.box(SPIN_PAL.gold, W + 0.04, 0.05, D + 0.06, 0, baseY + 0.88, 0)
  p.box(SPIN_PAL.navy, 0.96, 0.3, 0.04, 0, baseY + 0.6, D / 2 + 0.025)
  pl.box(SPIN_PAL.goldHi, 0.8, 0.05, 0.05, 0, baseY + 0.68, D / 2 + 0.032)
  pl.box(SPIN_PAL.cream, 0.62, 0.04, 0.05, 0, baseY + 0.56, D / 2 + 0.032)
  p.box(SPIN_PAL.lacquer, W + 0.16, 0.09, D + 0.18, 0, baseY + 1.03, 0)
  p.box(SPIN_PAL.gold, W + 0.18, 0.03, D + 0.2, 0, baseY + 1.08, 0)

  // 两侧精雕鎏金车轮（稳稳落在青石地垫上）
  for (const e of [-1, 1]) {
    const wx = e * (W / 2 + 0.07)
    p.cyl(SPIN_PAL.ink, 0.36, 0.36, 0.08, 8, wx, baseY + 0.36, 0, 0, 0, Math.PI / 2)
    p.cyl(SPIN_PAL.gold, 0.29, 0.29, 0.095, 8, wx, baseY + 0.36, 0, 0, 0, Math.PI / 2)
    p.cyl(SPIN_PAL.lacquer, 0.11, 0.11, 0.11, 6, wx, baseY + 0.36, 0, 0, 0, Math.PI / 2)
  }

  // 四根朱漆包金亭柱 + 额枋
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * (W / 2 - 0.07)
      const pz = sz * (D / 2 - 0.07)
      p.cyl(SPIN_PAL.lacquer, 0.055, 0.05, 1.46, 5, px, baseY + 1.08, pz)
      p.cyl(SPIN_PAL.gold, 0.068, 0.068, 0.08, 5, px, baseY + 2.42, pz, 0, 0, 0, true)
    }
  }
  p.box(SPIN_PAL.lacquerDeep, W - 0.08, 0.12, 0.1, 0, baseY + 2.5, D / 2 - 0.07)
  p.box(SPIN_PAL.lacquerDeep, W - 0.08, 0.12, 0.1, 0, baseY + 2.5, -D / 2 + 0.07)
  pl.box(SPIN_PAL.lanternWarm, W - 0.18, 0.04, 0.11, 0, baseY + 2.43, D / 2 - 0.07)

  // 琉璃绿翘角四坡屋顶（轻量化 cols=2 控总面数）
  paintRoof(
    p,
    {
      ...hipShape(W + 0.56, D + 0.5, W - 0.42),
      h: 0.56,
      curl: 0.22,
      flare: 0.15,
      thick: 0.09,
      rows: 1,
      cols: mobile ? 2 : 3,
    },
    CART_ROOF,
    0,
    baseY + 2.54,
    0,
  )
  p.box(SPIN_PAL.goldHi, W - 0.36, 0.09, 0.11, 0, baseY + 3.1, 0)
  for (const sx of [-1, 1]) {
    drawLantern(p, pl, sx * (W / 2 + 0.14), baseY + 2.54, D / 2 + 0.12, mobile)
  }

  // 夜亮珐琅「极限留影」橱窗（整组样片卡入夜自发光，夜景超级吸睛！）
  const bz = -D / 2 + 0.13
  p.box(SPIN_PAL.navy, 1.42, 0.86, 0.06, 0, baseY + 1.78, bz)
  pl.box(SPIN_PAL.goldHi, 1.48, 0.045, 0.08, 0, baseY + 2.21, bz)
  pl.box(SPIN_PAL.goldHi, 1.48, 0.045, 0.08, 0, baseY + 1.35, bz)
  const cards: readonly [number, number, number][] = [
    [SPIN_PAL.cream, SPIN_PAL.lacquer, SPIN_PAL.goldHi],
    [SPIN_PAL.lanternWarm, SPIN_PAL.navy, SPIN_PAL.lacquer],
    [SPIN_PAL.cream, SPIN_PAL.jadeRoof, SPIN_PAL.gold],
  ]
  const nCard = mobile ? 2 : 3
  for (const [i, [paper, accent, topBar]] of cards.slice(0, nCard).entries()) {
    const cx = nCard === 3 ? (i - 1) * 0.43 : (i - 0.5) * 0.56
    pl.plane(paper, 0.32, 0.6, cx, baseY + 1.78, bz + 0.036)
    pl.plane(accent, 0.26, 0.34, cx, baseY + 1.87, bz + 0.042)
    pl.plane(topBar, 0.2, 0.055, cx, baseY + 1.61, bz + 0.042)
  }

  // 复古黄铜大画幅拍立得机雕塑
  const cam = p.at(0.45, baseY + 1.1, 0.14, -0.35)
  cam.box(SPIN_PAL.wood, 0.34, 0.24, 0.26, 0, 0.14, 0)
  cam.box(SPIN_PAL.gold, 0.36, 0.045, 0.28, 0, 0.27, 0)
  cam.cyl(SPIN_PAL.bronze, 0.085, 0.075, 0.16, 6, 0, 0.14, 0.18, Math.PI / 2, 0, 0)
  cam.cyl(SPIN_PAL.lacquer, 0.03, 0.03, 0.04, 5, 0.11, 0.3, 0.04)

  return {kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.32, hd: D / 2 + 0.32, rot: s.ry, label: MOD_LABEL}
}

/** 汉白玉八角须弥莲座（带底部石板垫圈 + 夜间鎏金微光环，告别粗糙块面台阶）。 */
export function drawTumblerPlinth(k: Kit, lit: Kit, s: Spot, mobile: boolean): void {
  const y = groundHeight(s.x, s.z)
  const p = k.at(s.x, y, s.z, s.ry)
  const pl = lit.at(s.x, y, s.z, s.ry)
  const seg = mobile ? 8 : 10
  p.cyl(SPIN_PAL.stoneDark, 0.88, 0.84, 0.07, seg, 0, 0, 0)
  p.cyl(SPIN_PAL.marble, 0.64, 0.58, 0.18, seg, 0, 0.07, 0)
  p.cyl(SPIN_PAL.lacquerDeep, 0.48, 0.46, 0.15, seg, 0, 0.25, 0)
  pl.cyl(SPIN_PAL.goldHi, 0.51, 0.51, 0.04, seg, 0, 0.32, 0, 0, 0, 0, true)
  p.cyl(SPIN_PAL.marble, 0.55, 0.49, 0.2, seg, 0, 0.4, 0)
  pl.cyl(SPIN_PAL.lanternWarm, 0.52, 0.52, 0.045, seg, 0, PLINTH_H - 0.04, 0, 0, 0, 0, true)
}

/** 画舫车柜台招牌「极限留影 · 车上抓拍在此取」（1 DC，藏青底金描边宋体）。 */
export function createPropSignMesh(cart: Spot | null): THREE.Mesh | null {
  if (typeof document === 'undefined' || !cart) return null
  const cv = document.createElement('canvas')
  cv.width = 512
  cv.height = 128
  const c = cv.getContext('2d')
  if (!c) return null
  c.fillStyle = '#182448'
  c.fillRect(0, 0, 512, 128)
  c.strokeStyle = '#d9a846'
  c.lineWidth = 6
  c.strokeRect(10, 8, 492, 112)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = '#f8e096'
  c.font = '700 44px "Songti SC", "STSong", Georgia, serif'
  c.fillText('极 限 留 影', 256, 47)
  c.fillStyle = '#f5ebd4'
  c.font = '600 24px "PingFang SC", sans-serif'
  c.fillText('车上抓拍 · 收进票根册', 256, 92)

  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4

  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const v = new THREE.Vector3()
  const cy = groundHeight(cart.x, cart.z) + 0.13
  const mat4 = new THREE.Matrix4()
    .makeTranslation(cart.x, cy, cart.z)
    .multiply(new THREE.Matrix4().makeRotationY(cart.ry))
    .multiply(new THREE.Matrix4().makeTranslation(0, 0.6, 0.48 + 0.052))
  const w = 0.94
  const h = 0.28
  const pts: [number, number, number, number][] = [
    [-w / 2, -h / 2, 0, 0],
    [w / 2, -h / 2, 1, 0],
    [w / 2, h / 2, 1, 1],
    [-w / 2, h / 2, 0, 1],
  ]
  for (const [px, py, u, vv] of pts) {
    v.set(px, py, 0).applyMatrix4(mat4)
    positions.push(v.x, v.y, v.z)
    uvs.push(u, vv)
  }
  indices.push(0, 1, 2, 0, 2, 3)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  const mat = new THREE.MeshBasicMaterial({map: tex, side: THREE.DoubleSide})
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'china.spin-prop-signs'
  mesh.matrixAutoUpdate = false
  return mesh
}
