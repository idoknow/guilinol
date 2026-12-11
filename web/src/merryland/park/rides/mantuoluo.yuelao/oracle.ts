/**
 * 月老阁 · 灵签祈缘（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * - 36 支灵签库 FORTUNES：凡缘 10 / 良缘 10 / 佳偶 6 / 天赐 4 / 三生红鸾 6，签文全原创（漓江 / 灵湖 / 风雨桥 / 象山意象）。
 * - 祈缘四档 OFFERINGS（免费日限 1 次），10 抽保底天赐、30 抽保底红鸾；连签 3 日红鸾权重 ×1.5，连签 7 日当日首签保底佳偶。
 * - 刻锁（木牌 / 玉锁，最多 16 枚）与放灯（莲灯 / 天灯）走同一奖券钱包（GlolPlayLink），余额不足一律不扣不改。
 * - 缘契码：6 位无歧义大写码（YL + 3 位载荷 + 1 位校验），零后端双向互测，同对结果稳定对称。
 * - 27 秒殿内巡礼状态机：敬香(0..9s) → 问卜(9..17s) → 放灯(17..27s)，与 seat.ts 追加的 tourPhase 同一边界。
 * - 持久化 localStorage['mld.yuelao.profile.v1']：坏 JSON / 脏字段优雅兜底；storage 为 null 或读写抛错只记内存。
 */
import type { GlolPlayLink } from '../../play/glol-link.ts'
import type { StampStorage } from '../../play/stamps.ts'

// ── 灵签库 ──────────────────────────────────────────────────────────────

export type FortuneTier = 'minor' | 'good' | 'great' | 'supreme' | 'mythic'
export type BondElement = '水月' | '青鸾' | '红豆' | '松风' | '金桂' | '紫微'
export type SkyLevel = 0 | 1 | 2 | 3

export interface Fortune {
  readonly id: number
  readonly numCn: string
  readonly tier: FortuneTier
  readonly tierLabel: string
  readonly title: string
  readonly poem: string
  readonly modernNote: string
  readonly luckyTrait: string
  readonly bondElement: BondElement
  readonly rewardTickets: number
  readonly skyLevel: SkyLevel
}

export const TIER_LABELS: Readonly<Record<FortuneTier, string>> = {
  minor: '凡缘·小吉',
  good: '良缘·中吉',
  great: '佳偶·大吉',
  supreme: '天赐·上上签',
  mythic: '三生红鸾·绝世隐藏签',
}

const TIER_REWARD: Readonly<Record<FortuneTier, number>> = { minor: 0, good: 0, great: 1, supreme: 3, mythic: 8 }
const TIER_SKY: Readonly<Record<FortuneTier, SkyLevel>> = { minor: 0, good: 0, great: 1, supreme: 2, mythic: 3 }

