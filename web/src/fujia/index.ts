/**
 * 富甲天下：甲天下桌游馆里的桂林游线桌游。副玩法模块，自带渲染器。
 * 玩家在主城捏的人、穿的衣服进到棋盘小世界里走格子；局内用桂花币，入座扣主城钱包 ¥500（纯消费不退）。
 * 推门进馆后是大厅（lobby.ts）：一个人开一局（三家对手按种子各当一个桂林角色先入座，你挑剩下的），
 * 或者开桌、进桌约人打（联机同步见 net/）。回合流程在 flow.ts。
 */
import './fujia.css'
import {type Avatar, defaultAvatar, starterOutfit} from '../../../lib/avatar'
import {FASHION_META, OUTFIT_ITEMS} from '../game/catalog'
import {chargeFujiaEntry} from '../game/commerce'
import {streetLook} from '../traffic/street-wardrobe'
import {getActiveSaveSnapshot} from '../game/save'
import type {PlayModule} from '../play-module'
import {currentAvatar} from '../walk/character'
import {type FujiaAudio, createFujiaAudio} from './audio'
import {SEAT_COLORS, TILES, type SeatDef, type SeatLook} from './contract'
import {playGame} from './flow'
import {type ClockView, FJ_STAMP, type Hud, type SeatDetail, type SeatView, type TileMark, createHud} from './hud'
import {openLobby} from './lobby'
import {type Room, roomAct} from './net/api'
import {type Link, LinkLost, openLink} from './net/link'
import {netSeats, soloSeats} from './net/sync'
import {type Panels, type RoleCard, createPanels} from './panels'
import {ROLES, ROLE_IDS, type RoleId} from './roles'
import {skillBlock, skillSpent} from './skills'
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

type Wear = readonly [family: string, color: string]
/** 漓尚服饰程序化目录里按款式族 + 色键取一件；找不到就用路人搭配册（对手和路人一样，不穿玩家初始装）。 */
function wear([family, color]: Wear, slot: 'top' | 'bottom' | 'shoes'): string {
  const hit = OUTFIT_ITEMS.find(
    i => i.slot === slot && FASHION_META[i.id]?.family === family && FASHION_META[i.id].color === color,
  )
  return hit?.id ?? streetLook('middle', 'long', family.length * 31 + color.length)[slot]
}

/** 对手的长相：主城同一条捏人管线；角色配饰（斗笠、鲁班尺、药篓…）由场景按 role 挂 */
function npc(
  body: Avatar['body'],
  hair: Avatar['hair'],
  look: Avatar['look'],
  skin: number,
  top: Wear,
  bottom: Wear,
  shoes: Wear,
): SeatLook {
  const avatar: Avatar = {...defaultAvatar(0), body, hair, look, skin, hairColor: body === 'f' ? 0 : 1}
  return {
    avatar,
    outfit: {
      top: wear(top, 'top'),
      bottom: wear(bottom, 'bottom'),
      shoes: wear(shoes, 'shoes'),
      hat: 'hat_none',
      bag: 'bag_none',
    },
  }
}

