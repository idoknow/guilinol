import {smokeEnabled} from '../citizen/use-item'
import {isGlobalHotkeyBlocked} from '../walk/input-guard'
import {getActiveSaveSnapshot} from '../game/save'
import {hasPass, PASS_NAME} from '../onboarding/pass'
import {bindingLabel, hits} from '../input/keymap'
import {currentUser} from './account'
import './hotbar.css'
import {camera} from '../gear/cameras'
import {onPrefs, prefs} from './prefs'

// 物品栏（IDOK-238）：徒步时屏幕底部居中的滚轮菜单——空手 / 相机 / 香烟 / 角色卡 /（水边）鱼竿 /（放飞后）遥控器。
// 默认空手；按数字键、滚轮或点格子切换。只有选中「相机」时手上才拿机身、右臂才抬到胸前。
// 每次进游戏都从空手开始，不记忆。

export type HotbarSlot = 'hand' | 'camera' | 'smoke' | 'card' | 'fishing'

let slot: HotbarSlot = 'hand'
let bar: HTMLElement | null = null
let touchPill: HTMLButtonElement | null = null
let cardTip: HTMLButtonElement | null = null
let fishingButton:HTMLButtonElement|null=null
let peekTimer = 0
let lastWheelAt = 0
let openingCard = false
const SLOT_LABELS: Record<HotbarSlot, string> = {hand: '空手', camera: '相机', smoke: '香烟', card: '角色卡', fishing: '鱼竿'}

function syncTouchPill() {
  if (!touchPill) return
  touchPill.textContent = `物品 · ${SLOT_LABELS[slot] ?? '空手'}`
}

function syncCardTip() {
  if (!cardTip) return
  const active = slot === 'card' && !!bar && !bar.hidden
  cardTip.hidden = !active
  if (active) cardTip.textContent = `按 ${bindingLabel('useItem')} 或点击查看 ${PASS_NAME}`
}

async function openPassCard() {
  if (openingCard || document.querySelector('.gp-claim')) return
  if (!hasPass()) {
    window.dispatchEvent(
      new CustomEvent('walk:toast', {
        detail: {text: `还没领取 ${PASS_NAME}，先到两江机场到达厅「旅客服务」柜台领取`, ms: 3200},
      }),
    )
    if (slot === 'card') selectSlot('hand')
    return
  }
  openingCard = true
  selectSlot('card')
  try {
    const {presentPassCard} = await import('../onboarding/pass-card')
    const user = currentUser()
    await presentPassCard(
      user
        ? {uid: user.uid, nickname: user.nickname, mode: 'view'}
        : {nickname: '游客', mode: 'view'},
    )
  } finally {
    openingCard = false
    if (slot === 'card') selectSlot('hand')
  }
}

/** 切物品时短时淡入物品栏，停止操作 2.5 秒后自动隐藏。 */
export function peekHotbar(durationMs = 2500) {
  if (!bar) return
  bar.classList.add('hotbar--peek')
  clearTimeout(peekTimer)
  peekTimer = window.setTimeout(() => {
    bar?.classList.remove('hotbar--peek')
  }, durationMs)
}
export function showFishingSlot(near:boolean){if(fishingButton&&fishingButton.hidden===near)fishingButton.hidden=!near}

/** street-hud 在徒步时写 data-ride=foot，骑车 / 开车 / 坐船时写交通工具种类。 */
export function riding() {
  const ride = document.body.dataset.ride
  return !!ride && ride !== 'foot'
}

export function hotbarSlot(): HotbarSlot {
  return slot
}

export function selectSlot(next: HotbarSlot) {
  if (slot === 'fishing' && next !== slot) window.dispatchEvent(new Event('fishing:cancel'))
  if (slot === 'smoke' && next !== slot) window.dispatchEvent(new Event('smoke:cancel'))
  slot = next
  syncTouchPill()
  syncCardTip()
  if (!bar) return
  for (const button of Array.from(bar.querySelectorAll<HTMLButtonElement>('.hotbar-slot'))) {
    const on = button.dataset.slot === slot
    button.classList.toggle('on', on)
    button.setAttribute('aria-pressed', String(on))
  }
}

/** 每帧调用：只在徒步、且没有被拍照 / 相机包 / 骑行等界面占用时显示。 */
export function showHotbar(on: boolean) {
  if (!on && (slot === 'fishing' || slot === 'card')) selectSlot('hand')
  if (!bar) return
  if (touchPill) touchPill.hidden = !on
  if (bar.hidden === !on) return
  bar.hidden = !on
  syncCardTip()
  if (!on) {
    clearTimeout(peekTimer)
    bar.classList.remove('hotbar--peek')
  }
  if (on) document.body.dataset.hotbar = 'on'
  else delete document.body.dataset.hotbar
}

