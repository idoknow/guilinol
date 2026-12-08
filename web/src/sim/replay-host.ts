/**
 * Replay host (IDOK-936, docs/replay.md): connects the input tape to the main loop.
 *
 * - Record (default): quantises each frame's time, takes anchors, captures key presses; `__glolReplay.export()`
 *   / `download()` return the last ~60 s.
 * - Replay (`?replay=<url>`): waits for the walker, restores the anchor (position, view, sky, signal clock,
 *   seeded streams, step-clock phase), reloads the traffic cell, then feeds the recorded frames. A small panel offers
 *   pause, single step, speed and a free camera; the free camera only changes what is drawn, never the simulation.
 */
import * as THREE from 'three'
import {simRandom} from './random'
import {hashNumbers, inputTape, type ReplayEnd, type ReplayFile, type ReplayStart} from './replay'
import {isTextInputTarget} from '../walk/input-guard'
import {worldNow} from '../global-time'
import {pinWorldClock} from './clock'
import {physicsOrder} from './physics-order'
import {walkConfig} from '../walk/config'

interface WalkerLike {
  active: boolean
  position: THREE.Vector3
  vehicle: string
  heli: {resetView(yaw?: number, pitch?: number): void; view(): {yaw: number; pitch: number}}
  /** Continue walking from an exact pose: settles the capsule onto the ground, resets motion and the view. */
  resumeAt?(x: number, footY: number, z: number, heading: number, tilt?: number): boolean
}
interface TrafficReplay {signalNow(): number; reset(): void; readonly loaded: boolean; release(signalNow: number): void; hash(): string}

export interface ReplayHostDeps {
  params: URLSearchParams
  canvas: HTMLCanvasElement
  camera: THREE.PerspectiveCamera
  walker: () => WalkerLike | undefined
  walkTo: (x: number, z: number, yaw: number, reason: string) => Promise<boolean>
  sky: {hour: number; weather: string}
  traffic: () => TrafficReplay | undefined
  /** Street traffic is switched on for this session; replay then waits for the module and the cell to load. */
  trafficExpected: () => boolean
  innerReady: (position: THREE.Vector3) => boolean
  /** No tile or landmark is still streaming in: traffic spawns read ground support, so it must be the same every run. */
  settled: () => boolean
  /** Loaded tiles and collision landmarks, for the ?verify trace. */
  streamKey?: () => string
  loop: {reset(alpha?: number): void; readonly alpha: number}
  build: () => string
  world: () => string
}

type Phase = 'record' | 'loading' | 'prep' | 'playing' | 'paused' | 'done' | 'error'

let recentRecording: (() => ReplayFile | undefined) | undefined
/** The last ~60 s of this session's input (for a feedback report), or undefined while replaying / before the first anchor. */
export function exportRecentRecording() { return recentRecording?.() }

