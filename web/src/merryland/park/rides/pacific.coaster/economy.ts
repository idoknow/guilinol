/**
 * 破浪过山车「惊涛狂飙 EX」商业化与长期进度（L0 纯逻辑 · 零 THREE / 零 DOM）。
 * 钱包 / 成就一律走 GlolPlayLink（余额校验与扣减由 link 裁定）；本地进度存 COASTER_SAVE_KEY，
 * 损坏 JSON / 存储异常自动回落默认状态，绝不抛错。连坐 streak 属「同次入园」，只记内存（每次进园新建实例）。
 */
import type { GlolPlayLink } from '../../play/glol-link.ts'
import type { CoasterRunResult } from './gameplay.ts'

export const COASTER_SAVE_KEY = 'mld.pacific.coaster.ex.v1'
export const VIP_PASS_COST = 3
export const GACHA_COST = 5
export const GACHA_PITY = 5
export const ALBUM_LIGHT_REWARD = 5
export const ALBUM_FULL_REWARD = 40
export const LEGEND_ACHIEVEMENT = 'merryland.coaster.legend'
export const VERIFY_BONUS = 30

export interface CoasterStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface CoasterSkin {
  id: string
  name: string
  cost: number
  colors: readonly [string, string]
  rainbowPrism?: boolean
  dragonLamps?: boolean
}
export const COASTER_SKINS: readonly CoasterSkin[] = [
  { id: 'coral', name: '珊瑚海浪', cost: 0, colors: ['#4fc3e8', '#e8662a'] },
  { id: 'volcano', name: '熔岩海神', cost: 12, colors: ['#ff6a28', '#ffd257'] },
  { id: 'biolum', name: '星海蓝眼泪', cost: 25, colors: ['#24f0e8', '#7ef7ff'] },
  { id: 'dragon', name: '至尊金龙破浪', cost: 50, colors: ['#f5c842', '#cf3a2b'], rainbowPrism: true, dragonLamps: true },
]

export interface CoasterFrame {
  id: string
  name: string
  cost: number
}
export const COASTER_FRAMES: readonly CoasterFrame[] = [
  { id: 'pacific', name: '南洋复古票根', cost: 0 },
  { id: 'sunset', name: '漓江落日胶片', cost: 8 },
  { id: 'nightsea', name: '荧光夜海限定', cost: 18 },
  { id: 'goldssr', name: '烫金典藏 SSR', cost: 35 },
]

export const COASTER_TITLES: readonly { id: string; name: string }[] = [
  { id: 'wave-king', name: '浪尖之王' },
  { id: 'sea-god', name: '兴安海神' },
  { id: 'zero-g', name: '失重狂人' },
  { id: 'night-chaser', name: '夜海追光者' },
]

/** 6 景破浪拍立得图鉴（对应出口照片亭 6 块实体大屏）。 */
export const ALBUM_SLOTS: readonly { id: string; name: string }[] = [
  { id: 'sun-splash', name: '晴日破浪' },
  { id: 'pose-master', name: '定格名场面' },
  { id: 'night-tears', name: '荧光夜海' },
  { id: 'tsunami', name: '海神双浪' },
  { id: 'rank-s', name: '浪尖封神' },
  { id: 'prestige', name: '鎏金传说' },
]
export const NIGHT_TEAR_THRESHOLD = 0.45
const PHOTO_KEEP = 6

/** 7 天浪王航海日志（第 7 天额外解锁荧光夜海相框；满 7 天后循环）。 */
const SIGN_REWARDS: readonly { coins?: number; vip?: number; frame?: string }[] = [
  { coins: 6 },
  { vip: 1 },
  { coins: 10 },
  { coins: 8 },
  { vip: 2 },
  { coins: 15 },
  { coins: 30, frame: 'nightsea' },
]

