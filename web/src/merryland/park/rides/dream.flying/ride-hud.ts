/**
 * 高空飞翔 · 吊椅 HUD（12-10，照 china.carousel/ride-hud.ts）：底中「姿势签条」四枚（抓链 / 展翅 / 欢呼 / 挥手，点签或 F 轮换）
 * + 签条左端「认景」计数 + 签条右侧快门倒数圆牌 + 快门白闪 + 停稳「凌空」朱印 + 俯瞰名牌（一次只标一处，悬在设施头顶）。
 *
 * - 挂 .mld-ui（触屏防穿透 TOUCH_UI_SELECTOR 已含）；触屏签条落左下角，让开画面中央和右下拇指区。
 * - 只用园区令牌（靛青底板 + 米白字 + 朱红选中），小像自绘 24×24 线描，不用 emoji。
 * - 纯 DOM / CSS 过渡，不起动画循环：插件 step 里 sync() / tag() 写状态。
 */
import {FLY_POSES, type FlyPose} from './rider.ts'

export interface FlyRideHudOptions {
  onPick(p: FlyPose): void
}

export interface FlyRideHud {
  /** show = 签条可见；count = 快门倒数剩余整秒（0 = 不显示）；found / total = 认景计数。 */
  sync(show: boolean, pose: FlyPose, count: number, found: number, total: number): void
  /** 俯瞰名牌：name = null 收起；x / y = 屏幕 CSS px（名牌下沿竖线指向的点）。 */
  tag(name: string | null, x: number, y: number): void
  flash(): void
  /** 停稳盖「凌空」印 + 一行字（≤ 24 字），3.2 s 自收。 */
  finale(line: string): void
  dispose(): void
}

const ICON: Readonly<Record<FlyPose, string>> = {
  // 两节扣在一起的吊链环
  chain:
    '<rect x="8.2" y="2.4" width="5.6" height="10.4" rx="2.8"/><rect x="10.2" y="11.2" width="5.6" height="10.4" rx="2.8"/>',
  // 一对翅：外廓 + 内羽线
  wings:
    '<path d="M12 15.5C10.4 11 7.2 8 2.6 7.6c.6 4.6 3.8 8 9.4 9.2M12 15.5c1.6-4.5 4.8-7.5 9.4-7.9-.6 4.6-3.8 8-9.4 9.2"/><path d="M5 10.8c2.2.6 4 2 5.4 4.2M19 10.8c-2.2.6-4 2-5.4 4.2"/>',
  // 礼花：八道放射 + 心点
  cheer:
    '<circle cx="12" cy="12" r="1.6"/><path d="M12 2.8v4M12 17.2v4M2.8 12h4M17.2 12h4M5.5 5.5l2.8 2.8M15.7 15.7l2.8 2.8M5.5 18.5l2.8-2.8M15.7 8.3l2.8-2.8"/>',
  // 摊开的手掌 + 两道摆动弧
  wave: '<path d="M9 13.5V7.6a1.2 1.2 0 0 1 2.4 0v3.6M11.4 10.6V5.4a1.2 1.2 0 0 1 2.4 0v5.4M13.8 10.8V6.6a1.2 1.2 0 0 1 2.4 0v5.2M16.2 12v-1.6a1.2 1.2 0 0 1 2.4 0v3.8a6.2 6.2 0 0 1-6.2 6.2h-.6a5 5 0 0 1-4-2l-2.4-3.2a1.3 1.3 0 0 1 2-1.6L9 13.5"/><path d="M4.4 7.2A5 5 0 0 1 6.6 3.8M20.2 4.2a5 5 0 0 1 1.4 3"/>',
}

