/**
 * 富甲天下小地图：右上角一张竖长的沙盘俯视图（北在上），点开是带格名的全图。
 * 纯 2D 画布，不碰 three.js；底图画一次缓存，人、地主色、镜头视野每帧叠上去（最多 20 帧/秒）。
 */
import type {MapLive, MapPt, MapShape} from './contract'

export interface TileMark {
  name: string
  kind: string
  /** 地主颜色，没人买为 null */
  color: string | null
  level: number
  /** 此时段过路钱翻倍：全图上格名发金 */
  boost?: boolean
}

const INK = {
  land: 'rgba(150,168,128,.34)',
  landEdge: 'rgba(240,232,210,.28)',
  water: '#5fa6a4',
  route: 'rgba(245,233,208,.5)',
  tile: 'rgba(245,233,208,.82)',
  label: 'rgba(255,255,255,.86)',
  labelDim: 'rgba(255,255,255,.5)',
  boost: '#ecc56e',
}

interface View {
  k: number
  ox: number
  oy: number
}

/** 世界 → 画布：x 向右是东，z 向下是南 */
const at = (v: View, p: MapPt): [number, number] => [v.ox + p[0] * v.k, v.oy + p[1] * v.k]

export function createMapArt(shape: MapShape) {
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  for (const [x, z] of shape.outline) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    z0 = Math.min(z0, z)
    z1 = Math.max(z1, z)
  }
  /** 宽 / 高 */
  const aspect = (x1 - x0) / (z1 - z0)

  function viewOf(w: number, h: number, pad: number): View {
    const k = Math.min((w - pad * 2) / (x1 - x0), (h - pad * 2) / (z1 - z0))
    return {k, ox: w / 2 - ((x0 + x1) / 2) * k, oy: h / 2 - ((z0 + z1) / 2) * k}
  }

  function path(ctx: CanvasRenderingContext2D, v: View, pts: readonly MapPt[], close: boolean): void {
    ctx.beginPath()
    pts.forEach((p, i) => {
      const [x, y] = at(v, p)
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    })
    if (close) ctx.closePath()
  }

  /** 底图：沙盘、江湖、游线。big 时线粗一点 */
  function base(ctx: CanvasRenderingContext2D, v: View, big: boolean): void {
    path(ctx, v, shape.outline, true)
    ctx.fillStyle = INK.land
    ctx.fill()
    ctx.lineWidth = big ? 1.5 : 1
    ctx.strokeStyle = INK.landEdge
    ctx.stroke()
    ctx.save()
    path(ctx, v, shape.outline, true)
    ctx.clip()
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.strokeStyle = ctx.fillStyle = INK.water
    shape.rivers.forEach((r, i) => {
      path(ctx, v, r, false)
      ctx.lineWidth = Math.max(1.2, v.k * (i === 0 ? 6.5 : 2.2))
      ctx.stroke()
    })
    for (const l of shape.lakes) {
      const [x, y] = at(v, [l.x, l.z])
      ctx.beginPath()
      ctx.ellipse(x, y, l.rx * v.k, l.rz * v.k, -l.rot, 0, Math.PI * 2)
      ctx.fill()
    }
    path(ctx, v, shape.route, true)
    ctx.strokeStyle = INK.route
    ctx.lineWidth = big ? 2 : 1.2
    ctx.setLineDash(big ? [] : [2.5, 2])
    ctx.stroke()
    ctx.setLineDash([])
    ctx.restore()
  }

  /** 32 格：空地小点，有主的地主色方块（楼越高越大），抽签格空心 */
  function marks(ctx: CanvasRenderingContext2D, v: View, tiles: readonly TileMark[], big: boolean): void {
    const s = big ? 1.7 : 1
    tiles.forEach((t, i) => {
      const [x, y] = at(v, shape.tiles[i])
      if (t.color) {
        const r = (2.2 + Math.min(t.level, 4) * 0.45) * s
        ctx.fillStyle = t.color
        ctx.strokeStyle = 'rgba(0,0,0,.55)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(x - r, y - r, r * 2, r * 2, r * 0.35)
        ctx.fill()
        ctx.stroke()
        return
      }
      const r = (t.kind === 'start' || t.kind === 'corner' ? 2.2 : 1.6) * s
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      if (t.kind === 'card') {
        ctx.strokeStyle = INK.tile
        ctx.lineWidth = 1
        ctx.stroke()
      } else {
        ctx.fillStyle = INK.tile
        ctx.fill()
      }
    })
  }

  /** 镜头视野：从镜头站的地方扇出去一小片 */
  function lens(ctx: CanvasRenderingContext2D, v: View, live: MapLive, big: boolean): void {
    const c = live.cam
    if (c.x < x0 - 20 || c.x > x1 + 20 || c.z < z0 - 20 || c.z > z1 + 20) return
    const [x, y] = at(v, [c.x, c.z])
    const a = Math.atan2(c.dz, c.dx),
      half = 0.5,
      len = (big ? 34 : 30) * v.k
    const g = ctx.createRadialGradient(x, y, 0, x, y, len)
    g.addColorStop(0, 'rgba(255,255,255,.3)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.arc(x, y, len, a - half, a + half)
    ctx.closePath()
    ctx.fill()
  }

  /** 四个人：自家色圆点白描边；当前行动的人外面一圈呼吸光 */
  function seats(
    ctx: CanvasRenderingContext2D,
    v: View,
    live: MapLive,
    colors: readonly string[],
    turn: number,
    t: number,
    big: boolean,
  ): void {
    const r = big ? 5.5 : 3.4
    const order = live.seats.map((_, i) => i).sort((a, b) => (a === turn ? 1 : b === turn ? -1 : 0))
    for (const i of order) {
      const p = live.seats[i]
      if (!p) continue
      const [x, y] = at(v, p)
      if (i === turn) {
        const k = (t * 0.9) % 1
        ctx.beginPath()
        ctx.arc(x, y, r + 2 + k * (big ? 9 : 6), 0, Math.PI * 2)
        ctx.strokeStyle = `rgba(255,255,255,${0.7 * (1 - k)})`
        ctx.lineWidth = 1.4
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.arc(x, y, i === turn ? r + 0.8 : r, 0, Math.PI * 2)
      ctx.fillStyle = colors[i] ?? '#fff'
      ctx.fill()
      ctx.lineWidth = big ? 2 : 1.3
      ctx.strokeStyle = '#fff'
      ctx.stroke()
    }
  }

  /** 全图格名：放在地块那一侧，离路线远一点，避开游线 */
  function labels(ctx: CanvasRenderingContext2D, v: View, tiles: readonly TileMark[], fs: number): void {
    ctx.font = `500 ${fs}px ${getComputedStyle(document.documentElement).getPropertyValue('--ui-serif') || 'sans-serif'}`
    ctx.textBaseline = 'middle'
    const boxes: [number, number, number, number][] = []
    tiles.forEach((t, i) => {
      const [tx, ty] = at(v, shape.tiles[i])
      const [lx, ly] = at(v, shape.lots[i])
      let dx = lx - tx,
        dy = ly - ty
      const d = Math.hypot(dx, dy) || 1
      dx /= d
      dy /= d
      const text = t.name
      const w = ctx.measureText(text).width + (t.color ? fs * 0.9 : 0)
      const h = fs + 4
      const gap = fs * 0.9
      // 先放地块那一侧，撞了换对面，再撞就沿原方向推远
      const spot = (s: number, push: number): [number, number] => [
        tx + s * dx * (gap + w / 2 + push),
        ty + s * dy * (gap + h / 2 + push),
      ]
      const hits = ([x, y]: [number, number]) =>
        boxes.some(([bx, by, bw, bh]) => Math.abs(x - bx) < (w + bw) / 2 + 2 && Math.abs(y - by) < (h + bh) / 2)
      const tries = [spot(1, 0), spot(-1, 0), spot(1, h), spot(-1, h), spot(1, h * 2)]
      const [cx, cy] = tries.find(p => !hits(p)) ?? tries[0]
      boxes.push([cx, cy, w, h])
      let x = cx - w / 2
      if (t.color) {
        ctx.fillStyle = t.color
        ctx.beginPath()
        ctx.roundRect(x, cy - fs * 0.3, fs * 0.6, fs * 0.6, 2)
        ctx.fill()
        x += fs * 0.9
      }
      ctx.fillStyle = t.boost ? INK.boost : t.kind === 'card' ? INK.labelDim : INK.label
      ctx.lineWidth = 3
      ctx.strokeStyle = 'rgba(10,12,16,.7)'
      ctx.strokeText(text, x, cy)
      ctx.fillText(text, x, cy)
    })
  }

  return {aspect, viewOf, base, marks, lens, seats, labels}
}

export type MapArt = ReturnType<typeof createMapArt>

/** 一块画布：按 CSS 尺寸和像素比铺好；底图缓存成离屏画布 */
export function mapCanvas(art: MapArt, cls: string, pad: number, big: boolean) {
  const el = document.createElement('canvas')
  el.className = cls
  let baseImg: HTMLCanvasElement | null = null
  let view: View = {k: 1, ox: 0, oy: 0}
  let cw = 0,
    ch = 0,
    dpr = 1

  function fit(): boolean {
    const w = el.clientWidth,
      h = el.clientHeight
    const r = Math.min(2.5, devicePixelRatio || 1)
    if (!w || !h) return false
    if (w === cw && h === ch && r === dpr && baseImg) return true
    cw = w
    ch = h
    dpr = r
    el.width = Math.round(w * r)
    el.height = Math.round(h * r)
    view = art.viewOf(w, h, pad)
    baseImg = document.createElement('canvas')
    baseImg.width = el.width
    baseImg.height = el.height
    const b = baseImg.getContext('2d')
    if (!b) return false
    b.scale(r, r)
    art.base(b, view, big)
    return true
  }

  return {
    el,
    draw(tiles: readonly TileMark[], live: MapLive | null, colors: readonly string[], turn: number, t: number) {
      if (!fit() || !baseImg) return
      const ctx = el.getContext('2d')
      if (!ctx) return
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, el.width, el.height)
      ctx.drawImage(baseImg, 0, 0)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (live) art.lens(ctx, view, live, big)
      art.marks(ctx, view, tiles, big)
      if (big) art.labels(ctx, view, tiles, Math.max(10, Math.min(13, view.k * 4.6)))
      if (live) art.seats(ctx, view, live, colors, turn, t, big)
    },
  }
}
