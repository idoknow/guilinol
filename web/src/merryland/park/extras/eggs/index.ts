/**
 * 额外项目 · 园区小惊喜合集（extra.eggs）：全园公共彩蛋，一个插件管五个。
 *
 *   1 吉祥物偶遇   皮索在园路巡游，走近 F 击掌、再 F 合影（mascot.ts）
 *   2 钟楼整点     园区时钟整点敲钟、机关小人滑出转圈；楼脚 F 自己敲一下（clock.ts）
 *   3 锦鲤喂食     中华区湖岸小木台，投食机前 F 抛鱼食，锦鲤聚过来抢食（koi.ts）
 *   4 夜场烟花     夜深时中央湖心每 14 秒放一轮，加色点精灵 +1 DC、0 △，白天不画（fireworks.ts）
 *   5 隐藏印章     三个角落各一座小石印台，F 盖印报进度、指下一枚，集齐给奖券（seals.ts）
 *
 * 全部场景件进一份 CPU 合批网格（batch.ts）= 1 DC，只排入玩家显示半径内的件；烟花单独一组点精灵（夜里 +1 DC）。
 * 点位与规则见 logic.ts / PLAN.md。
 */
import * as THREE from 'three'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { Batch } from './batch.ts'
import { createMascotEgg, type EggPlayer } from './mascot.ts'
import { createClockEgg } from './clock.ts'
import { createKoiEgg } from './koi.ts'
import { createFireworksEgg } from './fireworks.ts'
import { createSealsEgg } from './seals.ts'
import { CHIME, EGG_SHOW_M, EGG_SPOTS, FIREWORK, REACH_M, faceYaw } from './logic.ts'
import { env } from '../../../../look/time'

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

  // 吉祥物家在入园主路（钟楼前），一进园就容易撞见。
  const mascot = createMascotEgg(batch, {
    player,
    paths: ctx.paths,
    blocked: ctx.blocked,
    seed: 0x5eed,
    home: { x: EGG_SPOTS.clock.x - 8, z: EGG_SPOTS.clock.z + 6 },
  })

  /** 朝最近园路的 rotation.y（局部 +z 朝路）。 */
  const facePath = (x: number, z: number, fallback = 0) => {
    const hit = ctx.paths?.nearest(x, z, 40)
    if (!hit || !ctx.paths) return fallback
    const p = ctx.paths.pointAt(hit.edge, hit.s)
    return faceYaw(p.x - x, p.z - z)
  }

  const clockRy = facePath(EGG_SPOTS.clock.x, EGG_SPOTS.clock.z)
  const clock = createClockEgg(batch, { ...EGG_SPOTS.clock, ry: clockRy, tier, extra: ctx.extra })
  const koi = createKoiEgg(batch, { spot: EGG_SPOTS.koi, tier, extra: ctx.extra, seed: 0xc01 })
  const seals = createSealsEgg(batch, { tier, extra: ctx.extra, facePath })

  const mesh = batch.build(geo => ctx.toon.slot('toon', geo))
  group.add(mesh)
  const fw = createFireworksEgg({ ...EGG_SPOTS.fireworks, tier })
  group.add(fw.points)
  /** 本夜是否报过烟花（天亮清零）。 */
  let fwTold = false

  const near = (x: number, z: number, r: number) => Math.hypot(player.x - x, player.z - z) <= r
  let elapsed = 0
  const toasts: string[] = []
  const say = (s: string | null) => {
    if (s && toasts.length < 4) toasts.push(s)
  }

  const inst: ModInstance = {
    group,
    busy: () => mascot.brain.mode === 'five',
    hud() {
      if (ctx.blocked()) return null
      if (near(mascot.pos.x, mascot.pos.z, REACH_M.mascot + 1)) {
        const h = mascot.hud()
        if (h) return h
      }
      if (near(clock.x, clock.z, REACH_M.clock)) return { prompt: '敲一下钟楼的钟', act: '敲钟' }
      if (near(koi.feeder.x, koi.feeder.z, REACH_M.koi)) return { prompt: koi.feeding ? '锦鲤正在抢食' : '投喂锦鲤', act: '喂鱼' }
      const st = seals.nearest(player.x, player.z, REACH_M.seal)
      if (st) return seals.hud(st)
      return null
    },
    interact() {
      if (ctx.blocked()) return false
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
      return false
    },
    step(dt) {
      elapsed += dt
      mascot.step(dt, near(mascot.pos.x, mascot.pos.z, showM) ? 1 : 0)
      say(mascot.takeToast())
      const wasChiming = clock.chiming
      clock.step(dt, env.hour, near(clock.x, clock.z, showM))
      if (!wasChiming && clock.chiming && near(clock.x, clock.z, CHIME.toastM)) say(`钟楼报时 · ${Math.floor(((env.hour % 24) + 24) % 24)} 点`)
      koi.step(dt, near(koi.x, koi.z, showM))
      seals.step(dt, player.x, player.z, showM)
      const fwDist = Math.hypot(player.x - EGG_SPOTS.fireworks.x, player.z - EGG_SPOTS.fireworks.z)
      if (fw.step(dt, env.night, fwDist) && !fwTold) {
        fwTold = true
        say('夜场烟花开始了 · 抬头看中央湖')
      }
      if (env.night < FIREWORK.night) fwTold = false
      batch.flush()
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
      batch.flush()
    },
    dispose() {
      batch.dispose()
      fw.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldEggs
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    ;(globalThis as Record<string, unknown>).__mldEggs = {
      state: () => ({
        mascot: { ...mascot.pos, mode: mascot.brain.mode },
        clock: { chiming: clock.chiming, tri: clock.triangles },
        koi: { feeding: koi.feeding, tri: koi.triangles },
        fireworks: { active: fw.active, visible: fw.points.visible, t: fw.volleyT, night: env.night },
        seals: { got: seals.got(), tri: seals.triangles },
        tri: batch.triangles,
        elapsed,
      }),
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
      /** 量 DC / △ 差值用：整组藏起来。 */
      hide(v: boolean) {
        group.visible = !v
      },
    }
  }
  return inst
}

const eggs: ParkMod = { id: 'extra.eggs', mount }
export default eggs
