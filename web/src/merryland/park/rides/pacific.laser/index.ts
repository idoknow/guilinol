/**
 * 镭射战船 `pacific.laser`（南太平洋）V3 旗舰重制插件。
 *
 * 视觉层（离站台 >70m / 移动 40m 整组隐藏，0 DC / 0△）：
 * - arena-mesh.ts（2 DC）：升级铜钉弧形浮桥、迎宾火炬柱、青铜试射激光仪（按 F 真的射出 29m 激光引爆火山共振环）、
 *   海战写真展架、环岛 8 尊雕塑图腾战绩柱、火山顶双层镂空太阳神青铜拱塔 + 三环交错自转火晶核 + 22m 沸腾冲天光柱。
 * - water-fx.ts（1 DC Shader）：熔岩翠玉火山泻湖动态水盘（多层波纹、碎金高光、程序焦散、拍岸白沫、GPU 8船 V 形尾浪与炮火落水电浆波）。
 * - fleet-mesh.ts（2 DC InstancedMesh）：12 艘（移动 10）高精鎏金武装战船装甲覆壳，100% 包覆原低模且驾驶井留空露出真人，
 *   支持 5 款涂装实时换装（平时停泊 0 号旗舰位即展示玩家所选涂装，所见即所得）。
 * - view.ts（2 DC，仅对战期可见）：双层高能激光（普攻 / 三叉散射 / 3.4×粗太阳神超载巨炮）、命中星芒、海面 4 种 3D 道具、
 *   海神金盾护罩、榜首 3D 悬浮鎏金王冠、4 级战术锁敌光轨 + 168 颗软光晕加色粒子池。
 *
 * 玩法与商业化闭环：
 * - battle.ts（36s 高燃三幕海战）：高速漂移手感 + F/空格/左键开炮 + Shift/右键涡轮冲刺撞晕 + Q/E 太阳神超载巨炮 +
 *   17.5s「火山沸腾·双倍狂暴」与火山核心集火引爆 + 4 种海面道具与赏金宝箱。
 * - catalog.ts（GlolPlayLink 真实奖券交易）：每日免费 +3 券冷启动、3 项单局战备/双倍赏金军令、5 款涂装直购与 8 抽保底海神盲盒、
 *   8 阶海王军衔与 5 枚荣誉勋章。
 * - audio.ts（WebAudio 纯合成电影音效，复用 park/audio/oneshot.ts）。
 * - hud.ts（零 AI 味笑满天珐琅航海仪 HUD + 单屏 3-Tab 船坞军械库 + 一键生成 1080×1440 小红书/抖音高清炫耀战报明信片）。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { WATER_Y } from '../../terrain.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { berthAngle, LASER_CAPACITY, LASER_FLEET, LASER_RADIUS, laserHelm } from './seat.ts'
import {
  BOOST_COOL,
  ISLAND_R,
  RANGE,
  VOLCANO_MAX_HP,
  aim,
  bgBoatAt,
  createBattle,
  FIRE_T,
  segCircle,
  type Battle,
} from './battle.ts'
import { createBattleView } from './view.ts'
import { createLaserArenaMesh, PHOTO_POS, SIGNAL_COLORS, SIGNAL_POS } from './arena-mesh.ts'
import { createLaserFleetMesh } from './fleet-mesh.ts'
import { createLaserWaterFx, type WaterBoatInput, type WaterImpactInput } from './water-fx.ts'
import { createLaserAudio } from './audio.ts'
import { createLaserStore, skinById, type SkinId } from './catalog.ts'
import { createLaserHud } from './hud.ts'
import flow, { onLaserDeck } from './flow.ts'
import { claimKeys, setRideHints } from '../../../keys.ts'

export const RIDE_ID = 'pacific.laser'
export const ACH_ID = 'merryland.laser.captain'
/** 乘坐中要轴时按键提示的动作词。 */
export const STEER_WORD = '开船'

