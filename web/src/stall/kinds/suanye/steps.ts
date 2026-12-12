/**
 * 酸嘢摊这一步该干什么：看菜墩、三只摇盒、袋子和选中的单，算出提示条、该点哪儿（标注）、该拿什么工具、教学引导卡。
 * 三只盒可以囤货：先找装着对路货（果子、粉都对，已甩匀）的盒直接倒；没有就挑一只对路的或空盒接着做；
 * 三只都装着别的才叫倒掉一盒。
 */
import type {StallGuide, StallMark, StallOrder} from '../../contract'
import type {BoothWork} from './booth'
import {SY} from './layout'
import {
  CHOPS,
  EXACT,
  FRUITS,
  type FruitId,
  grabsFor,
  SEASONS,
  type SeasonId,
  SHAKES,
  type SuanyeSpec,
  weightName,
} from './sim'
import {lidName, type SyState, type ToolId, TUB_MAX, type Tub} from './state'

/** 一单六步（底部步骤条）。 */
export const STEPS = ['夹果', '切块', '撒粉', '摇匀', '称重', '打包'] as const
export type StepId =
  | 'wait'
  | 'grab'
  | 'chop'
  | 'season'
  | 'lid'
  | 'shake'
  | 'pour'
  | 'top'
  | 'pack'
  /** 换到某只盒（`tub`）。 */
  | 'pick'
  /** 倒掉（`tub` = 哪只盒，−1 = 袋子）。 */
  | 'dump'
export interface Step {
  id: StepId
  /** 步骤条第几格（1–6），0 = 还没开始。 */
  n: number
  /** 提示条短句。 */
  text: string
  key: string
  /** 这一步要点的标注（第一个高亮）。 */
  marks: StallMark[]
  /** 这一步要拿的工具（trash = 点垃圾桶）。 */
  tool: ToolId | 'trash' | null
  /** pick / dump / lid / shake / pour 指的那只盒（−1 = 袋子）。 */
  tub: number
  /** 教学单的引导卡。 */
  guide: Omit<StallGuide, 'step' | 'of'> | null
}

/** 三样粉的键（顺序同 SEASONS）。 */
export const SEASON_KEYS = ['Q', 'E', 'R'] as const
export const fruitIndex = (id: FruitId) => FRUITS.findIndex(f => f.id === id)
export const seasonIndex = (id: SeasonId) => SEASONS.findIndex(x => x.id === id)
export const fruitName = (id: FruitId) => FRUITS.find(f => f.id === id)?.name ?? id

/** 盒里的东西跟这单对路：果子都是要的、粉没有多的。 */
export const compat = (t: Tub, s: SuanyeSpec) =>
  t.grams > 0 && [...t.fruits].every(f => s.fruits.includes(f)) && [...t.season].every(x => s.season.includes(x))
/** 对路且粉齐、甩匀了：可以直接倒。 */
export const ready = (t: Tub, s: SuanyeSpec) =>
  compat(t, s) && s.season.every(x => t.season.has(x)) && t.shakes >= SHAKES

export interface StepCtx {
  w: BoothWork
  touch(): boolean
}

