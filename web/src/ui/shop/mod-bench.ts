/**
 * 乐群路桂火改装的改装台（docs/emoto-mod.md）：四个页签的货架 + 抽屉顶上的炫酷值表头。
 * 只读游戏状态；买卖、预览、卸回原厂仍由 `shop-overlay.ts` 处理，样式见 `mod-bench.css`。
 */
import './mod-bench.css'
import {
  EBIKE_UPGRADE_CATALOG,
  EBIKE_VISUALS_BY_ID,
  isEbikeVisualApplied,
  PERSONAL_EBIKE_LIST,
  PERSONAL_EBIKE_MODELS,
  type PersonalEbikeModelId,
} from '../../game/catalog'
import {FLEX_TIERS, flexMultiplier, flexScore, flexTier, maxFlexScore, nextFlexTier} from '../../game/emoto-flex'
import type {GameState} from '../../game/state'
import {activeVehicleOf, type RenderCard, upgradeCards} from './cards'

export const BENCH_TABS: readonly {id: string; label: string}[] = [
  {id: 'power', label: '动力'},
  {id: 'lights', label: '灯光'},
  {id: 'body', label: '车身'},
  {id: 'street', label: '炸街'},
]

/** 表头进度条的满格（旗舰满改约 213）。 */
const BAR_MAX = 220

const SHELVES: Readonly<Record<string, readonly {title: string; ids: readonly string[]}[]>> = {
  power: [
    {title: '轮胎 · 抓地与烧胎', ids: ['mod:tire_sport', 'mod:tire_drag']},
    {title: '刹车', ids: ['mod:brake_caliper']},
  ],
  lights: [
    {title: '大灯 · 正脸', ids: ['mod:demon_eye', 'visual:angel_eye', 'visual:headlight_2']},
    {title: '底盘灯', ids: ['visual:neon', 'mod:glow_breath', 'mod:glow_flow']},
  ],
  body: [
    {title: '车膜', ids: ['mod:wrap_matte', 'mod:wrap_chrome', 'mod:wrap_chameleon']},
    {title: '轮毂', ids: ['mod:rim_gold', 'mod:rim_red', 'mod:rim_chrome']},
    {
      title: '套件',
      ids: [
        'mod:bars_bull',
        'visual:gold_shock',
        'visual:tail_wing',
        'visual:exhaust',
        'visual:windshield_tinted',
        'visual:ghostfire',
      ],
    },
    {
      title: '车漆',
      ids: ['paint:cinnabar_red', 'paint:osmanthus_gold', 'paint:lijiang_jade', 'paint:obsidian_slate'],
    },
  ],
  street: [
    {title: '喇叭', ids: ['mod:horn_snail', 'mod:horn_tune']},
    {title: '烧胎烟', ids: ['mod:smoke_cinnabar', 'mod:smoke_osmanthus', 'mod:smoke_jade']},
  ],
}

/** 镜头看哪儿：轮子类贴轮边，灯光看正脸，尾件看车尾，烧胎烟站车头斜前方看烟往后拖。 */
export type BenchFocus = 'front' | 'wheel' | 'rear' | 'side' | 'burn'

const SLOT_FOCUS: Readonly<Record<string, BenchFocus>> = {
  rim: 'wheel',
  tire: 'wheel',
  brake: 'wheel',
  demonEye: 'front',
  angelEye: 'front',
  headlightTier: 'front',
  bars: 'front',
  windshield: 'front',
  smoke: 'burn',
  horn: 'front',
  exhaust: 'rear',
  tailWing: 'rear',
  goldShock: 'rear',
}

