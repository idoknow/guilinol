/**
 * 攻略面板 + 券气泡样式（一次性注入 <style id="mld-guide-style">，解绑即删）。
 * 沿用笑满天票根语言：瓷白纸 + 藏青双线 + 四角黄铜铆钉 + 马戏红主动作；固定视口、零滚动，翻页承接。
 * 令牌（--mld-*）由 merryland-ui.css 挂在 .mld-ui 上，这里只引用不定义。
 */
export const GUIDE_STYLE_ID = 'mld-guide-style'

export const GUIDE_CSS = `
.mld-gd {
  position: absolute;
  inset: 0;
  z-index: 95;
  display: grid;
  place-items: center;
  padding: max(10px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
  background: var(--mld-scrim);
  color: var(--mld-navy);
  font-family: var(--mld-font);
  pointer-events: auto;
  touch-action: none;
}
.mld-gd[hidden], .mld-gd [hidden], .mld-gd-tip[hidden] { display: none !important; }
.mld-gd__paper {
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: min(880px, 100%);
  height: min(600px, 100%);
  border-radius: 12px;
  background: var(--mld-rivets), var(--mld-cream);
  box-shadow: inset 0 0 0 4px var(--mld-cream), inset 0 0 0 5.5px var(--mld-navy), var(--mld-shadow-lift);
  overflow: hidden;
  outline: none;
  animation: mld-gd-rise var(--mld-slow) var(--mld-ease) both;
}
@keyframes mld-gd-rise {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}

/* ── 头：印 + 题 + 页签 + 收 ── */
.mld-gd__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px 10px 20px;
  border-bottom: 2px dashed var(--mld-cream-line-strong);
}
.mld-gd__seal {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--mld-red);
  color: var(--mld-cream-hi);
  box-shadow: inset 0 0 0 2px var(--mld-red), inset 0 0 0 3px var(--mld-cream-hi);
  font: 700 16px / 1 var(--mld-disp);
}
.mld-gd__title {
  margin: 0;
  flex: none;
  font: 700 19px / 1 var(--mld-disp);
  letter-spacing: 0.12em;
  white-space: nowrap;
}
.mld-gd__tabs {
  display: flex;
  gap: 4px;
  margin-left: auto;
}
.mld-gd__tab {
  min-width: 64px;
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: transparent;
  color: var(--mld-navy);
  font: 700 15px / 1 var(--mld-disp);
  letter-spacing: 0.08em;
  cursor: pointer;
  transition: background-color var(--mld-fast) var(--mld-ease), color var(--mld-fast) var(--mld-ease);
}
.mld-gd__tab:hover { background: var(--mld-cream-fill); }
.mld-gd__tab[aria-selected="true"] {
  background: var(--mld-navy);
  color: var(--mld-cream);
  box-shadow: inset 0 0 0 2px var(--mld-navy), inset 0 0 0 3px var(--mld-brass);
}
.mld-gd__close {
  display: grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: transparent;
  color: var(--mld-navy);
  cursor: pointer;
}
.mld-gd__close:hover { background: var(--mld-cream-fill); }
.mld-gd__close .mld-ic { width: 22px; height: 22px; }
.mld-gd button:focus-visible { outline: 2px solid var(--mld-red); outline-offset: 2px; }

/* ── 身 ── */
.mld-gd__body {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
  padding: 14px 22px 6px;
}
.mld-gd__body[data-tab="rides"][data-map="1"] {
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
  gap: 18px;
}
.mld-gd__list {
  position: relative;
  min-height: 0;
  overflow: hidden;
}
.mld-gd__h {
  margin: 0;
  padding: 6px 0 4px;
  color: var(--mld-red);
  font: 700 13px / 1.2 var(--mld-disp);
  letter-spacing: 0.2em;
}
.mld-gd__h--zone { color: var(--mld-navy-soft); letter-spacing: 0.14em; padding-top: 10px; }
.mld-gd__lead {
  display: flex;
  align-items: baseline;
  gap: 16px;
  margin: 0 0 6px;
  padding: 4px 0 10px;
  font: 700 17px / 1.5 var(--mld-disp);
}
.mld-gd__lead b { color: var(--mld-red); }
.mld-gd__bal {
  margin-left: auto;
  flex: none;
  color: var(--mld-navy-soft);
  font: 500 14px / 1 var(--mld-font);
  white-space: nowrap;
}
.mld-gd__bal em { font: 700 22px / 1 var(--mld-num); font-style: normal; color: var(--mld-navy); margin: 0 3px; }
.mld-gd__ln {
  display: grid;
  grid-template-columns: 6.2em minmax(0, 1fr);
  gap: 14px;
  align-items: baseline;
  margin: 0;
  padding: 9px 0;
  border-bottom: 1px dashed var(--mld-cream-line);
  font: 400 15px / 1.45 var(--mld-font);
}
.mld-gd__ln > b { font: 700 15px / 1.45 var(--mld-disp); }
.mld-gd__ln > span { color: var(--mld-navy-soft); }
.mld-gd__ln kbd {
  display: inline-block;
  min-width: 22px;
  padding: 3px 6px;
  margin: 0 3px 0 0;
  border: 0;
  box-shadow: none;
  border-radius: 5px;
  background: var(--mld-navy);
  color: var(--mld-cream);
  font: 700 12px / 1 var(--mld-caps);
  text-align: center;
}
.mld-gd__ln kbd:last-of-type { margin-right: 8px; }
/* 价目：名字 ……… 价钱（菜单式点线，不画表格） */
.mld-gd__ln--menu { grid-template-columns: auto minmax(16px, 1fr) auto; gap: 8px; }
.mld-gd__ln--menu > i { align-self: end; margin-bottom: 0.45em; border-bottom: 2px dotted var(--mld-cream-line-strong); }
.mld-gd__ln--menu > span { color: var(--mld-navy); font: 600 15px / 1.45 var(--mld-font); text-align: right; }
/* 日夜：时刻 · 时段 · 一句 */
.mld-gd__ln--clock { grid-template-columns: 3.4em 6.8em minmax(0, 1fr); }
.mld-gd__ln--clock > em { font: 700 16px / 1.45 var(--mld-num); font-style: normal; }
.mld-gd__ln--clock[data-now="1"] > em,
.mld-gd__ln--clock[data-now="1"] > b { color: var(--mld-red); }
.mld-gd__ln--clock[data-now="1"] > b::after {
  content: "";
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-left: 6px;
  vertical-align: 0.15em;
  border-radius: 50%;
  background: var(--mld-red);
}
/* 设施：整行可点 */
.mld-gd__pick {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  width: 100%;
  min-height: 44px;
  margin: 0;
  padding: 0 10px 0 12px;
  border: 0;
  border-bottom: 1px dashed var(--mld-cream-line);
  border-radius: 0;
  background: transparent;
  color: var(--mld-navy);
  font: 700 15px / 1.2 var(--mld-disp);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--mld-fast) var(--mld-ease);
}
.mld-gd__pick > span { color: var(--mld-navy-soft); font: 400 13px / 1 var(--mld-font); }
/* 设施页：够宽就两列（小标整行），换页只落在行首 */
.mld-gd__body[data-tab="rides"] .mld-gd__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  grid-auto-rows: min-content;
  align-content: start;
  column-gap: 10px;
}
.mld-gd__body[data-tab="rides"] .mld-gd__list > .mld-gd__h { grid-column: 1 / -1; }
.mld-gd__pick:hover { background: var(--mld-cream-fill); }
.mld-gd__pick[aria-pressed="true"] {
  background: var(--mld-cream-3);
  box-shadow: inset 3px 0 0 var(--mld-red);
}

/* 全园图 + 定位印 */
.mld-gd__map {
  position: relative;
  min-height: 0;
}
.mld-gd__map canvas {
  position: absolute;
  display: block;
  border-radius: var(--mld-r-sm);
  box-shadow: 0 0 0 2px var(--mld-navy);
}
.mld-gd__pin {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  transition: transform 0.18s var(--mld-ease);
  pointer-events: none;
}
.mld-gd__pin::before {
  content: "";
  position: absolute;
  left: -8px;
  top: -8px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--mld-red);
  box-shadow: 0 0 0 2.5px var(--mld-cream-hi), 0 0 0 4px var(--mld-navy);
}
.mld-gd__pin > span {
  position: absolute;
  bottom: 14px;
  left: 0;
  transform: translateX(-50%);
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--mld-cream-hi);
  color: var(--mld-navy);
  box-shadow: inset 0 0 0 1.5px var(--mld-navy), 0 2px 0 var(--mld-navy-d);
  font: 700 13px / 1 var(--mld-disp);
  white-space: nowrap;
}
.mld-gd__pin[data-align="l"] > span { transform: translateX(-12px); }
.mld-gd__pin[data-align="r"] > span { transform: translateX(calc(-100% + 12px)); }
.mld-gd__pin[data-flip="1"] > span { bottom: auto; top: 14px; }

/* ── 脚：当页小标 + 翻页 ── */
.mld-gd__foot {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 52px;
  padding: 4px 12px 8px 22px;
  border-top: 2px dashed var(--mld-cream-line-strong);
}
.mld-gd__where { color: var(--mld-navy-soft); font: 700 13px / 1 var(--mld-disp); letter-spacing: 0.14em; }
.mld-gd__pager { display: flex; align-items: center; gap: 2px; margin-left: auto; }
.mld-gd__pager[hidden] { display: none; }
.mld-gd__pg {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: var(--mld-r-sm);
  background: transparent;
  color: var(--mld-navy);
  font: 700 22px / 1 var(--mld-num);
  cursor: pointer;
}
.mld-gd__pg:hover:not(:disabled) { background: var(--mld-cream-fill); }
.mld-gd__pg:disabled { opacity: 0.28; cursor: default; }
.mld-gd__num { min-width: 52px; text-align: center; font: 700 15px / 1 var(--mld-num); }

/* ── 窄屏（竖屏手机）：页签换到第二行铺满；设施页地图在上 ── */
@media (max-width: 600px) {
  .mld-gd__head { flex-wrap: wrap; padding: 10px 8px 8px 14px; row-gap: 6px; }
  .mld-gd__close { margin-left: auto; }
  .mld-gd__tabs { order: 3; flex: 1 0 100%; margin-left: 0; }
  .mld-gd__tab { flex: 1; min-width: 0; padding: 0 6px; }
  .mld-gd__body { padding: 10px 14px 4px; }
  .mld-gd__ln { grid-template-columns: 5.2em minmax(0, 1fr); gap: 10px; font-size: 14px; }
  .mld-gd__ln--menu { grid-template-columns: auto minmax(12px, 1fr) auto; }
  .mld-gd__ln--clock { grid-template-columns: 3.2em 5.8em minmax(0, 1fr); }
  .mld-gd__foot { padding-left: 14px; }
}
@media (max-aspect-ratio: 1/1) {
  .mld-gd__paper { height: min(760px, 100%); }
  .mld-gd__body[data-tab="rides"][data-map="1"] {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 0.85fr) minmax(0, 1fr);
    gap: 10px;
  }
}
/* ── 矮屏（横屏手机）：收紧上下留白 ── */
@media (max-height: 460px) {
  .mld-gd__paper { height: 100%; }
  .mld-gd__head { padding-top: 6px; padding-bottom: 4px; }
  .mld-gd__seal { width: 30px; height: 30px; font-size: 14px; }
  .mld-gd__title { font-size: 17px; }
  .mld-gd__body { padding-top: 6px; padding-bottom: 2px; }
  .mld-gd__lead { font-size: 15px; padding: 2px 0 6px; margin-bottom: 2px; }
  .mld-gd__ln { padding: 6px 0; font-size: 14px; }
  .mld-gd__ln > b, .mld-gd__ln--menu > span { font-size: 14px; }
  .mld-gd__h--zone { padding-top: 6px; }
  .mld-gd__foot { min-height: 46px; padding-top: 0; padding-bottom: 2px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-gd__paper, .mld-gd-tip { animation: none; }
  .mld-gd__pin { transition: none; }
}

/* ── 券：一句话气泡（票根小签） ── */
.mld-gd-tip {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 96;
  width: max-content;
  max-width: min(330px, calc(100vw - 20px));
  padding: 14px 14px 10px 16px;
  border-radius: 10px;
  background: var(--mld-rivets), var(--mld-cream);
  color: var(--mld-navy);
  box-shadow: inset 0 0 0 3px var(--mld-cream), inset 0 0 0 4.5px var(--mld-navy), var(--mld-shadow-lift);
  font-family: var(--mld-font);
  pointer-events: auto;
  animation: mld-gd-pop 0.2s var(--mld-ease) both;
}
@keyframes mld-gd-pop {
  from { opacity: 0; scale: 0.96; }
  to { opacity: 1; scale: 1; }
}
.mld-gd-tip::after {
  content: "";
  position: absolute;
  left: calc(var(--nub-x, 50%) - 7px);
  width: 12px;
  height: 12px;
  background: var(--mld-cream);
  box-shadow: 1.5px 1.5px 0 var(--mld-navy);
  transform: rotate(45deg);
}
.mld-gd-tip[data-side="above"]::after { bottom: -6px; }
.mld-gd-tip[data-side="below"]::after { top: -6px; transform: rotate(225deg); }
.mld-gd-tip[data-side="none"]::after { display: none; }
.mld-gd-tip__t { margin: 0 0 10px; font: 700 15px / 1.55 var(--mld-disp); }
.mld-gd-tip__t b { color: var(--mld-red); }
.mld-gd-tip__row { display: flex; justify-content: flex-end; gap: 8px; }
.mld-gd-tip button {
  min-width: 76px;
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--mld-r-sm);
  font: 700 14px / 1 var(--mld-disp);
  letter-spacing: 0.06em;
  cursor: pointer;
}
.mld-gd-tip__ok { background: transparent; color: var(--mld-navy); box-shadow: inset 0 0 0 1.5px var(--mld-cream-line-strong); }
.mld-gd-tip__ok:hover { background: var(--mld-cream-fill); }
.mld-gd-tip__more { background: var(--mld-red); color: var(--mld-cream-hi); box-shadow: 0 2px 0 var(--mld-red-d); }
.mld-gd-tip__more:hover { background: var(--mld-red-hi); }
.mld-gd-tip button:focus-visible { outline: 2px solid var(--mld-red); outline-offset: 2px; }

/* 余额字样可点：弹同一句说明 */
[data-mld-quan] { pointer-events: auto; cursor: help; }
`
