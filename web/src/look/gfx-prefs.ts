// 玩家画质设置（IDOK-1173）：一键预设（极速 / 流畅 / 均衡 / 精细）+ 逐项微调，任何一项改动后预设变成「自定义」。
// 存在 localStorage['glol.gfx-prefs']；没存过时按当前光影档位（glol.gfx）推出等价预设，老玩家进来画面不变。
// 渲染端各系统只读 gfxPrefs()，改动经 setGfxPrefs / applyGfxPreset 写入并广播 'glol:gfx-prefs'。
// 视野半径仍归 render-range 的 rangeStore 所有，这里只存「渲染距离」的选择，由 main.ts 注册的桥接写回去。
import {isStrictMobileDevice} from '../render-config'
import type {Tier} from './gfx-state'

export type GfxPreset = 'speed' | 'smooth' | 'balanced' | 'fine' | 'custom'
export type TwoStep = 'balanced' | 'fine'
export type CloudQuality = 'simple' | 'balanced' | 'fine'
export type FpsCap = 0 | 30 | 60 | 120

export interface GfxPrefs {
  preset: GfxPreset
  /** 渲染端底层光影档（环境遮蔽、半分辨率 AO、高画质特效包）。 */
  tier: Tier
  /** 画面内部分辨率占屏幕上限的比例，0.5–1。 */
  renderScale: number
  /** 视野半径（米），写回 rangeStore。 */
  renderRadius: number
  /** 街区小物件显示距离倍率，0.5–1.5。 */
  detailDistance: number
  /** 花草树木加载距离倍率，0.4–1.2。 */
  vegetationDistance: number
  shadows: boolean
  shadowQuality: TwoStep
  /** 阴影覆盖范围（米），40–300。 */
  shadowDistance: number
  reflections: boolean
  reflectionQuality: TwoStep
  clouds: CloudQuality
  godrays: boolean
  /** 曝光倍率，0.6–1.4。 */
  brightness: number
  antialias: boolean
  fpsCap: FpsCap
  bloom: boolean
  vignette: boolean
  grain: boolean
  /** 高速移动时的速度线强度，0–1。 */
  speedFx: number
}

export const GFX_PRESETS: readonly {id: Exclude<GfxPreset, 'custom'>; label: string; hint: string}[] = [
  {id: 'speed', label: '极速', hint: '最省电，老手机也顺'},
  {id: 'smooth', label: '流畅', hint: '手机默认，关掉光影后期'},
  {id: 'balanced', label: '均衡', hint: '电脑默认，阴影与后期全开'},
  {id: 'fine', label: '精细', hint: '柔和阴影、阳光光束与远景'},
]

export const RANGE = {
  renderScale: [0.5, 1],
  detailDistance: [0.5, 1.5],
  vegetationDistance: [0.4, 1.2],
  shadowDistance: [40, 300],
  brightness: [0.6, 1.4],
  speedFx: [0, 1],
} as const

const KEY = 'glol.gfx-prefs'
export const GFX_PREFS_EVENT = 'glol:gfx-prefs'

export function presetValues(
  id: Exclude<GfxPreset, 'custom'>,
  mobile = isStrictMobileDevice(),
): Omit<GfxPrefs, 'preset'> {
  const base = {
    renderScale: 1,
    detailDistance: 1,
    vegetationDistance: 1,
    shadowQuality: 'balanced' as TwoStep,
    shadowDistance: 150,
    reflectionQuality: 'balanced' as TwoStep,
    brightness: 1,
    fpsCap: 0 as FpsCap,
  }
  switch (id) {
    case 'speed':
      return {
        ...base,
        tier: 'low',
        renderScale: 0.7,
        renderRadius: 256,
        detailDistance: 0.6,
        vegetationDistance: 0.5,
        shadows: false,
        shadowDistance: 100,
        reflections: false,
        clouds: 'simple',
        godrays: false,
        antialias: false,
        bloom: false,
        vignette: false,
        grain: false,
        speedFx: 0,
      }
    case 'smooth':
      return {
        ...base,
        tier: 'low',
        renderRadius: mobile ? 256 : 320,
        shadows: false,
        reflections: !mobile,
        clouds: 'fine',
        godrays: false,
        antialias: false,
        bloom: false,
        vignette: false,
        grain: false,
        speedFx: 0,
      }
    case 'balanced':
      return {
        ...base,
        tier: 'mid',
        renderRadius: 480,
        shadows: true,
        reflections: true,
        clouds: 'fine',
        godrays: false,
        antialias: true,
        bloom: true,
        vignette: true,
        grain: true,
        speedFx: 1,
      }
    case 'fine':
      return {
        ...base,
        tier: 'high',
        renderRadius: 960,
        detailDistance: 1.3,
        vegetationDistance: 1.15,
        shadows: true,
        shadowQuality: 'fine',
        shadowDistance: 200,
        reflections: true,
        reflectionQuality: 'fine',
        clouds: 'fine',
        godrays: true,
        antialias: true,
        bloom: true,
        vignette: true,
        grain: true,
        speedFx: 1,
      }
  }
}

