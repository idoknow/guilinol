/**
 * IDOK-1107：现代 HD UI 排版装配器（采纳同伴冷青墨排版骨架 + 零侵入原版组件 DOM）。
 * - 左上 .hd-north-west：收拢 .hud-me 与 .hd-left-actions（.gl-mission-entry）；
 * - 右上 .dock-buttons：收纳 .btn-guide / .btn-unstuck / .btn-feedback / .render-entry；
 * - 底部 .edition-bottom：居中堆叠 .vehicle-action → .cb-ui → .hotbar；
 * - 左下 .keys-card：首次默认折叠为 F1 极简键位胶囊。
 */

let mounted = false

function makeBox(className: string): HTMLDivElement {
  const el = document.createElement('div')
  el.className = className
  return el
}

export function mountHdLayout(): void {
  if (mounted || typeof document === 'undefined' || !document.body) return
  mounted = true
  document.body.dataset.edition = 'hd'

  if (document.querySelector('.edition-bottom')) return
  const bottom = makeBox('edition-bottom')
  const northWest = makeBox('hd-north-west')
  const leftActions = makeBox('hd-left-actions')
  northWest.append(leftActions)
  document.body.append(northWest, bottom)

  let dockEl: HTMLElement | null = null
  let hudMeEl: HTMLElement | null = null
  let gmRootEl: HTMLElement | null = null
  let renderEntryEl: HTMLElement | null = null

  const secondaryHudSelector = '.btn-guide,.btn-unstuck,.btn-feedback'

  const syncDockChildren = (): void => {
    const dockButtons = dockEl?.querySelector<HTMLElement>('.dock-buttons')
    if (!dockButtons) return
    if (renderEntryEl && renderEntryEl.parentElement !== dockButtons) {
      dockButtons.append(renderEntryEl)
    }
    if (hudMeEl) {
      for (const btn of Array.from(hudMeEl.querySelectorAll<HTMLElement>(secondaryHudSelector))) {
        if (btn.matches('.btn-guide') && btn.textContent?.trim() === '?') {
          btn.textContent = '玩法指南'
        }
        if (btn.matches('.btn-unstuck') && !btn.dataset.hdStopBound) {
          btn.dataset.hdStopBound = '1'
          btn.addEventListener('click', (event) => {
            if (btn.classList.contains('armed')) event.stopPropagation()
          })
        }
        dockButtons.append(btn)
      }
    }
  }

  const enhanceHome = (homeEl: HTMLElement): void => {
    const title = homeEl.querySelector<HTMLElement>('.home-title')
    if (title && !title.querySelector('.hd-home-en')) {
      const en = document.createElement('span')
      en.className = 'hd-home-en'
      en.textContent = 'GUILIN ONLINE'
      title.append(en)
    }
  }

  const attachNode = (el: HTMLElement): void => {
    if (el.matches('.home')) {
      enhanceHome(el)
    }
    if (el.matches('.hud-me')) {
      hudMeEl = el
      northWest.prepend(el)
      if (gmRootEl) el.append(gmRootEl)
      syncDockChildren()
      new MutationObserver((records) => {
        if (
          records.some((r) =>
            Array.from(r.addedNodes).some((n) => n instanceof Element && n.matches(secondaryHudSelector)),
          )
        ) {
          syncDockChildren()
        }
      }).observe(el, {childList: true})
      return
    }
    if (el.matches('.gl-mission-entry')) {
      leftActions.append(el)
      return
    }
    if (el.matches('.cb-ui,.vehicle-action,.hotbar')) {
      bottom.append(el)
      return
    }
    if (el.matches('.dock')) {
      dockEl = el
      syncDockChildren()
      return
    }
    if (el.matches('.render-entry')) {
      renderEntryEl = el
      syncDockChildren()
      return
    }
    if (el.matches('.keys-card')) {
      try {
        if (localStorage.getItem('glol.keys.fold') === null) {
          el.classList.add('folded')
          el.querySelector('.keys-head')?.setAttribute('aria-expanded', 'false')
        }
      } catch {
        // ignore storage restrictions
      }
      return
    }
    if (el.matches('.gm-root')) {
      gmRootEl = el
      hudMeEl?.append(el)
      const toggle = el.querySelector<HTMLElement>('.gm-toggle')
      if (toggle) {
        toggle.textContent = '管理员'
        toggle.title = '管理员面板（F8）'
        toggle.setAttribute('aria-label', '管理员面板（F8）')
        toggle.setAttribute('aria-keyshortcuts', 'F8')
      }
    }
  }

  for (const child of Array.from(document.body.children)) {
    if (child instanceof HTMLElement) attachNode(child)
  }

  new MutationObserver((records) => {
    for (const r of records) {
      for (const node of Array.from(r.addedNodes)) {
        if (node instanceof HTMLElement && node.parentElement === document.body) {
          attachNode(node)
        }
      }
    }
  }).observe(document.body, {childList: true})
}
