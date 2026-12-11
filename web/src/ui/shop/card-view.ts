/**
 * 商店抽屉的画法（从 `shop-overlay.ts` 拆出）：商品卡、分组标题、顶部「我的车 / 随身烟盒」状态条。
 * 只产出 DOM / HTML，不碰游戏状态。样式见 `shop-overlay.css`。
 */
import {PERSONAL_EBIKE_MODELS} from '../../game/catalog'
import type {GameState} from '../../game/state'
import {activeVehicleOf, MAX_PACKS, type RenderCard, type ShelfQuery} from './cards'
import {fmtMoney} from './outfit-craft'

const esc = (text: string) =>
  text.replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[ch] ?? ch)

/** 服装和香烟按两列小格排，电驴的车型 / 改装 / 保养按一列行排（选中的那行展开说明和参数）。 */
export function isTileCard(card: RenderCard): boolean {
  return card.itemType === 'cigarette_pack' || card.itemType === 'outfit_item' || card.itemType === 'outfit_preset'
}

function thumbHtml(card: RenderCard): string {
  if (card.thumbHtml) return card.thumbHtml
  if (card.swatchHex) return `<span class="shop-swatch" style="background:${card.swatchHex}" aria-hidden="true"></span>`
  return ''
}

function priceHtml(card: RenderCard, money: number): string {
  if (card.owned) return `<span class="shop-card-price owned">${esc(card.ownedLabel ?? '已拥有')}</span>`
  const cls = card.disabledReason ? ' locked' : money < card.price ? ' insufficient' : ''
  return `<span class="shop-card-price${cls}">${card.price === 0 ? '免费' : fmtMoney(card.price)}</span>`
}

export function cardElement(card: RenderCard, selected: boolean, money: number): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  const tile = isTileCard(card)
  el.className = [
    'shop-card',
    tile ? 'shop-card--tile' : 'shop-card--row',
    card.tags ? 'shop-card--outfit' : '',
    selected ? 'selected' : '',
    card.inDraft ? 'in-draft' : '',
    card.active ? 'is-active' : '',
    card.disabledReason && !card.owned ? 'is-locked' : '',
  ]
    .filter(Boolean)
    .join(' ')
  el.dataset.itemKey = card.key
  if (card.tags) el.dataset.style = card.styleId ?? 'any'
  el.setAttribute('role', 'option')
  el.setAttribute('aria-selected', String(selected))
  if (tile) el.title = `${card.name} · ${card.desc}`
  const mark = card.inDraft ? '<i class="shop-card-mark">试搭中</i>' : ''
  const flex = card.flexGain ? `<i class="shop-card-flex">炫 +${card.flexGain}</i>` : ''
  const note =
    card.disabledReason && !card.owned ? `<span class="shop-card-note">${esc(card.disabledReason)}</span>` : ''
  const specs = card.specs
    ? `<span class="shop-specs">${card.specs
        .map(
          sp =>
            `<span class="shop-spec"><span class="shop-spec-label">${sp.label}</span><span class="shop-spec-bar"><i style="width:${Math.round(Math.max(0.05, Math.min(1, sp.ratio)) * 100)}%"></i></span><span class="shop-spec-val">${sp.valueText}</span></span>`,
        )
        .join('')}</span>`
    : ''
  const extraDesc = card.desc && card.desc !== card.sub ? `<span class="shop-card-desc">${esc(card.desc)}</span>` : ''
  const more = !tile && (extraDesc || specs) ? `<span class="shop-card-more">${extraDesc}${specs}</span>` : ''
  el.innerHTML = `${thumbHtml(card)}<span class="shop-card-body"><span class="shop-card-top"><span class="shop-card-name">${esc(card.name)}</span>${mark}${flex}${priceHtml(card, money)}</span><span class="shop-card-sub">${esc(card.sub)}</span>${note}${more}</span>`
  return el
}

export function sectionElement(title: string, meta?: string): HTMLElement {
  const el = document.createElement('div')
  el.className = 'shop-section'
  el.setAttribute('role', 'presentation')
  el.innerHTML = `<span>${esc(title)}</span>${meta ? `<em>${esc(meta)}</em>` : ''}`
  return el
}

const meter = (label: string, pct: number) => {
  const v = Math.max(0, Math.min(100, Math.round(pct)))
  return `<span class="shop-ctx-meter${v < 25 ? ' low' : ''}"><small>${label}</small><i><b style="width:${v}%"></b></i><em>${v}%</em></span>`
}

/**
 * 抽屉顶部的状态条：电驴行写「我的常用车 / 正在改装」+ 电量耐久，烟铺写随身烟盒还能装几包；服装店不画。
 * 返回空串表示不显示。
 */
export function contextHtml(q: ShelfQuery, s: Readonly<GameState>): string {
  if (q.mode === 'smoke') {
    const n = Math.min(MAX_PACKS, q.packs)
    const pips = Array.from({length: MAX_PACKS}, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')
    const tip = n >= MAX_PACKS ? '装满了，抽完一包再来' : `还能再买 ${MAX_PACKS - n} 包`
    return `<span class="shop-ctx-main"><small>随身烟盒</small><b>${n} / ${MAX_PACKS} 包</b></span><span class="shop-ctx-pips" aria-hidden="true">${pips}</span><span class="shop-ctx-tip">${tip}</span>`
  }
  const ebike = q.mode === 'garage' || q.mode === 'service' || (q.mode === 'shop' && q.shopKind === 'ebike')
  if (!ebike) return ''
  const veh = activeVehicleOf(s)
  if (!veh) {
    return `<span class="shop-ctx-main"><small>我的电摩</small><b>还没有</b></span><span class="shop-ctx-tip">${q.tab === 'models' ? '选一辆，可以先免费试驾' : '先在「选车」买一辆再来改装'}</span>`
  }
  const model = PERSONAL_EBIKE_MODELS[veh.modelId]
  const label =
    q.tab === 'upgrades' || q.tab === 'visuals' ? '正在改装' : q.tab === 'service' ? '正在保养' : '我的常用车'
  const dot = `#${(veh.visual.paintColor ?? model.defaultVisual.paintColor ?? 0x3b6f78).toString(16).padStart(6, '0')}`
  return `<span class="shop-swatch" style="background:${dot}" aria-hidden="true"></span><span class="shop-ctx-main"><small>${label}</small><b>${esc(model.name)}</b></span>${meter('电量', veh.batteryPct)}${meter('耐久', veh.durabilityPct)}`
}
