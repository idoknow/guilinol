/**
 * 每块产业自己的样子。地块按片区一个营造法式（同片区收齐一眼看得出）：城中骑楼、山边茶寮、湖上亭榭、
 * 江边吊脚楼、阳朔西街马头墙、王城红墙黄瓦，1–3 级越盖越高；老字号和车站码头各有专门的厂子。
 * 全部是折纸零件（popup.ts），买下时从书页上翻起来。
 */
import * as THREE from 'three'
import type {TileDef} from '../contract'
import {Pop, gableGeo, hipGeo} from './popup'

export interface EstateShape {
  geo: THREE.BufferGeometry
  /** 本地坐标：烟囱、蒸锅的口 */
  smoke: THREE.Vector3[]
  /** 最高的屋脊，地标牌匾立在上面 */
  top: number
}

type Family = 'city' | 'hill' | 'lake' | 'river' | 'town' | 'crown'
const FAMILY: Record<string, Family> = {
  city: 'city',
  north: 'hill',
  qixing: 'hill',
  lakes: 'lake',
  upriver: 'river',
  gallery: 'river',
  yangshuo: 'town',
  crown: 'crown',
}

const RED = '#e8432c'
const WOOD = '#8a5a36',
  WOOD_2 = '#7a4a2c',
  WOOD_D = '#5c3a22'