/** [title, poem, modernNote, luckyTrait, bondElement]，按品级从低到高排列（id = 下标 + 1）。 */
const RAW: readonly (readonly [string, string, string, string, BondElement])[] = [
  // 凡缘·小吉 1..10
  ['漓水初逢', '漓江初涨一篙春，渡口逢君未问名。', '有些心动很轻，像漓江江面刚起的那层薄雾。', '渡口借伞遇故人', '水月'],
  ['桃溪问路', '桃花夹岸迷归路，溪口有人指远桥。', '迷路也没关系，总有人愿意为你指一次方向。', '桃花树下递纸巾', '青鸾'],
  ['灵湖拾叶', '灵湖一叶落肩头，拾起方知秋已深。', '缘分有时是一片叶子，刚好落在你肩上。', '并肩躲一场太阳雨', '松风'],
  ['石桥让伞', '风雨桥头人让伞，半肩湿处半肩晴。', '他伞偏过来的那三厘米，比情话诚实多了。', '雨天共撑一把伞', '水月'],
  ['象山晚照', '象山衔住半江日，晚照替人红脸颊。', '脸红不是夕阳的错，是身边刚好站着谁。', '黄昏同看一场落日', '金桂'],
  ['桂巷闻香', '金桂落满青石巷，香里逢人一笑轻。', '记住一个人，有时先从记住一阵香气开始。', '桂花香里说晚安', '金桂'],
  ['竹筏听雨', '竹筏听雨漓江上，半程闲话半程歌。', '能聊得来的人，连沉默都不会觉得尴尬。', '同船听完一场雨', '松风'],
  ['灯市回眸', '灯市长街人似水，回眸灯火恰阑珊。', '人海里那一次回头，你其实也看见了吧。', '灯会猜中同一谜', '紫微'],
  ['茶摊小坐', '山茶一碗留人坐，闲话半日胜千书。', '舒服的关系，是坐着不说话也有茶的回甘。', '一碗油茶分两半', '红豆'],
  ['月台候船', '明月随人候晚船，江声先替说相思。', '等待本身不苦，苦的是没有一起等的人。', '末班船留一个位', '水月'],
  // 良缘·中吉 11..20
  ['风雨同桥', '风雨桥横千嶂雨，与君同立看云开。', '躲雨躲成了同路人，这场雨下得刚刚好。', '桥洞躲雨聊到晴', '青鸾'],
  ['漓水同舟', '漓水同舟三百里，青山两岸替传情。', '同一条船坐得久了，连风景都像在帮忙。', '竹筏漂过九马山', '水月'],
  ['桃汛寄书', '桃花汛涨春三月，一纸轻书抵万金。', '认真写下的字，比秒回的表情包更动人。', '手写一张明信片', '红豆'],
  ['灵湖映月', '灵湖夜静双月影，一在波心一在心。', '月亮掉进湖里的那天，你掉进了谁心里。', '湖心亭分一副耳机', '水月'],
  ['松风递盏', '松风递盏云深处，饮罢青山各少年。', '一起喝过茶的人，再见面就不算陌生人。', '山顶共饮一壶茶', '松风'],
  ['桂雨同行', '桂雨纷纷落满肩，同行不觉路三千。', '路远不怕，怕的是身边没有想说话的人。', '桂花雨里并肩走', '金桂'],
  ['象鼻盟鸥', '象山鼻下鸥盟在，来去年年认旧人。', '被记住的感觉很好，尤其是被一个人记住。', '喂过同一群江鸥', '青鸾'],
  ['渔火问渡', '渔火一星江上暖，问渡人归月满篷。', '深夜留的那盏灯，是成年人最贵的情话。', '夜航留一盏渔火', '紫微'],
  ['石径拾星', '石径拾星归去晚，一肩清露一肩光。', '愿意陪你走夜路的人，心里一定装着你。', '散场后绕远送你', '紫微'],
  ['春山可望', '春山可望云开路，来日方长莫问期。', '不用急着要答案，好的关系经得起慢慢来。', '约定明年看桃花', '松风'],
  // 佳偶·大吉 21..26
  ['双塔映心', '日月双塔映江心，两影相叠不分离。', '有些人一出现，你的未来就有了具体形状。', '双塔下同时许愿', '水月'],
  ['青鸾引路', '青鸾引路过山海，一路桃花一路君。', '原来绕了那么远的路，是为了刚好遇见你。', '迷路走进同条巷', '青鸾'],
  ['红豆成双', '红豆生南漓水畔，一枝并蒂两心知。', '喜欢藏不住的，捂住嘴巴也会从眼睛跑出来。', '书签夹一粒红豆', '红豆'],
  ['金桂结缡', '金桂香中结两姓，满堂月色作媒人。', '最好的官宣，是所有人都说你们早就该在一起。', '桂花树下换信物', '金桂'],
  ['明月满舟', '明月满舟风满袖，此生合与故人同。', '见过你笑的样子之后，别人的笑都成了将就。', '满月夜泛舟灵湖', '水月'],
  ['松风证盟', '松风为证山为聘，一诺清风二十年。', '承诺不用很大声，山听得见，风也听得见。', '山顶挂一枚木牌', '松风'],
  // 天赐·上上签 27..30
  ['天赐良缘', '天赐良缘漓水长，青山为聘月为堂。', '这世上的刚刚好，都是有人偷偷努力了很久。', '求婚选在日出时', '紫微'],
  ['紫微照命', '紫微一夜照灵湖，命里桃花次第开。', '你等的那个人，正在穿过人海向你赶来。', '流星落时许同愿', '紫微'],
  ['鸾凤和鸣', '鸾凤和鸣风雨桥，一江春水奏笙箫。', '势均力敌又彼此心软，这就是顶配的爱情。', '合奏一曲凤求凰', '青鸾'],
  ['星河渡鹊', '星河今夜渡双星，不羡神仙只羡卿。', '银河再宽也宽不过，两个人想见面的心。', '七夕放一盏天灯', '紫微'],
  // 三生红鸾·绝世隐藏签 31..36
  ['三生红鸾', '三生石上红鸾动，漓水为盟月作证。', '有些人不是遇见，是重逢，三生之前就约好了。', '初见便觉是重逢', '红豆'],
  ['龙隐灵湖', '龙隐灵湖千载月，一朝出水为卿来。', '藏了千年的温柔，只为在你面前浮出水面。', '湖底捞起旧铜钱', '水月'],
  ['凤栖象山', '凤栖象山云作巢，万里长空一念归。', '飞得再远的鸟，也有一个一想就心软的方向。', '象山同看云海生', '青鸾'],
  ['月满三江', '月满三江潮尽平，人间天上两圆成。', '所有兜兜转转，原来都在为今晚的圆满让路。', '三江口放双莲灯', '水月'],
  ['桂宫折桂', '桂宫深处折金枝，赠与人间第一痴。', '把最好的运气折下来，别在离心脏最近的地方。', '金桂第一枝予你', '金桂'],
  ['紫微帝星', '紫微帝星临凡夜，满天星斗让三分。', '今晚整片星空都在加班，只为给你们打光。', '星空下交换姓名', '紫微'],
]