const CSS = `
.mld-fyh{position:absolute;left:50%;bottom:calc(132px + env(safe-area-inset-bottom));display:flex;align-items:stretch;gap:4px;padding:5px;
  border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);transform:translateX(-50%);
  pointer-events:auto;opacity:0;visibility:hidden;transition:opacity 180ms ease-out,visibility 0s linear 180ms}
.mld-fyh[data-on="1"]{opacity:1;visibility:visible;transition:opacity 180ms ease-out}
.mld-fyh__c{display:grid;grid-template-rows:24px auto;place-items:center;gap:3px;min-width:50px;padding:6px 6px 5px;margin-right:2px;
  border-right:1px solid rgba(255,248,232,.16);color:var(--mld-cream-hi);font:500 11px/1 var(--mld-font);letter-spacing:.06em}
.mld-fyh__c b{font:600 19px/1 var(--mld-num);letter-spacing:0}
.mld-fyh__c i{font-style:normal;font-size:12px;color:var(--mld-on-plate-2)}
.mld-fyh__b{display:grid;grid-template-rows:24px auto;place-items:center;gap:3px;width:50px;height:54px;padding:6px 0 5px;border:0;
  border-radius:calc(var(--mld-r) - 3px);background:transparent;color:var(--mld-on-plate-2);font:500 11px/1 var(--mld-font);
  letter-spacing:.06em;cursor:pointer;transition:background-color 140ms ease-out,color 140ms ease-out}
.mld-fyh__b svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.mld-fyh__b:hover{color:var(--mld-cream-hi)}
.mld-fyh__b[aria-pressed="true"]{background:var(--mld-red);color:var(--mld-cream-hi)}
.mld-fyh__b:active{transform:translateY(1px)}
.mld-fyh-n{position:absolute;left:calc(50% + 176px);bottom:calc(136px + env(safe-area-inset-bottom));display:grid;place-items:center;width:56px;height:56px;
  border-radius:50%;background:var(--mld-red);box-shadow:0 0 0 3px var(--mld-cream),var(--mld-drop);color:var(--mld-cream-hi);
  font:600 28px/1 var(--mld-num);pointer-events:none;opacity:0;transition:opacity 120ms ease-out}
.mld-fyh-n[data-on="1"]{opacity:1}
.mld-fyh-n[data-tick="1"]{animation:mld-fyh-tick 260ms cubic-bezier(.2,.9,.3,1)}
@keyframes mld-fyh-tick{from{transform:scale(1.22)}to{transform:scale(1)}}
.mld-fyh-flash{position:fixed;inset:0;background:#fffdf6;opacity:0;pointer-events:none;z-index:40}
.mld-fyh-flash[data-go="1"]{animation:mld-fyh-flash 340ms ease-out}
@keyframes mld-fyh-flash{from{opacity:.82}to{opacity:0}}
.mld-fyh-tag{position:fixed;left:0;top:0;display:flex;flex-direction:column;align-items:center;pointer-events:none;opacity:0;
  transition:opacity 220ms ease-out;will-change:transform}
.mld-fyh-tag[data-on="1"]{opacity:1}
.mld-fyh-tag span{padding:5px 10px 6px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 14px/1.15 var(--mld-font);letter-spacing:.1em;white-space:nowrap}
.mld-fyh-tag i{width:2px;height:22px;background:var(--mld-cream);opacity:.85}
.mld-fyh-seal{position:absolute;left:50%;top:23%;display:flex;flex-direction:column;align-items:center;gap:12px;transform:translateX(-50%);
  pointer-events:none;visibility:hidden;opacity:0}
.mld-fyh-seal[data-go="1"]{visibility:visible;animation:mld-fyh-life 3200ms linear forwards}
.mld-fyh-seal__s{display:flex;flex-direction:column;align-items:center;justify-content:center;width:84px;height:84px;border-radius:7px;
  background:var(--mld-red);box-shadow:inset 0 0 0 4px var(--mld-red),inset 0 0 0 6px var(--mld-cream-hi),0 3px 0 var(--mld-red-d);
  color:var(--mld-cream-hi);font:700 30px/1.02 "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif;letter-spacing:0;transform:rotate(-6deg)}
.mld-fyh-seal[data-go="1"] .mld-fyh-seal__s{animation:mld-fyh-stamp 300ms var(--mld-ease) both}
.mld-fyh-seal__t{padding:7px 14px 8px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 14px/1.2 var(--mld-font);letter-spacing:.08em;white-space:nowrap}
.mld-fyh-seal[data-go="1"] .mld-fyh-seal__t{animation:mld-fyh-rise 260ms var(--mld-ease) 180ms both}
@keyframes mld-fyh-life{0%{opacity:0}6%{opacity:1}86%{opacity:1}100%{opacity:0}}
@keyframes mld-fyh-stamp{0%{transform:rotate(-6deg) scale(1.7);opacity:0}60%{transform:rotate(-6deg) scale(.93);opacity:1}100%{transform:rotate(-6deg) scale(1)}}
@keyframes mld-fyh-rise{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.mld-ui[data-touch="1"] .mld-fyh-seal{top:calc(10px + env(safe-area-inset-top));gap:8px}
.mld-ui[data-touch="1"] .mld-fyh-seal__s{width:62px;height:62px;font-size:22px}
.mld-ui[data-touch="1"] .mld-fyh-seal__t{padding:5px 11px 6px;font-size:12px}
.mld-ui[data-touch="1"] .mld-fyh{left:calc(12px + env(safe-area-inset-left));bottom:calc(14px + env(safe-area-inset-bottom));transform:none}
.mld-ui[data-touch="1"] .mld-fyh-n{left:calc(300px + env(safe-area-inset-left));bottom:calc(16px + env(safe-area-inset-bottom))}
.mld-ui[data-touch="1"] .mld-fyh__b{width:46px;height:50px}
.mld-ui[data-touch="1"] .mld-fyh__c{min-width:44px}
.mld-park[data-photo="1"] .mld-fyh,.mld-park[data-photo="1"] .mld-fyh-n,.mld-park[data-photo="1"] .mld-fyh-seal,.mld-park[data-photo="1"] .mld-fyh-tag{display:none}
@media (prefers-reduced-motion:reduce){.mld-fyh-n[data-tick="1"]{animation:none}.mld-fyh-flash[data-go="1"]{animation-duration:1ms}
  .mld-fyh-seal[data-go="1"] .mld-fyh-seal__s,.mld-fyh-seal[data-go="1"] .mld-fyh-seal__t{animation:none}}
`

