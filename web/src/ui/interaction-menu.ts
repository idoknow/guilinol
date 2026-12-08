// L 键快捷互动菜单（GTA V Interaction Menu，固定在区 1 左上角）。
// 电脑端按 L 呼出，支持 ↑↓ / Enter / Backspace 与鼠标点选；手机端通过顶部「互动」按钮打开，大热区点选。
import './interaction-menu.css'
import {getPlayMode} from '../game/play-mode'
import {isGlobalHotkeyBlocked} from '../walk/input-guard'
import {editCharacter} from './account'
import {prefs, setPrefs} from './prefs'

interface MenuEntry {
  label: string
  hint?: string
  show?: () => boolean
  children?: () => MenuEntry[]
  run?: () => void
}

function clickSelector(selector: string, fallbackToast?: string) {
  const el = document.querySelector<HTMLElement>(selector)
  if (el) {
    el.click()
    return true
  }
  if (fallbackToast) {
    window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: fallbackToast, ms: 2400}}))
  }
  return false
}

const isSolo = () => getPlayMode() === 'solo'

function rootEntries(): MenuEntry[] {
  return [
    {
      label: '载具与出行',
      hint: '›',
      children: () => [
        {
          label: '起飞 / 落地',
          hint: '飞行视角',
          show: () => !isSolo(),
          run: () => clickSelector('.btn-mode', '当前模式不支持自由飞行'),
        },
        {
          label: '查看电动车位置',
          hint: '寻车',
          show: isSolo,
          run: () => clickSelector('.btn-hail', '附近暂无可定位的电动车'),
        },
        {
          label: '复位到最近路面',
          hint: '防卡死',
          run: () => clickSelector('.btn-unstuck', '当前无需复位'),
        },
      ],
    },
    {
      label: '外形与装备',
      hint: '›',
      children: () => [
        {
          label: '随身衣橱',
          show: isSolo,
          run: () => window.dispatchEvent(new CustomEvent('game:open-wardrobe')),
        },
        {
          label: '修改角色外形',
          run: () => void editCharacter(),
        },
        {
          label: '我的背包',
          run: () => location.assign('/backpack.html'),
        },
        {
          label: '相机包',
          run: () => clickSelector('.dock-buttons .btn-gear, [data-act="gear"]', '相机包暂不可用'),
        },
        {
          label: '无人机机库',
          run: () => clickSelector('.dock-buttons .btn-drone, [data-act="drone"]', '无人机功能暂不可用'),
        },
      ],
    },
    {
      label: '拍照与环境',
      hint: '›',
      children: () => [
        {
          label: '进入拍照模式',
          run: () => clickSelector('.dock-buttons .btn-photo, [data-act="photo"]', '拍照功能暂不可用'),
        },
        {
          label: '时辰 · 晨',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="dawn"]'),
        },
        {
          label: '时辰 · 午',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="noon"]'),
        },
        {
          label: '时辰 · 昏',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="dusk"]'),
        },
        {
          label: '时辰 · 夜',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="night"]'),
        },
        {
          label: '天气 · 晴',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="clear"]'),
        },
        {
          label: '天气 · 雾',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="mist"]'),
        },
        {
          label: '天气 · 雨',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="rain"]'),
        },
        {
          label: '时间流转开 / 关',
          show: () => !isSolo(),
          run: () => clickSelector('.sky-ui [data-sky="flow"]'),
        },
      ],
    },
    {
      label: '玩法与社交',
      hint: '›',
      children: () => [
        {
          label: '大地图与传送',
          run: () => clickSelector('.minimap', '地图加载中'),
        },
        {
          label: '接活大厅',
          show: isSolo,
          run: () => window.dispatchEvent(new CustomEvent('game:open-missions')),
        },
        {
          label: '名胜景册',
          run: () => clickSelector('.dock-buttons .btn-book, [data-act="book"]', '景册暂不可用'),
        },
        {
          label: '表情动作',
          run: () => clickSelector('.emote-toggle', '步行状态下可使用表情动作'),
        },
        {
          label: '同城玩家名册',
          show: () => !isSolo(),
          run: () => clickSelector('.hud-mp, .mp-roster-toggle', '当前未连接联机房间'),
        },
      ],
    },
    {
      label: '显示与反馈',
      hint: '›',
      children: () => [
        {
          label: '性能读数显示',
          hint: prefs().stats.fps || prefs().stats.net || prefs().stats.online ? '开' : '关',
          run: () => {
            const current = prefs().stats
            const next = !(current.fps || current.net || current.online)
            setPrefs(value => ({...value, stats: {fps: next, net: next, online: next}}))
            render()
          },
        },
        {
          label: '报错 / 意见反馈',
          run: () => clickSelector('.dock-buttons .btn-feedback, [data-act="feedback"]', '反馈入口暂不可用'),
        },
      ],
    },
  ]
}

interface StackFrame {
  title: string
  getEntries: () => MenuEntry[]
  index: number
}

let root: HTMLElement | null = null
let titleEl: HTMLElement | null = null
let backBtn: HTMLButtonElement | null = null
let listEl: HTMLUListElement | null = null
const stack: StackFrame[] = []

function visibleEntries(frame: StackFrame): MenuEntry[] {
  return frame.getEntries().filter(item => !item.show || item.show())
}

