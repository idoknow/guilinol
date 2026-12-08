// @frame plan
/**
 * 欧洲区地标层（R4 B3：由 legacy.ts 改为 kits/european.ts 立面语法；占地 / 朝向 / 碰撞 / 招牌位全部沿用 R1b-6b）。
 * - 鹅黄圆塔（欧洲岛）：european.roundTower（鹅黄 ashlar 塔身 + 挑檐托 + 钟形青灰鳞瓦尖顶 ×1.35 + 尖针）+ 勒脚 / 腰线 +
 *   两排贴墙拱窗 + 朝路拱券门与壁灯；桌面档加四只尖帽老虎窗。
 * - 威尼斯商店：facadeBody（珊瑚粉楼身 + 奶油腰线 / 檐口）+ slateHip 直坡顶 + steppedGable 四级阶梯山墙（挂「威尼斯商店」）
 *   + crenelParapet 雉堞 + bartizan 挑出角楼 + archDoor 三连拱 + archWin 拱窗 + 两侧 roundTower 三段式蓝鳞尖塔（钟形下坡 +
 *   灯笼亭 + 细高尖顶）；桌面档加门两侧壁灯与两角楼之间的圆徽。
 * - 熊猫城堡：castle.ts（四塔 / 拱窗已改用 european.roundTower / archWindowFlat，几何逐件不变）。
 * - 马可波罗广场：铺装 + european.tieredFountain 双层承盘喷泉 + 木牌。
 * - D式漂移：kart-build.ts（未改）。
 * 色值：片区色板 MLD_LAND_PALETTE.europe 有的取色板，没有的（奶油线脚、蓝鳞瓦、檐底等）暂作本文件常量，已记入 TODO-palette-atlas.md。
 */
import * as THREE from 'three'
import { MLD_SITES, localToWorld } from '../../../contract.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../style/palette.ts'
import { groundHeight } from '../../terrain.ts'
import { faceRoad, frontToRoad, glow, place, shade, sign, signBoard, siteR, type ParkBuild } from '../../kits/legacy.ts'
import {
  archDoor, archWin, archWindowFlat, bartizan, crenelParapet, facadeBody, roundTower, slateHip, steppedGable, tieredFountain, towerFacet, wallLamp,
} from '../../kits/european.ts'
import { buildPandaCastle } from './castle.ts'
import { buildKartCircuit } from './kart-build.ts'
import { registerSeat } from '../../life/seats.ts'
import { veniceSeat } from '../../rides/europe.venice/seat.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const PAL = MLD_LAND_PALETTE.europe
const PI = Math.PI

/** 鹅黄 / 珊瑚粉（色板 primary[0] / [1]）、青灰尖顶（roof[0]）、白石（trim）。 */
const YELLOW = PAL.primary[0]
const CORAL = PAL.primary[1]
const SPIRE_GREY = PAL.roof[0]
const WHITE_STONE = PAL.trim
/** 色板外（TODO-palette-atlas.md）：奶油线脚、勒脚暖灰、蓝鳞瓦、檐底、拱门内填、灯笼亭鼓座、喷泉水色。 */
const TONE = MLD_LAND_TONES.europe
const CREAM = TONE.trimWarm
const PLINTH = TONE.plinth
const SCALE_BLUE = TONE.scaleBlue
const EAVE_UNDER = TONE.eaveUnder
const DOOR_FILL = TONE.doorFill
const LANTERN_DRUM = TONE.lanternDrum
const POOL = TONE.water.pool
const JET = TONE.water.jet
const LAMP = PAL.nightWarm

/**
 * 地标机位建议（不截图，留给测量会话取景）：at = 站位（世界 xz，眼高 1.6 m），look = 瞄点（世界 xz + 高）。
 * 数值由 europeShotHints() 按占地 / 朝向现算，和画法同一套局部系。
 */
export interface ShotHint {
  readonly landmark: string
  readonly at: readonly [number, number]
  readonly look: readonly [number, number, number]
  readonly note: string
}

export function europeShotHints(): ShotHint[] {
  const S = MLD_SITES
  const yt = S.yellowTower
  const ryT = faceRoad(yt.x, yt.z, yt.r + 4)
  const ph = S.pinkHouse
  const ryV = frontToRoad(ph.x, ph.z, ph.rot, ph.hd)
  const bc = S.blueCastle
  const ryC = frontToRoad(bc.x, bc.z, bc.rot, bc.hd)
  const mp = S.marcoPlaza
  const at = (x: number, z: number, ry: number, lx: number, lz: number): [number, number] => {
    const w = localToWorld(x, z, ry, lx, lz)
    return [Math.round(w.x * 10) / 10, Math.round(w.z * 10) / 10]
  }
  return [
    { landmark: 'yellowTower', at: at(yt.x, yt.z, ryT, -3, 16), look: [yt.x, yt.z, 13], note: '门前偏左 16 m 仰拍：拱门 + 两排拱窗 + 钟形尖顶整根入画' },
    { landmark: 'pinkHouse', at: at(ph.x, ph.z, ryV, 0, ph.hd + 11), look: [ph.x, ph.z, 7.5], note: '正对 11 m：三连拱 + 阶梯山墙招牌 + 两侧蓝鳞尖塔对称' },
    { landmark: 'blueCastle', at: at(bc.x, bc.z, ryC, 4, bc.hd + 12), look: [bc.x, bc.z, 10], note: '右前 3/4：前双塔 + 钟楼方尖顶 + 门洞，背景湖面' },
    { landmark: 'marcoPlaza', at: [mp.x - mp.r * 0.6, mp.z + mp.r * 0.55], look: [S.pinkHouse.x, S.pinkHouse.z, 6], note: '广场西南角越过喷泉看威尼斯商店 + 熊猫城堡联排' },
  ]
}

