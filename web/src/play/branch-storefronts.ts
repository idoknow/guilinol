import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {BRANDS} from '../../../lib/smoke.ts'
import {BRANCH_SITES, BRAND_OF, type BranchSite, DOOR_GAP, STOREFRONT_FRONT} from '../game/shop-branches'
import {getShop, type ShopKind, updateShopTrigger} from '../game/shops'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'

// 全城分店与棋牌室铺面（docs/shops.md「分店铺面」）：每家分店 / 棋牌室各有一间贴着临街楼面的单开间门店——
// 横招牌（品牌 + 分店名）、玻璃橱窗和玻璃门、条纹雨棚、侧挂竖招、亮着的店内（服装店：模特 + 衣架 + 叠衣台；
// 电驴行：两辆展车 + 头盔墙；烟酒铺：烟架酒架 + 玻璃柜台；棋牌室：双麻将桌 + 格栅牌匾 + 茶台）。
// 局部坐标：原点在楼面上、店中线、人行道高度；+Z 朝马路（= 站点法向 n），+X 沿街。店身 6.4 m 宽，
// 从楼面往外凸 1.45 m（店内整个在楼面外，不被原楼的墙挡住；往里埋 1.6 m，楼面稍有凹凸也不露缝），高 3.7 m；
// 雨棚伸到楼面外 2.4 m、离地 2.42 m 以上。
// 第一次进入 160 m 时用物理里的楼体射线找真实楼面（距离和朝向），找不到就按选址时记的 `facade`；然后贴地、加碰撞体。
// 每家 4 个网格：亮面（共享图集 + 顶点色，不受光照）、店招（每家一张小画布，首次可见时才画）、壳体、玻璃。无光源、不投影。

const SHOW = 160
const W = 6.4
const HALF = W / 2
/** 店身前表面离楼面的距离（m）。 */
export const FRONT = STOREFRONT_FRONT
/** 店身往楼里埋的深度（m）。 */
export const BACK = 1.6
const HEIGHT = 3.7
const AWNING_OUT = FRONT + 0.95
const BLADE_X = -HALF + 0.16,
  BLADE_Z = FRONT + 0.5
/** 量楼面的重试帧数上限（每 10 帧一次，约 20 s）。 */
const RETRIES = 1200
const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif'
const SANS = '"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif'
const KINDS: readonly ShopKind[] = ['clothing', 'ebike', 'smoke', 'cards']
const GLYPH: Record<ShopKind, string> = {clothing: '衣', ebike: '车', smoke: '烟', cards: '牌'}
const TAGLINE: Record<ShopKind, string> = {
  clothing: '潮 流 服 饰 · 整 套 穿 搭',
  ebike: '整 车 · 改 装 · 充 修 保 养',
  smoke: '香 烟 · 名 酒 · 零 售',
  cards: '麻 将 · 字 牌 · 斗 地 主',
}
const LOOK: Record<ShopKind, {bg: string; bg2: string; ink: string; frame: number; trim: number; stripe: string}> = {
  clothing: {bg: '#f3b52e', bg2: '#d9921a', ink: '#3a2a10', frame: 0x4a3a2a, trim: 0xe8dcc6, stripe: '#fbf3e0'},
  ebike: {bg: '#14a394', bg2: '#0c7a6f', ink: '#ffffff', frame: 0x1d3f3b, trim: 0xdfe7e6, stripe: '#f4fbfa'},
  smoke: {bg: '#a42a1f', bg2: '#6f1811', ink: '#f0cb76', frame: 0x3a1712, trim: 0xe6d8c4, stripe: '#f0cb76'},
  cards: {bg: '#1c5c46', bg2: '#113c2d', ink: '#f2cf78', frame: 0x2a1d14, trim: 0xe6dbc6, stripe: '#f2e6c8'},
}

// ---- 共享图集（1024 × 2048）：店内后墙 ×4、竖招 ×4、门牌 ×4、雨棚条纹 ×4，再留一块纯白给顶点色面。
const AW = 1024,
  AH = 2048
type Rect = {x: number; y: number; w: number; h: number}
const INTERIOR = KINDS.map((_, i) => ({x: 0, y: i * 368, w: 1024, h: 360}))
const BLADE = KINDS.map((_, i) => ({x: i * 210, y: 1480, w: 200, h: 260}))
const PLAQUE = KINDS.map((_, i) => ({x: i * 210, y: 1756, w: 200, h: 116}))
const STRIPE = KINDS.map((_, i) => ({x: i * 256, y: 1884, w: 248, h: 64}))
const WHITE: Rect = {x: 0, y: 1960, w: 1024, h: 88}
const WHITE_UV = [(WHITE.x + WHITE.w / 2) / AW, 1 - (WHITE.y + WHITE.h / 2) / AH] as const

function drawPack(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, i: number) {
  const b = BRANDS[i % BRANDS.length]
  if (!b) return
  g.fillStyle = b.pack
  g.fillRect(x, y, w, h)
  g.fillStyle = b.accent
  g.fillRect(x, y, w, h * 0.22)
  g.fillRect(x + w * 0.2, y + h * 0.5, w * 0.6, h * 0.12)
  g.strokeStyle = 'rgba(20,14,10,.5)'
  g.lineWidth = 1.5
  g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
}

/** 店内后墙离楼面的距离（m）。 */
const INTERIOR_BACK = 0.35

