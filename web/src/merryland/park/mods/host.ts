// IDOK-644 V1 项目插件宿主（统筹 12-04）。
// 一个项目一个会话：各会话只新建自己的目录，不改共享文件，宿主按目录自动收集。
//   park/rides/<attractionId>/index.ts   —— 23 个乘坐项目各自的围合陈设、彩蛋、出口钩子位
//   park/extras/<key>/index.ts           —— 额外互动项目 / 园区彩蛋
// 每个 index.ts 默认导出一个 ParkMod。宿主统一挂场景、逐帧步进、接 F 键链与 HUD 提示。
import * as THREE from 'three'
import type { GameHostOptions } from '../play/games/host.ts'

/** 插件拿到的上下文：与小游戏宿主同一套（toon、档位、玩家、人流、园路、碰撞表、忙碌闸）。 */
export type ModCtx = Omit<GameHostOptions, 'storage'>

export interface ModHud {
  readonly prompt: string
  /** 触屏按钮字；缺省「互动」。 */
  readonly act?: string
}

/** 插件挂好后的实例。全部可选：只摆陈设的项目只给 group。 */
export interface ModInstance {
  readonly group?: THREE.Object3D
  /** 本机正被这个插件占用（F 先给它）。 */
  busy?(): boolean
  /** 玩家附近可互动时给提示；不可互动返回 null。 */
  hud?(): ModHud | null
  /** 处理 F；接住返回 true。 */
  interact?(): boolean
  step?(dt: number, t: number, night: number): void
  takeToast?(): string | null
  /** 离园复位。 */
  reset?(): void
  dispose?(): void
}

export interface ParkMod {
  /** 乘坐项目用 attraction id（如 `china.carousel`）；额外项目用 `extra.<key>`。 */
  readonly id: string
  mount(ctx: ModCtx): ModInstance
}

export interface ModHost {
  readonly group: THREE.Group
  readonly ids: readonly string[]
  readonly busy: boolean
  hud(): ModHud | null
  interact(): boolean
  step(dt: number, t: number, night: number): void
  takeToast(): string | null
  reset(): void
  dispose(): void
}

function collect(): ParkMod[] {
  const found = {
    ...import.meta.glob<{ default: ParkMod }>('../rides/*/index.ts', { eager: true }),
    ...import.meta.glob<{ default: ParkMod }>('../extras/*/index.ts', { eager: true }),
  }
  return Object.keys(found).sort().map(k => found[k]!.default).filter(m => m && typeof m.mount === 'function')
}

export function createModHost(ctx: ModCtx, mods: readonly ParkMod[] = collect()): ModHost {
  const group = new THREE.Group()
  group.name = 'mods'
  const live: { id: string; m: ModInstance }[] = []
  for (const mod of mods) {
    try {
      const m = mod.mount(ctx)
      if (m.group) {
        m.group.name ||= `mod:${mod.id}`
        group.add(m.group)
      }
      live.push({ id: mod.id, m })
    } catch (err) {
      // 一个插件坏了不拖垮整园。
      console.error(`[merryland] mod ${mod.id} mount failed`, err)
    }
  }
  const owner = () => live.find(x => x.m.busy?.())
  return {
    group,
    ids: live.map(x => x.id),
    get busy() { return !!owner() },
    hud() {
      const o = owner()
      if (o) return o.m.hud?.() ?? null
      for (const x of live) {
        const h = x.m.hud?.()
        if (h) return h
      }
      return null
    },
    interact() {
      const o = owner()
      if (o) return o.m.interact?.() ?? false
      for (const x of live) if (x.m.hud?.() && x.m.interact?.()) return true
      return false
    },
    step(dt, t, night) {
      for (const x of live) x.m.step?.(dt, t, night)
    },
    takeToast() {
      for (const x of live) {
        const s = x.m.takeToast?.()
        if (s) return s
      }
      return null
    },
    reset() { for (const x of live) x.m.reset?.() },
    dispose() {
      for (const x of live) x.m.dispose?.()
      live.length = 0
      group.removeFromParent()
    },
  }
}
