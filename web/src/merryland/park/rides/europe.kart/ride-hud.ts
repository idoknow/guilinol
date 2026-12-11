/**
 * D式漂移 · 赛中 HUD（12-10 自查重做）：顶中一块靛青小牌，只在乘坐段出现。
 * - 看灯：五盏起跑灯逐盏亮红，灯灭转绿 1.5 s（同塔上点阵牌，近处看不到塔也能看灯）；
 * - 开跑：「第 n 名 /N · 圈 a/b」（这趟就自己一辆时只报圈）；
 * - 冲线：盖「冲线」朱印 + 一行名次圈速，3.2 s 自收（照 dream.flying ride-hud 的印章做法）。
 *
 * - 挂 .mld-ui（触屏防穿透 TOUCH_UI_SELECTOR 已含）；桌面让开顶中时钟条（top 64px），触屏贴顶。
 * - 只用园区令牌（靛青底板 + 米白字 + 朱红印），不用 emoji、不发光。
 * - 纯 DOM / CSS 过渡，不起动画循环：插件 step 里 sync() 写状态，状态没变不碰 DOM。
 */

export interface KartHudShow {
  /** false = 整块收起（不在乘坐段 / 已冲线 / 时间到）。 */
  readonly show: boolean
  /** 灯灭发车了没。 */
  readonly go: boolean
  /** 发车前亮了几盏红灯（0–5）。 */
  readonly lit: number
  /** 灯灭后五盏转绿那一小段。 */
  readonly green: boolean
  readonly rank: number
  readonly field: number
  readonly lap: number
  readonly laps: number
}

export interface KartRideHud {
  sync(s: KartHudShow): void
  /** 冲线 / 时间到：盖印（≤ 2 字）+ 一行字（≤ 24 字），3.2 s 自收。 */
  finale(stamp: string, line: string): void
  dispose(): void
}

const LAMPS = 5

const CSS = `
.mld-krh{position:absolute;left:50%;top:64px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;
  padding:8px 14px 9px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 15px/1.1 var(--mld-font);white-space:nowrap;pointer-events:none;
  visibility:hidden;opacity:0;transition:opacity 160ms var(--mld-ease),visibility 0s linear 160ms}
.mld-krh[data-on="1"]{visibility:visible;opacity:1;transition:opacity 160ms var(--mld-ease)}
.mld-krh__l{display:none;gap:8px}
.mld-krh[data-m="lamp"] .mld-krh__l{display:flex}
.mld-krh__l i{width:18px;height:18px;border-radius:50%;background:#3a1a18;box-shadow:inset 0 0 0 2px rgba(255,248,232,.22)}
.mld-krh__l i[data-on="1"]{background:var(--mld-red);box-shadow:inset 0 0 0 2px var(--mld-cream-hi)}
.mld-krh[data-g="1"] .mld-krh__l i{background:#2f9a58;box-shadow:inset 0 0 0 2px var(--mld-cream-hi)}
.mld-krh__p{display:none;align-items:baseline;gap:4px}
.mld-krh[data-m="race"] .mld-krh__p{display:flex}
.mld-krh__p b{font:700 22px/1 var(--mld-num);letter-spacing:0}
.mld-krh__p i{font-style:normal;opacity:.72}
.mld-krh__p em{font-style:normal;margin:0 6px;opacity:.45}
.mld-krh__r[hidden],.mld-krh__p em[hidden]{display:none}
.mld-krh-seal{position:absolute;left:50%;top:23%;display:flex;flex-direction:column;align-items:center;gap:12px;transform:translateX(-50%);
  pointer-events:none;visibility:hidden;opacity:0}
.mld-krh-seal[data-go="1"]{visibility:visible;animation:mld-krh-life 3200ms linear forwards}
.mld-krh-seal__s{display:flex;align-items:center;justify-content:center;width:84px;height:84px;border-radius:7px;
  background:var(--mld-red);box-shadow:inset 0 0 0 4px var(--mld-red),inset 0 0 0 6px var(--mld-cream-hi),0 3px 0 var(--mld-red-d);
  color:var(--mld-cream-hi);font:700 30px/1.02 "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif;
  writing-mode:vertical-rl;letter-spacing:.04em;transform:rotate(-6deg)}
.mld-krh-seal[data-go="1"] .mld-krh-seal__s{animation:mld-krh-stamp 300ms var(--mld-ease) both}
.mld-krh-seal__t{padding:7px 14px 8px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 14px/1.2 var(--mld-font);letter-spacing:.06em;white-space:nowrap}
.mld-krh-seal[data-go="1"] .mld-krh-seal__t{animation:mld-krh-rise 260ms var(--mld-ease) 180ms both}
@keyframes mld-krh-life{0%{opacity:0}6%{opacity:1}86%{opacity:1}100%{opacity:0}}
@keyframes mld-krh-stamp{0%{transform:rotate(-6deg) scale(1.7);opacity:0}60%{transform:rotate(-6deg) scale(.93);opacity:1}100%{transform:rotate(-6deg) scale(1)}}
@keyframes mld-krh-rise{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.mld-ui[data-touch="1"] .mld-krh{top:calc(8px + env(safe-area-inset-top));padding:6px 11px 7px;font-size:13px}
.mld-ui[data-touch="1"] .mld-krh__l i{width:15px;height:15px}
.mld-ui[data-touch="1"] .mld-krh__p b{font-size:18px}
.mld-ui[data-touch="1"] .mld-krh-seal{top:calc(52px + env(safe-area-inset-top));gap:8px}
.mld-ui[data-touch="1"] .mld-krh-seal__s{width:62px;height:62px;font-size:22px}
.mld-ui[data-touch="1"] .mld-krh-seal__t{padding:5px 11px 6px;font-size:12px}
.mld-park[data-photo="1"] .mld-krh,.mld-park[data-photo="1"] .mld-krh-seal{display:none}
@media (prefers-reduced-motion:reduce){.mld-krh,.mld-krh[data-on="1"]{transition:none}
  .mld-krh-seal[data-go="1"] .mld-krh-seal__s,.mld-krh-seal[data-go="1"] .mld-krh-seal__t{animation:none}}
`

