import * as THREE from 'three'
import {HOSP_DOORS, HOSPITAL_NAME, doorLanding, doorUnderWalker, type HospDoor} from './frame.ts'
import {DOOR_EXIT_X, MAIN_SPAWN, OBSTACLES, PLAYER, REVIVE_EYE, REVIVE_STAND, WALKABLE, type Rect} from './layout.ts'
import {moveInHall} from '../airport-hall/collision.ts'
import {createHospitalScene, type HospitalScene} from './scene.ts'
import {createHospitalPeople, type HospitalPeople} from './people.ts'
import {STICK_RUN_MAG, createIndoorLook, thumbStick} from '../lib/indoor-touch.ts'
import {isRendererContextLost, warmShaders} from '../shader-warmup.ts'
import {env} from '../look/time.ts'

export type HospState = 'idle' | 'entering' | 'inside' | 'waking' | 'exiting' | 'disposed'

export interface HospHost {
  readonly renderer: THREE.WebGLRenderer
  readonly worldCamera: THREE.PerspectiveCamera
  getWalker(): {
    position: {x: number; y: number; z: number}
    velocity: {x: number; z: number}
    yaw?: number
    pitch?: number
  } | null
  openVeil(destination: string): {done(): Promise<void>}
  suspendWorld(): void
  resumeWorldAt(point: {x: number; z: number; yaw: number}): Promise<boolean>
  readonly bodyFlag: string
}

export interface HospSnapshot {
  x: number
  z: number
  yaw: number
  pitch: number
  state: HospState
  waking: number
}

export interface HospRuntime {
  readonly state: HospState
  /** Veiled entry through a door, or 'revive': wake up in the 抢救室 bed (the ambulance hand-over, v2). */
  enter(at: HospDoor['id'] | 'revive'): Promise<boolean>
  exit(doorId?: HospDoor['id']): Promise<boolean>
  step(dt: number, walker?: ReturnType<HospHost['getWalker']>): void
  render(): boolean
  abortToSurface(): {x: number; z: number; yaw: number} | null
  abandon(): void
  snapshot(): HospSnapshot
  place(x: number, z: number, yaw: number, pitch?: number): HospSnapshot
  metrics(): {drawCalls: number; triangles: number; people: number; shown: number; lastSwapMs: number}
  dispose(): void
}

const LOOK_RAD_PER_PX = 0.0026
const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
const KEY_TURN_RAD_PER_SEC = 1.85
const VEIL_MS = 90
/** Waking in the resus bed: eyes open (blur fades), look around, sit up, stand. Seconds. */
const WAKE = {open: 2.6, look: 5.2, sitUp: 7.0, stand: 8.4}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}

function editable(target: EventTarget | null): boolean {
  const el = target as {tagName?: string; isContentEditable?: boolean} | null
  const tag = typeof el?.tagName === 'string' ? el.tagName.toUpperCase() : ''
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el?.isContentEditable)
}
function overlayOpen(): boolean {
  const b = typeof document !== 'undefined' ? document.body : null
  return !!b && (b.hasAttribute('data-home') || b.dataset?.photo === 'on' || b.hasAttribute('data-photo'))
}

/** The waking overlay: dark eyelids that open, a soft blur, then a line of text. CSS in hospital-ui.css. */
function wakeOverlay() {
  if (typeof document === 'undefined') return null
  const el = document.createElement('div')
  el.className = 'hosp-wake'
  el.innerHTML =
    '<i class="hosp-lid hosp-lid-top"></i><i class="hosp-lid hosp-lid-bottom"></i><div class="hosp-wake-card" role="status"><b>桂林市人民医院 · 抢救室</b><span>抢救成功，气血已恢复</span></div>'
  document.body.append(el)
  return el
}

