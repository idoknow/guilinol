// 左侧菜单（IDOK-1173，取代 #1025 的居中暂停菜单）：按 Esc 或点左上「菜单」从左边滑出一块上宽下窄的斜切半透明深色面板，
// 三页：切换模式（联机 / 游览 + 大地图等入口；单人模式不再列出）、我的角色（外形、衣橱、背包、账号）、设置（settings.ts 八大类）。
// 菜单打开时游戏暂停，右侧仍露出 3D 画面；点画面空白处、Esc、「继续游戏」都会关闭并恢复。
import './pause-menu.css'
import {getPlayMode, type PlayMode} from '../game/play-mode'
import {currentUser, editCharacter, initial, isAdminUser, onUser, openAccount} from './account'
import {openGuide} from './guide'
import {closeInteractionMenu} from './interaction-menu'
import {mpEnabled} from './mp-pref'
import {mountSettings, isCapturingKey, type SettingsCategory} from './settings'

export type MenuMode = 'mp' | 'solo' | 'tour'
export type MenuTab = 'mode' | 'role' | 'settings'

export interface PauseMenuHooks {
  onPause: () => void
  onResume: () => void
  onReturnTitle: () => void
  /** 切换玩法模式；菜单已先关闭，进入流程自带加载遮罩。 */
  onSwitchMode?: (mode: PlayMode, online: boolean) => void
}

const MODES: {id: MenuMode; name: string; hint: string; icon: string}[] = [
  {id: 'mp', name: '联机模式', hint: '同城玩家一起逛街、接单、聊天', icon: 'mp'},
  {id: 'solo', name: '单人模式', hint: '一个人慢慢逛，不连联机服', icon: 'solo'},
  {id: 'tour', name: '游览模式', hint: '飞遍名胜、集印章，没有车流', icon: 'tour'},
]
// 菜单里只给联机 / 游览两张卡；单人模式不再作为入口，但旧存档或链接进来时仍按「单人模式」显示标题。
const MODE_CARDS = MODES.filter(mode => mode.id !== 'solo')

let mask: HTMLDivElement | null = null
let activeHooks: PauseMenuHooks | null = null
let tab: MenuTab = 'mode'

function currentMode(): MenuMode {
  if (getPlayMode() === 'tour') return 'tour'
  return mpEnabled() ? 'mp' : 'solo'
}

function clickDom(selector: string) {
  document.querySelector<HTMLElement>(selector)?.click()
}

export function isPauseMenuOpen(): boolean {
  return Boolean(mask && !mask.hidden)
}

// 菜单开着时游戏暂停：body 下除主画布（boot/scene.ts 直接挂在 body 上）和菜单外的常驻 HUD 先藏起来，
// 免得从半透明面板底下透出来；关菜单原样恢复。用行内样式而不是 CSS 规则，谁的样式表都盖不过它。
const KEEP = new Set(['CANVAS', 'SCRIPT', 'STYLE', 'LINK', 'DIALOG', 'NOSCRIPT'])
let veiled: {el: HTMLElement; was: string; transition: string}[] = []
function veilHud() {
  if (veiled.length) return
  for (const el of Array.from(document.body.children)) {
    if (!(el instanceof HTMLElement) || el === mask || KEEP.has(el.tagName) || el.style.visibility === 'hidden')
      continue
    veiled.push({el, was: el.style.visibility, transition: el.style.transition})
    // 有的层给 visibility 配了过渡，会拖着不藏；藏的这一下关掉过渡。
    el.style.transition = 'none'
    el.style.visibility = 'hidden'
  }
}
function unveilHud() {
  for (const {el, was, transition} of veiled) {
    el.style.visibility = was
    el.style.transition = transition
  }
  veiled = []
}

export function closePauseMenu(resume = true) {
  if (!mask || mask.hidden) return
  mask.hidden = true
  unveilHud()
  delete document.body.dataset.pauseMenu
  if (resume) activeHooks?.onResume()
}

/** 入口登记一次钩子，别处（拍照条「水印设置」）经 openSettings() 事件也能打开菜单。 */
export function registerPauseMenu(hooks: PauseMenuHooks) {
  activeHooks = hooks
}

