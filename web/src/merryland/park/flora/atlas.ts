/**
 * IDOK-644 笑满天活体植物程序化图集（1024×1024，4×4 格 × 256px，~1.3 MB，零外部资源加载）。
 *
 * 每一格均为手绘感吉卜力植物剪影（纯白/亮灰底色保留叶脉与层次明暗，实际主色调由顶点色 × 实例色驱动，
 * 让同一套叶片图集可复用出金桂、嫩绿阔叶、红枫、樱粉、翠松、垂柳、热带椰叶与多色花簇，0 额外 DC）。
 * Node 无 DOM 单测环境下自动退回 1×1 实白 DataTexture，保证全部纯逻辑单测零依赖通过。
 */
import * as THREE from 'three'

export interface AtlasTile {
  readonly u0: number
  readonly v0: number
  readonly u1: number
  readonly v1: number
}

/** 4×4 图集槽位坐标（pad 留 2px 防止 mipmap 跨格渗色）。 */
function tile(col: number, row: number): AtlasTile {
  const pad = 0.004
  const u0 = col * 0.25 + pad
  const u1 = (col + 1) * 0.25 - pad
  // Canvas y=0 在顶，Three.js CanvasTexture flipY=true → v=1 在顶
  const v1 = 1 - row * 0.25 - pad
  const v0 = 1 - (row + 1) * 0.25 + pad
  return { u0, v0, u1, v1 }
}

export const FLORA_TILES = {
  /** (0,0) 实心树皮纵纹（全不透明，树干/枝丫共用同一材质不拆 DC）。 */
  bark: tile(0, 0),
  /** (1,0) 阔叶茂密锯齿叶簇（桂林樟/榕/行道树主冠）。 */
  broadleaf: tile(1, 0),
  /** (2,0) 盛放金桂叶簇（密实桂叶 + 簇生金黄小桂花）。 */
  osmanthus: tile(2, 0),
  /** (3,0) 掌状红枫叶簇（5 裂星形枫叶错落叠加）。 */
  maple: tile(3, 0),
  /** (0,1) 放射状苍翠松针扇。 */
  pine: tile(0, 1),
  /** (1,1) 垂柳细长下垂柳叶丝帘。 */
  willow: tile(1, 1),
  /** (2,1) 热带棕榈羽状大复叶。 */
  palm: tile(2, 1),
  /** (3,1) 灌木锯齿花叶团。 */
  bush: tile(3, 1),
  /** (0,2) 多层玫瑰/茶花杯状盛开花团（带萼片绿叶衬底）。 */
  rose: tile(0, 2),
  /** (1,2) 绣球密集小花球团。 */
  hydrangea: tile(1, 2),
  /** (2,2) 樱粉/幻想星花簇（梦幻区花树 + 园外迎宾）。 */
  blossom: tile(2, 2),
  /** (3,2) 金色星点夜灯/光蕊（夜场树干与花冠微光用）。 */
  fairyGlow: tile(3, 2),
} as const

export type FloraTileId = keyof typeof FLORA_TILES

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function drawLeaf(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  len: number,
  wid: number,
  ang: number,
  fill: string,
  vein?: string,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(ang)
  ctx.beginPath()
  ctx.moveTo(0, -len * 0.5)
  ctx.bezierCurveTo(wid * 0.65, -len * 0.25, wid * 0.72, len * 0.25, 0, len * 0.52)
  ctx.bezierCurveTo(-wid * 0.72, len * 0.25, -wid * 0.65, -len * 0.25, 0, -len * 0.5)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
  if (vein) {
    ctx.strokeStyle = vein
    ctx.lineWidth = Math.max(1.2, wid * 0.06)
    ctx.beginPath()
    ctx.moveTo(0, -len * 0.38)
    ctx.lineTo(0, len * 0.42)
    ctx.stroke()
  }
  ctx.restore()
}

function drawMapleLeaf(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  ang: number,
  fill: string,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(ang)
  const lobes: readonly (readonly [number, number, number])[] = [
    [0, r * 1.0, r * 0.34],
    [-0.78, r * 0.85, r * 0.3],
    [0.78, r * 0.85, r * 0.3],
    [-1.48, r * 0.58, r * 0.22],
    [1.48, r * 0.58, r * 0.22],
  ]
  for (const [la, ll, lw] of lobes) {
    drawLeaf(ctx, Math.sin(la) * ll * 0.45, -Math.cos(la) * ll * 0.45, ll, lw, la, fill)
  }
  ctx.restore()
}

