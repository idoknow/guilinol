/**
 * 御马摘星 · 律动盛典 —— 旋转木马动态声景与国风和声引擎（L1 · WebAudio 合成，零素材）。
 *
 * - 借主城共享 AudioContext（city-audio.ts）：不新建、不关闭；没开声 / 被挂起就静默跳过。
 * - 静音跟乘坐音效同一个开关（localStorage glol.rideSoundMuted = '1'，MUTE_KEY 与 musicbox.ts 同源）；页面隐藏不出声。
 * - 音色全复用 park/audio/voices.ts 的 playNote / playSfx；每次发声走一个临时总线增益，
 *   播完由静音守护振荡器 onended 统一 disconnect，不留节点。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { playNote, playSfx } from '../../audio/voices.ts'
import { JASMINE, JASMINE_BPM, MUTE_KEY } from './musicbox.ts'
import { parkSfxOut } from '../../audio/park-out.ts'

/** 五声羽/宫上行音阶（C5 D5 E5 G5 A5 C6 D6 E6 G6），与 game.ts STAR_SCALE 同表。 */
export const STAR_SCALE = [72, 74, 76, 79, 81, 84, 86, 88, 91] as const
const MASTER = 0.5

export type StarKind = 'star' | 'jade' | 'feast'
export type HitGrade = 'perfect' | 'good'
export type WishRarity = 'R' | 'SR' | 'SSR' | 'UR'

