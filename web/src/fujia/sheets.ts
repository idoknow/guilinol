/** 富甲天下的三张弹层内容：玩法（分页，不滚动）、某一家的底细、全图。外壳和开关在 hud.ts。 */
import {ITEM_NAME, ITEM_TIP, type Item} from './cards'
import {BAIL, CLOSE_ROUND, SALARY, START_CASH} from './rules'

const num = (n: number) => Math.round(n).toLocaleString('zh-CN')

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** 被动一正一负：前面一个小方印分正负 */
export function passiveList(list: readonly {name: string; text: string; good: boolean}[]): HTMLElement {
  const ul = el('ul', 'fj-pas')
  for (const x of list) {
    const li = el('li', x.good ? 'good' : 'bad')
    li.title = x.good ? '长处' : '短处'
    li.append(el('i', undefined, x.good ? '+' : '−'), el('b', undefined, x.name), el('span', undefined, x.text))
    ul.append(li)
  }
  return ul
}

/** 本机这座被托管：开着的弹层收到这一声自己收起 */
export const FJ_DISMISS = 'fj:dismiss'

export function button(text: string, main = false): HTMLButtonElement {
  const b = el('button', main ? 'fj-btn fj-main' : 'fj-btn', text)
  b.type = 'button'
  return b
}

// ───────── 地契 ─────────

export const GROUP_NAME: Record<string, string> = {
  city: '城中',
  north: '北山',
  qixing: '七星',
  lakes: '两江四湖',
  upriver: '漓江上游',
  gallery: '画山',
  yangshuo: '阳朔',
  crown: '王城',
}
/** 片区色：地契顶上那一道 */
const GROUP_BAND: Record<string, string> = {
  city: '#c8643b',
  north: '#5c8a63',
  qixing: '#7d8f4a',
  lakes: '#3e8aa0',
  upriver: '#4c7486',
  gallery: '#a27a3c',
  yangshuo: '#cf9a35',
  crown: '#a8322c',
}
export const bandOf = (group?: string, kind?: string) =>
  (group && GROUP_BAND[group]) || (kind === 'industry' ? '#8c6a48' : kind === 'station' ? '#56616d' : '#8a909a')

export interface DeedRow {
  k: string
  v: string
  /** 这一档是眼下 / 买下后的 */
  on?: boolean
}
export interface DeedView {
  name: string
  /** 小字：片区 / 老字号 / 车站码头 */
  kind: string
  band: string
  price?: number
  owner?: string
  ownerColor?: string
  rows: readonly DeedRow[]
  note?: string
}

export function fillDeed(card: HTMLElement, v: DeedView): void {
  card.replaceChildren()
  card.style.setProperty('--band', v.band)
  const head = el('header', 'fj-deed-head')
  head.append(el('small', undefined, v.kind), el('h2', undefined, v.name))
  card.append(head)
  if (v.rows.length) {
    const dl = el('dl', 'fj-deed-rows')
    for (const r of v.rows) dl.append(el('dt', r.on ? 'on' : undefined, r.k), el('dd', r.on ? 'on' : undefined, r.v))
    card.append(dl)
  }
  const foot = el('p', 'fj-deed-foot')
  if (v.owner) {
    const chip = el('i')
    chip.style.background = v.ownerColor ?? ''
    foot.append(chip, `${v.owner}的地`)
  } else if (v.price) foot.append(`地价 ${num(v.price)}`)
  if (v.note) foot.append(el('span', undefined, v.note))
  if (foot.childNodes.length) card.append(foot)
}

// ───────── 玩法 ─────────

