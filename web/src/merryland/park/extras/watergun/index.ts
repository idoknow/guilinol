/**
 * IDOK-644 V1 额外项目「水枪大战」extra.watergun（L2）：梦幻世界主路北侧平地，蓝粉两队 2–6 人对喷。
 *
 * - 进口门外按 F 入队（房间 session-room，空位从附近游客借 NPC 补到 4 人）；座位按入座顺序轮流分蓝 / 粉。
 * - 开局后人人从进口走进场、沿过道走到自己炮台后（本机 walkTo 一路走过去，不瞬移），到了按 F 上炮台。
 * - 上炮台后镜头落到炮台后上方：鼠标 / 触屏按住喷水，准星跟手；F 点一下喷一小股。
 *   V2：在炮台上能转头——鼠标右键拖 / 指针锁定移动 / 触屏第二指拖，偏航 ±60°、俯仰 ±15°，松手不回弹，镜头阻尼追；
 *   准星仍是屏幕点、射线从转过的镜头打出去（clampAim 照旧），落点自然跟着转。离开炮台回原跟随镜头。
 *   打破对面泡泡靶 +3（4 s 后重新吹起）；浇中对面炮台上的人 +1，对方 −1 且短暂硬直。
 * - NPC 自己走进场、上炮台，挑靶 / 挑人 / 偶尔逗鸭子，按手感瞄、一阵一阵地喷。
 * - 80 s 收局，按队伍胜负 + 个人最高分发奖券（与小游戏同一个钱包）；收局后从出口走出去。
 * - 彩蛋：水渠里漂着的小黄鸭被同一个人浇中 3 次，会回头朝他喷一口水、嘎一声潜下去，过会儿再浮上来。
 * - 只新建 park/extras/watergun/ 下文件；共享框架只读（mods/host.ts 自动收集）。
 */
import * as THREE from 'three'
import { MLD_PLAYER, type MldObstacle } from '../../../contract.ts'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import type { ParkPlayer } from '../../player.ts'
import { createSessionRoom, type RoomEvent } from '../../play/session-room.ts'
import { npcName } from '../../play/minigame.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { createBorrower } from '../../play/games/borrow.ts'
import { createGamePanel, type PanelRow } from '../../play/games/panel.ts'
import { LOOK, WG, WG_ROOM, clampLook, createWaterFight, dampLook, settling, ticketsFor, type WaterFight, type WgFx } from './rules.ts'
import {
  BUBBLE_Y,
  BODY_Y,
  IN_OUT,
  JOIN_R,
  LEAVE_M,
  OUT_OUT,
  WG_ID,
  WG_NAME,
  WG_SHOW_M,
  WG_SITE,
  blocks,
  dirWorld,
  routeFrom,
  routeOutLocal,
  sideOf,
  standLocal,
  teamOfPost,
  toLocal,
  toWorld,
  type XZ,
} from './site.ts'
import { createWaterView } from './view.ts'
import { createWaterAudio } from './audio.ts'
import { createWaterInput } from './input.ts'

const S = WG_SITE
const ME = 'me'
const ME_NAME = '我'
const KEY = 'watergun'
/** 借游客半径（进口门外）。 */
const BORROW_M = 40
/** 借来的游客目标点每帧最多领先画面这么远（< 人群落位阈值 30 m）。 */
const SOFT_M = 6
/** 大厅 / 倒数时离进口这么远 = 离队。 */
const LOBBY_LEAVE_M = 14
/** 观战半径（离场心）。 */
const WATCH_M = S.L + 6
/** 上炮台镜头：竖直视角、进出过渡。 */
const CAM_VFOV = 52
const CAM_IN_S = 0.6
const CAM_OUT_S = 0.5
/** 瞄准平面离地高。 */
const AIM_Y = 0.9
/** 上了炮台后离站岗位这么远 = 下炮台（rules WG.standOff，单测核过往后 / 两侧都走得出）。 */
const STAND_OFF = WG.standOff
/** 上炮台后的底栏按键提示（键鼠）：左键按住喷、右键拖转头、往后走开下炮台；F 点喷在 F 提示条上，不重复。 */
const TURRET_KEYS: readonly ModKey[] = [
  { k: '左键', label: '喷水' },
  { k: '右键拖', label: '转头' },
  { k: 'S', label: '下炮台' },
]

const isNpc = (id: string) => id.startsWith('npc:')
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (k: number) => k * k * (3 - 2 * k)
const teamName = (t: 0 | 1) => (t === 0 ? '蓝' : '粉')
const W = (p: XZ): [number, number] => toWorld(S, p[0], p[1])

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

