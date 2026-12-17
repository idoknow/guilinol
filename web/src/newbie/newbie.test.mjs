// 新手带玩「桂林第一天」单测（docs/newbie-tour.md「验收」）：步骤表、信号覆盖、存档块合并、任务链排序、服务端核额。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chapterRef,
  NEWBIE_TOUR_MAX_TX,
  NEWBIE_TOUR_TOTAL,
  newbieTourReward,
  TOUR_CHAPTERS,
  TOUR_STEPS,
} from '../../../lib/newbie-tour.ts'
import {judgeTx, rewardRuleFor} from '../../../lib/economy.ts'
import {currentStep, progress, withDone} from './chain.ts'
import {mergeTour, newTourBlock, readTour, TOUR_LIST_MAX} from './save-block.ts'
import {STEP_SIGNALS, stepFromEvent, stepsFromBody} from './signals.ts'
import {DIP, filmAt, filmSeconds, planFilm} from './film-plan.ts'
import {FILM_EXEMPT, filmLines, STEP_FILMS} from './films.ts'

const NOW = 1_800_000_000_000
const ID_RE = /^[a-z0-9_.:-]{1,48}$/

test('步骤表：id 唯一、合法，金额为正整数，每章至少一步', () => {
  const ids = TOUR_STEPS.map(s => s.id)
  assert.equal(new Set(ids).size, ids.length, '步骤 id 重复')
  for (const s of TOUR_STEPS) {
    assert.match(s.id, ID_RE)
    assert.ok(Number.isSafeInteger(s.reward) && s.reward > 0, `${s.id} 金额`)
    assert.ok(s.title && s.hint && s.msg, `${s.id} 文案`)
    if (s.at) assert.ok(s.place, `${s.id} 有坐标但没写地名`)
  }
  for (const c of TOUR_CHAPTERS) {
    assert.ok(c.steps.length > 0, `${c.id} 空章`)
    assert.match(chapterRef(c.id), ID_RE)
  }
  assert.ok(TOUR_STEPS.length + TOUR_CHAPTERS.length < TOUR_LIST_MAX, '存档列表上限要容得下全部步骤 + 章节')
  // 约定总额 ¥3–4k
  assert.ok(NEWBIE_TOUR_TOTAL >= 3000 && NEWBIE_TOUR_TOTAL <= 4000, `总额 ${NEWBIE_TOUR_TOTAL}`)
})

test('每个步骤都有完成信号，信号表里没有多余的步骤', () => {
  const ids = new Set(TOUR_STEPS.map(s => s.id))
  for (const id of ids) assert.ok(STEP_SIGNALS[id], `${id} 没有信号`)
  for (const id of Object.keys(STEP_SIGNALS)) assert.ok(ids.has(id), `信号表多出 ${id}`)
})

test('事件和 body 标记翻译成步骤 id', () => {
  assert.equal(
    stepFromEvent({type: 'shop:buy', shopId: 's', itemType: 'drink_item', itemId: 'x', price: 8, txId: 't'}),
    'drink',
  )
  assert.equal(
    stepFromEvent({type: 'shop:buy', shopId: 's', itemType: 'outfit_top', itemId: 'x', price: 80, txId: 't'}),
    'outfit',
  )
  assert.equal(
    stepFromEvent({type: 'shop:buy', shopId: 's', itemType: 'ebike_model', itemId: 'x', price: 1800, txId: 't'}),
    'ebike_buy',
  )
  assert.equal(stepFromEvent({type: 'mission:done', id: 'errand-002', reward: 30}), 'job_errand')
  assert.equal(stepFromEvent({type: 'mission:done', id: 'race-001', reward: 30}), 'job_race')
  assert.equal(
    stepFromEvent({
      type: 'money:change',
      delta: 12,
      balance: 1,
      reason: 'mission_errand:youcha_jinlongzhai',
      txId: 't',
    }),
    'youcha',
  )
  assert.equal(stepFromEvent({type: 'money:change', delta: -120, balance: 1, reason: 'trike_rent', txId: 't'}), 'trike')
  // 新手奖励本身入账不能再触发步骤
  assert.equal(
    stepFromEvent({type: 'money:change', delta: 20, balance: 1, reason: 'newbie_tour:walk', txId: 't'}),
    null,
  )
  assert.equal(stepFromEvent({type: 'shop:open', shopId: 'shop_lequn_modgarage', kind: 'ebike'}), 'garage_peek')
  assert.deepEqual(stepsFromBody({ride: 'bike', vehicleOwnership: 'shared'}), ['share_ebike'])
  assert.deepEqual(stepsFromBody({ride: 'bike', vehicleOwnership: 'personal'}), ['ebike_buy'])
  assert.deepEqual(stepsFromBody({ride: 'bike', vehicleOwnership: 'test_ride'}), [], '试驾不算买车')
  assert.deepEqual(stepsFromBody({helicopter: 'board'}), [])
  assert.deepEqual(stepsFromBody({helicopter: 'cruise', bus: 'seated'}), ['bus', 'heli'])
  assert.deepEqual(stepsFromBody({bus: 'boarding'}), [])
})

