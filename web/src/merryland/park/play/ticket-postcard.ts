/**
 * 笑满天横版纪念票根（12-09 v2「冲印老门票」；浏览器端纯 2D Canvas，不占 WebGL）。
 *
 * 版式 1800×1000（photo/plan.ts 常量），scale > 1 整张按倍率出、照片 1:1 贴入：
 * - 灯下藏青台面上一张旧米色票纸（纤维、四边微黄）；左主票 = 冲印调色后的大照片（photo/grade.ts）、
 *   右上竖排宋体题款 + 白文朱印「笑满天印」、右下橙色机打日期；照片下一句话与片区英文名；限定印记蓝墨椭圆戳。
 * - 撕线右侧副券 = 藏青套色版画（桂林石山、云雾、漓江竹筏、朱红太阳，片区地标立在岸上）、园名、入园纪念票、
 *   防伪细纹上的红编号、集印数；日戳骑撕线盖下，右侧波浪注销线。印记都按墨渗纸（multiply + 缺墨斑驳）。
 */
import type {MldZoneId} from '../../contract.ts'
import {
  TICKET_H,
  TICKET_MARGIN,
  TICKET_PHOTO_H,
  TICKET_PHOTO_W,
  TICKET_PHOTO_X,
  TICKET_PHOTO_Y,
  TICKET_TEAR_X,
  TICKET_W,
} from '../../photo/plan.ts'
import type {FestivalMoodId} from '../style/festival-mood.ts'

export interface TicketCaptureMeta {
  readonly mood: FestivalMoodId
  /** 机位名（片区名或特殊机位，如「灵湖亲水观景台」）；title 缺省时当标题。 */
  readonly zoneName: string
  readonly zoneEn?: string
  /** 所在片区（副券线描与片区色）。 */
  readonly land?: MldZoneId | null
  readonly stampsGot?: number
  readonly stampsTotal?: number
  /** 皮索同框彩蛋印记（拍照时皮索在镜头前摆 Pose 即触发限定纪念邮戳）。 */
  readonly mascotBonus?: {readonly poseLabel: string; readonly line?: string} | null
  /** 旧接口：许愿短句（= line）与限定邮戳（= stamp）。 */
  readonly wishText?: string | null
  readonly balloonStamp?: string | null
  /** 通用票根接口（photo/ticket-api.ts）：标题、一句话、限定印记。 */
  readonly title?: string | null
  readonly line?: string | null
  readonly stamp?: string | null
  /** 票根簿编号（本玩家第几张）与拍摄时刻（ms）；缺省用旧本地流水号 / 当前时刻。 */
  readonly no?: number | null
  readonly at?: number | null
}

export interface TicketCaptureResult {
  readonly dataUrl: string
  readonly serial: string
  download(): void
}

const SERIAL_KEY = 'mld.ticket.serial.v2'
let memSerial = 8420

/** 旧本地流水号（票根簿不可用时兜底）。 */
function nextVisitorSerial(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = Number(localStorage.getItem(SERIAL_KEY))
      const next = Number.isFinite(saved) && saved >= 8400 ? saved + 1 : 8421 + Math.floor(Math.random() * 480) // rng:id
      localStorage.setItem(SERIAL_KEY, String(next))
      return `NO.${String(next).padStart(6, '0')}`
    }
  } catch {
    // 隐私模式回落内存自增编号
  }
  memSerial++
  return `NO.${String(memSerial).padStart(6, '0')}`
}

export function ticketSerial(no: number): string {
  return `NO.${String(Math.max(0, Math.floor(no))).padStart(6, '0')}`
}

const MOOD_LINE: Readonly<Record<FestivalMoodId, string>> = {
  bluehour: '灵湖边的灯，一盏一盏亮起来了。',
  golden: '斜阳把整座乐园晒成了金色。',
  vintage: '像翻到一张 2005 年的旧照片。',
  off: '在手机里，又回了一次兴安笑满天。',
}

/** 片区色（同小地图 ZONE_TINT 的底色、3D 招牌 / HUD 令牌），线描用。 */
const LAND_INK: Readonly<Record<MldZoneId, string>> = {
  gate: '#b98323',
  china: '#b8352a',
  west: '#8a5627',
  dream: '#b8436c',
  pirate: '#28607c',
  pacific: '#c4642c',
  europe: '#3a56a4',
  mantuoluo: '#367a48',
  bridge: '#1e7c72',
}

const C = {
  table: '#101934',
  paper: '#f5ecd6',
  paperHi: '#fbf4e3',
  navy: '#1c2b55',
  ink: '#2b241f',
  body: '#4a3f35',
  muted: '#7a6d5c',
  brass: '#a8823a',
  rule: 'rgba(168, 130, 58, 0.55)',
  red: '#b8302a',
} as const

const SERIF = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif'
const SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const CAPS = '"Avenir Next", "Gill Sans", "Trebuchet MS", sans-serif'
const NUM = 'Rockwell, "Roboto Slab", Georgia, serif'

type Ctx = CanvasRenderingContext2D

function spacing(ctx: Ctx, px: number): void {
  const c = ctx as Ctx & {letterSpacing?: string}
  if ('letterSpacing' in c) c.letterSpacing = `${px}px`
}

function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 字号自适应：超宽就缩到 maxW 内（不低于 min）。 */
function fitFont(
  ctx: Ctx,
  text: string,
  weight: number,
  size: number,
  family: string,
  maxW: number,
  min: number,
): number {
  let s = size
  ctx.font = `${weight} ${s}px ${family}`
  while (s > min && ctx.measureText(text).width > maxW) {
    s -= 1
    ctx.font = `${weight} ${s}px ${family}`
  }
  return s
}

// ───────────────────────── 片区线描（约 160×130，原点在中心） ─────────────────────────

function ground(ctx: Ctx, y = 52): void {
  ctx.beginPath()
  ctx.moveTo(-80, y)
  ctx.lineTo(80, y)
  ctx.stroke()
}

