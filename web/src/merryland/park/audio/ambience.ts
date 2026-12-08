/**
 * 乐满地园区声景运行时（L2）。
 * 复用宿主 city-audio.ts 共享 AudioContext（绝不 new / close）；
 * 每帧在 update() 内推进片区 BGM 文件循环（懒加载 AAC + 接缝交叉淡化，见 bgm-loop.ts）、
 * 空间化点声源、人群底噪与夜间虫鸣。
 */
import type {
  Ambience,
  AmbienceListener,
  BgmSpec,
  LandId,
  SoundSourceSpec,
} from '../core/types.ts'
import {
  bgmWeightsSmooth,
  createSeededRng,
  crowdBedGain,
  dbToGain,
  distanceEdgeFade,
  hashString,
  nightBgmDb,
  nightInsectGain,
  pickVoices,
} from './mix.ts'
import { BGM_FILE_URL } from './bgm-files.ts'
import {
  bgmLoopPosition,
  disposeBgmLoopNow,
  pumpBgmLoop,
  startBgmLoop,
  stopBgmLoop,
  type BgmLoop,
} from './bgm-loop.ts'
import {
  createCrowdBed,
  createParkMasterChain,
  isContinuousSoundKind,
  playSfx,
  type ParkMasterChain,
  type SfxHandle,
} from './voices.ts'

/** 与 drinks/audio 共享的静音本地存储键与同步事件。 */
const RIDE_SOUND_STORAGE_KEY = 'glol.rideSoundMuted'
const RIDE_SOUND_EVENT = 'glol:ride-sound'

const VOICE_FADE_S = 0.5
const NIGHT_MOOD_CROSSFADE_S = 4
const MASTER_RAMP_S = 0.15
/** 片区权重 ≥ 此值才起播；起播后降到 BGM_STOP_THRESHOLD 以下才停（留一点滞回，边界抖动不反复起停）。 */
const BGM_ACTIVE_THRESHOLD = 0.01
const BGM_STOP_THRESHOLD = 0.005
/** 解码后的 PCM 很占内存（单首约 50 MB）：离开某片区这么久后释放其 AudioBuffer，再进入时重新取（走 HTTP 缓存）。 */
const BGM_EVICT_AFTER_S = 45
/** 同时驻留的已解码曲目上限（含正在播的）；超出则释放最久没人用的。 */
const BGM_MAX_RESIDENT = 2
const BGM_LOAD_MAX_ATTEMPTS = 3
const BGM_LOAD_RETRY_MS = 15000
const BGM_EVICT_CHECK_S = 2
const REF_DISTANCE_M = 4
const LISTENER_EAR_Y = 1.5
const MAX_ACTIVE_VOICES = 8
/**
 * 设施点声源降噪（老板反馈「镜头对准设施就很嘈杂」）：合成噪声做的机械嗡鸣 / 尖叫 / 棘轮 / 引擎听着全是沙沙底噪，
 * 在换成实录素材前一律静音；水声、人群底噪减半，其余（铃、八音盒、锣、鸟、闸机）照旧。
 */
const SFX_KIND_GAIN: Partial<Record<SoundSourceSpec['kind'], number>> = {
  machine: 0,
  engine: 0,
  scream: 0,
  'chain-lift': 0,
  water: 0.5,
  splash: 0.5,
  insects: 0.6,
}
const CROWD_BED_SCALE = 0.4

function sfx(ac: AudioContext, dest: AudioNode, kind: SoundSourceSpec['kind'], t: number, gain: number, seed: number): SfxHandle | undefined {
  const k = SFX_KIND_GAIN[kind] ?? 1
  if (k <= 0) return undefined
  return playSfx(ac, dest, kind, t, gain * k, seed)
}

/** 片区 BGM 总线：老板定降 60%（只压音乐，点声源 / 人群底噪不动）。 */
export const BGM_BUS_GAIN = 0.4
/**
 * 文件曲目额外微调（线性）。老板定 BGM = 旧响度的 40%：文件已归一到 -18 LUFS，实测同样的 spec.gain × 总线 0.4 下
 * 比旧合成音序器平均响约 7 dB（合成曲 ≈ -46 dBFS RMS，文件曲 ≈ -39 dBFS RMS）；
 * 0.45 ≈ 与旧合成曲响度持平（-7 dB），BGM_BUS_GAIN 0.4 不动。
 */
const BGM_FILE_TRIM = 0.45