export function createReplayHost(deps: ReplayHostDeps) {
  const {params, camera} = deps
  const source = params.get('replay')
  let phase: Phase = source ? 'loading' : 'record'
  let error = ''
  let speed = Math.max(1, Math.min(60, Number(params.get('replaySpeed')) || 1))
  let stepOnce = false
  let result: ReplayEnd | undefined
  let prepToken = 0
  let freeCam: {pos: THREE.Vector3; yaw: number; pitch: number} | undefined
  const freeKeys = new Set<string>()
  const saved = {pos: new THREE.Vector3(), quat: new THREE.Quaternion()}
  let panel: ReturnType<typeof mountPanel> | undefined
  let frameInBatch = 0, batch = 1
  // ?verify: per-frame trace (sim draws, traffic hash, camera) to find where two replays part (scripts/verify-replay.mjs).
  const trace: unknown[][] | undefined = params.has('verify') ? [] : undefined
  const keyHash = (key: string) => `${hashNumbers([...key].map(c => c.charCodeAt(0)))}:${key.length}`
  const traceFrame = () => trace?.push([inputTape.frame, inputTape.frame < 2 ? `${keyHash(deps.streamKey?.() ?? '')}|${keyHash(physicsOrder.key())}` : '', JSON.stringify(simRandom.draws()), deps.traffic()?.hash() ?? '',
    +camera.position.x.toFixed(3), +camera.position.y.toFixed(3), +camera.position.z.toFixed(3), +camera.rotation.y.toFixed(4)])

  inputTape.configure(() => {
    const walker = deps.walker()
    if (!walker?.active) return null
    const {x, y, z} = walker.position, view = walker.heli.view()
    return {x, y, z, yaw: view.yaw, pitch: view.pitch, vehicle: walker.vehicle, hour: deps.sky.hour, weather: deps.sky.weather,
      worldMs: worldNow(), signals: deps.traffic()?.signalNow() ?? 0}
  }, () => deps.loop.alpha)

  // Key presses: recorded in record mode; during replay live keys are swallowed (the panel's own keys excepted).
  const onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted) return
    if (phase === 'record') {
      if (!isTextInputTarget(event.target)) inputTape.key(event.type === 'keydown' ? 'd' : 'u', event.code, event.key, event.repeat)
      return
    }
    if (isTextInputTarget(event.target)) return
    event.stopImmediatePropagation()
    if (event.type === 'keyup') { freeKeys.delete(event.code); return }
    freeKeys.add(event.code)
    if (event.repeat) return
    if (event.code === 'Space') togglePause()
    else if (event.code === 'Period') step()
    else if (event.code === 'KeyC') toggleFreeCam()
  }
  addEventListener('keydown', onKey, true)
  addEventListener('keyup', onKey, true)

  /** Only same-origin paths ('/…'): a shared link must not make a player replay someone else's file. */
  function sameOriginPath(value: string) {
    if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return false
    try { return new URL(value, location.href).origin === location.origin } catch { return false }
  }
  async function load() {
    if (source === 'local') { phase = 'loading'; error = ''; panel?.sync(); return } // wait for a dropped / picked file
    if (!sameOriginPath(source!)) { fail(Error('录制文件只能用同源路径（以 / 开头）；本地文件请拖进页面或点“打开文件”')); return }
    try {
      const response = await fetch(source!, {cache: 'no-store'})
      if (!response.ok) throw Error(`录制文件下载失败：${response.status}`)
      const file = await response.json() as ReplayFile
      start(file)
    } catch (cause) { fail(cause) }
  }
  /** A local recording (file picker or drag-and-drop): read it in the page, nothing is fetched. */
  async function loadLocal(file: File) {
    try {
      if (phase !== 'loading' && phase !== 'done' && phase !== 'error') throw Error('回放进行中')
      start(JSON.parse(await file.text()) as ReplayFile)
    } catch (cause) { fail(cause) }
  }
  if (source) {
    addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault() })
    addEventListener('drop', event => {
      const file = event.dataTransfer?.files[0]
      if (!file) return
      event.preventDefault(); void loadLocal(file)
    })
  }
  function fail(cause: unknown) {
    phase = 'error'; error = cause instanceof Error ? cause.message : String(cause)
    console.warn('[replay]', error); panel?.sync()
  }
  /** Begin replaying `file` (from ?replay or `__glolReplay.load`). */
  function start(file: ReplayFile) {
    inputTape.load(file)
    simRandom.restore(file.start.rng)
    result = undefined; phase = 'prep'; waitSince = 0; waitWarned = false
    if (file.build && file.build !== deps.build()) console.warn(`[replay] recorded on build ${file.build.slice(0, 8)}, running ${deps.build().slice(0, 8) || 'dev'}`)
    if (file.world && file.world !== deps.world()) console.warn(`[replay] recorded on world ${file.world}, running ${deps.world()}`)
    panel ??= mountPanel()
    void prepare(file, ++prepToken)
  }
  async function prepare(file: ReplayFile, token: number) {
    const s: ReplayStart = file.start
    inputTape.rewind()
    // The game has to be up (walker exists) before we can place the player.
    while (!deps.walker()) { await nextFrame(); if (token !== prepToken) return }
    if (!await deps.walkTo(s.x, s.z, 0, 'replay')) { fail(Error('无法走到录制起点')); return }
    deps.sky.hour = s.hour; deps.sky.weather = s.weather
    const at = new THREE.Vector3(s.x, s.y, s.z)
    // Ground and colliders around the start, then a fresh traffic cell built from the recorded seed.
    while (!deps.innerReady(at)) { await nextFrame(); if (token !== prepToken) return }
    // The traffic module loads lazily; reset it only once it exists, or it would start stepping unseeded.
    const deadline = performance.now() + 90000
    while (deps.trafficExpected() && !deps.traffic() && performance.now() < deadline) { await nextFrame(); if (token !== prepToken) return }
    simRandom.restore(file.start.rng)
    deps.traffic()?.reset()
    while (deps.trafficExpected() && !deps.traffic()?.loaded && performance.now() < deadline) { await nextFrame(); if (token !== prepToken) return }
    if (!await deps.walkTo(s.x, s.z, 0, 'replay')) { fail(Error('无法走到录制起点')); return }
    // Traffic reads ground from every loaded tile, so the whole stream must have settled, not only the start area.
    const settleBy = performance.now() + 300000
    while (!deps.settled() && performance.now() < settleBy) { await nextFrame(); if (token !== prepToken) return }
    if (!deps.settled()) console.warn('[replay] streaming did not settle within 300 s; traffic may differ between runs')
    for (let i = 0; i < 3; i++) await nextFrame()
    if (token !== prepToken) return
    // Rapier only repeats bit for bit when colliders were added in the same order; streaming adds them in network order.
    if (!physicsOrder.rebuild(s.x, s.z)) console.warn('[replay] physics world could not be rebuilt in a fixed order; replays may part')
    // The prep frames ran on wall-clock time, so the character may still be settling (velocity, landing, snap state).
    // Put it down again on the rebuilt world, synchronously, so every run starts from the same pose and a still body.
    if (!deps.walker()?.resumeAt?.(s.x, s.y - walkConfig.height / 2, s.z, s.yaw, s.pitch)) console.warn('[replay] could not put the character back at the start')
    deps.walker()?.heli.resetView(s.yaw, s.pitch)
    // Buses follow the world clock: pin it to the recording and put the fleet back on its timetable.
    if (Number.isFinite(s.worldMs)) pinWorldClock(s.worldMs)
    deps.traffic()?.release(s.signals ?? 0)
    simRandom.restore(file.start.rng)
    deps.loop.reset(s.alpha)
    if (s.vehicle !== 'foot') console.warn(`[replay] recording starts in vehicle "${s.vehicle}"; replay starts on foot at the same spot`)
    phase = params.has('replayPaused') ? 'paused' : 'playing'
    panel?.sync()
  }
  function nextFrame() { return new Promise<void>(resolve => setTimeout(resolve, 16)) }

  function finish() {
    const walker = deps.walker()
    const p = walker?.position
    result = {x: p?.x ?? 0, y: p?.y ?? 0, z: p?.z ?? 0, yaw: walker?.heli.view().yaw ?? 0, vehicle: walker?.vehicle ?? 'foot',
      frames: inputTape.frame, draws: simRandom.draws(), traffic: deps.traffic()?.hash()}
    phase = 'done'
    console.info('[replay] done', JSON.stringify(result), inputTape.divergence ? `divergence: ${inputTape.divergence}` : '')
    panel?.sync()
  }

  function togglePause() {
    if (phase === 'playing') phase = 'paused'
    else if (phase === 'paused') phase = 'playing'
    panel?.sync()
  }
  function step() { if (phase === 'paused') stepOnce = true }
  function toggleFreeCam() {
    if (freeCam) freeCam = undefined
    else {
      const euler = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ')
      freeCam = {pos: camera.position.clone(), yaw: euler.y, pitch: euler.x}
    }
    panel?.sync()
  }
  // Free-camera look: drag on the canvas.
  let dragging = false
  deps.canvas.addEventListener('pointerdown', () => { dragging = !!freeCam })
  addEventListener('pointerup', () => { dragging = false })
  deps.canvas.addEventListener('pointermove', event => {
    if (!dragging || !freeCam) return
    freeCam.yaw -= event.movementX * .004
    freeCam.pitch = THREE.MathUtils.clamp(freeCam.pitch - event.movementY * .004, -1.5, 1.5)
  })

  const forward = new THREE.Vector3(), right = new THREE.Vector3()
  function moveFreeCam(dt: number) {
    if (!freeCam) return
    const fast = freeKeys.has('ShiftLeft') || freeKeys.has('ShiftRight') ? 60 : 15
    forward.set(-Math.sin(freeCam.yaw) * Math.cos(freeCam.pitch), Math.sin(freeCam.pitch), -Math.cos(freeCam.yaw) * Math.cos(freeCam.pitch))
    right.set(Math.cos(freeCam.yaw), 0, -Math.sin(freeCam.yaw))
    const f = +freeKeys.has('KeyW') - +freeKeys.has('KeyS'), r = +freeKeys.has('KeyD') - +freeKeys.has('KeyA'), u = +freeKeys.has('KeyE') - +freeKeys.has('KeyQ')
    freeCam.pos.addScaledVector(forward, f * fast * dt).addScaledVector(right, r * fast * dt)
    freeCam.pos.y += u * fast * dt
  }

  let waitSince = 0, waitWarned = false
  function waitForStreaming() {
    const p = deps.walker()?.position
    const busy = !!p && (!deps.settled() || physicsOrder.pending(p.x, p.z) || (deps.trafficExpected() && deps.traffic()?.loaded === false))
    if (!busy) { waitSince = 0; return false }
    const now = performance.now()
    waitSince ||= now
    if (now - waitSince < 30000) return true
    if (!waitWarned) { waitWarned = true; console.warn('[replay] streaming near the player took over 30 s; continuing, replays may part') }
    waitSince = 0
    return false
  }
  let lastWall = 0
  const host = {
    get replaying() { return phase !== 'record' },
    /**
     * Frame time (s) for the main loop this frame, or `null` to skip the simulation and only draw (paused, finished).
     * Call once per animate frame with the wall-clock elapsed ms.
     */
    frame(elapsedMs: number): number | null {
      if (phase === 'record') return inputTape.recordFrame(elapsedMs)
      const now = performance.now(), wall = lastWall ? Math.min(.1, (now - lastWall) / 1000) : 0
      lastWall = now
      moveFreeCam(wall)
      if (phase === 'loading' || phase === 'prep' || phase === 'error') { inputTape.hold(); return elapsedMs / 1000 }
      if (phase === 'done') return null
      if (phase === 'paused' && !stepOnce) { inputTape.hold(); return null }
      // Colliders and the traffic cell must arrive on the same simulation frame every run: while a download near the
      // player is in flight the simulation waits (drawing continues), up to 30 s per frame on very slow machines.
      if (waitForStreaming()) { inputTape.hold(); return null }
      stepOnce = false
      traceFrame()
      const dt = inputTape.replayFrame()
      if (dt === undefined) { finish(); return null }
      if (inputTape.frame % 15 === 0) panel?.sync()
      return dt
    },
    /** True when this frame should also be drawn; with replaySpeed > 1 only every n-th frame is drawn. */
    shouldDraw(): boolean {
      if (phase !== 'playing' || speed <= 1) return true
      frameInBatch = (frameInBatch + 1) % batch
      return frameInBatch === 0
    },
    /** Draw with the free camera when it is on; the simulation's camera pose is put back afterwards. */
    render(draw: () => void) {
      if (!host.shouldDraw()) return
      if (!freeCam) { draw(); return }
      saved.pos.copy(camera.position); saved.quat.copy(camera.quaternion)
      camera.position.copy(freeCam.pos); camera.rotation.set(freeCam.pitch, freeCam.yaw, 0, 'YXZ'); camera.updateMatrixWorld()
      try { draw() } finally { camera.position.copy(saved.pos); camera.quaternion.copy(saved.quat); camera.updateMatrixWorld() }
    },
  }
  batch = speed

  function exportFile(): ReplayFile | undefined {
    const walker = deps.walker(), p = walker?.position
    const end: ReplayEnd | undefined = walker ? {x: p!.x, y: p!.y, z: p!.z, yaw: walker.heli.view().yaw, vehicle: walker.vehicle,
      frames: inputTape.frame, draws: simRandom.draws(), traffic: deps.traffic()?.hash()} : undefined
    return inputTape.export({build: deps.build(), world: deps.world(), end})
  }
  function download() {
    const file = exportFile()
    if (!file) throw Error('还没有录制')
    const url = URL.createObjectURL(new Blob([JSON.stringify(file)], {type: 'application/json'}))
    const link = Object.assign(document.createElement('a'), {href: url, download: `glol-replay-${file.recordedAt.replace(/[:.]/g, '-')}.json`})
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    return file.frames.length
  }

  recentRecording = () => phase === 'record' ? exportFile() : undefined
  Object.assign(window, {__glolReplay: {
    get phase() { return phase }, get error() { return error }, get result() { return result },
    get trace() { return trace }, get divergence() { return inputTape.divergence }, get frame() { return inputTape.frame }, get length() { return inputTape.length },
    export: exportFile, download, load: (file: ReplayFile) => { if (phase !== 'record' && phase !== 'done' && phase !== 'error') throw Error('回放进行中'); start(file) },
    restart: () => { const file = inputTape.file; if (file) start(file) },
    pause: togglePause, step, freeCam: toggleFreeCam,
    set speed(value: number) { speed = batch = Math.max(1, Math.min(60, Math.round(value))) }, get speed() { return speed },
    hash: hashNumbers,
  }})

  function mountPanel() {
    const root = document.createElement('div')
    root.className = 'replay-bar'
    root.setAttribute('role', 'toolbar'); root.setAttribute('aria-label', '录制回放')
    root.innerHTML = '<b>回放</b><span class="replay-pos"></span>'
      + '<button type="button" data-act="pause" title="暂停 / 继续（空格）"></button>'
      + '<button type="button" data-act="step" title="单步一帧（.）">单步</button>'
      + '<button type="button" data-act="cam" title="自由相机（C；WASD 移动，QE 升降，拖动转向）">自由相机</button>'
      + '<button type="button" data-act="speed" title="回放倍速"></button>'
      + '<button type="button" data-act="restart" title="从头再放">重放</button>'
      + '<button type="button" data-act="open" title="打开本地录制文件（也可以直接拖进页面）">打开文件</button>'
      + '<input type="file" accept="application/json,.json" hidden>'
    const style = document.createElement('style')
    style.textContent = `.replay-bar{position:fixed;left:max(8px,env(safe-area-inset-left));top:max(8px,env(safe-area-inset-top));z-index:60;display:flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:calc(100vw - 16px);padding:6px 8px;border-radius:10px;background:rgba(18,38,36,.78);color:#e8f1ea;font:12px/1.2 system-ui,sans-serif;backdrop-filter:blur(6px)}
.replay-bar b{color:#9fd6b8;font-weight:600;letter-spacing:.08em}.replay-bar .replay-pos{min-width:9.5em;font-variant-numeric:tabular-nums;opacity:.9}
.replay-bar button{min-height:30px;padding:0 10px;border:1px solid rgba(159,214,184,.35);border-radius:7px;background:rgba(255,255,255,.06);color:inherit;font:inherit;cursor:pointer}
.replay-bar button[aria-pressed=true]{background:#2f6b57;border-color:#9fd6b8}.replay-bar button:disabled{opacity:.4;cursor:default}`
    root.append(style)
    document.body.append(root)
    const pos = root.querySelector<HTMLElement>('.replay-pos')!
    const button = (act: string) => root.querySelector<HTMLButtonElement>(`[data-act=${act}]`)!
    root.addEventListener('click', event => {
      const act = (event.target as HTMLElement).closest('button')?.dataset.act
      if (act === 'pause') togglePause()
      else if (act === 'step') step()
      else if (act === 'cam') toggleFreeCam()
      else if (act === 'speed') { speed = batch = speed >= 8 ? 1 : speed * 2; sync() }
      else if (act === 'restart') { const file = inputTape.file; if (file) start(file) }
      else if (act === 'open') picker.click()
    })
    const picker = root.querySelector<HTMLInputElement>('input[type=file]')!
    picker.addEventListener('change', () => { const file = picker.files?.[0]; picker.value = ''; if (file) void loadLocal(file) })
    function sync() {
      const label: Record<Phase, string> = {record: '', loading: source === 'local' && !inputTape.file ? '拖入或打开录制文件' : '载入中', prep: '准备起点', playing: '播放', paused: '已暂停', done: '结束', error: '失败'}
      pos.textContent = phase === 'error' ? `失败：${error}` : `${label[phase]} ${inputTape.frame}/${inputTape.length} 帧${inputTape.divergence ? ' · 已分叉' : ''}`
      button('pause').textContent = phase === 'paused' ? '继续' : '暂停'
      button('pause').disabled = phase !== 'playing' && phase !== 'paused'
      button('step').disabled = phase !== 'paused'
      button('cam').setAttribute('aria-pressed', String(!!freeCam))
      button('speed').textContent = `${speed}×`
    }
    sync()
    return {sync}
  }

  if (source) { panel = mountPanel(); void load() }
  return host
}
