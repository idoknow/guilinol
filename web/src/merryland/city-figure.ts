/**
 * IDOK-644 · 主城上车过场角色（桂林 OL 同款，按主城步行同口径取形象）。
 *
 * 走近站台（≤ 60 m）时预载一个，走远（> 160 m）或步行不在场时释放；上车时取走（take），过场结束 drop 释放。
 * 角色模块与笑满天园区同属懒加载块，这里也只动态 import：主城不走近站台就不付任何代价。
 */
import type { GlolPlayerHandle } from './park/life/glol-people.ts'

const WARM_M = 60
const DROP_M = 160

export interface CityFigure {
  /** 每帧报玩家离站台多远（null = 步行不在场）：近了预载，远了释放。 */
  near(dist: number | null): void
  /** 取走预载好的角色；timeoutMs 内没加载出来给 null（调用方退回无人过场）。 */
  take(timeoutMs: number): Promise<GlolPlayerHandle | null>
  /** 过场结束：释放取走的角色。 */
  drop(): void
  dispose(): void
}

export function createCityFigure(): CityFigure {
  let load: Promise<GlolPlayerHandle | null> | null = null
  let ready: GlolPlayerHandle | null = null
  let lent: GlolPlayerHandle | null = null
  let gen = 0
  let dead = false

  function warm(): Promise<GlolPlayerHandle | null> {
    if (load) return load
    const my = ++gen
    load = Promise.all([import('./park/life/glol-people.ts'), import('./park/style/toon.ts')])
      .then(([people, toon]) => people.loadGlolPlayer(toon.detectTier(), { cityLook: true }))
      .catch(() => null)
      .then(h => {
        if (my !== gen || dead) {
          h?.dispose()
          return null
        }
        ready = h
        return h
      })
    return load
  }

  function release(): void {
    gen++
    load = null
    ready?.dispose()
    ready = null
  }

  return {
    near(dist) {
      if (dead) return
      if (dist !== null && dist <= WARM_M) void warm()
      else if ((dist === null || dist > DROP_M) && load) release()
    },
    async take(timeoutMs) {
      if (dead) return null
      const p = warm()
      let timer = 0
      const h = await Promise.race([p, new Promise<null>(r => (timer = window.setTimeout(() => r(null), timeoutMs)))])
      clearTimeout(timer)
      if (!h || h !== ready || dead) return null
      lent = h
      ready = null
      load = null
      return h
    },
    drop() {
      lent?.dispose()
      lent = null
    },
    dispose() {
      dead = true
      release()
      lent?.dispose()
      lent = null
    },
  }
}
