// 笑满天触屏工具层样式（字符串注入，便于 Node 单测 import 不碰 CSS 加载）。只读 merryland-ui.css 的 --mld-* 令牌。
// 顶栏里宿主按钮（夜场 / 拍票根）的图标走 CSS mask：ui.ts 会整段换按钮文字，伪元素不受影响。
import { ARC_DEG, CAM_STEP, RING, RING_BASE, RING_SIN60, type RingBase } from './ring.ts'

const svgMask = (d: string) =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='${d}'/%3E%3C/svg%3E")`
const ICO_MOON = svgMask('M20.4 14.6A8.4 8.4 0 0 1 9.4 3.6a8.4 8.4 0 1 0 11 11z')
const ICO_CAMERA = svgMask('M4 8.5h3.3L9 6h6l1.7 2.5H20V19H4zM12 10.5a3 3 0 1 0 0 6a3 3 0 1 0 0-6')
const ICO_SPARK = svgMask('M12 3v4.5M12 16.5V21M3 12h4.5M16.5 12H21M5.6 5.6l3.2 3.2M15.2 15.2l3.2 3.2M5.6 18.4l3.2-3.2M15.2 8.8l3.2-3.2')

// 右拇指区几何与 ring.ts 同一份数（touch.test.mjs 用 ringGeom() 扫全尺寸档）。
const G = `${RING.gap}px`
const P = RING_BASE.p
const L = RING_BASE.l
const LT = RING_BASE.lt
const HALF = RING.act / 2
const COS75 = Math.cos((ARC_DEG.map * Math.PI) / 180).toFixed(4)
const SIN75 = Math.sin((ARC_DEG.map * Math.PI) / 180).toFixed(4)
const ARC_DRAG_H = 'var(--mld-tk-act-h, 0px) + var(--mld-tk-arc-h, 0px)'
const ARC_DRAG_V = 'var(--mld-tk-act-v, 0px) + var(--mld-tk-arc-v, 0px)'
const RIDECAM = `.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-ridecam.mld-ridecam,
.mld-ui[data-touch="1"] .mld-park .mld-ridecam.mld-ridecam:not([hidden])`
const CAM_W = `calc(${2 * RING.camKeyW}px * var(--mld-tk-cam-s, 1) + ${RING.camGap + 2 * RING.camPad}px)`
const CAM_H = `calc(${RING.camKeyH}px * var(--mld-tk-cam-s, 1) + ${2 * RING.camPad}px)`
/** 横屏视角板右距（不含安全区、不含板自己的挪位），式同 ring.ts camYield('h')：
 *  max(默认位, 互动键左沿 + gap, 120° 格左沿 + gap − 竖向余量 × CAM_STEP)；竖向叠得开时第三项极负，自然落选。 */
const CAM_R = (b: RingBase) =>
  `max(${b.camR}px, calc(2 * var(--tk-cr) - ${b.actR}px + ${G} + var(--mld-tk-act-h, 0px)), calc(var(--tk-cx) + var(--tk-r) * 0.5 + var(--tk-b) / 2 + ${G} + ${ARC_DRAG_H} - max(0px, var(--tk-cb) + var(--tk-r) * ${RING_SIN60} - var(--tk-b) / 2 - ${b.camB}px - ${CAM_H} - ${G}) * ${CAM_STEP}))`

