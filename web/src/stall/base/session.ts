/**
 * 一次开摊（docs/stall.md）：副玩法模块 `stall-session`（组 `stall`），帧由主循环给。
 *
 *   展开 2.4 s → 营业（来客、点单、做单、交付、钱箱每 3 分钟入账）→ 收摊（倒放 1.6 s、顾客散场、钱箱入账）
 *
 * 来客节奏、交付打分、钱箱的纯逻辑在 flow.ts；钱和口碑落盘在 money.ts；顾客人形在 crowd.ts；做单视图在 bench.ts。
 * 模拟（来客计时、耐心、订单内容）在 fixedUpdate 里用 `simRandom.stream('stall:<id>')` 推进；update 只管展示。
 */
import type * as THREE from 'three'
import {env} from '../../look/time'
import {type PlayModule, playModules} from '../../play-module'
import {simRandom} from '../../sim/random'
import {type CityWeather, sampleCityTide, sampleSpatialHeat} from '../../traffic/city-flow-profile'
import {touchUi} from '../../ui/input-mode'
import {
  type StallHost,
  type StallKind,
  type StallOrder,
  type StallProps,
  type StallServe,
  type StallServeOutcome,
  type StallWorkbench,
  stallSettleRef,
} from '../contract'
import {playStallSfx} from './audio'
import {createBench, DEFAULT_BENCH_VIEW} from './bench'
import {createStallCrowd, facesReady, prepareFaces} from './crowd'
import {BOX_EVERY_MS, flowScore, MAX_ORDERS, nextGap, PATIENCE_GRACE_S, patienceFor, serveOutcome} from './flow'
import {kindMeta} from './kinds'
import {boxOf, recordSale, repOf, settleBox} from './money'
import type {RigHandle} from './rig'
import {tutorDone, tutorMark} from './tutor'

export const UNFOLD_S = 2.4
const FOLD_S = 1.6
/** 摊主离摊超过这个距离不来新客。 */
const TEND_M = 6
/** 离摊超过这个距离自动收摊。 */
const ABANDON_M = 60
const FIRST_GUEST_S = 3.5

export type CloseReason = 'player' | 'ride' | 'lease' | 'away' | 'soldout' | 'reset'

export interface SessionDeps {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  rig: RigHandle
  kind: StallKind
  lite: boolean
  /** 这次进货的份数（null = 不限）。 */
  portions: number | null
  groundAt(x: number, z: number, refY: number): number | undefined
  player(): {x: number; z: number}
  holdWalk(on: boolean): void
  showFigure(on: boolean): void
  toast(text: string, ms?: number): void
  /** 收好、模块退出之后。 */
  onEnded(): void
}

/** 结算 refId（不带来源前缀）：按摊种 meta，没有就按规则拼。 */
export const settleRefOf = (kindId: string) => kindMeta(kindId)?.settleRef ?? stallSettleRef(kindId)

