/**
 * IDOK-644 V1 合影打卡「快门签」（L2 · DOM）：小游戏面板（panel.ts）底中那条签，和套圈力度签 / 舞龙鼓点签同一个位置。
 *
 * - 左边三格胶片：拍过的按成绩上色（笑得正好金、笑僵奶白、走神 / 出框暗），正在拍的那格描边。
 * - 右边倒数轨：3 · 2 · 1 三段（一拍 1 秒），末尾一段金格写「笑」；朱砂指针从左走到右，走到头就是快门；
 *   按了笑在轨上落一个奶白点（看得出自己早了还是正好）。
 * - 换位时轨换成一句「等大家站好 · 还差 n 人」；快门后签上方盖一枚成绩章（笑得正好 +2 / 笑僵了 +1 / 走神了 / 出框了，全员齐另记），
 *   同时全屏白闪一下（最后一张交给票根出片自己的白闪）。
 * - 只用笑满天「珐琅灯牌」令牌（--mld-*）；样式由 panel.ts 一并挂上。文本只在变化时重写，指针每帧只改 transform。
 * - 系统「减少动态效果」：不盖章动画、不白闪。
 */
import type {ShotGrade} from './rules.ts'

export interface ShutterView {
  /** 第几张（0 起）/ 共几张。 */
  readonly shot: number
  readonly shots: number
  /** wait = 换位等人；count = 倒数；flash = 快门后看分。 */
  readonly phase: 'wait' | 'count' | 'flash'
  /** 倒数进度 0..1（指针）。 */
  readonly u: number
  /** 金格起点 0..1。 */
  readonly gold: number
  /** 本机按笑那刻（0..1）；null 没按。 */
  readonly press: number | null
  /** wait：还差几人到位。 */
  readonly waiting: number
  /** 本机每张的成绩（还没拍 null）。 */
  readonly grades: readonly (ShotGrade | null)[]
  /** flash：这张全员都笑得正好。 */
  readonly all: boolean
  /** flash：这张本机得分（含全员齐）。 */
  readonly pts: number
  /** flash：全屏白闪（最后一张出票根时 false）。 */
  readonly flash: boolean
}

const STAMP: Record<ShotGrade, string> = {
  good: '笑得正好',
  stiff: '笑僵了',
  blank: '走神了',
  out: '出框了',
}

export function shutterStamp(g: ShotGrade, pts: number, all: boolean): string {
  return `${all ? '全员齐 · ' : ''}${STAMP[g]}${pts > 0 ? ` +${pts}` : ''}`
}

export function shutterWaitText(waiting: number): string {
  return waiting > 0 ? `等大家站好 · 还差 ${waiting} 人` : '都站好了'
}

