/**
 * 笑满天 · 梦幻城堡（dream.castle）主插件（L2 · ParkMod）。
 *
 * 独占目录全维重塑：
 * - 3D 视觉奇观：中庭鎏金星盘大理石地坪、星辉水镜许愿泉 + 双轴旋转水晶浑天仪、哥特彩绘琉璃玫瑰花窗 + 丁达尔圣光束、
 *   视差星穹深渊秘门、宫廷丝绒拱廊与浮空皇家吊灯、五大塔尖多谱皇冠烟花与单 DC 全功能 GPU 粒子池、
 *   牌坊巨型弧面魔法立体书（悬浮全息微缩城堡）与出口巴洛克打卡玫瑰花门。
 * - 四幕星轨沉浸玩法（40 s）：星泉初醒 → 踏光云阶（12 级踏步光感音阶）→ 穹顶奏鸣（星轨连击触发圣光破穹与塔尖烟花）→ 皇冠凯旋。
 * - 商业化与 300% 留存闭环：三档礼遇（免费星光漫游 / 5 券皇家星光席 / 20 券城堡之主全城加冕 18 发烟花）打通 GlolPlayLink 真实钱包，
 *   配合 12 枚手绘星辰徽章图鉴（3/6/12 阶里程碑返券）与「皇家烫金拍立得典藏明信片」一键出图传播。
 */
