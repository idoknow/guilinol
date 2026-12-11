/**
 * IDOK-644 V1 额外项目「碰碰车」extra.bumper（L2）：欧洲区卡丁车北侧草坪的露天碰碰车场，2–8 人同场对撞。
 *
 * - 东墙入口外按 F 上车：房间 session-room（2–8 座）；倒数时从附近游客借 NPC 补满空座，游客从入口走进来坐上车。
 * - 全程不瞬移：本机走进 / 走出用 ParkPlayer.puppet 沿折线按步速走（过闸口、不吃输入），车上跟着车走；游客走同一条路线。
 * - 一局 50 秒：WASD / 方向键 / 触屏摇杆开车，空格 / Shift / F 冲刺；第三人称追车镜头（鼠标 / 拖屏可转，R 回正）。
 * - 自写圆碰撞（rules.ts）：撞人计分、被撞车晃、火花、音效；NPC 追着撞也会躲；局终车自己开回车位，人从出口走出去。
 * - 名次发奖券（与小游戏同一个钱包 / 成就键）。彩蛋：5 秒内连撞 3 次 → 车顶喷彩纸、喇叭「嘀嘀」、+2。
 * - 只新建 park/extras/bumper/ 下文件；共享框架只读（mods/host.ts 自动收集）。
 */
import * as THREE from 'three'
import { MLD_PLAYER, type MldObstacle } from '../../../contract.ts'
import { insideObstacle } from '../../../collision.ts'
import type { ModCtx, ModHud, ModInstance, ParkMod } from '../../mods/host.ts'
import type { ParkPlayer } from '../../player.ts'
import { createSessionRoom, type ResultRow, type RoomEvent } from '../../play/session-room.ts'
import { npcName, rewardFor } from '../../play/minigame.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { createBorrower, npcId } from '../../play/games/borrow.ts'
import { createGamePanel, type PanelRow } from '../../play/games/panel.ts'
import { BUMP_ROOM, createBumpGame, type BumpFx, type BumpGame } from './rules.ts'
import { BUMP_SHOW_M, BUMP_SITE, FOOTPRINT, WAY, gateObstacles, nearEntry, slotAt, toLocal, toWorld, walkIn, walkOut, wallObstacles } from './site.ts'
import { createBumpView } from './view.ts'
import { createBumpAudio } from './audio.ts'
import { createBumpKeys } from './input.ts'

const ME = 'me'
const ME_NAME = '我'
const KEY = 'bumper'
/** 借游客：离进场集合点多远以内（crowd 追位超过 30 m 会直接落位，这里留余量）。 */
const BORROW_M = 18
/** 场外多远以内算在看（围墙外沿再往外）。 */
const WATCH_M = 6
/** 游客走位：sim 步速、「胡萝卜」领先距离与推进速度（领先 > 1.2 m 画面才带步态走）、坐稳判定。 */
const NPC_SPEED = 1.4
const CARROT_M = 1.7
const CARROT_V = 2.1
const SEAT_HOLD_S = 0.3
/** 闸口：有人离闸这么近就抬杆。 */
const GATE_NEAR_M = 2.8
/** 追车镜头：臂长、注视点离地、默认俯仰与限幅、进出过渡、跟车速率、手动转视角后多久回跟。 */
const CAM_BOOM = 4.8
const CAM_LIFT = 1.05
const CAM_PITCH = -0.3
const CAM_PITCH_LO = -0.8
const CAM_PITCH_HI = -0.05
const CAM_IN_S = 0.6
const CAM_OUT_S = 0.5
const CAM_FOLLOW = 2.5
const CAM_HOLD_S = 1.2
/** 音效听得见的距离。 */
const HEAR_M = 26

type XZ = readonly [number, number]
type Mode = 'idle' | 'in' | 'car' | 'out'

interface Walker {
  readonly id: string
  slot: number
  stage: 'in' | 'seated' | 'out'
  /** 园区 xz 航点；i = 胡萝卜正奔向的那个。 */
  route: [number, number][]
  i: number
  cx: number
  cz: number
  near: number
}

const isNpc = (id: string) => id.startsWith('npc:')
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const smooth = (k: number) => k * k * (3 - 2 * k)
const mid = (r: XZ) => (r[0] + r[1]) / 2

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