const CLOTH = [
  '#d94b3d',
  '#2f5f8f',
  '#f2efe6',
  '#3d3d3d',
  '#7aa65a',
  '#e3a33b',
  '#8a5fa8',
  '#c9b28c',
  '#4c8d8b',
  '#b8483e',
]

function paintInterior(g: CanvasRenderingContext2D, kind: ShopKind, r: Rect) {
  const {x, y, w, h} = r
  const look = LOOK[kind]
  g.save()
  g.beginPath()
  g.rect(x, y, w, h)
  g.clip()
  if (kind === 'clothing') {
    g.fillStyle = '#f4ead8'
    g.fillRect(x, y, w, h)
    // 左右两组木格子柜，格子里叠着彩色衣服；中间一面落地镜和品牌字。
    for (const [cx, cols] of [
      [x + 30, 4],
      [x + w - 30 - 4 * 74, 4],
    ] as const) {
      g.fillStyle = '#8a6440'
      g.fillRect(cx - 8, y + 30, cols * 74 + 16, h - 50)
      for (let r0 = 0; r0 < 4; r0++)
        for (let c = 0; c < cols; c++) {
          const px = cx + c * 74,
            py = y + 40 + r0 * ((h - 70) / 4)
          g.fillStyle = '#efe2c8'
          g.fillRect(px + 4, py + 4, 66, (h - 70) / 4 - 8)
          for (let k = 0; k < 3; k++) {
            g.fillStyle = CLOTH[(r0 * 5 + c * 3 + k) % CLOTH.length]
            g.fillRect(px + 10, py + (h - 70) / 4 - 22 - k * 16, 54, 13)
          }
        }
    }
    g.fillStyle = '#c9d6dc'
    g.fillRect(x + w / 2 - 70, y + 40, 140, h - 60)
    g.fillStyle = 'rgba(255,255,255,.55)'
    g.fillRect(x + w / 2 - 50, y + 60, 26, h - 100)
    g.strokeStyle = '#8a6440'
    g.lineWidth = 10
    g.strokeRect(x + w / 2 - 70, y + 40, 140, h - 60)
  } else if (kind === 'ebike') {
    g.fillStyle = '#eef3f2'
    g.fillRect(x, y, w, h)
    g.fillStyle = look.bg
    g.fillRect(x, y + h - 70, w, 70)
    // 头盔墙、轮胎架、两张续航海报。
    for (let c = 0; c < 6; c++)
      for (let r0 = 0; r0 < 2; r0++) {
        const cx = x + 70 + c * 62,
          cy = y + 80 + r0 * 90
        g.fillStyle = '#6b7476'
        g.fillRect(cx - 24, cy + 26, 48, 6)
        g.fillStyle = ['#e04a3a', '#f2f2f2', '#2a2a2a', '#14a394', '#f3b52e', '#3b6fb6'][(c + r0 * 2) % 6]
        g.beginPath()
        g.arc(cx, cy + 10, 24, Math.PI, 0)
        g.fill()
        g.fillStyle = 'rgba(30,40,50,.75)'
        g.fillRect(cx - 18, cy + 8, 36, 10)
      }
    for (let c = 0; c < 4; c++) {
      g.strokeStyle = '#2b2b2b'
      g.lineWidth = 16
      g.beginPath()
      g.arc(x + w - 300 + c * 70, y + 150, 46, 0, Math.PI * 2)
      g.stroke()
    }
    for (const [px, title, sub] of [
      [x + 470, '续航 120 km', '石墨烯电池'],
      [x + 640, '以旧换新', '到店领补贴'],
    ] as const) {
      g.fillStyle = '#ffffff'
      g.fillRect(px, y + 50, 150, 200)
      g.fillStyle = look.bg
      g.fillRect(px, y + 50, 150, 60)
      g.fillStyle = '#ffffff'
      g.font = `700 28px ${SANS}`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(title, px + 75, y + 80, 140)
      g.fillStyle = '#21403c'
      g.font = `500 22px ${SANS}`
      g.fillText(sub, px + 75, y + 150, 140)
      g.fillStyle = look.bg
      g.beginPath()
      g.arc(px + 75, y + 205, 22, 0, Math.PI * 2)
      g.fill()
    }
  } else if (kind === 'smoke') {
    g.fillStyle = '#efe0c2'
    g.fillRect(x, y, w, h)
    // 左半烟架（四层），右半酒架（三层瓶子），中间是挂着的「烟酒」小灯牌。
    const rows = 4,
      rowH = (h - 40) / rows
    for (let r0 = 0; r0 < rows; r0++) {
      const top = y + 20 + r0 * rowH
      for (let c = 0, px = x + 20; px + 30 < x + w / 2 - 40; c++, px += 36)
        drawPack(g, px, top + 14, 28, rowH - 30, c + r0 * 5)
      g.fillStyle = '#5a3a26'
      g.fillRect(x + 10, top + rowH - 12, w / 2 - 40, 12)
    }
    for (let r0 = 0; r0 < 3; r0++) {
      const top = y + 30 + r0 * ((h - 50) / 3),
        rh = (h - 50) / 3
      for (let c = 0, px = x + w / 2 + 50; px + 26 < x + w - 20; c++, px += 34) {
        g.fillStyle = ['#2f5a2a', '#7a2a1a', '#d8c7a0', '#3a2a1a', '#a87a2a'][(c + r0) % 5]
        g.fillRect(px + 6, top + rh * 0.3, 18, rh * 0.6)
        g.fillRect(px + 11, top + rh * 0.1, 8, rh * 0.22)
        g.fillStyle = '#f4efe2'
        g.fillRect(px + 8, top + rh * 0.55, 14, rh * 0.16)
      }
      g.fillStyle = '#5a3a26'
      g.fillRect(x + w / 2 + 30, top + rh - 12, w / 2 - 40, 12)
    }
    g.fillStyle = look.bg
    g.fillRect(x + w / 2 - 34, y + 30, 68, 150)
    g.fillStyle = look.ink
    g.font = `800 52px ${SERIF}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('烟', x + w / 2, y + 72)
    g.fillText('酒', x + w / 2, y + 138)
  } else {
    // 棋牌室后墙：暖木护墙板、左右中式窗格与茶罐架、当中墨绿烫金匾额「以牌会友」。
    g.fillStyle = '#ecdcb9'
    g.fillRect(x, y, w, h)
    g.fillStyle = '#6c492d'
    g.fillRect(x, y + h - 86, w, 86)
    g.fillStyle = '#8b613d'
    g.fillRect(x, y + h - 92, w, 8)
    for (const sx of [x + 36, x + w - 276]) {
      g.fillStyle = '#583922'
      g.fillRect(sx, y + 34, 240, h - 146)
      g.fillStyle = '#f3e7cb'
      g.fillRect(sx + 10, y + 44, 220, h - 166)
      g.strokeStyle = '#6c492d'
      g.lineWidth = 6
      for (let c = 1; c < 4; c++) {
        g.beginPath()
        g.moveTo(sx + 10 + (c * 220) / 4, y + 44)
        g.lineTo(sx + 10 + (c * 220) / 4, y + h - 122)
        g.stroke()
      }
      for (let r0 = 1; r0 < 3; r0++) {
        g.beginPath()
        g.moveTo(sx + 10, y + 44 + (r0 * (h - 166)) / 3)
        g.lineTo(sx + 230, y + 44 + (r0 * (h - 166)) / 3)
        g.stroke()
      }
    }
    // 中央墨绿牌匾 + 两侧红灯笼。
    const px = x + w / 2 - 168,
      py = y + 54,
      pw = 336,
      ph = 112
    g.fillStyle = look.bg
    g.fillRect(px, py, pw, ph)
    g.strokeStyle = look.ink
    g.lineWidth = 6
    g.strokeRect(px + 8, py + 8, pw - 16, ph - 16)
    g.fillStyle = look.ink
    g.font = `800 54px ${SERIF}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('以 牌 会 友', x + w / 2, py + ph / 2 + 2)
    // 匾下茶具架：茶壶和茶罐。
    g.fillStyle = '#583922'
    g.fillRect(x + w / 2 - 150, y + 230, 300, 12)
    for (let k = 0; k < 5; k++) {
      g.fillStyle = k % 2 ? '#1c5c46' : '#a83c2b'
      g.fillRect(x + w / 2 - 120 + k * 54, y + 190, 30, 40)
      g.fillStyle = '#f2cf78'
      g.fillRect(x + w / 2 - 116 + k * 54, y + 202, 22, 10)
    }
    for (const lx of [x + w / 2 - 208, x + w / 2 + 208]) {
      g.fillStyle = '#b93426'
      g.beginPath()
      g.ellipse(lx, y + 96, 22, 28, 0, 0, Math.PI * 2)
      g.fill()
      g.fillStyle = '#f2cf78'
      g.fillRect(lx - 10, y + 66, 20, 6)
      g.fillRect(lx - 10, y + 122, 20, 6)
    }
  }
  // 吊顶灯带，显得店里亮着。
  g.fillStyle = 'rgba(255,250,235,.9)'
  g.fillRect(x, y, w, 14)
  g.restore()
}

