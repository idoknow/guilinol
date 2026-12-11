/**
 * 海盗船 · 乘坐 HUD（12-10 重做）：底中一块靛青签板——左「举手 / 扶杠」一枚（点或 F 切），右一排过顶刻度（每个大顶点一格：
 * 松手过顶 = 朱红实心，扶着过 = 黄铜空心，还没到 = 米白空心）；抓拍白闪；停稳「好胆 / 过顶 / 坐稳」朱印 + 一行战绩。
 *
 * - 挂 .mld-ui（触屏防穿透 TOUCH_UI_SELECTOR 已含）；触屏落左下角（乘坐中摇杆不出），让开画面中央和右下「环绕 / 回正」拇指区。
 * - 只用园区令牌（靛青底板 + 米白字 + 朱红选中 + 黄铜描边），小像自绘 24×24 线描，不用 emoji。
 * - 纯 DOM / CSS 过渡，不起动画循环：插件 step 里 sync() 写状态。
 */

export interface PirateHudOptions {
  onToggle(): void
}

export type TickState = 'todo' | 'held' | 'dared'

export interface PirateHud {
  /** show = 签板可见；up = 双手离杠；ticks = 每个大顶点的状态（长度 = 本趟大顶点数）。 */
  sync(show: boolean, up: boolean, ticks: readonly TickState[]): void
  /** 快门白闪（一次）。 */
  flash(): void
  /** 停稳盖印（2 字）+ 一行战绩（≤ 24 字），3.4 s 自收。 */
  finale(seal: string, line: string): void
  dispose(): void
}

// 举手：两臂上举 + 头；扶杠：横杠 + 两只握拳
const ICON_UP =
  '<circle cx="12" cy="10.6" r="2.3"/><path d="M8.2 21v-4.6a3.8 3.8 0 0 1 7.6 0V21"/><path d="M9.4 14 6.2 7.4 5.4 2.8M14.6 14l3.2-6.6.8-4.6"/>'
const ICON_HOLD =
  '<circle cx="12" cy="7.2" r="2.3"/><path d="M8.2 21v-6a3.8 3.8 0 0 1 7.6 0v6"/><path d="M3 15.2h18"/><path d="M9 12.6 7.2 15.2M15 12.6l1.8 2.6"/><circle cx="7.2" cy="15.2" r="1.2"/><circle cx="16.8" cy="15.2" r="1.2"/>'

const CSS = `
.mld-psh{position:absolute;left:50%;bottom:calc(132px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:10px;padding:5px 14px 5px 5px;
  border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);transform:translateX(-50%);
  pointer-events:auto;opacity:0;visibility:hidden;transition:opacity 180ms ease-out,visibility 0s linear 180ms}
.mld-psh[data-on="1"]{opacity:1;visibility:visible;transition:opacity 180ms ease-out}
.mld-psh__b{display:grid;grid-template-rows:24px auto;place-items:center;gap:3px;width:54px;height:54px;padding:6px 0 5px;border:0;
  border-radius:calc(var(--mld-r) - 3px);background:transparent;color:var(--mld-on-plate-2);font:500 11px/1 var(--mld-font);
  letter-spacing:.06em;cursor:pointer;transition:background-color 140ms ease-out,color 140ms ease-out}
.mld-psh__b svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.mld-psh__b:hover{color:var(--mld-cream-hi)}
.mld-psh__b[aria-pressed="true"]{background:var(--mld-red);color:var(--mld-cream-hi)}
.mld-psh__b:active{transform:translateY(1px)}
.mld-psh__r{display:flex;flex-direction:column;gap:7px}
.mld-psh__t{display:flex;gap:6px}
.mld-psh__d{width:9px;height:9px;border-radius:1.5px;transform:rotate(45deg);box-shadow:inset 0 0 0 1.5px var(--mld-on-plate-3);
  transition:background-color 160ms ease-out,box-shadow 160ms ease-out}
.mld-psh__d[data-s="held"]{box-shadow:inset 0 0 0 1.5px var(--mld-brass)}
.mld-psh__d[data-s="dared"]{background:var(--mld-red);box-shadow:inset 0 0 0 1.5px var(--mld-cream-hi)}
.mld-psh__d[data-pop="1"]{animation:mld-psh-pop 260ms cubic-bezier(.2,.9,.3,1)}
@keyframes mld-psh-pop{from{transform:rotate(45deg) scale(1.7)}to{transform:rotate(45deg) scale(1)}}
.mld-psh__c{color:var(--mld-on-plate-2);font:500 12px/1 var(--mld-font);letter-spacing:.08em;white-space:nowrap}
.mld-psh__c b{color:var(--mld-cream-hi);font:600 13px/1 var(--mld-num);letter-spacing:0}
.mld-psh-flash{position:fixed;inset:0;background:#fffdf6;opacity:0;pointer-events:none;z-index:40}
.mld-psh-flash[data-go="1"]{animation:mld-psh-flash 340ms ease-out}
@keyframes mld-psh-flash{from{opacity:.8}to{opacity:0}}
.mld-psh-seal{position:absolute;left:50%;top:23%;display:flex;flex-direction:column;align-items:center;gap:12px;transform:translateX(-50%);
  pointer-events:none;visibility:hidden;opacity:0}
.mld-psh-seal[data-go="1"]{visibility:visible;animation:mld-psh-life 3400ms linear forwards}
.mld-psh-seal__s{display:flex;flex-direction:column;align-items:center;justify-content:center;width:84px;height:84px;border-radius:7px;
  background:var(--mld-red);box-shadow:inset 0 0 0 4px var(--mld-red),inset 0 0 0 6px var(--mld-cream-hi),0 3px 0 var(--mld-red-d);
  color:var(--mld-cream-hi);font:700 30px/1.02 "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif;transform:rotate(-6deg)}
.mld-psh-seal[data-go="1"] .mld-psh-seal__s{animation:mld-psh-stamp 300ms var(--mld-ease) both}
.mld-psh-seal__t{padding:7px 14px 8px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 14px/1.2 var(--mld-font);letter-spacing:.08em;white-space:nowrap}
.mld-psh-seal[data-go="1"] .mld-psh-seal__t{animation:mld-psh-rise 260ms var(--mld-ease) 180ms both}
@keyframes mld-psh-life{0%{opacity:0}6%{opacity:1}88%{opacity:1}100%{opacity:0}}
@keyframes mld-psh-stamp{0%{transform:rotate(-6deg) scale(1.7);opacity:0}60%{transform:rotate(-6deg) scale(.93);opacity:1}100%{transform:rotate(-6deg) scale(1)}}
@keyframes mld-psh-rise{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.mld-ui[data-touch="1"] .mld-psh{left:calc(12px + env(safe-area-inset-left));bottom:calc(14px + env(safe-area-inset-bottom));transform:none}
.mld-ui[data-touch="1"] .mld-psh-seal{top:calc(10px + env(safe-area-inset-top));gap:8px}
.mld-ui[data-touch="1"] .mld-psh-seal__s{width:62px;height:62px;font-size:22px}
.mld-ui[data-touch="1"] .mld-psh-seal__t{padding:5px 11px 6px;font-size:12px}
.mld-park[data-photo="1"] .mld-psh,.mld-park[data-photo="1"] .mld-psh-seal{display:none}
@media (prefers-reduced-motion:reduce){.mld-psh__d[data-pop="1"]{animation:none}.mld-psh-flash[data-go="1"]{animation-duration:1ms}
  .mld-psh-seal[data-go="1"] .mld-psh-seal__s,.mld-psh-seal[data-go="1"] .mld-psh-seal__t{animation:none}}
`