const pool = MLD_SITES.laserPool
/** 玩法卡显示到本班乘坐第几秒（出港 1.5 s + 开战头几秒）。 */
const GUIDE_S = 8
const IMPACT_LIFE_S = 0.9

interface LiveImpact {
  x: number
  z: number
  age: number
  kind: number
}

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const store = createLaserStore(link, storage)
  const audio = createLaserAudio()

  // ── 3D 场景层装配 ──
  const arena = createLaserArenaMesh(ctx, pool.x, pool.z)
  const view = createBattleView(ctx, pool.x, pool.z)
  const water = createLaserWaterFx(ctx.tier, pool.x, pool.z)
  const fleetMesh = createLaserFleetMesh(ctx.tier, ctx.toon)

  const sceneFx = new THREE.Group()
  sceneFx.name = 'pacific.laser-fx-layer'
  sceneFx.add(water.mesh, fleetMesh.group, arena.auraMesh)

  const group = new THREE.Group()
  // children[0] = 静态实景雕塑（含末尾彩蛋灯珠）；children[1] = 对战特效层（平时隐藏）；children[2] = 泻湖+舰队+奇观光效
  group.add(arena.staticMesh)
  if (view.mesh) group.add(view.mesh)
  group.add(sceneFx)

  group.userData.exitHook = PHOTO_POS
  group.userData.easterEgg = { ...SIGNAL_POS, kind: 'target-salute' }
  group.userData.budget = {
    dc: 5, // 1 static + 1 water + 2 fleet + 1 aura
    tri: arena.triStatic + water.tri + fleetMesh.tri + arena.triAura,
    staticTri: arena.triStatic,
    waterTri: water.tri,
    fleetTri: fleetMesh.tri,
    auraTri: arena.triAura,
    battle: { dc: view.mesh ? 1 : 0, tri: view.tri, particleDc: view.mesh ? 1 : 0 },
  }

  let phase = 0
  let toast: string | null = null
  let currentSkin: SkinId = store.profile().equippedSkin

  const nearBeacon = () => !ctx.blocked() && Math.hypot(ctx.player.x - SIGNAL_POS.x, ctx.player.z - SIGNAL_POS.z) <= 2.2
  // 严格限定在镭射战船码头与南侧排队区范围内（z>=84.8 且距站台 <=11.5m），彻底避免在北侧过山车站区串场叠层
  const nearDock = () =>
    onLaserDeck(ctx.player.x, ctx.player.z, 2.5) || (Math.hypot(ctx.player.x - flow.stationBox.x, ctx.player.z - flow.stationBox.z) <= 11.5 && ctx.player.z >= 84.8)
  const visibility = () => {
    group.visible = Math.hypot(ctx.player.x - flow.stationBox.x, ctx.player.z - flow.stationBox.z) <= (mobile ? 65 : 105)
  }
  visibility()

  // ── V3 海战与视觉状态 ──
  const fleetCount = LASER_FLEET[ctx.tier]
  let battle: Battle | null = null
  let axisX = 0
  let axisY = 0
  let clock = 0
  let nightVal = 0
  let rounds = 0
  let last: { hits: number; rank: number; captain: boolean } | null = null
  let hitMark = 0
  let shake = 0
  let bannerText: string | null = null
  let bannerT = 0
  const impacts: LiveImpact[] = []
  const waterBoats: WaterBoatInput[] = Array.from({ length: LASER_CAPACITY }, () => ({ x: 0, z: 0, yaw: 0, speed: 0 }))
  const waterImpacts: WaterImpactInput[] = Array.from({ length: 4 }, () => ({ x: 99, z: 99, age: 1, kind: 0 }))

  const M = new THREE.Matrix4()
  const M2 = new THREE.Matrix4()

  const showBanner = (text: string, sec = 2.0) => {
    bannerText = text
    bannerT = sec
  }

  const pushImpact = (x: number, z: number, kind: number) => {
    impacts.push({ x, z, age: 0, kind })
    if (impacts.length > 4) impacts.shift()
  }

  const riding = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const queuedHere = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && (r.stage === 'queue' || r.stage === 'gate' || r.stage === 'load')
  }

  const fireNow = (): boolean => {
    if (!battle) return false
    const res = battle.fire()
    if (res === 'hit' || res === 'miss') {
      shake = Math.max(shake, 0.35)
    }
    return true
  }

  const boostNow = (): boolean => {
    if (!battle) return false
    if (battle.boost()) {
      shake = Math.max(shake, 0.45)
      return true
    }
    return false
  }

  const overdriveNow = (): boolean => {
    if (!battle) return false
    if (battle.overdrive()) {
      shake = Math.max(shake, 1.0)
      showBanner('超载巨炮！', 2.2)
      return true
    }
    return false
  }

  const captureWebglCanvas = (): HTMLCanvasElement | null => {
    if (typeof document === 'undefined') return null
    return document.querySelector<HTMLCanvasElement>('canvas')
  }

  const hud = createLaserHud({
    onFire: () => void fireNow(),
    onBoost: () => void boostNow(),
    onOverdrive: () => void overdriveNow(),
    onClaimDaily: () => {
      const r = store.claimDaily()
      if (r.ok) {
        audio.pickup('bounty')
        toast = `港口军饷 +${r.gained} 奖券`
      }
      return r
    },
    onToggleArm: key => {
      store.toggleArm(key)
      audio.pickup('core')
    },
    onEquipOrBuy: id => {
      const r = store.equipOrBuySkin(id)
      if (r.ok) {
        currentSkin = id
        const meta = skinById(id)
        audio.shopReveal(r.bought ? meta.rarity : 'classic')
        toast = r.bought ? `已解锁并换装 · ${meta.name}` : `已换装 · ${meta.name}`
      }
      return r
    },
    onDrawChest: () => {
      const r = store.drawChest()
      if (r.ok && r.skin) {
        audio.shopReveal(r.skin.rarity)
        if (r.isNew) {
          store.equipOrBuySkin(r.skin.id)
          currentSkin = r.skin.id
        }
        toast = r.isNew
          ? `海神宝箱开出 ${r.skin.name}！`
          : `海神宝箱 · ${r.skin.name} ★${r.star ?? 1}（返 ${r.duplicateRefund ?? 1} 券）`
      }
      return r
    },
    getProfile: () => store.profile(),
    getBalance: () => store.balance(),
    onSkinChanged: id => {
      currentSkin = id
    },
    captureCanvas: captureWebglCanvas,
  })

  // ── 键鼠扩展操控：一律经园区按键仲裁（keys.ts），不自挂 window keydown（宿主捕获阶段会吞键 → 死键 / 双响）。 ──
  /** 船坞面板能开：没在乘坐；排队 / 过闸 / 上座点（流程里 blocked 恒真，单独放行）或码头区自由走动时。 */
  const dockOpenable = () => !riding() && (queuedHere() || (!ctx.blocked() && (nearDock() || nearBeacon())))
  const keyOffs = [
    claimKeys(RIDE_ID, {
      tier: 'ride',
      codes: ['Space', 'ShiftLeft', 'ShiftRight', 'KeyQ', 'KeyE'],
      active: () => riding() && !!battle,
      down: e => {
        if (e.code === 'Space') fireNow()
        else if (e.code.startsWith('Shift')) boostNow()
        else if (!e.repeat) overdriveNow()
      },
    }),
    claimKeys(RIDE_ID, {
      tier: 'zone',
      codes: ['KeyB'],
      active: dockOpenable,
      dist: () => Math.hypot(ctx.player.x - flow.stationBox.x, ctx.player.z - flow.stationBox.z),
      down: e => {
        if (!e.repeat) hud.openArmory('loadout')
      },
    }),
    claimKeys(RIDE_ID, {
      tier: 'panel',
      active: () => hud.armoryOpen || hud.reportOpen,
      close: () => {
        if (hud.reportOpen) hud.closeReport()
        else hud.closeArmory()
      },
      down: e => {
        if (e.code === 'KeyB' && !e.repeat && hud.armoryOpen) {
          hud.closeArmory()
          return true
        }
        // 战报在靠岸时弹出：F 先收战报（不吞成死键），再按 F 离座
        if (e.code === 'KeyF' && !e.repeat && hud.reportOpen) {
          hud.closeReport()
          return true
        }
        return false
      },
    }),
  ]
  /** 乘坐中底栏换成开船提示（不再显示走路键）。 */
  const RIDE_HINTS = [
    { k: 'W A S D', label: '开船' },
    { k: '空格', label: '开炮' },
    { k: 'Shift', label: '冲刺' },
    { k: 'Q', label: '超载' },
  ] as const
  let hintsOn = false
  const syncHints = (on: boolean) => {
    if (on === hintsOn) return
    hintsOn = on
    setRideHints(RIDE_ID, on ? RIDE_HINTS : null)
  }

  const onPointerDown = (e: PointerEvent) => {
    if (!riding() || !battle || battle.phase() !== 'fight') return
    const target = e.target as Element | null
    if (!target) return
    if (!(target instanceof HTMLCanvasElement || target.closest('.mld-park__layer'))) return
    if (e.button === 0) fireNow()
    else if (e.button === 2) boostNow()
  }

  const onContextMenu = (e: MouseEvent) => {
    if (riding() && battle && battle.phase() === 'fight') e.preventDefault()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('contextmenu', onContextMenu)
  }

  /** 船体位姿（片区 laserPose 经 laserHelm 来问）：含压弯侧倾、加速抬头、冲刺微抬与开火/受击轻震；停稳精确归泊位。 */
  const helmPose = (i: number, out: THREE.Matrix4): boolean => {
    if (!battle) return false
    if (i >= LASER_CAPACITY) {
      const g = bgBoatAt(clock, i, fleetCount, battle.tight())
      out.makeRotationY(g.yaw)
      out.multiply(M.makeRotationX(0.018 * Math.sin(clock + i)))
      out.setPosition(pool.x + g.x, WATER_Y + 0.05 + 0.025 * Math.sin(2 * clock + i), pool.z + g.z)
      return true
    }
    const b = battle.boats[i]
    if (!b) return false
    const ph = battle.phase()
    const k =
      ph === 'still'
        ? 0
        : ph === 'home'
          ? 1 - (battle.T - battle.homeT) / Math.max(0.01, battle.arriveT - battle.homeT)
          : Math.min(1, battle.T / 1.5)
    const wob = b.wob * 0.14 * Math.sin(battle.T * 15 + i)
    const isMe = i === battle.slot
    const microShake = isMe && ph === 'fight' && shake > 0.01 ? Math.sin(clock * 55) * 0.025 * shake : 0
    const roll = wob + (ph === 'fight' ? b.roll * 0.65 : 0) + microShake
    const pitch = k * 0.018 * Math.sin(clock + i) + (ph === 'fight' ? b.pitch * 0.6 : 0)
    out.makeRotationY(b.yaw)
    out.multiply(M.makeRotationZ(roll))
    out.multiply(M2.makeRotationX(pitch))
    const lift = ph === 'fight' && b.boostT > 0 ? 0.05 : 0
    out.setPosition(pool.x + b.x, WATER_Y + 0.05 + lift + k * 0.025 * Math.sin(2 * clock + i), pool.z + b.z)
    return true
  }

  const endBattle = () => {
    if (!battle) return
    const res = battle.result()
    const sum = battle.summary()
    last = res
    const memento = store.settleBattle({
      hits: sum.hits,
      score: sum.score,
      rank: sum.rank,
      captain: sum.captain,
      grade: sum.grade,
      maxCombo: sum.maxCombo,
      overdriveHits: sum.overdriveHits,
      volcanoKills: sum.volcanoKills,
      bounties: sum.bounties,
      beatPct: sum.beatPct,
      bountyBet: sum.bountyBet,
    })
    if (res.captain) link.achievement(ACH_ID)
    audio.victory(res.rank, res.captain)
    toast = `命中 ${res.hits} · 第 ${res.rank} 名${res.captain ? ' · 舰长' : ''}${memento.reward > 0 ? ` · +${memento.reward}券` : ''}`
    battle = null
    if (laserHelm.pose === helmPose) laserHelm.pose = null
    view.hide()
    hud.setBattle(null)
    hud.showReport(memento)
    axisX = axisY = 0
    bannerText = null
    bannerT = 0
    shake = 0
    hitMark = 0
  }

  const steering = () => !!battle && riding() && (battle.phase() === 'launch' || battle.phase() === 'fight')

  const battleState = () => {
    const b = battle
    const me = b && b.slot >= 0 ? b.boats[b.slot] : null
    const prof = store.profile()
    return {
      on: !!b,
      rounds,
      T: b ? +b.T.toFixed(2) : 0,
      phase: b?.phase() ?? null,
      slot: b?.slot ?? -1,
      hits: b ? b.boats.map(x => x.hits) : null,
      rank: b && b.slot >= 0 ? b.rank(b.slot) : null,
      me: me
        ? {
            x: +me.x.toFixed(2),
            z: +me.z.toFixed(2),
            yaw: +me.yaw.toFixed(3),
            score: me.score,
            combo: me.combo,
            charge: Math.round(me.charge),
            boostCool: +me.boostCool.toFixed(2),
            tripleT: +me.tripleT.toFixed(2),
            shield: me.shield,
          }
        : null,
      boats: b ? b.boats.map(x => [+x.x.toFixed(2), +x.z.toFixed(2)]) : null,
      shots: b?.shots.length ?? 0,
      erupting: b?.erupting ?? false,
      volcanoHp: b?.volcanoHp ?? VOLCANO_MAX_HP,
      pickups: b?.pickups.length ?? 0,
      axis: [axisX, axisY],
      steer: steering(),
      last,
      visible: view.mesh?.visible ?? false,
      skin: currentSkin,
      balance: store.balance(),
      armoryOpen: hud.armoryOpen,
      reportOpen: hud.reportOpen,
      lastMemento: prof.lastMemento,
      budget: group.userData.budget.battle,
      totalBudget: {
        dc: group.userData.budget.dc + (view.mesh ? 2 : 0),
        tri: group.userData.budget.tri + view.tri,
      },
    }
  }
  group.userData.battleState = battleState

  const verify = (() => {
    try {
      return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
    } catch {
      return false
    }
  })()
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldLaser = {
      battleState,
      openArmory: (tab?: 'loadout' | 'skins' | 'profile') => hud.openArmory(tab),
      closeArmory: () => hud.closeArmory(),
      showLastReport: () => {
        const m = store.profile().lastMemento
        if (m) hud.showReport(m)
      },
      setSkin: (id: SkinId) => {
        currentSkin = id
      },
      triggerBeacon: () => {
        phase = (phase + 1) % SIGNAL_COLORS.length
        arena.triggerBeacon(phase, clock)
      },
      fire: fireNow,
      boost: boostNow,
      overdrive: overdriveNow,
      store,
    }
  }

  const updateIdleWaterBoats = () => {
    for (let i = 0; i < LASER_CAPACITY; i++) {
      const a = berthAngle(i)
      waterBoats[i] = {
        x: Math.sin(a) * LASER_RADIUS,
        z: Math.cos(a) * LASER_RADIUS,
        yaw: a + Math.PI / 2,
        speed: 0.12,
      }
    }
  }
  updateIdleWaterBoats()

  return {
    group,
    busy: riding,
    steer: () => (steering() ? STEER_WORD : null),
    axis(x, y) {
      axisX = x
      axisY = y
    },
    hud() {
      if (riding()) {
        const b = battle
        if (!b) return { prompt: '出港', act: '开炮' }
        const me = b.slot >= 0 ? b.boats[b.slot] : null
        const ph = b.phase()
        if (ph === 'launch') return { prompt: '出港 · 马上开战', act: '开炮' }
        if (ph === 'home' || ph === 'still') return { prompt: '回港', act: '开炮' }
        if (me && me.stun > 0) return { prompt: '被击中 · 稍等', act: '开炮' }
        if (me && me.charge >= 100) return { prompt: '超载满了', act: '超载' }
        if (b.erupting) return { prompt: '火山喷发 · 打它加分', act: '开炮' }
        return { prompt: '开炮打船得分', act: '开炮' }
      }
      return nearBeacon() ? { prompt: '镭射试炮仪', act: '试射' } : null
    },
    interact() {
      if (riding()) {
        fireNow()
        return true
      }
      if (!nearBeacon()) return false
      phase = (phase + 1) % SIGNAL_COLORS.length
      arena.triggerBeacon(phase, clock)
      audio.beacon(phase)
      toast = '靶岛亮起了同色回信。'
      return true
    },
    step(dt = 1 / 60, t = clock + dt, night = nightVal) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 1 / 60
      clock = Number.isFinite(t) ? t : clock + safeDt
      nightVal = Number.isFinite(night) ? night : 0
      visibility()

      // 衰减界面瞬态
      hitMark = Math.max(0, hitMark - safeDt * 3.4)
      shake = Math.max(0, shake - safeDt * 4.2)
      if (bannerT > 0) {
        bannerT = Math.max(0, bannerT - safeDt)
        if (bannerT <= 0) bannerText = null
      }
      for (let i = impacts.length - 1; i >= 0; i--) {
        impacts[i]!.age += safeDt / IMPACT_LIFE_S
        if (impacts[i]!.age >= 1) impacts.splice(i, 1)
      }

      const activeRide = riding()
      syncHints(activeRide)
      const meBoat = activeRide && battle && battle.slot >= 0 ? battle.boats[battle.slot] : null
      chaseYaw = meBoat ? meBoat.yaw + Math.PI : null
      if (activeRide) {
        if (!battle) {
          const r = ctx.ride!()
          hud.closeArmory()
          hud.closeReport()
          const consumed = store.consumeLoadoutForBattle()
          currentSkin = store.profile().equippedSkin
          battle = createBattle({
            slot: Math.max(0, Math.min(LASER_CAPACITY - 1, r.slot | 0)),
            fleet: fleetCount,
            seed: (rounds + 1) * 7919 + (r.slot | 0),
            loadout: {
              startOverdrive: consumed.startOverdrive,
              startTriple: consumed.startTriple,
              bountyBet: consumed.bountyBet,
            },
          })
          rounds++
          laserHelm.pose = helmPose
          if (consumed.spent > 0) {
            const tags: string[] = []
            if (consumed.bountyBet) tags.push('赏金令')
            if (consumed.startOverdrive) tags.push('开局满超载')
            if (consumed.startTriple) tags.push('三连发')
            showBanner(`加成生效 · ${tags.join(' + ')}`, 2.6)
          }
        }

        battle.step(safeDt, clock, steering() ? { x: axisX, y: axisY } : { x: 0, y: 0 })
        const events = battle.takeEvents()
        const me = battle.slot >= 0 ? battle.boats[battle.slot]! : null

        // 处理战局事件：音效 + 水面电浆冲击 + 高燃短横幅
        for (const ev of events) {
          if (ev.type === 'fire') {
            if (ev.boat === battle.slot) {
              audio.fire(me?.combo ?? 0, ev.kind === 'triple')
            } else if (me) {
              const other = battle.boats[ev.boat]
              if (other) audio.fire(0, ev.kind === 'triple', Math.hypot(other.x - me.x, other.z - me.z))
            }
          } else if (ev.type === 'hit') {
            const v = battle.boats[ev.victim]
            if (v) pushImpact(v.x, v.z, battle.erupting ? 1 : 0)
            if (ev.boat === battle.slot) {
              hitMark = 1
              audio.hit(me?.combo ?? 1, battle.erupting, true)
              if (me && me.combo >= 3) showBanner(`${me.combo} 连击！`, 1.4)
            }
          } else if (ev.type === 'gotHit' && ev.boat === battle.slot) {
            audio.gotHit()
            shake = Math.max(shake, 0.75)
          } else if (ev.type === 'shieldBreak') {
            const v = battle.boats[ev.boat]
            if (v) pushImpact(v.x, v.z, 0)
            if (ev.boat === battle.slot) {
              audio.shieldBreak()
              showBanner('护盾挡住了一炮', 1.6)
            }
          } else if (ev.type === 'boost' && ev.boat === battle.slot) {
            audio.boost()
          } else if (ev.type === 'overdrive') {
            const src = battle.boats[ev.boat]
            if (src) pushImpact(src.x + Math.sin(src.yaw) * 4, src.z + Math.cos(src.yaw) * 4, 1)
            if (ev.boat === battle.slot) {
              audio.overdrive()
              if (ev.hits > 0) hitMark = 1
            }
          } else if (ev.type === 'ram') {
            const v = battle.boats[ev.victim]
            if (v) pushImpact(v.x, v.z, 0)
            if (ev.boat === battle.slot) {
              hitMark = 1
              audio.hit(me?.combo ?? 2, true, true)
              showBanner('撞晕对手 +150', 1.5)
            }
          } else if (ev.type === 'pickup' && ev.boat === battle.slot) {
            audio.pickup(ev.kind)
            const msg =
              ev.kind === 'bounty'
                ? '赏金箱 +2 券'
                : ev.kind === 'triple'
                  ? '三连发 8 秒'
                  : ev.kind === 'shield'
                    ? '护盾 · 挡一炮'
                    : '超载能量 +45%'
            showBanner(msg, 1.8)
          } else if (ev.type === 'eruptStart') {
            audio.volcanoErupt()
            pushImpact(0, 0, 2)
            shake = Math.max(shake, 0.85)
            showBanner('火山喷发 · 得分翻倍 · 打火山！', 2.8)
          } else if (ev.type === 'volcanoHit') {
            pushImpact(0, 0, 2)
            if (ev.boat === battle.slot) {
              hitMark = 1
              audio.hit(me?.combo ?? 2, true, true)
            }
          } else if (ev.type === 'volcanoKill') {
            pushImpact(0, 0, 2)
            audio.volcanoKill()
            shake = 1.0
            if (ev.boat === battle.slot) showBanner('打爆火山 +600 · +2 券', 2.6)
            else showBanner('火山被别人打爆了', 2.0)
          }
        }

        // 更新对战 3D 特效与粒子
        view.update(battle, pool.x, pool.z, { dt: safeDt, t: clock, night: nightVal, skinId: currentSkin, events })

        // 更新实时作战珐琅 HUD
        if (me) {
          const look = battle.phase() === 'fight' ? aim(battle.boats, battle.slot) : { to: -1, dist: RANGE }
          const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw)
          const lockVolc =
            look.to < 0 &&
            battle.erupting &&
            battle.volcanoRespawn <= 0 &&
            segCircle(me.x, me.z, me.x + fx * RANGE, me.z + fz * RANGE, ISLAND_R) !== null
          hud.setBattle({
            active: true,
            phase: battle.phase(),
            timeLeft: Math.max(0, battle.homeT - battle.T),
            erupting: battle.erupting,
            volcanoHp: battle.volcanoHp,
            volcanoMaxHp: VOLCANO_MAX_HP,
            rank: battle.rank(battle.slot),
            hits: me.hits,
            score: me.score,
            combo: me.combo,
            charge: me.charge,
            boostReady: me.boostCool <= 0 && battle.phase() === 'fight' && me.stun <= 0,
            boostRatio: 1 - Math.max(0, Math.min(1, me.boostCool / BOOST_COOL)),
            tripleLeft: me.tripleT,
            shieldOn: me.shield > 0,
            locked: look.to >= 0 || lockVolc,
            targetDist: look.dist,
            hitFlash: me.hitFlash,
            hitMark,
            banner: bannerText,
            guide: battle.T < GUIDE_S,
          })
        }
        hud.setDockBadge({ visible: false, balance: store.balance(), skinName: skinById(currentSkin).name, armedCount: 0, dailyReady: false })

        // 组装 8 艘船实时速度喂给泻湖水盘 Shader
        for (let i = 0; i < LASER_CAPACITY; i++) {
          const b = battle.boats[i]!
          const spd = Math.hypot(Math.sin(b.yaw) * b.v + b.kx, Math.cos(b.yaw) * b.v + b.kz) / 4.4
          waterBoats[i] = { x: b.x, z: b.z, yaw: b.yaw, speed: b.boostT > 0 ? Math.max(1.55, spd) : spd }
        }
      } else {
        if (battle) endBattle()
        const prof = store.profile()
        const armedCount = (prof.armed.bountyBet ? 1 : 0) + (prof.armed.startOverdrive ? 1 : 0) + (prof.armed.startTriple ? 1 : 0)
        hud.setDockBadge({
          // 12-10 船坞签挪到右上小地图下（状态区，不挡底中 F 提示）：码头木台 / 排队 / 试炮仪附近即显示，和 B 键可用范围一致。
          visible: dockOpenable(),
          balance: store.balance(),
          skinName: skinById(currentSkin).name,
          armedCount,
          dailyReady: store.canClaimDaily(),
        })
        updateIdleWaterBoats()
      }

      // 仅在可视距离内逐帧更新泻湖 Shader、12 艘鎏金装甲舰队与太阳神祭坛光效！
      if (group.visible) {
        for (let i = 0; i < 4; i++) {
          const im = impacts[i]
          waterImpacts[i] = im ? { x: im.x, z: im.z, age: im.age, kind: im.kind } : { x: 99, z: 99, age: 1, kind: 0 }
        }
        water.update({
          t: clock,
          night: nightVal,
          erupt: battle ? battle.eruptK : 0,
          playerIdx: battle ? battle.slot : 0,
          accentHex: skinById(currentSkin).palette.glow,
          boats: waterBoats,
          impacts: waterImpacts,
        })
        fleetMesh.update({
          t: clock,
          night: nightVal,
          battle,
          poolX: pool.x,
          poolZ: pool.z,
          playerSlot: battle ? battle.slot : -1,
          playerSkin: currentSkin,
        })
        arena.update({
          t: clock,
          night: nightVal,
          battle,
          poolX: pool.x,
          poolZ: pool.z,
          playerSlot: battle ? battle.slot : -1,
        })
      }
    },
    takeToast() {
      const message = toast
      toast = null
      return message
    },
    reset() {
      phase = 0
      arena.setBeaconPhase(0)
      toast = null
      battle = null
      if (laserHelm.pose === helmPose) laserHelm.pose = null
      syncHints(false)
      view.hide()
      hud.setBattle(null)
      hud.closeArmory()
      hud.closeReport()
      impacts.length = 0
      bannerText = null
      bannerT = 0
      shake = 0
      hitMark = 0
    },
    dispose() {
      for (const off of keyOffs) off()
      chaseYaw = null
      syncHints(false)
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointerdown', onPointerDown)
        window.removeEventListener('contextmenu', onContextMenu)
      }
      if (laserHelm.pose === helmPose) laserHelm.pose = null
      arena.dispose()
      view.dispose()
      water.dispose()
      fleetMesh.dispose()
      hud.dispose()
      audio.dispose()
    },
  }
}

/** 跟拍吊臂角：本人船尾后方（同 player.yaw 口径：相机在眼位的 (sin, cos) 方向）；没开战 = null（座位后方）。 */
let chaseYaw: number | null = null
const mod: ParkMod = {
  id: RIDE_ID,
  // 12-10 默认跟拍（环绕）：第一视角下自家船贴脸成半透明糊块、看不到对手和火山；C 仍可切回第一视角。
  flow: { ...flow, camera: { ...flow.camera, mode: 'orbit', orbitM: 6.4, orbitYaw: () => chaseYaw } },
  mount,
}
export default mod