export function openPauseMenu(hooks?: PauseMenuHooks, open?: MenuTab, settingsCategory?: SettingsCategory) {
  if (hooks) activeHooks = hooks
  if (!activeHooks) return
  closeInteractionMenu()
  ensureMounted()
  if (!mask) return
  const wasOpen = isPauseMenuOpen()
  if (!wasOpen) activeHooks.onPause()
  showTab(open ?? (wasOpen ? tab : 'mode'), settingsCategory)
  paintMode()
  paintRole()
  mask.hidden = false
  document.body.dataset.pauseMenu = '1'
  veilHud()
  mask.querySelector<HTMLElement>('.pm-panel')?.focus({preventScroll: true})
}

function showTab(next: MenuTab, settingsCategory?: SettingsCategory) {
  tab = next
  if (!mask) return
  for (const button of Array.from(mask.querySelectorAll<HTMLButtonElement>('[data-tab]'))) {
    const on = button.dataset.tab === next
    button.classList.toggle('on', on)
    button.setAttribute('aria-selected', String(on))
  }
  for (const page of Array.from(mask.querySelectorAll<HTMLElement>('[data-page]')))
    page.hidden = page.dataset.page !== next
  const settingsPage = mask.querySelector<HTMLElement>('[data-page="settings"]')
  if (next === 'settings' && settingsPage) mountSettings(settingsPage, settingsCategory)
}

function paintMode() {
  if (!mask) return
  const mode = currentMode()
  for (const card of Array.from(mask.querySelectorAll<HTMLButtonElement>('[data-mode]'))) {
    const on = card.dataset.mode === mode
    card.classList.toggle('on', on)
    card.setAttribute('aria-pressed', String(on))
    const tag = card.querySelector<HTMLElement>('.pm-mode-tag')
    if (tag) tag.textContent = on ? '当前' : '切换'
  }
  const meta = mask.querySelector<HTMLElement>('.pm-meta')
  const user = currentUser()
  const name = MODES.find(item => item.id === mode)?.name ?? ''
  if (meta) meta.textContent = user ? `${user.nickname} · ${name}` : name
}

function paintRole() {
  if (!mask) return
  const user = currentUser()
  const text = (selector: string, value: string) => {
    const el = mask?.querySelector<HTMLElement>(selector)
    if (el) el.textContent = value
  }
  text('.pm-avatar', user ? initial(user.nickname) : '客')
  text('.pm-role-name', user?.nickname ?? '游客')
  text('.pm-role-sub', user ? `UID ${user.uid}` : '登录后可保存角色和背包')
  for (const el of Array.from(mask.querySelectorAll<HTMLElement>('[data-need-user]'))) el.hidden = !user
  for (const el of Array.from(mask.querySelectorAll<HTMLElement>('[data-need-guest]'))) el.hidden = Boolean(user)
  for (const el of Array.from(mask.querySelectorAll<HTMLElement>('[data-need-solo]')))
    el.hidden = !user || getPlayMode() !== 'solo'
  for (const el of Array.from(mask.querySelectorAll<HTMLElement>('[data-need-admin]'))) el.hidden = !isAdminUser(user)
}

const ico = (name: string) => `<i class="pm-ico" data-ico="${name}" aria-hidden="true"></i>`