/** 十个角色当对手坐上桌时的颜色和打扮（就是主城里的路人，身上配饰另挂） */
const CAST: Record<RoleId, {color: string; look: () => SeatLook}> = {
  raft: {
    color: '#d1a23b',
    look: () => npc('m', 'm_crop', 'outdoor', 3, ['linentang', 'oat'], ['lantern', 'ink'], ['cloth', 'ink']),
  },
  cave: {
    color: '#7b5a3a',
    look: () => npc('m', 'm_buzz', 'outdoor', 4, ['fieldshirt', 'army'], ['cargo', 'khaki'], ['trail', 'char']),
  },
  keeper: {
    color: '#4f6b5a',
    look: () => npc('m', 'm_part', 'chinese', 2, ['knittang', 'navy'], ['slacks', 'graphite'], ['cloth', 'navy']),
  },
  mifen: {
    color: '#2f8f83',
    look: () => npc('f', 'f_bun', 'chinese', 1, ['blouse', 'snow'], ['linenwide', 'moss'], ['slipon', 'ink']),
  },
  ball: {
    color: '#c2617a',
    look: () => npc('f', 'f_long', 'chinese', 2, ['kungfu', 'rouge'], ['pleatwide', 'ink'], ['loafer', 'wine']),
  },
  carpenter: {
    color: '#8a6a3c',
    look: () => npc('m', 'm_fade', 'outdoor', 3, ['twillwork', 'camel'], ['carpenter', 'navy'], ['workboot', 'cocoa']),
  },
  doctor: {
    color: '#5e8f32',
    look: () => npc('m', 'm_perm', 'chinese', 1, ['dqlshirt', 'ivory'], ['slacks', 'ink'], ['derby', 'cocoa']),
  },
  singer: {
    color: '#9c4f86',
    look: () => npc('f', 'f_pony', 'chinese', 2, ['pankou', 'forest'], ['pleatwide', 'navy'], ['cloth', 'ink']),
  },
  cormorant: {
    color: '#3d5a8a',
    look: () => npc('m', 'm_mullet', 'outdoor', 4, ['fishvest', 'tea'], ['chino', 'navy'], ['slipon', 'navy']),
  },
  oracle: {
    color: '#6a5f9a',
    look: () => npc('m', 'm_part', 'office', 1, ['admin', 'dai'], ['slacks', 'navy'], ['loafer', 'ink']),
  },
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
    {name: '你', color: SEAT_COLORS[0], ai: false, look: myLook()},
    ...rivals.map(
      (role, i): SeatDef => ({
        name: ROLES[role].name,
        color: SEAT_COLORS[i + 1],
        ai: true,
        role,
        look: CAST[role].look(),
      }),
    ),
  ]
}

/** 联机一桌的四个座：有人的照房间坐，空位按种子从剩下的角色里抽 AI（各端抽得一样） */
export function roomSeats(room: Room, seed: number): SeatDef[] {
  const rng = seededRng(seed ^ 0x5f3759df)
  const pool = ROLE_IDS.filter(r => !room.seats.some(x => x?.role === r))
  return room.seats.map((x, i): SeatDef => {
    if (x?.role) {
      const role = x.role
      const look = i === room.me ? myLook() : (x.look ?? CAST[role].look())
      return {name: i === room.me ? '你' : x.name, color: SEAT_COLORS[i], ai: false, role, look}
    }
    const role = pool.splice(Math.floor(rng() * pool.length), 1)[0]
    return {name: ROLES[role].name, color: SEAT_COLORS[i], ai: true, role, look: CAST[role].look()}
  })
}

class Cancelled extends Error {}

export interface FujiaOptions {
  /** 离桌：直达页回主城，主城里关面板 */
  onLeave(): void
  /** 只给本地开发验收：不扣茶位；不带 lobby 时也不进大厅，直接一个人开局 */
  free?: boolean
  lobby?: boolean
  seed?: number
}