/** 一个片区的 BGM：片区总推子（权重 × spec.gain × 夜间系数）→ 总线；loop 为 null 即停排。 */
interface BgmLandRuntime {
  readonly land: LandId
  readonly spec: BgmSpec
  readonly gain: GainNode
  loop: BgmLoop | null
  /** 停排时的曲内位置（秒），重新起播时续上。 */
  resumePos: number
}

interface BgmLoadState {
  state: 'idle' | 'loading' | 'ready' | 'failed'
  attempts: number
  retryAt: number
}

/** decodeAudioData 的 Promise 封装：旧 Safari 只有回调形式；新内核两种都有，吞掉多余 Promise 的拒绝避免重复报错。 */
function decodeAudio(ac: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    const p = ac.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined
    if (p && typeof p.catch === 'function') p.catch(() => {})
  })
}

interface ActiveSourceSlot {
  readonly spec: SoundSourceSpec
  readonly panner: PannerNode
  readonly envGain: GainNode
  readonly rng: () => number
  fade: number
  fadingOut: boolean
  loopHandle: SfxHandle | null
  nextTriggerInS: number
  triggerCount: number
}

function readSharedMuted(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(RIDE_SOUND_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function isPageHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden)
}

function setListenerPose(ctx: AudioContext, x: number, y: number, z: number, yaw: number): void {
  const listener = ctx.listener
  const now = ctx.currentTime
  const fx = -Math.sin(yaw)
  const fz = -Math.cos(yaw)

  if (listener.positionX && listener.forwardX && listener.upX) {
    listener.positionX.setValueAtTime(x, now)
    listener.positionY.setValueAtTime(y, now)
    listener.positionZ.setValueAtTime(z, now)
    listener.forwardX.setValueAtTime(fx, now)
    listener.forwardY.setValueAtTime(0, now)
    listener.forwardZ.setValueAtTime(fz, now)
    listener.upX.setValueAtTime(0, now)
    listener.upY.setValueAtTime(1, now)
    listener.upZ.setValueAtTime(0, now)
    return
  }

  const legacy = listener as AudioListener & {
    setPosition?: (px: number, py: number, pz: number) => void
    setOrientation?: (
      ox: number,
      oy: number,
      oz: number,
      ux: number,
      uy: number,
      uz: number,
    ) => void
  }
  legacy.setPosition?.(x, y, z)
  legacy.setOrientation?.(fx, 0, fz, 0, 1, 0)
}

function setPannerPosition(panner: PannerNode, now: number, x: number, y: number, z: number): void {
  if (panner.positionX) {
    panner.positionX.setValueAtTime(x, now)
    panner.positionY.setValueAtTime(y, now)
    panner.positionZ.setValueAtTime(z, now)
    return
  }
  const legacy = panner as PannerNode & {
    setPosition?: (px: number, py: number, pz: number) => void
  }
  legacy.setPosition?.(x, y, z)
}

function createSpatialPanner(ctx: AudioContext, spec: SoundSourceSpec, now: number): PannerNode {
  const panner = ctx.createPanner()
  panner.panningModel = 'equalpower'
  panner.distanceModel = 'inverse'
  panner.refDistance = REF_DISTANCE_M
  panner.maxDistance = Math.max(REF_DISTANCE_M, spec.radiusM)
  panner.rolloffFactor = 1.6
  setPannerPosition(panner, now, spec.at[0], spec.y ?? LISTENER_EAR_Y, spec.at[1])
  return panner
}

function sampleInterval(everyS: readonly [number, number], rng: () => number): number {
  const lo = Math.max(0.2, Math.min(everyS[0], everyS[1]))
  const hi = Math.max(lo, Math.max(everyS[0], everyS[1]))
  return lo + (hi - lo) * rng()
}