/** 盲盒限定直出池（抽中已拥有自动折算 +10 币）。 */
const GACHA_ITEMS: readonly { kind: 'skin' | 'frame'; id: string }[] = [
  { kind: 'skin', id: 'biolum' },
  { kind: 'frame', id: 'nightsea' },
  { kind: 'frame', id: 'goldssr' },
]
const DUPE_REFUND = 10

export interface TopupRequest {
  need: number
  reason: string
}

export interface GachaPrize {
  kind: 'title' | 'skin' | 'frame' | 'coins' | 'vip' | 'refund'
  id?: string
  name: string
  amount?: number
  rare: boolean
}

export interface CoasterPhotoMeta {
  run: number
  score: number
  rank: string
  poseKind: string
  poseTitle: string
  frame: string
  skin: string
  title: string | null
  vip: boolean
}

interface CoasterSave {
  skins: string[]
  frames: string[]
  titles: string[]
  skin: string
  frame: string
  title: string | null
  freeVipLeft: number
  vipArmed: boolean
  pity: number
  pulls: number
  signLast: string | null
  signDays: number
  album: boolean[]
  albumPaid: boolean
  verifyClaimed: boolean
  runs: number
  bestScore: number
  bestRank: string | null
  photos: CoasterPhotoMeta[]
}

const defaultSave = (): CoasterSave => ({
  skins: ['coral'],
  frames: ['pacific'],
  titles: [],
  skin: 'coral',
  frame: 'pacific',
  title: null,
  freeVipLeft: 1,
  vipArmed: false,
  pity: 0,
  pulls: 0,
  signLast: null,
  signDays: 0,
  album: ALBUM_SLOTS.map(() => false),
  albumPaid: false,
  verifyClaimed: false,
  runs: 0,
  bestScore: 0,
  bestRank: null,
  photos: [],
})

const strArr = (v: unknown, allow: readonly string[]): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && allow.includes(x)))] : []
const num = (v: unknown, max = Number.MAX_SAFE_INTEGER): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.floor(v) : null

function parseSave(raw: string | null): CoasterSave {
  const d = defaultSave()
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return d
    const o = v as Record<string, unknown>
    const skinIds = COASTER_SKINS.map(x => x.id)
    const frameIds = COASTER_FRAMES.map(x => x.id)
    const titleIds = COASTER_TITLES.map(x => x.id)
    const skins = [...new Set(['coral', ...strArr(o.skins, skinIds)])]
    const frames = [...new Set(['pacific', ...strArr(o.frames, frameIds)])]
    const titles = strArr(o.titles, titleIds)
    const album = Array.isArray(o.album) && o.album.length === ALBUM_SLOTS.length ? o.album.map(x => x === true) : d.album
    const photos = Array.isArray(o.photos)
      ? o.photos.filter((p): p is CoasterPhotoMeta => !!p && typeof p === 'object' && typeof (p as CoasterPhotoMeta).score === 'number').slice(0, PHOTO_KEEP)
      : []
    return {
      skins,
      frames,
      titles,
      skin: typeof o.skin === 'string' && skins.includes(o.skin) ? o.skin : 'coral',
      frame: typeof o.frame === 'string' && frames.includes(o.frame) ? o.frame : 'pacific',
      title: typeof o.title === 'string' && titles.includes(o.title) ? o.title : null,
      freeVipLeft: num(o.freeVipLeft, 99) ?? 1,
      vipArmed: o.vipArmed === true,
      pity: num(o.pity, GACHA_PITY) ?? 0,
      pulls: num(o.pulls) ?? 0,
      signLast: typeof o.signLast === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.signLast) ? o.signLast : null,
      signDays: num(o.signDays) ?? 0,
      album,
      albumPaid: o.albumPaid === true,
      verifyClaimed: o.verifyClaimed === true,
      runs: num(o.runs) ?? 0,
      bestScore: num(o.bestScore) ?? 0,
      bestRank: typeof o.bestRank === 'string' ? o.bestRank : null,
      photos,
    }
  } catch {
    return d
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const yesterdayOf = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) - 86400000).toISOString().slice(0, 10)
}

