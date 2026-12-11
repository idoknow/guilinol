/**
 * IDOK-644 V1 额外项目「欢乐剧场」extra.theatre（L2）：梦幻世界欢乐剧场门前的小舞台，3–8 人一台戏。
 *
 * - 后台侧门前按 F = 上台当演员；台前观众区按 F = 入座看戏。房间 session-room，空位从附近游客借 NPC（先补满台上 3 位）。
 * - 开演幕布拉开，四幕约 68 s：台上踩拍点按 F 做动作（上前亮相 / 举扇 / 转身 / 谢幕），台下在应和拍上按 F 喝彩举旗。
 * - 全场热度看帷头那排灯：亮满 = 满堂彩（彩蛋）：彩带从雨棚落下，幕布后探出小丑脸；本机第一次解锁成就、奖券 +2。
 * - 收场按表现分名次发奖券（与小游戏同一个钱包），热度够再全员 +1。
 * - NPC 全程步行就位（目标点每帧只领先画面 6 m，不触发人群落位），动作靠位移 / 朝向 / 道具表现（动作动画留 V2）。
 * - 只新建 park/extras/theatre/ 下文件；lands/ 与共享框架只读（mods/host.ts 自动收集）。
 */
import type { MldObstacle } from '../../../contract.ts'
import type { ModCtx, ModHud, ModInstance, ParkMod } from '../../mods/host.ts'
import { createSessionRoom, type ResultRow, type RoomEvent } from '../../play/session-room.ts'
import { npcName, rewardFor } from '../../play/minigame.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { createBorrower } from '../../play/games/borrow.ts'
import { DRUM_AHEAD_S, createGamePanel, type PanelRow } from '../../play/games/panel.ts'
import { ACT_NAMES, SHOW, SHOW_ROOM, TOTAL_S, assignRoles, createShow, warmBonus, type Act, type Role, type Show, type ShowFx } from './rules.ts'
import { BACKDOOR, BOW_Z, LEAVE_M, MARKS, SEATS, SHOW_M, STAGE_C, inCrowdZone, waitSpot } from './sites.ts'
import { LAMP_POSTS, createTheatreView, type Actor } from './view.ts'

const ME = 'me'
const ME_NAME = '我'
const KEY = 'theatre'
const NAME = '欢乐剧场'
/** 借游客半径：剧场支路 + 主路一段。 */
const BORROW_M = 40
/** 借来的游客目标点每帧最多领先画面这么远（< 人群落位阈值 30 m）。 */
const SOFT_M = 6
/** 大厅 / 倒数时离台口这么远 = 离队。 */
const LOBBY_LEAVE_M = 14
/** 各动作演多久（秒）。 */
const ACT_S: Record<Act, number> = { step: 0.6, prop: 0.6, turn: 0.5, bow: 1.4, cheer: 0.7 }

const isNpc = (id: string) => id.startsWith('npc:')
const dist = (x: number, z: number, p: readonly [number, number]) => Math.hypot(x - p[0], z - p[1])

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