const CN_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'] as const

/** 1..36 → '第壹签'..'第叁拾陆签'。 */
function numCn(n: number): string {
  const tens = Math.floor(n / 10)
  const ones = n % 10
  let s = '第'
  if (tens > 0) s += (tens > 1 ? CN_DIGITS[tens] : '') + '拾'
  if (ones > 0) s += CN_DIGITS[ones]
  return s + '签'
}

const tierAt = (i: number): FortuneTier => (i < 10 ? 'minor' : i < 20 ? 'good' : i < 26 ? 'great' : i < 30 ? 'supreme' : 'mythic')

export const FORTUNES: readonly Fortune[] = RAW.map(([title, poem, modernNote, luckyTrait, bondElement], i) => {
  const tier = tierAt(i)
  return {
    id: i + 1,
    numCn: numCn(i + 1),
    tier,
    tierLabel: TIER_LABELS[tier],
    title,
    poem,
    modernNote,
    luckyTrait,
    bondElement,
    rewardTickets: TIER_REWARD[tier],
    skyLevel: TIER_SKY[tier],
  }
})

export const fortuneById = (id: number): Fortune | null =>
  Number.isInteger(id) && id >= 1 && id <= FORTUNES.length ? FORTUNES[id - 1] : null

// ── 祈缘档位与仪式价格 ──────────────────────────────────────────────────

export type OfferingId = 'free' | 'bamboo' | 'gilt' | 'grand'

export interface Offering {
  readonly id: OfferingId
  readonly name: string
  readonly cost: number
  /** 免费档每日次数上限（其余档不限）。 */
  readonly dailyLimit?: number
  /** 叠加在签面天象上的全岛天象增量（最终封顶 3）。 */
  readonly skyBoost: SkyLevel
  readonly rates: Readonly<Record<FortuneTier, number>>
}

export const OFFERINGS: Readonly<Record<OfferingId, Offering>> = {
  free: { id: 'free', name: '清香初祈', cost: 0, dailyLimit: 1, skyBoost: 0, rates: { minor: 0.36, good: 0.38, great: 0.18, supreme: 0.065, mythic: 0.015 } },
  bamboo: { id: 'bamboo', name: '清心竹签', cost: 2, skyBoost: 0, rates: { minor: 0.28, good: 0.38, great: 0.23, supreme: 0.09, mythic: 0.02 } },
  gilt: { id: 'gilt', name: '鎏金灵签', cost: 8, skyBoost: 1, rates: { minor: 0.0, good: 0.22, great: 0.46, supreme: 0.24, mythic: 0.08 } },
  grand: { id: 'grand', name: '三生红鸾大典', cost: 25, skyBoost: 3, rates: { minor: 0.0, good: 0.0, great: 0.25, supreme: 0.50, mythic: 0.25 } },
}

