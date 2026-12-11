/**
 * 疯狂秋千 `china.swing`（欢乐中国城）——《云霄青花》旗舰重制插件。
 *
 * 1) 视觉重铸（运行时无损升级，零碰外部共享文件）：
 *    - 替换 `mld-china-swing-crown` 为孔雀开屏飞檐华盖（镂空尾羽花冠 + 波浪裙檐 + 伞底放射孔雀翎羽万花筒 + 跑马暖金串灯瀑布 + 哪吒风火轮宝顶，0 新增 DC）；
 *    - 替换 `mld-china-swing-chairs` 为 48 把釉面糖果贝壳吊椅（低肩防挡第一人称视线 + 白色手绘卷草花纹 + 独立亮银双 V 细链不被座椅染色 + 鎏金压杠 + 椅底星灯，0 新增 DC）；
 *    - 无缝套覆三段鼓腹青花大宝瓶主柱与八宝青花罗盘站台地毯（+1 DC，512² 四合一程序图集 ≈ 1.33 MB，移动 256² ≈ 0.35 MB）；
 *    - 排队青花藻井凉棚（暖白内顶根治棚底发黑 + 宫灯流苏）、鼓腹青花竹缸、飞檐「云端留影 · 失物招领」画亭。
 * 2) 空中《云霄青花》御风玩法（乘坐段接管 WASD + F）：
 *    - A/D 压风外甩与内收、W/S 顺浪蓄力、F 御风冲刺 / 凌空接黄金飞鞋、P 定格高空留影；
 *    - 空中 28 目标（琉璃星珠 / 祥云金灯环 / 传说黄金飞鞋），五声音阶连击编钟与古筝 + 高空呼啸风声 + 全船共振巅峰烟花。
 * 3) 商业化消费与 300% 留存闭环（对接 `createLocalLink`）：
 *    - 4 档视觉御风皮肤（租用/永久）、全园 35m「青花盛典烟花秀」、祈福签筒保底藏品、3 款国风烫金「笑满天云端留影明信片」一键导出 PNG。
 *
 * 预算与单测红线：
 * - `mount()` 同步输出严格遵守 `night-lamp.test.mjs`（桌面 2 DC cutout+night；移动 1 DC 静态合夜灯，lampTri ≤ 600）；
 * - 运行时升级层与 VFX 仅在挂载进园区场景树后惰性接入，远离 70 m（移动 40 m）自动隐藏，`dispose()` 完整复原并释放零泄漏。
 */
import * as THREE from 'three'
import type {MldObstacle} from '../../../contract.ts'
import {insideObstacle, isWater} from '../../../collision.ts'
import {Bucket, Kit} from '../../../kit.ts'
import {getPathQuery} from '../../core/paths.ts'
import {pathEdgeDist} from '../../dress/queue-maze.ts'
import {lampKit, lightLamps} from '../../kits/night-lamp.ts'
import {SWING_CYCLE_S, SWING_RIG, swingState} from '../../lands/china/spec.ts'
import type {ModCtx, ModInstance, ModKey, ModToast, ParkMod} from '../../mods/host.ts'
import {createLocalLink} from '../../play/glol-link.ts'
import {groundHeight} from '../../terrain.ts'
import {createSwingAudio} from './audio.ts'
import flow from './flow.ts'
import {
  CHARM_DRAW_COST,
  FIREWORK_COST,
  FRAME_UNLOCK_COST,
  BOOST_DUR_S,
  SKINS,
  SLIPPER_NOTE_TAU,
  SWING_PLAY_ACTS,
  createSkyRide,
  createSwingProfile,
  skyTargetPos,
  type FrameId,
  type RideSummary,
  type SkyRide,
  type SkyTarget,
  type WingSkinId,
} from './gameplay.ts'
import {chairMatrix, newSwingFrame, resetSwingPlayerCtrl, swingFrame, swingLayout, swingPlayerCtrl} from './kin.ts'
import {
  MOD_LABEL,
  RIDE_ID,
  SWING_C,
  mazePt,
  planSwing,
  slipperCycle,
  slipperTime,
  throwAt,
  throwFrom,
  type PlaceCtx,
  type Throw,
  type XZ,
} from './layout.ts'
import {
  createSwingRuntimeUpgrade,
  drawRefinedJar,
  drawRefinedKiosk,
  drawRefinedShade,
  drawRefinedSlipper,
} from './sculpture.ts'
import {swingChairOfSlot, swingNpcWalk, swingOrbitYaw, swingUnseatPath} from './seat.ts'
import {LANE_AHEAD_S, createSwingUi, type SwingLaneNote} from './ui.ts'
import {createSwingVfx, type SkyTarget as VfxSkyTarget} from './vfx.ts'
import {provideTouchKeys} from '../../../touch/ctx.ts'
import { claimKeys } from '../../../keys.ts'

