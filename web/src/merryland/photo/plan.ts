/**
 * 拍票根超高画质出片 · 纯逻辑（12-09）：取景框、出片分辨率档位、离屏分块。
 *
 * - 取景 = 实时画面正中按票根照片比例（1312:796，横版）裁出的那一块，竖直视角与屏幕一致；
 * - 分辨率按档位出：2.25×（照片 2952×1791，整张票根 4050×2250）→ 显存不够降 1.5× → 再不够 1×；
 *   各档照片落在票根上都是整像素、1:1 贴入，不再缩放；
 * - 离屏 RT 按 ≤ TILE_MAX 的块分块渲染（相机 setViewOffset），单块 MSAA 显存封顶，与出片分辨率无关。
 */

/** 横版票根版式（ticket-postcard.ts，1× 坐标）：整张 1800×1000；外沿 22 为深藏青台面。 */
export const TICKET_W = 1800
export const TICKET_H = 1000
export const TICKET_MARGIN = 22
/** 主票 / 副券撕线 x。 */
export const TICKET_TEAR_X = 1392
/** 照片区（主票左上起）。 */
export const TICKET_PHOTO_X = 52
export const TICKET_PHOTO_Y = 52
export const TICKET_PHOTO_W = 1312
export const TICKET_PHOTO_H = 796
export const TICKET_PHOTO_ASPECT = TICKET_PHOTO_W / TICKET_PHOTO_H

/** 票根整体缩放基准；出片档位系数乘在它上面。 */
export const POSTCARD_SCALE = 1
/** 出片档位：先 2.25×，显存 / 分配失败依次降。 */
export const PHOTO_LEVELS = [2.25, 1.5, 1] as const
export type PhotoLevel = (typeof PHOTO_LEVELS)[number]
/** 单块离屏 RT 边长上限（px）：MSAA 4× 时单块显存 ≈ 1024² × (4 + 4) × 4 + 1024² × 4 ≈ 36 MB。 */
export const TILE_MAX = 1024

export interface CropRect {
  /** CSS 像素：实时画面里的取景框（setViewOffset 的 fullWidth / fullHeight 用画面 CSS 尺寸）。 */
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface PhotoTile {
  /** 出片像素坐标（左上为原点，y 向下）；w / h = 该块实际落在照片内的部分（末行 / 末列可能比块小）。 */
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** 等大分块：每块 tw × th（单张离屏 RT 复用），末行 / 末列只取照片内部分。 */
export interface TileGrid {
  readonly tw: number
  readonly th: number
  readonly tiles: readonly PhotoTile[]
}

export interface PhotoPlan {
  readonly level: PhotoLevel
  /** 票根整体缩放（版式坐标 × scale = 输出像素）。 */
  readonly scale: number
  readonly outW: number
  readonly outH: number
  readonly crop: CropRect
  readonly grid: TileGrid
}

/** 实时画面（CSS 尺寸）正中按票根照片比例裁出的取景框。 */
export function cropFor(viewW: number, viewH: number, aspect = TICKET_PHOTO_ASPECT): CropRect {
  const vw = Math.max(1, viewW)
  const vh = Math.max(1, viewH)
  if (vw / vh > aspect) {
    const w = vh * aspect
    return {x: (vw - w) / 2, y: 0, w, h: vh}
  }
  const h = vw / aspect
  return {x: 0, y: (vh - h) / 2, w: vw, h}
}

/** 分成 ≤ max 的等大块，行优先。 */
export function splitTiles(outW: number, outH: number, max = TILE_MAX): TileGrid {
  const cols = Math.max(1, Math.ceil(outW / max))
  const rows = Math.max(1, Math.ceil(outH / max))
  const tw = Math.ceil(outW / cols)
  const th = Math.ceil(outH / rows)
  const tiles: PhotoTile[] = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * tw
      const y = j * th
      if (x < outW && y < outH) tiles.push({x, y, w: Math.min(tw, outW - x), h: Math.min(th, outH - y)})
    }
  }
  return {tw, th, tiles}
}