// IDOK-542: every slot's picture is a 刻线小像 drawn in CSS (hotbar.css .hotbar-slot::before, ico-*.svg masks picked by
// data-slot / data-act): 空手 ico-hand、相机 ico-camera、香烟 ico-smoke、鱼竿 ico-rod、遥控器 ico-remote.
// 香烟不在物品栏买：只在十字街南方大厦楼下的烟铺（game/shops.ts shop_shizijie_smoke）走进去买，见 docs/smoking.md。
// No inline SVG here; the <span> name stays for the selected slot and for 「丢弃」.
export function mountHotbar() {
  if (bar) return
  bar = document.createElement('nav')
  bar.className = 'hotbar hotbar--auto'
  bar.hidden = true
  bar.setAttribute('aria-label', '物品栏')
  bar.innerHTML = `
    <button type="button" class="hotbar-slot" data-slot="hand" title="空手（1）" aria-label="空手（1）">
      <kbd>1</kbd><span>空手</span>
    </button>
    <button type="button" class="hotbar-slot" data-slot="camera" title="相机（2）" aria-label="相机（2）">
      <kbd>2</kbd><span>相机</span>
    </button>`
  if (smokeEnabled()) {
    bar.insertAdjacentHTML('beforeend', `<button type="button" class="hotbar-slot" data-slot="smoke" title="香烟（3）" aria-label="香烟（3）"><kbd>3</kbd><b class="pack-count"></b><span>香烟</span></button>`)
    const count = bar.querySelector('.pack-count')!
    const refresh = () => {
      const n = getActiveSaveSnapshot().packs.length
      count.textContent = String(n)
      count.classList.toggle('empty', n === 0)
    }
    refresh()
    window.addEventListener('glol:save-written',refresh)
  }
  bar.insertAdjacentHTML('beforeend',`<button type="button" class="hotbar-slot hotbar-card" data-slot="card" title="角色卡（4）" aria-label="角色卡（4）"><kbd>4</kbd><span>角色卡</span></button>`)
  bar.insertAdjacentHTML('beforeend',`<button hidden type="button" class="hotbar-slot hotbar-rod" data-slot="fishing" title="鱼竿（5）" aria-label="鱼竿（5）"><kbd>5</kbd><span>鱼竿</span></button>`)
  // IDOK-526: 无人机遥控器 —— 只有场上停着一台无人机时才出现，点它直接进遥控画面。
  bar.insertAdjacentHTML('beforeend',`<button hidden type="button" class="hotbar-slot hotbar-drone" data-act="drone" title="无人机遥控器（6）" aria-label="无人机遥控器（6）"><kbd>6</kbd><span>遥控器</span></button>`)
  const droneButton = bar.querySelector<HTMLButtonElement>('.hotbar-drone')!
  fishingButton=bar.querySelector('[data-slot=fishing]')
  for (const button of Array.from(bar.querySelectorAll<HTMLButtonElement>('.hotbar-slot'))) {
    button.addEventListener('pointerdown', event => event.preventDefault())
    if (button.dataset.slot) button.addEventListener('click', () => {
      if (button.dataset.slot === 'smoke') window.dispatchEvent(new Event('smoke:slot'))
      else if (button.dataset.slot === 'card') void openPassCard()
      else if(button.dataset.slot==='fishing')window.dispatchEvent(new Event('fishing:slot'))
      else selectSlot(button.dataset.slot as HotbarSlot)
    })
  }
  window.addEventListener('keydown', event => {
    if (!bar || bar.hidden || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    if (riding()) return // 骑行时 1–4 是档位
    // IDOK-1149：开着设置/地图/成就/牌桌等浮层时不在背后换手持物。
    if (isGlobalHotkeyBlocked(event.target, {allowPhoto: true})) return
    if (event.code === 'Digit3' && smokeEnabled()) { window.dispatchEvent(new Event('smoke:slot')); peekHotbar() }
    else if (event.code === 'Digit1') { selectSlot('hand'); peekHotbar() }
    else if (event.code === 'Digit2') { selectSlot('camera'); peekHotbar() }
    else if (event.code === 'Digit4') { peekHotbar(); void openPassCard() }
    else if (event.code === 'Digit5' && fishingButton && !fishingButton.hidden) { window.dispatchEvent(new Event('fishing:slot')); peekHotbar() }
    else if (event.code === 'Digit6' && droneButton && !droneButton.hidden) { window.dispatchEvent(new Event('drone:rc')); peekHotbar() }
    else if (slot === 'card' && (hits(event.code, 'useItem') || event.code === 'Enter' || event.code === 'NumpadEnter')) {
      event.preventDefault()
      void openPassCard()
    }
  })
  // 滚轮切换物品（GTA V 风格：平时隐藏物品栏，滚轮切换时浮现 2.5s 后自动淡出；Alt+滚轮留给微调视距）
  window.addEventListener('wheel', event => {
    if (!bar || bar.hidden || riding() || event.altKey || event.ctrlKey || event.metaKey) return
    if (Math.abs(event.deltaY) < 4) return
    if (isGlobalHotkeyBlocked(event.target, {allowPhoto: true})) return
    const target = event.target as Element | null
    if (target?.closest('.im-menu,.pause-menu,.chat-panel,.mp-roster,.about-panel,dialog')) return
    const now = performance.now()
    if (now - lastWheelAt < 90) return
    lastWheelAt = now
    const available: HotbarSlot[] = ['hand', 'camera']
    if (smokeEnabled() && getActiveSaveSnapshot().packs.length > 0) available.push('smoke')
    available.push('card')
    if (fishingButton && !fishingButton.hidden) available.push('fishing')
    const idx = available.indexOf(slot)
    const dir = event.deltaY > 0 ? 1 : -1
    const next = available[(idx + dir + available.length) % available.length]
    if (next === 'smoke') window.dispatchEvent(new Event('smoke:slot'))
    else if (next === 'fishing') window.dispatchEvent(new Event('fishing:slot'))
    else selectSlot(next)
    peekHotbar(next === 'card' ? 3200 : 2500)
  }, {passive: true})
  cardTip = document.createElement('button')
  cardTip.type = 'button'
  cardTip.className = 'hotbar-card-tip'
  cardTip.hidden = true
  cardTip.addEventListener('pointerdown', event => event.preventDefault())
  cardTip.onclick = () => void openPassCard()
  document.body.append(cardTip)
  // 触屏端提供轻触按钮展开/收起物品栏（≥42px 热区），无需滚轮也能单手切换
  touchPill = document.createElement('button')
  touchPill.type = 'button'
  touchPill.className = 'hotbar-touch-pill'
  touchPill.hidden = true
  touchPill.setAttribute('aria-label', '切换手持物品')
  touchPill.onclick = () => {
    if (!bar) return
    if (bar.classList.contains('hotbar--peek')) {
      clearTimeout(peekTimer)
      bar.classList.remove('hotbar--peek')
    } else {
      peekHotbar(4000)
    }
  }
  document.body.append(touchPill)
  // 遥控器格子的显隐由无人机模式在放置 / 收回 / 进出遥控时广播。
  const syncDrone = (info?:{placed?:boolean; rc?:boolean}) => {
    if (!droneButton) return
    const placed = info ? !!info.placed : droneButton.dataset.placed === '1'
    droneButton.hidden = !placed
    droneButton.dataset.placed = String(placed)
    const rc = !!info?.rc
    droneButton.classList.toggle('on', rc)
    droneButton.title = rc ? '遥控中（6）' : '无人机遥控器（6）'
    droneButton.setAttribute('aria-pressed', String(rc))
    if (rc) selectSlot('hand')
  }
  window.addEventListener('drone:slot', event => syncDrone((event as CustomEvent<{placed:boolean; rc:boolean}>).detail))
  droneButton.addEventListener('pointerdown', event => event.preventDefault())
  droneButton.addEventListener('click', () => window.dispatchEvent(new Event('drone:rc')))
  const label = () => {
    const name = camera(prefs().gear.equipped)?.name
    const camButton = bar?.querySelector<HTMLButtonElement>('[data-slot=camera]')
    if (camButton) camButton.title = name ? `相机 · ${name}（2）` : '相机（2）'
  }
  label()
  onPrefs(label)
  document.body.append(bar)
  selectSlot(slot)
}

export function showSmokeDiscard(on:boolean){
  const button=bar?.querySelector<HTMLButtonElement>('[data-slot=smoke]')
  if(!button || button.dataset.discard===String(on))return
  button.dataset.discard=String(on)
  button.setAttribute('aria-label',on?'丢弃香烟':'香烟')
  button.querySelector('span')!.textContent=on?'丢弃':'香烟'
}