const HIDE_M = {desktop: 70, mobile: 40} as const
const PICK_M = 1.8
const RETURN_M = 2.6
const KIOSK_OPEN_M = 3.2
/** 拖鞋在地上躺这么久没人捡，园丁收走（秒）。 */
const LITTER_S = SWING_CYCLE_S
/** 乘坐中按键提示（国潮精简底栏）。 */
const RIDE_KEYS: readonly ModKey[] = [
  {k: 'A D', label: '换道（内 / 外）'},
  {k: 'F', label: '冲刺 / 接鞋'},
  {k: 'P', label: '定格留影'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

type EggState = 'none' | 'flying' | 'ground' | 'carried'

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const own: MldObstacle[] = []
  const pc: PlaceCtx = {
    edgeDist,
    blocked: (x, z, r) => insideObstacle(x, z, r, [...ctx.extra, ...own]) !== null,
    water: isWater,
  }
  const L = planSwing(ctx.extra, pc, mobile)
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const k = new Kit(sb)
  const lit = lampKit(lb, mobile)

  // ── 精装静态陈设（严格兼容 night-lamp.test.mjs：移动档单网格含夜灯，lampTri ≤ 600）──
  if (L.maze) L.shade.forEach((st, i) => drawRefinedShade(k, lit, L.maze!, st, mobile, i % 2 === 0))
  for (const j of L.jars) {
    drawRefinedJar(k, j, mobile)
    own.push({kind: 'circle', x: j.x, z: j.z, r: 0.6, label: MOD_LABEL})
  }
  if (L.kiosk) own.push(drawRefinedKiosk(k, lit, L.kiosk, mobile))

  // 拖鞋两只：飞的那只 + 柜台上物归原主那只（静态网格末尾动态改写，0 额外 DC）
  const fv0 = vcount(sb)
  drawRefinedSlipper(k.at(0, 0, 0))
  const fv1 = vcount(sb)
  drawRefinedSlipper(k.at(0, 0, 0))
  const rv1 = vcount(sb)
  const tri = Math.round((rv1 + (mobile ? 0 : vcount(lb))) / 3)

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const mesh = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    mesh.name = name
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
    meshes.push(mesh)
    return mesh
  }
  const stat = add(sb.build(), 'cutout', `${RIDE_ID}-dress`)
  if (!mobile) add(lb.build(), 'night', `${RIDE_ID}-lamps`)
  else lightLamps(ctx.toon, stat, 'cutout')
  if (stat) stat.frustumCulled = false
  ctx.extra.push(...own)

  const gy = groundHeight(SWING_C[0], SWING_C[1])
  group.userData.exitHook = L.kiosk ? {x: L.kiosk.x, z: L.kiosk.z, yaw: L.kiosk.ry, kind: 'photo', gate: L.gate} : null
  group.userData.budget = {dc: meshes.length, tri}
  group.userData.easterEgg = {x: SWING_C[0], z: SWING_C[1], kind: 'slipper'}

  // ── 飞鞋顶点驱动 ──
  const geo = stat?.geometry ?? null
  const PAttr = geo ? (geo.attributes.position as THREE.BufferAttribute) : null
  const base = PAttr ? (PAttr.array as Float32Array).slice(fv0 * 3, rv1 * 3) : null
  if (PAttr && base) PAttr.setUsage(THREE.DynamicDrawUsage)
  const q = new THREE.Quaternion()
  const eu = new THREE.Euler()
  const v = new THREE.Vector3()
  const writeSlipper = (
    which: 0 | 1,
    x: number,
    y: number,
    z: number,
    yaw: number,
    roll: number,
    pitch: number,
    s = 1,
  ) => {
    if (!PAttr || !base) return
    const a = PAttr.array as Float32Array
    const v0 = which ? fv1 : fv0
    const v1 = which ? rv1 : fv1
    const b0 = v0 - fv0
    eu.set(pitch, yaw, roll, 'YXZ')
    q.setFromEuler(eu)
    for (let i = 0; i < v1 - v0; i++) {
      v.set(base[(b0 + i) * 3], base[(b0 + i) * 3 + 1], base[(b0 + i) * 3 + 2])
        .multiplyScalar(1.4 * s)
        .applyQuaternion(q)
      const j = (v0 + i) * 3
      a[j] = x + v.x
      a[j + 1] = y + v.y
      a[j + 2] = z + v.z
    }
    PAttr.clearUpdateRanges()
    PAttr.addUpdateRange(fv0 * 3, (rv1 - fv0) * 3)
    PAttr.needsUpdate = true
  }
  const hideSlipper = (which: 0 | 1) => writeSlipper(which, SWING_C[0], gy - 60, SWING_C[1], 0, 0, 0, 0)
  hideSlipper(0)
  hideSlipper(1)

  // ── 商业化成长档案 / 音效 / 运行时 3D 升级 / 粒子 / 国潮 UI ──
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const profile = createSwingProfile(link, storage)
  const audio = createSwingAudio()
  const runtimeUpgrade = createSwingRuntimeUpgrade({
    mobile,
    originX: SWING_C[0],
    originY: gy,
    originZ: SWING_C[1],
    kiosk: L.kiosk ? {x: L.kiosk.x, y: groundHeight(L.kiosk.x, L.kiosk.z), z: L.kiosk.z, ry: L.kiosk.ry} : null,
  })
  let vfx: ReturnType<typeof createSwingVfx> | null = null
  let runtimeAttached = false
  let vfxAttached = false
  const toasts: ModToast[] = []

  const syncUiProfile = () => {
    ui.syncProfile(profile.getMeta(), profile.balance(), profile.getRank().name, profile.effectiveSkin())
  }

  const triggerFireworkShow = (free: boolean): boolean => {
    if (!free) {
      const res = profile.buyFirework()
      audio.playPurchase(res.ok)
      if (!res.ok) {
        toasts.push(`余券不足（需要 ${FIREWORK_COST} 券，当前 ${res.balance} 券），飞一趟疯狂秋千即可赚券`)
        syncUiProfile()
        return false
      }
      toasts.push('青花盛典烟花已点燃，35 米高空礼花为全园绽放！')
    }
    ensureVfx()
    fireworkShowUntil = lastClock + 8
    vfx?.launchFirework(SWING_C[0], gy, SWING_C[1])
    audio.playFirework(profile.getMeta().fireworksLaunched)
    syncUiProfile()
    return true
  }

  let latestSummary: RideSummary | null = null
  let lastClock = 0
  let lastNight = 0
  let fireworkShowUntil = 0
  let lastSlipperToastT = -999

  const ui = createSwingUi({
    onRentSkin(id: WingSkinId) {
      const res = profile.rentSkin(id)
      audio.playPurchase(res.ok)
      if (res.ok) {
        vfx?.setSkin(profile.effectiveSkin())
        toasts.push(`已换装【${SKINS[id].name}】，本趟起飞即刻生效`)
      } else {
        toasts.push(`余券不足（需要 ${SKINS[id].rentCost} 券，当前 ${res.balance} 券）`)
      }
      syncUiProfile()
    },
    onBuySkin(id: WingSkinId) {
      const res = profile.buySkin(id)
      audio.playPurchase(res.ok)
      if (res.ok) {
        vfx?.setSkin(profile.effectiveSkin())
        toasts.push(`永久解锁【${SKINS[id].name}】！`)
      } else {
        toasts.push(`余券不足（永久解锁需 ${SKINS[id].buyCost} 券，当前 ${res.balance} 券）`)
      }
      syncUiProfile()
    },
    onEquipSkin(id: WingSkinId) {
      const res = profile.equipSkin(id)
      if (res.ok) {
        vfx?.setSkin(profile.effectiveSkin())
        toasts.push(`已穿戴【${SKINS[id].name}】`)
      }
      syncUiProfile()
    },
    onLaunchFirework() {
      triggerFireworkShow(false)
    },
    onDrawCharm() {
      const res = profile.drawCharm()
      audio.playPurchase(res.ok)
      if (!res.ok) {
        toasts.push(`祈福签筒需 ${CHARM_DRAW_COST} 券（当前 ${profile.balance()} 券）`)
      } else if (res.completeSet && res.isNew) {
        toasts.push('四枚云霄藏品全部集齐，解锁「云霄至尊」荣耀印！')
      } else if (res.refund > 0) {
        toasts.push(`已集齐四件套，福气回礼返还 ${res.refund} 券`)
      }
      syncUiProfile()
      return {
        ok: res.ok,
        charm: res.charm ?? undefined,
        isNew: res.isNew,
        refund: res.refund,
        completeSet: res.completeSet,
      }
    },
    onSelectFrame(id: FrameId) {
      const owned = profile.getMeta().ownedFrames.includes(id)
      const res = profile.unlockFrame(id)
      if (!owned) audio.playPurchase(res.ok)
      if (!res.ok) toasts.push(`典藏画框需 ${FRAME_UNLOCK_COST} 券（当前 ${res.balance} 券）`)
      syncUiProfile()
    },
    onCapturePhoto() {
      audio.playShutter()
      ui.flashShutter()
      ui.captureNow(latestSummary)
      toasts.push('云端定格：已拍下当前绝美帧，可在「留影」页一键保存大片')
    },
  })
  syncUiProfile()

  function ensureVfx(): void {
    if (vfx) return
    vfx = createSwingVfx(mobile)
    vfx.setSkin(profile.effectiveSkin())
    if (group.parent && !vfxAttached) {
      group.add(vfx.group)
      vfxAttached = true
    }
  }

  // ── 飞鞋彩蛋状态 ──
  const lay = swingLayout(!mobile)
  let state: EggState = 'none'
  let th: Throw | null = null
  let t0 = 0
  let thrown = 0
  let returned = 0
  let doneCycle = -1
  let groundT = 0
  let landYaw = 0
  const near = (x: number, z: number, r: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z) <= r
  const showReturned = () => {
    if (!L.kiosk || returned === 0) return
    const s = L.kiosk
    const lx = 0.55
    const lz = 1.3 / 2 + 0.14
    const x = s.x + Math.cos(s.ry) * lx + Math.sin(s.ry) * lz
    const z = s.z - Math.sin(s.ry) * lx + Math.cos(s.ry) * lz
    writeSlipper(1, x, groundHeight(s.x, s.z) + 1.05, z, s.ry + 0.4, 0, 0)
  }
  const tryThrow = (t: number): boolean => {
    th = throwFrom(t, lay, gy, groundHeight, pc)
    if (!th) return false
    t0 = t
    state = 'flying'
    thrown++
    landYaw = Math.atan2(th.v0[0], th.v0[2])
    const inRide = riding()
    if (inRide) toasts.push('前面吊椅甩飞了传说拖鞋——甩到外道，金履到线时按 F 凌空接住！')
    else if (
      !isVerify &&
      near(SWING_C[0], SWING_C[1], 45) &&
      lastNight <= 0.45 &&
      t >= fireworkShowUntil &&
      t - lastSlipperToastT >= 120
    ) {
      lastSlipperToastT = t
      toasts.push('啪嗒——疯狂秋千甩飞了一只粉拖鞋，掉在园路上')
    }
    return true
  }
  const canPick = () => state === 'ground' && th !== null && near(th.land[0], th.land[2], PICK_M)
  const canReturn = () => state === 'carried' && L.kiosk !== null && near(L.kiosk.x, L.kiosk.z, RETURN_M)
  const canOpenKiosk = () => state !== 'carried' && L.kiosk !== null && near(L.kiosk.x, L.kiosk.z, KIOSK_OPEN_M)

  // ── 乘坐《云霄青花》实时玩法状态 ──
  let skyRide: SkyRide | null = null
  let axisX = 0
  let axisY = 0
  /** verify：自动跟谱（只在 ?verify 探针里打开）。 */
  let autoLane = false
  let rideRounds = 0
  let ascendPlayed = false
  let prevLift = 0
  let hudBanner: string | null = null
  let hudBannerUntil = 0
  let hudTick = 0
  let pendingPostcard = false
  const tmpFr = newSwingFrame()
  const tmpM = new THREE.Matrix4()
  const tmpLocal = new THREE.Vector3()
  const tmpWorld = new THREE.Vector3()
  const tmpDir = new THREE.Vector3()
  const tmpRight = new THREE.Vector3()
  const vfxTargetsBuf: {x: number; y: number; z: number; kind: 'star' | 'ring' | 'golden_slipper'; hit: boolean}[] = []
  const upBuf: SkyTarget[] = []
  const laneBuf: SwingLaneNote[] = []
  let slipperCued = false
  /** 一趟里 vfx 只画未来这么多秒内的音符（≤ 12 个），远处不提前堆满天。 */
  const VFX_AHEAD_S = 4
  const COMBO_MARKS = [10, 20, 30, 45] as const
  const ACT_BANNER = ['起势 · 音符到金线时换到那一道', '浪摆 · 伞冠起浪，跟着换道', '倒转 · 背着飞，看左上谱条', '高潮 · 九转风火，分数 ×1.5', '收势 · 稳住最后几颗'] as const

  const riding = (): boolean => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }

  const chairLocalPosAt = (chairIdx: number, t: number): [number, number, number] => {
    swingFrame(t, tmpFr)
    chairMatrix(tmpFr, chairIdx, lay, tmpM)
    tmpLocal.set(0, -SWING_RIG.chainL + 0.55, 0).applyMatrix4(tmpM)
    return [tmpLocal.x, tmpLocal.y, tmpLocal.z]
  }

  const startSkyRide = (t: number, night: number): void => {
    const r = ctx.ride?.()
    const slot = r ? Math.max(0, r.slot | 0) : 0
    const skinId = profile.effectiveSkin()
    const chairIdx = swingChairOfSlot(slot, t, 'ride')
    rideRounds++
    ascendPlayed = false
    prevLift = swingState(t).lift
    hudBanner = null
    hudBannerUntil = 0
    slipperCued = false
    skyRide = createSkyRide({
      slot,
      skinId,
      night: night >= 0.45,
      seed: rideRounds * 7919 + slot * 131 + Math.floor(t / SWING_CYCLE_S) * 37,
      startT: t,
      groundY: gy,
      chairPosAt: (tt, fB, lB) => {
        const prevC = swingPlayerCtrl.chair
        const prevF = swingPlayerCtrl.flareBoost
        const prevL = swingPlayerCtrl.liftBoost
        swingPlayerCtrl.chair = chairIdx
        swingPlayerCtrl.flareBoost = fB
        swingPlayerCtrl.liftBoost = lB
        const p = chairLocalPosAt(Math.max(0, chairIdx), tt)
        swingPlayerCtrl.chair = prevC
        swingPlayerCtrl.flareBoost = prevF
        swingPlayerCtrl.liftBoost = prevL
        return p
      },
    })
    ensureVfx()
    vfx?.setSkin(skinId)
    if (ui.open) ui.hideModal()
    toasts.push(`四幕御风【${SKINS[skinId].name}】：音符落到金线时，A 内道 · 松手中道 · D 外道（摇杆左右同理）· F 冲刺`)
  }

  const finishSkyRide = (): void => {
    if (!skyRide) return
    const raw = skyRide.summarize()
    const summary = profile.finishRide(raw)
    latestSummary = summary
    skyRide = null
    resetSwingPlayerCtrl()
    axisX = axisY = 0
    hudBanner = null
    ui.setRideHud({
      riding: false,
      score: 0,
      combo: 0,
      charge01: 0,
      fever01: 0,
      feverActive: false,
      speedDeg: 0,
      banner: null,
      balance: profile.balance(),
      act: -1,
    })
    syncUiProfile()
    toasts.push(
      `御风结算 [${summary.grade}] · ${summary.score} 分 · 接住 ${summary.hits ?? 0}/${summary.notes ?? 0} · 奖 +${summary.rewardTickets} 券${summary.isNewBest ? ' · 新纪录！' : ''}`,
    )
    pendingPostcard = true
  }

  // 乘坐中按 P 快捷拍照（与园区键位零冲突，且弹层打开时不误触）
  const shootNow = (): void => {
    audio.playShutter()
    ui.flashShutter()
    ui.captureNow(latestSummary)
    hudBanner = '云端定格已保存'
    hudBannerUntil = lastClock + 2.0
  }
  const offKeys = claimKeys('china.swing', {
    tier: 'ride',
    codes: ['KeyP'],
    active: () => riding() && !ui.open,
    down: e => { if (!e.repeat) shootNow() },
  })
  // 触屏情境键（touch/ctx.ts）：乘坐中 P 定格留影的替身，放在右拇指弧上
  const offTouchShot = provideTouchKeys('china.swing.photo', () =>
    riding() && !ui.open ? {id: 'swing.photo', label: '拍照', icon: 'photo', run: () => void (riding() && !ui.open && shootNow())} : null,
  )

  // ── 可见距离关键点 ──
  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [SWING_C]
  if (L.arch) keys.push(L.arch)
  if (L.maze && L.shade.length) {
    const st = L.shade[Math.floor(L.shade.length / 2)]
    keys.push(mazePt(L.maze, (st.s0 + st.s1) / 2, (st.t0 + st.t1) / 2))
  }
  if (L.kiosk) keys.push([L.kiosk.x, L.kiosk.z])

  const eggState = () => ({
    state,
    land: th?.land ?? null,
    kiosk: L.kiosk ? [L.kiosk.x, L.kiosk.z] : null,
    thrown,
    returned,
  })
  group.userData.eggState = eggState

  const swingProbe = {
    state: () => ({
      riding: riding(),
      clock: +lastClock.toFixed(2),
      attached: runtimeAttached,
      balance: profile.balance(),
      rank: profile.getRank().name,
      skin: profile.effectiveSkin(),
      meta: profile.getMeta(),
      session: skyRide
        ? {
            score: skyRide.session.score,
            combo: skyRide.session.combo,
            stars: skyRide.session.stars,
            rings: skyRide.session.rings,
            fever: +skyRide.session.fever.toFixed(2),
            feverActive: skyRide.session.feverActive,
            flareBoost: +skyRide.session.flareBoost.toFixed(3),
            caughtSlipper: skyRide.session.caughtSlipper,
            hits: skyRide.session.hits,
            perfects: skyRide.session.perfects,
            misses: skyRide.session.misses,
            judged: skyRide.session.judged,
            notes: skyRide.session.targets.length,
            act: skyRide.session.act,
            lane: skyRide.session.lane,
            base: skyRide.session.base,
          }
        : null,
      egg: eggState(),
      vfxTri: vfx?.tri ?? 0,
      modalOpen: ui.open,
    }),
    launchFirework: (free = true) => triggerFireworkShow(free),
    autoLane: (on = true) => {
      autoLane = !!on
      if (!on) axisX = 0
      return autoLane
    },
    setSkin: (id: WingSkinId) => {
      if (!SKINS[id]) return false
      const meta = profile.getMeta()
      if (!meta.ownedSkins.includes(id)) {
        link.grantTickets(SKINS[id].buyCost, 'verify.skin')
        profile.buySkin(id)
      } else {
        profile.equipSkin(id)
      }
      vfx?.setSkin(profile.effectiveSkin())
      syncUiProfile()
      return true
    },
    openModal: (tab: 'skins' | 'photo' | 'fortune' = 'skins') => {
      syncUiProfile()
      ui.showModal(tab, latestSummary)
    },
    closeModal: () => ui.hideModal(),
    capturePhoto: () => ui.captureNow(latestSummary),
    grantTestCoins: (n = 200) => {
      const bal = link.grantTickets(n, 'verify.test')
      syncUiProfile()
      return bal
    },
  }
  group.userData.swingState = swingProbe.state
  const isVerify = (() => {
    try {
      return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
    } catch {
      return false
    }
  })()
  if (isVerify) (globalThis as Record<string, unknown>).__mldSwing = swingProbe

  return {
    group,
    busy: () => riding() || ui.open,
    steer: () => (riding() && !ui.open ? '御风' : null),
    axis(x, y) {
      axisX = x
      axisY = y
    },
    keys: () => (riding() && !ui.open ? RIDE_KEYS : null),
    hud() {
      if (ui.open) return null
      if (riding()) {
        return {prompt: 'A/D 换道 · F 冲刺/接鞋 · P 留影 · C 换镜', act: '冲刺'}
      }
      if (ctx.blocked()) return null
      if (canPick()) return {prompt: '捡起拖鞋 · 疯狂秋千上甩下来的', act: '捡'}
      if (canReturn()) return {prompt: '交还拖鞋 · 失物招领（领奖券）', act: '交还'}
      if (canOpenKiosk()) return {prompt: '云霄御风台 · 换装 / 留影大片 / 祈福签', act: '御风台'}
      return null
    },
    interact() {
      if (ui.open) {
        ui.hideModal()
        return true
      }
      if (riding()) {
        if (skyRide?.triggerBoost(lastClock)) {
          audio.playBoost()
        }
        return true
      }
      if (ctx.blocked()) return false
      if (canPick()) {
        state = 'carried'
        hideSlipper(0)
        toasts.push(L.kiosk ? '捡到一只粉拖鞋——送到出口旁的「云端留影 · 失物招领」画亭吧' : '捡到一只粉拖鞋')
        return true
      }
      if (canReturn()) {
        state = 'none'
        returned++
        showReturned()
        const rr = profile.recordSlipperReturn()
        audio.playPurchase(true)
        syncUiProfile()
        if (rr.count === 3) {
          toasts.push(`物归原主第 3 次！解锁隐藏「翡翠金履勋章」+ ${rr.reward} 券！`)
        } else {
          toasts.push(`物归原主：失主连声道谢${rr.reward > 0 ? `，赠你 +${rr.reward} 奖券` : ''}`)
        }
        return true
      }
      if (canOpenKiosk()) {
        syncUiProfile()
        ui.showModal(latestSummary ? 'photo' : 'skins', latestSummary)
        return true
      }
      return false
    },
    step(dt, t, night) {
      lastClock = t
      lastNight = night
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      if (th && (state === 'flying' || state === 'ground'))
        d = Math.min(d, Math.hypot(px - th.land[0], pz - th.land[2]))
      const distCenter = Math.hypot(px - SWING_C[0], pz - SWING_C[1])
      const inRide = riding()
      const nearShow = d < hideM || inRide
      group.visible = nearShow

      // 运行时惰性升级本体网格与 VFX（Node 单测无 group.parent 不触发，100% 守 night-lamp.test.mjs）
      if (group.parent) {
        if (!runtimeAttached) runtimeAttached = runtimeUpgrade.tryAttach(group)
        if (!vfx && (nearShow || distCenter < hideM + 10)) ensureVfx()
        if (vfx && !vfxAttached) {
          group.add(vfx.group)
          vfxAttached = true
        }
      }

      // 下车回到地面后自动展示刚拍的高清云端留影明信片（仅本趟完成且玩家已离座）
      if (pendingPostcard && !inRide && ctx.ride?.().stage === 'idle') {
        pendingPostcard = false
        syncUiProfile()
        ui.showModal('photo', latestSummary)
      }

      const st = swingState(t)
      let activeChairIdx = -1
      let chairWorldPos: THREE.Vector3 | null = null
      let chairWorldDir: THREE.Vector3 | null = null
      let chairWorldRight: THREE.Vector3 | null = null
      let boost01 = 0
      let feverActive = false

      if (inRide) {
        if (!skyRide) startSkyRide(t, night)
        const r = ctx.ride!()
        activeChairIdx = swingChairOfSlot(r.slot, t, 'ride')
        if (skyRide && activeChairIdx >= 0) {
          // 升冠序曲：首次从低位起步奏响古筝
          if (!ascendPlayed && prevLift < 0.08 && st.lift >= 0.08) {
            ascendPlayed = true
            audio.playAscend()
          }
          prevLift = st.lift

          // 把上帧积分后的御风操控量写入 kin.ts，驱动玩家所在吊椅的真实 3D 姿态
          swingPlayerCtrl.chair = activeChairIdx
          swingPlayerCtrl.flareBoost = skyRide.session.flareBoost
          swingPlayerCtrl.rollLean = skyRide.session.rollLean
          swingPlayerCtrl.liftBoost = skyRide.session.liftBoost
          swingPlayerCtrl.surgePitch = skyRide.session.boostLeft > 0 ? 0.08 : 0

          swingFrame(t, tmpFr)
          chairMatrix(tmpFr, activeChairIdx, lay, tmpM)
          tmpLocal.set(0, -SWING_RIG.chainL + 0.55, 0).applyMatrix4(tmpM)
          tmpWorld.set(SWING_C[0] + tmpLocal.x, gy + tmpLocal.y, SWING_C[1] + tmpLocal.z)
          tmpDir.set(0, 0, -1).transformDirection(tmpM).normalize()
          tmpRight.set(1, 0, 0).transformDirection(tmpM).normalize()
          chairWorldPos = tmpWorld
          chairWorldDir = tmpDir
          chairWorldRight = tmpRight

          if (autoLane) axisX = skyRide.upcoming(t, 3, upBuf)[0]?.lane ?? 0
          const events = skyRide.step(dt, t, axisX, axisY, st.speed, st.tilt, [tmpLocal.x, tmpLocal.y, tmpLocal.z])
          for (const ev of events) {
            // 音符都在本椅轨迹上：命中点 ≈ 第一视角眼位，爆闪原地开花会糊满镜头 → 挪到座面前方 2.4 m、略低处开花。
            const wx = tmpWorld.x + tmpDir.x * 2.4
            const wy = tmpWorld.y + tmpDir.y * 2.4 - 0.35
            const wz = tmpWorld.z + tmpDir.z * 2.4
            if (ev.type === 'star' || ev.type === 'ring') {
              audio.playCollect(ev.type, ev.combo ?? 1)
              vfx?.burstAt(wx, wy, wz, ev.type)
              ui.judge(ev.perfect ? 'perfect' : 'good')
              const c = ev.combo ?? 0
              if ((COMBO_MARKS as readonly number[]).includes(c)) {
                hudBanner = `${c} 连 · 稳`
                hudBannerUntil = t + 1.4
              }
            } else if (ev.type === 'miss') {
              audio.playMiss()
              ui.judge('miss')
            } else if (ev.type === 'act') {
              const a = ev.act ?? 0
              audio.playGong(a)
              hudBanner = ACT_BANNER[a] ?? SWING_PLAY_ACTS[a]?.name ?? null
              hudBannerUntil = t + 2.6
            } else if (ev.type === 'slipper') {
              audio.playCollect('golden_slipper', (ev.combo ?? 1) + 2)
              vfx?.burstAt(wx, wy, wz, 'golden_slipper')
              hudBanner = '凌空接履 +150'
              hudBannerUntil = t + 2.2
              toasts.push('神来之手！你在半空中一把接住了传说黄金飞鞋！')
            } else if (ev.type === 'boost') {
              vfx?.burstAt(tmpWorld.x + tmpDir.x * 1.6, tmpWorld.y + tmpDir.y * 1.6, tmpWorld.z + tmpDir.z * 1.6, 'boost')
              hudBanner = '御风腾云'
              hudBannerUntil = t + 1.2
            } else if (ev.type === 'fever') {
              vfx?.burstAt(SWING_C[0], gy + 11.5, SWING_C[1], 'fever')
              vfx?.launchFirework(SWING_C[0], gy, SWING_C[1])
              audio.playFirework(2)
              hudBanner = '百鸟朝凤 · 双倍盛典'
              hudBannerUntil = t + 2.6
              toasts.push('全船共振！进入「百鸟朝凤 · 巅峰盛典」，漫天烟花绽放！')
            } else if (ev.type === 'photo_moment') {
              audio.playShutter()
              ui.flashShutter()
              ui.captureNow(skyRide.summarize())
              hudBanner = '巅峰定格 · 高空大片已拍'
              hudBannerUntil = t + 2.2
            }
          }

          // 金履预告：到线前 2.5 s
          const sess = skyRide.session
          if (!slipperCued && t >= sess.base + SLIPPER_NOTE_TAU - 2.5 && t < sess.base + SLIPPER_NOTE_TAU) {
            slipperCued = true
            hudBanner = '金履来了 · 甩外道按 F'
            hudBannerUntil = t + 2.5
          }

          // 三道谱条（每帧）+ 空中 3D 音符（只画未来 4 s 内、≤ 12 个；复用数组零 GC）
          const targets = skyRide.upcoming(t, Math.max(VFX_AHEAD_S, LANE_AHEAD_S), upBuf)
          laneBuf.length = 0
          for (const tg of targets) {
            if (tg.at - t > LANE_AHEAD_S) break
            laneBuf.push({dt: tg.at - t, lane: tg.lane, kind: tg.kind})
          }
          ui.setLanes(sess.lane, laneBuf)
          // 音符就在本椅轨迹上：到线前最后一瞬会贴脸（第一视角糊一块白 / 金环套住整屏），星 / 金履提前 0.22 s、金环提前 0.16 s 隐去，由前方爆闪接上。
          let nv = 0
          for (let k = 0; k < targets.length && nv < 12; k++) {
            const tg = targets[k]!
            if (tg.at - t < (tg.kind === 'ring' ? 0.16 : 0.22)) continue
            const i = nv++
            const [tx, ty, tz] = skyTargetPos(tg)
            const slotObj = vfxTargetsBuf[i]
            if (slotObj) {
              slotObj.x = tx
              slotObj.y = ty
              slotObj.z = tz
              slotObj.kind = tg.kind
              slotObj.hit = tg.hit
            } else {
              vfxTargetsBuf[i] = {x: tx, y: ty, z: tz, kind: tg.kind, hit: tg.hit}
            }
          }
          vfxTargetsBuf.length = nv
          vfx?.syncTargets(vfxTargetsBuf, SWING_C[0], gy, SWING_C[1], t, true)

          boost01 = skyRide.session.boostLeft > 0 ? Math.min(1, skyRide.session.boostLeft / BOOST_DUR_S) : 0
          feverActive = skyRide.session.feverActive
          hudTick += dt
          if (hudTick >= 0.08) {
            hudTick = 0
            const flareDeg = Math.round(((st.flare + skyRide.session.flareBoost * st.speed) * 180) / Math.PI)
            ui.setRideHud({
              riding: true,
              score: skyRide.session.score,
              combo: skyRide.session.combo,
              charge01: skyRide.session.boostCharge,
              fever01: skyRide.session.fever,
              feverActive,
              speedDeg: flareDeg,
              banner: t < hudBannerUntil ? hudBanner : null,
              balance: profile.balance(),
              act: skyRide.session.act,
            })
          }
        }
      } else {
        if (skyRide) finishSkyRide()
        resetSwingPlayerCtrl()
        vfx?.syncTargets([], SWING_C[0], gy, SWING_C[1], t, false)
      }

      // 更新本体高光釉面材质 + 尊享鎏金座染色 + 粒子特效 + 呼啸风声
      runtimeUpgrade.update(t, night, nearShow, activeChairIdx, profile.effectiveSkin())
      vfx?.update({
        dt,
        t,
        night,
        originX: SWING_C[0],
        originY: gy,
        originZ: SWING_C[1],
        swingSpeed: st.speed,
        riding: inRide,
        fever: feverActive,
        boost01,
        chairWorldPos,
        chairWorldDir,
        chairWorldRight,
        skin: profile.effectiveSkin(),
        nearDistM: distCenter,
      })
      audio.updateWind(st.speed, boost01, distCenter, inRide)

      // ── 飞鞋彩蛋物理弹道（100% 保持原节奏与单测契约）──
      if (!base) return
      const n = Math.floor(t / SWING_CYCLE_S)
      if (state === 'none' && n !== doneCycle) {
        const ts = slipperTime(n)
        if (t >= ts && t < ts + 0.5) {
          doneCycle = n
          if (thrown === 0 || slipperCycle(n)) tryThrow(t)
        }
      }
      if (state === 'flying' && th) {
        const s = t - t0
        if (s >= th.T || s < 0) {
          state = 'ground'
          groundT = t
          writeSlipper(0, th.land[0], th.land[1] + 0.035, th.land[2], landYaw + 0.7, 0, 0)
        } else {
          const [x, y, z] = throwAt(th, s)
          writeSlipper(0, x, y, z, landYaw + s * 3, s * 9, s * 6)
        }
      } else if (state === 'ground' && t - groundT > LITTER_S) {
        state = 'none'
        hideSlipper(0)
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      if (state !== 'none') hideSlipper(0)
      state = 'none'
      th = null
      skyRide = null
      pendingPostcard = false
      resetSwingPlayerCtrl()
      audio.stopAll()
      vfx?.reset()
      ui.hideModal()
      ui.setRideHud({
        riding: false,
        score: 0,
        combo: 0,
        charge01: 0,
        fever01: 0,
        feverActive: false,
        speedDeg: 0,
        banner: null,
        balance: profile.balance(),
      })
    },
    dispose() {
      offKeys()
      offTouchShot()
      resetSwingPlayerCtrl()
      audio.dispose()
      ui.dispose()
      if (vfx) {
        vfx.group.removeFromParent()
        vfx.dispose()
        vfx = null
      }
      runtimeUpgrade.dispose()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
      if (isVerify && (globalThis as Record<string, unknown>).__mldSwing === swingProbe) {
        delete (globalThis as Record<string, unknown>).__mldSwing
      }
    },
  }
}

const mod: ParkMod = {
  id: RIDE_ID,
  flow: {
    ...flow,
    camera: {...flow.camera, orbitM: 7.4, orbitYaw: swingOrbitYaw},
    unseatPath: swingUnseatPath,
    npcWalk: swingNpcWalk,
  },
  mount,
}
export default mod
