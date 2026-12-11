/**
 * 园区共享 AudioContext 生命周期守卫（解锁 + 切后台）。
 *
 * 手势解锁：在 pointerup / touchend / click / keydown（捕获阶段）里直接调 ctx.resume()。
 * 触屏的 pointerdown 不算「用户激活」，那一刻的 resume() 一直挂起；city-audio 的 resumeCityAudio
 * 会缓存这个 Promise，之后每次点击都复用它、不再真正调用 resume() → 手机全程无声。这里绕开缓存。
 * 首次解锁顺手播一帧静音 buffer（老 iOS Safari 只认「手势里真正起播过声音」）。
 *
 * 切后台：页面 hidden 时挂起正在运行的 ctx（已排好的整段 BGM、人声床、设施声床一起冻住），
 * 回到前台只恢复自己挂起的那一次；恢复不了（iOS 要求手势）就等下一次触摸。
 * 绝不 close 共享 ctx；不碰别人主动挂起的 ctx（只在页面可见且有手势时才去恢复）。
 */

type CtxState = AudioContextState | 'interrupted'

/** 手势里是否该 resume：页面可见、ctx 没在跑、也没被关闭（含 iOS 来电后的 interrupted）。 */
export function shouldResumeOnGesture(state: CtxState | string, hidden: boolean): boolean {
  return !hidden && state !== 'running' && state !== 'closed'
}

export interface ParkCtxWatch {
  /** 被本守卫因切后台挂起、尚未恢复（此时别把 BGM 当作「停排」处理，ctx 恢复后原样续上）。 */
  readonly suspendedForHidden: boolean
  dispose(): void
}

interface Listenable {
  addEventListener(type: string, fn: (ev: Event) => void, opts?: AddEventListenerOptions | boolean): void
  removeEventListener(type: string, fn: (ev: Event) => void, opts?: EventListenerOptions | boolean): void
}

const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'] as const

export function watchParkAudioCtx(
  getCtx: () => AudioContext | null,
  env: {win?: Listenable | null; doc?: (Listenable & {hidden?: boolean}) | null} = {},
): ParkCtxWatch {
  const win = env.win !== undefined ? env.win : typeof window !== 'undefined' ? (window as unknown as Listenable) : null
  const doc =
    env.doc !== undefined
      ? env.doc
      : typeof document !== 'undefined'
        ? (document as unknown as Listenable & {hidden?: boolean})
        : null
  let suspendedForHidden = false
  let primed = false
  let disposed = false

  const hidden = () => Boolean(doc?.hidden)

  const prime = (ac: AudioContext) => {
    if (primed) return
    primed = true
    try {
      const buf = ac.createBuffer(1, 1, ac.sampleRate)
      const src = ac.createBufferSource()
      src.buffer = buf
      src.connect(ac.destination)
      src.start(0)
      src.onended = () => {
        try {
          src.disconnect()
        } catch {
          // 已断开
        }
      }
    } catch {
      // 忽略：只是兜底
    }
  }

  const onGesture = () => {
    if (disposed) return
    const ac = getCtx()
    if (!ac || !shouldResumeOnGesture(ac.state, hidden())) return
    prime(ac)
    ac.resume().then(
      () => {
        if (ac.state === 'running') suspendedForHidden = false
      },
      () => {},
    )
  }

  const onVisibility = () => {
    if (disposed) return
    const ac = getCtx()
    if (!ac) return
    if (hidden()) {
      if (ac.state === 'running') {
        suspendedForHidden = true
        ac.suspend().catch(() => {})
      }
      return
    }
    if (!suspendedForHidden || ac.state === 'closed') return
    ac.resume().then(
      () => {
        if (ac.state === 'running') suspendedForHidden = false
      },
      () => {},
    )
  }

  const gestureOpts: AddEventListenerOptions = {capture: true, passive: true}
  for (const type of GESTURES) win?.addEventListener(type, onGesture, gestureOpts)
  doc?.addEventListener('visibilitychange', onVisibility)

  return {
    get suspendedForHidden() {
      if (suspendedForHidden && getCtx()?.state === 'running') suspendedForHidden = false
      return suspendedForHidden
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const type of GESTURES) win?.removeEventListener(type, onGesture, {capture: true})
      doc?.removeEventListener('visibilitychange', onVisibility)
    },
  }
}
