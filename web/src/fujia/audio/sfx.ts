/**
 * 音效：都卡在动画的准确时刻（跳格、骰子落桌、铜钱落袋由场景报点），音高跟着配乐当前的调走，不会和 BGM 打架。
 * 同一类声音太密就丢掉几个：铜钱一次飞二十几枚，只响一半。
 */
import type {Weather} from '../contract'
import type {Music} from './music'
import type {Out} from './out'
import {bell, block, creak, drum, flute, midi, pad, pluck, swish, tick} from './voices'

export interface Sfx {
  hop(left: number, water: boolean): void
  throwDice(): void
  diceHit(i: number, bounce: number, height: number): void
  coin(i: number, n: number, bank: boolean): void
  /** 一笔钱到账（gain）/ 付出去 */
  cash(gain: boolean): void
  build(level: number): void
  demolish(): void
  card(): void
  item(use: boolean): void
  skill(): void
  /** 收齐片区：count 块地在 secs 秒里一块接一块亮 */
  monopoly(count: number, secs: number): void
  mortgage(on: boolean): void
  bankrupt(): void
  victory(): void
  /** 轮到你了 */
  turn(): void
  /** 大厅门推开：门闩、两扇门轴、屋里的暖气扑出来 */
  door(): void
  whoosh(up: boolean): void
  /** 朱印盖下去（成交、买地），delay 秒后落纸 */
  seal(delay?: number): void
  tap(): void
  /** 下雨时铺一层雨声 */
  weather(w: Weather): void
}