function waves(ctx: Ctx, y: number, from = -80, to = 80): void {
  ctx.beginPath()
  ctx.moveTo(from, y)
  for (let x = from; x < to; x += 20) {
    ctx.quadraticCurveTo(x + 5, y - 6, x + 10, y)
    ctx.quadraticCurveTo(x + 15, y + 6, x + 20, y)
  }
  ctx.stroke()
}

function flag(ctx: Ctx, x: number, top: number, dir: 1 | -1, fill: string): void {
  ctx.beginPath()
  ctx.moveTo(x, top + 28)
  ctx.lineTo(x, top)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x, top)
  ctx.lineTo(x + 20 * dir, top + 7)
  ctx.lineTo(x, top + 14)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
}

function arch(ctx: Ctx, cx: number, base: number, r: number, h: number): void {
  ctx.beginPath()
  ctx.moveTo(cx - r, base)
  ctx.lineTo(cx - r, base - h)
  ctx.arc(cx, base - h, r, Math.PI, 0)
  ctx.lineTo(cx + r, base)
  ctx.stroke()
}

const GLYPH: Readonly<Record<MldZoneId, (ctx: Ctx, ink: string) => void>> = {
  gate(ctx, ink) {
    ground(ctx)
    ctx.strokeRect(-62, -14, 22, 66)
    ctx.strokeRect(40, -14, 22, 66)
    arch(ctx, 0, 52, 38, 24)
    ctx.strokeRect(-72, -30, 144, 16)
    ctx.beginPath()
    ctx.arc(0, -30, 13, Math.PI, 0)
    ctx.stroke()
    flag(ctx, -51, -58, 1, ink)
    flag(ctx, 51, -58, -1, ink)
  },
  china(ctx) {
    const tiers = [
      {w: 46, y: -36, wall: -24},
      {w: 70, y: -4, wall: 8},
      {w: 96, y: 28, wall: 52},
    ]
    for (const t of tiers) {
      const h = t.w / 2
      ctx.beginPath()
      ctx.moveTo(-h - 14, t.y - 8)
      ctx.quadraticCurveTo(-h - 4, t.y + 2, -h + 8, t.y + 2)
      ctx.lineTo(h - 8, t.y + 2)
      ctx.quadraticCurveTo(h + 4, t.y + 2, h + 14, t.y - 8)
      ctx.moveTo(-h - 14, t.y - 8)
      ctx.lineTo(-t.w / 4, t.y - 20)
      ctx.lineTo(t.w / 4, t.y - 20)
      ctx.lineTo(h + 14, t.y - 8)
      ctx.moveTo(-h + 10, t.y + 2)
      ctx.lineTo(-h + 10, t.wall)
      ctx.moveTo(h - 10, t.y + 2)
      ctx.lineTo(h - 10, t.wall)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.moveTo(0, -56)
    ctx.lineTo(0, -70)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0, -75, 5, 0, Math.PI * 2)
    ctx.stroke()
    arch(ctx, 0, 52, 10, 10)
    ground(ctx)
  },
  west(ctx, ink) {
    const w = ctx.lineWidth
    ctx.beginPath()
    ctx.moveTo(-6, 52)
    ctx.lineTo(-6, -40)
    ctx.moveTo(-6, 14)
    ctx.lineTo(-32, 14)
    ctx.lineTo(-32, -14)
    ctx.moveTo(-6, -2)
    ctx.lineTo(20, -2)
    ctx.lineTo(20, -26)
    ctx.lineWidth = w * 5.4
    ctx.strokeStyle = ink
    ctx.stroke()
    ctx.lineWidth = w * 3.2
    ctx.strokeStyle = C.paper
    ctx.stroke()
    ctx.lineWidth = w
    ctx.strokeStyle = ink
    ground(ctx)
    ctx.beginPath()
    ctx.arc(50, -42, 13, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(34, 52)
    ctx.lineTo(42, 28)
    ctx.lineTo(72, 28)
    ctx.lineTo(78, 52)
    ctx.stroke()
  },
  dream(ctx, ink) {
    ground(ctx)
    ctx.strokeRect(-42, 4, 84, 48)
    ctx.strokeRect(-17, -34, 34, 38)
    ctx.beginPath()
    ctx.moveTo(-22, -34)
    ctx.lineTo(0, -64)
    ctx.lineTo(22, -34)
    ctx.stroke()
    for (const s of [-1, 1] as const) {
      ctx.strokeRect(s > 0 ? 42 : -60, -12, 18, 64)
      ctx.beginPath()
      ctx.moveTo(s * 37, -12)
      ctx.lineTo(s * 51, -38)
      ctx.lineTo(s * 65, -12)
      ctx.stroke()
    }
    arch(ctx, 0, 52, 11, 12)
    flag(ctx, 0, -84, 1, ink)
  },
  pirate(ctx, ink) {
    ctx.beginPath()
    ctx.moveTo(-68, 18)
    ctx.lineTo(68, 12)
    ctx.lineTo(50, 42)
    ctx.lineTo(-54, 42)
    ctx.closePath()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, 16)
    ctx.lineTo(0, -66)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-32, -50)
    ctx.quadraticCurveTo(0, -40, 32, -50)
    ctx.lineTo(30, 2)
    ctx.quadraticCurveTo(0, 10, -30, 2)
    ctx.closePath()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, -66)
    ctx.lineTo(20, -72)
    ctx.lineTo(0, -78)
    ctx.closePath()
    ctx.fillStyle = ink
    ctx.fill()
    waves(ctx, 54)
  },
  pacific(ctx) {
    ctx.beginPath()
    ctx.moveTo(-12, 48)
    ctx.quadraticCurveTo(-8, 4, 12, -32)
    ctx.stroke()
    const fronds: readonly (readonly [number, number, number, number])[] = [
      [-8, -54, -34, -28],
      [-6, -28, -28, -4],
      [36, -56, 60, -28],
      [36, -26, 56, -2],
      [6, -66, 22, -76],
    ]
    for (const [qx, qy, ex, ey] of fronds) {
      ctx.beginPath()
      ctx.moveTo(12, -32)
      ctx.quadraticCurveTo(qx, qy, ex, ey)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.arc(-50, -44, 11, 0, Math.PI * 2)
    ctx.stroke()
    waves(ctx, 54)
  },
  europe(ctx) {
    ground(ctx)
    ctx.beginPath()
    ctx.moveTo(-22, 52)
    ctx.lineTo(-14, -18)
    ctx.lineTo(14, -18)
    ctx.lineTo(22, 52)
    ctx.moveTo(-18, -18)
    ctx.lineTo(0, -34)
    ctx.lineTo(18, -18)
    ctx.stroke()
    arch(ctx, 0, 52, 7, 8)
    ctx.save()
    ctx.translate(0, -24)
    ctx.beginPath()
    ctx.arc(0, 0, 5, 0, Math.PI * 2)
    ctx.stroke()
    for (let k = 0; k < 4; k++) {
      ctx.save()
      ctx.rotate(Math.PI / 4 + (k * Math.PI) / 2)
      ctx.strokeRect(9, -7, 50, 14)
      ctx.beginPath()
      ctx.moveTo(9, 0)
      ctx.lineTo(59, 0)
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  },
  mantuoluo(ctx, ink) {
    ctx.save()
    ctx.translate(0, -6)
    for (let k = 0; k < 8; k++) {
      ctx.save()
      ctx.rotate((k * Math.PI) / 4)
      ctx.beginPath()
      ctx.moveTo(0, -14)
      ctx.quadraticCurveTo(17, -36, 0, -56)
      ctx.quadraticCurveTo(-17, -36, 0, -14)
      ctx.stroke()
      ctx.restore()
    }
    ctx.beginPath()
    ctx.arc(0, 0, 9, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = ink
    for (let k = 0; k < 8; k++) {
      const a = Math.PI / 8 + (k * Math.PI) / 4
      ctx.beginPath()
      ctx.arc(Math.sin(a) * 36, -Math.cos(a) * 36, 2.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  },
  bridge(ctx) {
    ctx.beginPath()
    ctx.moveTo(-74, -10)
    ctx.quadraticCurveTo(-60, -66, -44, -18)
    ctx.moveTo(40, -16)
    ctx.quadraticCurveTo(56, -76, 74, -10)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-80, 0)
    ctx.quadraticCurveTo(0, -24, 80, 0)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0, 20, 40, Math.PI, 0)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-80, 20)
    ctx.lineTo(80, 20)
    ctx.stroke()
    ctx.save()
    ctx.globalAlpha *= 0.5
    ctx.setLineDash([6, 7])
    ctx.beginPath()
    ctx.arc(0, 20, 40, 0, Math.PI)
    ctx.stroke()
    ctx.restore()
    waves(ctx, 58, -60, 60)
  },
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

// ───────────────────────── 墨色 ─────────────────────────

/**
 * 盖印：先在离屏层画好，打上纸纹缺墨（destination-out 细点 + 几团受力不均的淡斑），再按 blend 压到票面。
 * multiply = 墨渗进纸 / 照片；box 为版式坐标，scale = 出片倍率（离屏层按设备像素建）。
 */
function inked(
  ctx: Ctx,
  scale: number,
  box: readonly [number, number, number, number],
  seed: number,
  draw: (c: Ctx) => void,
  opts: {readonly wear?: number; readonly blend?: GlobalCompositeOperation; readonly alpha?: number} = {},
): void {
  const [x, y, w, h] = box
  const cv = document.createElement('canvas')
  cv.width = Math.max(1, Math.ceil(w * scale))
  cv.height = Math.max(1, Math.ceil(h * scale))
  const c = cv.getContext('2d')
  if (!c) return
  c.setTransform(scale, 0, 0, scale, -x * scale, -y * scale)
  draw(c)
  const wear = opts.wear ?? 1
  c.globalCompositeOperation = 'destination-out'
  const rnd = lcg(seed)
  const n = Math.round(((w * h) / 30) * wear)
  for (let i = 0; i < n; i++) {
    c.globalAlpha = 0.2 + rnd() * 0.8
    const s = 0.7 + rnd() * 2
    c.fillRect(x + rnd() * w, y + rnd() * h, s, s * (0.5 + rnd()))
  }
  for (let i = 0; i < Math.round(4 * wear); i++) {
    const cx = x + rnd() * w
    const cy = y + rnd() * h
    const r = 8 + rnd() * Math.min(w, h) * 0.3
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, r)
    g.addColorStop(0, `rgba(0,0,0,${(0.25 + rnd() * 0.3).toFixed(2)})`)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    c.globalAlpha = 1
    c.fillStyle = g
    c.fillRect(cx - r, cy - r, r * 2, r * 2)
  }
  ctx.save()
  ctx.globalCompositeOperation = opts.blend ?? 'multiply'
  ctx.globalAlpha = opts.alpha ?? 1
  ctx.drawImage(cv, x, y, w, h)
  ctx.restore()
  cv.width = 0
  cv.height = 0
}

/** 沿圆弧排字：top = 上弧（左→右，字头朝外），否则下弧（左→右，字头朝圆心外侧向上）。 */
function arcText(ctx: Ctx, text: string, r: number, spread: number, top: boolean): void {
  const chars = Array.from(text)
  const n = chars.length
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < n; i++) {
    const k = i - (n - 1) / 2
    ctx.save()
    if (top) {
      ctx.rotate(k * spread)
      ctx.fillText(chars[i]!, 0, -r)
    } else {
      ctx.rotate(-k * spread)
      ctx.fillText(chars[i]!, 0, r)
    }
    ctx.restore()
  }
}

