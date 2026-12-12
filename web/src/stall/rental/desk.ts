/**
 * 三轮车行柜台（docs/tricycle-rental.md）：柜台前 [F] 租车 / 还车，租出去的车放进棚下交车位；
 * 看门狗按真实时间管租约：快到点提醒、过了宽限没收押金并把车拖回、人离车太久算丢车。
 * 右上余额左边挂一行租约倒计时。刷新页面后租约还在，车拖回交车位。
 */
import * as T from 'three'
import type {ObstacleVolumeSpec} from '../../walk/obstacle-volumes'
import type {TrikeLease} from '../save-block'
import {createTrikeFleet, type TrikeRides} from '../trike/fleet'
import {confirmSheet, isSheetOpen} from '../ui/sheet'
import {GRACE_MS, LEASE_MS, leaseClock, leasePhase, lostStep, TRIKE_DEPOSIT, TRIKE_RENT} from './lease'
import {createRentalShop} from './shop'
import {BAY, bayPose, COUNTER, RETURN_RADIUS, toLocal, toWorld} from './site'
import {currentStall, forfeitTrike, returnTrike, rentTrike} from './wallet'

export const RENTAL_SHOP_ID = 'stall_trike_rental'

export interface DeskDeps {
  scene: T.Scene
  syncVolume: (spec: ObstacleVolumeSpec) => void
  removeVolume: (id: string) => void
  groundAt: (x: number, z: number) => number | undefined
  rides: () => TrikeRides | null
  toast: (text: string, ms?: number) => void
}

export interface DeskCandidate {
  shopId: string
  brandName: string
  displayName: string
  distance: number
  rawLabel: true
}

const mins = Math.round(LEASE_MS / 60_000)
const grace = Math.round(GRACE_MS / 60_000)