function mount(ctx: ModCtx): ModInstance {
  const S = BUMP_SITE
  const pl = ctx.player as unknown as ParkPlayer
  const cam = pl.camera
  const view = createBumpView(ctx.toon, ctx.tier)
  // 12-09 主体不消失：建好就摆一帧（动态批次 flush），从没走近过也有完整本体给 core/far-keep 烘远景代理
  view.step(0, null, new Set(), [0, 0])
  const group = view.group
  const gate = gateObstacles()
  // 围墙 / 售票亭 / 匾柱 / 两道闸常驻碰撞：本机进出走 puppet、游客走借位路线，都不吃碰撞。
  const obstacles: MldObstacle[] = [...wallObstacles(), gate.entry, gate.exit]
  ctx.extra.push(...obstacles)

  const link = createLocalLink(browserStampStorage())
  const borrower = createBorrower(ctx.agents, ctx.paths)
  const panel = createGamePanel()
  const audio = createBumpAudio()
  const keys = createBumpKeys(pl)
  keys.onGesture = () => audio.wake()

  const W = (p: XZ): [number, number] => toWorld(p[0], p[1])
  const meetW = W(WAY.meet)

  /** 游客到集合点的直线不穿障碍（不翻墙、不穿树、不穿别家围栏）。 */
  const clearTo = (x: number, z: number) => {
    const [mx, mz] = meetW
    const n = Math.ceil(Math.hypot(mx - x, mz - z) / 0.5)
    for (let i = 1; i < n; i++) {
      const t = i / n
      if (insideObstacle(x + (mx - x) * t, z + (mz - z) * t, 0.2, ctx.extra)) return false
    }
    return true
  }

  const room = createSessionRoom({
    rules: BUMP_ROOM,
    fill: (n, taken) => {
      const skip = new Set(taken)
      for (const a of ctx.agents) {
        if (Math.hypot(a.x - meetW[0], a.z - meetW[1]) > BORROW_M) continue
        if (!clearTo(a.x, a.z)) skip.add(npcId(a))
      }
      const used = new Set(room.seats().map(s => s.name))
      return borrower.take(n, meetW, BORROW_M, skip).map(b => {
        const name = npcName(b.agent.id, used)
        used.add(name)
        return { id: b.id, name }
      })
    },
  })

  let mode: Mode = 'idle'
  let route: [number, number][] = []
  let routeI = 0
  const mePos = { x: 0, z: 0 }
  let game: BumpGame | null = null
  /** 本机中途离场后这局没人看了：车照样开回车位再收（不发奖）。 */
  let orphan = false
  let finalRows: readonly ResultRow[] | null = null
  let result: { rank: number; tickets: number } | null = null
  const slotOf = new Map<string, number>()
  const walkers = new Map<string, Walker>()
  const riders = new Set<number>()
  const seatedIds = new Set<string>()
  const toasts: string[] = []
  let fBoost = false
  let readyBeep = -1
  let clock = 0
  /** 探针：开局自动准备 / 自动驾驶 / 撞到即停（截相撞瞬间）/ 暂停 / 强制隐藏（量 DC）。 */
  let autoReady = false
  let autoDrive = false
  let autoBoost = false
  let freezeArm = false
  let freezeIn = -1
  let paused = false
  let forceHide = false

  const mySlot = () => slotOf.get(ME) ?? 0
  const myCar = (): { x: number; z: number; h: number } => game?.carOf(ME) ?? slotAt(mySlot())
  const seated = () => room.seat(ME) !== null

  // ── 本机走位（puppet 折线） ──
  const startRoute = (pts: readonly XZ[], m: Mode) => {
    mePos.x = pl.x
    mePos.z = pl.z
    route = pts.map(W)
    routeI = 0
    mode = m
  }
  const walkStep = (dt: number): boolean => {
    let budget = MLD_PLAYER.walk * dt
    let face = pl.heading
    while (routeI < route.length) {
      const [tx, tz] = route[routeI]!
      const dx = tx - mePos.x
      const dz = tz - mePos.z
      const d = Math.hypot(dx, dz)
      if (d > 1e-6) face = Math.atan2(dx, dz)
      if (d <= budget) {
        mePos.x = tx
        mePos.z = tz
        budget -= d
        routeI++
      } else {
        mePos.x += (dx / d) * budget
        mePos.z += (dz / d) * budget
        break
      }
    }
    pl.puppet(mePos.x, mePos.z, face)
    return routeI >= route.length
  }

  const joinRoom = (): boolean => {
    if (mode !== 'idle' || (room.phase !== 'open' && room.phase !== 'countdown')) return false
    if (room.join(ME, 'local', ME_NAME) !== 'ok') return false
    slotOf.set(ME, 0)
    result = null
    startRoute(walkIn(0, false), 'in')
    return true
  }

  const seatMe = () => {
    mode = 'car'
    pl.concealed = true
    keys.attach(true)
    riders.add(mySlot())
    seatedIds.add(ME)
    game?.board(ME)
    if (autoReady && room.phase === 'open') room.setReady(ME, true)
  }

  /** 正常下车（大厅里下车 / 局终车已回位）：从出口走出去。 */
  const exitCar = () => {
    keys.attach(false)
    riders.delete(mySlot())
    seatedIds.delete(ME)
    pl.concealed = false
    startRoute(walkOut(mySlot(), false), 'out')
  }

  /** 被别的流程打断（换场 / 乘坐 / 合影）：立刻交还控制。 */
  const hardRelease = () => {
    keys.attach(false)
    riders.delete(mySlot())
    seatedIds.delete(ME)
    slotOf.delete(ME)
    pl.concealed = false
    pl.unpuppet()
    mode = 'idle'
  }

  // ── 游客 ──
  const addWalkers = (ids: readonly string[]) => {
    if (!ids.length) return
    const used = new Set(slotOf.values())
    const free = [...Array(S.slots).keys()].filter(i => !used.has(i))
    // 走得远的坐离入口近的车（小号车位），大家差不多同时坐上。
    const far = ids
      .map(id => {
        const v = borrower.get(id)?.vis
        return { id, d: v ? Math.hypot(v.x - meetW[0], v.z - meetW[1]) : 0 }
      })
      .sort((a, b) => b.d - a.d)
    for (const { id } of far) {
      const b = borrower.get(id)
      const slot = free.shift()
      if (!b || slot === undefined) continue
      slotOf.set(id, slot)
      walkers.set(id, { id, slot, stage: 'in', route: walkIn(slot, true).map(W), i: 0, cx: b.vis.x, cz: b.vis.z, near: 0 })
    }
  }

  const seatNpc = (w: Walker) => {
    w.stage = 'seated'
    riders.add(w.slot)
    seatedIds.add(w.id)
    game?.board(w.id)
  }

  const sendOut = (w: Walker) => {
    const b = borrower.get(w.id)
    riders.delete(w.slot)
    seatedIds.delete(w.id)
    if (!b) {
      walkers.delete(w.id)
      return
    }
    const [lx] = toLocal(b.vis.x, b.vis.z)
    if (w.stage === 'in' && lx > S.hw + 0.3) {
      // 还没进闸：就地放回人流
      borrower.release([w.id])
      walkers.delete(w.id)
      return
    }
    b.agent.activity = 'queue'
    const pts: readonly XZ[] = w.stage === 'seated' ? walkOut(w.slot, true) : [WAY.exitTurn, WAY.exitIn, WAY.exitOut, WAY.exitFar]
    w.route = pts.map(W)
    w.stage = 'out'
    w.i = 0
    w.cx = b.vis.x
    w.cz = b.vis.z
    w.near = 0
  }

  const stepWalker = (w: Walker, dt: number) => {
    const b = borrower.get(w.id)
    if (!b) {
      walkers.delete(w.id)
      return
    }
    if (w.stage === 'seated') return
    const vis = b.vis
    let budget = CARROT_V * dt
    while (budget > 1e-6 && w.i < w.route.length && Math.hypot(w.cx - vis.x, w.cz - vis.z) < CARROT_M) {
      const [tx, tz] = w.route[w.i]!
      const d = Math.hypot(tx - w.cx, tz - w.cz)
      if (d <= budget) {
        w.cx = tx
        w.cz = tz
        budget -= d
        w.i++
      } else {
        w.cx += ((tx - w.cx) / d) * budget
        w.cz += ((tz - w.cz) / d) * budget
        budget = 0
      }
    }
    borrower.steer(w.id, w.cx, w.cz, w.cx - vis.x, w.cz - vis.z, NPC_SPEED)
    if (w.i < w.route.length) return
    const err = Math.hypot(w.cx - vis.x, w.cz - vis.z)
    if (w.stage === 'in') {
      // 最后一段：crowd 对 ride 走到 0.8 m 内就隐去（坐进车里）
      b.agent.activity = 'ride'
      if (err <= 1.2) w.near += dt
      if (w.near >= SEAT_HOLD_S) seatNpc(w)
    } else if (err <= 1.2) {
      borrower.release([w.id])
      walkers.delete(w.id)
    }
  }

  /** 上车时限到了还没走到的：就地坐上（极少见，借到的人都在 18 m 内）。 */
  const forceSeat = (w: Walker) => {
    const b = borrower.get(w.id)
    if (b) {
      b.agent.activity = 'ride'
      borrower.steer(w.id, b.vis.x, b.vis.z, 0, 0, NPC_SPEED)
    }
    seatNpc(w)
  }

  const releaseNpc = (id: string) => {
    slotOf.delete(id)
    const w = walkers.get(id)
    if (!w) {
      borrower.release([id])
      return
    }
    if (w.stage === 'out') return
    // 车还在开（本机中途离场后车自己回位）：坐着的等车停好再下
    if (w.stage === 'seated' && game) return
    sendOut(w)
  }

  // ── 房间 / 一局 ──
  const reward = (rows: readonly ResultRow[]) => {
    const mine = rows.find(r => r.id === ME)
    if (!mine || !seated()) return
    const n = rewardFor(mine.rank, rows.length)
    link.grantTickets(n, `merryland:${KEY}`)
    const first = mine.rank === 1 && rows.length > 1 && link.achievement(`merryland.${KEY}.win`)
    result = { rank: mine.rank, tickets: n }
    toasts.push(`${S.name} · 第 ${mine.rank} 名 · 奖券 +${n}${first ? ' · 首胜' : ''}`)
  }

  const start = (seed: number, ids: readonly string[]) => {
    result = null
    finalRows = null
    orphan = false
    readyBeep = -1
    view.clear()
    game = createBumpGame({ seed, ids, bots: new Set(ids.filter(isNpc)), slots: ids.map(id => slotOf.get(id) ?? -1) })
    for (const id of ids) {
      const c = game.carOf(id)
      if (c) slotOf.set(id, c.slot)
      if (seatedIds.has(id)) game.board(id)
    }
  }

  const onRoom = (evs: readonly RoomEvent[]) => {
    let joined: string[] = []
    const flush = () => {
      addWalkers(joined)
      joined = []
    }
    for (const e of evs) {
      if (e.type === 'joined') {
        if (e.kind === 'npc') joined.push(e.id)
        continue
      }
      flush()
      if (e.type === 'released') for (const id of e.ids) releaseNpc(id)
      else if (e.type === 'start') start(e.seed, e.ids)
      else if (e.type === 'end') {
        reward(e.rows)
        if (mode === 'car') exitCar()
      } else if (e.type === 'abort') {
        if (game?.phase === 'play') {
          game.skipTo(0)
          orphan = true
        } else if (game?.phase === 'return') orphan = true
        else game = null
      } else if (e.type === 'phase' && e.phase === 'open') {
        // 倒数到点借不够游客：本机还在车上，退回大厅再等。
        if (seated()) toasts.push(`${S.name} · 附近人少，再等等`)
      }
    }
    flush()
  }

  const hearK = (lx: number, lz: number, mine: boolean) => {
    if (mine) return 1
    return clamp(1 - Math.hypot(S.c[0] + lx - pl.x, S.c[1] + lz - pl.z) / HEAR_M, 0, 1)
  }

  const v3 = new THREE.Vector3()
  const popAtMe = (text: string, combo: boolean) => {
    const c = myCar()
    v3.set(S.c[0] + c.x, view.floorY + 1.7, S.c[1] + c.z).applyMatrix4(group.matrixWorld).project(cam)
    if (v3.z < 1) keys.pop({ x: v3.x, y: v3.y }, text, combo)
  }

  const slotIdOf = (id: string) => game?.carOf(id)?.slot ?? -1

  /** 特效 / 音效；返回 true = 本机触发了三连撞彩蛋。 */
  const onFx = (fx: BumpFx): boolean => {
    switch (fx.kind) {
      case 'bump': {
        const mine = fx.a === ME || fx.b === ME
        view.bump(slotIdOf(fx.a), slotIdOf(fx.b), fx.x, fx.z, fx.power)
        audio.bump(fx.power, hearK(fx.x, fx.z, mine))
        if (freezeArm && fx.hitter === ME && fx.points > 0) {
          freezeArm = false
          freezeIn = 0.1
        }
        return false
      }
      case 'wall':
        view.wall(slotIdOf(fx.id), fx.x, fx.z, fx.power)
        audio.wall(fx.power, hearK(fx.x, fx.z, fx.id === ME))
        return false
      case 'combo':
        view.combo(slotIdOf(fx.id))
        if (fx.id !== ME) return false
        audio.horn()
        toasts.push('三连撞 · +2')
        return true
      case 'boost': {
        const c = game?.carOf(fx.id)
        if (c) audio.boost(hearK(c.x, c.z, fx.id === ME))
        return false
      }
      case 'phase':
        if (fx.phase === 'play') audio.beep(true)
        else if (fx.phase === 'return') audio.end()
        return false
    }
  }

  /** 探针自动驾驶：盯最近一辆车撞过去，对准了就冲。 */
  const autopilot = (g: BumpGame): { throttle: number; steer: number } => {
    const me = g.carOf(ME)
    if (!me) return { throttle: 0, steer: 0 }
    let best: { x: number; z: number } | null = null
    let bd = Infinity
    for (const c of g.cars) {
      if (c.id === ME) continue
      const d = Math.hypot(c.x - me.x, c.z - me.z)
      if (d < bd) {
        bd = d
        best = c
      }
    }
    if (!best) return { throttle: 0, steer: 0 }
    const diff = wrap(Math.atan2(best.x - me.x, best.z - me.z) - me.h)
    autoBoost = Math.abs(diff) < 0.25 && bd < 4.5
    // 右舵 = 正、使 h 变小：目标在左（diff > 0）就打左。
    return { throttle: Math.abs(diff) > 2.3 ? -0.6 : 1, steer: clamp(-diff * 2, -1, 1) }
  }

  const stepGame = (dt: number) => {
    const g = game
    if (!g) return
    const driving = mode === 'car' && !orphan && g.phase === 'play'
    const boost = keys.takeBoost() || fBoost
    fBoost = false
    if (driving) {
      const k = autoDrive ? autopilot(g) : keys.read()
      g.input(ME, { throttle: k.throttle, steer: k.steer, boost: boost || (autoDrive && autoBoost) })
    }
    let gained = 0
    let combo = false
    let done: readonly ResultRow[] | null = null
    for (const e of g.step(dt)) {
      if (e.type === 'score') {
        if (e.id === ME) gained += e.delta
      } else if (e.type === 'fx') combo = onFx(e.fx) || combo
      else if (e.type === 'done') done = e.rows
    }
    if (gained > 0 && mode === 'car') popAtMe(`+${gained}`, combo)
    if (g.phase === 'ready') {
      const n = Math.ceil(g.phaseLeft())
      if (n !== readyBeep && n > 0) {
        readyBeep = n
        audio.beep(false)
      }
    }
    if (!done) return
    // 车都停回车位：坐着的游客下车从出口走；本机等房间的 end 再下。
    for (const w of [...walkers.values()]) if (w.stage === 'seated') sendOut(w)
    game = null
    finalRows = done
    if (orphan) orphan = false
    else room.finish(done)
  }

  // ── 追车镜头 ──
  const chase = { k: 0, on: false, yaw: 0, off: 0, hold: 0, set: 0 }
  const camTgt = new THREE.Vector3()
  const camPos = new THREE.Vector3()
  const camQ = new THREE.Quaternion()
  const eul = new THREE.Euler(0, 0, 0, 'YXZ')
  const stepCamera = (dt: number) => {
    const want = mode === 'car' && !ctx.blocked()
    chase.k = clamp(chase.k + (want ? dt / CAM_IN_S : -dt / CAM_OUT_S), 0, 1)
    if (chase.k <= 0) {
      chase.on = false
      return
    }
    const c = myCar()
    if (!chase.on) {
      chase.on = true
      chase.yaw = c.h + Math.PI
      chase.off = 0
      chase.hold = 0
      pl.yaw = chase.yaw
      pl.pitch = CAM_PITCH
      chase.set = pl.yaw
    }
    if (want) {
      // 鼠标 / 拖屏转过视角：记成偏移，停手 1.2 s 后慢慢回到车后；R 立刻回正。
      const user = wrap(pl.yaw - chase.set)
      if (Math.abs(user) > 1e-5) {
        chase.off = wrap(chase.off + user)
        chase.hold = CAM_HOLD_S
      }
      if (keys.takeRecenter()) {
        chase.off = 0
        chase.hold = 0
      }
      chase.hold = Math.max(0, chase.hold - dt)
      if (chase.hold <= 0) chase.off *= Math.exp(-1.8 * dt)
      chase.yaw += wrap(c.h + Math.PI - chase.yaw) * (1 - Math.exp(-CAM_FOLLOW * dt))
      pl.yaw = wrap(chase.yaw + chase.off)
      pl.pitch = clamp(pl.pitch, CAM_PITCH_LO, CAM_PITCH_HI)
      chase.set = pl.yaw
    }
    const yaw = pl.yaw
    const p = pl.pitch
    const cp = Math.cos(p)
    camTgt.set(S.c[0] + c.x, view.floorY + CAM_LIFT, S.c[1] + c.z)
    camPos.set(camTgt.x + Math.sin(yaw) * cp * CAM_BOOM, camTgt.y - Math.sin(p) * CAM_BOOM, camTgt.z + Math.cos(yaw) * cp * CAM_BOOM)
    camPos.applyMatrix4(group.matrixWorld)
    if (cam.parent) cam.parent.worldToLocal(camPos)
    camQ.setFromEuler(eul.set(p, yaw, 0, 'YXZ'))
    const s = smooth(chase.k)
    cam.position.lerp(camPos, s)
    cam.quaternion.slerp(camQ, s)
    cam.updateMatrixWorld()
  }

  // ── 面板 ──
  const nameOf = (id: string) => (id === ME ? ME_NAME : (room.seat(id)?.name ?? '游客'))
  const rowsOf = (): PanelRow[] => {
    const live = room.phase === 'playing' || room.phase === 'result'
    const sc = game && game.phase !== 'board' && game.phase !== 'ready' ? game.scores() : finalRows
    if (live && sc) return [...sc].sort((a, b) => a.rank - b.rank).map(r => ({ id: r.id, name: nameOf(r.id), score: r.score, rank: r.rank, me: r.id === ME }))
    return room.seats().map(s => ({ id: s.id, name: nameOf(s.id), score: null, rank: null, me: s.id === ME }))
  }
  const statusOf = (): string => {
    const ph = room.phase
    if (ph === 'open') return `${room.seat(ME)?.ready ? '开局' : '等人'} ${Math.ceil(room.remaining())} 秒`
    if (ph === 'playing') {
      if (!game) return ''
      if (game.phase === 'board') return '上车'
      if (game.phase === 'play') {
        const st = seated() ? game.streakOf(ME) : 0
        return `${Math.ceil(game.timeLeft())} 秒${st >= 2 ? ` · 连撞 ${st}` : ''}`
      }
      return game.phase === 'ready' ? '' : '收车'
    }
    if (ph === 'result') return result ? `第 ${result.rank} 名 · 奖券 +${result.tickets}` : '结算'
    return ''
  }
  const countOf = (): number | null => {
    if (room.phase === 'countdown') return Math.max(1, Math.ceil(room.remaining()))
    if (game?.phase === 'ready') return Math.max(1, Math.ceil(game.phaseLeft()))
    return null
  }

  const setPaused = (v: boolean) => {
    paused = v
    freezeIn = -1
    if (typeof document === 'undefined') return
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.mld-bump-pop'))) {
      for (const a of el.getAnimations()) {
        if (v) {
          a.currentTime = 180
          a.pause()
        } else a.play()
      }
    }
  }

  const nearGate = (x: number, z: number, gz: number) => {
    const [lx, lz] = toLocal(x, z)
    return Math.hypot(lx - (S.hw + 0.4), lz - gz) < GATE_NEAR_M
  }
  const gates: [number, number] = [0, 0]
  const insideWalls = (x: number, z: number) => {
    const [lx, lz] = toLocal(x, z)
    return Math.abs(lx) < S.outW - 0.05 && Math.abs(lz) < S.outD - 0.05
  }

  const inst: ModInstance = {
    group,
    busy: () => mode !== 'idle',
    hud(): ModHud | null {
      if (ctx.blocked()) return null
      const ph = room.phase
      if (mode === 'car') {
        if (game?.phase === 'play' && !orphan) return { prompt: '冲刺', act: '冲刺' }
        if (ph === 'open' && !room.seat(ME)?.ready) return { prompt: `准备 · ${S.name}`, act: '准备' }
        if (ph === 'open' || ph === 'countdown') return { prompt: `下车 · ${S.name}`, act: '下车' }
        return null
      }
      if (mode !== 'idle') return null
      if ((ph === 'open' || ph === 'countdown') && nearEntry(pl.x, pl.z)) return { prompt: `上车 · ${S.name}`, act: '上车' }
      return null
    },
    interact() {
      if (ctx.blocked()) return false
      audio.wake()
      if (mode === 'car') {
        const ph = room.phase
        if (game?.phase === 'play') fBoost = true
        else if (ph === 'open' && !room.seat(ME)?.ready) room.setReady(ME, true)
        else if (ph === 'open' || ph === 'countdown') {
          room.leave(ME)
          exitCar()
        }
        return true
      }
      if (mode !== 'idle') return true
      return nearEntry(pl.x, pl.z) && joinRoom()
    },
    step(dtIn) {
      const dt = paused ? 0 : dtIn
      clock += dt
      group.updateWorldMatrix(true, false)
      const blocked = ctx.blocked()
      if (blocked && mode !== 'idle') {
        game?.drop(ME)
        if (seated()) room.leave(ME)
        hardRelease()
      }
      onRoom(room.step(dt))

      // 本机
      if (mode === 'in') {
        if (walkStep(dt)) seatMe()
      } else if (mode === 'out') {
        if (walkStep(dt)) {
          pl.unpuppet()
          slotOf.delete(ME)
          mode = 'idle'
        }
      } else if (mode === 'car') {
        const c = myCar()
        pl.puppet(S.c[0] + c.x, S.c[1] + c.z, c.h)
      } else if (!blocked && insideWalls(pl.x, pl.z)) {
        // 不知怎么站进了场里（传送落点等）：自己从出口走出去。
        startRoute([WAY.exitIn, WAY.exitOut], 'out')
      }

      stepGame(dt)
      for (const w of [...walkers.values()]) stepWalker(w, dt)
      if (game && game.phase !== 'board') for (const w of walkers.values()) if (w.stage === 'in' && game.carOf(w.id)) forceSeat(w)
      borrower.step(dt)
      stepCamera(dtIn)

      // 闸杆：有人走到闸口就抬
      let gin = mode === 'in' && nearGate(mePos.x, mePos.z, mid(S.entry))
      let gout = mode === 'out' && nearGate(mePos.x, mePos.z, mid(S.exit))
      for (const w of walkers.values()) {
        const v = borrower.get(w.id)?.vis
        if (!v) continue
        if (w.stage === 'in') gin ||= nearGate(v.x, v.z, mid(S.entry))
        else if (w.stage === 'out') gout ||= nearGate(v.x, v.z, mid(S.exit))
      }
      gates[0] = gin ? 1 : 0
      gates[1] = gout ? 1 : 0

      const d = Math.hypot(pl.x - S.c[0], pl.z - S.c[1])
      const show = !forceHide && (mode !== 'idle' || d <= BUMP_SHOW_M[ctx.tier])
      group.visible = show
      if (show) view.step(dt, game ? game.cars : null, riders, gates)

      const [lx, lz] = toLocal(pl.x, pl.z)
      const live = room.phase === 'playing' || room.phase === 'result'
      const mine = seated()
      const near = live && !mine && lx >= FOOTPRINT.x0 - WATCH_M && lx <= FOOTPRINT.x1 + WATCH_M && Math.abs(lz) <= S.outD + WATCH_M
      if (near) room.watch(ME)
      else room.unwatch(ME)
      panel.set(
        blocked || (!mine && !near)
          ? null
          : { key: KEY, seal: '碰', title: S.name, status: statusOf(), count: countOf(), rows: rowsOf(), meter: null },
      )
      if (freezeIn >= 0) {
        freezeIn -= dtIn
        if (freezeIn < 0) setPaused(true)
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      borrower.release(room.abort())
      borrower.releaseAll()
      walkers.clear()
      riders.clear()
      seatedIds.clear()
      slotOf.clear()
      game = null
      orphan = false
      finalRows = null
      result = null
      if (mode !== 'idle') hardRelease()
      keys.attach(false)
      toasts.length = 0
      panel.set(null)
      chase.k = 0
      chase.on = false
      paused = false
      freezeIn = -1
      freezeArm = false
      autoDrive = false
      autoReady = false
      view.clear()
    },
    dispose() {
      inst.reset?.()
      for (const ob of obstacles) {
        const i = ctx.extra.indexOf(ob)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      panel.dispose()
      keys.dispose()
      audio.dispose()
      view.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldBump
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    const look = (lx: number, lz: number): [number, number, number] => {
      const [x, z] = toWorld(lx, lz)
      return [x, z, Math.atan2(x - S.c[0], z - S.c[1])]
    }
    ;(globalThis as Record<string, unknown>).__mldBump = {
      state: () => ({
        mode,
        phase: room.phase,
        game: game?.phase ?? null,
        seats: room.seats().map(s => s.id),
        walkers: [...walkers.values()].map(w => `${w.id}:${w.stage}:${w.slot}`),
        visible: group.visible,
        tri: view.triangles,
        tickets: link.balance(),
        timeLeft: game?.timeLeft() ?? null,
        streak: game?.streakOf(ME) ?? 0,
        scores: game?.scores() ?? finalRows,
        cam: chase.k,
        me: [pl.x, pl.z],
        clock,
      }),
      /** 场外（东面园路）dist 米、南北偏 side 米处看向场心：teleportInPark 参数。 */
      ext: (dist = 16, side = 0) => look(S.outW + dist, side),
      /** 局部点 (lx, lz) 看向场心。 */
      at: (lx: number, lz: number) => look(lx, lz),
      /** 入口外上车点，面朝入口。 */
      entry: () => {
        const [x, z] = W(WAY.entryOut)
        return [x + 0.4, z, Math.PI / 2]
      },
      /** 上车（走进去坐好后自动准备）。 */
      play() {
        autoReady = true
        return joinRoom()
      },
      auto(on = true) {
        autoDrive = on
      },
      /** 下一次本机撞人得分后 0.1 s 整场暂停（截火花）。 */
      freezeOnBump(on = true) {
        freezeArm = on
      },
      pause: (v = true) => setPaused(v),
      finish() {
        game?.skipTo(0.05)
      },
      hide(v = true) {
        forceHide = v
        // 量 DC 差值：整组连 far-keep 远看代理一起不画
        group.userData.mldHideAll = v
      },
      /** 运行时碰撞表（静态 + 别家 extra）里压到场地占地的障碍标签。 */
      clash() {
        const mine = new Set<MldObstacle>(obstacles)
        const others = ctx.extra.filter(o => !mine.has(o))
        const bad = new Set<string>()
        for (let lx = FOOTPRINT.x0; lx <= FOOTPRINT.x1 + 1e-6; lx += 0.4) {
          for (let lz = FOOTPRINT.z0; lz <= FOOTPRINT.z1 + 1e-6; lz += 0.4) {
            const [x, z] = toWorld(lx, lz)
            const hit = insideObstacle(x, z, 0, others)
            if (hit) bad.add(hit)
          }
        }
        return [...bad]
      },
    }
  }

  return inst
}

const bumper: ParkMod = { id: 'extra.bumper', mount }
export default bumper