test('存档块：读入清洗、合并只往前走', () => {
  assert.equal(readTour(null), undefined)
  const bad = readTour({state: 'weird', done: ['ok', 'BAD ID', 'ok', 3], skipped: ['ok', 'x'], stateAt: -1})
  assert.deepEqual(bad, {version: 1, state: 'active', stateAt: 0, done: ['ok'], skipped: ['x'], since: 0})
  const a = {...newTourBlock(NOW), done: ['walk', 'map'], skipped: ['emote']}
  const b = {...newTourBlock(NOW + 5), done: ['emote'], state: 'off', stateAt: NOW + 10}
  const m = mergeTour(a, b)
  assert.deepEqual(m.done.sort(), ['emote', 'map', 'walk'])
  assert.deepEqual(m.skipped, [], '另一端做完的不再算跳过')
  assert.equal(m.state, 'off', '都没走完时取后改的状态')
  assert.equal(mergeTour({...a, state: 'done', stateAt: NOW}, b).state, 'done', '走完优先')
  const all = TOUR_STEPS.map(s => s.id)
  const left = {...newTourBlock(NOW), done: all.slice(1), stateAt: NOW + 10}
  const right = {...newTourBlock(NOW), done: all.slice(0, 1), state: 'off', stateAt: NOW}
  assert.equal(mergeTour(left, right).state, 'done', '两端各缺一步、合起来齐了也算走完')
  assert.deepEqual(mergeTour(undefined, a), readTour(a))
})

test('任务链：按表排当前步，门没开的先绕过，全在等门时给第一个等门的', () => {
  const steps = [
    {id: 'a', chapter: 'x', reward: 1},
    {id: 'b', chapter: 'x', reward: 1},
    {id: 'c', chapter: 'y', reward: 1},
  ]
  let t = newTourBlock(NOW)
  assert.equal(currentStep(steps, t).step.id, 'a')
  const shut = s => (s.id === 'a' ? {open: false, why: '等'} : {open: true})
  assert.equal(currentStep(steps, t, shut).step.id, 'b')
  // 第一版存档里的 skipped 不再绕过步骤（没有逐步跳过了，绕过去就回不来）
  assert.equal(currentStep(steps, {...t, skipped: ['b']}, shut).step.id, 'b')
  t = withDone(withDone(t, 'b', NOW, steps), 'c', NOW, steps)
  const waiting = currentStep(steps, t, shut)
  assert.equal(waiting.step.id, 'a')
  assert.equal(waiting.gate.open, false)
  t = withDone(t, 'a', NOW, steps)
  assert.equal(t.state, 'done')
  assert.equal(currentStep(steps, t), null)
  assert.deepEqual(progress(steps, t, 'x'), {done: 2, total: 2})
})

