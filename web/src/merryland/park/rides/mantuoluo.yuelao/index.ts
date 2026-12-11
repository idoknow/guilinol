/**
 * 月老阁（mantuoluo.yuelao）V3 极致重塑总装插件（L2）。
 *
 * 架构串联：
 * - flow.ts / seat.ts：保留原 12 人围合动线与 V2-CAMFIX 仰角约束（≤ 0.33 rad），零破坏共享测试。
 * - scene.ts：3 DC 极致东方视觉奇观（悬天玉月星宿法阵 + 飞天流光红绫 + 环湖 24 朵精雕荷花水灯 + 殿内祥云背屏/灵珠/摇签筒/霞光柱 + 4.1m 三生同心月洞亭 + GPU 五瓣桃花/孔明灯/金萤）。
 * - oracle.ts：36 支桂林风骨原创灵签 + 四档消费梯度（含 25 券三生红鸾大典）+ 10/30 双保底 + 7 日连签 + 16 枚同心刻锁持久化 + 6 位双向红线缘契码 + 27s 巡礼三幕仪式状态机。
 * - audio.ts：D 宫五声音阶东方雅乐一次性音效（严格复用园区 createOneShotPort）。
 * - ui.ts + postcard.ts：零 AI 味单屏祈缘玉简（三 Tab 零滚动）+ 1080×1440 实景结缘明信片一键合成下载。
 */
import { createLocalLink, MLD_TICKET_STORAGE_KEY } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import { createYuelaoAudio } from './audio.ts'
import flow from './flow.ts'
import {
  FORTUNES,
  createTourRitual,
  createYuelaoService,
  dayKey,
  encodeBondCode,
  fortuneById,
  pairFortune,
  type Fortune,
  type LockEmblem,
  type LockKind,
  type OfferingId,
  type PairResult,
} from './oracle.ts'
import { YUELAO_SITE, YUELAO_SPOTS } from './palette.ts'
import { createYuelaoScene } from './scene.ts'
import { tourSeat } from './seat.ts'
import { createYuelaoUi, type TourBarView, type YuelaoTab, type YuelaoUiState } from './ui.ts'

const RIDE_ID = 'mantuoluo.yuelao'
const PAV = YUELAO_SPOTS.pavilion
const MIRROR = YUELAO_SPOTS.mirror
/** 登岛口南阶东侧祈缘位（安全避让上客队列）。 */
const ALTAR = { x: YUELAO_SITE.x + 2.4, z: YUELAO_SITE.z + 5.6 } as const

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

const NPC_CHEERS = [
  '同行游客惊叹：「天哪！月老阁的红绫和玉月全亮起来了！」',
  '身旁游人举起手机连拍：「快录下来，满湖荷花灯全绽放了！」',
  '长堤上有游客欢呼：「有人在月老阁摇出绝世红鸾签啦！」',
] as const

