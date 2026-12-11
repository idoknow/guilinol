/**
 * 旋转木马 · 马背 HUD（12-10）：底中「姿势签条」五枚（扶杆 / 挥手 / 欢呼 / 展翅 / 比心，点签或 F 轮换）+ 签条右侧快门倒数圆牌（不压画面中央的骑手）+ 快门白闪
 * + 停稳「礼成」朱印（上三分之一处盖印 3.2 s，避开宿主 toast 行，下压一条奖券匾；不挡画面中央）。
 *
 * - 挂 .mld-ui（触屏防穿透 TOUCH_UI_SELECTOR 已含）；桌面叠在乘坐「F」提示带与底栏按键提示之上，触屏底栏隐藏、乘坐中摇杆不出 → 落到左下角，让开画面中央的骑手和右下「环绕 / 回正 / 拍照」拇指区。
 * - 只用园区令牌（靛青底板 + 米白字 + 朱红选中），小像自绘 24×24 线描，不用 emoji。
 * - 纯 DOM / CSS 过渡，不起动画循环：插件 step 里 sync() 写状态。
 */
import { RIDER_POSES, type RiderPose } from "./rider.ts";

export interface CarouselRideHudOptions {
  onPick(p: RiderPose): void;
}

export interface CarouselRideHud {
  /** show = 马背签条可见；count = 快门倒数剩余整秒（0 = 不显示）。 */
  sync(show: boolean, pose: RiderPose, count: number): void;
  /** 快门白闪（一次）。 */
  flash(): void;
  /** 停稳盖「礼成」印 + 一行奖券字（≤ 24 字），3.2 s 自收。 */
  finale(line: string): void;
  dispose(): void;
}

const ICON: Readonly<Record<RiderPose, string>> = {
  // 金杆：竖杆 + 顶珠 + 螺旋金纹
  hold: '<path d="M12 4.5v17"/><circle cx="12" cy="3.2" r="1.3"/><path d="M9.6 8.2l4.8 1.6M9.6 12.2l4.8 1.6M9.6 16.2l4.8 1.6"/>',
  // 摊开的手掌 + 两道摆动弧
  wave: '<path d="M9 13.5V7.6a1.2 1.2 0 0 1 2.4 0v3.6M11.4 10.6V5.4a1.2 1.2 0 0 1 2.4 0v5.4M13.8 10.8V6.6a1.2 1.2 0 0 1 2.4 0v5.2M16.2 12v-1.6a1.2 1.2 0 0 1 2.4 0v3.8a6.2 6.2 0 0 1-6.2 6.2h-.6a5 5 0 0 1-4-2l-2.4-3.2a1.3 1.3 0 0 1 2-1.6L9 13.5"/><path d="M4.4 7.2A5 5 0 0 1 6.6 3.8M20.2 4.2a5 5 0 0 1 1.4 3"/>',
  // 礼花：八道放射 + 心点
  cheer:
    '<circle cx="12" cy="12" r="1.6"/><path d="M12 2.8v4M12 17.2v4M2.8 12h4M17.2 12h4M5.5 5.5l2.8 2.8M15.7 15.7l2.8 2.8M5.5 18.5l2.8-2.8M15.7 8.3l2.8-2.8"/>',
  // 一对翅：外廓 + 内羽线
  wings:
    '<path d="M12 15.5C10.4 11 7.2 8 2.6 7.6c.6 4.6 3.8 8 9.4 9.2M12 15.5c1.6-4.5 4.8-7.5 9.4-7.9-.6 4.6-3.8 8-9.4 9.2"/><path d="M5 10.8c2.2.6 4 2 5.4 4.2M19 10.8c-2.2.6-4 2-5.4 4.2"/>',
  // 心
  heart:
    '<path d="M12 20.2s-7.6-4.6-7.6-10.4A4.2 4.2 0 0 1 12 7.2a4.2 4.2 0 0 1 7.6 2.6c0 5.8-7.6 10.4-7.6 10.4z"/>',
};

