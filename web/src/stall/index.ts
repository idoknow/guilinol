/**
 * 三轮车摆摊总入口（docs/stall.md、docs/tricycle-rental.md）：三多路车行（租车 / 还车 / 押金看门狗）+ 租来的三轮车
 * + 车停好后出摊（选点 → 选摊种进货 → 展开 → 营业 → 收摊）。
 * 由 walk/index.ts 创建一次，walk/tick.ts 每帧 `tick`，walk/interaction.ts 取 [F] 候选、分派 `interact`，
 * walk/index.ts 的外部镜头判断读 `cameraLocked`（做单视图 / 车行教学 CG 接管镜头）。
 * 第一次走近车行（还没租过车）播一段教学 CG（rental/intro.ts），看过记在 base/tutor.ts。
 */
import * as THREE from 'three'
import {getActiveSaveSnapshot} from '../game/save'
import {isStrictMobileDevice} from '../strict-mobile'
import type {WalkCtx} from '../walk/walker-ctx'
import type {StallKind} from './contract'
import {kindMeta, kindMetas, loadKind} from './base/kinds'
import {boxOf, buyStock, repOf, settleBox} from './base/money'
import {openStallSession, type StallSession, settleRefOf} from './base/session'
import {checkSpot} from './base/spot'
import {tutorDone, tutorMark, tutorReset} from './base/tutor'
import {createRentalDesk, type DeskCandidate, RENTAL_SHOP_ID} from './rental/desk'
import {INTRO_ID, playRentalIntro, type RentalIntro} from './rental/intro'
import {LEASE_MS, newLease} from './rental/lease'
import {patchStall} from './rental/wallet'
import {pickKind} from './ui/picker'
import {isSheetOpen} from './ui/sheet'

export {RENTAL_SHOP_ID}
export const STALL_SHOP_ID = 'stall_trike_booth'

/** 站在后斗边多近能出摊（米，到后斗中心）。 */
const SETUP_REACH = 1.9
/** 开着摊时离摊多近能做单。 */
const SERVE_REACH = 4.6
/** 收摊后钱箱没结完（间隔不够），隔多久再试。 */
const BOX_RETRY_MS = 30_000
/** 第一次走到车行柜台多近播教学 CG（米）。 */
const INTRO_M = 13

export interface StallSystem {
  tick(x: number, z: number, dt: number, y: number): void
  /** [F] 候选：车行柜台、出摊、做单（只在单机钱包模式由仲裁器放行）。 */
  candidate(x: number, z: number, footY: number): DeskCandidate | null
  /** 这个 shopId 归摆摊管就处理并返回 true。 */
  interact(shopId: string): boolean
  /** 做单视图开着：镜头归摆摊。 */
  cameraLocked(): boolean
  /** 验收脚本用：车行地面、租约、租出那辆车的位置、摊子状态、钱箱。 */
  probe(): {
    groundY: number | null
    lease: boolean
    trike: {x: number; y: number; z: number} | null
    session: ReturnType<StallSession['probe']> | null
    box: number
  }
  /** 验收脚本用（`?verify`）：跳过选点和选择单，直接进货开摊。 */
  debugOpen(kindId: string): Promise<string>
  /** 验收脚本用：摊位骨架根节点（摆机位）。 */
  debugRig(): THREE.Object3D | null
  /** 验收脚本用：把租着的车挪到 (x, z)（贴地，朝向 yaw），再判一次选点。 */
  debugPlace(x: number, z: number, yaw: number): string
  /** 验收脚本用：马上来客（无头帧率低，模拟时间走得慢）。 */
  debugRush(): void
  /** 验收脚本用：交付队首那单。 */
  debugServe(quality: number): unknown
  /** 验收脚本用：马上播车行教学 CG（不管看没看过）；`seek` 跳到第 n 镜。 */
  debugIntro(): RentalIntro | null
  /** 验收脚本用：绕过柜台直接往存档写一张租约（模拟登录换档、云同步整份换掉存档）；`overdueMin` 是已超时几分钟，负数是还没到期。 */
  debugSwapLease(overdueMin: number): boolean
  dispose(): void
}

const toast = (text: string, ms = 2600) => window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms}}))

