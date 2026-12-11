/**
 * 惊声尖叫 `dream.scream`（梦幻世界）项目插件（12-10 重做，首玩投诉清单见 PLAN.md「12-10 自查」）。
 *
 * 照真设备做：一台 24 座朝外的大摆锤（本体 body.ts，片区 lands/dream/rides.ts 只转调；时钟 timing.ts，114 s 一轮）。
 * 1. 停稳才上下：rideMovingHook 挂 timing.ts screamMoving —— 停稳 → 起摆前 9 s 上客，摆动约 78 s；车在摆时人在台上等，给倒计时。
 * 2. 骑手本人（rider.ts）：借玩家角色坐进座位随摆随转；F（触屏互动键）切「握杠 / 举手」。默认第一视角（只缩头，看得见自己的腿和压杠），
 *    C 切环绕看整台，R 回正。
 * 3. 车上抓拍：满幅顶点里挑骑手正前最平、离地最高的一个，倒数三声快门 → 横版票根 v2（只进票根册，不弹窗）。
 * 4. 落地小结一句（最高摆角 / 甩过水平几次 / 双手离把几秒）+ 2 张奖券。
 * 5. 声音（audio.ts，接 parkSfxOut）：随摆速的风啸（顶点屏息压低）、压杠落锁 / 松开气声、倒数铃、快门、入账。
 * 6. 场边：排队迷宫两侧蓝白糖果柱 + 暖白灯串（夜里亮，满足夜灯契约：桌面 1 cutout + 1 night，移动 1 网格带夜灯顶点）。
 *
 * 撤掉（12-10 投诉）：外壳 rig-mesh、粒子 fx、三档付费票、A/D 压浪、摘星、QTE、明信片 / 星轨工坊、尖叫塔助威、照相屋弹层、读数牌。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { requestTicket } from '../../../photo/ticket-api.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import type { ModCtx, ModInstance, ModToast, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { rideMovingHook } from '../../play/ride-flow.ts'
import { groundHeight } from '../../terrain.ts'
import { createScreamAudio } from './audio.ts'
import flow from './flow.ts'
import { MOD_LABEL, planScream, RIDE_ID, RIG_C, type XZ } from './layout.ts'
import {
  BELL_LEAD_S,
  createScreamTally,
  pickScreamShot,
  rideSummary,
  screamRideKeys,
  screamRidePrompt,
  SHOT_TITLE,
  shotCount,
  shotDue,
  shotLine,
  shotStamp,
} from './play.ts'
import { createScreamRider } from './rider.ts'
import { screamOrbitYaw, screamUnseatPath } from './seat.ts'
import {
  SCREAM_BOARD_CLOSE,
  SCREAM_GO,
  SCREAM_STOP,
  screamBoardWait,
  screamCycleT,
  screamGoIn,
  screamMoving,
  screamSwingAngle,
} from './timing.ts'

const HIDE_M = { desktop: 78, mobile: 44 } as const
/** 环绕臂长（m）：斜前大景框住整台 30 m 摆动面。 */
const ORBIT_M = 19.5
/** 落地多久自动松压杠起身（s）。 */
const AUTO_UNSEAT_S = 1.5
/** 快门前后强制显示角色（第一视角也拍得到自己）。 */
const SHOT_HOLD_S = 0.9
/** 闸口久等时倒计时 toast 的间隔（秒）。 */
const WAIT_TOAST_S = 12
/** 一趟发几张奖券。 */
const RIDE_TICKETS = 2
/** 满幅摆角速度峰值（rad/s，110° 摆幅、14.5 m 臂）：风声按它归一。 */
const PEAK_W = 1.35
/** 开摆铃 / 气声听得到的距离（m）。 */
const HEAR_M = 60

/** 糖果柱配色（同本体 body.ts）。 */
const BLUE = 0x1f4fb4
const WHITE = 0xf1efe8
const RED = 0xd42a2a
const WIRE = 0x2a2a30
const BULB = 0xffd88a

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

/** 糖果柱（k 原点 = 柱脚）：蓝杆 + 白 / 红箍 + 圆顶。返回挂灯点高度。 */
function drawPost(k: Kit, mobile: boolean): number {
  const H = 2.7
  k.cyl(0x8a8478, 0.2, 0.2, 0.12, 8, 0, 0, 0)
  k.cyl(BLUE, 0.07, 0.07, H, mobile ? 6 : 8, 0, 0.12, 0)
  for (let i = 0; i < (mobile ? 2 : 4); i++) {
    const y = 0.5 + i * (mobile ? 1.0 : 0.5)
    k.cyl(i % 2 ? RED : WHITE, 0.085, 0.085, 0.16, mobile ? 6 : 8, 0, y, 0)
  }
  k.ball(RED, 0.13, 0, H + 0.2, 0, mobile ? 6 : 8, mobile ? 4 : 5)
  return H
}

