// Esc 暂停菜单页（GTA V Pause Menu 风格）：
// 按 Esc 或点左上「菜单」不再直接跳回封面首页，而是打开带标签导航的暂停菜单。
import './pause-menu.css'
import {getPlayMode} from '../game/play-mode'
import {currentUser, openAccount} from './account'
import {openGuide} from './guide'
import {closeInteractionMenu, openInteractionMenu} from './interaction-menu'
import {openSettings} from './settings'

export interface PauseMenuHooks {
  onPause: () => void
  onResume: () => void
  onReturnTitle: () => void
}

let mask: HTMLDivElement | null = null
let metaEl: HTMLElement | null = null
let activeHooks: PauseMenuHooks | null = null

function clickDom(selector: string) {
  document.querySelector<HTMLElement>(selector)?.click()
}

export function isPauseMenuOpen(): boolean {
  return Boolean(mask && !mask.hidden)
}

export function closePauseMenu(resume = true) {
  if (!mask || mask.hidden) return
  mask.hidden = true
  delete document.body.dataset.pauseMenu
  if (resume) activeHooks?.onResume()
}

export function openPauseMenu(hooks: PauseMenuHooks) {
  activeHooks = hooks
  closeInteractionMenu()
  ensureMounted()
  if (!mask) return
  hooks.onPause()
  const user = currentUser()
  const modeLabel = getPlayMode() === 'solo' ? '单人模式' : '联机 / 游览模式'
  if (metaEl) {
    metaEl.textContent = user ? `${user.nickname} · ${modeLabel}` : modeLabel
  }
  mask.hidden = false
  document.body.dataset.pauseMenu = '1'
}

function ensureMounted() {
  if (mask) return
  mask = document.createElement('div')
  mask.className = 'pause-mask'
  mask.hidden = true
  mask.innerHTML = `<div class="pause-panel" role="dialog" aria-modal="true" aria-labelledby="pause-title">
    <header class="pause-top">
      <div class="pause-brand"><h2 id="pause-title">暂停菜单</h2><small class="pause-meta"></small></div>
      <button type="button" class="about-close" aria-label="关闭暂停菜单">关闭</button>
    </header>
    <nav class="pause-tabs" aria-label="暂停菜单分类">
      <button type="button" class="pause-tab" data-tab="overview" aria-selected="true">总览</button>
      <button type="button" class="pause-tab" data-tab="map">大地图</button>
      <button type="button" class="pause-tab" data-tab="book">名胜景册</button>
      <button type="button" class="pause-tab" data-tab="account">我的账号</button>
      <button type="button" class="pause-tab" data-tab="guide">玩法与按键</button>
      <button type="button" class="pause-tab" data-tab="settings">设置</button>
    </nav>
    <div class="pause-body">
      <div class="pause-grid">
        <button type="button" class="pause-card" data-act="map"><b>桂林大地图</b><span>搜索地标、查看路线并一键传送</span></button>
        <button type="button" class="pause-card" data-act="interact"><b>快捷互动菜单（M）</b><span>衣橱、寻车、起飞、拍照、时辰天气与表情</span></button>
        <button type="button" class="pause-card" data-act="book"><b>名胜景册</b><span>查看十处桂林名胜印章收集进度</span></button>
        <button type="button" class="pause-card" data-act="account"><b>我的账号与背包</b><span>查看个人信息、修改外形或打开背包</span></button>
        <button type="button" class="pause-card" data-act="guide"><b>玩法与按键指南</b><span>查看完整键位与触屏手势说明</span></button>
        <button type="button" class="pause-card" data-act="settings"><b>游戏设置</b><span>调整画质、视野、音效与自定义键位</span></button>
      </div>
      <ul class="pause-keys" aria-label="精简核心快捷键">
        <li><span>移动 / 奔跑 / 跳</span><span><kbd>WASD</kbd> <kbd>Shift</kbd> <kbd>Space</kbd></span></li>
        <li><span>通用交互 / 上下车</span><kbd>F</kbd></li>
        <li><span>切换手持物品</span><kbd>滚轮</kbd></li>
        <li><span>第一/三人称 · 视距</span><span><kbd>T</kbd> / <kbd>C</kbd></span></li>
        <li><span>快捷互动菜单</span><kbd>M</kbd></li>
        <li><span>暂停菜单 / 地图</span><kbd>Esc</kbd></li>
      </ul>
    </div>
    <footer class="pause-foot">
      <button type="button" class="ui-btn ui-btn--ghost" data-act="home">返回主界面</button>
      <div class="pause-foot-actions">
        <button type="button" class="ui-btn ui-btn--seal" data-act="resume">继续游戏</button>
      </div>
    </footer>
  </div>`

  metaEl = mask.querySelector<HTMLElement>('.pause-meta')

  const runAction = (act: string) => {
    if (act === 'overview') return
    if (act === 'resume') {
      closePauseMenu(true)
      return
    }
    if (act === 'home') {
      closePauseMenu(false)
      activeHooks?.onReturnTitle()
      return
    }
    if (act === 'interact') {
      closePauseMenu(true)
      openInteractionMenu()
      return
    }
    closePauseMenu(true)
    if (act === 'map') clickDom('.minimap')
    else if (act === 'book') clickDom('.dock-buttons .btn-book, [data-act="book"]')
    else if (act === 'account') void openAccount()
    else if (act === 'guide') openGuide('keys')
    else if (act === 'settings') openSettings()
  }

  const closeBtn = mask.querySelector<HTMLButtonElement>('.about-close')
  if (closeBtn) closeBtn.onclick = () => closePauseMenu(true)
  mask.addEventListener('click', event => {
    if (event.target === mask) closePauseMenu(true)
  })
  for (const btn of Array.from(mask.querySelectorAll<HTMLButtonElement>('[data-act], [data-tab]'))) {
    btn.onclick = () => runAction(btn.dataset.act ?? btn.dataset.tab ?? 'overview')
  }
  window.addEventListener(
    'keydown',
    event => {
      if (event.code === 'Escape' && isPauseMenuOpen()) {
        event.preventDefault()
        event.stopImmediatePropagation()
        closePauseMenu(true)
      }
    },
    true,
  )
  document.body.append(mask)
}