// ───────────────────────── 印记 ─────────────────────────

/** 白文方印（朱底、纸色字，右起竖读两列）。 */
function drawChop(ctx: Ctx, x: number, y: number, s: number, text: string): void {
  const ch = Array.from(text).slice(0, 4)
  ctx.fillStyle = '#b8302a'
  rrect(ctx, x, y, s, s, s * 0.06)
  ctx.fill()
  ctx.fillStyle = '#f6ecd6'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const f = s * 0.4
  ctx.font = `900 ${f}px ${SERIF}`
  const col = [x + s * 0.73, x + s * 0.27]
  const row = [y + s * 0.28, y + s * 0.73]
  for (let i = 0; i < ch.length; i++) ctx.fillText(ch[i]!, col[Math.floor(i / 2)]!, row[i % 2]!)
  ctx.strokeStyle = '#f6ecd6'
  ctx.lineWidth = s * 0.035
  rrect(ctx, x + s * 0.07, y + s * 0.07, s * 0.86, s * 0.86, s * 0.03)
  ctx.stroke()
}

/** 日戳：双圈、上弧园名、中间横栏日期、下弧英文名、时刻；cancel = 右侧波浪注销线长度（0 = 不画）。 */
function drawPostmark(ctx: Ctx, cx: number, cy: number, r: number, at: Date, cancel: number): void {
  const ink = '#1d2a52'
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-7 * Math.PI) / 180)
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.7, 0, Math.PI * 2)
  ctx.stroke()
  ctx.font = `700 ${Math.round(r * 0.22)}px ${SERIF}`
  arcText(ctx, '兴安笑满天', r * 0.85, 0.34, true)
  ctx.font = `700 ${Math.round(r * 0.15)}px ${CAPS}`
  arcText(ctx, 'MERRYLAND', r * 0.84, 0.19, false)
  ctx.font = `${Math.round(r * 0.14)}px ${SANS}`
  ctx.fillText('★', -r * 0.84, 0)
  ctx.fillText('★', r * 0.84, 0)
  // 中间横栏
  const bw = r * 0.68
  const bh = r * 0.2
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(-bw * 0.94, -bh)
  ctx.lineTo(bw * 0.94, -bh)
  ctx.moveTo(-bw * 0.94, bh)
  ctx.lineTo(bw * 0.94, bh)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 ${Math.round(r * 0.18)}px ${NUM}`
  ctx.fillText(`${at.getFullYear()}.${pad2(at.getMonth() + 1)}.${pad2(at.getDate())}`, 0, 1)
  ctx.font = `700 ${Math.round(r * 0.15)}px ${NUM}`
  ctx.fillText(`${pad2(at.getHours())}·${pad2(at.getMinutes())}`, 0, -bh - r * 0.17)
  ctx.font = `700 ${Math.round(r * 0.14)}px ${SERIF}`
  ctx.fillText('游 园', 0, bh + r * 0.18)
  ctx.restore()
  if (cancel > 0) {
    ctx.save()
    ctx.strokeStyle = ink
    ctx.lineWidth = 2.2
    for (let k = -2; k <= 2; k++) {
      const y0 = cy + k * 13
      ctx.beginPath()
      for (let x = 0; x <= cancel; x += 3) {
        const px = cx + r + 10 + x
        const py = y0 + Math.sin(x / 9 + k * 0.6) * 4.2
        if (x === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}

/** 椭圆限定戳（皮索同框 / 气球放飞 / 玩法自定印记），蓝墨。 */
function drawLimitedStamp(ctx: Ctx, cx: number, cy: number, top: string, main: string, sub: string): void {
  const ink = '#1d4596'
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-5 * Math.PI) / 180)
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.ellipse(0, 0, 98, 46, 0, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1.3
  ctx.beginPath()
  ctx.ellipse(0, 0, 90, 38, 0, 0, Math.PI * 2)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  spacing(ctx, 3)
  ctx.font = `700 11px ${CAPS}`
  ctx.fillText(top, 2, -22)
  spacing(ctx, 1)
  fitFont(ctx, main, 900, 25, SERIF, 150, 14)
  ctx.fillText(main, 1, 1)
  spacing(ctx, 0)
  fitFont(ctx, sub, 600, 12, SANS, 120, 9)
  ctx.fillText(sub, 0, 23)
  ctx.restore()
}

// ───────────────────────── 机打日期（胶片相机日期背印） ─────────────────────────

const SEG: Readonly<Record<string, string>> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
}

function segPath(ctx: Ctx, x: number, y: number, w: number, h: number, on: string): void {
  const g = 2.6
  const m = h / 2
  const P: Readonly<Record<string, readonly [number, number, number, number]>> = {
    a: [g, 0, w - g, 0],
    b: [w, g, w, m - g],
    c: [w, m + g, w, h - g],
    d: [g, h, w - g, h],
    e: [0, m + g, 0, h - g],
    f: [0, g, 0, m - g],
    g: [g, m, w - g, m],
  }
  const sk = 0.16
  for (const s of on) {
    const [x0, y0, x1, y1] = P[s]!
    ctx.moveTo(x + x0 + (h - y0) * sk, y + y0)
    ctx.lineTo(x + x1 + (h - y1) * sk, y + y1)
  }
}

/** 右下角橙色机打日期 'YY MM DD（右对齐到 right，底边 bottom）。 */
function drawDateImprint(ctx: Ctx, scale: number, right: number, bottom: number, at: Date): void {
  const text = `'${pad2(at.getFullYear() % 100)} ${pad2(at.getMonth() + 1)} ${pad2(at.getDate())}`
  const dw = 15
  const dh = 28
  const adv = 23
  let width = 0
  for (const ch of text) width += ch === ' ' ? 13 : ch === "'" ? 10 : adv
  const x0 = right - width
  const y0 = bottom - dh
  const trace = () => {
    ctx.beginPath()
    let x = x0
    for (const ch of text) {
      if (ch === ' ') {
        x += 13
        continue
      }
      if (ch === "'") {
        ctx.moveTo(x + 4 + dh * 0.16, y0)
        ctx.lineTo(x + 2 + dh * 0.12, y0 + 8)
        x += 10
        continue
      }
      segPath(ctx, x, y0, dw, dh, SEG[ch] ?? '')
      x += adv
    }
  }
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = 'rgba(255, 92, 20, 0.85)'
  ctx.shadowBlur = 9 * scale
  ctx.strokeStyle = 'rgba(255, 128, 40, 0.92)'
  ctx.lineWidth = 4.4
  trace()
  ctx.stroke()
  ctx.shadowBlur = 0
  ctx.strokeStyle = 'rgba(255, 214, 150, 0.9)'
  ctx.lineWidth = 1.5
  trace()
  ctx.stroke()
  ctx.restore()
}