function render() {
  if (!root || !titleEl || !backBtn || !listEl || stack.length === 0) return
  const frame = stack[stack.length - 1]
  const items = visibleEntries(frame)
  if (frame.index >= items.length) frame.index = Math.max(0, items.length - 1)
  titleEl.textContent = frame.title
  backBtn.hidden = stack.length <= 1
  listEl.replaceChildren()
  items.forEach((item, idx) => {
    const li = document.createElement('li')
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'im-item'
    if (idx === frame.index) btn.dataset.active = '1'
    const labelSpan = document.createElement('span')
    labelSpan.textContent = item.label
    btn.append(labelSpan)
    if (item.hint) {
      const hint = document.createElement('small')
      hint.textContent = item.hint
      btn.append(hint)
    }
    btn.onmouseenter = () => {
      if (frame.index === idx) return
      frame.index = idx
      syncActive()
    }
    btn.onclick = () => activate(item)
    li.append(btn)
    listEl?.append(li)
  })
}

function syncActive() {
  if (!listEl || stack.length === 0) return
  const activeIdx = stack[stack.length - 1].index
  Array.from(listEl.querySelectorAll<HTMLButtonElement>('.im-item')).forEach((btn, idx) => {
    if (idx === activeIdx) {
      btn.dataset.active = '1'
      btn.scrollIntoView({block: 'nearest'})
    } else {
      delete btn.dataset.active
    }
  })
}

function activate(item: MenuEntry) {
  if (item.children) {
    stack.push({title: item.label, getEntries: item.children, index: 0})
    render()
    return
  }
  const keepOpen =
    item.label === '性能读数显示' ||
    item.label.startsWith('时辰') ||
    item.label.startsWith('天气') ||
    item.label.startsWith('时间流转')
  if (!keepOpen) closeInteractionMenu()
  item.run?.()
}

export function isInteractionMenuOpen(): boolean {
  return Boolean(root && !root.hidden)
}

export function openInteractionMenu() {
  ensureMounted()
  if (!root) return
  stack.length = 0
  stack.push({title: '快捷互动菜单', getEntries: rootEntries, index: 0})
  root.hidden = false
  document.body.dataset.interactionMenu = '1'
  // IDOK-1134: the menu keeps movement free (interaction-menu.css) but needs a visible cursor to click its
  // rows, so hand the lock back here instead of registering .im-menu as a movement-blocking modal.
  document.exitPointerLock?.()
  render()
}

export function closeInteractionMenu() {
  if (!root || root.hidden) return
  root.hidden = true
  delete document.body.dataset.interactionMenu
  stack.length = 0
}

export function toggleInteractionMenu() {
  if (isInteractionMenuOpen()) closeInteractionMenu()
  else openInteractionMenu()
}

function ensureMounted() {
  if (root) return
  root = document.createElement('aside')
  root.className = 'im-menu'
  root.hidden = true
  root.setAttribute('aria-label', '快捷互动菜单')
  root.innerHTML = `<header class="im-head"><button type="button" class="im-back" hidden>← 返回</button><h2>快捷互动菜单</h2><button type="button" class="im-close" aria-label="关闭">×</button></header>
    <ul class="im-list" role="menu"></ul>
    <footer class="im-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 确认</span><span><kbd>L</kbd> 关闭</span></footer>`
  titleEl = root.querySelector('h2')
  backBtn = root.querySelector<HTMLButtonElement>('.im-back')
  listEl = root.querySelector<HTMLUListElement>('.im-list')
  if (backBtn) {
    backBtn.onclick = () => {
      if (stack.length > 1) {
        stack.pop()
        render()
      }
    }
  }
  const closeBtn = root.querySelector<HTMLButtonElement>('.im-close')
  if (closeBtn) closeBtn.onclick = () => closeInteractionMenu()
  document.body.append(root)
}

let bound = false
export function bindInteractionMenu() {
  if (bound) return
  bound = true
  ensureMounted()
  window.addEventListener(
    'keydown',
    event => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (document.body.hasAttribute('data-home')) return
      if (isInteractionMenuOpen()) {
        if (event.code === 'KeyL' || event.code === 'Escape') {
          event.preventDefault()
          event.stopImmediatePropagation()
          closeInteractionMenu()
          return
        }
        const frame = stack[stack.length - 1]
        if (!frame) return
        const items = visibleEntries(frame)
        if (event.code === 'ArrowUp') {
          event.preventDefault()
          if (items.length) {
            frame.index = (frame.index - 1 + items.length) % items.length
            syncActive()
          }
          return
        }
        if (event.code === 'ArrowDown') {
          event.preventDefault()
          if (items.length) {
            frame.index = (frame.index + 1) % items.length
            syncActive()
          }
          return
        }
        if (event.code === 'Enter' || event.code === 'ArrowRight') {
          event.preventDefault()
          const target = items[frame.index]
          if (target) activate(target)
          return
        }
        if (event.code === 'Backspace' || event.code === 'ArrowLeft') {
          event.preventDefault()
          if (stack.length > 1) {
            stack.pop()
            render()
          } else {
            closeInteractionMenu()
          }
          return
        }
        return
      }
      // 骑车、开车、坐船时 L 仍归车灯/船灯，互动菜单只在步行时用 L 打开。
      if (event.code === 'KeyL' && !document.body.hasAttribute('data-aboard') && !isGlobalHotkeyBlocked(event.target)) {
        event.preventDefault()
        openInteractionMenu()
      }
    },
    true,
  )
}