export function createKartRideHud(): KartRideHud | null {
  if (typeof document === 'undefined') return null
  const host = document.querySelector<HTMLElement>('.mld-ui') ?? document.body
  const style = document.createElement('style')
  style.dataset.mld = 'kart-ride-hud'
  style.textContent = CSS
  document.head.append(style)

  const plate = document.createElement('div')
  plate.className = 'mld-krh'
  plate.setAttribute('aria-live', 'polite')
  const lampRow = document.createElement('div')
  lampRow.className = 'mld-krh__l'
  lampRow.setAttribute('aria-hidden', 'true')
  const lamps: HTMLElement[] = []
  for (let i = 0; i < LAMPS; i++) {
    const l = document.createElement('i')
    lamps.push(l)
    lampRow.append(l)
  }
  const info = document.createElement('div')
  info.className = 'mld-krh__p'
  info.innerHTML = '<span class="mld-krh__r">第 <b>1</b> 名<i>/1</i></span><em>·</em><span>圈 <b>1</b><i>/1</i></span>'
  const rankWrap = info.querySelector('.mld-krh__r') as HTMLElement
  const [rankB, lapB] = Array.from(info.querySelectorAll('b')) as HTMLElement[]
  const [fieldI, lapsI] = Array.from(info.querySelectorAll('i')) as HTMLElement[]
  const dot = info.querySelector('em') as HTMLElement
  plate.append(lampRow, info)

  const seal = document.createElement('div')
  seal.className = 'mld-krh-seal'
  seal.innerHTML = '<div class="mld-krh-seal__s"></div><div class="mld-krh-seal__t"></div>'
  const sealS = seal.firstElementChild as HTMLElement
  const sealT = seal.lastElementChild as HTMLElement
  host.append(plate, seal)

  let key = ''
  return {
    sync(s) {
      const mode = !s.show ? 'off' : !s.go || s.green ? 'lamp' : 'race'
      const solo = s.field < 2
      const k = mode === 'off' ? 'off' : mode === 'lamp' ? `l${s.green ? 'g' : s.lit}` : `r${solo ? 0 : s.rank}/${s.field}/${s.lap}/${s.laps}`
      if (k === key) return
      key = k
      if (mode === 'off') {
        delete plate.dataset.on
        return
      }
      plate.dataset.on = '1'
      plate.dataset.m = mode
      if (mode === 'lamp') {
        if (s.green) plate.dataset.g = '1'
        else delete plate.dataset.g
        for (let i = 0; i < LAMPS; i++) {
          if (!s.green && i < s.lit) lamps[i].dataset.on = '1'
          else delete lamps[i].dataset.on
        }
        plate.setAttribute('aria-label', s.green ? '灯灭，走' : `起跑灯 ${s.lit}/${LAMPS}`)
        return
      }
      delete plate.dataset.g
      rankWrap.hidden = solo
      dot.hidden = solo
      rankB.textContent = String(s.rank)
      fieldI.textContent = `/${s.field}`
      lapB.textContent = String(s.lap)
      lapsI.textContent = `/${s.laps}`
      plate.setAttribute('aria-label', solo ? `圈 ${s.lap}/${s.laps}` : `第 ${s.rank} 名，共 ${s.field} 辆，圈 ${s.lap}/${s.laps}`)
    },
    finale(stamp, line) {
      sealS.textContent = stamp
      sealT.textContent = line
      seal.setAttribute('aria-label', `${stamp} · ${line}`)
      delete seal.dataset.go
      void seal.offsetWidth
      seal.dataset.go = '1'
    },
    dispose() {
      plate.remove()
      seal.remove()
      style.remove()
    },
  }
}