export function createFujia(host: HTMLElement, opts: FujiaOptions): PlayModule {
  let hud: Hud | null = null
  let scene: ReturnType<typeof createScene> | null = null
  let dead = false
  let observer: ResizeObserver | null = null
  let audio: FujiaAudio | null = null
  // 按钮一点一声轻响；朱印落纸一声闷响
  const onTap = (e: PointerEvent) => {
    if ((e.target as Element | null)?.closest?.('button:not(:disabled), [role="button"]')) audio?.sfx.tap()
  }
  const onStamp = (e: Event) => audio?.sfx.seal((e as CustomEvent<number>).detail)
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

  /** 每个 await 之后都过一下：模块退出了就停掉整条流程 */
  async function step<T>(p: Promise<T>): Promise<T> {
    const v = await p
    if (dead) throw new Cancelled()
    return v
  }
  /** 回到打了一半的桌、正在快放补历史 */
  let rushing = false
  const sleep = (ms: number) => step(new Promise<void>(r => setTimeout(r, rushing ? 0 : ms)))
  // 界面只在 dispose 后才为空：那时整条流程都该停
  const ui = () => {
    if (!hud) throw new Cancelled()
    return hud
  }

  let seatDefs: SeatDef[] = []
  let link: Link | null = null

  function newScene(seed: number, defs = fujiaSeats(seed)): NonNullable<typeof scene> {
    scene?.dispose()
    const canvas = ui().newCanvas()
    seatDefs = defs
    const raw = createScene({canvas, tiles: TILES, seats: seatDefs, reducedMotion: calm, sound: audio?.sound})
    const s = audio ? audio.wrap(raw, () => seatDefs, calm) : raw
    const {w, h} = ui().size()
    s.resize(w, h)
    scene = s
    // 本地开发时挂到 window 上，方便验收直接拨钟点、天气
    if (import.meta.env.DEV) Object.assign(window, {__fujia: s})
    return s
  }

  /** 扣茶位：扣不成返回原因 */
  function charge(key: string): string | null {
    if (opts.free) return null
    const r = chargeFujiaEntry(key, FUJIA_FEE)
    if (r.ok) return null
    return r.code === 'INSUFFICIENT_FUNDS' ? '钱包不够，回主城赚点再来' : '没扣成，再点一次'
  }

  async function session(): Promise<void> {
    let seed = opts.seed ?? Date.now() & 0x7fffffff
    let s = newScene(seed)
    await step(s.ready)
    await step(s.hall())
    let note = ''
    for (;;) {
      const key = `fujia:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}` // rng:id
      const pick =
        opts.free && !opts.lobby
          ? ({kind: 'solo'} as const)
          : await step(
              openLobby({
                c: ui().panelCtx(),
                fee: opts.free ? 0 : FUJIA_FEE,
                wallet: () => getActiveSaveSnapshot().money,
                look: myLook,
                color: role => CAST[role].color,
                role: taken => lobbyRole(s, taken),
                solo: async () => charge(key),
                note,
              }),
            )
      note = ''
      if (pick.kind === 'leave') return opts.onLeave()
      let end: 'over' | 'leave' | 'lost'
      if (pick.kind === 'solo') end = await play(s, seed++)
      else {
        const r = await playRoom(pick.room)
        end = r.end
        note = r.note
      }
      if (end === 'leave' || (end === 'over' && !(await endScreen()))) return opts.onLeave()
      // 再来：重新摆一桌，人已经在店里，不再推门
      s = newScene(seed)
      await step(s.ready)
      await step(s.hall(true))
    }
  }

  /** 大厅里选角色：别人选走的标上名字；收起返回 null */
  async function lobbyRole(s: NonNullable<typeof scene>, taken: ReadonlyMap<RoleId, string>): Promise<RoleId | null> {
    const faces = await step(s.gearShots())
    const p = createPanels(ui().panelCtx())
    const picked = await step(
      p.pickRole(
        roleCards(faces, id => ({takenBy: taken.get(id)})),
        true,
      ),
    )
    return (picked as RoleId) || null
  }

  const roleCards = (faces: Partial<Record<RoleId, string>>, extra: (id: RoleId) => Partial<RoleCard>): RoleCard[] =>
    ROLE_IDS.map(id => ({
      id,
      name: ROLES[id].name,
      gear: ROLES[id].gear,
      passives: ROLES[id].passives,
      skill: ROLES[id].skill,
      face: faces[id],
      ...extra(id),
    }))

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
    const note = skillSpent(g, i) ? '（这一圈用过了，过十字街再用）' : ''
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
        skill: `${role.skill.name}${note}：${role.skill.text}`,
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
    scene?.owners(g.owners.map(o => (o && !g.seats[o.owner].out ? {seat: o.owner, mortgaged: o.mortgaged} : null)))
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
    const picked = await step(p.pickRole(roleCards(faces, id => ({taken: taken.get(id)}))))
    const role = picked as RoleId
    h.say(`你当${ROLES[role].name}`)
    await step(s.setRole(0, role))
    return role
  }

  /** 摆好一局：局面、胸像栏、全图、地契点选 */
  function setup(h: Hud, s: NonNullable<typeof scene>, seed: number): Game {
    const g = newGame(seatDefs, seed)
    game = g
    if (import.meta.env.DEV) Object.assign(window, {__fujiaGame: g})
    shown = g.seats.map(x => x.cash)
    h.seats(views(g))
    h.faces(s.portraits())
    h.map(s.mapShape())
    h.onSeat(i => detailOf(g, i))
    refresh()
    s.setActive(0)
    s.onPick(tile => h.deed(deedOf(g, tile)))
    // 跟随 / 自由视角：界面点了交给场景，场景收回（轮到本机、终局）再告诉界面
    h.onView(on => s.freeView(on))
    s.onView(on => h.view(on))
    return g
  }

  async function play(s: NonNullable<typeof scene>, seed: number): Promise<'over' | 'leave'> {
    const h = ui()
    const p = createPanels(h.panelCtx())
    h.seats(seatDefs.map(d => ({name: d.name, color: d.color, cash: START_CASH, out: false})))
    h.faces(s.portraits())
    h.wait('')
    seatDefs[0] = {...seatDefs[0], role: await pickRole(h, p, s)}
    const g = setup(h, s, seed)
    s.setHome(0)
    await step(s.intro())
    const table: Table = {g, s, h, p, calm, step, sleep, show, refresh, lit: new Set(), ...soloSeats(g, 0, step)}
    return playGame(table, 0)
  }

  /** 联机一桌：扣茶位 → 按房间座位重摆一桌 → 照事件记录打。断了回大厅，带一句原因 */
  async function playRoom(room: Room): Promise<{end: 'over' | 'leave' | 'lost'; note: string}> {
    const seed = room.seed ?? 1
    // 一桌一人一回：key 按房间和种子记，重试不会重复扣
    const why = charge(`fujia:room:${room.id}:${seed}`)
    if (why) {
      await roomAct({action: 'leave', id: room.id}).catch(() => null)
      return {end: 'lost', note: `${why}，这一桌交给 AI 了`}
    }
    const me = room.me
    const l = openLink(room)
    link = l
    if (import.meta.env.DEV) Object.assign(window, {__fujiaLink: l, __fujiaRush: () => rushing})
    const h = ui()
    const s = newScene(seed, roomSeats(room, seed))
    await step(s.ready)
    await step(s.hall(true))
    const p = createPanels(h.panelCtx(me))
    const g = setup(h, s, seed)
    s.setHome(me)
    const name = (i: number) => g.seats[i]?.name ?? ''
    l.onRoom(r => h.takeover(r.stage === 'playing' && !!r.seats[me]?.gone, () => void l.back()))
    const seats = netSeats(g, l, {
      step,
      humans: room.seats.map(Boolean),
      notice: (i, on) =>
        h.say(
          i === me
            ? on
              ? '你离开太久，AI 先替你打'
              : '接回来了'
            : on
              ? `${name(i)}离开了，AI 代打`
              : `${name(i)}回来了`,
        ),
      waiting: i => h.wait(i >= 0 && !rushing ? `${name(i)}正在拿主意` : ''),
      dismiss: () => h.dismiss(),
      history: room.n,
      rush: on => {
        rushing = on
        s.rush(on)
        h.cheer.mute(on)
        h.wait(on ? '正在补上这一桌的进度' : '')
        if (on) return
        refresh()
        // 补的这一会儿没碰屏幕不算发呆
        l.fresh()
      },
    })
    try {
      await step(s.intro())
      const table: Table = {g, s, h, p, calm, step, sleep, show, refresh, lit: new Set(), ...seats}
      const end = await playGame(table, me)
      if (end === 'over') await roomAct({action: 'over', id: room.id}).catch(() => null)
      return {end, note: ''}
    } catch (err) {
      if (!(err instanceof LinkLost)) throw err
      h.dismiss()
      return {end: 'lost', note: err.message === 'DESYNC' ? '这一桌对不上了，先散了' : '跟这一桌断了联系'}
    } finally {
      rushing = false
      h.cheer.mute(false)
      h.takeover(false)
      l.close(true)
      if (link === l) link = null
    }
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
      audio = createFujiaAudio()
      if (import.meta.env.DEV) Object.assign(window, {__fujiaAudio: audio})
      host.addEventListener('pointerdown', onTap, {capture: true, passive: true})
      host.addEventListener(FJ_STAMP, onStamp)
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
      audio?.update()
      hud?.tick(s.mapLive)
      hud?.cheer.tick(s)
    },
    dispose() {
      dead = true
      link?.close(true)
      link = null
      observer?.disconnect()
      scene?.dispose()
      scene = null
      hud?.dispose()
      hud = null
      host.removeEventListener('pointerdown', onTap, {capture: true})
      host.removeEventListener(FJ_STAMP, onStamp)
      audio?.dispose()
      audio = null
    },
  }
}
