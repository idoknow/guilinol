// 设置 · 画质 / 光影 / 显示 / 特效四类（IDOK-1173）。数据在 look/gfx-prefs.ts，这里只画控件和转发改动。
// 控件语言与 settings.ts 相同：set-row + set-switch 开关、set-seg 分段、set-range 滑条（--range-p 填色）。
import {exitFs, fsActive, fsSupported, requestFs, type FsDoc} from './orientation'
import {
  GFX_PRESETS,
  RANGE,
  applyGfxPreset,
  gfxPrefs,
  onGfxPrefs,
  setGfxPrefs,
  type CloudQuality,
  type FpsCap,
  type GfxPrefs,
  type TwoStep,
} from '../look/gfx-prefs'
import {RENDER_RADIUS_MAX, RENDER_RADIUS_MIN, RENDER_RADIUS_STEP} from '../render-config'

export type GfxPaneId = 'quality' | 'light' | 'display' | 'post'

const what = (label: string, hint: string) => `<span class="set-what"><b>${label}</b><small>${hint}</small></span>`
const toggle = (key: keyof GfxPrefs) =>
  `<span class="set-switch"><input type="checkbox" role="switch" data-gfx-bool="${key}"><span class="set-track" aria-hidden="true"></span></span>`
const seg = (key: keyof GfxPrefs, label: string, options: [string, string][]) =>
  `<div class="set-seg set-seg--fit" role="group" aria-label="${label}">${options.map(([value, name]) => `<button type="button" data-gfx-pick="${key}" data-value="${value}">${name}</button>`).join('')}</div>`
const range = (key: string, label: string, hint: string, min: number, max: number, step: number) =>
  `<label class="set-row set-row--range">${what(label, hint)}<span class="set-val" data-gfx-out="${key}"></span><input class="set-range" type="range" data-gfx-range="${key}" min="${min}" max="${max}" step="${step}" aria-label="${label}"></label>`
const pickRow = (key: keyof GfxPrefs, label: string, hint: string, options: [string, string][]) =>
  `<div class="set-row set-row--pick">${what(label, hint)}${seg(key, label, options)}</div>`
const switchRow = (key: keyof GfxPrefs, label: string, hint: string) =>
  `<label class="set-row">${what(label, hint)}${toggle(key)}</label>`
const block = (title: string, body: string, extra = '') =>
  `<section class="set-block"><h3><span class="set-title">${title}</span>${extra}</h3>${body}</section>`

const TWO: [TwoStep, string][] = [
  ['balanced', '均衡'],
  ['fine', '精细'],
]

export function gfxPane(id: GfxPaneId): string {
  switch (id) {
    case 'quality':
      return (
        block(
          '画质预设',
          `<div class="set-presets" role="group" aria-label="画质预设">${GFX_PRESETS.map(preset => `<button type="button" data-gfx-preset="${preset.id}"><b>${preset.label}</b><small>${preset.hint}</small></button>`).join('')}<button type="button" data-gfx-preset="custom" tabindex="-1" aria-disabled="true"><b>自定义</b><small>改了下面任一项</small></button></div>
        <p class="set-note">一键切换整套画质；手动改任何一项后自动变成「自定义」</p>`,
        ) +
        block(
          '分辨率与距离',
          `${range('renderScale', '渲染比例', '画面内部分辨率，越低越流畅、越糊', RANGE.renderScale[0], RANGE.renderScale[1], 0.05)}
        ${range('renderRadius', '渲染距离', '远处街区的加载范围', RENDER_RADIUS_MIN, RENDER_RADIUS_MAX, RENDER_RADIUS_STEP)}
        ${range('detailDistance', '街区细节距离', '路边小物件、远处道具的显示距离', RANGE.detailDistance[0], RANGE.detailDistance[1], 0.05)}
        ${range('vegetationDistance', '植被渲染距离', '花草树木的加载范围', RANGE.vegetationDistance[0], RANGE.vegetationDistance[1], 0.05)}`,
        )
      )
    case 'light':
      return (
        block(
          '阴影',
          `${switchRow('shadows', '动态阴影', '人物、车辆和建筑投下实时阴影')}
        ${pickRow('shadowQuality', '阴影精度', '精细更清晰，也更吃显卡', TWO)}
        ${range('shadowDistance', '阴影距离', '多远以内画阴影', RANGE.shadowDistance[0], RANGE.shadowDistance[1], 10)}`,
        ) +
        block(
          '反射与天空',
          `${switchRow('reflections', '水面反射', '漓江、湖面倒映两岸')}
        ${pickRow('reflectionQuality', '反射精度', '倒影的清晰度', TWO)}
        ${pickRow('clouds', '体积云质量', '简洁 = 平面云', [
          ['simple', '简洁'],
          ['balanced', '均衡'],
          ['fine', '精细'],
        ] as [CloudQuality, string][])}
        ${switchRow('godrays', '阳光光束', '晴天的丁达尔光柱（需开阴影）')}
        ${range('brightness', '亮度', '画面整体明暗', RANGE.brightness[0], RANGE.brightness[1], 0.05)}`,
        )
      )
    case 'display':
      return block(
        '显示与抗锯齿',
        `${switchRow('antialias', '抗锯齿', '平滑建筑和电线的锯齿边（SMAA）')}
        <div class="set-row set-row--pick" data-gfx-window-row>${what('窗口模式', '全屏能看到更大的画面')}<div class="set-seg set-seg--fit" role="group" aria-label="窗口模式"><button type="button" data-gfx-window="window">窗口</button><button type="button" data-gfx-window="full">全屏</button></div></div>
        ${pickRow('fpsCap', '帧率上限', '限帧能省电、降温', [
          ['0', '不限'],
          ['30', '30'],
          ['60', '60'],
          ['120', '120'],
        ])}
        <p class="set-note">垂直同步由浏览器统一开启，网页里无法关闭；想省电就限帧</p>`,
      )
    case 'post':
      return block(
        '后期特效',
        `${switchRow('bloom', '泛光', '灯光、强光边缘的柔和光晕')}
        ${switchRow('vignette', '暗角', '画面四角略暗，更有氛围')}
        ${switchRow('grain', '胶片颗粒', '细微噪点的胶片质感')}
        ${range('speedFx', '速度感效果', '骑车开车跑快时的画面速度线', RANGE.speedFx[0], RANGE.speedFx[1], 0.05)}`,
      )
  }
}