function paintAtlas(g: CanvasRenderingContext2D) {
  g.fillStyle = '#fff'
  g.fillRect(0, 0, AW, AH)
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const [i, kind] of KINDS.entries()) {
    const look = LOOK[kind]
    paintInterior(g, kind, INTERIOR[i])
    // 竖招：品牌色底、细框、一个大字。
    let {x, y, w, h} = BLADE[i]
    g.fillStyle = look.bg
    g.fillRect(x, y, w, h)
    g.strokeStyle = look.ink
    g.lineWidth = 7
    g.strokeRect(x + 10, y + 10, w - 20, h - 20)
    g.fillStyle = look.ink
    g.font = `800 150px ${SERIF}`
    g.fillText(GLYPH[kind], x + w / 2, y + h / 2 + 6)
    // 雨棚条纹。
    ;({x, y, w, h} = STRIPE[i])
    for (let k = 0; k < 8; k++) {
      g.fillStyle = k % 2 ? look.stripe : look.bg
      g.fillRect(x + (k * w) / 8, y, w / 8, h)
    }
    // 门牌：营业时间。
    ;({x, y, w, h} = PLAQUE[i])
    g.fillStyle = '#23272a'
    g.fillRect(x, y, w, h)
    g.fillStyle = '#f4efe2'
    g.font = `700 30px ${SANS}`
    g.fillText('营业中', x + w / 2, y + 38)
    g.font = `500 24px ${SANS}`
    g.fillText(kind === 'cards' ? '全天开放' : '9:00 – 22:00', x + w / 2, y + 84)
  }
}

