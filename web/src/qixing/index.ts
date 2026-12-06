/**
 * Seven Star Park (七星公园) scenic framing & leisure hook controller (IDOK-398).
 *
 * Zero-rAF (ticks inside main.ts gameplay loop), zero first-frame DOM cost outside
 * Seven Star Park, strictly obeys docs/design-rules.md and avoids KeyE conflicts
 * with inputs, modals, photo mode, and traffic duty.
 */
import {isDutyScopeActive} from '../input/keymap.ts'
import {isGlobalHotkeyBlocked} from '../walk/input-guard.ts'
import {getPlayMode} from '../game/play-mode.ts'
import {
  QIXING_LEISURE_HOOKS,
  QIXING_PARK_BOUNDS,
  QIXING_SITES,
  findNearestQixingRest,
  findNearestQixingSite,
  isInsideQixingPark,
  nextQixingSite,
  yawToTarget,
  type QixingLeisureHook,
  type QixingScenicSite,
} from './sites.ts'

const VISITS_STORAGE_KEY = 'glol.qixing.visits'
const REST_COOLDOWN_MS = 2500

export interface QixingParkDeps {
  getPlayerPos: () => {x: number; y: number; z: number} | null
  isWalkingOnFoot: () => boolean
  isUiBlocked: () => boolean
  /** Returns true when a downed player/NPC rescue on KeyE should take precedence. */
  canRescue?: () => boolean
  faceWalker: (yaw: number, pitch?: number) => void
  recoverStamina: () => boolean
  openPhoto?: () => void
  walkToSite?: (site: QixingScenicSite) => Promise<boolean>
  showToast: (msg: string) => void
}

export interface QixingPromptState {
  kind: 'site' | 'rest'
  id: string
  name: string
  seal: string
  actionLabel: string
  distance: number
}

export interface QixingParkProbe {
  readonly bounds: typeof QIXING_PARK_BOUNDS
  readonly sites: readonly QixingScenicSite[]
  readonly hooks: readonly QixingLeisureHook[]
  readonly insidePark: boolean
  readonly visited: string[]
  readonly visitedCount: number
  readonly totalSites: number
  readonly activeSiteId: string | null
  readonly panelOpen: boolean
  readonly prompt: QixingPromptState | null
  trigger(): boolean
  openSite(id: string): boolean
  triggerRest(id: string): boolean
  close(): void
}

export interface QixingParkController {
  step(dt: number): void
  getProbe(): QixingParkProbe
  dispose(): void
}

function loadVisits(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(VISITS_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    const valid = new Set(QIXING_SITES.map(s => s.id))
    return new Set(parsed.filter((v): v is string => typeof v === 'string' && valid.has(v)))
  } catch {
    return new Set()
  }
}

function saveVisits(visits: Set<string>): void {
  try {
    // Union with the latest persisted visits so concurrent tabs never overwrite each other's progress.
    const latest = loadVisits()
    for (const id of latest) visits.add(id)
    globalThis.localStorage?.setItem(VISITS_STORAGE_KEY, JSON.stringify([...visits]))
  } catch {
    // Ignore private-mode storage errors
  }
}

