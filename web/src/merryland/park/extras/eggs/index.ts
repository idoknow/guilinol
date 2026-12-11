/**
 * 额外项目 · 园区小惊喜合集（extra.eggs）：全园公共彩蛋，一个插件管五个。
 *
 *   1 吉祥物偶遇   皮索在园路巡游，走近 F 击掌、再 F 合影（mascot.ts）
 *   2 钟楼整点     园区时钟整点敲钟、机关小人滑出转圈；楼脚 F 自己敲一下（clock.ts）
 *   3 锦鲤喂食     中华区湖岸小木台，投食机前 F 抛鱼食，锦鲤聚过来抢食（koi.ts）
 *   4 夜场烟花     夜深时中央湖心每 14 秒放一轮，加色点精灵 +1 DC、0 △，白天不画（fireworks.ts）
 *   5 隐藏印章     三个角落各一座小石印台，F 盖印报进度、指下一枚，集齐给奖券（seals.ts）
 *
 * 第二批（V2）：
 *   6 鸽群         中华城门西侧广场，跑过去一哄而起、盘一圈落回原处；走过不惊（pigeons.ts）
 *   7 糖果灯杆     梦幻主路一排糖果灯，夜里走过由近及远依次亮、再依次熄；白天不触发（lamps.ts）
 *   8 气球小贩     园里现成的气球车 / 小贩前 F 买一个，飘在头顶跟着走，一人一个（balloon.ts）
 *   9 绣球砸中     抢绣球没开局时彩楼偶尔失手，绣球飞到场边路人或你身边，F 接住奖券 +1（stray.ts）
 *  10 套圈大奖     一局三个圈都套最远柱：铜锣自敲三下、头奖棕熊栽下架滚到柜台前（jackpot.ts）
 *
 * 声音（audio.ts，走 park/audio/oneshot.ts 一次性音效口），每个瞬间只一声、与画面关键帧同帧：
 *   第一批：钟锤砸上钟身「当」（整点几点敲几下，楼脚 F 自敲一下）、烟花出水哨音 + 散开炸响（按距离 / 343 m/s 晚到）、
 *           击掌「啪」（彩纸同帧）、合影快门、头粒鱼食落水「扑通」+ 头条锦鲤咬饵水花、印面贴纸「咚」；
 *   第二批：锣三下与小锤砸面同帧；鸽群起飞扑翅、糖果灯亮一声「叮」、买到气球「吱」、绣球落地「噗」。
 *
 * 全部场景件进一份 CPU 合批网格（batch.ts）= 1 DC，只排入玩家显示半径内的件；烟花单独一组点精灵（夜里 +1 DC）；
 * 糖果灯亮着的灯球单独一份夜灯合批（独立夜灯材质，只在亮灯那几秒 +1 DC）。
 * 点位与规则见 logic.ts / PLAN.md。
 */
import * as THREE from 'three'
import type { ModCtx, ModInstance, ModToast, ParkMod } from '../../mods/host.ts'
import { Batch } from './batch.ts'
import { createMascotEgg, type EggPlayer } from './mascot.ts'
import { registerExtraMascot, unregisterExtraMascot } from '../../life/mascot.ts'
import { createClockEgg } from './clock.ts'
import { createKoiEgg } from './koi.ts'
import { createFireworksEgg } from './fireworks.ts'
import { createSealsEgg } from './seals.ts'
import { createPigeonsEgg } from './pigeons.ts'
import { createLampsEgg } from './lamps.ts'
import { createBalloonEgg, type BalloonPlayer } from './balloon.ts'
import {
  BALLOON_BY_ID,
  BALLOON_CATALOG,
  FLOAT_MIN_BALLOONS,
  MAX_BOUQUET,
  TIER_INFO,
  WISH_PRESETS,
  effectiveBalloonPrice,
  leadBalloon,
  loadBalloonCollection,
  saveBalloonCollection,
  type BalloonCatalogItem,
} from './balloon-catalog.ts'
import { createBalloonShopUi } from './balloon-shop-ui.ts'
import { createWearSystem } from './wear.ts'
import { makeWishEvent, wishBlock, wishBus, wishTicketRequest } from './balloon-wish.ts'
import { requestTicket } from '../../../photo/ticket-api.ts'
import { provideTouchKeys } from '../../../touch/ctx.ts'
import { createAmbientLife, LUCKY_TREES, type LuckyTreeSpot } from '../../flora/ambient-life.ts'
import { createOsmanthus } from './osmanthus/index.ts'
import { createEggLedger, waitText, type EggQuote } from './osmanthus/claims.ts'
import { getIdentity } from '../../../../lib/identity.ts'
import { MLD_PARK_Y } from '../../../contract.ts'
import { createStrayEgg } from './stray.ts'
import { createJackpotEgg } from './jackpot.ts'
import { createEggSound } from './audio.ts'
import { CHIME, EGG2_SPOTS, EGG_SHOW_M, EGG_SPOTS, FIREWORK, LAMP, REACH_M, STRAY, faceYaw } from './logic.ts'
import { env } from '../../../../look/time'
import { browserStampStorage } from '../../play/stamps.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { GAME_ME } from '../../play/games/host.ts'
import { ringTap } from '../../play/games/ringtoss/view.ts'

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

