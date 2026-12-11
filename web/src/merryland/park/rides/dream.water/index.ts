/**
 * 梦幻水世界 `dream.water` 旗舰升级插件（IDOK-644 · 琉璃潮汐水宫）。
 *
 * 严格 4 DC 合批架构：
 *   DC #1 architecture.ts  —— 雕塑级水宫静态精装包覆层（晶簇珊瑚叠瀑、树屋棕榈藤蔓、海贝纪念亭、双曲彩帆、8尊鎏金海豚、5座彩虹拱门、潮汐神坛）
 *   DC #2 water-shader.ts  —— 电影级四态自定义 GLSL 光学水体（戏水池焦散+Fresnel+3D冲击波、双滑道高速水膜、17m大水桶动态3D瀑布、海豚拱泉与水炮）
 *   DC #3 particles.ts     —— 光学水雾、自然低饱和双层折射彩虹弧、坐骑星砂尾迹与夜场深海荧光水露（Points 0△）
 *   DC #4 props-dynamic.ts —— 4款限定漂流坐骑实体、滑道珍珠/金海星/涡流环、同步翻桶水晶液位柱与夜场琉璃水母灯阵
 *
 * 核心玩法与商业留存闭环：
 *   - 乘坐中：《激流大冲关 · 潮汐冲浪赛》登塔节拍蓄能 → A/D 滑槽压弯吃珠连击 → F 涡流冲刺 → 踩点大水桶同频暴击 + 复古锯齿战绩票根；
 *   - 场外：北侧「潮汐神坛」踩踏板预约翻桶淋水（兼容 V1 全契约）+ 出口「海贝纪念亭」单屏复古珐琅「水宫秘宝台」（2券全园黄金潮汐双彩虹秀 / 3券黄金珍珠挑战赛 / 8·15·30券永久解锁限定坐骑）。
 */
import * as THREE from 'three'
import { waterBucketTip, WATER_BUCKET } from '../../life/ride-phase.ts'
import { groundHeight } from '../../terrain.ts'
import { createLocalLink, MLD_TICKET_STORAGE_KEY } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'
import { WATER_ANCHORS, WATER_PALETTE, WATER_SITE } from './palette.ts'
import { blueSlide, RIDE_SECONDS, WATER_CAPACITY, waterSurfHelm } from './seat.ts'
import {
  createWaterGame,
  createWaterStore,
  mountSpec,
  WATER_ECONOMY,
  type MountId,
  type SurfResult,
  type WaterGame,
} from './rules.ts'
import { createWaterAudio } from './audio.ts'
import { createWaterArchitecture } from './architecture.ts'
import { createWaterFluid } from './water-shader.ts'
import { createWaterParticles } from './particles.ts'
import { createWaterDynamicProps } from './props-dynamic.ts'
import { createWaterUI } from './ui.ts'

