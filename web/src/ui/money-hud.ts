import './money-hud.css'
import {registerPageUI, updatePageUI} from '../capture-page'
import {getState, onEvent, onState} from '../game/state'

// 右上角常驻余额（docs/ui.md「五大固定 UI 分区」区 2）。纯展示、不接点击：余额读钱包状态，
// 每笔 money:change 在余额下方飘一枚 +¥ / −¥ 签，停留 DELTA_MS 后淡出自毁。动画全在 CSS，不起帧循环。

/** 每枚增减签停留时长（毫秒，与 money-hud.css 的 --mh-delta-ms 一致） */
export const DELTA_MS = 3200
/** 同时最多留几枚签，更早的直接移除 */
const MAX_TAGS = 3
/** 同一来源、同方向的连续入账 / 扣款在这个窗口内合并成一枚签（钓鱼连拉、牌局结算等不刷屏） */
const MERGE_MS = 600

const yuan = (n: number) => Math.round(n).toLocaleString('zh-CN')

interface Tag {
  el: HTMLElement
  reason: string
  sign: 1 | -1
  total: number
  at: number
  timer: number
}

export function mountMoneyHud(parent: HTMLElement = document.body) {
  const root = document.createElement('div')
  root.className = 'gl-money-hud'
  root.setAttribute('role', 'status')
  root.setAttribute('aria-label', '余额')
  const bal = document.createElement('div')
  bal.className = 'gl-money-hud__bal'
  const list = document.createElement('ol')
  list.className = 'gl-money-hud__deltas'
  list.setAttribute('aria-hidden', 'true')
  root.append(bal, list)
  parent.append(root)
  registerPageUI(root)
  const tags: Tag[] = []
  let shown = Number.NaN

  function paintBalance(money: number) {
    if (money === shown) return
    shown = money
    updatePageUI(root, () => {
      bal.textContent = `¥${yuan(money)}`
    })
  }

  function drop(tag: Tag) {
    clearTimeout(tag.timer)
    tag.el.remove()
    const i = tags.indexOf(tag)
    if (i >= 0) tags.splice(i, 1)
  }

  function arm(tag: Tag) {
    clearTimeout(tag.timer)
    tag.timer = window.setTimeout(() => drop(tag), DELTA_MS)
  }

  function paintTag(tag: Tag) {
    updatePageUI(root, () => {
      tag.el.textContent = `${tag.sign > 0 ? '+' : '−'}¥${yuan(tag.total)}`
    })
  }

  function pushDelta(delta: number, reason: string) {
    const sign: 1 | -1 = delta > 0 ? 1 : -1
    const now = performance.now()
    const head = tags[0]
    if (head && head.reason === reason && head.sign === sign && now - head.at < MERGE_MS) {
      head.total += Math.abs(delta)
      head.at = now
      paintTag(head)
      head.el.classList.remove('is-live')
      void head.el.offsetWidth
      head.el.classList.add('is-live')
      arm(head)
      return
    }
    const el = document.createElement('li')
    el.className = `gl-money-hud__delta ${sign > 0 ? 'is-gain' : 'is-loss'} is-live`
    const tag: Tag = {el, reason, sign, total: Math.abs(delta), at: now, timer: 0}
    paintTag(tag)
    updatePageUI(root, () => list.prepend(el))
    tags.unshift(tag)
    while (tags.length > MAX_TAGS) drop(tags[tags.length - 1])
    arm(tag)
  }

  // 触屏布局右上是小地图 dock（尺寸随机型 68–150px，键位编辑器还能挪它）：量一次真实盒子，
  // 和余额默认位置相叠时把余额放到 dock 正下方 GAP 处（右对齐）。挪到 dock 左边会压住顶部「¥ 接活」和左上按钮条。
  // 桌面 dock 在左下，不相叠就回默认。只在尺寸 / 输入模式变化时量；dock 懒加载，没挂上时隔一会儿再量。
  const GAP = 6
  let dock: Element | null = null
  let retry = 0
  const ro = new ResizeObserver(() => place())
  function place() {
    const next = document.querySelector('.dock')
    if (next !== dock) {
      if (dock) ro.unobserve(dock)
      dock = next
      if (dock) ro.observe(dock)
    }
    root.style.removeProperty('--mh-top')
    if (!dock) {
      if (retry++ < 40) setTimeout(place, 500)
      return
    }
    if (getComputedStyle(dock).display === 'none') return
    const d = dock.getBoundingClientRect(),
      m = root.getBoundingClientRect()
    if (!d.width || !m.width) return
    if (d.left < m.right && d.right > m.left && d.top < m.bottom && d.bottom > m.top) {
      root.style.setProperty('--mh-top', `${Math.round(d.bottom + GAP)}px`)
    }
  }
  const modeObserver = new MutationObserver(() => place())
  modeObserver.observe(document.documentElement, {attributes: true, attributeFilter: ['data-input-mode']})
  addEventListener('resize', place)
  ro.observe(root)

  const offState = onState((s, changed) => {
    if (changed.has('money')) paintBalance(s.money)
  })
  const offEvent = onEvent(ev => {
    if (ev.type !== 'money:change' || !ev.delta) return
    paintBalance(ev.balance)
    pushDelta(ev.delta, ev.reason)
  })
  paintBalance(getState().money)

  return {
    root,
    dispose() {
      offState()
      offEvent()
      ro.disconnect()
      modeObserver.disconnect()
      removeEventListener('resize', place)
      for (const tag of tags.slice()) drop(tag)
      root.remove()
    },
  }
}
