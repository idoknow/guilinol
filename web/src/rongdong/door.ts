/**
 * 主城里的七彩溶洞洞口：挂洞口、登记门口 [F]、进洞 / 出洞。由 boot/venues.ts 懒加载挂上；交互层只经 site.ts 的登记槽找门。
 * 进洞：按需加载溶洞模块，经 playModules 进入；body 打上 data-rongdong-open，主城停画停算（和牌桌、油茶同一条路），
 * 主城声音让位，角色上 'shop' 锁。出洞：退出模块、摘标记、放锁，人还站在洞口。不发钱。
 */
import type * as THREE from 'three'
import * as cityAudio from '../city-audio'
import {playModules} from '../play-module'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import {createRongdongGate} from './gate'
import type {Rongdong} from './index'
import {registerRongdongDoor, RONGDONG_ID, RONGDONG_NAME, rongdongDoorDistance} from './site'

export interface RongdongDoorHost {
  scene: THREE.Scene
  /** 步行角色：冻结 / 放开、登记洞口石拱的碰撞体；还没建好给 null */
  walker():
    | {hold(on: boolean, source: 'shop'): void; syncObstacleVolume(spec: ObstacleVolumeSpec): void}
    | null
    | undefined
  toast(text: string, ms?: number): void
}

/** 主城声音让位：有 holdCityAudio 的版本整条声音线挂起、期间点按不恢复；没有就直接挂起 / 恢复 */
function holdAudio(on: boolean) {
  const hold = (cityAudio as unknown as {holdCityAudio?: (on: boolean) => void}).holdCityAudio
  if (hold) return hold(on)
  const ctx = cityAudio.existingCityAudio()
  if (!ctx) return
  if (on) void ctx.suspend().catch(() => {})
  else void cityAudio.resumeCityAudio(ctx)
}

const verifyHook = () => window as unknown as {__glolRongdong?: unknown}

export function mountRongdongDoor(host: RongdongDoorHost) {
  const gate = createRongdongGate(host.scene)
  let open: Rongdong | null = null
  let loading = false
  let colliderFor: unknown = null

  /** 出洞后主城从黑里淡出来：先盖一层黑，等主城画上一两帧再撤 */
  function fadeFromBlack(): void {
    const v = document.createElement('div')
    v.className = 'rd-out'
    document.body.appendChild(v)
    setTimeout(() => {
      v.dataset.off = '1'
    }, 80)
    setTimeout(() => v.remove(), 1100)
  }

  function leave(): void {
    const rd = open
    open = null
    if (rd) {
      fadeFromBlack()
      playModules.exit(rd.module)
      holdAudio(false)
    }
    delete document.body.dataset.rongdongOpen
    delete verifyHook().__glolRongdong
    host.walker()?.hold(false, 'shop')
  }

  async function enter(): Promise<void> {
    if (open || loading) return
    loading = true
    host.walker()?.hold(true, 'shop')
    document.exitPointerLock?.()
    try {
      const {createRongdong} = await import('./index')
      const rd = createRongdong(document.body, {onLeave: leave})
      open = rd
      document.body.dataset.rongdongOpen = '1'
      // 无头验收（?verify）：交给脚本读状态、拨镜石
      if (new URLSearchParams(location.search).has('verify')) verifyHook().__glolRongdong = rd
      holdAudio(true)
      playModules.enter(rd.module, undefined)
    } catch (error) {
      console.error('[rongdong] open failed', error)
      host.toast('溶洞没打开，可能刚发布了新版本，请刷新页面后再试', 2600)
      leave()
    } finally {
      loading = false
    }
  }

  registerRongdongDoor({
    candidate(x, z, footY) {
      // 石拱的碰撞体：步行角色建好（或换了一个）后登记一次
      const w = host.walker()
      if (w && w !== colliderFor) {
        w.syncObstacleVolume(gate.collider)
        colliderFor = w
      }
      if (open || loading) return null
      const d = rongdongDoorDistance(x, z, footY)
      return d === null
        ? null
        : {
            shopId: RONGDONG_ID,
            brandName: RONGDONG_NAME,
            displayName: `进洞 · ${RONGDONG_NAME}`,
            distance: d,
            anyMode: true,
            rawLabel: true,
          }
    },
    enter() {
      void enter()
    },
  })

  return {
    get isOpen() {
      return !!open
    },
    dispose() {
      leave()
      registerRongdongDoor(null)
      gate.dispose()
    },
  }
}