const TOUR_KEYS: readonly ModKey[] = [
  { k: 'F', label: '祈缘礼敬' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

function mount(ctx: ModCtx): ModInstance {
  const scene = createYuelaoScene({ toon: ctx.toon, tier: ctx.tier })
  const audio = createYuelaoAudio()
  const storage = browserStampStorage()
  const link = createLocalLink(storage, MLD_TICKET_STORAGE_KEY)
  const service = createYuelaoService(link, storage)
  const ritual = createTourRitual()

  const toasts: ModToast[] = []
  let knotLocked = false
  let myName = '灵湖客'
  let lastDraw: YuelaoUiState['lastDraw'] = null
  let pairResult: PairResult | null = null
  let inTour = false
  let tourT = 0
  let tourFortune: Fortune | null = null
  let lastTourPhase: 'incense' | 'oracle' | 'lantern' | null = null
  let npcCheerIdx = 0

  // 初始化同心月洞亭已存玩家刻锁
  const syncSceneLocks = () => {
    const p = service.profile()
    scene.syncLocks(p.locks.map(l => ({ slotIndex: l.slotIndex, kind: l.kind })))
    if (!lastDraw && p.lastFortuneId) {
      const f = fortuneById(p.lastFortuneId)
      if (f) lastDraw = { fortune: f, isNew: false, reward: 0, bondCode: encodeBondCode(myName, f.id) }
    }
  }
  syncSceneLocks()

  const distToSite = () => Math.hypot(ctx.player.x - YUELAO_SITE.x, ctx.player.z - YUELAO_SITE.z)
  const riding = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const nearPavilion = () => !ctx.blocked() && Math.hypot(ctx.player.x - PAV.x, ctx.player.z - PAV.z) <= 1.8
  const nearMirror = () => !ctx.blocked() && Math.hypot(ctx.player.x - MIRROR.x, ctx.player.z - MIRROR.z) <= 2.4
  const nearAltar = () => !ctx.blocked() && Math.hypot(ctx.player.x - ALTAR.x, ctx.player.z - ALTAR.z) <= 2.2

  const uiState = (): YuelaoUiState => {
    const profile = service.profile()
    return {
      profile,
      balance: link.balance(),
      freeAvailable: profile.freeUsedDayKey !== dayKey(Date.now()),
      myName,
      lastDraw,
      pairResult,
    }
  }

  const refreshUi = () => ui.render(uiState())

  function handleDraw(tierId: OfferingId): void {
    const res = service.draw(tierId)
    if (!res.ok) {
      if (res.reason === 'daily_used') toasts.push('今日免费初祈已领，可选清心竹签（2 券）或鎏金灵签（8 券）')
      else toasts.push(`奖券不足 · 需要 ${res.need} 券，当前余 ${res.balance} 券`)
      refreshUi()
      return
    }
    const { fortune, reward, isNew, skyLevel, achievementUnlocked } = res
    lastDraw = { fortune, isNew, reward, bondCode: encodeBondCode(myName, fortune.id) }
    scene.pulseShake()
    audio.shake(distToSite())
    audio.fortune(fortune.tier, distToSite())

    if (tierId === 'grand' || skyLevel === 3) {
      scene.triggerSky(3, 18)
      audio.grandCeremony(distToSite())
      toasts.push(`三生红鸾天象降临！抽中「${fortune.tierLabel} · ${fortune.title}」${reward ? ` · 返 ${reward} 券` : ''}`)
      toasts.push({ text: NPC_CHEERS[npcCheerIdx++ % NPC_CHEERS.length], prio: 'npc' })
    } else if (skyLevel === 1 || skyLevel === 2) {
      scene.triggerSky(skyLevel, skyLevel === 2 ? 12 : 8)
      toasts.push(`求得 ${fortune.numCn}「${fortune.title}」· ${fortune.tierLabel}${reward ? ` · 返 ${reward} 券` : ''}${isNew ? ' · 新签入册' : ''}`)
    } else {
      toasts.push(`求得 ${fortune.numCn}「${fortune.title}」· ${fortune.tierLabel}${isNew ? ' · 新签入册' : ''}`)
    }
    if (achievementUnlocked) toasts.push(`解锁月老阁专属成就 · ${achievementUnlocked.split('.').pop()}`)
    refreshUi()
  }

  function handleLock(input: { kind: LockKind; nameA: string; nameB: string; wish: string; emblem: LockEmblem }): void {
    if (input.nameA.trim()) myName = input.nameA.trim().slice(0, 8)
    const res = service.addLock(input)
    if (!res.ok) {
      if (res.reason === 'empty_wish') toasts.push('请写下一句心愿再刻锁挂牌')
      else toasts.push(`奖券不足 · 需要 ${res.need ?? 5} 券，当前余 ${res.balance} 券`)
      refreshUi()
      return
    }
    syncSceneLocks()
    audio.knot(true, Math.hypot(ctx.player.x - PAV.x, ctx.player.z - PAV.z))
    if (res.lock.kind === 'jade') scene.triggerSky(2, 10)
    else scene.triggerSky(1, 6)
    toasts.push(`${res.lock.kind === 'jade' ? '鎏金同心玉锁' : '朱砂祈福木牌'}已挂上三生月洞亭（第 ${res.lock.slotIndex + 1}/16 位）`)
    refreshUi()
  }

  function handlePair(name: string, partnerCode: string): void {
    if (name.trim()) myName = name.trim().slice(0, 8)
    const fid = lastDraw?.fortune.id ?? service.profile().lastFortuneId ?? 1
    pairResult = pairFortune(myName, fid, partnerCode)
    if (pairResult.valid) {
      audio.fortune(pairResult.score >= 95 ? 'supreme' : 'great', distToSite())
      scene.triggerSky(pairResult.score >= 95 ? 2 : 1, 9)
      toasts.push(`三生缘契 ${pairResult.score}% · ${pairResult.title}（可生成双人结缘明信片）`)
    } else {
      toasts.push(pairResult.reason)
    }
    refreshUi()
  }

  function handleLantern(kind: 'lotus' | 'sky', wish: string): void {
    const res = service.releaseLantern(kind, wish)
    if (!res.ok) {
      toasts.push(`奖券不足 · 需要 ${res.need} 券，当前余 ${res.balance} 券`)
      refreshUi()
      return
    }
    scene.spawnLantern(kind)
    if (kind === 'sky') scene.triggerSky(2, 11)
    audio.lantern(kind, distToSite())
    toasts.push(kind === 'sky' ? `题字孔明灯已扶摇升空：「${res.wish}」` : `荷花河灯已轻落灵湖：「${res.wish}」`)
    refreshUi()
  }

  const ui = createYuelaoUi({
    onDraw: handleDraw,
    onLock: handleLock,
    onPair: handlePair,
    onLantern: handleLantern,
    onClose: () => {
      /* 面板自行收起，不额外弹提示 */
    },
  })

  function tourBarSnapshot(): TourBarView {
    const snap = ritual.snapshot()
    const prompt = snap.phase === 'incense'
      ? (snap.incenseCount < 3 ? `按 F 敬香聚灵 (${snap.incenseCount}/3)` : '灵气已满 · 即将步入摇签')
      : snap.phase === 'oracle'
        ? (snap.oracleDrawn ? `已得「${tourFortune?.title ?? '灵签'}」· 随缘出西门` : '按 F 摇动紫檀签筒问缘')
        : (snap.lanternReleased ? '祈福水灯已随风升起 · 静赏月阁' : '按 F 放飞专属巡礼水灯')
    return {
      phase: snap.phase,
      incenseCount: snap.incenseCount,
      drawnTitle: tourFortune?.title ?? null,
      drawnTierLabel: tourFortune?.tierLabel ?? null,
      lanternSent: snap.lanternReleased,
      prompt,
    }
  }

  function tourFreeDraw(): void {
    // 巡礼内问卜不扣券，优先给玩家极强正反馈（敬香满 3 次提升大吉/上上概率！）
    const qi = ritual.snapshot().qi
    const roll = Math.random() // rng:module
    const pool = roll < 0.04 + qi * 0.05
      ? FORTUNES.filter(f => f.tier === 'mythic')
      : roll < 0.22 + qi * 0.16
        ? FORTUNES.filter(f => f.tier === 'supreme')
        : roll < 0.62 + qi * 0.15
          ? FORTUNES.filter(f => f.tier === 'great')
          : FORTUNES.filter(f => f.tier === 'good')
    const f = pool[Math.floor(Math.random() * pool.length)] ?? FORTUNES[20] // rng:module
    tourFortune = f
    lastDraw = { fortune: f, isNew: false, reward: 0, bondCode: encodeBondCode(myName, f.id) }
    scene.pulseShake()
    audio.shake(0)
    audio.fortune(f.tier, 0)
    const lv = (f.skyLevel > 0 ? f.skyLevel : 1) as 1 | 2 | 3
    scene.triggerSky(lv, lv === 3 ? 16 : 10)
    if (lv === 3) {
      audio.grandCeremony(0)
      toasts.push(`巡礼神迹！摇出绝世隐藏签「${f.title}」· 全岛红鸾天幕降临！`)
      toasts.push({ text: NPC_CHEERS[2], prio: 'npc' })
    } else {
      toasts.push(`紫檀签落 · ${f.numCn}「${f.title}」(${f.tierLabel})`)
    }
  }

  // ?verify 探针：便于自动化脚本直接验证奇观、UI、明信片与预算实数
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldYuelao = {
      open: (tab: YuelaoTab = 'oracle') => {
        refreshUi()
        ui.openPanel(tab)
      },
      close: () => ui.closePanel(),
      draw: (tier: OfferingId = 'free') => handleDraw(tier),
      grantDemoTickets: (n = 100) => {
        const bal = link.grantTickets(n, 'verify:yuelao')
        refreshUi()
        return bal
      },
      triggerSky: (level: 1 | 2 | 3 = 3, dur = 20) => {
        scene.triggerSky(level, dur)
      },
      releaseLantern: (kind: 'lotus' | 'sky' = 'sky', wish = '月满灵湖 · 岁岁相逢') => handleLantern(kind, wish),
      addLock: (nameA = '阿满', nameB = '阿漓', wish = '山水为盟，岁岁同游', kind: LockKind = 'jade') =>
        handleLock({ kind, nameA, nameB, wish, emblem: 'moon' }),
      showPostcard: () => {
        if (!lastDraw) {
          const f = FORTUNES[30] // 三生红鸾绝世签展示效果
          lastDraw = { fortune: f, isNew: true, reward: 8, bondCode: encodeBondCode(myName, f.id) }
        }
        refreshUi()
        ui.openPanel('oracle')
        ui.showPostcard()
      },
      stats: () => scene.stats,
      state: () => ({
        open: ui.open,
        knotLocked,
        inTour,
        tourT: +tourT.toFixed(2),
        balance: link.balance(),
        profile: service.profile(),
        stats: scene.stats,
      }),
    }
  }

  scene.group.userData.stats = scene.stats
  scene.group.userData.primaryMesh = scene.primaryMesh

  return {
    group: scene.group,
    busy: () => riding() || ui.open,
    keys: () => (riding() ? TOUR_KEYS : null),
    hud(): ModHud | null {
      if (ui.open) return null
      if (riding()) {
        const snap = ritual.snapshot()
        if (snap.phase === 'incense') return { prompt: `敬香聚灵 (${snap.incenseCount}/3)`, act: '敬香' }
        if (snap.phase === 'oracle') return snap.oracleDrawn ? { prompt: `已得「${tourFortune?.title ?? '灵签'}」`, act: '赏签' } : { prompt: '摇紫檀灵签筒问缘', act: '摇签' }
        return snap.lanternReleased ? { prompt: '静赏灵湖月阁', act: '赏月' } : { prompt: '放飞巡礼祈福水灯', act: '放灯' }
      }
      if (nearPavilion()) return { prompt: '同心红绳', act: knotLocked ? '解开' : '系结' }
      if (nearMirror()) return { prompt: '三生缘镜 · 赏签印明信片', act: '玉简' }
      if (nearAltar()) return { prompt: '月老祈缘 · 求签 / 刻锁 / 放灯', act: '祈缘' }
      return null
    },
    interact(): boolean {
      if (ui.open) return true
      if (riding()) {
        const prev = ritual.snapshot()
        const next = ritual.press(tourT, tourFreeDraw)
        if (next.phase === 'incense' && next.incenseCount > prev.incenseCount) {
          audio.incense(0)
          if (next.incenseCount === 3) {
            scene.triggerSky(1, 7)
            toasts.push('三炷清香灵气圆满，桃花轻落，稍候即可摇签！')
          }
        } else if (next.phase === 'lantern' && !prev.lanternReleased && next.lanternReleased) {
          scene.spawnLantern('sky')
          scene.spawnLantern('lotus')
          audio.lantern('sky', 0)
          toasts.push('巡礼祈福灯已腾空入月，愿此缘长明！')
        }
        ui.setTourBar(tourBarSnapshot())
        return true
      }
      if (nearPavilion()) {
        knotLocked = !knotLocked
        scene.setKnot(knotLocked)
        audio.knot(knotLocked, 0)
        if (knotLocked) {
          scene.triggerSky(1, 6)
          toasts.push('同心双环红绳已相扣 · 往登岛祈缘位或东岸缘镜台可求签刻锁')
        }
        return true
      }
      if (nearMirror()) {
        refreshUi()
        ui.openPanel(lastDraw ? 'oracle' : 'lock')
        return true
      }
      if (nearAltar()) {
        refreshUi()
        ui.openPanel('oracle')
        return true
      }
      return false
    },
    step(dt, t, night) {
      const nowTour = riding()
      if (nowTour && !inTour) {
        inTour = true
        tourT = 0
        tourFortune = null
        lastTourPhase = null
        ritual.reset()
        if (ui.open) ui.closePanel()
      } else if (!nowTour && inTour) {
        inTour = false
        ui.setTourBar(null)
        if (tourFortune) {
          toasts.push(`巡礼礼成 · 你的「${tourFortune.title}」已存至东岸缘镜台，按 F 可印制结缘明信片`)
        }
      }
      if (nowTour) {
        tourT += Math.max(0, dt)
        const snap = ritual.step(tourT)
        if (snap.phase !== lastTourPhase) {
          lastTourPhase = snap.phase
          ui.setTourBar(tourBarSnapshot())
        }
      }
      scene.step(dt, t, night, ctx.player.x, ctx.player.z, {
        knotLocked,
        incenseGlow: inTour ? ritual.snapshot().incenseCount : 0,
        tourActive: inTour,
      })
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      knotLocked = false
      inTour = false
      tourT = 0
      tourFortune = null
      lastTourPhase = null
      ritual.reset()
      ui.setTourBar(null)
      ui.closePanel()
      scene.reset()
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldYuelao
      ui.dispose()
      audio.dispose()
      scene.dispose()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, seat: tourSeat }, mount }
export default mod
