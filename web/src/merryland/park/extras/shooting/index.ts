/**
 * IDOK-644 V1 额外项目「牛仔打靶馆」extra.shooting（L2）：西部区木棚打靶馆，1–4 人同场抢靶。
 *
 * - 柜台前按 F 入座（房间 session-room，空位开局前从附近游客借 NPC 补满；没人借也能一个人打）。
 * - 入座即切第一人称：眼位退在柜台后 1.4 m，镜头锁在馆内（转头有限幅），玩家走位交给 walkTo 站在枪位上。
 * - 一局 36 秒：鼠标点画面 / 触屏轻点 / F 朝准星开枪；靶倒、木屑、弹孔、飘分、音效；NPC 按手感自己开枪。
 * - 结算按名次发奖券（与小游戏同一个钱包 / 成就键）；彩蛋：连中 5 发后墙翻下只认你的金警长星，打中 +5、敲铜铃。
 * - 只新建 park/extras/shooting/ 下文件；共享框架只读（mods/host.ts 自动收集）。
 */
import * as THREE from 'three'
import { MLD_PLAYER, type MldObstacle } from '../../../contract.ts'
import type { ModCtx, ModHud, ModInstance, ParkMod } from '../../mods/host.ts'
import type { ParkPlayer } from '../../player.ts'
import { createSessionRoom, type ResultRow, type RoomEvent } from '../../play/session-room.ts'
import { npcName, rewardFor } from '../../play/minigame.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { createBorrower } from '../../play/games/borrow.ts'
import { createGamePanel, type PanelRow } from '../../play/games/panel.ts'
import { SHOOT, SHOOT_ROOM, centerOf, createShooting, rayHit, type ShootFx, type ShootingGame, type TargetKind, type Vec3 } from './rules.ts'
import { SEAT_X, SHOOT_SHOW_M, SHOOT_SITE, nearCounter, seatSpot, toWorld } from './site.ts'
import { createShootView } from './view.ts'
import { createShootAudio } from './audio.ts'
import { createShootInput, type Ndc } from './input.ts'

const ME = 'me'
const ME_NAME = '我'
const KEY = 'shooting'
/** 借游客半径 / 观战半径（柜台前多远算在看）。 */
const BORROW_M = 45
const WATCH_M = 6
/** 第一人称：水平视角 68°、俯仰基准、转头限幅、进出过渡。 */
const FP_HFOV = (68 * Math.PI) / 180
const FP_PITCH = -0.03
const FP_YAW_MAX = 0.85
const FP_PITCH_LO = -0.4
const FP_PITCH_HI = 0.35
const FP_IN_S = 0.6
const FP_OUT_S = 0.5
/** 镜头看向馆内这一点（局部 z），外侧枪位也能把整面靶墙收进画面。 */
const LOOK_Z = 4.4
/** 离枪位这么远（被传送走）= 离座。 */
const LEAVE_M = 4

const isNpc = (id: string) => id.startsWith('npc:')
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const smooth = (k: number) => k * k * (3 - 2 * k)

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