export function createPirateHud(o: PirateHudOptions): PirateHud | null {
  if (typeof document === 'undefined') return null
  const host = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  const style = document.createElement('style')
  style.dataset.mld = 'pirate-ride-hud'
  style.textContent = CSS
  document.head.append(style)

  const bar = document.createElement('div')
  bar.className = 'mld-psh'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', '海盗船')
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'mld-psh__b'
  btn.setAttribute('aria-pressed', 'false')
  btn.addEventListener('pointerdown', e => {
    e.stopPropagation()
    e.preventDefault()
    o.onToggle()
  })
  const right = document.createElement('div')
  right.className = 'mld-psh__r'
  const row = document.createElement('div')
  row.className = 'mld-psh__t'
  const cap = document.createElement('div')
  cap.className = 'mld-psh__c'
  right.append(row, cap)
  bar.append(btn, right)

  const flashEl = document.createElement('div')
  flashEl.className = 'mld-psh-flash'
  const seal = document.createElement('div')
  seal.className = 'mld-psh-seal'
  seal.setAttribute('role', 'status')
  const stamp = document.createElement('div')
  stamp.className = 'mld-psh-seal__s'
  stamp.setAttribute('aria-hidden', 'true')
  const sealChars = [document.createElement('span'), document.createElement('span')]
  stamp.append(...sealChars)
  const sealText = document.createElement('div')
  sealText.className = 'mld-psh-seal__t'
  seal.append(stamp, sealText)
  host.append(bar, seal)
  document.body.append(flashEl)

  let shown = false
  let curUp: boolean | null = null
  const dots: HTMLElement[] = []
  const last: TickState[] = []
  let capKey = ''
  return {
    sync(show, up, ticks) {
      if (show !== shown) {
        shown = show
        bar.dataset.on = show ? '1' : '0'
      }
      if (up !== curUp) {
        curUp = up
        btn.setAttribute('aria-pressed', up ? 'true' : 'false')
        btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${up ? ICON_UP : ICON_HOLD}</svg><span>${up ? '举手' : '扶杠'}</span>`
        btn.setAttribute('aria-label', up ? '举手中，点按扶杠' : '扶杠中，点按举手')
      }
      while (dots.length < ticks.length) {
        const d = document.createElement('i')
        d.className = 'mld-psh__d'
        row.append(d)
        dots.push(d)
        last.push('todo')
      }
      while (dots.length > ticks.length) {
        dots.pop()!.remove()
        last.pop()
      }
      let n = 0
      for (let i = 0; i < ticks.length; i++) {
        const s = ticks[i]!
        if (s === 'dared') n++
        if (s === last[i]) continue
        last[i] = s
        const d = dots[i]!
        d.dataset.s = s
        if (s !== 'todo') {
          delete d.dataset.pop
          void d.offsetWidth
          d.dataset.pop = '1'
        }
      }
      const key = `${n}/${ticks.length}`
      if (key !== capKey) {
        capKey = key
        cap.innerHTML = `举手过顶 <b>${n}</b> / ${ticks.length}`
      }
    },
    flash() {
      delete flashEl.dataset.go
      void flashEl.offsetWidth
      flashEl.dataset.go = '1'
    },
    finale(s, line) {
      const cs = [...s]
      sealChars[0]!.textContent = cs[0] ?? ''
      sealChars[1]!.textContent = cs[1] ?? ''
      sealText.textContent = line
      seal.setAttribute('aria-label', `${s} · ${line}`)
      delete seal.dataset.go
      void seal.offsetWidth
      seal.dataset.go = '1'
    },
    dispose() {
      bar.remove()
      seal.remove()
      flashEl.remove()
      style.remove()
    },
  }
}
