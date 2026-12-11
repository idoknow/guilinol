import assert from 'node:assert/strict'
import test from 'node:test'
import {RIDDLE} from './rules.ts'
import {RIDDLE_SAY_M, riddleSay} from './say.ts'

const COURT = {at: [0, 0], rot: 0, r: 5.6}
const Q = {q: '看看没有，摸摸却有', kind: '打一物', opts: ['玻璃', '镜子', '冰糖']}

/** 假本局：opts 顺序 = 灯号；answer −1 = 作答中。 */
function fakeGame({phase = 'ask', answer = -1, pick = -1, left = 6, current = true} = {}) {
  return {
    phase,
    round: 2,
    rounds: RIDDLE.rounds,
    current: () => (current ? {riddle: Q, opts: Q.opts, answer} : null),
    pick: () => pick,
    phaseLeft: () => left,
  }
}

const base = {
  phase: 'playing',
  seated: true,
  ready: true,
  inCourt: true,
  dist: 2,
  court: COURT,
  near: -1,
  game: null,
  me: 'me',
}
const say = o => riddleSay({...base, ...o})

test('招呼：场边远了不说，近了叫上前，进场按 F 入座', () => {
  assert.equal(say({phase: 'open', seated: false, inCourt: false, dist: COURT.r + RIDDLE_SAY_M + 0.1}), null)
  const near = say({phase: 'open', seated: false, inCourt: false, dist: COURT.r + 2})
  assert.equal(near.big, '上前来，猜灯谜！')
  assert.equal(near.tone, 'go')
  assert.equal(near.opts, null)
  assert.match(say({phase: 'open', seated: false, inCourt: true}).tip, /按 F 入座/)
})

test('入座等开局：没准备叫按 F，准备了叫等', () => {
  assert.equal(say({phase: 'open', ready: false}).tone, 'go')
  assert.equal(say({phase: 'open', ready: true}).tone, 'calm')
  assert.equal(say({phase: 'countdown'}).tip, '马上出题')
})

test('结算阶段 / 没出题的观众不说', () => {
  assert.equal(say({phase: 'result', game: fakeGame()}), null)
  assert.equal(say({seated: false, game: fakeGame({current: false})}), null)
  assert.equal(say({game: fakeGame({current: false})}).tip, '第一题马上来')
})

test('作答：谜面大字 + 三灯签 + 下一步', () => {
  const run = say({game: fakeGame({left: RIDDLE.answerS / 2})})
  assert.equal(run.big, Q.q)
  assert.equal(run.kind, '打一物')
  assert.deepEqual(run.opts, Q.opts)
  assert.equal(run.tone, 'go')
  assert.equal(run.left, 0.5)
  assert.equal(run.round, 2)
  const under = say({near: 1, game: fakeGame()})
  assert.equal(under.near, 1)
  assert.equal(under.tip, '按 F 挂到「镜子」')
  const hung = say({near: 1, game: fakeGame({pick: 0})})
  assert.equal(hung.near, -1, '挂了就不再提示灯下')
  assert.equal(hung.tip, '已挂「玻璃」 · 等揭晓')
  assert.equal(hung.tone, 'calm')
})

test('观战：场边能看题，不给签状态', () => {
  const w = say({seated: false, near: 1, dist: COURT.r + 3, game: fakeGame({pick: 2})})
  assert.equal(w.big, Q.q)
  assert.equal(w.pick, -1)
  assert.equal(w.near, -1)
  assert.match(w.tip, /观战中/)
  assert.equal(say({seated: false, dist: COURT.r + RIDDLE_SAY_M + 1, game: fakeGame()}), null)
})

test('揭晓：猜中 / 挂错 / 没挂 / 观战 各一句', () => {
  const g = o => fakeGame({phase: 'reveal', answer: 0, ...o})
  assert.equal(say({game: g({pick: 0})}).tone, 'ok')
  assert.equal(say({game: g({pick: 0})}).tip, '猜中了！谜底「玻璃」')
  assert.equal(say({game: g({pick: 2})}).tip, '没猜中 · 谜底「玻璃」')
  assert.match(say({game: g({pick: -1})}).tip, /下题快些挂签/)
  assert.equal(say({seated: false, game: g()}).tip, '谜底「玻璃」')
  assert.equal(say({game: g({pick: 0})}).left, null)
})