function mount(ctx: ModCtx): ModInstance {
  const pl = ctx.player
  const view = createTheatreView(ctx.toon, ctx.tier)
  // 12-09 主体不消失：建好就摆一帧（动态批次 flush），从没走近过也有完整本体给 core/far-keep 烘远景代理
  view.step(0, null)
  const group = view.group
  const obstacles: MldObstacle[] = [...view.obstacles]
  ctx.extra.push(...obstacles)

  const link = createLocalLink(browserStampStorage())
  const borrower = createBorrower(ctx.agents, ctx.paths)
  const panel = createGamePanel()
  const wantStage = new Set<string>()
  const room = createSessionRoom({
    rules: SHOW_ROOM,
    fill: (n, taken) => {
      const used = new Set(room.seats().map(s => s.name))
      return borrower.take(n, STAGE_C, BORROW_M, taken).map(b => {
        const name = npcName(b.agent.id, used)
        used.add(name)
        return { id: b.id, name }
      })
    },
  })

  let show: Show | null = null
  let result: { rank: number; tickets: number } | null = null
  const toasts: string[] = []
  /** 正在演的动作：id → 动作 + 已演秒数。 */
  const anim = new Map<string, { act: Act; t: number }>()
  let walking = false
  /** 探针：暂停 / 强制隐藏 / 本机自动踩点。 */
  let paused = false
  let forceHide = false
  let autoMe = false

  const seated = () => room.seat(ME) !== null
  const nameOf = (id: string) => (id === ME ? ME_NAME : (room.seats().find(s => s.id === id)?.name ?? '游客'))
  const nearDoor = () => dist(pl.x, pl.z, BACKDOOR.at) <= BACKDOOR.joinR
  /** 大厅里的暂定分工（开局时 rules 用同一个函数定）。 */
  const roles = (): ReadonlyMap<string, Role> => show?.roles ?? assignRoles(room.seats().map(s => s.id), wantStage, isNpc)
  const myRole = (): Role | null => (seated() ? (roles().get(ME) ?? null) : null)

  /** 借来的游客走向 (x, z)：目标点只领先画面 SOFT_M，长路也是一步步走过去。 */
  const steer = (id: string, x: number, z: number, fx: number, fz: number, speed?: number) => {
    const b = borrower.get(id)
    if (!b) return
    const dx = x - b.vis.x
    const dz = z - b.vis.z
    const d = Math.hypot(dx, dz)
    const k = d > SOFT_M ? SOFT_M / d : 1
    const walk = d > 0.6
    borrower.steer(id, b.vis.x + dx * k, b.vis.z + dz * k, walk ? dx : fx, walk ? dz : fz, speed)
  }

  const leave = () => {
    show?.drop(ME)
    room.leave(ME)
    wantStage.delete(ME)
  }

  const reward = (rows: readonly ResultRow[]) => {
    const mine = rows.find(r => r.id === ME)
    if (!mine || !seated()) return
    const n = rewardFor(mine.rank, rows.length) + warmBonus(show?.heat ?? 0)
    link.grantTickets(n, `merryland:${KEY}`)
    const first = mine.rank === 1 && rows.length > 1 && link.achievement(`merryland.${KEY}.win`)
    result = { rank: mine.rank, tickets: n }
    toasts.push(`${NAME} · 第 ${mine.rank} 名 · 奖券 +${n}${first ? ' · 首胜' : ''}`)
  }

  const onFx = (fx: ShowFx) => {
    if (fx.kind === 'hit') {
      if (fx.grade !== 'miss') anim.set(fx.id, { act: fx.act, t: 0 })
    } else if (fx.kind === 'full') {
      view.egg()
      if (seated()) {
        const first = link.achievement(`merryland.${KEY}.clown`)
        if (first) link.grantTickets(2, `merryland:${KEY}:clown`)
        toasts.push(first ? '满堂彩！幕后有人探头 · 奖券 +2' : '满堂彩！')
      }
    }
  }

  const onRoom = (evs: readonly RoomEvent[]) => {
    for (const e of evs) {
      if (e.type === 'released') borrower.release(e.ids)
      else if (e.type === 'start') {
        result = null
        anim.clear()
        show = createShow({ seed: e.seed, ids: e.ids, bots: new Set(e.ids.filter(isNpc)), wantStage })
        const r = show.roles.get(ME)
        if (r) toasts.push(r === 'stage' ? '上台 · 鼓点进印圈按 F 做动作' : '台下 · 应和拍按 F 喝彩')
      } else if (e.type === 'end') reward(e.rows)
      else if (e.type === 'abort') {
        show = null
        anim.clear()
      } else if (e.type === 'phase' && e.phase === 'open') {
        if (seated()) toasts.push(`${NAME} · 附近人少，再等等`)
        result = null
        show = null
        anim.clear()
        wantStage.clear()
      }
    }
  }

  /** 台上 / 台下一个人此刻该站哪、朝哪（含动作位移）。 */
  const pose = (id: string): { x: number; z: number; fx: number; fz: number } | null => {
    const r = roles().get(id)
    if (!r) return null
    const all = room.seats().map(s => s.id)
    const slot = show ? show.slot(id) : all.filter(x => roles().get(x) === r).indexOf(id)
    const ph = room.phase
    if (r === 'stage') {
      if (!show && ph === 'open') {
        const [x, z] = waitSpot(slot)
        return { x, z, fx: STAGE_C[0] - x, fz: STAGE_C[1] - z }
      }
      const m = MARKS[slot % MARKS.length]!
      const a = anim.get(id)
      const k = a ? Math.min(1, a.t / ACT_S[a.act]) : 0
      let z = m[1]
      let ang = 0
      if (ph === 'result') z = BOW_Z
      else if (a?.act === 'step') z += Math.sin(k * Math.PI) * 0.55
      else if (a?.act === 'bow') z = m[1] + (BOW_Z - m[1]) * Math.min(1, k * 2)
      else if (a?.act === 'turn') ang = k * Math.PI * 2
      return { x: m[0], z, fx: Math.sin(ang), fz: Math.cos(ang) }
    }
    const s = SEATS[slot % SEATS.length]!
    return { x: s[0], z: s[1], fx: STAGE_C[0] - s[0], fz: STAGE_C[1] - 0.8 - s[1] }
  }

  const stepNpcs = () => {
    for (const s of room.seats()) {
      if (s.kind !== 'npc') continue
      const p = pose(s.id)
      if (p) steer(s.id, p.x, p.z, p.fx, p.fz, 1.5)
    }
  }

  const actorOf = (id: string): Actor | null => {
    const r = roles().get(id)
    if (!r) return null
    const a = anim.get(id)
    let x: number
    let z: number
    if (id === ME) {
      x = pl.x
      z = pl.z
    } else {
      const b = borrower.get(id)
      if (!b) return null
      x = b.vis.x
      z = b.vis.z
    }
    const p = pose(id)
    const face = p ? Math.atan2(p.fx, p.fz) : 0
    return { x, z, face, onDeck: r === 'stage', act: a?.act ?? null, k: a ? a.t / ACT_S[a.act] : 0 }
  }

  const rowsOf = (): PanelRow[] => {
    const seats = room.seats()
    const sc = show && (room.phase === 'playing' || room.phase === 'result') ? show.scores() : null
    return sc
      ? [...sc].sort((a, b) => a.rank - b.rank).map(r => ({ id: r.id, name: nameOf(r.id), score: r.score, rank: r.rank, me: r.id === ME }))
      : seats.map(s => ({ id: s.id, name: nameOf(s.id), score: null, rank: null, me: s.id === ME }))
  }

  const statusOf = (sitting: boolean): string => {
    const ph = room.phase
    if (ph === 'open') return room.seat(ME)?.ready ? `开演 ${Math.ceil(room.remaining())} 秒` : `等人 ${Math.ceil(room.remaining())} 秒`
    if (ph === 'playing' && show) return `${ACT_NAMES[show.scene()]} · ${Math.ceil(show.timeLeft())} 秒${sitting ? '' : ' · 观戏'}`
    if (ph === 'result') return result ? `第 ${result.rank} 名 · 奖券 +${result.tickets}` : '谢幕'
    return ''
  }

  const tryHit = (): boolean => {
    if (!show || show.done || room.phase !== 'playing' || !seated()) return false
    return show.input(ME)
  }

  const inst: ModInstance = {
    group,
    busy: () => seated(),
    hud(): ModHud | null {
      if (ctx.blocked()) return null
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing') return myRole() === 'stage' ? { prompt: '表演', act: '表演' } : { prompt: '喝彩', act: '喝彩' }
        if (ph === 'open' && !room.seat(ME)?.ready) return { prompt: `准备 · ${NAME}`, act: '准备' }
        if (ph === 'open' || ph === 'countdown') return { prompt: `离队 · ${NAME}`, act: '离队' }
        return null
      }
      if (ph !== 'open' && ph !== 'countdown') return null
      if (nearDoor()) return { prompt: `上台 · ${NAME}`, act: '上台' }
      if (inCrowdZone(pl.x, pl.z)) return { prompt: `看戏 · ${NAME}`, act: '入座' }
      return null
    },
    interact() {
      if (ctx.blocked()) return false
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing') return tryHit()
        if (ph === 'open' && !room.seat(ME)?.ready) return room.setReady(ME, true)
        if (ph === 'open' || ph === 'countdown') {
          leave()
          return true
        }
        return false
      }
      if (ph !== 'open' && ph !== 'countdown') return false
      const door = nearDoor()
      if (!door && !inCrowdZone(pl.x, pl.z)) return false
      if (room.join(ME, 'local', ME_NAME) !== 'ok') return false
      if (door) wantStage.add(ME)
      else wantStage.delete(ME)
      return true
    },
    step(dtIn) {
      const dt = paused ? 0 : dtIn
      const blocked = ctx.blocked()
      const px = pl.x
      const pz = pl.z
      const dStage = dist(px, pz, STAGE_C)
      if (seated()) {
        const ph = room.phase
        const role = myRole()
        const far = ph === 'playing' ? role === 'crowd' && dStage > LEAVE_M : (ph === 'open' || ph === 'countdown') && dStage > LOBBY_LEAVE_M
        if (blocked || far) leave()
      }
      onRoom(room.step(dt))
      const sitting = seated()
      const live = room.phase === 'playing' || room.phase === 'result'

      if (show && room.phase === 'playing') {
        if (autoMe && sitting) {
          const c = show.cues(ME, 0.05)[0]
          if (c && Math.abs(c.dt) < 0.03) tryHit()
        }
        let rows: readonly ResultRow[] | null = null
        for (const e of show.step(dt)) {
          if (e.type === 'fx') onFx(e.fx)
          else rows = e.rows
        }
        if (rows) room.finish(rows)
      }
      for (const [id, a] of anim) {
        a.t += dt
        if (a.t >= ACT_S[a.act]) anim.delete(id)
      }

      // 台上的本机：倒数起就走上台站位，动作跟着拍点（谢幕时走到台口前沿）。
      const hold = sitting && !blocked && myRole() === 'stage' && room.phase !== 'open'
      if (hold) {
        const p = pose(ME)
        if (p) pl.walkTo(p.x, p.z, Math.atan2(p.fx, p.fz))
      }
      if (walking && !hold) pl.stopWalk()
      walking = hold

      stepNpcs()
      borrower.step(dt)

      const show3 = !forceHide && (sitting || dStage <= SHOW_M[ctx.tier])
      group.visible = show3
      if (show3) {
        const r = roles()
        const stage: (Actor | null)[] = [null, null, null]
        const crowd: (Actor | null)[] = SEATS.map(() => null)
        if (show && live) {
          for (const [id, role] of r) {
            const a = actorOf(id)
            const slot = show.slot(id)
            if (role === 'stage' && slot < stage.length) stage[slot] = a
            else if (role === 'crowd' && slot < crowd.length) crowd[slot] = a
          }
        }
        const open = room.phase === 'countdown' || room.phase === 'playing' ? 1 : 0
        view.step(dt, { open, heat: show && live ? show.heat : 0, stage, crowd })
      }

      const near = live && (sitting || dStage <= LEAVE_M)
      if (live && !sitting && dStage <= LEAVE_M) room.watch(ME)
      else room.unwatch(ME)
      const lobby = !sitting && (room.phase === 'open' || room.phase === 'countdown') && (nearDoor() || inCrowdZone(px, pz)) && room.seats().length > 0
      const g = show && sitting ? show.grade(ME) : null
      panel.set(
        blocked || (!sitting && !near && !lobby)
          ? null
          : {
              key: KEY,
              seal: '戏',
              title: NAME,
              status: statusOf(sitting),
              count: room.phase === 'countdown' ? Math.max(1, Math.ceil(room.remaining())) : null,
              rows: rowsOf(),
              meter: null,
              drum:
                show && sitting && room.phase === 'playing'
                  ? { cues: show.cues(ME, DRUM_AHEAD_S), qi: show.heat, rising: show.full, grade: g?.grade ?? null, at: g?.at ?? 0 }
                  : null,
            },
      )
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      borrower.release(room.abort())
      borrower.releaseAll()
      show = null
      result = null
      anim.clear()
      wantStage.clear()
      if (walking) pl.stopWalk()
      walking = false
      toasts.length = 0
      panel.set(null)
      paused = false
      autoMe = false
    },
    dispose() {
      inst.reset?.()
      for (const ob of obstacles) {
        const i = ctx.extra.indexOf(ob)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      panel.dispose()
      view.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldTheatre
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    const look = (x: number, z: number, tx: number, tz: number) => [x, z, Math.atan2(x - tx, z - tz)]
    ;(globalThis as Record<string, unknown>).__mldTheatre = {
      state: () => ({
        phase: room.phase,
        seated: seated(),
        role: myRole(),
        seats: room.seats().map(s => `${s.id}:${s.name}:${roles().get(s.id) ?? '-'}`),
        visible: group.visible,
        tri: view.triangles,
        tickets: link.balance(),
        t: show ? +show.t.toFixed(1) : null,
        scene: show ? ACT_NAMES[show.scene()] : null,
        heat: show ? +show.heat.toFixed(2) : null,
        full: show?.full ?? null,
        egg: +view.eggLeft.toFixed(1),
        scores: show?.scores() ?? null,
        me: [+pl.x.toFixed(2), +pl.z.toFixed(2)],
      }),
      /** 从台口外 d 米、方位角 ang（弧度，0 = 正南 +z）看舞台：teleportInPark 参数。 */
      ext(d = 14, ang = 0) {
        const x = STAGE_C[0] + Math.sin(ang) * d
        const z = STAGE_C[1] + Math.cos(ang) * d
        return look(x, z, STAGE_C[0], STAGE_C[1] - 1.2)
      },
      /** 后台侧门前（镜头朝舞台方向斜看）。 */
      door() {
        const [x, z] = BACKDOOR.at
        return look(x + 0.4, z + 0.6, STAGE_C[0], STAGE_C[1] - 1)
      },
      /** 观众区第 i 个站位后 1 m，朝台口。 */
      seat(i = 1) {
        const s = SEATS[i % SEATS.length]!
        const dx = s[0] - STAGE_C[0]
        const dz = s[1] - STAGE_C[1]
        const l = Math.hypot(dx, dz) || 1
        return look(s[0] + (dx / l) * 0.4, s[1] + (dz / l) * 0.4, STAGE_C[0], STAGE_C[1] - 1)
      },
      /** 台上第 i 个站位、镜头从观众席看回来（yaw 0 = 镜头朝 −z 看墙）。 */
      mark(i = 1) {
        const m = MARKS[i % MARKS.length]!
        return [m[0], m[1], 0]
      },
      play(role: Role = 'stage') {
        const r = room.join(ME, 'local', ME_NAME)
        if (role === 'stage') wantStage.add(ME)
        else wantStage.delete(ME)
        room.setReady(ME, true)
        return r
      },
      auto(v = true) {
        autoMe = v
      },
      skip(t: number) {
        if (!show) return false
        for (const e of show.skipTo(t)) if (e.type === 'fx') onFx(e.fx)
        return true
      },
      heat(h: number) {
        if (!show) return false
        show.setHeat(h)
        return true
      },
      finish() {
        if (!show) return false
        for (const e of show.skipTo(TOTAL_S)) {
          if (e.type === 'fx') onFx(e.fx)
          else room.finish(e.rows)
        }
        return true
      },
      pause(v = true) {
        paused = v
      },
      hide(v = true) {
        forceHide = v
        // 量 DC 差值：整组连 far-keep 远看代理一起不画
        group.userData.mldHideAll = v
      },
      /** 运行时碰撞表里压到台上站位 / 观众站位 / 后台门口 / 灯架的别家障碍。 */
      clash() {
        const mine = new Set<MldObstacle>(obstacles)
        const bad: string[] = []
        const pts: (readonly [number, number])[] = [...MARKS, ...SEATS, BACKDOOR.at, ...LAMP_POSTS, ...MARKS.map(m => [m[0], BOW_Z] as const)]
        for (const o of ctx.extra) {
          if (mine.has(o)) continue
          for (const [x, z] of pts) {
            let hit: boolean
            if (o.kind === 'circle') hit = Math.hypot(x - o.x, z - o.z) < o.r + 0.5
            else {
              const dx = x - o.x
              const dz = z - o.z
              const a = dx * Math.cos(o.rot) - dz * Math.sin(o.rot)
              const b = dx * Math.sin(o.rot) + dz * Math.cos(o.rot)
              hit = Math.abs(a) < o.hw + 0.5 && Math.abs(b) < o.hd + 0.5
            }
            if (hit) {
              bad.push(`${o.label ?? o.kind}@${o.x.toFixed(1)},${o.z.toFixed(1)}`)
              break
            }
          }
        }
        return bad
      },
      SHOW,
    }
  }

  return inst
}

const theatre: ParkMod = { id: 'extra.theatre', mount }
export default theatre
