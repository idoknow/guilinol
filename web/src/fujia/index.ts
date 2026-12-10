/**
 * 富甲天下：甲天下桌游馆里的桂林游线桌游。副玩法模块，自带渲染器。
 * 玩家在主城捏的人、穿的衣服进到棋盘小世界里走格子；局内用桂花币，入座扣主城钱包 ¥500（纯消费不退）。
 * 三家对手按种子各当一个桂林角色先入座，你在剩下的角色里挑；回合流程在 flow.ts。
 */
import './fujia.css'
import {type Avatar, defaultAvatar, starterOutfit} from '../../../lib/avatar'
import {chargeFujiaEntry} from '../game/commerce'
import {getActiveSaveSnapshot} from '../game/save'
import type {PlayModule} from '../play-module'
import {currentAvatar} from '../walk/character'
import {TILES, type SeatDef, type SeatLook} from './contract'
import {playGame} from './flow'
import {type ClockView, type Hud, type SeatDetail, type SeatView, type TileMark, createHud} from './hud'
import {type Panels, createPanels} from './panels'
import {ROLES, ROLE_IDS, type RoleId} from './roles'
import {skillBlock} from './skills'
import {
  CLOSE_ROUND,
  START_CASH,
  type Game,
  boostedNow,
  hourOf,
  inflation,
  netWorth,
  newGame,
  seededRng,
  standing,
} from './rules'
import {createScene} from './scene'
import {GROUP_NAME} from './sheets'
import {ITEM_SHORT, type Table, deedOf, levelText} from './table'

/** 茶位费（主城钱）：一人一局，纯消费不退 */
export const FUJIA_FEE = 500

/** 对手的长相：主城同一条捏人管线；角色配饰（斗笠、鲁班尺、药篓…）由场景按 role 挂 */
function npc(body: Avatar['body'], hair: Avatar['hair'], look: Avatar['look'], top: string, skin: number): SeatLook {
  const avatar: Avatar = {...defaultAvatar(0), body, hair, look, skin, hairColor: body === 'f' ? 0 : 1}
  return {avatar, outfit: {...starterOutfit(look), top}}
}

/** 十个角色当对手坐上桌时的颜色和打扮（就是主城里的路人，身上配饰另挂） */
const CAST: Record<RoleId, {color: string; look: () => SeatLook}> = {
  raft: {color: '#d1a23b', look: () => npc('m', 'm_crop', 'outdoor', 'top_linen_shirt', 3)},
  cave: {color: '#7b5a3a', look: () => npc('m', 'm_buzz', 'outdoor', 'top_daily_utility', 4)},
  keeper: {color: '#4f6b5a', look: () => npc('m', 'm_part', 'chinese', 'top_guochao_pankou', 2)},
  mifen: {color: '#2f8f83', look: () => npc('f', 'f_bun', 'chinese', 'top_daily_neochinese', 1)},
  ball: {color: '#c2617a', look: () => npc('f', 'f_long', 'chinese', 'top_daily_knitpolo', 2)},
  carpenter: {color: '#8a6a3c', look: () => npc('m', 'm_fade', 'outdoor', 'top_daily_halfzip', 3)},
  doctor: {color: '#5e8f32', look: () => npc('m', 'm_perm', 'chinese', 'top_daily_layered', 1)},
  singer: {color: '#9c4f86', look: () => npc('f', 'f_pony', 'chinese', 'top_lijiang_shell', 2)},
  cormorant: {color: '#3d5a8a', look: () => npc('m', 'm_mullet', 'outdoor', 'top_daily_breton', 4)},
  oracle: {color: '#6a5f9a', look: () => npc('m', 'm_part', 'office', 'top_guilin_hoodie', 1)},
}

/** 你：主城里捏的人、身上穿的那套 */
function myLook(): SeatLook {
  const avatar = currentAvatar() ?? defaultAvatar(0)
  let outfit = starterOutfit(avatar.look)
  try {
    outfit = {...outfit, ...getActiveSaveSnapshot().wardrobe.equipped}
  } catch {
    /* 没存档：穿初始那套 */
  }
  return {avatar, outfit}
}

/** 四个座位：你坐 0 号，三家对手按种子各抽一个角色先入座 */
export function fujiaSeats(seed: number): SeatDef[] {
  const rng = seededRng(seed ^ 0x5f3759df)
  const pool = [...ROLE_IDS]
  const rivals = [0, 1, 2].map(() => pool.splice(Math.floor(rng() * pool.length), 1)[0])
  return [
    {name: '你', color: '#b83a2e', ai: false, look: myLook()},
    ...rivals.map(
      (role): SeatDef => ({name: ROLES[role].name, color: CAST[role].color, ai: true, role, look: CAST[role].look()}),
    ),
  ]
}

