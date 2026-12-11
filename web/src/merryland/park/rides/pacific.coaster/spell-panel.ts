/**
 * 神秘单词拼词面板（L1 · DOM；到站弹出，拼完 / 放弃即收）。
 *
 * - 上排空格 = 词长，下排字母块 = 单词字母 + 2 个干扰字母（已打乱，word.ts wordTiles）。
 * - 触屏 / 鼠标：点字母块填进下一个空格；点已填的格子退回该字母（后面的左移）；退格键撤最后一个。
 * - 键盘：直接打字母、Backspace 撤销、Esc 放弃（经 keys.ts 面板认领，开着时吃全部键，不漏给走路 / 热键）。
 * - 填满自动判定：对 → 格子点金 + 奖券，1.4 s 后收起；错 → 抖动清空，共 3 次，第 2 次错后锁定首字母提示；
 *   3 次都错亮出答案（参与奖），2.2 s 后收起。
 * 挂在 .mld-ui 里（触屏不穿透到 3D 视角；跟随 data-touch 切大号）。无自建循环，动效全走 CSS。
 */
import { claimKeys } from '../../../keys.ts'
import { WORD_TRIES, spellOk, type SpellOutcome } from './word.ts'

export interface SpellRequest {
  word: string
  tiles: readonly string[]
  /** 判定落定（拼对 / 3 次用完 / 放弃）时调用一次；返回到账奖券数（面板上显示）。 */
  onDone(o: SpellOutcome): number
  /** 面板收起后调用。 */
  onClosed?(): void
}

export interface SpellPanel {
  open(req: SpellRequest): void
  isOpen(): boolean
  /** 验收探针：模拟键盘输入一串字母（'<' = 退格）。 */
  type(text: string): void
  /** 放弃并收起（下车离开 / 宿主 dispose 前）。 */
  close(): void
  dispose(): void
}

export interface SpellSfx {
  tap?(): void
  wrong?(): void
}

