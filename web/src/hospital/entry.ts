import {backgroundOpen} from '../after-entry.ts'
import {hospitalDistance, type HospDoor} from './frame.ts'
import type {HospHost, HospRuntime, HospSnapshot, HospState} from './runtime.ts'

/**
 * 桂林市人民医院 门急诊楼 (IDOK-950), lazy entry for main.ts. Only frame.ts numbers live in the main chunk; the
 * building, its people and its look load when a walker comes within PREFETCH_M of the doors, or at once for the
 * ambulance hand-over (`enter('revive')`).
 */
export interface LazyHospital {
  step(dt: number): void
  render(): boolean
  isIndoor(): boolean
  enter(at: HospDoor['id'] | 'revive'): Promise<boolean>
  exit(doorId?: HospDoor['id']): Promise<boolean>
  abortToSurface(): {x: number; z: number; yaw: number} | null
  abandon(): void
  /** Load the building ahead of time (the ambulance calls this when it is dispatched). */
  preload(): void
  getProbe(): {
    state(): HospState | 'unmounted' | 'disposed'
    player(): HospSnapshot | null
    metrics(): ReturnType<HospRuntime['metrics']> | null
    place(x: number, z: number, yaw: number, pitch?: number): HospSnapshot | null
  }
  dispose(): void
}

const PREFETCH_M = 110

export function mountLazyHospital(host: HospHost, opts: {eager?: boolean} = {}): LazyHospital {
  let runtime: HospRuntime | null = null
  let loading: Promise<HospRuntime> | null = null
  let disposed = false

  function ensure(): Promise<HospRuntime> {
    if (runtime) return Promise.resolve(runtime)
    loading ??= import('./runtime.ts')
      .then(async mod => {
        const created = await mod.createHospRuntime(host)
        if (disposed) created.dispose()
        else runtime = created
        return created
      })
      .catch(error => {
        loading = null
        throw error
      })
    return loading
  }
  if (opts.eager) void ensure().catch(() => {})

  const isIndoor = () => !disposed && !!runtime && runtime.state !== 'idle' && runtime.state !== 'disposed'

  return {
    step(dt) {
      if (disposed) return
      const w = runtime?.state === 'idle' || !runtime ? host.getWalker() : null
      if (runtime) {
        runtime.step(dt, w)
        return
      }
      if (w && backgroundOpen() && hospitalDistance(w.position) <= PREFETCH_M)
        void ensure().catch(error => console.warn('Hospital unavailable', error))
    },
    render: () => (!disposed && runtime ? runtime.render() : false),
    isIndoor,
    enter: async at => (disposed ? false : (await ensure()).enter(at)),
    exit: async doorId => (disposed || !runtime ? false : runtime.exit(doorId)),
    abortToSurface: () => (disposed || !runtime ? null : runtime.abortToSurface()),
    abandon: () => runtime?.abandon(),
    preload: () => {
      if (!disposed) void ensure().catch(error => console.warn('Hospital unavailable', error))
    },
    getProbe: () => ({
      state: () => (disposed ? 'disposed' : (runtime?.state ?? 'unmounted')),
      player: () => runtime?.snapshot() ?? null,
      metrics: () => runtime?.metrics() ?? null,
      place: (x, z, yaw, pitch) => runtime?.place(x, z, yaw, pitch) ?? null,
    }),
    dispose() {
      if (disposed) return
      disposed = true
      runtime?.dispose()
      runtime = null
    },
  }
}