/** 每家店招一张画布：左圆印、品牌名、分店名、经营范围。 */
function paintFascia(site: BranchSite) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (g) {
    const look = LOOK[site.kind],
      {brand} = BRAND_OF[site.kind]
    const grad = g.createLinearGradient(0, 0, 0, 128)
    grad.addColorStop(0, look.bg)
    grad.addColorStop(1, look.bg2)
    g.fillStyle = grad
    g.fillRect(0, 0, 1024, 128)
    g.strokeStyle = look.ink
    g.globalAlpha = 0.6
    g.lineWidth = 4
    g.strokeRect(8, 8, 1008, 112)
    g.globalAlpha = 1
    g.textBaseline = 'middle'
    g.textAlign = 'center'
    g.fillStyle = look.ink
    g.beginPath()
    g.arc(78, 64, 46, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = look.bg2
    g.font = `800 60px ${SERIF}`
    g.fillText(GLYPH[site.kind], 78, 68)
    g.fillStyle = look.ink
    g.textAlign = 'left'
    g.font = `800 76px ${SERIF}`
    g.fillText(brand, 150, 60, 470)
    g.textAlign = 'right'
    g.font = `700 44px ${SERIF}`
    g.fillText(`${site.street}店`, 990, 50, 340)
    g.font = `500 20px ${SANS}`
    g.globalAlpha = 0.85
    g.fillText(TAGLINE[site.kind], 990, 98, 340)
    g.globalAlpha = 1
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  return map
}

// ---- 几何：所有部件统一成非索引的 position/normal/uv/color，才能并进同一个网格。

function finish(geo: THREE.BufferGeometry, hex: number, rect?: Rect) {
  const g = geo.index ? geo.toNonIndexed() : geo
  const n = g.attributes.position.count
  const uv = g.attributes.uv
  if (rect) {
    const u0 = rect.x / AW,
      u1 = (rect.x + rect.w) / AW,
      v1 = 1 - rect.y / AH,
      v0 = 1 - (rect.y + rect.h) / AH
    for (let i = 0; i < n; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  } else for (let i = 0; i < n; i++) uv.setXY(i, WHITE_UV[0], WHITE_UV[1])
  const c = new THREE.Color(hex),
    colors = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3)
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return g
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) =>
  finish(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex)
const cyl = (r0: number, r1: number, h: number, x: number, y: number, z: number, hex: number, seg = 10) =>
  finish(new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y, z), hex)

function ebikeProp(x: number, z: number, flip: boolean, body: number) {
  // 侧面朝街的展车：两轮、踏板车身、座垫、车把、前灯；长 1.6 m，沿 X 摆。
  const s = flip ? -1 : 1
  const parts = [
    finish(new THREE.TorusGeometry(0.24, 0.055, 6, 14).translate(x - 0.56 * s, 0.4, z), 0x1f1f1f),
    finish(new THREE.TorusGeometry(0.24, 0.055, 6, 14).translate(x + 0.56 * s, 0.4, z), 0x1f1f1f),
    box(0.9, 0.18, 0.32, x, 0.42, z, body),
    box(0.62, 0.36, 0.34, x - 0.22 * s, 0.66, z, body),
    box(0.5, 0.1, 0.3, x - 0.22 * s, 0.9, z, 0x2a2a2a),
    box(0.16, 0.66, 0.2, x + 0.5 * s, 0.78, z, body),
    box(0.06, 0.06, 0.62, x + 0.56 * s, 1.14, z, 0x2a2a2a),
    box(0.08, 0.1, 0.16, x + 0.62 * s, 0.98, z, 0xf6f1d8),
  ]
  // 轮毂盖横着（朝 ±Z）。
  for (const wx of [-0.56, 0.56])
    parts.push(
      finish(
        new THREE.CylinderGeometry(0.08, 0.08, 0.16, 8).rotateX(Math.PI / 2).translate(x + wx * s, 0.4, z),
        0x9aa3a6,
      ),
    )
  // 轮子落在店内地台（0.16 m）上。
  return parts.map(p => p.translate(0, 0.07, 0))
}

function mannequin(x: number, z: number, top: number, bottom: number) {
  return [
    cyl(0.16, 0.18, 0.04, x, 0.18, z, 0x3a3a3a),
    cyl(0.02, 0.02, 0.5, x, 0.43, z, 0x8a8a8a, 6),
    cyl(0.12, 0.15, 0.55, x, 0.92, z, bottom),
    cyl(0.2, 0.14, 0.52, x, 1.44, z, top),
    box(0.5, 0.12, 0.2, x, 1.66, z, top),
    cyl(0.05, 0.05, 0.1, x, 1.76, z, 0xe9d6bf, 8),
    finish(new THREE.SphereGeometry(0.11, 10, 8).translate(x, 1.9, z), 0xe9d6bf),
  ]
}