const STYLE_ID = 'mld-coaster-spell-style'
const CSS = /* css */ `
.mld-sp { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(6, 11, 24, 0.5); pointer-events: auto; font-family: var(--mld-font, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif); color: var(--mld-cream, #f7edd5); animation: mld-sp-fade 180ms ease-out; }
.mld-sp[hidden] { display: none !important; }
.mld-sp button { font-family: inherit; border: 0; margin: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.mld-sp-board { --gap: 8px; position: relative; width: min(500px, 100%); padding: 30px 22px 18px; border-radius: 14px; background: #142144; box-shadow: inset 0 0 0 1.5px rgba(207, 161, 74, 0.55), 0 18px 40px rgba(4, 8, 20, 0.55); display: flex; flex-direction: column; align-items: center; gap: 16px; animation: mld-sp-rise 260ms cubic-bezier(0.2, 0.8, 0.2, 1); }
/* 顶边灯泡：左右各让出圆角，repeat space 只排整颗 */
.mld-sp-board::before { content: ''; position: absolute; left: 14px; right: 14px; top: 5px; height: 8px; background-image: radial-gradient(circle, rgba(255, 230, 160, 0.95) 2.1px, rgba(255, 200, 110, 0.35) 3.2px, transparent 4px); background-size: 20px 8px; background-repeat: space no-repeat; pointer-events: none; }
.mld-sp-board[data-state="ok"]::before { animation: mld-sp-chase 0.36s steps(2) infinite; }
.mld-sp-head { display: flex; align-items: baseline; gap: 10px; font: 700 15px/1 var(--mld-font); letter-spacing: 0.12em; color: var(--mld-bulb, #ffe6a0); }
.mld-sp-tries { display: inline-flex; gap: 5px; }
.mld-sp-tries i { width: 7px; height: 7px; border-radius: 50%; background: var(--mld-bulb, #ffe6a0); }
.mld-sp-tries i[data-used="1"] { background: transparent; box-shadow: inset 0 0 0 1.2px rgba(247, 237, 213, 0.35); }
.mld-sp-x { position: absolute; top: 10px; right: 10px; width: 34px; height: 34px; padding: 8px; border-radius: 9px; background: transparent; color: rgba(247, 237, 213, 0.7); }
.mld-sp-x:hover { color: #f7edd5; background: rgba(247, 237, 213, 0.08); }
.mld-sp-x svg, .mld-sp-back svg { display: block; width: 100%; height: 100%; }
/* 格宽按行宽均分：用容器单位（100% 在 height / font 里会按父高算成 0） */
.mld-sp-slots, .mld-sp-tiles { display: flex; justify-content: center; gap: var(--gap); width: 100%; container-type: inline-size; }
.mld-sp-slots { --s: min(58px, calc((100cqw - (var(--n) - 1) * var(--gap)) / var(--n))); }
.mld-sp-tiles { --s: min(50px, calc((100cqw - (var(--n) - 1) * var(--gap)) / var(--n))); flex-wrap: nowrap; }
.mld-sp-slot { width: var(--s); height: calc(var(--s) * 1.14); border-radius: 9px; background: rgba(4, 9, 22, 0.55); box-shadow: inset 0 -2px 0 rgba(255, 230, 160, 0.35), inset 0 0 0 1px rgba(247, 237, 213, 0.1); display: flex; align-items: center; justify-content: center; font: 800 calc(var(--s) * 0.56)/1 var(--mld-num, Rockwell, Georgia, serif); color: #142144; padding: 0; }
.mld-sp-slot[data-f="1"] { background: #f7edd5; box-shadow: inset 0 -3px 0 #c9b896; animation: mld-sp-drop 180ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.mld-sp-slot[data-lock="1"] { background: #e7d8b4; box-shadow: inset 0 -3px 0 #b49d6a; color: #5a4a2a; }
.mld-sp-slot[data-next="1"] { box-shadow: inset 0 -3px 0 var(--mld-bulb, #ffe6a0), inset 0 0 0 1px rgba(255, 230, 160, 0.45); }
.mld-sp-board[data-state="ok"] .mld-sp-slot { background: var(--mld-bulb, #ffe6a0); box-shadow: inset 0 -3px 0 #cfa14a, 0 0 14px rgba(255, 214, 120, 0.6); color: #142144; }
.mld-sp-board[data-state="fail"] .mld-sp-slot { background: rgba(207, 58, 43, 0.22); box-shadow: inset 0 0 0 1.5px rgba(240, 138, 116, 0.7); color: #f7edd5; }
.mld-sp-board[data-shake="1"] .mld-sp-slots { animation: mld-sp-shake 0.36s cubic-bezier(0.36, 0.07, 0.19, 0.97); }
.mld-sp-tile { width: var(--s); height: var(--s); border-radius: 9px; background: #f7edd5; box-shadow: inset 0 -3px 0 #c9b896, 0 2px 0 rgba(4, 8, 20, 0.45); display: flex; align-items: center; justify-content: center; font: 800 calc(var(--s) * 0.5)/1 var(--mld-num, Rockwell, Georgia, serif); color: #142144; padding: 0; transition: transform 120ms ease-out, opacity 120ms ease-out; }
.mld-sp-tile:active { transform: scale(0.94); }
.mld-sp-tile[data-used="1"] { opacity: 0.16; pointer-events: none; }
.mld-sp-board:not([data-state="play"]) .mld-sp-tile { opacity: 0.16; pointer-events: none; }
.mld-sp-foot { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 34px; gap: 12px; }
.mld-sp-msg { font: 600 13px/1.3 var(--mld-font); color: rgba(247, 237, 213, 0.78); }
.mld-sp-msg b { font: 800 16px/1 var(--mld-num, Rockwell, Georgia, serif); color: var(--mld-bulb, #ffe6a0); letter-spacing: 0.06em; }
.mld-sp-msg svg { display: inline-block; width: 15px; height: 15px; vertical-align: -2px; margin-right: 3px; color: var(--mld-brass, #cfa14a); }
.mld-sp-kbd { font: 600 12px/1 var(--mld-font); color: rgba(247, 237, 213, 0.5); }
html[data-input-mode="touch"] .mld-sp-kbd { display: none; }
.mld-sp-back { width: 42px; height: 34px; padding: 7px 10px; border-radius: 9px; background: rgba(247, 237, 213, 0.1); color: #f7edd5; flex: none; }
.mld-sp-back:active { transform: scale(0.95); }
html[data-input-mode="touch"] .mld-sp-x { width: 42px; height: 42px; padding: 11px; top: 6px; right: 6px; }
html[data-input-mode="touch"] .mld-sp-back { width: 52px; height: 42px; }
/* 竖屏 390 宽、7 块字母也保证每块 ≥ 42px */
html[data-input-mode="touch"] .mld-sp { padding: 10px; }
html[data-input-mode="touch"] .mld-sp-board { --gap: 6px; padding: 30px 14px 16px; }
@keyframes mld-sp-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes mld-sp-rise { from { opacity: 0; transform: translateY(10px) scale(0.98); } to { opacity: 1; transform: none; } }
@keyframes mld-sp-drop { from { transform: translateY(-6px); } to { transform: none; } }
@keyframes mld-sp-shake { 15%, 85% { transform: translateX(-2px); } 30%, 70% { transform: translateX(5px); } 45% { transform: translateX(-7px); } 60% { transform: translateX(7px); } }
@keyframes mld-sp-chase { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .mld-sp, .mld-sp-board, .mld-sp-slot[data-f="1"], .mld-sp-board[data-shake="1"] .mld-sp-slots, .mld-sp-board[data-state="ok"]::before { animation: none; } }
`

