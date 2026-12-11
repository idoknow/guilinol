/**
 * NPC 路遇对话（IDOK-644 笑满天 · 12-10）：玩家在园里碰到的游客 / 小贩头顶冒一句短话，兼顾彩蛋和提醒。
 *
 * 四类触发（全部只在本机、由本机玩家行为触发，不进模拟、不进联机同步）：
 *   插队  排队时玩家从同队 NPC 身后挤到它身前（几何判：朝向前后翻转 + 横向贴近 + NPC 没在转弯），或排队中撞到同队的人。
 *   碰撞  玩家跑着从 > 1 m 贴到 < 0.85 m（只推玩家的软碰撞，sim 不报撞了谁，这里按距离和速度判）。
 *   闲聊  每 2.5–5 s 挑一个 3–11 m 外、在画面里（避开屏幕中央）的人说一句；玩家停在 NPC 旁边 2 s 也会被搭话。
 *   提醒  闲聊里按真实数据挑：附近的项目 / 玩法（guide FACILITIES）、奇遇金桂、石印、皮索、气球小贩、灵湖观景位，
 *         远处项目，按北京时间的时段 / 烟花高潮 / 清场，片区（zoneOfPlan）。
 *
 * 表现：最多 3 个气泡（手机 2 个），同一句 5 分钟内不重复，每个 NPC 说完冷却 25 s。气泡 DOM 池见 bubbles.ts，选句见 pick.ts。
 * 帧内：step 做逻辑（0.1 s 扫一次人流），postCrowd 摆气泡（NPC 本帧已摆定、相机已更新）；全程定长 typed array，不分配。
 * 宿主 mods/host.ts 按目录自动收集；park.ts 只在建宿主时多传 flow（订阅 cut / shove），sim / flow-session 不改。
 */
import * as THREE from 'three'
import {floorAt} from '../../../collision.ts'
import {MLD_OBSTACLES, MLD_PARK_Y} from '../../../contract.ts'
import {FACILITIES} from '../../../guide/data.ts'
import type {GuestAgent} from '../../core/types.ts'
import type {FlowCrowdEvent} from '../../flow-session.ts'
import {LUCKY_TREES} from '../../flora/ambient-life.ts'
import {getExtraMascot} from '../../life/mascot.ts'
import type {ModCtx, ModInstance, ParkMod} from '../../mods/host.ts'
import {zoneOfPlan} from '../../plan.ts'
import {WATERFRONT_VANTAGE} from '../../style/festival-mood.ts'
import {climaxAt} from '../../style/fireworks-schedule.ts'
import {type ParkClockView, parkClockAt, parseBjTimeOverride} from '../../style/park-clock.ts'
import {EGG_SPOTS} from '../eggs/logic.ts'
import {createTalkBubbles, MAX_SLOTS} from './bubbles.ts'
import {tallObstacles, visibleFrom} from './sight.ts'
import {
  avoidFor,
  beforeFireworks,
  createPool,
  fwEarly,
  holdFor,
  LOOK_SCALE,
  pairKind,
  pickSlot,
  timeKey,
  weatherKey,
  whoOf,
} from './pick.ts'

const SCAN_S = 0.1
/** 扫人半径（m）。 */
const SCAN_R = 12
/** 贴身逐帧看的人（< 3 m）最多几个。 */
const CLOSE_MAX = 24
const CLOSE_R = 3
const CHAT_MIN_M = 3
const CHAT_MAX_M = 11
/** 气泡跟着的人走出这么远就收（m）。 */
const SHOW_MAX_M = 18
/** 每人说完冷却（s）；被撞 / 被插队的反应冷却更短。 */
const NPC_COOL_S = 25
const EVENT_COOL_S = 8
/** 两次撞人 / 插队反应之间至少隔（s）。 */
const EVENT_GAP_S = 2.5
const BUMP_IN_M = 0.85
const BUMP_OUT_M = 1.0
const BUMP_SPEED = 0.9
/** 排队里往前挪是常事：跑起来撞才算。 */
const BUMP_SPEED_QUEUE = 2.2
/** 玩家走向和「指向这个人」的夹角余弦至少多少才算撞上（擦肩不算）。 */
const BUMP_AIM = 0.5
/** 玩家站着不动多久，旁边的人搭话（s）。 */
const STILL_S = 2
const STILL_NEAR_M = 2.5
/** 气泡尾巴尖离头顶（m）；NPC 头顶高 ≈ 1.72 × 身高系数。 */
const HEAD_M = 1.72
const ABOVE_M = 0.32
const VENDOR_MAX = 24

