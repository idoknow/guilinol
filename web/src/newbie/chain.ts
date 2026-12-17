/**
 * 任务链纯逻辑：给定步骤表、存档块和「这一步现在能不能做」，算出当前步、完成、跳过。
 * 不碰 DOM、不引 three.js，Node 单测直接驱动（scripts/test-newbie-tour.mjs）。
 */
import type {TourSave} from './save-block.ts'

/** 步骤：id 与玩法信号（./signals）一一对应；信号来了不论顺序都算完成，当前步只决定任务卡显示哪一步。 */
export interface ChainStep {
  id: string
  chapter: string
  /** 奖励（元），0 = 不发钱 */
  reward: number
}

/** 门控：'open' 可做；否则给一句等待原因（时间没到、要先联机……），任务链先做后面的，回头再提醒。 */
export type Gate = {open: true} | {open: false; why: string}
export type GateFn = (step: ChainStep) => Gate

const OPEN: Gate = {open: true}

export const isSettled = (save: TourSave, id: string) => save.done.includes(id) || save.skipped.includes(id)

/**
 * 当前步：表里第一个没完成、没跳过、门开着的步骤。
 * 门没开的先绕过；如果剩下的全都在等门，返回第一个等门的（界面显示等待原因）。
 */
export function currentStep<S extends ChainStep>(
  steps: readonly S[],
  save: TourSave,
  gate: GateFn = () => OPEN,
): {step: S; gate: Gate} | null {
  let waiting: {step: S; gate: Gate} | null = null
  for (const step of steps) {
    if (isSettled(save, step.id)) continue
    const g = gate(step)
    if (g.open) return {step, gate: g}
    waiting ??= {step, gate: g}
  }
  return waiting
}

/** 记完成（步骤 id 或章节奖励 `chapter.<章>`）；所有步骤都完成时整条链记 done。 */
export function withDone(save: TourSave, id: string, now: number, steps: readonly ChainStep[]): TourSave {
  if (save.done.includes(id)) return save
  const done = [...save.done, id]
  const next: TourSave = {...save, done, skipped: save.skipped.filter(s => s !== id)}
  if (steps.every(s => done.includes(s.id))) return {...next, state: 'done', stateAt: now}
  return next
}

export function withSkipped(save: TourSave, id: string): TourSave {
  if (isSettled(save, id)) return save
  return {...save, skipped: [...save.skipped, id]}
}

/** 取消跳过：从清单里点回某一步接着做。 */
export function withUnskipped(save: TourSave, id: string): TourSave {
  if (!save.skipped.includes(id)) return save
  return {...save, skipped: save.skipped.filter(s => s !== id)}
}

export function withState(save: TourSave, state: TourSave['state'], now: number): TourSave {
  if (save.state === state) return save
  return {...save, state, stateAt: now}
}

/** 进度：完成数 / 总数，以及某一章完成数。 */
export function progress(steps: readonly ChainStep[], save: TourSave, chapter?: string) {
  const list = chapter ? steps.filter(s => s.chapter === chapter) : steps
  return {done: list.filter(s => save.done.includes(s.id)).length, total: list.length}
}

/** 一章的步骤全部完成（跳过的不算）。 */
export const chapterComplete = (steps: readonly ChainStep[], save: TourSave, chapter: string) => {
  const p = progress(steps, save, chapter)
  return p.total > 0 && p.done === p.total
}
