/**
 * 乐群路桂火改装「炸街」（docs/emoto-mod.md）：副玩法模块 `street-show`，经 playModules 进出。
 * 改装台「出街炸街」→ 自家主力车送到店门口 → 骑上去倒数 3 秒 → 90 秒里在三段围观热点做招式攒热度
 * （计分见 street-show-score.ts）→ 战报、按档发奖金、一键再来。下车超过 4 秒或骑出街区收工结算。
 * 只读骑行遥测和存档；奖金走钱包命令 creditReward，战绩走 recordStreetShow。
 */
import * as THREE from 'three'
import {REWARD_RULES} from '../../../lib/economy'
import {creditReward} from '../game/commerce'
import {flexMultiplier, flexScore, flexTier} from '../game/emoto-flex'
import {getActiveSaveSnapshot, recordStreetShow} from '../game/save'
import {getShop, MOD_GARAGE_SHOP_ID} from '../game/shops'
import {getState} from '../game/state'
import {playModules, type PlayModule} from '../play-module'
import type {WalkCtx} from '../walk/walker-ctx'
import {readStreetShow} from './save-block'
import {playBank, playBust, playCount, playFinale, playRoar, playTrick} from './sfx'
import {HOTSPOTS} from './site'
import {createShowHud, type ResultView, type ShowHud} from './street-show-hud'
import {createShowMarks, type ShowMarks} from './street-show-marks'
import {
  COUNTDOWN_SECONDS,
  comboMult,
  createShowScore,
  HEAT_GOAL,
  SHOW_SECONDS,
  SHOW_TIERS,
  type ShowEvent,
  type ShowScore,
  showTierIndex,
  TIME_BONUS_PER_SEC,
} from './street-show-score'

export interface StreetShowHandle {
  /** 改装台「出街炸街」：送车、进模块。 */
  begin(): void
  readonly active: boolean
}

type Rides = NonNullable<WalkCtx['rides']>
type Phase = 'mount' | 'count' | 'run' | 'result'

/** 热点炸开的额外分（第 1 / 2 / 3 个）。 */
const CLEAR_BONUS = [600, 1200, 1800]
/** 下车多久算收工（秒）。 */
const OFF_BIKE_END = 4
/** 离三个热点的中心多远算骑出街区（m）。 */
const AREA_RADIUS = 420
/** 全部炸开后留给彩纸和横幅的时间（秒）。 */
const OUTRO = 1.4

const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const toast = (text: string) => window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms: 2600}}))
const CENTER = {
  x: HOTSPOTS.reduce((a, h) => a + h.x, 0) / HOTSPOTS.length,
  z: HOTSPOTS.reduce((a, h) => a + h.z, 0) / HOTSPOTS.length,
}

function activeVehicle() {
  const g = getState().garage
  return g.activeVehicleId ? g.vehicles[g.activeVehicleId] : undefined
}