const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
const ICON_BACK =
  '<svg viewBox="0 0 28 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2h16v16H9L2 10z"/><path d="M13 7l6 6M19 7l-6 6"/></svg>'
const ICON_COIN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.2"/><path d="M12 7.8v8.4M9.2 9.6c0-1 1.2-1.8 2.8-1.8s2.8.8 2.8 1.8-1.2 1.7-2.8 2.1-2.8 1.1-2.8 2.1 1.2 1.8 2.8 1.8 2.8-.8 2.8-1.8"/></svg>'

const OK_HOLD_MS = 1400
const FAIL_HOLD_MS = 2200

export function createSpellPanel(sfx: SpellSfx = {}): SpellPanel {
  if (typeof document === 'undefined') {
    return { open() {}, isOpen: () => false, type() {}, close() {}, dispose() {} }
  }
  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }
  const root = document.createElement('div')
  root.className = 'mld-sp'
  root.hidden = true
  root.innerHTML = `
    <div class="mld-sp-board" role="dialog" aria-label="神秘单词">
      <button class="mld-sp-x" data-act="skip" aria-label="放弃">${ICON_X}</button>
      <div class="mld-sp-head"><span>神秘单词</span><span class="mld-sp-tries" data-r="tries"></span></div>
      <div class="mld-sp-slots" data-r="slots"></div>
      <div class="mld-sp-tiles" data-r="tiles"></div>
      <div class="mld-sp-foot">
        <span class="mld-sp-msg" data-r="msg"><span class="mld-sp-kbd">键盘可直接打字</span></span>
        <button class="mld-sp-back" data-act="back" aria-label="退格">${ICON_BACK}</button>
      </div>
    </div>`
  ;(document.querySelector('.mld-ui') ?? document.body).append(root)
  const board = root.querySelector<HTMLElement>('.mld-sp-board')!
  const slotsEl = root.querySelector<HTMLElement>('[data-r="slots"]')!
  const tilesEl = root.querySelector<HTMLElement>('[data-r="tiles"]')!
  const triesEl = root.querySelector<HTMLElement>('[data-r="tries"]')!
  const msgEl = root.querySelector<HTMLElement>('[data-r="msg"]')!
  const KBD_HINT = '<span class="mld-sp-kbd">键盘可直接打字</span>'

  let req: SpellRequest | null = null
  let tiles: string[] = []
  let used: boolean[] = []
  /** 每格放的字母块下标（-1 空）。 */
  let fill: number[] = []
  let lock = -1
  let tries = 0
  let t0 = 0
  let state: 'play' | 'ok' | 'fail' = 'play'
  let doneTimer: ReturnType<typeof setTimeout> | null = null
  let shakeTimer: ReturnType<typeof setTimeout> | null = null
  let dead = false

  const render = (): void => {
    if (!req) return
    const n = req.word.length
    const next = fill.indexOf(-1)
    const slotBtns = slotsEl.children
    for (let i = 0; i < n; i++) {
      const b = slotBtns[i] as HTMLElement
      const k = fill[i]
      const ch = state === 'fail' ? req.word[i] : k >= 0 ? tiles[k] : ''
      if (b.textContent !== ch) b.textContent = ch
      b.dataset.f = k >= 0 || state === 'fail' ? '1' : '0'
      b.dataset.lock = i === lock ? '1' : '0'
      b.dataset.next = state === 'play' && i === next ? '1' : '0'
    }
    const tileBtns = tilesEl.children
    for (let i = 0; i < tiles.length; i++) (tileBtns[i] as HTMLElement).dataset.used = used[i] ? '1' : '0'
    // 只灭拼错用掉的次数（拼对那一次不算丢命）
    const lost = state === 'ok' ? tries - 1 : tries
    triesEl.innerHTML = Array.from({ length: WORD_TRIES }, (_, i) => `<i data-used="${i < lost ? 1 : 0}"></i>`).join('')
    board.dataset.state = state
  }

  const finish = (o: SpellOutcome, holdMs: number): void => {
    if (!req) return
    const r = req
    const got = r.onDone(o)
    msgEl.innerHTML = o.solved
      ? `${ICON_COIN}<b>+${got}</b> 奖券`
      : `答案 <b>${r.word}</b>${got > 0 ? `　${ICON_COIN}+${got}` : ''}`
    if (doneTimer) clearTimeout(doneTimer)
    doneTimer = setTimeout(() => hide(), holdMs)
  }

  const shake = (): void => {
    board.dataset.shake = '0'
    void board.offsetWidth
    board.dataset.shake = '1'
    if (shakeTimer) clearTimeout(shakeTimer)
    shakeTimer = setTimeout(() => (board.dataset.shake = '0'), 380)
  }

  const check = (): void => {
    if (!req || state !== 'play' || fill.includes(-1)) return
    const guess = fill.map(k => tiles[k]).join('')
    tries++
    if (spellOk(req.word, guess)) {
      state = 'ok'
      render()
      finish({ solved: true, tries, ms: Math.round(performance.now() - t0) }, OK_HOLD_MS)
      return
    }
    sfx.wrong?.()
    shake()
    if (tries >= WORD_TRIES) {
      state = 'fail'
      render()
      finish({ solved: false, tries, ms: null }, FAIL_HOLD_MS)
      return
    }
    // 清空（保留锁定格）；第 2 次错后锁定首字母
    for (let i = 0; i < fill.length; i++) {
      if (i === lock) continue
      if (fill[i] >= 0) used[fill[i]] = false
      fill[i] = -1
    }
    if (tries >= WORD_TRIES - 1 && lock < 0) {
      const k = tiles.findIndex((ch, j) => ch === req!.word[0] && !used[j])
      if (k >= 0) {
        lock = 0
        fill[0] = k
        used[k] = true
      }
      msgEl.innerHTML = '提示：首字母已填好'
    } else msgEl.innerHTML = '不对，再想想'
    render()
  }

  const put = (k: number): void => {
    if (!req || state !== 'play' || used[k]) return
    const i = fill.indexOf(-1)
    if (i < 0) return
    fill[i] = k
    used[k] = true
    sfx.tap?.()
    render()
    check()
  }

  const backLast = (): void => {
    for (let i = fill.length - 1; i >= 0; i--) {
      if (i !== lock && fill[i] >= 0) {
        used[fill[i]] = false
        fill[i] = -1
        sfx.tap?.()
        render()
        return
      }
    }
  }

  const typeChar = (ch: string): boolean => {
    if (!req || state !== 'play') return false
    const c = ch.toUpperCase()
    const k = tiles.findIndex((x, j) => x === c && !used[j])
    if (k < 0) {
      shake()
      return true
    }
    put(k)
    return true
  }

  const giveUp = (): void => {
    if (!req) return
    if (state === 'play') {
      state = 'fail'
      req.onDone({ solved: false, tries: Math.max(1, tries), ms: null })
    }
    hide()
  }

  const hide = (): void => {
    if (doneTimer) clearTimeout(doneTimer)
    doneTimer = null
    if (!req) return
    const r = req
    req = null
    root.hidden = true
    r.onClosed?.()
  }

  root.addEventListener('click', e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-k],[data-slot]')
    if (!t) return
    if (t.dataset.act === 'skip') giveUp()
    else if (t.dataset.act === 'back') backLast()
    else if (t.dataset.k !== undefined) put(Number(t.dataset.k))
    else if (t.dataset.slot !== undefined) {
      const i = Number(t.dataset.slot)
      // 点已填格：退回该字母，后面的左移
      if (fill[i] >= 0 && i !== lock) {
        used[fill[i]] = false
        const rest = fill.slice(i + 1).filter((k, j) => i + 1 + j !== lock && k >= 0)
        for (let j = i; j < fill.length; j++) if (j !== lock) fill[j] = -1
        let w = i
        for (const k of rest) {
          while (w === lock) w++
          fill[w++] = k
        }
        sfx.tap?.()
        render()
      }
    }
  })

  const offKeys = claimKeys('pacific.coaster.spell', {
    tier: 'panel',
    active: () => !dead && req !== null,
    close: () => giveUp(),
    down: e => {
      if (e.repeat) return true
      if (e.code === 'Backspace' || e.code === 'Delete') {
        backLast()
        return true
      }
      if (/^Key[A-Z]$/.test(e.code)) return typeChar(e.code.slice(3))
      return true
    },
  })

  return {
    open(r) {
      if (dead) return
      if (doneTimer) clearTimeout(doneTimer)
      req = r
      tiles = [...r.tiles]
      used = tiles.map(() => false)
      fill = [...r.word].map(() => -1)
      lock = -1
      tries = 0
      state = 'play'
      t0 = performance.now()
      slotsEl.style.setProperty('--n', String(r.word.length))
      tilesEl.style.setProperty('--n', String(tiles.length))
      slotsEl.innerHTML = [...r.word].map((_, i) => `<button class="mld-sp-slot" data-slot="${i}" aria-label="第 ${i + 1} 格"></button>`).join('')
      tilesEl.innerHTML = tiles.map((ch, k) => `<button class="mld-sp-tile" data-k="${k}">${ch}</button>`).join('')
      msgEl.innerHTML = KBD_HINT
      board.dataset.shake = '0'
      root.hidden = false
      render()
    },
    isOpen: () => !dead && req !== null,
    type(text) {
      for (const ch of text) {
        if (ch === '<') backLast()
        else typeChar(ch)
      }
    },
    close: giveUp,
    dispose() {
      if (dead) return
      giveUp()
      dead = true
      offKeys()
      if (doneTimer) clearTimeout(doneTimer)
      if (shakeTimer) clearTimeout(shakeTimer)
      root.remove()
      if (ownStyle) style?.remove()
    },
  }
}
