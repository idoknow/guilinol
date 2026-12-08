// L 键快捷互动菜单（固定在区 1 左上角）。
// 电脑端按 L 呼出，↑↓ 选择、Enter 确认、→ 进入二级菜单、← / Backspace 返回、Esc 或 L 关闭，也可鼠标点选；
// 手机端通过顶部「互动」按钮打开，大热区点选。
// 首页直接放最常用的动作（召唤我的电动车、寻车、复位），其余功能分组收在二级菜单里。
// 底部说明区实时显示当前选中项是做什么的；选中行和返回按钮上带对应按键的键帽（触屏下隐藏）。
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
  /** 右侧小字：只放状态（电量、冷却、开 / 关、数量），说明写在 desc。 */
  hint?: string
  /** 选中时底部说明区显示的文字：这一项做什么、什么时候用。 */
  desc?: string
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

const SUMMON_DESC =
  '把这辆车叫到你身边的路边，停好挂 P 档，走过去按 F 就能骑走。叫过一次要等 10 秒才能再叫；学校安静区里不能叫车。'

function vehicleEntries(): MenuEntry[] {
  if (!isSolo()) return []
  const provider = garage
  if (!provider) return []
  const owned = provider.vehicles()
  if (owned.length === 0) {
    return [
      {label: '我的电动车', section: true},
      {
        label: '打开车库',
        desc: '进入专属 3D 资产展厅查看个人车辆；还没有个人电动车时，可先去十字街「漓行电驴行」选购。',
        run: () => provider.openGarage(),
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
      desc: `你的常用车。${SUMMON_DESC}`,
      primary: true,
      disabled: summonBlocked,
      run: () => provider.summon(current.id),
    },
  ]
  if (owned.length > 1) {
    entries.push({
      label: '召唤其他车辆',
      hint: `${owned.length} 辆`,
      desc: '车库里有好几辆车时，从这里挑一辆叫到身边。',
      children: () =>
        owned.map(v => ({
          label: v.id === current.id ? `${v.name}（常用）` : v.name,
          hint: `电量 ${Math.round(v.batteryPct)}%`,
          desc: SUMMON_DESC,
          disabled: summonBlocked,
          run: () => provider.summon(v.id),
        })),
    })
  }
  entries.push({
    label: '打开车库',
    desc: '进入专属 3D 资产展厅，360° 旋转查看爱车详情、车况与已拥有配件，也可切换主力车。',
    run: () => provider.openGarage(),
  })
  return entries
}

function rootEntries(): MenuEntry[] {
  return [
    ...vehicleEntries(),
    {label: '任务', section: true},
    {
      label: '接取任务',
      desc: '打开接单大厅挑一单：送米粉、商圈跑腿、拉客、夜赛，跟着路线走完就进账。',
      show: isSolo,
      run: () => window.dispatchEvent(new CustomEvent('game:open-missions')),
    },
    {label: '出行', section: true},
    {
      label: '起飞 / 落地',
      desc: '飞到空中自由看城市；飞着的时候再选一次，落回地面。',
      show: () => !isSolo(),
      run: () => clickSelector('.btn-mode', '当前模式不支持自由飞行'),
    },
    {
      label: '查看电动车位置',
      desc: '在地图上标出离你最近的电动车，并画出走过去的路线：优先找你上次骑过的个人车，没有就找附近的共享电动车。车不会被挪动。',
      show: isSolo,
      disabled: () => (aboard() ? '下车后可用' : false),
      run: () => window.dispatchEvent(new CustomEvent('walk:hail')),
    },
    {
      label: '复位到最近路面',
      desc: '人卡在墙里、卡住走不动或掉进水里时，用它回到附近的路面上。',
      run: () => clickSelector('.btn-unstuck', '当前无需复位'),
    },
    {label: '更多', section: true},
    {
      label: '外形与装备',
      desc: '换衣服、改角色外形，打开背包、相机包和无人机机库。',
      children: () => [
        {
          label: '更换衣服',
          desc: '进入专属 3D 资产展厅，即时换装试穿已拥有的整套与单品，也可切换查看车辆。',
          show: isSolo,
          run: () => window.dispatchEvent(new CustomEvent('game:open-assets', {detail: {category: 'clothing'}})),
        },
        {
          label: '修改角色外形',
          desc: '重新调整角色的长相和体型。',
          run: () => void editCharacter(),
        },
        {
          label: '我的背包',
          desc: '查看你拥有的物品。会打开背包页面，离开当前游戏画面。',
          run: () => location.assign('/backpack.html'),
        },
        {
          label: '相机包',
          desc: '挑选拍照用的器材。',
          run: () => clickSelector('.dock-buttons .btn-gear, [data-act="gear"]', '相机包暂不可用'),
        },
        {
          label: '无人机机库',
          desc: '选一架无人机放飞航拍。',
          run: () => clickSelector('.dock-buttons .btn-drone, [data-act="drone"]', '无人机功能暂不可用'),
        },
      ],
    },
    {
      label: '拍照与环境',
      desc: isSolo() ? '进入拍照模式。' : '进入拍照模式，或调整时辰和天气。',
      children: () => [
        {
          label: '进入拍照模式',
          desc: '收起界面专心拍照，调好角度后按快门。',
          run: () => clickSelector('.dock-buttons .btn-photo, [data-act="photo"]', '拍照功能暂不可用'),
        },
        ...skyEntries(),
      ],
    },
    {
      label: '玩法与社交',
      desc: '大地图、名胜景册、表情动作和同城玩家。',
      children: () => [
        {
          label: '大地图与传送',
          desc: '打开城市大地图，可以搜地名、看各处玩法，并传送过去。',
          run: () => clickSelector('.minimap', '地图加载中'),
        },
        {
          label: '名胜景册',
          desc: '翻看你去过的桂林名胜和集到的印章。',
          run: () => clickSelector('.dock-buttons .btn-book, [data-act="book"]', '景册暂不可用'),
        },
        {
          label: '表情动作',
          desc: '打开动作盘，让角色做个动作。只能在步行时用。',
          run: () => clickSelector('.emote-toggle', '步行状态下可使用表情动作'),
        },
        {
          label: '同城玩家名册',
          desc: '看看同一个联机房间里还有谁。',
          show: () => !isSolo(),
          run: () => clickSelector('.hud-mp, .mp-roster-toggle', '当前未连接联机房间'),
        },
      ],
    },
    {
      label: '显示与反馈',
      desc: '屏幕上的性能读数，以及给开发者报错、提建议。',
      children: () => [
        {
          label: '性能读数显示',
          hint: prefs().stats.fps || prefs().stats.net || prefs().stats.online ? '开' : '关',
          desc: '在屏幕上显示帧率、网络延迟和在线人数。再选一次关掉。',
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
          desc: '遇到问题或有想法时，发给开发者。',
          run: () => clickSelector('.dock-buttons .btn-feedback, [data-act="feedback"]', '反馈入口暂不可用'),
        },
      ],
    },
  ]
}

function skyEntries(): MenuEntry[] {
  const sky = (label: string, key: string, desc: string): MenuEntry => ({
    label,
    desc,
    show: () => !isSolo(),
    keepOpen: true,
    run: () => clickSelector(`.sky-ui [data-sky="${key}"]`),
  })
  return [
    sky('时辰 · 晨', 'dawn', '把时间调到清晨。菜单不会关，可以接着调。'),
    sky('时辰 · 午', 'noon', '把时间调到正午。菜单不会关，可以接着调。'),
    sky('时辰 · 昏', 'dusk', '把时间调到黄昏。菜单不会关，可以接着调。'),
    sky('时辰 · 夜', 'night', '把时间调到夜晚。菜单不会关，可以接着调。'),
    sky('天气 · 晴', 'clear', '把天气换成晴天。'),
    sky('天气 · 雾', 'mist', '把天气换成起雾。'),
    sky('天气 · 雨', 'rain', '把天气换成下雨。'),
    sky('时间流转开 / 关', 'flow', '打开后时间会自己往前走、昼夜交替；关掉就停在当前时辰。'),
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
let descEl: HTMLElement | null = null
const stack: StackFrame[] = []
/** 最近一次 render 时的可选行，和 frame.index 对应，用于刷新说明区。 */
let shown: MenuEntry[] = []
let tick = 0

function visibleEntries(frame: StackFrame): MenuEntry[] {
  const items = frame.getEntries().filter(item => !item.show || item.show())
  // 去掉下面没有可选行的分组标题
  return items.filter((item, idx) => !item.section || (items[idx + 1] !== undefined && !items[idx + 1].section))
}

function selectable(frame: StackFrame): MenuEntry[] {
  return visibleEntries(frame).filter(item => !item.section)
}

function keyCap(text: string, className: string) {
  const kbd = document.createElement('kbd')
  kbd.className = className
  kbd.setAttribute('aria-hidden', 'true')
  kbd.textContent = text
  return kbd
}

function render() {
  if (!root || !titleEl || !backBtn || !listEl || stack.length === 0) return
  const frame = stack[stack.length - 1]
  const items = visibleEntries(frame)
  shown = items.filter(item => !item.section)
  if (frame.index >= shown.length) frame.index = Math.max(0, shown.length - 1)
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
    if (item.children) btn.dataset.sub = '1'
    if (reason) {
      btn.dataset.disabled = '1'
      btn.setAttribute('aria-disabled', 'true')
    }
    const labelSpan = document.createElement('span')
    labelSpan.className = 'im-label'
    labelSpan.textContent = item.label
    btn.append(labelSpan)
    const hintText = reason || item.hint
    if (hintText) {
      const hint = document.createElement('small')
      hint.textContent = hintText
      btn.append(hint)
    }
    // 选中行右侧的键帽：二级菜单是 →，其余是 Enter（不可用的行不显示）；没选中的二级菜单行显示 ›
    if (item.children) {
      const chevron = document.createElement('span')
      chevron.className = 'im-chevron'
      chevron.setAttribute('aria-hidden', 'true')
      chevron.textContent = '›'
      btn.append(chevron, keyCap('→', 'im-key'))
    } else if (!reason) {
      btn.append(keyCap('Enter', 'im-key'))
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
  renderDesc()
}

function renderDesc() {
  if (!descEl || stack.length === 0) return
  const item = shown[stack[stack.length - 1].index]
  const reason = item?.disabled?.() || ''
  const text = item?.desc ?? ''
  descEl.replaceChildren()
  if (text) descEl.append(text)
  if (reason) {
    const note = document.createElement('b')
    note.className = 'im-desc-note'
    note.textContent = `现在不可用：${reason}`
    descEl.append(note)
  }
  descEl.hidden = !text && !reason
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
  renderDesc()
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
  shown = []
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
  root.innerHTML = `<header class="im-head"><button type="button" class="im-back" hidden aria-label="返回上一级（←）" title="返回上一级（← / Backspace）"><kbd class="im-cap">←</kbd><span>返回</span></button><h2>快捷互动</h2><button type="button" class="im-close" aria-label="关闭（Esc）" title="关闭（Esc）"><kbd class="im-cap">Esc</kbd><span aria-hidden="true">×</span></button></header>
    <ul class="im-list" role="menu"></ul>
    <p class="im-desc" aria-live="polite"></p>
    <footer class="im-foot"><kbd class="im-cap">↑</kbd><kbd class="im-cap">↓</kbd><span>选择</span></footer>`
  titleEl = root.querySelector('h2')
  backBtn = root.querySelector<HTMLButtonElement>('.im-back')
  listEl = root.querySelector<HTMLUListElement>('.im-list')
  descEl = root.querySelector<HTMLElement>('.im-desc')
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
