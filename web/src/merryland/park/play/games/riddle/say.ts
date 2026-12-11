/**
 * 猜灯谜「灯楼气泡」说什么（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 气泡是灯楼在说话：场边没入座 → 招呼上前；在座等开局 → 讲一句怎么玩；出题 → 谜面大字 + 三盏灯的答案 + 一句「下一步做什么」；
 * 揭晓 → 谜底 + 自己猜没猜中。结算阶段不说（名次走吐司和匾）。
 * 引导句写桌面键位（按 F），触屏由 touch/say.ts 的 touchSay 改写成「点互动键」。
 */
import type {RoomPhase, SessionRoom} from '../../session-room.ts'
import {RIDDLE, inRiddle, nearLantern, type RiddleCourt, type RiddleGame} from './rules.ts'

/** 场边多远开始招呼 / 能看题（米，场子半径之外再加）。 */
export const RIDDLE_SAY_M = 6

export type SayTone = 'go' | 'ok' | 'calm'

export interface RiddleSay {
  /** 大字：谜面，或招呼 / 规则一句。 */
  readonly big: string
  /** 谜目（打一物）；招呼 / 规则时 null。 */
  readonly kind: string | null
  /** 三盏灯的答案（下标 = 灯号）；null = 不出签行。 */
  readonly opts: readonly string[] | null
  /** 本机挂在哪盏；没挂 −1。 */
  readonly pick: number
  /** 本机站在哪盏灯下（还能挂）；不在 −1。 */
  readonly near: number
  /** 谜底灯号；未揭晓 −1。 */
  readonly answer: number
  /** 底下一句：下一步做什么（桌面原文）。 */
  readonly tip: string
  /** go = 要玩家动（朱红 + 箭头）；ok = 猜中；calm = 等着。 */
  readonly tone: SayTone
  /** 作答还剩几成（1 → 0）；null = 不画时间线。 */
  readonly left: number | null
  /** 第几题（1 起）；0 = 还没出题。 */
  readonly round: number
  readonly rounds: number
}

export interface RiddleSayInput {
  readonly phase: RoomPhase
  readonly seated: boolean
  readonly ready: boolean
  /** 本机站在场子里（能入座）。 */
  readonly inCourt: boolean
  /** 本机离场心多远（米）。 */
  readonly dist: number
  readonly court: RiddleCourt
  /** 本机所在灯下（nearLantern）。 */
  readonly near: number
  readonly game: RiddleGame | null
  /** 本机座位 id。 */
  readonly me: string
}

const quote = (s: string) => `「${s}」`

function invite(i: RiddleSayInput): RiddleSay | null {
  if (i.dist > i.court.r + RIDDLE_SAY_M) return null
  const base = {
    kind: null,
    opts: null,
    pick: -1,
    near: -1,
    answer: -1,
    left: null,
    round: 0,
    rounds: RIDDLE.rounds,
  } as const
  if (i.seated) {
    if (i.phase === 'countdown') return {...base, big: '看谜面，跑到答案那盏灯下挂签', tip: '马上出题', tone: 'calm'}
    return i.ready
      ? {...base, big: '看谜面，跑到答案那盏灯下挂签', tip: '已准备 · 等人到齐就出题', tone: 'calm'}
      : {...base, big: '看谜面，跑到答案那盏灯下挂签', tip: '按 F 准备', tone: 'go'}
  }
  return i.inCourt
    ? {...base, big: '上前来，猜灯谜！', tip: '按 F 入座', tone: 'go'}
    : {...base, big: '上前来，猜灯谜！', tip: '走上石台入座', tone: 'go'}
}

/** 气泡该说什么；不该出 null。 */
export function riddleSay(i: RiddleSayInput): RiddleSay | null {
  if (i.phase === 'result') return null
  if (i.phase === 'open' || i.phase === 'countdown') return invite(i)
  const g = i.game
  if (!g) return null
  if (!i.seated && i.dist > i.court.r + RIDDLE_SAY_M) return null
  const c = g.current()
  if (!c) {
    if (!i.seated) return null
    return {
      big: '看谜面，跑到答案那盏灯下挂签',
      kind: null,
      opts: null,
      pick: -1,
      near: -1,
      answer: -1,
      tip: '第一题马上来',
      tone: 'calm',
      left: null,
      round: 0,
      rounds: g.rounds,
    }
  }
  const pick = i.seated ? g.pick(i.me) : -1
  const ask = g.phase === 'ask'
  const near = i.seated && ask && pick < 0 ? i.near : -1
  const out = {
    big: c.riddle.q,
    kind: c.riddle.kind,
    opts: c.opts,
    pick,
    near,
    answer: c.answer,
    round: g.round,
    rounds: g.rounds,
  }
  if (c.answer >= 0) {
    const ans = quote(c.opts[c.answer])
    if (!i.seated) return {...out, tip: `谜底${ans}`, tone: 'calm', left: null}
    if (pick === c.answer) return {...out, tip: `猜中了！谜底${ans}`, tone: 'ok', left: null}
    return {...out, tip: pick < 0 ? `谜底${ans} · 下题快些挂签` : `没猜中 · 谜底${ans}`, tone: 'calm', left: null}
  }
  const left = ask ? Math.max(0, Math.min(1, g.phaseLeft() / RIDDLE.answerS)) : null
  if (!i.seated) return {...out, tip: '观战中 · 下一局上前入座', tone: 'calm', left}
  if (pick >= 0) return {...out, tip: `已挂${quote(c.opts[pick])} · 等揭晓`, tone: 'calm', left}
  if (near >= 0) return {...out, tip: `按 F 挂到${quote(c.opts[near])}`, tone: 'go', left}
  return {...out, tip: '跑到认定的那盏灯下挂签', tone: 'go', left}
}

/** 宿主一行调用：从房间 + 本局 + 本机位置拼输入。 */
export function riddleSayAt(
  room: SessionRoom,
  game: RiddleGame | null,
  court: RiddleCourt,
  x: number,
  z: number,
  me: string,
): RiddleSay | null {
  const seat = room.seat(me)
  return riddleSay({
    phase: room.phase,
    seated: !!seat,
    ready: !!seat?.ready,
    inCourt: inRiddle(court, x, z),
    dist: Math.hypot(x - court.at[0], z - court.at[1]),
    court,
    near: nearLantern(court, x, z),
    game,
    me,
  })
}
