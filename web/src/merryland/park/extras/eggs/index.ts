/**
 * 额外项目 · 园区小惊喜合集（extra.eggs）：全园公共彩蛋，一个插件管五个。
 *
 *   1 吉祥物偶遇   皮索在园路巡游，走近 F 击掌、再 F 合影（mascot.ts）
 *
 * 全部场景件进一份 CPU 合批网格（batch.ts）= 1 DC，只排入玩家显示半径内的件；点位与规则见 logic.ts / PLAN.md。
 */
import * as THREE from 'three'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { Batch } from './batch.ts'
import { createMascotEgg, type EggPlayer } from './mascot.ts'
import { EGG_SHOW_M, EGG_SPOTS, REACH_M } from './logic.ts'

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

  const mesh = batch.build(geo => ctx.toon.slot('toon', geo))
  group.add(mesh)

  const near = (x: number, z: number, r: number) => Math.hypot(player.x - x, player.z - z) <= r
  let elapsed = 0

  const inst: ModInstance = {
    group,
    busy: () => mascot.brain.mode === 'five',
    hud() {
      if (ctx.blocked()) return null
      if (near(mascot.pos.x, mascot.pos.z, REACH_M.mascot + 1)) {
        const h = mascot.hud()
        if (h) return h
      }
      return null
    },
    interact() {
      if (ctx.blocked()) return false
      if (near(mascot.pos.x, mascot.pos.z, REACH_M.mascot + 1) && mascot.interact()) return true
      return false
    },
    step(dt) {
      elapsed += dt
      mascot.step(dt, near(mascot.pos.x, mascot.pos.z, showM) ? 1 : 0)
      batch.flush()
    },
    takeToast() {
      return mascot.takeToast()
    },
    reset() {
      mascot.reset()
      batch.flush()
    },
    dispose() {
      batch.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldEggs
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    ;(globalThis as Record<string, unknown>).__mldEggs = {
      state: () => ({ mascot: { ...mascot.pos, mode: mascot.brain.mode }, tri: batch.triangles, elapsed }),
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