// ───────────────────────── 副券套色版画（桂林山水 + 片区地标） ─────────────────────────

/** 桂林石山剖面：顶点偏 lean、圆顶陡壁（超椭圆），叠加成一条山脊线。 */
type Peak = readonly [cx: number, r: number, h: number, lean: number]

function ridgeAt(peaks: readonly Peak[], u: number, w: number, h: number): number {
  let best = 0
  for (const [cx, r, ph, lean] of peaks) {
    const top = cx + lean * r
    const half = u < top ? r * (1 + lean) : r * (1 - lean)
    const t = Math.abs(u - top) / Math.max(1e-4, half)
    if (t >= 1) continue
    const y = ph * h * (1 - t ** 2.2) ** 0.8
    if (y > best) best = y
  }
  return best
}

function ridgePath(ctx: Ctx, x: number, w: number, h: number, base: number, peaks: readonly Peak[], drop = 0): void {
  ctx.moveTo(x - 2, base + 2)
  for (let px = 0; px <= w + 2; px += 2) {
    const r = ridgeAt(peaks, px / w, w, h)
    ctx.lineTo(x + px, r > drop ? base - r + drop : base + 2)
  }
  ctx.lineTo(x + w + 2, base + 2)
  ctx.closePath()
}

/** 刻线：山脊线下移 k·gap 的纸色细线（套色木刻的「留白刀痕」），裁在山体内。 */
function carve(
  ctx: Ctx,
  x: number,
  w: number,
  h: number,
  base: number,
  peaks: readonly Peak[],
  gap: number,
  n: number,
  color: string,
): void {
  ctx.save()
  ctx.beginPath()
  ridgePath(ctx, x, w, h, base, peaks)
  ctx.clip()
  ctx.strokeStyle = color
  for (let k = 1; k <= n; k++) {
    ctx.globalAlpha = 0.9 - k * 0.12
    ctx.lineWidth = Math.max(0.6, 1.8 - k * 0.22)
    ctx.beginPath()
    let pen = false
    for (let px = 0; px <= w; px += 2) {
      const r = ridgeAt(peaks, px / w, w, h)
      const yy = base - r + k * gap
      if (r > k * gap + 4) {
        if (pen) ctx.lineTo(x + px, yy)
        else ctx.moveTo(x + px, yy)
        pen = true
      } else pen = false
    }
    ctx.stroke()
  }
  ctx.restore()
}