type Line = [term: string, text: string]
const ITEMS: Item[] = ['escape', 'freeRent', 'halfRent', 'tripleDice', 'fixedDie', 'fengshui']
const PAGES: {tab: string; lines: Line[]}[] = [
  {
    tab: '目标',
    lines: [
      ['开局', `四家各带 ${num(START_CASH)} 桂花币、各当一个桂林角色，从十字街出发`],
      ['赢', '别家全破产，只剩你一家'],
      ['物价', '第 7 回起每 3 回过路钱再涨 0.3 倍，越往后越难撑'],
      ['打烊', `打满 ${CLOSE_ROUND} 回还没分出来，身家最高的赢`],
      ['茶位', '桂花币只在桌上用；入座 ¥500 不退'],
    ],
  },
  {
    tab: '走格',
    lines: [
      ['掷骰前', '可以经营、交易、打手牌、放绝技'],
      ['工资', `每次路过十字街领 ${SALARY}`],
      ['下雨', '落在漓江水路格，顺流多漂一格'],
      ['芦笛岩', `被送进去：打出洞符、付 ${BAIL}，或者等一回合`],
      ['旺季', '每 4 回换一个片区当旺季，那里过路钱 ×1.5'],
    ],
  },
  {
    tab: '地产',
    lines: [
      ['买地', '停在空地可以买，买下就盖起吊脚楼；不买就当场拍卖'],
      ['收齐', '同片区全归你：过路钱翻倍，能盖到客栈、地标；没收齐最多到骑楼'],
      ['盖楼', '掷骰前在「经营」里盖，每层花地价一半'],
      ['车站码头', '有 1 / 2 / 3 座，收 25 / 50 / 100'],
      ['老字号', '米粉厂、三花酒坊收点数 × 4，两家都有 × 10'],
    ],
  },
  {
    tab: '周转',
    lines: [
      ['卖楼', '拆一层，退一半盖楼钱'],
      ['抵押', '只有吊脚楼的地能押给钱庄，拿地价一半；押着不收过路钱'],
      ['赎回', '付押价再加一成'],
      ['付不起', '先卖楼、押地凑钱；凑不够就破产'],
      ['破产', '欠对手的，地全归债主，楼拆回吊脚楼；欠钱庄的，地收回'],
      ['交易', '掷骰前找任意一家换地、找钱；对手觉得不亏才换'],
    ],
  },
  {
    tab: '手牌',
    lines: [
      ['抽签', '机会锦囊、桂林奇遇有好有坏；道具收进手牌，最多 3 张'],
      ...ITEMS.map((it): Line => [ITEM_NAME[it], ITEM_TIP[it].replace('掷骰前打出：', '')]),
    ],
  },
  {
    tab: '时辰',
    lines: [
      ['钟点', '6 点开局，每回走 1.2 小时，日夜轮转'],
      ['白天', '8–16 点，山、岩、江上各站和梯田过路钱翻倍'],
      ['夜里', '19 点后，步行街、东西巷、双塔、榕杉湖、西街翻倍'],
      ['景点', '银子岩落脚领 100；夜里到两江四湖夜游领 80'],
      ['全图', '格名发金的，此刻过路钱翻倍'],
    ],
  },
]

export function fillRules(panel: HTMLElement): void {
  const h = el('h1', undefined, '玩法')
  const tabs = el('div', 'fj-tabs')
  tabs.setAttribute('role', 'tablist')
  const body = el('div', 'fj-page')
  const show = (i: number) => {
    for (const [j, b] of Array.from(tabs.querySelectorAll('button')).entries())
      b.setAttribute('aria-selected', String(i === j))
    const dl = el('dl', 'fj-lines fj-in')
    for (const [k, v] of PAGES[i].lines) dl.append(el('dt', undefined, k), el('dd', undefined, v))
    body.replaceChildren(dl)
  }
  PAGES.forEach((p, i) => {
    const b = el('button', 'fj-tab', p.tab)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.addEventListener('click', () => show(i))
    tabs.append(b)
  })
  panel.append(h, tabs, body)
  show(0)
}

// ───────── 某一家 ─────────

export interface SeatDetail {
  name: string
  color: string
  face?: string
  cash: number
  worth: number
  where: string
  /** 芦笛岩里还要停几回合 */
  stuck: number
  out: boolean
  items: Item[]
  props: {name: string; level: string; boosted: boolean; mortgaged?: boolean}[]
  role?: {name: string; skill: string; passives: readonly {name: string; text: string; good: boolean}[]}
}

export function fillSeat(panel: HTMLElement, d: SeatDetail): void {
  panel.style.setProperty('--c', d.color)
  const head = el('header', 'fj-who')
  const face = el('span', 'fj-face fj-face-lg')
  if (d.face) {
    const img = el('img')
    img.src = d.face
    img.alt = ''
    face.append(img)
  }
  const title = el('div')
  title.append(
    el('h1', undefined, d.name),
    el('p', 'fj-sub', d.out ? '已出局' : d.stuck ? `在芦笛岩里，再停 ${d.stuck} 回合` : `在${d.where}`),
  )
  head.append(face, title)
  if (d.role) {
    const role = el('p', 'fj-seat-role')
    role.append(el('b', undefined, d.role.name), el('span', undefined, d.role.skill))
    title.append(role)
    if (d.role.passives.length) title.append(passiveList(d.role.passives))
  }
  const nums = el('dl', 'fj-nums')
  nums.append(el('dt', undefined, '现钱'), el('dd', undefined, num(d.cash)))
  nums.append(el('dt', undefined, '身家'), el('dd', undefined, num(d.worth)))
  nums.append(el('dt', undefined, '地产'), el('dd', undefined, String(d.props.length)))
  panel.append(head, nums)
  if (d.items.length) {
    const ul = el('ul', 'fj-chips')
    for (const it of d.items) {
      const li = el('li')
      li.append(el('b', undefined, ITEM_NAME[it]), el('span', undefined, ITEM_TIP[it]))
      ul.append(li)
    }
    panel.append(ul)
  }
  const props = el('ul', 'fj-props')
  if (!d.props.length) props.append(el('li', 'fj-none', d.out ? '地块已收归钱庄' : '还没买地'))
  for (const p of d.props) {
    const li = el('li', p.mortgaged ? 'pawned' : p.boosted ? 'boost' : undefined)
    li.append(el('span', undefined, p.name), el('small', undefined, p.mortgaged ? '抵押中' : p.level))
    props.append(li)
  }
  panel.append(props)
}