/** 鹅黄圆塔（欧洲岛，baidu_verified_europe_01）：facet 0 正对园路，门、窗都贴 16 / 12 边形平面。 */
function yellowTower(b: ParkBuild, near: boolean): void {
  const yt = MLD_SITES.yellowTower
  const seg = near ? 16 : 12
  // 塔整体转半格，让第 0 个平面正对园路（门 / 壁灯贴平面，不悬空）
  const p = place(b, 'europe', yt.x, yt.z, faceRoad(yt.x, yt.z, yt.r + 4) - PI / seg)
  const r = yt.r - 0.2
  const H = 13
  const top = roundTower(p.k, { r, h: H, seg, wall: YELLOW, trim: CREAM, roof: SPIRE_GREY, coneH: 9.45, bell: 0.5, needle: 1.6 }, 0, 0)
  // 勒脚（暖灰）+ 腰线（白石，二层窗台高）
  p.k.cyl(PLINTH, r + 0.12, r + 0.12, 0.6, seg, 0, 0, 0, 0, 0, 0, true)
  p.k.cyl(WHITE_STONE, r + 0.1, r + 0.1, 0.22, seg, 0, 7.3, 0, 0, 0, 0, true)
  // 两排拱窗：下排 4 扇、上排 4 扇错开半象限；门所在的 facet 0 下排让给门
  const row = (y: number, off: number, skip0: boolean): void => {
    for (let j = 0; j < 4; j++) {
      const i = Math.round((j * seg) / 4 + off * seg) % seg
      if (skip0 && i === 0) continue
      const f = towerFacet(r, seg, i)
      const x = Math.sin(f.a) * f.d
      const z = Math.cos(f.a) * f.d
      archWindowFlat(p.k.at(x, 0, z, f.a), p.neon.at(x, 0, z, f.a), 0.7, 1.5, y, CREAM)
    }
  }
  row(4.6, 0, true)
  row(9.6, 1 / 8, false)
  // 朝路拱券门 + 两侧壁灯（facet 0）
  {
    const f = towerFacet(r, seg, 0)
    const d = p.k.at(Math.sin(f.a) * f.d, 0, Math.cos(f.a) * f.d, f.a)
    archDoor(d, 1.5, 2.9, 0, 0, 0, WHITE_STONE, DOOR_FILL)
    if (near) {
      for (const e of [-1, 1]) {
        const lx = Math.sin(f.a) * f.d + Math.cos(f.a) * e * 1.1
        const lz = Math.cos(f.a) * f.d - Math.sin(f.a) * e * 1.1
        wallLamp(p, lx, 2.5, lz, f.a)
      }
    }
    glow(p, Math.sin(f.a) * (f.d + 0.6), 2.9, Math.cos(f.a) * (f.d + 0.6), LAMP, 1.3)
  }
  // 尖帽老虎窗（桌面档）：钟形裙上四面，窗光进 neon
  if (near) {
    for (let j = 0; j < 4; j++) {
      const f = towerFacet(r, seg, (j * seg) / 4 + seg / 8)
      const rr = r - 0.25
      const k = p.k.at(Math.sin(f.a) * rr, H + 0.75, Math.cos(f.a) * rr, f.a)
      k.block(YELLOW, 0.95, 1.05, 1.3, 0, 0, 0.1)
      k.cone(SPIRE_GREY, 0.78, 0.75, 4, 0, 1.05, 0.1, PI / 4)
      p.neon.at(Math.sin(f.a) * rr, H + 0.75, Math.cos(f.a) * rr, f.a).plane(WINDOW_GLASS, 0.42, 0.55, 0, 0.5, 0.76)
    }
  }
  // 尖针三角旗
  p.cloth.plane(CORAL, 0.8, 0.45, 0.42, top - 0.35, 0)
  shade(p, r * 2 + 1, r * 2 + 1)
}