const RIDE_ID = 'dream.water'
const PAD_RADIUS_M = 1.65
const BOOTH_RADIUS_M = 2.35
const SHOP_LEAVE_M = 5.2
const HIDE_M = { desktop: 70, mobile: 40 } as const

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)
const modPos = (a: number, n: number): number => ((a % n) + n) % n

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const sx = WATER_SITE.x
  const sz = WATER_SITE.z
  const sy = groundHeight(sx, sz)
  const A = WATER_ANCHORS
  const wet = A.wetPad
  const photo = A.photo
  const poolX = sx + A.poolX
  const poolZ = sz + A.poolZ
  const poolY = sy + A.poolWaterY

  // ── 4 DC 视觉子系统构建 ──
  const arch = createWaterArchitecture(ctx)
  const fluid = createWaterFluid(mobile)
  const particles = createWaterParticles(mobile)
  const dyn = createWaterDynamicProps(ctx, mobile)

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  group.add(arch.mesh, fluid.mesh, particles.points, dyn.mesh)
  group.userData.exitHook = photo
  group.userData.easterEgg = { ...wet, kind: 'bucket-splash' }
  group.userData.budget = {
    dc: 4,
    tri: arch.triangles + fluid.triangles + dyn.triangles,
    arch: arch.triangles,
    fluid: fluid.triangles,
    dyn: dyn.triangles,
    particles: particles.count,
  }

  // ── 经济 / 持久化 / 音效 / UI ──
  const storage = browserStampStorage()
  const link = createLocalLink(storage, MLD_TICKET_STORAGE_KEY)
  const store = createWaterStore(storage, link)
  const audio = createWaterAudio()
  const toasts: ModToast[] = []

  let time = 0
  let lastNight = 0
  let armed = false
  let spraying = false
  let goldenShowLeft = 0
  let goldenShowBlend = 0
  let splashAge = 10
  let splashX = poolX
  let splashZ = poolZ
  let splashAmp = 0
  let rainbowLeft = 0
  let wasBucketHit = false
  let goldenPulseClock = 0

  // ── 乘坐冲浪态 ──
  let game: WaterGame | null = null
  let currentGoldenRun = false
  let currentMount: MountId = store.profile().equipped
  let rounds = 0
  let rideClock = 0
  let axisX = 0
  let forcedPreviewMount: MountId | null = null
  let shopAnchor: { x: number; z: number } | null = null
  let lastResult: SurfResult | null = null
  const tmpSlidePos = new THREE.Vector3()
  const slidePts = blueSlide(mobile)

  const sampleSlideWorld = (u: number, out: THREE.Vector3) => {
    const f = clamp(u, 0, 1) * (slidePts.length - 1)
    const i = Math.min(slidePts.length - 2, Math.floor(f))
    const a = slidePts[i]
    const b = slidePts[i + 1]
    const k = f - i
    return out.set(
      sx + a[0] + (b[0] - a[0]) * k,
      sy + a[1] + (b[1] - a[1]) * k + 0.65,
      sz + a[2] + (b[2] - a[2]) * k,
    )
  }

  const distToPool = () => Math.hypot(ctx.player.x - poolX, ctx.player.z - poolZ)

  const triggerPoolSplash = (x: number, z: number, amp: number, big: boolean, withRainbow: boolean) => {
    splashAge = 0
    splashX = x
    splashZ = z
    splashAmp = Math.max(splashAmp * 0.4, amp)
    if (withRainbow) rainbowLeft = Math.max(rainbowLeft, 7.0)
    particles.burst(x, poolY + 0.5, z, goldenShowBlend > 0.2 ? WATER_PALETTE.waterGoldGlow : WATER_PALETTE.waterFoam, big ? 22 : 12, big ? 4.2 : 2.8)
    audio.splash(big, distToPool())
  }

  const ui = createWaterUI({
    onBuyGoldenShow() {
      const r = store.buyGoldenShow()
      if (!r.ok) {
        toasts.push(`奖券不足 · 需 ${r.need} 券，当前 ${r.balance} 券`)
        return
      }
      goldenShowLeft = Math.max(goldenShowLeft, WATER_ECONOMY.goldenShowDuration)
      triggerPoolSplash(poolX, poolZ, 1.45, true, true)
      audio.coin()
      audio.goldenShow(distToPool())
      toasts.push(`黄金潮汐双彩虹秀盛放！奖券余 ${r.balance}`)
      ui.setShop(true, store, goldenShowLeft)
    },
    onBuyGoldenRun() {
      const r = store.buyGoldenRun()
      if (!r.ok) {
        toasts.push(`奖券不足 · 需 ${r.need} 券，当前 ${r.balance} 券`)
        return
      }
      if (r.alreadyArmed) {
        toasts.push('黄金珍珠挑战赛已备妥，下次入槽自动生效')
      } else {
        audio.coin()
        toasts.push(`已开启下局黄金珍珠挑战赛（奖券×2）· 余 ${r.balance}`)
      }
      ui.setShop(true, store, goldenShowLeft)
    },
    onSelectMount(id) {
      const r = store.buyOrEquipMount(id)
      const spec = mountSpec(id)
      if (!r.ok) {
        toasts.push(`奖券不足 · 解锁「${spec.name}」需 ${r.need} 券，余 ${r.balance}`)
        return
      }
      currentMount = id
      if (r.action === 'bought') {
        audio.coin()
        audio.unlock()
        particles.burst(wet.x, groundHeight(wet.x, wet.z) + 1.4, wet.z, spec.trailColor, 20, 3.6)
        toasts.push(`已永久解锁并换乘「${spec.name}」· 余 ${r.balance}`)
      } else {
        audio.charge(true)
        toasts.push(`已换乘「${spec.name}」`)
      }
      ui.setShop(true, store, goldenShowLeft)
    },
    onCloseShop() {
      shopAnchor = null
      ui.setShop(false, store, goldenShowLeft)
    },
    onCloseReceipt() {
      ui.setReceipt(null)
    },
  })

  const riding = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const nearPad = () => !ctx.blocked() && Math.hypot(ctx.player.x - wet.x, ctx.player.z - wet.z) <= PAD_RADIUS_M
  const nearBooth = () => !ctx.blocked() && Math.hypot(ctx.player.x - photo.x, ctx.player.z - photo.z) <= BOOTH_RADIUS_M

  const openShop = (anchorX: number, anchorZ: number) => {
    shopAnchor = { x: anchorX, z: anchorZ }
    ui.setReceipt(null)
    ui.setShop(true, store, goldenShowLeft)
  }

  const releaseHelm = () => {
    waterSurfHelm.active = false
    waterSurfHelm.lat = 0
    waterSurfHelm.roll = 0
    waterSurfHelm.boost = 0
    axisX = 0
  }

  const finishRide = () => {
    if (!game) return
    const res = game.result()
    lastResult = res
    const rec = store.recordRun(res)
    ui.setRideHud(null, false, currentMount)
    ui.setReceipt({
      result: res,
      ticketsEarned: rec.tickets,
      balance: rec.balance,
      newBest: rec.newBest,
      rankTitle: store.rankTitle(),
    })
    if (res.grade === 'SSS' || rec.newBest) audio.unlock()
    else audio.coin()
    const bonusTag = res.bucketSynced ? ' · 巨浪同频' : rec.newBest ? ' · 新纪录' : ''
    toasts.push(`冲浪 ${res.grade} 级 · ${res.score} 分 · 奖券 +${rec.tickets}${bonusTag}`)
    game = null
    currentGoldenRun = false
    rideClock = 0
    releaseHelm()
  }

  // ── ?verify 探针（供自动化截图与回归验收） ──
  const isVerify = (() => {
    try {
      return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
    } catch {
      return false
    }
  })()
  if (isVerify) {
    ;(globalThis as Record<string, unknown>).__mldWaterWorld = {
      state: () => ({
        budget: group.userData.budget,
        balance: store.balance(),
        profile: store.profile(),
        rankTitle: store.rankTitle(),
        goldenShowLeft: +goldenShowLeft.toFixed(2),
        rainbowLeft: +rainbowLeft.toFixed(2),
        night: +lastNight.toFixed(2),
        shopOpen: ui.shopOpen,
        receiptOpen: ui.receiptOpen,
        riding: riding(),
        game: game?.snapshot() ?? null,
        lastResult,
      }),
      triggerGoldenShow: (sec = WATER_ECONOMY.goldenShowDuration) => {
        goldenShowLeft = Math.max(0, sec)
        goldenShowBlend = sec > 0 ? 1 : 0
        rainbowLeft = Math.max(rainbowLeft, sec)
        triggerPoolSplash(poolX, poolZ, 1.45, true, true)
      },
      triggerSplash: () => {
        triggerPoolSplash(poolX, poolZ, 1.45, true, true)
      },
      previewMount: (id: MountId | null) => {
        forcedPreviewMount = id
        if (id) currentMount = id
      },
      openShop: (open: boolean) => {
        if (open) openShop(ctx.player.x, ctx.player.z)
        else {
          shopAnchor = null
          ui.setShop(false, store, goldenShowLeft)
        }
      },
      showSampleReceipt: () => {
        const sample: SurfResult = {
          score: 2680,
          maxCombo: 14,
          grade: 'SSS',
          rank: 1,
          bucketSynced: true,
          goldenRun: true,
          mount: currentMount,
          pickupsHit: 25,
          pickupsTotal: 30,
          board: [
            { name: '我', score: 2680, me: true },
            { name: '阿明', score: 2140, me: false },
            { name: '小琳', score: 1890, me: false },
            { name: '老周', score: 1620, me: false },
            { name: '朵朵', score: 1410, me: false },
          ],
        }
        ui.setShop(false, store, goldenShowLeft)
        ui.setReceipt({
          result: sample,
          ticketsEarned: 10,
          balance: store.balance(),
          newBest: true,
          rankTitle: '潮汐之王',
        })
      },
      grantTestTickets: (n: number) => link.grantTickets(n, 'merryland:dream.water:verify'),
    }
  }

  return {
    group,
    busy: () => riding() || ui.shopOpen,
    steer: () => {
      if (!riding() || !game) return null
      return game.snapshot().phase === 'slide' ? '压弯' : null
    },
    axis(x) {
      axisX = x
    },
    keys(): readonly ModKey[] | null {
      if (!riding() || !game) return null
      const ph = game.snapshot().phase
      if (ph === 'slide') {
        return [
          { k: 'A D', label: '槽内压弯' },
          { k: 'F', label: '涡流冲刺' },
          { k: 'C', label: '环绕看坐骑' },
          { k: 'R', label: '回正视角' },
        ]
      }
      if (ph === 'climb') {
        return [
          { k: 'F', label: '潮汐蓄能' },
          { k: 'C', label: '环绕看水宫' },
          { k: 'R', label: '回正视角' },
        ]
      }
      return null
    },
    hud(): ModHud | null {
      if (ui.shopOpen || ui.receiptOpen) return null
      if (riding() && game) {
        const s = game.snapshot()
        if (s.phase === 'climb') {
          const pct = Math.round(s.energy * 100)
          return {
            prompt: s.beatHot ? `节拍正好！按 F 潮汐蓄能 · ${pct}%` : `登塔按 F 潮汐蓄能 · ${pct}%`,
            act: '蓄能',
          }
        }
        if (s.phase === 'slide') {
          if (s.boostLeft > 0) return { prompt: `涡流狂飙中 · ${s.score} 分 · ×${Math.max(1, s.combo)}`, act: '冲刺' }
          if (s.energy >= 0.35) return { prompt: `A/D 压弯吃珠 · F 涡流冲刺 · ${s.score} 分`, act: '冲刺' }
          return { prompt: `A/D 压弯吃珠 · ${s.score} 分 · 连击 ${s.combo}`, act: '压弯' }
        }
        return { prompt: `落水冲关 ${s.score} 分 · 即将靠岸`, act: '冲浪' }
      }
      if (nearPad()) {
        const remain = Math.ceil((WATER_BUCKET.fill + WATER_BUCKET.cycle - modPos(time, WATER_BUCKET.cycle)) % WATER_BUCKET.cycle)
        return {
          prompt: armed ? `大水桶还有 ${remain} 秒翻倒 · 再按 F 开秘宝台` : 'F 踩潮汐踏板（连按开秘宝台）',
          act: armed ? '秘宝台' : '踩踏板',
        }
      }
      if (nearBooth()) {
        return {
          prompt: 'F 打开海贝纪念亭 · 水宫秘宝与坐骑图鉴',
          act: '秘宝台',
        }
      }
      return null
    },
    interact(): boolean {
      if (ui.shopOpen) {
        shopAnchor = null
        ui.setShop(false, store, goldenShowLeft)
        return true
      }
      if (ui.receiptOpen) {
        ui.setReceipt(null)
        return true
      }
      if (riding() && game) {
        const p = game.pulse()
        if (p.kind === 'charge') {
          audio.charge(Boolean(p.perfect))
          if (p.perfect) toasts.push('潮汐合拍 · 涡流能量大涨！')
        } else if (p.kind === 'boost') {
          audio.boost()
          const lv = waterSurfHelm.live
          particles.burst(lv.worldPos.x, lv.worldPos.y - 0.5, lv.worldPos.z, mountSpec(currentMount).trailColor, 14, 3.4)
          toasts.push('涡流喷射爆发 · 吸珠×1.75！')
        }
        return true
      }
      if (nearPad()) {
        if (!armed) {
          armed = true
          audio.charge(false, 1)
          return true
        }
        openShop(wet.x, wet.z)
        return true
      }
      if (nearBooth()) {
        openShop(photo.x, photo.z)
        return true
      }
      return false
    },
    step(dt: number, t: number, night = 0) {
      const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0
      time = t
      lastNight = Number.isFinite(night) ? clamp(night, 0, 1) : 0
      const rideNow = riding()
      const dist = Math.hypot(ctx.player.x - sx, ctx.player.z - sz)
      group.visible = rideNow || dist < HIDE_M[ctx.tier]

      // 离开秘宝台过远自动收起
      if (ui.shopOpen && shopAnchor && Math.hypot(ctx.player.x - shopAnchor.x, ctx.player.z - shopAnchor.z) > SHOP_LEAVE_M) {
        shopAnchor = null
        ui.setShop(false, store, goldenShowLeft)
      }
      if (!nearPad()) armed = false

      // 大水桶 30 秒周期相位
      const cycleT = modPos(t, WATER_BUCKET.cycle)
      const bucketFill = clamp(cycleT / WATER_BUCKET.fill, 0, 1)
      const pouring = waterBucketTip(t) > Math.PI / 3
      if (!pouring) spraying = false
      if (armed && pouring) {
        spraying = true
        armed = false
        const gift = store.claimFirstSplash()
        if (gift > 0) {
          audio.coin()
          toasts.push(`哗——被大水桶浇了个透！首次清凉礼 +${gift} 奖券`)
        } else {
          toasts.push('哗——被大水桶浇了个透！')
        }
        audio.splash(false, 1.5)
      }

      // 黄金潮汐双彩虹秀倒计时
      if (goldenShowLeft > 0) {
        goldenShowLeft = Math.max(0, goldenShowLeft - safeDt)
        goldenShowBlend = clamp(goldenShowBlend + safeDt * 1.8, 0, 1)
        goldenPulseClock += safeDt
        if (goldenPulseClock >= 2.2) {
          goldenPulseClock = 0
          splashAge = 0
          splashX = poolX
          splashZ = poolZ
          splashAmp = 1.15
        }
        if (ui.shopOpen) ui.setShop(true, store, goldenShowLeft)
      } else {
        goldenShowBlend = Math.max(0, goldenShowBlend - safeDt * 0.9)
        goldenPulseClock = 0
      }

      // 大水桶 17m 瀑布撞击戏水池瞬间
      const bucketHitNow = cycleT >= 25.35 && cycleT < 26.8
      if (bucketHitNow && !wasBucketHit) {
        triggerPoolSplash(poolX, poolZ, 1.38, true, true)
      }
      wasBucketHit = bucketHitNow

      if (splashAge < 10) splashAge += safeDt
      if (rainbowLeft > 0) rainbowLeft = Math.max(0, rainbowLeft - safeDt)

      // ── 乘坐冲浪玩法步进 ──
      if (rideNow) {
        if (ui.shopOpen) {
          shopAnchor = null
          ui.setShop(false, store, goldenShowLeft)
        }
        if (ui.receiptOpen) ui.setReceipt(null)
        if (!game) {
          const r = ctx.ride!()
          const slot = ((r.slot | 0) % WATER_CAPACITY + WATER_CAPACITY) % WATER_CAPACITY
          currentMount = store.profile().equipped
          currentGoldenRun = store.consumeGoldenRun()
          rounds++
          rideClock = 0
          game = createWaterGame({
            seed: rounds * 9973 + slot * 131 + 2026,
            slot,
            mount: currentMount,
            goldenRun: currentGoldenRun,
          })
          waterSurfHelm.active = true
          if (currentGoldenRun) toasts.push('黄金珍珠挑战赛启动 · 满涡流 · 奖券×2！')
        }
        rideClock += safeDt
        const r = ctx.ride!()
        const slot = ((r.slot | 0) % WATER_CAPACITY + WATER_CAPACITY) % WATER_CAPACITY
        // 若 waterSeat 本帧尚未更新 live.routeT（如首帧或测试），按同公式推导
        const liveT = waterSurfHelm.live.inRide ? waterSurfHelm.live.routeT : (6 * slot) / (WATER_CAPACITY - 1) + Math.min(RIDE_SECONDS, rideClock)
        const evs = game.step(safeDt, liveT, axisX, pouring || goldenShowBlend > 0.2)
        const snap = game.snapshot()
        waterSurfHelm.lat = snap.lat
        waterSurfHelm.roll = snap.roll
        waterSurfHelm.boost = snap.boostLeft > 0 ? 1 : 0

        for (const ev of evs) {
          if (ev.type === 'pickup') {
            audio.pickup(ev.combo, ev.kind)
            const hitPos = waterSurfHelm.live.onSlide ? waterSurfHelm.live.worldPos : sampleSlideWorld(snap.slideU, tmpSlidePos)
            const fxColor =
              ev.kind === 'star' || ev.kind === 'goldPearl'
                ? WATER_PALETTE.waterGoldGlow
                : ev.kind === 'ring'
                  ? WATER_PALETTE.jellyCyan
                  : WATER_PALETTE.waterFoam
            particles.burst(hitPos.x, hitPos.y - 0.25, hitPos.z, fxColor, ev.kind === 'pearl' ? 8 : 16, ev.kind === 'pearl' ? 2.4 : 3.8)
            if (ev.kind === 'ring') toasts.push('穿越涡流光环 · 能量大涨！')
          } else if (ev.type === 'splash') {
            triggerPoolSplash(poolX, poolZ, ev.bucketSync ? 1.6 : 1.15, true, ev.bucketSync)
            if (ev.bucketSync) {
              audio.unlock()
              toasts.push('天降洪福 · 巨浪同频暴击 +500 分！')
            }
          }
        }
        ui.setRideHud(snap, currentGoldenRun, currentMount)
      } else if (game) {
        finishRide()
      }

      if (!group.visible) return

      // ── 同步更新 DC #2（光学水体）、DC #3（粒子/彩虹）、DC #4（坐骑/水珠/水母/液位柱）──
      const bucketFront = goldenShowBlend > 0.15 ? 1.35 : clamp((cycleT - 24.65) / 0.85, 0, 1.35)
      const bucketTail = goldenShowBlend > 0.15 ? 0.0 : clamp((cycleT - 26.25) / 0.9, 0, 1.35)
      fluid.update({
        time: t,
        night: lastNight,
        bucketFront,
        bucketTail,
        splashAge,
        splashX,
        splashZ,
        splashAmp,
        goldenShow: goldenShowBlend,
        boost: waterSurfHelm.boost,
        padSpray: spraying || goldenShowBlend > 0.15 ? 1 : 0,
      })

      const snap = game?.snapshot() ?? null
      const activeMount = forcedPreviewMount ?? (rideNow ? currentMount : store.profile().equipped)
      const ridingSlide = rideNow && snap?.phase === 'slide'
      const playerPos = waterSurfHelm.live.worldPos
      particles.update({
        dt: safeDt,
        time: t,
        night: lastNight,
        bucketPouring: pouring || goldenShowBlend > 0.2,
        rainbowAlpha: clamp(rainbowLeft / 1.5, 0, 1) * clamp(rainbowLeft, 0, 1),
        goldenShow: goldenShowBlend,
        ridingSlide,
        playerX: playerPos.x,
        playerY: playerPos.y,
        playerZ: playerPos.z,
        boost: waterSurfHelm.boost,
        trailColor: mountSpec(activeMount).trailColor,
        padSpraying: spraying || goldenShowBlend > 0.25,
      })

      dyn.update({
        time: t,
        night: lastNight,
        bucketFill: goldenShowBlend > 0.1 ? 1 : bucketFill,
        goldenShow: goldenShowBlend,
        game: snap,
        mount: activeMount,
        showMount: Boolean(rideNow && snap && (snap.phase === 'slide' || snap.phase === 'splash')),
        previewMount: Boolean(forcedPreviewMount || ui.shopOpen || nearPad() || nearBooth()),
        playerPos: waterSurfHelm.live.worldPos,
        playerFwd: waterSurfHelm.live.worldFwd,
        playerRight: waterSurfHelm.live.worldRight,
        roll: waterSurfHelm.roll,
        boost: waterSurfHelm.boost,
      })
    },
    takeToast(): ModToast | null {
      return toasts.shift() ?? null
    },
    reset() {
      armed = false
      spraying = false
      goldenShowLeft = 0
      goldenShowBlend = 0
      rainbowLeft = 0
      splashAge = 10
      splashAmp = 0
      wasBucketHit = false
      game = null
      currentGoldenRun = false
      shopAnchor = null
      forcedPreviewMount = null
      toasts.length = 0
      releaseHelm()
      ui.setRideHud(null, false, currentMount)
      ui.setReceipt(null)
      ui.setShop(false, store, 0)
    },
    dispose() {
      releaseHelm()
      arch.dispose()
      fluid.dispose()
      particles.dispose()
      dyn.dispose()
      audio.dispose()
      ui.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
