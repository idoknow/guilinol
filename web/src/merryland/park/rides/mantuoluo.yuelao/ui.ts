/**
 * 月老阁 · 祈缘玉简 UI（L1 · DOM）：珐琅灯牌 × 宣纸朱印。
 *
 * - 巡礼灵息条 .mld-yl-tour：27s 巡礼期底部居中，pointer-events:none，三步朱印 + F 行动词。
 * - 单屏玉简 .mld-yl-modal：定高居中零滚动，三 Tab（求签 / 刻锁 / 放灯·图鉴）承接全部内容。
 * - 明信片弹层 .mld-yl-card：captureSceneCanvas + renderPostcard 实景预览，可存 1080×1440 原图。
 * - 只用 --mld-* 令牌；用户输入一律 textContent；Node 环境返回空操作实现。
 */
import type { Fortune, LockEmblem, LockKind, OfferingId, PairResult, YuelaoProfile } from './oracle.ts'
import { FORTUNES, MAX_LOCKS, OFFERINGS, RITUAL_COSTS, cleanText, encodeBondCode, fortuneById } from './oracle.ts'
import type { PostcardInput } from './postcard.ts'
import { captureSceneCanvas, downloadPostcard, renderPostcard } from './postcard.ts'
import { claimKeys } from '../../../keys.ts'

export type YuelaoTab = 'oracle' | 'lock' | 'lantern'

export interface TourBarView {
  readonly phase: 'incense' | 'oracle' | 'lantern'
  readonly incenseCount: number
  readonly drawnTitle: string | null
  readonly drawnTierLabel: string | null
  readonly lanternSent: boolean
  readonly prompt: string
}

export interface YuelaoUiState {
  readonly profile: YuelaoProfile
  readonly balance: number
  readonly freeAvailable: boolean
  readonly myName: string
  readonly lastDraw: { readonly fortune: Fortune; readonly isNew: boolean; readonly reward: number; readonly bondCode: string } | null
  readonly pairResult: PairResult | null
}

export interface YuelaoUiCallbacks {
  onDraw(tierId: OfferingId): void
  onLock(input: { kind: LockKind; nameA: string; nameB: string; wish: string; emblem: LockEmblem }): void
  onPair(myName: string, partnerCode: string): void
  onLantern(kind: 'lotus' | 'sky', wish: string): void
  onClose(): void
}

export interface YuelaoUi {
  readonly open: boolean
  openPanel(tab?: YuelaoTab): void
  closePanel(): void
  render(state: YuelaoUiState): void
  setTourBar(view: TourBarView | null): void
  showPostcard(input?: Partial<PostcardInput>): void
  dispose(): void
}

const STYLE_ID = 'mld-yuelao-ui-style'

const EMBLEM_CHAR: Readonly<Record<LockEmblem, string>> = { knot: '结', moon: '月', crane: '鸾', lotus: '莲', laurel: '桂', star: '星' }
const EMBLEM_ORDER: readonly LockEmblem[] = ['knot', 'moon', 'crane', 'lotus', 'laurel', 'star']
const OFFER_META: Readonly<Record<OfferingId, { readonly seal: string; readonly sub: string }>> = {
  free: { seal: '香', sub: '每日首祈 · 养七日连签' },
  bamboo: { seal: '竹', sub: '集 36 签 · 吉签幸运返券' },
  gilt: { seal: '金', sub: '免凡缘 · 必落满岛桃花雨' },
  grand: { seal: '鸾', sub: '25%绝世红鸾 · 全岛红月百灯' },
}
const TOUR_STEPS = [
  { key: 'incense', seal: '香', label: '敬香' },
  { key: 'oracle', seal: '卜', label: '问卜' },
  { key: 'lantern', seal: '灯', label: '放灯' },
] as const