const FAR_PEAKS: readonly Peak[] = [
  [0.07, 0.1, 0.4, 0.1],
  [0.25, 0.09, 0.52, -0.12],
  [0.41, 0.1, 0.34, 0],
  [0.6, 0.085, 0.5, 0.18],
  [0.79, 0.1, 0.36, -0.1],
  [0.95, 0.09, 0.46, 0],
]
const MID_PEAKS: readonly Peak[] = [
  [0.02, 0.15, 0.34, 0.22],
  [0.22, 0.1, 0.26, 0],
  [0.5, 0.12, 0.38, -0.16],
  [0.71, 0.08, 0.22, 0.1],
  [0.98, 0.15, 0.4, -0.2],
]
const NEAR_PEAKS: readonly Peak[] = [
  [-0.03, 0.14, 0.62, 0.3],
  [1.05, 0.11, 0.5, -0.25],
]

function drawEngraving(ctx: Ctx, x: number, y: number, w: number, h: number, land: MldZoneId): void {
  const navy = C.navy
  const paper = C.paper
  const horizon = y + h * 0.64
  const bank = y + h * 0.88
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.fillStyle = paper
  ctx.fillRect(x, y, w, h)
  // 天：顶部几道横刻线，向下渐疏渐淡
  ctx.strokeStyle = navy
  for (let k = 0; k < 9; k++) {
    const yy = y + 9 + k * (5 + k * 0.9)
    ctx.globalAlpha = 0.6 - k * 0.06
    ctx.lineWidth = 1.4 - k * 0.11
    ctx.beginPath()
    ctx.moveTo(x, yy)
    ctx.lineTo(x + w, yy)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  // 朱红日（套色）
  const sx = x + w * 0.66
  const sy = y + h * 0.2
  ctx.fillStyle = paper
  ctx.beginPath()
  ctx.arc(sx, sy, 31, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = C.red
  ctx.beginPath()
  ctx.arc(sx, sy, 25, 0, Math.PI * 2)
  ctx.fill()
  // 远山：淡藏青平涂
  ctx.beginPath()
  ridgePath(ctx, x, w, h, horizon - 4, FAR_PEAKS)
  ctx.fillStyle = 'rgba(29, 42, 82, 0.3)'
  ctx.fill()
  // 远近之间一道纸色云带
  const mist = ctx.createLinearGradient(0, horizon - h * 0.16, 0, horizon - 2)
  mist.addColorStop(0, 'rgba(245, 236, 214, 0)')
  mist.addColorStop(1, 'rgba(245, 236, 214, 0.95)')
  ctx.fillStyle = mist
  ctx.fillRect(x, horizon - h * 0.16, w, h * 0.16)
  // 中山：藏青实底 + 纸色刀痕
  ctx.beginPath()
  ridgePath(ctx, x, w, h, horizon, MID_PEAKS)
  ctx.fillStyle = navy
  ctx.fill()
  carve(ctx, x, w, h, horizon, MID_PEAKS, 6.5, 5, paper)
  // 漓江：纸色水面，倒影短刻线 + 远疏近密的波纹
  const rnd = lcg(731)
  ctx.strokeStyle = navy
  for (let yy = horizon + 5; yy < bank - 2; yy += 6) {
    const t = (yy - horizon) / (bank - horizon)
    ctx.lineWidth = 0.8 + t * 0.9
    ctx.beginPath()
    for (let px = 0; px < w; px += 3) {
      const reflect = ridgeAt(MID_PEAKS, px / w, w, h) * 0.55
      const inRef = yy - horizon < reflect
      const step = inRef ? 6 : 26 - t * 12
      if (rnd() < (inRef ? 0.7 : 0.18 + t * 0.3)) {
        const len = inRef ? 5 + rnd() * 6 : 6 + rnd() * 14
        ctx.moveTo(x + px, yy)
        ctx.lineTo(x + px + len, yy)
      }
      px += step
    }
    ctx.stroke()
  }
  // 日影：水里两三道朱红短线
  ctx.strokeStyle = C.red
  ctx.lineWidth = 2
  for (let k = 0; k < 3; k++) {
    const yy = horizon + 10 + k * 7
    const half = 13 - k * 4
    ctx.beginPath()
    ctx.moveTo(sx - half, yy)
    ctx.lineTo(sx + half, yy)
    ctx.stroke()
  }
  // 竹筏渔翁（斗笠、撑篙）
  const rx = x + w * 0.66
  const ry = horizon + (bank - horizon) * 0.62
  ctx.strokeStyle = navy
  ctx.fillStyle = navy
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(rx - 24, ry)
  ctx.lineTo(rx + 20, ry)
  ctx.stroke()
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(rx + 2, ry - 1)
  ctx.lineTo(rx + 4, ry - 14)
  ctx.moveTo(rx + 4, ry - 10)
  ctx.lineTo(rx - 18, ry + 10)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(rx - 5, ry - 15)
  ctx.lineTo(rx + 4, ry - 22)
  ctx.lineTo(rx + 13, ry - 15)
  ctx.closePath()
  ctx.fill()
  // 近岸石山：藏青实底框住两侧
  ctx.beginPath()
  ridgePath(ctx, x, w, h, bank, NEAR_PEAKS)
  ctx.fillStyle = navy
  ctx.fill()
  carve(ctx, x, w, h, bank, NEAR_PEAKS, 7, 6, paper)
  // 前岸
  ctx.beginPath()
  ctx.moveTo(x, bank + 4)
  for (let px = 0; px <= w; px += 12) ctx.lineTo(x + px, bank + Math.sin(px / 23) * 2.5)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x, y + h)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = paper
  ctx.globalAlpha = 0.6
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let px = 10; px < w; px += 15) {
    ctx.moveTo(x + px, bank + 14)
    ctx.lineTo(x + px + 8, bank + 14)
  }
  ctx.stroke()
  ctx.globalAlpha = 1
  // 片区地标立在岸上：纸色粗描做留白，再描藏青线
  ctx.save()
  ctx.translate(x + w * 0.34, bank - 0.6 * 52 + 3)
  ctx.scale(0.6, 0.6)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = paper
  ctx.lineWidth = 14
  GLYPH[land](ctx, paper)
  ctx.strokeStyle = navy
  ctx.lineWidth = 4
  GLYPH[land](ctx, C.red)
  ctx.restore()
  ctx.restore()
  // 双线外框
  ctx.strokeStyle = navy
  ctx.lineWidth = 2.4
  ctx.strokeRect(x, y, w, h)
  ctx.lineWidth = 0.9
  ctx.strokeRect(x + 5, y + 5, w - 10, h - 10)
}