class Cancelled extends Error {}

export interface FujiaOptions {
  /** 离桌：直达页回主城，主城里关面板 */
  onLeave(): void
  /** 只给本地开发验收：不扣茶位 */
  free?: boolean
  seed?: number
}

export function createFujia(host: HTMLElement, opts: FujiaOptions): PlayModule {
  let hud: Hud | null = null
  let scene: ReturnType<typeof createScene> | null = null
  let dead = false
  let observer: ResizeObserver | null = null
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

  /** 每个 await 之后都过一下：模块退出了就停掉整条流程 */
  async function step<T>(p: Promise<T>): Promise<T> {
    const v = await p
    if (dead) throw new Cancelled()
    return v
  }
  const sleep = (ms: number) => step(new Promise<void>(r => setTimeout(r, ms)))
  // 界面只在 dispose 后才为空：那时整条流程都该停
  const ui = () => {
    if (!hud) throw new Cancelled()
    return hud
  }

  let seatDefs: SeatDef[] = []

  function newScene(seed: number): NonNullable<typeof scene> {
    scene?.dispose()
    const canvas = ui().newCanvas()
    seatDefs = fujiaSeats(seed)
    const s = createScene({canvas, tiles: TILES, seats: seatDefs, reducedMotion: calm})
    const {w, h} = ui().size()
    s.resize(w, h)
    scene = s
    // 本地开发时挂到 window 上，方便验收直接拨钟点、天气
    if (import.meta.env.DEV) Object.assign(window, {__fujia: s})
    return s
  }

  async function sitDown(): Promise<boolean> {
    if (opts.free) return true
    const wallet = getActiveSaveSnapshot().money
    const g = ui().gate(FUJIA_FEE, wallet, wallet >= FUJIA_FEE)
    const key = `fujia:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}` // rng:id
    for (;;) {
      const yes = await step(g.next())
      if (!yes) {
        g.close()
        return false
      }
      const r = chargeFujiaEntry(key, FUJIA_FEE)
      if (r.ok) {
        g.close()
        return true
      }
      g.fail(
        r.code === 'INSUFFICIENT_FUNDS'
          ? '钱包不够，回主城赚点再来'
          : r.code === 'IN_FLIGHT'
            ? '正在扣款，稍等'
            : '没扣成，再点一次',
      )
    }
  }

  async function session(): Promise<void> {
    let seed = opts.seed ?? Date.now() & 0x7fffffff
    for (;;) {
      const s = newScene(seed)
      await step(s.ready)
      await step(s.hall())
      if (!(await sitDown())) {
        opts.onLeave()
        return
      }
      const end = await play(s, seed++)
      if (end === 'leave' || !(await endScreen())) {
        opts.onLeave()
        return
      }
    }
  }

  let game: Game | null = null
  /** 界面上显示的现钱：卡的结算按拍跳，不一下子跳到底 */
  let shown: number[] = []

  const views = (g: Game): SeatView[] =>
    g.seats.map((s, i) => ({
      name: s.name,
      color: s.color,
      cash: shown[i] ?? s.cash,
      out: s.out,
      items: s.items.map(it => ITEM_SHORT[it]),
      role: ROLES[s.role].name,
      ready: skillBlock(g, i) === null,
      stuck: s.stuck,
    }))
  const marksOf = (g: Game): TileMark[] =>
    TILES.map((t, i) => {
      const o = g.owners[i]
      return {
        name: t.name,
        kind: t.kind,
        color: o ? g.seats[o.owner].color : null,
        level: o?.level ?? 0,
        boost: boostedNow(g, t.id) || (!!t.group && t.group === g.season),
      }
    })
  const clockOf = (g: Game): ClockView => ({
    season: GROUP_NAME[g.season] ?? '',
    next: GROUP_NAME[g.nextSeason] ?? '',
    inflation: inflation(g.round),
    left: CLOSE_ROUND - g.round + 1,
  })
  function detailOf(g: Game, i: number): SeatDetail {
    const s = g.seats[i]
    const role = ROLES[s.role]
    return {
      name: s.name,
      color: s.color,
      cash: s.cash,
      worth: netWorth(g, i),
      where: TILES[s.pos].name,
      stuck: s.stuck,
      out: s.out,
      items: [...s.items],
      role: {
        name: `${role.name} · ${role.gear}`,
        skill: `${role.skill.name}${s.usedRound === g.round ? '（这一轮用过了）' : ''}：${role.skill.text}`,
        passives: role.passives,
      },
      props: g.owners.flatMap((o, t) =>
        o?.owner === i
          ? [
              {
                name: TILES[t].name,
                level: levelText(g, t),
                boosted: boostedNow(g, TILES[t].id),
                mortgaged: o.mortgaged,
              },
            ]
          : [],
      ),
    }
  }
  function refresh(): void {
    const g = game
    if (!g || !hud) return
    hud.status(g.round, hourOf(g.round), g.weather, views(g), g.turn, clockOf(g))
    hud.marks(marksOf(g))
  }
  /** 现钱跳到 cash（默认是当前真实值），每家旁边浮 +/− */
  function show(cash?: readonly number[]): void {
    const g = game
    if (!g || !hud) return
    const now = cash ?? g.seats.map(s => s.cash)
    now.forEach((c, i) => {
      const d = c - (shown[i] ?? c)
      if (d) hud?.bump(i, d)
    })
    shown = [...now]
    refresh()
  }

  /** 选角色：三家对手已经坐好，剩下的随你挑；每张卡是你戴上那套配饰的半身像 */
  async function pickRole(h: Hud, p: Panels, s: NonNullable<typeof scene>): Promise<RoleId> {
    const taken = new Map(seatDefs.flatMap((d, i) => (d.role ? [[d.role, i] as const] : [])))
    const faces = await step(s.gearShots())
    const picked = await step(
      p.pickRole(
        ROLE_IDS.map(id => ({
          id,
          name: ROLES[id].name,
          gear: ROLES[id].gear,
          passives: ROLES[id].passives,
          skill: ROLES[id].skill,
          face: faces[id],
          taken: taken.get(id),
        })),
      ),
    )
    const role = picked as RoleId
    h.say(`你当${ROLES[role].name}`)
    await step(s.setRole(0, role))
    return role
  }

  async function play(s: NonNullable<typeof scene>, seed: number): Promise<'over' | 'leave'> {
    const h = ui()
    const p = createPanels(h.panelCtx())
    h.seats(seatDefs.map(d => ({name: d.name, color: d.color, cash: START_CASH, out: false})))
    h.faces(s.portraits())
    h.wait('')
    seatDefs[0] = {...seatDefs[0], role: await pickRole(h, p, s)}
    const g = newGame(seatDefs, seed)
    game = g
    shown = g.seats.map(x => x.cash)
    h.seats(views(g))
    h.faces(s.portraits())
    h.map(s.mapShape())
    h.onSeat(i => detailOf(g, i))
    refresh()
    s.setActive(0)
    s.onPick(tile => h.deed(deedOf(g, tile)))
    await step(s.intro())
    const table: Table = {g, s, h, p, calm, step, sleep, show, refresh, lit: new Set()}
    return playGame(table, 0)
  }

  async function endScreen(): Promise<boolean> {
    const g = game
    if (!g) return false
    const faces = scene?.portraits() ?? []
    const rank = standing(g).map(i => {
      const s = g.seats[i]
      const outs = g.seats.length - s.outOrder + 1
      return {
        name: s.name,
        color: s.color,
        worth: netWorth(g, i),
        face: faces[i],
        note: s.out ? `第 ${outs} 名出局` : undefined,
      }
    })
    const w = g.winner >= 0 ? g.seats[g.winner].name : ''
    const title = !w ? '散局' : g.closed ? `打烊 · ${w}身家最高` : `${w} 富甲天下`
    return step(ui().end(title, rank, FUJIA_FEE))
  }

  return {
    name: 'fujia-board',
    runsWhileCityPaused: true,
    resources: {owner: 'module', renderer: 'own'},
    enter() {
      hud = createHud(host)
      hud.onLeave(() => opts.onLeave())
      observer = new ResizeObserver(() => {
        if (!hud) return
        const {w, h} = hud.size()
        scene?.resize(w, h)
      })
      observer.observe(hud.stage)
      session().catch(err => {
        if (!(err instanceof Cancelled)) console.error('[fujia]', err)
      })
    },
    update(dt) {
      const s = scene
      if (!s) return
      s.frame(dt)
      hud?.tick(s.mapLive)
    },
    dispose() {
      dead = true
      observer?.disconnect()
      scene?.dispose()
      scene = null
      hud?.dispose()
      hud = null
    },
  }
}