export const RITUAL_COSTS = { woodPlaque: 5, jadeLock: 15, lotusLantern: 3, skyLantern: 12 } as const

// ── 文本清洗与日期 ──────────────────────────────────────────────────────

/** 纯文本防 XSS：去尖括号与控制字符，trim 后按码点截断。 */
export function cleanText(s: string, maxChars: number): string {
  const chars: string[] = []
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    if (ch !== '<' && ch !== '>' && c >= 32 && c !== 127) chars.push(ch)
  }
  return Array.from(chars.join('').trim()).slice(0, maxChars).join('')
}

/** 本地自然日键 'YYYY-MM-DD'。 */
export function dayKey(ms: number): string {
  const d = new Date(ms)
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 前一自然日键（跨月 / 跨年由 Date 进位）。 */
function prevDayKey(ms: number): string {
  const d = new Date(ms)
  d.setDate(d.getDate() - 1)
  return dayKey(d.getTime())
}

// ── 持久化状态 ──────────────────────────────────────────────────────────

export const YUELAO_PROFILE_KEY = 'mld.yuelao.profile.v1'

export type LockKind = 'wood' | 'jade'
export type LockEmblem = 'knot' | 'moon' | 'crane' | 'lotus' | 'laurel' | 'star'
const LOCK_EMBLEMS: readonly LockEmblem[] = ['knot', 'moon', 'crane', 'lotus', 'laurel', 'star']
export const MAX_LOCKS = 16

export interface WishLock {
  readonly id: string
  readonly kind: LockKind
  readonly nameA: string
  readonly nameB: string
  readonly wish: string
  readonly emblem: LockEmblem
  readonly createdAt: number
  readonly slotIndex: number
}

export interface YuelaoProfile {
  totalDraws: number
  /** 距上次天赐及以上的抽数（到 9 时下一抽保底）。 */
  pityGreat: number
  /** 距上次红鸾的抽数（到 29 时下一抽保底）。 */
  pityMythic: number
  collectedIds: number[]
  streakDays: number
  lastDayKey: string
  freeUsedDayKey: string
  grandCount: number
  locks: WishLock[]
  lanternsReleased: number
  lastFortuneId: number | null
}

const emptyProfile = (): YuelaoProfile => ({
  totalDraws: 0,
  pityGreat: 0,
  pityMythic: 0,
  collectedIds: [],
  streakDays: 0,
  lastDayKey: '',
  freeUsedDayKey: '',
  grandCount: 0,
  locks: [],
  lanternsReleased: 0,
  lastFortuneId: null,
})

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const uint = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)
const dayStr = (v: unknown): string => (typeof v === 'string' && DAY_RE.test(v) ? v : '')

function parseLock(v: unknown): WishLock | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (o.kind !== 'wood' && o.kind !== 'jade') return null
  if (typeof o.id !== 'string' || !o.id) return null
  if (typeof o.nameA !== 'string' || typeof o.nameB !== 'string' || typeof o.wish !== 'string') return null
  const slot = uint(o.slotIndex)
  if (slot >= MAX_LOCKS) return null
  const emblem = LOCK_EMBLEMS.includes(o.emblem as LockEmblem) ? (o.emblem as LockEmblem) : 'knot'
  return {
    id: o.id,
    kind: o.kind,
    nameA: cleanText(o.nameA, 8) || '有缘人',
    nameB: cleanText(o.nameB, 8) || '有缘人',
    wish: cleanText(o.wish, 16),
    emblem,
    createdAt: uint(o.createdAt),
    slotIndex: slot,
  }
}