const TIER_PRESET: Record<Tier, Exclude<GfxPreset, 'custom'>> = {low: 'smooth', mid: 'balanced', high: 'fine'}

const clamp = (value: unknown, [min, max]: readonly [number, number], fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
const pick = <T extends string | number>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback
const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback)

function storedTier(): Tier {
  try {
    const raw = localStorage.getItem('glol.gfx')
    if (raw === 'low' || raw === 'mid' || raw === 'high') return raw
  } catch {
    /* private mode */
  }
  return isStrictMobileDevice() ? 'low' : 'mid'
}

function storedRadius(fallback: number) {
  try {
    const raw = JSON.parse(localStorage.getItem('glol.render-range') ?? 'null') as {radius?: unknown} | null
    if (raw && typeof raw.radius === 'number' && Number.isFinite(raw.radius)) return raw.radius
  } catch {
    /* corrupt */
  }
  return fallback
}

function storedClouds(): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem('glol.prefs') ?? '{}') as {realWorld?: {clouds3d?: unknown}}
    if (typeof raw?.realWorld?.clouds3d === 'boolean') return raw.realWorld.clouds3d
  } catch {
    /* corrupt */
  }
  return true
}

/** 没存过：按现在的档位推出预设，半径与云沿用老设置，画面与改版前一致。 */
function migrated(): GfxPrefs {
  const tier = storedTier()
  const preset = TIER_PRESET[tier]
  const values = presetValues(preset)
  return {
    ...values,
    preset,
    tier,
    renderRadius: storedRadius(isStrictMobileDevice() ? 256 : 480),
    clouds: storedClouds() ? 'fine' : 'simple',
    reflections: !(isStrictMobileDevice() && tier === 'low'),
  }
}

function normalize(raw: Partial<GfxPrefs> | null, fallback: GfxPrefs): GfxPrefs {
  if (!raw || typeof raw !== 'object') return fallback
  return {
    preset: pick(raw.preset, ['speed', 'smooth', 'balanced', 'fine', 'custom'] as const, fallback.preset),
    tier: pick(raw.tier, ['low', 'mid', 'high'] as const, fallback.tier),
    renderScale: clamp(raw.renderScale, RANGE.renderScale, fallback.renderScale),
    renderRadius: clamp(raw.renderRadius, [192, 1600], fallback.renderRadius),
    detailDistance: clamp(raw.detailDistance, RANGE.detailDistance, fallback.detailDistance),
    vegetationDistance: clamp(raw.vegetationDistance, RANGE.vegetationDistance, fallback.vegetationDistance),
    shadows: bool(raw.shadows, fallback.shadows),
    shadowQuality: pick(raw.shadowQuality, ['balanced', 'fine'] as const, fallback.shadowQuality),
    shadowDistance: clamp(raw.shadowDistance, RANGE.shadowDistance, fallback.shadowDistance),
    reflections: bool(raw.reflections, fallback.reflections),
    reflectionQuality: pick(raw.reflectionQuality, ['balanced', 'fine'] as const, fallback.reflectionQuality),
    clouds: pick(raw.clouds, ['simple', 'balanced', 'fine'] as const, fallback.clouds),
    godrays: bool(raw.godrays, fallback.godrays),
    brightness: clamp(raw.brightness, RANGE.brightness, fallback.brightness),
    antialias: bool(raw.antialias, fallback.antialias),
    fpsCap: pick(raw.fpsCap, [0, 30, 60, 120] as const, fallback.fpsCap),
    bloom: bool(raw.bloom, fallback.bloom),
    vignette: bool(raw.vignette, fallback.vignette),
    grain: bool(raw.grain, fallback.grain),
    speedFx: clamp(raw.speedFx, RANGE.speedFx, fallback.speedFx),
  }
}