export function openStallSession(deps: SessionDeps) {
  const {kind, rig} = deps
  const id = kind.meta.id
  const rng = simRandom.stream(`stall:${id}`)
  const visual = () => Math.random() // rng:visual
  const root = rig.root
  const W = {x: 0, z: 0}
  const where = () => {
    const e = root.matrixWorld.elements
    W.x = e[12]
    W.z = e[14]
    return W
  }

  let state: 'opening' | 'open' | 'closing' | 'done' = 'opening'
  let unfold = 0
  let sold = 0
  let seq = 0
  let spawnIn = FIRST_GUEST_S
  let scoreIn = 0
  let score = 1
  let lastBoxAt = Date.now()
  let hinted = false
  let calm = false
  /** 做完过一单的老手：教学单不停耐心。 */
  const veteran = tutorDone(`kind:${id}`)
  /** 这次开摊做完第一单了：之后不再引导（每次开摊都带一遍）。 */
  let trained = false
  const urged = new Set<string>()
  let lingerOut = 0
  const orders: StallOrder[] = []
  const waited = new Map<string, number>()
  const arrived: string[] = []

  rig.setKind({name: kind.meta.name, accent: kind.meta.accent, menu: kind.menu, paintSign: kind.paintSign?.bind(kind)})
  const props: StallProps = kind.buildProps(rig.rig, {remote: false, lite: deps.lite})
  props.setUnfold?.(0)
  rig.setUnfold(0)
  void prepareFaces()
  playStallSfx('pop')

  const crowd = createStallCrowd({
    scene: deps.scene,
    root,
    camera: deps.camera,
    groundAt: deps.groundAt,
    onArrive: cid => arrived.push(cid),
    passers: () => {
      if (state !== 'open' || !kind.aura || !wb?.aura) return null
      const p = deps.player()
      const at = where()
      const near = Math.hypot(p.x - at.x, p.z - at.z) < TEND_M
      return {
        score,
        aura: kind.aura,
        level: wb.aura(),
        room: near && left() - orders.length - crowd.count() > 0 && crowd.canSpawn(),
      }
    },
  })

  const bench = createBench({
    camera: deps.camera,
    counter: rig.rig.counter,
    view: kind.benchView ?? DEFAULT_BENCH_VIEW,
    accent: kind.meta.accent,
    onPointer: e => wb?.onPointer?.(e),
    onKey: (code, down) => wb?.onKey?.(code, down) ?? false,
    onTool: tool => wb?.onTool?.(tool),
    tour: kind.tour,
    onLeave: () => focus(false),
    onClose: () => close('player'),
  })

  const left = () => (deps.portions == null ? Number.POSITIVE_INFINITY : deps.portions - sold)

  function focus(on: boolean) {
    if (on && state !== 'open') return
    if (on === bench.open) return
    if (on) {
      bench.show()
      deps.holdWalk(true)
      deps.showFigure(false)
    } else {
      bench.hide()
      deps.holdWalk(false)
      deps.showFigure(true)
    }
    wb?.onFocus?.(on)
  }

  function serve(orderId: string, result: StallServe): StallServeOutcome | null {
    const i = orders.findIndex(o => o.id === orderId)
    if (i < 0) return null
    const o = orders[i]
    const ratio = Math.min(1, (waited.get(o.id) ?? 0) / Math.max(1, o.patience))
    const out = serveOutcome(o.price, result, ratio)
    // 先记账：存档写不进（存储满）这单不算交付，单子留着、份数不扣，可以再递一次
    if (!recordSale(id, out.paid + out.tip, out.stars)) {
      host.toast('这单没记上账（存档写不进去），再递一次', 3200)
      return null
    }
    orders.splice(i, 1)
    waited.delete(o.id)
    urged.delete(o.id)
    sold++
    globalThis.window?.dispatchEvent(new CustomEvent('glol:stall-sale', {detail: {kind: id}}))
    let item: THREE.Object3D | null = null
    try {
      item = kind.takeaway?.(o.spec) ?? null
    } catch (err) {
      console.warn('[stall] takeaway', err)
    }
    crowd.served(o.customerId, out.stars, out.paid + out.tip, item)
    playStallSfx('coin')
    if (out.stars >= 5) playStallSfx('cheer')
    if (left() <= 0) host.toast('货卖完了，收摊吧', 3600)
    return out
  }

  const host: StallHost = {
    kindId: id,
    rig: rig.rig,
    scene: deps.scene,
    camera: deps.camera,
    panel: bench.panel,
    side: bench.side,
    rng,
    orders: () => orders,
    serve,
    focus,
    get focused() {
      return bench.open
    },
    toast: (text, ms) => (bench.open ? bench.toast(text, ms) : deps.toast(text, ms)),
    sfx: playStallSfx,
    env: () => ({hour: env.hour, night: env.night, rain: raining()}),
    touch: touchUi,
    marks: list => bench.marks(list),
    hot: mid => bench.hot(mid),
    guide: g => bench.guide(g),
    get rookie() {
      return !trained
    },
    graduate: () => {
      trained = true
      tutorMark(`kind:${id}`)
    },
    calm: on => {
      calm = on && !veteran
    },
    aim: p => bench.aim(p),
    clicks: list => bench.clicks(list),
    pads: p => bench.pads(p),
    tools: (list, held) => bench.tools(list, held),
    target: () => bench.target(),
  }
  let wb: StallWorkbench | null = null
  try {
    wb = kind.open(host)
  } catch (err) {
    console.error('[stall] 工作台没开起来', err)
  }

  const raining = () => env.weather === 'rain' || env.rain > 0.35

  function refreshScore() {
    const p = where()
    const heat = sampleSpatialHeat(p.x, p.z)
    const weather = (env.weather === 'mist' || env.weather === 'rain' ? env.weather : 'clear') as CityWeather
    const tide = sampleCityTide(env.hour, weather, heat.dominantKind)
    score = flowScore({
      heat: heat.pedBoost,
      tide: tide.pedFactor,
      hour: env.hour,
      rain: raining(),
      rep: repOf(id),
      zoneId: heat.dominantZoneId,
      demand: kind.demand,
      aura: kind.aura,
      auraLevel: wb?.aura?.(),
    })
  }

  function walkout(o: StallOrder) {
    const i = orders.indexOf(o)
    if (i >= 0) orders.splice(i, 1)
    waited.delete(o.id)
    urged.delete(o.id)
    recordSale(id, 0, 'walkout')
    try {
      wb?.onCancel?.(o.id)
    } catch (err) {
      console.warn('[stall] onCancel', err)
    }
    crowd.walkout(o.customerId, visual)
    playStallSfx('sigh')
  }

  function tryBox(now: number, force = false) {
    if (!force && now - lastBoxAt < BOX_EVERY_MS) return
    lastBoxAt = now
    const r = settleBox(settleRefOf, now)
    if (r.code === 'OK' && r.amount > 0) deps.toast(`钱箱 ¥${r.amount} 入账`, 2400)
    else if (r.code === 'CAPPED') deps.toast('今天摆摊的进账到顶了，明天再来', 3600)
  }

  function close(reason: CloseReason) {
    if (state === 'closing' || state === 'done') return
    focus(false)
    state = 'closing'
    for (const o of orders.splice(0)) crowd.walkout(o.customerId, visual)
    waited.clear()
    arrived.length = 0
    crowd.disperse(visual)
    try {
      wb?.dispose()
    } catch (err) {
      console.warn('[stall] workbench dispose', err)
    }
    wb = null
    bench.hide()
    playStallSfx('bag')
    tryBox(Date.now(), true)
    const why: Partial<Record<CloseReason, string>> = {
      ride: '骑走了，摊子先收起来',
      away: '摊子没人看，先收起来了',
      lease: '车要还了，摊子收起来了',
    }
    if (why[reason]) deps.toast(why[reason] as string, 3200)
    if (reason === 'ride' || reason === 'lease' || reason === 'reset') unfold = Math.min(unfold, 0.3)
    lingerOut = 6
  }

  const module: PlayModule = {
    name: 'stall-session',
    group: 'stall',
    resources: {owner: 'module', renderer: 'main'},
    fixedUpdate(dt) {
      if (state !== 'open') return
      // 新到的客人点单
      while (arrived.length) {
        const cid = arrived.shift() as string
        if (orders.length >= MAX_ORDERS || left() - orders.length <= 0) {
          crowd.walkout(cid, visual)
          continue
        }
        let draft: ReturnType<StallKind['order']>
        try {
          draft = kind.order({rng, hour: env.hour, rain: raining(), rep: repOf(id)})
        } catch (err) {
          console.warn('[stall] order', err)
          crowd.walkout(cid, visual)
          continue
        }
        const o: StallOrder = {
          ...draft,
          id: `o${++seq}`,
          customerId: cid,
          patience: patienceFor(draft.makeSeconds, kind.demand?.patience ?? 1),
          placedAt: performance.now(),
        }
        orders.push(o)
        waited.set(o.id, 0)
        crowd.order(cid, o.label)
        playStallSfx('pop')
        try {
          wb?.onOrder?.(o)
        } catch (err) {
          console.warn('[stall] onOrder', err)
        }
        if (!bench.open && !hinted) {
          hinted = true
          deps.toast(touchUi() ? '有客人点单了，点「做单」' : '有客人点单了，按 F 做单', 3200)
        }
      }
      // 耐心：排第一的按实际时间走，后面的排着队慢一半；教学单时不掉
      for (let i = calm ? -1 : orders.length - 1; i >= 0; i--) {
        const o = orders[i]
        const w = (waited.get(o.id) ?? 0) + dt * (i === 0 ? 1 : 0.5)
        waited.set(o.id, w)
        if (w >= o.patience + PATIENCE_GRACE_S) walkout(o)
        else if (w >= o.patience && !urged.has(o.id)) {
          // 容错时间：先催一声，再等一会儿才走
          urged.add(o.id)
          host.toast('有客人等急了，快出餐！', 2600)
          playStallSfx('sigh')
        }
      }
      // 来客
      scoreIn -= dt
      if (scoreIn <= 0) {
        scoreIn = 2
        refreshScore()
      }
      spawnIn -= dt
      if (spawnIn <= 0) {
        const p = deps.player()
        const s = where()
        const near = Math.hypot(p.x - s.x, p.z - s.z) < TEND_M
        const room = left() - orders.length - crowd.count() > 0
        if (near && room && crowd.canSpawn()) {
          crowd.spawn(rng)
          spawnIn = nextGap(score, rng())
        } else spawnIn = 1.5
      }
      try {
        wb?.fixedUpdate?.(dt)
      } catch (err) {
        console.warn('[stall] fixedUpdate', err)
      }
    },
    update(dt, alpha) {
      if (state === 'opening') {
        unfold = Math.min(1, unfold + dt / UNFOLD_S)
        if (unfold >= 1) state = 'open'
      } else if (state === 'closing') {
        unfold = Math.max(0, unfold - dt / FOLD_S)
        lingerOut -= dt
        if (unfold <= 0 && (crowd.count() === 0 || lingerOut <= 0)) {
          finish()
          return
        }
      }
      rig.setUnfold(unfold)
      props.setUnfold?.(unfold)
      rig.update(dt, env.night)
      props.update?.(dt, env.night)
      for (const o of orders) {
        crowd.mood(o.customerId, 1 - (waited.get(o.id) ?? 0) / Math.max(1, o.patience))
      }
      crowd.update(dt, visual)
      if (state === 'open') {
        const p = deps.player()
        const s = where()
        if (Math.hypot(p.x - s.x, p.z - s.z) > ABANDON_M) close('away')
        tryBox(Date.now())
      }
      try {
        wb?.update?.(dt, alpha)
      } catch (err) {
        console.warn('[stall] update', err)
      }
      bench.update(dt)
      if (bench.open) {
        const box = boxOf()
        const l = left()
        bench.stats(
          `钱箱 ¥${box.pending} · ${Number.isFinite(l) ? `剩 ${l} 份 · ` : ''}口碑 ${(1 + repOf(id) * 4).toFixed(1)}`,
        )
      }
    },
    dispose() {
      teardown()
    },
  }

  let torn = false
  function teardown() {
    if (torn) return
    torn = true
    if (bench.open) {
      deps.holdWalk(false)
      deps.showFigure(true)
    }
    try {
      wb?.dispose()
    } catch (err) {
      console.warn('[stall] workbench dispose', err)
    }
    wb = null
    bench.dispose()
    crowd.dispose()
    try {
      props.dispose()
    } catch (err) {
      console.warn('[stall] props dispose', err)
    }
    rig.setUnfold(0)
    rig.setKind(null)
    if (state !== 'done') {
      state = 'done'
      deps.onEnded()
    }
  }

  function finish() {
    playModules.exit(module)
    teardown()
  }

  playModules.enter(module, undefined)

  return {
    kindId: id,
    get state() {
      return state
    },
    get focused() {
      return bench.open
    },
    /** 营业中（可以做单）。 */
    get serving() {
      return state === 'open'
    },
    focus,
    close,
    /** 立刻拆掉（离开步行、车被收回）。 */
    kill() {
      if (state === 'done') return
      close('reset')
      finish()
    },
    /** 验收脚本用：马上来一位客人。 */
    rush() {
      spawnIn = 0
    },
    /** 验收脚本用：按 `quality` 交付队首那单。 */
    serveHead(quality: number) {
      const o = orders[0]
      return o ? serve(o.id, {quality}) : null
    },
    /** 验收脚本用。 */
    probe() {
      return {
        state,
        unfold,
        orders: orders.map(o => ({id: o.id, label: o.label, price: o.price})),
        sold,
        score,
        spawnIn,
        guests: crowd.count(),
        faces: facesReady(),
      }
    },
  }
}

export type StallSession = ReturnType<typeof openStallSession>