/** 威尼斯商店（mld_europe_1_08）：珊瑚粉联排楼身 + 中央四级阶梯山墙 + 雉堞 + 挑出角楼 + 三连拱 + 两侧蓝鳞尖塔。 */
function veniceShop(b: ParkBuild, near: boolean): void {
  const ph = MLD_SITES.pinkHouse
  const ry = frontToRoad(ph.x, ph.z, ph.rot, ph.hd)
  const p = place(b, 'europe', ph.x, ph.z, ry)
  const k = p.k
  // V1 逛店座位（IDOK-644）：店内第一视角参观路线，见 rides/europe.venice/
  registerSeat(b, 'europe.venice', veniceSeat({ x: ph.x, z: ph.z, ry, hw: ph.hw, hd: ph.hd }, groundHeight))
  const W = ph.hw * 2
  const D = ph.hd * 2
  const fz = ph.hd + 0.03
  facadeBody(k, { w: W, d: D, h: 7.2, wall: CORAL, trim: CREAM, courses: [3.9], plinth: near ? PLINTH : undefined })
  slateHip(k, SPIRE_GREY, EAVE_UNDER, W + 0.2, D + 0.2, 2.2, 0, 7.4, -0.3)
  // 中央阶梯山墙（首级挂「威尼斯商店」）+ 山墙两扇小拱窗
  const gw = Math.min(W * 0.46, 4.2)
  steppedGable(k, { w: gw, steps: 4, stepH: 1.2, depth: 0.9, wall: CORAL, coping: CREAM }, 0, 7.2, ph.hd - 0.45)
  sign(p, 'venice', Math.min(2.6, gw - 0.5), 0, 7.85, fz + 0.04)
  for (const e of [-1, 1]) archWin(p, e * 0.42, 9.6, fz, 0.36, 0.8, CREAM)
  // 雉堞女儿墙（山墙段让开）+ 两只挑出角楼
  crenelParapet(k, CREAM, W, 7.4, ph.hd, gw / 2 + 0.3)
  for (const e of [-1, 1]) bartizan(k, CREAM, 0.55, 1.6, e * (gw / 2 + 0.25), 6.0, ph.hd + 0.2)
  // 三连拱（中大侧小）+ 二层拱窗
  archDoor(k, Math.min(3.0, W * 0.32), 4.6, 0, 0, fz, CREAM, DOOR_FILL)
  for (const e of [-1, 1]) archDoor(k, Math.min(1.8, W * 0.18), 3.2, e * W * 0.34, 0, fz, CREAM, DOOR_FILL)
  for (const e of [-1, 1]) for (const x of [0.16, 0.42]) archWin(p, e * W * x, 5.4, fz, 0.7, 1.2, CREAM)
  // 两侧蓝鳞瓦尖塔（C3 尖顶 ×1.35 已含在 coneH）
  // 三段式：钟形鳞瓦下坡 → 深色灯笼亭 → 细高尖顶 + 尖针（mld_europe_1_08 两侧尖塔）
  for (const e of [-1, 1]) {
    roundTower(k, { r: 1.05, h: 9.2, seg: 10, wall: CORAL, trim: CREAM, roof: SCALE_BLUE, coneH: 6.1, bell: 0.15, needle: 3.4, lantern: 0.7, drum: LANTERN_DRUM }, e * (W / 2 - 0.4), ph.hd - 1.0)
  }
  // 两角楼之间的奶油圆徽（桌面档）
  if (near) {
    k.geo(CREAM, new THREE.CircleGeometry(0.46, 10), 0, 6.55, fz + 0.02)
    k.geo(PLINTH, new THREE.TorusGeometry(0.46, 0.06, 3, 10), 0, 6.55, fz + 0.04)
  }
  // 门两侧壁灯（桌面档）
  if (near) for (const e of [-1, 1]) wallLamp(p, e * 1.85, 3.0, fz, 0)
  glow(p, 0, 3.6, fz + 0.6, LAMP, 1.4)
}

/** 马可波罗广场（baidu_verified_europe_01）：圆形铺装 + 两道深色环 + 双层承盘喷泉 + 木牌。 */
function marcoPlaza(b: ParkBuild, near: boolean): void {
  const mp = MLD_SITES.marcoPlaza
  const my = groundHeight(mp.x, mp.z) + 0.035
  b.pave.geo(0xc8b89a, new THREE.CircleGeometry(mp.r, 36).rotateX(-PI / 2), mp.x, my, mp.z)
  for (const r of [mp.r * 0.45, mp.r * 0.8]) b.pave.geo(0x9a8a72, new THREE.RingGeometry(r - 0.4, r, 36, 1).rotateX(-PI / 2), mp.x, my + 0.004, mp.z)
  const pm = place(b, 'europe', mp.x, mp.z, faceRoad(mp.x, mp.z, mp.r))
  tieredFountain(pm, { r: 3.2, stone: WHITE_STONE, water: POOL, jet: JET, near })
  glow(pm, 0, 1.2, 0, 0xfff0d0, 1.8)
  signBoard(pm, 'marco', 3.6, 0, mp.r - 1.4, 1.5)
  b.clear.push({ x: mp.x, z: mp.z, r: mp.r })
}

/** 欧洲区地标层（由 build.ts 调用）。 */
export function europeLandmarks(b: ParkBuild): void {
  const near = b.toon.tier === 'desktop'
  const S = MLD_SITES
  yellowTower(b, near)
  veniceShop(b, near)
  buildPandaCastle(b)
  marcoPlaza(b, near)
  buildKartCircuit(b)
  for (const s of [S.yellowTower, S.pinkHouse, S.blueCastle]) b.clear.push({ x: s.x, z: s.z, r: siteR(s) + 2 })
}
