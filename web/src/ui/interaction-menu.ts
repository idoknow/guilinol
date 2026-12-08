// L 键快捷互动菜单（固定在区 1 左上角）。
// 电脑端按 L 呼出，↑↓ 选择、Enter / → 确认、Backspace / ← 返回、Esc 或 L 关闭，也可鼠标点选；
// 手机端通过顶部「互动」按钮打开，大热区点选。
// 首页直接放最常用的动作（召唤我的电动车、寻车、复位），其余功能分组收在二级菜单里。
import './interaction-menu.css'
import {getPlayMode} from '../game/play-mode'
import {isGlobalHotkeyBlocked} from '../walk/input-guard'
import {editCharacter} from './account'
import {prefs, setPrefs} from './prefs'

/** 互动菜单里「我的电动车」一栏的数据来源：单人模式下由步行系统（walk/shop-hooks.ts）登记，离开单人模式时撤销。 */
export interface GarageMenuVehicle {
  id: string
  name: string
  batteryPct: number
}
export interface GarageMenuProvider {
  /** 车库里的个人电动车，按购买先后排列。 */
  vehicles(): GarageMenuVehicle[]
  /** 默认召唤的那辆（与 summonPersonalBike 不传 id 时选的车一致）。 */
  defaultId(): string | null
  /** 召唤冷却剩余毫秒，0 表示可以召唤。 */
  cooldownMs(): number
  /** 召唤到身边；结果（成功 / 冷却 / 安静区 / 空间不足）由提供方弹提示。 */
  summon(vehicleId?: string): void
  openGarage(): void
}

let garage: GarageMenuProvider | null = null
export function setGarageMenuProvider(provider: GarageMenuProvider | null) {
  garage = provider
  if (isInteractionMenuOpen()) render()
}

interface MenuEntry {
  label: string
  /** 右侧小字：状态、说明或 ›。 */
  hint?: string
  /** 分组标题行：不可选，键盘上下跳过。 */
  section?: boolean
  show?: () => boolean
  /** 返回不可用的原因（显示在右侧并置灰；点了只提示原因，不关菜单）。 */
  disabled?: () => string | false
  /** 主操作：高亮显示。 */
  primary?: boolean
  /** 执行后菜单保持打开（开关类）。 */
  keepOpen?: boolean
  children?: () => MenuEntry[]
  run?: () => void
}

function clickSelector(selector: string, fallbackToast?: string) {
  const el = document.querySelector<HTMLElement>(selector)
  if (el) {
    el.click()
    return true
  }
  if (fallbackToast) toast(fallbackToast)
  return false
}

function toast(text: string, ms = 2400) {
  window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms}}))
}

const isSolo = () => getPlayMode() === 'solo'
const aboard = () => document.body.hasAttribute('data-aboard')

function summonBlocked(): string | false {
  if (!garage) return false
  if (aboard()) return '下车后可用'
  const left = garage.cooldownMs()
  return left > 0 ? `冷却 ${Math.ceil(left / 1000)} 秒` : false
}

function vehicleEntries(): MenuEntry[] {
  if (!isSolo()) return []
  const provider = garage
  if (!provider) return []
  const owned = provider.vehicles()
  if (owned.length === 0) {
    return [
      {label: '我的电动车', section: true},
      {
        label: '还没有个人电动车',
        hint: '去车行选购',
        run: () => toast('前往十字街「漓行电驴行」选购个人电动车，买了就能在这里一键召唤', 3200),
      },
    ]
  }
  const defaultId = provider.defaultId() ?? owned[0].id
  const current = owned.find(v => v.id === defaultId) ?? owned[0]
  const entries: MenuEntry[] = [
    {label: '我的电动车', section: true},
    {
      label: `召唤「${current.name}」`,
      hint: `电量 ${Math.round(current.batteryPct)}%`,
      primary: true,
      disabled: summonBlocked,
      run: () => provider.summon(current.id),
    },
  ]
  if (owned.length > 1) {
    entries.push({
      label: '召唤其他车辆',
      hint: `${owned.length} 辆 ›`,
      children: () =>
        owned.map(v => ({
          label: v.id === current.id ? `${v.name}（常用）` : v.name,
          hint: `电量 ${Math.round(v.batteryPct)}%`,
          disabled: summonBlocked,
          run: () => provider.summon(v.id),
        })),
    })
  }
  entries.push({label: '车库：改装 · 保养 · 换车', hint: '›', run: () => provider.openGarage()})
  return entries
}

