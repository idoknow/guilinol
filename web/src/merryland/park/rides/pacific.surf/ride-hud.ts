/**
 * 飞艇冲浪 · 乘坐 HUD（12-10 重做，照 dream.flying/ride-hud.ts 减法版）：只有三样——
 * 快门倒数圆牌、快门白闪、靠岸「冲浪」朱印 + 一行字（3.2 s 自收）。键位交给底栏 / 触屏情境键，不另做按钮条。
 *
 * - 挂 .mld-ui；只用园区令牌（靛青 / 米白 / 朱红），不用 emoji；拍照态（.mld-park[data-photo="1"]）全部隐藏。
 * - 纯 DOM / CSS 过渡，不起动画循环：插件 step 里 sync() 写状态。
 */

export interface SurfRideHud {
  /** count = 快门倒数剩余整秒（0 = 不显示）。 */
  sync(count: number): void
  flash(): void
  /** 靠岸盖「冲浪」印 + 一行字（≤ 24 字）。 */
  finale(line: string): void
  dispose(): void
}

const CSS = `
.mld-sfh-n{position:absolute;left:50%;bottom:calc(128px + env(safe-area-inset-bottom));display:grid;place-items:center;width:56px;height:56px;
  margin-left:-28px;border-radius:50%;background:var(--mld-red);box-shadow:0 0 0 3px var(--mld-cream),var(--mld-drop);color:var(--mld-cream-hi);
  font:600 28px/1 var(--mld-num);pointer-events:none;opacity:0;transition:opacity 120ms ease-out}
.mld-sfh-n[data-on="1"]{opacity:1}
.mld-sfh-n[data-tick="1"]{animation:mld-sfh-tick 260ms cubic-bezier(.2,.9,.3,1)}
@keyframes mld-sfh-tick{from{transform:scale(1.22)}to{transform:scale(1)}}
.mld-sfh-flash{position:fixed;inset:0;background:#fffdf6;opacity:0;pointer-events:none;z-index:40}
.mld-sfh-flash[data-go="1"]{animation:mld-sfh-flash 340ms ease-out}
@keyframes mld-sfh-flash{from{opacity:.82}to{opacity:0}}
.mld-sfh-seal{position:absolute;left:50%;top:23%;display:flex;flex-direction:column;align-items:center;gap:12px;transform:translateX(-50%);
  pointer-events:none;visibility:hidden;opacity:0}
.mld-sfh-seal[data-go="1"]{visibility:visible;animation:mld-sfh-life 3200ms linear forwards}
.mld-sfh-seal__s{display:flex;flex-direction:column;align-items:center;justify-content:center;width:84px;height:84px;border-radius:7px;
  background:var(--mld-red);box-shadow:inset 0 0 0 4px var(--mld-red),inset 0 0 0 6px var(--mld-cream-hi),0 3px 0 var(--mld-red-d);
  color:var(--mld-cream-hi);font:700 30px/1.02 "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif;letter-spacing:0;transform:rotate(-6deg)}
.mld-sfh-seal[data-go="1"] .mld-sfh-seal__s{animation:mld-sfh-stamp 300ms var(--mld-ease) both}
.mld-sfh-seal__t{padding:7px 14px 8px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 14px/1.2 var(--mld-font);letter-spacing:.08em;white-space:nowrap}
.mld-sfh-seal[data-go="1"] .mld-sfh-seal__t{animation:mld-sfh-rise 260ms var(--mld-ease) 180ms both}
@keyframes mld-sfh-life{0%{opacity:0}6%{opacity:1}86%{opacity:1}100%{opacity:0}}
@keyframes mld-sfh-stamp{0%{transform:rotate(-6deg) scale(1.7);opacity:0}60%{transform:rotate(-6deg) scale(.93);opacity:1}100%{transform:rotate(-6deg) scale(1)}}
@keyframes mld-sfh-rise{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.mld-ui[data-touch="1"] .mld-sfh-seal{top:calc(10px + env(safe-area-inset-top));gap:8px}
.mld-ui[data-touch="1"] .mld-sfh-seal__s{width:62px;height:62px;font-size:22px}
.mld-ui[data-touch="1"] .mld-sfh-seal__t{padding:5px 11px 6px;font-size:12px}
.mld-ui[data-touch="1"] .mld-sfh-n{bottom:calc(20px + env(safe-area-inset-bottom));width:50px;height:50px;margin-left:-25px;font-size:24px}
.mld-park[data-photo="1"] .mld-sfh-n,.mld-park[data-photo="1"] .mld-sfh-seal{display:none}
@media (prefers-reduced-motion:reduce){.mld-sfh-n[data-tick="1"]{animation:none}.mld-sfh-flash[data-go="1"]{animation-duration:1ms}
  .mld-sfh-seal[data-go="1"] .mld-sfh-seal__s,.mld-sfh-seal[data-go="1"] .mld-sfh-seal__t{animation:none}}
`

export function createSurfRideHud(): SurfRideHud | null {
  if (typeof document === 'undefined') return null
  const host = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  const style = document.createElement('style')
  style.dataset.mld = 'surf-ride-hud'
  style.textContent = CSS
  document.head.append(style)

  const num = document.createElement('div')
  num.className = 'mld-sfh-n'
  num.setAttribute('aria-live', 'polite')
  const flashEl = document.createElement('div')
  flashEl.className = 'mld-sfh-flash'
  const seal = document.createElement('div')
  seal.className = 'mld-sfh-seal'
  seal.setAttribute('role', 'status')
  seal.innerHTML =
    '<div class="mld-sfh-seal__s" aria-hidden="true"><span>冲</span><span>浪</span></div><div class="mld-sfh-seal__t"></div>'
  const sealText = seal.lastElementChild as HTMLElement
  host.append(num, seal)
  document.body.append(flashEl)

  let lastN = 0
  return {
    sync(count) {
      if (count === lastN) return
      num.dataset.on = count > 0 ? '1' : '0'
      if (count > 0) {
        num.textContent = String(count)
        delete num.dataset.tick
        void num.offsetWidth
        num.dataset.tick = '1'
      }
      lastN = count
    },
    flash() {
      delete flashEl.dataset.go
      void flashEl.offsetWidth
      flashEl.dataset.go = '1'
    },
    finale(line) {
      sealText.textContent = line
      seal.setAttribute('aria-label', `冲浪 · ${line}`)
      delete seal.dataset.go
      void seal.offsetWidth
      seal.dataset.go = '1'
    },
    dispose() {
      num.remove()
      seal.remove()
      flashEl.remove()
      style.remove()
    },
  }
}
