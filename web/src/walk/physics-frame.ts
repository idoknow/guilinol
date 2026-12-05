export type WalkPhase = 'control' | 'vehicle:tick' | 'walk:tick' | 'present'
type Step = (request: 'vehicle:tick' | 'walk:tick') => void

export function createPhysicsFrame(step: Step) {
  let frame: Generator<WalkPhase, void> | undefined
  let phase: WalkPhase | void

  function resume() {
    phase = undefined
    const result = frame?.next()
    phase = result?.value
    if (result?.done) frame = undefined
  }

  return {
    begin(next: Generator<WalkPhase, void>) { frame = next; resume() },
    control() { if (phase === 'control') resume() },
    physics() {
      while (phase === 'vehicle:tick' || phase === 'walk:tick') {
        const request: 'vehicle:tick' | 'walk:tick' = phase
        phase = undefined
        step(request)
        resume()
      }
    },
    present() { if (phase === 'present') resume() },
  }
}