const CSS = `
.mld-yl-root { position: fixed; inset: 0; pointer-events: none; z-index: 46; font-family: var(--mld-font); }
.mld-park > .mld-yl-root { position: absolute; }
.mld-yl-root [hidden] { display: none !important; }

/* ── 巡礼灵息条 ── */
.mld-yl-tour {
  position: absolute; left: 50%; bottom: calc(24px + env(safe-area-inset-bottom));
  transform: translateX(-50%);
  display: flex; align-items: center; gap: 12px;
  max-width: min(620px, calc(100vw - 32px));
  padding: 8px 14px; border-radius: var(--mld-r);
  background: var(--mld-navy); box-shadow: var(--mld-rule), var(--mld-drop);
  color: var(--mld-cream); pointer-events: none; white-space: nowrap;
}
.mld-yl-tour__steps { display: flex; align-items: center; gap: 10px; }
.mld-yl-step { display: inline-flex; align-items: center; gap: 5px; }
.mld-yl-step i {
  display: grid; place-items: center; width: 22px; height: 22px; border-radius: var(--mld-r-xs);
  font: 700 12px / 1 var(--mld-disp); font-style: normal;
  background: var(--mld-fill); color: var(--mld-on-plate-3);
  box-shadow: inset 0 0 0 1px var(--mld-line);
}
.mld-yl-step b { font: 600 12px / 1 var(--mld-font); letter-spacing: 0.04em; color: var(--mld-on-plate-3); }
.mld-yl-step[data-state='active'] i { background: var(--mld-red); color: var(--mld-cream); box-shadow: inset 0 0 0 1px var(--mld-brass); }
.mld-yl-step[data-state='active'] b { color: var(--mld-cream); }
.mld-yl-step[data-state='done'] i { background: var(--mld-red-wash); color: var(--mld-red-lt); box-shadow: inset 0 0 0 1px var(--mld-red); }
.mld-yl-step[data-state='done'] b { color: var(--mld-on-plate-2); }
.mld-yl-tour__prompt {
  font: 700 13px / 1.3 var(--mld-font); letter-spacing: 0.04em; color: var(--mld-bulb);
  padding-left: 12px; border-left: 1px solid var(--mld-line-strong);
  overflow: hidden; text-overflow: ellipsis;
}
.mld-yl-tour__drawn {
  font: 600 12px / 1.3 var(--mld-font); color: var(--mld-navy-d);
  background: var(--mld-cream); border-radius: var(--mld-r-xs); padding: 3px 8px;
  overflow: hidden; text-overflow: ellipsis;
}
.mld-yl-tour__drawn em { font-style: normal; color: var(--mld-red); margin-left: 4px; }
.mld-ui[data-touch='1'] .mld-yl-tour { bottom: calc(var(--mld-touch-bottom, 154px) + 14px); }

/* ── 单屏玉简 ── */
.mld-yl-modal {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  padding: 12px; background: var(--mld-scrim); pointer-events: auto; touch-action: none;
}
.mld-yl-panel {
  display: flex; flex-direction: column; box-sizing: border-box;
  width: min(680px, 94vw); height: min(560px, 84dvh); max-height: min(560px, 84dvh);
  padding: 12px 14px 14px; border-radius: var(--mld-r);
  background: var(--mld-rivets), var(--mld-navy);
  box-shadow: var(--mld-rule), var(--mld-shadow-lift);
  color: var(--mld-cream); overflow: hidden;
}
.mld-ui[data-touch='1'] .mld-yl-modal { align-items: flex-start; padding-top: max(12px, env(safe-area-inset-top)); }
.mld-ui[data-touch='1'] .mld-yl-panel { height: min(560px, calc(100dvh - var(--mld-touch-bottom, 154px) - 24px)); }

.mld-yl-head { display: flex; align-items: center; gap: 10px; flex: none; }
.mld-yl-brand {
  display: inline-grid; place-items: center; padding: 5px 10px; border-radius: var(--mld-r-xs);
  background: var(--mld-red); color: var(--mld-cream);
  box-shadow: inset 0 0 0 1px var(--mld-brass), inset 0 0 0 2.5px var(--mld-red);
  font: 700 15px / 1 var(--mld-disp); letter-spacing: 0.16em; text-indent: 0.16em;
}
.mld-yl-head__sp { flex: 1; }
.mld-yl-balance { font: 700 14px / 1 var(--mld-num); color: var(--mld-brass); letter-spacing: 0.06em; }
.mld-yl-streak {
  font: 700 12px / 1 var(--mld-font); color: var(--mld-red-lt);
  padding: 4px 8px; border-radius: var(--mld-r-xs);
  background: var(--mld-red-wash); box-shadow: inset 0 0 0 1px var(--mld-red);
}
.mld-yl-x {
  display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: var(--mld-r-xs);
  background: var(--mld-fill); color: var(--mld-on-plate-2);
  box-shadow: inset 0 0 0 1px var(--mld-line-strong);
  font: 700 16px / 1 var(--mld-font); cursor: pointer; pointer-events: auto;
}
.mld-yl-x:hover { background: var(--mld-fill-2); color: var(--mld-cream); }

.mld-yl-tabs { display: flex; gap: 6px; flex: none; margin: 10px 0 10px; }
.mld-yl-tab {
  flex: 1; height: 34px; border: 0; border-radius: var(--mld-r-sm) var(--mld-r-sm) 0 0;
  background: var(--mld-fill); color: var(--mld-on-plate-2);
  box-shadow: inset 0 0 0 1px var(--mld-line);
  font: 700 14px / 1 var(--mld-disp); letter-spacing: 0.1em; cursor: pointer; pointer-events: auto;
  transition: background-color var(--mld-fast) var(--mld-ease), color var(--mld-fast) var(--mld-ease);
}
.mld-yl-tab:hover { background: var(--mld-fill-2); color: var(--mld-cream); }
.mld-yl-tab[aria-selected='true'] { background: var(--mld-cream); color: var(--mld-navy-d); box-shadow: inset 0 -3px 0 var(--mld-red); }

.mld-yl-body { flex: 1; min-height: 0; display: grid; }
.mld-yl-page { display: none; min-height: 0; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.mld-yl-page[data-on='1'] { display: grid; }
.mld-yl-page--solo[data-on='1'] { display: flex; flex-direction: column; gap: 10px; }

/* 宣纸签帖 */
.mld-yl-paper {
  display: flex; flex-direction: column; justify-content: space-between; gap: 12px; min-height: 0; box-sizing: border-box;
  padding: 18px 18px 15px; border-radius: var(--mld-r-sm);
  background: radial-gradient(circle at 88% 82%, rgba(217, 165, 63, 0.14) 0%, rgba(179, 35, 30, 0.05) 36%, transparent 62%), var(--mld-cream);
  color: var(--mld-navy-d);
  box-shadow: inset 0 0 0 1px var(--mld-cream-line-strong), inset 0 0 0 4px var(--mld-cream), inset 0 0 0 5px var(--mld-cream-line);
  overflow: hidden;
}
.mld-yl-paper__top { display: flex; align-items: center; gap: 8px; }
.mld-yl-paper__num { font: 700 13px / 1 var(--mld-disp); letter-spacing: 0.1em; color: var(--mld-navy-soft); }
.mld-yl-paper__tier {
  font: 700 11px / 1 var(--mld-disp); color: var(--mld-cream); letter-spacing: 0.05em;
  background: var(--mld-red); border-radius: var(--mld-r-xs); padding: 4px 7px;
  box-shadow: inset 0 0 0 1px var(--mld-cream);
}
.mld-yl-paper__tier[data-tier='mythic'] { background: var(--mld-navy-d); color: var(--mld-brass); box-shadow: inset 0 0 0 1px var(--mld-brass); }
.mld-yl-paper__new { font: 700 11px / 1 var(--mld-font); color: var(--mld-red); border: 1px solid var(--mld-red); border-radius: var(--mld-r-xs); padding: 3px 5px; }
.mld-yl-paper__title { font: 700 29px / 1.15 var(--mld-disp); letter-spacing: 0.24em; color: var(--mld-navy-d); padding: 4px 0 2px; }
.mld-yl-paper__title[data-tier='mythic'] { color: var(--mld-red-d); }
.mld-yl-paper__poem {
  display: flex; flex-direction: column; gap: 8px;
  padding: 16px 12px; border-top: 1px solid var(--mld-cream-line-strong); border-bottom: 1px solid var(--mld-cream-line-strong);
  font: 700 17px / 1.72 var(--mld-disp); letter-spacing: 0.10em; color: var(--mld-navy);
}
.mld-yl-paper__note { font: 500 13.5px / 1.72 var(--mld-font); color: #4A3E35; padding: 2px 0; }
.mld-yl-paper__trait {
  font: 700 12.5px / 1.5 var(--mld-font); color: var(--mld-red-d);
  padding: 8px 10px; border-radius: 3px;
  background: rgba(179, 35, 30, 0.06); border-left: 2.5px solid var(--mld-red);
}
.mld-yl-paper__trait::before { content: '缘眼 · '; color: #966F26; }
.mld-yl-paper__code {
  display: flex; align-items: baseline; gap: 8px; margin-top: auto;
  padding-top: 10px; border-top: 1px dashed var(--mld-cream-line-strong);
}
.mld-yl-paper__code b { font: 700 16px / 1 var(--mld-num); letter-spacing: 0.24em; color: var(--mld-red); }
.mld-yl-paper__code span { font: 600 11px / 1 var(--mld-font); color: var(--mld-navy-soft); }
.mld-yl-paper__reward { font: 700 12px / 1 var(--mld-num); color: var(--mld-teal); }
.mld-yl-paper__empty { margin: auto; text-align: center; font: 600 14px / 1.8 var(--mld-disp); letter-spacing: 0.2em; color: var(--mld-navy-soft); }
.mld-yl-paper__empty i { display: block; font-style: normal; font-size: 30px; color: var(--mld-cream-line-strong); }

/* 按钮 */
.mld-yl-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 36px; padding: 0 12px; border: 0; border-radius: var(--mld-r-sm);
  background: var(--mld-plate); color: var(--mld-on-plate);
  box-shadow: var(--mld-rule), var(--mld-drop);
  font: 700 13px / 1.2 var(--mld-disp); letter-spacing: 0.06em; cursor: pointer; pointer-events: auto;
  transition: transform var(--mld-fast) var(--mld-ease), background-color var(--mld-fast) var(--mld-ease);
}
.mld-yl-btn:hover:not(:disabled) { background: var(--mld-plate-hi); }
.mld-yl-btn:active:not(:disabled) { transform: translateY(2px); box-shadow: var(--mld-rule), 0 1px 0 var(--mld-navy-d); }
.mld-yl-btn:disabled { opacity: 0.42; cursor: default; }
.mld-yl-btn--red { background: var(--mld-red); box-shadow: inset 0 0 0 3px var(--mld-red), inset 0 0 0 4.5px var(--mld-cream), var(--mld-drop); }
.mld-yl-btn--red:hover:not(:disabled) { background: var(--mld-red-hi); box-shadow: inset 0 0 0 3px var(--mld-red-hi), inset 0 0 0 4.5px var(--mld-cream), var(--mld-drop); }
.mld-yl-btn--red:active:not(:disabled) { box-shadow: inset 0 0 0 3px var(--mld-red), inset 0 0 0 4.5px var(--mld-cream), 0 1px 0 var(--mld-navy-d); }
.mld-yl-btn--paper { background: var(--mld-navy); color: var(--mld-cream); box-shadow: inset 0 0 0 1.5px var(--mld-navy), inset 0 0 0 3px var(--mld-cream), 0 2px 0 var(--mld-cream-line-strong); }
.mld-yl-btn:focus-visible, .mld-yl-tab:focus-visible, .mld-yl-x:focus-visible, .mld-yl-emblem:focus-visible, .mld-yl-cell:focus-visible, .mld-yl-input:focus-visible { outline: var(--mld-focus-w) solid var(--mld-focus); outline-offset: 1px; }
.mld-ui[data-touch='1'] .mld-yl-btn { min-height: 42px; }
.mld-ui[data-touch='1'] .mld-yl-x { width: 42px; height: 42px; }
.mld-ui[data-touch='1'] .mld-yl-tab { height: 42px; }

/* 求签右栏 */
.mld-yl-side { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.mld-yl-offer { justify-content: flex-start; gap: 10px; width: 100%; flex: 1; min-height: 54px; padding: 8px 12px; text-align: left; }
.mld-yl-offer__seal {
  flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--mld-r-xs);
  background: var(--mld-fill-2); color: var(--mld-brass); box-shadow: inset 0 0 0 1px var(--mld-brass);
  font: 700 14px / 1 var(--mld-disp); font-style: normal;
}
.mld-yl-offer__copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.mld-yl-offer b { font: 700 14px / 1.15 var(--mld-disp); letter-spacing: 0.08em; }
.mld-yl-offer small { font: 500 11px / 1.2 var(--mld-font); color: var(--mld-on-plate-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mld-yl-offer__cost { flex: none; font: 700 13px / 1 var(--mld-num); color: var(--mld-brass); letter-spacing: 0.04em; }
.mld-yl-offer[data-free='1'] .mld-yl-offer__cost { color: var(--mld-bulb); }
.mld-yl-offer[data-used='1'] .mld-yl-offer__cost { color: var(--mld-on-plate-3); }
.mld-yl-offer--grand {
  background: var(--mld-red-d);
  box-shadow: inset 0 0 0 2px var(--mld-red-d), inset 0 0 0 3.5px var(--mld-brass), var(--mld-drop);
}
.mld-yl-offer--grand .mld-yl-offer__seal { background: var(--mld-red); color: var(--mld-cream); }
.mld-yl-offer--grand small { color: var(--mld-cream-dim); }
.mld-yl-pity { flex: none; display: flex; flex-direction: column; gap: 7px; padding-top: 4px; }
.mld-yl-pity__row { display: grid; grid-template-columns: 92px 1fr; align-items: center; gap: 8px; }
.mld-yl-pity__row span { font: 700 11px / 1.2 var(--mld-font); color: var(--mld-cream); white-space: nowrap; }
.mld-yl-pity__track { height: 6px; border-radius: 3px; background: rgba(247, 237, 213, 0.22); overflow: hidden; box-shadow: inset 0 0 0 1px var(--mld-line); }
.mld-yl-pity__fill { height: 100%; width: 0; border-radius: 3px; background: var(--mld-brass); transition: width var(--mld-slow) var(--mld-ease); }
.mld-yl-pity__row[data-kind='mythic'] .mld-yl-pity__fill { background: var(--mld-red-hi); }
.mld-yl-pity__row[data-hot='1'] span { color: var(--mld-bulb); }

/* 刻锁表单 */
.mld-yl-form { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.mld-yl-field { display: grid; grid-template-columns: 52px 1fr; align-items: center; gap: 8px; }
.mld-yl-field > span { font: 600 12px / 1.2 var(--mld-font); color: var(--mld-on-plate-2); letter-spacing: 0.06em; }
.mld-yl-input {
  box-sizing: border-box; width: 100%; height: 34px; padding: 0 10px; border: 0; border-radius: var(--mld-r-xs);
  background: var(--mld-fill); color: var(--mld-cream);
  box-shadow: inset 0 0 0 1px var(--mld-line-strong);
  font: 600 14px / 1 var(--mld-font); letter-spacing: 0.04em; pointer-events: auto;
}
.mld-yl-input::placeholder { color: var(--mld-on-plate-3); font-weight: 400; }
.mld-yl-input:focus { outline: none; box-shadow: inset 0 0 0 1.5px var(--mld-focus); }
.mld-yl-emblems { display: flex; gap: 6px; }
.mld-yl-emblem {
  flex: 1; height: 34px; border: 0; border-radius: var(--mld-r-xs);
  background: var(--mld-fill); color: var(--mld-on-plate-2);
  box-shadow: inset 0 0 0 1px var(--mld-line);
  font: 700 15px / 1 var(--mld-disp); cursor: pointer; pointer-events: auto;
}
.mld-yl-emblem[aria-checked='true'] { background: var(--mld-red); color: var(--mld-cream); box-shadow: inset 0 0 0 1px var(--mld-brass); }
.mld-ui[data-touch='1'] .mld-yl-emblem { height: 42px; }
.mld-ui[data-touch='1'] .mld-yl-input { height: 42px; }
.mld-yl-form__btns { display: flex; gap: 8px; margin-top: auto; }
.mld-yl-form__btns .mld-yl-btn { flex: 1; }
.mld-yl-form__btns .mld-yl-btn span { font: 700 12px / 1 var(--mld-num); color: var(--mld-brass); }

/* 红线互测 */
.mld-yl-pair { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.mld-yl-pair__mine { display: flex; align-items: center; gap: 8px; }
.mld-yl-pair__mine > span { font: 600 12px / 1.2 var(--mld-font); color: var(--mld-on-plate-2); flex: none; }
.mld-yl-pair__code { flex: 1; font: 700 18px / 1 var(--mld-num); letter-spacing: 0.26em; color: var(--mld-bulb); overflow: hidden; }
.mld-yl-pair__code[data-none='1'] { font: 400 12px / 1.3 var(--mld-font); letter-spacing: 0.02em; color: var(--mld-on-plate-3); }
.mld-yl-pair__row { display: flex; gap: 8px; }
.mld-yl-pair__row .mld-yl-input { flex: 1; font-family: var(--mld-num); letter-spacing: 0.2em; text-transform: uppercase; }
.mld-yl-pair__result {
  flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 5px;
  padding: 10px 12px; border-radius: var(--mld-r-sm);
  background: var(--mld-fill); box-shadow: inset 0 0 0 1px var(--mld-line);
  overflow: hidden;
}
.mld-yl-pair__score { display: flex; align-items: baseline; gap: 8px; }
.mld-yl-pair__score b { font: 700 26px / 1 var(--mld-num); color: var(--mld-red-lt); }
.mld-yl-pair__score span { font: 700 13px / 1.2 var(--mld-disp); color: var(--mld-cream); letter-spacing: 0.06em; }
.mld-yl-pair__tag { font: 700 11px / 1 var(--mld-font); color: var(--mld-brass); border: 1px solid var(--mld-brass); border-radius: var(--mld-r-xs); padding: 3px 5px; }
.mld-yl-pair__verse { font: 400 12px / 1.55 var(--mld-font); color: var(--mld-on-plate-2); }
.mld-yl-pair__err { font: 600 12px / 1.5 var(--mld-font); color: var(--mld-red-lt); }
.mld-yl-pair__idle { margin: auto; font: 400 12px / 1.6 var(--mld-font); color: var(--mld-on-plate-3); text-align: center; }
.mld-yl-pair__result .mld-yl-btn { margin-top: auto; align-self: flex-start; min-height: 32px; }
.mld-yl-pair__locks { flex: none; font: 600 12px / 1 var(--mld-font); color: var(--mld-on-plate-2); }
.mld-yl-pair__locks b { font-family: var(--mld-num); color: var(--mld-brass); }

/* 放灯 + 图鉴 */
.mld-yl-lantern-row { display: flex; gap: 8px; flex: none; }
.mld-yl-lantern-row .mld-yl-input { flex: 1; }
.mld-yl-lantern-row .mld-yl-btn span { font: 700 12px / 1 var(--mld-num); color: var(--mld-brass); }
.mld-yl-wall-head { display: flex; align-items: baseline; gap: 8px; flex: none; }
.mld-yl-wall-head b { font: 700 13px / 1 var(--mld-disp); letter-spacing: 0.14em; color: var(--mld-cream); }
.mld-yl-wall-head span { font: 700 12px / 1 var(--mld-num); color: var(--mld-brass); }
.mld-yl-wall { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); grid-template-rows: repeat(4, minmax(0, 1fr)); gap: 5px; }
.mld-yl-cell {
  display: grid; place-items: center; min-height: 34px; border: 0; border-radius: var(--mld-r-xs);
  background: var(--mld-fill); color: var(--mld-on-plate-3);
  box-shadow: inset 0 0 0 1px var(--mld-line);
  font: 700 12px / 1 var(--mld-num); cursor: default; pointer-events: auto; padding: 0;
}
.mld-yl-cell[data-got='1'] {
  background: var(--mld-red); color: var(--mld-cream); cursor: pointer;
  box-shadow: inset 0 0 0 1px var(--mld-brass), inset 0 0 0 2.5px var(--mld-red);
  font: 700 11px / 1.25 var(--mld-disp); letter-spacing: 0.08em; text-align: center;
  transition: transform var(--mld-fast) var(--mld-ease);
}
.mld-yl-cell[data-got='1']:hover { transform: translateY(-1px); background: var(--mld-red-hi); }
.mld-yl-cell[data-tier='mythic'][data-got='1'] { background: var(--mld-navy-d); color: var(--mld-brass); box-shadow: inset 0 0 0 1px var(--mld-brass), inset 0 0 0 2.5px var(--mld-navy-d); }

/* ── 明信片弹层（实心高浓度夜幕，彻底压住底层旧按钮透底，严守无毛玻璃滤镜红线） ── */
.mld-yl-card {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; padding: 12px; background: rgba(10, 15, 29, 0.985); pointer-events: auto; touch-action: none;
}
.mld-yl-card canvas {
  display: block; width: auto; height: auto; max-height: 72dvh; max-width: min(92vw, 540px);
  border-radius: 6px; box-shadow: 0 4px 0 var(--mld-navy-d), 0 18px 44px rgba(16, 25, 52, 0.5);
}
.mld-yl-card__btns { display: flex; gap: 10px; }
.mld-yl-card__btns .mld-yl-btn { min-width: 150px; }

/* 小屏紧凑 */
@media (max-width: 620px) {
  .mld-yl-panel { padding: 10px 10px 10px; }
  .mld-yl-page { gap: 8px; }
  .mld-yl-paper { padding: 10px; gap: 5px; }
  .mld-yl-paper__title { font-size: 19px; letter-spacing: 0.14em; }
  .mld-yl-paper__poem { font-size: 13px; }
  .mld-yl-paper__note { font-size: 11px; }
  .mld-yl-offer b { font-size: 12px; }
  .mld-yl-field { grid-template-columns: 44px 1fr; gap: 6px; }
  .mld-yl-pair__code { font-size: 15px; letter-spacing: 0.16em; }
  .mld-yl-tour { gap: 8px; padding: 7px 10px; }
  .mld-yl-tour__prompt { font-size: 12px; padding-left: 8px; }
  .mld-yl-cell[data-got='1'] { font-size: 10px; letter-spacing: 0; }
}
@media (max-height: 560px) {
  .mld-yl-tabs { margin: 6px 0; }
  .mld-yl-tab { height: 30px; }
  .mld-yl-paper { gap: 4px; padding: 8px 10px; }
  .mld-yl-paper__title { font-size: 18px; }
  .mld-yl-paper__poem { font-size: 12px; line-height: 1.4; }
  .mld-yl-paper__note { font-size: 11px; line-height: 1.4; }
  .mld-yl-offer { min-height: 36px; }
  .mld-yl-btn { min-height: 32px; }
  .mld-yl-cell { min-height: 26px; }
  .mld-yl-pair__score b { font-size: 20px; }
}
@media (prefers-reduced-motion: reduce) {
  .mld-yl-btn, .mld-yl-tab, .mld-yl-cell, .mld-yl-pity__fill { transition: none; }
}
`