function mount(ctx: ModCtx): ModInstance {
  const tier = ctx.tier === 'mobile' ? 'mobile' : 'desktop'
  const showM = EGG_SHOW_M[tier]
  const player = ctx.player as unknown as EggPlayer
  const group = new THREE.Group()
  group.name = 'mod:extra.eggs'
  const batch = new Batch()
  const sound = createEggSound({ trace: verify })

  // 吉祥物家在入园主路（钟楼前），一进园就容易撞见。
  let balloonRef: { readonly state: { readonly has: boolean } } | null = null
  const mascot = createMascotEgg({
    toon: ctx.toon,
    tier,
    player,
    paths: ctx.paths,
    blocked: ctx.blocked,
    hasBalloon: () => !!balloonRef?.state.has,
    seed: 0x5eed,
    home: { x: EGG_SPOTS.clock.x - 8, z: EGG_SPOTS.clock.z + 6 },
    sound,
  })
  group.add(mascot.root)

  /** 朝最近园路的 rotation.y（局部 +z 朝路）。 */
  const facePath = (x: number, z: number, fallback = 0) => {
    const hit = ctx.paths?.nearest(x, z, 40)
    if (!hit || !ctx.paths) return fallback
    const p = ctx.paths.pointAt(hit.edge, hit.s)
    return faceYaw(p.x - x, p.z - z)
  }

  const clockRy = facePath(EGG_SPOTS.clock.x, EGG_SPOTS.clock.z)
  const clock = createClockEgg(batch, { ...EGG_SPOTS.clock, ry: clockRy, tier, extra: ctx.extra, sound, ear: player })
  const koi = createKoiEgg(batch, { spot: EGG_SPOTS.koi, tier, extra: ctx.extra, seed: 0xc01, sound, ear: player })
  const seals = createSealsEgg(batch, { tier, extra: ctx.extra, facePath, sound })

  // ── 第二批 ──
  /** 玩家的跑速 / 跑键 / 脚下高度 / 是否在车上（宿主 ParkPlayer 都有，类型上 EggPlayer 没列）。 */
  const pl = ctx.player as unknown as EggPlayer & BalloonPlayer & {
    readonly speed?: number
    readonly running?: boolean
    readonly floating?: boolean
    setBalloonLift?: (level: number) => void
  }
  /** 第二批的件从这个序号起（验收量差值用）。 */
  const n1 = batch.pieces.length
  /** `?verify` 量第二批净增：藏起第二批全部件（保存原显隐，放开时还原）。 */
  let hidden2: boolean[] | null = null
  const pigeons = createPigeonsEgg(batch, { ...EGG2_SPOTS.pigeons, tier, extra: ctx.extra, seed: 0xb1d5 })
  const glow = new Batch()
  const lamps = createLampsEgg(batch, glow, { tier, extra: ctx.extra })
  // 气球源要在别的彩蛋碰撞件写进 extra 之后取（只认 dress / festive 现成的摊）
  const balloon = createBalloonEgg(batch, { player: pl, tier, extra: ctx.extra })
  balloonRef = balloon
  registerExtraMascot(ctx.agents, {
    get x() {
      return mascot.pos.x
    },
    get z() {
      return mascot.pos.z
    },
    get photoActive() {
      return mascot.photo
    },
    hasBalloon: () => balloon.state.has,
    cyclePose: () => mascot.cyclePose(),
    snapPose: (camX, camZ) => mascot.snapPose(camX, camZ),
  })
  const stray = createStrayEgg(batch, { tier, extra: ctx.extra, agents: ctx.agents, seed: 0x5712a })
  const jackpot = createJackpotEgg(batch, { tier, me: GAME_ME, sound })
  const link = createLocalLink(browserStampStorage())
  const ambient = createAmbientLife(tier)
  /** 随身特效（环绕 / 拖尾 / 宠物）：花车里买，本机与别人同一条路画。 */
  const wear = createWearSystem(tier)
  // 进门桂花：三棵古树 + 花雨 / 花毯 / 金粉（人人看得到）；券按人走防薅账本（递减 + 间隔 + 每日上限，刷新不清零）
  const osm = createOsmanthus({ tier, extra: ctx.extra, batch, anchor: group, player: pl })
  const ledger = createEggLedger(browserStampStorage(), getIdentity()?.uid ?? 'guest')
  /** HUD 每帧问一次太勤（要读存档）：同一棵树 0.5 s 内复用。 */
  let treeQ: { id: string; at: number; q: EggQuote } | null = null
  const treeQuote = (t: LuckyTreeSpot): EggQuote => {
    if (treeQ && treeQ.id === t.id && elapsed - treeQ.at < 0.5) return treeQ.q
    treeQ = { id: t.id, at: elapsed, q: ledger.quote(`tree.${t.id}`, t.reward) }
    return treeQ.q
  }
  const collection = loadBalloonCollection()
  let wishTimer: ReturnType<typeof setTimeout> | null = null
  let floatSparkClock = 0

  const syncLift = () => {
    const baseLift = balloon.liftLevel()
    // 集齐 ≥ 8 款气球图鉴奖励：浮空高度 +15%！
    const bonus = collection.owned.length >= 8 ? 1.15 : 1.0
    pl.setBalloonLift?.(baseLift > 0 ? baseLift * bonus : 0)
  }

  const doBuyBalloon = (item: BalloonCatalogItem): { ok: boolean; msg: string } => {
    const price = effectiveBalloonPrice(item, collection)
    if (price > 0) {
      const nextBal = link.spendTickets(price, `eggs.balloon.${item.id}`)
      if (nextBal === null) {
        return { ok: false, msg: `游园券不足（需 ${price} 券，当前 ${link.balance()} 券；去摇迎宾金桂古树或玩小游戏可赚券）` }
      }
    }
    const added = balloon.addItem(item.id)
    if (added <= 0) return { ok: false, msg: '气球装配失败' }
    if (item.id === 'bobo-galaxy') collection.trialClaimed = true
    if (!collection.owned.includes(item.id)) collection.owned.push(item.id)
    if (item.bundle) {
      for (const bid of item.bundle) if (!collection.owned.includes(bid)) collection.owned.push(bid)
    }
    saveBalloonCollection(collection)
    syncLift()
    sound.balloon()
    const fy = pl.pose ? pl.pose().y - MLD_PARK_Y : 0
    ambient.burst(player.x, fy + 1.85, player.z, item.accent, 22, 'spark')
    const cnt = balloon.count()
    const liftHint = cnt >= FLOAT_MIN_BALLOONS ? ' · 按住空格浮空滑翔' : `（手牵 ${cnt}/${MAX_BOUQUET}，按 G 放飞许愿）`
    const msg = price === 0 ? `免费领取「${item.name}」${liftHint}` : `入手「${item.name}」(-${price}券)${liftHint}`
    say(msg)
    return { ok: true, msg }
  }

  // ── 放飞：本机 G / 触屏 → 放飞事件（可同步数据）→ 事件总线 → 本机与远端同一条路渲染（balloon.playWish）──
  const wishes = wishBus()
  let wishSeq = 0
  const offWish = wishes.onWish((ev, origin) => {
    balloon.playWish(ev, origin, player)
  })

  /** wishText = null：用领头那款自带的心愿。 */
  const doReleaseWish = (wishText: string | null): { ok: boolean; msg: string } => {
    const snap = balloon.snapshot()
    if (!snap || snap.items.length === 0) return { ok: false, msg: '手里还没有气球，先去气球车领一颗' }
    const held = snap.items.map(id => BALLOON_BY_ID.get(id)).filter((b): b is BalloonCatalogItem => !!b)
    const lead = (snap.bundle ? BALLOON_BY_ID.get(snap.bundle) : undefined) ?? leadBalloon(held)
    const text = wishText ?? lead?.wish ?? WISH_PRESETS[collection.wishesReleased % WISH_PRESETS.length]!
    const ev = makeWishEvent({ player: 'local', at: Date.now(), seq: ++wishSeq, items: snap.items, bundle: snap.bundle, wishText: text, x: snap.x, y: snap.y, z: snap.z })
    wishes.publishLocal(ev)
    syncLift()
    collection.wishesReleased++
    saveBalloonCollection(collection)
    sound.balloon()
    const n = ev.items.length
    say(`${TIER_INFO[ev.tier].name}放飞 ${n} 颗：“${text}”`)
    // 放飞后自动记一张票根（photo/ticket-api.ts）：乘坐 / 小游戏 / 拍照中只记进票根册，不弹预览打断
    const req = wishTicketRequest(ev, !ctx.blocked())
    if (wishTimer) clearTimeout(wishTimer)
    wishTimer = null
    if (!requestTicket(req)) {
      // 刚好别的票根在冲洗（1.5 s 冷却）：过一会儿再补一次，不补第二次
      wishTimer = setTimeout(() => {
        wishTimer = null
        requestTicket({ ...req, delayMs: 0 })
      }, 1700)
    }
    return { ok: true, msg: `放飞 ${n} 颗心愿气球，抬头看天空` }
  }

  const shopUi = createBalloonShopUi({
    getBalance: () => link.balance(),
    getCount: () => balloon.count(),
    getCollection: () => collection,
    onBuy: item => doBuyBalloon(item),
    getWear: () => wear.state,
    // 随身特效（wear.ts）：买断永久收藏、每栏戴一件；扣券走钱包，不发奖励
    onWear: item => {
      const res = wear.tap(item.id, (n, why) => link.spendTickets(n, why), () => link.balance())
      if (res.act === 'buy' || res.act === 'on') {
        wear.flourish(item.id)
        sound.balloon()
      }
      if (res.ok) say(res.msg)
      return res
    },
    onReleaseWish: text => doReleaseWish(text),
    onClose: () => {},
  })

  /**
   * G 键 / 触屏「放飞」：全园可放（园路、排队、乘坐、拍照、小游戏中都行），规则见 balloon-wish.ts wishBlock：
   * 只在手里没气球、键盘在输入框里打字、乘坐的设施自己用 G（画舫礼花，只让键盘）、触屏下气球店开着（店里有自己的放飞键）时不放。
   */
  const typingIn = (t: EventTarget | null) => {
    const el = t as HTMLElement | null
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true)
  }
  const canWish = (via: 'key' | 'touch', target: EventTarget | null = null) => {
    const r = ctx.ride?.()
    return wishBlock({ count: balloon.count(), via, typing: typingIn(target), shopOpen: shopUi.isOpen(), rideId: r?.id ?? null, rideStage: r?.stage ?? 'idle' }) === null
  }
  const wishNow = () => {
    // 店开着按 G：用店里选的心愿，放完关店
    const open = shopUi.isOpen()
    const res = doReleaseWish(open ? shopUi.wish() : null)
    if (open && res.ok) shopUi.close()
  }
  const onKeyG = (e: KeyboardEvent) => {
    if (e.code !== 'KeyG' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || !canWish('key', e.target)) return
    e.preventDefault()
    wishNow()
  }
  // 捕获阶段挂在 window：园内 ui.ts 也在 window 捕获阶段吞键（stopPropagation），同节点同阶段的监听照样收得到
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyG, true)
  // 触屏情境键（touch/ctx.ts）：手里有气球就出现在右拇指弧上
  const offTouchWish = provideTouchKeys('extra.eggs.wish', () =>
    canWish('touch') ? { id: 'eggs.wish', label: '放飞', icon: 'wish', run: () => canWish('touch') && wishNow() } : null,
  )
  /** 灯排中点（显示半径判定）。 */
  const lampMid = lamps.posts[Math.floor(lamps.posts.length / 2)]!

  const mesh = batch.build(geo => ctx.toon.slot('toon', geo))
  group.add(mesh)
  group.add(balloon.stringMesh)
  group.add(ambient.mesh)
  group.add(osm.group)
  group.add(wear.root)
  // 亮灯球用自己的夜灯材质（同 night 槽着色器选项、独立缓存键）：强度由本插件按 env.night 推，不碰全园共享的 night 槽实例
  const glowMat = ctx.toon.make({ key: 'eggs:glow', night: true, soffit: true, clear: true })
  glowMat.emissiveIntensity = 0
  const glowMesh = glow.build(() => glowMat)
  glowMesh.name = 'eggs:glow'
  glowMesh.visible = false
  group.add(glowMesh)
  const fw = createFireworksEgg({ ...EGG_SPOTS.fireworks, tier, sound })
  group.add(fw.points)
  /** 鸽群起飞次数里已经响过扑翅的那次（起飞一次只响一声）。 */
  let pigeonsHeard = pigeons.state.flights
  /** 本夜是否报过烟花（天亮清零）。 */
  let fwTold = false

  const near = (x: number, z: number, r: number) => Math.hypot(player.x - x, player.z - z) <= r
  let elapsed = 0
  const toasts: ModToast[] = []
  const say = (s: string | null, prio?: 'npc') => {
    if (s && toasts.length < 4) toasts.push(prio ? { text: s, prio } : s)
  }

  /** 摇奇遇树领券（账本裁定）→ 提示语。 */
  const shakeTree = (t: LuckyTreeSpot): string => {
    const got = ledger.claim(`tree.${t.id}`, t.reward)
    treeQ = null
    if (got.amount > 0) {
      const bal = link.grantTickets(got.amount, `eggs.tree.${t.id}`)
      ambient.startAura(25, 0xffd858)
      osm.reward()
      return `满树金桂落下 · 游园券 +${got.amount}（余额 ${bal}）`
    }
    if (got.reason === 'wait' || got.reason === 'rate') return `花雨落了一地 · ${waitText(got.waitMs)}后再摇有券`
    return got.reason === 'cap' ? '花雨落了一地 · 今日摇树券已领完' : `花雨落了一地 · 「${t.name}」今日的券领完了`
  }

  const inst: ModInstance = {
    group,
    busy: () => mascot.brain.mode === 'five' || shopUi.isOpen(),
    hud() {
      if (ctx.blocked() || shopUi.isOpen()) return null
      if (stray.catchable(player.x, player.z)) return { prompt: '飞出场的绣球，接住它', act: '接绣球' }
      if (near(mascot.pos.x, mascot.pos.z, REACH_M.mascot + 1)) {
        const h = mascot.hud()
        if (h) return h
      }
      if (near(clock.x, clock.z, REACH_M.clock)) return { prompt: '敲一下钟楼的钟', act: '敲钟' }
      if (near(koi.feeder.x, koi.feeder.z, REACH_M.koi)) return { prompt: koi.feeding ? '锦鲤正在抢食' : '投喂锦鲤', act: '喂鱼' }
      const st = seals.nearest(player.x, player.z, REACH_M.seal)
      if (st) return seals.hud(st)
      if (balloon.stall(player.x, player.z)) {
        const cnt = balloon.count()
        return cnt === 0
          ? { prompt: '奇幻气球花车 · 免费领夜光波波球', act: '挑气球' }
          : { prompt: `气球花车（手牵 ${cnt}/${MAX_BOUQUET} · 按 G 许愿放飞）`, act: '挑气球' }
      }
      const lucky = osm.nearby(player.x, player.z)
      if (lucky) {
        const q = treeQuote(lucky.tree)
        const name = lucky.tree.name
        const prompt =
          q.reason === 'ok' ? `摇「${name}」· 桂花雨 +${q.amount} 券`
          : q.reason === 'repeat' ? `再摇「${name}」· 今日第 ${q.nth + 1} 次 +${q.amount} 券`
          : q.reason === 'wait' || q.reason === 'rate' ? `摇「${name}」看花雨 · ${waitText(q.waitMs)}后再摇有券`
          : `摇「${name}」看花雨 · 今日券已领完`
        return { prompt, act: '摇花树' }
      }
      return null
    },
    interact() {
      if (ctx.blocked() || shopUi.isOpen()) return false
      if (stray.catchable(player.x, player.z) && stray.grab()) {
        const got = ledger.claim('xiuqiu', STRAY.tickets)
        if (got.amount > 0) {
          link.grantTickets(got.amount, 'eggs.xiuqiu')
          say(`接住了飞出场的绣球 · 奖券 +${got.amount}`)
        } else {
          say(got.reason === 'spent' || got.reason === 'cap' ? '接住了绣球 · 今日绣球券已领完' : `接住了绣球 · ${waitText(got.waitMs)}后再接有券`)
        }
        return true
      }
      if (near(mascot.pos.x, mascot.pos.z, REACH_M.mascot + 1) && mascot.interact()) return true
      if (near(clock.x, clock.z, REACH_M.clock)) {
        if (clock.ring()) say('当——')
        return true
      }
      if (near(koi.feeder.x, koi.feeder.z, REACH_M.koi)) {
        if (koi.feed()) say('撒了一把鱼食，锦鲤游过来了')
        return true
      }
      const st = seals.nearest(player.x, player.z, REACH_M.seal)
      if (st) {
        say(seals.stamp(st))
        return true
      }
      if (balloon.stall(player.x, player.z)) {
        shopUi.open()
        return true
      }
      const lucky = osm.nearby(player.x, player.z)
      if (lucky) {
        if (!osm.shake(lucky.tree.id, ledger.who)) return true
        say(shakeTree(lucky.tree))
        return true
      }
      return false
    },
    step(dt, _t, night) {
      elapsed += dt
      const n = night ?? env.night
      mascot.step(dt, near(mascot.pos.x, mascot.pos.z, showM) ? 1 : 0, n)
      say(mascot.takeToast())
      const wasChiming = clock.chiming
      clock.step(dt, env.hour, near(clock.x, clock.z, showM))
      if (!wasChiming && clock.chiming && near(clock.x, clock.z, CHIME.toastM)) say(`钟楼报时 · ${Math.floor(((env.hour % 24) + 24) % 24)} 点`, 'npc')
      koi.step(dt, near(koi.x, koi.z, showM))
      seals.step(dt, player.x, player.z, showM)
      if (fw.step(dt, env.night, player.x, player.z) && !fwTold) {
        fwTold = true
        say('夜场烟花开始了 · 抬头看中央湖', 'npc')
      }
      if (env.night < FIREWORK.night) fwTold = false
      // 第二批
      pigeons.step(dt, player.x, player.z, pl.speed ?? 0, !!pl.running, near(pigeons.x, pigeons.z, showM))
      // 每起飞一次 flights +1（跑过惊起 / 探针 startle 都算），一次只响一声扑翅
      if (pigeons.state.flights !== pigeonsHeard) {
        pigeonsHeard = pigeons.state.flights
        sound.pigeons(Math.hypot(player.x - pigeons.x, player.z - pigeons.z))
      }
      const litWas = lamps.lit
      lamps.step(dt, player.x, player.z, env.night, near(lampMid.x, lampMid.z, showM))
      if (litWas === 0 && lamps.lit > 0) {
        // 亮的第一根就是离玩家最近那根
        const p = lamps.posts[lamps.run.i0]
        if (p) sound.lamp(Math.hypot(player.x - p.x, player.z - p.z))
      }
      glowMat.emissiveIntensity = LAMP.glow * env.night
      balloon.step(dt, n, elapsed)
      const fy = pl.pose ? pl.pose().y - MLD_PARK_Y : 0
      // 随身特效：乘坐中 / 身体藏起时收起
      const wr = ctx.ride?.()
      wear.step(dt, elapsed, n, env.sunDir, pl.concealed || wr?.stage === 'ride' ? null : { x: player.x, y: fy, z: player.z, heading: pl.heading ?? 0 })
      ambient.step(dt, elapsed, n, player.x, fy, player.z)
      osm.step(dt, n)
      // 《飞屋》浮空滑翔中持续洒落璀璨金色星尘与花瓣尾迹！
      if (pl.floating) {
        floatSparkClock -= dt
        if (floatSparkClock <= 0) {
          floatSparkClock = 0.04
          ambient.burst(player.x, fy + 0.2, player.z, 0xffe26a, 6, 'spark')
          ambient.burst(player.x, fy + 0.5, player.z, 0xffb8d4, 3, 'petal')
        }
      }
      const strayWas = stray.phase
      say(stray.step(dt, player.x, player.z, ctx.blocked() || !!pl.concealed, near(stray.home.x, stray.home.z, showM)))
      if (strayWas === 'fly' && stray.phase === 'ground' && stray.land) sound.xiuqiu(Math.hypot(player.x - stray.land.x, player.z - stray.land.z))
      if (jackpot.at) say(jackpot.step(dt, player.x, player.z, near(jackpot.at.x, jackpot.at.z, showM)))
      if (hidden2) {
        for (let i = n1; i < batch.pieces.length; i++) batch.pieces[i]!.show = false
        glowMesh.visible = false
      }
      batch.flush()
      glow.flush()
    },
    takeToast() {
      return toasts.shift() ?? null
    },
    reset() {
      toasts.length = 0
      mascot.reset()
      clock.reset()
      koi.reset()
      seals.reset()
      fw.reset()
      fwTold = false
      pigeons.reset()
      lamps.reset()
      balloon.reset()
      ambient.reset()
      osm.reset()
      treeQ = null
      shopUi.close()
      pl.setBalloonLift?.(0)
      if (wishTimer) { clearTimeout(wishTimer); wishTimer = null }
      stray.reset()
      jackpot.reset()
      batch.flush()
      glow.flush()
    },
    dispose() {
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeyG, true)
      offTouchWish()
      offWish()
      if (wishTimer) { clearTimeout(wishTimer); wishTimer = null }
      shopUi.dispose()
      pl.setBalloonLift?.(0)
      unregisterExtraMascot(ctx.agents)
      mascot.dispose()
      jackpot.dispose()
      balloon.dispose()
      ambient.dispose()
      wear.dispose()
      osm.dispose()
      sound.dispose()
      batch.dispose()
      glow.dispose()
      fw.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldEggs
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    ;(globalThis as Record<string, unknown>).__mldEggs = {
      state: () => ({
        mascot: { ...mascot.pos, mode: mascot.brain.mode },
        clock: { chiming: clock.chiming, hammer: clock.hammer, tri: clock.triangles },
        koi: { feeding: koi.feeding, tri: koi.triangles },
        fireworks: { active: fw.active, visible: fw.points.visible, t: fw.volleyT, night: env.night },
        seals: { got: seals.got(), t: seals.stations.map(s => s.t), tri: seals.triangles },
        pigeons: { flying: pigeons.flying, t: pigeons.state.t, tri: pigeons.triangles },
        lamps: { lit: lamps.lit, t: lamps.run.t, i0: lamps.run.i0, tri: lamps.triangles, glowTri: glow.triangles, glowVisible: glowMesh.visible, emissive: glowMat.emissiveIntensity, posts: lamps.posts },
        balloon: { has: balloon.state.has, color: balloon.colorName(), stalls: balloon.stalls.length, tri: balloon.triangles },
        stray: { phase: stray.phase, forMe: stray.forMe, land: stray.land, tri: stray.triangles },
        jackpot: { ready: jackpot.ready, t: jackpot.t, tally: { ...jackpot.tally }, tri: jackpot.triangles, at: jackpot.at },
        sound: sound.log.map(e => ({ ...e })),
        tri: batch.triangles,
        elapsed,
      }),
      /** 第二批取景：返回 [x, z, yaw]（teleportInPark 参数）；yaw 让镜头看向目标。 */
      view2(name: 'pigeons' | 'lamps' | 'balloon' | 'stray' | 'jackpot', dist = 8, side = 0) {
        const look = (tx: number, tz: number, a: number): [number, number, number] => {
          const x = tx + Math.sin(a) * dist
          const z = tz + Math.cos(a) * dist
          return [x, z, Math.atan2(x - tx, z - tz)]
        }
        if (name === 'jackpot') return jackpot.view(dist, side)
        if (name === 'pigeons') return look(pigeons.x, pigeons.z, side)
        if (name === 'lamps') {
          const p = lamps.posts[0]!
          return look(p.x, p.z, p.ry + side)
        }
        if (name === 'stray') return look(stray.home.x, stray.home.z, side)
        const s = balloon.stalls[0]
        return s ? look(s.x, s.z, side) : null
      },
      stalls: () => balloon.stalls,
      startle: () => pigeons.startle(),
      lampsFire: (i0 = 0) => lamps.fire(i0),
      buy: () => balloon.buy(),
      buyBalloon: (id: string) => {
        const it = BALLOON_BY_ID.get(id) ?? BALLOON_CATALOG[0]
        return doBuyBalloon(it)
      },
      addBalloonFree: (id: string) => {
        const n = balloon.addItem(id)
        syncLift()
        return n
      },
      balloonInfo: () => ({ count: balloon.count(), tier: balloon.tierNow(), lift: balloon.liftLevel(), ssr: balloon.hasPixelSsr(), name: balloon.colorName(), balance: link.balance() }),
      openShop: () => shopUi.open(),
      closeShop: () => shopUi.close(),
      releaseWish: (txt?: string) => doReleaseWish(txt ?? null),
      /** 模拟 n 个别的玩家在身边同时放飞（联机压测）：随机款 / 档、环绕 r 米，走远端同一条路（校验 + 限频 + 渲染）。 */
      simWish: (n = 12, r = 14) => {
        const ids = BALLOON_CATALOG.filter(b => !b.bundle).map(b => b.id)
        const fy = pl.pose ? pl.pose().y - MLD_PARK_Y : 0
        const now = Date.now()
        let got = 0
        for (let i = 0; i < n; i++) {
          const k = 1 + (i % 4) + (i % 3)
          const items = Array.from({ length: Math.min(MAX_BOUQUET, k) }, (_, j) => ids[(i * 5 + j * 3) % ids.length]!)
          const a = (i / n) * Math.PI * 2
          const ev = makeWishEvent({ player: `sim${i}`, at: now, seq: i, items, wishText: WISH_PRESETS[i % WISH_PRESETS.length]!, x: player.x + Math.cos(a) * r, y: fy + 1.6, z: player.z + Math.sin(a) * r })
          if (wishes.receiveRemote(ev, now)) got++
        }
        return got
      },
      flying: () => balloon.flying(),
      /** 摇第 idx 棵奇遇树（走跟玩家一样的账本；1.2 s 内连摇同一棵不重复播）。 */
      shakeTree: (idx = 0) => {
        const tr = LUCKY_TREES[idx % LUCKY_TREES.length]!
        const before = link.balance()
        const shown = !!osm.shake(tr.id, ledger.who)
        const line = shown ? shakeTree(tr) : null
        return { tree: tr.name, shown, reward: link.balance() - before, balance: link.balance(), line }
      },
      /** 今日彩蛋领券账（按人）。 */
      claims: () => ledger.today(),
      /** 桂花层状态：实例数、正在播的爆发、花毯厚度、可见。 */
      osm: () => osm.stats(),
      /** 别人摇树（联机事件入口）：只渲染不发券。 */
      osmRemote: (idx = 0, by = 'sim') => osm.apply({ kind: 'shake', tree: LUCKY_TREES[idx % LUCKY_TREES.length]!.id, by, at: Date.now(), seed: idx * 7919 + by.length }),
      startAura: () => ambient.startAura(60, 0xffd858),
      /** 随身特效：点一件（买 / 戴 / 卸，走同一条扣券路）、状态、模拟 n 个别人戴满绕圈走（联机压测）。 */
      wearTap: (id: string) => {
        const res = wear.tap(id, (n, why) => link.spendTickets(n, why), () => link.balance())
        if (res.act === 'buy' || res.act === 'on') wear.flourish(id)
        return res
      },
      wearInfo: () => ({ ...wear.stats(), owned: [...wear.state.owned], on: { ...wear.state.on }, balance: link.balance() }),
      simWear: (n = 12, r = 9) => wear.simulate(n, player.x, pl.pose ? pl.pose().y - MLD_PARK_Y : 0, player.z, r),
      /** A/B：只藏画面（CPU 照跑），分开量 GPU 与 CPU 开销。 */
      wearShow: (v: boolean) => {
        wear.root.visible = v
      },
      grantTickets: (n: number) => link.grantTickets(n, 'verify.grant'),
      stray: (me = true) => stray.force(player.x, player.z, me),
      jackpot: () => jackpot.fire(),
      /** 模拟套圈一投（走旁听口，验证计数链路；不画圈）。 */
      ringFx: (post: 0 | 1 | 2 | null, id = GAME_ME) => ringTap.onFx?.({ kind: 'throw', id, lane: 0, p: 0.9, post, miss: null, points: 0 }),
      /**
       * 取景：站在 name 彩蛋正面（局部 +z）dist 米、偏 side 弧度处看它（dist < 0 = 从背面看），
       * turn = 镜头再偏转（弧度，目标别被玩家挡住）。返回 [x, z, yaw]（teleportInPark 参数）。
       */
      view(name: 'clock' | 'koi' | 'seal0' | 'seal1' | 'seal2', dist = 15, side = 0, turn = 0) {
        const t = name === 'clock' ? { x: clock.x, z: clock.z, ry: clockRy } : name === 'koi' ? koi : seals.stations[Number(name.slice(4))]!
        const a = t.ry + side
        const x = t.x + Math.sin(a) * dist
        const z = t.z + Math.cos(a) * dist
        return [x, z, Math.atan2(x - t.x, z - t.z) + turn]
      },
      chime: (h = 9) => clock.chime(h),
      ring: () => clock.ring(),
      feed: () => koi.feed(),
      fire: () => fw.fire(),
      /** 远眺机位：离 name 彩蛋约 dist 米的园路点里挑一个，面朝它，返回 [x, z, yaw]。 */
      vantage(name: 'fireworks' | 'clock' | 'koi', dist = 60) {
        const t = name === 'fireworks' ? EGG_SPOTS.fireworks : name === 'clock' ? clock : koi
        let best: [number, number, number] | null = null
        let bestErr = Infinity
        for (let k = 0; k < 32 && ctx.paths; k++) {
          const a = (k / 32) * Math.PI * 2
          const hit = ctx.paths.nearest(t.x + Math.sin(a) * dist, t.z + Math.cos(a) * dist, 20)
          if (!hit) continue
          const p = ctx.paths.pointAt(hit.edge, hit.s)
          const err = Math.abs(Math.hypot(p.x - t.x, p.z - t.z) - dist)
          if (err < bestErr) {
            bestErr = err
            best = [p.x, p.z, Math.atan2(p.x - t.x, p.z - t.z)]
          }
        }
        return best
      },
      /** 固定机位俯仰 / 吊臂（下一次移动即解除）。 */
      aim(pitch: number, boom = 4.5) {
        ;(ctx.player as unknown as { setShot?: (b: number, p: number) => void }).setShot?.(boom, pitch)
      },
      /** 皮索挪到远处（别挡其他彩蛋的截图）。 */
      mascotAway() {
        mascot.warp(EGG_SPOTS.clock.x - 40, EGG_SPOTS.clock.z + 30)
      },
      /** 皮索站到玩家镜头斜前方 dist 米（偏右 side 弧度，免得被玩家挡住）、面向玩家、进入打招呼。 */
      mascotHere(dist = 2.6, side = 0.55) {
        const yaw = (player.yaw ?? 0) - side
        mascot.warp(player.x - Math.sin(yaw) * dist, player.z - Math.cos(yaw) * dist)
        mascot.pos.x = player.x - Math.sin(yaw) * dist
        mascot.pos.z = player.z - Math.cos(yaw) * dist
        mascot.brain.mode = 'greet'
        mascot.brain.t = 0
        mascot.brain.cool = 0
      },
      photo: () => !!player.photoActive,
      press: () => inst.interact?.(),
      hud: () => inst.hud?.() ?? null,
      /** 量 DC / △ 差值用：整组藏起来。 */
      hide(v: boolean) {
        group.visible = !v
        // 量 DC 差值：整组连 far-keep 远看代理一起不画
        group.userData.mldHideAll = v
      },
      /** 只藏第二批（量本批净增 DC / △）。 */
      hide2(v: boolean) {
        if (v && !hidden2) hidden2 = batch.pieces.slice(n1).map(p => p.show)
        else if (!v && hidden2) {
          hidden2.forEach((s, i) => (batch.pieces[n1 + i]!.show = s))
          hidden2 = null
          glowMesh.visible = lamps.lit > 0
        }
      },
    }
  }
  return inst
}

const eggs: ParkMod = { id: 'extra.eggs', mount }
export default eggs
