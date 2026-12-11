/**
 * 主城里的金龍寨：挂门面、登记门口 [F]、进店 / 离店。由 boot/venues.ts 懒加载挂上；交互层只经 site.ts 的登记槽找门。
 * 进店：按需加载打油茶模块，经 playModules 进入；body 打上 data-youcha-open，主城停画停算（main.ts 和牌桌同一条路），
 * 主城声音让位，角色上 'shop' 锁。离店：退出模块、摘标记、放锁，人还站在门口；钱匣里没到间隔的零钱稍后补一笔。
 */
import type * as THREE from 'three'
import * as cityAudio from '../city-audio'
import {creditReward} from '../game/commerce'
import {playModules} from '../play-module'
import {simRandom} from '../sim/random'
import {sampleCityTide, sampleSpatialHeat} from '../traffic/city-flow-profile'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import type {Youcha} from './index'
import {registerYouchaDoor, YOUCHA_DOOR, YOUCHA_SHOP_ID, YOUCHA_SHOP_NAME, youchaDoorDistance} from './site'
import {createYouchaStorefront} from './storefront'
import type {Creditor} from './till'

export interface YouchaDoorHost {
  scene: THREE.Scene
  /** 步行角色：冻结 / 放开、登记门亭柱子的碰撞体；还没建好给 null */
  walker():
    | {hold(on: boolean, source: 'shop'): void; syncObstacleVolume(spec: ObstacleVolumeSpec): void}
    | null
    | undefined
  groundAt(x: number, z: number): number | null | undefined
  /** 主城时钟（0–24） */
  hour(): number
  toast(text: string, ms?: number): void
}

/** 客人付的钱：经钱包命令进主钱包，服务端按 REWARD_RULES['mission_errand:youcha_jinlongzhai'] 裁定 */
const credit: Creditor = (amount, key) => {
  const r = creditReward({source: 'mission_errand', refId: 'youcha_jinlongzhai', amount, idempotencyKey: key})
  return {ok: r.ok, credited: r.credited}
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

const verifyHook = () => window as unknown as {__glolYoucha?: unknown}

export function mountYouchaDoor(host: YouchaDoorHost) {
  const storefront = createYouchaStorefront({scene: host.scene, groundAt: host.groundAt})
  let open: Youcha | null = null
  let loading = false
  let colliderFor: unknown = null
  let flushTimer = 0

  function leave(): void {
    const yc = open
    open = null
    if (yc) {
      playModules.exit(yc.module)
      holdAudio(false)
      // 钱匣按间隔入账：刚收的那笔没到间隔，等一会儿再补
      clearTimeout(flushTimer)
      if (yc.till.pending > 0)
        flushTimer = window.setTimeout(() => yc.till.flush(), Math.max(200, yc.till.waitMs() + 200))
      if (yc.earned > 0) host.toast(`金龍寨这一趟进账 ¥${Math.round(yc.earned)}`, 2800)
    }
    delete document.body.dataset.youchaOpen
    delete verifyHook().__glolYoucha
    host.walker()?.hold(false, 'shop')
  }

  async function enter(): Promise<void> {
    if (open || loading) return
    loading = true
    host.walker()?.hold(true, 'shop')
    document.exitPointerLock?.()
    try {
      const {createYoucha} = await import('./index')
      const hour = host.hour()
      const yc = createYoucha(document.body, {
        onLeave: leave,
        hour,
        tide: sampleCityTide(hour, 'clear', 'commercial').pedFactor,
        heat: sampleSpatialHeat(YOUCHA_DOOR.x, YOUCHA_DOOR.z).pedBoost,
        rng: simRandom.stream('youcha'),
        credit,
      })
      open = yc
      document.body.dataset.youchaOpen = '1'
      // 无头验收（?verify）：交给脚本读状态、驱动一单
      if (new URLSearchParams(location.search).has('verify')) verifyHook().__glolYoucha = yc
      holdAudio(true)
      playModules.enter(yc.module, undefined)
    } catch (error) {
      console.error('[youcha] open failed', error)
      host.toast('油茶店没打开，可能刚发布了新版本，请刷新页面后再试', 2600)
      leave()
    } finally {
      loading = false
    }
  }

  registerYouchaDoor({
    candidate(x, z, footY) {
      // 门亭柱子的碰撞体：步行角色建好（或换了一个）后登记一次
      const w = host.walker()
      if (w && w !== colliderFor) {
        w.syncObstacleVolume(storefront.collider)
        colliderFor = w
      }
      if (open || loading) return null
      const d = youchaDoorDistance(x, z, footY)
      return d === null
        ? null
        : {
            shopId: YOUCHA_SHOP_ID,
            brandName: YOUCHA_SHOP_NAME,
            displayName: `打油茶 · ${YOUCHA_SHOP_NAME}`,
            distance: d,
            anyMode: true,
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
      clearTimeout(flushTimer)
      registerYouchaDoor(null)
      storefront.dispose()
    },
  }
}
