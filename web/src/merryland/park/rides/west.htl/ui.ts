/**
 * 轰天雷 V4 · 座上 HUD（只在本机在座时出现）。三样东西，别的不加：
 * - 姿势签条：扶杠 / 举手 / 张臂 / 捂眼（点签 = F 轮换），24×24 线描小像，选中 = 朱红底；
 * - 高度牌：座位离地多少米（藏青牌 + 米白大字），升塔时一格一格涨，落下时刷地掉；
 * - 塔顶台词：操作员一句话（藏青牌）/ 报数「一、二、三」（朱红圆印大字）；底中字幕位。
 * 「举手到底」成了盖一方朱印（同木马「礼成」样式）。
 *
 * 挂 .mld-ui（触屏防穿透 TOUCH_UI_SELECTOR 已含）；触屏签条落到左下角，让开画面中央和右下拇指区。
 * 拍票根时（.mld-park[data-photo="1"]）全部隐藏。没有 DOM（Node 单测）返回 null。
 */
import type { HtlPose } from './rider.ts'
import { HTL_POSES } from './rider.ts'

export interface HtlHudOptions {
  readonly onPick: (p: HtlPose) => void
}

export interface HtlHudCaption {
  readonly key: string
  readonly text: string
  readonly count: boolean
}

export interface HtlHudState {
  readonly on: boolean
  readonly pose: HtlPose
  /** 座位离地（m）；< 0 = 不显示。 */
  readonly heightM: number
  readonly cap: HtlHudCaption | null
}

export interface HtlHud {
  sync(s: HtlHudState): void
  /** 盖一方印：seal 2–4 字（四字分两行），sub = 下面一行小字。 */
  seal(seal: string, sub: string): void
  dispose(): void
}

const ICON: Record<HtlPose, string> = {
  // 两只拳头握在护杠上
  hold: '<path d="M2.8 12.5h18.4"/><rect x="5.2" y="8.6" width="5.2" height="7.2" rx="2.2"/><rect x="13.6" y="8.6" width="5.2" height="7.2" rx="2.2"/><path d="M5.2 11.2h5.2M13.6 11.2h5.2"/>',
  // 张开的一只手，五指朝上
  raise:
    '<path d="M8.2 12.6V6.4a1.2 1.2 0 0 1 2.4 0v4.8M10.6 11.2V4.9a1.2 1.2 0 0 1 2.4 0v6.3M13 11.2V5.7a1.2 1.2 0 0 1 2.4 0v6M15.4 11.9V8.2a1.2 1.2 0 0 1 2.4 0v5.4c0 4.2-2.5 6.8-5.7 6.8-2.5 0-4-1.3-5.2-3.3l-1.8-3.2a1.2 1.2 0 0 1 2-1.3l1.1 1.7"/>',
  // 两臂平展：一对翼
  spread:
    '<path d="M12 15.2C10.2 11.4 7 9.2 2.6 9c.8 3.6 3.6 6 9.4 6.8M12 15.2c1.8-3.8 5-6 9.4-6.2-.8 3.6-3.6 6-9.4 6.8"/><path d="M5.2 11.6c1.9.5 3.5 1.5 4.8 3M18.8 11.6c-1.9.5-3.5 1.5-4.8 3"/>',
  // 闭上的眼：一道弧 + 睫毛
  cover: '<path d="M3.4 10.6c2.3 3.1 5.3 4.7 8.6 4.7s6.3-1.6 8.6-4.7"/><path d="M6.1 13.6l-1.5 2.1M10 15.1l-.5 2.4M14 15.1l.5 2.4M17.9 13.6l1.5 2.1"/>',
}

