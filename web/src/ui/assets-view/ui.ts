import './assets-view.css'
import {
  DEFAULT_EQUIPPED_OUTFIT,
  EBIKE_UPGRADE_CATALOG,
  EBIKE_VISUAL_CATALOG,
  isEbikeVisualApplied,
  OUTFIT_ITEMS,
  OUTFIT_ITEMS_BY_ID,
  OUTFIT_PRESETS,
  type OutfitItemDef,
  type OutfitSlot,
  PERSONAL_EBIKE_MODELS,
} from '../../game/catalog'
import {
  equipOutfit,
  equipOutfitItem,
  equipOutfitPreset,
  executePurchase,
  selectActivePersonalVehicle,
  setAutoHelmetOnRide,
} from '../../game/commerce'
import {getState, type OwnedPersonalEbike} from '../../game/state'
import type {FittingTabId} from '../../walk/fitting-stage'
import type {AssetsCategory, AssetsViewPreset} from './stage'
import {nearestShopPhrase} from '../../game/shops'

export interface AssetsUiHooks {
  onSelectCategory(category: AssetsCategory): boolean
  onSelectClothingTab(tab: FittingTabId): void
  onSelectVehicle(vehicle: OwnedPersonalEbike | null): void
  onVehicleVisualChanged(vehicle: OwnedPersonalEbike | null): void
  onOutfitChanged(): void
  onSummonVehicle(vehicleId: string): void
  onDrag(dx: number, dy: number): void
  onZoom(delta: number): void
  onViewPreset(preset: AssetsViewPreset): void
  onToggleHeadlight(): boolean
  onExpandFromCelebrate(): void
  onClose(confirmedCelebrate: boolean): void
}

export interface AssetsUiOpenOptions {
  category: AssetsCategory
  vehicleId?: string
  celebrate?: boolean
}

export interface AssetsUiHandle {
  open(opts: AssetsUiOpenOptions): void
  close(): void
  isOpen(): boolean
  getStageEl(): HTMLElement
  getSelectedVehicle(): OwnedPersonalEbike | null
  getClothingTab(): FittingTabId
  setStatus(text: string): void
  refresh(): void
  dispose(): void
}

const CLOTHING_TABS: readonly {id: FittingTabId; label: string}[] = [
  {id: 'presets', label: '整套'},
  {id: 'top', label: '上装'},
  {id: 'bottom', label: '下装'},
  {id: 'shoes', label: '鞋履'},
  {id: 'hat', label: '头饰'},
  {id: 'bag', label: '背包'},
]

const SLOT_ORDER: readonly OutfitSlot[] = ['top', 'bottom', 'shoes', 'hat', 'bag']

const SLOT_LABELS: Record<OutfitSlot, string> = {
  top: '上装',
  bottom: '下装',
  shoes: '鞋履',
  hat: '头饰',
  bag: '背包',
}

function ownedVehiclesSorted(): OwnedPersonalEbike[] {
  return Object.values(getState().garage.vehicles).sort((a, b) => a.purchasedAt - b.purchasedAt)
}

function countOwnedClothing(): number {
  const s = getState().wardrobe
  const presets = new Set(s.ownedPresetIds)
  const items = new Set(s.ownedItemIds)
  const ownedPresetCount = OUTFIT_PRESETS.filter(
    p => presets.has(p.id) || Object.values(p.items).every(id => items.has(id)),
  ).length
  const ownedItemCount = OUTFIT_ITEMS.filter(item => items.has(item.id)).length
  return ownedPresetCount + ownedItemCount
}

function colorHexOfVehicle(v: OwnedPersonalEbike): string {
  const def = PERSONAL_EBIKE_MODELS[v.modelId]
  const raw = v.visual.paintColor ?? def?.defaultVisual.paintColor ?? 0x3b6f78
  return `#${raw.toString(16).padStart(6, '0')}`
}

function vehicleSpeedCap(v: OwnedPersonalEbike): number {
  const def = PERSONAL_EBIKE_MODELS[v.modelId]
  if (!def) return 45
  const bonus = (v.upgrades.motorLevel ?? 0) * 6 + (v.upgrades.controllerLevel ?? 0) * 7
  return Math.min(def.hardCapKmh, def.stockGearKmh[3] + bonus)
}

function vehicleEffectiveCapacity(v: OwnedPersonalEbike): number {
  const def = PERSONAL_EBIKE_MODELS[v.modelId]
  if (!def) return 1
  return def.capacityScale * (1 + (v.upgrades.batteryLevel ?? 0) * 0.35)
}

function vehicleEffectiveDrainPct(v: OwnedPersonalEbike): number {
  const def = PERSONAL_EBIKE_MODELS[v.modelId]
  if (!def) return 100
  return Math.round(def.drainMul * Math.max(0.7, 1 - (v.upgrades.batteryLevel ?? 0) * 0.05) * 100)
}

function vehicleEffectiveAccelPct(v: OwnedPersonalEbike): number {
  const def = PERSONAL_EBIKE_MODELS[v.modelId]
  if (!def) return 100
  return Math.round(def.accelScale * (1 + (v.upgrades.motorLevel ?? 0) * 0.09) * 100)
}

