/**
 * 主城里的「甲天下桌游馆」：门面 + 门口 [F] 判定 + 进馆 / 离桌。
 * 进馆：按需加载富甲天下模块，经 playModules 进入；body 打上 data-fujia-open，主城停画停算（main.ts 和 cards 同一条路），
 * 角色上 'fujia' 锁。离桌：退出模块、摘标记、放锁，人还站在门口。
 */
import type * as THREE from 'three'
import {holdCityAudio} from '../city-audio'
import {playModules} from '../play-module'
import type {PlayModule} from '../play-module'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import {FUJIA_HALL_NAME, FUJIA_SHOP_ID, fujiaDoorDistance} from './site'
import {createFujiaStorefront} from './storefront'

export interface FujiaDoorHooks {
  /** 冻结 / 放开步行角色 */
  hold(on: boolean): void
  toast(text: string): void
}

export interface FujiaDoorCandidate {
  shopId: string
  brandName: string
  displayName: string
  distance: number
  anyMode: true
}

export function createFujiaDoor(
  scene: THREE.Scene,
  addCollider: ((spec: ObstacleVolumeSpec) => void) | undefined,
  hooks: FujiaDoorHooks,
) {
  const storefront = createFujiaStorefront(scene, addCollider)
  let open: PlayModule | null = null
  let loading = false

  function leave(): void {
    const mod = open
    open = null
    if (mod) playModules.exit(mod)
    if (mod) holdCityAudio(false)
    delete document.body.dataset.fujiaOpen
    hooks.hold(false)
  }

  return {
    /** 站在门口时给交互层一个「进馆」候选；馆里开着就不再给 */
    candidate(x: number, z: number, footY: number): FujiaDoorCandidate | null {
      if (open || loading) return null
      const d = fujiaDoorDistance(x, z, footY)
      return d === null
        ? null
        : {
            shopId: FUJIA_SHOP_ID,
            brandName: FUJIA_HALL_NAME,
            displayName: `进馆 · ${FUJIA_HALL_NAME}`,
            distance: d,
            anyMode: true,
          }
    },
    async enter(): Promise<void> {
      if (open || loading) return
      loading = true
      hooks.hold(true)
      document.exitPointerLock?.()
      try {
        const {createFujia} = await import('./index')
        const mod = createFujia(document.body, {onLeave: leave})
        open = mod
        document.body.dataset.fujiaOpen = '1'
        // 馆里有自己的配乐：主城的环境声、车声先停
        holdCityAudio(true)
        playModules.enter(mod, undefined)
      } catch (error) {
        console.error('[fujia] open failed', error)
        hooks.toast('桌游馆没打开，可能刚发布了新版本，请刷新页面后再试')
        leave()
      } finally {
        loading = false
      }
    },
    get isOpen() {
      return !!open
    },
    tick(x: number, z: number): void {
      storefront?.tick(x, z)
    },
    dispose(): void {
      leave()
      storefront?.dispose()
    },
  }
}

export type FujiaDoor = ReturnType<typeof createFujiaDoor>