export function createFlyRideHud(o: FlyRideHudOptions): FlyRideHud | null {
  if (typeof document === 'undefined') return null
  const host = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  const style = document.createElement('style')
  style.dataset.mld = 'flying-ride-hud'
  style.textContent = CSS
  document.head.append(style)

  const bar = document.createElement('div')
  bar.className = 'mld-fyh'
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', '吊椅姿势')
  const cnt = document.createElement('div')
  cnt.className = 'mld-fyh__c'
  cnt.innerHTML = '<span><b>0</b><i>/0</i></span><span>认景</span>'
  const cntN = cnt.querySelector('b') as HTMLElement
  const cntT = cnt.querySelector('i') as HTMLElement
  bar.append(cnt)
  const btns = new Map<FlyPose, HTMLButtonElement>()
  for (const p of FLY_POSES) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'mld-fyh__b'
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[p.id]}</svg><span>${p.label}</span>`
    b.setAttribute('aria-pressed', 'false')
    b.addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      o.onPick(p.id)
    })
    btns.set(p.id, b)
    bar.append(b)
  }
  const num = document.createElement('div')
  num.className = 'mld-fyh-n'
  num.setAttribute('aria-live', 'polite')
  const flashEl = document.createElement('div')
  flashEl.className = 'mld-fyh-flash'
  const seal = document.createElement('div')
  seal.className = 'mld-fyh-seal'
  seal.setAttribute('role', 'status')
  seal.innerHTML =
    '<div class="mld-fyh-seal__s" aria-hidden="true"><span>凌</span><span>空</span></div><div class="mld-fyh-seal__t"></div>'
  const sealText = seal.lastElementChild as HTMLElement
  const tagEl = document.createElement('div')
  tagEl.className = 'mld-fyh-tag'
  tagEl.innerHTML = '<span></span><i></i>'
  const tagText = tagEl.firstElementChild as HTMLElement
  host.append(bar, num, seal, tagEl)
  document.body.append(flashEl)

  let shown = false
  let cur: FlyPose | null = null
  let lastN = 0
  let lastF = -1
  let lastTotal = -1
  let tagName: string | null = null
  let tagW = 0
  let tagH = 0
  return {
    sync(show, pose, count, found, total) {
      if (show !== shown) {
        shown = show
        bar.dataset.on = show ? '1' : '0'
      }
      if (pose !== cur) {
        if (cur) btns.get(cur)?.setAttribute('aria-pressed', 'false')
        btns.get(pose)?.setAttribute('aria-pressed', 'true')
        cur = pose
      }
      if (found !== lastF || total !== lastTotal) {
        cntN.textContent = String(found)
        cntT.textContent = `/${total}`
        cnt.setAttribute('aria-label', `认景 ${found} / ${total}`)
        lastF = found
        lastTotal = total
      }
      const n = show ? count : 0
      if (n !== lastN) {
        num.dataset.on = n > 0 ? '1' : '0'
        if (n > 0) {
          num.textContent = String(n)
          delete num.dataset.tick
          void num.offsetWidth
          num.dataset.tick = '1'
        }
        lastN = n
      }
    },
    tag(name, x, y) {
      if (name === null) {
        if (tagName !== null) {
          tagEl.dataset.on = '0'
          tagName = null
        }
        return
      }
      if (name !== tagName) {
        tagText.textContent = name
        tagName = name
        tagEl.dataset.on = '1'
        // 换字才量一次尺寸（每帧量会逼排版）
        tagW = tagEl.offsetWidth
        tagH = tagEl.offsetHeight
      }
      // 名牌下沿竖线尖 = (x, y)：左上角 = (x − 宽/2, y − 高)
      tagEl.style.transform = `translate3d(${Math.round(x - tagW / 2)}px,${Math.round(y - tagH)}px,0)`
    },
    flash() {
      delete flashEl.dataset.go
      void flashEl.offsetWidth
      flashEl.dataset.go = '1'
    },
    finale(line) {
      sealText.textContent = line
      seal.setAttribute('aria-label', `凌空 · ${line}`)
      delete seal.dataset.go
      void seal.offsetWidth
      seal.dataset.go = '1'
    },
    dispose() {
      bar.remove()
      num.remove()
      seal.remove()
      tagEl.remove()
      flashEl.remove()
      style.remove()
    },
  }
}