/** 不受光照的部分：店内后墙 / 侧墙 / 吊顶 / 地面、灯带、竖招、雨棚、门牌。 */
function litGeometry(kind: ShopKind, i: number) {
  // 店内后墙离楼面 0.35 m：物理楼面和画出来的墙面会差几厘米，贴太近会被原楼的墙挡住。
  const back = INTERIOR_BACK
  const parts: THREE.BufferGeometry[] = [
    finish(new THREE.PlaneGeometry(HALF * 2 - 0.6, 2.42).translate(0, 1.41, back), 0xffffff, INTERIOR[i]),
    box(0.04, 2.6, FRONT - back, -HALF + 0.32, 1.42, (FRONT + back) / 2, 0xf1ebe0),
    box(0.04, 2.6, FRONT - back, HALF - 0.32, 1.42, (FRONT + back) / 2, 0xf1ebe0),
    box(W - 0.6, 0.04, FRONT - back, 0, 2.66, (FRONT + back) / 2, 0xf6f3ec),
    box(W - 0.8, 0.03, 0.12, 0, 2.63, 0.2, 0xfffbe8),
    box(
      W - 0.6,
      0.04,
      FRONT - back,
      0,
      0.16,
      (FRONT + back) / 2,
      kind === 'smoke' || kind === 'cards' ? 0xb79a78 : 0xd9d3c8,
    ),
    // 门牌挂在门右侧窗框上。
    finish(new THREE.PlaneGeometry(0.4, 0.24).translate(1.05, 1.5, FRONT + 0.012), 0xffffff, PLAQUE[i]),
  ]
  // 雨棚：斜面上下两面都贴条纹，前沿一条垂边。
  const slope = Math.atan2(0.36, AWNING_OUT - FRONT)
  const len = Math.hypot(0.36, AWNING_OUT - FRONT)
  const awningTop = new THREE.PlaneGeometry(W - 0.5, len)
    .rotateX(-Math.PI / 2 + slope)
    .translate(0, 2.6 + 0.005, (FRONT + AWNING_OUT) / 2)
  const awningBottom = new THREE.PlaneGeometry(W - 0.5, len)
    .rotateX(Math.PI / 2 + slope)
    .translate(0, 2.6 - 0.005, (FRONT + AWNING_OUT) / 2)
  parts.push(
    finish(awningTop, 0xffffff, STRIPE[i]),
    finish(awningBottom, 0xd8d8d8, STRIPE[i]),
    finish(new THREE.PlaneGeometry(W - 0.5, 0.2).translate(0, 2.32, AWNING_OUT), 0xffffff, STRIPE[i]),
    finish(
      new THREE.PlaneGeometry(W - 0.5, 0.2).rotateY(Math.PI).translate(0, 2.32, AWNING_OUT - 0.004),
      0xd8d8d8,
      STRIPE[i],
    ),
  )
  // 竖招从左墙垛正面挑出来（伸向马路），两面朝沿街方向，底边 2.5 m。
  parts.push(
    finish(
      new THREE.PlaneGeometry(0.66, 0.9).rotateY(-Math.PI / 2).translate(BLADE_X - 0.032, 2.95, BLADE_Z),
      0xffffff,
      BLADE[i],
    ),
    finish(
      new THREE.PlaneGeometry(0.66, 0.9).rotateY(Math.PI / 2).translate(BLADE_X + 0.032, 2.95, BLADE_Z),
      0xffffff,
      BLADE[i],
    ),
  )
  return mergeGeometries(parts) ?? new THREE.BufferGeometry()
}

