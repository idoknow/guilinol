/**
 * 解谜状态：四块镜石的档位、光路、灯芯照满计时、已点亮的灯芯、洞册收集；进度存 localStorage（glol.rongdong.v1）。
 * 固定步长推进，事件用回调抛给表现层。纯逻辑，不引 three。
 */
import {MIRRORS, MIRROR_STEPS, SPECIMEN_R, SPECIMENS, TARGET_HOLD, TARGETS} from '../cave/layout'
import {traceBeam, type Field, type Trace} from './light-path'

export const SAVE_KEY = 'glol.rongdong.v1'

export interface RongdongSave {
  v: 1
  lit: string[]
  found: string[]
  steps: number[]
  done: boolean
}

export type PuzzleEvent =
  | {type: 'beam'; trace: Trace; from: number}
  | {type: 'lit'; target: string; index: number; all: boolean}
  | {type: 'found'; specimen: string; index: number}

export function readSave(storage: Pick<Storage, 'getItem'> | null): RongdongSave | null {
  try {
    const raw = storage?.getItem(SAVE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<RongdongSave>
    if (v.v !== 1) return null
    const ids = new Set(TARGETS.map(t => t.id))
    const sids = new Set(SPECIMENS.map(t => t.id))
    return {
      v: 1,
      lit: (v.lit ?? []).filter(x => ids.has(x)),
      found: (v.found ?? []).filter(x => sids.has(x)),
      steps: MIRRORS.map((m, i) => {
        const s = v.steps?.[i]
        return Number.isInteger(s) && (s as number) >= 0 && (s as number) < MIRROR_STEPS ? (s as number) : m.start
      }),
      done: !!v.done,
    }
  } catch {
    return null
  }
}

export function createPuzzle(field: Field, opts: {save?: RongdongSave | null; emit: (e: PuzzleEvent) => void}) {
  const s = opts.save
  const steps = s ? s.steps.slice() : MIRRORS.map(m => m.start)
  const lit = new Set<string>(s?.lit ?? [])
  const found = new Set<string>(s?.found ?? [])
  let done = !!s?.done && lit.size === TARGETS.length
  let hold = 0
  let holdTarget: string | null = null
  let trace = traceBeam(steps, field)
  let dirty = false

  function retrace(): void {
    const before = trace
    trace = traceBeam(steps, field)
    // 光路从哪一米开始变了（前面不变的那段继续亮着，后面重新长）
    let from = 0
    for (let i = 0; i < Math.min(before.segs.length, trace.segs.length); i++) {
      const a = before.segs[i],
        b = trace.segs[i]
      const same =
        a.color === b.color &&
        a.a.every((v, k) => Math.abs(v - b.a[k]) < 1e-4) &&
        a.b.every((v, k) => Math.abs(v - b.b[k]) < 1e-4)
      if (!same) break
      from += Math.hypot(a.b[0] - a.a[0], a.b[1] - a.a[1], a.b[2] - a.a[2])
    }
    hold = 0
    opts.emit({type: 'beam', trace, from})
  }

  function snapshot(): RongdongSave {
    return {v: 1, lit: [...lit], found: [...found], steps: steps.slice(), done}
  }

  return {
    steps,
    lit,
    found,
    get done() {
      return done
    },
    get trace() {
      return trace
    },
    /** 被修改过、需要写盘 */
    get dirty() {
      return dirty
    },
    snapshot,
    markSaved(): void {
      dirty = false
    },
    /** 第 i 块镜石转一档（dir = ±1） */
    rotate(i: number, dir: 1 | -1): void {
      if (i < 0 || i >= steps.length) return
      steps[i] = (steps[i] + dir + MIRROR_STEPS) % MIRROR_STEPS
      dirty = true
      retrace()
    },
    /** 直接设档位（验收、出片） */
    setSteps(next: readonly number[]): void {
      next.forEach((v, i) => {
        if (i < steps.length) steps[i] = ((v % MIRROR_STEPS) + MIRROR_STEPS) % MIRROR_STEPS
      })
      dirty = true
      retrace()
    },
    /** 一开始把当前光路发一次 */
    start(): void {
      opts.emit({type: 'beam', trace, from: 0})
    },
    fixedUpdate(dt: number, player: {x: number; y: number; z: number}, beamReady: boolean): void {
      // 灯芯：光已经长到灯芯上、颜色对，才开始计时
      const h = trace.hit
      const target = h ? TARGETS.find(t => t.id === h.target) : undefined
      if (h && target && !lit.has(target.id) && h.color === target.color && beamReady) {
        if (holdTarget !== target.id) {
          holdTarget = target.id
          hold = 0
        }
        hold += dt
        if (hold >= TARGET_HOLD) {
          lit.add(target.id)
          dirty = true
          const all = lit.size === TARGETS.length
          if (all) done = true
          opts.emit({type: 'lit', target: target.id, index: TARGETS.indexOf(target), all})
          hold = 0
          holdTarget = null
        }
      } else {
        hold = 0
        holdTarget = null
      }
      // 洞册：走近就记下
      for (let i = 0; i < SPECIMENS.length; i++) {
        const sp = SPECIMENS[i]
        if (found.has(sp.id)) continue
        if (Math.hypot(player.x - sp.p[0], player.z - sp.p[2]) < SPECIMEN_R) {
          found.add(sp.id)
          dirty = true
          opts.emit({type: 'found', specimen: sp.id, index: i})
        }
      }
    },
    /** 灯芯照满的进度 0–1（表现用） */
    holdProgress(): {target: string | null; k: number} {
      return {target: holdTarget, k: Math.min(1, hold / TARGET_HOLD)}
    },
  }
}
