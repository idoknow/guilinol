/**
 * 桌游声音入口：配乐 + 音效。场景的动作经 wrap() 包一层，在动画开始时下音效；
 * 跳格、骰子落桌、铜钱落袋这几样要卡准时刻的，由场景经 sound 钩子报点。
 */
import type {FujiaScene, SceneSound, SeatDef} from '../contract'
import {createMusic} from './music'
import {createOut} from './out'
import {createSfx, type Sfx} from './sfx'

export interface FujiaAudio {
  ctx: AudioContext
  /** 交给 createScene 的钩子 */
  sound: SceneSound
  sfx: Sfx
  /** 包一层场景：动作开始时出声，昼夜、天气换配乐 */
  wrap(s: FujiaScene, seats: () => readonly SeatDef[], calm: boolean): FujiaScene
  /** 每帧一次（模块 update 里调），往前排配乐 */
  update(): void
  dispose(): void
}

export function createFujiaAudio(): FujiaAudio | null {
  const o = createOut()
  if (!o) return null
  const music = createMusic(o)
  const sfx = createSfx(o, music)
  music.start()
  let active = -1

  return {
    ctx: o.ctx,
    sound: {
      hop: (left, water) => sfx.hop(left, water),
      diceHit: (i, bounce, height) => sfx.diceHit(i, bounce, height),
      coin: (i, n, bank) => sfx.coin(i, n, bank),
      door: () => {
        sfx.door()
        music.muffle(false)
      },
    },
    sfx,
    wrap(s, seats, calm) {
      // 新开一桌：先站在门外，配乐隔着门
      music.muffle(true)
      return {
        ...s,
        hall(quick) {
          if (quick) music.muffle(false)
          return s.hall(quick)
        },
        rush(on) {
          // 快放时音效连成一片，先关掉
          o.sfx.gain.setTargetAtTime(on ? 0 : 0.85, o.ctx.currentTime, 0.05)
          s.rush(on)
        },
        intro() {
          sfx.whoosh(false)
          return s.intro()
        },
        setClock(hour, ms) {
          music.mood(hour)
          return s.setClock(hour, ms)
        },
        setWeather(w, ms) {
          music.mood(undefined, w)
          sfx.weather(w)
          s.setWeather(w, ms)
        },
        setActive(seat) {
          if (seat !== active && seats()[seat] && !seats()[seat].ai) sfx.turn()
          active = seat
          s.setActive(seat)
        },
        rollDice(seat, values) {
          sfx.throwDice()
          return s.rollDice(seat, values)
        },
        async coins(from, to, amount) {
          await s.coins(from, to, amount)
          if (amount > 0) sfx.cash(to >= 0)
        },
        async houseCoins(seat, toSeat, amount) {
          await s.houseCoins(seat, toSeat, amount)
          if (amount > 0) sfx.cash(toSeat)
        },
        build(tile, seat, level) {
          sfx.build(level)
          return s.build(tile, seat, level)
        },
        demolish(tile, level) {
          sfx.demolish()
          return s.demolish(tile, level)
        },
        card(seat, c) {
          sfx.card()
          return s.card(seat, c)
        },
        item(seat, it, use) {
          sfx.item(use)
          return s.item(seat, it, use)
        },
        fly(seat, path) {
          sfx.whoosh(true)
          return s.fly(seat, path)
        },
        warp(seat, tile, by) {
          sfx.whoosh(true)
          return s.warp(seat, tile, by)
        },
        bankrupt(seat, tiles) {
          sfx.bankrupt()
          return s.bankrupt(seat, tiles)
        },
        victory(seat) {
          sfx.victory()
          return s.victory(seat)
        },
        groupLit(tiles, seat) {
          sfx.monopoly(tiles.length, calm ? 0.7 : 1.6)
          return s.groupLit(tiles, seat)
        },
        mortgage(tile, on) {
          sfx.mortgage(on)
          return s.mortgage(tile, on)
        },
        skill(seat, role, target) {
          sfx.skill()
          return s.skill(seat, role, target)
        },
      }
    },
    update() {
      music.update()
    },
    dispose() {
      music.stop()
      o.dispose()
    },
  }
}