export async function createHospRuntime(host: HospHost): Promise<HospRuntime> {
  const browser =
    typeof document !== 'undefined' && (host.renderer as {isWebGLRenderer?: boolean}).isWebGLRenderer === true
  const touch =
    browser &&
    (await import('../ui/input-mode.ts').then(
      m => m.touchUi(),
      () => false,
    ))
  const hall: HospitalScene = createHospitalScene({renderer: browser ? host.renderer : undefined, lite: touch})
  const people: HospitalPeople = createHospitalPeople({lite: touch})
  const scene = hall.scene
  scene.add(people.group)
  const camera = new THREE.PerspectiveCamera(PLAYER.fovDeg, host.worldCamera.aspect || 16 / 9, 0.06, 160)
  camera.rotation.order = 'YXZ'

  let state: HospState = 'idle'
  let x: number = MAIN_SPAWN.x,
    z: number = MAIN_SPAWN.z,
    yaw: number = MAIN_SPAWN.yaw,
    pitch = 0
  let enterGen = 0,
    lastMoveAt = -Infinity,
    lastSwapMs = 0,
    drawCalls = 0
  let wakeT = 0,
    wakeEl: HTMLElement | null = null
  const keys = new Set<string>()

  function setFlags(on: boolean) {
    if (typeof document === 'undefined' || !document.body?.dataset) return
    if (on) {
      document.body.dataset[host.bodyFlag] = '1'
      document.body.dataset.hospIndoor = '1'
    } else {
      delete document.body.dataset[host.bodyFlag]
      delete document.body.dataset.hospIndoor
    }
  }

  const look = createIndoorLook(
    () => state === 'inside' && !overlayOpen(),
    (dx, dy) => {
      yaw = wrap(yaw - dx * LOOK_RAD_PER_PX)
      pitch = Math.max(-1.1, Math.min(1.1, pitch - dy * LOOK_RAD_PER_PX))
    },
  )
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || editable(e.target) || overlayOpen()) return
    keys.add(e.code)
  }
  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code)
  }
  const onBlur = () => {
    keys.clear()
    look.reset()
  }
  let style: HTMLLinkElement | null = null
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('pointerdown', look.down, true)
    window.addEventListener('pointermove', look.move, true)
    window.addEventListener('pointerup', look.up, true)
    window.addEventListener('pointercancel', look.up, true)
    style = document.createElement('link')
    style.rel = 'stylesheet'
    style.href = new URL('./hospital-ui.css', import.meta.url).href
    document.head.append(style)
  }

  // Waking camera path: lying (eye above the pillow, looking up into the lamp) → turn to the doctor → sit up → stand.
  const eyeLie = new THREE.Vector3(REVIVE_EYE.x, REVIVE_EYE.y, REVIVE_EYE.z)
  const eyeSit = new THREE.Vector3(REVIVE_EYE.x + 0.15, 1.45, REVIVE_EYE.z + 0.7)
  const eyeStand = new THREE.Vector3(REVIVE_STAND.x, PLAYER.eyeHeight, REVIVE_STAND.z)
  const tmp = new THREE.Vector3()
  function wakePose(t: number): {pos: THREE.Vector3; yaw: number; pitch: number} {
    if (t < WAKE.look) {
      // Up at the lamp, then the head rolls toward the doctor on the left (west) and the nurse.
      const k = smooth((t - WAKE.open * 0.6) / (WAKE.look - WAKE.open * 0.6))
      return {pos: tmp.copy(eyeLie), yaw: Math.PI * 0.5 * k, pitch: 1.35 - 1.05 * k}
    }
    if (t < WAKE.sitUp) {
      const k = smooth((t - WAKE.look) / (WAKE.sitUp - WAKE.look))
      return {pos: tmp.copy(eyeLie).lerp(eyeSit, k), yaw: Math.PI * 0.5 - 0.2 * k, pitch: 0.3 - 0.35 * k}
    }
    const k = smooth((t - WAKE.sitUp) / (WAKE.stand - WAKE.sitUp))
    return {
      pos: tmp.copy(eyeSit).lerp(eyeStand, k),
      yaw: Math.PI * 0.5 - 0.2 + (REVIVE_STAND.yaw - Math.PI * 0.5 + 0.2) * k,
      pitch: -0.05 * (1 - k),
    }
  }

  function syncCamera() {
    const aspect = host.worldCamera.aspect
    if (aspect && Math.abs(camera.aspect - aspect) > 1e-4) {
      camera.aspect = aspect
      camera.updateProjectionMatrix()
    }
    if (state === 'waking') {
      const p = wakePose(wakeT)
      camera.position.copy(p.pos)
      camera.rotation.set(p.pitch, p.yaw, 0, 'YXZ')
    } else {
      camera.rotation.set(pitch, yaw, 0, 'YXZ')
      const cp = Math.cos(pitch)
      camera.position.set(
        x - Math.sin(yaw) * cp * 0.08,
        PLAYER.eyeHeight + Math.sin(pitch) * 0.08,
        z - Math.cos(yaw) * cp * 0.08,
      )
    }
    camera.updateMatrixWorld(true)
  }

  function renderNow() {
    const r = host.renderer
    const tm = r.toneMapping,
      ex = r.toneMappingExposure
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = 0.92
    try {
      r.render(scene, camera)
    } finally {
      r.toneMapping = tm
      r.toneMappingExposure = ex
    }
  }

  try {
    if (browser && !isRendererContextLost(host.renderer)) {
      syncCamera()
      const r = host.renderer,
        tm = r.toneMapping
      r.toneMapping = THREE.ACESFilmicToneMapping
      try {
        await warmShaders(host.renderer, scene, camera, scene)
      } finally {
        r.toneMapping = tm
      }
    }
  } catch {
    /* the first indoor frame compiles instead */
  }
  if (browser) void people.prepare()

  const nearestDoor = (): HospDoor =>
    HOSP_DOORS.reduce((a, b) => (Math.abs(b.indoor.z - z) < Math.abs(a.indoor.z - z) ? b : a))

  async function enter(at: HospDoor['id'] | 'revive'): Promise<boolean> {
    if (state !== 'idle') return false
    const door = at === 'revive' ? null : HOSP_DOORS.find(d => d.id === at)
    if (at !== 'revive' && !door) return false
    state = 'entering'
    const gen = ++enterGen
    const veil = host.openVeil(door ? `${HOSPITAL_NAME} · ${door.zh}` : `${HOSPITAL_NAME} · 抢救室`)
    try {
      await sleep(VEIL_MS)
      if (gen !== enterGen || state !== 'entering') {
        void veil.done()
        return false
      }
      const t0 = performance.now()
      setFlags(true)
      host.suspendWorld()
      pitch = 0
      keys.clear()
      look.reset()
      if (door) {
        x = -2.2
        z = door.indoor.z
        yaw = Math.PI / 2
        state = 'inside'
      } else {
        x = REVIVE_STAND.x
        z = REVIVE_STAND.z
        yaw = REVIVE_STAND.yaw
        wakeT = 0
        state = 'waking'
        wakeEl?.remove()
        wakeEl = wakeOverlay()
        if (typeof document !== 'undefined') document.body.dataset.hospWaking = '1'
      }
      render()
      lastSwapMs = Math.round(performance.now() - t0)
      await veil.done()
      return true
    } catch {
      if (gen === enterGen && state === 'entering') {
        setFlags(false)
        state = 'idle'
      }
      await veil.done().catch(() => {})
      return false
    }
  }

  function endWake() {
    wakeEl?.classList.add('is-done')
    const el = wakeEl
    wakeEl = null
    setTimeout(() => el?.remove(), 2600)
    if (typeof document !== 'undefined') delete document.body.dataset.hospWaking
    hall.setResusFocus(0)
  }

  async function exit(doorId?: HospDoor['id']): Promise<boolean> {
    if (state !== 'inside') return false
    const door = HOSP_DOORS.find(d => d.id === doorId) ?? nearestDoor()
    state = 'exiting'
    keys.clear()
    look.reset()
    const veil = host.openVeil(door.id === 'er' ? '急诊出口' : '门诊出口')
    try {
      await sleep(VEIL_MS)
      if (state !== 'exiting') {
        void veil.done()
        return false
      }
      setFlags(false)
      const ok = await host.resumeWorldAt(doorLanding(door))
      state = 'idle'
      await veil.done()
      return ok
    } catch {
      if (state === 'exiting') {
        setFlags(false)
        state = 'idle'
      }
      await veil.done().catch(() => {})
      return false
    }
  }

  const solidsWithPeople: Rect[] = []
  function step(dt: number, w?: ReturnType<HospHost['getWalker']>) {
    if (state === 'disposed') return
    dt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0))
    if (state === 'idle') {
      if (w && Math.hypot(w.velocity.x, w.velocity.z) > 1e-3) lastMoveAt = performance.now()
      const pushing = performance.now() - lastMoveAt < 1000 || MOVE_KEYS.some(k => keys.has(k)) || thumbStick.mag > 0.2
      const door = w && doorUnderWalker(w.position, w.velocity, w.yaw, pushing)
      if (door) void enter(door.id)
      return
    }
    if (state === 'waking') {
      wakeT += dt
      hall.setResusFocus(1 - smooth((wakeT - WAKE.look) / 2))
      if (wakeT >= WAKE.stand) {
        state = 'inside'
        x = REVIVE_STAND.x
        z = REVIVE_STAND.z
        yaw = REVIVE_STAND.yaw
        pitch = 0
        endWake()
      }
    } else if (state === 'inside') {
      if (keys.has('KeyQ')) yaw = wrap(yaw + KEY_TURN_RAD_PER_SEC * dt)
      let fwd = 0,
        right = 0
      if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1
      if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1
      if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1
      if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1
      const hud = overlayOpen()
      if (!hud) {
        fwd -= thumbStick.y
        right += thumbStick.x
      }
      if ((Math.abs(fwd) > 1e-4 || Math.abs(right) > 1e-4) && dt > 0) {
        let wx = right * Math.cos(yaw) - fwd * Math.sin(yaw)
        let wz = -fwd * Math.cos(yaw) - right * Math.sin(yaw)
        const len = Math.hypot(wx, wz)
        if (len > 1) {
          wx /= len
          wz /= len
        }
        const run = keys.has('ShiftLeft') || keys.has('ShiftRight') || (!hud && thumbStick.mag > STICK_RUN_MAG)
        const speed = run ? PLAYER.runSpeed : PLAYER.walkSpeed
        // People are soft obstacles (small squares) so the player walks round them, not through.
        solidsWithPeople.length = 0
        for (const d of people.discs())
          if (Math.abs(d.x - x) < 3 && Math.abs(d.z - z) < 3)
            solidsWithPeople.push({id: 'p', minX: d.x - d.r, maxX: d.x + d.r, minZ: d.z - d.r, maxZ: d.z + d.r})
        const moved = moveInHall(
          WALKABLE,
          solidsWithPeople.length ? [...OBSTACLES, ...solidsWithPeople] : OBSTACLES,
          PLAYER.radius,
          x,
          z,
          wx * speed * dt,
          wz * speed * dt,
        )
        x = moved.x
        z = moved.z
      }
    } else return
    hall.update(dt, env.night, {x, z})
    syncCamera()
    hall.setGurney(people.step(dt, camera))
    if (state === 'inside' && x > DOOR_EXIT_X) {
      const door = HOSP_DOORS.find(d => Math.abs(d.indoor.z - z) < 1.7)
      if (door) void exit(door.id)
    }
  }

  function render(): boolean {
    if (state !== 'inside' && state !== 'exiting' && state !== 'waking') return false
    syncCamera()
    host.renderer.info.reset()
    renderNow()
    drawCalls = host.renderer.info.render.calls
    return true
  }

  function abortToSurface() {
    if (state === 'idle' || state === 'disposed') return null
    enterGen++
    const landing = doorLanding(nearestDoor())
    if (state === 'waking') endWake()
    state = 'idle'
    setFlags(false)
    keys.clear()
    look.reset()
    return landing
  }

  function abandon() {
    if (state !== 'inside' && state !== 'waking') return
    enterGen++
    if (state === 'waking') endWake()
    state = 'idle'
    setFlags(false)
    keys.clear()
    look.reset()
  }

  const snapshot = (): HospSnapshot => ({
    x: +x.toFixed(3),
    z: +z.toFixed(3),
    yaw: +yaw.toFixed(4),
    pitch: +pitch.toFixed(4),
    state,
    waking: +wakeT.toFixed(2),
  })

  return {
    get state() {
      return state
    },
    enter,
    exit,
    step,
    render,
    abortToSurface,
    abandon,
    place(px, pz, pyaw, ppitch = 0) {
      const settled = moveInHall(WALKABLE, OBSTACLES, PLAYER.radius, px, pz, 0, 0)
      x = settled.x
      z = settled.z
      yaw = wrap(pyaw)
      pitch = Math.max(-1.1, Math.min(1.1, ppitch))
      return snapshot()
    },
    snapshot,
    metrics: () => ({
      drawCalls,
      triangles: hall.triangles,
      people: people.metrics().people,
      shown: people.metrics().shown,
      lastSwapMs,
    }),
    dispose() {
      if (state === 'disposed') return
      if (state !== 'idle') setFlags(false)
      if (wakeEl) {
        wakeEl.remove()
        wakeEl = null
      }
      state = 'disposed'
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown)
        window.removeEventListener('keyup', onKeyUp)
        window.removeEventListener('blur', onBlur)
        window.removeEventListener('pointerdown', look.down, true)
        window.removeEventListener('pointermove', look.move, true)
        window.removeEventListener('pointerup', look.up, true)
        window.removeEventListener('pointercancel', look.up, true)
      }
      style?.remove()
      people.dispose()
      hall.dispose()
    },
  }
}
