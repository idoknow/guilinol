import type {
  MldEnterOptions,
  MldHostContext,
  MldInteractCandidate,
  MldMetrics,
  MldProbe,
  MldRuntime,
  MldRuntimeOptions,
  MldScheduleSnapshot,
  MldShotNo,
  MldStateSnapshot,
} from './types.ts'

export interface LazyMerrylandHandle {
  step(dtSeconds: number): void
  /** 园区画面接管本帧时返回 true（宿主 draw() 短路）。 */
  render(): boolean
  /** 园区或换场遮罩期间为 true（宿主挂起主城步进）。 */
  isActive(): boolean
  getInteractCandidate(): MldInteractCandidate | null
  interact(): boolean
  getProbe(): MldProbe
  dispose(): void
}

/** 首次进入步行后多久再拉站台运行时（不和落地、街景流送抢首屏）。 */
const LOAD_DELAY_MS = 2500

const ZERO_METRICS: MldMetrics = {
  drawCalls: 0,
  triangles: 0,
  textureBytes: 0,
  parkResident: false,
  parkBuilds: 0,
  parkDisposes: 0,
  lastBuildMs: 0,
  lastSwapMs: 0,
  lastDisposed: { geometries: 0, materials: 0, textures: 0 },
  rendererGeometries: 0,
  rendererTextures: 0,
  fps: 0,
  budget: { drawCalls: 90, triangles: 160_000, textureBytes: 16 * 1024 * 1024 },
}

/**
 * 笑满天旅游专线轻量懒加载入口：顶层只有类型导入与这几十行调度，零坐标、零几何。
 * 玩家进入步行若干秒后（或 `?merryland` / 探针调用时）异步加载 ./runtime.ts（主城站台 + 时刻表 + UI），
 * 园区场景本身在上车时再由 runtime 二次懒加载（./park/index.ts），离开即整体释放。
 */
export function mountLazyMerryland(ctx: MldHostContext, opts: MldRuntimeOptions & { eager?: boolean } = {}): LazyMerrylandHandle {
  let instance: MldRuntime | null = null
  let loading: Promise<MldRuntime> | null = null
  let disposed = false
  let walkerSeenAt = -1

  function ensureLoaded(): Promise<MldRuntime> {
    if (instance) return Promise.resolve(instance)
    loading ??= import('./runtime.ts')
      .then(mod => {
        const created = mod.createMerrylandRuntime(ctx, opts)
        if (disposed) {
          created.dispose()
          return created
        }
        instance = created
        return created
      })
      .catch(err => {
        loading = null
        throw err
      })
    return loading
  }

  if (opts.eager || opts.autostart) void ensureLoaded().catch(err => console.warn('Merryland unavailable', err))

  const loaded = <T>(fn: (rt: MldRuntime) => T | Promise<T>): Promise<T> => ensureLoaded().then(fn)

  const placeholder = (): MldStateSnapshot => ({
    state: disposed ? 'disposed' : 'unmounted',
    loaded: false,
    parkResident: false,
    zone: null,
    zoneName: null,
    player: null,
    schedule: null,
    rehearsalOffsetMs: 0,
    nearStop: null,
    night: 0,
  })

  const probe: MldProbe = Object.freeze({
    getState: () => (instance ? instance.probe.getState() : placeholder()),
    getMetrics: () => (instance ? instance.probe.getMetrics() : { ...ZERO_METRICS }),
    getSchedule: (): MldScheduleSnapshot | null => {
      if (!instance) void ensureLoaded().catch(() => {})
      return instance ? instance.probe.getSchedule() : null
    },
    enter: (o?: MldEnterOptions) => (disposed ? Promise.resolve(false) : loaded(rt => rt.probe.enter(o))),
    exit: () => (disposed || !instance ? Promise.resolve(false) : instance.probe.exit()),
    teleportToStop: () => (disposed ? Promise.resolve(false) : loaded(rt => rt.probe.teleportToStop())),
    teleportInPark: (x: number, z: number, yaw?: number) => (instance ? instance.probe.teleportInPark(x, z, yaw) : false),
    shot: (n: MldShotNo) => (instance ? instance.probe.shot(n) : false),
    setRehearsalOffset: (sec?: number | null) => loaded(rt => rt.probe.setRehearsalOffset(sec)),
    boardBus: () => (disposed ? Promise.resolve(false) : loaded(rt => rt.probe.boardBus())),
    leaveBus: () => (disposed ? Promise.resolve(false) : loaded(rt => rt.probe.leaveBus())),
  })

  return {
    step(dtSeconds: number): void {
      if (disposed) return
      if (instance) {
        instance.step(dtSeconds)
        return
      }
      if (loading) return
      if (!ctx.getWalker()) return
      const now = performance.now()
      if (walkerSeenAt < 0) walkerSeenAt = now
      if (now - walkerSeenAt >= LOAD_DELAY_MS) {
        void ensureLoaded().catch(err => {
          // 分包加载失败（离线、部署切换）：30 s 后再试，不逐帧重拉。
          walkerSeenAt = performance.now() + 30_000
          console.warn('Merryland unavailable', err)
        })
      }
    },
    render: () => (!disposed && instance ? instance.render() : false),
    isActive: () => Boolean(!disposed && instance?.isActive()),
    getInteractCandidate: () => (!disposed && instance ? instance.getInteractCandidate() : null),
    interact: () => Boolean(!disposed && instance?.interact()),
    getProbe: () => probe,
    dispose(): void {
      if (disposed) return
      disposed = true
      instance?.dispose()
      instance = null
    },
  }
}