/** 读盘：null / 坏 JSON / 脏字段一律兜底；锁按 slot 去重、最多 16 枚。 */
export function parseProfile(raw: string | null): YuelaoProfile {
  const p = emptyProfile()
  if (!raw) return p
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return p
  }
  if (!v || typeof v !== 'object') return p
  const o = v as Record<string, unknown>
  p.totalDraws = uint(o.totalDraws)
  p.pityGreat = Math.min(9, uint(o.pityGreat))
  p.pityMythic = Math.min(29, uint(o.pityMythic))
  if (Array.isArray(o.collectedIds)) {
    p.collectedIds = [...new Set(o.collectedIds.filter((x): x is number => Number.isInteger(x) && x >= 1 && x <= 36))]
  }
  p.streakDays = uint(o.streakDays)
  p.lastDayKey = dayStr(o.lastDayKey)
  p.freeUsedDayKey = dayStr(o.freeUsedDayKey)
  p.grandCount = uint(o.grandCount)
  p.lanternsReleased = uint(o.lanternsReleased)
  p.lastFortuneId = fortuneById(uint(o.lastFortuneId)) ? uint(o.lastFortuneId) : null
  if (Array.isArray(o.locks)) {
    const seen = new Set<number>()
    for (const item of o.locks) {
      const lock = parseLock(item)
      if (!lock || seen.has(lock.slotIndex)) continue
      seen.add(lock.slotIndex)
      p.locks.push(lock)
      if (p.locks.length >= MAX_LOCKS) break
    }
  }
  return p
}

// ── 祈缘服务 ────────────────────────────────────────────────────────────

export type DrawResult =
  | { ok: true; fortune: Fortune; usedFree: boolean; cost: number; reward: number; balance: number; isNew: boolean; skyLevel: SkyLevel; achievementUnlocked: string | null }
  | { ok: false; reason: 'daily_used' | 'insufficient_tickets'; need: number; balance: number }

export type AddLockResult =
  | { ok: true; lock: WishLock; cost: number; balance: number }
  | { ok: false; reason: 'empty_wish' | 'insufficient_tickets'; need?: number; balance: number }

export type LanternResult =
  | { ok: true; kind: 'lotus' | 'sky'; cost: number; balance: number; wish: string }
  | { ok: false; reason: 'insufficient_tickets'; need: number; balance: number }

export interface YuelaoService {
  draw(tierId: OfferingId): DrawResult
  addLock(input: { kind: LockKind; nameA: string; nameB: string; wish: string; emblem: LockEmblem }): AddLockResult
  releaseLantern(kind: 'lotus' | 'sky', wish?: string): LanternResult
  profile(): YuelaoProfile
  /** 单测辅助：清掉当日免费签占用（不动其余状态）。 */
  resetDailyForTest(): void
}

const TIER_ORDER: readonly FortuneTier[] = ['minor', 'good', 'great', 'supreme', 'mythic']
const TIER_RANK: Readonly<Record<FortuneTier, number>> = { minor: 0, good: 1, great: 2, supreme: 3, mythic: 4 }

/**
 * 月老阁祈缘服务。link 是钱包 / 成就的唯一入口（不足不扣不改）；storage 为 null 或读写抛错时档案只记内存。
 * now / rng 可注入供单测与回放；默认 rng 属玩法模块随机（非交通 / 行人模拟流）。
 */
