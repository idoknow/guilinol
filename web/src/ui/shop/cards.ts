/**
 * 商店抽屉的「货架」：把当前模式 / 页签下的商品读成一列 `RenderCard`（从 `shop-overlay.ts` 拆出）。
 * 只读游戏状态，不改；卡片怎么画见 `card-view.ts`，买卖与预览仍由 `shop-overlay.ts` 处理。
 */
import {brandOf, rules} from '../../smoke/data'
import {
  EBIKE_SERVICE_CATALOG,
  EBIKE_UPGRADE_CATALOG,
  EBIKE_VISUAL_CATALOG,
  isEbikeVisualApplied,
  OUTFIT_ITEMS,
  OUTFIT_ITEMS_BY_ID,
  OUTFIT_PRESETS,
  PERSONAL_EBIKE_LIST,
  PERSONAL_EBIKE_MODELS,
  calcFullServiceCost,
  type EquippedOutfit,
  type OutfitSlot,
  type PersonalEbikeModelId,
} from '../../game/catalog'
import type {CatalogItemType} from '../../game/commerce'
import {flexTier, maxFlexScore} from '../../game/emoto-flex'
import type {GameState} from '../../game/state'
import {
  craftSwatchHtml,
  OUTFIT_SLOTS,
  type OutfitStyleId,
  outfitItemTags,
  outfitStyleOf,
  presetSwatchHtml,
  SLOT_LABELS,
  sameOutfit,
  STYLE_LABEL,
} from './outfit-craft'

/** 随身最多带几包烟（与 `commerce.ts` 的 ALREADY_FULL 判定一致）。 */
export const MAX_PACKS = 3

export interface CardSpec {
  label: string
  valueText: string
  ratio: number
}

export interface RenderCard {
  key: string
  itemType: CatalogItemType
  itemId: string
  name: string
  /** 一行副标题：收起时也看得到的关键信息。 */
  sub: string
  /** 完整说明：选中后展开（服装卡收进悬停提示）。 */
  desc: string
  price: number
  owned: boolean
  active: boolean
  /** 已拥有时右上角的状态字（使用中 / 已拥有 / 已安装 …）。 */
  ownedLabel?: string
  /** 分组标题：和上一张卡不同时在它前面画一行组头。 */
  section?: string
  /** 组头右侧的读数（如「已装 Lv1 · 本车上限 Lv3」）。 */
  sectionMeta?: string
  swatchHex?: string
  /** 现成的缩略图 HTML（服装工艺色卡、烟盒）。 */
  thumbHtml?: string
  specs?: CardSpec[]
  testRideModelId?: PersonalEbikeModelId
  targetVehicleId?: string
  disabledReason?: string
  /** 服装卡：风格桶（`null` = 百搭，如不戴头饰，每个筛选下都在）。 */
  styleId?: OutfitStyleId | null
  /** 服装卡：风格 / 面料 / 剪裁签。 */
  tags?: string[]
  /** 服装卡：在试搭里但还没穿上。 */
  inDraft?: boolean
  /** 外观卡：占的槽位（改装台「卸回原厂」用）。 */
  slotKey?: string
  /** 改装台：装上后炫酷值能涨多少（0 = 不涨或已装）。 */
  flexGain?: number
}

export type ShelfMode = 'smoke' | 'shop' | 'service' | 'wardrobe' | 'garage'

export interface ShelfQuery {
  mode: ShelfMode
  shopKind: string | undefined
  tab: string
  draft: Readonly<EquippedOutfit>
  packs: number
}

const UPGRADE_PART: Record<
  'motor' | 'controller' | 'battery',
  {label: string; field: 'motorLevel' | 'controllerLevel' | 'batteryLevel'}
> = {
  motor: {label: '电机 · 管起步和极速', field: 'motorLevel'},
  controller: {label: '电控 · 管中段提速', field: 'controllerLevel'},
  battery: {label: '电池 · 管续航', field: 'batteryLevel'},
}