/** 防伪细纹（正弦叠线，衬在编号后）。 */
function guilloche(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  ctx.save()
  ctx.strokeStyle = 'rgba(168, 130, 58, 0.42)'
  ctx.lineWidth = 0.8
  for (let k = 0; k < 9; k++) {
    ctx.beginPath()
    for (let i = 0; i <= w; i += 2) {
      const t = i / w
      const py = y + h / 2 + Math.sin(t * Math.PI * 6 + k * 0.7) * h * 0.32 + Math.sin(t * Math.PI * 2 + k) * h * 0.12
      if (i === 0) ctx.moveTo(x + i, py)
      else ctx.lineTo(x + i, py)
    }
    ctx.stroke()
  }
  ctx.restore()
}

// ───────────────────────── 票根 ─────────────────────────

function drawPhoto(ctx: Ctx, src: HTMLCanvasElement): void {
  const x = TICKET_PHOTO_X
  const y = TICKET_PHOTO_Y
  const w = TICKET_PHOTO_W
  const h = TICKET_PHOTO_H
  const sw = src.width || 1280
  const sh = src.height || 720
  const ar = w / h
  let sx = 0
  let sy = 0
  let cw = sw
  let ch = sh
  if (sw / sh > ar + 1e-3) {
    cw = Math.round(sh * ar)
    sx = Math.round((sw - cw) / 2)
  } else if (sw / sh < ar - 1e-3) {
    ch = Math.round(sw / ar)
    sy = Math.round((sh - ch) / 2)
  }
  ctx.drawImage(src, sx, sy, cw, ch, x, y, w, h)
  ctx.strokeStyle = 'rgba(28, 24, 18, 0.55)'
  ctx.lineWidth = 1
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
}