export const TOUCH_KIT_CSS = `
/* 竖屏可玩：笑满天园区期间不再盖「请横过手机」（园区 HUD 竖横屏各有布局）。 */
body[data-merryland-active="1"] .rotate-gate { display: none !important; }

/* 全局透明度（键位设置）：只作用于左下摇杆与右下键。 */
.mld-ui[data-touch="1"] .mld-stick,
.mld-ui[data-touch="1"] .mld-touch--act,
.mld-ui[data-touch="1"] .mld-ridecam { opacity: var(--mld-tk-alpha, 1); }

/* 右拇指弧形快捷键（arc.ts）：互动键左上 165° / 120° / 75° 三格，圆心 = 互动键中心（跟着互动键的挪位 / 大小走），
   再叠自己的挪位；键 ≥ ${RING.keyMin}px、默认八成透明度。容器只是包围盒（不吃触摸），键自己吃。乘坐流程中藏起；合影中藏地图键。
   几何量挂在 .mld-park 上（弧、情境键、乘坐视角板共用）：
   --tk-r 弧半径 = max(互动键半径 + ${RING.armPad} + 弧键半径, (弧键 + ${G}) / 2sin22.5°)，相隔 45° 两键也留 ${G}；
   --tk-nudge 互动键小、弧键大时 75° 键会探出右沿，弧组整体左挪到离右沿 ≥ ${RING.edge}px；--tk-cx 为挪后的弧心右距。 */
.mld-tk-arc,
.mld-tk-ctx { display: none; }
.mld-ui[data-touch="1"] .mld-park {
  --tk-b: max(${RING.keyMin}px, calc(${RING.keyBase}px * var(--mld-tk-arc-s, 1)));
  --tk-r: max(calc(${HALF}px * var(--mld-tk-act-s, 1) + ${RING.armPad}px + var(--tk-b) / 2), calc((var(--tk-b) + ${G}) / ${RING.armChord}));
  --tk-cr: calc(${LT.actR}px + ${HALF}px * var(--mld-tk-act-s, 1));
  --tk-cb: calc(${LT.actB}px + ${HALF}px * var(--mld-tk-act-s, 1));
  --tk-nudge: max(0px, calc(${RING.edge}px - var(--tk-cr) + var(--tk-r) * ${COS75} + var(--tk-b) / 2));
  --tk-cx: calc(var(--tk-cr) + var(--tk-nudge));
  --tk-camr: ${CAM_R(LT)};
}
.mld-ui[data-touch="1"] .mld-tk-arc {
  position: absolute;
  display: block;
  right: calc(var(--tk-cx) - var(--tk-r) * ${COS75} - var(--tk-b) / 2 + env(safe-area-inset-right));
  bottom: calc(var(--tk-cb) + var(--tk-r) * 0.2588 - var(--tk-b) / 2 + env(safe-area-inset-bottom));
  width: calc(var(--tk-r) * 1.2247 + var(--tk-b));
  height: calc(var(--tk-r) * 0.7071 + var(--tk-b));
  margin: 0 calc(${ARC_DRAG_H}) calc(${ARC_DRAG_V}) 0;
  pointer-events: none;
}
@media (max-height: 480px) {
  .mld-ui[data-touch="1"] .mld-park {
    --tk-cr: calc(${L.actR}px + ${HALF}px * var(--mld-tk-act-s, 1));
    --tk-cb: calc(${L.actB}px + ${HALF}px * var(--mld-tk-act-s, 1));
    --tk-camr: ${CAM_R(L)};
  }
}
.mld-ui[data-touch="1"] .mld-park[data-flow] .mld-tk-arc,
.mld-ui[data-touch="1"] .mld-park[data-photo="1"] .mld-tk-arc__b--map { display: none; }
.mld-tk-arc__b {
  position: absolute;
  right: calc(var(--tk-r) * var(--kx));
  bottom: calc(var(--tk-r) * var(--ky));
  display: grid;
  place-items: center;
  align-content: center;
  gap: 3px;
  width: var(--tk-b);
  height: var(--tk-b);
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-rule), var(--mld-drop);
  font: 600 var(--mld-fs-xs) / 1 var(--mld-font);
  letter-spacing: var(--mld-track);
  white-space: nowrap;
  opacity: calc(0.8 * var(--mld-tk-alpha, 1));
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: transform var(--mld-press-t) var(--mld-ease-press), opacity var(--mld-fast) var(--mld-ease), background-color var(--mld-fast) var(--mld-ease);
}
.mld-tk-arc__b[hidden] { display: none; }
.mld-tk-arc__b .mld-ic { width: 20px; height: 20px; }
.mld-tk-arc__b--view { --kx: 1.2247; --ky: 0; }
.mld-tk-arc__b--space { --kx: 0.7588; --ky: 0.6072; }
.mld-tk-arc__b--map { --kx: 0; --ky: 0.7071; }
.mld-tk-arc__b:active { opacity: var(--mld-tk-alpha, 1); transform: translateY(2px); }
.mld-tk-arc__b[data-held="1"] { opacity: var(--mld-tk-alpha, 1); background: var(--mld-mustard); color: var(--mld-navy); transform: translateY(2px); }
.mld-tk-arc__b:focus-visible { outline: var(--mld-focus-w) solid var(--mld-focus); outline-offset: 2px; }

/* 情境键（arc.ts + ctx.ts）：零尺寸锚点钉在弧心，跟互动键 / 弧形组的挪位一起走（不单独进「键位」，也不进宿主让位测量）。
   步行 1 枚：横屏 = 「视角」左下 195°、${RING.walkK} 倍半径，贴底时上抬并等量外推（--tk-lift，离底 ≥ ${RING.edge}px）；
   竖屏 = 120° 外圈（半径 = 弧半径 + 弧键 + ${G}，正好让开空格键；竖屏窄，195° 会撞放大的摇杆）。
   乘坐中弧形三键藏起，竖屏借 120° / 75°；横屏首格在视角板左侧（与互动键圆心同高）、次格 120°。满不透明（可用才出现，比常驻三键醒目一档）；合影、键位编辑中不出。 */
.mld-ui[data-touch="1"] .mld-tk-ctx {
  position: absolute;
  display: block;
  right: calc(var(--tk-cx) + env(safe-area-inset-right));
  bottom: calc(var(--tk-cb) + env(safe-area-inset-bottom));
  width: 0;
  height: 0;
  margin: 0 calc(${ARC_DRAG_H}) calc(${ARC_DRAG_V}) 0;
  pointer-events: none;
}
.mld-ui[data-touch="1"] .mld-park[data-photo="1"] .mld-tk-ctx,
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-tk-ctx { display: none; }
.mld-tk-ctx .mld-tk-arc__b {
  --kx: 1.4489;
  --ky: -0.3882;
  --tk-kr: var(--tk-r);
  --tk-lift: max(0px, calc(${RING.edge}px - var(--tk-cb) + var(--tk-r) * 0.3882 + var(--tk-b) / 2));
  right: calc(var(--tk-kr) * var(--kx) - var(--tk-b) / 2 + var(--tk-lift));
  bottom: calc(var(--tk-kr) * var(--ky) - var(--tk-b) / 2 + var(--tk-lift));
  opacity: var(--mld-tk-alpha, 1);
}
.mld-park[data-flow] .mld-tk-ctx .mld-tk-arc__b { --kx: 0.5; --ky: 0.866; --tk-lift: 0px; }
.mld-park[data-flow] .mld-tk-ctx .mld-tk-arc__b + .mld-tk-arc__b { --kx: -0.2588; --ky: 0.9659; }
@media (orientation: portrait) {
  .mld-park:not([data-flow]) .mld-tk-ctx .mld-tk-arc__b { --kx: 0.5; --ky: 0.866; --tk-kr: calc(var(--tk-r) + var(--tk-b) + ${G}); --tk-lift: 0px; }
}
/* 横屏：互动键上方是各设施自己的右侧按钮列（疯狂秋千「券」等），视角板又贴着互动键左侧，首格放到视角板左边 ${G}
   （与互动键圆心同高，跟视角板的挪位 / 大小走）；次格 120°。 */
@media (orientation: landscape) {
  .mld-park[data-flow] .mld-tk-ctx .mld-tk-arc__b { --kx: 1; --ky: 0; --tk-kr: calc(var(--tk-camr) + var(--mld-tk-cam-h, 0px) + ${CAM_W} + ${G} + var(--tk-b) / 2 - var(--tk-cx) - (${ARC_DRAG_H})); }
  .mld-park[data-flow] .mld-tk-ctx .mld-tk-arc__b + .mld-tk-arc__b { --kx: 0.5; --ky: 0.866; --tk-kr: var(--tk-r); }
}

/* 乘坐视角板让位（ring.ts camYield）：横屏板贴互动键左侧 ${G}（右下拇指区，不压舞台中央；12-10 前在弧形左外），
   板顶与 120° 格竖向叠不开时再往左让到该格左沿外 ${G}；竖屏板底沿抬到弧最高格（75°）上沿外 ${G}。
   默认档 = merryland-ui.css 原位。跟着互动键 / 弧组的挪位走。 */
${RIDECAM} {
  right: calc(var(--tk-camr) + env(safe-area-inset-right));
  bottom: calc(${LT.camB}px + env(safe-area-inset-bottom));
}
@media (orientation: portrait) {
  ${RIDECAM} {
    right: calc(${P.camR}px + env(safe-area-inset-right));
    bottom: calc(max(${P.camB}px, var(--tk-cb) + var(--tk-r) * ${SIN75} + var(--tk-b) / 2 + ${G} + ${ARC_DRAG_V}) + env(safe-area-inset-bottom));
  }
}
@media (max-height: 480px) {
  ${RIDECAM} {
    right: calc(var(--tk-camr) + env(safe-area-inset-right));
    bottom: calc(${L.camB}px + env(safe-area-inset-bottom));
  }
}

/* 设施自带键若已在情境键登记处（ctx.ts）有替身，标 data-tk-twin：触屏下只留弧上情境键，同屏不出两个入口；桌面不变。 */
.mld-ui[data-touch="1"] [data-tk-twin] { display: none !important; }

/* ── 触屏顶栏（hud.ts）：片区名 + 时间 / 夜场 / 拍票根拼成一条 32px 细栏（左），「攻略」+ 40px 小地图（右）；
   右列：返程签、「键位」与其左侧全屏键。英文副名、票根打孔、铆钉、营业状态字等装饰在触屏收掉；夜里时刻亮灯泡金。 */
.mld-ui[data-touch="1"] .mld-park {
  --mld-map: 40px;
  --tk-top: calc(8px + env(safe-area-inset-top));
  --tk-bar: 32px;
}
.mld-ui[data-touch="1"] .mld-park .mld-zone {
  left: calc(12px + env(safe-area-inset-left));
  top: calc(var(--tk-top) + 4px);
  box-sizing: border-box;
  height: var(--tk-bar);
  max-width: var(--tk-zmax, 46vw);
  align-items: center;
  gap: 6px;
  padding: 0 9px 0 12px;
  border-radius: var(--mld-r-sm) 0 0 var(--mld-r-sm);
  background: var(--mld-navy);
  box-shadow: 0 2px 0 var(--mld-navy-d);
  filter: none;
  animation: none;
}
.mld-ui[data-touch="1"] .mld-park .mld-zone__text { display: block; padding: 0; background: none; box-shadow: none; }
.mld-ui[data-touch="1"] .mld-park .mld-zone__name { font-size: 14px; line-height: var(--tk-bar); letter-spacing: 0.06em; }
.mld-ui[data-touch="1"] .mld-park .mld-zone__en,
.mld-ui[data-touch="1"] .mld-park .mld-zone__clock,
.mld-ui[data-touch="1"] .mld-park .mld-zone__ticket::before,
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__status,
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__sep { display: none; }
.mld-ui[data-touch="1"] .mld-park .mld-zone__ticket { padding: 0; background: none; box-shadow: none; -webkit-mask: none; mask: none; }
.mld-ui[data-touch="1"] .mld-park .mld-zone__stamps { font-size: 11px; color: var(--mld-mustard); }
.mld-ui[data-touch="1"] .mld-park[data-tk-tight="1"] .mld-zone__stamps { display: none; }
.mld-ui[data-touch="1"] .mld-park:not([data-photo="1"]) .mld-moodbar {
  top: calc(var(--tk-top) + 4px);
  left: calc(12px + env(safe-area-inset-left) + var(--tk-zw, 0px));
  transform: none;
  border-radius: 0 var(--mld-r-sm) var(--mld-r-sm) 0;
  box-shadow: inset 1px 0 0 var(--mld-line), 0 2px 0 var(--mld-navy-d);
}
.mld-ui[data-touch="1"] .mld-park .mld-moodbar { box-sizing: border-box; height: var(--tk-bar); padding: 0 3px; gap: 0; }
/* 触控区 ≥ 44×44 而外观不变（D 12-09）：细栏里的键用透明边框把可点区上下（夜场 / 拍票根另向外侧）撑出去，负外边距抵消占位，
   背景裁到内边距盒、圆角补上边框厚度，看上去仍是原来的 26 / 32px 小签；独立键用 ::after 透明热区。 */
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__clock {
  box-sizing: border-box;
  height: 44px;
  align-items: center;
  gap: 3px;
  margin: -6px 0;
  padding: 0 7px;
  border: solid transparent;
  border-width: 6px 0;
  border-radius: 6px / 12px;
  background-clip: padding-box;
}
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__time { font-size: 0; letter-spacing: 0; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__time::after { content: attr(data-tk-short); font: 700 13px / 1 var(--mld-font); font-variant-numeric: tabular-nums; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__clock[data-night="1"] .mld-moodbar__time::after { color: var(--mld-bulb); }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 34px;
  box-sizing: border-box;
  height: 44px;
  margin: -9px 0;
  padding: 0 7px;
  border: solid transparent;
  border-width: 9px 0;
  border-radius: 6px / 15px;
  background-clip: padding-box;
  font-size: 0;
  letter-spacing: 0;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__night { margin-left: -4px; border-left-width: 4px; border-radius: 10px 6px 6px 10px / 15px; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__snap { margin-right: -4px; border-right-width: 4px; border-radius: 6px 10px 10px 6px / 15px; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__btn::before {
  content: "";
  flex: none;
  width: 18px;
  height: 18px;
  background: currentColor;
  -webkit-mask: var(--tk-ic) center / contain no-repeat;
  mask: var(--tk-ic) center / contain no-repeat;
}
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__btn::after { content: attr(data-tk-short); font: 600 12px / 1 var(--mld-font); font-variant-numeric: tabular-nums; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__night { --tk-ic: ${ICO_MOON}; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__night[data-kind="live"] { --tk-ic: ${ICO_SPARK}; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__night[data-kind="info"]::before { display: none; }
.mld-ui[data-touch="1"] .mld-park .mld-moodbar__snap { --tk-ic: ${ICO_CAMERA}; }

/* 小地图：40px 圆盘（细蓝框、无灯泡圈与 N 牌）；点一下放大到 132px（hud.ts 4 秒后缩回），放大时再点开全园图。 */
.mld-ui[data-touch="1"] .mld-park .mld-map {
  top: var(--tk-top);
  right: calc(12px + env(safe-area-inset-right));
  border-width: 3px;
  animation: none;
  transition: width 0.18s var(--mld-ease), height 0.18s var(--mld-ease), transform var(--mld-fast) var(--mld-ease);
}
.mld-ui[data-touch="1"] .mld-park .mld-map:not(:focus-visible) { outline: none; }
.mld-ui[data-touch="1"] .mld-park .mld-map .mld-map__north { display: none; }
/* 圆盘 40px 的可点区补成 44px 方块：圆裁改到画布自己身上，小地图本体不再裁子元素，::after 外扩 5px（内边距盒 34 + 10）。 */
.mld-ui[data-touch="1"] .mld-park .mld-map { overflow: visible; }
.mld-ui[data-touch="1"] .mld-park .mld-map__canvas { border-radius: 50%; }
.mld-ui[data-touch="1"] .mld-park .mld-map::after { content: ""; position: absolute; inset: -5px; }
.mld-ui[data-touch="1"] .mld-park .mld-map[data-tk-big="1"] { --mld-map: 132px; z-index: 8; border-width: 5px; }
.mld-ui[data-touch="1"] .mld-park .mld-map[data-tk-big="1"] .mld-map__north { display: block; }

/* 「攻略」：顶栏小地图左边（guide 导出 openMerrylandGuide 前 hidden）。 */
.mld-tk-guide,
.mld-tk-fs { display: none; }
.mld-ui[data-touch="1"] .mld-tk-guide {
  position: absolute;
  top: calc(var(--tk-top) + 4px);
  right: calc(12px + var(--mld-map) + 8px + env(safe-area-inset-right));
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: var(--tk-bar);
  padding: 0 10px 0 8px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: 0 2px 0 var(--mld-navy-d);
  font: 600 13px / 1 var(--mld-font);
  letter-spacing: var(--mld-track-body);
  white-space: nowrap;
  pointer-events: auto;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}
.mld-tk-guide .mld-ic { width: 17px; height: 17px; }
.mld-ui[data-touch="1"] .mld-tk-guide::after,
.mld-ui[data-touch="1"] .mld-park .mld-btn.mld-return::after { content: ""; position: absolute; inset: -6px 0; }

/* 右列：返程签压成 32px，「键位」在其下，全屏键贴「键位」左边。 */
.mld-ui[data-touch="1"] .mld-park .mld-btn.mld-return {
  top: calc(var(--tk-top) + var(--mld-map) + 8px);
  right: calc(12px + env(safe-area-inset-right));
  height: 32px;
  padding: 0 10px 0 8px;
  font-size: 13px;
  animation: none;
}
.mld-ui[data-touch="1"] .mld-park .mld-return__glyph { width: 16px; height: 16px; }
.mld-tk-btn { display: none; }
.mld-ui[data-touch="1"] .mld-tk-btn,
.mld-ui[data-touch="1"] .mld-tk-fs {
  position: absolute;
  right: calc(12px + env(safe-area-inset-right));
  top: calc(var(--tk-top) + var(--mld-map) + 8px);
  display: grid;
  place-items: center;
  width: 52px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-rule), var(--mld-drop);
  font: 700 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  pointer-events: auto;
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: transform var(--mld-press-t) var(--mld-ease-press);
}
.mld-ui[data-touch="1"] .mld-tk-fs { right: calc(12px + 52px + 8px + env(safe-area-inset-right)); width: 40px; }
.mld-ui[data-touch="1"] .mld-tk-fs .mld-ic { width: 20px; height: 20px; }
.mld-ui[data-touch="1"] .mld-tk-btn::after { content: ""; position: absolute; inset: -2px 0; }
.mld-ui[data-touch="1"] .mld-tk-fs::after { content: ""; position: absolute; inset: -2px; }
.mld-ui[data-touch="1"] .mld-return:not([hidden]) ~ .mld-tk-btn,
.mld-ui[data-touch="1"] .mld-return:not([hidden]) ~ .mld-tk-fs { top: calc(var(--tk-top) + var(--mld-map) + 8px + 32px + 8px); }
.mld-ui[data-touch="1"] .mld-tk-btn:active,
.mld-ui[data-touch="1"] .mld-tk-fs:active,
.mld-ui[data-touch="1"] .mld-tk-guide:active { transform: translateY(2px); }
.mld-ui[data-touch="1"] .mld-tk-guide[hidden],
.mld-ui[data-touch="1"] .mld-tk-fs[hidden],
.mld-ui[data-touch="1"] .mld-park[data-flow] .mld-tk-btn,
.mld-ui[data-touch="1"] .mld-park[data-flow] .mld-tk-fs,
.mld-ui[data-touch="1"] .mld-park[data-photo="1"] .mld-tk-btn,
.mld-ui[data-touch="1"] .mld-park[data-photo="1"] .mld-tk-fs,
.mld-ui[data-touch="1"] .mld-park[data-photo="1"] .mld-tk-guide,
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-tk-btn,
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-tk-fs { display: none; }

/* 换区大字（hud.ts）：画面上方亮约 3 秒后收起，细栏里一直留小字。 */
.mld-tk-zone {
  position: absolute;
  left: 0;
  right: 0;
  top: 26%;
  z-index: 5;
  width: fit-content;
  max-width: calc(100% - 48px);
  margin-inline: auto;
  padding: 10px 22px 11px;
  border-radius: var(--mld-r);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-rule), var(--mld-drop);
  font: 700 24px / 1.15 var(--mld-disp);
  letter-spacing: var(--mld-track);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  transform-origin: 50% 0;
  animation: mld-tk-zone 3s var(--mld-ease) both;
}
.mld-tk-zone small { font-size: 15px; font-weight: 600; color: var(--mld-on-plate-2); }
.mld-park[data-photo="1"] .mld-tk-zone,
.mld-park[data-tk-editing="1"] .mld-tk-zone { display: none; }
@keyframes mld-tk-zone {
  0% { opacity: 0; transform: translateY(8px); }
  10% { opacity: 1; transform: none; }
  82% { opacity: 1; transform: none; }
  100% { opacity: 0; transform: translateY(-16px) scale(0.6); }
}

/* 编辑中：被藏起的控件也摆出来给人拖；虚线框标出可拖控件，选中实线。 */
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-stick { display: grid !important; }
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-touch--act[hidden] { display: grid !important; }
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-ridecam[hidden] { display: flex !important; }
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-tk-arc { display: block !important; }
.mld-ui[data-touch="1"] .mld-park[data-tk-editing="1"] .mld-tk-arc__b { display: grid !important; }
.mld-park[data-tk-editing="1"] [data-tk-id] {
  outline: 2px dashed var(--mld-bulb);
  outline-offset: 5px;
  opacity: max(var(--mld-tk-alpha, 1), 0.35);
  transition: none;
  animation: none;
}
.mld-park[data-tk-editing="1"] [data-tk-sel="1"] { outline-style: solid; outline-color: var(--mld-mustard); }

.mld-tk-ed {
  position: absolute;
  inset: 0;
  z-index: 40;
  background: rgba(16, 25, 52, 0.34);
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.mld-tk-ed__bar {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(12px + env(safe-area-inset-top));
  box-sizing: border-box;
  width: min(340px, calc(100% - 24px));
  margin-inline: auto;
  padding: 12px 14px 12px;
  border-radius: var(--mld-r);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-rule), var(--mld-shadow-lift);
  font: 400 var(--mld-fs-sm) / 1.3 var(--mld-font);
}
.mld-tk-ed__title {
  margin: 2px 4px 10px;
  font: 700 var(--mld-fs-md) / 1.2 var(--mld-disp);
  letter-spacing: var(--mld-track);
}
.mld-tk-ed__row {
  display: grid;
  grid-template-columns: 5.2em 1fr 3em;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 4px;
}
.mld-tk-ed__row output { font: 600 var(--mld-fs-xs) / 1 var(--mld-num); text-align: right; color: var(--mld-on-plate-2); }
.mld-tk-ed__row input[type="range"] { width: 100%; height: 40px; margin: 0; accent-color: var(--mld-mustard); }
.mld-tk-ed__acts { display: flex; gap: 8px; margin-top: 8px; }
.mld-tk-ed__acts button {
  flex: 1;
  height: 44px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: var(--mld-fill-2);
  color: var(--mld-cream);
  font: 700 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}
.mld-tk-ed__acts button:active { transform: translateY(1px); }
.mld-tk-ed__acts .mld-tk-ed__save { background: var(--mld-red); box-shadow: inset 0 0 0 2px var(--mld-red), inset 0 0 0 3.5px var(--mld-cream); }

/* 横屏矮屏：编辑条横排压成两行，别压到下沿控件。 */
@media (max-height: 480px) {
  .mld-tk-ed__bar { width: min(520px, calc(100% - 300px)); min-width: 300px; padding: 8px 10px; }
  .mld-tk-ed__title { margin: 0 4px 4px; font-size: var(--mld-fs-sm); }
  .mld-tk-ed__row { min-height: 34px; }
  .mld-tk-ed__row input[type="range"] { height: 34px; }
  .mld-tk-ed__acts { margin-top: 4px; }
  .mld-tk-ed__acts button { height: 40px; }
}

/* 首次进园触屏提示：几秒后自己淡出，不挡手。 */
.mld-tk-hint {
  position: absolute;
  z-index: 7;
  max-width: 220px;
  padding: 8px 12px;
  border-radius: var(--mld-r-sm);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-rule), var(--mld-drop);
  font: 600 var(--mld-fs-sm) / 1.35 var(--mld-font);
  letter-spacing: var(--mld-track-body);
  pointer-events: none;
  animation: mld-tk-hint 5.6s var(--mld-ease) 0.6s both;
}
.mld-tk-hint--stick {
  left: calc(var(--mld-touch-stick-x, 22px));
  bottom: calc(var(--mld-touch-stick-y, 30px) + var(--mld-touch-stick-w, 124px) + 12px);
}
/* 右半屏正中、略高于中线：上避顶栏列（键位 / 全屏止于 ~136px），下避右拇指弧（地图 / 视角 / 情境键 / 互动键），横竖屏都不压键。 */
.mld-tk-hint--look {
  left: 50%;
  right: env(safe-area-inset-right);
  width: max-content;
  margin-inline: auto;
  top: 42%;
}
.mld-tk-note {
  position: absolute;
  left: 0;
  right: 0;
  top: 40%;
  z-index: 41;
  width: fit-content;
  max-width: calc(100% - 48px);
  margin-inline: auto;
  padding: 11px 16px;
  border-radius: var(--mld-r-sm);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-rule), var(--mld-drop);
  font: 600 var(--mld-fs-sm) / 1.4 var(--mld-font);
  letter-spacing: var(--mld-track-body);
  text-align: center;
  pointer-events: none;
  animation: mld-tk-hint 3.6s var(--mld-ease) both;
}
.mld-tk-ok {
  position: absolute;
  left: 0;
  right: 0;
  top: 40%;
  z-index: 41;
  width: fit-content;
  margin-inline: auto;
  padding: 10px 16px;
  border-radius: var(--mld-r-sm);
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: var(--mld-rule), var(--mld-drop);
  font: 700 var(--mld-fs-sm) / 1 var(--mld-disp);
  letter-spacing: var(--mld-track);
  pointer-events: none;
  animation: mld-tk-hint 1.6s var(--mld-ease) both;
}
@keyframes mld-tk-hint {
  0% { opacity: 0; transform: translateY(6px); }
  8% { opacity: 1; transform: none; }
  88% { opacity: 1; transform: none; }
  100% { opacity: 0; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-tk-hint, .mld-tk-ok, .mld-tk-note, .mld-tk-zone { animation-name: mld-tk-fade; }
  .mld-ui[data-touch="1"] .mld-park .mld-map { transition: none; }
  @keyframes mld-tk-fade { 0%, 100% { opacity: 0; } 8%, 88% { opacity: 1; } }
}
`