function rootEntries(): MenuEntry[] {
  return [
    ...vehicleEntries(),
    {label: '出行', section: true},
    {
      label: '起飞 / 落地',
      hint: '飞行视角',
      show: () => !isSolo(),
      run: () => clickSelector('.btn-mode', '当前模式不支持自由飞行'),
    },
    {
      label: '查看电动车位置',
      hint: '地图导航',
      show: isSolo,
      disabled: () => (aboard() ? '下车后可用' : false),
      run: () => window.dispatchEvent(new CustomEvent('walk:hail')),
    },
    {
      label: '复位到最近路面',
      hint: '卡住时用',
      run: () => clickSelector('.btn-unstuck', '当前无需复位'),
    },
    {label: '更多', section: true},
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
        ...skyEntries(),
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
          keepOpen: true,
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

function skyEntries(): MenuEntry[] {
  const sky = (label: string, key: string): MenuEntry => ({
    label,
    show: () => !isSolo(),
    keepOpen: true,
    run: () => clickSelector(`.sky-ui [data-sky="${key}"]`),
  })
  return [
    sky('时辰 · 晨', 'dawn'),
    sky('时辰 · 午', 'noon'),
    sky('时辰 · 昏', 'dusk'),
    sky('时辰 · 夜', 'night'),
    sky('天气 · 晴', 'clear'),
    sky('天气 · 雾', 'mist'),
    sky('天气 · 雨', 'rain'),
    sky('时间流转开 / 关', 'flow'),
  ]
}

interface StackFrame {
  title: string
  getEntries: () => MenuEntry[]
  /** 当前选中的可选行序号（不计分组标题）。 */
  index: number
}

let root: HTMLElement | null = null
let titleEl: HTMLElement | null = null
let backBtn: HTMLButtonElement | null = null
let listEl: HTMLUListElement | null = null
const stack: StackFrame[] = []
let tick = 0

function visibleEntries(frame: StackFrame): MenuEntry[] {
  const items = frame.getEntries().filter(item => !item.show || item.show())
  // 去掉下面没有可选行的分组标题
  return items.filter((item, idx) => !item.section || (items[idx + 1] !== undefined && !items[idx + 1].section))
}

function selectable(frame: StackFrame): MenuEntry[] {
  return visibleEntries(frame).filter(item => !item.section)
}

function render() {
  if (!root || !titleEl || !backBtn || !listEl || stack.length === 0) return
  const frame = stack[stack.length - 1]
  const items = visibleEntries(frame)
  const count = items.filter(item => !item.section).length
  if (frame.index >= count) frame.index = Math.max(0, count - 1)
  titleEl.textContent = frame.title
  backBtn.hidden = stack.length <= 1
  listEl.replaceChildren()
  let sel = 0
  for (const item of items) {
    const li = document.createElement('li')
    if (item.section) {
      li.className = 'im-section'
      li.setAttribute('role', 'presentation')
      li.textContent = item.label
      listEl.append(li)
      continue
    }
    const idx = sel++
    const reason = item.disabled?.() || ''
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'im-item'
    btn.setAttribute('role', 'menuitem')
    if (idx === frame.index) btn.dataset.active = '1'
    if (item.primary) btn.dataset.primary = '1'
    if (reason) {
      btn.dataset.disabled = '1'
      btn.setAttribute('aria-disabled', 'true')
    }
    const labelSpan = document.createElement('span')
    labelSpan.textContent = item.label
    btn.append(labelSpan)
    const hintText = reason || item.hint
    if (hintText) {
      const hint = document.createElement('small')
      hint.textContent = hintText
      btn.append(hint)
    }
    btn.onmouseenter = () => {
      if (frame.index === idx) return
      frame.index = idx
      syncActive()
    }
    btn.onclick = () => activate(item)
    li.append(btn)
    listEl.append(li)
  }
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
  const reason = item.disabled?.()
  if (reason) {
    toast(`${item.label}：${reason}`, 1800)
    return
  }
  if (!item.keepOpen) closeInteractionMenu()
  item.run?.()
}

function goBack() {
  if (stack.length > 1) {
    stack.pop()
    render()
  } else {
    closeInteractionMenu()
  }
}

export function isInteractionMenuOpen(): boolean {
  return Boolean(root && !root.hidden)
}

// IDOK-1134 让菜单不挡移动：开着菜单时点画面会重新锁定鼠标，此后浏览器会吞掉 Esc 用来解锁鼠标，页面收不到按键。
// 所以「菜单打开后才拿到的鼠标锁定」被解除时，视同按了 Esc，一并关掉菜单。
let lockedSinceOpen = false

export function openInteractionMenu() {
  ensureMounted()
  if (!root) return
  stack.length = 0
  stack.push({title: '快捷互动', getEntries: rootEntries, index: 0})
  root.hidden = false
  lockedSinceOpen = false
  document.body.dataset.interactionMenu = '1'
  // IDOK-1134: the menu keeps movement free (interaction-menu.css) but needs a visible cursor to click its
  // rows, so hand the lock back here instead of registering .im-menu as a movement-blocking modal.
  document.exitPointerLock?.()
  render()
  // 召唤冷却倒计时等状态每秒刷新一次（纯界面定时器，不是动画循环）。
  clearInterval(tick)
  tick = window.setInterval(() => {
    if (garage) render()
  }, 1000)
}

export function closeInteractionMenu() {
  if (!root || root.hidden) return
  root.hidden = true
  delete document.body.dataset.interactionMenu
  stack.length = 0
  lockedSinceOpen = false
  clearInterval(tick)
  tick = 0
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
  root.innerHTML = `<header class="im-head"><button type="button" class="im-back" hidden aria-label="返回上一级">‹ 返回</button><h2>快捷互动</h2><button type="button" class="im-close" aria-label="关闭（Esc）" title="关闭（Esc）"><kbd>Esc</kbd><span aria-hidden="true">×</span></button></header>
    <ul class="im-list" role="menu"></ul>
    <footer class="im-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 确认</span><span><kbd>←</kbd> 返回</span><span><kbd>Esc</kbd> 关闭</span></footer>`
  titleEl = root.querySelector('h2')
  backBtn = root.querySelector<HTMLButtonElement>('.im-back')
  listEl = root.querySelector<HTMLUListElement>('.im-list')
  if (backBtn) backBtn.onclick = () => goBack()
  const closeBtn = root.querySelector<HTMLButtonElement>('.im-close')
  if (closeBtn) closeBtn.onclick = () => closeInteractionMenu()
  document.body.append(root)
}

let bound = false
export function bindInteractionMenu() {
  if (bound) return
  bound = true
  ensureMounted()
  document.addEventListener('pointerlockchange', () => {
    if (!isInteractionMenuOpen()) return
    if (document.pointerLockElement) {
      lockedSinceOpen = true
      return
    }
    const byEsc = lockedSinceOpen && document.visibilityState === 'visible'
    lockedSinceOpen = false
    if (byEsc) closeInteractionMenu()
  })
  window.addEventListener(
    'keydown',
    event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (document.body.hasAttribute('data-home')) return
      if (isInteractionMenuOpen()) {
        if (event.code === 'Escape' || event.code === 'KeyL') {
          event.preventDefault()
          event.stopImmediatePropagation()
          if (!event.repeat) closeInteractionMenu()
          return
        }
        const frame = stack[stack.length - 1]
        if (!frame) return
        const items = selectable(frame)
        if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
          event.preventDefault()
          if (items.length) {
            const step = event.code === 'ArrowUp' ? -1 : 1
            frame.index = (frame.index + step + items.length) % items.length
            syncActive()
          }
          return
        }
        if (event.repeat) return
        if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'ArrowRight') {
          event.preventDefault()
          const target = items[frame.index]
          if (target && (event.code !== 'ArrowRight' || target.children)) activate(target)
          return
        }
        if (event.code === 'Backspace' || event.code === 'ArrowLeft') {
          event.preventDefault()
          goBack()
          return
        }
        return
      }
      if (event.repeat) return
      // 骑车、开车、坐船时 L 仍归车灯/船灯，互动菜单只在步行时用 L 打开。
      if (event.code === 'KeyL' && !aboard() && !isGlobalHotkeyBlocked(event.target)) {
        event.preventDefault()
        openInteractionMenu()
      }
    },
    true,
  )
}