export const SHUTTER_CSS = (gold: string, cream: string) => `
.mld-shutter {
  position: absolute;
  left: 50%;
  bottom: calc(138px + env(safe-area-inset-bottom));
  width: 360px;
  height: 40px;
  border-radius: 7px;
  background: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-cream), var(--mld-drop);
  color: var(--mld-cream);
  transform: translateX(-50%);
  pointer-events: none;
}
.mld-shutter__film {
  position: absolute;
  left: 11px;
  top: 11px;
  display: flex;
  gap: 4px;
}
.mld-shutter__film i {
  width: 10px;
  height: 18px;
  box-sizing: border-box;
  border: 1.5px solid var(--mld-on-plate-2);
  border-radius: 2px;
  opacity: 0.55;
}
.mld-shutter__film i[data-on="1"] { border-color: var(--mld-bulb); opacity: 1; }
.mld-shutter__film i[data-g="good"] { border-color: ${gold}; background: ${gold}; opacity: 1; }
.mld-shutter__film i[data-g="stiff"] { border-color: ${cream}; background: ${cream}; opacity: 1; }
.mld-shutter__film i[data-g="blank"],
.mld-shutter__film i[data-g="out"] { opacity: 0.32; }
.mld-shutter__track {
  position: absolute;
  left: 60px;
  right: 10px;
  top: 7px;
  bottom: 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.07);
}
.mld-shutter[data-phase="wait"] .mld-shutter__track { display: none; }
.mld-shutter__num {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  padding-left: 9px;
  width: 33.333%;
  font: 700 15px / 1 var(--mld-num);
  font-style: normal;
  color: var(--mld-on-plate-2);
}
.mld-shutter__num[data-on="1"] { color: var(--mld-bulb); font-size: 19px; }
.mld-shutter__num + .mld-shutter__num { box-shadow: inset 1px 0 rgba(255, 255, 255, 0.16); }
.mld-shutter__gold {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  display: grid;
  place-items: center;
  border-radius: 0 4px 4px 0;
  background: ${gold};
  font: 700 16px / 1 var(--mld-disp);
  color: var(--mld-navy);
}
.mld-shutter__run {
  position: absolute;
  inset: -6px 0;
  will-change: transform;
}
.mld-shutter__run::before {
  content: '';
  position: absolute;
  left: -2.5px;
  top: 0;
  bottom: 0;
  width: 5px;
  border-radius: 2px;
  background: var(--mld-red);
  box-shadow: 0 0 0 1.5px ${cream};
}
.mld-shutter__press {
  position: absolute;
  inset: 0;
  will-change: transform;
}
.mld-shutter__press::before {
  content: '';
  position: absolute;
  left: -6px;
  top: calc(50% - 6px);
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border: 1.5px solid var(--mld-navy);
  border-radius: 50%;
  background: ${cream};
}
.mld-shutter__text {
  position: absolute;
  left: 60px;
  right: 10px;
  top: 0;
  bottom: 0;
  display: none;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  white-space: nowrap;
}
.mld-shutter[data-phase="wait"] .mld-shutter__text { display: flex; }
.mld-shutter__stamp {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 8px);
  padding: 5px 11px 6px;
  border-radius: 5px;
  font: 700 19px / 1 var(--mld-disp);
  letter-spacing: 0.06em;
  white-space: nowrap;
  transform: translateX(-50%) rotate(-3deg);
  box-shadow: var(--mld-drop);
}
.mld-shutter__stamp[data-g="good"] { background: ${gold}; color: var(--mld-navy); }
.mld-shutter__stamp[data-g="stiff"] { background: ${cream}; color: var(--mld-navy); }
.mld-shutter__stamp[data-g="blank"] { background: var(--mld-navy); color: var(--mld-on-plate-2); box-shadow: inset 0 0 0 1.5px var(--mld-on-plate-2), var(--mld-drop); }
.mld-shutter__stamp[data-g="out"] { background: var(--mld-red); color: ${cream}; }
.mld-shutter__stamp[data-pop="1"] { animation: mld-shutter-stamp 320ms var(--mld-ease) both; }
@keyframes mld-shutter-stamp {
  from { transform: translateX(-50%) rotate(-9deg) scale(1.45); opacity: 0; }
  to { transform: translateX(-50%) rotate(-3deg) scale(1); opacity: 1; }
}
.mld-shutter-flash {
  position: fixed;
  inset: 0;
  background: #fff;
  opacity: 0;
  pointer-events: none;
}
.mld-shutter-flash[data-on="1"] { animation: mld-shutter-flash 300ms ease-out both; }
@keyframes mld-shutter-flash {
  0% { opacity: 0.62; }
  100% { opacity: 0; }
}
/* 触屏横屏：贴底放在摇杆和互动键之间，不压画面中间的人（竖屏窄屏见下条，放到摇杆上方） */
@media (min-width: 701px) {
  html[data-input-mode="touch"] .mld-shutter { bottom: calc(12px + env(safe-area-inset-bottom)); }
}
@media (max-width: 700px) {
  .mld-shutter { bottom: calc(24px + var(--mld-h) + 10px + env(safe-area-inset-bottom)); width: 300px; height: 36px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-shutter__stamp[data-pop="1"] { animation: none; }
  .mld-shutter-flash { display: none; }
}
`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export interface ShutterCue {
  set(root: HTMLElement | null, v: ShutterView | null | undefined): void
  dispose(): void
}