export function createStreetShow(ctx: WalkCtx): StreetShowHandle {
  let hud: ShowHud | null = null
  let marks: ShowMarks | null = null
  let phase: Phase = 'mount'
  let vehicleId = ''
  let modelId = ''
  let flex = 0
  let mult = 1
  let score: ShowScore = createShowScore(1)
  const startPos = new THREE.Vector3()
  const lastBikePos = new THREE.Vector3()
  let hasBikePos = false
  let mountT = 0
  /** 取车阶段人离车多远算放弃：至少 70 m；车被送回店门时按当时离店的距离再放宽 40 m。 */
  let mountLeash = 70
  let countT = 0
  let countN = 0
  let left = 0
  let lastSec = 0
  let offT = 0
  let outro = -1
  let runId = 0
  const cleared = [false, false, false]
  let clearedCount = 0
  let spotIdx = 0
  let heat = 0
  let inside = false
  let spotDist = 0
  const spotPos = new THREE.Vector3()
  let spotGrounded = false
  let lastPaidAt = 0
  /** 战报出来时人在不在车上：从「不在」变成「在」= 骑走了，收掉战报。 */
  let resultMounted = false
  const camDir = new THREE.Vector3()

  const onOwnBike = (r: Rides | null): r is Rides =>
    !!r?.bike && r.bikeOwnership === 'personal' && r.bikeInstanceId === vehicleId

  function groundY(x: number, z: number, ref: number): number | undefined {
    return ctx.supportAt(x, z, ref + 2)?.y
  }

  function placeSpot() {
    const h = HOTSPOTS[spotIdx]
    const ref = ctx.figure.position.y
    const y = groundY(h.x, h.z, ref)
    spotGrounded = y !== undefined && Math.abs(y - ref) < 12
    spotPos.set(h.x, spotGrounded && y !== undefined ? y : ref, h.z)
    marks?.spot(spotPos, h.r)
  }

  function nearestSpot(x: number, z: number): number {
    let best = -1
    let bd = Infinity
    for (let i = 0; i < HOTSPOTS.length; i++) {
      if (cleared[i]) continue
      const d = Math.hypot(HOTSPOTS[i].x - x, HOTSPOTS[i].z - z)
      if (d < bd) {
        bd = d
        best = i
      }
    }
    return best
  }

  function toMount(pos: THREE.Vector3) {
    phase = 'mount'
    mountT = 0
    startPos.copy(pos)
    const y = groundY(pos.x, pos.z, pos.y)
    if (y !== undefined) startPos.y = y
    const me = ctx.figure.position
    mountLeash = Math.max(70, Math.hypot(me.x - pos.x, me.z - pos.z) + 40)
    hud?.phase('mount')
    hud?.tip('骑上你的车就开炸', 'F')
    marks?.start(startPos)
    marks?.spot(null)
  }

  function toCount() {
    // 倍率按这趟绑定的参赛车算（战报开着时换了主力车也不串）
    const veh = getState().garage.vehicles[vehicleId] ?? activeVehicle()
    if (veh) modelId = veh.modelId
    flex = veh ? flexScore({modelId: veh.modelId, visual: veh.visual, upgrades: veh.upgrades}) : 0
    mult = flexMultiplier(flex)
    score = createShowScore(mult)
    phase = 'count'
    countT = COUNTDOWN_SECONDS
    countN = COUNTDOWN_SECONDS + 1
    left = SHOW_SECONDS
    lastSec = Math.ceil(left)
    offT = 0
    outro = -1
    runId = Date.now()
    cleared.fill(false)
    clearedCount = 0
    heat = 0
    inside = false
    const p = ctx.rides?.bike?.position ?? ctx.figure.position
    spotIdx = Math.max(0, nearestSpot(p.x, p.z))
    spotDist = Math.hypot(p.x - HOTSPOTS[spotIdx].x, p.z - HOTSPOTS[spotIdx].z)
    hud?.phase('count')
    hud?.tip(null)
    marks?.start(null)
    placeSpot()
  }

  function onEvent(ev: ShowEvent) {
    if (ev.type === 'trick') {
      if (ev.trick !== 'horn') playTrick(ev.combo, ev.big)
      if (ev.big) navigator.vibrate?.(14)
      if (ev.hot && outro < 0) addHeat(ev.points * mult)
    } else if (ev.type === 'bank') playBank(ev.combo)
    else {
      playBust()
      navigator.vibrate?.([30, 40, 30])
    }
    hud?.event(ev)
  }

  function addHeat(v: number) {
    heat += v
    if (heat < HEAT_GOAL[clearedCount]) return
    const h = HOTSPOTS[spotIdx]
    cleared[spotIdx] = true
    const bonus = CLEAR_BONUS[clearedCount]
    clearedCount++
    marks?.burst(spotPos, h.r)
    navigator.vibrate?.([20, 50, 40])
    if (clearedCount < HOTSPOTS.length) {
      score.bonus(bonus)
      playRoar(false)
      hud?.banner(`${h.name} 炸开了  +${fmt(bonus)}`)
      heat = 0
      const p = ctx.rides?.bike?.position ?? ctx.figure.position
      spotIdx = Math.max(0, nearestSpot(p.x, p.z))
      placeSpot()
      return
    }
    // 三段全炸开：剩下的秒数折分，留一点时间给彩纸
    const timeBonus = Math.ceil(Math.max(0, left)) * TIME_BONUS_PER_SEC
    score.bonus(bonus + timeBonus)
    playRoar(true)
    hud?.banner(`全场沸腾  +${fmt(bonus + timeBonus)}`)
    heat = HEAT_GOAL[HEAT_GOAL.length - 1]
    outro = OUTRO
  }

  function runStep(dt: number) {
    const rides = ctx.rides
    const own = onOwnBike(rides)
    const bike = own ? rides.bike : null
    if (bike) {
      lastBikePos.copy(bike.position)
      hasBikePos = true
    }
    offT = own ? 0 : offT + dt
    const pos = bike?.position ?? ctx.figure.position
    if (outro >= 0) {
      outro -= dt
      if (outro < 0) finish()
      return
    }
    left -= dt
    const h = HOTSPOTS[spotIdx]
    spotDist = Math.hypot(pos.x - h.x, pos.z - h.z)
    inside = spotDist <= h.r
    const tel = own ? rides.ebikeTelemetry : null
    if (tel) {
      const evs = score.step({
        dt,
        kmh: tel.kmh,
        maxKmh: tel.maxKmh,
        wheelie: tel.wheelie,
        leanRatio: tel.leanDangerRatio,
        burnoutLaunches: tel.burnoutLaunches,
        hornSeq: tel.hornSeq,
        crashed: tel.crashPhase !== 'none' || tel.bikeIsDown,
        inHotspot: inside,
      })
      for (const ev of evs) onEvent(ev)
      if (outro >= 0) return
    }
    const sec = Math.ceil(left)
    if (sec !== lastSec) {
      lastSec = sec
      if (sec <= 10 && sec > 0) playCount(false)
    }
    if (left <= 0 || offT > OFF_BIKE_END || Math.hypot(pos.x - CENTER.x, pos.z - CENTER.z) > AREA_RADIUS) finish()
  }

  /**
   * 这趟能领多少。服务端同一来源两笔要隔 `minGapMs`、每天有上限（按北京时间日），
   * 赶不上就这趟不发、战报写明原因；不排队补发（补发要跨刷新、跨账号保存，容易丢或发错人）。
   */
  function payable(amount: number): {pay: number; why: string} {
    const rule = REWARD_RULES['mission_errand:street_show']
    if (!rule) return {pay: 0, why: ''}
    const now = Date.now()
    const day = (at: number) => Math.floor((at + 8 * 3_600_000) / 86_400_000)
    let last = lastPaidAt
    let dayTotal = 0
    for (const tx of getActiveSaveSnapshot().economy.txHistoryRing) {
      if (!tx.idempotencyKey.startsWith('street_show:')) continue
      last = Math.max(last, tx.at)
      if (day(tx.at) === day(now)) dayTotal += tx.delta
    }
    const wait = (rule.minGapMs ?? 0) + 1500 - (now - last)
    if (wait > 0) return {pay: 0, why: `奖金隔 1 分钟才发一笔，${Math.ceil(wait / 1000)} 秒后再跑才有`}
    if (dayTotal + amount > rule.maxPerDay) return {pay: 0, why: '今天的炸街奖金已经领满'}
    return {pay: amount, why: ''}
  }

  function finish() {
    for (const ev of score.flush()) onEvent(ev)
    const final = score.score
    const tier = showTierIndex(final)
    const prize = tier >= 0 ? SHOW_TIERS[tier].reward : 0
    const {pay: reward, why} = prize > 0 ? payable(prize) : {pay: 0, why: ''}
    const newBest = recordStreetShow(final, modelId)
    const best = readStreetShow(getActiveSaveSnapshot().streetShow).best
    if (reward > 0) {
      lastPaidAt = Date.now()
      creditReward({
        source: 'mission_errand',
        refId: 'street_show',
        amount: reward,
        idempotencyKey: `street_show:${runId}`,
      })
    }
    playFinale(Math.max(0, tier))
    phase = 'result'
    resultMounted = onOwnBike(ctx.rides)
    inside = false
    marks?.spot(null)
    hud?.phase('result')
    if (document.pointerLockElement) document.exitPointerLock()
    const st = score.stats
    const next = tier < SHOW_TIERS.length - 1 ? SHOW_TIERS[tier + 1] : null
    const tierName = flexTier(flex).name
    const rows: [string, string][] = [
      ['最长翘头', st.longestWheelie > 0 ? `${st.longestWheelie.toFixed(1)} s` : '—'],
      ['原地弹射', `${st.launches} 次`],
      ['最高连击', `${st.bestCombo} 连`],
      ['炸开热点', `${clearedCount} / ${HOTSPOTS.length}`],
      ['改装加成', `×${mult.toFixed(2)} ${tierName}`],
      ['翻车', `${st.busts} 次`],
    ]
    let hint = ''
    if (next) hint = `离「${next.name}」还差 ${fmt(next.min - final)}${prize > 0 ? '' : '，到了才有奖金'}`
    if (why) hint = hint ? `${why}。${hint}` : why
    if (mult < 1.6 && tier < SHOW_TIERS.length - 1) hint += `${hint ? '。' : ''}回改装台加件，倍率还能往上提`
    const view: ResultView = {score: final, tier, best, newBest, reward, rows, next: hint}
    hud?.result(view, again, quit)
  }

  function again() {
    if (phase !== 'result') return
    const rides = ctx.rides
    if (onOwnBike(rides)) return toCount()
    const p = ctx.figure.position
    if (hasBikePos && Math.hypot(lastBikePos.x - p.x, lastBikePos.z - p.z) < 40) return toMount(lastBikePos)
    if (!deliver()) return quit()
  }

  function quit() {
    playModules.exit(module)
  }

  /** 把主力车送到店门口的交车位，进入取车阶段。 */
  function deliver(): boolean {
    const bay = getShop(MOD_GARAGE_SHOP_ID)?.deliveryBay
    if (!bay || !ctx.rides?.spawnPersonalBikeAtBay(MOD_GARAGE_SHOP_ID, vehicleId)) return false
    toMount(new THREE.Vector3(bay.x, bay.y, bay.z))
    return true
  }

  const module: PlayModule = {
    name: 'street-show',
    resources: {owner: 'module', renderer: 'main'},
    enter() {
      hud = createShowHud()
      marks = createShowMarks(ctx.scene)
      hasBikePos = false
    },
    fixedUpdate(dt) {
      if (!ctx.active) {
        playModules.exit(module)
        return
      }
      if (phase === 'mount') {
        mountT += dt
        if (onOwnBike(ctx.rides)) return toCount()
        const p = ctx.figure.position
        if (mountT > 120 || Math.hypot(p.x - startPos.x, p.z - startPos.z) > mountLeash) playModules.exit(module)
      } else if (phase === 'count') {
        countT -= dt
        const n = Math.ceil(countT)
        if (n !== countN && n > 0) {
          countN = n
          hud?.count(n)
          playCount(false)
        }
        if (countT <= 0) {
          hud?.count(0)
          playCount(true)
          phase = 'run'
          hud?.phase('run')
        }
      } else if (phase === 'run') runStep(dt)
      else if (phase === 'result') {
        const on = onOwnBike(ctx.rides)
        if (on && !resultMounted) quit()
        resultMounted = on
      }
    },
    update(dt) {
      if (!hud || !marks) return
      if (phase === 'run' || phase === 'count') {
        if (!spotGrounded) placeSpot()
        const h = HOTSPOTS[spotIdx]
        const p = ctx.rides?.bike?.position ?? ctx.figure.position
        ctx.camera.getWorldDirection(camDir)
        const dx = h.x - p.x
        const dz = h.z - p.z
        const bearing = Math.atan2(dx * -camDir.z + dz * camDir.x, dx * camDir.x + dz * camDir.z)
        const live = score.live
        hud.frame(
          {
            time: left,
            score: score.score,
            spots: cleared,
            spot: spotIdx,
            spotName: h.name,
            heat: heat / HEAT_GOAL[Math.min(clearedCount, HEAT_GOAL.length - 1)],
            inside,
            dist: spotDist,
            bearing,
            combo: score.combo,
            mult: comboMult(score.combo),
            pending: score.pending,
            window: score.window,
            live: live
              ? `${live.trick === 'wheelie' ? '翘头' : live.trick === 'lean' ? '压弯' : '拉满'} ${live.seconds.toFixed(1)} s`
              : '',
          },
          dt,
        )
      }
      marks.inside(phase === 'run' && inside)
      marks.update(dt)
      hud.update(dt)
    },
    dispose() {
      hud?.dispose()
      marks?.dispose()
      hud = null
      marks = null
      phase = 'mount'
    },
  }

  return {
    begin() {
      const veh = activeVehicle()
      if (!veh) {
        toast('先在改装台挑一台车')
        return
      }
      const rides = ctx.rides
      if (!rides) {
        toast('车还在路上，稍等再点出街')
        return
      }
      vehicleId = veh.id
      modelId = veh.modelId
      // 战报还开着又点出街：旧的一趟先收掉
      playModules.exit(module)
      playModules.enter(module, undefined)
      if (onOwnBike(rides)) return toCount()
      if (!deliver()) {
        playModules.exit(module)
        toast('门口停不下车，换个时候再来')
      }
    },
    get active() {
      return playModules.isActive('street-show')
    },
  }
}