export function estateGeo(t: TileDef, level: number, seat: string): EstateShape {
  const P = new Pop()
  const smoke: THREE.Vector3[] = []
  let top = 0

  const page = (w: number) => {
    const d = w * 0.78
    P.box(w / 2, 0.05, d, '#efe6d2', -w / 4, 0, 0, {pivot: [0, 0, 0], axis: [0, 0, 1], angle: -Math.PI * 0.92})
    P.box(w / 2, 0.05, d, '#efe6d2', w / 4, 0, 0, {pivot: [0, 0, 0], axis: [0, 0, 1], angle: Math.PI * 0.92})
    // 金边比书页高出一点：顶面和书页齐平会抢深度
    P.box(w + 0.08, 0.04, 0.08, '#c9a04f', 0, 0.02, d / 2, {lift: 0})
    P.box(w + 0.08, 0.04, 0.08, '#c9a04f', 0, 0.02, -d / 2, {lift: 0})
  }
  const walls = (
    w: number,
    d: number,
    h: number,
    y: number,
    front: string,
    side: string,
    delay: number,
    glow = 1,
    ox = 0,
    oz = 0,
  ) => {
    P.wall(w, h, 0.08, front, ox, y, oz + d / 2 - 0.04, 'front', delay, glow)
    P.wall(w, h, 0.08, side, ox, y, oz - d / 2 + 0.04, 'back', delay + 0.04, glow)
    P.wall(0.08, h, d - 0.16, side, ox - w / 2 + 0.04, y, oz, 'left', delay + 0.08, glow)
    P.wall(0.08, h, d - 0.16, side, ox + w / 2 - 0.04, y, oz, 'right', delay + 0.12, glow)
    top = Math.max(top, y + h)
  }
  const roof = (g: THREE.BufferGeometry, h: number, y: number, col: string, delay: number, ox = 0, oz = 0) => {
    P.add(g, col, {lift: 2.6, axis: [1, 0, 0], angle: 0.5, pivot: [ox, y, oz], delay}, ox, y, oz)
    top = Math.max(top, y + h)
  }
  const gable = (w: number, d: number, h: number, y: number, col: string, delay: number, eave = 0.3, ox = 0) =>
    roof(gableGeo(w, d, h, eave), h, y, col, delay, ox)
  const hip = (w: number, d: number, h: number, y: number, col: string, delay: number, eave = 0.3, ox = 0, oz = 0) =>
    roof(hipGeo(w, d, h, eave), h, y, col, delay, ox, oz)
  /** 平顶 / 楼板：从天上落下 */
  const slab = (w: number, d: number, y: number, col: string, delay: number, t = 0.1, oz = 0, ox = 0) => {
    P.box(w, t, d, col, ox, y, oz, {lift: 1, delay})
    top = Math.max(top, y + t)
  }
  const post = (x: number, z: number, h: number, col: string, delay: number, y = 0, s = 0.14) =>
    P.wall(s, h, s, col, x, y, z, 'front', delay, 0)
  const base = (w: number, h: number, d: number, col: string, delay = 0.18, oz = 0) =>
    P.box(w, h, d, col, 0, 0, oz, {lift: 0.8, delay})
  /** 招牌：立在门脸上，晚上亮 */
  const sign = (w: number, h: number, x: number, y: number, z: number, col: string, delay: number) =>
    P.wall(w, h, 0.05, col, x, y, z, 'front', delay, 1.6)
  const banner = (x: number, y: number, z: number, delay: number, col = seat) =>
    P.box(0.36, 0.62, 0.04, col, x, y, z, {pivot: [x, y + 0.62, z], axis: [1, 0, 0], angle: 1.4, delay})
  const lantern = (x: number, y: number, z: number, delay: number, col = RED) =>
    P.add(new THREE.IcosahedronGeometry(0.15, 0).scale(1, 1.3, 1), col, {lift: 1.2, delay, glow: 2}, x, y, z)
  const drop = (g: THREE.BufferGeometry, col: string, x: number, y: number, z: number, delay: number, glow = 0) =>
    P.add(g, col, {lift: 1.4, delay, glow}, x, y, z)
  const cyl = (r0: number, r1: number, h: number, seg = 10) =>
    new THREE.CylinderGeometry(r0, r1, h, seg).translate(0, h / 2, 0)
  /** 马头墙：山墙顶上一级级跌落的白墙黑檐 */
  const horseWall = (x: number, y: number, d: number, steps: number, delay: number) => {
    for (let i = 0; i < steps; i++) {
      const dd = d * (1 - i * 0.3),
        yy = y + i * 0.3
      P.box(0.14, 0.3, dd, '#f0ece2', x, yy, 0, {lift: 1, delay: delay + i * 0.04})
      P.box(0.24, 0.06, dd + 0.1, '#33373a', x, yy + 0.3, 0, {lift: 1.2, delay: delay + 0.03 + i * 0.04})
      top = Math.max(top, yy + 0.36)
    }
  }

  if (t.kind === 'industry' || t.kind === 'station') factory(t.id)
  else {
    const f = FAMILY[t.group ?? ''] ?? 'river',
      lv = Math.min(3, Math.max(1, level))
    if (t.id === 'longji') terraces(lv)
    else family(f, lv, t.group === 'qixing', t.id)
    signature(t.id === 'longji' ? 'terrace' : f, lv, t.id)
  }

  function family(f: Family, lv: number, alt: boolean, id: string): void {
    if (f === 'city') {
      // 骑楼：前面一排廊柱，二楼压在柱上，楼顶招牌
      // 立面刷彩：正阳街暖黄、东西巷藕粉，同片区两块一眼分得开
      const warm = id !== 'dongxixiang'
      const WALL = warm ? '#f0c98a' : '#f2bba3',
        SIDE = warm ? '#e2b974' : '#e3a88f',
        COL = '#f4efe4',
        ROOF = '#8f8a80'
      page(lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2)
      if (lv === 1) {
        for (let k = -1; k <= 1; k++) post(k * 0.9, 0.85, 1, COL, 0.22 + (k + 1) * 0.03, 0, 0.18)
        walls(2, 1.3, 1, 0, WALL, SIDE, 0.3, 1, 0, -0.1)
        slab(2.2, 2, 1, ROOF, 0.5, 0.1, 0.1)
        sign(1.9, 0.42, 0, 1.1, 0.95, seat, 0.68)
        lantern(0.7, 0.72, 0.95, 0.84)
        lantern(-0.7, 0.72, 0.95, 0.86)
      } else if (lv === 2) {
        for (let k = -1; k <= 1; k++) post(k * 1, 0.92, 1.1, COL, 0.22 + (k + 1) * 0.03, 0, 0.2)
        P.wall(2.3, 1.1, 0.08, '#d8c9a8', 0, 0, 0.3, 'front', 0.3)
        walls(2.4, 2, 1.1, 1.1, WALL, SIDE, 0.42)
        slab(2.5, 2.1, 1.1, ROOF, 0.36, 0.1, 0.02)
        slab(2.5, 2.1, 2.2, '#8b8f8c', 0.64)
        P.wall(2.4, 0.55, 0.1, '#cbb994', 0, 2.2, 0.95, 'front', 0.74, 0)
        sign(1.1, 0.3, 0, 0.78, 1.03, seat, 0.88)
        banner(-1.05, 1.7, 1.02, 0.9)
        lantern(0.9, 0.95, 1.05, 0.94)
      } else {
        for (let k = -1; k <= 1; k++) post(k * 1.15, 1.05, 1, COL, 0.2 + (k + 1) * 0.03, 0, 0.2)
        walls(2.6, 2, 1, 0, WALL, SIDE, 0.28, 1, 0, -0.05)
        slab(2.8, 2.3, 1, ROOF, 0.4)
        walls(2.6, 2, 0.9, 1.1, WALL, SIDE, 0.48)
        P.wall(2.6, 0.3, 0.06, '#5a4636', 0, 1.1, 1.12, 'front', 0.56, 0)
        slab(2.8, 2.2, 2, ROOF, 0.62)
        walls(2.2, 1.7, 0.85, 2.1, WALL, SIDE, 0.7)
        slab(2.4, 1.9, 2.95, '#8b8f8c', 0.8)
        sign(1.6, 0.55, 0, 3.05, 0.5, seat, 0.88)
        lantern(-1, 0.8, 1.1, 0.9)
        lantern(1, 0.8, 1.1, 0.92)
      }
    } else if (f === 'hill') {
      // 山脚茶寮：石台基、木屋、檐口一道片区色
      const STONE = alt ? '#a99c80' : '#9a948a',
        TRIM = alt ? '#7d8f4a' : '#5c8a63',
        ROOF = alt ? '#7a5a36' : '#8a6a3e'
      page(lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2)
      if (lv === 1) {
        base(2, 0.45, 1.6, STONE)
        walls(1.6, 1.2, 0.85, 0.45, '#8a6a46', '#7a5c3c', 0.34)
        gable(1.6, 1.2, 0.6, 1.3, ROOF, 0.6, 0.28)
        P.wall(1.8, 0.12, 0.05, TRIM, 0, 1.22, 0.66, 'front', 0.7, 0)
        banner(0.72, 0.85, 0.66, 0.82)
        lantern(-0.62, 0.95, 0.68, 0.88)
      } else if (lv === 2) {
        base(2.8, 0.3, 2.2, STONE)
        for (const x of [-1.2, 1.2]) post(x, 0.95, 1, '#5c4030', 0.3, 0.3)
        walls(2, 1.5, 1, 0.3, '#e6dccb', '#d8ccb6', 0.38)
        P.wall(2.6, 0.14, 0.06, TRIM, 0, 1.18, 1, 'front', 0.6, 0)
        hip(2.6, 2.1, 0.75, 1.3, ROOF, 0.66, 0.25)
        banner(-0.75, 0.95, 0.8, 0.84)
        lantern(0.7, 0.9, 0.98, 0.9)
      } else {
        base(3, 0.3, 2.4, STONE)
        for (const x of [-1.25, 0, 1.25]) post(x, 1.05, 1, '#5c4030', 0.28 + x * 0.01, 0.3)
        walls(2.4, 1.9, 1, 0.3, '#e6dccb', '#d8ccb6', 0.36)
        hip(2.8, 2.3, 0.5, 1.3, ROOF, 0.56, 0.25)
        P.wall(2.8, 0.14, 0.06, TRIM, 0, 1.22, 1.1, 'front', 0.6, 0)
        walls(1.6, 1.3, 0.8, 1.62, '#e6dccb', '#d8ccb6', 0.66)
        hip(2, 1.7, 0.7, 2.42, ROOF, 0.8, 0.25)
        drop(new THREE.ConeGeometry(0.1, 0.35, 6).translate(0, 0.17, 0), '#c9a04f', 0, 3.1, 0, 0.9)
        top = Math.max(top, 3.45)
        lantern(-0.7, 1.95, 0.72, 0.92)
        lantern(0.7, 1.95, 0.72, 0.94)
      }
    } else if (f === 'lake') {
      // 湖上亭榭：红柱、白墙、攒尖顶
      const POST = '#a8392b',
        ROOF = '#2f6a70',
        WALL = '#efeae0',
        SIDE = '#e4ddd0',
        TRIM = '#3e8aa0'
      page(lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2)
      if (lv === 1) {
        base(2.2, 0.25, 2.2, '#d9d2c2')
        for (const [x, z] of [
          [-0.8, -0.8],
          [0.8, -0.8],
          [-0.8, 0.8],
          [0.8, 0.8],
        ])
          post(x, z, 1.1, POST, 0.24 + (x + z + 1.6) * 0.02, 0.25)
        for (const x of [-0.5, 0.5]) P.wall(0.6, 0.28, 0.05, POST, x, 0.25, 0.8, 'front', 0.44, 0)
        P.wall(1.6, 0.28, 0.05, POST, 0, 0.25, -0.8, 'back', 0.46, 0)
        hip(1.7, 1.7, 1, 1.35, ROOF, 0.6, 0.32)
        drop(new THREE.SphereGeometry(0.12, 8, 6), '#c9a04f', 0, 2.42, 0, 0.88)
        top = Math.max(top, 2.55)
        banner(0, 0.7, 0.82, 0.8)
        lantern(-0.8, 1.05, 0.86, 0.9)
      } else if (lv === 2) {
        base(2.9, 0.3, 2.4, '#d9d2c2')
        for (const x of [-1.25, -0.42, 0.42, 1.25]) post(x, 1.05, 1, POST, 0.26 + (x + 1.25) * 0.02, 0.3)
        walls(2.2, 1.6, 1, 0.3, WALL, SIDE, 0.38)
        P.wall(2.7, 0.24, 0.05, POST, 0, 0.3, 1.12, 'front', 0.52, 0)
        P.wall(2.7, 0.14, 0.06, TRIM, 0, 1.18, 1.08, 'front', 0.6, 0)
        hip(2.9, 2.3, 0.8, 1.3, ROOF, 0.66, 0.3)
        banner(-0.8, 0.75, 1.1, 0.84)
        lantern(0.85, 0.95, 1.12, 0.9)
        lantern(-0.85, 0.95, 1.12, 0.92)
      } else {
        base(3.1, 0.3, 2.5, '#d9d2c2')
        for (const x of [-1.3, -0.45, 0.45, 1.3]) post(x, 1.1, 1, POST, 0.26 + (x + 1.3) * 0.02, 0.3)
        walls(2.4, 1.9, 1, 0.3, WALL, SIDE, 0.36)
        hip(3, 2.5, 0.5, 1.3, ROOF, 0.56, 0.3)
        P.wall(3, 0.14, 0.06, TRIM, 0, 1.22, 1.2, 'front', 0.6, 0)
        walls(1.7, 1.4, 0.85, 1.62, WALL, SIDE, 0.68)
        for (const x of [-0.75, 0.75]) post(x, 0.8, 0.85, POST, 0.7, 1.62, 0.1)
        hip(2.1, 1.8, 0.85, 2.47, ROOF, 0.82, 0.32)
        drop(new THREE.SphereGeometry(0.13, 8, 6), '#c9a04f', 0, 3.4, 0, 0.92)
        top = Math.max(top, 3.55)
        lantern(-0.9, 2.15, 0.8, 0.9)
        lantern(0.9, 2.15, 0.8, 0.94)
      }
    } else if (f === 'river') {
      // 江边吊脚楼：木桩撑起，前面泊一条小船
      page(lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2)
      if (lv === 1) {
        for (const [sx, sz] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ])
          post(sx * 0.85, sz * 0.65, 0.7, '#4a2d1c', 0.22 + (sx + sz + 2) * 0.015, 0, 0.12)
        slab(2, 1.6, 0.7, '#6d4428', 0.3)
        walls(1.8, 1.4, 0.95, 0.8, WOOD, WOOD_2, 0.38)
        P.wall(2.1, 0.28, 0.06, '#6d4428', 0, 0.8, 0.95, 'front', 0.6, 0)
        gable(1.8, 1.4, 0.7, 1.75, '#3e3a36', 0.72)
        banner(0.75, 1.05, 0.76, 0.86)
        lantern(-0.7, 1.35, 0.82, 0.92)
      } else if (lv === 2) {
        for (const x of [-1.05, 0, 1.05])
          for (const z of [-0.75, 0.75]) post(x, z, 0.9, '#4a2d1c', 0.22 + (x + 1) * 0.02, 0)
        slab(2.6, 2, 0.9, '#6d4428', 0.32)
        walls(2.2, 1.6, 0.95, 1, WOOD, WOOD_2, 0.4)
        P.wall(2.6, 0.26, 0.06, '#6d4428', 0, 1, 1.02, 'front', 0.56, 0)
        gable(2.2, 1.6, 0.8, 1.95, '#3e3a36', 0.7)
        P.box(1.5, 0.2, 0.46, WOOD_D, 0.3, 0, 1.55, {lift: 0.9, delay: 0.8})
        P.box(0.7, 0.3, 0.42, '#c9b27e', 0.4, 0.2, 1.55, {lift: 1, delay: 0.86})
        banner(-0.9, 1.3, 0.82, 0.88)
        lantern(0.85, 1.55, 0.84, 0.92)
      } else {
        // 三层吊脚楼：一排吊脚架空底层，中层木楼带挑廊，顶层白墙
        for (const x of [-1.25, -0.42, 0.42, 1.25])
          for (const z of [-0.9, 0.9]) post(x, z, 1, '#4a2d1c', 0.22 + (x + 1.25) * 0.02, 0, 0.11)
        P.box(2.6, 0.05, 0.05, '#4a2d1c', 0, 0.45, 0.9, {lift: 0.6, delay: 0.32})
        P.box(2.6, 0.05, 0.05, '#4a2d1c', 0, 0.45, -0.9, {lift: 0.6, delay: 0.32})
        slab(3, 2.4, 1, WOOD_2, 0.4)
        walls(2.8, 2.2, 0.95, 1.05, WOOD, WOOD_2, 0.46)
        P.wall(3, 0.3, 0.06, WOOD_D, 0, 1.05, 1.22, 'front', 0.58, 0)
        walls(2.2, 1.8, 0.85, 2, '#ece6d8', '#e2dccd', 0.62)
        gable(2.2, 1.8, 0.8, 2.85, '#4a5254', 0.78, 0.42)
        sign(0.5, 0.9, 1.15, 1.1, 1.24, seat, 0.88)
        banner(-1.2, 1.5, 1.2, 0.9)
        lantern(-0.7, 0.8, 1.2, 0.93)
        lantern(0.7, 0.8, 1.2, 0.95)
      }
    } else if (f === 'town') {
      // 阳朔西街：白墙、马头墙、一串红灯笼
      const WALL = '#ece6d8',
        SIDE = '#e0d9ca',
        ROOF = '#3b3f42'
      page(lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2)
      if (lv === 1) {
        walls(1.9, 1.5, 1.1, 0, WALL, SIDE, 0.26)
        gable(1.9, 1.5, 0.55, 1.1, ROOF, 0.56, 0.22)
        horseWall(-0.98, 1.1, 1.6, 2, 0.66)
        horseWall(0.98, 1.1, 1.6, 2, 0.68)
        sign(0.9, 0.28, 0, 0.82, 0.78, seat, 0.76)
        lantern(-0.62, 0.62, 0.86, 0.84)
        lantern(0.62, 0.62, 0.86, 0.86)
      } else if (lv === 2) {
        walls(2.3, 1.8, 1, 0, WALL, SIDE, 0.26)
        P.box(2.5, 0.08, 0.5, WOOD_D, 0, 1, 1.12, {lift: 1, delay: 0.44})
        P.wall(2.5, 0.28, 0.05, WOOD_D, 0, 1.08, 1.35, 'front', 0.52, 0)
        walls(2.3, 1.8, 0.9, 1.05, WALL, SIDE, 0.48)
        gable(2.3, 1.8, 0.6, 1.95, ROOF, 0.66, 0.22)
        horseWall(-1.18, 1.95, 1.9, 3, 0.72)
        horseWall(1.18, 1.95, 1.9, 3, 0.74)
        sign(1, 0.3, 0, 0.66, 0.92, seat, 0.8)
        for (const x of [-0.9, -0.3, 0.3, 0.9]) lantern(x, 0.72, 1.32, 0.84 + (x + 0.9) * 0.02)
      } else {
        walls(2.6, 2, 1, 0, WALL, SIDE, 0.24)
        slab(2.8, 2.2, 1, WOOD_D, 0.4)
        walls(2.6, 2, 0.9, 1.1, WALL, SIDE, 0.46)
        P.box(2.8, 0.08, 0.45, WOOD_D, 0, 2, 1.2, {lift: 1, delay: 0.58})
        P.wall(2.8, 0.26, 0.05, WOOD_D, 0, 2.08, 1.4, 'front', 0.62, 0)
        walls(2.6, 2, 0.85, 2.05, WALL, SIDE, 0.64)
        gable(2.6, 2, 0.6, 2.9, ROOF, 0.78, 0.22)
        horseWall(-1.33, 2.9, 2.1, 3, 0.82)
        horseWall(1.33, 2.9, 2.1, 3, 0.84)
        sign(0.46, 1.2, 1.05, 1.15, 1.05, seat, 0.86)
        for (const x of [-1, -0.33, 0.33, 1]) lantern(x, 1.72, 1.36, 0.88 + (x + 1) * 0.02)
        lantern(-0.7, 0.7, 1.06, 0.9)
      }
    } else {
      // 王城：汉白玉台基、红墙、黄琉璃
      const RED_W = '#a8322c',
        RED_S = '#9a2e28',
        GOLD = '#d6a23a',
        PLINTH = '#e9e4d8',
        TRIM = '#3e7a6a'
      page(lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2)
      if (lv === 1) {
        base(2.4, 0.35, 1.6, PLINTH)
        walls(2, 1.2, 1.1, 0.35, RED_W, RED_S, 0.36)
        P.wall(0.6, 0.75, 0.04, '#3a2418', 0, 0.35, 0.63, 'front', 0.5, 0)
        P.wall(2.1, 0.12, 0.05, TRIM, 0, 1.33, 0.64, 'front', 0.58, 0)
        hip(2.3, 1.5, 0.6, 1.45, GOLD, 0.64, 0.25)
        lantern(-0.65, 0.95, 0.7, 0.84)
        lantern(0.65, 0.95, 0.7, 0.86)
      } else {
        base(3, 0.4, 2.4, PLINTH)
        P.box(1, 0.2, 0.45, PLINTH, 0, 0, 1.4, {lift: 0.6, delay: 0.22})
        for (const x of [-1.05, -0.35, 0.35, 1.05]) post(x, 1, 1.1, RED_W, 0.3 + (x + 1.05) * 0.02, 0.4, 0.16)
        walls(2.4, 1.7, 1.1, 0.4, RED_W, RED_S, 0.4)
        P.wall(2.6, 0.14, 0.06, TRIM, 0, 1.42, 1.06, 'front', 0.6, 0)
        if (lv === 2) {
          hip(2.9, 2.2, 0.8, 1.5, GOLD, 0.68, 0.3)
          sign(0.8, 0.32, 0, 1.05, 0.88, seat, 0.84)
        } else {
          hip(3.1, 2.4, 0.45, 1.5, GOLD, 0.6, 0.3)
          walls(1.9, 1.4, 0.6, 1.95, RED_W, RED_S, 0.7)
          P.wall(2, 0.12, 0.05, TRIM, 0, 2.45, 0.72, 'front', 0.76, 0)
          hip(2.5, 1.9, 0.8, 2.55, GOLD, 0.82, 0.3)
          sign(0.8, 0.32, 0, 2.1, 0.73, seat, 0.88)
        }
        lantern(-1.2, 1.05, 1.1, 0.9)
        lantern(1.2, 1.05, 1.1, 0.92)
      }
    }
  }

  /** 龙脊：一圈圈梯田往上收，顶上一座瑶家木楼；级数越高梯田越多层 */
  function terraces(lv: number): void {
    const pw = lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2
    page(pw)
    const n = 2 + lv
    let y = 0
    for (let i = 0; i < n; i++) {
      const rx = pw * 0.44 - (i * (pw * 0.3)) / n,
        h = 0.24,
        ripe = i % 2 ? '#a8b84c' : '#7da445'
      drop(cyl(rx, rx + 0.06, h, 14).scale(1, 1, 0.74), ripe, 0, y, -i * 0.08, 0.24 + i * 0.06)
      // 田埂：每层边上一道浅色土坎，从上往下看是一圈圈等高线
      drop(
        cyl(rx + 0.07, rx + 0.08, 0.05, 14).scale(1, 1, 0.74),
        '#d9c99a',
        0,
        y + h - 0.04,
        -i * 0.08,
        0.26 + i * 0.06,
      )
      y += h
    }
    const z0 = -(n - 1) * 0.08
    walls(0.9, 0.7, 0.6, y, WOOD, WOOD_2, 0.3 + n * 0.06, 1, 0, z0)
    roof(gableGeo(1.05, 0.85, 0.42, 0.18), 0.42, y + 0.6, '#3a3632', 0.4 + n * 0.06, 0, z0)
    banner(0.5, y + 0.7, z0 + 0.36, 0.5 + n * 0.06)
  }

  /** 每片一个招牌物件，镜头从高处一眼认得出是哪片的产业 */
  function signature(f: Family | 'terrace', lv: number, id: string): void {
    const pw = lv === 1 ? 3.4 : lv === 2 ? 3.8 : 4.2,
      hx = pw / 2 - 0.32,
      hz = (pw * 0.78) / 2 - 0.3
    const parasol = (x: number, z: number, y: number, col: string, delay: number) => {
      post(x, z, 0.6, '#efe9dc', delay, y, 0.05)
      drop(new THREE.ConeGeometry(0.42, 0.2, 8).translate(0, 0.1, 0), col, x, y + 0.54, z, delay + 0.05)
      top = Math.max(top, y + 0.74)
    }
    const bird = (x: number, y: number, z: number, delay: number) => {
      drop(new THREE.SphereGeometry(0.09, 8, 6).scale(1, 0.9, 1.5), '#25282a', x, y + 0.1, z, delay)
      drop(new THREE.SphereGeometry(0.055, 8, 6), '#25282a', x, y + 0.2, z + 0.11, delay + 0.02)
      drop(new THREE.ConeGeometry(0.025, 0.09, 5).rotateX(Math.PI / 2), '#e0a823', x, y + 0.2, z + 0.19, delay + 0.03)
    }
    switch (f) {
      case 'city': {
        // 楼顶露台：两把阳伞（一把主人色）；一级没露台就在门脸上撑条纹雨棚
        if (lv === 1) {
          P.add(new THREE.BoxGeometry(2.2, 0.04, 0.55).rotateX(0.38), seat, {lift: 1, delay: 0.74}, 0, 0.92, 1.18)
        } else {
          const y = lv === 2 ? 2.3 : 3.05
          parasol(-0.55, -0.35, y, seat, 0.9)
          parasol(0.6, -0.45, y, '#f4efe4', 0.94)
        }
        break
      }
      case 'hill': {
        // 门口一把大茶壶当招牌，一排茶丛，一面茶旗
        const x = hx - 0.15,
          z = hz - 0.1
        drop(cyl(0.2, 0.22, 0.12, 10), '#9a948a', x, 0, z, 0.78)
        drop(new THREE.SphereGeometry(0.28, 12, 8).scale(1, 0.82, 1), '#7a4a2c', x, 0.34, z, 0.82)
        drop(new THREE.CylinderGeometry(0.03, 0.06, 0.34, 6).rotateZ(-0.9), '#7a4a2c', x + 0.3, 0.42, z, 0.86)
        drop(
          new THREE.TorusGeometry(0.13, 0.035, 5, 10, Math.PI).rotateZ(Math.PI / 2),
          '#7a4a2c',
          x - 0.27,
          0.36,
          z,
          0.86,
        )
        drop(new THREE.SphereGeometry(0.08, 8, 6), '#c9a04f', x, 0.6, z, 0.9)
        for (let i = 0; i < 4; i++)
          drop(
            new THREE.SphereGeometry(0.16, 7, 5).scale(1, 0.7, 1),
            i % 2 ? '#4f7f3a' : '#5d8f42',
            -hx + 0.1,
            0,
            hz - 0.15 - i * 0.42,
            0.7 + i * 0.03,
          )
        post(-hx + 0.1, -hz + 0.1, 1.7, '#5c4030', 0.74, 0, 0.06)
        P.box(0.36, 0.7, 0.03, '#4f8a4a', -hx + 0.3, 0.9, -hz + 0.1, {
          pivot: [-hx + 0.12, 1.6, -hz + 0.1],
          axis: [0, 0, 1],
          angle: 1.4,
          delay: 0.84,
        })
        top = Math.max(top, 1.7)
        break
      }
      case 'lake': {
        // 门前一方荷塘：水面、荷叶、两朵荷花
        const x = -hx + 0.45,
          z = hz - 0.2
        drop(cyl(0.6, 0.62, 0.05, 16).scale(1, 1, 0.7), '#e7dfcc', x, 0, z, 0.7)
        drop(cyl(0.52, 0.52, 0.06, 16).scale(1, 1, 0.7), '#5aa3b0', x, 0.01, z, 0.74)
        for (const [dx, dz, r] of [
          [-0.2, 0.05, 0.13],
          [0.15, -0.1, 0.11],
          [0.22, 0.14, 0.09],
          [-0.05, -0.18, 0.08],
        ])
          drop(cyl(r, r, 0.02, 8), '#5f9440', x + dx, 0.07, z + dz, 0.8)
        drop(new THREE.ConeGeometry(0.06, 0.12, 6).translate(0, 0.06, 0), '#ef9fb6', x - 0.2, 0.09, z + 0.05, 0.86)
        drop(new THREE.ConeGeometry(0.05, 0.1, 6).translate(0, 0.05, 0), '#f2b3c4', x + 0.15, 0.09, z - 0.1, 0.88)
        break
      }
      case 'river': {
        // 竹排上站两只鸬鹚；二级的小船上也站一只
        if (lv === 2) {
          bird(0.05, 0.2, 1.55, 0.92)
          break
        }
        const z = hz
        for (let i = 0; i < 5; i++)
          drop(
            new THREE.CylinderGeometry(0.05, 0.05, 1.4, 6).rotateZ(Math.PI / 2),
            '#c9b27e',
            0,
            0.05,
            z - 0.2 + i * 0.1,
            0.8 + i * 0.015,
          )
        bird(-0.35, 0.08, z, 0.9)
        bird(0.25, 0.08, z - 0.05, 0.93)
        post(0.62, z, 0.9, '#b49a62', 0.88, 0, 0.04)
        break
      }
      case 'town': {
        // 西街咖啡座：两边各一把彩色太阳伞
        parasol(-hx + 0.05, hz - 0.05, 0, '#d8573f', 0.88)
        parasol(hx - 0.05, hz - 0.05, 0, '#3f8f86', 0.92)
        break
      }
      case 'crown': {
        if (id !== 'wangcheng') break
        // 王城：门口一对石狮，后面两杆主人色大旗
        for (const sx of [-1, 1]) {
          drop(cyl(0.16, 0.16, 0.18, 4), '#cfc9bc', sx * (hx - 0.05), 0, hz - 0.05, 0.8)
          drop(
            new THREE.SphereGeometry(0.14, 8, 6).scale(1, 1.2, 1),
            '#a9a49a',
            sx * (hx - 0.05),
            0.32,
            hz - 0.05,
            0.84,
          )
          drop(new THREE.SphereGeometry(0.09, 8, 6), '#a9a49a', sx * (hx - 0.05), 0.52, hz + 0.03, 0.86)
          post(sx * hx, -hz, 2.1, '#3a2418', 0.8, 0, 0.06)
          P.box(0.5, 0.36, 0.03, seat, sx * hx - sx * 0.26, 1.7, -hz, {
            pivot: [sx * hx, 1.88, -hz],
            axis: [0, 1, 0],
            angle: sx * 1.4,
            delay: 0.9,
          })
        }
        top = Math.max(top, 2.1)
        break
      }
      default:
        break
    }
  }

  function factory(id: string): void {
    page(4.2)
    if (id === 'mifen-mill') {
      // 米粉厂：锯齿顶厂棚、砖烟囱冒白汽、门口晾米粉、大锅冒热气
      walls(2.8, 1.8, 1.1, 0, '#dcd6c8', '#cfc8b8', 0.24, 1, 0, -0.2)
      for (let k = -1; k <= 1; k++)
        roof(
          gableGeo(1.8, 0.93, 0.45, 0.05).rotateY(Math.PI / 2),
          0.45,
          1.1,
          '#6f7779',
          0.5 + (k + 1) * 0.05,
          k * 0.93,
          -0.2,
        )
      P.wall(0.34, 3, 0.34, '#8a4a36', 1.05, 0, -0.75, 'back', 0.46, 0)
      P.box(0.4, 0.14, 0.4, '#e9e4d8', 1.05, 2.55, -0.75, {lift: 1, delay: 0.74})
      top = Math.max(top, 3)
      smoke.push(new THREE.Vector3(1.05, 3.1, -0.75))
      sign(1.4, 0.36, -0.3, 0.72, 0.74, seat, 0.62)
      for (const x of [-1.35, -0.25]) post(x, 1.25, 1, WOOD_D, 0.66, 0, 0.08)
      P.box(1.2, 0.06, 0.06, WOOD_D, -0.8, 1, 1.25, {lift: 0.6, delay: 0.72})
      for (let i = 0; i < 9; i++)
        P.box(0.04, 0.72, 0.04, '#f7f3ea', -1.25 + i * 0.112, 0.28, 1.25, {lift: 0.5, delay: 0.78 + i * 0.012})
      drop(cyl(0.36, 0.3, 0.42, 12), '#3a3a3a', 0.95, 0, 1.2, 0.8)
      drop(cyl(0.38, 0.38, 0.05, 12), '#8a8f92', 0.95, 0.42, 1.2, 0.84)
      smoke.push(new THREE.Vector3(0.95, 0.6, 1.2))
    } else if (id === 'sanhua') {
      // 三花酒坊：作坊、两排酒坛、蒸馏锅冒汽、高挑一面酒旗
      walls(2.2, 1.5, 1, 0, '#e6dccb', '#d9cdb7', 0.24, 1, -0.3, -0.35)
      gable(2.2, 1.5, 0.75, 1, '#3e3a36', 0.56, 0.3, -0.3)
      sign(1, 0.32, -0.3, 0.7, 0.42, seat, 0.62)
      const jar = () => new THREE.SphereGeometry(0.2, 10, 8).scale(1, 1.2, 1).translate(0, 0.24, 0)
      let i = 0
      for (const z of [0.85, 1.32])
        for (const x of [-1.25, -0.78, -0.31]) {
          drop(jar(), '#5a3a24', x + (z > 1 ? 0.2 : 0), 0, z, 0.62 + i * 0.03)
          drop(cyl(0.11, 0.11, 0.06, 8), '#b3261e', x + (z > 1 ? 0.2 : 0), 0.46, z, 0.66 + i * 0.03)
          i++
        }
      drop(cyl(0.32, 0.4, 0.75, 12), '#9a6a3a', 1.05, 0, 0.95, 0.7)
      drop(new THREE.ConeGeometry(0.34, 0.38, 12).translate(0, 0.19, 0), '#7a5030', 1.05, 0.75, 0.95, 0.76)
      smoke.push(new THREE.Vector3(1.05, 1.2, 0.95))
      P.wall(0.08, 2.6, 0.08, '#3a2618', 1.25, 0, -0.65, 'back', 0.5, 0)
      P.box(0.42, 1, 0.03, seat, 1.48, 1.45, -0.65, {
        pivot: [1.27, 2.45, -0.65],
        axis: [0, 0, 1],
        angle: 1.2,
        delay: 0.82,
      })
      top = Math.max(top, 2.6)
    } else if (id === 'guilin-station') {
      // 桂林站：站房、钟楼、站台雨棚、一节绿皮车
      walls(3, 1.2, 1, 0, '#e3ddd0', '#d6cfbf', 0.24, 1, 0, -0.5)
      slab(3.2, 1.4, 1, '#8b8f8c', 0.42, 0.1, -0.5)
      walls(1, 1, 0.85, 1.1, '#e3ddd0', '#d6cfbf', 0.5, 1, 0, -0.5)
      slab(1.2, 1.2, 1.95, '#8b8f8c', 0.66, 0.1, -0.5)
      drop(cyl(0.33, 0.33, 0.04, 18).rotateX(Math.PI / 2), '#2f3438', 0, 1.52, 0.0, 0.72)
      drop(cyl(0.26, 0.26, 0.05, 18).rotateX(Math.PI / 2), '#f4f1ea', 0, 1.52, 0.02, 0.76, 2)
      P.wall(2.7, 0.36, 0.04, '#5f7f95', 0, 0.12, 0.13, 'front', 0.6, 2)
      sign(1.6, 0.28, 0, 0.62, 0.13, seat, 0.7)
      for (const x of [-1.25, 0, 1.25]) post(x, 0.95, 1, '#5a6068', 0.5, 0, 0.1)
      slab(3, 0.9, 1, '#5a6068', 0.62, 0.06, 0.55)
      P.box(2.5, 0.5, 0.48, '#3f6b4a', 0, 0.04, 1.5, {lift: 1, delay: 0.78})
      P.box(2.4, 0.14, 0.5, '#e8e0c8', 0, 0.3, 1.5, {lift: 1.1, delay: 0.82, glow: 1.6})
      P.box(2.5, 0.08, 0.4, '#2f4f3a', 0, 0.54, 1.5, {lift: 1.2, delay: 0.86})
    } else if (id === 'mopan-pier') {
      // 磨盘山码头：栈桥、售票亭、泊着一条游船
      for (const z of [0.2, 0.9, 1.6]) for (const x of [-0.25, 0.25]) post(x, z, 0.35, '#4a2d1c', 0.22, 0, 0.1)
      P.box(0.8, 0.08, 2.2, '#8a6a46', 0, 0.35, 0.9, {lift: 0.8, delay: 0.32})
      walls(1.2, 1, 0.85, 0, '#e9e4d8', '#ddd6c6', 0.36, 1, -1.15, -0.55)
      hip(1.4, 1.2, 0.55, 0.85, '#3f4649', 0.6, 0.2, -1.15, -0.55)
      sign(0.9, 0.24, -1.15, 0.6, -0.03, seat, 0.7)
      P.box(0.7, 0.3, 2, '#eef0ee', 0.95, 0, 0.95, {lift: 1, delay: 0.7})
      P.box(0.72, 0.08, 2.02, seat, 0.95, 0.2, 0.95, {lift: 1.1, delay: 0.76})
      P.box(0.55, 0.4, 1, '#dfe3e6', 0.95, 0.3, 0.8, {lift: 1.2, delay: 0.8, glow: 1.4})
      P.box(0.62, 0.06, 1.1, '#5f7f95', 0.95, 0.7, 0.8, {lift: 1.3, delay: 0.86})
      top = Math.max(top, 1.6)
    } else {
      // 两江机场：航站楼玻璃幕、塔台、停机坪上一架小飞机
      walls(2.8, 1.2, 0.8, 0, '#dfe3e6', '#d2d7db', 0.24, 1, -0.2, -0.5)
      P.wall(2.6, 0.42, 0.04, '#5f7f95', -0.2, 0.2, 0.12, 'front', 0.4, 2)
      slab(3, 1.4, 0.8, '#9aa3aa', 0.5, 0.1, -0.5, -0.2)
      sign(1.2, 0.2, -0.2, 0.92, 0.16, seat, 0.62)
      drop(cyl(0.14, 0.18, 2, 10), '#e6e8ea', 1.45, 0, -0.55, 0.56)
      drop(cyl(0.32, 0.26, 0.36, 10), '#5f7f95', 1.45, 2, -0.55, 0.7, 2)
      drop(cyl(0.36, 0.36, 0.06, 10), '#9aa3aa', 1.45, 2.36, -0.55, 0.76)
      top = Math.max(top, 2.42)
      const px = -0.3,
        pz = 1.3
      drop(new THREE.CapsuleGeometry(0.13, 1.3, 4, 10).rotateZ(Math.PI / 2), '#f2f2f2', px, 0.32, pz, 0.78)
      drop(new THREE.BoxGeometry(0.36, 0.03, 1.6), '#f2f2f2', px + 0.05, 0.28, pz, 0.82)
      drop(new THREE.BoxGeometry(0.22, 0.03, 0.56), '#f2f2f2', px - 0.68, 0.36, pz, 0.85)
      drop(new THREE.BoxGeometry(0.26, 0.34, 0.03), seat, px - 0.7, 0.52, pz, 0.88)
    }
  }

  return {geo: P.build(), smoke, top}
}