export interface BeginRunInfo {
  vip: boolean
  streak: number
  streakMult: number
  doubleRainbow: boolean
  goldenWave: boolean
}

export interface RecordRunReport {
  tickets: number
  newlyLit: number[]
  albumComplete: boolean
  achievement: boolean
  balance: number
}

export function createCoasterEconomy(link: GlolPlayLink, storage: CoasterStorage | null = null, opts: { rng?: () => number } = {}) {
  const readDisk = (): CoasterSave => {
    try {
      return parseSave(storage ? storage.getItem(COASTER_SAVE_KEY) : null)
    } catch {
      return defaultSave()
    }
  }
  let s = readDisk()
  /** 同次入园连坐（内存，不持久化）。 */
  let streak = 0
  const write = (): void => {
    try {
      storage?.setItem(COASTER_SAVE_KEY, JSON.stringify(s))
    } catch {
      /* 存不下只记内存 */
    }
  }
  const grant = (n: number, reason: string): number => (n > 0 ? link.grantTickets(n, reason) : link.balance())

  const buyItem = (kind: 'skin' | 'frame', id: string): { ok: boolean; need?: number; balance: number; already?: boolean } => {
    const table = kind === 'skin' ? COASTER_SKINS : COASTER_FRAMES
    const item = table.find(x => x.id === id)
    if (!item) return { ok: false, balance: link.balance() }
    const owned = kind === 'skin' ? s.skins : s.frames
    if (owned.includes(id)) {
      if (kind === 'skin') s.skin = id
      else s.frame = id
      write()
      return { ok: true, already: true, balance: link.balance() }
    }
    const left = link.spendTickets(item.cost, `pacific.coaster.${kind}.${id}`)
    if (left === null) return { ok: false, need: item.cost, balance: link.balance() }
    owned.push(id)
    if (kind === 'skin') s.skin = id
    else s.frame = id
    write()
    return { ok: true, balance: left }
  }

  return {
    state(): CoasterSave & { streak: number; streakMult: number } {
      return { ...s, skins: [...s.skins], frames: [...s.frames], titles: [...s.titles], album: [...s.album], photos: [...s.photos], streak, streakMult: streak >= 3 ? 1.75 : streak === 2 ? 1.35 : 1 }
    },

    buySkin: (id: string) => buyItem('skin', id),
    buyFrame: (id: string) => buyItem('frame', id),
    equipSkin(id: string): boolean {
      if (!s.skins.includes(id)) return false
      s.skin = id
      write()
      return true
    },
    equipFrame(id: string): boolean {
      if (!s.frames.includes(id)) return false
      s.frame = id
      write()
      return true
    },
    equipTitle(id: string | null): boolean {
      if (id !== null && !s.titles.includes(id)) return false
      s.title = id
      write()
      return true
    },

    /** VIP 极速狂飙票：优先消耗免费体验券，否则扣 3 币；不足返回 need 触发补给引导。 */
    buyVipPass(): { ok: boolean; free?: boolean; need?: number; balance: number } {
      if (s.freeVipLeft > 0) {
        s.freeVipLeft--
        s.vipArmed = true
        write()
        return { ok: true, free: true, balance: link.balance() }
      }
      const left = link.spendTickets(VIP_PASS_COST, 'pacific.coaster.vip')
      if (left === null) return { ok: false, need: VIP_PASS_COST, balance: link.balance() }
      s.vipArmed = true
      write()
      return { ok: true, free: false, balance: left }
    },

    /** 开局：消耗已激活的 VIP，累计连坐并给出倍率 / 彩蛋。 */
    beginRun(): BeginRunInfo {
      streak++
      const vip = s.vipArmed
      s.vipArmed = false
      write()
      return {
        vip,
        streak,
        streakMult: streak >= 3 ? 1.75 : streak === 2 ? 1.35 : 1,
        doubleRainbow: streak === 2,
        goldenWave: streak >= 3,
      }
    },

    /** 海神盲盒：5 币/抽，第 5 抽未出稀有必保底（未拥有稀有称号，全拥有则暴击 30 币）。 */
    gacha(): { ok: boolean; need?: number; balance: number; prize?: GachaPrize; pity?: number; pulls?: number } {
      const left = link.spendTickets(GACHA_COST, 'pacific.coaster.gacha')
      if (left === null) return { ok: false, need: GACHA_COST, balance: link.balance() }
      const rng = opts.rng ?? mulberry32(0xc0a57 + s.pulls)
      s.pulls++
      s.pity++
      const r = rng()
      let prize: GachaPrize
      if (s.pity >= GACHA_PITY || r < 0.1) {
        const unowned = COASTER_TITLES.filter(t => !s.titles.includes(t.id))
        if (unowned.length > 0) {
          const t = unowned[Math.min(unowned.length - 1, Math.floor(rng() * unowned.length))]
          s.titles.push(t.id)
          prize = { kind: 'title', id: t.id, name: t.name, rare: true }
        } else {
          grant(30, 'pacific.coaster.gacha.jackpot')
          prize = { kind: 'coins', name: '暴击游乐币大奖', amount: 30, rare: true }
        }
        s.pity = 0
      } else if (r < 0.2) {
        const it = GACHA_ITEMS[Math.min(GACHA_ITEMS.length - 1, Math.floor(rng() * GACHA_ITEMS.length))]
        const owned = it.kind === 'skin' ? s.skins : s.frames
        const name = (it.kind === 'skin' ? COASTER_SKINS : COASTER_FRAMES).find(x => x.id === it.id)?.name ?? it.id
        if (owned.includes(it.id)) {
          grant(DUPE_REFUND, 'pacific.coaster.gacha.refund')
          prize = { kind: 'refund', id: it.id, name: `${name}（已拥有折算返币）`, amount: DUPE_REFUND, rare: false }
        } else {
          owned.push(it.id)
          prize = { kind: it.kind, id: it.id, name, rare: false }
        }
      } else if (r < 0.26) {
        grant(88, 'pacific.coaster.gacha.koi')
        prize = { kind: 'coins', name: '超级锦鲤大奖', amount: 88, rare: false }
      } else if (r < 0.36) {
        grant(30, 'pacific.coaster.gacha.coins')
        prize = { kind: 'coins', name: '暴击游乐币', amount: 30, rare: false }
      } else if (r < 0.52) {
        grant(15, 'pacific.coaster.gacha.coins')
        prize = { kind: 'coins', name: '游乐币', amount: 15, rare: false }
      } else if (r < 0.78) {
        grant(3, 'pacific.coaster.gacha.coins')
        prize = { kind: 'coins', name: '游乐币', amount: 3, rare: false }
      } else {
        s.freeVipLeft++
        prize = { kind: 'vip', name: 'VIP 极速狂飙体验票', amount: 1, rare: false }
      }
      write()
      return { ok: true, prize, balance: link.balance(), pity: s.pity, pulls: s.pulls }
    },

    /** 7 天浪王航海日志：同日防重领，连续跨日递增，断签回第 1 天。 */
    claimDailySignIn(todayStr: string): { ok: boolean; reason?: string; day?: number; streakDays?: number; reward?: { coins?: number; vip?: number; frame?: string }; balance: number } {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(todayStr)) return { ok: false, reason: 'bad-date', balance: link.balance() }
      if (s.signLast === todayStr) return { ok: false, reason: 'already', day: ((s.signDays - 1) % 7) + 1, balance: link.balance() }
      const days = s.signLast !== null && yesterdayOf(todayStr) === s.signLast ? s.signDays + 1 : 1
      const day = ((days - 1) % 7) + 1
      const reward = SIGN_REWARDS[day - 1]
      if (reward.coins) grant(reward.coins, 'pacific.coaster.signin')
      if (reward.vip) s.freeVipLeft += reward.vip
      if (reward.frame && !s.frames.includes(reward.frame)) s.frames.push(reward.frame)
      s.signLast = todayStr
      s.signDays = days
      write()
      return { ok: true, day, streakDays: days, reward, balance: link.balance() }
    },

    /** 一趟结算：发奖券、点图鉴（首亮 +5/格，全满 +40 + 成就）、记最佳与最近 6 张照片元数据。 */
    recordRun(result: CoasterRunResult, env: { night?: number } = {}): RecordRunReport {
      const night = env.night ?? 0
      s.runs++
      let tickets = grant(result.ticketReward, 'pacific.coaster.run')
      const paidSkin = (COASTER_SKINS.find(x => x.id === s.skin)?.cost ?? 0) > 0
      const conditions = [
        night < NIGHT_TEAR_THRESHOLD,
        result.poseKind === 'pose-cool' || result.poseKind === 'pose-legend',
        night >= NIGHT_TEAR_THRESHOLD,
        result.finaleBurst,
        result.rank === 'S' || result.rank === 'SS' || result.rank === 'SSS',
        paidSkin || result.rank === 'SSS',
      ]
      const newlyLit: number[] = []
      for (let i = 0; i < ALBUM_SLOTS.length; i++) {
        if (conditions[i] && !s.album[i]) {
          s.album[i] = true
          newlyLit.push(i)
          tickets = grant(ALBUM_LIGHT_REWARD, 'pacific.coaster.album')
        }
      }
      const albumComplete = s.album.every(Boolean)
      let achievement = false
      if (albumComplete && !s.albumPaid) {
        s.albumPaid = true
        tickets = grant(ALBUM_FULL_REWARD, 'pacific.coaster.album.full')
        achievement = link.achievement(LEGEND_ACHIEVEMENT)
      }
      if (result.score > s.bestScore) {
        s.bestScore = result.score
        s.bestRank = result.rank
      }
      s.photos.unshift({
        run: s.runs,
        score: result.score,
        rank: result.rank,
        poseKind: result.poseKind,
        poseTitle: result.poseTitle,
        frame: s.frame,
        skin: s.skin,
        title: s.title,
        vip: result.vip,
      })
      s.photos = s.photos.slice(0, PHOTO_KEEP)
      write()
      return { tickets, newlyLit, albumComplete, achievement, balance: link.balance() }
    },

    /** 主城充值口预留：有全局钩子走钩子，否则返回本地补给引导。 */
    requestTopup(need: number, reason: string): { ok: boolean; hooked: boolean; need: number; reason: string; hint?: string } {
      const hook = (globalThis as { __mldTopupHook?: (req: TopupRequest) => void }).__mldTopupHook
      if (typeof hook === 'function') {
        hook({ need, reason })
        return { ok: true, hooked: true, need, reason }
      }
      return {
        ok: false,
        hooked: false,
        need,
        reason,
        hint: `还差 ${need} 币：去游乐场赢券、领每日签到，或在 ?verify 模式领取本机测试体验币 +${VERIFY_BONUS}。`,
      }
    },

    /** 仅 ?verify 模式由宿主传入 true：本机测试体验币 +30，一次性。 */
    claimVerifyBonus(isVerify: boolean): { ok: boolean; reason?: string; balance: number } {
      if (!isVerify) return { ok: false, reason: 'not-verify', balance: link.balance() }
      if (s.verifyClaimed) return { ok: false, reason: 'already', balance: link.balance() }
      s.verifyClaimed = true
      const balance = grant(VERIFY_BONUS, 'pacific.coaster.verify')
      write()
      return { ok: true, balance }
    },
  }
}

export type CoasterEconomy = ReturnType<typeof createCoasterEconomy>