const CSS = `
.mld-htlh{position:absolute;left:50%;bottom:calc(132px + env(safe-area-inset-bottom));display:flex;gap:4px;padding:5px;
  border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);transform:translateX(-50%);
  pointer-events:auto;opacity:0;visibility:hidden;transition:opacity 180ms ease-out,visibility 0s linear 180ms}
.mld-htlh[data-on="1"]{opacity:1;visibility:visible;transition:opacity 180ms ease-out}
.mld-htlh__b{display:grid;grid-template-rows:24px auto;place-items:center;gap:3px;width:50px;height:54px;padding:6px 0 5px;border:0;
  border-radius:calc(var(--mld-r) - 3px);background:transparent;color:var(--mld-on-plate-2);font:500 11px/1 var(--mld-font);
  letter-spacing:.06em;cursor:pointer;transition:background-color 140ms ease-out,color 140ms ease-out}
.mld-htlh__b svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.mld-htlh__b:hover{color:var(--mld-cream-hi)}
.mld-htlh__b[aria-pressed="true"]{background:var(--mld-red);color:var(--mld-cream-hi)}
.mld-htlh__b:active{transform:translateY(1px)}
.mld-htlh-m{position:absolute;left:calc(50% + 124px);bottom:calc(132px + env(safe-area-inset-bottom));display:flex;align-items:baseline;gap:3px;
  min-width:64px;height:64px;padding:0 10px;box-sizing:border-box;justify-content:center;align-items:center;
  border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);color:var(--mld-cream-hi);
  pointer-events:none;opacity:0;transition:opacity 180ms ease-out}
.mld-htlh-m[data-on="1"]{opacity:1}
.mld-htlh-m b{font:600 28px/1 var(--mld-num);font-variant-numeric:tabular-nums;letter-spacing:0}
.mld-htlh-m i{font:500 11px/1 var(--mld-font);font-style:normal;color:var(--mld-on-plate-2);letter-spacing:.08em}
.mld-htlh-cap{position:absolute;left:50%;bottom:calc(206px + env(safe-area-inset-bottom));transform:translateX(-50%);display:grid;place-items:center;
  pointer-events:none;visibility:hidden;opacity:0;transition:opacity 160ms ease-out,visibility 0s linear 160ms}
.mld-htlh-cap[data-on="1"]{visibility:visible;opacity:1;transition:opacity 160ms ease-out}
.mld-htlh-cap__t{padding:8px 16px 9px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 15px/1.25 var(--mld-font);letter-spacing:.08em;white-space:nowrap}
.mld-htlh-cap[data-count="1"] .mld-htlh-cap__t{display:grid;place-items:center;width:76px;height:76px;padding:0;border-radius:50%;
  background:var(--mld-red);box-shadow:0 0 0 3px var(--mld-cream),var(--mld-drop);
  font:700 40px/1 "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif;letter-spacing:0}
.mld-htlh-cap[data-tick="1"] .mld-htlh-cap__t{animation:mld-htlh-tick 260ms cubic-bezier(.2,.9,.3,1)}
@keyframes mld-htlh-tick{from{transform:scale(1.25)}to{transform:scale(1)}}
.mld-htlh-seal{position:absolute;right:calc(44px + env(safe-area-inset-right));top:236px;display:flex;flex-direction:column;align-items:center;gap:12px;
  pointer-events:none;visibility:hidden;opacity:0}
.mld-htlh-seal[data-go="1"]{visibility:visible;animation:mld-htlh-life 3200ms linear forwards}
.mld-htlh-seal__s{display:flex;flex-direction:column;align-items:center;justify-content:center;width:84px;height:84px;border-radius:7px;
  background:var(--mld-red);box-shadow:inset 0 0 0 4px var(--mld-red),inset 0 0 0 6px var(--mld-cream-hi),0 3px 0 var(--mld-red-d);
  color:var(--mld-cream-hi);font:700 26px/1.04 "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif;letter-spacing:0;transform:rotate(-6deg)}
.mld-htlh-seal[data-go="1"] .mld-htlh-seal__s{animation:mld-htlh-stamp 300ms var(--mld-ease) both}
.mld-htlh-seal__t{padding:7px 14px 8px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 14px/1.2 var(--mld-font);letter-spacing:.08em;white-space:nowrap}
.mld-htlh-seal[data-go="1"] .mld-htlh-seal__t{animation:mld-htlh-rise 260ms var(--mld-ease) 180ms both}
@keyframes mld-htlh-life{0%{opacity:0}6%{opacity:1}86%{opacity:1}100%{opacity:0}}
@keyframes mld-htlh-stamp{0%{transform:rotate(-6deg) scale(1.7);opacity:0}60%{transform:rotate(-6deg) scale(.93);opacity:1}100%{transform:rotate(-6deg) scale(1)}}
@keyframes mld-htlh-rise{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.mld-ui[data-touch="1"] .mld-htlh{left:calc(12px + env(safe-area-inset-left));bottom:calc(14px + env(safe-area-inset-bottom));transform:none}
.mld-ui[data-touch="1"] .mld-htlh__b{width:46px;height:50px}
.mld-ui[data-touch="1"] .mld-htlh-m{left:calc(222px + env(safe-area-inset-left));bottom:calc(14px + env(safe-area-inset-bottom));height:60px;min-width:58px}
.mld-ui[data-touch="1"] .mld-htlh-cap{bottom:calc(86px + env(safe-area-inset-bottom))}
.mld-ui[data-touch="1"] .mld-htlh-cap__t{font-size:13px;padding:6px 12px 7px}
.mld-ui[data-touch="1"] .mld-htlh-cap[data-count="1"] .mld-htlh-cap__t{width:60px;height:60px;font-size:32px;padding:0}
.mld-ui[data-touch="1"] .mld-htlh-seal{top:calc(104px + env(safe-area-inset-top));right:calc(28px + env(safe-area-inset-right));gap:8px}
.mld-ui[data-touch="1"] .mld-htlh-seal__s{width:62px;height:62px;font-size:19px}
.mld-ui[data-touch="1"] .mld-htlh-seal__t{padding:5px 11px 6px;font-size:12px}
.mld-park[data-photo="1"] .mld-htlh,.mld-park[data-photo="1"] .mld-htlh-m,.mld-park[data-photo="1"] .mld-htlh-cap,.mld-park[data-photo="1"] .mld-htlh-seal{display:none}
@media (prefers-reduced-motion:reduce){.mld-htlh-cap[data-tick="1"] .mld-htlh-cap__t{animation:none}
  .mld-htlh-seal[data-go="1"] .mld-htlh-seal__s,.mld-htlh-seal[data-go="1"] .mld-htlh-seal__t{animation:none}}
`