/** 受光照的部分：店身、窗框、门、台阶、店内道具。 */
function shellGeometry(kind: ShopKind) {
  const look = LOOK[kind]
  const depth = FRONT + BACK,
    mid = (FRONT - BACK) / 2
  const metal = 0x30353a
  const parts: THREE.BufferGeometry[] = [
    // 基座（往下埋 0.5 m，坡地也不悬空）、两侧墙垛、招牌箱、压顶。
    box(W + 0.1, 0.66, depth + 0.06, 0, -0.17, mid, 0x8d8780),
    box(0.32, HEIGHT, depth, -HALF + 0.16, HEIGHT / 2, mid, look.trim),
    box(0.32, HEIGHT, depth, HALF - 0.16, HEIGHT / 2, mid, look.trim),
    box(W, HEIGHT - 2.7, depth, 0, (HEIGHT + 2.7) / 2, mid, look.frame),
    box(W + 0.14, 0.1, depth + 0.14, 0, HEIGHT + 0.05, mid, 0x2f3437),
    // 墙垛脚的深色踢脚。
    box(0.34, 0.4, 0.04, -HALF + 0.16, 0.2, FRONT + 0.02, 0x4a4540),
    box(0.34, 0.4, 0.04, HALF - 0.16, 0.2, FRONT + 0.02, 0x4a4540),
    // 窗下墙（门洞两边），窗框、门框、门把手。
    box(HALF - 0.32 - 0.75, 0.42, 0.12, -(0.75 + (HALF - 0.32 - 0.75) / 2), 0.37, FRONT - 0.06, look.frame),
    box(HALF - 0.32 - 0.75, 0.42, 0.12, 0.75 + (HALF - 0.32 - 0.75) / 2, 0.37, FRONT - 0.06, look.frame),
    box(W - 0.64, 0.08, 0.1, 0, 2.66, FRONT - 0.05, metal),
    box(W - 0.64, 0.05, 0.1, 0, 0.6, FRONT - 0.05, metal),
    box(0.08, 2.5, 0.1, -0.75, 1.41, FRONT - 0.05, metal),
    box(0.08, 2.5, 0.1, 0.75, 1.41, FRONT - 0.05, metal),
    box(1.5, 0.06, 0.1, 0, 2.2, FRONT - 0.05, metal),
    box(0.06, 2.0, 0.08, -1.9, 1.63, FRONT - 0.05, metal),
    box(0.06, 2.0, 0.08, 1.9, 1.63, FRONT - 0.05, metal),
    box(0.04, 0.5, 0.05, -0.12, 1.1, FRONT + 0.02, 0xc9c9c9),
    box(0.04, 0.5, 0.05, 0.12, 1.1, FRONT + 0.02, 0xc9c9c9),
    // 门口一级台阶。
    box(1.7, 0.16, 0.36, 0, 0.0, FRONT + 0.16, 0x9b958d),
    // 雨棚撑杆和竖招挑杆。
    box(0.04, 0.04, AWNING_OUT - FRONT, -HALF + 0.3, 2.42, (FRONT + AWNING_OUT) / 2, metal),
    box(0.04, 0.04, AWNING_OUT - FRONT, HALF - 0.3, 2.42, (FRONT + AWNING_OUT) / 2, metal),
    box(0.05, 0.96, 0.74, BLADE_X, 2.95, BLADE_Z, look.frame),
    box(0.05, 0.05, 0.86, BLADE_X, 3.45, BLADE_Z - 0.06, metal),
  ]
  if (kind === 'clothing') {
    parts.push(...mannequin(-2.15, 1.0, 0xd94b3d, 0x2f3f5f), ...mannequin(2.15, 1.0, 0xf2efe6, 0x8a6a4a))
    // 叠衣台（门后）和左右衣架。
    parts.push(box(1.2, 0.7, 0.5, 0, 0.52, 0.66, 0x8a6440))
    for (let k = 0; k < 5; k++)
      parts.push(
        box(
          0.34,
          0.06,
          0.26,
          -0.4 + (k % 3) * 0.4,
          0.9 + Math.floor(k / 3) * 0.07,
          0.66,
          parseInt(CLOTH[k].slice(1), 16),
        ),
      )
    for (const sx of [-1, 1]) {
      const cx = sx * 1.25
      parts.push(
        cyl(0.015, 0.015, 1.5, cx - 0.42, 0.9, 0.6, metal, 6),
        cyl(0.015, 0.015, 1.5, cx + 0.42, 0.9, 0.6, metal, 6),
      )
      parts.push(box(0.9, 0.025, 0.025, cx, 1.64, 0.6, metal))
      for (let k = 0; k < 5; k++)
        parts.push(
          box(
            0.05,
            0.62,
            0.4,
            cx - 0.32 + k * 0.16,
            1.28,
            0.6,
            parseInt(CLOTH[(k * 3 + (sx > 0 ? 4 : 0)) % CLOTH.length].slice(1), 16),
          ),
        )
    }
  } else if (kind === 'ebike') {
    parts.push(...ebikeProp(-2.0, 0.88, false, 0x14a394), ...ebikeProp(2.0, 0.88, true, 0x3b6fb6))
    // 门后一张接待台。
    parts.push(box(1.1, 0.85, 0.45, 0, 0.6, 0.63, 0xf2f2ee), box(1.14, 0.05, 0.5, 0, 1.05, 0.63, 0x1d3f3b))
  } else if (kind === 'smoke') {
    // 两节玻璃烟柜（柜体木作，玻璃另算），门后收银台。
    for (const sx of [-1, 1]) {
      const cx = sx * 1.85
      parts.push(box(1.7, 0.62, 0.5, cx, 0.47, 0.72, 0x4a2e20), box(1.74, 0.04, 0.54, cx, 1.18, 0.72, 0xb08a4a))
      parts.push(
        box(0.03, 0.4, 0.03, cx - 0.84, 0.98, 0.97, 0xb08a4a),
        box(0.03, 0.4, 0.03, cx + 0.84, 0.98, 0.97, 0xb08a4a),
      )
    }
    parts.push(box(0.9, 0.9, 0.45, 0, 0.6, 0.62, 0x4a2e20), box(0.3, 0.2, 0.25, 0.2, 1.15, 0.62, 0x23272a))
  } else {
    // 左右两张自动麻将桌（红木框 + 翡翠绒面 + 底座 + 四方凳），门后茶台。
    for (const sx of [-1, 1]) {
      const cx = sx * 1.85
      parts.push(
        box(0.36, 0.58, 0.36, cx, 0.47, 0.82, 0x3b2618),
        box(0.94, 0.09, 0.74, cx, 0.8, 0.82, 0x5c3720),
        box(0.8, 0.02, 0.6, cx, 0.855, 0.82, 0x1e6b4f),
        // 桌上两墩牌示意。
        box(0.32, 0.03, 0.05, cx, 0.88, 0.66, 0xf2ebd9),
        box(0.32, 0.03, 0.05, cx, 0.88, 0.98, 0xf2ebd9),
        // 左右两张木凳。
        box(0.28, 0.42, 0.28, cx - 0.66, 0.39, 0.82, 0x6b4328),
        box(0.28, 0.42, 0.28, cx + 0.66, 0.39, 0.82, 0x6b4328),
      )
    }
    // 门后接待茶台与茶壶。
    parts.push(
      box(1.0, 0.86, 0.44, 0, 0.6, 0.62, 0x4f301e),
      box(1.04, 0.05, 0.48, 0, 1.05, 0.62, 0x1c5c46),
      cyl(0.08, 0.09, 0.14, -0.18, 1.14, 0.62, 0x9b3a2b, 8),
    )
  }
  return mergeGeometries(parts) ?? new THREE.BufferGeometry()
}