import * as THREE from 'three'
import type { ModCtx, ModHud, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { groundHeight } from '../../terrain.ts'
import { createCastleAudio } from './audio.ts'
import {
  BOOK_CHAPTERS,
  CASTLE_ANCHORS,
  CASTLE_ORIGIN,
  CASTLE_PROPS,
  CASTLE_THEMES,
  CASTLE_VIEW_DIST,
  CUE_WINDOW,
  PASS_TIERS,
  STAR_CUES,
  TOUR_ACTS,
  type CastleTheme,
  type PassTierId,
  type ThemeId,
} from './contract.ts'
import flow from './flow.ts'
import { buildCastleScene } from './geometry.ts'
import { createCastlePanel, type PanelOverview, type PanelTab, type PanelTourState } from './panel.ts'
import { createCastleParticles } from './particles.ts'
import { downloadPostcard, renderPostcardDataUrl } from './postcard.ts'
import { createCastleRules, type CastleGrade, type TourSummary } from './rules.ts'
import { createCastleShaders } from './shaders.ts'

const ID = 'dream.castle'
const BOOK = CASTLE_PROPS.book
const PHOTO = CASTLE_PROPS.photo
const FIREWORK_VIS_M = { desktop: 140, mobile: 85 } as const

const TOUR_KEYS: readonly ModKey[] = [
  { k: 'F', label: '星轨共鸣' },
  { k: 'C', label: '切换视角' },
  { k: 'R', label: '回正镜头' },
]

function themeById(id: ThemeId): CastleTheme {
  return CASTLE_THEMES.find(t => t.id === id) ?? CASTLE_THEMES[0]
}

function themeIndex(id: ThemeId): number {
  const i = CASTLE_THEMES.findIndex(t => t.id === id)
  return i >= 0 ? i : 0
}

function liveGradeHint(hits: { perfect: number; good: number; miss: number }, combo: number): string {
  const done = hits.perfect + hits.good + hits.miss
  if (done === 0) return '星轨将启'
  if (hits.miss === 0 && hits.perfect >= 4) return '冲刺 SSS'
  if (combo >= 5) return `${combo} 连星辉`
  if (hits.perfect + hits.good >= done * 0.7) return 'S 级韵律'
  return '星光漫步'
}

const mod: ParkMod = {
  id: ID,
  flow,
  mount(ctx: ModCtx): ModInstance {
    const tier = ctx.tier ?? 'desktop'
    const mobile = tier === 'mobile'
    const gy = groundHeight(CASTLE_ORIGIN.x, CASTLE_ORIGIN.z)
    const bookY = groundHeight(BOOK.x, BOOK.z)
    const photoY = groundHeight(PHOTO.x, PHOTO.z)

    const storage = browserStampStorage()
    const link = createLocalLink(storage)
    const rules = createCastleRules(link, storage)
    const audio = createCastleAudio()
    const shaders = createCastleShaders(tier)
    const sceneRig = buildCastleScene({
      tier,
      toonSlot: geo => ctx.toon.slot('cutout', geo),
      shaders,
      gy,
      bookY,
      photoY,
    })

    const bookOffset = {
      x: BOOK.x - CASTLE_ORIGIN.x,
      y: bookY - gy,
      z: BOOK.z - CASTLE_ORIGIN.z,
    }
    const distToCastle = () => {
      const px = ctx.player?.x ?? CASTLE_ORIGIN.x
      const pz = ctx.player?.z ?? CASTLE_ORIGIN.z
      return Math.hypot(px - CASTLE_ORIGIN.x, pz - CASTLE_ORIGIN.z)
    }
    const distTo = (p: { readonly x: number; readonly z: number }) => {
      const px = ctx.player?.x ?? p.x
      const pz = ctx.player?.z ?? p.z
      return Math.hypot(px - p.x, pz - p.z)
    }

    const particles = createCastleParticles({
      mobile,
      book: bookOffset,
      onFireworkEvent(kind, big) {
        const d = distToCastle()
        if (kind === 'launch') audio.playFireworkLaunch(d)
        else audio.playFireworkBurst(big, d)
      },
    })

    // 独立烟花/粒子宿主容器放在城堡世界原点：保证加冕烟花在百米外广场也清晰可见
    const fxGroup = new THREE.Group()
    fxGroup.name = 'dream.castle:fx'
    fxGroup.position.set(CASTLE_ORIGIN.x, gy, CASTLE_ORIGIN.z)
    fxGroup.add(particles.points)

    const group = new THREE.Group()
    group.name = `mod:${ID}`
    group.add(sceneRig.group, fxGroup)
    group.userData.exitHook = { x: PHOTO.x, z: PHOTO.z, yaw: PHOTO.yaw, kind: 'photo' }
    group.userData.budget = {
      drawCalls: sceneRig.stats.drawCalls + 1,
      triangles: sceneRig.stats.triangles,
      tier,
    }

    const posts = [
      { kind: 'circle' as const, x: BOOK.x, z: BOOK.z, r: BOOK.r, label: `mod:${ID}` },
      { kind: 'circle' as const, x: PHOTO.x, z: PHOTO.z, r: PHOTO.r, label: `mod:${ID}` },
    ]
    ctx.extra?.push(...posts)

    const toasts: ModToast[] = []
    const pushToast = (text: string) => {
      if (text) toasts.push(text)
    }

    let lastNight = 0
    let tourClock = 0
    let inRide = false
    let pulse = 0
    let resonance = 0
    let litSteps = 0
    let fireworkShowLeft = 0
    let sovereignShowLeft = 0
    let judgeSeq = 0
    let lastJudge: { readonly grade: 'perfect' | 'good' | 'miss'; readonly seq: number } | null = null
    let lastSummary: {
      readonly serial: string
      readonly grade: CastleGrade
      readonly score: number
      readonly maxCombo: number
      readonly reward: number
      readonly passTier: PassTierId
    } | null = null
    let pendingModalAfterExit = false

    const activeTheme = (): CastleTheme => themeById(rules.profile().activeTheme)

    const processRuleEvents = () => {
      const evs = rules.drainEvents()
      const d = distToCastle()
      for (const ev of evs) {
        switch (ev.type) {
          case 'sovereign-burst':
            sovereignShowLeft = 48
            fireworkShowLeft = Math.max(fireworkShowLeft, 48)
            pulse = 1
            resonance = Math.max(resonance, 0.95)
            particles.launchVolley(ev.count, 'sovereign')
            audio.playClimaxFanfare(themeIndex(rules.profile().activeTheme), d)
            break
          case 'coin-upgrade':
            pulse = Math.max(pulse, 0.85)
            if (ev.tier === 'royal' || ev.tier === 'sovereign') audio.playCoinUpgrade(ev.tier, d)
            break
          case 'theme-change':
            pulse = Math.max(pulse, 0.7)
            audio.playFountainWish(d)
            break
          case 'firework-volley':
            fireworkShowLeft = Math.max(fireworkShowLeft, 18)
            particles.launchVolley(ev.count, 'mixed')
            break
          case 'step-chime':
            litSteps = ev.ascending ? Math.max(litSteps, ev.step + 1) : Math.max(litSteps, 12 + (12 - ev.step))
            audio.playStepChime(ev.step, ev.ascending, d)
            break
          case 'climax':
            pulse = 1
            resonance = 1
            fireworkShowLeft = Math.max(fireworkShowLeft, 24)
            particles.triggerBurst([0, CASTLE_ANCHORS.fountain.astrolabeY, CASTLE_ANCHORS.fountain.z], true)
            particles.launchVolley(ev.intense ? 8 : 4, 'mixed')
            audio.playClimaxFanfare(themeIndex(rules.profile().activeTheme), d)
            pushToast('圣光破穹 · 梦幻城堡五塔星瀑盛典绽放')
            break
        }
      }
    }

    const doStarHit = () => {
      const s0 = rules.session()
      if (!s0.touring) return false
      const res = rules.triggerStarHit(tourClock)
      const d = distToCastle()
      if (res.hit) {
        pulse = Math.max(pulse, res.judgement === 'perfect' ? 1 : 0.72)
        resonance = Math.min(1, resonance + (res.judgement === 'perfect' ? 0.22 : 0.12))
        judgeSeq++
        lastJudge = { grade: res.judgement, seq: judgeSeq }
        const cue = STAR_CUES[res.cueId]
        if (cue) particles.triggerBurst(cue.pos, res.judgement === 'perfect' || Boolean(cue.climax))
        audio.playNoteHit(res.judgement, res.combo, d)
      } else {
        pulse = Math.max(pulse, 0.45)
        particles.triggerBurst([0, 2.2, CASTLE_ANCHORS.fountain.z], false)
        audio.playFountainWish(d)
      }
      processRuleEvents()
      return true
    }

    const buildOverview = (): PanelOverview => {
      const p = rules.profile()
      const s = rules.session()
      // 12-09 浮签（余 N 券）只给明确互动的人：按 F 入队后（排队 / 过闸 / 上座 / 落座），或站在立体书 / 照相台的 F 圈里；路过 30 m 内不再自动弹。
      const r = ctx.ride?.()
      const engaged = Boolean(r && r.id === ID && (r.stage === 'queue' || r.stage === 'gate' || r.stage === 'load' || r.stage === 'seating'))
      const near = engaged || Math.min(distTo(BOOK), distTo(PHOTO)) <= 2.2
      return {
        nearCastle: near,
        balance: rules.balance(),
        activePass: s.activePass,
        activeTheme: p.activeTheme,
        sovereignUnlocked: p.sovereignUnlocked,
        emblems: p.emblems,
        visits: p.visits,
        bestGrade: p.bestGrade,
        bestScore: p.bestScore,
        customWish: p.customWish,
        lastSummary,
      }
    }

    const buildTourState = (): PanelTourState => {
      const s = rules.session()
      const act = TOUR_ACTS.find(a => a.id === s.act) ?? TOUR_ACTS[0]
      const upcoming: { id: number; dt: number; climax: boolean }[] = []
      if (s.touring) {
        for (const cue of STAR_CUES) {
          if (s.cueStates[cue.id] !== 'pending') continue
          const dt = cue.timeS - tourClock
          if (dt >= -CUE_WINDOW.goodS && dt <= CUE_WINDOW.aheadS) {
            upcoming.push({ id: cue.id, dt, climax: Boolean(cue.climax) })
          }
        }
      }
      return {
        active: s.touring,
        actName: act.name,
        passTier: s.activePass,
        score: s.score,
        combo: s.combo,
        gradeHint: liveGradeHint(s.hits, s.combo),
        lastJudge,
        upcomingCues: upcoming,
      }
    }

    const panel = createCastlePanel({
      onSelectPass(nextTier) {
        const res = rules.selectPass(nextTier)
        if (!res.ok) {
          const spec = PASS_TIERS.find(p => p.id === nextTier)
          pushToast(`余券不足 · ${spec?.name ?? ''}需 ${spec?.cost ?? 0} 券，可点金库补给体验`)
          return
        }
        const spec = PASS_TIERS.find(p => p.id === nextTier)
        if (nextTier === 'sovereign') {
          pushToast('城堡之主加冕生效 · 五塔 18 发皇冠烟花全城绽放')
        } else if (nextTier === 'royal') {
          pushToast('已启用皇家星光席 · 本趟巡游 2× 评分与暴击返券')
        } else {
          pushToast(`已切回${spec?.name ?? '星光漫游'}`)
        }
        processRuleEvents()
      },
      onSelectTheme(nextTheme) {
        const ok = rules.selectTheme(nextTheme)
        if (!ok) {
          pushToast('需先启用 20 券「城堡之主加冕」解锁稀世主题')
          return
        }
        const tSpec = themeById(nextTheme)
        pushToast(`光影主题已切换 · ${tSpec.name}`)
        processRuleEvents()
      },
      onDemoVault() {
        const bal = rules.demoVaultGrant(30)
        audio.playCoinUpgrade('royal', 0)
        pushToast(`演示金库已补给 +30 券（现余 ${bal} 券 · 上线后直连主城账户）`)
      },
      onFireworkPreview() {
        const p = rules.profile()
        if (!p.sovereignUnlocked && rules.session().activePass !== 'sovereign') {
          pushToast('先解锁「城堡之主加冕」即可随时绽放皇冠烟花')
          return
        }
        fireworkShowLeft = Math.max(fireworkShowLeft, 24)
        sovereignShowLeft = Math.max(sovereignShowLeft, 24)
        pulse = 1
        particles.launchVolley(8, 'mixed')
        audio.playClimaxFanfare(themeIndex(p.activeTheme), 0)
        pushToast('皇冠星瀑礼花已在城堡五塔升空')
      },
      onTapCue() {
        doStarHit()
      },
      onCapturePostcard(wish) {
        const rec = rules.recordPostcard(wish)
        audio.playShutter(0)
        const p = rules.profile()
        const sum = lastSummary
        const dataUrl = renderPostcardDataUrl({
          serial: rec.serial,
          themeId: p.activeTheme,
          passTier: sum?.passTier ?? rules.session().activePass,
          grade: sum?.grade ?? p.bestGrade ?? 'S',
          score: sum?.score ?? p.bestScore,
          maxCombo: sum?.maxCombo ?? 0,
          emblemsCount: p.emblems.length,
          wish: p.customWish,
        })
        if (rec.unlocked) pushToast('解锁星辰徽章 · 光影藏家')
        return { dataUrl, serial: rec.serial }
      },
      onDownloadPostcard(dataUrl, serial) {
        if (downloadPostcard(dataUrl, `笑满天-梦幻城堡-${serial}.png`)) {
          audio.playShutter(0)
          pushToast(`典藏明信片 ${serial} 已保存，发平台炫耀吧`)
        }
      },
    })

    const canTurnBook = () => !(ctx.blocked?.() ?? false) && distTo(BOOK) < 1.85
    const canOpenPhoto = () => !(ctx.blocked?.() ?? false) && distTo(PHOTO) < 2.05

    const handleBookTurn = () => {
      const turn = rules.turnBook()
      const chap = BOOK_CHAPTERS[turn.chapter] ?? BOOK_CHAPTERS[0]
      pulse = Math.max(pulse, 0.85)
      particles.triggerBookSpark()
      audio.playPageTurn(turn.chapter, distTo(BOOK))
      if (turn.chapter === 3) {
        fireworkShowLeft = Math.max(fireworkShowLeft, 14)
        particles.launchVolley(2, 'mixed')
      }
      if (turn.newlyCompleted && turn.bonusTickets > 0) {
        pushToast(`${chap.name} · 读完四章赠 ${turn.bonusTickets} 体验券`)
      } else {
        pushToast(`${chap.name} · ${chap.quote}`)
      }
      processRuleEvents()
    }

    const completeTour = (night: number) => {
      const sum: TourSummary | null = rules.finishTour(night)
      if (!sum) return
      const rec = rules.recordPostcard()
      lastSummary = {
        serial: rec.serial,
        grade: sum.grade,
        score: sum.score,
        maxCombo: sum.maxCombo,
        reward: sum.reward + sum.firstClearBonus,
        passTier: rules.profile().sovereignUnlocked ? 'sovereign' : 'standard',
      }
      for (const msg of sum.toasts) pushToast(msg)
      pendingModalAfterExit = true
      fireworkShowLeft = Math.max(fireworkShowLeft, 16)
      particles.launchVolley(sum.grade === 'SSS' ? 6 : 3, 'mixed')
      processRuleEvents()
    }

    // 挂在 group.userData.castle 与全局只读探针口，供验收脚本与自动化 Agent 零侵入检查/触发奇观态
    const castleApi = {
      getState: () => ({
        profile: rules.profile(),
        session: rules.session(),
        balance: rules.balance(),
        budget: group.userData.budget,
        modalOpen: panel.modalOpen,
      }),
      openModal: (tab?: PanelTab) => panel.openModal(tab),
      closeModal: () => panel.closeModal(),
      grantDemoTickets: (n = 30) => rules.demoVaultGrant(n),
      selectPass: (t: PassTierId) => {
        const r = rules.selectPass(t)
        processRuleEvents()
        return r
      },
      selectTheme: (t: ThemeId) => {
        const ok = rules.selectTheme(t)
        processRuleEvents()
        return ok
      },
      fireVolley: (n = 8, pat: 'mixed' | 'sovereign' = 'sovereign') => {
        fireworkShowLeft = Math.max(fireworkShowLeft, 30)
        sovereignShowLeft = Math.max(sovereignShowLeft, 30)
        pulse = 1
        resonance = 1
        particles.launchVolley(n, pat)
      },
      turnBook: () => handleBookTurn(),
      setPitch: (rad: number) => {
        if (ctx.player && typeof ctx.player.pitch === 'number') ctx.player.pitch = rad
      },
      holdView: (pose: { lx: number; ly: number; lz: number; lookX: number; lookY: number; lookZ: number } | null) => {
        heldView = pose
      },
    }
    let heldView: { lx: number; ly: number; lz: number; lookX: number; lookY: number; lookZ: number } | null = null
    group.userData.castle = castleApi
    ;(globalThis as Record<string, unknown>).__mldDreamCastle = castleApi

    return {
      group,
      busy() {
        const r = ctx.ride?.()
        return Boolean((r && r.id === ID && r.stage === 'ride') || panel.modalOpen)
      },
      keys() {
        const r = ctx.ride?.()
        if (r && r.id === ID && r.stage === 'ride') return TOUR_KEYS
        return null
      },
      hud(): ModHud | null {
        const r = ctx.ride?.()
        if (r && r.id === ID && r.stage === 'ride') {
          const s = rules.session()
          const next = STAR_CUES.find(c => s.cueStates[c.id] === 'pending' && c.timeS - tourClock <= 2.2)
          if (next) return { prompt: `星轨共鸣 · ${next.label}`, act: '共鸣' }
          return { prompt: '按 F 洒下星愿流光', act: '星愿' }
        }
        if (panel.modalOpen) return null
        if (canTurnBook()) {
          const chap = BOOK_CHAPTERS[rules.session().bookChapter] ?? BOOK_CHAPTERS[0]
          return { prompt: `翻开魔法立体书 · ${chap.name}`, act: '翻页' }
        }
        if (canOpenPhoto()) {
          return { prompt: '印制梦幻城堡皇家典藏明信片', act: '明信片' }
        }
        return null
      },
      interact() {
        const r = ctx.ride?.()
        if (r && r.id === ID && r.stage === 'ride') return doStarHit()
        if (panel.modalOpen) return false
        if (canTurnBook()) {
          handleBookTurn()
          return true
        }
        if (canOpenPhoto()) {
          panel.openModal('postcard')
          return true
        }
        return false
      },
      takeToast() {
        return toasts.shift() ?? null
      },
      step(dt: number, t: number, night: number) {
        const stepDt = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0))
        lastNight = Math.min(1, Math.max(0, Number.isFinite(night) ? night : 0))

        const r = ctx.ride?.()
        const ridingNow = Boolean(r && r.id === ID && r.stage === 'ride')
        if (ridingNow && !inRide) {
          inRide = true
          tourClock = 0
          litSteps = 0
          lastJudge = null
          pendingModalAfterExit = false
          panel.closeModal()
          rules.beginTour(lastNight)
          pulse = 0.85
          resonance = rules.session().activePass === 'sovereign' ? 0.85 : rules.session().activePass === 'royal' ? 0.45 : 0.2
          if (rules.session().activePass !== 'standard') {
            particles.launchVolley(rules.session().activePass === 'sovereign' ? 6 : 3, 'mixed')
            fireworkShowLeft = Math.max(fireworkShowLeft, 20)
          }
          processRuleEvents()
        } else if (!ridingNow && inRide) {
          inRide = false
          completeTour(lastNight)
        }

        if (inRide) {
          tourClock += stepDt
          rules.stepTour(tourClock, stepDt, lastNight)
          processRuleEvents()
        } else if (pendingModalAfterExit && (!r || r.stage === 'idle')) {
          pendingModalAfterExit = false
          if (distToCastle() < 26) panel.openModal('postcard')
        }

        pulse = Math.max(0, pulse - stepDt * 1.15)
        const baseRes = inRide
          ? Math.min(1, 0.22 + rules.session().combo * 0.09 + (rules.session().climaxTriggered ? 0.35 : 0))
          : sovereignShowLeft > 0
            ? 0.9
            : lastNight * 0.25 + rules.session().bookChapter * 0.1
        resonance += (baseRes - resonance) * Math.min(1, stepDt * 3.5)
        fireworkShowLeft = Math.max(0, fireworkShowLeft - stepDt)
        sovereignShowLeft = Math.max(0, sovereignShowLeft - stepDt)

        const hideM = CASTLE_VIEW_DIST[tier]
        const dCastle = distToCastle()
        const dProps = Math.min(distTo(BOOK), distTo(PHOTO))
        const castleVis = inRide || dCastle <= hideM
        const innerVis = inRide || dCastle <= (mobile ? 16 : 26)
        const propsVis = dProps <= hideM
        const fxVis = castleVis || propsVis || (fireworkShowLeft > 0 && dCastle <= FIREWORK_VIS_M[tier])

        group.visible = castleVis || propsVis || fxVis
        // 12-09 主体不消失：城堡外壳 / 牌坊道具不再单独按距离藏（整组超距由 core/far-keep 画静态代理），只收城堡内景
        sceneRig.setVisible(true, true, innerVis)
        fxGroup.visible = fxVis

        const theme = activeTheme()
        if (group.visible) {
          shaders.update(t, lastNight, theme, pulse, resonance)
          const s = rules.session()
          const activeCue = s.touring
            ? STAR_CUES.findIndex(c => s.cueStates[c.id] === 'pending' && Math.abs(c.timeS - tourClock) <= CUE_WINDOW.aheadS)
            : -1
          sceneRig.update(stepDt, t, {
            night: lastNight,
            chapter: s.bookChapter,
            resonance,
            pulse,
            activeCueIdx: activeCue,
            litSteps: inRide ? litSteps : 0,
            tourActive: inRide,
            sovereign: sovereignShowLeft > 0 || s.activePass === 'sovereign' || rules.profile().sovereignUnlocked,
            themePrimary: theme.primary,
            themeAccent: theme.accent,
          })
          if (fxVis) particles.step(stepDt, t, lastNight, theme, resonance)
        }

        panel.update(buildOverview(), buildTourState())
      },
      postCrowd() {
        if (!heldView) return
        const pl = ctx.player as unknown as { camera?: THREE.PerspectiveCamera } | undefined
        const cam = pl?.camera
        if (!cam) return
        sceneRig.setVisible(true, true, true)
        fxGroup.visible = true
        group.visible = true
        group.updateWorldMatrix(true, false)
        const host = group.parent ?? group
        const posW = new THREE.Vector3(CASTLE_ORIGIN.x + heldView.lx, gy + heldView.ly, CASTLE_ORIGIN.z + heldView.lz)
        const lookW = new THREE.Vector3(CASTLE_ORIGIN.x + heldView.lookX, gy + heldView.lookY, CASTLE_ORIGIN.z + heldView.lookZ)
        host.localToWorld(posW)
        host.localToWorld(lookW)
        cam.position.copy(posW)
        cam.lookAt(lookW)
        cam.updateMatrixWorld()
      },
      reset() {
        heldView = null
        inRide = false
        tourClock = 0
        pulse = 0
        resonance = 0
        litSteps = 0
        fireworkShowLeft = 0
        sovereignShowLeft = 0
        pendingModalAfterExit = false
        lastJudge = null
        toasts.length = 0
        rules.resetSession()
        particles.reset()
        panel.closeModal()
      },
      dispose() {
        if (ctx.extra) {
          for (const post of posts) {
            const i = ctx.extra.indexOf(post)
            if (i >= 0) ctx.extra.splice(i, 1)
          }
        }
        if ((globalThis as Record<string, unknown>).__mldDreamCastle === castleApi) {
          delete (globalThis as Record<string, unknown>).__mldDreamCastle
        }
        panel.dispose()
        particles.dispose()
        sceneRig.dispose()
        shaders.dispose()
        audio.dispose()
        group.clear()
        group.removeFromParent()
      },
    }
  },
}

export default mod