const VISUAL_SECTION: Record<'paint' | 'accessory' | 'kit' | 'mod', string> = {
  paint: '车漆 · 换一种颜色',
  accessory: '实用配件 · 风挡 / 尾箱 / 大灯',
  kit: '灯效与套件',
  mod: '改装件 · 乐群路桂火改装',
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`

/** 玩家的常用车（没有指定就取车库第一辆）。 */
export function activeVehicleOf(s: Readonly<GameState>) {
  const owned = Object.values(s.garage.vehicles)
  return s.garage.activeVehicleId ? s.garage.vehicles[s.garage.activeVehicleId] : owned[0]
}

export function isOutfitShelf(q: Pick<ShelfQuery, 'mode' | 'shopKind'>): boolean {
  return q.mode === 'wardrobe' || (q.mode !== 'smoke' && q.shopKind === 'clothing')
}

function packThumbHtml(id: string): string {
  const b = brandOf(id)
  const face = b.faceTexture
    ? `background-image:url("${b.faceTexture}")`
    : `background:linear-gradient(${b.lid} 22%, ${b.pack} 22%)`
  return `<span class="shop-thumb shop-thumb--pack" style='${face}' aria-hidden="true">${b.faceTexture ? '' : b.name}</span>`
}

function smokeCards(q: ShelfQuery): RenderCard[] {
  const full = q.packs >= MAX_PACKS
  return rules.brands.map(({id, price}) => {
    const b = brandOf(id)
    return {
      key: id,
      itemId: id,
      itemType: 'cigarette_pack',
      name: b.name,
      sub: `${b.series} · 20 支`,
      desc: `${b.series} · 每包 20 支`,
      price,
      owned: false,
      active: false,
      swatchHex: b.pack,
      thumbHtml: packThumbHtml(id),
      disabledReason: full ? `烟盒已满（${MAX_PACKS} / ${MAX_PACKS} 包）` : undefined,
    }
  })
}

function outfitCards(q: ShelfQuery, s: Readonly<GameState>): RenderCard[] {
  const ownedItems = new Set(s.wardrobe.ownedItemIds)
  const ownedPresets = new Set(s.wardrobe.ownedPresetIds)
  if (q.tab === 'presets') {
    const source =
      q.mode === 'wardrobe'
        ? OUTFIT_PRESETS.filter(p => ownedPresets.has(p.id) || Object.values(p.items).every(id => ownedItems.has(id)))
        : OUTFIT_PRESETS
    return source.map((preset): RenderCard => {
      const allOwned = ownedPresets.has(preset.id) || Object.values(preset.items).every(id => ownedItems.has(id))
      const isActive = (Object.entries(preset.items) as [OutfitSlot, string][]).every(
        ([slot, id]) => s.wardrobe.equipped[slot] === id,
      )
      const topItem = OUTFIT_ITEMS_BY_ID[preset.items.top]
      const styleId = topItem ? outfitStyleOf(topItem) : null
      const head = styleId ? STYLE_LABEL[styleId] : '百搭'
      const pieces = OUTFIT_SLOTS.filter(slot => !preset.items[slot].endsWith('_none')).length
      const tags = [head, ...preset.tag.split(' · ').filter(word => word && word !== head), `${pieces} 件`]
      return {
        key: `outfit_preset:${preset.id}`,
        itemType: 'outfit_preset',
        itemId: preset.id,
        name: preset.name,
        sub: tags.join(' · '),
        desc: `${preset.tag} · ${preset.summary}`,
        price: preset.price,
        owned: allOwned,
        active: isActive,
        ownedLabel: isActive ? '穿着中' : '已拥有',
        swatchHex: topItem?.colorHex,
        styleId,
        tags,
        thumbHtml: presetSwatchHtml(preset.items),
        inDraft: !isActive && sameOutfit(preset.items, q.draft),
      }
    })
  }
  const slot = q.tab as OutfitSlot
  const items = OUTFIT_ITEMS.filter(item => item.slot === slot && (q.mode !== 'wardrobe' || ownedItems.has(item.id)))
  return items.map((item): RenderCard => {
    const styleId = outfitStyleOf(item)
    const active = s.wardrobe.equipped[item.slot] === item.id
    const tags = outfitItemTags(item, styleId)
    return {
      key: `outfit_item:${item.id}`,
      itemType: 'outfit_item',
      itemId: item.id,
      name: item.name,
      sub: tags.join(' · '),
      desc: `${SLOT_LABELS[item.slot]} · ${item.description}`,
      price: item.price,
      owned: ownedItems.has(item.id),
      active,
      ownedLabel: active ? '穿着中' : '已拥有',
      swatchHex: item.colorHex,
      styleId,
      tags,
      thumbHtml: craftSwatchHtml(item),
      inDraft: !active && q.draft[item.slot] === item.id,
    }
  })
}

function modelCards(q: ShelfQuery, s: Readonly<GameState>): RenderCard[] {
  const ownedVehicles = Object.values(s.garage.vehicles)
  const models =
    q.mode === 'garage'
      ? PERSONAL_EBIKE_LIST.filter(m => ownedVehicles.some(v => v.modelId === m.modelId))
      : PERSONAL_EBIKE_LIST
  return models.map(m => {
    const ownedInstance = ownedVehicles.find(v => v.modelId === m.modelId)
    const isPrimary = !!ownedInstance && s.garage.activeVehicleId === ownedInstance.id
    const headlight = (m.defaultVisual.headlightTier ?? 0) >= 1
    return {
      key: `ebike_model:${m.modelId}`,
      itemType: 'ebike_model',
      itemId: m.modelId,
      name: m.name,
      sub: `${m.tierLabel} · 极速 ${m.stockGearKmh[3]} km/h（满改 ${m.hardCapKmh}）`,
      desc: m.summary,
      price: m.price,
      owned: !!ownedInstance,
      active: isPrimary,
      ownedLabel: isPrimary ? '常用车' : '已拥有',
      swatchHex: hex(m.defaultVisual.paintColor ?? 0x3b6f78),
      testRideModelId: q.mode === 'shop' ? m.modelId : undefined,
      targetVehicleId: ownedInstance?.id,
      specs: [
        {
          label: '极速',
          valueText: `${m.stockGearKmh[3]} → ${m.hardCapKmh} km/h`,
          ratio: Math.min(1, m.hardCapKmh / 120),
        },
        {label: '起步', valueText: `${Math.round(m.accelScale * 100)}%`, ratio: Math.min(1, m.accelScale / 1.6)},
        {
          label: '压弯',
          valueText: m.feel,
          ratio: m.leanRating,
        },
        {label: '续航', valueText: `${m.capacityScale.toFixed(2)}×`, ratio: Math.min(1, m.capacityScale / 1.95)},
        {
          label: '夜灯',
          valueText: headlight ? '双透镜' : '暖白灯',
          ratio: m.defaultVisual.headlightTier === 2 ? 1 : headlight ? 0.76 : 0.45,
        },
        {
          label: '炫酷上限',
          valueText: `${flexTier(maxFlexScore(m.modelId)).name} · ${maxFlexScore(m.modelId)}`,
          ratio: Math.min(1, maxFlexScore(m.modelId) / 220),
        },
      ],
    }
  })
}

export function upgradeCards(s: Readonly<GameState>): RenderCard[] {
  const veh = activeVehicleOf(s)
  const modelDef = veh ? PERSONAL_EBIKE_MODELS[veh.modelId] : null
  return EBIKE_UPGRADE_CATALOG.map(upg => {
    const part = UPGRADE_PART[upg.kind]
    const curLv = veh ? veh.upgrades[part.field] : 0
    const maxLv = modelDef ? modelDef.maxUpgrades[part.field] : 0
    const disabledReason = !veh
      ? '先买一辆电摩才能改装'
      : upg.level > maxLv
        ? `这台车最高只能改到 Lv${maxLv}`
        : undefined
    return {
      key: `ebike_upgrade:${upg.id}`,
      itemType: 'ebike_upgrade',
      itemId: upg.id,
      name: upg.name,
      sub: upg.summary.replace(/（受车型极速上限钳位）/, ''),
      desc: upg.summary,
      price: upg.price,
      owned: !!veh && curLv >= upg.level,
      active: !!veh && curLv === upg.level,
      ownedLabel: curLv === upg.level ? '已安装' : '已含在高级里',
      section: part.label,
      sectionMeta: veh ? `已装 Lv${curLv} · 上限 Lv${maxLv}` : undefined,
      targetVehicleId: veh?.id,
      disabledReason,
    }
  })
}

function visualCards(s: Readonly<GameState>): RenderCard[] {
  const veh = activeVehicleOf(s)
  const modelDef = veh ? PERSONAL_EBIKE_MODELS[veh.modelId] : null
  // 改装件（轮毂、车膜、恶魔眼……）只在乐群路桂火改装的改装台卖，电驴行只卖漆、配件和套件。
  return EBIKE_VISUAL_CATALOG.filter(vis => vis.category !== 'mod')
    .sort(
      (a, b) => ['paint', 'accessory', 'kit'].indexOf(a.category) - ['paint', 'accessory', 'kit'].indexOf(b.category),
    )
    .map(vis => {
      const allowed = !!modelDef && modelDef.allowedVisuals.includes(vis.slotKey)
      const applied = !!veh && isEbikeVisualApplied(veh.visual, vis.id)
      // IDOK-1115：已拥有按这辆车的购买记录，不按当前外观（否则换装后会被重复收费）。
      const owned = !!veh && veh.ownedVisualIds.includes(vis.id)
      const disabledReason = !veh ? '先买一辆电摩才能改外观' : !allowed ? '这台车装不了这一项' : undefined
      const colorNum = vis.patch.paintColor ?? vis.patch.underglowColor ?? vis.patch.angelEyeColor
      return {
        key: `ebike_visual:${vis.id}`,
        itemType: 'ebike_visual',
        itemId: vis.id,
        name: vis.name,
        sub: vis.summary,
        desc: vis.summary,
        price: vis.price,
        owned,
        active: owned && applied,
        ownedLabel: owned && applied ? '使用中' : '已购买',
        section: VISUAL_SECTION[vis.category],
        swatchHex: colorNum !== undefined ? hex(colorNum) : undefined,
        targetVehicleId: veh?.id,
        disabledReason,
      }
    })
}

function serviceCards(s: Readonly<GameState>): RenderCard[] {
  const veh = activeVehicleOf(s)
  return Object.values(EBIKE_SERVICE_CATALOG).map(svc => {
    const price = veh
      ? (svc.fixedPrice ?? calcFullServiceCost(veh.batteryPct, veh.durabilityPct))
      : (svc.fixedPrice ?? 0)
    const isFull = !veh
      ? false
      : svc.id === 'slow_charge'
        ? veh.batteryPct >= 80
        : svc.id === 'fast_charge'
          ? veh.batteryPct >= 100
          : svc.id === 'full_repair'
            ? veh.durabilityPct >= 100
            : veh.batteryPct >= 100 && veh.durabilityPct >= 100
    return {
      key: `ebike_service:${svc.id}`,
      itemType: 'ebike_service',
      itemId: svc.id,
      name: svc.name,
      sub: svc.summary,
      desc: svc.summary,
      price,
      owned: isFull,
      active: isFull,
      ownedLabel: '无需处理',
      targetVehicleId: veh?.id,
      disabledReason: !veh ? '还没有个人电摩' : isFull ? '这台车已经满了，不用处理' : undefined,
    }
  })
}

export function buildCards(q: ShelfQuery, s: Readonly<GameState>): RenderCard[] {
  if (q.mode === 'smoke') return smokeCards(q)
  if (isOutfitShelf(q)) return outfitCards(q, s)
  if (q.tab === 'models') return modelCards(q, s)
  if (q.tab === 'upgrades') return upgradeCards(s)
  if (q.tab === 'visuals') return visualCards(s)
  return serviceCards(s)
}