export function createStall(ctx: WalkCtx): StallSystem {
  let refY = 0
  const me = {x: 0, z: 0}
  const desk = createRentalDesk({
    scene: ctx.scene,
    syncVolume: spec => ctx.sim.syncObstacleVolume(spec),
    removeVolume: id => ctx.sim.removeObstacleVolume(id),
    groundAt: (x, z) => ctx.supportAt(x, z, refY + 4)?.y,
    rides: () => ctx.rides,
    toast,
  })
  let session: StallSession | null = null
  let busy = false
  let boxRetryAt = Date.now() + 8_000
  desk.fleet.onRecycle = () => session?.kill()

  // 车行教学 CG：验收 / 回放里不自动播，免得挡住脚本
  const query = new URLSearchParams(location.search)
  // `?tutor=reset`：清掉新手记号，车行 CG 和各摊种的教学单都再来一遍（租着车也播）
  const tutorAgain = query.get('tutor') === 'reset'
  if (tutorAgain) tutorReset()
  let introArmed = !tutorDone(INTRO_ID) && !query.has('verify') && !query.has('replay')
  let intro: RentalIntro | null = null
  const startIntro = () => {
    const groundY = desk.shop.groundY
    if (groundY == null || intro || session) return null
    introArmed = false
    intro = playRentalIntro({
      scene: ctx.scene,
      camera: ctx.camera,
      groundY,
      lite: isStrictMobileDevice(),
      holdWalk: on => ctx.holds.set('stall', on),
      onDone: () => {
        intro = null
      },
    })
    return intro
  }
  const maybeIntro = (x: number, z: number, y: number) => {
    const groundY = desk.shop.groundY
    if (groundY == null || session || busy || !ctx.active || isSheetOpen()) return
    if (ctx.rides?.bike || ctx.rides?.car || ctx.rides?.boat) return
    if (Math.abs(y - groundY) > 2.5) return
    const c = desk.counterWorld()
    if (Math.hypot(x - c.x, z - c.z) > INTRO_M) return
    // 已经租着车（老玩家）就不教了
    if (desk.hasLease() && !tutorAgain) {
      introArmed = false
      tutorMark(INTRO_ID)
      return
    }
    startIntro()
  }

  const cart = new THREE.Vector3()
  const cartWorld = () => {
    const rig = desk.fleet.rig
    if (!rig) return null
    rig.root.updateWorldMatrix(true, false)
    return rig.root.getWorldPosition(cart)
  }
  const riding = () => !!ctx.rides && desk.fleet.riding(ctx.rides)

  function spotOk(): boolean {
    const rig = desk.fleet.rig
    const c = cartWorld()
    if (!rig || !c) return false
    const at = (x: number, z: number): [number, number] => {
      const v = rig.root.localToWorld(new THREE.Vector3(x, 0, z))
      return [v.x, v.z]
    }
    // 后斗中心、车头、顾客那侧两个站位（摊位局部：x 朝车头，z 朝顾客）
    const v = checkSpot(
      {
        surfaceAt: (x, z) => ctx.stream.surfaceAt(x, z),
        waterAt: (x, z) => ctx.stream.waterLevelAt(x, z),
        onDeck: (x, z, y) => !!ctx.sim.surface(x, z, 'deck', y + 0.55, 1.8),
      },
      [at(0, 0), at(1.6, 0), at(-0.6, 1.7), at(0.6, 1.7)],
      c.y,
    )
    if (!v.ok) toast(v.why, 3000)
    return v.ok
  }

  function open(kindId: string, kind: StallKind): string {
    const rig = desk.fleet.rig
    if (!rig || !desk.hasLease() || riding()) return 'NO_TRIKE'
    const meta = kindMeta(kindId) ?? kind.meta
    const buy = buyStock(meta)
    if (buy.code === 'INSUFFICIENT_FUNDS') {
      toast(`进货要 ¥${meta.stock?.cost ?? 0}，钱不够`, 3000)
      return buy.code
    }
    if (buy.code === 'PERSIST_FAILED') {
      toast('记账没成功，等会儿再试', 3000)
      return buy.code
    }
    // 出摊时地上不画「可骑车」提示圈（userData.noHint，walk/vehicles.ts），收摊恢复
    const trikeMesh = desk.fleet.mesh
    if (trikeMesh) trikeMesh.userData.noHint = true
    session = openStallSession({
      scene: ctx.scene,
      camera: ctx.camera,
      rig,
      kind,
      lite: isStrictMobileDevice(),
      portions: meta.stock?.portions ?? null,
      groundAt: (x, z, y) => ctx.supportAt(x, z, y)?.y,
      player: () => (ctx.active ? me : {x: Number.POSITIVE_INFINITY, z: 0}),
      holdWalk: on => ctx.holds.set('stall', on),
      showFigure: on => {
        ctx.figure.visible = on && ctx.active
      },
      toast,
      onEnded: () => {
        if (trikeMesh) trikeMesh.userData.noHint = false
        session = null
        boxRetryAt = Date.now() + BOX_RETRY_MS
      },
    })
    toast(
      meta.stock ? `${meta.name}开张：进货 ¥${meta.stock.cost}，${meta.stock.portions} 份` : `${meta.name}开张`,
      3000,
    )
    return 'OK'
  }

  async function setUp() {
    if (busy) return
    busy = true
    try {
      if (!spotOk()) return
      const metas = kindMetas()
      if (!metas.length) {
        toast('还没有能摆的摊', 2600)
        return
      }
      const balance = getActiveSaveSnapshot()?.money ?? 0
      const pick = await pickKind(
        metas.map(meta => ({meta, rep: repOf(meta.id), short: (meta.stock?.cost ?? 0) > balance})),
        balance,
      )
      if (!pick) return
      const kind = await loadKind(pick)
      if (!kind) {
        toast('摊子没备好，等会儿再试', 2600)
        return
      }
      if (session || !spotOk()) return
      open(pick, kind)
    } finally {
      busy = false
    }
  }

  return {
    tick(x, z, dt, y) {
      refY = y
      me.x = x
      me.z = z
      if (session && riding()) session.close('ride')
      desk.tick(dt, x, z)
      if (introArmed && !intro) maybeIntro(x, z, y)
      if (!session && Date.now() >= boxRetryAt) {
        boxRetryAt = Date.now() + BOX_RETRY_MS
        if (boxOf().pending > 0) {
          const r = settleBox(settleRefOf)
          if (r.code === 'OK' && r.amount > 0) toast(`钱箱 ¥${r.amount} 入账`, 2400)
        }
      }
    },
    candidate(x, z, footY) {
      if (intro || ctx.rides?.bike || ctx.rides?.car || ctx.rides?.boat) return null
      const d = desk.candidate(x, z, footY)
      if (d) return d
      if (busy || isSheetOpen()) return null
      const c = cartWorld()
      if (!c || Math.abs(footY - c.y) > 1.6) return null
      const dist = Math.hypot(x - c.x, z - c.z)
      if (session) {
        if (!session.serving || dist > SERVE_REACH) return null
        return {
          shopId: STALL_SHOP_ID,
          brandName: kindMeta(session.kindId)?.name ?? '摊子',
          displayName: '做单',
          distance: 0,
          rawLabel: true,
        }
      }
      if (!desk.hasLease() || dist > SETUP_REACH) return null
      return {shopId: STALL_SHOP_ID, brandName: '三轮车', displayName: '出摊', distance: dist, rawLabel: true}
    },
    interact(shopId) {
      if (shopId === RENTAL_SHOP_ID) {
        desk.interact()
        return true
      }
      if (shopId !== STALL_SHOP_ID) return false
      if (session?.serving) session.focus(true)
      else if (!session) void setUp()
      return true
    },
    cameraLocked: () => !!session?.focused || !!intro?.locked,
    probe() {
      const t = desk.fleet.mesh?.getWorldPosition(new THREE.Vector3())
      return {
        groundY: desk.shop.groundY,
        lease: desk.hasLease(),
        trike: t ? {x: t.x, y: t.y, z: t.z} : null,
        session: session?.probe() ?? null,
        box: boxOf().pending,
      }
    },
    async debugOpen(kindId) {
      if (session) return 'BUSY'
      const kind = await loadKind(kindId)
      if (!kind) return 'NO_KIND'
      return open(kindId, kind)
    },
    debugRig: () => desk.fleet.rig?.root ?? null,
    debugRush: () => session?.rush(),
    debugServe: quality => session?.serveHead(quality) ?? null,
    debugIntro: () => intro ?? startIntro(),
    debugSwapLease(overdueMin) {
      const now = Date.now()
      const lease = newLease(`swap${now.toString(36)}`, now - LEASE_MS - overdueMin * 60_000)
      return patchStall(b => ({...b, lease}))
    },
    debugPlace(x, z, yaw) {
      if (session || !ctx.rides || !desk.fleet.mesh) return 'BUSY'
      const y = ctx.supportAt(x, z, (cartWorld()?.y ?? 0) + 6)?.y
      if (y == null) return 'NO_GROUND'
      desk.fleet.spawn(ctx.rides, desk.fleet.leaseId, x, y + 0.015, z, yaw)
      return spotOk() ? 'OK' : 'BAD_SPOT'
    },
    dispose() {
      session?.kill()
      intro?.end()
      desk.dispose()
    },
  }
}
