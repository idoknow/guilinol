/**
 * 漓尚服饰内部共享的上下文：店面货架（shop-view）和街拍局（snap/snap-view）都只通过它碰试衣台、试穿草稿和钱包，
 * 不直接改别的系统的状态。
 */
import type {EquippedOutfit} from '../game/catalog'
import type {ShopTriggerDef} from '../game/shops'
import type {FittingMood} from '../walk/fitting-stage'

export type BoutiqueCloseReason = 'user' | 'esc' | 'fly' | 'teleport' | 'testride'

/** 试衣台一侧给的钩子（walk/shop-hooks.ts 实现）；缺哪个就静默跳过对应表现，不影响买卖。 */
export interface BoutiqueHooks {
  onBeforeOpen?: (shop: ShopTriggerDef | null, mode: 'shop', stageEl: HTMLElement) => void
  onAfterClose?: (shopId: string, reason: BoutiqueCloseReason) => void
  onOrbitDrag?: (dx: number, dy: number) => void
  onOrbitZoom?: (delta: number) => void
  onStageTabChange?: (tab: string) => void
  onViewPreset?: (preset: 'front' | 'back' | 'reset') => void
  onPreviewOutfit?: (equipped: EquippedOutfit) => void
  onPreviewRollback?: (equipped: EquippedOutfit) => void
  /** 先在试衣台把这身衣服的着色器编好，换装时不卡帧。 */
  onWarmOutfit?: (equipped: EquippedOutfit) => Promise<void>
  onStageMood?: (mood: FittingMood | null) => void
  onStageKick?: (strength: number) => void
  /** 下一帧画完后把画布交给 cb；试衣台没开返回 false。 */
  onStageCapture?: (cb: (canvas: HTMLCanvasElement) => void) => boolean
}

export type BoutiqueMode = 'shop' | 'snap'

export interface BoutiqueCtx {
  readonly root: HTMLElement
  readonly stage: HTMLElement
  readonly hooks: BoutiqueHooks
  shopId(): string
  /** 已存档的穿着 */
  real(): EquippedOutfit
  /** 试穿中的草稿（关店回滚） */
  draft(): EquippedOutfit
  /** 换上草稿：先预编译再上身，同一时刻只认最后一次。返回是否真的换上了。 */
  tryOn(next: EquippedOutfit): Promise<boolean>
  /** 只预编译，不上身（悬停、候选刚出来时用）。 */
  warm(next: EquippedOutfit): void
  owns(itemId: string): boolean
  setMode(mode: BoutiqueMode): void
  close(reason?: BoutiqueCloseReason): void
}