function ensureMounted() {
  if (mask) return
  mask = document.createElement('div')
  mask.className = 'pause-mask'
  mask.hidden = true
  mask.innerHTML = `<div class="pm-panel" role="dialog" aria-modal="true" aria-labelledby="pm-title" tabindex="-1">
    <header class="pm-top">
      <div class="pm-brand"><h2 id="pm-title">菜单</h2><small class="pm-meta"></small></div>
      <button type="button" class="pm-close" data-act="resume" aria-label="关闭菜单，继续游戏">${ico('close')}</button>
    </header>
    <nav class="pm-tabs" role="tablist" aria-label="菜单分页">
      <button type="button" role="tab" class="pm-tab" data-tab="mode">${ico('mode')}<span>切换模式</span></button>
      <button type="button" role="tab" class="pm-tab" data-tab="role">${ico('role')}<span>我的角色</span></button>
      <button type="button" role="tab" class="pm-tab" data-tab="settings">${ico('settings')}<span>设置</span></button>
    </nav>
    <div class="pm-body">
      <section class="pm-page" data-page="mode" role="tabpanel" aria-label="切换模式">
        <div class="pm-modes">${MODE_CARDS.map(
          mode => `<button type="button" class="pm-mode" data-mode="${mode.id}">
          ${ico(mode.icon)}<span class="pm-mode-text"><b>${mode.name}</b><small>${mode.hint}</small></span><span class="pm-mode-tag"></span></button>`,
        ).join('')}</div>
        <h3 class="pm-sub">常用</h3>
        <div class="pm-links">
          <button type="button" class="pm-link" data-act="map">${ico('map')}<span>桂林大地图</span></button>
          <button type="button" class="pm-link" data-act="book">${ico('book')}<span>名胜景册</span></button>
          <button type="button" class="pm-link" data-act="guide">${ico('guide')}<span>玩法与按键</span></button>
          <button type="button" class="pm-link" data-act="title">${ico('home')}<span>返回主界面</span></button>
          <button type="button" class="pm-link" data-act="admin" data-need-admin hidden>${ico('admin')}<span>管理后台</span></button>
        </div>
      </section>
      <section class="pm-page" data-page="role" role="tabpanel" aria-label="我的角色" hidden>
        <div class="pm-role-card"><span class="pm-avatar" aria-hidden="true"></span><span class="pm-role-text"><b class="pm-role-name"></b><small class="pm-role-sub"></small></span></div>
        <div class="pm-links">
          <button type="button" class="pm-link" data-act="assets" data-need-solo>${ico('wardrobe')}<span>我的资产</span></button>
          <button type="button" class="pm-link" data-act="look" data-need-user>${ico('look')}<span>修改外形</span></button>
          <button type="button" class="pm-link" data-act="pack" data-need-user>${ico('pack')}<span>我的背包</span></button>
          <button type="button" class="pm-link" data-act="account" data-need-user>${ico('role')}<span>账号资料</span></button>
          <button type="button" class="pm-link" data-act="account" data-need-guest>${ico('role')}<span>登录 / 注册</span></button>
        </div>
      </section>
      <section class="pm-page pm-page--settings" data-page="settings" role="tabpanel" aria-label="设置" hidden></section>
    </div>
    <div class="pm-foot">
      <button type="button" class="pm-resume" data-act="resume">${ico('play')}<span>继续游戏</span><kbd>Esc</kbd></button>
    </div>
  </div>`

  const runAction = (act: string) => {
    if (act === 'resume') return closePauseMenu(true)
    if (act === 'title') {
      closePauseMenu(false)
      activeHooks?.onReturnTitle()
      return
    }
    closePauseMenu(true)
    if (act === 'map') clickDom('.minimap')
    else if (act === 'book') clickDom('.dock-buttons .btn-book, [data-act="book"]:not(.pm-link)')
    else if (act === 'guide') openGuide('keys')
    // 管理后台另开标签页，游戏这边的连接和进度不断
    else if (act === 'admin') window.open('/admin/', '_blank', 'noopener')
    else if (act === 'account') void openAccount()
    else if (act === 'look') void editCharacter()
    else if (act === 'assets')
      window.dispatchEvent(new CustomEvent('game:open-assets', {detail: {category: 'clothing'}}))
    else if (act === 'pack') location.assign('/backpack.html')
  }

  for (const button of Array.from(mask.querySelectorAll<HTMLButtonElement>('[data-act]'))) {
    button.onclick = () => runAction(button.dataset.act ?? '')
  }
  for (const button of Array.from(mask.querySelectorAll<HTMLButtonElement>('[data-tab]'))) {
    button.onclick = () => showTab(button.dataset.tab as MenuTab)
  }
  for (const card of Array.from(mask.querySelectorAll<HTMLButtonElement>('[data-mode]'))) {
    card.onclick = () => {
      const mode = card.dataset.mode as MenuMode
      if (mode === currentMode() || !activeHooks?.onSwitchMode) return closePauseMenu(true)
      const switchMode = activeHooks.onSwitchMode
      closePauseMenu(false)
      switchMode(mode === 'tour' ? 'tour' : 'solo', mode === 'mp')
    }
  }
  // 点面板外（右侧露出的画面）关闭。
  mask.addEventListener('click', event => {
    if (event.target === mask) closePauseMenu(true)
  })
  window.addEventListener(
    'keydown',
    event => {
      if (event.code !== 'Escape' || !isPauseMenuOpen()) return
      // 设置里正在改键：这一下 Esc 是「取消改键」，不关菜单。
      if (event.defaultPrevented || isCapturingKey()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      closePauseMenu(true)
    },
    true,
  )
  window.addEventListener('glol:play-mode', paintMode)
  window.addEventListener('glol:mp-pref', paintMode)
  onUser(() => {
    paintRole()
    paintMode()
  })
  document.body.append(mask)
}

window.addEventListener('glol:open-settings', event => {
  openPauseMenu(undefined, 'settings', (event as CustomEvent<SettingsCategory | undefined>).detail)
})