export function createYuelaoService(
  link: GlolPlayLink,
  storage: StampStorage | null,
  opts?: { now?: () => number; rng?: () => number },
): YuelaoService {
  const now = opts?.now ?? Date.now
  const rng = opts?.rng ?? Math.random // rng:module
  const readDisk = (): YuelaoProfile | null => {
    if (!storage) return null
    try {
      const raw = storage.getItem(YUELAO_PROFILE_KEY)
      return raw === null ? null : parseProfile(raw)
    } catch {
      return null
    }
  }
  let p = readDisk() ?? emptyProfile()
  let lockSeq = 0
  const save = () => {
    if (!storage) return
    try {
      storage.setItem(YUELAO_PROFILE_KEY, JSON.stringify(p))
    } catch {
      /* 配额满 / 被禁用：内存档案照常 */
    }
  }

  /** 按权重抽品级；floor 之下的品级权重清零，红鸾连签加成后再归一。 */
  const pickTier = (off: Offering, floor: FortuneTier, mythicBoost: boolean): FortuneTier => {
    const weights = TIER_ORDER.map(t => (TIER_RANK[t] < TIER_RANK[floor] ? 0 : off.rates[t] * (mythicBoost && t === 'mythic' ? 1.5 : 1)))
    const total = weights.reduce((a, b) => a + b, 0)
    let r = rng() * total
    for (let i = 0; i < TIER_ORDER.length; i++) {
      r -= weights[i]
      if (r < 0) return TIER_ORDER[i]
    }
    for (let i = TIER_ORDER.length - 1; i >= 0; i--) if (weights[i] > 0) return TIER_ORDER[i]
    return floor
  }

  const pickFortune = (tier: FortuneTier): Fortune => {
    const pool = FORTUNES.filter(f => f.tier === tier)
    return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))]
  }

  return {
    draw(tierId) {
      const off = OFFERINGS[tierId]
      const t = now()
      const today = dayKey(t)
      if (off.dailyLimit && p.freeUsedDayKey === today) {
        return { ok: false, reason: 'daily_used', need: 0, balance: link.balance() }
      }
      let balance = link.balance()
      if (off.cost > 0) {
        if (balance < off.cost) return { ok: false, reason: 'insufficient_tickets', need: off.cost, balance }
        const after = link.spendTickets(off.cost, `yuelao.draw.${off.id}`)
        if (after === null) return { ok: false, reason: 'insufficient_tickets', need: off.cost, balance: link.balance() }
        balance = after
      }
      // 跨自然日签到：连签 +1，断签重置 1；当日首签在更新 lastDayKey 前判定。
      const firstToday = p.lastDayKey !== today
      if (firstToday) {
        p.streakDays = p.lastDayKey === prevDayKey(t) ? p.streakDays + 1 : 1
        p.lastDayKey = today
      }
      let floor: FortuneTier = 'minor'
      if (p.pityMythic >= 29) floor = 'mythic'
      else if (p.pityGreat >= 9) floor = 'supreme'
      else if (firstToday && p.streakDays >= 7) floor = 'great'
      const fortune = pickFortune(pickTier(off, floor, p.streakDays >= 3))
      const reward = fortune.rewardTickets
      if (reward > 0) balance = link.grantTickets(reward, `yuelao.reward.${fortune.id}`)
      const isNew = !p.collectedIds.includes(fortune.id)
      if (isNew) p.collectedIds.push(fortune.id)
      p.totalDraws++
      p.pityGreat = TIER_RANK[fortune.tier] >= TIER_RANK.supreme ? 0 : p.pityGreat + 1
      p.pityMythic = fortune.tier === 'mythic' ? 0 : p.pityMythic + 1
      if (off.dailyLimit) p.freeUsedDayKey = today
      if (off.id === 'grand') p.grandCount++
      p.lastFortuneId = fortune.id
      const candidates = ['yuelao.first']
      if (fortune.tier === 'mythic') candidates.push('yuelao.mythic')
      if (off.id === 'grand') candidates.push('yuelao.grand')
      if (p.streakDays >= 7) candidates.push('yuelao.streak7')
      if (p.collectedIds.length === FORTUNES.length) candidates.push('yuelao.all36')
      let achievementUnlocked: string | null = null
      for (const id of candidates) {
        if (link.achievement(id) && achievementUnlocked === null) achievementUnlocked = id
      }
      save()
      const skyLevel = Math.min(3, fortune.skyLevel + off.skyBoost) as SkyLevel
      return { ok: true, fortune, usedFree: Boolean(off.dailyLimit), cost: off.cost, reward, balance, isNew, skyLevel, achievementUnlocked }
    },
    addLock(input) {
      const nameA = cleanText(input.nameA, 8) || '有缘人'
      const nameB = cleanText(input.nameB, 8) || '有缘人'
      const wish = cleanText(input.wish, 16)
      if (!wish) return { ok: false, reason: 'empty_wish', balance: link.balance() }
      const cost = input.kind === 'wood' ? RITUAL_COSTS.woodPlaque : RITUAL_COSTS.jadeLock
      if (link.balance() < cost) return { ok: false, reason: 'insufficient_tickets', need: cost, balance: link.balance() }
      const balance = link.spendTickets(cost, `yuelao.lock.${input.kind}`)
      if (balance === null) return { ok: false, reason: 'insufficient_tickets', need: cost, balance: link.balance() }
      if (p.locks.length >= MAX_LOCKS) p.locks.shift()
      let slotIndex = 0
      while (p.locks.some(l => l.slotIndex === slotIndex)) slotIndex++
      const createdAt = now()
      const emblem = LOCK_EMBLEMS.includes(input.emblem) ? input.emblem : 'knot'
      const lock: WishLock = { id: `yl-${createdAt.toString(36)}-${lockSeq++}`, kind: input.kind, nameA, nameB, wish, emblem, createdAt, slotIndex }
      p.locks.push(lock)
      save()
      return { ok: true, lock, cost, balance }
    },
    releaseLantern(kind, wish) {
      const cost = kind === 'lotus' ? RITUAL_COSTS.lotusLantern : RITUAL_COSTS.skyLantern
      if (link.balance() < cost) return { ok: false, reason: 'insufficient_tickets', need: cost, balance: link.balance() }
      const balance = link.spendTickets(cost, `yuelao.lantern.${kind}`)
      if (balance === null) return { ok: false, reason: 'insufficient_tickets', need: cost, balance: link.balance() }
      const text = cleanText(wish ?? '', 16) || '愿得一心人'
      p.lanternsReleased++
      save()
      return { ok: true, kind, cost, balance, wish: text }
    },
    profile() {
      return { ...p, collectedIds: [...p.collectedIds], locks: p.locks.map(l => ({ ...l })) }
    },
    resetDailyForTest() {
      p.freeUsedDayKey = ''
      save()
    },
  }
}

