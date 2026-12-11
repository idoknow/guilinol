/**
 * 惊声尖叫 · UI（L2 · DOM + 2D Canvas，零 WebGL DC、零新增动画循环）。
 *
 * - 乘坐 HUD：右上珐琅小牌（dB / G / 连击得分）+ 底部克制节奏带（prep 三档票匾 / 压浪共振条 / 破空红金圆环），
 *   全部节点只建一次，setRideHud 增量改文本与 transform。
 * - captureHighMoment：addFrameTap 在 renderer.render 刚结束的同一任务里抓帧（450ms 超时兜底返回 null）。
 * - 明信片：720×980 纯 2D 合成，实拍缺失时程序化绘制复古版画风桂林喀斯特 + 大摆锤剪影，永不出黑图。
 * - 出口照相屋：单屏三切页模态（高光冲印 / 星轨工坊 / 我的战绩），Esc / 遮罩关闭，Node 下全部空转。
 * - 样式只用笑满天「珐琅灯牌」令牌（--mld-*，带兜底值），自带 <style>，dispose 一并摘掉。
 */
import { addFrameTap } from '../../../../gear/frame-tap.ts'
import { sayText } from '../../../touch/say.ts'
import {
  FRAME_STYLES,
  GILD_COST,
  SCREAM_ACHIEVEMENTS,
  TICKET_TIERS,
  TICKET_TIER_IDS,
  TRAIL_IDS,
  TRAIL_SKINS,
} from './gameplay.ts'
import { claimKeys } from '../../../keys.ts'
import type {
  PostcardRecord,
  RideSummary,
  ScreamAchievementId,
  ScreamProfile,
  ScreamSnapshot,
  TicketTierId,
  TrailId,
} from './gameplay.ts'

export interface ScreamUiCallbacks {
  onUpgradeTier(tier: TicketTierId): void
  onPressAction(): void
  onEquipTrail(trail: TrailId): void
  onUnlockTrail(trail: TrailId): void
  onGildPostcard(serial: string): void
  onCloseModal(): void
  /** 零黑屏实时 WebGL 抓帧钩子（挂接 fx.requestFrameCapture，在主屏幕 render 末尾 present 前拷出真实 3D 画面）。 */
  onRequestFrameCapture?(cb: (canvas: HTMLCanvasElement) => void): void
}

export interface ScreamUi {
  readonly modalOpen: boolean
  captureHighMoment(): Promise<string | null>
  flashShutter(): void
  setRideHud(snap: ScreamSnapshot | null, balance: number, streak: number): void
  openSummary(summary: RideSummary, photoUrl: string | null, profile: ScreamProfile, balance: number): void
  openPhotoBooth(profile: ScreamProfile, balance: number, latestPhotoUrl: string | null): void
  refreshModal(profile: ScreamProfile, balance: number): void
  closeModal(): void
  dispose(): void
}

// ── 令牌与常量 ────────────────────────────────────────────────────────────

const NAVY = '#1c2b55'
const CREAM = '#f7edd5'
const RED = '#cf3a2b'
const MUSTARD = '#e8aa36'
const BRASS = '#cfa14a'
const BULB = '#ffe6a0'
const TEAL = '#1e8b80'
const INK = '#141d3a'
const NUM_FONT = `Rockwell, 'Rockwell Nova', 'Roboto Slab', Georgia, serif`
const DISP_FONT = `'Songti SC', 'STSong', 'Noto Serif SC', Georgia, serif`
const BODY_FONT = `'PingFang SC', 'Hiragino Sans GB', sans-serif`

const CARD_W = 720
const CARD_H = 980
const PHOTO_X = 26
const PHOTO_Y = 26
const PHOTO_W = CARD_W - 52
const PHOTO_H = 596
const APEX_R = 40
const APEX_C = 2 * Math.PI * APEX_R

const STYLE_ID = 'mld-scream-ui-style'