export function mountQixingPark(deps: QixingParkDeps): QixingParkController {
  const visited = loadVisits()
  let insidePark = false
  let currentPrompt: QixingPromptState | null = null
  let activeSite: QixingScenicSite | null = null
  let lastRestMs = -Infinity
  let domReady = false
  let checkAccum = Infinity

  let promptEl: HTMLButtonElement | null = null
  let promptSealEl: HTMLElement | null = null
  let promptNameEl: HTMLElement | null = null
  let promptActionEl: HTMLElement | null = null

  let barEl: HTMLElement | null = null
  let barSealEl: HTMLElement | null = null
  let barNameEl: HTMLElement | null = null
  let barCountEl: HTMLElement | null = null
  let barNoteEl: HTMLElement | null = null
  let barNextBtn: HTMLButtonElement | null = null

  function ensureDom(): void {
    if (domReady || typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return
    domReady = true

    promptEl = document.createElement('button')
    promptEl.type = 'button'
    promptEl.className = 'qx-prompt'
    promptEl.hidden = true
    promptEl.innerHTML =
      '<span class="qx-seal"></span><span class="qx-name"></span><span class="qx-key">E</span><span class="qx-action-hint"></span>'
    promptSealEl = promptEl.querySelector('.qx-seal')
    promptNameEl = promptEl.querySelector('.qx-name')
    promptActionEl = promptEl.querySelector('.qx-action-hint')
    promptEl.addEventListener('click', () => {
      trigger()
    })

    barEl = document.createElement('section')
    barEl.className = 'qx-bar'
    barEl.setAttribute('aria-label', '七星公园观景')
    barEl.hidden = true
    barEl.innerHTML =
      '<span class="qx-seal"></span>' +
      '<div class="qx-bar-meta">' +
      '<div class="qx-bar-head"><span class="qx-name"></span><span class="qx-count"></span></div>' +
      '<p class="qx-note"></p>' +
      '</div>' +
      '<div class="qx-bar-actions">' +
      '<button type="button" class="qx-btn qx-btn--primary" data-qx="photo">拍照</button>' +
      '<button type="button" class="qx-btn" data-qx="next">下一景</button>' +
      '<button type="button" class="qx-btn" data-qx="close">收起</button>' +
      '</div>'
    barSealEl = barEl.querySelector('.qx-seal')
    barNameEl = barEl.querySelector('.qx-name')
    barCountEl = barEl.querySelector('.qx-count')
    barNoteEl = barEl.querySelector('.qx-note')
    barNextBtn = barEl.querySelector('[data-qx="next"]')

    barEl.addEventListener('click', ev => {
      const target = (ev.target as Element | null)?.closest<HTMLButtonElement>('[data-qx]')
      if (!target) return
      const act = target.dataset.qx
      if (act === 'close') {
        closePanel()
      } else if (act === 'photo') {
        closePanel()
        deps.openPhoto?.()
      } else if (act === 'next' && activeSite) {
        const next = nextQixingSite(activeSite.id)
        closePanel()
        void deps.walkToSite?.(next)
      }
    })

    document.body.append(promptEl, barEl)
  }

  function syncUi(): void {
    if (!domReady) return
    if (barEl) {
      if (activeSite) {
        if (barSealEl) barSealEl.textContent = activeSite.seal
        if (barNameEl) barNameEl.textContent = activeSite.name
        if (barCountEl) barCountEl.textContent = `七星游览 ${visited.size}/${QIXING_SITES.length}`
        if (barNoteEl) barNoteEl.textContent = activeSite.note
        if (barNextBtn) barNextBtn.hidden = getPlayMode() !== 'tour' || !deps.walkToSite
        barEl.hidden = false
      } else {
        barEl.hidden = true
      }
    }
    if (promptEl) {
      if (currentPrompt && !activeSite) {
        if (promptSealEl) promptSealEl.textContent = currentPrompt.seal
        if (promptNameEl) promptNameEl.textContent = currentPrompt.name
        if (promptActionEl) promptActionEl.textContent = currentPrompt.actionLabel
        promptEl.hidden = false
      } else {
        promptEl.hidden = true
      }
    }
  }

  function markVisited(siteId: string): void {
    if (!visited.has(siteId)) {
      visited.add(siteId)
      saveVisits(visited)
    }
  }

  function closePanel(): void {
    if (!activeSite) return
    activeSite = null
    syncUi()
  }

  function openSite(id: string): boolean {
    const site = QIXING_SITES.find(s => s.id === id)
    if (!site) return false
    ensureDom()
    markVisited(site.id)
    const pos = deps.getPlayerPos()
    const yaw = yawToTarget(pos ? pos.x : site.x, pos ? pos.z : site.z, site.lookAt[0], site.lookAt[2])
    deps.faceWalker(yaw, site.pitch)
    activeSite = site
    syncUi()
    globalThis.window?.dispatchEvent(
      new CustomEvent('qixing:view', {
        detail: {siteId: site.id, name: site.name, visitedCount: visited.size, totalSites: QIXING_SITES.length},
      }),
    )
    return true
  }

  function triggerRest(id: string): boolean {
    const hook = QIXING_LEISURE_HOOKS.find(h => h.id === id && h.enabled)
    if (!hook) return false
    const now = Date.now()
    if (now - lastRestMs < REST_COOLDOWN_MS) return false
    lastRestMs = now
    const recovered = deps.recoverStamina()
    deps.showToast(recovered ? `在「${hook.name.replace(/小憩$/, '')}」小憩片刻，体力已恢复` : `在「${hook.name.replace(/小憩$/, '')}」稍作歇息`)
    globalThis.window?.dispatchEvent(
      new CustomEvent('qixing:hook', {
        detail: {hookId: hook.id, kind: hook.kind, name: hook.name, staminaRecovered: recovered},
      }),
    )
    return true
  }

  function trigger(): boolean {
    if (!currentPrompt) return false
    if (currentPrompt.kind === 'rest') return triggerRest(currentPrompt.id)
    return openSite(currentPrompt.id)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
    if (e.code === 'Escape' && activeSite) {
      e.preventDefault()
      closePanel()
      return
    }
    if (e.code !== 'KeyE') return
    if (!insidePark || !currentPrompt || activeSite) return
    if (deps.isUiBlocked() || deps.canRescue?.() || isDutyScopeActive() || (typeof document !== 'undefined' && isGlobalHotkeyBlocked(e.target))) return
    e.preventDefault()
    e.stopImmediatePropagation()
    trigger()
  }

  globalThis.window?.addEventListener('keydown', onKeyDown)

  function step(dt: number): void {
    checkAccum += Math.max(0, dt)
    if (checkAccum < 0.12) return
    checkAccum = 0

    const pos = deps.getPlayerPos()
    if (!pos || !isInsideQixingPark(pos.x, pos.z)) {
      if (insidePark || currentPrompt || activeSite) {
        insidePark = false
        currentPrompt = null
        activeSite = null
        syncUi()
      }
      return
    }

    insidePark = true
    if (!deps.isWalkingOnFoot() || deps.isUiBlocked()) {
      if (currentPrompt || activeSite) {
        currentPrompt = null
        activeSite = null
        syncUi()
      }
      return
    }

    const nearSite = findNearestQixingSite(pos.x, pos.z)
    if (nearSite) {
      markVisited(nearSite.site.id)
    }

    if (activeSite) {
      const distActive = Math.hypot(pos.x - activeSite.x, pos.z - activeSite.z)
      if (distActive > activeSite.radius + 6) {
        activeSite = null
      }
    }

    const nearRest = findNearestQixingRest(pos.x, pos.z)
    let nextPrompt: QixingPromptState | null = null
    if (nearRest) {
      nextPrompt = {
        kind: 'rest',
        id: nearRest.hook.id,
        name: nearRest.hook.name,
        seal: nearRest.hook.seal,
        actionLabel: '小憩',
        distance: nearRest.distance,
      }
    } else if (nearSite) {
      nextPrompt = {
        kind: 'site',
        id: nearSite.site.id,
        name: nearSite.site.name,
        seal: nearSite.site.seal,
        actionLabel: '观景',
        distance: nearSite.distance,
      }
    }

    const changed =
      currentPrompt?.kind !== nextPrompt?.kind ||
      currentPrompt?.id !== nextPrompt?.id
    currentPrompt = nextPrompt
    if (nextPrompt || activeSite) ensureDom()
    if (changed || domReady) syncUi()
  }

  return {
    step,
    getProbe(): QixingParkProbe {
      return {
        bounds: QIXING_PARK_BOUNDS,
        sites: QIXING_SITES,
        hooks: QIXING_LEISURE_HOOKS,
        insidePark,
        visited: [...visited],
        visitedCount: visited.size,
        totalSites: QIXING_SITES.length,
        activeSiteId: activeSite?.id ?? null,
        panelOpen: Boolean(activeSite),
        prompt: currentPrompt ? {...currentPrompt} : null,
        trigger,
        openSite,
        triggerRest,
        close: closePanel,
      }
    },
    dispose(): void {
      globalThis.window?.removeEventListener('keydown', onKeyDown)
      promptEl?.remove()
      barEl?.remove()
      promptEl = null
      barEl = null
      domReady = false
      activeSite = null
      currentPrompt = null
    },
  }
}