/** poem 单字符串按标点拆两句七言；不足两句时按码点对半。 */
function poemLines(poem: string): [string, string] {
  const parts = poem
    .split(/[，。！？；、,.!?;]/)
    .map(s => s.trim())
    .filter(Boolean)
  if (parts.length >= 2) return [parts[0], parts[1]]
  const chars = Array.from(poem)
  const mid = Math.ceil(chars.length / 2)
  return [chars.slice(0, mid).join(''), chars.slice(mid).join('')]
}

function dateStr(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

export function createYuelaoUi(cb: YuelaoUiCallbacks): YuelaoUi {
  if (typeof document === 'undefined') {
    return {
      get open() {
        return false
      },
      openPanel() {},
      closePanel() {},
      render() {},
      setTourBar() {},
      showPostcard() {},
      dispose() {},
    }
  }

  let disposed = false
  let isOpen = false
  let cardVisible = false
  let tab: YuelaoTab = 'oracle'
  let state: YuelaoUiState | null = null
  let previewFortune: Fortune | null = null
  let previewMeta: { isNew: boolean; reward: number; bondCode: string } | null = null
  let lastDrawKey = ''
  let lastMyName = ''
  let emblem: LockEmblem = 'knot'
  let cardCanvas: HTMLCanvasElement | null = null
  let cardTitle = ''
  let copyTimer: number | null = null
  let tourKey = ''

  let style = document.getElementById(STYLE_ID)
  const ownStyle = !style
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.append(style)
  }

  const root = el('div', 'mld-ui mld-yl-root')
  const ensureHost = () => {
    const h = document.querySelector<HTMLElement>('.mld-ui .mld-park') ?? document.body
    if (h && root.parentElement !== h) h.append(root)
  }
  ensureHost()

  /* ── 巡礼灵息条 ── */
  const tour = el('div', 'mld-yl-tour')
  tour.setAttribute('role', 'status')
  tour.setAttribute('aria-label', '月老阁巡礼')
  tour.hidden = true
  const tourSteps = el('div', 'mld-yl-tour__steps')
  const stepEls = TOUR_STEPS.map(s => {
    const step = el('span', 'mld-yl-step')
    step.dataset.state = 'todo'
    const seal = el('i', undefined, s.seal)
    const label = el('b', undefined, s.label)
    step.append(seal, label)
    tourSteps.append(step)
    return { step, label, base: s.label }
  })
  const tourPrompt = el('span', 'mld-yl-tour__prompt')
  const tourDrawn = el('span', 'mld-yl-tour__drawn')
  tourDrawn.hidden = true
  tour.append(tourSteps, tourPrompt, tourDrawn)
  root.append(tour)

  /* ── 玉简面板 ── */
  const modal = el('div', 'mld-yl-modal')
  modal.hidden = true
  const panel = el('div', 'mld-yl-panel')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-label', '月老阁祈缘玉简')
  modal.append(panel)
  root.append(modal)

  const head = el('div', 'mld-yl-head')
  const brand = el('span', 'mld-yl-brand', '月老阁')
  const headSp = el('span', 'mld-yl-head__sp')
  const balanceEl = el('span', 'mld-yl-balance', '余 0 券')
  const streakEl = el('span', 'mld-yl-streak')
  streakEl.hidden = true
  const closeBtn = el('button', 'mld-yl-x', '×')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', '关闭')
  head.append(brand, headSp, balanceEl, streakEl, closeBtn)
  panel.append(head)

  const tabsRow = el('div', 'mld-yl-tabs')
  tabsRow.setAttribute('role', 'tablist')
  const TAB_DEFS: readonly { id: YuelaoTab; label: string }[] = [
    { id: 'oracle', label: '求签' },
    { id: 'lock', label: '刻锁' },
    { id: 'lantern', label: '放灯 · 图鉴' },
  ]
  const tabBtns = TAB_DEFS.map(t => {
    const b = el('button', 'mld-yl-tab', t.label)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.dataset.tab = t.id
    b.addEventListener('click', () => switchTab(t.id))
    tabsRow.append(b)
    return b
  })
  panel.append(tabsRow)

  const body = el('div', 'mld-yl-body')
  panel.append(body)

  /* Tab 1 · 求签 */
  const pageOracle = el('div', 'mld-yl-page')
  pageOracle.dataset.page = 'oracle'
  const paper = el('div', 'mld-yl-paper')
  const paperTop = el('div', 'mld-yl-paper__top')
  const paperNum = el('span', 'mld-yl-paper__num')
  const paperTier = el('span', 'mld-yl-paper__tier')
  const paperNew = el('span', 'mld-yl-paper__new', '新签')
  paperNew.hidden = true
  paperTop.append(paperNum, paperTier, paperNew)
  const paperTitle = el('div', 'mld-yl-paper__title')
  const paperPoem = el('div', 'mld-yl-paper__poem')
  const poemA = el('span')
  const poemB = el('span')
  paperPoem.append(poemA, poemB)
  const paperNote = el('div', 'mld-yl-paper__note')
  const paperTrait = el('div', 'mld-yl-paper__trait')
  const paperCodeRow = el('div', 'mld-yl-paper__code')
  const paperCode = el('b')
  const paperCodeHint = el('span', undefined, '红线缘契码')
  const paperReward = el('span', 'mld-yl-paper__reward')
  paperReward.hidden = true
  paperCodeRow.append(paperCode, paperCodeHint, paperReward)
  const paperCardBtn = el('button', 'mld-yl-btn mld-yl-btn--paper', '生成结缘明信片')
  paperCardBtn.type = 'button'
  const paperEmpty = el('div', 'mld-yl-paper__empty')
  const emptySeal = el('i', undefined, '签')
  paperEmpty.append(emptySeal, document.createTextNode('静候一炷清香'))
  paperEmpty.hidden = true
  paper.append(paperTop, paperTitle, paperPoem, paperNote, paperTrait, paperCodeRow, paperCardBtn, paperEmpty)

  const side = el('div', 'mld-yl-side')
  const OFFER_ORDER: readonly OfferingId[] = ['free', 'bamboo', 'gilt', 'grand']
  const offerBtns = OFFER_ORDER.map(id => {
    const off = OFFERINGS[id]
    const meta = OFFER_META[id]
    const b = el('button', 'mld-yl-btn mld-yl-offer' + (id === 'grand' ? ' mld-yl-offer--grand' : ''))
    b.type = 'button'
    const seal = el('i', 'mld-yl-offer__seal', meta.seal)
    const copy = el('div', 'mld-yl-offer__copy')
    const name = el('b', undefined, off.name)
    const sub = el('small', undefined, meta.sub)
    copy.append(name, sub)
    const cost = el('span', 'mld-yl-offer__cost')
    b.append(seal, copy, cost)
    b.addEventListener('click', () => cb.onDraw(id))
    side.append(b)
    return { id, b, cost }
  })
  const pity = el('div', 'mld-yl-pity')
  const pityRows = (['great', 'mythic'] as const).map(kind => {
    const row = el('div', 'mld-yl-pity__row')
    row.dataset.kind = kind
    const label = el('span')
    const track = el('div', 'mld-yl-pity__track')
    const fill = el('div', 'mld-yl-pity__fill')
    track.append(fill)
    row.append(label, track)
    pity.append(row)
    return { kind, row, label, fill }
  })
  side.append(pity)
  pageOracle.append(paper, side)
  body.append(pageOracle)

  /* Tab 2 · 刻锁与红线互测 */
  const pageLock = el('div', 'mld-yl-page')
  pageLock.dataset.page = 'lock'
  const form = el('div', 'mld-yl-form')
  const mkField = (label: string, max: number, placeholder: string) => {
    const field = el('label', 'mld-yl-field')
    const span = el('span', undefined, label)
    const input = el('input', 'mld-yl-input')
    input.type = 'text'
    input.maxLength = max
    input.placeholder = placeholder
    field.append(span, input)
    form.append(field)
    return input
  }
  const nameAInput = mkField('我的名', 8, '有缘人')
  const nameBInput = mkField('彼方名', 8, '有缘人')
  const wishInput = mkField('心愿', 16, '十六字以内')
  const emblemField = el('div', 'mld-yl-field')
  emblemField.append(el('span', undefined, '纹章'))
  const emblemsRow = el('div', 'mld-yl-emblems')
  emblemsRow.setAttribute('role', 'radiogroup')
  emblemsRow.setAttribute('aria-label', '锁纹')
  const emblemBtns = EMBLEM_ORDER.map(k => {
    const b = el('button', 'mld-yl-emblem', EMBLEM_CHAR[k])
    b.type = 'button'
    b.setAttribute('role', 'radio')
    b.setAttribute('aria-checked', k === emblem ? 'true' : 'false')
    b.setAttribute('aria-label', EMBLEM_CHAR[k])
    b.addEventListener('click', () => {
      emblem = k
      for (const [i, ob] of emblemBtns.entries()) ob.setAttribute('aria-checked', EMBLEM_ORDER[i] === k ? 'true' : 'false')
    })
    emblemsRow.append(b)
    return b
  })
  emblemField.append(emblemsRow)
  form.append(emblemField)
  const lockBtnsRow = el('div', 'mld-yl-form__btns')
  const lockBtns = (['wood', 'jade'] as const).map(kind => {
    const b = el('button', 'mld-yl-btn' + (kind === 'jade' ? ' mld-yl-btn--red' : ''))
    b.type = 'button'
    b.append(el('b', undefined, kind === 'wood' ? '朱砂木牌' : '鎏金玉锁'))
    b.append(el('span', undefined, `${kind === 'wood' ? RITUAL_COSTS.woodPlaque : RITUAL_COSTS.jadeLock} 券`))
    b.addEventListener('click', () => {
      cb.onLock({
        kind,
        nameA: cleanText(nameAInput.value, 8),
        nameB: cleanText(nameBInput.value, 8),
        wish: cleanText(wishInput.value, 16),
        emblem,
      })
    })
    lockBtnsRow.append(b)
    return { kind, b }
  })
  form.append(lockBtnsRow)

  const pair = el('div', 'mld-yl-pair')
  const mineRow = el('div', 'mld-yl-pair__mine')
  const myCodeEl = el('span', 'mld-yl-pair__code')
  const copyBtn = el('button', 'mld-yl-btn', '复制')
  copyBtn.type = 'button'
  mineRow.append(el('span', undefined, '我的缘契码'), myCodeEl, copyBtn)
  const pairRow = el('div', 'mld-yl-pair__row')
  const partnerInput = el('input', 'mld-yl-input')
  partnerInput.type = 'text'
  partnerInput.maxLength = 6
  partnerInput.placeholder = '对方 6 位缘契码'
  partnerInput.setAttribute('aria-label', '对方缘契码')
  partnerInput.addEventListener('input', () => {
    partnerInput.value = partnerInput.value.toUpperCase().replace(/\s+/g, '').slice(0, 6)
    updatePairGate()
  })
  const pairBtn = el('button', 'mld-yl-btn mld-yl-btn--red', '合缘')
  pairBtn.type = 'button'
  pairBtn.addEventListener('click', () => {
    if (!state) return
    cb.onPair(state.myName, partnerInput.value.trim().toUpperCase())
  })
  pairRow.append(partnerInput, pairBtn)
  const pairResult = el('div', 'mld-yl-pair__result')
  const locksLine = el('div', 'mld-yl-pair__locks')
  pair.append(mineRow, pairRow, pairResult, locksLine)
  pageLock.append(form, pair)
  body.append(pageLock)

  /* Tab 3 · 放灯与图鉴 */
  const pageLantern = el('div', 'mld-yl-page mld-yl-page--solo')
  pageLantern.dataset.page = 'lantern'
  const lanternRow = el('div', 'mld-yl-lantern-row')
  const lanternWish = el('input', 'mld-yl-input')
  lanternWish.type = 'text'
  lanternWish.maxLength = 16
  lanternWish.placeholder = '灯上一句心愿（可空）'
  lanternWish.setAttribute('aria-label', '放灯心愿')
  const lanternBtns = (['lotus', 'sky'] as const).map(kind => {
    const b = el('button', 'mld-yl-btn' + (kind === 'sky' ? ' mld-yl-btn--red' : ''))
    b.type = 'button'
    b.append(el('b', undefined, kind === 'lotus' ? '莲花河灯' : '题字天灯'))
    b.append(el('span', undefined, `${kind === 'lotus' ? RITUAL_COSTS.lotusLantern : RITUAL_COSTS.skyLantern} 券`))
    b.addEventListener('click', () => cb.onLantern(kind, cleanText(lanternWish.value, 16)))
    lanternRow.append(b)
    return { kind, b }
  })
  lanternRow.prepend(lanternWish)
  const wallHead = el('div', 'mld-yl-wall-head')
  const wallCount = el('span')
  wallHead.append(el('b', undefined, '三十六签谱'), wallCount)
  const wall = el('div', 'mld-yl-wall')
  const cells = FORTUNES.map(f => {
    const c = el('button', 'mld-yl-cell', String(f.id).padStart(2, '0'))
    c.type = 'button'
    c.dataset.got = '0'
    c.dataset.tier = f.tier
    c.disabled = true
    c.setAttribute('aria-label', `${f.numCn} 未解锁`)
    c.addEventListener('click', () => {
      if (c.dataset.got !== '1') return
      previewFortune = f
      previewMeta = null
      updatePaper()
      showPostcard({ bondCode: state ? safeCode(state.myName, f.id) ?? undefined : undefined })
    })
    wall.append(c)
    return { c, f }
  })
  pageLantern.append(lanternRow, wallHead, wall)
  body.append(pageLantern)

  /* ── 明信片弹层 ── */
  const cardLayer = el('div', 'mld-yl-card')
  cardLayer.hidden = true
  const cardHolder = el('div')
  const cardBtns = el('div', 'mld-yl-card__btns')
  const saveBtn = el('button', 'mld-yl-btn mld-yl-btn--red', '保存 1080×1440 原图')
  saveBtn.type = 'button'
  const backBtn = el('button', 'mld-yl-btn', '返回')
  backBtn.type = 'button'
  cardBtns.append(saveBtn, backBtn)
  cardLayer.append(cardHolder, cardBtns)
  root.append(cardLayer)

  /* ── 行为 ── */
  function safeCode(name: string, fortuneId: number): string | null {
    try {
      return encodeBondCode(name, fortuneId)
    } catch {
      return null
    }
  }

  function myCode(): string | null {
    if (!state) return null
    if (state.lastDraw) return state.lastDraw.bondCode
    const id = state.profile.lastFortuneId
    return id ? safeCode(state.myName, id) : null
  }

  function switchTab(t: YuelaoTab): void {
    tab = t
    for (const b of tabBtns) b.setAttribute('aria-selected', b.dataset.tab === t ? 'true' : 'false')
    for (const p of [pageOracle, pageLock, pageLantern]) p.dataset.on = p.dataset.page === t ? '1' : '0'
  }

  function updatePaper(): void {
    const f = previewFortune
    const has = Boolean(f)
    for (const n of [paperTop, paperTitle, paperPoem, paperNote, paperTrait, paperCodeRow, paperCardBtn]) n.hidden = !has
    paperEmpty.hidden = has
    paperCardBtn.disabled = !has
    if (!f) return
    paperNum.textContent = f.numCn
    paperTier.textContent = f.tierLabel
    paperTier.dataset.tier = f.tier
    paperTitle.textContent = f.title
    paperTitle.dataset.tier = f.tier
    const [a, b] = poemLines(f.poem)
    poemA.textContent = a
    poemB.textContent = b
    paperNote.textContent = f.modernNote
    paperTrait.textContent = `${f.luckyTrait} · ${f.bondElement}`
    paperNew.hidden = !previewMeta?.isNew
    const code = previewMeta?.bondCode ?? (state ? safeCode(state.myName, f.id) : null)
    paperCode.textContent = code ?? '——'
    const reward = previewMeta?.reward ?? 0
    paperReward.hidden = reward <= 0
    paperReward.textContent = `+${reward} 券`
  }

  function updatePairGate(): void {
    const hasMine = Boolean(state && (state.lastDraw || state.profile.lastFortuneId))
    pairBtn.disabled = !hasMine || partnerInput.value.trim().length !== 6
    copyBtn.disabled = !myCode()
  }

  function updatePairResult(): void {
    pairResult.replaceChildren()
    const r = state?.pairResult ?? null
    if (!r) {
      pairResult.append(el('div', 'mld-yl-pair__idle', '输入对方缘契码，合一段红线'))
      return
    }
    if (!r.valid) {
      pairResult.append(el('div', 'mld-yl-pair__err', r.reason))
      return
    }
    const scoreRow = el('div', 'mld-yl-pair__score')
    scoreRow.append(el('b', undefined, `${r.score.toFixed(1)}%`), el('span', undefined, r.title), el('span', 'mld-yl-pair__tag', r.tag))
    const verse = el('div', 'mld-yl-pair__verse', r.verse)
    const cardBtn = el('button', 'mld-yl-btn mld-yl-btn--paper', '合拍明信片')
    cardBtn.type = 'button'
    cardBtn.addEventListener('click', () => {
      showPostcard({
        pairInfo: { nameA: state?.myName ?? '有缘人', nameB: partnerInput.value.trim().toUpperCase() || '彼方', score: r.score, tag: r.tag },
      })
    })
    pairResult.append(scoreRow, verse, cardBtn)
  }

  function render(s: YuelaoUiState): void {
    if (disposed) return
    state = s
    balanceEl.textContent = `余 ${s.balance} 券`
    streakEl.hidden = s.profile.streakDays <= 0
    streakEl.textContent = `连 ${s.profile.streakDays} 日`

    const drawKey = s.lastDraw ? `${s.lastDraw.fortune.id}|${s.lastDraw.isNew}|${s.lastDraw.reward}|${s.lastDraw.bondCode}` : ''
    if (drawKey !== lastDrawKey) {
      lastDrawKey = drawKey
      if (s.lastDraw) {
        previewFortune = s.lastDraw.fortune
        previewMeta = { isNew: s.lastDraw.isNew, reward: s.lastDraw.reward, bondCode: s.lastDraw.bondCode }
      } else if (!previewFortune) {
        previewFortune = fortuneById(s.profile.lastFortuneId ?? 0)
        previewMeta = null
      }
    }
    if (!previewFortune && s.profile.lastFortuneId) previewFortune = fortuneById(s.profile.lastFortuneId)
    updatePaper()

    for (const o of offerBtns) {
      const off = OFFERINGS[o.id]
      if (o.id === 'free') {
        o.cost.textContent = s.freeAvailable ? '免费' : '今日已用'
        o.b.disabled = !s.freeAvailable
        o.b.dataset.free = s.freeAvailable ? '1' : '0'
        o.b.dataset.used = s.freeAvailable ? '0' : '1'
      } else {
        o.cost.textContent = `${off.cost} 券`
        o.b.disabled = s.balance < off.cost
      }
    }
    const greatLeft = Math.max(0, 10 - s.profile.pityGreat)
    const mythicLeft = Math.max(0, 30 - s.profile.pityMythic)
    for (const row of pityRows) {
      const left = row.kind === 'great' ? greatLeft : mythicLeft
      const total = row.kind === 'great' ? 10 : 30
      const pityV = row.kind === 'great' ? s.profile.pityGreat : s.profile.pityMythic
      const name = row.kind === 'great' ? '天赐' : '红鸾'
      row.label.textContent = left <= 1 ? `下抽保底${name}` : `距${name} ${left} 抽`
      row.row.dataset.hot = left <= 1 ? '1' : '0'
      row.fill.style.width = `${Math.min(100, (pityV / total) * 100).toFixed(1)}%`
    }

    if (nameAInput.value === '' || nameAInput.value === lastMyName) nameAInput.value = s.myName
    lastMyName = s.myName
    const code = myCode()
    myCodeEl.textContent = code ?? '先摇一支签，得自己的缘契码'
    myCodeEl.dataset.none = code ? '0' : '1'
    updatePairGate()
    updatePairResult()
    locksLine.replaceChildren(document.createTextNode('已挂锁 '), el('b', undefined, `${s.profile.locks.length}/${MAX_LOCKS}`))
    for (const l of lockBtns) {
      const cost = l.kind === 'wood' ? RITUAL_COSTS.woodPlaque : RITUAL_COSTS.jadeLock
      l.b.disabled = s.balance < cost || cleanText(wishInput.value, 16) === ''
    }

    for (const l of lanternBtns) {
      const cost = l.kind === 'lotus' ? RITUAL_COSTS.lotusLantern : RITUAL_COSTS.skyLantern
      l.b.disabled = s.balance < cost
    }
    const got = new Set(s.profile.collectedIds)
    wallCount.textContent = `${got.size}/${FORTUNES.length}`
    for (const { c, f } of cells) {
      const has = got.has(f.id)
      c.dataset.got = has ? '1' : '0'
      c.disabled = !has
      c.textContent = has ? f.title : String(f.id).padStart(2, '0')
      c.setAttribute('aria-label', has ? `${f.numCn} ${f.title} 回看` : `${f.numCn} 未解锁`)
    }
  }

  wishInput.addEventListener('input', () => {
    if (!state) return
    const empty = cleanText(wishInput.value, 16) === ''
    for (const l of lockBtns) {
      const cost = l.kind === 'wood' ? RITUAL_COSTS.woodPlaque : RITUAL_COSTS.jadeLock
      l.b.disabled = state.balance < cost || empty
    }
  })

  copyBtn.addEventListener('click', () => {
    const code = myCode()
    if (!code) return
    const done = () => {
      copyBtn.textContent = '已复制'
      if (copyTimer !== null) window.clearTimeout(copyTimer)
      copyTimer = window.setTimeout(() => {
        copyBtn.textContent = '复制'
        copyTimer = null
      }, 1200)
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(code).then(done, () => fallbackCopy(code, done))
    } else {
      fallbackCopy(code, done)
    }
  })

  function fallbackCopy(text: string, done: () => void): void {
    const ta = el('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.append(ta)
    ta.select()
    try {
      document.execCommand('copy')
      done()
    } catch {
      /* 剪贴板不可用：码仍在面板上可读 */
    }
    ta.remove()
  }

  function postcardBase(f: Fortune): PostcardInput {
    return {
      numCn: f.numCn,
      tierLabel: f.tierLabel,
      tier: f.tier,
      title: f.title,
      poem: poemLines(f.poem),
      modernNote: f.modernNote,
      luckyTrait: f.luckyTrait,
      bondCode: myCode() ?? undefined,
      dateStr: dateStr(Date.now()),
      sceneCanvas: captureSceneCanvas(),
    }
  }

  function showPostcard(input?: Partial<PostcardInput>): void {
    if (disposed) return
    const f = previewFortune ?? state?.lastDraw?.fortune ?? fortuneById(state?.profile.lastFortuneId ?? 0) ?? FORTUNES[0]
    const merged: PostcardInput = { ...postcardBase(f), ...input }
    if (input?.sceneCanvas === undefined) merged.sceneCanvas = captureSceneCanvas()
    const canvas = renderPostcard(merged)
    if (!canvas) return
    cardCanvas = canvas
    cardTitle = merged.title
    cardHolder.replaceChildren(canvas)
    cardLayer.hidden = false
    cardVisible = true
    backBtn.focus()
  }

  function hideCard(): void {
    cardLayer.hidden = true
    cardVisible = false
    cardCanvas = null
    cardHolder.replaceChildren()
  }

  saveBtn.addEventListener('click', () => {
    if (cardCanvas) downloadPostcard(cardCanvas, `月老阁结缘明信片-${cardTitle}.png`)
  })
  backBtn.addEventListener('click', hideCard)
  cardLayer.addEventListener('click', e => {
    if (e.target === cardLayer) hideCard()
  })
  paperCardBtn.addEventListener('click', () => showPostcard())

  function userClose(): void {
    closePanel()
    cb.onClose()
  }
  closeBtn.addEventListener('click', userClose)
  modal.addEventListener('click', e => {
    if (e.target === modal) userClose()
  })

  const offKeys = claimKeys('mantuoluo.yuelao', {
    tier: 'panel',
    active: () => cardVisible || isOpen,
    close: () => {
      if (cardVisible) hideCard()
      else userClose()
    },
  })

  function openPanel(t?: YuelaoTab): void {
    if (disposed) return
    ensureHost()
    if (t) switchTab(t)
    isOpen = true
    modal.hidden = false
    closeBtn.focus()
  }

  function closePanel(): void {
    if (disposed) return
    isOpen = false
    modal.hidden = true
    hideCard()
  }

  function setTourBar(view: TourBarView | null): void {
    if (disposed) return
    if (!view) {
      tour.hidden = true
      tourKey = ''
      return
    }
    ensureHost()
    const key = `${view.phase}|${view.incenseCount}|${view.drawnTitle}|${view.drawnTierLabel}|${view.lanternSent}|${view.prompt}`
    if (key === tourKey && !tour.hidden) return
    tourKey = key
    const phaseIdx = view.phase === 'incense' ? 0 : view.phase === 'oracle' ? 1 : 2
    for (const [i, s] of stepEls.entries()) {
      const done = i < phaseIdx || (i === 1 && Boolean(view.drawnTitle)) || (i === 2 && view.lanternSent)
      s.step.dataset.state = done ? 'done' : i === phaseIdx ? 'active' : 'todo'
      s.label.textContent = i === 0 && view.phase === 'incense' ? `${s.base} ${view.incenseCount}/3` : s.base
    }
    tourPrompt.textContent = view.prompt
    tourDrawn.hidden = !view.drawnTitle
    if (view.drawnTitle) {
      tourDrawn.replaceChildren(document.createTextNode(`已摇 ${view.drawnTitle}`))
      if (view.drawnTierLabel) tourDrawn.append(el('em', undefined, view.drawnTierLabel))
    }
    tour.hidden = false
  }

  switchTab('oracle')
  updatePairResult()

  return {
    get open() {
      return isOpen
    },
    openPanel,
    closePanel,
    render,
    setTourBar,
    showPostcard,
    dispose() {
      if (disposed) return
      disposed = true
      offKeys()
      if (copyTimer !== null) window.clearTimeout(copyTimer)
      cardCanvas = null
      root.remove()
      if (ownStyle) style?.remove()
    },
  }
}