/** 大厅：进口门外排两排。 */
const lobbyLocal = (i: number): XZ => [-3.3 + (i % 4) * 1.05, S.H + 2.3 + Math.floor(i / 4) * 0.95]

function mount(ctx: ModCtx): ModInstance {
  const pl = ctx.player as unknown as ParkPlayer
  const cam = pl.camera
  const view = createWaterView(ctx.toon, ctx.tier)
  // 12-09 主体不消失：建好就摆一帧（动态批次 flush），从没走近过也有完整本体给 core/far-keep 烘远景代理
  view.step(0, null)
  const group = view.group
  const obstacles: MldObstacle[] = blocks(S).map(b => {
    const [x, z] = W(b.at)
    return b.kind === 'circle'
      ? { kind: 'circle', x, z, r: b.hu, label: b.label }
      : { kind: 'box', x, z, hw: b.hu, hd: b.hv, rot: S.rot, label: b.label }
  })
  ctx.extra.push(...obstacles)

  const link = createLocalLink(browserStampStorage())
  const borrower = createBorrower(ctx.agents, ctx.paths)
  const panel = createGamePanel()
  const audio = createWaterAudio()
  const input = createWaterInput()
  input.onGesture = () => audio.wake()
  // 右键拖转头：和画面层拖拽同一条路（玩家 look），转头量在 stepCamera 里相对上炮台基准夹住。
  input.onLook = (dx, dy, touch) => pl.look(dx, dy, touch)
  const gateW = W(IN_OUT)
  const room = createSessionRoom({
    rules: WG_ROOM,
    fill: (n, taken) => {
      const used = new Set(room.seats().map(s => s.name))
      return borrower.take(n, gateW, BORROW_M, taken).map(b => {
        const name = npcName(b.agent.id, used)
        used.add(name)
        return { id: b.id, name }
      })
    },
  })

  let game: WaterFight | null = null
  /** 场上还摆着的那局（结算展示）。 */
  let shown: WaterFight | null = null
  let result: { outcome: 1 | 0 | -1; tickets: number } | null = null
  const toasts: ModToast[] = []
  /** 本机自动走的路（世界点）；进场 / 离场。 */
  let route: XZ[] = []
  let walking = false
  /** 刚上炮台：自动站正到站岗位。 */
  let settle = false
  /** settle 已走了几秒（超时交还移动键，见 rules SETTLE）。 */
  let settleT = 0
  /** NPC 离场路（世界点）。 */
  const exits = new Map<string, XZ[]>()
  /** 探针：暂停 / 强制隐藏 / 指定落点 / 某种效果出现后几秒暂停。 */
  let paused = false
  let forceHide = false
  let probeAim: XZ | null = null
  /** 本机按下喷水的次数（探针：触屏转头扇拖动前后应不变）。 */
  let holdN = 0
  let heldWas = false
  let probeHold = false
  let freezeOn: { kind: WgFx['kind']; after: number; mine: boolean } | null = null
  let freezeIn = -1

  const seated = () => room.seat(ME) !== null
  const me = () => game?.shooters.get(ME) ?? null
  const mounted = () => !!me()?.mounted
  const nameOf = (id: string) => (id === ME ? ME_NAME : (room.seats().find(s => s.id === id)?.name ?? '游客'))
  const center = () => Math.hypot(pl.x - S.at[0], pl.z - S.at[1])

  // ── 坐标：园区局部（group 父系）↔ 世界 ↔ 屏幕 ──
  const toWorldM = new THREE.Matrix4()
  const toPark = new THREE.Matrix4()
  const refresh = () => {
    group.updateWorldMatrix(true, false)
    toWorldM.copy(group.matrixWorld)
    toPark.copy(toWorldM).invert()
  }
  const v3 = new THREE.Vector3()
  const ndc2 = new THREE.Vector2()
  const ray = new THREE.Raycaster()
  const ndcOf = (u: number, v: number, y: number) => {
    v3.copy(view.worldOf(u, v, y)).applyMatrix4(toWorldM).project(cam)
    return { x: v3.x, y: v3.y }
  }
  /** 屏幕 NDC → 场内局部落点（射线打离地 AIM_Y 的平面）。 */
  const aimLocal = (x: number, y: number): XZ => {
    ray.setFromCamera(ndc2.set(x, y), cam)
    const o = ray.ray.origin.clone().applyMatrix4(toPark)
    const d = ray.ray.direction.clone().transformDirection(toPark)
    const yp = view.worldOf(0, 0, AIM_Y).y
    const t = d.y < -1e-3 ? (yp - o.y) / d.y : 40
    const p = o.addScaledVector(d, Math.min(60, Math.max(0, t)))
    return toLocal(S, p.x, p.z)
  }

  const leave = () => {
    game?.drop(ME)
    room.leave(ME)
    route = []
  }

  const startWalkIn = () => {
    const s = me()
    if (!s) return
    route = routeFrom(S, s.post, toLocal(S, pl.x, pl.z)).map(W)
  }

  const onFx = (fx: WgFx, near: boolean) => {
    switch (fx.kind) {
      case 'pop': {
        const mine = fx.by === ME
        if (near) audio.pop(mine)
        if (mine) {
          const b = game!.boards[fx.board]!
          input.pop(ndcOf(b.at[0], b.at[1], BUBBLE_Y + 0.2), `+${WG.popPts}`, false)
        }
        return
      }
      case 'soak': {
        if (fx.who === ME) {
          audio.splash()
          toasts.push('被浇中！')
          const s = me()
          if (s) {
            const [su, sv] = standLocal(s.post)
            input.pop(ndcOf(su, sv, BODY_Y + 0.8), `−${WG.hitLoss}`, true)
          }
        } else if (fx.by === ME) {
          const t = game!.shooters.get(fx.who)
          if (t) {
            const [su, sv] = standLocal(t.post)
            input.pop(ndcOf(su, sv, BODY_Y + 0.6), `+${WG.hitPts}`, false)
          }
        }
        return
      }
      case 'duckHit':
        if (fx.by === ME && fx.n < WG.duckHits && near) audio.quack()
        return
      case 'duck': {
        if (near) audio.quack()
        if (fx.by !== ME) {
          if (near) toasts.push({ text: `小黄鸭朝 ${nameOf(fx.by)} 喷了一口水`, prio: 'npc' })
          return
        }
        const first = link.achievement(`merryland.${KEY}.duck`)
        if (first) link.grantTickets(2, `merryland:${KEY}:duck`)
        toasts.push(first ? '小黄鸭生气了，嘎！ · 奖券 +2' : '小黄鸭生气了，嘎！')
        return
      }
      case 'duckSoak':
        if (fx.who === ME) audio.splash()
        return
      case 'mount':
        return
    }
  }

  const onRoom = (evs: readonly RoomEvent[]) => {
    for (const e of evs) {
      if (e.type === 'released') {
        borrower.release(e.ids)
        for (const id of e.ids) exits.delete(id)
      } else if (e.type === 'start') {
        result = null
        view.clear()
        exits.clear()
        game = createWaterFight({
          seed: e.seed,
          ids: e.ids,
          bots: new Set(e.ids.filter(isNpc)),
          start: id => {
            const b = borrower.get(id)
            return b ? toLocal(S, b.vis.x, b.vis.z) : null
          },
        })
        shown = game
        audio.bell()
        const s = me()
        if (s) {
          toasts.push(`分在${teamName(s.team)}队 · 走到炮台按 F 上炮台`)
          startWalkIn()
        }
      } else if (e.type === 'end') {
        const g = game
        if (g && seated()) {
          const oc = g.outcome(ME)
          const n = ticketsFor(oc, g.mvp(ME))
          link.grantTickets(n, `merryland:${KEY}`)
          const first = oc > 0 && link.achievement(`merryland.${KEY}.win`)
          result = { outcome: oc, tickets: n }
          const s = me()!
          toasts.push(`${WG_NAME} · ${oc === 0 ? '平局' : `${teamName(oc > 0 ? s.team : ((1 - s.team) as 0 | 1))}队胜`} · 奖券 +${n}${first ? ' · 首胜' : ''}`)
        }
        // 收局：人人从出口走出去
        if (g) {
          for (const sh of g.shooters.values()) {
            const out = routeOutLocal(sh.post).map(W)
            if (sh.id === ME) route = seated() ? out : []
            else exits.set(sh.id, out)
            sh.mounted = false
          }
        }
        game = null
      } else if (e.type === 'abort') {
        game = null
        route = []
      } else if (e.type === 'phase' && e.phase === 'open') {
        if (seated()) toasts.push(`${WG_NAME} · 附近人少，再等等`)
        game = null
      }
    }
  }

  /** 借来的游客走向 (x, z)：目标点只领先画面 SOFT_M。 */
  const steer = (id: string, x: number, z: number, fx: number, fz: number, speed?: number) => {
    const b = borrower.get(id)
    if (!b) return
    const dx = x - b.vis.x
    const dz = z - b.vis.z
    const d = Math.hypot(dx, dz)
    const k = d > SOFT_M ? SOFT_M / d : 1
    const walk = d > 0.5
    borrower.steer(id, b.vis.x + dx * k, b.vis.z + dz * k, walk ? dx : fx, walk ? dz : fz, speed)
  }

  const stepNpcs = () => {
    const seats = room.seats()
    const ph = room.phase
    const [gx, gz] = dirWorld(S, 0, -1)
    seats.forEach((s, i) => {
      if (s.kind !== 'npc') return
      if ((ph === 'open' || ph === 'countdown') && !game) {
        const [x, z] = W(lobbyLocal(i))
        steer(s.id, x, z, gx, gz, 1.4)
        return
      }
      const ex = exits.get(s.id)
      if (ex) {
        const b = borrower.get(s.id)
        if (b && ex.length > 1 && Math.hypot(b.vis.x - ex[0]![0], b.vis.z - ex[0]![1]) < 0.5) ex.shift()
        const p = ex[0]
        if (p) steer(s.id, p[0], p[1], gx, gz, 1.5)
        return
      }
      const b = game?.bots.get(s.id)
      if (!b) return
      const [x, z] = toWorld(S, b.u, b.v)
      const [fx, fz] = dirWorld(S, b.fu, b.fv)
      steer(s.id, x, z, fx, fz, b.speed)
    })
  }

  /**
   * 本机自动走：进场走到站岗位 / 收局走出口（自动走时移动键不起作用，到位即交还）。
   * 上炮台先自动站正到站岗位（settle），之后不再钉住：自己走开 > STAND_OFF 就下炮台，回来按 F 再上。
   */
  const stepMe = (blocked: boolean, dt: number) => {
    const s = me()
    let hold = false
    if (!blocked && s && s.mounted) {
      const [x, z] = W(standLocal(s.post))
      const d = Math.hypot(pl.x - x, pl.z - z)
      if (settle) {
        const [fx, fz] = dirWorld(S, -sideOf(s.team), 0)
        const face = Math.atan2(fx, fz)
        pl.walkTo(x, z, face)
        // walkTo 挂上了自动走（期间移动键不起作用），站正 + 转正后必须由下面 stopWalk 摘掉。
        // V1 在已站到位（≤ 0.15 m）时上炮台：hold 一上来就是 false、walking 也是 false，stopWalk 永远不调，
        // 自动走一直挂着 → 键盘走不开。现在算作在走，并等身体转正再交还；直线被挡住时 2.5 s 超时也交还。
        walking = true
        settleT += dt
        hold = settling(d, face, pl.heading, settleT)
        settle = hold
      } else if (d > STAND_OFF && game) {
        game.drop(ME)
        toasts.push('下了炮台 · 回炮台后按 F 再上')
      }
    } else if (!blocked && route.length && (seated() || room.phase === 'result')) {
      const p = route[0]!
      const d = Math.hypot(pl.x - p[0], pl.z - p[1])
      if (d < 0.4 && route.length > 1) route.shift()
      const q = route[0]!
      let face = Math.atan2(q[0] - pl.x, q[1] - pl.z)
      if (route.length === 1 && s) {
        const [fx, fz] = dirWorld(S, -sideOf(s.team), 0)
        face = Math.atan2(fx, fz)
      }
      if (route.length === 1 && Math.hypot(pl.x - q[0], pl.z - q[1]) < 0.15) route = []
      else {
        pl.walkTo(q[0], q[1], face)
        hold = true
      }
    }
    if (walking && !hold) pl.stopWalk()
    walking = hold
  }

  // ── 上炮台镜头 ──
  /** active = 这一趟上炮台已定过转头基准（下炮台即清，0.5 s 退镜里重上也重新朝对面）。 */
  const fp = { k: 0, fov: MLD_PLAYER.fovDeg as number, on: false, post: -1, active: false }
  /** 炮台转头：上炮台时的玩家 yaw / pitch 基准、镜头当前（阻尼后）的转头量。 */
  const turn = { baseYaw: 0, basePitch: 0, yaw: 0, pitch: 0 }
  const eyeV = new THREE.Vector3()
  const lookV = new THREE.Vector3()
  const mq = new THREE.Matrix4()
  const qq = new THREE.Quaternion()
  const qTurn = new THREE.Quaternion()
  const UP = new THREE.Vector3(0, 1, 0)
  const RIGHT = new THREE.Vector3(1, 0, 0)
  const stepCamera = (dt: number) => {
    const s = me()
    // 被宿主挡住（过场 / 合影 / 乘坐 / 别的小游戏）= 别家要接管镜头：当帧还原 fov、不再衰减着覆写位姿。
    if (ctx.blocked()) {
      if (fp.on) {
        cam.fov = fp.fov
        cam.updateProjectionMatrix()
      }
      fp.k = 0
      fp.on = false
      fp.post = -1
      fp.active = false
      turn.yaw = 0
      turn.pitch = 0
      return
    }
    const want = !!s && s.mounted && room.phase === 'playing'
    if (!want) fp.active = false
    if (want && s) {
      if (fp.k === 0) fp.fov = cam.fov
      if (!fp.active || fp.post !== s.post) {
        fp.active = true
        fp.post = s.post
        const [dx, dz] = dirWorld(S, -sideOf(s.team), 0)
        pl.yaw = Math.atan2(-dx, -dz)
        pl.pitch = MLD_PLAYER.pitchDefault
        turn.baseYaw = pl.yaw
        turn.basePitch = pl.pitch
        // 退镜中途重上：转头量不清零，跟着阻尼回正（不跳帧）；从头上炮台时本来就是 0。
      }
      // 拖动改的是玩家 yaw / pitch：相对基准夹进 ±60° / ±15° 再写回（拖过头不攒暗量，松手停在原处不回弹）。
      const [wy, wp] = clampLook(turn.baseYaw, pl.yaw, turn.basePitch, pl.pitch)
      pl.yaw = turn.baseYaw + wy
      pl.pitch = turn.basePitch + wp
      turn.yaw = dampLook(turn.yaw, wy, dt)
      turn.pitch = dampLook(turn.pitch, wp, dt)
    }
    fp.k = clamp(fp.k + (want ? dt / CAM_IN_S : -dt / CAM_OUT_S), 0, 1)
    if (fp.k <= 0) {
      if (fp.on) {
        fp.on = false
        fp.post = -1
        turn.yaw = 0
        turn.pitch = 0
        cam.fov = fp.fov
        cam.updateProjectionMatrix()
      }
      return
    }
    fp.on = true
    const post = fp.post >= 0 ? fp.post : 0
    const sg = sideOf(teamOfPost(post))
    const [, tv] = standLocal(post)
    eyeV.copy(view.worldOf(sg * (S.L + 0.9), tv * 0.7, 4.3)).applyMatrix4(toWorldM)
    lookV.copy(view.worldOf(-sg * 4.2, tv * 0.25, 0)).applyMatrix4(toWorldM)
    mq.lookAt(eyeV, lookV, cam.up)
    qq.setFromRotationMatrix(mq)
    // 转头：绕世界竖轴偏航、绕镜头自身横轴俯仰（眼位不动，像人站在炮台后扭头）。
    if (turn.yaw || turn.pitch) {
      qq.premultiply(qTurn.setFromAxisAngle(UP, turn.yaw))
      qq.multiply(qTurn.setFromAxisAngle(RIGHT, turn.pitch))
    }
    if (cam.parent) {
      cam.parent.worldToLocal(eyeV)
      const pq = new THREE.Quaternion()
      cam.parent.getWorldQuaternion(pq)
      qq.premultiply(pq.invert())
    }
    const k = smooth(fp.k)
    cam.position.lerp(eyeV, k)
    cam.quaternion.slerp(qq, k)
    cam.fov = fp.fov + (CAM_VFOV - fp.fov) * k
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
  }

  const rowsOf = (): PanelRow[] => {
    const g = game ?? (room.phase === 'result' ? shown : null)
    if (g) {
      return [...g.shooters.values()]
        .sort((a, b) => a.team - b.team || b.score - a.score)
        .map(s => ({ id: s.id, name: `${teamName(s.team)}·${nameOf(s.id)}`, score: s.score, rank: g.outcome(s.id) >= 0 ? 1 : 2, me: s.id === ME }))
    }
    return room.seats().map((s, i) => ({ id: s.id, name: `${teamName((i % 2) as 0 | 1)}·${nameOf(s.id)}`, score: null, rank: null, me: s.id === ME }))
  }

  const statusOf = (): string => {
    const ph = room.phase
    if (ph === 'open') return room.seat(ME)?.ready ? `开局 ${Math.ceil(room.remaining())} 秒` : `等人 ${Math.ceil(room.remaining())} 秒`
    const g = game ?? shown
    if (ph === 'playing' && g) {
      const [a, b] = g.teamScores()
      return `蓝 ${a} : ${b} 粉 · ${Math.ceil(g.timeLeft())} 秒${seated() ? '' : ' · 观战'}`
    }
    if (ph === 'result') {
      const [a, b] = shown ? shown.teamScores() : [0, 0]
      const head = `蓝 ${a} : ${b} 粉`
      return result ? `${head} · 奖券 +${result.tickets}` : head
    }
    return ''
  }

  const nearGate = () => Math.hypot(pl.x - gateW[0], pl.z - gateW[1]) <= JOIN_R
  const canMountNow = () => {
    const s = me()
    if (!game || !s || room.phase !== 'playing') return false
    const [u, v] = toLocal(S, pl.x, pl.z)
    return game.canMount(ME, u, v)
  }

  const inst: ModInstance = {
    group,
    busy: () => seated(),
    hud(): ModHud | null {
      if (ctx.blocked()) return null
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing') {
          if (mounted()) return { prompt: '喷水', act: '喷水' }
          if (canMountNow()) return { prompt: '上炮台', act: '上炮台' }
          return null
        }
        if (ph === 'open' && !room.seat(ME)?.ready) return { prompt: `准备 · ${WG_NAME}`, act: '准备' }
        if (ph === 'open' || ph === 'countdown') return { prompt: `离队 · ${WG_NAME}`, act: '离队' }
        return null
      }
      if ((ph === 'open' || ph === 'countdown') && nearGate()) return { prompt: `一起打水仗 · ${WG_NAME}`, act: '入队' }
      return null
    },
    keys: () => (!ctx.blocked() && room.phase === 'playing' && mounted() ? TURRET_KEYS : null),
    interact() {
      if (ctx.blocked()) return false
      audio.wake()
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing' && game) {
          if (mounted()) return game.burst(ME)
          if (canMountNow() && game.mount(ME)) {
            route = []
            settle = true
            settleT = 0
            return true
          }
          return false
        }
        if (ph === 'open' && !room.seat(ME)?.ready) return room.setReady(ME, true)
        if (ph === 'open' || ph === 'countdown') {
          leave()
          return true
        }
        return false
      }
      if ((ph === 'open' || ph === 'countdown') && nearGate()) return room.join(ME, 'local', ME_NAME) === 'ok'
      return false
    },
    step(dtIn) {
      const dt = paused ? 0 : dtIn
      refresh()
      const blocked = ctx.blocked()
      const dC = center()
      if (seated()) {
        const ph = room.phase
        const far =
          ph === 'playing' ? dC > LEAVE_M : (ph === 'open' || ph === 'countdown') && Math.hypot(pl.x - gateW[0], pl.z - gateW[1]) > LOBBY_LEAVE_M
        if (blocked || far) leave()
      }
      onRoom(room.step(dt))
      const sitting = seated()
      const live = room.phase === 'playing' || room.phase === 'result'
      const near = sitting || dC <= WATCH_M

      // 本机瞄准 / 喷水
      const s = me()
      const armed = !!game && !!s && s.mounted && !blocked && room.phase === 'playing'
      input.arm(armed && !probeAim)
      if (armed && game && s) {
        const p = probeAim ?? aimLocal(input.aim().x, input.aim().y)
        game.aim(ME, p[0], p[1])
        const held = input.held()
        if (held && !heldWas) holdN++
        heldWas = held
        game.hold(ME, probeAim ? probeHold : held)
        const on = game.spraying(ME)
        input.setState(on, s.stun > 0)
        if (on && !paused) audio.spray(dt)
      }
      stepCamera(dtIn)
      if (input.armed) input.setTurn(turn.yaw / LOOK.yaw, turn.pitch / LOOK.pitch)

      if (game && room.phase === 'playing') {
        let rows = null
        for (const e of game.step(dt)) {
          if (e.type === 'fx') {
            onFx(e.fx, near)
            const by = 'by' in e.fx ? e.fx.by : null
            if (freezeOn && freezeOn.kind === e.fx.kind && (!freezeOn.mine || by === ME) && freezeIn < 0) freezeIn = freezeOn.after
          } else rows = e.rows
        }
        if (rows) room.finish(rows)
      }

      stepMe(blocked, dt)
      stepNpcs()
      borrower.step(dt)

      const show = !forceHide && (sitting || dC <= WG_SHOW_M[ctx.tier])
      group.visible = show
      if (show) view.step(dt, game ?? (room.phase === 'result' ? shown : null))
      if (room.phase === 'open' && !game && shown) {
        shown = null
        view.clear()
      }

      if (live && !sitting && dC <= WATCH_M) room.watch(ME)
      else room.unwatch(ME)
      const onGate = !sitting && (room.phase === 'open' || room.phase === 'countdown') && nearGate() && room.seats().length > 0
      panel.set(
        blocked || (!sitting && !(live && near) && !onGate)
          ? null
          : {
              key: KEY,
              seal: '水',
              title: WG_NAME,
              status: statusOf(),
              count: room.phase === 'countdown' ? Math.max(1, Math.ceil(room.remaining())) : null,
              rows: rowsOf(),
              meter: null,
            },
      )
      if (freezeIn >= 0) {
        freezeIn -= dtIn
        if (freezeIn < 0) {
          paused = true
          freezeOn = null
        }
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      borrower.release(room.abort())
      borrower.releaseAll()
      game = null
      shown = null
      result = null
      route = []
      exits.clear()
      view.clear()
      input.arm(false)
      if (walking) pl.stopWalk()
      walking = false
      settle = false
      settleT = 0
      toasts.length = 0
      panel.set(null)
      if (fp.on) {
        cam.fov = fp.fov
        cam.updateProjectionMatrix()
      }
      fp.k = 0
      fp.on = false
      fp.post = -1
      fp.active = false
      turn.yaw = 0
      turn.pitch = 0
      paused = false
      freezeIn = -1
      freezeOn = null
      probeAim = null
    },
    dispose() {
      inst.reset?.()
      for (const ob of obstacles) {
        const i = ctx.extra.indexOf(ob)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      panel.dispose()
      input.dispose()
      audio.dispose()
      view.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldWater
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    const look = (x: number, z: number, tx: number, tz: number) => [x, z, Math.atan2(x - tx, z - tz)]
    ;(globalThis as Record<string, unknown>).__mldWater = {
      state: () => {
        const g = game ?? shown
        const s = g?.shooters.get(ME)
        return {
          phase: room.phase,
          seated: seated(),
          seats: room.seats().map(x => `${x.id}:${x.name}`),
          post: s?.post ?? null,
          mounted: !!s?.mounted,
          spraying: game ? game.spraying(ME) : false,
          /** 本机输入此刻按着喷（不看硬直 / 水量）。 */
          held: input.held(),
          /** 本机按下喷水累计次数。 */
          holds: holdN,
          route: route.length,
          cam: +fp.k.toFixed(2),
          /** 炮台转头（度，镜头阻尼后）：[偏航, 俯仰]。 */
          look: [+((turn.yaw * 180) / Math.PI).toFixed(1), +((turn.pitch * 180) / Math.PI).toFixed(1)],
          standOff: STAND_OFF,
          visible: group.visible,
          meshes: group.children.filter(c => c.visible).length,
          tri: view.triangles,
          tickets: link.balance(),
          timeLeft: g ? +g.timeLeft().toFixed(1) : null,
          teams: g?.teamScores() ?? null,
          scores: g ? [...g.shooters.values()].map(x => `${x.id}:${x.team}:${x.score}:${x.mounted ? 'M' : '-'}`) : null,
          boards: g?.boards.map(b => (b.pop >= 0 ? 'x' : b.hp)) ?? null,
          duck: g ? { u: +g.duck.u.toFixed(2), v: +g.duck.v.toFixed(2), dive: +g.duck.dive.toFixed(1), squirt: !!g.duck.squirt } : null,
          bots: game ? [...game.bots.values()].map(b => `${b.mode}@${b.u.toFixed(1)},${b.v.toFixed(1)}`) : null,
        }
      },
      /** 从场心 d 米、方位角 ang（弧度，0 = 世界 +z）看场子：teleportInPark 参数。 */
      ext(d = 16, ang = 1.2) {
        const x = S.at[0] + Math.sin(ang) * d
        const z = S.at[1] + Math.cos(ang) * d
        return look(x, z, S.at[0], S.at[1])
      },
      /** 进口门外 d 米，面朝门。 */
      gate(d = 2.2) {
        const [x, z] = W([IN_OUT[0], IN_OUT[1] - 1.6 + d])
        const [tx, tz] = W([IN_OUT[0], 0])
        return look(x, z, tx, tz)
      },
      /** 出口门外 d 米，面朝场子。 */
      exit(d = 4) {
        const [x, z] = W([OUT_OUT[0], OUT_OUT[1] + d])
        return look(x, z, S.at[0], S.at[1])
      },
      play() {
        const r = room.join(ME, 'local', ME_NAME)
        room.setReady(ME, true)
        return r
      },
      /** 本机站岗位（跳过走路，截图用）：teleportInPark 参数。 */
      stand() {
        const s = me()
        if (!s) return null
        const [x, z] = W(standLocal(s.post))
        const [fx, fz] = dirWorld(S, -sideOf(s.team), 0)
        route = []
        return [x, z, Math.atan2(-fx, -fz)]
      },
      mount() {
        if (!game) return false
        route = []
        settle = true
        settleT = 0
        return game.mount(ME)
      },
      /** 落点对准：board n（对面第 n 块活着的靶）/ duck / man（对面第 n 个在炮台上的人）；hold = 按住喷。 */
      aimAt(kind: 'board' | 'duck' | 'man' | null = 'board', n = 0, hold = true) {
        const s = me()
        if (!game || !s || !kind) {
          probeAim = null
          probeHold = false
          return null
        }
        if (kind === 'duck') probeAim = [game.duck.u, game.duck.v]
        else if (kind === 'board') probeAim = game.boards.filter(b => b.team !== s.team && b.pop < 0)[n]?.at ?? null
        else {
          const t = [...game.shooters.values()].filter(x => x.team !== s.team && x.mounted)[n]
          probeAim = t ? standLocal(t.post) : null
        }
        probeHold = hold && !!probeAim
        return probeAim
      },
      /** 跟着鸭子瞄（每次调用刷新一次落点）。 */
      trackDuck() {
        if (game) probeAim = [game.duck.u, game.duck.v]
        probeHold = !!probeAim
        return probeAim
      },
      /** 某种效果（pop / soak / duck …）出现 after 秒后暂停（截瞬间）；mine = 只认本机打出的。 */
      freezeAt(kind: WgFx['kind'], after = 0.08, mine = false) {
        freezeOn = { kind, after, mine }
        freezeIn = -1
      },
      /** 对面第 n 块活着的靶在页面上的像素位置（给真鼠标瞄准用）。 */
      boardPx(n = 0) {
        const s = me()
        const b = game && s ? game.boards.filter(x => x.team !== s.team && x.pop < 0)[n] : null
        const l = document.querySelector('.mld-ui .mld-park .mld-park__layer')
        if (!b || !l) return null
        const r = l.getBoundingClientRect()
        const p = ndcOf(b.at[0], b.at[1], BUBBLE_Y)
        return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height]
      },
      /** 照拖拽同一条路转头（像素增量，同 ui 的 look）。 */
      turn(dx: number, dy = 0) {
        pl.look(dx, dy, false)
        return [pl.yaw, pl.pitch]
      },
      /** 本机离站岗位多远（m）。 */
      off() {
        const s = me()
        if (!s) return null
        const [x, z] = W(standLocal(s.post))
        return +Math.hypot(pl.x - x, pl.z - z).toFixed(2)
      },
      pause(v = true) {
        paused = v
        freezeIn = -1
      },
      finish() {
        game?.skipTo(WG.durationS)
      },
      hide(v = true) {
        forceHide = v
        // 量 DC 差值：整组连 far-keep 远看代理一起不画
        group.userData.mldHideAll = v
      },
      /** 运行时碰撞表里压进围栏内（含 0.2 m）/ 两道门外通道的别家障碍。 */
      clash() {
        const mine = new Set<MldObstacle>(obstacles)
        const bad: string[] = []
        const pts: [number, number][] = []
        for (let u = -S.L - 0.2; u <= S.L + 0.2; u += 0.25) for (let v = -S.H - 0.2; v <= S.H + 0.2; v += 0.25) pts.push(toWorld(S, u, v))
        for (const g of [IN_OUT, OUT_OUT]) for (let du = -1.2; du <= 1.2; du += 0.3) for (let dv = -0.6; dv <= 1.2; dv += 0.3) pts.push(toWorld(S, g[0] + du, g[1] + dv))
        for (const o of ctx.extra) {
          if (mine.has(o)) continue
          for (const [x, z] of pts) {
            let hit: boolean
            if (o.kind === 'circle') hit = Math.hypot(x - o.x, z - o.z) < o.r
            else {
              const dx = x - o.x
              const dz = z - o.z
              const a = dx * Math.cos(o.rot) - dz * Math.sin(o.rot)
              const b = dx * Math.sin(o.rot) + dz * Math.cos(o.rot)
              hit = Math.abs(a) < o.hw && Math.abs(b) < o.hd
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

const watergun: ParkMod = { id: WG_ID, mount }
export default watergun