function muted(): boolean {
  if (typeof document !== 'undefined' && document.hidden) return true
  try {
    return globalThis.localStorage?.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

function ready(): AudioContext | null {
  if (muted()) return null
  const ac = existingCityAudio()
  if (!ac || ac.state !== 'running') return null
  return ac
}

/** 用户手势里调：把挂起的共享 AudioContext 叫醒。 */
export function wake(): void {
  const ac = existingCityAudio()
  if (ac && ac.state !== 'running') void resumeCityAudio(ac)
}

/**
 * 临时总线：level 音量，end 时刻播完后自动 disconnect（含总线自身）。
 * 守护振荡器零增益、不发声，只借它的 onended 做清理时钟。
 */
function bus(ac: AudioContext, level: number, end: number): GainNode {
  const g = ac.createGain()
  g.gain.value = Math.max(0, Math.min(1, level))
  g.connect(parkSfxOut(ac))
  const keep = ac.createOscillator()
  const keepGain = ac.createGain()
  keepGain.gain.value = 0
  keep.connect(keepGain)
  keepGain.connect(g)
  keep.start(ac.currentTime)
  keep.stop(Math.max(ac.currentTime + 0.05, end))
  keep.onended = () => {
    keep.onended = null
    keep.disconnect()
    keepGain.disconnect()
    g.disconnect()
  }
  return g
}

const clampIdx = (combo: number) => Math.max(0, Math.min(STAR_SCALE.length - 1, Math.floor(combo) - 1))

/**
 * 摘星命中：五声上行音阶随连击爬升。Perfect = 古琴 + 八音盒清脆双音泛音；
 * Good = 木琴 + 轻五度；feast 大环叠编钟和弦；Fever 态仙笛长音呼应。
 */
export function playStarHit(kind: StarKind, grade: HitGrade, combo: number, fever: boolean): void {
  const ac = ready()
  if (!ac) return
  const midi = STAR_SCALE[clampIdx(combo)] ?? 72
  const t = ac.currentTime + 0.01
  const g = bus(ac, MASTER, t + 2.2)
  if (grade === 'perfect') {
    playNote(ac, g, 'guqin', t, midi, 0.8, 0.5)
    playNote(ac, g, 'musicbox', t + 0.012, midi + 12, 0.5, 0.4)
    playNote(ac, g, 'musicbox', t + 0.024, midi + 7, 0.22, 0.35)
  } else {
    playNote(ac, g, 'marimba', t, midi, 0.55, 0.3)
    playNote(ac, g, 'musicbox', t + 0.02, midi + 7, 0.25, 0.3)
  }
  if (kind === 'feast') {
    playSfx(ac, g, 'chime', t + 0.03, 0.55)
    playNote(ac, g, 'guqin', t + 0.06, midi - 12, 0.4, 0.8)
  }
  if (fever) playNote(ac, g, 'flute', t + 0.06, midi + 12, 0.32, 1.2)
}

/** 进入星海盛典：五声金钟玉磬琶音 + 锣底。 */
export function playFeverFanfare(): void {
  const ac = ready()
  if (!ac) return
  const t = ac.currentTime + 0.01
  const g = bus(ac, MASTER, t + 2.6)
  const arp = [72, 76, 79, 84, 88, 91] as const
  arp.forEach((m, i) => {
    playNote(ac, g, 'musicbox', t + i * 0.07, m, 0.6, 0.5)
    if (i % 2 === 0) playNote(ac, g, 'guqin', t + i * 0.07, m - 12, 0.3, 0.6)
  })
  playSfx(ac, g, 'chime', t + 0.45, 0.5)
  playSfx(ac, g, 'gong', t + 0.5, 0.3)
  playNote(ac, g, 'flute', t + 0.55, 91, 0.3, 1.4)
}

/** 祈愿抽卡仪式：R 清铃、SR 古筝扫弦、SSR/UR 金钟 + 笛鸣 + 八音盒瀑布琶音。 */
export function playWishReveal(rarity: WishRarity): void {
  const ac = ready()
  if (!ac) return
  const t = ac.currentTime + 0.01
  if (rarity === 'R') {
    const g = bus(ac, MASTER * 0.8, t + 1.2)
    playNote(ac, g, 'musicbox', t, 88, 0.55, 0.5)
    playNote(ac, g, 'musicbox', t + 0.09, 91, 0.35, 0.5)
    return
  }
  if (rarity === 'SR') {
    const g = bus(ac, MASTER, t + 1.8)
    const sweep = [60, 64, 67, 72, 76] as const
    sweep.forEach((m, i) => playNote(ac, g, 'guqin', t + i * 0.05, m, 0.6, 0.5))
    playNote(ac, g, 'musicbox', t + 0.3, 84, 0.45, 0.6)
    playNote(ac, g, 'musicbox', t + 0.4, 88, 0.35, 0.6)
    return
  }
  const royal = rarity === 'UR'
  const g = bus(ac, MASTER, t + (royal ? 4.2 : 3.2))
  playSfx(ac, g, 'gong', t, royal ? 0.55 : 0.4)
  playSfx(ac, g, 'chime', t + 0.25, 0.55)
  playNote(ac, g, 'flute', t + 0.4, 88, 0.35, 1.6)
  const fall = [91, 88, 84, 81, 79, 76] as const
  fall.forEach((m, i) => playNote(ac, g, 'musicbox', t + 0.5 + i * 0.07, m, 0.5, 0.4))
  const rise = [76, 79, 81, 84, 88, 91] as const
  rise.forEach((m, i) => playNote(ac, g, 'musicbox', t + 1.1 + i * 0.08, m + (royal ? 12 : 0), 0.55, 0.5))
  if (royal) {
    playSfx(ac, g, 'gong', t + 1.8, 0.35)
    playSfx(ac, g, 'chime', t + 2.0, 0.5)
    playNote(ac, g, 'flute', t + 2.1, 96, 0.3, 1.8)
    rise.forEach((m, i) => playNote(ac, g, 'musicbox', t + 2.3 + i * 0.06, m + 12, 0.4, 0.4))
  }
}

/** 盛典孔明灯 / 烟花绽放：柔和华丽烟火簇 + 编钟回响；royal 加金锣底。 */
export function playGalaBurst(royal: boolean): void {
  const ac = ready()
  if (!ac) return
  const t = ac.currentTime + 0.01
  const g = bus(ac, MASTER * (royal ? 1 : 0.8), t + 3.4)
  const sparkle = [84, 88, 91, 96, 91, 88] as const
  sparkle.forEach((m, i) => playNote(ac, g, 'musicbox', t + i * 0.055, m, 0.4, 0.35))
  playSfx(ac, g, 'chime', t + 0.35, 0.45)
  playNote(ac, g, 'flute', t + 0.3, 84, 0.22, 1.0)
  if (royal) {
    playSfx(ac, g, 'gong', t + 0.1, 0.45)
    playSfx(ac, g, 'chime', t + 0.9, 0.3)
  }
}

/** 八音盒曲目（公有领域国风经典主旋律，[MIDI, 拍]，C 调高八度奏）。 */
type Track = { title: string; bpm: number; notes: readonly (readonly [number, number])[] }

/** 《彩云追月》主旋律（任光，1935，公有领域）：舒缓摇曳。 */
const CAIYUN: Track = {
  title: '彩云追月',
  bpm: 76,
  notes: [
    [64, 1], [67, 0.5], [69, 0.5], [72, 1.5], [69, 0.5], [67, 0.5], [64, 0.5], [62, 1],
    [64, 1], [67, 0.5], [69, 0.5], [72, 1], [74, 0.5], [72, 0.5], [69, 1], [67, 2],
    [69, 1], [72, 0.5], [74, 0.5], [76, 1.5], [74, 0.5], [72, 0.5], [69, 0.5], [67, 1],
    [64, 0.5], [67, 0.5], [69, 1], [67, 0.5], [64, 0.5], [62, 1], [60, 2],
  ],
}
/** 《步步高》欢快主旋律（吕文成，1930s，公有领域）：明快跳进。 */
const BUBUGAO: Track = {
  title: '步步高',
  bpm: 120,
  notes: [
    [67, 0.5], [69, 0.5], [72, 0.5], [72, 0.5], [74, 0.5], [72, 0.5], [69, 0.5], [67, 0.5],
    [64, 0.5], [67, 0.5], [69, 1], [67, 0.5], [64, 0.5], [62, 0.5], [64, 0.5], [67, 1],
    [72, 0.5], [74, 0.5], [76, 0.5], [76, 0.5], [79, 0.5], [76, 0.5], [74, 0.5], [72, 0.5],
    [69, 0.5], [72, 0.5], [74, 1], [72, 0.5], [69, 0.5], [67, 0.5], [69, 0.5], [72, 2],
  ],
}

export interface MusicBoxTrack {
  /** 总增益（初始 0，调用方按距离衰减调）。 */
  gain: GainNode
  /** 预计播完时刻（AudioContext 时间轴）。 */
  end: number
  title: string
  durationS: number
}

/**
 * 奏一首八音盒曲目：0《茉莉花》/ 1《彩云追月》/ 2《步步高》。
 * 音符全部预排到 AudioContext 时间轴；静音时返回零增益空壳。播完总线自动 disconnect。
 */
export function playMusicBoxTrack(ac: AudioContext, trackIndex: 0 | 1 | 2): MusicBoxTrack {
  const track: Track = trackIndex === 0
    ? { title: '茉莉花', bpm: JASMINE_BPM, notes: JASMINE }
    : trackIndex === 1 ? CAIYUN : BUBUGAO
  const beat = 60 / track.bpm
  const beats = track.notes.reduce((s, n) => s + n[1], 0)
  const durationS = beats * beat
  const gain = ac.createGain()
  gain.gain.value = 0
  gain.connect(parkSfxOut(ac))
  if (muted()) return { gain, end: ac.currentTime, title: track.title, durationS: 0 }
  let t = ac.currentTime + 0.08
  for (const [m, b] of track.notes) {
    playNote(ac, gain, 'musicbox', t, m + 12, 0.62, Math.max(0.4, b * beat * 1.4))
    // 长音加轻五度泛音（八音盒梳片和音，与 musicbox.playJasmine 同式）
    if (b >= 1) playNote(ac, gain, 'musicbox', t + 0.012, m + 12 + 7, 0.18, b * beat)
    t += b * beat
  }
  const end = t + 1.5
  const keep = ac.createOscillator()
  const keepGain = ac.createGain()
  keepGain.gain.value = 0
  keep.connect(keepGain)
  keepGain.connect(gain)
  keep.start(ac.currentTime)
  keep.stop(end)
  keep.onended = () => {
    keep.onended = null
    keep.disconnect()
    keepGain.disconnect()
    gain.disconnect()
  }
  return { gain, end, title: track.title, durationS }
}