export function stepOf(s: SyState, o: StallOrder<SuanyeSpec> | null, c: StepCtx): Step {
  const {w} = c
  const touch = c.touch()
  /** 主操作键：桌面空格，触屏右下大圆键。 */
  const MAIN = touch ? '右下大键' : '空格'
  const AIM = '屏幕中间的小圆圈'
  const step = (id: StepId, n: number, text: string, key: string, more: Partial<Step> = {}): Step => ({
    id,
    n,
    text,
    key,
    marks: [],
    tool: 'hand',
    tub: s.cur,
    guide: null,
    ...more,
  })
  const tubMark = (i: number, text: string, key = '空格'): StallMark => ({
    id: `tub:${i}`,
    at: w.tubs[i],
    lift: SY.tubs.h + 0.08,
    text,
    key,
  })
  const jarMark = (i: number): StallMark => ({
    id: `jar:${i}`,
    at: w.jars[i],
    lift: SY.jars.h / 2 + 0.07,
    text: FRUITS[i].name,
    key: String(i + 1),
  })
  const toolSay = (t: ToolId | 'trash') => {
    const name = t === 'knife' ? '刀' : t === 'trash' ? '垃圾桶' : '手'
    const key = t === 'knife' ? 'X' : t === 'trash' ? 'C' : 'Z'
    return touch ? `点底下物品栏的「${name}」` : `按 ${key} 或点底下物品栏的「${name}」`
  }
  const pick = (i: number, why: string, n: number): Step =>
    step('pick', n, `选${lidName(i)}那盒`, '空格', {
      tub: i,
      marks: [tubMark(i, `选这盒 · ${lidName(i)}`)],
      guide: {
        title: '换盒',
        text: `${why}拿着手，把${AIM}对准${lidName(i)}那只摇盒，按${MAIN}选中它（选中的盒脚下有一圈青绿光）。`,
        target: `tub:${i}`,
        key: '空格',
      },
    })
  const dumpStep = (i: number, why: string): Step =>
    step('dump', 1, i < 0 ? '倒掉袋子重来' : `倒掉${lidName(i)}那盒`, 'C', {
      tool: 'trash',
      tub: i,
      marks: [
        i < 0 ? {id: 'bag', at: w.bag, lift: 0.22, text: '倒掉', key: 'C'} : tubMark(i, `倒掉 · ${lidName(i)}`, 'C'),
      ],
      guide: {
        title: '倒掉',
        text: `${why}把${AIM}对准它，${toolSay('trash')}，就倒进垃圾桶了。`,
        target: i < 0 ? 'bag' : `tub:${i}`,
        key: 'C',
      },
    })

  if (s.packing && !s.packing.served) return step('pack', 6, '扎口，递给客人', '', {tool: null})

  const spec = o?.spec ?? null
  const cur = s.tubs[s.cur]
  const empties = s.tubs.map((t, i) => (t.grams <= 0 ? i : -1)).filter(i => i >= 0)

  // 袋子先说了算：装错了先倒，够了先打包
  const bag = s.bag
  const lo = spec ? spec.grams * (1 - EXACT) : 0
  // 袋里装了这单不要的：只能倒掉重来
  if (
    spec &&
    bag.grams > 0 &&
    ([...bag.fruits].some(f => !spec.fruits.includes(f)) || [...bag.season].some(x => !spec.season.includes(x)))
  )
    return dumpStep(-1, '袋里装的不是这位要的。')

  const needF = spec ? spec.fruits.filter(f => !bag.fruits.has(f)) : []
  // 袋里已经够了：先打包，菜墩上多夹的果等会儿再切
  if (spec && !needF.length && bag.grams >= lo) {
    const e = (bag.grams - spec.grams) / spec.grams
    const exact = Math.abs(e) <= EXACT
    return step('pack', 6, exact ? '刚好！打包' : '称多了，打包算送的', '空格', {
      marks: [{id: 'bag', at: w.bag, lift: 0.22, text: '打包', key: '空格'}],
      tub: -1,
      guide: {
        title: '打包',
        text: `${exact ? '斤两刚好，有小费。' : '多了一点，算送的。'}把${AIM}对准秤上的袋子，按${MAIN}扎口，递给客人。`,
        target: 'bag',
        key: '空格',
      },
    })
  }

  // 菜墩上有果：先切完（要是这只果是这单要的、当前盒却装着不对路的东西，先换盒）
  if (s.board.length) {
    const head = s.board[0]
    const f = FRUITS[head.fruit]
    const wanted = !!spec?.fruits.includes(f.id)
    if (spec && wanted && cur.grams > 0 && !compat(cur, spec)) {
      const to = s.tubs.findIndex((t, i) => i !== s.cur && (t.grams <= 0 || compat(t, spec)))
      if (to >= 0) return pick(to, `${lidName(s.cur)}那盒装着别的，切好的${f.name}换一只盒装。`, 2)
    }
    // 不是这位要的：别切进装着这单的货的盒，换空盒囤着
    if (spec && !wanted && cur.grams > 0 && compat(cur, spec) && empties.length)
      return pick(empties[0], `${f.name}不是这位要的，换一只空盒装，切好留着囤货。`, 2)
    if (cur.grams + f.grams > TUB_MAX && empties.length)
      return pick(empties[0], `${lidName(s.cur)}那盒快满了，换一只空盒接着装。`, 2)
    const more = s.board.length > 1 ? `，菜墩上还排着 ${s.board.length - 1} 只` : ''
    return step('chop', 2, `切${f.name} ${head.chops}/${CHOPS}${more}`, '空格', {
      tool: 'knife',
      marks: [
        {
          id: 'board',
          at: w.hits.find(h => h.userData.zone === 'board') ?? w.jars[0],
          lift: 0.1,
          text: `切 ${head.chops}/${CHOPS}`,
          key: '空格',
        },
      ],
      guide: {
        title: '切块',
        text: `${s.tool === 'knife' ? '刀已经在手上了。' : `先拿刀：${toolSay('knife')}。`}再把${AIM}对准菜墩上的${f.name}，按${MAIN}一下一刀，三刀切成小块，自己滑进${lidName(s.cur)}那盒。`,
        target: 'board',
        key: '空格',
      },
    })
  }

  if (!o || !spec) {
    const stock = s.tubs.some(t => t.grams > 0)
    return step('wait', 0, stock ? '等客人点单，盒里的货留着卖' : '等客人点单，可以先备货', '', {
      tool: null,
      guide: {
        title: '等客人',
        text: `有人走到摊前就会点单，单子出现在左边。空着的时候可以先备货：夹果、切块、撒粉、甩匀放在盒里，客人点到同样的直接倒。${touch ? '拖动屏幕' : '动一动鼠标'}可以左右看看街上谁过来了。`,
      },
    })
  }

  // 有现成对路、甩匀了的盒：直接倒（囤的货就是这么用的）
  const useful = (t: Tub) => !needF.length || [...t.fruits].some(f => needF.includes(f))
  const readyAt = (i: number) => ready(s.tubs[i], spec) && useful(s.tubs[i])
  const rd = readyAt(s.cur) ? s.cur : s.tubs.findIndex((_, i) => readyAt(i))
  if (rd >= 0) {
    if (rd !== s.cur) return pick(rd, `${lidName(rd)}那盒正好是这位要的，直接倒，不用重做。`, 5)
    const left = Math.round(spec.grams - bag.grams)
    const top = bag.grams > 0 && left <= 40
    const two = spec.fruits.length > 1 && needF.length > 1 && cur.fruits.size < 2 ? '两样各倒一半左右。' : ''
    return step(
      top ? 'top' : 'pour',
      5,
      top ? `还差 ${left} 克，点一下补` : `倒秤，要 ${spec.grams} 克`,
      top ? '空格' : '按住空格',
      {
        marks: [tubMark(s.cur, top ? '补一点' : '按住倒')],
        guide: {
          title: '称重',
          text: top
            ? `还差 ${left} 克。${AIM}对准${lidName(s.cur)}那盒，点一下${MAIN}补一小撮。`
            : `${AIM}对准${lidName(s.cur)}那盒，按住${MAIN}往秤上的袋子里倒，盯着秤上的红字，快到 ${spec.grams} 克就松手。${two}`,
          target: `tub:${s.cur}`,
          key: top ? '空格' : '按住空格',
        },
      },
    )
  }

  // 挑一只盒来做：对路的盒里挑装得最多的（多夹的果满出来换了盒，也接着做原来那盒），没有就用当前空盒、再不然找空盒
  let wk = -1
  s.tubs.forEach((t, i) => {
    if (t.grams > 0 && compat(t, spec) && useful(t) && (wk < 0 || t.grams > s.tubs[wk].grams)) wk = i
  })
  if (wk < 0 && cur.grams <= 0) wk = s.cur
  if (wk < 0 && empties.length) wk = empties[0]
  if (wk < 0) return dumpStep(s.cur, '三只盒都装着别的口味。挑一盒倒掉腾出来：')
  if (wk !== s.cur)
    return pick(
      wk,
      s.tubs[wk].grams > 0
        ? `${lidName(wk)}那盒是对路的，接着用它。`
        : `${lidName(s.cur)}那盒装着别的口味，留着卖给下一位，换只空盒做。`,
      1,
    )

  const missF = needF.filter(f => !cur.fruits.has(f))
  if (missF.length || cur.grams + bag.grams < lo) {
    // 样样都有了、只差斤两：只要一只，挑夹完最接近要的克数的那样
    const have = cur.grams + bag.grams
    const gap = (f: FruitId) => Math.abs(have + FRUITS[fruitIndex(f)].grams - spec.grams)
    const one = missF.length ? null : spec.fruits.reduce((a, b) => (gap(b) < gap(a) ? b : a))
    const want = (one ? [one] : missF).map(fruitIndex)
    const names = want.map(i => FRUITS[i].name).join('、')
    const grabs = grabsFor(spec.grams)
    const done = Math.round(have)
    return step('grab', 1, one ? `再夹一只${names}` : `夹${names}`, want.map(i => String(i + 1)).join(' '), {
      marks: want.map(jarMark),
      guide: {
        title: '夹果',
        text: `${one ? `盒里已有 ${done} 克，还差约 ${Math.max(0, spec.grams - done)} 克，再夹一只${names}就够了。` : `客人要${spec.fruits.map(fruitName).join('、')}，${weightName(spec.grams)}大约夹 ${grabs} 只${done > 0 ? `（盒里已有 ${done} 克）` : ''}。`}拿着手，把${AIM}对准顶着${FRUITS[want[0]].name}的那坛，${touch ? `按${MAIN}` : `点一下或按 ${want[0] + 1}`}夹一只到菜墩；连按连夹，菜墩上能排三只。`,
        target: `jar:${want[0]}`,
        key: String(want[0] + 1),
      },
    })
  }

  const needS = spec.season.filter(x => !cur.season.has(x))
  if (needS.length) {
    const idx = needS.map(seasonIndex)
    return step('season', 3, `撒${idx.map(i => SEASONS[i].name).join('、')}`, idx.map(i => SEASON_KEYS[i]).join(' '), {
      marks: idx.map(i => ({
        id: `bowl:${i}`,
        at: w.bowls[i],
        lift: 0.07,
        text: SEASONS[i].name,
        key: SEASON_KEYS[i],
      })),
      guide: {
        title: '撒粉',
        text: `客人要${spec.season.map(x => SEASONS[seasonIndex(x)].name).join('、')}。拿着手，把${AIM}对准那碗粉，${touch ? `按${MAIN}` : `点一下或按 ${SEASON_KEYS[idx[0]]}`}，小勺舀一勺撒进${lidName(s.cur)}那盒。`,
        target: `bowl:${idx[0]}`,
        key: SEASON_KEYS[idx[0]],
      },
    })
  }

  if (cur.shakes < SHAKES) {
    if (cur.lidGoal < 0.5)
      return step('lid', 4, '扣上盒盖', '空格', {
        marks: [tubMark(s.cur, `扣盖 · ${lidName(s.cur)}`)],
        guide: {
          title: '摇匀',
          text: `先把盖扣上，不然一甩就洒：${AIM}对准${lidName(s.cur)}那盒，按${MAIN}。`,
          target: `tub:${s.cur}`,
          key: '空格',
        },
      })
    return step('shake', 4, `甩匀 ${cur.shakes}/${SHAKES}`, '连按空格', {
      marks: [tubMark(s.cur, `甩 ${cur.shakes}/${SHAKES}`)],
      guide: {
        title: '摇匀',
        text: touch
          ? `${AIM}对准盒子，连点${MAIN}甩 ${SHAKES} 下（或按住盒子左右拖），粉就挂满果块了。`
          : `${AIM}对准盒子连点，或连按空格甩 ${SHAKES} 下（A、D 交替也行），粉就挂满果块了。`,
        target: `tub:${s.cur}`,
        key: '空格',
      },
    })
  }
  // 走到这儿说明盒里对路、甩匀了，但这单还缺的果不在这盒：再夹
  const want = needF.map(fruitIndex)
  return step('grab', 1, `夹${want.map(i => FRUITS[i].name).join('、')}`, want.map(i => String(i + 1)).join(' '), {
    marks: want.map(jarMark),
    guide: null,
  })
}