// ── 双向红线缘契码 ──────────────────────────────────────────────────────

/** 32 字符无歧义集（去 0/1/I/O）。 */
export const BOND_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (const ch of s) {
    h ^= ch.codePointAt(0) ?? 0
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** 名字 → 9 位缘 hash（0..511）。 */
export function bondNameHash(name: string): number {
  return fnv1a(name.trim()) % 512
}

/**
 * 缘契码：'YL' + 3 位 base32 载荷（9 位名 hash << 6 | 签号 − 1）+ 1 位加权和校验，共 6 字符。
 * 签号不在 1..36 抛 RangeError。
 */
export function encodeBondCode(name: string, fortuneId: number): string {
  if (!Number.isInteger(fortuneId) || fortuneId < 1 || fortuneId > FORTUNES.length) {
    throw new RangeError(`fortuneId 须在 1..${FORTUNES.length}：${fortuneId}`)
  }
  const payload = (bondNameHash(name) << 6) | (fortuneId - 1)
  let body = 'YL'
  for (let i = 2; i >= 0; i--) body += BOND_ALPHABET[(payload >> (5 * i)) & 31]
  let sum = 0
  for (let i = 0; i < body.length; i++) sum += BOND_ALPHABET.indexOf(body[i]) * (i + 1)
  return body + BOND_ALPHABET[sum % 32]
}

export function parseBondCode(code: string): { valid: boolean; hash: number; fortuneId: number } {
  const fail = { valid: false, hash: 0, fortuneId: 0 }
  const c = code.trim().toUpperCase()
  if (!/^YL[2-9A-HJ-NP-Z]{4}$/.test(c)) return fail
  let sum = 0
  for (let i = 0; i < 5; i++) sum += BOND_ALPHABET.indexOf(c[i]) * (i + 1)
  if (BOND_ALPHABET[sum % 32] !== c[5]) return fail
  let payload = 0
  for (let i = 2; i < 5; i++) payload = payload * 32 + BOND_ALPHABET.indexOf(c[i])
  const fortuneId = (payload & 63) + 1
  if (fortuneId > FORTUNES.length) return fail
  return { valid: true, hash: payload >> 6, fortuneId }
}

const PAIR_TITLES = ['灵湖初遇·细水长流', '风雨同桥·渐入佳境', '漓水同舟·心有灵犀', '三生红鸾·天作之合'] as const
const PAIR_TAGS = ['来日方长', '双向靠近', '双向奔赴', '命定之人'] as const
const PAIR_VERSES = [
  '漓水不深，刚好照见两个人的影子。',
  '风雨桥长，走到中间刚好遇见你。',
  '桃花开满两岸，都不及你回头一眼。',
  '明月落在灵湖心，你落在我心上。',
  '青鸾绕过山海，只为衔来一根红线。',
  '金桂香里许的愿，风一吹就应验。',
] as const

export type PairResult =
  | { valid: true; score: number; title: string; verse: string; tag: string; partnerFortune: Fortune }
  | { valid: false; reason: string }

/**
 * 双向互测：对 (名 hash, 签号) 排序后取对称 hash，A 测 B 与 B 测 A 同分同题。
 * score 恒在 86.0..99.9（高情绪价值，不出现伤人的低分）。
 */
export function pairFortune(myName: string, myFortuneId: number, partnerCode: string): PairResult {
  if (!fortuneById(myFortuneId)) return { valid: false, reason: '自己的签号不在 1..36，请先摇一支签' }
  const parsed = parseBondCode(partnerCode)
  if (!parsed.valid) return { valid: false, reason: '缘契码无效：请核对 6 位大写字符（不含 0/1/I/O）' }
  const a = bondNameHash(myName) * 64 + (myFortuneId - 1)
  const b = parsed.hash * 64 + (parsed.fortuneId - 1)
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const h = fnv1a(`YL:${lo}:${hi}`)
  const score = Math.round((86 + (h % 140) / 10) * 10) / 10
  const band = score >= 97 ? 3 : score >= 93 ? 2 : score >= 89 ? 1 : 0
  return {
    valid: true,
    score,
    title: PAIR_TITLES[band],
    verse: PAIR_VERSES[h % PAIR_VERSES.length],
    tag: PAIR_TAGS[band],
    partnerFortune: FORTUNES[parsed.fortuneId - 1],
  }
}

// ── 27 秒殿内巡礼状态机 ─────────────────────────────────────────────────

export type TourPhase = 'incense' | 'oracle' | 'lantern'
export const TOUR_ORACLE_S = 9
export const TOUR_LANTERN_S = 17
export const TOUR_END_S = 27

/** 与 seat.ts 追加的 tourPhase 同一边界（seat 侧零依赖自含，此处供状态机用）。 */
function phaseAt(rideT: number): TourPhase {
  if (!Number.isFinite(rideT) || rideT < TOUR_ORACLE_S) return 'incense'
  if (rideT < TOUR_LANTERN_S) return 'oracle'
  return 'lantern'
}

export interface TourRitualSnapshot {
  readonly phase: TourPhase
  /** 敬香次数（0..3）。 */
  readonly incenseCount: number
  /** 灵气 0..1（incenseCount / 3）。 */
  readonly qi: number
  readonly oracleDrawn: boolean
  readonly lanternReleased: boolean
  readonly done: boolean
}

export interface TourRitual {
  reset(): void
  step(rideT: number): TourRitualSnapshot
  /** F 键：敬香幕最多 3 次；问卜幕即时调 drawFn 摇免费巡礼签（仅一次）；放灯幕放飞水灯（仅一次）。 */
  press(rideT: number, drawFn?: () => void): TourRitualSnapshot
  snapshot(): TourRitualSnapshot
}

export function createTourRitual(): TourRitual {
  let phase: TourPhase = 'incense'
  let incenseCount = 0
  let oracleDrawn = false
  let lanternReleased = false
  let done = false
  const snapshot = (): TourRitualSnapshot => ({ phase, incenseCount, qi: incenseCount / 3, oracleDrawn, lanternReleased, done })
  return {
    reset() {
      phase = 'incense'
      incenseCount = 0
      oracleDrawn = false
      lanternReleased = false
      done = false
    },
    step(rideT) {
      phase = phaseAt(rideT)
      if (Number.isFinite(rideT) && rideT >= TOUR_END_S) done = true
      return snapshot()
    },
    press(rideT, drawFn) {
      phase = phaseAt(rideT)
      if (!done) {
        if (phase === 'incense') incenseCount = Math.min(3, incenseCount + 1)
        else if (phase === 'oracle' && !oracleDrawn) {
          oracleDrawn = true
          drawFn?.()
        } else if (phase === 'lantern') lanternReleased = true
      }
      return snapshot()
    },
    snapshot,
  }
}