export function createAmbience(opts: {
  sources: readonly SoundSourceSpec[]
  bgm: Readonly<Partial<Record<LandId, BgmSpec>>>
}): Ambience {
  const sourceList = [...opts.sources]
  const sourceById = new Map<string, SoundSourceSpec>()
  for (const s of sourceList) sourceById.set(s.id, s)

  let ctx: AudioContext | null = null
  let chain: ParkMasterChain | null = null
  let bgmBus: GainNode | null = null
  let crowdBed: SfxHandle | null = null
  let insectBed: SfxHandle | null = null

  const bgmRuntimes: BgmLandRuntime[] = []
  /** 已解码的片区曲目（跨 start() 重建保留；AudioBuffer 与具体 ctx 无关，不同采样率会自动重采样）。 */
  const bgmBuffers = new Map<LandId, AudioBuffer>()
  const bgmLoad = new Map<LandId, BgmLoadState>()
  const bgmLastWantedS = new Map<LandId, number>()
  let bgmAbort: AbortController | null = null
  let bgmClockS = 0
  let bgmEvictAcc = 0
  const activeSlots = new Map<string, ActiveSourceSlot>()
  const pickedIds: string[] = []
  const pickedSet = new Set<string>()
  const nightLinearAtten = dbToGain(nightBgmDb)

  let disposed = false
  let muted = readSharedMuted()
  let masterTarget = 1
  let smoothedWeights: Partial<Record<LandId, number>> = {}
  let nightBlend = 0
  let mutePollAcc = 0
  let lastListener: AmbienceListener | null = null
  let oneShotTriggerSeq = 0

  function effectiveMaster(): number {
    return muted || isPageHidden() ? 0 : masterTarget
  }

  function applyMasterGain(rampS: number): void {
    if (!ctx || !chain) return
    const now = ctx.currentTime
    const target = effectiveMaster()
    const param = chain.master.gain
    try {
      param.cancelScheduledValues(now)
      param.setValueAtTime(param.value, now)
      if (rampS > 0 && ctx.state === 'running') {
        param.linearRampToValueAtTime(target, now + rampS)
      } else {
        param.setValueAtTime(target, now)
      }
    } catch {
      param.value = target
    }
  }

  function tearDownGraph(): void {
    crowdBed?.stop()
    crowdBed = null
    insectBed?.stop()
    insectBed = null

    for (const slot of activeSlots.values()) {
      slot.loopHandle?.stop()
      slot.loopHandle = null
      try {
        slot.envGain.disconnect()
      } catch {
        // 已断开
      }
      try {
        slot.panner.disconnect()
      } catch {
        // 已断开
      }
    }
    activeSlots.clear()

    for (const rt of bgmRuntimes) {
      if (rt.loop) disposeBgmLoopNow(rt.loop)
      rt.loop = null
      try {
        rt.gain.disconnect()
      } catch {
        // 已断开
      }
    }
    bgmRuntimes.length = 0

    if (bgmBus) {
      try {
        bgmBus.disconnect()
      } catch {
        // 已断开
      }
      bgmBus = null
    }

    chain?.dispose()
    chain = null
  }

  function buildGraph(ac: AudioContext): void {
    chain = createParkMasterChain(ac, effectiveMaster())
    bgmBus = ac.createGain()
    bgmBus.gain.value = BGM_BUS_GAIN
    bgmBus.connect(chain.input)

    for (const land of Object.keys(opts.bgm) as LandId[]) {
      const spec = opts.bgm[land]
      if (!spec || !BGM_FILE_URL[land]) continue
      const gain = ac.createGain()
      gain.gain.value = 0
      gain.connect(bgmBus)
      bgmRuntimes.push({ land, spec, gain, loop: null, resumePos: 0 })
    }

    crowdBed = createCrowdBed(ac, chain.input, 0)
    insectBed = playSfx(ac, chain.input, 'insects', ac.currentTime, 0, 7717) ?? null
  }

  /** 停排某片区：记下曲内位置（恢复时续上），出口快速淡出后释放 source。 */
  function pauseBgmLand(rt: BgmLandRuntime, now: number): void {
    const loop = rt.loop
    if (!loop) return
    rt.resumePos = bgmLoopPosition(loop, now)
    rt.loop = null
    stopBgmLoop(loop, now)
  }

  function pauseAllBgmTracks(): void {
    const now = ctx ? ctx.currentTime : 0
    for (const rt of bgmRuntimes) pauseBgmLand(rt, now)
  }

  function stepBgmLand(
    ac: AudioContext,
    rt: BgmLandRuntime,
    weight: number,
    gainValue: number,
    now: number,
    canPlay: boolean,
  ): void {
    rt.gain.gain.setTargetAtTime(canPlay ? gainValue : 0, now, 0.08)
    const buffer = bgmBuffers.get(rt.land)
    const threshold = rt.loop ? BGM_STOP_THRESHOLD : BGM_ACTIVE_THRESHOLD
    if (!canPlay || !buffer || weight < threshold) {
      pauseBgmLand(rt, now)
      return
    }
    if (rt.loop) pumpBgmLoop(ac, rt.loop, now)
    else rt.loop = startBgmLoop(ac, rt.gain, buffer, rt.resumePos, now)
  }

  /** 懒加载：fetch + decodeAudioData，成功后缓存；失败静默（限次重试），绝不抛错。 */
  function ensureBgmBuffer(ac: AudioContext, land: LandId): void {
    const url = BGM_FILE_URL[land]
    if (!url || bgmBuffers.has(land)) return
    let st = bgmLoad.get(land)
    if (!st) {
      st = { state: 'idle', attempts: 0, retryAt: 0 }
      bgmLoad.set(land, st)
    }
    if (st.state === 'loading' || st.state === 'ready') return
    if (st.state === 'failed' && (st.attempts >= BGM_LOAD_MAX_ATTEMPTS || Date.now() < st.retryAt)) return
    const state = st
    state.state = 'loading'
    state.attempts += 1
    bgmAbort ??= typeof AbortController === 'function' ? new AbortController() : null
    void (async () => {
      try {
        const res = await fetch(url, bgmAbort ? { signal: bgmAbort.signal } : undefined)
        if (!res.ok) throw new Error(`bgm ${land}: HTTP ${res.status}`)
        const data = await res.arrayBuffer()
        if (disposed) return
        const buf = await decodeAudio(ac, data)
        if (disposed) return
        if (!(buf.duration > 1)) throw new Error(`bgm ${land}: empty buffer`)
        bgmBuffers.set(land, buf)
        state.state = 'ready'
      } catch {
        // 静默跳过：该片区暂时无 BGM，其余声景不受影响
        state.state = 'failed'
        state.retryAt = Date.now() + BGM_LOAD_RETRY_MS
      }
    })()
  }

  /** 释放久未使用 / 超出驻留上限的已解码曲目（正在播的不动）。 */
  function evictBgmBuffers(): void {
    const playing = new Set<LandId>()
    for (const rt of bgmRuntimes) if (rt.loop) playing.add(rt.land)
    const idle = [...bgmBuffers.keys()].filter(land => !playing.has(land))
    idle.sort((a, b) => (bgmLastWantedS.get(a) ?? 0) - (bgmLastWantedS.get(b) ?? 0))
    let resident = bgmBuffers.size
    for (const land of idle) {
      if (bgmLastWantedS.get(land) === bgmClockS) continue // 本帧仍被需要（正在过渡），不释放
      const stale = bgmClockS - (bgmLastWantedS.get(land) ?? 0) > BGM_EVICT_AFTER_S
      if (!stale && resident <= BGM_MAX_RESIDENT) continue
      bgmBuffers.delete(land)
      bgmLoad.delete(land)
      resident -= 1
    }
  }

  function destroySlot(id: string, slot: ActiveSourceSlot): void {
    slot.loopHandle?.stop()
    slot.loopHandle = null
    try {
      slot.envGain.disconnect()
    } catch {
      // 已断开
    }
    try {
      slot.panner.disconnect()
    } catch {
      // 已断开
    }
    activeSlots.delete(id)
  }

  function ensureSlot(ac: AudioContext, spec: SoundSourceSpec, now: number): ActiveSourceSlot {
    const existing = activeSlots.get(spec.id)
    if (existing) {
      existing.fadingOut = false
      return existing
    }
    const panner = createSpatialPanner(ac, spec, now)
    const envGain = ac.createGain()
    envGain.gain.value = 0
    envGain.connect(panner)
    if (chain) panner.connect(chain.input)

    const rng = createSeededRng(hashString(spec.id))
    let loopHandle: SfxHandle | null = null
    let nextTriggerInS = Infinity

    if (!spec.attraction) {
      if (spec.everyS) {
        nextTriggerInS = sampleInterval(spec.everyS, rng) * (0.25 + 0.75 * rng())
      } else if (isContinuousSoundKind(spec.kind)) {
        loopHandle = sfx(ac, envGain, spec.kind, now, spec.gain, hashString(spec.id)) ?? null
      } else {
        // 非持续型且未配置 everyS：按温和自然周期轮播，避免静默
        nextTriggerInS = 0.15 + rng() * 0.4
      }
    }

    const slot: ActiveSourceSlot = {
      spec,
      panner,
      envGain,
      rng,
      fade: 0,
      fadingOut: false,
      loopHandle,
      nextTriggerInS,
      triggerCount: 0,
    }
    activeSlots.set(spec.id, slot)
    return slot
  }

  function onRideSoundEvent(ev: Event): void {
    if (disposed) return
    const detail = (ev as CustomEvent<{ muted?: boolean }>).detail
    const nextMuted = typeof detail?.muted === 'boolean' ? detail.muted : readSharedMuted()
    if (nextMuted !== muted) {
      muted = nextMuted
      if (muted) pauseAllBgmTracks()
      applyMasterGain(0.08)
    }
  }

  function onStorageEvent(ev: StorageEvent): void {
    if (disposed || ev.key !== RIDE_SOUND_STORAGE_KEY) return
    const nextMuted = ev.newValue === '1'
    if (nextMuted !== muted) {
      muted = nextMuted
      if (muted) pauseAllBgmTracks()
      applyMasterGain(0.08)
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(RIDE_SOUND_EVENT, onRideSoundEvent)
    window.addEventListener('storage', onStorageEvent)
  }

  return {
    start(ac: AudioContext): void {
      if (disposed) return
      if (ctx === ac && chain) return
      tearDownGraph()
      ctx = ac
      muted = readSharedMuted()
      buildGraph(ac)
    },

    update(listener: AmbienceListener, dt: number): void {
      if (disposed) return
      lastListener = listener
      const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.5, dt) : 0

      // 周期性兜底同步 localStorage 静音状态
      mutePollAcc += safeDt
      if (mutePollAcc >= 0.5) {
        mutePollAcc = 0
        const nextMuted = readSharedMuted()
        if (nextMuted !== muted) {
          muted = nextMuted
          if (muted) pauseAllBgmTracks()
          applyMasterGain(0.08)
        }
      }

      // 纯逻辑状态持续平滑推进
      smoothedWeights = bgmWeightsSmooth(smoothedWeights, listener.weights, safeDt, 3)
      const targetNight = Math.max(0, Math.min(1, Number.isFinite(listener.night) ? listener.night : 0))
      const nightStep = safeDt / NIGHT_MOOD_CROSSFADE_S
      if (nightBlend < targetNight) {
        nightBlend = Math.min(targetNight, nightBlend + nightStep)
      } else if (nightBlend > targetNight) {
        nightBlend = Math.max(targetNight, nightBlend - nightStep)
      }

      // 片区 BGM 懒加载：权重首次 > 0 才取（静音 / 隐藏时不取；之后每帧重判，解除静音即补取）。
      // 放在 ctx 运行判断之前：首个手势前就可以把曲子解码好，resume 后立刻有声。
      bgmClockS += safeDt
      if (ctx && !muted && !isPageHidden()) {
        for (const rt of bgmRuntimes) {
          if ((listener.weights[rt.land] ?? 0) > 0) {
            bgmLastWantedS.set(rt.land, bgmClockS)
            ensureBgmBuffer(ctx, rt.land)
          }
        }
      }
      for (const rt of bgmRuntimes) if (rt.loop) bgmLastWantedS.set(rt.land, bgmClockS)
      bgmEvictAcc += safeDt
      if (bgmEvictAcc >= BGM_EVICT_CHECK_S) {
        bgmEvictAcc = 0
        evictBgmBuffers()
      }

      // AudioContext 未运行则静默等待，不报错
      if (!ctx || !chain || ctx.state !== 'running') {
        pauseAllBgmTracks()
        return
      }

      const now = ctx.currentTime
      const hidden = isPageHidden()
      const canPlay = !muted && !hidden

      // 切后台/恢复时同步主音量
      applyMasterGain(0.08)

      // 1. 监听者位置与朝向
      setListenerPose(ctx, listener.x, LISTENER_EAR_Y, listener.z, listener.yaw)

      // 2. 片区 BGM：权重 × spec.gain × 夜间系数（4 s 渐入 -4 dB）→ 片区推子；片区间按平滑权重交叉淡化。
      //    每片区只有一首文件曲，夜间不再换 nightMood，只做 -4 dB。
      const nightGainFactor = 1 + (nightLinearAtten - 1) * nightBlend
      for (const rt of bgmRuntimes) {
        const w = smoothedWeights[rt.land] ?? 0
        const baseGain = w * Math.max(0, rt.spec.gain) * BGM_FILE_TRIM * nightGainFactor
        stepBgmLand(ctx, rt, w, baseGain, now, canPlay)
      }

      // 3. 空间点声源选择、0.5 s 淡入淡出与间歇触发
      pickVoices(sourceList, listener.x, listener.z, listener.night, MAX_ACTIVE_VOICES, pickedIds)
      pickedSet.clear()
      for (const id of pickedIds) pickedSet.add(id)

      for (const id of pickedIds) {
        const spec = sourceById.get(id)
        if (spec) ensureSlot(ctx, spec, now)
      }

      for (const [id, slot] of activeSlots) {
        if (!pickedSet.has(id)) {
          slot.fadingOut = true
        }
        const fadeDelta = safeDt / VOICE_FADE_S
        if (slot.fadingOut) {
          slot.fade = Math.max(0, slot.fade - fadeDelta)
          if (slot.fade <= 0) {
            destroySlot(id, slot)
            continue
          }
        } else {
          slot.fade = Math.min(1, slot.fade + fadeDelta)
        }

        const dist = Math.hypot(slot.spec.at[0] - listener.x, slot.spec.at[1] - listener.z)
        const edge = distanceEdgeFade(dist, REF_DISTANCE_M, slot.spec.radiusM)
        slot.envGain.gain.setTargetAtTime(canPlay ? slot.fade * edge : 0, now, 0.04)

        // 间歇型或自动轮播型声源定时触发（attraction 同步型仅在 trigger() 时响）
        if (canPlay && !slot.fadingOut && !slot.spec.attraction && !slot.loopHandle) {
          slot.nextTriggerInS -= safeDt
          if (slot.nextTriggerInS <= 0) {
            slot.triggerCount += 1
            const seed = hashString(slot.spec.id) ^ Math.imul(slot.triggerCount, 0x45d9f3b)
            sfx(ctx, slot.envGain, slot.spec.kind, now, slot.spec.gain, seed)
            slot.nextTriggerInS = slot.spec.everyS
              ? sampleInterval(slot.spec.everyS, slot.rng)
              : 1.8 + slot.rng() * 0.6
          }
        }
      }

      // 4. 人群底噪与夜间虫鸣床底
      crowdBed?.setGain(canPlay ? crowdBedGain(listener.crowdNear, listener.night) * CROWD_BED_SCALE : 0, now)
      insectBed?.setGain(canPlay ? nightInsectGain(listener.night) : 0, now)
    },

    trigger(sourceId: string): void {
      if (disposed || muted || isPageHidden()) return
      if (!ctx || !chain || ctx.state !== 'running') return
      const spec = sourceById.get(sourceId)
      if (!spec) return

      const now = ctx.currentTime
      oneShotTriggerSeq += 1
      const seed = hashString(spec.id) ^ Math.imul(oneShotTriggerSeq, 0x27d4eb2d)

      const slot = activeSlots.get(sourceId)
      if (slot && !slot.fadingOut) {
        sfx(ctx, slot.envGain, spec.kind, now, spec.gain, seed)
        return
      }

      // 尚未入池（如刚进入半径或外部手动触发）：在半径内或无监听者位置时，临时建槽淡入触发
      if (lastListener) {
        const dist = Math.hypot(spec.at[0] - lastListener.x, spec.at[1] - lastListener.z)
        if (dist > spec.radiusM) return
      }
      const created = ensureSlot(ctx, spec, now)
      created.fade = 1
      const dist = lastListener
        ? Math.hypot(spec.at[0] - lastListener.x, spec.at[1] - lastListener.z)
        : 0
      created.envGain.gain.setValueAtTime(distanceEdgeFade(dist, REF_DISTANCE_M, spec.radiusM), now)
      sfx(ctx, created.envGain, spec.kind, now, spec.gain, seed)
    },

    setMaster(gain: number): void {
      if (disposed || !Number.isFinite(gain)) return
      masterTarget = Math.max(0, Math.min(1, gain))
      applyMasterGain(MASTER_RAMP_S)
    },

    dispose(): void {
      if (disposed) return
      disposed = true
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener(RIDE_SOUND_EVENT, onRideSoundEvent)
        window.removeEventListener('storage', onStorageEvent)
      }
      tearDownGraph()
      bgmAbort?.abort()
      bgmAbort = null
      bgmBuffers.clear()
      bgmLoad.clear()
      bgmLastWantedS.clear()
      // 绝不 close 共享 AudioContext，仅释放引用
      ctx = null
      lastListener = null
    },
  }
}