export function benchFocusOf(card: RenderCard): BenchFocus {
  if (card.itemType === 'ebike_upgrade') return 'wheel'
  return (card.slotKey && SLOT_FOCUS[card.slotKey]) || 'side'
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`

/** 最便宜的、装得了这一槽的车型（改装台锁定卡写「换 X 起能装」）。 */
function cheapestModelFor(slot: string) {
  return [...PERSONAL_EBIKE_LIST].sort((a, b) => a.price - b.price).find(m => m.allowedVisuals.includes(slot))
}

/** 常用车现在的炫酷值（没车为 0）。 */
export function benchFlex(s: Readonly<GameState>): number {
  const veh = activeVehicleOf(s)
  return veh ? flexScore({modelId: veh.modelId, visual: veh.visual, upgrades: veh.upgrades}) : 0
}

export function benchCards(tab: string, s: Readonly<GameState>): RenderCard[] {
  const veh = activeVehicleOf(s)
  const base = benchFlex(s)
  const out: RenderCard[] = []
  if (tab === 'power') {
    for (const card of upgradeCards(s)) {
      const upg = EBIKE_UPGRADE_CATALOG.find(u => u.id === card.itemId)
      let gain = 0
      if (veh && upg && !card.owned && !card.disabledReason) {
        const upgrades = {...veh.upgrades, [`${upg.kind}Level`]: upg.level}
        gain = flexScore({modelId: veh.modelId, visual: veh.visual, upgrades}) - base
      }
      out.push({...card, flexGain: gain})
    }
  }
  for (const shelf of SHELVES[tab] ?? []) {
    for (const id of shelf.ids) {
      const vis = EBIKE_VISUALS_BY_ID[id]
      if (!vis) continue
      const model = veh ? PERSONAL_EBIKE_MODELS[veh.modelId] : null
      const allowed = !!model && model.allowedVisuals.includes(vis.slotKey)
      const applied = !!veh && isEbikeVisualApplied(veh.visual, id)
      const bought = !!veh && veh.ownedVisualIds.includes(id)
      const gain =
        veh && allowed && !applied
          ? flexScore({modelId: veh.modelId, visual: {...veh.visual, ...vis.patch}, upgrades: veh.upgrades}) - base
          : 0
      const unlockAt = !allowed ? cheapestModelFor(vis.slotKey) : undefined
      const colorNum = vis.patch.paintColor ?? vis.patch.underglowColor ?? vis.patch.angelEyeColor
      out.push({
        key: `ebike_visual:${id}`,
        itemType: 'ebike_visual',
        itemId: id,
        name: vis.name,
        sub: vis.summary,
        desc: vis.summary,
        price: vis.price,
        // 原厂自带的件（如鬼火的天使眼）算已有，不让人花钱买一样的。
        owned: bought || applied,
        active: applied,
        ownedLabel: applied ? (bought ? '已装上' : '原厂自带') : '已买过',
        section: shelf.title,
        swatchHex: colorNum !== undefined ? hex(colorNum) : undefined,
        targetVehicleId: veh?.id,
        disabledReason: !veh
          ? '先有一辆自己的电摩'
          : !allowed
            ? unlockAt
              ? `这台车装不了 · ${unlockAt.name}起能装`
              : '这台车装不了这一项'
            : undefined,
        slotKey: vis.slotKey,
        flexGain: Math.max(0, gain),
      })
    }
  }
  return out
}

/** 卸回原厂：只给真正买过、正装着的件（原厂自带的不卸）。 */
export function canRevert(card: RenderCard, s: Readonly<GameState>): boolean {
  if (card.itemType !== 'ebike_visual' || !card.active || !card.slotKey || !card.targetVehicleId) return false
  const veh = s.garage.vehicles[card.targetVehicleId]
  return !!veh && veh.ownedVisualIds.includes(card.itemId)
}

interface HeadEls {
  num: HTMLElement
  gain: HTMLElement
  tier: HTMLElement
  fill: HTMLElement
  ghost: HTMLElement
  cap: HTMLElement
  next: HTMLElement
  street: HTMLButtonElement
  mult: HTMLElement
}

const heads = new WeakMap<HTMLElement, HeadEls>()

function buildHead(el: HTMLElement): HeadEls {
  const ticks = FLEX_TIERS.slice(1)
    .map(t => `<i class="mb-tick" style="left:${(t.min / BAR_MAX) * 100}%"></i>`)
    .join('')
  el.innerHTML = `<div class="mb-flex"><div class="mb-score"><small>炫酷值</small><b class="mb-num"></b><em class="mb-gain"></em><span class="mb-tier"></span></div><div class="mb-bar" aria-hidden="true"><i class="mb-fill"></i><i class="mb-ghost"></i>${ticks}<i class="mb-cap"></i></div><small class="mb-next"></small></div><button type="button" class="mb-street" data-act="street"><b>出街炸街</b><small class="mb-mult"></small></button>`
  const q = <T extends HTMLElement>(sel: string) => el.querySelector(sel) as T
  const h: HeadEls = {
    num: q('.mb-num'),
    gain: q('.mb-gain'),
    tier: q('.mb-tier'),
    fill: q('.mb-fill'),
    ghost: q('.mb-ghost'),
    cap: q('.mb-cap'),
    next: q('.mb-next'),
    street: q('.mb-street'),
    mult: q('.mb-mult'),
  }
  heads.set(el, h)
  return h
}

const pct = (n: number) => `${(Math.max(0, Math.min(BAR_MAX, n)) / BAR_MAX) * 100}%`

/**
 * 抽屉顶的炫酷值表头：大数字（换值时滚动）、档位、分档进度条（虚影 = 选中这件装上后到哪）、本车上限刻度、出街炸街。
 * 结构只建一次，之后只改数值，CSS 过渡才接得上。返回这次是否升了档（给装件反馈用）。
 */
export function renderBenchHead(el: HTMLElement, s: Readonly<GameState>, selected: RenderCard | null): boolean {
  const veh = activeVehicleOf(s)
  if (!veh) {
    heads.delete(el)
    el.dataset.bench = 'none'
    el.innerHTML =
      '<span class="shop-ctx-main"><small>改装台</small><b>还没有自己的电摩</b></span><span class="shop-ctx-tip">先去电驴行挑一辆，再开过来改</span>'
    return false
  }
  const h = el.dataset.bench === '1' ? (heads.get(el) ?? buildHead(el)) : buildHead(el)
  el.dataset.bench = '1'
  const modelId: PersonalEbikeModelId = veh.modelId
  const score = benchFlex(s)
  const tier = flexTier(score)
  const next = nextFlexTier(score)
  const cap = maxFlexScore(modelId)
  const gain = selected && !selected.disabledReason && !selected.active ? (selected.flexGain ?? 0) : 0
  const after = score + gain
  const afterTier = flexTier(after)

  h.num.style.setProperty('--flex', String(score))
  h.num.setAttribute('aria-label', `炫酷值 ${score}`)
  h.gain.textContent = gain > 0 ? `+${gain}` : ''
  h.gain.hidden = gain <= 0
  const prevTier = h.tier.dataset.tier
  h.tier.textContent = tier.name
  h.tier.dataset.tier = tier.id
  const up = !!prevTier && FLEX_TIERS.findIndex(t => t.id === tier.id) > FLEX_TIERS.findIndex(t => t.id === prevTier)
  if (up) {
    h.tier.classList.remove('up')
    void h.tier.offsetWidth // 重新触发盖章动画
    h.tier.classList.add('up')
  }
  h.fill.style.width = pct(score)
  h.ghost.style.left = pct(score)
  h.ghost.style.width = gain > 0 ? `calc(${pct(after)} - ${pct(score)})` : '0%'
  h.cap.style.left = pct(cap)
  h.next.textContent =
    afterTier.id !== tier.id
      ? `装上直接升「${afterTier.name}」`
      : next && next.min <= cap
        ? `离「${next.name}」还差 ${next.min - score} · 本车上限 ${cap}`
        : next
          ? `本车封顶 ${cap}，再往上要换车`
          : '车王 · 乐群路最靓'
  h.next.classList.toggle('hot', afterTier.id !== tier.id)
  h.mult.textContent = `得分 ×${flexMultiplier(score).toFixed(2)}`
  return up
}