export function createRentalDesk(deps: DeskDeps) {
  const shop = createRentalShop(deps.scene, deps.syncVolume, deps.removeVolume, deps.groundAt)
  const fleet = createTrikeFleet()
  const tmp = new T.Vector3()
  let lease: TrikeLease | null = currentStall().lease
  let pollIn = 0
  let lostTimer = 0
  let warnedLost = false
  let towAfterRide = false
  /** 已经提醒过的节点：剩 5 分钟、剩 1 分钟、到点。 */
  const told = new Set<string>()
  let busy = false
  /** 跟存档对齐租约：登录换档、云存档同步会整份换掉存档，柜台手里那张可能过时（过期没收不掉、卡住不让租）。 */
  const syncLease = () => {
    const saved = currentStall().lease
    if (saved?.id === lease?.id && saved?.state === lease?.state) return
    lease = saved
    told.clear()
  }

  // 租约倒计时（区 2，余额左边）
  let clock: HTMLDivElement | null = null
  let clockText = ''
  const showClock = (now: number) => {
    const active = lease?.state === 'active'
    if (!active) {
      if (clock) clock.hidden = true
      return
    }
    if (!clock) {
      clock = document.createElement('div')
      clock.className = 'stall-ui stall-lease'
      clock.setAttribute('aria-live', 'off')
      document.body.append(clock)
    }
    const money = document.querySelector('.gl-money-hud__bal')
    const r = money?.getBoundingClientRect()
    if (!r || r.width === 0) {
      clock.hidden = true
      return
    }
    clock.hidden = false
    clock.style.setProperty('--stall-lease-top', `${Math.round(r.top + (r.height - 15) / 2)}px`)
    clock.style.setProperty('--stall-lease-right', `${Math.round(innerWidth - r.left + 14)}px`)
    const text = leaseClock(lease, now)
    if (text !== clockText) {
      clockText = text
      clock.innerHTML = '三轮<b></b>'
      ;(clock.lastChild as HTMLElement).textContent = text
      clock.classList.toggle('is-late', now > (lease?.dueAt ?? 0))
    }
  }

  const trikeInBay = () => {
    const p = fleet.where(tmp)
    if (!p) return true
    const l = toLocal(p.x, p.z)
    return Math.hypot(l.x - BAY.x, l.z - BAY.z) <= RETURN_RADIUS
  }

  const tow = (rides: TrikeRides | null) => {
    if (!rides) return
    if (fleet.recycle(rides)) towAfterRide = false
    else towAfterRide = true
  }

  const spawnAtBay = (rides: TrikeRides, id: string) => {
    if (shop.groundY == null) return false
    const p = bayPose()
    fleet.spawn(rides, id, p.x, shop.groundY + 0.015, p.z, p.yaw)
    lostTimer = 0
    warnedLost = false
    return true
  }

  const forfeit = (why: 'late' | 'lost') => {
    if (forfeitTrike().code !== 'OK') {
      syncLease()
      return
    }
    lease = currentStall().lease
    const rides = deps.rides()
    const riding = !!rides && fleet.riding(rides)
    tow(rides)
    deps.toast(
      why === 'late'
        ? riding
          ? `租车超时 ${grace} 分钟，押金 ¥${TRIKE_DEPOSIT} 没收；下车后车会被拖回车行`
          : `三轮车超时没还，押金 ¥${TRIKE_DEPOSIT} 没收，车已拖回车行`
        : `离车太久，三轮车算丢了，押金 ¥${TRIKE_DEPOSIT} 没收`,
      4200,
    )
  }

  const watch = (dt: number, px: number, pz: number, now: number) => {
    const rides = deps.rides()
    if (towAfterRide && rides && !fleet.riding(rides)) tow(rides)
    syncLease()
    if (lease?.state !== 'active') return
    if (rides && !fleet.mesh && spawnAtBay(rides, lease.id) && now - lease.startAt > 5_000)
      deps.toast('租的三轮车拖回车行了，在棚下黄框里', 3200)
    const phase = leasePhase(lease, now)
    if (phase === 'expired') {
      forfeit('late')
      return
    }
    const left = lease.dueAt - now
    if (phase === 'overdue' && !told.has('due')) {
      told.add('due')
      deps.toast(`租期到了，${grace} 分钟内还车还能退押金`, 4200)
    } else if (left <= 60_000 && left > 0 && !told.has('1m')) {
      told.add('1m')
      deps.toast('三轮车还剩 1 分钟，回三多路车行还车', 3600)
    } else if (left <= 5 * 60_000 && left > 60_000 && !told.has('5m')) {
      told.add('5m')
      deps.toast('三轮车还剩 5 分钟，记得回三多路车行还车', 3600)
    }
    // 丢车：车不在交车位、人又不在车上，离得太远太久就算丢
    const riding = !!rides && fleet.riding(rides)
    const p = fleet.where(tmp)
    if (!p || riding || trikeInBay()) {
      lostTimer = 0
      warnedLost = false
      return
    }
    const step = lostStep(lostTimer, Math.hypot(p.x - px, p.z - pz), dt)
    lostTimer = step.timer
    if (step.warn && !warnedLost) {
      warnedLost = true
      deps.toast('离三轮车太远了，车丢了押金不退', 3200)
    } else if (!step.warn) warnedLost = false
    if (step.lost) forfeit('lost')
  }

  const rent = async () => {
    const ok = await confirmSheet({
      title: '三轮车行',
      sub: '三多路',
      rows: [
        {label: `租车 ${mins} 分钟`, value: `¥${TRIKE_RENT}`},
        {label: '押金（按时还车全退）', value: `¥${TRIKE_DEPOSIT}`},
        {label: '合计', value: `¥${TRIKE_RENT + TRIKE_DEPOSIT}`, sum: true},
      ],
      note: `超时 ${grace} 分钟或车丢了，押金不退。后斗是餐车，停稳就能出摊。`,
      ok: `付 ¥${TRIKE_RENT + TRIKE_DEPOSIT} 租车`,
    })
    if (!ok) return
    const rides = deps.rides()
    if (!rides) return
    const res = rentTrike()
    if (res.code === 'HAS_LEASE') {
      syncLease()
      deps.toast('还有一辆三轮车没还，先停回棚下黄框还车', 3200)
      return
    }
    if (res.code === 'INSUFFICIENT_FUNDS') {
      deps.toast(`钱不够：要 ¥${TRIKE_RENT + TRIKE_DEPOSIT}（租金 ${TRIKE_RENT} + 押金 ${TRIKE_DEPOSIT}）`, 3600)
      return
    }
    if (res.code === 'PERSIST_FAILED') {
      deps.toast('存档没写进去，稍后再试', 3000)
      return
    }
    lease = res.lease ?? currentStall().lease
    told.clear()
    if (lease) spawnAtBay(rides, lease.id)
    deps.toast(`车在棚下黄框里，骑走吧 · ${mins} 分钟内回来还车退押金`, 4200)
  }

  const giveBack = () => {
    const rides = deps.rides()
    if (!rides) return
    if (fleet.riding(rides)) {
      deps.toast('先下车，把三轮停进棚下黄框', 2800)
      return
    }
    if (!trikeInBay()) {
      deps.toast('先把三轮停进棚下黄框交车位，再来柜台还车', 3200)
      return
    }
    const res = returnTrike()
    if (res.code === 'PERSIST_FAILED') {
      deps.toast('存档没写进去，稍后再试', 3000)
      return
    }
    lease = currentStall().lease
    tow(rides)
    deps.toast(
      res.code === 'LATE' ? `超时太久，押金 ¥${TRIKE_DEPOSIT} 没收了` : `押金 ¥${res.refunded} 已退，欢迎再来`,
      3600,
    )
  }

  return {
    fleet,
    shop,
    tick(dt: number, px: number, pz: number) {
      shop.tick(px, pz)
      fleet.tick(dt)
      pollIn -= dt
      if (pollIn > 0) return
      pollIn = 0.5
      const now = Date.now()
      watch(0.5, px, pz, now)
      showClock(now)
    },
    candidate(px: number, pz: number, footY: number): DeskCandidate | null {
      if (shop.groundY == null || busy || isSheetOpen()) return null
      if (Math.abs(footY - shop.groundY) > 2.5) return null
      const d = shop.counterDist(px, pz)
      if (d > COUNTER.reach) return null
      const active = lease?.state === 'active'
      return {
        shopId: RENTAL_SHOP_ID,
        brandName: '三轮车行',
        displayName: active ? '还车 · 退押金' : '租三轮车',
        distance: d,
        rawLabel: true,
      }
    },
    interact() {
      if (busy) return
      busy = true
      syncLease()
      // 早过了宽限还挂着的旧租约（离线、换档时没判到）：当场没收，接着租新车
      if (leasePhase(lease, Date.now()) === 'expired') forfeit('late')
      const run = lease?.state === 'active' ? Promise.resolve(giveBack()) : rent()
      void run.finally(() => {
        busy = false
      })
    },
    /** 租约进行中（摆摊要先租车）。 */
    hasLease: () => lease?.state === 'active',
    /** 交车位中心（世界），地图图标和导航用。 */
    bayWorld: () => toWorld(BAY.cx, BAY.cz),
    counterWorld: () => toWorld(COUNTER.x, COUNTER.z),
    dispose() {
      const rides = deps.rides()
      if (rides) fleet.recycle(rides)
      shop.dispose()
      clock?.remove()
      clock = null
    },
  }
}

export type RentalDesk = ReturnType<typeof createRentalDesk>
