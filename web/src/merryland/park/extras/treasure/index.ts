/**
 * IDOK-644 V1 额外项目「骷髅岩寻宝」extra.treasure（L2）：海盗村骷髅岩南脚的沙地，2–6 人对抗挖宝。
 *
 * - 告示牌前按 F 入队（房间 session-room，空位从附近游客借 NPC 补到 4 人）；开局人人领同一张线索卷轴。
 * - 按线索在沙地里找沙堆，站旁边按 F 挖 0.9 s：真宝升起开盖算一箱，空的翻出杂物；卷轴上的热度印越近越红。
 * - NPC 也在找（准的照线索直奔，手潮的乱挖），全程步行（目标点每帧只往前挪一小段，不触发人群追位的落位）。
 * - 75 s 或真宝挖光结束，按箱数名次发奖券（与小游戏同一个钱包 / 成就键）。
 * - 彩蛋：有时埋着一只假宝箱，盖一开小螃蟹蹦出来横着溜走；第一次挖到解锁成就、奖券 +2。
 * - V2：挖的人手边一把铲子（2–3 下铲沙起落，挖完收起）；收局卷轴卷起、热度印不再显示，下一局开局再展开。
 * - V2 收尾二：本机挖的时候借 player.poseArms() 两手握杆（arm-ik.ts），下一帧宿主自动还原。
 * - V2-DIG：本机挖铲弯腰下蹲（poseTorso）；NPC 在 postCrowd（crowd.step 之后）握铲——占到真身槽的 GLOL NPC 弯腰 + 两手 IK，烘焙 / 方块近模把铲子贴到右掌心、左臂抬去握杆（移动档全走这条）；借的骨下一帧 step 开头还原。
 * - 只新建 park/extras/treasure/ 下文件；共享框架只读（mods/host.ts 自动收集）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import type { ModCtx, ModHud, ModInstance, ModToast, ParkMod } from '../../mods/host.ts'
import type { ArmChain, ParkPlayer } from '../../player.ts'
import { crowdPoseOf } from '../../life/crowd.ts'
import { createSessionRoom, type ResultRow, type RoomEvent } from '../../play/session-room.ts'
import { npcName, rewardFor } from '../../play/minigame.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { createBorrower } from '../../play/games/borrow.ts'
import { createGamePanel, type PanelRow } from '../../play/games/panel.ts'
import { HUNT, HUNT_ROOM, createTreasureHunt, rollScroll, scrollOpen, sealHeat, type HuntFx, type TreasureHunt } from './rules.ts'
import { BOARD, DIG_REACH, FIELD, LEAVE_M, MOUNDS, SHOW_M, boardFront, lobbySpot } from './sites.ts'
import { createTreasureView, type Digger, type GripFn } from './view.ts'
import type { ShovelPose } from './shovel.ts'
import { armReach, createBoneLease, digBend, glolRigOf, gripBaked, gripShovelWithBody, palmOf, type BakedGrip, type DigBend } from './arm-ik.ts'
import { createTreasureScroll } from './scroll.ts'

const ME = 'me'
const ME_NAME = '我'
const KEY = 'treasure'
const NAME = '骷髅岩寻宝'
/** 借游客半径：只借牌子附近园路上的（远处借来要绕骷髅岩）。 */
const BORROW_M = 30
/** 借来的游客目标点每帧最多领先画面这么远（< 人群落位阈值 30 m）。 */
const SOFT_M = 6
/** 大厅 / 倒数时离牌子这么远 = 离队。 */
const LOBBY_LEAVE_M = 14
/** 结算后坑和宝箱留多久再复原（秒）。 */
const KEEP_S = 25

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
  const pl = ctx.player as unknown as ParkPlayer
  const view = createTreasureView(ctx.toon, ctx.tier)
  // 12-09 主体不消失：建好就摆一帧（动态批次 flush），从没走近过也有完整本体给 core/far-keep 烘远景代理
  view.step(0, null)
  const group = view.group
  const obstacles: MldObstacle[] = [...view.obstacles]
  ctx.extra.push(...obstacles)

  const link = createLocalLink(browserStampStorage())
  const borrower = createBorrower(ctx.agents, ctx.paths)
  const panel = createGamePanel()
  const scroll = createTreasureScroll()
  const room = createSessionRoom({
    rules: HUNT_ROOM,
    fill: (n, taken) => {
      const used = new Set(room.seats().map(s => s.name))
      return borrower.take(n, BOARD.at, BORROW_M, taken).map(b => {
        const name = npcName(b.agent.id, used)
        used.add(name)
        return { id: b.id, name }
      })
    },
  })

  let game: TreasureHunt | null = null
  /** 场上还摆着的那局（结算后坑和宝箱留一会儿）。 */
  let shown: TreasureHunt | null = null
  let keep = 0
  let result: { rank: number; tickets: number } | null = null
  const toasts: ModToast[] = []
  /** 本机正在挖的沙堆（−1 = 没挖）。 */
  let myDig = -1
  let walking = false
  /** 探针：暂停 / 强制隐藏 / 几秒后暂停。 */
  let paused = false
  let forceHide = false
  let freezeIn = -1
  /** 卷轴卷开程度（0 卷起 … 1 展开）；卷着的时候界面不挂。 */
  let roll = 0
  /** 卷轴最后一次展开时的线索（卷起动画期间照旧显示）。 */
  let lastClues: { clue: string; by: string | null }[] = []

  const seated = () => room.seat(ME) !== null
  const nameOf = (id: string) => (id === ME ? ME_NAME : (room.seats().find(s => s.id === id)?.name ?? '游客'))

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
    game?.drop(ME)
    room.leave(ME)
    myDig = -1
  }

  const reward = (rows: readonly ResultRow[]) => {
    const mine = rows.find(r => r.id === ME)
    if (!mine || !seated()) return
    const n = rewardFor(mine.rank, rows.length)
    link.grantTickets(n, `merryland:${KEY}`)
    const first = mine.rank === 1 && rows.length > 1 && link.achievement(`merryland.${KEY}.win`)
    result = { rank: mine.rank, tickets: n }
    toasts.push(`${NAME} · 第 ${mine.rank} 名 · 奖券 +${n}${first ? ' · 首胜' : ''}`)
  }

  const onRoom = (evs: readonly RoomEvent[]) => {
    for (const e of evs) {
      if (e.type === 'released') borrower.release(e.ids)
      else if (e.type === 'start') {
        result = null
        myDig = -1
        view.clear()
        game = createTreasureHunt({
          seed: e.seed,
          ids: e.ids,
          bots: new Set(e.ids.filter(isNpc)),
          start: id => {
            const b = borrower.get(id)
            return b ? [b.vis.x, b.vis.z] : null
          },
        })
        shown = game
        keep = KEEP_S
        if (seated()) toasts.push(`领到线索卷轴 · ${game.found()[1]} 箱宝埋在沙里`)
      } else if (e.type === 'end') reward(e.rows)
      else if (e.type === 'abort') {
        game = null
        myDig = -1
      } else if (e.type === 'phase' && e.phase === 'open') {
        if (seated()) toasts.push(`${NAME} · 附近人少，再等等`)
        result = null
        game = null
        myDig = -1
      }
    }
  }

  const onFx = (fx: HuntFx, near: boolean) => {
    if (fx.kind === 'dig') {
      const b = game?.bots.get(fx.id)
      if (b) view.face(fx.i, b.x, b.z)
      return
    }
    const mine = fx.id === ME
    if (mine) {
      myDig = -1
      if (fx.what === 'gold') toasts.push('挖到一箱宝！')
      else if (fx.what === 'crab') {
        const first = link.achievement(`merryland.${KEY}.crab`)
        if (first) link.grantTickets(2, `merryland:${KEY}:crab`)
        toasts.push(first ? '假宝箱！小螃蟹横着溜了 · 奖券 +2' : '假宝箱！小螃蟹横着溜了')
      } else toasts.push(`挖到${fx.junk}`)
      return
    }
    if (!near) return
    if (fx.what === 'gold') toasts.push({ text: `${nameOf(fx.id)} 挖到一箱`, prio: 'npc' })
    else if (fx.what === 'crab') toasts.push({ text: `${nameOf(fx.id)} 挖出一只螃蟹`, prio: 'npc' })
  }

  /** NPC 摆位：大厅排在牌子前，开局后跟着规则里的步行位置。 */
  const stepNpcs = () => {
    const seats = room.seats()
    const ph = room.phase
    seats.forEach((s, i) => {
      if (s.kind !== 'npc') return
      if ((ph === 'open' || ph === 'countdown') && !game) {
        const [x, z] = lobbySpot(i, seats.length)
        steer(s.id, x, z, BOARD.at[0] - x, BOARD.at[1] - z, 1.4)
        return
      }
      const b = game?.bots.get(s.id)
      if (!b) return
      if (b.mode === 'dig' || b.mode === 'cheer') {
        const m = MOUNDS[b.target]
        steer(s.id, b.x, b.z, m ? m.at[0] - b.x : b.fx, m ? m.at[1] - b.z : b.fz, b.speed)
      } else steer(s.id, b.x, b.z, b.fx, b.fz, b.speed)
    })
  }

  /** 此刻在挖的人：本机排最前（铲子槽不够先给本机），NPC 用画面上借来游客的位置、面朝沙堆。 */
  const diggersOf = (g: TreasureHunt | null): Digger[] => {
    const out: Digger[] = []
    // 收局后没挖完的沙堆停在半截：铲子照样收起。
    if (!g || g.done) return out
    for (const m of g.mounds) {
      if (m.state !== 'dig' || !m.by) continue
      const dur = HUNT.digS * (g.bots.has(m.by) ? HUNT.npcDig : 1)
      if (m.by === ME) {
        out.unshift({ id: ME, x: pl.x, z: pl.z, face: pl.heading, t: m.t, dur })
        continue
      }
      const b = borrower.get(m.by)
      if (!b) continue
      out.push({ id: m.by, x: b.vis.x, z: b.vis.z, face: Math.atan2(m.at[0] - b.vis.x, m.at[1] - b.vis.z), t: m.t, dur })
    }
    return out
  }
  /** 探针：握铲帧数、铲子被手挪的距离（本帧 / 峰值）、右臂长、是不是 GLOL 骨链、弯腰 / 下蹲峰值。 */
  const gripStat = { n: 0, shift: 0, max: 0, reach: 0, glol: false, sh: 0, rgap: 0, lgap: 0, pitch: 0, crouch: 0 }
  const npcStat = { rig: 0, baked: 0, rshift: 0, rgap: 0, lgap: 0, bshift: 0, blgap: 0, bswing: 0, brot: 0, byaw: 0 }
  const _v = new THREE.Vector3()
  const _o = new THREE.Vector3()
  const _ax = new THREE.Vector3()
  const _hd = new THREE.Vector3()
  const myBend: DigBend = { pitch: 0, crouch: 0, twist: 0 }
  const npcLease = createBoneLease()
  const npcBend: DigBend = { pitch: 0, crouch: 0, twist: 0 }
  const bakedOut: BakedGrip = { shift: 0, lgap: 0, raise: 0, swing: 0, rot: 0, yaw: 0 }
  /** 手掌心离铲杆轴线的垂直距离（m，复用 _v / _o / _ax）。 */
  const gapOf = (c: ArmChain, m: THREE.Matrix4): number => {
    _o.setFromMatrixPosition(m)
    _ax.setFromMatrixColumn(m, 1).normalize()
    palmOf(c, _v).sub(_o)
    return _v.addScaledVector(_ax, -_v.dot(_ax)).length()
  }
  /** 本机握铲：弯腰下蹲 + 右手握杆、左手握横把，够不着就让铲子顺到手里（NPC 在 postCrowd 里握）。 */
  const gripOf: GripFn = (id, m, handleY, w, pose) => {
    // w≈0（拔铲首帧 / 收铲末帧）本来就不摆，别白借骨
    if (id !== ME || w <= 1e-4) return
    const arms = pl.poseArms()
    if (!arms) return
    const torso = pl.poseTorso()
    digBend(pose.up, pose.twist, w, myBend)
    const d = gripShovelWithBody(arms, torso, pl.heading, m, handleY, w, myBend)
    if (verify) {
      gripStat.n++
      gripStat.shift = d
      gripStat.max = Math.max(gripStat.max, d)
      gripStat.reach = armReach(arms.right)
      gripStat.glol = arms.right.lower !== null
      gripStat.sh = arms.right.upper.getWorldPosition(_v).y - pl.pose().y
      gripStat.rgap = Math.max(gripStat.rgap, gapOf(arms.right, m))
      gripStat.lgap = Math.max(gripStat.lgap, gapOf(arms.left, m))
      gripStat.pitch = Math.max(gripStat.pitch, myBend.pitch)
      gripStat.crouch = Math.max(gripStat.crouch, myBend.crouch)
    }
  }
  /** NPC 握铲（postCrowd：crowd.step 之后）：占真身槽走弯腰 + 两手 IK，烘焙 / 方块近模贴右掌心并抬左臂。 */
  const gripNpc = (id: string, m: THREE.Matrix4, handleY: number, w: number, pose: ShovelPose): boolean => {
    if (id === ME || w <= 1e-4) return false
    const bridge = crowdPoseOf(ctx.agents)
    const b = borrower.get(id)
    if (!bridge || !b) return false
    const rigObj = bridge.rigOf(b.agent.id)
    const rig = rigObj ? glolRigOf(rigObj) : null
    if (rigObj && rig) {
      for (let i = 0; i < rig.bones.length; i++) npcLease.lend(rig.bones[i]!)
      const slot = rigObj.parent ?? rigObj
      slot.updateWorldMatrix(true, false)
      _hd.setFromMatrixColumn(slot.matrixWorld, 2)
      const heading = Math.atan2(_hd.x, _hd.z)
      digBend(pose.up, pose.twist, w, npcBend)
      const shift = gripShovelWithBody(rig.arms, rig.torso, heading, m, handleY, w, npcBend)
      if (verify) {
        npcStat.rig++
        npcStat.rshift = Math.max(npcStat.rshift, shift)
        npcStat.rgap = Math.max(npcStat.rgap, gapOf(rig.arms.right, m))
        npcStat.lgap = Math.max(npcStat.lgap, gapOf(rig.arms.left, m))
      }
      return true
    }
    const near = bridge.nearOf(b.agent.id)
    if (near) {
      // 铲子世界朝向 = 铲矩阵 YXZ 欧拉的 y（= face − twist，view.ts placeSpade 拼法；组无旋转）+ twist，零分配
      gripBaked(near.mesh, near.gait, near.index, m, handleY, w, bakedOut, Math.atan2(m.elements[8], m.elements[10]) + pose.twist)
      if (verify) {
        npcStat.baked++
        npcStat.bshift = Math.max(npcStat.bshift, bakedOut.shift)
        npcStat.blgap = Math.max(npcStat.blgap, bakedOut.lgap)
        npcStat.bswing = Math.max(npcStat.bswing, bakedOut.swing)
        npcStat.brot = Math.max(npcStat.brot, Math.abs(bakedOut.rot))
        npcStat.byaw = Math.max(npcStat.byaw, Math.abs(bakedOut.yaw))
      }
      return true
    }
    return false
  }
  const whereOf = (id: string): readonly [number, number, number] | null => {
    if (id === ME) return [pl.x, pl.z, pl.heading]
    const b = borrower.get(id)
    const bot = game?.bots.get(id)
    if (!b) return null
    const m = bot ? MOUNDS[bot.target] : undefined
    return [b.vis.x, b.vis.z, m ? Math.atan2(m.at[0] - b.vis.x, m.at[1] - b.vis.z) : Math.atan2(bot?.fx ?? 0, bot?.fz ?? 1)]
  }

  const rowsOf = (): PanelRow[] => {
    const seats = room.seats()
    const sc = game && (room.phase === 'playing' || room.phase === 'result') ? game.scores() : null
    return sc
      ? [...sc].sort((a, b) => a.rank - b.rank).map(r => ({ id: r.id, name: nameOf(r.id), score: r.score, rank: r.rank, me: r.id === ME }))
      : seats.map(s => ({ id: s.id, name: nameOf(s.id), score: null, rank: null, me: s.id === ME }))
  }

  const statusOf = (sitting: boolean): string => {
    const ph = room.phase
    if (ph === 'open') return room.seat(ME)?.ready ? `开局 ${Math.ceil(room.remaining())} 秒` : `等人 ${Math.ceil(room.remaining())} 秒`
    if (ph === 'playing' && game) {
      return `${Math.ceil(game.timeLeft())} 秒${sitting ? '' : ' · 观战'}`
    }
    if (ph === 'result') return result ? `第 ${result.rank} 名 · 奖券 +${result.tickets}` : '结算'
    return ''
  }

  const nearBoard = () => dist(pl.x, pl.z, boardFront(1.6)) <= BOARD.joinR

  const tryDig = (): boolean => {
    if (!game || game.done || room.phase !== 'playing' || !seated() || myDig >= 0) return false
    const i = game.dig(ME, pl.x, pl.z)
    if (i < 0) return false
    myDig = i
    view.face(i, pl.x, pl.z)
    return true
  }

  const inst: ModInstance = {
    group,
    busy: () => seated(),
    hud(): ModHud | null {
      if (ctx.blocked()) return null
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing') return game && myDig < 0 && game.reach(pl.x, pl.z) >= 0 ? { prompt: '挖', act: '挖' } : null
        if (ph === 'open' && !room.seat(ME)?.ready) return { prompt: `准备 · ${NAME}`, act: '准备' }
        if (ph === 'open' || ph === 'countdown') return { prompt: `离队 · ${NAME}`, act: '离队' }
        return null
      }
      if ((ph === 'open' || ph === 'countdown') && nearBoard()) return { prompt: `一起寻宝 · ${NAME}`, act: '入队' }
      return null
    },
    interact() {
      if (ctx.blocked()) return false
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing') return tryDig()
        if (ph === 'open' && !room.seat(ME)?.ready) return room.setReady(ME, true)
        if (ph === 'open' || ph === 'countdown') {
          leave()
          return true
        }
        return false
      }
      if ((ph === 'open' || ph === 'countdown') && nearBoard()) return room.join(ME, 'local', ME_NAME) === 'ok'
      return false
    },
    step(dtIn) {
      npcLease.restore()
      const dt = paused ? 0 : dtIn
      const blocked = ctx.blocked()
      const px = pl.x
      const pz = pl.z
      const dField = dist(px, pz, FIELD.at)
      if (seated()) {
        const ph = room.phase
        const far = ph === 'playing' ? dField > LEAVE_M : (ph === 'open' || ph === 'countdown') && dist(px, pz, BOARD.at) > LOBBY_LEAVE_M
        if (blocked || far) leave()
      }
      onRoom(room.step(dt))
      const sitting = seated()
      const live = room.phase === 'playing' || room.phase === 'result'
      const near = live && (sitting || dField <= FIELD.r + 5)

      if (game && room.phase === 'playing') {
        let rows: readonly ResultRow[] | null = null
        for (const e of game.step(dt)) {
          if (e.type === 'fx') onFx(e.fx, near)
          else rows = e.rows
        }
        if (rows) room.finish(rows)
      } else if (shown) {
        shown.step(dt)
        if (!game && room.phase === 'open') {
          keep -= dt
          if (keep <= 0) {
            shown = null
            view.clear()
          }
        }
      }

      // 本机挖的时候站住、面朝沙堆。
      const hold = sitting && !blocked && myDig >= 0
      if (hold) {
        const m = MOUNDS[myDig]!
        if (dist(px, pz, m.at) > DIG_REACH + 0.6) {
          game?.drop(ME)
          myDig = -1
        } else pl.walkTo(px, pz, Math.atan2(m.at[0] - px, m.at[1] - pz))
      }
      if (walking && !hold) pl.stopWalk()
      walking = hold

      stepNpcs()
      borrower.step(dt)

      const show = !forceHide && (sitting || dField <= SHOW_M[ctx.tier])
      group.visible = show
      if (show || shown) view.step(dt, shown ? shown.mounds : null, show ? diggersOf(shown) : [], whereOf, show ? gripOf : undefined)

      if (live && !sitting && dField <= FIELD.r + 5) room.watch(ME)
      else room.unwatch(ME)
      const onBoard = !sitting && (room.phase === 'open' || room.phase === 'countdown') && nearBoard() && room.seats().length > 0
      panel.set(
        blocked || (!sitting && !near && !onBoard)
          ? null
          : {
              key: KEY,
              seal: '宝',
              title: NAME,
              status: statusOf(sitting),
              count: room.phase === 'countdown' ? Math.max(1, Math.ceil(room.remaining())) : null,
              rows: rowsOf(),
              meter: null,
            },
      )
      // 线索卷轴：局进行中展开；收局（进结算）卷起、热度印收掉；下一局开局再展开。
      const playing = room.phase === 'playing'
      const open = !blocked && scrollOpen(game, playing, near)
      roll = blocked ? 0 : rollScroll(roll, open, dtIn)
      // 卷起那 0.45 s 里线索照样跟（收局同帧刚挖开的那条也要划掉、署名）；卷完才冻住。
      if (!blocked && roll > 0 && game) lastClues = game.clues().map(c => ({ clue: c.clue, by: c.by ? nameOf(c.by) : null }))
      scroll.set(roll > 0 ? { heat: open ? sealHeat(game, playing, sitting, px, pz) : null, clues: lastClues, roll } : null)
      if (freezeIn >= 0) {
        freezeIn -= dtIn
        if (freezeIn < 0) paused = true
      }
    },
    postCrowd() {
      if (group.visible) view.regrip(gripNpc)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      npcLease.restore()
      borrower.release(room.abort())
      borrower.releaseAll()
      game = null
      shown = null
      result = null
      myDig = -1
      view.clear()
      if (walking) pl.stopWalk()
      walking = false
      toasts.length = 0
      panel.set(null)
      scroll.set(null)
      roll = 0
      lastClues = []
      paused = false
      freezeIn = -1
    },
    dispose() {
      inst.reset?.()
      for (const ob of obstacles) {
        const i = ctx.extra.indexOf(ob)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      panel.dispose()
      scroll.dispose()
      view.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldTreasure
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    const look = (x: number, z: number, tx: number, tz: number) => [x, z, Math.atan2(x - tx, z - tz)]
    ;(globalThis as Record<string, unknown>).__mldTreasure = {
      state: () => ({
        phase: room.phase,
        seated: seated(),
        seats: room.seats().map(s => `${s.id}:${s.name}`),
        visible: group.visible,
        tri: view.triangles,
        tickets: link.balance(),
        timeLeft: game?.timeLeft() ?? null,
        found: game?.found() ?? null,
        scores: game?.scores() ?? null,
        heat: game ? game.heat(pl.x, pl.z) : null,
        seal: sealHeat(game, room.phase === 'playing', seated(), pl.x, pl.z),
        roll: +roll.toFixed(2),
        spades: view.spades(),
        mounds: (shown ?? game)?.mounds.map(m => `${m.i}${m.what[0]}${m.state[0]}`) ?? null,
        bots: game ? [...game.bots.values()].map(b => `${b.mode}@${b.x.toFixed(1)},${b.z.toFixed(1)}`) : null,
      }),
      /** 握铲统计（读完峰值清零）。 */
      grip() {
        const f = (v: number) => +v.toFixed(3)
        const r = {
          ...gripStat,
          shift: f(gripStat.shift),
          max: f(gripStat.max),
          reach: f(gripStat.reach),
          sh: f(gripStat.sh),
          rgap: f(gripStat.rgap),
          lgap: f(gripStat.lgap),
          pitch: f(gripStat.pitch),
          crouch: f(gripStat.crouch),
        }
        gripStat.max = 0
        gripStat.rgap = 0
        gripStat.lgap = 0
        gripStat.pitch = 0
        gripStat.crouch = 0
        return r
      },
      /** NPC 握铲统计（读完全部清零）。 */
      npcGrip() {
        const f = (v: number) => +v.toFixed(3)
        const r = {
          rig: npcStat.rig,
          baked: npcStat.baked,
          rshift: f(npcStat.rshift),
          rgap: f(npcStat.rgap),
          lgap: f(npcStat.lgap),
          bshift: f(npcStat.bshift),
          blgap: f(npcStat.blgap),
          bswing: f(npcStat.bswing),
          brot: f(npcStat.brot),
          byaw: f(npcStat.byaw),
        }
        npcStat.rig = 0
        npcStat.baked = 0
        npcStat.rshift = 0
        npcStat.rgap = 0
        npcStat.lgap = 0
        npcStat.bshift = 0
        npcStat.blgap = 0
        npcStat.bswing = 0
        npcStat.brot = 0
        npcStat.byaw = 0
        return r
      },
      /** 从沙地外 dist 米、方位角 ang（弧度，0 = 南 +z）看沙地：teleportInPark 参数。 */
      ext(d = 16, ang = 0.9) {
        const x = FIELD.at[0] + Math.sin(ang) * d
        const z = FIELD.at[1] + Math.cos(ang) * d
        return look(x, z, FIELD.at[0], FIELD.at[1])
      },
      /** 告示牌前（面朝牌子）。 */
      board(d = 2.4) {
        const [x, z] = boardFront(d)
        return look(x, z, BOARD.at[0], BOARD.at[1])
      },
      /** 入队 + 准备；n > 1 时先多借 n − 1 个游客入座（满房 6 人局用；移动档人少，验收时全园借），不够的开局照常按 npcFill 补。 */
      play(n = 0) {
        const r = room.join(ME, 'local', ME_NAME)
        if (n > 1) {
          const taken = new Set(room.seats().map(s => s.id))
          const used = new Set(room.seats().map(s => s.name))
          for (const b of borrower.take(n - room.seats().length, BOARD.at, 1e4, taken)) {
            const name = npcName(b.agent.id, used)
            used.add(name)
            room.join(b.id, 'npc', name)
          }
        }
        room.setReady(ME, true)
        return r
      },
      /** 每个 NPC 各挑一堆没挖的沙堆（本机脚边那堆除外）、站到旁边下一帧开挖（截满员铲子）；返回 NPC 数。 */
      rush() {
        if (!game) return 0
        // 本机脚边那堆留给本机挖
        const mine = game.reach(pl.x, pl.z)
        const free = game.mounds.filter(m => m.state === 'sand' && m.i !== mine)
        let n = 0
        for (const b of game.bots.values()) {
          const m = free.shift()
          if (!m) break
          const dx = FIELD.at[0] - m.at[0]
          const dz = FIELD.at[1] - m.at[1]
          const d = Math.hypot(dx, dz) || 1
          b.x = m.at[0] + (dx / d) * HUNT.npcStand * 0.8
          b.z = m.at[1] + (dz / d) * HUNT.npcStand * 0.8
          b.target = m.i
          b.mode = 'walk'
          const v = borrower.get(b.id)?.vis
          if (v) {
            v.x = b.x
            v.z = b.z
          }
          n++
        }
        return n
      },
      /** 离第 n 个未挖真宝（或螃蟹箱）0.95 m、从沙地外侧看过去：teleportInPark 参数。 */
      spot(what: 'gold' | 'crab' = 'gold', n = 0) {
        const m = game?.mounds.filter(x => x.what === what && x.state === 'sand')[n]
        if (!m) return null
        const dx = m.at[0] - FIELD.at[0]
        const dz = m.at[1] - FIELD.at[1]
        const a = Math.atan2(dx, dz) + 0.5
        const x = m.at[0] + Math.sin(a) * 0.95
        const z = m.at[1] + Math.cos(a) * 0.95
        return look(x, z, m.at[0], m.at[1])
      },
      /** 原地按 F 挖；freeze 秒后暂停（截挖开瞬间）。 */
      dig(freeze = -1) {
        const ok = tryDig()
        if (ok && freeze >= 0) freezeIn = freeze
        return ok
      },
      pause(v = true) {
        paused = v
        freezeIn = -1
      },
      /** 继续走 s 秒后再暂停（截铲子第二帧）。 */
      freeze(s: number) {
        paused = false
        freezeIn = s
      },
      /** 镜头推拉 n 格（负 = 拉近，同滚轮）。 */
      zoom(n: number) {
        pl.zoom(n * 120)
      },
      finish() {
        game?.skipTo(HUNT.durationS)
      },
      hide(v = true) {
        forceHide = v
        // 量 DC 差值：整组连 far-keep 远看代理一起不画
        group.userData.mldHideAll = v
      },
      /** 运行时碰撞表里压到沙地 / 牌前的别家障碍。 */
      clash() {
        const mine = new Set<MldObstacle>(obstacles)
        const bad: string[] = []
        const pts: [number, number][] = [...MOUNDS.map(m => [m.at[0], m.at[1]] as [number, number]), boardFront(1.6), boardFront(2.4)]
        for (const o of ctx.extra) {
          if (mine.has(o)) continue
          for (const [x, z] of pts) {
            let hit: boolean
            if (o.kind === 'circle') hit = Math.hypot(x - o.x, z - o.z) < o.r + 0.6
            else {
              const dx = x - o.x
              const dz = z - o.z
              const a = dx * Math.cos(o.rot) - dz * Math.sin(o.rot)
              const b = dx * Math.sin(o.rot) + dz * Math.cos(o.rot)
              hit = Math.abs(a) < o.hw + 0.6 && Math.abs(b) < o.hd + 0.6
            }
            if (hit) {
              bad.push(`${o.label ?? o.kind}@${o.x.toFixed(1)},${o.z.toFixed(1)}`)
              break
            }
          }
        }
        return bad
      },
    }
  }

  return inst
}

const treasure: ParkMod = { id: 'extra.treasure', mount }
export default treasure