function glassGeometry(kind: ShopKind) {
  const parts: THREE.BufferGeometry[] = [
    new THREE.PlaneGeometry(HALF - 0.32 - 0.75, 2.06).translate(-(0.75 + (HALF - 0.32 - 0.75) / 2), 1.63, FRONT - 0.07),
    new THREE.PlaneGeometry(HALF - 0.32 - 0.75, 2.06).translate(0.75 + (HALF - 0.32 - 0.75) / 2, 1.63, FRONT - 0.07),
    new THREE.PlaneGeometry(1.42, 2.0).translate(0, 1.18, FRONT - 0.07),
    new THREE.PlaneGeometry(1.42, 0.42).translate(0, 2.43, FRONT - 0.07),
  ]
  if (kind === 'smoke')
    for (const sx of [-1, 1])
      parts.push(new THREE.BoxGeometry(1.66, 0.4, 0.48).translate(sx * 1.85, 0.98, 0.72).toNonIndexed())
  return mergeGeometries(parts.map(p => (p.index ? p.toNonIndexed() : p))) ?? new THREE.BufferGeometry()
}

// ---- 落位

export interface WallHit {
  /** 从触发点沿 −n 到楼面的水平距离（m）。 */
  distance: number
  /** 楼面朝外的法向（世界坐标）。 */
  normal: readonly [number, number, number]
}
export type WallProbe = (
  x: number,
  y: number,
  z: number,
  dx: number,
  dz: number,
  maxDist: number,
) => WallHit | undefined

/**
 * 铺面落点：原点在楼面上、正对触发点，yaw 让局部 +Z 朝外。`wall` 是实测楼面（距离 + 法向），没有就按选址的 `facade` 和 `n`。
 * 楼面法向和站点法向差超过 30° 时不信法向（多半打到了侧墙或转角）。店身前表面不越过人行道点位外 0.2 m 以内。
 */
export function branchStorefrontPose(s: BranchSite, wall?: WallHit) {
  let nx = s.n[0],
    nz = s.n[1],
    d = s.facade
  if (wall) {
    d = wall.distance
    const h = Math.hypot(wall.normal[0], wall.normal[2])
    if (h > 0.5) {
      const wx = wall.normal[0] / h,
        wz = wall.normal[2] / h
      if (wx * s.n[0] + wz * s.n[1] > Math.cos(Math.PI / 6)) {
        nx = wx
        nz = wz
      }
    }
  }
  // 原点 = 人行道点位沿楼面法向退到楼面（楼面离点位太近时往楼里推，店身不盖住点位）。
  const back = Math.max(d, FRONT + 0.2)
  return {x: s.x - nx * back, y: s.y, z: s.z - nz * back, yaw: Math.atan2(nx, nz), n: [nx, nz] as const}
}

/** 进店触发点：店门外 `DOOR_GAP`（落位后用 `updateShopTrigger` 写回商铺表，和实际店门对齐）。 */
export function storefrontDoorTrigger(p: {x: number; z: number; n: readonly [number, number]}) {
  return storefrontLocal(p, 0, FRONT + DOOR_GAP)
}

/** 局部点 (lx, lz) → 世界 (x, z)。+X 沿街 = (nz, −nx)，+Z = n。 */
export function storefrontLocal(p: {x: number; z: number; n: readonly [number, number]}, lx: number, lz: number) {
  return {x: p.x + p.n[1] * lx + p.n[0] * lz, z: p.z - p.n[0] * lx + p.n[1] * lz}
}

/** 碰撞盒（局部）：店身 + 门口台阶不挡；竖招在 1.88 m 以上，不进碰撞。 */
export const STOREFRONT_BOX = {
  minX: -HALF - 0.05,
  maxX: HALF + 0.05,
  minZ: -BACK,
  maxZ: FRONT,
  minY: -0.5,
  maxY: HEIGHT + 0.1,
}

