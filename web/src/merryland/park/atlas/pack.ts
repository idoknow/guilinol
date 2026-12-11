/**
 * 招牌图集确定性 shelf 装箱与文案校验（L0 纯模块，零 THREE / DOM）。
 * - 实现 types.ts 的 AtlasPacker：按高度降序、同高按 key 字典序排序，Best-Width-Fit shelf 分配归一化矩形。
 * - 放不下时抛出 AtlasOverflowError 并给出缺口面积（像素²）。
 * - validateSignText 拒绝「桂林 OL」「桂林OL」「GLOL」等自造文案（大小写 / 空格 / 全角不敏感）。
 */
import type { AtlasPacker, AtlasRect, SignSpec } from '../core/types.ts'

export interface SignTextViolation {
  readonly key: string
  readonly lineIndex: number
  readonly text: string
  readonly matched: string
}

export interface PackAtlasOptions {
  /** 矩形间像素留白（默认 0）。 */
  readonly padding?: number
}

/** 装箱溢出错误：附带缺口面积与未装入清单。 */
export class AtlasOverflowError extends Error {
  /** 扩展图集至能完整装入当前 shelf 布局所需的缺口面积（像素²）。 */
  readonly deficitArea: number
  /** 未能装入的招牌总面积（像素²）。 */
  readonly unplacedArea: number
  /** 未能装入的招牌 key 列表。 */
  readonly unplacedKeys: readonly string[]

  constructor(
    deficitArea: number,
    unplacedArea: number,
    unplacedKeys: readonly string[],
    size: readonly [number, number],
  ) {
    const preview = unplacedKeys.slice(0, 5).join(', ') + (unplacedKeys.length > 5 ? '…' : '')
    super(
      `招牌图集 ${size[0]}×${size[1]} 装不下 ${unplacedKeys.length} 项（缺口面积 ${deficitArea} px²，未装入面积 ${unplacedArea} px²）：${preview}`,
    )
    this.name = 'AtlasOverflowError'
    this.deficitArea = deficitArea
    this.unplacedArea = unplacedArea
    this.unplacedKeys = unplacedKeys
  }
}

const FORBIDDEN_PATTERNS: ReadonlyArray<{ readonly label: string; readonly re: RegExp }> = [
  { label: '桂林OL', re: /桂\s*林[\s\-_·•./]*o\s*l(?![a-z])/i },
  { label: '桂林Online', re: /桂\s*林[\s\-_·•./]*(?:online|在\s*线)/i },
  { label: 'Guilin OL', re: /(?<![a-z])guilin[\s\-_·•./]*(?:o\s*l|online)(?![a-z])/i },
  { label: 'GLOL', re: /(?<![a-z])g[\s\-_·•./]*l[\s\-_·•./]*o[\s\-_·•./]*l(?![a-z])/i },
]

/** 扫描招牌文案中的禁用自造字样（大小写、空格、连字符、全角不敏感，避免误杀正常英文词）。 */
export function findForbiddenSignText(signs: readonly SignSpec[]): readonly SignTextViolation[] {
  const out: SignTextViolation[] = []
  for (const sign of signs) {
    for (let i = 0; i < sign.lines.length; i++) {
      const raw = sign.lines[i].text
      const norm = raw.normalize('NFKC')
      for (const pat of FORBIDDEN_PATTERNS) {
        if (pat.re.test(norm)) {
          out.push({ key: sign.key, lineIndex: i, text: raw, matched: pat.label })
          break
        }
      }
    }
  }
  return out
}

/** 校验招牌文案（红线 1）：命中「桂林 OL」「桂林OL」「GLOL」等自造文案即抛错。 */
export function validateSignText(signs: readonly SignSpec[]): void {
  const bad = findForbiddenSignText(signs)
  if (!bad.length) return
  const detail = bad
    .slice(0, 5)
    .map(v => `${v.key}[${v.lineIndex}]="${v.text}"(${v.matched})`)
    .join('; ')
  throw new Error(`招牌文案命中禁用自造字样（共 ${bad.length} 处）：${detail}${bad.length > 5 ? '…' : ''}`)
}