/** 确定性伪随机（胶片颗粒 / 版画山形 / 印章斑驳），模拟外视觉也保持零 全局随机数。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const fmtInt = (n: number): string => Math.round(n).toLocaleString('en-US')

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// ── CSS ──────────────────────────────────────────────────────────────────

const CSS = `
.sc-ui{position:fixed;inset:0;z-index:120;pointer-events:none;
  --sc-navy:var(--mld-navy,${NAVY});--sc-cream:var(--mld-cream,${CREAM});--sc-red:var(--mld-red,${RED});
  --sc-mustard:var(--mld-mustard,${MUSTARD});--sc-brass:var(--mld-brass,${BRASS});--sc-bulb:var(--mld-bulb,${BULB});
  --sc-teal:var(--mld-teal,${TEAL});--sc-ink:${INK};--sc-paper:#f7f1e5;
  --sc-num:var(--mld-num,${NUM_FONT});--sc-disp:var(--mld-disp,${DISP_FONT});
  --sc-rivets:var(--mld-rivets,
    radial-gradient(circle 2.5px at 9px 9px,var(--sc-brass) 97%,transparent),
    radial-gradient(circle 2.5px at calc(100% - 9px) 9px,var(--sc-brass) 97%,transparent),
    radial-gradient(circle 2.5px at 9px calc(100% - 9px),var(--sc-brass) 97%,transparent),
    radial-gradient(circle 2.5px at calc(100% - 9px) calc(100% - 9px),var(--sc-brass) 97%,transparent));
  font-family:var(--mld-body,${BODY_FONT});}
.sc-ui [hidden]{display:none!important}
.sc-plate{position:absolute;top:calc(var(--mld-map,154px) + 76px + env(safe-area-inset-top));right:calc(14px + env(safe-area-inset-right));
  min-width:138px;padding:10px 13px 9px;border-radius:10px;text-align:right;color:var(--sc-cream);
  background:var(--sc-rivets),var(--sc-navy);
  box-shadow:inset 0 0 0 1.5px var(--sc-cream),0 6px 18px rgba(10,16,38,.35);}
.sc-plate[data-fever="1"]{box-shadow:inset 0 0 0 1.5px var(--sc-bulb),0 0 0 3px rgba(207,161,74,.55),
  0 0 22px rgba(255,230,160,.45),0 6px 18px rgba(10,16,38,.35);}
.sc-plate__line{display:flex;align-items:baseline;justify-content:flex-end;gap:5px;line-height:1;}
.sc-plate__line + .sc-plate__line{margin-top:6px;padding-top:6px;border-top:1px dashed rgba(247,237,213,.3);}
.sc-plate b{font:700 25px/1 var(--sc-num);font-variant-numeric:tabular-nums;color:var(--sc-bulb);}
.sc-plate i{font:600 11px/1 var(--sc-num);font-style:normal;letter-spacing:.06em;color:rgba(247,237,213,.75);}
.sc-plate__score b{font-size:17px;color:var(--sc-cream);}
.sc-plate__score em{font:700 17px/1 var(--sc-num);font-style:normal;color:var(--sc-mustard);}
.sc-strip{position:absolute;left:50%;bottom:calc(132px + env(safe-area-inset-bottom));transform:translateX(-50%);
  display:flex;flex-direction:column;align-items:center;gap:9px;width:min(560px,92vw);}
.sc-tiers{display:flex;gap:8px;align-items:stretch;justify-content:center;pointer-events:auto;flex-wrap:wrap;}
.sc-tier{display:flex;flex-direction:column;align-items:center;gap:3px;min-width:104px;min-height:44px;
  padding:7px 12px;border:0;border-radius:9px;cursor:pointer;color:var(--sc-cream);
  background:var(--sc-rivets),var(--sc-navy);box-shadow:inset 0 0 0 1.5px var(--sc-cream),0 4px 12px rgba(10,16,38,.3);
  font-family:inherit;touch-action:manipulation;}
.sc-tier strong{font:700 13px/1 var(--sc-disp);letter-spacing:.05em;}
.sc-tier span{font:600 11px/1 var(--sc-num);color:rgba(247,237,213,.8);font-variant-numeric:tabular-nums;}
.sc-tier[data-on="1"]{background:var(--sc-mustard);color:var(--sc-ink);
  box-shadow:inset 0 0 0 1.5px var(--sc-ink),0 4px 12px rgba(10,16,38,.3);}
.sc-tier[data-on="1"] span{color:rgba(20,29,58,.75);}
.sc-tier:disabled{opacity:.45;cursor:default;}
.sc-tier[data-poor="1"]{opacity:.68;}
.sc-balance{align-self:center;padding:6px 10px;border-radius:8px;background:rgba(28,43,85,.85);
  color:var(--sc-bulb);font:700 12px/1 var(--sc-num);font-variant-numeric:tabular-nums;
  box-shadow:inset 0 0 0 1px rgba(247,237,213,.4);}
.sc-res{display:flex;flex-direction:column;align-items:center;gap:5px;width:min(360px,80vw);}
.sc-res__hint{font:600 11px/1 var(--sc-num);letter-spacing:.14em;color:rgba(247,237,213,.85);
  text-shadow:0 1px 4px rgba(10,16,38,.6);}
.sc-res__bar{width:100%;height:7px;border-radius:4px;background:rgba(28,43,85,.85);overflow:hidden;
  box-shadow:inset 0 0 0 1.5px var(--sc-cream),0 3px 10px rgba(10,16,38,.3);}
.sc-res__fill{height:100%;width:100%;border-radius:3px;transform-origin:left center;transform:scaleX(0);
  background:linear-gradient(90deg,var(--sc-teal),var(--sc-mustard) 65%,var(--sc-red));}
.sc-apex{position:relative;width:96px;height:96px;border:0;border-radius:50%;cursor:pointer;pointer-events:auto;
  background:radial-gradient(circle at 50% 38%,#e04a37,var(--sc-red) 70%);color:var(--sc-bulb);
  box-shadow:inset 0 0 0 2px var(--sc-bulb),0 0 0 3px rgba(207,161,74,.6),0 6px 20px rgba(10,16,38,.45);
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;
  font-family:inherit;touch-action:manipulation;animation:sc-apex-in .16s ease-out both;}
.sc-apex svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg);}
.sc-apex__ring{fill:none;stroke:var(--sc-bulb);stroke-width:4;stroke-linecap:round;}
.sc-apex strong{font:700 14px/1.15 var(--sc-disp);letter-spacing:.08em;}
.sc-apex .sc-key{font:700 12px/1 var(--sc-num);padding:2px 7px;border-radius:4px;
  background:rgba(20,29,58,.35);box-shadow:inset 0 0 0 1px rgba(255,230,160,.6);}
@keyframes sc-apex-in{from{transform:scale(.7);opacity:0}to{transform:scale(1);opacity:1}}
.sc-judge{position:absolute;left:50%;bottom:calc(258px + env(safe-area-inset-bottom));transform:translateX(-50%);
  padding:8px 18px;border-radius:9px;background:var(--sc-rivets),var(--sc-navy);color:var(--sc-bulb);
  box-shadow:inset 0 0 0 1.5px var(--sc-brass),0 6px 18px rgba(10,16,38,.4);
  font:700 19px/1 var(--sc-num);letter-spacing:.05em;white-space:nowrap;opacity:0;}
.sc-judge[data-kind="fever"]{color:var(--sc-mustard);box-shadow:inset 0 0 0 1.5px var(--sc-mustard),0 0 24px rgba(232,170,54,.5);}
.sc-judge.on{animation:sc-judge .6s ease-out both;}
@keyframes sc-judge{0%{opacity:0;transform:translateX(-50%) translateY(10px) scale(.88)}
  18%{opacity:1;transform:translateX(-50%) translateY(0) scale(1.04)}
  30%{transform:translateX(-50%) scale(1)}80%{opacity:1}100%{opacity:0;transform:translateX(-50%) translateY(-8px)}}
.sc-flash{position:absolute;inset:0;background:#fff;opacity:0;}
.sc-flash.on{animation:sc-flash .18s linear both;}
@keyframes sc-flash{0%{opacity:.92}100%{opacity:0}}
.sc-modal{position:absolute;inset:0;display:grid;place-items:center;pointer-events:auto;}
.sc-scrim{position:absolute;inset:0;background:rgba(10,16,36,.84);}
.sc-card{position:relative;display:flex;flex-direction:column;width:min(920px,94vw);
  max-height:min(740px,calc(100dvh - 32px));border-radius:14px;border:2px solid var(--sc-navy);
  background:var(--sc-paper);color:var(--sc-ink);overflow:hidden;
  box-shadow:0 24px 64px rgba(8,12,30,.5);animation:sc-card-in .22s ease-out both;}
@keyframes sc-card-in{from{transform:translateY(14px) scale(.97);opacity:0}to{transform:none;opacity:1}}
.sc-card__head{display:flex;align-items:center;gap:2px;padding:9px 12px;flex:none;
  background:var(--sc-rivets),var(--sc-navy);color:var(--sc-cream);}
.sc-tab{border:0;background:none;cursor:pointer;padding:9px 14px;border-radius:7px;min-height:42px;
  color:rgba(247,237,213,.65);font:700 14px/1 var(--sc-disp);letter-spacing:.08em;font-family:var(--sc-disp);
  touch-action:manipulation;}
.sc-tab[data-on="1"]{color:var(--sc-bulb);box-shadow:inset 0 -3px var(--sc-mustard);}
.sc-card__bal{margin-left:auto;padding-right:8px;font:700 13px/1 var(--sc-num);color:var(--sc-bulb);
  font-variant-numeric:tabular-nums;white-space:nowrap;}
.sc-x{width:44px;height:44px;flex:none;border:0;border-radius:8px;cursor:pointer;display:grid;place-items:center;
  background:none;color:var(--sc-cream);touch-action:manipulation;}
.sc-x:hover{background:rgba(247,237,213,.14);}
.sc-body{flex:1;min-height:0;overflow:hidden;padding:14px 16px;}
.sc-print{display:flex;gap:18px;align-items:center;height:100%;min-height:0;}
.sc-print__stage{flex:1;min-width:0;min-height:0;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;}
.sc-print__stage canvas{display:block;max-width:100%;max-height:calc(min(740px,100dvh - 32px) - 96px);width:auto;height:auto;border-radius:6px;box-shadow:0 10px 30px rgba(20,29,58,.28);}
.sc-empty{margin:auto;font:600 15px/1.6 var(--sc-disp);color:rgba(20,29,58,.6);text-align:center;}
.sc-side{width:236px;flex:none;display:flex;flex-direction:column;gap:10px;}
.sc-rank{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;
  background:var(--sc-rivets),var(--sc-navy);color:var(--sc-cream);box-shadow:inset 0 0 0 1.5px var(--sc-cream);}
.sc-rank b{font:700 30px/1 var(--sc-num);color:var(--sc-bulb);}
.sc-rank[data-rank="SSR"] b{color:var(--sc-mustard);text-shadow:0 0 12px rgba(232,170,54,.6);}
.sc-rank[data-rank="SR"] b{color:#ff8d7a;}
.sc-rank span{font:600 12px/1.4 var(--sc-disp);color:rgba(247,237,213,.85);}
.sc-gain{padding:9px 12px;border-radius:9px;background:rgba(30,139,128,.12);
  box-shadow:inset 0 0 0 1.5px rgba(30,139,128,.45);font:700 14px/1.5 var(--sc-num);color:#14655d;
  font-variant-numeric:tabular-nums;}
.sc-gain small{display:block;font:500 11px/1.4 ${BODY_FONT};color:rgba(20,29,58,.6);}
.sc-btn{display:flex;align-items:center;justify-content:center;gap:8px;min-height:46px;padding:10px 14px;
  border:0;border-radius:10px;cursor:pointer;font:700 14px/1.2 var(--sc-disp);letter-spacing:.06em;
  background:var(--sc-rivets),var(--sc-navy);color:var(--sc-cream);
  box-shadow:inset 0 0 0 1.5px var(--sc-cream),0 4px 12px rgba(10,16,38,.22);
  font-family:var(--sc-disp);touch-action:manipulation;}
.sc-btn svg{flex:none;}
.sc-btn--gold{background:var(--sc-mustard);color:var(--sc-ink);box-shadow:inset 0 0 0 1.5px var(--sc-ink),0 4px 12px rgba(10,16,38,.22);}
.sc-btn--ghost{background:none;color:var(--sc-navy);box-shadow:inset 0 0 0 1.5px var(--sc-navy);}
.sc-btn:disabled{opacity:.45;cursor:default;}
.sc-side__note{margin-top:auto;font:500 11px/1.6 ${BODY_FONT};color:rgba(20,29,58,.55);}
.sc-trails{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;}
.sc-trail{display:flex;flex-direction:column;gap:7px;padding:11px;border:1.5px solid rgba(28,43,85,.3);
  border-radius:11px;background:#fffdf6;cursor:pointer;text-align:left;font-family:inherit;
  color:var(--sc-ink);touch-action:manipulation;min-height:118px;}
.sc-trail__silk{height:32px;border-radius:6px;box-shadow:inset 0 0 0 1px rgba(20,29,58,.15);}
.sc-trail strong{font:700 14px/1 var(--sc-disp);letter-spacing:.05em;}
.sc-trail span{font:500 11px/1.45 ${BODY_FONT};color:rgba(20,29,58,.6);}
.sc-trail em{margin-top:auto;font:700 12px/1 var(--sc-num);font-style:normal;color:var(--sc-teal);}
.sc-trail[data-state="equipped"]{border-color:var(--sc-mustard);box-shadow:0 0 0 2px var(--sc-mustard);}
.sc-trail[data-state="equipped"] em{color:#a06a14;}
.sc-trail[data-state="locked"] em{color:var(--sc-red);}
.sc-trail[data-state="locked"][data-poor="1"]{opacity:.6;}
.sc-stats{display:flex;flex-direction:column;gap:14px;}
.sc-statrow{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;}
.sc-stat{padding:10px 12px;border-radius:10px;background:var(--sc-rivets),var(--sc-navy);color:var(--sc-cream);
  box-shadow:inset 0 0 0 1.5px var(--sc-cream);}
.sc-stat b{display:block;font:700 22px/1.1 var(--sc-num);color:var(--sc-bulb);font-variant-numeric:tabular-nums;}
.sc-stat span{font:600 11px/1 var(--sc-disp);letter-spacing:.08em;color:rgba(247,237,213,.75);}
.sc-sect{font:700 13px/1 var(--sc-disp);letter-spacing:.12em;color:var(--sc-navy);
  padding-bottom:6px;border-bottom:1.5px dashed rgba(28,43,85,.3);}
.sc-achs{display:flex;flex-wrap:wrap;gap:6px;}
.sc-ach{padding:6px 10px;border-radius:7px;font:600 12px/1 var(--sc-disp);letter-spacing:.04em;
  border:1.5px dashed rgba(28,43,85,.3);color:rgba(20,29,58,.4);}
.sc-ach[data-got="1"]{border:1.5px solid rgba(207,58,43,.7);color:var(--sc-red);background:rgba(207,58,43,.06);
  transform:rotate(-1.2deg);}
.sc-gal{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;}
.sc-galcard{display:flex;flex-direction:column;gap:5px;padding:9px;border:1.5px solid rgba(28,43,85,.3);
  border-radius:9px;background:#fffdf6;cursor:pointer;font-family:inherit;color:var(--sc-ink);
  text-align:left;touch-action:manipulation;}
.sc-galcard i{height:14px;border-radius:4px;box-shadow:inset 0 0 0 1px rgba(20,29,58,.12);}
.sc-galcard b{font:700 15px/1 var(--sc-num);font-variant-numeric:tabular-nums;}
.sc-galcard span{font:500 10px/1.3 ${BODY_FONT};color:rgba(20,29,58,.55);}
.sc-galcard em{font:700 10px/1 var(--sc-num);font-style:normal;color:#a06a14;}
.sc-galcard[data-on="1"]{border-color:var(--sc-mustard);box-shadow:0 0 0 2px var(--sc-mustard);}
html[data-input-mode="touch"] .sc-key{display:none;}
html[data-input-mode="touch"] .sc-apex{width:104px;height:104px;}
@media (max-width:760px){
  .sc-card{max-height:calc(100dvh - 20px);}
  .sc-body{overflow:hidden;padding:10px 12px;}
  .sc-print{flex-direction:column;gap:8px;min-height:0;}
  .sc-print__stage{flex:1;min-height:0;}
  .sc-print__stage canvas{max-height:42dvh;width:auto;height:auto;}
  .sc-side{width:100%;gap:6px;}
  .sc-rank{padding:7px 10px;}
  .sc-rank b{font-size:22px;}
  .sc-gain{padding:6px 10px;font-size:12px;}
  .sc-btn{min-height:42px;padding:7px 10px;font-size:13px;}
  .sc-side__note{display:none;}
  .sc-trails{grid-template-columns:repeat(2,1fr);gap:7px;}
  .sc-trail{padding:7px 8px;gap:4px;min-height:0;}
  .sc-trail__silk{height:18px;}
  .sc-trail strong{font-size:12px;}
  .sc-trail span{display:none;}
  .sc-stats{gap:8px;}
  .sc-statrow{grid-template-columns:repeat(4,1fr);gap:5px;}
  .sc-stat{padding:6px 6px;}
  .sc-stat b{font-size:14px;}
  .sc-stat span{font-size:10px;}
  .sc-ach{padding:4px 7px;font-size:10px;}
  .sc-gal{grid-template-columns:repeat(3,1fr);gap:6px;}
  .sc-galcard{padding:6px;}
  .sc-plate{top:calc(var(--mld-map,112px) + 70px + env(safe-area-inset-top));min-width:118px;padding:8px 10px;}
  .sc-plate b{font-size:21px;}
}
`

// ── 复古版画兜底插画：桂林喀斯特 + 大摆锤剪影 ─────────────────────────────

function karstLayer(
  ctx: CanvasRenderingContext2D,
  x: number,
  w: number,
  bottom: number,
  baseY: number,
  hMin: number,
  hMax: number,
  color: string,
  rnd: () => number,
): void {
  ctx.beginPath()
  ctx.moveTo(x, bottom)
  ctx.lineTo(x, baseY)
  let px = x
  while (px < x + w) {
    const tw = 46 + rnd() * 96
    const ht = hMin + rnd() * (hMax - hMin)
    ctx.quadraticCurveTo(px + tw / 2, baseY - ht * 2, px + tw, baseY - rnd() * 10)
    px += tw
  }
  ctx.lineTo(x + w, bottom)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  night: boolean,
  seed: number,
): void {
  const rnd = lcg(seed)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  const sky = ctx.createLinearGradient(0, y, 0, y + h * 0.75)
  if (night) {
    sky.addColorStop(0, '#0d1530')
    sky.addColorStop(0.62, NAVY)
    sky.addColorStop(1, '#3a4f78')
  } else {
    sky.addColorStop(0, NAVY)
    sky.addColorStop(0.5, '#8a4a3c')
    sky.addColorStop(0.82, MUSTARD)
    sky.addColorStop(1, '#f2c46a')
  }
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)

  if (night) {
    for (let i = 0; i < 110; i++) {
      const sx = x + rnd() * w
      const sy = y + rnd() * h * 0.55
      ctx.fillStyle = `rgba(247,237,213,${0.25 + rnd() * 0.6})`
      const r = rnd() < 0.12 ? 2 : 1
      ctx.fillRect(sx, sy, r, r)
    }
    ctx.fillStyle = CREAM
    ctx.beginPath()
    ctx.arc(x + w * 0.79, y + h * 0.18, 26, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#16224a'
    ctx.beginPath()
    ctx.arc(x + w * 0.79 + 11, y + h * 0.18 - 7, 23, 0, Math.PI * 2)
    ctx.fill()
  } else {
    const sunX = x + w * 0.3
    const sunY = y + h * 0.5
    ctx.fillStyle = '#f6c95e'
    ctx.beginPath()
    ctx.arc(sunX, sunY, 56, 0, Math.PI * 2)
    ctx.fill()
    // 版画横刻线切太阳
    ctx.fillStyle = 'rgba(138,74,60,0.85)'
    for (let i = 0; i < 5; i++) {
      const ly = sunY + 6 + i * 11
      ctx.fillRect(sunX - 60, ly, 120, 2.4 + i * 0.8)
    }
    ctx.strokeStyle = 'rgba(20,29,58,0.6)'
    ctx.lineWidth = 1.6
    for (let i = 0; i < 3; i++) {
      const bx = x + w * (0.14 + rnd() * 0.3)
      const by = y + h * (0.14 + rnd() * 0.16)
      ctx.beginPath()
      ctx.moveTo(bx - 7, by)
      ctx.quadraticCurveTo(bx - 2, by - 5, bx, by)
      ctx.quadraticCurveTo(bx + 2, by - 5, bx + 7, by)
      ctx.stroke()
    }
  }

  // 天空细刻线（木版肌理）
  ctx.strokeStyle = night ? 'rgba(247,237,213,0.05)' : 'rgba(247,237,213,0.08)'
  ctx.lineWidth = 1
  for (let i = 0; i < 26; i++) {
    const ly = y + (i / 26) * h * 0.72
    ctx.beginPath()
    ctx.moveTo(x, ly)
    ctx.lineTo(x + w, ly)
    ctx.stroke()
  }

  const riverY = y + h * 0.74
  karstLayer(ctx, x, w, riverY + 4, y + h * 0.6, 46, 108, night ? '#26365e' : '#5d8791', rnd)
  karstLayer(ctx, x, w, riverY + 4, y + h * 0.66, 70, 150, night ? '#1b2a4d' : '#2f6b64', rnd)
  karstLayer(ctx, x, w, riverY + 4, y + h * 0.73, 90, 190, night ? '#111b3a' : '#1f3a44', rnd)

  const river = ctx.createLinearGradient(0, riverY, 0, y + h)
  river.addColorStop(0, night ? '#101a38' : '#22424c')
  river.addColorStop(1, night ? '#0a1128' : '#14262e')
  ctx.fillStyle = river
  ctx.fillRect(x, riverY, w, y + h - riverY)
  const glowX = night ? x + w * 0.79 : x + w * 0.3
  for (let i = 0; i < 14; i++) {
    const ly = riverY + 6 + i * ((y + h - riverY - 10) / 14)
    const lw = 26 + rnd() * 60
    ctx.fillStyle = night ? `rgba(247,237,213,${0.28 - i * 0.016})` : `rgba(246,201,94,${0.4 - i * 0.024})`
    ctx.fillRect(glowX - lw / 2 + (rnd() - 0.5) * 18, ly, lw, 2)
  }

  // 大摆锤剪影：A 字架 + 摆臂 + 座环灯珠
  const pivotX = x + w * 0.66
  const pivotY = y + h * 0.16
  const armLen = h * 0.42
  const a = -0.62
  const endX = pivotX + Math.sin(a) * armLen
  const endY = pivotY + Math.cos(a) * armLen
  ctx.strokeStyle = '#0e1630'
  ctx.lineWidth = 9
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(pivotX - 64, riverY + 2)
  ctx.lineTo(pivotX, pivotY)
  ctx.lineTo(pivotX + 64, riverY + 2)
  ctx.stroke()
  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.moveTo(pivotX, pivotY)
  ctx.lineTo(endX, endY)
  ctx.stroke()
  ctx.fillStyle = '#0e1630'
  ctx.beginPath()
  ctx.arc(endX, endY, 38, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = BRASS
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.arc(endX, endY, 38, 0, Math.PI * 2)
  ctx.stroke()
  for (let k = 0; k < 12; k++) {
    const ga = (k / 12) * Math.PI * 2
    ctx.fillStyle = k % 3 === 0 ? BULB : MUSTARD
    ctx.beginPath()
    ctx.arc(endX + Math.cos(ga) * 38, endY + Math.sin(ga) * 38, 2.6, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#0e1630'
  ctx.beginPath()
  ctx.arc(pivotX, pivotY, 9, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = RED
  ctx.beginPath()
  ctx.moveTo(pivotX, pivotY - 9)
  ctx.lineTo(pivotX + 20, pivotY - 15)
  ctx.lineTo(pivotX, pivotY - 21)
  ctx.closePath()
  ctx.fill()

  // 颗粒
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(247,237,213,0.05)' : 'rgba(10,14,30,0.06)'
    ctx.fillRect(x + rnd() * w, y + rnd() * h, 1.4, 1.4)
  }
  ctx.restore()
}

// ── 明信片合成 ────────────────────────────────────────────────────────────

function drawStamp(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, day: string): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-11 * Math.PI) / 180)
  const red = 'rgba(182,42,38,0.88)'
  const redSoft = 'rgba(182,42,38,0.7)'
  const teeth = 36
  ctx.beginPath()
  for (let i = 0; i <= teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2
    const r = i % 2 === 0 ? radius : radius - 4.5
    const px = Math.cos(a) * r
    const py = Math.sin(a) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.strokeStyle = red
  ctx.lineWidth = 2.2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 9, 0, Math.PI * 2)
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, radius - 16, 0, Math.PI * 2)
  ctx.lineWidth = 1.4
  ctx.strokeStyle = redSoft
  ctx.stroke()
  ctx.beginPath()
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5
    const r = k % 2 === 0 ? 11 : 4.6
    const px = Math.cos(a) * r
    const py = -34 + Math.sin(a) * r
    if (k === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = red
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = red
  ctx.font = `700 19px ${DISP_FONT}`
  ctx.fillText('兴安笑满天', 0, -4)
  ctx.font = `700 16px ${DISP_FONT}`
  ctx.fillText('惊声尖叫', 0, 18)
  ctx.fillStyle = redSoft
  ctx.font = `600 12px ${BODY_FONT}`
  ctx.fillText(`${day.replace(/-/g, '·')} 破空印`, 0, 40)
  const rnd = lcg(200512)
  ctx.fillStyle = 'rgba(247,241,229,0.42)'
  for (let i = 0; i < 150; i++) {
    const ang = rnd() * Math.PI * 2
    const rr2 = Math.sqrt(rnd()) * radius
    ctx.fillRect(Math.cos(ang) * rr2, Math.sin(ang) * rr2, 2.2, 2.2)
  }
  ctx.restore()
}

function foilStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.beginPath()
  for (let k = 0; k < 8; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 4
    const rad = k % 2 === 0 ? r : r * 0.36
    const px = cx + Math.cos(a) * rad
    const py = cy + Math.sin(a) * rad
    if (k === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW) {
      lines.push(line)
      line = ch
      if (lines.length === maxLines) {
        lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…'
        return lines
      }
    } else {
      line += ch
    }
  }
  if (line) lines.push(line)
  return lines.slice(0, maxLines)
}

function serialNo(serial: string): string {
  const digits = serial.replace(/\D/g, '')
  return `NO.${digits.slice(-6).padStart(6, '0')}`
}

function drawPostcard(canvas: HTMLCanvasElement, rec: PostcardRecord, photo: HTMLImageElement | null): void {
  canvas.width = CARD_W
  canvas.height = CARD_H
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const frame = FRAME_STYLES[rec.frame]
  const seed = Number(rec.serial.replace(/\D/g, '').slice(-8) || '20051224')

  ctx.fillStyle = frame.paper
  ctx.fillRect(0, 0, CARD_W, CARD_H)

  // 上半部画面
  ctx.save()
  ctx.beginPath()
  ctx.rect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  ctx.clip()
  if (photo && photo.naturalWidth > 0) {
    const scale = Math.max(PHOTO_W / photo.naturalWidth, PHOTO_H / photo.naturalHeight)
    const sw = PHOTO_W / scale
    const sh = PHOTO_H / scale
    ctx.drawImage(
      photo,
      (photo.naturalWidth - sw) / 2,
      (photo.naturalHeight - sh) / 2,
      sw,
      sh,
      PHOTO_X,
      PHOTO_Y,
      PHOTO_W,
      PHOTO_H,
    )
  } else {
    drawScene(ctx, PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H, rec.night, seed)
  }
  // 富士胶片调色：暖罩 + 青影 + 暗角 + 微颗粒
  ctx.fillStyle = 'rgba(232,170,54,0.09)'
  ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  const grade = ctx.createLinearGradient(0, PHOTO_Y, 0, PHOTO_Y + PHOTO_H)
  grade.addColorStop(0, 'rgba(30,139,128,0.12)')
  grade.addColorStop(0.5, 'rgba(0,0,0,0)')
  grade.addColorStop(1, 'rgba(207,58,43,0.1)')
  ctx.fillStyle = grade
  ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  const vig = ctx.createRadialGradient(
    PHOTO_X + PHOTO_W / 2, PHOTO_Y + PHOTO_H / 2, PHOTO_H * 0.34,
    PHOTO_X + PHOTO_W / 2, PHOTO_Y + PHOTO_H / 2, PHOTO_H * 0.82,
  )
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(12,16,34,0.34)')
  ctx.fillStyle = vig
  ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  const rnd = lcg(seed + 7)
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(247,237,213,0.06)' : 'rgba(10,14,30,0.07)'
    ctx.fillRect(PHOTO_X + rnd() * PHOTO_W, PHOTO_Y + rnd() * PHOTO_H, 1.3, 1.3)
  }
  ctx.restore()

  // 相框边纹
  ctx.strokeStyle = frame.edge
  ctx.lineWidth = 3
  ctx.strokeRect(PHOTO_X - 5, PHOTO_Y - 5, PHOTO_W + 10, PHOTO_H + 10)
  ctx.strokeStyle = frame.accent
  ctx.lineWidth = 1.4
  ctx.strokeRect(PHOTO_X - 11, PHOTO_Y - 11, PHOTO_W + 22, PHOTO_H + 22)
  if (rec.gilded) {
    ctx.strokeStyle = BRASS
    ctx.lineWidth = 4
    ctx.strokeRect(PHOTO_X - 15, PHOTO_Y - 15, PHOTO_W + 30, PHOTO_H + 30)
    for (const [sx, sy] of [
      [PHOTO_X - 15, PHOTO_Y - 15],
      [PHOTO_X + PHOTO_W + 15, PHOTO_Y - 15],
      [PHOTO_X - 15, PHOTO_Y + PHOTO_H + 15],
      [PHOTO_X + PHOTO_W + 15, PHOTO_Y + PHOTO_H + 15],
    ]) {
      foilStar(ctx, sx, sy, 13, MUSTARD)
      foilStar(ctx, sx, sy, 6, BULB)
    }
    const sheen = ctx.createLinearGradient(PHOTO_X, PHOTO_Y, PHOTO_X + PHOTO_W, PHOTO_Y + PHOTO_H)
    sheen.addColorStop(0.3, 'rgba(255,230,160,0)')
    sheen.addColorStop(0.5, 'rgba(255,230,160,0.14)')
    sheen.addColorStop(0.7, 'rgba(255,230,160,0)')
    ctx.fillStyle = sheen
    ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H)
  } else if (rec.frame === 'celestial' || rec.frame === 'nightstar') {
    const srnd = lcg(seed + 21)
    for (let i = 0; i < 16; i++) {
      foilStar(ctx, PHOTO_X + 14 + srnd() * (PHOTO_W - 28), PHOTO_Y + 12 + srnd() * 60, 3 + srnd() * 4, 'rgba(255,230,160,0.8)')
    }
  }

  // 左上时刻标
  const at = new Date(rec.at || Date.now())
  const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const tag = `桂林笑满天 · ${rec.day || '游园日'} ${hhmm}`
  ctx.font = `600 15px ${BODY_FONT}`
  const tagW = ctx.measureText(tag).width + 26
  ctx.fillStyle = 'rgba(28,43,85,0.88)'
  rr(ctx, PHOTO_X + 14, PHOTO_Y + 14, tagW, 32, 7)
  ctx.fill()
  ctx.strokeStyle = 'rgba(247,237,213,0.55)'
  ctx.lineWidth = 1.2
  rr(ctx, PHOTO_X + 14, PHOTO_Y + 14, tagW, 32, 7)
  ctx.stroke()
  ctx.fillStyle = CREAM
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(tag, PHOTO_X + 27, PHOTO_Y + 31)

  // 撕票齿线
  const perfY = PHOTO_Y + PHOTO_H + 26
  ctx.strokeStyle = 'rgba(28,43,85,0.4)'
  ctx.lineWidth = 1.6
  ctx.setLineDash([7, 6])
  ctx.beginPath()
  ctx.moveTo(20, perfY)
  ctx.lineTo(CARD_W - 20, perfY)
  ctx.stroke()
  ctx.setLineDash([])

  // 下半部瓷白相纸
  const py = perfY + 22
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = NAVY
  ctx.font = `700 92px ${NUM_FONT}`
  const dbText = rec.maxDb.toFixed(1)
  ctx.fillText(dbText, 46, py + 82)
  const dbW = ctx.measureText(dbText).width
  ctx.font = `700 30px ${NUM_FONT}`
  ctx.fillStyle = RED
  ctx.fillText('dB', 52 + dbW, py + 82)
  ctx.fillStyle = 'rgba(20,29,58,0.78)'
  ctx.font = `600 21px ${NUM_FONT}`
  ctx.fillText(`${rec.maxG.toFixed(1)}G · 连击 x${rec.combo} · 摘星 ${rec.stars}/6 · ${rec.rank}`, 48, py + 116)
  ctx.fillStyle = RED
  ctx.font = `700 26px ${DISP_FONT}`
  ctx.fillText(rec.title || '初试嗓子 · 入园人', 48, py + 158)
  ctx.fillStyle = 'rgba(20,29,58,0.68)'
  ctx.font = `500 16px ${BODY_FONT}`
  const quoteLines = wrapText(ctx, rec.quote || '下一嗓子，轮到你。', 430, 2)
  quoteLines.forEach((line, i) => ctx.fillText(line, 48, py + 190 + i * 25))

  drawStamp(ctx, 596, py + 130, 82, rec.day || '')

  ctx.fillStyle = BRASS
  ctx.font = `700 19px ${NUM_FONT}`
  ctx.fillText(serialNo(rec.serial), 48, CARD_H - 30)
  ctx.fillStyle = 'rgba(20,29,58,0.55)'
  ctx.font = `500 14px ${BODY_FONT}`
  ctx.fillText(` · ${frame.caption}`, 48 + ctx.measureText(serialNo(rec.serial)).width + 60, CARD_H - 30)
  if (rec.gilded) {
    ctx.fillStyle = MUSTARD
    rr(ctx, CARD_W - 176, CARD_H - 52, 130, 30, 7)
    ctx.fill()
    ctx.strokeStyle = '#8a5f16'
    ctx.lineWidth = 1.4
    rr(ctx, CARD_W - 176, CARD_H - 52, 130, 30, 7)
    ctx.stroke()
    ctx.fillStyle = INK
    ctx.font = `700 15px ${DISP_FONT}`
    ctx.textAlign = 'center'
    ctx.fillText('鎏金典藏', CARD_W - 111, CARD_H - 31)
    ctx.textAlign = 'left'
    foilStar(ctx, 40, CARD_H - 84, 8, BRASS)
    foilStar(ctx, 62, CARD_H - 96, 5, MUSTARD)
  }
}

// ── DOM 小工具 ────────────────────────────────────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = cls
  if (parent) parent.appendChild(node)
  return node
}

const textCache = new WeakMap<HTMLElement, string>()
function txt(node: HTMLElement, value: string): void {
  if (textCache.get(node) !== value) {
    textCache.set(node, value)
    node.textContent = value
  }
}

const ICON_DOWNLOAD =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v8m0 0 3-3M8 10 5 7"/><path d="M2.5 11.5v2h11v-2"/></svg>'
const ICON_X =
  '<svg width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l9 9M12 3l-9 9"/></svg>'

// ── 实现 ──────────────────────────────────────────────────────────────────

type TabId = 'print' | 'trails' | 'stats'

export function createScreamUi(cb: ScreamUiCallbacks): ScreamUi {
  if (typeof document === 'undefined') {
    return {
      modalOpen: false,
      captureHighMoment: () => Promise.resolve(null),
      flashShutter: () => {},
      setRideHud: () => {},
      openSummary: () => {},
      openPhotoBooth: () => {},
      refreshModal: () => {},
      closeModal: () => {},
      dispose: () => {},
    }
  }

  let disposed = false
  let styleEl = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!styleEl) {
    styleEl = document.createElement('style')
    styleEl.id = STYLE_ID
    styleEl.textContent = CSS
    document.head.appendChild(styleEl)
  }

  const host =
    document.querySelector<HTMLElement>('.mld-ui .mld-park') ??
    document.querySelector<HTMLElement>('.mld-ui') ??
    document.body
  const root = el('div', host === document.body ? 'sc-ui mld-ui' : 'sc-ui', host)
  const blockTouch = (node: HTMLElement): void => {
    const stop = (e: Event): void => e.stopPropagation()
    node.addEventListener('pointerdown', stop)
    node.addEventListener('touchstart', stop, { passive: true })
  }

  // HUD
  const plate = el('div', 'sc-plate', root)
  blockTouch(plate)
  plate.hidden = true
  const dbLine = el('div', 'sc-plate__line', plate)
  const dbVal = el('b', '', dbLine)
  const dbUnit = el('i', '', dbLine)
  dbUnit.textContent = 'dB'
  const gLine = el('div', 'sc-plate__line', plate)
  const gVal = el('b', '', gLine)
  const gUnit = el('i', '', gLine)
  gUnit.textContent = 'G'
  const scoreLine = el('div', 'sc-plate__line sc-plate__score', plate)
  const comboVal = el('em', '', scoreLine)
  const scoreDot = el('i', '', scoreLine)
  scoreDot.textContent = '·'
  const scoreVal = el('b', '', scoreLine)

  const strip = el('div', 'sc-strip', root)
  blockTouch(strip)
  strip.hidden = true
  const tiersRow = el('div', 'sc-tiers', strip)
  const tierBtns = new Map<TicketTierId, HTMLButtonElement>()
  const tierCostEls = new Map<TicketTierId, HTMLElement>()
  for (const id of TICKET_TIER_IDS) {
    if (id === 'standard') continue
    const tier = TICKET_TIERS[id]
    const btn = el('button', 'sc-tier', tiersRow)
    btn.type = 'button'
    const name = el('strong', '', btn)
    name.textContent = tier.name
    const cost = el('span', '', btn)
    cost.textContent = `${tier.cost} 券 · ${tier.mult}×`
    btn.addEventListener('click', () => cb.onUpgradeTier(id))
    tierBtns.set(id, btn)
    tierCostEls.set(id, cost)
  }
  const balanceChip = el('div', 'sc-balance', tiersRow)

  const resWrap = el('div', 'sc-res', strip)
  resWrap.hidden = true
  const resHint = el('div', 'sc-res__hint', resWrap)
  sayText(resHint, 'A / D 顺摆压浪')
  const resBar = el('div', 'sc-res__bar', resWrap)
  const resFill = el('div', 'sc-res__fill', resBar)

  const apexBtn = el('button', 'sc-apex', strip)
  apexBtn.type = 'button'
  apexBtn.hidden = true
  apexBtn.innerHTML =
    `<svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="${APEX_R}" fill="none" stroke="rgba(255,230,160,0.25)" stroke-width="4"/>` +
    `<circle class="sc-apex__ring" cx="48" cy="48" r="${APEX_R}" stroke-dasharray="${APEX_C}" stroke-dashoffset="0"/></svg>` +
    '<span class="sc-key">F</span><strong>破空<br>尖叫</strong>'
  const apexRing = apexBtn.querySelector('.sc-apex__ring') as SVGCircleElement
  apexBtn.addEventListener('click', () => cb.onPressAction())

  const judgeEl = el('div', 'sc-judge', root)
  const flashEl = el('div', 'sc-flash', root)
  let judgeTimer = 0
  let flashTimer = 0

  // 模态
  const modal = el('div', 'sc-modal', root)
  blockTouch(modal)
  modal.hidden = true
  const scrim = el('div', 'sc-scrim', modal)
  const card = el('div', 'sc-card', modal)
  const head = el('div', 'sc-card__head', card)
  const tabBtns = new Map<TabId, HTMLButtonElement>()
  const TAB_LABEL: Readonly<Record<TabId, string>> = {print: '高光冲印', trails: '星轨工坊', stats: '我的战绩'}
  for (const id of ['print', 'trails', 'stats'] as TabId[]) {
    const btn = el('button', 'sc-tab', head)
    btn.type = 'button'
    btn.textContent = TAB_LABEL[id]
    btn.addEventListener('click', () => {
      tab = id
      renderModal()
    })
    tabBtns.set(id, btn)
  }
  const balEl = el('div', 'sc-card__bal', head)
  const xBtn = el('button', 'sc-x', head)
  xBtn.type = 'button'
  xBtn.setAttribute('aria-label', '关闭')
  xBtn.innerHTML = ICON_X
  xBtn.addEventListener('click', () => api.closeModal())
  const body = el('div', 'sc-body', card)
  scrim.addEventListener('click', () => api.closeModal())

  // 状态
  let tab: TabId = 'print'
  let mode: 'summary' | 'booth' = 'booth'
  let profile: ScreamProfile | null = null
  let balance = 0
  let summary: RideSummary | null = null
  let activeRecord: PostcardRecord | null = null
  let drawSeq = 0
  const photoUrlBySerial = new Map<string, string>()
  const photoImgBySerial = new Map<string, HTMLImageElement>()
  let printCanvas: HTMLCanvasElement | null = null

  const hudPrev = {
    started: false,
    hits: 0,
    combo: 0,
    fever: false,
    capturePulse: 0,
  }

  function showJudge(text: string, kind: string): void {
    judgeEl.textContent = text
    judgeEl.dataset.kind = kind
    judgeEl.classList.remove('on')
    void judgeEl.offsetWidth
    judgeEl.classList.add('on')
    window.clearTimeout(judgeTimer)
    judgeTimer = window.setTimeout(() => judgeEl.classList.remove('on'), 650)
  }

  function flashShutter(): void {
    if (disposed) return
    flashEl.classList.remove('on')
    void flashEl.offsetWidth
    flashEl.classList.add('on')
    window.clearTimeout(flashTimer)
    flashTimer = window.setTimeout(() => flashEl.classList.remove('on'), 220)
  }

  function captureHighMoment(): Promise<string | null> {
    if (disposed) return Promise.resolve(null)
    return new Promise(resolve => {
      let done = false
      let off = (): void => {}
      const finish = (value: string | null): void => {
        if (done) return
        done = true
        window.clearTimeout(timer)
        off()
        resolve(value)
      }
      const grab = (canvas: HTMLCanvasElement): void => {
        try {
          const w = canvas.width
          const h = canvas.height
          if (!w || !h) {
            finish(null)
            return
          }
          const out = document.createElement('canvas')
          out.width = 640
          out.height = 480
          const ctx = out.getContext('2d')
          if (!ctx) {
            finish(null)
            return
          }
          const scale = Math.max(640 / w, 480 / h)
          const sw = 640 / scale
          const sh = 480 / scale
          ctx.drawImage(canvas, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, 640, 480)
          // 亮度探针：避免 preserveDrawingBuffer=false 意外黑帧
          const probe = document.createElement('canvas')
          probe.width = 16
          probe.height = 16
          const pctx = probe.getContext('2d')
          if (pctx) {
            pctx.drawImage(out, 0, 0, 16, 16)
            const d = pctx.getImageData(0, 0, 16, 16).data
            let maxLum = 0
            for (let i = 0; i < d.length; i += 4) maxLum = Math.max(maxLum, d[i] + d[i + 1] + d[i + 2])
            if (maxLum < 24) return
          }
          finish(out.toDataURL('image/jpeg', 0.92))
        } catch {
          finish(null)
        }
      }
      if (cb.onRequestFrameCapture) {
        cb.onRequestFrameCapture(grab)
      }
      off = addFrameTap(grab)
      const timer = window.setTimeout(() => finish(null), 600)
    })
  }

  function setRideHud(snap: ScreamSnapshot | null, wallet: number, _streak: number): void {
    if (disposed) return
    if (!snap) {
      plate.hidden = true
      strip.hidden = true
      hudPrev.started = false
      return
    }
    const phase = snap.phase
    const isPrep = phase === 'prep'
    plate.hidden = isPrep
    if (!isPrep) {
      txt(dbVal, snap.db.toFixed(1))
      txt(gVal, snap.gForce.toFixed(1))
      txt(comboVal, `x${snap.combo}`)
      txt(scoreVal, fmtInt(snap.score))
      const feverFlag = snap.fever ? '1' : '0'
      if (plate.dataset.fever !== feverFlag) plate.dataset.fever = feverFlag
    }

    if (!hudPrev.started) {
      hudPrev.started = true
      hudPrev.hits = snap.hits
      hudPrev.combo = snap.combo
      hudPrev.fever = snap.fever
      hudPrev.capturePulse = snap.capturePulse
    } else {
      if (snap.fever && !hudPrev.fever) showJudge('星河狂潮 · 2×得分', 'fever')
      else if (snap.hits > hudPrev.hits) {
        const perfect = snap.lastJudge === 'perfect'
        showJudge(perfect ? '破空 PERFECT' : '破空 GREAT', perfect ? 'perfect' : 'great')
      } else if (snap.combo > hudPrev.combo) {
        showJudge(`摘星 x${snap.combo}`, 'star')
      }
      if (snap.capturePulse > 0.9 && snap.capturePulse > hudPrev.capturePulse) flashShutter()
      hudPrev.hits = snap.hits
      hudPrev.combo = snap.combo
      hudPrev.fever = snap.fever
      hudPrev.capturePulse = snap.capturePulse
    }

    strip.hidden = phase === 'cooldown'
    tiersRow.hidden = !isPrep
    resWrap.hidden = isPrep
    if (isPrep) {
      txt(balanceChip, `持券 ${fmtInt(wallet)}`)
      const cur = TICKET_TIERS[snap.tier]
      for (const [id, btn] of tierBtns) {
        const tier = TICKET_TIERS[id]
        const on = id === snap.tier ? '1' : '0'
        if (btn.dataset.on !== on) btn.dataset.on = on
        const delta = Math.max(0, tier.cost - cur.cost)
        const costEl = tierCostEls.get(id)
        if (costEl) {
          txt(costEl, on === '1' ? `已升舱 · ${tier.mult}×` : `${delta} 券 · ${tier.mult}×`)
        }
        btn.disabled = tier.cost <= cur.cost
        btn.dataset.poor = delta > 0 && wallet < delta ? '1' : '0'
      }
      apexBtn.hidden = true
    } else {
      resFill.style.transform = `scaleX(${Math.min(1, Math.max(0, snap.resonance)).toFixed(3)})`
      const w = snap.apexWindow
      const active = !!w && w.active
      apexBtn.hidden = !active
      if (active && w) {
        apexRing.style.strokeDashoffset = (APEX_C * Math.min(1, Math.max(0, w.progress01))).toFixed(1)
      }
    }
  }

  // ── 模态渲染 ──

  function loadPhoto(rec: PostcardRecord, seq: number): void {
    const cached = photoImgBySerial.get(rec.serial)
    if (cached || !printCanvas) {
      if (cached && printCanvas) drawPostcard(printCanvas, rec, cached)
      return
    }
    const url = photoUrlBySerial.get(rec.serial)
    if (!url) return
    const img = new Image()
    img.onload = () => {
      photoImgBySerial.set(rec.serial, img)
      if (disposed || seq !== drawSeq || !printCanvas || activeRecord?.serial !== rec.serial) return
      drawPostcard(printCanvas, rec, img)
    }
    img.src = url
  }

  function renderPrint(): void {
    body.textContent = ''
    printCanvas = null
    const rec = activeRecord
    if (!rec) {
      const empty = el('div', 'sc-empty', body)
      empty.textContent = '还没有战绩 · 先去喊一嗓子'
      return
    }
    const wrap = el('div', 'sc-print', body)
    const stage = el('div', 'sc-print__stage', wrap)
    const canvas = el('canvas', '', stage)
    printCanvas = canvas
    const seq = ++drawSeq
    drawPostcard(canvas, rec, photoImgBySerial.get(rec.serial) ?? null)
    loadPhoto(rec, seq)

    const side = el('div', 'sc-side', wrap)
    const rankBox = el('div', 'sc-rank', side)
    rankBox.dataset.rank = rec.rank
    const rankB = el('b', '', rankBox)
    rankB.textContent = rec.rank
    const rankSpan = el('span', '', rankBox)
    rankSpan.textContent = rec.title || '初试嗓子 · 入园人'

    const gain = el('div', 'sc-gain', side)
    const isThisRide = summary !== null && summary.postcard.serial === rec.serial
    if (isThisRide && summary) {
      gain.textContent = `+${summary.rewardTickets} 券 · 连坐热度 x${(1 + Math.min(summary.streak, 7) * 0.02).toFixed(2)}`
      const small = el('small', '', gain)
      small.textContent = `得分 ${fmtInt(rec.score)} · 破空 ${rec.apexHits} 次 · 持券 ${fmtInt(balance)}`
    } else {
      gain.textContent = `得分 ${fmtInt(rec.score)}`
      const small = el('small', '', gain)
      small.textContent = `${rec.day} · ${TICKET_TIERS[rec.tier].name} · 持券 ${fmtInt(balance)}`
    }

    const saveBtn = el('button', 'sc-btn', side)
    saveBtn.type = 'button'
    saveBtn.innerHTML = `${ICON_DOWNLOAD}<span>保存分享图 (PNG)</span>`
    saveBtn.addEventListener('click', () => {
      if (!printCanvas) return
      try {
        const a = document.createElement('a')
        a.href = printCanvas.toDataURL('image/png')
        a.download = `mld-scream-${rec.serial}.png`
        a.click()
      } catch {
        /* 画布被污染等极端情况：静默 */
      }
    })

    const gildBtn = el('button', 'sc-btn sc-btn--gold', side)
    gildBtn.type = 'button'
    if (rec.gilded) {
      gildBtn.textContent = '已鎏金典藏'
      gildBtn.disabled = true
    } else {
      gildBtn.textContent = `${GILD_COST} 券金箔精修`
      gildBtn.disabled = balance < GILD_COST
      gildBtn.addEventListener('click', () => cb.onGildPostcard(rec.serial))
    }

    const closeBtn = el('button', 'sc-btn sc-btn--ghost', side)
    closeBtn.type = 'button'
    closeBtn.textContent = '关闭'
    closeBtn.addEventListener('click', () => api.closeModal())
  }

  function renderTrails(): void {
    body.textContent = ''
    if (!profile) return
    const grid = el('div', 'sc-trails', body)
    for (const id of TRAIL_IDS) {
      const trail = TRAIL_SKINS[id]
      const unlocked = profile.unlockedTrails.includes(id)
      const equipped = profile.equippedTrail === id
      const btn = el('button', 'sc-trail', grid)
      btn.type = 'button'
      btn.dataset.state = equipped ? 'equipped' : unlocked ? 'unlocked' : 'locked'
      if (!unlocked && trail.cost > balance) btn.dataset.poor = '1'
      const silk = el('i', 'sc-trail__silk', btn)
      silk.style.background = `linear-gradient(100deg, ${trail.colors[0]}, ${trail.colors[1]} 52%, ${trail.colors[2]})`
      const name = el('strong', '', btn)
      name.textContent = trail.name
      const hint = el('span', '', btn)
      hint.textContent = trail.unlockHint
      const state = el('em', '', btn)
      state.textContent = equipped ? '已装备' : unlocked ? '点击装备' : trail.cost > 0 ? `${trail.cost} 券解锁` : '免费达成'
      btn.addEventListener('click', () => {
        if (equipped) return
        if (unlocked) cb.onEquipTrail(id)
        else cb.onUnlockTrail(id)
      })
    }
  }

  function renderStats(): void {
    body.textContent = ''
    if (!profile) return
    const wrap = el('div', 'sc-stats', body)
    const row = el('div', 'sc-statrow', wrap)
    const stats: readonly (readonly [string, string])[] = [
      [`${profile.bestDb.toFixed(1)} dB`, '最高分贝'],
      [fmtInt(profile.totalRides), '累计乘坐'],
      [`x${(1 + Math.min(profile.streak, 7) * 0.02).toFixed(2)}`, `连坐热度 · ${profile.streak} 天`],
      [`x${profile.bestCombo}`, '最高连击'],
    ]
    for (const [value, label] of stats) {
      const box = el('div', 'sc-stat', row)
      const b = el('b', '', box)
      b.textContent = value
      const span = el('span', '', box)
      span.textContent = label
    }

    const achTitle = el('div', 'sc-sect', wrap)
    achTitle.textContent = `成就印章 ${profile.achievements.length}/${Object.keys(SCREAM_ACHIEVEMENTS).length}`
    const achs = el('div', 'sc-achs', wrap)
    for (const id of Object.keys(SCREAM_ACHIEVEMENTS) as ScreamAchievementId[]) {
      const chip = el('span', 'sc-ach', achs)
      chip.textContent = SCREAM_ACHIEVEMENTS[id].name
      chip.title = SCREAM_ACHIEVEMENTS[id].hint
      if (profile.achievements.includes(id)) chip.dataset.got = '1'
    }

    const galTitle = el('div', 'sc-sect', wrap)
    galTitle.textContent = `票根册 ${profile.gallery.length}/6`
    const gal = el('div', 'sc-gal', wrap)
    if (profile.gallery.length === 0) {
      const empty = el('div', 'sc-empty', gal)
      empty.textContent = '册子还空着'
    }
    for (const rec of profile.gallery) {
      const btn = el('button', 'sc-galcard', gal)
      btn.type = 'button'
      if (activeRecord?.serial === rec.serial) btn.dataset.on = '1'
      const silk = el('i', '', btn)
      silk.style.background = `linear-gradient(100deg, ${rec.palette[0]}, ${rec.palette[1]} 52%, ${rec.palette[2]})`
      const db = el('b', '', btn)
      db.textContent = `${rec.maxDb.toFixed(1)}`
      const meta = el('span', '', btn)
      meta.textContent = `${rec.day.slice(5)} · ${rec.rank}`
      if (rec.gilded) {
        const gild = el('em', '', btn)
        gild.textContent = '鎏金'
      }
      btn.addEventListener('click', () => {
        activeRecord = rec
        tab = 'print'
        renderModal()
      })
    }
  }

  function renderModal(): void {
    if (disposed || modal.hidden) return
    txt(balEl, `持券 ${fmtInt(balance)}`)
    for (const [id, btn] of tabBtns) {
      const on = id === tab ? '1' : '0'
      if (btn.dataset.on !== on) btn.dataset.on = on
    }
    if (tab === 'print') renderPrint()
    else if (tab === 'trails') renderTrails()
    else renderStats()
  }

  function openModal(nextMode: 'summary' | 'booth', nextTab: TabId): void {
    if (disposed) return
    mode = nextMode
    tab = nextTab
    modal.hidden = false
    renderModal()
  }

  const offKeys = claimKeys('dream.scream', { tier: 'panel', active: () => !modal.hidden, close: () => api.closeModal() })

  const api: ScreamUi = {
    get modalOpen(): boolean {
      return !disposed && !modal.hidden
    },
    captureHighMoment,
    flashShutter,
    setRideHud,
    openSummary(nextSummary, photoUrl, nextProfile, nextBalance): void {
      if (disposed) return
      summary = nextSummary
      profile = nextProfile
      balance = nextBalance
      activeRecord = nextSummary.postcard
      if (photoUrl) photoUrlBySerial.set(nextSummary.postcard.serial, photoUrl)
      openModal('summary', 'print')
    },
    openPhotoBooth(nextProfile, nextBalance, latestPhotoUrl): void {
      if (disposed) return
      summary = null
      profile = nextProfile
      balance = nextBalance
      activeRecord = nextProfile.gallery[0] ?? null
      if (latestPhotoUrl && activeRecord) photoUrlBySerial.set(activeRecord.serial, latestPhotoUrl)
      openModal('booth', activeRecord ? 'print' : 'trails')
    },
    refreshModal(nextProfile, nextBalance): void {
      if (disposed) return
      profile = nextProfile
      balance = nextBalance
      if (activeRecord) {
        activeRecord = nextProfile.gallery.find(r => r.serial === activeRecord?.serial) ?? activeRecord
      }
      renderModal()
    },
    closeModal(): void {
      if (disposed || modal.hidden) return
      modal.hidden = true
      drawSeq++
      cb.onCloseModal()
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      window.clearTimeout(judgeTimer)
      window.clearTimeout(flashTimer)
      offKeys()
      root.remove()
      document.getElementById(STYLE_ID)?.remove()
      photoImgBySerial.clear()
      photoUrlBySerial.clear()
    },
  }
  return api
}