const RIDING = new Set(['load', 'seating', 'ride', 'landed', 'unseating'])
/** 闲聊挑类槽位。 */
const W_NEAR = 0
const W_SPECIAL = 1
const W_FAR = 2
const W_TIME = 3
const W_WEATHER = 4
const W_ZONE = 5
const W_CROWD = 6
const W_CHAT = 7
const W_N = 8

interface PlayerLike {
  readonly x: number
  readonly z: number
  readonly camera?: THREE.PerspectiveCamera
  readonly photoActive?: boolean
  readonly concealed?: boolean
  readonly puppeted?: boolean
}

interface MoodProbe {
  clock?: () => ParkClockView
}

type Kind = 'cut' | 'bump' | 'chat' | 'remind'

const talk: ParkMod = {
  id: 'extra.talk',
  mount(ctx: ModCtx): ModInstance {
    const agents = ctx.agents as readonly GuestAgent[]
    const player = ctx.player as unknown as PlayerLike
    const camera = player.camera ?? null
    // 挡视线的静态障碍（房子 / 城墙 / 项目建筑）：隔着它们的人不闲聊。
    const tall = tallObstacles(MLD_OBSTACLES)
    const seen = (x: number, z: number) =>
      !camera || visibleFrom(tall, camera.matrixWorld.elements[12], camera.matrixWorld.elements[14], x, z)
    const pool = createPool()
    const slotsMax = ctx.tier === 'mobile' ? 2 : MAX_SLOTS
    const verify = typeof location !== 'undefined' && /[?&]verify(=|&|$)/.test(location.search)
    const bjOverride = typeof location !== 'undefined' ? parseBjTimeOverride(location.search) : null
    const bubbles = createTalkBubbles(() =>
      typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.mld-ui .mld-park'),
    )

    // ── 真实地点 → 语料类别（启动时一次） ──
    const facs = FACILITIES.filter(f => pool.size(pool.cat(`fac.${f.id}.near`)) > 0)
    const facN = facs.length
    const facX = new Float32Array(facN)
    const facZ = new Float32Array(facN)
    const facR = new Float32Array(facN)
    const facNear = new Int32Array(facN)
    const facFar = new Int32Array(facN)
    const facById = new Map<string, number>()
    facs.forEach((f, i) => {
      facX[i] = f.x
      facZ[i] = f.z
      facR[i] = f.kind === 'ride' ? 42 : 26
      facNear[i] = pool.cat(`fac.${f.id}.near`)
      facFar[i] = pool.cat(`fac.${f.id}.far`)
      facById.set(f.id, i)
    })
    const C = (name: string) => pool.cat(name)
    const catTreeNear = C('fac.tree.near')
    const catSealNear = C('fac.seal.near')
    const catMascotNear = C('fac.mascot.near')
    const catBalloonNear = C('fac.balloon.near')
    const catFireNear = C('fac.fireworks.near')
    const catVendor = C('crowd.vendor')
    const catChat = C('chat')
    /** 远处提一嘴的特别项（皮索 / 金桂 / 石印 / 气球 / 票根）；烟花 far 只在开场前。 */
    const farSpecial = new Int32Array([
      C('fac.tree.far'),
      C('fac.seal.far'),
      C('fac.mascot.far'),
      C('fac.balloon.far'),
      C('fac.ticket.far'),
      C('fac.ticket.near'),
    ])
    const catFireFar = C('fac.fireworks.far')
    const WHO = ['any', 'elder', 'kid', 'student', 'young', 'middle', 'couple', 'family'] as const
    const catCut = new Map<string, number>(WHO.map(w => [w, C(`cut.${w}`)]))
    const catBump = new Map<string, number>(WHO.map(w => [w, C(`bump.${w}`)]))
    const catCrowd = new Map<string, number>(
      ['kid', 'student', 'young', 'middle', 'elder', 'couple', 'family'].map(w => [w, C(`crowd.${w}`)]),
    )
    const catTime = new Map<string, number>(
      ['morning', 'noon', 'afternoon', 'dusk', 'evening', 'fireworks', 'climax', 'clearing', 'fwEarly'].map(k => [
        k,
        C(`time.${k}`),
      ]),
    )
    const catWeather = new Map<string, number>(
      ['morning', 'noon', 'afternoon', 'dusk', 'night'].map(k => [k, C(`weather.${k}`)]),
    )
    const catZone = new Map<string, number>(
      ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo', 'bridge'].map(k => [
        k,
        C(`zone.${k}`),
      ]),
    )

    // ── 每人状态（按 agents 下标，定长；人流扩容时重分配） ──
    let cap = 0
    let cool = new Float64Array(0)
    let prevD = new Float32Array(0)
    let side = new Int8Array(0)
    let sideYaw = new Float32Array(0)
    const grow = () => {
      if (agents.length <= cap) return
      cap = agents.length + 32
      const c2 = new Float64Array(cap)
      c2.set(cool)
      cool = c2
      const d2 = new Float32Array(cap).fill(99)
      d2.set(prevD)
      prevD = d2
      const s2 = new Int8Array(cap)
      s2.set(side)
      side = s2
      const y2 = new Float32Array(cap)
      y2.set(sideYaw)
      sideYaw = y2
    }
    grow()
    const close = new Int32Array(CLOSE_MAX)
    let closeN = 0

    // ── 气泡槽：anchor ≥ 0 = agents 下标；-1 = 空；-2 = 固定点（小贩） ──
    const slotAgent = new Int32Array(MAX_SLOTS).fill(-1)
    const slotId = new Float64Array(MAX_SLOTS)
    const slotUntil = new Float64Array(MAX_SLOTS)
    const slotEvent = new Uint8Array(MAX_SLOTS)
    const slotX = new Float32Array(MAX_SLOTS)
    const slotZ = new Float32Array(MAX_SLOTS)
    const slotY = new Float32Array(MAX_SLOTS)
    const slotH = new Float32Array(MAX_SLOTS)
    const slotFloorT = new Float32Array(MAX_SLOTS)

    // ── 小贩（festive-vendor 碰撞圈 = 摆件小贩站位；dress-balloon-stall = 气球摊） ──
    const vendX = new Float32Array(VENDOR_MAX)
    const vendZ = new Float32Array(VENDOR_MAX)
    const vendIsSeller = new Uint8Array(VENDOR_MAX)
    const vendCool = new Float64Array(VENDOR_MAX)
    let vendN = 0
    let vendT = 0
    const readVendors = () => {
      vendN = 0
      for (const o of ctx.extra) {
        if (vendN >= VENDOR_MAX) break
        if (o.kind !== 'circle') continue
        const lab = (o as {label?: string}).label
        if (lab !== 'festive-vendor' && lab !== 'dress-balloon-stall') continue
        vendX[vendN] = o.x
        vendZ[vendN] = o.z
        vendIsSeller[vendN] = lab === 'festive-vendor' ? 1 : 0
        vendN++
      }
    }

    // ── 时钟（5 s 读一次；本机调时 / ?mldBjTime 都认） ──
    let minute = 600
    let climax = false
    let clockT = 0
    const readClock = () => {
      const mood = (globalThis as unknown as {__mldMood?: MoodProbe}).__mldMood
      const v = mood?.clock?.() ?? parkClockAt(Date.now(), bjOverride)
      minute = v.minutes
      climax = minute >= 1200 && minute < 1320 && climaxAt(minute) > 0.3
    }

    // ── 运行状态 ──
    let now = 0
    let scanT = 0
    let chatT = 2
    let eventGap = 0
    let stillT = 0
    let lastPX = player.x
    let lastPZ = player.z
    let vS = 0
    /** 玩家平滑后的走向（单位向量，站定时保持上次）。 */
    let pvx = 0
    let pvz = 0
    let quiet = false
    let stage = 'idle'
    let queueId: string | null = null
    // 本轮扫描挑出的闲聊候选（蓄水池抽样）
    let candI = -1
    let candSeen = 0
    let stillI = -1
    const camFwd = new THREE.Vector3()
    const v3 = new THREE.Vector3()
    const w = new Float32Array(W_N)
    const wCat = new Int32Array(W_N)
    const stats = {
      cut: 0,
      bump: 0,
      chat: 0,
      remind: 0,
      evCut: 0,
      evShove: 0,
      noCand: 0,
      rejCenter: 0,
      rejScreen: 0,
      rejSight: 0,
      ms: 0,
      frames: 0,
      log: [] as string[],
    }

    const rnd = () => Math.random() // rng:ui

    const zoneCat = (x: number, z: number) => {
      const zid = zoneOfPlan(x, z)
      return catZone.get(zid ?? 'bridge') ?? -1
    }

    /** 说话人的同伴（1.4 m 内同向而行的人）→ 情侣 / 一家人。 */
    const pairOf = (i: number): 'couple' | 'family' | null => {
      const a = agents[i]
      for (let j = 0; j < agents.length; j++) {
        if (j === i) continue
        const b = agents[j]
        const dx = b.x - a.x
        const dz = b.z - a.z
        if (dx * dx + dz * dz > 1.96) continue
        if (b.activity !== a.activity) continue
        const k = pairKind(a.look, b.look)
        if (k) return k
      }
      return null
    }

    const freeSlot = (event: boolean): number => {
      let oldest = -1
      for (let s = 0; s < slotsMax; s++) {
        if (slotAgent[s] === -1) return s
        if ((event || !slotEvent[s]) && (oldest < 0 || slotUntil[s] < slotUntil[oldest])) oldest = s
      }
      return event ? oldest : -1
    }

    const show = (anchor: number, x: number, z: number, h: number, line: number, event: boolean, kind: Kind) => {
      if (line < 0) return false
      // 同一个人已经在说：换句，不另开气泡。
      let s = -1
      if (anchor >= 0) for (let k = 0; k < slotsMax; k++) if (slotAgent[k] === anchor) s = k
      if (s < 0) s = freeSlot(event)
      if (s < 0) return false
      const text = pool.text[line]
      slotAgent[s] = anchor
      slotId[s] = anchor >= 0 ? agents[anchor].id : -1
      slotUntil[s] = now + holdFor(text)
      slotEvent[s] = event ? 1 : 0
      slotX[s] = x
      slotZ[s] = z
      slotH[s] = h
      slotY[s] = floorAt(x, z)
      slotFloorT[s] = 0.5
      bubbles.say(s, text)
      stats[kind]++
      if (verify) {
        stats.log.push(`${kind}@${minute}|${Math.round(x)},${Math.round(z)}:${text}`)
        if (stats.log.length > 200) stats.log.shift()
      }
      return true
    }

    const headH = (look: number) => HEAD_M * (LOOK_SCALE[look & 255] || 1) + ABOVE_M

    /** 被撞 / 被插队：贴身的人当场回一句。 */
    const react = (i: number, cut: boolean) => {
      if (eventGap > 0 || now < cool[i]) return
      const a = agents[i]
      const pair = pairOf(i)
      const who = whoOf(a.look, pair)
      const table = cut ? catCut : catBump
      const avoid = avoidFor(a.look)
      let line = -1
      if (rnd() < 0.55) line = pool.pick(table.get(who) ?? -1, now, rnd, avoid)
      if (line < 0) line = pool.pick(table.get('any') ?? -1, now, rnd, avoid)
      if (show(i, a.x, a.z, headH(a.look), line, true, cut ? 'cut' : 'bump')) {
        cool[i] = now + EVENT_COOL_S
        eventGap = EVENT_GAP_S
      }
    }

    /** 给说话人（站在 x, z）挑一句闲聊 / 提醒。返回句子下标和类别。 */
    let lastKind: Kind = 'chat'
    const chooseLine = (
      x: number,
      z: number,
      look: number,
      queueTarget: string | null,
      pair: 'couple' | 'family' | null,
    ) => {
      w.fill(0)
      wCat.fill(-1)
      // 附近项目：排队的人说自己排的那个；否则最近的、在它的半径内。
      let near = -1
      if (queueTarget) {
        const fi = facById.get(queueTarget)
        if (fi !== undefined) near = fi
      }
      if (near < 0) {
        let bestD = 1e9
        for (let k = 0; k < facN; k++) {
          const d = Math.hypot(facX[k] - x, facZ[k] - z)
          if (d < facR[k] && d < bestD) {
            bestD = d
            near = k
          }
        }
      }
      if (near >= 0) {
        wCat[W_NEAR] = facNear[near]
        w[W_NEAR] = queueTarget ? 0.6 : 0.28
      }
      // 特别项：金桂 / 石印 / 皮索 / 气球 / 灵湖观景位（只挑一个，近的优先级按顺序）
      let special = -1
      if (minute < 1320 && Math.hypot(WATERFRONT_VANTAGE.x - x, WATERFRONT_VANTAGE.z - z) < 60) special = catFireNear
      for (const t of LUCKY_TREES) if (special < 0 && Math.hypot(t.x - x, t.z - z) < 22) special = catTreeNear
      const m = getExtraMascot(agents)
      if (m && Math.hypot(m.x - x, m.z - z) < 18) special = catMascotNear
      for (const s of EGG_SPOTS.seals) if (special < 0 && Math.hypot(s.x - x, s.z - z) < 26) special = catSealNear
      for (let k = 0; special < 0 && k < vendN; k++)
        if (Math.hypot(vendX[k] - x, vendZ[k] - z) < 14) special = catBalloonNear
      if (special >= 0) {
        wCat[W_SPECIAL] = special
        w[W_SPECIAL] = 0.22
      }
      // 远处：随机一个离这儿 60 m 外的项目，或特别项 far；烟花 far 只在开场前。
      const r = rnd()
      if (r < 0.62 && facN > 0) {
        for (let tries = 0; tries < 3; tries++) {
          const k = Math.min(facN - 1, Math.floor(rnd() * facN))
          if (Math.hypot(facX[k] - x, facZ[k] - z) > 60) {
            wCat[W_FAR] = facFar[k]
            break
          }
        }
      } else if (r < 0.8 && beforeFireworks(minute)) wCat[W_FAR] = catFireFar
      else wCat[W_FAR] = farSpecial[Math.min(farSpecial.length - 1, Math.floor(rnd() * farSpecial.length))]
      w[W_FAR] = 0.1
      // 时段 / 天气 / 片区 / 人群 / 闲聊
      const tk = timeKey(minute, climax)
      if (tk) {
        wCat[W_TIME] = catTime.get(tk === 'fireworks' && fwEarly(minute) && rnd() < 0.35 ? 'fwEarly' : tk) ?? -1
        w[W_TIME] = tk === 'fireworks' || tk === 'climax' ? 0.45 : tk === 'clearing' ? 0.35 : 0.14
      }
      const wk = weatherKey(minute)
      if (wk) {
        wCat[W_WEATHER] = catWeather.get(wk) ?? -1
        w[W_WEATHER] = 0.08
      }
      wCat[W_ZONE] = zoneCat(x, z)
      w[W_ZONE] = 0.12
      if (look >= 0) {
        wCat[W_CROWD] = catCrowd.get(pair && whoOf(look, pair) === pair ? pair : whoOf(look, null)) ?? -1
        w[W_CROWD] = 0.18
      }
      wCat[W_CHAT] = catChat
      w[W_CHAT] = 0.12
      const avoid = look >= 0 ? avoidFor(look) : null
      for (let tries = 0; tries < 5; tries++) {
        const sIdx = pickSlot(w, W_N, rnd())
        if (sIdx < 0) return -1
        const line = pool.pick(wCat[sIdx], now, rnd, avoid)
        if (line >= 0) {
          lastKind = sIdx <= W_FAR ? 'remind' : 'chat'
          return line
        }
        w[sIdx] = 0
      }
      return -1
    }

    /** 让第 i 个人闲聊 / 提醒一句。 */
    const chatFrom = (i: number) => {
      const a = agents[i]
      const target = a.activity === 'queue' ? (a.target ?? null) : null
      const pair = pairOf(i)
      const line = chooseLine(a.x, a.z, a.look, target, pair)
      if (show(i, a.x, a.z, headH(a.look), line, false, lastKind)) cool[i] = now + NPC_COOL_S
    }

    /** 屏幕坐标（px）写进 v3.x / v3.y；在相机后面或出屏返回 false。 */
    const toScreen = (x: number, y: number, z: number, margin: number) => {
      if (!camera) return false
      v3.set(x, y, z).project(camera)
      if (v3.z > 1 || v3.z < -1) return false
      if (v3.x < -1 - margin || v3.x > 1 + margin || v3.y < -1 - margin || v3.y > 1 + margin) return false
      const nx = v3.x
      const ny = v3.y
      v3.x = (nx * 0.5 + 0.5) * bubbles.vw
      v3.y = (0.5 - ny * 0.5) * bubbles.vh
      v3.z = Math.abs(nx) < 0.14 && Math.abs(ny) < 0.3 ? 1 : 0 // 1 = 屏幕中央（玩家和正前方的路）
      return true
    }

    const scan = () => {
      grow()
      const st = ctx.ride?.()
      stage = st?.stage ?? 'idle'
      queueId = st?.id ?? null
      const inQueue = stage === 'queue' || stage === 'gate'
      quiet =
        RIDING.has(stage) ||
        !!player.photoActive ||
        !!player.concealed ||
        !!player.puppeted ||
        (!inQueue && ctx.blocked())
      if (quiet) return
      const px = player.x
      const pz = player.z
      if (camera) camera.getWorldDirection(camFwd)
      // 候选筛屏用玩家脚下高度近似（一轮一次 floorAt），说之前再按本人脚下复核。
      const baseY = MLD_PARK_Y + floorAt(px, pz)
      closeN = 0
      candI = -1
      candSeen = 0
      stillI = -1
      let stillD = STILL_NEAR_M
      for (let i = 0; i < agents.length; i++) {
        const a = agents[i]
        const dx = a.x - px
        const dz = a.z - pz
        if (
          a.activity === 'ride' ||
          a.activity === 'board' ||
          dx > SCAN_R ||
          dx < -SCAN_R ||
          dz > SCAN_R ||
          dz < -SCAN_R
        ) {
          prevD[i] = 99
          side[i] = 0
          continue
        }
        const d = Math.sqrt(dx * dx + dz * dz)
        if (d < CLOSE_R && closeN < CLOSE_MAX) close[closeN++] = i
        else {
          prevD[i] = d
          side[i] = 0
        }
        if (now < cool[i]) continue
        if (d < stillD) {
          stillD = d
          stillI = i
        }
        if (
          d >= CHAT_MIN_M &&
          d <= CHAT_MAX_M &&
          dx * camFwd.x + dz * camFwd.z > 0 &&
          toScreen(a.x, baseY + headH(a.look), a.z, -0.08) &&
          v3.z !== 1
        ) {
          // 在画面里、不在屏幕中央的才算候选；蓄水池抽样：每个候选等概率，不建数组。
          candSeen++
          if (rnd() * candSeen < 1) candI = i
        }
      }
    }

    /** 贴身的人逐帧看：撞人 / 插队。 */
    const closeStep = () => {
      const px = player.x
      const pz = player.z
      const inQueue = stage === 'queue' || stage === 'gate'
      for (let k = 0; k < closeN; k++) {
        const i = close[k]
        const a = agents[i]
        if (!a) continue
        const dx = a.x - px
        const dz = a.z - pz
        const d = Math.sqrt(dx * dx + dz * dz)
        const queueing = a.activity === 'queue'
        const sameQueue = queueing && inQueue && (!queueId || !a.target || a.target === queueId)
        // NPC 朝向（sim：前进 = (-sin yaw, -cos yaw)）下，玩家在它前后多远（along）、横向多远（lat）。
        const fx = -Math.sin(a.yaw)
        const fz = -Math.cos(a.yaw)
        const along = -dx * fx + -dz * fz
        const lat = Math.abs(-dx * -fz + -dz * fx)
        // 撞人：从 > 1 m 冲到 < 0.85 m，且是朝着它去的（擦肩不算）；排队里要跑起来才算。
        // 同队的人被从侧面挤到身前（玩家已在它前半身）= 插队，从背后顶上来 = 碰撞。
        if (
          d < BUMP_IN_M &&
          prevD[i] >= BUMP_OUT_M &&
          vS > (inQueue ? BUMP_SPEED_QUEUE : BUMP_SPEED) &&
          (pvx * dx + pvz * dz) / Math.max(d, 1e-3) > BUMP_AIM
        )
          react(i, sameQueue && along > 0.2)
        prevD[i] = d
        if (!queueing) continue
        // 插队：玩家相对 NPC 朝向从身后翻到身前，横向贴着（同一条道），NPC 朝向没变（不是在 U 形弯掉头）。
        if (lat > 0.9) continue
        if (along < -0.3) {
          side[i] = -1
          sideYaw[i] = a.yaw
        } else if (along > 0.45) {
          let dy = a.yaw - sideYaw[i]
          dy = Math.atan2(Math.sin(dy), Math.cos(dy))
          if (side[i] === -1 && Math.abs(dy) < 0.5) react(i, true)
          side[i] = 1
        }
      }
    }

    const tryAmbient = () => {
      if (chatT > 0) return
      chatT = 2.5 + rnd() * 2.5
      // 小贩（摆件）也会吆喝：画面里 3–11 m 的小贩，四分之一的机会轮到它。
      if (vendN > 0 && rnd() < 0.25) {
        for (let k = 0; k < vendN; k++) {
          if (!vendIsSeller[k] || now < vendCool[k]) continue
          const d = Math.hypot(vendX[k] - player.x, vendZ[k] - player.z)
          if (d < CHAT_MIN_M || d > CHAT_MAX_M) continue
          const y = MLD_PARK_Y + floorAt(vendX[k], vendZ[k]) + HEAD_M + ABOVE_M
          if (!toScreen(vendX[k], y, vendZ[k], -0.08) || v3.z === 1 || !seen(vendX[k], vendZ[k])) continue
          const line = rnd() < 0.7 ? pool.pick(catVendor, now, rnd) : pool.pick(catBalloonNear, now, rnd)
          if (show(-2, vendX[k], vendZ[k], HEAD_M + ABOVE_M, line, false, 'remind')) {
            vendCool[k] = now + NPC_COOL_S
            return
          }
        }
      }
      if (candI < 0) {
        // 眼前没合适的人：半秒后再看，走到人多处很快就能接上。
        stats.noCand++
        chatT = 0.5
        return
      }
      const a = agents[candI]
      if (!a || now < cool[candI]) return
      const y = MLD_PARK_Y + floorAt(a.x, a.z) + headH(a.look)
      // 要在画面里、不在屏幕中央；不合适就等下一轮扫描（0.1 s 后）换人。
      if (!toScreen(a.x, y, a.z, -0.08) || v3.z === 1) {
        if (v3.z === 1) stats.rejCenter++
        else stats.rejScreen++
        chatT = SCAN_S
        return
      }
      if (!seen(a.x, a.z)) {
        // 隔着房子 / 墙：这人 3 s 内不再当候选，下一轮换人。
        stats.rejSight++
        cool[candI] = now + 3
        chatT = SCAN_S
        return
      }
      chatFrom(candI)
    }

    const hideAll = () => {
      for (let s = 0; s < MAX_SLOTS; s++) {
        if (slotAgent[s] !== -1) bubbles.hide(s)
        slotAgent[s] = -1
      }
    }

    // flow-session 的排队接触信号（激光战船会话 12-10 定的口子，只读订阅）：
    //   cut   = 自由排队里 sim 按弧长给玩家换到某 NPC 前面那一刻（权威信号，迷宫排队仍靠上面的几何判定）；
    //   shove = 玩家走着把 NPC 挤开（player.solidPeople 命中）。两路和几何判定共用每人冷却 + 事件间隔，不会连说两遍。
    const onCrowd = (ev: FlowCrowdEvent) => {
      if (quiet || !agents[ev.npc]) return
      if (ev.kind === 'cut') {
        stats.evCut++
        react(ev.npc, true)
        return
      }
      stats.evShove++
      const inQueue = stage === 'queue' || stage === 'gate'
      if (ev.speed < (inQueue ? BUMP_SPEED_QUEUE : BUMP_SPEED)) return
      // 排队时挤开同队的人 = 往前挤插队（随后 sim 换序发的 cut 走同一冷却，不连说）；否则 = 撞人。
      react(ev.npc, inQueue && ev.queue !== null && ev.queue === queueId)
    }
    const unlisten = ctx.flow?.listen({crowd: onCrowd}) ?? null

    const step = (dt: number) => {
      const t0 = verify ? performance.now() : 0
      now += dt
      if (eventGap > 0) eventGap -= dt
      chatT -= dt
      // 玩家速度（自己按位移算；瞬移一帧当 0）
      const dxMove = player.x - lastPX
      const dzMove = player.z - lastPZ
      const mv = Math.hypot(dxMove, dzMove)
      lastPX = player.x
      lastPZ = player.z
      const v = dt > 1e-4 ? mv / dt : 0
      if (v > 20) {
        vS = 0
        for (let k = 0; k < closeN; k++) prevD[close[k]] = 99
      } else {
        vS = vS * 0.7 + v * 0.3
        if (mv > 1e-4) {
          const k = 0.35 / mv
          pvx = pvx * 0.65 + dxMove * k
          pvz = pvz * 0.65 + dzMove * k
          const n = Math.hypot(pvx, pvz)
          if (n > 1e-6) {
            pvx /= n
            pvz /= n
          }
        }
      }
      clockT -= dt
      if (clockT <= 0) {
        clockT = 5
        readClock()
      }
      vendT -= dt
      if (vendT <= 0) {
        vendT = 10
        readVendors()
      }
      scanT -= dt
      if (scanT <= 0) {
        scanT = SCAN_S
        scan()
      }
      if (quiet) {
        hideAll()
        stillT = 0
      } else {
        closeStep()
        // 停在旁边：站定 2 s，最近的人（2.5 m 内）搭话一句。
        stillT = vS < 0.3 ? stillT + dt : 0
        if (stillT > STILL_S && stillI >= 0 && now >= cool[stillI]) {
          chatFrom(stillI)
          stillT = -6
        }
        tryAmbient()
      }
      // 到点收气泡
      for (let s = 0; s < MAX_SLOTS; s++) {
        if (slotAgent[s] === -1) continue
        const i = slotAgent[s]
        const gone = i >= 0 && (!agents[i] || agents[i].id !== slotId[s] || agents[i].activity === 'ride')
        if (now >= slotUntil[s] || gone) {
          bubbles.hide(s)
          slotAgent[s] = -1
        }
      }
      if (verify) {
        stats.ms += performance.now() - t0
        stats.frames++
      }
    }

    const place = (dt: number) => {
      const t0 = verify ? performance.now() : 0
      for (let s = 0; s < slotsMax; s++) {
        const i = slotAgent[s]
        if (i === -1) continue
        if (i >= 0) {
          const a = agents[i]
          slotX[s] = a.x
          slotZ[s] = a.z
        }
        slotFloorT[s] -= dt
        if (slotFloorT[s] <= 0) {
          slotFloorT[s] = 0.5
          slotY[s] = floorAt(slotX[s], slotZ[s])
        }
        const far = Math.hypot(slotX[s] - player.x, slotZ[s] - player.z) > SHOW_MAX_M
        const on = !far && toScreen(slotX[s], MLD_PARK_Y + slotY[s] + slotH[s], slotZ[s], 0.05)
        bubbles.place(s, v3.x, v3.y, on)
      }
      if (verify) stats.ms += performance.now() - t0
    }

    if (verify) {
      ;(globalThis as Record<string, unknown>).__mldTalk = {
        stats: () => ({
          ...stats,
          log: stats.log.slice(),
          minute,
          climax,
          quiet,
          stage,
          vendors: vendN,
          lines: pool.text.length,
        }),
        /** 验收：让离玩家最近的人马上说一句（kind = cut / bump / chat）。 */
        force: (kind: 'cut' | 'bump' | 'chat') => {
          let best = -1
          let bd = 1e9
          for (let i = 0; i < agents.length; i++) {
            const a = agents[i]
            if (a.activity === 'ride' || a.activity === 'board') continue
            const d = Math.hypot(a.x - player.x, a.z - player.z)
            if (d < bd) {
              bd = d
              best = i
            }
          }
          if (best < 0) return null
          cool[best] = 0
          eventGap = 0
          if (kind === 'chat') chatFrom(best)
          else react(best, kind === 'cut')
          return {i: best, d: bd, log: stats.log[stats.log.length - 1] ?? null}
        },
        clearStats: () => {
          stats.ms = 0
          stats.frames = 0
        },
        /** 验收：玩家 r 米内的人（找排队的人试插队）。 */
        near: (r = 12) =>
          agents
            .filter(a => Math.hypot(a.x - player.x, a.z - player.z) < r)
            .map(a => ({x: a.x, z: a.z, yaw: a.yaw, act: a.activity, target: a.target ?? null})),
        /** 验收：清掉所有人的冷却和全局间隔。 */
        uncool: () => {
          cool.fill(0)
          eventGap = 0
          chatT = 0
        },
        /** 验收用：走动的人最密的点（10 m 内走动人数最多的那个人的位置）。 */
        busy: () => {
          let best = -1
          let bestN = 0
          for (let i = 0; i < agents.length; i += 3) {
            const a = agents[i]
            if (a.activity !== 'walk' && a.activity !== 'linger' && a.activity !== 'photo') continue
            let n = 0
            for (const b of agents) {
              if (b.activity !== 'walk' && b.activity !== 'linger' && b.activity !== 'photo' && b.activity !== 'sit')
                continue
              if (Math.abs(b.x - a.x) < 10 && Math.abs(b.z - a.z) < 10) n++
            }
            if (n > bestN) {
              bestN = n
              best = i
            }
          }
          const a = agents[best]
          return a ? {x: a.x, z: a.z, yaw: a.yaw, n: bestN} : null
        },
      }
    }

    return {
      step,
      postCrowd: place,
      reset() {
        hideAll()
        cool.fill(0)
        prevD.fill(99)
        side.fill(0)
        vendCool.fill(0)
        stillT = 0
      },
      dispose() {
        unlisten?.()
        hideAll()
        bubbles.dispose()
        if (verify) delete (globalThis as Record<string, unknown>).__mldTalk
      },
    }
  },
}

export default talk