/** 照片右上竖排题款（纸色宋体 + 竖排英文）+ 题款下朱文方印。 */
function drawInscription(ctx: Ctx, scale: number, title: string, en: string): void {
  const chars = Array.from(title).slice(0, 8)
  const n = Math.max(1, chars.length)
  const size = Math.min(66, Math.floor(470 / n / 1.06))
  const x = TICKET_PHOTO_X + TICKET_PHOTO_W - 62
  const top = TICKET_PHOTO_Y + 56
  ctx.save()
  ctx.shadowColor = 'rgba(8, 12, 28, 0.5)'
  ctx.shadowBlur = 16 * scale
  ctx.shadowOffsetY = 2 * scale
  ctx.fillStyle = '#fbf3df'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `900 ${size}px ${SERIF}`
  for (let i = 0; i < n; i++) ctx.fillText(chars[i] ?? '', x, top + size * 0.52 + i * size * 1.06)
  if (en) {
    ctx.save()
    ctx.translate(x - size * 0.86, top + 4)
    ctx.rotate(Math.PI / 2)
    ctx.textAlign = 'left'
    ctx.globalAlpha = 0.88
    spacing(ctx, 5)
    ctx.font = `700 14px ${CAPS}`
    ctx.fillText(en.toUpperCase(), 0, 0)
    spacing(ctx, 0)
    ctx.restore()
  }
  ctx.restore()
  const s = Math.round(size * 0.92)
  inked(
    ctx,
    scale,
    [x - s / 2 - 4, top + n * size * 1.06 + 14, s + 8, s + 8],
    4417,
    c => drawChop(c, x - s / 2, top + n * size * 1.06 + 18, s, '笑满天印'),
    {
      wear: 0.6,
      blend: 'source-over',
      alpha: 0.94,
    },
  )
}

/**
 * 画票根：版式坐标恒为 TICKET_W × TICKET_H，scale > 1 整张按倍率出（photo/ticket.ts 超清出片），
 * sourceCanvas 已是照片比例（TICKET_PHOTO_W:H）时原样 1:1 贴入。
 */