const CSS = `
.mld-crh{position:absolute;left:50%;bottom:calc(132px + env(safe-area-inset-bottom));display:flex;gap:4px;padding:5px;
  border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);transform:translateX(-50%);
  pointer-events:auto;opacity:0;visibility:hidden;transition:opacity 180ms ease-out,visibility 0s linear 180ms}
.mld-crh[data-on="1"]{opacity:1;visibility:visible;transition:opacity 180ms ease-out}
.mld-crh__b{display:grid;grid-template-rows:24px auto;place-items:center;gap:3px;width:50px;height:54px;padding:6px 0 5px;border:0;
  border-radius:calc(var(--mld-r) - 3px);background:transparent;color:var(--mld-on-plate-2);font:500 11px/1 var(--mld-font);
  letter-spacing:.06em;cursor:pointer;transition:background-color 140ms ease-out,color 140ms ease-out}
.mld-crh__b svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.mld-crh__b:hover{color:var(--mld-cream-hi)}
.mld-crh__b[aria-pressed="true"]{background:var(--mld-red);color:var(--mld-cream-hi)}
.mld-crh__b:active{transform:translateY(1px)}
.mld-crh-n{position:absolute;left:calc(50% + 150px);bottom:calc(136px + env(safe-area-inset-bottom));display:grid;place-items:center;width:56px;height:56px;
  border-radius:50%;background:var(--mld-red);box-shadow:0 0 0 3px var(--mld-cream),var(--mld-drop);color:var(--mld-cream-hi);
  font:600 28px/1 var(--mld-num);pointer-events:none;opacity:0;transition:opacity 120ms ease-out}
.mld-crh-n[data-on="1"]{opacity:1}
.mld-crh-n[data-tick="1"]{animation:mld-crh-tick 260ms cubic-bezier(.2,.9,.3,1)}
@keyframes mld-crh-tick{from{transform:scale(1.22)}to{transform:scale(1)}}
.mld-crh-flash{position:fixed;inset:0;background:#fffdf6;opacity:0;pointer-events:none;z-index:40}
.mld-crh-flash[data-go="1"]{animation:mld-crh-flash 340ms ease-out}
@keyframes mld-crh-flash{from{opacity:.82}to{opacity:0}}
.mld-crh-seal{position:absolute;left:50%;top:23%;display:flex;flex-direction:column;align-items:center;gap:12px;transform:translateX(-50%);
  pointer-events:none;visibility:hidden;opacity:0}
.mld-crh-seal[data-go="1"]{visibility:visible;animation:mld-crh-life 3200ms linear forwards}
.mld-crh-seal__s{display:flex;flex-direction:column;align-items:center;justify-content:center;width:84px;height:84px;border-radius:7px;
  background:var(--mld-red);box-shadow:inset 0 0 0 4px var(--mld-red),inset 0 0 0 6px var(--mld-cream-hi),0 3px 0 var(--mld-red-d);
  color:var(--mld-cream-hi);font:700 30px/1.02 "Songti SC","STSong","Noto Serif SC","Source Han Serif SC",serif;letter-spacing:0;transform:rotate(-6deg)}
.mld-crh-seal[data-go="1"] .mld-crh-seal__s{animation:mld-crh-stamp 300ms var(--mld-ease) both}
.mld-crh-seal__t{padding:7px 14px 8px;border-radius:var(--mld-r);background:var(--mld-navy);box-shadow:var(--mld-rule),var(--mld-drop);
  color:var(--mld-cream-hi);font:600 14px/1.2 var(--mld-font);letter-spacing:.08em;white-space:nowrap}
.mld-crh-seal[data-go="1"] .mld-crh-seal__t{animation:mld-crh-rise 260ms var(--mld-ease) 180ms both}
@keyframes mld-crh-life{0%{opacity:0}6%{opacity:1}86%{opacity:1}100%{opacity:0}}
@keyframes mld-crh-stamp{0%{transform:rotate(-6deg) scale(1.7);opacity:0}60%{transform:rotate(-6deg) scale(.93);opacity:1}100%{transform:rotate(-6deg) scale(1)}}
@keyframes mld-crh-rise{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.mld-ui[data-touch="1"] .mld-crh-seal{top:calc(10px + env(safe-area-inset-top));gap:8px}
.mld-ui[data-touch="1"] .mld-crh-seal__s{width:62px;height:62px;font-size:22px}
.mld-ui[data-touch="1"] .mld-crh-seal__t{padding:5px 11px 6px;font-size:12px}
.mld-ui[data-touch="1"] .mld-crh{left:calc(12px + env(safe-area-inset-left));bottom:calc(14px + env(safe-area-inset-bottom));transform:none}
.mld-ui[data-touch="1"] .mld-crh-n{left:calc(280px + env(safe-area-inset-left));bottom:calc(16px + env(safe-area-inset-bottom))}
.mld-ui[data-touch="1"] .mld-crh__b{width:46px;height:50px}
.mld-park[data-photo="1"] .mld-crh,.mld-park[data-photo="1"] .mld-crh-n,.mld-park[data-photo="1"] .mld-crh-seal{display:none}
@media (prefers-reduced-motion:reduce){.mld-crh-n[data-tick="1"]{animation:none}.mld-crh-flash[data-go="1"]{animation-duration:1ms}
  .mld-crh-seal[data-go="1"] .mld-crh-seal__s,.mld-crh-seal[data-go="1"] .mld-crh-seal__t{animation:none}}
`;