function upgradeLabel(kind: 'motor' | 'controller' | 'battery', level: number): string {
  if (level <= 0) return '原厂配置'
  return EBIKE_UPGRADE_CATALOG.find(u => u.kind === kind && u.level === level)?.name ?? `Lv${level}`
}

function formatDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '刚刚入库'
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day} ${hh}:${mm}`
}

function describeVehicleVisualSummary(v: OwnedPersonalEbike): string[] {
  const tags: string[] = []
  const vis = v.visual
  if (vis.preset === 'ghostfire') tags.push('鬼火夜城套')
  else if (vis.preset === 'neon') tags.push('漓江青霓虹套')
  if (vis.windshield === 'tinted') tags.push('熏黑竞速风挡')
  else if (vis.windshield === 'clear') tags.push('透明加高风挡')
  if (vis.topbox === 'delivery') tags.push('恒温稳汤外卖箱')
  else if (vis.topbox === 'commuter') tags.push('通勤硬壳尾箱')
  if ((vis.headlightTier ?? 0) >= 2) tags.push('双透镜远近光')
  else if ((vis.headlightTier ?? 0) >= 1) tags.push('强光远近灯')
  if (vis.angelEye) tags.push('星环天使眼')
  if (vis.underglow) tags.push('底盘霓虹灯带')
  if (vis.goldShock) tags.push('鎏金液压避震')
  if (vis.tailWing) tags.push('碳纹定风尾翼')
  if (vis.exhaust) tags.push('双出装饰尾喉')
  if (!tags.length) tags.push('原厂素车外观')
  return tags
}

function buildVehicleSpecs(v: OwnedPersonalEbike) {
  const def = PERSONAL_EBIKE_MODELS[v.modelId]
  const curTop = vehicleSpeedCap(v)
  const cap = def?.hardCapKmh ?? 60
  const accelPct = vehicleEffectiveAccelPct(v)
  const capScale = vehicleEffectiveCapacity(v)
  const drainPct = vehicleEffectiveDrainPct(v)
  const hlTier = v.visual.headlightTier ?? def?.defaultVisual.headlightTier ?? 0
  return [
    {label: '极速（当前/上限）', valueText: `${curTop} / ${cap} km/h`, ratio: Math.min(1, curTop / 120)},
    {label: '起步扭矩', valueText: `${accelPct}%`, ratio: Math.min(1, accelPct / 200)},
    {
      label: '压弯极限',
      valueText:
        v.modelId === 'xiangshan_gt' ? '高阶运动倾角' : v.modelId === 'city_range' ? '稳态巡航倾角' : '轻巧通勤倾角',
      ratio: v.modelId === 'xiangshan_gt' ? 0.96 : v.modelId === 'city_range' ? 0.78 : 0.64,
    },
    {
      label: '电池续航',
      valueText: `${capScale.toFixed(2)}× · 耗电 ${drainPct}%`,
      ratio: Math.min(1, capScale / 3.8),
    },
    {
      label: '夜灯光束',
      valueText: hlTier >= 2 ? '双透镜远近光 Lv2' : hlTier >= 1 ? '强光远近灯' : '省电暖白灯',
      ratio: hlTier >= 2 ? 1 : hlTier >= 1 ? 0.74 : 0.45,
    },
    {
      label: '可改槽位',
      valueText: def
        ? `${def.allowedVisuals.length} 外观 · Lv${def.maxUpgrades.motorLevel}/${def.maxUpgrades.controllerLevel}/${def.maxUpgrades.batteryLevel}`
        : '-',
      ratio: Math.min(1, (def?.allowedVisuals.length ?? 3) / 10),
    },
  ]
}

export function createAssetsUi(hooks: AssetsUiHooks): AssetsUiHandle {
  const root = document.createElement('section')
  root.className = 'assets-view'
  root.hidden = true
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', '我的资产')
  root.innerHTML = `
    <div class="av-stage" data-av-stage>
      <div class="av-stage-top" data-av-browse-top>
        <div class="av-stage-badge"><b data-av-stage-name></b><small data-av-stage-sub></small></div>
        <div class="av-stage-tools" data-av-tools></div>
      </div>
      <div class="av-celebrate-head" data-av-cel-head hidden>
        <span class="av-celebrate-pill" data-av-cel-pill>喜提新车 · 已入车库</span>
        <h2 data-av-cel-title></h2>
        <p class="av-celebrate-sub" data-av-cel-sub></p>
        <div class="av-celebrate-stats" data-av-cel-stats></div>
      </div>
      <div class="av-stage-hint">
        <span class="av-pc">拖动旋转 360° · 滚轮缩放</span>
        <span class="av-touch">滑动旋转 360° · 双指缩放</span>
      </div>
      <div class="av-celebrate-foot" data-av-cel-foot hidden>
        <div class="av-summon-tip">
          <span class="av-summon-tip-ico" aria-hidden="true">提</span>
          <div>
            <span class="av-pc">之后随时按 <kbd>L</kbd> 打开「互动菜单」→「我的电动车」，即可一键召唤到身边</span>
            <span class="av-touch">之后随时点左上「互动」菜单 →「我的电动车」，即可一键召唤到身边</span>
          </div>
        </div>
        <div class="av-celebrate-actions">
          <button type="button" class="av-btn" data-av-act="manage">查看车辆详情</button>
          <button type="button" class="av-btn av-btn--primary" data-av-act="confirm">确认收下 <kbd>Enter</kbd></button>
        </div>
      </div>
    </div>
    <aside class="av-drawer" aria-label="资产目录">
      <div class="av-head">
        <div class="av-head-title">
          <h2>我的资产</h2>
          <small>切换服装或车辆，左侧可 360° 旋转查看</small>
        </div>
        <button type="button" class="av-close" data-av-act="close" aria-label="关闭我的资产">返回 <kbd>Esc</kbd></button>
      </div>
      <div class="av-l1" role="tablist" aria-label="资产一级分类">
        <button type="button" role="tab" class="av-l1-btn" data-av-l1="clothing"><span>服装</span><span class="av-l1-count" data-av-count="clothing">0</span></button>
        <button type="button" role="tab" class="av-l1-btn" data-av-l1="vehicle"><span>车辆</span><span class="av-l1-count" data-av-count="vehicle">0</span></button>
      </div>
      <div class="av-l2" role="tablist" aria-label="服装部位" data-av-l2></div>
      <div class="av-list" data-av-list></div>
      <div class="av-foot" data-av-foot>
        <p class="av-status" data-av-status hidden></p>
        <div class="av-summon-tip" data-av-veh-tip hidden>
          <span class="av-summon-tip-ico" aria-hidden="true">提</span>
          <div>
            <span class="av-pc">之后随时按 <kbd>L</kbd> 打开「互动菜单」→「我的电动车」一键召唤</span>
            <span class="av-touch">之后随时点左上「互动」→「我的电动车」一键召唤</span>
          </div>
        </div>
        <div class="av-actions" data-av-actions></div>
      </div>
    </aside>
  `
  document.body.append(root)

  const stageEl = root.querySelector<HTMLElement>('[data-av-stage]') ?? root
  const browseTopEl = root.querySelector<HTMLElement>('[data-av-browse-top]')
  const stageNameEl = root.querySelector<HTMLElement>('[data-av-stage-name]')
  const stageSubEl = root.querySelector<HTMLElement>('[data-av-stage-sub]')
  const toolsEl = root.querySelector<HTMLElement>('[data-av-tools]')
  const celHeadEl = root.querySelector<HTMLElement>('[data-av-cel-head]')
  const celPillEl = root.querySelector<HTMLElement>('[data-av-cel-pill]')
  const celTitleEl = root.querySelector<HTMLElement>('[data-av-cel-title]')
  const celSubEl = root.querySelector<HTMLElement>('[data-av-cel-sub]')
  const celStatsEl = root.querySelector<HTMLElement>('[data-av-cel-stats]')
  const celFootEl = root.querySelector<HTMLElement>('[data-av-cel-foot]')
  const l2El = root.querySelector<HTMLElement>('[data-av-l2]')
  const listEl = root.querySelector<HTMLElement>('[data-av-list]')
  const statusEl = root.querySelector<HTMLElement>('[data-av-status]')
  const vehTipEl = root.querySelector<HTMLElement>('[data-av-veh-tip]')
  const actionsEl = root.querySelector<HTMLElement>('[data-av-actions]')

  let opened = false
  let openedAt = 0
  let category: AssetsCategory = 'clothing'
  let clothingTab: FittingTabId = 'presets'
  let selectedVehicleId: string | null = null
  let highlightVehicleId: string | null = null
  let celebrating = false
  let headlightOn = true
  let moreVehicleInfoOpen = false
  let moreClothingInfoOpen = false
  let visualClickSeq = 0

  // 舞台 360° 拖动与双指缩放（Pointer Events，键鼠和触屏一套代码）
  const pointers = new Map<number, {x: number; y: number}>()
  let lastPinchDist = 0

  function pinchDistance(): number {
    if (pointers.size < 2) return 0
    const pts = Array.from(pointers.values())
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
  }

  stageEl.addEventListener('pointerdown', event => {
    if (!opened) return
    if (event.target instanceof Element && event.target.closest('button')) return
    stageEl.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
    stageEl.classList.add('dragging')
    if (pointers.size >= 2) lastPinchDist = pinchDistance()
  })
  stageEl.addEventListener('pointermove', event => {
    if (!opened) return
    const prev = pointers.get(event.pointerId)
    if (!prev) return
    const dx = event.clientX - prev.x
    const dy = event.clientY - prev.y
    prev.x = event.clientX
    prev.y = event.clientY
    if (pointers.size >= 2) {
      const dist = pinchDistance()
      if (lastPinchDist > 0 && dist > 0) hooks.onZoom((lastPinchDist - dist) * 4.5)
      lastPinchDist = dist
    } else {
      hooks.onDrag(dx, dy)
    }
  })
  const releasePointer = (event: PointerEvent) => {
    pointers.delete(event.pointerId)
    if (pointers.size < 2) lastPinchDist = 0
    if (pointers.size === 0) stageEl.classList.remove('dragging')
  }
  stageEl.addEventListener('pointerup', releasePointer)
  stageEl.addEventListener('pointercancel', releasePointer)
  stageEl.addEventListener(
    'wheel',
    event => {
      if (!opened) return
      event.preventDefault()
      hooks.onZoom(event.deltaY)
    },
    {passive: false},
  )

  function setStatus(text: string) {
    if (!statusEl) return
    statusEl.textContent = text
    statusEl.hidden = !text
  }

  function currentVehicle(): OwnedPersonalEbike | null {
    const list = ownedVehiclesSorted()
    if (!list.length) return null
    if (selectedVehicleId) {
      const found = list.find(v => v.id === selectedVehicleId)
      if (found) return found
    }
    const activeId = getState().garage.activeVehicleId
    return list.find(v => v.id === activeId) ?? list[list.length - 1]
  }

  function renderTools() {
    if (!toolsEl) return
    toolsEl.innerHTML = ''
    if (category === 'clothing') {
      const defs: readonly {label: string; preset: AssetsViewPreset}[] = [
        {label: '正面', preset: 'front'},
        {label: '背面', preset: 'back'},
        {label: '重置', preset: 'reset'},
      ]
      for (const item of defs) {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'av-tool-btn'
        btn.textContent = item.label
        btn.onclick = () => hooks.onViewPreset(item.preset)
        toolsEl.append(btn)
      }
    } else {
      const lightBtn = document.createElement('button')
      lightBtn.type = 'button'
      lightBtn.className = `av-tool-btn${headlightOn ? ' on' : ''}`
      lightBtn.textContent = headlightOn ? '车灯：开' : '车灯：关'
      lightBtn.onclick = () => {
        headlightOn = hooks.onToggleHeadlight()
        renderTools()
      }
      const resetBtn = document.createElement('button')
      resetBtn.type = 'button'
      resetBtn.className = 'av-tool-btn'
      resetBtn.textContent = '重置视角'
      resetBtn.onclick = () => hooks.onViewPreset('reset')
      toolsEl.append(lightBtn, resetBtn)
    }
  }

  function renderCelebrate(v: OwnedPersonalEbike | null) {
    if (!v) return
    const def = PERSONAL_EBIKE_MODELS[v.modelId]
    const total = ownedVehiclesSorted().length
    if (celPillEl) celPillEl.textContent = `喜提新车 · ${def?.tierLabel ?? '个人座驾'}`
    if (celTitleEl) celTitleEl.textContent = v.nickname?.trim() || def?.name || '个人电动车'
    if (celSubEl) celSubEl.textContent = def?.summary ?? '已停放至个人车库，可随时一键召唤。'
    if (celStatsEl) {
      celStatsEl.innerHTML = ''
      const chips = [
        `极速 ${vehicleSpeedCap(v)} km/h`,
        `电池 ${vehicleEffectiveCapacity(v).toFixed(2)}×`,
        `车库第 ${total} 辆`,
      ]
      for (const text of chips) {
        const span = document.createElement('span')
        span.className = 'av-stat-chip'
        span.textContent = text
        celStatsEl.append(span)
      }
    }
  }

  function renderStageMeta() {
    if (browseTopEl) browseTopEl.hidden = celebrating
    if (celHeadEl) celHeadEl.hidden = !celebrating
    if (celFootEl) celFootEl.hidden = !celebrating
    root.classList.toggle('assets-view--celebrate', celebrating)

    if (celebrating) {
      renderCelebrate(currentVehicle())
      return
    }
    if (category === 'clothing') {
      const tabLabel = CLOTHING_TABS.find(t => t.id === clothingTab)?.label ?? '整套'
      if (stageNameEl) stageNameEl.textContent = '我的服装'
      if (stageSubEl) stageSubEl.textContent = tabLabel
    } else {
      const v = currentVehicle()
      const def = v ? PERSONAL_EBIKE_MODELS[v.modelId] : undefined
      if (stageNameEl) stageNameEl.textContent = v ? v.nickname?.trim() || def?.name || '个人电动车' : '我的车辆'
      if (stageSubEl) stageSubEl.textContent = v ? (def?.tierLabel ?? '个人座驾') : '暂未拥有'
    }
    renderTools()
  }

  function createClothingMoreInfoCard(): HTMLElement {
    const s = getState()
    const wrap = document.createElement('div')
    wrap.className = 'av-detail'

    const toggleBtn = document.createElement('button')
    toggleBtn.type = 'button'
    toggleBtn.className = 'av-more-toggle'
    toggleBtn.setAttribute('aria-expanded', String(moreClothingInfoOpen))
    toggleBtn.innerHTML = `<span>${moreClothingInfoOpen ? '收起更多信息' : '查看更多信息'}</span><span class="av-more-arrow">${moreClothingInfoOpen ? '▲' : '▼'}</span>`
    toggleBtn.onclick = () => {
      moreClothingInfoOpen = !moreClothingInfoOpen
      render()
    }
    wrap.append(toggleBtn)

    if (moreClothingInfoOpen) {
      const body = document.createElement('div')
      body.className = 'av-more-body'

      const head = document.createElement('div')
      head.className = 'av-detail-sec-title'
      head.textContent = '当前全身穿搭明细'
      body.append(head)

      const slotsList = document.createElement('div')
      slotsList.className = 'av-kv-list'
      for (const slot of SLOT_ORDER) {
        const id = s.wardrobe.equipped[slot]
        const item = OUTFIT_ITEMS_BY_ID[id]
        const row = document.createElement('div')
        row.className = 'av-kv-row'
        const k = document.createElement('span')
        k.className = 'av-kv-k'
        k.textContent = SLOT_LABELS[slot]
        const vEl = document.createElement('span')
        vEl.className = 'av-kv-v'
        if (item) {
          const dot = document.createElement('i')
          dot.className = 'av-mini-dot'
          dot.style.background = item.colorHex
          vEl.append(dot, document.createTextNode(item.name))
        } else {
          vEl.textContent = '默认'
        }
        row.append(k, vEl)
        slotsList.append(row)
      }
      body.append(slotsList)

      const helmetBtn = document.createElement('button')
      helmetBtn.type = 'button'
      helmetBtn.className = `av-toggle-row${s.wardrobe.autoHelmetOnRide ? ' on' : ''}`
      helmetBtn.innerHTML = `<span>骑电动车自动佩戴安全头盔</span><b>${s.wardrobe.autoHelmetOnRide ? '已开启' : '已关闭'}</b>`
      helmetBtn.onclick = () => {
        const next = !getState().wardrobe.autoHelmetOnRide
        setAutoHelmetOnRide(next)
        setStatus(next ? '已开启：骑电动车自动戴头盔' : '已关闭：骑电动车保持当前头饰')
        hooks.onOutfitChanged()
        render()
      }
      body.append(helmetBtn)

      const hint = document.createElement('p')
      hint.className = 'av-detail-note'
      hint.textContent = `已收集 ${s.wardrobe.ownedItemIds.length} 件单品、${s.wardrobe.ownedPresetIds.length} 套套装；前往${nearestShopPhrase('clothing')}可购入更多款式。`
      body.append(hint)

      wrap.append(body)
    }
    return wrap
  }

  function createVehicleInfoCard(v: OwnedPersonalEbike): HTMLElement {
    const def = PERSONAL_EBIKE_MODELS[v.modelId]
    const wrap = document.createElement('div')
    wrap.className = 'av-detail'

    // 实时车况总览（电量 / 耐久 / 里程 / 极速）
    const meters = document.createElement('div')
    meters.className = 'av-meters'
    const meterDefs = [
      {label: '剩余电量', pct: Math.round(v.batteryPct), tone: v.batteryPct <= 20 ? 'warn' : 'ok'},
      {label: '车身耐久', pct: Math.round(v.durabilityPct), tone: v.durabilityPct <= 35 ? 'warn' : 'ok'},
    ]
    for (const m of meterDefs) {
      const box = document.createElement('div')
      box.className = 'av-meter'
      box.innerHTML = `
        <div class="av-meter-head"><span>${m.label}</span><b>${m.pct}%</b></div>
        <div class="av-meter-bar"><i class="av-meter-fill av-meter-fill--${m.tone}" style="width:${Math.max(0, Math.min(100, m.pct))}%"></i></div>
      `
      meters.append(box)
    }
    wrap.append(meters)

    const quickRow = document.createElement('div')
    quickRow.className = 'av-quick-stats'
    const quickItems = [
      {k: 'S 挡极速', v: `${vehicleSpeedCap(v)} km/h`},
      {k: '累计里程', v: `${v.odometerKm.toFixed(1)} km`},
      {
        k: '动力改装',
        v: `Lv${v.upgrades.motorLevel}/${v.upgrades.controllerLevel}/${v.upgrades.batteryLevel}`,
      },
    ]
    for (const item of quickItems) {
      const cell = document.createElement('div')
      cell.className = 'av-quick-cell'
      cell.innerHTML = `<small>${item.k}</small><b>${item.v}</b>`
      quickRow.append(cell)
    }
    wrap.append(quickRow)

    // 查看更多信息展开按钮
    const toggleBtn = document.createElement('button')
    toggleBtn.type = 'button'
    toggleBtn.className = 'av-more-toggle'
    toggleBtn.setAttribute('aria-expanded', String(moreVehicleInfoOpen))
    toggleBtn.innerHTML = `<span>${moreVehicleInfoOpen ? '收起更多信息' : '查看更多信息'}</span><span class="av-more-arrow">${moreVehicleInfoOpen ? '▲' : '▼'}</span>`
    toggleBtn.onclick = () => {
      moreVehicleInfoOpen = !moreVehicleInfoOpen
      render()
    }
    wrap.append(toggleBtn)

    if (moreVehicleInfoOpen) {
      const body = document.createElement('div')
      body.className = 'av-more-body'

      // 1. 车型定位与专属特性
      if (def) {
        const desc = document.createElement('p')
        desc.className = 'av-detail-summary'
        desc.textContent = `${def.tierLabel} · ${def.summary}`
        body.append(desc)
        if (def.deliverySoupBonus) {
          const perk = document.createElement('div')
          perk.className = 'av-perk'
          perk.textContent = `专属特性：跑单防洒汤 -${Math.round(def.deliverySoupBonus * 100)}%`
          body.append(perk)
        }
      }

      // 2. 6 项性能规格条
      const specTitle = document.createElement('div')
      specTitle.className = 'av-detail-sec-title'
      specTitle.textContent = '性能参数'
      body.append(specTitle)

      const specList = document.createElement('div')
      specList.className = 'av-specs'
      for (const spec of buildVehicleSpecs(v)) {
        const row = document.createElement('div')
        row.className = 'av-spec-row'
        row.innerHTML = `
          <div class="av-spec-head"><span>${spec.label}</span><b>${spec.valueText}</b></div>
          <div class="av-spec-bar"><i style="width:${Math.round(spec.ratio * 100)}%"></i></div>
        `
        specList.append(row)
      }
      body.append(specList)

      // 3. 动力升级详情
      const upgTitle = document.createElement('div')
      upgTitle.className = 'av-detail-sec-title'
      upgTitle.textContent = '动力升级配置'
      body.append(upgTitle)

      const upgList = document.createElement('div')
      upgList.className = 'av-kv-list'
      const upgRows = [
        {
          k: '电机',
          v: `${upgradeLabel('motor', v.upgrades.motorLevel)}（${v.upgrades.motorLevel}/${def?.maxUpgrades.motorLevel ?? 0}）`,
        },
        {
          k: '电控',
          v: `${upgradeLabel('controller', v.upgrades.controllerLevel)}（${v.upgrades.controllerLevel}/${def?.maxUpgrades.controllerLevel ?? 0}）`,
        },
        {
          k: '电池',
          v: `${upgradeLabel('battery', v.upgrades.batteryLevel)}（${v.upgrades.batteryLevel}/${def?.maxUpgrades.batteryLevel ?? 0}）`,
        },
      ]
      for (const r of upgRows) {
        const row = document.createElement('div')
        row.className = 'av-kv-row'
        row.innerHTML = `<span class="av-kv-k">${r.k}</span><span class="av-kv-v">${r.v}</span>`
        upgList.append(row)
      }
      body.append(upgList)

      // 4. 当前已装外观 & 已拥有外观快速切换
      const visTitle = document.createElement('div')
      visTitle.className = 'av-detail-sec-title'
      visTitle.textContent = '当前外观与已拥有配件'
      body.append(visTitle)

      const visTags = document.createElement('div')
      visTags.className = 'av-chip-row'
      for (const label of describeVehicleVisualSummary(v)) {
        const chip = document.createElement('span')
        chip.className = 'av-chip'
        chip.textContent = label
        visTags.append(chip)
      }
      body.append(visTags)

      const ownedVisuals = EBIKE_VISUAL_CATALOG.filter(vis => v.ownedVisualIds.includes(vis.id))
      if (ownedVisuals.length > 0) {
        const ownWrap = document.createElement('div')
        ownWrap.className = 'av-owned-visuals'
        for (const vis of ownedVisuals) {
          const applied = isEbikeVisualApplied(v.visual, vis.id)
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = `av-vis-btn${applied ? ' on' : ''}`
          btn.textContent = applied ? `${vis.name} · 已装` : `装上 ${vis.name}`
          btn.disabled = applied
          btn.onclick = () => {
            const res = executePurchase({
              shopId: 'garage',
              itemType: 'ebike_visual',
              itemId: vis.id,
              targetVehicleId: v.id,
              expectedPrice: 0,
              idempotencyKey: `assets:vis:${v.id}:${vis.id}:${++visualClickSeq}`,
            })
            if (res.ok) {
              const updated = getState().garage.vehicles[v.id] ?? v
              setStatus(`已为爱车装上：${vis.name}`)
              hooks.onVehicleVisualChanged(updated)
              render()
            }
          }
          ownWrap.append(btn)
        }
        body.append(ownWrap)
      }

      // 5. 登记与保养信息
      const regTitle = document.createElement('div')
      regTitle.className = 'av-detail-sec-title'
      regTitle.textContent = '车库登记信息'
      body.append(regTitle)

      const regList = document.createElement('div')
      regList.className = 'av-kv-list'
      const regRows = [
        {k: '车型档位', v: def?.tierLabel ?? '个人电动车'},
        {k: '购入时间', v: formatDate(v.purchasedAt)},
        {k: '当前状态', v: v.parking ? '已停放在街面路边' : '停放在个人车库'},
      ]
      for (const r of regRows) {
        const row = document.createElement('div')
        row.className = 'av-kv-row'
        row.innerHTML = `<span class="av-kv-k">${r.k}</span><span class="av-kv-v">${r.v}</span>`
        regList.append(row)
      }
      body.append(regList)

      const note = document.createElement('p')
      note.className = 'av-detail-note'
      note.textContent = `需要快充、维修保养或购买更多动力/外观改装件，可前往${nearestShopPhrase('ebike')}办理。`
      body.append(note)

      wrap.append(body)
    }

    return wrap
  }

  function renderClothingList() {
    if (!listEl || !l2El || !actionsEl) return
    const s = getState()
    const ownedItems = new Set(s.wardrobe.ownedItemIds)
    const ownedPresets = new Set(s.wardrobe.ownedPresetIds)

    l2El.hidden = false
    l2El.innerHTML = ''
    for (const tab of CLOTHING_TABS) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.role = 'tab'
      btn.className = `av-l2-btn${clothingTab === tab.id ? ' on' : ''}`
      btn.setAttribute('aria-selected', String(clothingTab === tab.id))
      btn.textContent = tab.label
      btn.onclick = () => {
        clothingTab = tab.id
        hooks.onSelectClothingTab(tab.id)
        render()
      }
      l2El.append(btn)
    }

    listEl.innerHTML = ''
    if (clothingTab === 'presets') {
      const owned = OUTFIT_PRESETS.filter(
        p => ownedPresets.has(p.id) || Object.values(p.items).every(id => ownedItems.has(id)),
      )
      if (!owned.length) {
        const empty = document.createElement('div')
        empty.className = 'av-empty'
        empty.textContent = '还没有整套搭配，前往服装店逛逛吧。'
        listEl.append(empty)
      }
      for (const preset of owned) {
        const active = (Object.entries(preset.items) as [OutfitSlot, string][]).every(
          ([slot, id]) => s.wardrobe.equipped[slot] === id,
        )
        const topDef = OUTFIT_ITEMS.find(i => i.id === preset.items.top)
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = `av-card${active ? ' selected' : ''}`
        btn.innerHTML = `
          <span class="av-swatch" style="--swatch:${topDef?.colorHex ?? '#3b6f78'}">套</span>
          <span class="av-card-main">
            <span class="av-card-name"></span>
            <span class="av-card-meta"></span>
          </span>
          <span class="av-tag${active ? ' av-tag--on' : ''}">${active ? '穿戴中' : '换上'}</span>
        `
        const nameEl = btn.querySelector('.av-card-name')
        const metaEl = btn.querySelector('.av-card-meta')
        if (nameEl) nameEl.textContent = preset.name
        if (metaEl) metaEl.textContent = `${preset.tag} · ${preset.summary}`
        btn.onclick = () => {
          if (equipOutfitPreset(preset.id)) {
            setStatus(`已换上整套穿搭：${preset.name}`)
            hooks.onOutfitChanged()
            render()
          }
        }
        listEl.append(btn)
      }
    } else {
      const slot = clothingTab as OutfitSlot
      const items: OutfitItemDef[] = OUTFIT_ITEMS.filter(item => item.slot === slot && ownedItems.has(item.id))
      if (!items.length) {
        const empty = document.createElement('div')
        empty.className = 'av-empty'
        empty.textContent = `还没有已拥有的${SLOT_LABELS[slot]}，去街边服装店看看吧。`
        listEl.append(empty)
      }
      for (const item of items) {
        const active = s.wardrobe.equipped[slot] === item.id
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = `av-card${active ? ' selected' : ''}`
        btn.innerHTML = `
          <span class="av-swatch" style="--swatch:${item.colorHex}"></span>
          <span class="av-card-main">
            <span class="av-card-name"></span>
            <span class="av-card-meta"></span>
          </span>
          <span class="av-tag${active ? ' av-tag--on' : ''}">${active ? '穿戴中' : '换上'}</span>
        `
        const nameEl = btn.querySelector('.av-card-name')
        const metaEl = btn.querySelector('.av-card-meta')
        if (nameEl) nameEl.textContent = item.name
        if (metaEl) metaEl.textContent = item.description
        btn.onclick = () => {
          if (equipOutfitItem(item.id)) {
            setStatus(`已换上${SLOT_LABELS[slot]}：${item.name}`)
            hooks.onOutfitChanged()
            render()
          }
        }
        listEl.append(btn)
      }
    }

    listEl.append(createClothingMoreInfoCard())

    if (vehTipEl) vehTipEl.hidden = true
    actionsEl.className = 'av-actions av-actions--single'
    actionsEl.innerHTML = ''
    const resetBtn = document.createElement('button')
    resetBtn.type = 'button'
    resetBtn.className = 'av-btn'
    resetBtn.textContent = '恢复初始穿搭'
    resetBtn.onclick = () => {
      if (equipOutfit(DEFAULT_EQUIPPED_OUTFIT)) {
        setStatus('已恢复初始默认穿搭')
        hooks.onOutfitChanged()
        render()
      }
    }
    actionsEl.append(resetBtn)
  }

  function renderVehicleList() {
    if (!listEl || !l2El || !actionsEl) return
    const vehicles = ownedVehiclesSorted()
    const activeId = getState().garage.activeVehicleId
    const chosen = currentVehicle()
    selectedVehicleId = chosen?.id ?? null

    l2El.hidden = true
    listEl.innerHTML = ''
    if (!vehicles.length) {
      const empty = document.createElement('div')
      empty.className = 'av-empty'
      empty.textContent = `车库暂空，前往${nearestShopPhrase('ebike')}选购你的第一辆个人电动车。`
      listEl.append(empty)
    } else {
      for (const v of vehicles) {
        const def = PERSONAL_EBIKE_MODELS[v.modelId]
        const isPrimary = activeId === v.id
        const isSelected = chosen?.id === v.id
        const isFresh = highlightVehicleId === v.id
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = `av-card${isSelected ? ' selected' : ''}`
        const tagClass = isFresh ? 'av-tag av-tag--new' : isPrimary ? 'av-tag av-tag--on' : 'av-tag'
        const tagText = isFresh ? '刚刚提车' : isPrimary ? '当前主力' : (def?.badge ?? '车库')
        btn.innerHTML = `
          <span class="av-swatch" style="--swatch:${colorHexOfVehicle(v)}">车</span>
          <span class="av-card-main">
            <span class="av-card-name"></span>
            <span class="av-card-meta"></span>
          </span>
          <span class="${tagClass}">${tagText}</span>
        `
        const nameEl = btn.querySelector('.av-card-name')
        const metaEl = btn.querySelector('.av-card-meta')
        if (nameEl) nameEl.textContent = v.nickname?.trim() || def?.name || '个人电动车'
        if (metaEl)
          metaEl.textContent = `极速 ${vehicleSpeedCap(v)} km/h · 电量 ${Math.round(v.batteryPct)}% · 耐久 ${Math.round(v.durabilityPct)}%`
        btn.onclick = () => {
          selectedVehicleId = v.id
          setStatus('')
          hooks.onSelectVehicle(v)
          render()
        }
        listEl.append(btn)
      }
      if (chosen) {
        listEl.append(createVehicleInfoCard(chosen))
      }
    }

    if (vehTipEl) vehTipEl.hidden = vehicles.length === 0
    actionsEl.innerHTML = ''
    if (!chosen) {
      actionsEl.className = 'av-actions av-actions--single'
      const closeBtn = document.createElement('button')
      closeBtn.type = 'button'
      closeBtn.className = 'av-btn av-btn--primary'
      closeBtn.textContent = '返回街区'
      closeBtn.onclick = () => hooks.onClose(false)
      actionsEl.append(closeBtn)
      return
    }
    const isPrimary = activeId === chosen.id
    actionsEl.className = 'av-actions'
    const favBtn = document.createElement('button')
    favBtn.type = 'button'
    favBtn.className = 'av-btn'
    favBtn.textContent = isPrimary ? '当前主力车' : '设为常用车'
    favBtn.disabled = isPrimary
    favBtn.onclick = () => {
      if (selectActivePersonalVehicle(chosen.id)) {
        const def = PERSONAL_EBIKE_MODELS[chosen.modelId]
        setStatus(`已设为常用车：${chosen.nickname?.trim() || def?.name || '个人电动车'}`)
        render()
      }
    }
    const summonBtn = document.createElement('button')
    summonBtn.type = 'button'
    summonBtn.className = 'av-btn av-btn--primary'
    summonBtn.textContent = '立即召唤'
    summonBtn.onclick = () => hooks.onSummonVehicle(chosen.id)
    actionsEl.append(favBtn, summonBtn)
  }

  function render() {
    if (!opened) return
    const clothCount = root.querySelector<HTMLElement>('[data-av-count="clothing"]')
    const vehCount = root.querySelector<HTMLElement>('[data-av-count="vehicle"]')
    if (clothCount) clothCount.textContent = String(countOwnedClothing())
    if (vehCount) vehCount.textContent = String(ownedVehiclesSorted().length)

    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-av-l1]'))) {
      const on = btn.dataset.avL1 === category
      btn.classList.toggle('on', on)
      btn.setAttribute('aria-selected', String(on))
    }

    renderStageMeta()
    if (!celebrating) {
      if (category === 'clothing') renderClothingList()
      else renderVehicleList()
    }
  }

  root.addEventListener('click', event => {
    const target =
      event.target instanceof Element ? event.target.closest<HTMLElement>('[data-av-l1],[data-av-act]') : null
    if (!target) return
    const nextL1 = target.dataset.avL1 as AssetsCategory | undefined
    if (nextL1 && nextL1 !== category) {
      if (hooks.onSelectCategory(nextL1)) {
        category = nextL1
        setStatus('')
        render()
      }
      return
    }
    const act = target.dataset.avAct
    if (act === 'close') {
      hooks.onClose(false)
    } else if (act === 'confirm') {
      hooks.onClose(true)
    } else if (act === 'manage') {
      celebrating = false
      moreVehicleInfoOpen = true
      hooks.onExpandFromCelebrate()
      render()
    }
  })

  const onKeyDown = (event: KeyboardEvent) => {
    if (!opened) return
    const elapsed = performance.now() - openedAt
    if (event.code === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!celebrating || elapsed > 380) hooks.onClose(celebrating)
      return
    }
    if (celebrating && (event.code === 'Enter' || event.code === 'Space')) {
      const focusedManage =
        document.activeElement instanceof HTMLElement && document.activeElement.dataset.avAct === 'manage'
      if (!focusedManage) {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (elapsed > 420) hooks.onClose(true)
        return
      }
    }
    // 拦住所有游戏世界快捷键（WASD / L / M / H / F 等）
    if (event.code !== 'Tab') event.stopImmediatePropagation()
  }
  window.addEventListener('keydown', onKeyDown, true)

  return {
    open(opts) {
      opened = true
      openedAt = performance.now()
      category = opts.category
      celebrating = Boolean(opts.celebrate)
      selectedVehicleId = opts.vehicleId ?? selectedVehicleId
      highlightVehicleId = opts.celebrate ? (opts.vehicleId ?? null) : null
      headlightOn = true
      moreVehicleInfoOpen = false
      moreClothingInfoOpen = false
      setStatus('')
      root.hidden = false
      root.getBoundingClientRect()
      root.classList.add('show')
      render()
    },
    close() {
      if (!opened) return
      opened = false
      celebrating = false
      highlightVehicleId = null
      pointers.clear()
      stageEl.classList.remove('dragging')
      root.classList.remove('show')
      root.hidden = true
    },
    isOpen: () => opened,
    getStageEl: () => stageEl,
    getSelectedVehicle: currentVehicle,
    getClothingTab: () => clothingTab,
    setStatus,
    refresh: render,
    dispose() {
      window.removeEventListener('keydown', onKeyDown, true)
      root.remove()
    },
  }
}