interface Shelf {
  readonly y: number
  readonly h: number
  x: number
}

/**
 * 确定性 shelf 装箱（兼容 AtlasPacker）：
 * 1. 先执行文案校验、尺寸与 key 唯一性检查；
 * 2. 按高度降序、同高按 key 码点字典序排序（与输入顺序无关）；
 * 3. Best-Width-Fit shelf 分配归一化矩形，放不下时抛 AtlasOverflowError 并给出缺口面积。
 */
export function packAtlas(
  signs: readonly SignSpec[],
  size: readonly [number, number],
  opts: PackAtlasOptions = {},
): ReadonlyMap<string, AtlasRect> {
  const [W, H] = size
  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0) {
    throw new RangeError(`图集尺寸无效：${W}×${H}`)
  }
  const pad = opts.padding ?? 0
  if (!Number.isFinite(pad) || pad < 0) {
    throw new RangeError(`图集留白无效：${pad}`)
  }

  validateSignText(signs)

  const seenKeys = new Set<string>()
  for (const s of signs) {
    if (seenKeys.has(s.key)) throw new Error(`招牌 key 重复：${s.key}`)
    seenKeys.add(s.key)
    const [w, h] = s.px
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      throw new RangeError(`招牌 ${s.key} 像素尺寸无效：${w}×${h}`)
    }
  }

  const ordered = [...signs].sort((a, b) => {
    const dh = b.px[1] - a.px[1]
    if (dh !== 0) return dh
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  })

  const rects = new Map<string, AtlasRect>()
  const shelves: Shelf[] = []
  const unplacedKeys: string[] = []
  let unplacedArea = 0
  let cursorY = 0
  let maxW = W

  for (const s of ordered) {
    const [w, h] = s.px
    if (w > W) {
      maxW = Math.max(maxW, w)
      const y = shelves.length === 0 ? 0 : cursorY + pad
      shelves.push({ y, h, x: w })
      cursorY = y + h
      unplacedKeys.push(s.key)
      unplacedArea += w * h
      continue
    }

    // 在可容纳的已有货架里取剩余宽度最小者，其次高度浪费最小、序号最小，严格确定性。
    let bestIdx = -1
    let bestRemW = Infinity
    let bestWasteH = Infinity
    for (let i = 0; i < shelves.length; i++) {
      const sh = shelves[i]
      if (sh.h < h) continue
      const nextX = sh.x + pad
      const remW = W - (nextX + w)
      if (remW < 0) continue
      const wasteH = sh.h - h
      if (remW < bestRemW || (remW === bestRemW && wasteH < bestWasteH)) {
        bestIdx = i
        bestRemW = remW
        bestWasteH = wasteH
      }
    }

    if (bestIdx !== -1) {
      const sh = shelves[bestIdx]
      const x = sh.x + pad
      sh.x = x + w
      if (sh.y + h <= H) {
        rects.set(s.key, { u0: x / W, v0: sh.y / H, u1: (x + w) / W, v1: (sh.y + h) / H })
      } else {
        unplacedKeys.push(s.key)
        unplacedArea += w * h
      }
    } else {
      const y = shelves.length === 0 ? 0 : cursorY + pad
      shelves.push({ y, h, x: w })
      cursorY = y + h
      if (y + h <= H) {
        rects.set(s.key, { u0: 0, v0: y / H, u1: w / W, v1: (y + h) / H })
      } else {
        unplacedKeys.push(s.key)
        unplacedArea += w * h
      }
    }
  }

  if (unplacedKeys.length > 0) {
    const neededH = Math.max(H, cursorY)
    const deficitArea = Math.ceil(Math.max(1, maxW * neededH - W * H))
    throw new AtlasOverflowError(deficitArea, Math.ceil(unplacedArea), unplacedKeys, size)
  }

  return rects
}

// 编译期校验 packAtlas 与 types.ts 的 AtlasPacker 接口一致。
export const atlasPacker: AtlasPacker = packAtlas