export function drawTicketPostcard(
  sourceCanvas: HTMLCanvasElement,
  meta: TicketCaptureMeta,
  scale = 1,
): {canvas: HTMLCanvasElement; serial: string} {
  const W = TICKET_W
  const H = TICKET_H
  const M = TICKET_MARGIN
  const TX = TICKET_TEAR_X
  const out = document.createElement('canvas')
  out.width = Math.round(W * scale)
  out.height = Math.round(H * scale)
  const ctx = out.getContext('2d')
  if (!ctx) throw new Error('2d canvas unavailable')
  ctx.setTransform(out.width / W, 0, 0, out.height / H, 0, 0)
  ctx.imageSmoothingQuality = 'high'
  const at = new Date(typeof meta.at === 'number' && Number.isFinite(meta.at) ? meta.at : Date.now())
  const serial = typeof meta.no === 'number' && meta.no > 0 ? ticketSerial(meta.no) : nextVisitorSerial()
  const digits = serial.replace(/\D+/g, '')
  const land: MldZoneId = meta.land ?? 'gate'
  const seed = Number(digits) || 1

  // 台面：深藏青，中心略亮（像灯下拍的实物）
  const table = ctx.createRadialGradient(W * 0.42, H * 0.36, 60, W * 0.5, H * 0.5, W * 0.72)
  table.addColorStop(0, '#1b2a4f')
  table.addColorStop(1, C.table)
  ctx.fillStyle = table
  ctx.fillRect(0, 0, W, H)
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'
  ctx.shadowBlur = 24 * scale
  ctx.shadowOffsetY = 8 * scale
  rrect(ctx, M, M, W - M * 2, H - M * 2, 14)
  ctx.fillStyle = C.paper
  ctx.fill()
  ctx.restore()

  // 票纸：上亮下暗 + 纤维 + 四边微黄旧
  ctx.save()
  rrect(ctx, M, M, W - M * 2, H - M * 2, 14)
  ctx.clip()
  const grad = ctx.createLinearGradient(0, M, 0, H - M)
  grad.addColorStop(0, C.paperHi)
  grad.addColorStop(1, C.paper)
  ctx.fillStyle = grad
  ctx.fillRect(M, M, W - M * 2, H - M * 2)
  const rnd = lcg(19960701)
  for (let i = 0; i < 1800; i++) {
    const px = M + rnd() * (W - M * 2)
    const py = M + rnd() * (H - M * 2)
    const a = rnd() * Math.PI
    const l = 2 + rnd() * 7
    ctx.strokeStyle = rnd() < 0.5 ? 'rgba(120, 92, 52, 0.08)' : 'rgba(255, 252, 240, 0.35)'
    ctx.lineWidth = 0.8
    ctx.beginPath()
    ctx.moveTo(px, py)
    ctx.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l)
    ctx.stroke()
  }
  for (const [x0, y0, x1, y1] of [
    [M, 0, M + 46, 0],
    [W - M, 0, W - M - 46, 0],
    [0, M, 0, M + 40],
    [0, H - M, 0, H - M - 40],
  ] as const) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1)
    g.addColorStop(0, 'rgba(150, 108, 52, 0.14)')
    g.addColorStop(1, 'rgba(150, 108, 52, 0)')
    ctx.fillStyle = g
    ctx.fillRect(M, M, W - M * 2, H - M * 2)
  }
  ctx.restore()

  // 主票：照片 + 题款 + 机打日期
  drawPhoto(ctx, sourceCanvas)
  const title = (meta.title || meta.zoneName.split(' · ')[0] || '兴安笑满天').trim()
  drawInscription(ctx, scale, title, meta.zoneEn ?? '')
  drawDateImprint(ctx, scale, TICKET_PHOTO_X + TICKET_PHOTO_W - 30, TICKET_PHOTO_Y + TICKET_PHOTO_H - 28, at)

  // 照片下：一句话 + 英文名
  const line = meta.line ?? meta.wishText ?? null
  const say = line ? `“${line}”` : (meta.mascotBonus?.line ?? MOOD_LINE[meta.mood] ?? MOOD_LINE.off)
  const bx = TICKET_PHOTO_X + 2
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = C.ink
  spacing(ctx, 2)
  fitFont(ctx, say, 400, 30, SERIF, 880, 18)
  ctx.fillText(say, bx, 912)
  ctx.fillStyle = LAND_INK[land]
  spacing(ctx, 4)
  const en = `${(meta.zoneEn ?? 'Merryland').toUpperCase()}  ·  MERRYLAND GUILIN`
  fitFont(ctx, en, 700, 13, CAPS, 880, 10)
  ctx.fillText(en, bx + 2, 950)
  spacing(ctx, 0)

  const stampText = meta.stamp ?? meta.balloonStamp ?? null
  const special = meta.mascotBonus
    ? {top: 'PIXEL BONUS', main: '皮索同框', sub: meta.mascotBonus.poseLabel}
    : stampText
      ? {top: 'LIMITED', main: stampText, sub: `${pad2(at.getMonth() + 1)}.${pad2(at.getDate())} 限定`}
      : null
  if (special) {
    inked(
      ctx,
      scale,
      [1040, 846, 224, 120],
      seed + 11,
      c => drawLimitedStamp(c, 1152, 906, special.top, special.main, special.sub),
      {
        wear: 0.8,
      },
    )
  }

  // 撕线：打孔 + 上下半圆缺口（透出台面）
  ctx.fillStyle = C.table
  for (let y = M + 40; y <= H - M - 40; y += 20) {
    ctx.beginPath()
    ctx.arc(TX, y, 4.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(TX, M, 26, 0, Math.PI * 2)
  ctx.arc(TX, H - M, 26, 0, Math.PI * 2)
  ctx.fill()

  // 副券：套色版画 → 园名 → 入园纪念票 → 红编号（防伪细纹衬底）→ 集印
  const sx0 = TX + 28
  const sx1 = W - M - 26
  const sc = (sx0 + sx1) / 2
  const sw = sx1 - sx0
  drawEngraving(ctx, sx0, TICKET_PHOTO_Y, sw, 392, land)
  ctx.textAlign = 'center'
  ctx.fillStyle = C.navy
  spacing(ctx, 6)
  ctx.font = `900 44px ${SERIF}`
  ctx.fillText('兴安笑满天', sc + 3, 506)
  spacing(ctx, 5)
  ctx.fillStyle = C.brass
  ctx.font = `700 13px ${CAPS}`
  ctx.fillText('MERRYLAND · GUILIN', sc + 2, 538)
  spacing(ctx, 0)
  ctx.strokeStyle = C.rule
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(sx0 + 34, 566)
  ctx.lineTo(sc - 14, 566)
  ctx.moveTo(sc + 14, 566)
  ctx.lineTo(sx1 - 34, 566)
  ctx.stroke()
  ctx.fillStyle = C.brass
  ctx.beginPath()
  ctx.moveTo(sc, 560)
  ctx.lineTo(sc + 6, 566)
  ctx.lineTo(sc, 572)
  ctx.lineTo(sc - 6, 566)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = C.ink
  spacing(ctx, 10)
  ctx.font = `700 24px ${SERIF}`
  ctx.fillText('入园纪念票', sc + 5, 614)
  spacing(ctx, 0)
  guilloche(ctx, sx0 + 8, 636, sw - 16, 86)
  ctx.fillStyle = C.red
  ctx.font = `700 16px ${NUM}`
  const noW = ctx.measureText('No.').width
  ctx.font = `700 44px ${NUM}`
  spacing(ctx, 2)
  const numW = ctx.measureText(digits).width
  const nx = sc - (noW + 6 + numW) / 2
  ctx.textAlign = 'left'
  ctx.fillText(digits, nx + noW + 6, 696)
  spacing(ctx, 0)
  ctx.font = `700 16px ${NUM}`
  ctx.fillText('No.', nx, 696)
  const got = meta.stampsGot
  const total = meta.stampsTotal
  if (typeof got === 'number' && typeof total === 'number' && total > 0) {
    ctx.textAlign = 'center'
    ctx.fillStyle = C.muted
    spacing(ctx, 3)
    ctx.font = `600 15px ${SANS}`
    ctx.fillText(`集印 ${got} / ${total}`, sc + 2, 756)
    spacing(ctx, 0)
  }

  // 日戳骑撕线盖下（压到照片角与副券），右侧波浪注销线
  inked(
    ctx,
    scale,
    [TX - 62, 796, sx1 - TX + 60, 152],
    seed,
    c => drawPostmark(c, TX + 14, 870, 64, at, sx1 - TX - 92),
    {wear: 1},
  )

  return {canvas: out, serial}
}

function ticketResult(url: string, serial: string, ext: 'png' | 'jpg'): TicketCaptureResult {
  return {
    dataUrl: url,
    serial,
    download() {
      const a = document.createElement('a')
      a.href = url
      a.download = `笑满天票根-${serial.replace(/[^0-9A-Za-z]+/g, '')}.${ext}`
      document.body.appendChild(a)
      a.click()
      a.remove()
    },
  }
}

/** 旧路径兜底：直接截实时画布（1×，PNG data URL）。 */
export function renderTicketPostcard(sourceCanvas: HTMLCanvasElement, meta: TicketCaptureMeta): TicketCaptureResult {
  const {canvas, serial} = drawTicketPostcard(sourceCanvas, meta)
  try {
    return ticketResult(canvas.toDataURL('image/png'), serial, 'png')
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

function dataUrlBlob(url: string, type: string): Blob {
  const bin = atob(url.slice(url.indexOf(',') + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], {type})
}

/**
 * 超清票根：整张按 scale 出、JPEG 编码成 blob URL（不常驻 base64 串，省内存）；画完立即释放中间画布。
 * 编码用同步 toDataURL：Chrome 的 toBlob 走空闲任务，园区每帧在渲染时要排 1–2 s；同步编码只占几十毫秒。
 * dataUrl 字段即 blob URL，调用方不再展示时 URL.revokeObjectURL。
 */
export async function renderTicketPostcardHd(
  sourceCanvas: HTMLCanvasElement,
  meta: TicketCaptureMeta,
  scale: number,
  quality = 0.93,
): Promise<TicketCaptureResult> {
  const {canvas, serial} = drawTicketPostcard(sourceCanvas, meta, scale)
  try {
    const url = canvas.toDataURL('image/jpeg', quality)
    if (!url.startsWith('data:image/jpeg')) throw new Error('ticket encode failed')
    return ticketResult(URL.createObjectURL(dataUrlBlob(url, 'image/jpeg')), serial, 'jpg')
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