test('服务端核额：表里的步骤 / 章节按表定额，表外拒收，每个 id 只入一次', () => {
  assert.equal(rewardRuleFor('newbie_tour:walk')?.once, true)
  assert.equal(rewardRuleFor('newbie_tour:walk')?.maxPerTx, NEWBIE_TOUR_MAX_TX)
  const tx = (refId, delta) => ({key: 'k', kind: 'reward', delta, refId, at: NOW})
  const walk = TOUR_STEPS.find(s => s.id === 'walk')
  assert.deepEqual(judgeTx(tx('newbie_tour:walk', walk.reward), {now: NOW, balance: 0}), {ok: true, delta: walk.reward})
  assert.deepEqual(judgeTx(tx('newbie_tour:walk', walk.reward + 1), {now: NOW, balance: 0}), {
    ok: false,
    code: 'OVER_TX_CAP',
  })
  assert.deepEqual(judgeTx(tx('newbie_tour:nope', 10), {now: NOW, balance: 0}), {ok: false, code: 'UNKNOWN_SOURCE'})
  assert.deepEqual(judgeTx(tx('newbie_tour:walk', walk.reward), {now: NOW, balance: 0, claimedBefore: true}), {
    ok: false,
    code: 'ALREADY_CLAIMED',
  })
  const ch = TOUR_CHAPTERS.find(c => c.bonus > 0)
  assert.equal(newbieTourReward(chapterRef(ch.id)), ch.bonus)
  assert.deepEqual(judgeTx(tx(`newbie_tour:${chapterRef(ch.id)}`, ch.bonus), {now: NOW, balance: 0}), {
    ok: true,
    delta: ch.bonus,
  })
  const zero = TOUR_CHAPTERS.find(c => c.bonus === 0)
  if (zero) assert.equal(newbieTourReward(chapterRef(zero.id)), null, '没有章节奖励的章不能领')
  // 一天之内全部领完不撞每日上限
  assert.equal(rewardRuleFor('newbie_tour:walk')?.maxPerDay, NEWBIE_TOUR_TOTAL)
})

test('到场短片：每步要么有短片，要么登记了不放的理由；有地点的短片都能导航到', () => {
  for (const step of TOUR_STEPS) {
    const film = STEP_FILMS[step.id]
    const exempt = FILM_EXEMPT[step.id]
    assert.ok(!!film !== !!exempt, `${step.id}：短片和免放二选一`)
    if (!film) continue
    if (!film.here) assert.ok(step.at, `${step.id}：到场短片要有导航点`)
    assert.ok(film.title.length > 0 && film.title.length <= 10, `${step.id} 标题 ${film.title}`)
    for (const line of [...filmLines(film, false), ...filmLines(film, true)])
      assert.ok(line.length > 0 && line.length <= 18, `${step.id} 字幕过长：${line}`)
  }
  for (const id of [...Object.keys(STEP_FILMS), ...Object.keys(FILM_EXEMPT)])
    assert.ok(
      TOUR_STEPS.some(s => s.id === id),
      `表外步骤 ${id}`,
    )
})

test('到场短片分镜：三镜、机位在地面以上、肩后一镜落在玩家身后，时间轴首尾淡黑', () => {
  const at = {x: 0, z: 0}
  const player = [30, 2, 0]
  const ground = () => 2
  const shots = planFilm({at, player, ground, title: '测试', lines: ['一', '二']})
  assert.deepEqual(
    shots.map(s => s.id),
    ['wide', 'orbit', 'close'],
  )
  for (const s of shots)
    for (const u of [0, 0.5, 1]) {
      const {pos} = s.pose(u)
      assert.ok(pos[1] >= ground() + 1.5, `${s.id}@${u} 机位 ${pos[1]} 在地下`)
    }
  const end = shots[2].pose(1).pos
  assert.ok(Math.hypot(end[0] - at.x, end[2] - at.z) > 30, '肩后机位比玩家离地点更远')
  assert.ok(Math.hypot(end[0] - player[0], end[2] - player[2]) < 6, '肩后机位贴着玩家')
  // 时间轴
  const total = filmSeconds(shots)
  assert.equal(filmAt(shots, 0)?.dip, 0, '开场不黑')
  const cut = shots[0].seconds
  assert.ok((filmAt(shots, cut - 0.01)?.dip ?? 0) > 0.9, '切镜前淡黑')
  assert.equal(filmAt(shots, cut + 1)?.index, 1)
  assert.ok((filmAt(shots, total - 0.01)?.dip ?? 0) > 0.9, '收尾淡黑')
  assert.equal(filmAt(shots, total + DIP), null, '放完')
})