export function planPhoto(viewW: number, viewH: number, level: PhotoLevel, tileMax = TILE_MAX): PhotoPlan {
  const scale = POSTCARD_SCALE * level
  const outW = Math.round(TICKET_PHOTO_W * scale)
  const outH = Math.round(TICKET_PHOTO_H * scale)
  return {level, scale, outW, outH, crop: cropFor(viewW, viewH), grid: splitTiles(outW, outH, tileMax)}
}

/**
 * 起始档位：已知设备内存小（navigator.deviceMemory，GB；iOS 无此字段 = 不降）直接从低档起，
 * 再按 GPU 能力（单块边长、最大 MSAA）兜底。返回 PHOTO_LEVELS 里的下标。
 */
export function startLevelIndex(deviceMemoryGb: number | undefined): number {
  if (typeof deviceMemoryGb !== 'number' || !Number.isFinite(deviceMemoryGb) || deviceMemoryGb <= 0) return 0
  if (deviceMemoryGb <= 1) return 2
  if (deviceMemoryGb <= 2) return 1
  return 0
}

/** 预估单块离屏显存（字节）：MSAA 颜色 + 深度各 samples 份，外加单采样解析贴图。 */
export function tileBytes(w: number, h: number, samples: number): number {
  const px = w * h
  return px * 8 * Math.max(1, samples) + px * 4
}

/**
 * 票根人像机位（photo/portrait.ts）：人从头到脚入画、地标压在身后的平视长焦。
 * 理想距离下照片竖直视角 PORTRAIT.fov；前方被挡就近站，视角放宽保持人在画里一样大，近到 minD 以内放弃换机位。
 */
export const PORTRAIT = {
  /** 理想照片竖直视角（度）。 */
  fov: 30,
  /** 人高占照片高度。 */
  fill: 0.5,
  /** 机位高度（脚底以上，米）：略低于胸口，微仰。 */
  eye: 0.95,
  /** 脚底落在照片自上而下的比例。 */
  feetAt: 0.86,
  /** 人站在照片自左而右的比例（三分线略内，右侧留给竖排题款）。 */
  x: 0.42,
  /** 人高（含发型，米）。 */
  h: 1.78,
  /** 最近机位（米）。 */
  minD: 2.6,
} as const

export interface PortraitAim {
  /** 机位到人的水平距离（米）。 */
  readonly d: number
  /** 照片竖直视角（弧度）。 */
  readonly fov: number
  /** 相机俯仰（弧度，正 = 仰；YXZ 的 rotation.x）。 */
  readonly pitch: number
  /** 相机相对「正对人」的偏航（弧度，负 = 右转 → 人落在左侧 PORTRAIT.x）。 */
  readonly yaw: number
}

/** 理想机位距离（米）。 */
export function portraitIdeal(): number {
  return PORTRAIT.h / PORTRAIT.fill / (2 * Math.tan((PORTRAIT.fov * Math.PI) / 360))
}

/** free = 人前方可站的最远距离（米）；不够 minD 返回 null（不换机位）。 */
export function portraitAim(free: number): PortraitAim | null {
  const ideal = portraitIdeal()
  const d = Math.min(ideal, free)
  if (!Number.isFinite(d) || d < PORTRAIT.minD) return null
  const span = PORTRAIT.h / PORTRAIT.fill
  const fov = 2 * Math.atan(span / (2 * d))
  const t = Math.tan(fov / 2)
  // 脚底 NDC y = 1 − 2·feetAt：tan(脚底仰角 − pitch) = y·t
  const pitch = Math.atan(-PORTRAIT.eye / d) + Math.atan((2 * PORTRAIT.feetAt - 1) * t)
  const yaw = -Math.atan((1 - 2 * PORTRAIT.x) * t * TICKET_PHOTO_ASPECT)
  return {d, fov, pitch, yaw}
}

/** 全画面竖直视角（弧度）：取景框只占画面高 cropH / viewH，要让取景框里正好是 photoFov。 */
export function viewFovFor(photoFov: number, viewH: number, cropH: number): number {
  const f = Math.min(1, Math.max(1e-3, cropH / Math.max(1, viewH)))
  return 2 * Math.atan(Math.tan(photoFov / 2) / f)
}