/** 两柱之间一段下垂灯串：wire 画在 w，灯泡画在 lit。 */
function drawString(w: Kit, lit: Kit, a: THREE.Vector3, b: THREE.Vector3, mobile: boolean): void {
  const n = Math.max(3, Math.round(a.distanceTo(b) / (mobile ? 0.9 : 0.55)))
  const sag = Math.min(0.5, a.distanceTo(b) * 0.06)
  const p0 = new THREE.Vector3()
  const p1 = new THREE.Vector3()
  const at = (u: number, out: THREE.Vector3) => out.lerpVectors(a, b, u).setY(a.y + (b.y - a.y) * u - sag * 4 * u * (1 - u))
  for (let i = 0; i < n; i++) {
    at(i / n, p0)
    at((i + 1) / n, p1)
    if (!mobile) w.beam(WIRE, p0, p1, 0.025, 0.025)
    if (i > 0) lit.ball(BULB, mobile ? 0.07 : 0.06, p0.x, p0.y - 0.06, p0.z, 6, 4)
  }
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const layout = planScream(ctx.extra, edgeDist)
  const own: MldObstacle[] = []

  // ── 场边：排队迷宫两侧糖果柱 + 灯串（同侧相邻柱之间挂一段）
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)
  const tops: (THREE.Vector3 | null)[] = []
  for (const p of layout.posts) {
    if (!p) {
      tops.push(null)
      continue
    }
    const y = groundHeight(p[0], p[1])
    const h = drawPost(k.at(p[0], y, p[1]), mobile)
    tops.push(new THREE.Vector3(p[0], y + h, p[1]))
    own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.2, label: MOD_LABEL })
  }
  // posts 顺序：s = 0 / 中 / 末 × 两侧（t = 0、t = width），同侧 = 隔一个
  for (const side of [0, 1]) {
    for (let j = 0; j < 2; j++) {
      const a = tops[j * 2 + side]
      const b = tops[(j + 1) * 2 + side]
      if (a && b) drawString(k, lit, a, b, mobile)
    }
  }
  const countTri = (bk: Bucket) => {
    let n = 0
    for (const part of bk.parts) n += part.geo.index ? part.geo.index.count : part.geo.attributes.position.count
    return Math.round(n / 3)
  }
  const tri = countTri(sb) + (mobile ? 0 : countTri(lb))

  const group = new THREE.Group()
  group.name = `${RIDE_ID}-props`
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const m = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    m.name = name
    m.matrixAutoUpdate = false
    m.castShadow = false
    group.add(m)
    meshes.push(m)
    return m
  }
  const stat = add(sb.build(), 'cutout', `${RIDE_ID}-dress`)
  if (mobile) lightLamps(ctx.toon, stat, 'cutout')
  else add(lb.build(), 'night', `${RIDE_ID}-night-lit`)

  // 根组 = 场边陈设（按距离藏）+ 骑手（独立挂，陈设藏起来时座上的人不能跟着消失）
  const riderRoot = new THREE.Group()
  riderRoot.name = `${RIDE_ID}-rider`
  const rider = createScreamRider({ ctx, group: riderRoot, mobile })
  const root = new THREE.Group()
  root.name = `mod:${RIDE_ID}`
  root.add(group, riderRoot)
  ctx.extra.push(...own)
  root.userData.budget = { dc: meshes.length, tri, static: { dc: meshes.length, tri } }

  // ── 钩子、声音、奖券
  const moving = (_slot: number, t: number) => screamMoving(t)
  rideMovingHook.set(RIDE_ID, moving)
  const audio = createScreamAudio()
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)

  const toasts: ModToast[] = []
  const tally = createScreamTally()
  let clock = 0
  let lastC = Number.NaN
  let lastAng = 0
  let lastStage: string | null = null
  let waitToastT = -Infinity
  let inRide = false
  let shotT = Number.NaN
  let lastCount = -1
  let shotDone = false
  let photos = 0
  let rides = 0
  let granted = 0

  const stageNow = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r.stage : null
  }
  const riding = () => stageNow() === 'ride'
  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [RIG_C]
  for (const p of layout.posts) if (p) keys.push(p)

  const startRide = (t: number) => {
    rides++
    tally.reset()
    shotDone = false
    lastCount = -1
    shotT = pickScreamShot(t, p => rider.shotScoreAt(p))
  }
  const endRide = () => {
    shotT = Number.NaN
    rider.setHandsUp(false)
    lastCount = -1
    const line = rideSummary(tally)
    if (line) {
      link.grantTickets(RIDE_TICKETS, 'merryland.scream.ride')
      granted += RIDE_TICKETS
      toasts.push({ text: `${line} · 奖券 +${RIDE_TICKETS}`, prio: 'self' })
      audio.playCoin(false)
    }
  }
  const shoot = (t: number) => {
    shotDone = true
    tally.snap(t, rider.handsUp)
    rider.holdVisible(SHOT_HOLD_S)
    const frame = rider.shotFrame(t)
    audio.playShutter()
    const ok = requestTicket({
      source: 'dream-scream',
      title: SHOT_TITLE,
      line: shotLine(tally),
      stamp: shotStamp(tally),
      tag: { deg: tally.shot?.deg ?? 0, hands: tally.shot?.hands ?? false, over: tally.over },
      open: false,
      ...(frame ? { frame } : {}),
    })
    if (ok) photos++
  }

  /** 验收探针（只读）；?verify 下挂 globalThis.__mldScream。 */
  const probe = () => ({
    stage: stageNow(),
    riding: inRide,
    seated: rider.seated,
    cycleT: screamCycleT(clock),
    moving: screamMoving(clock),
    boardWait: screamBoardWait(clock),
    goIn: screamGoIn(clock),
    deg: (screamSwingAngle(clock) * 180) / Math.PI,
    handsUp: rider.handsUp,
    maxDeg: tally.maxDeg,
    over: tally.over,
    handsS: tally.handsS,
    shot: tally.shot,
    shotIn: Number.isFinite(shotT) ? shotT - clock : null,
    photos,
    rides,
    granted,
    posts: layout.posts.filter(Boolean).length,
    budget: root.userData.budget,
  })
  root.userData.screamState = probe
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldScream = {
      state: probe,
      setHandsUp: (up: boolean) => {
        rider.setHandsUp(up)
        return rider.handsUp
      },
    }
  }

  return {
    group: root,
    busy: () => riding(),
    keys: () => (riding() ? screamRideKeys(rider.handsUp) : null),
    hud() {
      if (!riding()) return null
      return screamRidePrompt({ handsUp: rider.handsUp, count: shotCount(clock, shotT), goIn: screamGoIn(clock) })
    },
    interact() {
      if (!riding()) return false
      if (rider.seated) rider.setHandsUp(!rider.handsUp)
      return true
    },
    clearAt: () => rider.clearAt(),
    step(dt, t) {
      clock = t
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM

      const st = stageNow()
      const nowRide = st === 'ride'
      if (nowRide && !inRide) startRide(t)
      else if (!nowRide && inRide) endRide()
      inRide = nowRide
      // 闸口 / 上座点等停稳：flow 只写「轮到你了」，这里补倒计时（进来报一次，久等每 WAIT_TOAST_S 再报）
      const waiting = (st === 'gate' || st === 'load') && screamMoving(t)
      if (waiting && (st !== lastStage || t - waitToastT >= WAIT_TOAST_S) && screamBoardWait(t) > 3) {
        waitToastT = t
        toasts.push({ text: `车在摆 · 约 ${Math.ceil(screamBoardWait(t))} 秒后停稳上客`, prio: 'self' })
      }
      if (st && !lastStage) audio.wake()
      lastStage = st
      rider.step(dt, t)

      const ang = screamSwingAngle(t)
      const ok = dt > 0 && dt < 0.5
      if (nowRide) {
        tally.step(dt, t, rider.handsUp)
        const c = shotDone ? -1 : shotCount(t, shotT)
        if (c > 0 && c !== lastCount) audio.playStar(4 - c)
        if (!shotDone && shotDue(t, shotT)) shoot(t)
        lastCount = c
      }
      // 风啸：座上 = 满音量随摆速；台边 60 m 内随距离衰减；顶点（摆速低、摆角大）屏息
      const rig = Math.hypot(px - RIG_C[0], pz - RIG_C[1])
      const w = ok ? Math.abs(ang - lastAng) / dt : 0
      const speed = Math.min(1, w / PEAK_W)
      const high = Math.min(1, Math.abs(ang) / 1.6)
      audio.updateRide({
        active: screamMoving(t) && (nowRide || rig < HEAR_M),
        speed01: speed,
        weightless01: high * (1 - speed),
        resonance: 0,
        fever: false,
        distM: nowRide ? 0 : rig,
      })
      lastAng = ang

      // 压杠落锁 / 松开气声、开摆铃（站台附近都听得到）
      const cyc = screamCycleT(t)
      if (Number.isFinite(lastC) && ok && (nowRide || rig < HEAR_M)) {
        const crossed = (x: number) => (lastC <= cyc ? lastC < x && x <= cyc : lastC < x || x <= cyc)
        if (crossed(SCREAM_BOARD_CLOSE)) audio.playHydraulic(true)
        if (crossed(SCREAM_STOP + 0.5)) audio.playHydraulic(false)
        if (crossed(SCREAM_GO - BELL_LEAD_S)) audio.playGroundShout(false)
      }
      lastC = cyc
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      inRide = false
      lastStage = null
      waitToastT = -Infinity
      shotT = Number.NaN
      lastCount = -1
      shotDone = false
      tally.reset()
      rider.setHandsUp(false)
      audio.stopAll()
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldScream
      if (rideMovingHook.get(RIDE_ID) === moving) rideMovingHook.delete(RIDE_ID)
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      rider.dispose()
      audio.dispose()
      root.clear()
    },
  }
}

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {
    ...flow,
    unseatPath: screamUnseatPath,
    autoUnseatS: AUTO_UNSEAT_S,
    camera: { ...flow.camera, orbitM: ORBIT_M, orbitYaw: screamOrbitYaw },
  },
  mount,
}

export default mod