export function createBranchStorefronts(
  scene: THREE.Scene,
  addCollider?: (spec: ObstacleVolumeSpec) => void,
  groundAt?: (x: number, z: number, refY: number) => number | undefined,
  wallProbe?: WallProbe,
) {
  const canvas = document.createElement('canvas')
  canvas.width = AW
  canvas.height = AH
  const g = canvas.getContext('2d')
  if (!g) return undefined
  paintAtlas(g)
  const atlas = new THREE.CanvasTexture(canvas)
  atlas.colorSpace = THREE.SRGBColorSpace
  atlas.anisotropy = 4
  // 亮面略压暗，白天不过曝（同十字街烟铺）。
  const litMat = new THREE.MeshBasicMaterial({map: atlas, vertexColors: true, color: 0xe2e2e2})
  const shellMat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.72, metalness: 0.08})
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xcfe6ee,
    roughness: 0.06,
    metalness: 0.1,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  })
  const fasciaGeo = new THREE.PlaneGeometry(W - 0.2, 0.78).translate(0, (HEIGHT + 2.7) / 2, FRONT + 0.012)
  const geos = new Map(
    KINDS.map((kind, i) => [kind, {lit: litGeometry(kind, i), shell: shellGeometry(kind), glass: glassGeometry(kind)}]),
  )

  const shops = BRANCH_SITES.map(site => {
    const kind = geos.get(site.kind)
    if (!kind) throw new Error(site.kind)
    const root = new THREE.Group()
    root.name = `branch-storefront-${site.id}`
    const lit = new THREE.Mesh(kind.lit, litMat)
    const shell = new THREE.Mesh(kind.shell, shellMat)
    const glass = new THREE.Mesh(kind.glass, glassMat)
    glass.renderOrder = 2
    root.add(lit, shell, glass)
    root.visible = false
    const pose = branchStorefrontPose(site)
    root.position.set(pose.x, pose.y, pose.z)
    root.rotation.y = pose.yaw
    scene.add(root)
    return {
      site,
      root,
      pose,
      fascia: undefined as {mesh: THREE.Mesh; map: THREE.CanvasTexture; mat: THREE.MeshBasicMaterial} | undefined,
      placed: false,
      measured: false,
      tries: 0,
    }
  })

  function place(s: (typeof shops)[number], wall: WallHit | undefined) {
    s.measured = !!wall
    const pose = branchStorefrontPose(s.site, wall)
    // 贴地：取店门口（前表面外 0.3 m）的地面。
    const door = storefrontLocal(pose, 0, FRONT + 0.3)
    const y = groundAt?.(door.x, door.z, s.site.y + 1)
    if (y !== undefined && Math.abs(y - s.site.y) < 2.5) pose.y = y
    s.pose = pose
    s.root.position.set(pose.x, pose.y, pose.z)
    s.root.rotation.y = pose.yaw
    s.placed = true
    // 商铺表里的触发点和镜头按实测店门挪过去（静态数据按选址时的楼面估算）。
    const shop = getShop(s.site.id)
    if (shop && wall) {
      const t = storefrontDoorTrigger(pose)
      const dx = t.x - shop.triggerPos[0],
        dz = t.z - shop.triggerPos[2],
        dy = pose.y - shop.triggerPos[1]
      const [sx, sy, sz] = shop.cameraRig.stagePos
      try {
        updateShopTrigger(s.site.id, {
          triggerPos: [t.x, pose.y, t.z],
          cameraRig: {...shop.cameraRig, stagePos: [sx + dx, sy + dy, sz + dz]},
        })
      } catch (err) {
        // 挪进学校安静区会被商铺表拒绝：保留原触发点。
        console.warn('[branch-storefronts] trigger update rejected', s.site.id, err)
      }
    }
    // 碰撞体在楼体里也算 building：量到楼面（或放弃重试）后才加，免得重试的射线打到自己。
    if (!wall && s.tries <= RETRIES && wallProbe) return
    addCollider?.({
      id: s.root.name,
      origin: [pose.x, pose.y, pose.z],
      rotationY: pose.yaw,
      boxes: [{...STOREFRONT_BOX, label: 'branch-storefront'}],
    })
  }

  /**
   * 沿 −n 在店中线和左右 2.4 m 各打一条射线，取打到楼的中位距离和中线法向。有的楼体碰撞从二层才开始（底层是骑楼 / 通透铺面），
   * 所以 1.3 m 高打不到就换 2.6 m、4 m 再打。
   */
  function measure(site: BranchSite): WallHit | undefined {
    if (!wallProbe) return undefined
    const ax = -site.n[1],
      az = site.n[0],
      max = site.facade + 3
    for (const lift of [1.3, 2.6, 4]) {
      const hits: WallHit[] = []
      let center: WallHit | undefined
      for (const off of [0, -2.4, 2.4]) {
        const h = wallProbe(site.x + ax * off, site.y + lift, site.z + az * off, -site.n[0], -site.n[1], max)
        if (!h) continue
        hits.push(h)
        if (off === 0) center = h
      }
      if (hits.length < 2) continue
      const ds = hits.map(h => h.distance).sort((a, b) => a - b)
      return {distance: ds[Math.floor(ds.length / 2)], normal: (center ?? hits[0]).normal}
    }
    return undefined
  }

  return {
    roots: shops.map(s => s.root),
    /**
     * 只画玩家 160 m 内的铺面；第一次进入时量楼面、贴地、画店招。物理楼体还没载入就每 10 帧重试；走到 60 m 内仍量不到，
     * 先按选址数据落位，之后继续重试（共 120 次，约 20 s），量到了再挪到真实楼面上（碰撞体同 id 跟着换）。
     */
    tick(x: number, z: number) {
      for (const s of shops) {
        const d2 = (s.site.x - x) ** 2 + (s.site.z - z) ** 2,
          near = d2 < SHOW * SHOW
        s.root.visible = near
        if (!near) continue
        if (!s.fascia) {
          const map = paintFascia(s.site)
          const mat = new THREE.MeshBasicMaterial({map, color: 0xe2e2e2})
          const mesh = new THREE.Mesh(fasciaGeo, mat)
          s.root.add(mesh)
          s.fascia = {mesh, map, mat}
        }
        if (s.measured || s.tries > RETRIES || s.tries++ % 10) continue
        const wall = measure(s.site)
        if (wall || s.tries > RETRIES || (!s.placed && (d2 < 60 * 60 || !wallProbe))) place(s, wall)
      }
    },
    /** 调试 / 验收：每家店当前落点和是否已经量过楼面。 */
    poses() {
      return shops.map(s => ({id: s.site.id, placed: s.placed, measured: s.measured, ...s.pose}))
    },
    dispose() {
      for (const s of shops) {
        scene.remove(s.root)
        if (s.fascia) {
          s.fascia.map.dispose()
          s.fascia.mat.dispose()
        }
      }
      for (const k of geos.values()) {
        k.lit.dispose()
        k.shell.dispose()
        k.glass.dispose()
      }
      fasciaGeo.dispose()
      litMat.dispose()
      shellMat.dispose()
      glassMat.dispose()
      atlas.dispose()
    },
  }
}