export function createShutterCue(): ShutterCue {
  const box = el('div', 'mld-shutter')
  box.setAttribute('role', 'status')
  const film = el('span', 'mld-shutter__film')
  const pips: HTMLElement[] = []
  const track = el('span', 'mld-shutter__track')
  const nums = ['3', '2', '1'].map((n, i) => {
    const e = el('i', 'mld-shutter__num', n)
    e.style.left = `${(i * 100) / 3}%`
    return e
  })
  const gold = el('span', 'mld-shutter__gold', '笑')
  const press = el('span', 'mld-shutter__press')
  const run = el('span', 'mld-shutter__run')
  track.append(...nums, gold, press, run)
  const text = el('span', 'mld-shutter__text')
  const stamp = el('span', 'mld-shutter__stamp')
  box.append(film, track, text)
  const flash = el('div', 'mld-shutter-flash')
  flash.setAttribute('aria-hidden', 'true')

  let key = ''
  let lastU = -1
  let lastP = -2
  let lastGold = -1
  let popped = ''

  const off = () => {
    box.remove()
    stamp.remove()
    key = ''
    lastU = -1
    lastP = -2
    popped = ''
  }

  return {
    set(root, v) {
      if (!root || !v) {
        off()
        return
      }
      if (box.parentElement !== root) root.append(box)
      if (flash.parentElement !== root) root.append(flash)
      while (pips.length < v.shots) {
        const pip = el('i', '')
        pips.push(pip)
        film.append(pip)
      }
      const cur = Math.min(2, Math.floor(v.u * 3))
      const g = v.phase === 'flash' ? v.grades[v.shot] : null
      const k = `${v.phase}|${v.shot}|${v.waiting}|${v.grades.join(',')}|${cur}|${g}|${v.pts}|${v.all}`
      if (k !== key) {
        key = k
        box.dataset.phase = v.phase
        pips.forEach((p, i) => {
          const gi = v.grades[i] ?? null
          if (gi) p.dataset.g = gi
          else delete p.dataset.g
          p.dataset.on = !gi && i === v.shot ? '1' : ''
        })
        nums.forEach((n, i) => {
          n.dataset.on = v.phase === 'count' && i === cur ? '1' : ''
        })
        text.textContent = v.phase === 'wait' ? shutterWaitText(v.waiting) : ''
        if (g) {
          stamp.dataset.g = g
          stamp.textContent = shutterStamp(g, v.pts, v.all)
          box.setAttribute('aria-label', stamp.textContent)
          if (stamp.parentElement !== box) box.append(stamp)
        } else {
          stamp.remove()
          box.setAttribute('aria-label', v.phase === 'wait' ? text.textContent : `第 ${v.shot + 1} 张 · 指针进金格时笑`)
        }
      }
      // 快门那一下：盖章 + 白闪，每张只来一次
      const pop = g ? `${v.shot}` : ''
      if (pop !== popped) {
        popped = pop
        if (pop) {
          delete stamp.dataset.pop
          void stamp.offsetWidth
          stamp.dataset.pop = '1'
          if (v.flash) {
            delete flash.dataset.on
            void flash.offsetWidth
            flash.dataset.on = '1'
          }
        }
      }
      if (v.gold !== lastGold) {
        lastGold = v.gold
        gold.style.left = `${v.gold * 100}%`
      }
      const u = Math.round(Math.min(1, Math.max(0, v.u)) * 1000) / 1000
      if (u !== lastU) {
        lastU = u
        run.style.transform = `translateX(${u * 100}%)`
      }
      const p = v.press === null ? -1 : Math.round(v.press * 1000) / 1000
      if (p !== lastP) {
        lastP = p
        press.style.display = p < 0 ? 'none' : ''
        if (p >= 0) press.style.transform = `translateX(${p * 100}%)`
      }
    },
    dispose() {
      off()
      flash.remove()
    },
  }
}