function fill(input: HTMLInputElement) {
  const min = Number(input.min) || 0,
    max = Number(input.max) || 1
  const p = max > min ? ((Number(input.value) - min) / (max - min)) * 100 : 0
  input.style.setProperty('--range-p', `${Math.max(0, Math.min(100, p)).toFixed(1)}%`)
}

function rangeText(key: string, value: number) {
  if (key === 'renderRadius') return `${Math.round(value)} 米`
  if (key === 'shadowDistance') return `${Math.round(value)} 米`
  return `${Math.round(value * 100)}%`
}

const doc = () => document as unknown as FsDoc

export function bindGfx(root: HTMLElement) {
  for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-gfx-preset]'))) {
    const id = button.dataset.gfxPreset
    if (id && id !== 'custom')
      button.addEventListener('click', () => applyGfxPreset(id as Exclude<GfxPrefs['preset'], 'custom'>))
  }
  for (const input of Array.from(root.querySelectorAll<HTMLInputElement>('[data-gfx-bool]'))) {
    input.addEventListener('change', () =>
      setGfxPrefs({[input.dataset.gfxBool ?? '']: input.checked} as Partial<GfxPrefs>),
    )
  }
  for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-gfx-pick]'))) {
    button.addEventListener('click', () => {
      const key = button.dataset.gfxPick as keyof GfxPrefs
      const raw = button.dataset.value ?? ''
      const value = key === 'fpsCap' ? (Number(raw) as FpsCap) : raw
      setGfxPrefs({[key]: value} as Partial<GfxPrefs>)
    })
  }
  for (const input of Array.from(root.querySelectorAll<HTMLInputElement>('[data-gfx-range]'))) {
    const key = input.dataset.gfxRange as keyof GfxPrefs
    const out = root.querySelector<HTMLElement>(`[data-gfx-out="${key}"]`)
    // 拖动时只改读数；松手（change）才写入，免得拖一下就重载一圈街区或重建阴影图。
    input.addEventListener('input', () => {
      fill(input)
      if (out) out.textContent = rangeText(key, input.valueAsNumber)
    })
    input.addEventListener('change', () => setGfxPrefs({[key]: input.valueAsNumber} as Partial<GfxPrefs>))
  }
  for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-gfx-window]'))) {
    button.addEventListener('click', () => {
      const want = button.dataset.gfxWindow === 'full'
      void (want ? requestFs(doc()) : exitFs(doc())).then(() => paintGfx(root))
    })
  }
  document.addEventListener('fullscreenchange', () => paintGfx(root))
  document.addEventListener('webkitfullscreenchange', () => paintGfx(root))
  onGfxPrefs(() => paintGfx(root))
}

export function paintGfx(root: HTMLElement) {
  const prefs = gfxPrefs()
  for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-gfx-preset]'))) {
    const on = button.dataset.gfxPreset === prefs.preset
    button.classList.toggle('on', on)
    button.setAttribute('aria-pressed', String(on))
  }
  for (const input of Array.from(root.querySelectorAll<HTMLInputElement>('[data-gfx-bool]'))) {
    input.checked = Boolean(prefs[input.dataset.gfxBool as keyof GfxPrefs])
  }
  for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-gfx-pick]'))) {
    const on = String(prefs[button.dataset.gfxPick as keyof GfxPrefs]) === button.dataset.value
    button.classList.toggle('on', on)
    button.setAttribute('aria-pressed', String(on))
  }
  for (const input of Array.from(root.querySelectorAll<HTMLInputElement>('[data-gfx-range]'))) {
    const key = input.dataset.gfxRange as keyof GfxPrefs
    if (document.activeElement !== input) input.value = String(prefs[key])
    fill(input)
    const out = root.querySelector<HTMLElement>(`[data-gfx-out="${key}"]`)
    if (out) out.textContent = rangeText(key, input.valueAsNumber)
  }
  // 依赖项：关掉阴影 / 反射时，对应的精度、距离调暗（仍可改，开回来就生效）。
  const dim = (selector: string, off: boolean) =>
    root.querySelector(selector)?.closest('.set-row')?.classList.toggle('is-dim', off)
  dim('[data-gfx-pick="shadowQuality"]', !prefs.shadows)
  dim('[data-gfx-range="shadowDistance"]', !prefs.shadows)
  dim('[data-gfx-pick="reflectionQuality"]', !prefs.reflections)
  dim('[data-gfx-bool="godrays"]', !prefs.shadows)
  const windowRow = root.querySelector<HTMLElement>('[data-gfx-window-row]')
  if (windowRow) {
    windowRow.hidden = !fsSupported(doc())
    const full = fsActive(doc())
    for (const button of Array.from(windowRow.querySelectorAll<HTMLButtonElement>('[data-gfx-window]'))) {
      const on = (button.dataset.gfxWindow === 'full') === full
      button.classList.toggle('on', on)
      button.setAttribute('aria-pressed', String(on))
    }
  }
}
