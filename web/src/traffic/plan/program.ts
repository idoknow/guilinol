import {SignalPlan, type SignalSpec, type SignalState} from '../signals.ts'
export {trafficProgramFlag} from './flag.ts'

export type SignalProgramSignal = SignalSpec & {
  /** Topology output controller key. Missing values stay on the legacy SignalPlan path. */
  intersection?: string | number
  /** Carried for later movement mapping and time-of-day selection; ignored in一期. */
  phaseId?: string | number
  tod?: string | number
  planVersion?: string | number
}

/** One fixed-time programme active from an absolute city-signal-clock time. */
export type SignalProgramSegment = {
  segmentStart: number
  /** Node-specific SignalSpecs for this controller and segment. */
  specs: readonly SignalSpec[]
  /** Reserved for safe plan changes;一期 keeps this null and uses one segment. */
  transition?: {kind: 'allRed'; duration: number} | null
}

export type SignalProgramController = {
  controllerId: string
  planVersion: string | number
  nodes: readonly number[]
  segments: readonly SignalProgramSegment[]
}

type CompiledSegment = {
  segmentStart: number
  transition: SignalProgramSegment['transition']
  plan: SignalPlan
}

type CompiledController = {
  planVersion: string | number
  nodes: Set<number>
  segments: CompiledSegment[]
}

/** Fixed-time controller program. Segment selection precedes phase-cycle arithmetic. */
export class SignalProgram {
  private readonly controllers = new Map<string, CompiledController>()
  private readonly nodeControllers = new Map<number, string>()
  private readonly scratch: SignalState = {phase: 0, color: 'green', remaining: 0, cycle: 0}

  constructor(controllers: Iterable<SignalProgramController> = []) {
    for (const input of controllers) {
      if (!input.controllerId || this.controllers.has(input.controllerId)) continue
      const nodes = new Set(input.nodes)
      const segments = [...input.segments]
        .filter(segment => Number.isFinite(segment.segmentStart) && segment.specs.length > 0)
        .sort((a, b) => a.segmentStart - b.segmentStart)
        .map(segment => ({segmentStart: segment.segmentStart, transition: segment.transition ?? null, plan: new SignalPlan(segment.specs)}))
        .filter(segment => segment.plan.size > 0)
      if (!nodes.size || !segments.length) continue
      const hasSharedTiming = segments.every(segment => {
        const specs = [...nodes].map(node => segment.plan.spec(node))
        if (specs.some(spec => !spec)) return false
        const timing = (spec: SignalSpec) => JSON.stringify({offset: spec.offset, phases: spec.phases.map(({green, yellow, allRed}) => [green, yellow, allRed])})
        return specs.every(spec => timing(spec!) === timing(specs[0]!))
      })
      if (!hasSharedTiming) continue
      this.controllers.set(input.controllerId, {planVersion: input.planVersion, nodes, segments})
      for (const node of nodes) if (!this.nodeControllers.has(node)) this.nodeControllers.set(node, input.controllerId)
    }
  }

  get size(): number { return this.nodeControllers.size }

  controllerId(node: number): string | null { return this.nodeControllers.get(node) ?? null }

  planVersion(node: number): string | number | null {
    const controller = this.controllerFor(node)
    return controller?.planVersion ?? null
  }

  private controllerFor(node: number): CompiledController | undefined {
    const id = this.nodeControllers.get(node)
    return id === undefined ? undefined : this.controllers.get(id)
  }

  private segmentAt(controller: CompiledController, clockNow: number): CompiledSegment {
    // The first segment is the deterministic fallback before its start. Later segments are
    // selected by their absolute start, keeping lookup logarithmic as time-of-day plans grow.
    let low = 0, high = controller.segments.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (controller.segments[mid].segmentStart <= clockNow) low = mid + 1
      else high = mid
    }
    return controller.segments[Math.max(0, low - 1)]
  }

  state(node: number, clockNow: number, out: SignalState = this.scratch): SignalState | null {
    const controller = this.controllerFor(node)
    if (!controller) return null
    const segment = this.segmentAt(controller, clockNow)
    // Transition is reserved for later safe plan switching.一期固定周期 does not synthesize one.
    return segment.plan.state(node, clockNow - segment.segmentStart, out)
  }

  color(node: number, lane: number, clockNow: number): SignalState['color'] | null {
    const controller = this.controllerFor(node)
    if (!controller) return null
    const segment = this.segmentAt(controller, clockNow)
    return segment.plan.color(node, lane, clockNow - segment.segmentStart)
  }
}

/** Convert topology-enriched legacy-compatible signal rows into controller programmes. */
export function programFromSignals(signals: Iterable<SignalProgramSignal>): SignalProgram {
  const groups = new Map<string, SignalProgramSignal[]>()
  for (const signal of signals) {
    if (signal.intersection === undefined || signal.intersection === null || signal.intersection === '') continue
    const id = String(signal.intersection)
    const group = groups.get(id) ?? []
    group.push(signal)
    groups.set(id, group)
  }
  return new SignalProgram([...groups].map(([controllerId, rows]) => ({
    controllerId,
    planVersion: rows.find(row => row.planVersion !== undefined)?.planVersion ?? 'signals-v1',
    nodes: rows.map(row => row.node),
    segments: [{segmentStart: 0, specs: rows}],
  })))
}