export function createHtlHud(o: HtlHudOptions): HtlHud | null {
  if (typeof document === 'undefined') return null
  const host = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  const style = document.createElement('style')
  style.dataset.mld = 'htl-hud'
  style.textContent = CSS
  document.head.append(style)

  const bar = document.createElement('div')
  bar.className = 'mld-htlh'
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', '座上姿势')
  const btns = new Map<HtlPose, HTMLButtonElement>()
  for (const p of HTL_POSES) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'mld-htlh__b'
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[p.id]}</svg><span>${p.label}</span>`
    b.setAttribute('aria-pressed', 'false')
    b.addEventListener('pointerdown', e => {
      e.stopPropagation()
      e.preventDefault()
      o.onPick(p.id)
    })
    b.addEventListener('click', e => e.stopPropagation())
    btns.set(p.id, b)
    bar.append(b)
  }
  const meter = document.createElement('div')
  meter.className = 'mld-htlh-m'
  meter.setAttribute('aria-hidden', 'true')
  const num = document.createElement('b')
  const unit = document.createElement('i')
  unit.textContent = '米'
  meter.append(num, unit)

  const cap = document.createElement('div')
  cap.className = 'mld-htlh-cap'
  cap.setAttribute('aria-live', 'polite')
  const capT = document.createElement('div')
  capT.className = 'mld-htlh-cap__t'
  cap.append(capT)

  const seal = document.createElement('div')
  seal.className = 'mld-htlh-seal'
  seal.setAttribute('aria-live', 'polite')
  const sealS = document.createElement('div')
  sealS.className = 'mld-htlh-seal__s'
  const sealT = document.createElement('div')
  sealT.className = 'mld-htlh-seal__t'
  seal.append(sealS, sealT)

  host.append(bar, meter, cap, seal)

  let on = false
  let pose: HtlPose | null = null
  let meters = -1
  let capKey = ''
  return {
    sync(s) {
      if (s.on !== on) {
        on = s.on
        bar.dataset.on = on ? '1' : '0'
      }
      if (s.pose !== pose) {
        pose = s.pose
        for (const [id, b] of btns) b.setAttribute('aria-pressed', id === pose ? 'true' : 'false')
      }
      const m = s.on && s.heightM >= 0 ? Math.round(s.heightM) : -1
      if (m !== meters) {
        meters = m
        meter.dataset.on = m >= 0 ? '1' : '0'
        if (m >= 0) num.textContent = String(m)
      }
      const key = s.on && s.cap ? s.cap.key : ''
      if (key !== capKey) {
        capKey = key
        if (s.on && s.cap) {
          capT.textContent = s.cap.text
          cap.dataset.count = s.cap.count ? '1' : '0'
          cap.dataset.tick = '0'
          void cap.offsetWidth
          cap.dataset.tick = s.cap.count ? '1' : '0'
          cap.dataset.on = '1'
        } else cap.dataset.on = '0'
      }
    },
    seal(text, sub) {
      const t = text.slice(0, 4)
      sealS.innerHTML = ''
      for (const row of t.length > 2 ? [t.slice(0, 2), t.slice(2)] : [t]) {
        const r = document.createElement('span')
        r.textContent = row
        sealS.append(r)
      }
      sealT.textContent = sub
      seal.dataset.go = '0'
      void seal.offsetWidth
      seal.dataset.go = '1'
    },
    dispose() {
      bar.remove()
      meter.remove()
      cap.remove()
      seal.remove()
      style.remove()
    },
  }
}