function drawMiniFlower(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  petals: number,
  fill: string,
  core: string,
  rot = 0,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(rot)
  ctx.fillStyle = fill
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2
    ctx.beginPath()
    ctx.ellipse(Math.cos(a) * r * 0.52, Math.sin(a) * r * 0.52, r * 0.46, r * 0.34, a, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = core
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function paintTile(ctx: CanvasRenderingContext2D, col: number, row: number, fn: (ox: number, oy: number, s: number) => void): void {
  const s = 256
  const ox = col * s
  const oy = row * s
  ctx.save()
  ctx.beginPath()
  ctx.rect(ox, oy, s, s)
  ctx.clip()
  fn(ox, oy, s)
  ctx.restore()
}

let cachedCanvas: HTMLCanvasElement | null = null

/** 创建程序化 1024×1024 植物图集纹理（离屏 Canvas 只绘制 1 次，每次建园包成独立 Texture 供 ledger 离园安全释放）。 */
export function createFloraAtlas(): THREE.Texture {
  if (typeof document === 'undefined') {
    const px = new Uint8Array([255, 255, 255, 255])
    const tex = new THREE.DataTexture(px, 1, 1, THREE.RGBAFormat)
    tex.name = 'mld-flora-atlas-stub'
    tex.needsUpdate = true
    return tex
  }
  if (!cachedCanvas) {
    const size = 1024
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, size, size)

    // (0,0) 树皮纵纹（全不透明，偏亮灰以供顶点色着色）
    paintTile(ctx, 0, 0, (ox, oy, s) => {
      const rnd = seeded(101)
      ctx.fillStyle = '#dcd7cf'
      ctx.fillRect(ox, oy, s, s)
      for (let i = 0; i < 90; i++) {
        const x = ox + rnd() * s
        const w = 3 + rnd() * 9
        const v = Math.floor(170 + rnd() * 75)
        ctx.fillStyle = `rgb(${v},${v - 4},${v - 9})`
        ctx.fillRect(x, oy, w, s)
      }
      for (let i = 0; i < 55; i++) {
        const x = ox + rnd() * s
        const y = oy + rnd() * s
        const h = 30 + rnd() * 90
        ctx.fillStyle = 'rgba(72, 58, 46, 0.34)'
        ctx.fillRect(x, y, 2 + rnd() * 3, h)
      }
    })

    // (1,0) 阔叶茂密叶簇（54 片明暗分层的手绘宽叶，轮廓自然蓬松）
    paintTile(ctx, 1, 0, (ox, oy, s) => {
      const rnd = seeded(202)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.5
      const shades = ['#a6b29a', '#bfc9b4', '#d8e0cf', '#eef4e6', '#ffffff']
      for (let i = 0; i < 54; i++) {
        const ring = Math.sqrt(rnd())
        const a = rnd() * Math.PI * 2
        const rx = cx + Math.cos(a) * ring * s * 0.34
        const ry = cy + Math.sin(a) * ring * s * 0.34
        const layer = Math.min(shades.length - 1, Math.floor((i / 54) * shades.length))
        const len = 46 + rnd() * 32 - ring * 10
        const wid = len * (0.58 + rnd() * 0.16)
        drawLeaf(ctx, rx, ry, len, wid, a + (rnd() - 0.5) * 0.9, shades[layer], 'rgba(255,255,255,0.22)')
      }
    })

    // (2,0) 盛放金桂叶簇（深浅桂叶衬托密实暖金四瓣桂花簇！）
    paintTile(ctx, 2, 0, (ox, oy, s) => {
      const rnd = seeded(303)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.5
      const leafShades = ['#9ab08e', '#b6c9a8', '#cfdfc0', '#e4efd7']
      for (let i = 0; i < 42; i++) {
        const ring = Math.sqrt(rnd())
        const a = rnd() * Math.PI * 2
        const rx = cx + Math.cos(a) * ring * s * 0.35
        const ry = cy + Math.sin(a) * ring * s * 0.35
        const len = 48 + rnd() * 28
        drawLeaf(ctx, rx, ry, len, len * 0.44, a + (rnd() - 0.5) * 0.8, leafShades[i % leafShades.length], 'rgba(255,255,255,0.24)')
      }
      for (let i = 0; i < 26; i++) {
        const ring = Math.sqrt(rnd()) * 0.86
        const a = rnd() * Math.PI * 2
        const rx = cx + Math.cos(a) * ring * s * 0.36
        const ry = cy + Math.sin(a) * ring * s * 0.36
        drawMiniFlower(ctx, rx, ry, 11 + rnd() * 8, 4, i % 3 === 0 ? '#fff2b0' : '#ffcf48', '#f59c1a', rnd() * Math.PI)
      }
    })

    // (3,0) 掌状红枫叶簇（星形五裂枫叶层次分明）
    paintTile(ctx, 3, 0, (ox, oy, s) => {
      const rnd = seeded(404)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.5
      const shades = ['#b49890', '#d0b4aa', '#e8d0c6', '#fff0e6', '#ffffff']
      for (let i = 0; i < 24; i++) {
        const ring = Math.sqrt(rnd())
        const a = rnd() * Math.PI * 2
        const rx = cx + Math.cos(a) * ring * s * 0.33
        const ry = cy + Math.sin(a) * ring * s * 0.33
        const layer = Math.min(shades.length - 1, Math.floor((i / 24) * shades.length))
        drawMapleLeaf(ctx, rx, ry, 34 + rnd() * 22, rnd() * Math.PI * 2, shades[layer])
      }
    })

    // (0,1) 苍翠松针放射扇（细腻松针簇，告别棱锥塑料感）
    paintTile(ctx, 0, 1, (ox, oy, s) => {
      const rnd = seeded(505)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.52
      for (let c = 0; c < 14; c++) {
        const ba = (c / 14) * Math.PI * 2 + rnd() * 0.25
        const br = (c < 5 ? 0.14 : 0.3) * s
        const bx = cx + Math.cos(ba) * br
        const by = cy + Math.sin(ba) * br
        for (let k = 0; k < 22; k++) {
          const na = (k / 22) * Math.PI * 2 + rnd() * 0.18
          const nl = 26 + rnd() * 26
          const v = Math.floor(175 + (c / 14) * 75)
          ctx.strokeStyle = `rgb(${v},${Math.min(255, v + 8)},${v - 6})`
          ctx.lineWidth = 4.2 + rnd() * 2.2
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(bx, by)
          ctx.lineTo(bx + Math.cos(na) * nl, by + Math.sin(na) * nl)
          ctx.stroke()
        }
      }
    })

    // (1,1) 垂柳丝帘（5 条轻盈垂落细枝 + 两侧对称嫩柳叶）
    paintTile(ctx, 1, 1, (ox, oy, s) => {
      const rnd = seeded(606)
      const strands = [0.16, 0.33, 0.5, 0.67, 0.84]
      for (let k = 0; k < strands.length; k++) {
        const sx = ox + s * strands[k]
        const bot = oy + s * (0.76 + (k % 2) * 0.18)
        ctx.strokeStyle = '#c8d8b2'
        ctx.lineWidth = 3.5
        ctx.beginPath()
        ctx.moveTo(sx, oy + 6)
        ctx.quadraticCurveTo(sx + (k - 2) * 5, (oy + bot) * 0.5, sx + (k - 2) * 8, bot)
        ctx.stroke()
        for (let y = oy + 16; y < bot - 6; y += 16) {
          const t = (y - oy) / s
          const curX = sx + (k - 2) * 8 * t
          for (const side of [-1, 1]) {
            const v = Math.floor(195 + (1 - t) * 55)
            drawLeaf(ctx, curX + side * 12, y, 26 + rnd() * 10, 9.5, side * 0.45, `rgb(${v},${Math.min(255, v + 8)},${v - 14})`)
          }
        }
      }
    })

    // (2,1) 热带棕榈羽状复叶（中脉自底向上弧展，两侧 16 对修长羽片）
    paintTile(ctx, 2, 1, (ox, oy, s) => {
      const cx = ox + s * 0.5
      ctx.strokeStyle = '#d4e2b8'
      ctx.lineWidth = 7
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(cx, oy + s - 8)
      ctx.lineTo(cx, oy + 18)
      ctx.stroke()
      for (let i = 0; i < 16; i++) {
        const t = i / 15
        const y = oy + s - 24 - t * (s - 48)
        const span = Math.sin(Math.pow(t, 0.68) * Math.PI * 0.92) * s * 0.46 + 18
        for (const side of [-1, 1]) {
          const shade = i % 2 ? '#edf6e0' : '#cde0bc'
          ctx.save()
          ctx.translate(cx, y)
          ctx.rotate(side * (0.92 - t * 0.48))
          ctx.beginPath()
          ctx.moveTo(0, 0)
          ctx.quadraticCurveTo(side * span * 0.5, -10, side * span, 6)
          ctx.quadraticCurveTo(side * span * 0.52, 8, 0, 7)
          ctx.closePath()
          ctx.fillStyle = shade
          ctx.fill()
          ctx.restore()
        }
      }
    })

    // (3,1) 蓬松锯齿灌木花叶丛
    paintTile(ctx, 3, 1, (ox, oy, s) => {
      const rnd = seeded(808)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.52
      const shades = ['#9ca894', '#bcc8b4', '#dae4d2', '#f3f8ec']
      for (let i = 0; i < 48; i++) {
        const ring = Math.sqrt(rnd())
        const a = rnd() * Math.PI * 2
        const rx = cx + Math.cos(a) * ring * s * 0.35
        const ry = cy + Math.sin(a) * ring * s * 0.32
        const layer = Math.min(shades.length - 1, Math.floor((i / 48) * shades.length))
        drawLeaf(ctx, rx, ry, 42 + rnd() * 22, 26 + rnd() * 14, a + (rnd() - 0.5), shades[layer])
      }
    })

    // (0,2) 玫瑰/茶花盛开花团（底衬绿叶 + 6 朵多层花瓣盛开花）
    paintTile(ctx, 0, 2, (ox, oy, s) => {
      const rnd = seeded(909)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.52
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2 + rnd() * 0.2
        drawLeaf(ctx, cx + Math.cos(a) * 68, cy + Math.sin(a) * 64, 56, 30, a, '#78a85e')
      }
      const pts: readonly (readonly [number, number, number])[] = [
        [0, -14, 42], [-46, 14, 34], [46, 16, 34], [-22, -46, 28], [28, -42, 28], [0, 38, 30],
      ]
      for (const [dx, dy, r] of pts) {
        drawMiniFlower(ctx, cx + dx, cy + dy, r, 6, '#f6f2f4', '#ffe17a', rnd() * Math.PI)
        drawMiniFlower(ctx, cx + dx, cy + dy, r * 0.62, 5, '#ffffff', '#ffbe3b', rnd() * Math.PI)
      }
    })

    // (1,2) 绣球密集小花球团
    paintTile(ctx, 1, 2, (ox, oy, s) => {
      const rnd = seeded(1010)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.5
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2
        drawLeaf(ctx, cx + Math.cos(a) * 76, cy + Math.sin(a) * 76, 52, 30, a, '#6d9d54')
      }
      for (let i = 0; i < 28; i++) {
        const ring = Math.sqrt(rnd())
        const a = rnd() * Math.PI * 2
        const shade = i < 10 ? '#dbe4f0' : i < 20 ? '#eef4fb' : '#ffffff'
        drawMiniFlower(ctx, cx + Math.cos(a) * ring * 68, cy + Math.sin(a) * ring * 68, 22 + rnd() * 8, 4, shade, '#ffe99a', rnd() * Math.PI)
      }
    })

    // (2,2) 樱粉/梦幻五瓣花簇（轻盈通透花瓣雨树冠）
    paintTile(ctx, 2, 2, (ox, oy, s) => {
      const rnd = seeded(1111)
      const cx = ox + s * 0.5
      const cy = oy + s * 0.5
      const shades = ['#ffd2e0', '#ffe4ee', '#fff2f7', '#ffffff']
      for (let i = 0; i < 26; i++) {
        const ring = Math.sqrt(rnd())
        const a = rnd() * Math.PI * 2
        const rx = cx + Math.cos(a) * ring * s * 0.35
        const ry = cy + Math.sin(a) * ring * s * 0.35
        drawMiniFlower(ctx, rx, ry, 20 + rnd() * 14, 5, shades[i % shades.length], '#ffd86b', rnd() * Math.PI)
      }
    })

    // (3,2) 柔和暖金星光灯珠（入夜树冠/花坛发光挂饰）
    paintTile(ctx, 3, 2, (ox, oy, s) => {
      const cx = ox + s * 0.5
      const cy = oy + s * 0.5
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, s * 0.44)
      g.addColorStop(0, 'rgba(255,255,235,1)')
      g.addColorStop(0.35, 'rgba(255,224,132,0.92)')
      g.addColorStop(0.7, 'rgba(255,180,72,0.38)')
      g.addColorStop(1, 'rgba(255,160,40,0)')
      ctx.fillStyle = g
      ctx.fillRect(ox, oy, s, s)
    })

    cachedCanvas = canvas
  }

  const tex = new THREE.CanvasTexture(cachedCanvas)
  tex.name = 'mld-flora-atlas'
  tex.colorSpace = THREE.SRGBColorSpace
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}
