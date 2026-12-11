/**
 * IDOK-644 V1 额外项目「抓娃娃机」extra.claw（L2）：欢乐中国城雅趣精舍门前一排 4 台，1–4 人各占一台。
 *
 * - 站到机前按 F 投币（每次入园首抓免费，之后 2 券；余额不足给提示）；镜头平滑移到机前俯视，结束平滑回位。
 * - WASD / 方向键 / 触屏摇杆移爪，空格 / F / 触屏「下爪」下爪；20 秒超时自动下爪。
 * - 爪下落、合拢、上提（可能滑落）、回出口、松手全程动画；抓中娃娃从出奖口掉出，发成就 + 奖券回馈。
 * - 空机位借附近游客当 NPC 来玩（borrow.ts），一台一人。
 * - 彩蛋：补货 1/40（夜场 ×2）出隐藏款「金满地」；抓中整排灯箱金闪 + 胜利小曲。连续 8 次不中，下一爪满力（保夹）。
 * - 只新建 park/extras/claw/ 下文件；共享框架只读（mods/host.ts 自动收集）。
 */
import * as THREE from 'three'
import type { ModCtx, ModHud, ModInstance, ModToast, ParkMod } from '../../mods/host.ts'
import type { ParkPlayer } from '../../player.ts'
import { npcName } from '../../play/minigame.ts'
import { MLD_TICKET_STORAGE_KEY, createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { createBorrower } from '../../play/games/borrow.ts'
import { createGamePanel, type PanelRow } from '../../play/games/panel.ts'
import { CLAW, CLAW_SPENT_KEY, DOLL_NAME, botTarget, createClaw, createCoinSlot, rng, type ClawEvent, type ClawGame, type DollKind } from './rules.ts'
import { CLAW_SHOW_M, CLAW_SITE, MACHINE_X, machineYaw, standSpot, toWorld } from './site.ts'
import { createClawView } from './view.ts'
import { parkSfxOut } from '../../audio/park-out.ts'

const KEY = 'claw'
const ME = 'me'
const BORROW_M = 40
const IN_S = 0.8
/** 机位视角竖直视场（度）：框住一台机器。 */
const EYE_FOV = 46
const OUT_S = 0.7
/** 离站位这么远（被传送走）= 离开。 */
const LEAVE_M = 3
const TOAST_M = 10

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (k: number) => k * k * (3 - 2 * k)

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

/** 小音效：投币叮、下爪嗡、胜利小曲（首个手势后才建 AudioContext）。 */
function createAudio() {
  let ac: AudioContext | null = null
  const wake = () => {
    if (ac || typeof window === 'undefined') return
    try {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      ac = C ? new C() : null
    } catch {
      ac = null
    }
  }
  const tone = (f: number, at: number, dur: number, type: OscillatorType = 'triangle', vol = 0.06) => {
    if (!ac) return
    const t = ac.currentTime + at
    const o = ac.createOscillator()
    const g = ac.createGain()
    o.type = type
    o.frequency.setValueAtTime(f, t)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(vol, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur)
    o.connect(g).connect(parkSfxOut(ac))
    o.start(t)
    o.stop(t + dur + 0.02)
  }
  return {
    wake,
    coin: () => [1318, 1760].forEach((f, i) => tone(f, i * 0.07, 0.18, 'square', 0.03)),
    drop: () => tone(196, 0, 0.5, 'sawtooth', 0.02),
    win: (big: boolean) => {
      // 宫商角徵羽小曲
      const notes = big ? [523, 587, 659, 784, 880, 784, 880, 1046] : [659, 784, 880, 1046]
      notes.forEach((f, i) => tone(f, i * 0.13, 0.22, 'triangle', 0.05))
    },
    miss: () => [392, 330].forEach((f, i) => tone(f, i * 0.16, 0.2, 'triangle', 0.035)),
    dispose() {
      void ac?.close()
      ac = null
    },
  }
}

interface Npc {
  id: string
  name: string
  i: number
  t: number
  target: [number, number] | null
  wait: number
}

function mount(ctx: ModCtx): ModInstance {
  const S = CLAW_SITE
  const pl = ctx.player as unknown as ParkPlayer
  const cam = pl.camera
  const mobile = ctx.tier === 'mobile'
  const per = mobile ? 3 : 6
  const games: ClawGame[] = MACHINE_X.map((_, i) => createClaw({ seed: 0x6c61 + i * 977 + Math.floor(Math.random() * 1e6), dolls: per })) // rng:module
  const view = createClawView(ctx.toon, ctx.tier, games)
  // 12-09 主体不消失：建好就摆一帧（动态批次 flush），从没走近过也有完整机身给 core/far-keep 烘远景代理
  view.step(0, games, [])
  const group = view.group
  const obstacles = [...view.obstacles]
  ctx.extra.push(...obstacles)

  // V1 自建已花账并进共用钱包（只并一次；存储写不进时只在本实例内存扣）；之后扣券、读余额都走 link，全园同一个净余额。
  const link = createLocalLink(browserStampStorage(), MLD_TICKET_STORAGE_KEY, [CLAW_SPENT_KEY])
  const slot = createCoinSlot(link)
  const borrower = createBorrower(ctx.agents, ctx.paths)
  const panel = createGamePanel()
  const audio = createAudio()
  const r = rng(Math.floor(Math.random() * 1e9)) // rng:module
  const front = toWorld(S, 0, S.standZ + 1.5)

  const owners: (string | null)[] = MACHINE_X.map(() => null)
  const npcs: Npc[] = []
  const flash = MACHINE_X.map(() => 0)
  const prizes = new Map<string, number>()
  const toasts: ModToast[] = []
  let mine = -1
  let doneT = 0
  let lastWon: DollKind | null = null
  let npcIn = 4
  let walking = false
  let night = 0
  /** 探针：暂停 / 强制隐藏 / 自动瞄准目标 / 进某阶段后几秒暂停。 */
  let paused = false
  let forceHide = false
  let autoTo: [number, number] | null = null
  let freeze: { phase: string; after: number } | null = null

  const nameOf = (id: string) => (id === ME ? '我' : (npcs.find(n => n.id === id)?.name ?? '游客'))
  const near = (i: number) => {
    const p = standSpot(S, i)
    return Math.hypot(pl.x - p.x, pl.z - p.z)
  }

  /** 投币范围里最近的空机器；没有返回 −1。 */
  const nearFree = (): number => {
    let best = -1
    let bd = S.joinR + 0.4
    for (let i = 0; i < MACHINE_X.length; i++) {
      if (owners[i] !== null) continue
      const d = near(i)
      if (d <= bd) {
        bd = d
        best = i
      }
    }
    return best
  }

  const start = (i: number): boolean => {
    const paid = slot.pay()
    if (!paid) {
      toasts.push(`奖券不足 · 一局 ${CLAW.cost} 券，余 ${link.balance()}`)
      return true
    }
    audio.coin()
    owners[i] = ME
    mine = i
    doneT = 0
    lastWon = null
    games[i]!.start()
    if (paid === 'free') toasts.push(`${S.name} · 首抓免费`)
    return true
  }

  const leave = () => {
    if (mine < 0) return
    owners[mine] = null
    mine = -1
    autoTo = null
  }

  const onEvents = (i: number, owner: string | null, evs: readonly (ClawEvent | { readonly type: 'prize'; readonly kind: DollKind })[], anyDist = false) => {
    for (const e of evs) {
      if (e.type === 'prize') {
        flash[i] = e.kind === 'gold' ? 4 : 1.6
        prizes.set(owner ?? '', (prizes.get(owner ?? '') ?? 0) + 1)
        if (owner === ME) {
          lastWon = e.kind
          const gold = e.kind === 'gold'
          if (gold) for (let k = 0; k < flash.length; k++) flash[k] = 4
          const n = gold ? 10 : 1
          link.grantTickets(n, `merryland:${KEY}`)
          const first = link.achievement(`merryland.${KEY}.${e.kind}`)
          toasts.push(gold ? `隐藏款 金满地 · 奖券 +${n}` : `抓到${DOLL_NAME[e.kind]} · 奖券 +${n}${first ? ' · 新收藏' : ''}`)
          audio.win(gold)
        } else if (owner && (anyDist || near(i) <= TOAST_M)) {
          toasts.push({ text: `${nameOf(owner)} 抓到${DOLL_NAME[e.kind]}`, prio: 'npc' })
          if (e.kind === 'gold') audio.win(true)
        }
      } else if (e.type === 'done' && owner === ME && !e.won) audio.miss()
    }
  }

  // ── NPC：空机位借游客来玩 ──
  const stepNpcs = (dt: number) => {
    npcIn -= dt
    const free = MACHINE_X.map((_, i) => i).filter(i => owners[i] === null)
    // 玩家没在玩时至少留一台空机给玩家
    if (npcIn <= 0 && free.length > (mine >= 0 ? 0 : 1) && npcs.length < MACHINE_X.length - 1 && Math.hypot(pl.x - front[0], pl.z - front[1]) < CLAW_SHOW_M[ctx.tier]) {
      npcIn = 6 + r() * 8
      const taken = new Set(npcs.map(n => n.id))
      const got = borrower.take(1, front, BORROW_M, taken)[0]
      if (got) {
        const i = free[Math.floor(r() * free.length)]!
        owners[i] = got.id
        npcs.push({ id: got.id, name: npcName(got.agent.id, new Set(npcs.map(n => n.name))), i, t: 0, target: null, wait: 0 })
      }
    }
    for (let k = npcs.length - 1; k >= 0; k--) {
      const n = npcs[k]!
      const g = games[n.i]!
      const p = standSpot(S, n.i)
      borrower.steer(n.id, p.x, p.z, -S.n[0], -S.n[1])
      n.t += dt
      const b = borrower.get(n.id)
      const there = b ? Math.hypot(b.vis.x - p.x, b.vis.z - p.z) < 0.5 : false
      if (!n.target) {
        if (there || n.t > 25) {
          if (!there) {
            owners[n.i] = null
            borrower.release([n.id])
            npcs.splice(k, 1)
            continue
          }
          g.start()
          n.target = botTarget(g, r)
          n.wait = 0.6 + r() * 1.4
        }
        continue
      }
      if (g.phase === 'aim') {
        const dx = n.target[0] - g.x
        const dz = n.target[1] - g.z
        const d = Math.hypot(dx, dz)
        if (d > 0.01) g.move(clamp(dx * 12, -1, 1), clamp(dz * 12, -1, 1))
        else {
          g.move(0, 0)
          n.wait -= dt
          if (n.wait <= 0) g.release()
        }
      } else if (g.phase === 'done') {
        n.wait -= dt
        if (n.wait < -2.5) {
          owners[n.i] = null
          borrower.release([n.id])
          npcs.splice(k, 1)
        }
      }
    }
  }

  // ── 机位视角 ──
  const cv = { k: 0, on: false, i: 0, fov: 60 }
  const eyeQ = new THREE.Quaternion()
  const look = new THREE.Matrix4()
  const up = new THREE.Vector3(0, 1, 0)
  const ve = new THREE.Vector3()
  const vl = new THREE.Vector3()
  const stepCamera = (dt: number) => {
    const want = mine >= 0 && !ctx.blocked()
    if (want) cv.i = mine
    if (want && cv.k === 0) cv.fov = cam.fov
    cv.k = clamp(cv.k + (want ? dt / IN_S : -dt / OUT_S), 0, 1)
    if (cv.k <= 0) {
      if (cv.on) {
        cam.fov = cv.fov
        cam.updateProjectionMatrix()
      }
      cv.on = false
      return
    }
    cv.on = true
    group.updateWorldMatrix(true, false)
    const e = view.eye(cv.i)
    ve.copy(e.eye).applyMatrix4(group.matrixWorld)
    vl.copy(e.look).applyMatrix4(group.matrixWorld)
    if (cam.parent) {
      cam.parent.worldToLocal(ve)
      cam.parent.worldToLocal(vl)
    }
    look.lookAt(ve, vl, up)
    eyeQ.setFromRotationMatrix(look)
    const s = smooth(cv.k)
    cam.position.lerp(ve, s)
    cam.quaternion.slerp(eyeQ, s)
    cam.fov = cv.fov + (EYE_FOV - cv.fov) * s
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    if (s > 0.35) pl.avatar.visible = false
  }

  /** 本机移爪输入：玩家方向键（walkTo 期间角色不走）+ 触屏摇杆。 */
  const readMove = (): [number, number] => {
    const p = pl as unknown as { keys?: Set<string>; stickX?: number; stickY?: number }
    const k = p.keys
    let ix = (k?.has('r') ? 1 : 0) - (k?.has('l') ? 1 : 0) + (p.stickX ?? 0)
    let iz = (k?.has('b') ? 1 : 0) - (k?.has('f') ? 1 : 0) - (p.stickY ?? 0)
    ix = clamp(ix, -1, 1)
    iz = clamp(iz, -1, 1)
    return [ix, iz]
  }

  const onKey = (ev: KeyboardEvent) => {
    if (ev.code !== 'Space' || mine < 0 || ctx.blocked()) return
    if (games[mine]!.release()) audio.drop()
    ev.preventDefault()
    ev.stopPropagation()
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey, true)

  const statusOf = (): string => {
    const g = games[mine]
    if (!g) return ''
    if (g.phase === 'aim') return `${Math.ceil(g.timeLeft())} 秒`
    if (g.phase !== 'done') return '下爪'
    if (lastWon) return lastWon === 'gold' ? '隐藏款 金满地' : `抓到${DOLL_NAME[lastWon]}`
    return `没抓住 · 余券 ${link.balance()}`
  }

  const rowsOf = (): PanelRow[] =>
    owners
      .map((id, i) => ({ id, i }))
      .filter((o): o is { id: string; i: number } => o.id !== null)
      .sort((a, b) => MACHINE_X[a.i]! - MACHINE_X[b.i]!)
      .map(o => ({ id: o.id, name: nameOf(o.id), score: prizes.get(o.id) ?? 0, rank: null, me: o.id === ME }))

  const inst: ModInstance = {
    group,
    busy: () => mine >= 0,
    hud(): ModHud | null {
      if (ctx.blocked()) return null
      if (mine >= 0) {
        const g = games[mine]!
        if (g.phase === 'aim') return { prompt: '下爪', act: '下爪' }
        if (g.phase === 'done' && doneT > CLAW.doneS) return { prompt: `再来一局 · ${CLAW.cost} 券`, act: '再来' }
        return null
      }
      const i = nearFree()
      if (i < 0) return null
      return { prompt: `抓娃娃 · ${CLAW.cost} 券`, act: '投币' }
    },
    interact() {
      if (ctx.blocked()) return false
      audio.wake()
      if (mine >= 0) {
        const g = games[mine]!
        if (g.phase === 'aim') {
          if (g.release()) audio.drop()
          return true
        }
        if (g.phase === 'done' && doneT > CLAW.doneS) return start(mine)
        return true
      }
      const i = nearFree()
      if (i < 0) return false
      return start(i)
    },
    step(dtIn, _t, nightIn) {
      night = nightIn
      const dt = paused ? 0 : dtIn
      const blocked = ctx.blocked()
      if (mine >= 0) {
        const p = standSpot(S, mine)
        if (blocked || Math.hypot(pl.x - p.x, pl.z - p.z) > LEAVE_M) leave()
      }
      // 本机输入
      if (mine >= 0) {
        const g = games[mine]!
        const [ix, iz] = readMove()
        if (g.phase === 'aim') {
          if (autoTo) {
            const dx = autoTo[0] - g.x
            const dz = autoTo[1] - g.z
            g.move(clamp(dx * 14, -1, 1), clamp(dz * 14, -1, 1))
          } else g.move(ix, iz)
        } else if (g.phase === 'done') {
          doneT += dt
          if (doneT > CLAW.doneS && Math.hypot(ix, iz) > 0.3) leave()
        }
      }
      for (let i = 0; i < games.length; i++) {
        const g = games[i]!
        const owner = owners[i]
        const evs = g.step(dt)
        if (evs.length) onEvents(i, owner, evs)
        if (g.phase === 'done') g.restock(per, night > 0.5 ? 2 : 1)
        flash[i] = Math.max(0, flash[i]! - dt)
      }
      if (freeze && mine >= 0 && games[mine]!.phase === freeze.phase) {
        freeze.after -= dtIn
        if (freeze.after <= 0) {
          paused = true
          freeze = null
        }
      }
      if (!paused) stepNpcs(dt)
      borrower.step(dt)

      const hold = mine >= 0 && !blocked
      if (hold) {
        const p = standSpot(S, mine)
        pl.walkTo(p.x, p.z, p.face)
      } else if (walking) pl.stopWalk()
      walking = hold
      stepCamera(dtIn)

      const d = Math.hypot(pl.x - front[0], pl.z - front[1])
      const show = !forceHide && (mine >= 0 || d <= CLAW_SHOW_M[ctx.tier])
      group.visible = show
      if (show) view.step(dt, games, flash)

      panel.set(
        blocked || mine < 0
          ? null
          : { key: KEY, seal: '抓', title: S.name, status: statusOf(), count: null, rows: rowsOf(), meter: null },
      )
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      leave()
      borrower.releaseAll()
      npcs.length = 0
      for (let i = 0; i < owners.length; i++) owners[i] = null
      if (walking) pl.stopWalk()
      walking = false
      toasts.length = 0
      panel.set(null)
      if (cv.on) {
        cam.fov = cv.fov
        cam.updateProjectionMatrix()
      }
      cv.k = 0
      cv.on = false
      paused = false
      freeze = null
      slot.reset()
    },
    dispose() {
      inst.reset?.()
      for (const ob of obstacles) {
        const i = ctx.extra.indexOf(ob)
        if (i >= 0) ctx.extra.splice(i, 1)
      }
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey, true)
      panel.dispose()
      audio.dispose()
      view.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldClaw
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    ;(globalThis as Record<string, unknown>).__mldClaw = {
      state: () => ({
        mine,
        phase: mine >= 0 ? games[mine]!.phase : null,
        owners: [...owners],
        cam: cv.k,
        visible: group.visible,
        tri: view.triangles,
        dc: view.drawCalls,
        tickets: link.balance(),
        dolls: games.map(g => g.dolls.map(d => `${d.kind}:${d.state}`)),
      }),
      /** 机器排正前方 dist 米、沿排偏 side 米处，面朝机器：teleportInPark 参数。 */
      ext(dist = 7, side = 0) {
        const [x, z] = toWorld(S, side, S.standZ + dist)
        const [cx, cz] = toWorld(S, 0, S.machineZ)
        return [x, z, Math.atan2(x - cx, z - cz)]
      },
      /** 第 i 台站位：teleportInPark 参数。 */
      spot(i = 0) {
        const p = standSpot(S, i)
        return [p.x, p.z, machineYaw(S)]
      },
      /** 把共用钱包净余额调到 n（差额走 grantTickets / spendTickets，不直接写存储）：截余额足 / 不足。 */
      fund(n: number) {
        const target = Number.isFinite(n) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(n))) : link.balance()
        const d = target - link.balance()
        if (d > 0) link.grantTickets(d, 'merryland:verify')
        else if (d < 0) link.spendTickets(-d, 'merryland:verify')
        return link.balance()
      },
      /** 在第 i 台投币开局（不看距离）。 */
      play(i = 0) {
        audio.wake()
        return start(i)
      },
      /** 爪自动移向第 k 只娃娃（'gold' = 金娃娃）；rig = 下一爪必中。 */
      aim(k: number | 'gold' = 0, rig = true) {
        if (mine < 0) return false
        const g = games[mine]!
        if (k === 'gold') g.forceGold()
        const pile = g.dolls.filter(d => d.state === 'pile')
        const d = k === 'gold' ? pile.find(o => o.kind === 'gold') : pile[k % Math.max(1, pile.length)]
        if (!d) return false
        autoTo = [d.x, d.z]
        g.rig(rig)
        return true
      },
      drop() {
        autoTo = null
        return mine >= 0 && games[mine]!.release()
      },
      /** 进入某阶段 after 秒后暂停（截抓取瞬间 / 出奖）。 */
      freezeAt(phase: string, after = 0.1) {
        freeze = { phase, after }
      },
      pause: (v = true) => {
        paused = v
      },
      leave() {
        leave()
      },
      npcNow() {
        npcIn = 0
      },
      /** 按 NPC 抓中走一遍 onEvents 的 NPC 分支（跳过距离判定）：只为截图验证玩家提示在上。 */
      npcPrize(i = 0) {
        const idx = Number.isFinite(i) ? Math.max(0, Math.min(games.length - 1, Math.floor(i))) : 0
        const g = games[idx]
        if (!g) return false
        const kind: DollKind = g.dolls.find(d => d.kind !== 'gold')?.kind ?? g.dolls[0]?.kind ?? 'gold'
        onEvents(idx, 'npc:verify', [{ type: 'prize', kind }], true)
        return true
      },
      hide(v = true) {
        forceHide = v
        // 量 DC 差值：整组连 far-keep 远看代理一起不画
        group.userData.mldHideAll = v
      },
      /** 运行时碰撞表里压到机器排 / 站人区的别家障碍。 */
      clash() {
        const own = new Set(obstacles)
        const bad: string[] = []
        for (const o of ctx.extra) {
          if (own.has(o)) continue
          let hit = false
          for (let lx = -3.2; lx <= 3.2 && !hit; lx += 0.3) {
            for (let lz = 0.3; lz <= S.standZ + 0.4 && !hit; lz += 0.3) {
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

const claw: ParkMod = { id: 'extra.claw', mount }
export default claw