/** ?gfx=low|mid|high 钉住档位（验收、性能路线）：整套按该档的预设走，只在内存里，不读也不写玩家存的设置。 */
function pinnedTier(): Tier | null {
  if (typeof location === 'undefined') return null
  const raw = new URLSearchParams(location.search).get('gfx')
  return raw === 'low' || raw === 'mid' || raw === 'high' ? raw : null
}
let pinned = false

function load(): GfxPrefs {
  const fallback = migrated()
  const tier = pinnedTier()
  if (tier) {
    pinned = true
    const preset = TIER_PRESET[tier]
    // 与改版前该档画面逐项一致：细节 / 植被 / 反射精度不加码。
    return {
      ...presetValues(preset),
      preset,
      tier,
      renderRadius: fallback.renderRadius,
      clouds: fallback.clouds,
      detailDistance: 1,
      vegetationDistance: 1,
      reflectionQuality: 'balanced',
    }
  }
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? normalize(JSON.parse(raw) as Partial<GfxPrefs>, fallback) : fallback
  } catch {
    return fallback
  }
}

let current: GfxPrefs | undefined
export function gfxPrefs(): GfxPrefs {
  if (!current) current = load()
  return current
}

function commit(next: GfxPrefs, persist = true) {
  current = next
  if (persist && !pinned) {
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      /* private mode */
    }
  }
  if (typeof dispatchEvent === 'function' && typeof CustomEvent === 'function')
    dispatchEvent(new CustomEvent(GFX_PREFS_EVENT, {detail: next}))
}

/** 改一项或几项；不带 preset 时视为手动微调，预设变「自定义」。 */
export function setGfxPrefs(patch: Partial<GfxPrefs>) {
  const prev = gfxPrefs()
  commit(normalize({...prev, preset: 'custom', ...patch}, prev))
}

export function applyGfxPreset(id: Exclude<GfxPreset, 'custom'>) {
  commit({...presetValues(id), preset: id})
}

/** 渲染端自动降档（卡顿、丢上下文）只改底层档，不算玩家手动改，不存盘以外的字段。 */
export function syncTierFromEngine(tier: Tier) {
  const prev = gfxPrefs()
  if (prev.tier === tier) return
  commit({...prev, tier})
}

/** 视野半径在别处（旧视野面板、URL）改了：只同步数值，不改预设。 */
export function syncRadiusFromEngine(radius: number) {
  const prev = gfxPrefs()
  if (Math.abs(prev.renderRadius - radius) < 1) return
  commit({...prev, renderRadius: radius})
}

export function onGfxPrefs(listener: (prefs: GfxPrefs) => void) {
  const handle = (event: Event) => listener((event as CustomEvent<GfxPrefs>).detail)
  addEventListener(GFX_PREFS_EVENT, handle)
  return () => removeEventListener(GFX_PREFS_EVENT, handle)
}

/** 帧率上限：返回 true 表示这一帧跳过。?verify 下不限，验收脚本的节奏不受玩家设置影响。 */
let lastShown = 0
export function skipFrameForCap(now: number, verify: boolean) {
  const cap = verify ? 0 : gfxPrefs().fpsCap
  if (!cap) {
    lastShown = now
    return false
  }
  // 留 1.5 ms 余量：显示器 60 Hz 时选 60 不会因为抖动掉成 30。
  if (now - lastShown < 1000 / cap - 1.5) return true
  lastShown = now
  return false
}

/** 低档直出（不走后期合成）时，只要玩家开了任何后期项就要走合成链。 */
export function wantsPost(prefs: GfxPrefs) {
  return prefs.bloom || prefs.vignette || prefs.grain || prefs.speedFx > 0 || prefs.antialias || prefs.godrays
}