export function createCarouselRideHud(
  o: CarouselRideHudOptions,
): CarouselRideHud | null {
  if (typeof document === "undefined") return null;
  const host = document.querySelector<HTMLElement>(".mld-ui") ?? document.body;
  const style = document.createElement("style");
  style.dataset.mld = "carousel-ride-hud";
  style.textContent = CSS;
  document.head.append(style);

  const bar = document.createElement("div");
  bar.className = "mld-crh";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "马背姿势");
  const btns = new Map<RiderPose, HTMLButtonElement>();
  for (const p of RIDER_POSES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mld-crh__b";
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[p.id]}</svg><span>${p.label}</span>`;
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      e.preventDefault();
      o.onPick(p.id);
    });
    btns.set(p.id, b);
    bar.append(b);
  }
  const num = document.createElement("div");
  num.className = "mld-crh-n";
  num.setAttribute("aria-live", "polite");
  const flashEl = document.createElement("div");
  flashEl.className = "mld-crh-flash";
  const seal = document.createElement("div");
  seal.className = "mld-crh-seal";
  seal.setAttribute("role", "status");
  seal.innerHTML =
    '<div class="mld-crh-seal__s" aria-hidden="true"><span>礼</span><span>成</span></div><div class="mld-crh-seal__t"></div>';
  const sealText = seal.lastElementChild as HTMLElement;
  host.append(bar, num, seal);
  document.body.append(flashEl);

  let shown = false;
  let cur: RiderPose | null = null;
  let lastN = 0;
  return {
    sync(show, pose, count) {
      if (show !== shown) {
        shown = show;
        bar.dataset.on = show ? "1" : "0";
      }
      if (pose !== cur) {
        if (cur) btns.get(cur)?.setAttribute("aria-pressed", "false");
        btns.get(pose)?.setAttribute("aria-pressed", "true");
        cur = pose;
      }
      const n = show ? count : 0;
      if (n !== lastN) {
        num.dataset.on = n > 0 ? "1" : "0";
        if (n > 0) {
          num.textContent = String(n);
          // 每跳一下重播缩放（去掉再加回属性 = 重新触发动画）
          delete num.dataset.tick;
          void num.offsetWidth;
          num.dataset.tick = "1";
        }
        lastN = n;
      }
    },
    flash() {
      delete flashEl.dataset.go;
      void flashEl.offsetWidth;
      flashEl.dataset.go = "1";
    },
    finale(line) {
      sealText.textContent = line;
      seal.setAttribute("aria-label", `礼成 · ${line}`);
      delete seal.dataset.go;
      void seal.offsetWidth;
      seal.dataset.go = "1";
    },
    dispose() {
      bar.remove();
      num.remove();
      seal.remove();
      flashEl.remove();
      style.remove();
    },
  };
}