test('到场短片避障：远景被挡抬高、绕场被挡换方向收半径、肩后被挡往前收', () => {
  const at = {x: 0, z: 0}
  const player = [30, 0, 0]
  const ground = () => 0
  const free = planFilm({at, player, ground, title: '测试', lines: ['一', '二']})
  // 只有正东（玩家来向）一侧有墙：挡住所有 x > 5 且离地点 > 10 m 的机位
  const los = (_a, b) => (b[0] > 5 && Math.hypot(b[0], b[2]) > 10 && b[1] < 60 ? 0 : 1e9)
  const walled = planFilm({at, player, ground, los, title: '测试', lines: ['一', '二']})
  assert.ok(walled[0].pose(0).pos[1] > free[0].pose(0).pos[1], '远景抬高')
  const mid = walled[1].pose(0.5).pos
  assert.ok(Math.abs(Math.atan2(mid[2], mid[0])) > 0.5 || Math.hypot(mid[0], mid[2]) < 30, '绕场换方向或收半径')
  // 全被挡也给出三镜（兜底不抛错）
  const all = planFilm({at, player, ground, los: () => 0, title: '测试', lines: ['一', '二']})
  assert.equal(all.length, 3)
  // 静止版：不推不绕
  const still = planFilm({at, player, ground, title: '测试', lines: ['一', '二'], still: true})
  assert.deepEqual(still[1].pose(0).pos, still[1].pose(1).pos)
})

test('操作指引：只给表里的步骤；提示里写了键位的步骤都有双端说法；手机说法不提键盘', async () => {
  const {STEP_COACH, coachText, fillKeys} = await import('./coach-steps.ts')
  const {ACTIONS} = await import('../input/keymap.ts')
  const ids = new Set(TOUR_STEPS.map(s => s.id))
  const actions = new Set(ACTIONS.map(a => a.id))
  const KEY_RE = /按\s*(\{|[A-Z0-9])|L 菜单|工具栏/
  for (const id of Object.keys(STEP_COACH)) assert.ok(ids.has(id), `指引表里的 ${id} 不在步骤表`)
  for (const s of TOUR_STEPS)
    if (KEY_RE.test(s.hint)) assert.ok(STEP_COACH[s.id]?.sub, `${s.id} 的提示写了键位，要给电脑 / 手机两种说法`)
  for (const [id, c] of Object.entries(STEP_COACH)) {
    const touchTexts = [c.sub?.touch, ...c.touch.map(t => t.say)].filter(Boolean)
    for (const t of touchTexts)
      assert.doesNotMatch(t, /按\s*(\{|[A-Z0-9])|\{|Shift|键帽/, `${id} 手机说法提到了键盘：${t}`)
    for (const t of c.touch) assert.ok(t.ring, `${id} 手机阶段要圈出一个真实按钮`)
    if (c.desk.some(d => d.caps?.length)) assert.ok(c.touch.length, `${id} 电脑有键帽，手机也要有圈`)
    for (const d of c.desk)
      for (const cap of d.caps ?? []) {
        const k = cap.keys
        assert.ok(k === 'wasd' || k.startsWith('code:') || actions.has(k), `${id} 键帽 ${k} 不是 keymap 动作`)
      }
    const desk = coachText(id, false)
    if (desk) assert.doesNotMatch(desk, /\{\w+\}/, `${id} 电脑说法有没换掉的占位：${desk}`)
  }
  // 改键跟着走：默认键位下的几处说法
  assert.equal(fillKeys('{wasd} 走，按住 {run} 跑'), 'WASD 走，按住 Shift 跑')
  assert.equal(coachText('emote', false), '按一下 G 做表情，按住 G 挑别的')
  assert.match(coachText('drink', false), /按 F 点单/)
  assert.match(coachText('drink', true), /点交互键点单/)
})

test('到场短片字幕按端：第二句提到按键的都有手机说法，手机说法不提键盘，电脑说法的占位都换掉', async () => {
  const KEY_RE = /按\s*(\{|[A-Z0-9])|工具栏/
  for (const [id, f] of Object.entries(STEP_FILMS)) {
    assert.doesNotMatch(f.lines[0], KEY_RE, `${id} 第一句只讲这是什么`)
    if (KEY_RE.test(f.lines[1])) assert.ok(f.touch, `${id} 第二句提到按键，要给手机说法`)
    const [, desk] = filmLines(f, false)
    const [, touch] = filmLines(f, true)
    assert.doesNotMatch(desk, /\{\w+\}/, `${id} 电脑字幕有没换掉的占位：${desk}`)
    assert.doesNotMatch(touch, KEY_RE, `${id} 手机字幕提到了键盘：${touch}`)
  }
  assert.equal(filmLines(STEP_FILMS.share_ebike, false)[1], '走近按 F 扫码，骑去下一站')
})