export function createSfx(o: Out, music: Music): Sfx {
  const bus = o.sfx
  const now = () => o.ctx.currentTime + 0.005
  const note = (i: number) => midi(music.note(i))
  const last = new Map<string, number>()
  /** 同一类声音间隔不到 gap 秒就跳过 */
  const room = (key: string, gap: number) => {
    if (!o.live()) return false
    const t = o.ctx.currentTime
    if (t - (last.get(key) ?? -1) < gap) return false
    last.set(key, t)
    return true
  }
  const rnd = () => Math.random() // rng:audio
  let hops = 0

  // 雨声：一层带通的噪声，跟着天气淡入淡出
  const rain = o.ctx.createGain()
  rain.gain.value = 0
  const rainSrc = o.ctx.createBufferSource()
  rainSrc.buffer = o.noise
  rainSrc.loop = true
  const rainHp = o.ctx.createBiquadFilter()
  rainHp.type = 'highpass'
  rainHp.frequency.value = 900
  const rainLp = o.ctx.createBiquadFilter()
  rainLp.type = 'lowpass'
  rainLp.frequency.value = 5200
  rainSrc.connect(rainHp).connect(rainLp).connect(rain).connect(o.sfx)
  rainSrc.start()

  return {
    hop(left, water) {
      if (!room('hop', 0.06)) return
      const t = now()
      hops = left === 0 ? 0 : hops + 1
      if (water) {
        // 落水：一声“咚”往下滑，带点水花
        const f = 520 + rnd() * 80
        const x = o.ctx.createOscillator()
        const g = o.ctx.createGain()
        x.frequency.setValueAtTime(f, t)
        x.frequency.exponentialRampToValueAtTime(f * 0.35, t + 0.12)
        g.gain.setValueAtTime(0.0001, t)
        g.gain.exponentialRampToValueAtTime(left ? 0.16 : 0.24, t + 0.006)
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
        x.connect(g).connect(bus)
        x.start(t)
        x.stop(t + 0.2)
        swish(o, bus, t, 0.22, 3800, 1600, left ? 0.03 : 0.06)
        return
      }
      // 木头棋子落格：一步一步往上走，最后一格落主音、重一点
      if (left === 0) {
        block(o, bus, t, note(10) / 2, 0.32)
        drum(o, bus, t, 0.14, 180)
      } else block(o, bus, t, note(5 + (hops % 5)) / 2, 0.2)
    },
    throwDice() {
      if (!room('throw', 0.3)) return
      swish(o, bus, now(), 0.4, 700, 2600, 0.08)
    },
    diceHit(i, bounce, height) {
      if (!room(`dice${i}`, 0.05)) return
      const t = now()
      const v = Math.min(1, 0.25 + height * 0.55)
      // 骨骰砸木桌：一下空心闷响 + 一下脆边
      block(o, bus, t, 430 + rnd() * 140 + i * 60, 0.34 * v)
      tick(o, bus, t + 0.004, 0.16 * v, 1700 + rnd() * 600)
      if (bounce === 3) {
        // 最后在桌面上滚两下停住
        for (let k = 1; k <= 3; k++) tick(o, bus, t + 0.05 + k * 0.045, 0.05 / k, 2100)
      }
    },
    coin(i, n, bank) {
      if (!room('coin', 0.045)) return
      const t = now()
      const f = 2300 + ((i * 7) % 5) * 170 + rnd() * 60
      bell(o, bus, t, f, bank ? 0.05 : 0.07, 0.4)
      tick(o, bus, t, 0.05, 5200)
      if (i === n - 1) bell(o, bus, t + 0.03, f * 1.5, 0.05, 0.8)
    },
    cash(gain) {
      if (!room('cash', 0.25)) return
      const t = now()
      if (gain) for (const [k, i] of [5, 7, 9, 10].entries()) pluck(o, bus, t + k * 0.07, note(i), 0.17, 0.9, 1.2)
      else {
        pluck(o, bus, t, note(7), 0.15, 0.8)
        pluck(o, bus, t + 0.12, note(4), 0.13, 1)
      }
    },
    build(level) {
      if (!room('build', 0.2)) return
      const t = now()
      if (level <= 0) {
        // 插旗：布一抖 + 竿子落地
        swish(o, bus, t, 0.25, 1400, 3400, 0.05)
        block(o, bus, t + 0.32, 330, 0.24)
        return
      }
      if (level >= 4) {
        // 地标亮灯：碰铃 + 古筝从低刮到高
        bell(o, bus, t, note(10), 0.12, 3)
        for (let k = 0; k < 12; k++) pluck(o, bus, t + 0.25 + k * 0.05, note(k), 0.08 + k * 0.008, 1.2)
        return
      }
      // 盖房：两下木槌，房子弹出来时一个上扬的拨弦
      block(o, bus, t, 360, 0.26)
      block(o, bus, t + 0.16, 420, 0.22)
      const top = 4 + level * 2
      for (let k = 0; k < 3; k++) pluck(o, bus, t + 0.42 + k * 0.08, note(top + k), 0.15, 1.1, 1.2)
    },
    demolish() {
      if (!room('demolish', 0.5)) return
      const t = now()
      // 先打一道雷，再是房子折回去的纸声
      const n = o.ctx.createBufferSource()
      n.buffer = o.noise
      const lp = o.ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.setValueAtTime(1800, t)
      lp.frequency.exponentialRampToValueAtTime(140, t + 1.4)
      const g = o.ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.32, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6)
      n.connect(lp).connect(g).connect(bus)
      n.start(t)
      n.stop(t + 1.65)
      drum(o, bus, t + 0.05, 0.32, 70)
      swish(o, bus, t + 0.9, 0.35, 3000, 900, 0.07)
    },
    card() {
      if (!room('card', 0.3)) return
      const t = now()
      swish(o, bus, t, 0.3, 900, 2600, 0.05)
      // 翻开
      swish(o, bus, t + 0.62, 0.12, 2600, 5200, 0.06)
      tick(o, bus, t + 0.7, 0.07, 3200)
      bell(o, bus, t + 0.74, note(12), 0.05, 1.2)
    },
    item(use) {
      if (!room('item', 0.25)) return
      const t = now()
      if (use) for (let k = 0; k < 4; k++) pluck(o, bus, t + k * 0.05, note(6 + k * 2), 0.13, 0.7, 1.3)
      else {
        bell(o, bus, t, note(12), 0.08, 1.6)
        bell(o, bus, t + 0.1, note(14), 0.06, 1.6)
      }
    },
    skill() {
      if (!room('skill', 0.4)) return
      const t = now()
      swish(o, bus, t, 0.45, 500, 4200, 0.08)
      tick(o, bus, t + 0.42, 0.1, 2400)
      drum(o, bus, t + 0.42, 0.22, 150)
      bell(o, bus, t + 0.45, note(10), 0.1, 2.4)
      flute(o, bus, t + 0.5, note(12), 0.5, 0.12, note(9))
    },
    monopoly(count, secs) {
      if (!room('monopoly', 1)) return
      const t = now()
      // 跟着灯杆一根根亮，每亮一根拨一下，全亮了一声锣
      const gap = (secs * 0.7) / Math.max(1, count)
      for (let k = 0; k < count; k++) pluck(o, bus, t + 0.2 + k * gap, note(5 + k * 2), 0.17, 1.4, 1.1)
      const end = t + secs
      bell(o, bus, end, 98, 0.26, 4.5)
      bell(o, bus, end, 147, 0.1, 3)
      drum(o, bus, end, 0.3, 90)
      music.hush(2.5)
    },
    mortgage(on) {
      if (!room('mortgage', 0.3)) return
      const t = now()
      if (on) {
        // 贴封条：纸一拍 + 低沉一下
        swish(o, bus, t, 0.15, 1800, 900, 0.07)
        block(o, bus, t + 0.12, 240, 0.2)
      } else {
        // 揭封条：纸往上撕
        swish(o, bus, t, 0.3, 1200, 4800, 0.07)
        pluck(o, bus, t + 0.25, note(9), 0.12, 0.9)
      }
    },
    bankrupt() {
      if (!room('bankrupt', 1)) return
      const t = now()
      music.hush(4)
      for (const [k, i] of [7, 5, 4, 2, 0].entries()) pluck(o, bus, t + k * 0.26, note(i), 0.16, 1.6, 0.8)
      drum(o, bus, t + 1.4, 0.24, 80)
    },
    victory() {
      if (!room('victory', 2)) return
      const t = now()
      music.hush(9)
      // 鼓越滚越密，一声锣，竹笛吹一句，古筝跟着刮；烟花在半空一下下炸
      for (let k = 0; k < 14; k++) drum(o, bus, t + k * 0.09 * (1 - k / 30), 0.08 + k * 0.012, 150 + (k % 2) * 20)
      const hit = t + 1.3
      bell(o, bus, hit, 98, 0.32, 5)
      bell(o, bus, hit, 196, 0.12, 3)
      drum(o, bus, hit, 0.4, 80)
      const line = [5, 7, 9, 10, 12, 10, 12, 15]
      const lens = [0.22, 0.22, 0.22, 0.45, 0.22, 0.22, 0.9, 1.4]
      let at = hit + 0.5
      let prev: number | undefined
      for (const [k, i] of line.entries()) {
        const f = note(i)
        flute(o, bus, at, f, lens[k] * 0.95, 0.17, prev)
        pluck(o, bus, at, f / 2, 0.11, 0.8)
        prev = f
        at += lens[k]
      }
      for (let k = 0; k < 10; k++) pluck(o, bus, at - 1.4 + k * 0.045, note(k + 3), 0.07 + k * 0.01, 1.4)
      pad(o, bus, at - 1.4, [note(0) / 2, note(2) / 2, note(3) / 2], 2.6, 0.03)
      for (let i = 0; i < 16; i++) {
        const ft = t + 0.6 + i * 0.32 + 0.9
        tick(o, bus, ft, 0.06, 900 + rnd() * 400)
        swish(o, bus, ft + 0.02, 0.5, 2200, 600, 0.035)
      }
    },
    turn() {
      if (!room('turn', 0.6)) return
      const t = now()
      bell(o, bus, t, note(12), 0.08, 1.4)
      bell(o, bus, t + 0.14, note(15), 0.07, 1.8)
    },
    door() {
      if (!room('door', 1)) return
      const t = now()
      tick(o, bus, t, 0.1, 1500)
      block(o, bus, t + 0.012, 240, 0.2)
      creak(o, bus, t + 0.14, 105, 0.95, 0.16)
      creak(o, bus, t + 0.24, 132, 0.8, 0.12)
      swish(o, bus, t + 0.3, 1.3, 260, 1100, 0.05)
    },
    whoosh(up) {
      if (!room('whoosh', 0.3)) return
      swish(o, bus, now(), 0.6, up ? 400 : 3000, up ? 3000 : 400, 0.08)
    },
    seal(delay = 0) {
      if (!room('seal', 0.2)) return
      const t = now() + delay
      drum(o, bus, t, 0.26, 200)
      block(o, bus, t, 300, 0.2)
      tick(o, bus, t, 0.08, 1200)
    },
    tap() {
      if (!room('tap', 0.04)) return
      tick(o, bus, now(), 0.035, 3600)
    },
    weather(w) {
      const t = o.ctx.currentTime
      rain.gain.setTargetAtTime(w === 'rain' ? 0.05 : 0, t, 1.4)
    },
  }
}
