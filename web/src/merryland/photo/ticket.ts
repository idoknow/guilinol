/**
 * 拍票根（12-09）：快门反馈 → 人像机位（portrait.ts）→ 离屏超清出片 + 景深弥散图（lens.ts）→ 冲印调色（grade.ts）
 * → 登记票根簿（编号 / 时刻）→ 合成横版超清票根（整张 ×scale，JPEG blob）。
 * 出片失败（显存 / 上下文）回落「截实时画布」票根，保证一定有照片。blob URL 归调用方（票根相册）管、不再在这里回收。
 */
import * as THREE from 'three'
import type {ParkScene} from '../park/index.ts'
import {renderTicketPostcardHd, type TicketCaptureMeta, type TicketCaptureResult} from '../park/play/ticket-postcard.ts'
import {shutterFeedback} from './feedback.ts'
import {releaseCanvas, shootPhoto, type PhotoStats} from './shoot.ts'
import {filmGrade} from './grade.ts'
import {photoFullHold} from './hold.ts'
import {applyLens, cocMap} from './lens.ts'
import {frameFixed, framePortrait, type PortraitMode} from './portrait.ts'
import type {TicketFrame} from './ticket-api.ts'

export interface TicketShotOptions {
  readonly renderer: THREE.WebGLRenderer
  readonly park: ParkScene
  readonly meta: TicketCaptureMeta
  /** 园区仍在（出片前后各查一次；离园了就作废）。 */
  readonly alive: () => boolean
  /** 超清出片失败时的截屏票根（meta 已并入票根簿编号）。 */
  readonly fallback: (meta: TicketCaptureMeta) => TicketCaptureResult | null
  /** 玩法指定的固定机位（合影打卡）；缺省 = 人像机位。 */
  readonly frame?: TicketFrame
  /** 照片到手、画票根前登记票根簿；返回编号与时刻写进票面，null = 不记（仍出票）。 */
  readonly record?: () => {readonly no: number; readonly at: number} | null
}

let busy = false

const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()))
const afterPaint = () => new Promise<void>(r => setTimeout(r, 0))

type DevStats = PhotoStats & {
  waitMs: number
  gradeMs: number
  encodeMs: number
  totalMs: number
  portrait: PortraitMode
  lens: boolean
}
interface DevShot {
  readonly w: number
  readonly h: number
  readonly stats: DevStats
  /** 按需导出原始照片（PNG blob URL）；不在快门里编码，免得挤占出片计时。 */
  raw(): Promise<string | null>
}

/** DEV：最近一张的原始照片与出片统计，验收脚本读；换下一张时释放上一张的画布。 */
function exposeDev(canvas: HTMLCanvasElement, stats: DevStats): void {
  const g = globalThis as {__mldPhotoLast?: DevShot & {drop?: () => void}}
  g.__mldPhotoLast?.drop?.()
  g.__mldPhotoLast = {
    w: canvas.width,
    h: canvas.height,
    stats,
    raw: () => new Promise(r => canvas.toBlob(b => r(b ? URL.createObjectURL(b) : null), 'image/png')),
    drop: () => releaseCanvas(canvas),
  }
}

export function ticketBusy(): boolean {
  return busy
}

export async function takeTicketPhoto(o: TicketShotOptions): Promise<TicketCaptureResult | null> {
  if (busy) return null
  busy = true
  const t0 = performance.now()
  const fb = shutterFeedback()
  // 先暂停自适应（像素比还给宿主）再等一帧：屏幕上停留的是完整画面，出片那段主线程占用期间不闪
  o.park.pauseAdaptive()
  // 人群名额本帧起按满档（photo/hold.ts）：下一帧主循环步进人群时生效，出完片立刻还原
  photoFullHold.on = true
  let paused = true
  let meta: TicketCaptureMeta | null = null
  const stamped = (): TicketCaptureMeta => {
    if (meta) return meta
    const r = o.record?.() ?? null
    meta = r ? {...o.meta, no: r.no, at: r.at} : o.meta
    return meta
  }
  try {
    await nextFrame()
    await afterPaint()
    if (!o.alive()) return null
    const t1 = performance.now()
    // 人像机位：转身面向镜头挥手、平视长焦（photo/portrait.ts），出片后同一段同步代码里还原
    const view = o.renderer.getSize(new THREE.Vector2())
    const pose = o.frame ? frameFixed(o.park, view, o.frame) : framePortrait(o.park, view)
    let shot: ReturnType<typeof shootPhoto>
    let coc: ReturnType<typeof cocMap> = null
    try {
      shot = shootPhoto(o.renderer, o.park)
      // 景深弥散图：同机位同取景再画一遍深度（人像机位还在）
      if (shot && pose.focus > 0) coc = cocMap(o.renderer, o.park, shot.plan, view, pose.focus)
    } finally {
      pose.restore()
    }
    o.park.resumeAdaptive()
    photoFullHold.on = false
    paused = false
    if (!shot) return o.alive() ? o.fallback(stamped()) : null
    let dev = false
    try {
      const tg = performance.now()
      const m = stamped()
      const lens = coc ? applyLens(shot.canvas, coc) : false
      filmGrade(shot.canvas, (m.no ?? 1) + 7)
      const t2 = performance.now()
      const res = await renderTicketPostcardHd(shot.canvas, m, shot.plan.scale)
      if (import.meta.env?.DEV) {
        dev = true
        const t3 = performance.now()
        exposeDev(shot.canvas, {
          ...shot.stats,
          waitMs: Math.round(t1 - t0),
          gradeMs: Math.round(t2 - tg),
          encodeMs: Math.round(t3 - t2),
          portrait: pose.mode,
          lens,
          totalMs: Math.round(t3 - t0),
        })
      }
      if (!o.alive()) {
        URL.revokeObjectURL(res.dataUrl)
        return null
      }
      return res
    } finally {
      if (!dev) releaseCanvas(shot.canvas)
    }
  } catch (err) {
    console.warn('Merryland HD ticket failed, falling back', err)
    return o.alive() ? o.fallback(stamped()) : null
  } finally {
    if (paused) o.park.resumeAdaptive()
    photoFullHold.on = false
    fb.done()
    busy = false
  }
}
