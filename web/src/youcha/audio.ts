/**
 * 打油茶店的声音：全部 WebAudio 现合成，不下载文件。
 * 常驻层（柴火、翻炒、倒水、沸腾、倒茶）按状态调音量；一次性的（捶、节拍、加柴、撒料、铜钱、碗）按事件响。
 */
import {audioCtor} from '../city-audio'
import type {Shop, ShopEvent} from './shop'
import {must} from './rules'

interface Layer {
  gain: GainNode
  filter: BiquadFilterNode
  src: AudioBufferSourceNode
}

export function createShopAudio(shop: Shop) {
  const Ctor = audioCtor()
  let ctx: AudioContext | null = null
  try {
    ctx = Ctor ? new Ctor() : null
  } catch {
    ctx = null
  }
  if (!ctx) return {update() {}, resume() {}, dispose() {}}
  const ac = ctx
  const st = shop.station
  const master = ac.createGain()
  master.gain.value = 0.55
  master.connect(ac.destination)

  // 白噪声和褐噪声各一段，循环用
  const noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate)
  const brown = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate)
  {
    const w = noise.getChannelData(0)
    const b = brown.getChannelData(0)
    let last = 0
    for (let i = 0; i < w.length; i++) {
      const r = Math.random() * 2 - 1 // rng:audio
      w[i] = r
      last = (last + 0.02 * r) / 1.02
      b[i] = last * 3.5
    }
  }

  function layer(buf: AudioBuffer, type: BiquadFilterType, freq: number, q: number): Layer {
    const src = ac.createBufferSource()
    src.buffer = buf
    src.loop = true
    src.loopStart = Math.random() * 1.5 // rng:audio
    const filter = ac.createBiquadFilter()
    filter.type = type
    filter.frequency.value = freq
    filter.Q.value = q
    const gain = ac.createGain()
    gain.gain.value = 0
    src.connect(filter).connect(gain).connect(master)
    src.start(0, src.loopStart)
    return {gain, filter, src}
  }
  const fire = layer(brown, 'lowpass', 520, 0.4)
  const sizzle = layer(noise, 'bandpass', 5200, 0.9)
  const pour = layer(noise, 'bandpass', 1100, 1.4)
  const rumble = layer(brown, 'lowpass', 260, 0.6)
  const teaPour = layer(noise, 'bandpass', 650, 2.2)
  const set = (l: Layer, v: number, k = 0.08) => l.gain.gain.setTargetAtTime(v, ac.currentTime, k)

  function blip(freq: number, dur: number, vol: number, type: OscillatorType = 'sine', drop = 0, at = 0): void {
    const t = ac.currentTime + at
    const o = ac.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (drop) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * drop), t + dur)
    const g = ac.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g).connect(master)
    o.start(t)
    o.stop(t + dur + 0.02)
  }
  function burst(freq: number, q: number, dur: number, vol: number, type: BiquadFilterType = 'bandpass', at = 0): void {
    const t = ac.currentTime + at
    const s = ac.createBufferSource()
    s.buffer = noise
    const f = ac.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const g = ac.createGain()
    g.gain.setValueAtTime(vol, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    s.connect(f).connect(g).connect(master)
    s.start(t, Math.random() * 1.5) // rng:audio
    s.stop(t + dur + 0.02)
  }
  const crackle = (n: number, vol: number) => {
    for (let i = 0; i < n; i++) {
      const [f, d, v, at] = [Math.random(), Math.random(), Math.random(), Math.random()] // rng:audio
      burst(1800 + f * 2600, 3, 0.025 + d * 0.03, vol * (0.5 + v), 'bandpass', at * 0.25)
    }
  }

  function on(ev: ShopEvent): void {
    switch (ev.type) {
      case 'beat':
        // 木鱼：拍点提示
        blip(ev.heavy ? 620 : 980, 0.09, ev.heavy ? 0.16 : 0.1, 'sine', 0.9)
        break
      case 'strike':
        if (ev.hit === 'miss') {
          blip(160, 0.12, 0.12, 'triangle', 0.6)
          break
        }
        // 茶槌捶进锅底：闷咚 + 木头碰铁
        blip(ev.heavy ? 95 : 130, ev.heavy ? 0.32 : 0.2, ev.heavy ? 0.7 : 0.45, 'sine', 0.45)
        burst(ev.heavy ? 900 : 1300, 1.2, 0.06, ev.heavy ? 0.35 : 0.22)
        if (ev.hit === 'perfect') blip(ev.heavy ? 1240 : 1660, 0.12, 0.05, 'triangle')
        break
      case 'charge':
        blip(220, 0.25, 0.05, 'triangle', 1.8)
        break
      case 'miss':
        blip(140, 0.1, 0.08, 'triangle', 0.7)
        break
      case 'fuel':
        // 一根柴丢进灶：一声闷落 + 一串噼啪 + 呼地起火
        blip(70, 0.2, 0.35, 'sine', 0.6)
        crackle(8, 0.25)
        burst(380, 0.6, 0.6, 0.18, 'lowpass', 0.1)
        break
      case 'waterLine':
        blip(1320, 0.18, 0.05, 'sine')
        break
      case 'overflow':
        burst(2400, 0.8, 0.5, 0.22, 'highpass')
        break
      case 'topping':
        if (ev.verdict === 'avoid') {
          blip(180, 0.18, 0.12, 'triangle', 0.8)
          break
        }
        // 撒料：几粒落碗
        for (let i = 0; i < 5; i++)
          blip(2600 + Math.random() * 1600, 0.04, 0.035, 'sine', 0.8, i * 0.05 + Math.random() * 0.03) // rng:audio
        break
      case 'serve':
        // 瓷碗落桌
        for (let i = 0; i < ev.ticket.bowls; i++) {
          blip(2200 + i * 140, 0.22, 0.09, 'sine', 0.98, 0.72 + i * 0.08)
          blip(3350 + i * 90, 0.12, 0.04, 'sine', 1, 0.72 + i * 0.08)
        }
        break
      case 'react':
        if (ev.amount <= 0) break
        // 铜钱进钱匣：叮当两声
        blip(1680, 0.5, 0.11, 'sine', 1)
        blip(2520, 0.38, 0.06, 'sine', 1)
        blip(1890, 0.45, 0.09, 'sine', 1, 0.09)
        break
      case 'dump':
      case 'spill':
        burst(800, 0.7, 0.4, 0.22, 'lowpass')
        break
      case 'bowlDone':
        blip(1900, 0.1, 0.05, 'sine')
        break
      case 'arrive':
        // 门帘响
        burst(3200, 0.5, 0.25, 0.04, 'highpass')
        break
    }
  }

  let bubbleT = 0
  let crackT = 0
  return {
    resume(): void {
      if (ac.state !== 'running') void ac.resume().catch(() => {})
    },
    update(dt: number, heat: number): void {
      for (const ev of shop.events) on(ev)
      // 柴火底噪和偶尔的噼啪
      set(fire, 0.05 + heat * 0.11, 0.3)
      crackT -= dt
      if (crackT <= 0) {
        crackT = 0.15 + Math.random() * (1.2 - heat * 0.8) // rng:audio
        crackle(1, 0.06 + heat * 0.08)
      }
      // 翻炒
      const roasting = st.step === 'roast' && st.holding && !st.next
      set(sizzle, roasting ? 0.05 + st.stir * 0.1 : 0)
      sizzle.filter.frequency.setTargetAtTime(roasting ? 4200 + st.stir * 2200 : 4800, ac.currentTime, 0.1)
      // 倒水
      const pouring = st.step === 'boil' && !!st.boil?.pouring && !st.boil.waterDone
      set(pour, pouring ? 0.12 : 0, 0.05)
      if (pouring) pour.filter.frequency.setTargetAtTime(1500 - (must(st.boil).water / 8) * 700, ac.currentTime, 0.2)
      // 沸腾
      const temp = st.step === 'boil' && st.boil?.waterDone ? st.boil.temp : shop.potLevel() > 0.2 ? 0.35 : 0
      set(rumble, temp * 0.12, 0.4)
      bubbleT -= dt
      if (temp > 0.5 && bubbleT <= 0) {
        bubbleT = 0.05 + Math.random() * (0.5 - Math.min(0.45, (temp - 0.5) * 0.9)) // rng:audio
        blip(180 + Math.random() * 320, 0.06, 0.03 + temp * 0.03, 'sine', 1.6) // rng:audio
      }
      // 倒茶
      const flow =
        st.step === 'strain' && st.holding && !st.next && (st.strain?.pot ?? 0) > 0 ? Math.max(0, st.tilt - 0.12) : 0
      set(teaPour, flow * 0.25, 0.05)
    },
    dispose(): void {
      for (const l of [fire, sizzle, pour, rumble, teaPour]) {
        try {
          l.src.stop()
        } catch {
          /* 已停 */
        }
        l.src.disconnect()
      }
      master.disconnect()
      void ac.close().catch(() => {})
    },
  }
}

export type ShopAudio = ReturnType<typeof createShopAudio>