function mount(ctx: ModCtx): ModInstance {
  const S = SHOOT_SITE
  const pl = ctx.player as unknown as ParkPlayer
  const cam = pl.camera
  const view = createShootView(ctx.toon, ctx.tier)
  // 12-09 主体不消失：建好就摆一帧（动态批次 flush），从没走近过也有完整本体给 core/far-keep 烘远景代理
  view.step(0, null)
  const group = view.group
  const obstacles: MldObstacle[] = [...view.obstacles]
  ctx.extra.push(...obstacles)

  const link = createLocalLink(browserStampStorage())
  const borrower = createBorrower(ctx.agents, ctx.paths)
  const panel = createGamePanel()
  const audio = createShootAudio()
  const input = createShootInput()
  input.onGesture = () => audio.wake()
  const front = toWorld(S, 0, -1.5)
  const room = createSessionRoom({
    rules: SHOOT_ROOM,
    fill: (n, taken) => borrower.take(n, front, BORROW_M, taken).map(b => ({ id: b.id, name: npcName(b.agent.id) })),
  })

  let game: ShootingGame | null = null
  let result: { rank: number; tickets: number } | null = null
  const toasts: string[] = []
  let walking = false
  let clock = 0
  let lastFire = -10
  /** 探针：暂停（截命中瞬间）/ 强制隐藏（量 DC）/ 待开的一枪 / 几秒后暂停 / 自动开枪。 */
  let paused = false
  let forceHide = false
  let probeShot: Ndc | null = null
  let freezeIn = -1
  let autoFire = false
  let autoSheriff = true

  // ── 坐标：馆内局部 ↔ 世界 ↔ 屏幕 ──
  const boothW = new THREE.Matrix4()
  const toBooth = new THREE.Matrix4()
  const refresh = () => {
    group.updateWorldMatrix(true, false)
    boothW.multiplyMatrices(group.matrixWorld, view.local)
    toBooth.copy(boothW).invert()
  }
  const v3 = new THREE.Vector3()
  const ndc2 = new THREE.Vector2()
  const ray = new THREE.Raycaster()
  const ndcOf = (p: Vec3): Ndc => {
    v3.set(p[0], p[1], p[2]).applyMatrix4(boothW).project(cam)
    return { x: v3.x, y: v3.y }
  }
  const aimOf = (ndc: Ndc): { from: Vec3; dir: Vec3 } => {
    ray.setFromCamera(ndc2.set(ndc.x, ndc.y), cam)
    const o = ray.ray.origin.clone().applyMatrix4(toBooth)
    const d = ray.ray.direction.clone().transformDirection(toBooth)
    return { from: [o.x, o.y, o.z], dir: [d.x, d.y, d.z] }
  }

  // ── 座位 ──
  const seatOf = (id: string) => (game ? game.seatOf(id) : room.seats().findIndex(s => s.id === id))
  const seated = () => room.seat(ME) !== null
  /** 枪位 i 的镜头基准 yaw（ParkPlayer 约定：看向 (−sin, −cos)）：从眼位看向馆中。 */
  const baseYaw = (i: number) => {
    const lx = -SEAT_X[i]!
    const lz = LOOK_Z - S.eyeZ
    const [nx, nz] = S.n
    return Math.atan2(-(lx * nz + lz * nx), -(-lx * nx + lz * nz))
  }

  const leave = () => {
    game?.drop(ME)
    room.leave(ME)
  }

  const reward = (rows: readonly ResultRow[]) => {
    const mine = rows.find(r => r.id === ME)
    if (!mine || !seated()) return
    const n = rewardFor(mine.rank, rows.length)
    link.grantTickets(n, `merryland:${KEY}`)
    const first = mine.rank === 1 && rows.length > 1 && link.achievement(`merryland.${KEY}.win`)
    result = { rank: mine.rank, tickets: n }
    toasts.push(`${S.name} · 第 ${mine.rank} 名 · 奖券 +${n}${first ? ' · 首胜' : ''}`)
  }

  const end = () => {
    game = null
    input.arm(false)
  }

  const onRoom = (evs: readonly RoomEvent[]) => {
    for (const e of evs) {
      if (e.type === 'released') borrower.release(e.ids)
      else if (e.type === 'start') {
        result = null
        view.clear()
        game = createShooting({ seed: e.seed, ids: e.ids, bots: new Set(e.ids.filter(isNpc)) })
        audio.bell()
      } else if (e.type === 'end') {
        reward(e.rows)
        input.arm(false)
      } else if (e.type === 'abort') end()
      else if (e.type === 'phase' && e.phase === 'open') {
        // 结算 / 中止回 open 时座位已清；本机还在座 = 倒数到点借不够游客。
        if (seated()) toasts.push(`${S.name} · 附近人少，再等等`)
        result = null
        end()
      }
    }
  }

  const onFx = (fx: ShootFx) => {
    if (fx.kind === 'sheriff') {
      if (fx.owner === ME) toasts.push('警长星现身 · 打中 +5')
      return
    }
    view.shot(fx)
    const mine = fx.id === ME
    if (!mine) audio.shot(false)
    audio.hit(fx.surface, mine)
    if (fx.tkind === 'sheriff') audio.bell()
    if (mine && fx.points > 0 && fx.at) {
      input.flashHit()
      input.pop(ndcOf(fx.at), `+${fx.points}`, fx.tkind === 'sheriff')
    }
  }

  /** 本机开一枪（准星 / 触屏点 / F）。 */
  const fire = (ndc: Ndc): boolean => {
    if (!game || game.done || room.phase !== 'playing' || !seated()) return false
    if (!game.input(ME, aimOf(ndc))) return false
    lastFire = clock
    audio.shot(true)
    return true
  }

  // ── 第一人称 ──
  const fp = { k: 0, fov: MLD_PLAYER.fovDeg as number, seat: 0, on: false }
  const eyeQ = new THREE.Quaternion()
  const eul = new THREE.Euler(0, 0, 0, 'YXZ')
  const stepCamera = (dt: number) => {
    const want = seated() && !ctx.blocked()
    if (want) {
      const i = seatOf(ME)
      if (i >= 0 && i !== fp.seat) {
        fp.seat = i
        pl.yaw = baseYaw(i)
      }
      if (fp.k === 0) {
        fp.fov = cam.fov
        pl.yaw = baseYaw(fp.seat)
        pl.pitch = MLD_PLAYER.pitchDefault
      }
    }
    fp.k = clamp(fp.k + (want ? dt / FP_IN_S : -dt / FP_OUT_S), 0, 1)
    if (fp.k <= 0) {
      if (fp.on) {
        fp.on = false
        cam.fov = fp.fov
        cam.updateProjectionMatrix()
      }
      return
    }
    fp.on = true
    const base = baseYaw(fp.seat)
    const dy = clamp(wrap(pl.yaw - base), -FP_YAW_MAX, FP_YAW_MAX)
    const dp = clamp(pl.pitch - MLD_PLAYER.pitchDefault, FP_PITCH_LO, FP_PITCH_HI)
    if (want) {
      pl.yaw = base + dy
      pl.pitch = MLD_PLAYER.pitchDefault + dp
    }
    v3.set(SEAT_X[fp.seat]!, S.eyeY, S.eyeZ).applyMatrix4(boothW)
    if (cam.parent) cam.parent.worldToLocal(v3)
    eyeQ.setFromEuler(eul.set(FP_PITCH + dp, base + dy, 0, 'YXZ'))
    const s = smooth(fp.k)
    const aspect = cam.aspect || 16 / 9
    const vfov = clamp((2 * Math.atan(Math.tan(FP_HFOV / 2) / aspect) * 180) / Math.PI, 36, 80)
    cam.position.lerp(v3, s)
    cam.quaternion.slerp(eyeQ, s)
    cam.fov = fp.fov + (vfov - fp.fov) * s
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    if (s > 0.35) pl.avatar.visible = false
  }

  /** 枪位走位（本机 walkTo）/ NPC 摆位。 */
  const stepSeats = (me: boolean) => {
    for (const s of room.seats()) {
      const i = seatOf(s.id)
      if (i < 0 || i >= SEAT_X.length) continue
      const p = seatSpot(S, i)
      if (s.kind === 'npc') borrower.steer(s.id, p.x, p.z, S.n[0], S.n[1])
      else if (s.id === ME && me) pl.walkTo(p.x, p.z, p.face)
    }
  }

  const rowsOf = (): PanelRow[] => {
    const seats = room.seats()
    const nameOf = (id: string) => (id === ME ? ME_NAME : (seats.find(s => s.id === id)?.name ?? '游客'))
    const sc = game && (room.phase === 'playing' || room.phase === 'result') ? game.scores() : null
    return sc
      ? [...sc].sort((a, b) => a.rank - b.rank).map(r => ({ id: r.id, name: nameOf(r.id), score: r.score, rank: r.rank, me: r.id === ME }))
      : seats.map(s => ({ id: s.id, name: nameOf(s.id), score: null, rank: null, me: s.id === ME }))
  }

  const statusOf = (sitting: boolean): string => {
    const ph = room.phase
    if (ph === 'open') return room.seat(ME)?.ready ? `开局 ${Math.ceil(room.remaining())} 秒` : `等人 ${Math.ceil(room.remaining())} 秒`
    if (ph === 'playing') {
      if (!sitting || !game) return '观战'
      const st = game.streakOf(ME)
      return `${Math.ceil(game.timeLeft())} 秒${st >= 2 ? ` · 连中 ${st}` : ''}`
    }
    if (ph === 'result') return result ? `第 ${result.rank} 名 · 奖券 +${result.tickets}` : '结算'
    return ''
  }

  /** 探针瞄准：自己的警长星优先，否则一个立稳的靶（滑靶要跑到中段）。 */
  const autoAim = (kind?: TargetKind, sheriff = true): Ndc | null => {
    if (!game) return null
    const t =
      game.targets.find(x => sheriff && x.kind === 'sheriff' && x.owner === ME && x.phase === 'up' && (!kind || kind === 'sheriff')) ??
      game.targets.find(x => (!kind || x.kind === kind) && x.kind !== 'sheriff' && x.phase === 'up' && (x.kind !== 'slide' || Math.abs(x.x) < 2.4))
    return t ? ndcOf(centerOf(t)) : null
  }

  const setPaused = (v: boolean) => {
    paused = v
    freezeIn = -1
    if (typeof document === 'undefined') return
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.mld-shoot-pop'))) {
      for (const a of el.getAnimations()) {
        if (v) {
          a.currentTime = 160
          a.pause()
        } else a.play()
      }
    }
  }

  const inst: ModInstance = {
    group,
    busy: () => seated(),
    hud(): ModHud | null {
      if (ctx.blocked()) return null
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing') return { prompt: '开枪', act: '开枪' }
        if (ph === 'open' && !room.seat(ME)?.ready) return { prompt: `准备 · ${S.name}`, act: '准备' }
        return { prompt: `离座 · ${S.name}`, act: '离座' }
      }
      if ((ph === 'open' || ph === 'countdown') && nearCounter(S, pl.x, pl.z)) return { prompt: `一起玩 · ${S.name}`, act: '入座' }
      return null
    },
    interact() {
      if (ctx.blocked()) return false
      audio.wake()
      const ph = room.phase
      if (seated()) {
        if (ph === 'playing') {
          fire(input.aim())
          return true
        }
        if (ph === 'open' && !room.seat(ME)?.ready) return room.setReady(ME, true)
        leave()
        return true
      }
      if ((ph === 'open' || ph === 'countdown') && nearCounter(S, pl.x, pl.z)) return room.join(ME, 'local', ME_NAME) === 'ok'
      return false
    },
    step(dtIn) {
      const dt = paused ? 0 : dtIn
      clock += dt
      refresh()
      const blocked = ctx.blocked()
      const px = pl.x
      const pz = pl.z
      if (seated()) {
        const p = seatSpot(S, Math.max(0, seatOf(ME)))
        if (blocked || Math.hypot(px - p.x, pz - p.z) > LEAVE_M) leave()
      }
      onRoom(room.step(dt))

      const sitting = seated()
      input.arm(room.phase === 'playing' && !!game && sitting && !blocked)
      stepCamera(dtIn)

      if (room.phase === 'playing' && game) {
        const shot = probeShot ?? input.take()
        probeShot = null
        if (!paused) {
          if (shot) fire(shot)
          else if (autoFire && clock - lastFire > SHOOT.cooldownS + 0.05) {
            const a = autoAim(undefined, autoSheriff)
            if (a) fire(a)
          }
        }
        let rows: readonly ResultRow[] | null = null
        for (const e of game.step(dt)) {
          if (e.type === 'fx') onFx(e.fx)
          else if (e.type === 'done') rows = e.rows
        }
        if (rows) room.finish(rows)
      }
      if (game && input.armed) {
        const aim = aimOf(input.aim())
        const hit = rayHit(game.targets, aim, ME).at
        const [ox, oy, oz] = aim.from
        const [dx, dy, dz] = aim.dir
        view.aim(seatOf(ME), hit ?? [ox + dx * 7, oy + dy * 7, oz + dz * 7], Infinity)
        input.setCool(clock - lastFire < SHOOT.cooldownS)
      } else if (sitting && room.phase !== 'result') view.aim(seatOf(ME), null)

      const hold = sitting && !blocked
      stepSeats(hold)
      if (walking && !hold) pl.stopWalk()
      walking = hold
      borrower.step(dt)

      const d = Math.hypot(px - S.counter[0], pz - S.counter[1])
      const show = !forceHide && (sitting || d <= SHOOT_SHOW_M[ctx.tier])
      group.visible = show
      if (show || game) view.step(dt, game ? game.targets : null)

      const live = room.phase === 'playing' || room.phase === 'result'
      const near = live && !sitting && d <= S.joinR + WATCH_M
      if (near) room.watch(ME)
      else room.unwatch(ME)
      panel.set(
        blocked || (!sitting && !near)
          ? null
          : {
              key: KEY,
              seal: '靶',
              title: S.name,
              status: statusOf(sitting),
              count: room.phase === 'countdown' ? Math.max(1, Math.ceil(room.remaining())) : null,
              rows: rowsOf(),
              meter: null,
            },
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
      end()
      result = null
      if (walking) pl.stopWalk()
      walking = false
      toasts.length = 0
      panel.set(null)
      if (fp.on) {
        cam.fov = fp.fov
        cam.updateProjectionMatrix()
      }
      fp.k = 0
      fp.on = false
      paused = false
      freezeIn = -1
      autoFire = false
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
      if (verify) delete (globalThis as Record<string, unknown>).__mldShoot
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    ;(globalThis as Record<string, unknown>).__mldShoot = {
      state: () => ({
        phase: room.phase,
        seated: seated(),
        seat: seatOf(ME),
        seats: room.seats().map(s => s.id),
        fp: fp.k,
        visible: group.visible,
        tri: view.triangles,
        tickets: link.balance(),
        timeLeft: game?.timeLeft() ?? null,
        streak: game?.streakOf(ME) ?? 0,
        scores: game?.scores() ?? null,
        sheriff: game?.targets.find(t => t.kind === 'sheriff')?.phase ?? null,
      }),
      /** 柜台正前方 dist 米、沿路偏 side 米处，面朝打靶馆：teleportInPark 参数。 */
      ext(dist = 11, side = 0) {
        const [x, z] = toWorld(S, side, -dist)
        const [cx, cz] = toWorld(S, 0, 2.2)
        return [x, z, Math.atan2(x - cx, z - cz)]
      },
      /** 第 i 个枪位：teleportInPark 参数。 */
      spot(i = 0) {
        const p = seatSpot(S, i)
        return [p.x, p.z, baseYaw(i)]
      },
      /** 入座 + 准备。 */
      play() {
        const r = room.join(ME, 'local', ME_NAME)
        room.setReady(ME, true)
        return r
      },
      /** 朝某类立着的靶开一枪；freeze 秒后整场暂停（截命中瞬间）。 */
      shootAt(kind?: TargetKind, freeze = 0.07) {
        const a = autoAim(kind)
        if (!a) return false
        probeShot = a
        freezeIn = freeze
        return true
      },
      /** 自动开枪；sheriff = false 时不打警长星（留给截图）。 */
      auto(on = true, sheriff = true) {
        autoFire = on
        autoSheriff = sheriff
      },
      pause: (v = true) => setPaused(v),
      finish() {
        game?.skipTo(SHOOT.durationS)
      },
      hide(v = true) {
        forceHide = v
        // 量 DC 差值：整组连 far-keep 远看代理一起不画
        group.userData.mldHideAll = v
      },
      /** 运行时碰撞表里压到馆身 / 柜台前站人区的别家障碍（路边陈设是运行时才排的）。 */
      clash() {
        const mine = new Set<MldObstacle>(obstacles)
        const bad: string[] = []
        for (const o of ctx.extra) {
          if (mine.has(o)) continue
          let hit = false
          for (let lx = -S.halfW; lx <= S.halfW + 1e-6 && !hit; lx += 0.4) {
            for (let lz = -S.joinR; lz <= S.depth + 1e-6 && !hit; lz += 0.4) {
              const [x, z] = toWorld(S, lx, lz)
              if (o.kind === 'circle') hit = Math.hypot(x - o.x, z - o.z) < o.r
              else {
                const dx = x - o.x
                const dz = z - o.z
                const a = dx * Math.cos(o.rot) - dz * Math.sin(o.rot)
                const b = dx * Math.sin(o.rot) + dz * Math.cos(o.rot)
                hit = Math.abs(a) < o.hw && Math.abs(b) < o.hd
              }
            }
          }
          if (hit) bad.push(`${o.label ?? o.kind}@${o.x.toFixed(1)},${o.z.toFixed(1)}`)
        }
        return bad
      },
    }
  }

  return inst
}

const shooting: ParkMod = { id: 'extra.shooting', mount }
export default shooting
