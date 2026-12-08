import * as THREE from 'three'
import {setNameplatesHidden} from '../look/nameplates'
import type {CinemaRig} from '../main'
import {createCloudSea, type CloudSea} from '../mp-cloud-sea'
import {TURTLE_SVG} from './ui'

// 打车过场「上云」：车开走后镜头一路爬升钻进云海，在云上朝目的地方向滑行（这段时间传送、加载目的地），
// 落点就位后穿云俯冲，正好落到路边看车开过来的机位，交还给打车流程（车停下、下车照旧）。
//
// 相机经 main.setCinemaRig 接管（主循环 camera 槽每帧调 frame，不另起动画循环）。爬升时还能看到车往前开；
// 过了云层（covered）才传送，云上赶路时云缝补满，脚下换分块看不见。底部一条深色字幕：龟龟打车 · 目的地 · 里程车费 · 进度。

/** 云海在地面以上多高（m），云上滑行高度再往上加多少（m）。 */
const SEA_ABOVE = 300,
  CRUISE_ABOVE = 210
/** 爬升（s）：从目送车开走的机位钻出云层。 */
const RISE_S = 2.4
/** 云上至少飞多久再下去（s），加载太快也不会一闪而过。 */
const MIN_CRUISE_S = 1.6
/** 云上朝目的地滑行：留多远给俯冲（m），滑行的时间常数（s）。 */
const DIVE_ROOM = 850,
  GLIDE_TAU = 2.8
/** 俯冲（s）：基础 + 按剩下的水平距离加一点，最多 +1.2。 */
const DIVE_S = 3,
  DIVE_PER_KM = 0.3,
  DIVE_EXTRA_MAX = 1.2
/** 没落成（取消、失败）：起雾盖住再交还（s）。 */
const FADE_S = 0.35
const CRUISE_FOV = 52,
  DIVE_FOV = 62
/** 视线前方看多远、往下压多少（m）：云上看的是前方的云海和天际线。 */
const GAZE = 3000,
  GAZE_DROP = 520

export interface TaxiTransit {
  progress(fraction: number, detail?: string): void
  done(): Promise<void>
  /** 镜头已经在云层上面（之后才能传送） */
  covered: Promise<void>
  /** 落点和车都摆好了：俯冲到 shot 给的机位（每帧读，车在动时视线跟着车） */
  arrive(shot: {eye: THREE.Vector3; look: THREE.Vector3}): void
  /** 俯冲剩余秒数；还没开始俯冲时为 Infinity（供打车流程同步到站车何时驶入路边） */
  readonly diveLeft: number
  /** 收场：俯冲完（没落成就起雾盖住）交还镜头 */
  leave(): Promise<void>
  remove(): void
}
export interface TaxiSkyOptions {
  name: string
  meta: string
  onCancel(): void
  camera: THREE.PerspectiveCamera
  scene: THREE.Scene
  /** 主循环的镜头接管（main.setCinemaRig） */
  rig(next?: CinemaRig): void
  /** 画布：云上期间 HUD 藏起时它要留着 */
  stage(): HTMLElement
  terrain(x: number, z: number): number | undefined
  /** 车（爬升时视线从车上抬起） */
  car: THREE.Vector3
  /** 乘客此刻的位置（分块和人车流围着它） */
  rider(): THREE.Vector3 | undefined
  to: {x: number; z: number}
}

type Phase = 'rise' | 'cruise' | 'dive' | 'fade' | 'done'

const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
function bezier(out: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, t: number) {
  const u = 1 - t
  return out
    .copy(a)
    .multiplyScalar(u * u * u)
    .addScaledVector(b, 3 * u * u * t)
    .addScaledVector(c, 3 * u * t * t)
    .addScaledVector(d, t * t * t)
}

export function taxiSky(opts: TaxiSkyOptions): TaxiTransit {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const {camera} = opts
  const fov = camera.fov
  // --- 字幕 ---------------------------------------------------------------------------------------
  const root = document.createElement('section')
  root.className = 'tx-transit'
  root.setAttribute('role', 'status')
  root.setAttribute('aria-label', `龟龟打车，正在前往${opts.name}`)
  root.innerHTML = `<div class="tx-cap"><i class="tx-mark">${TURTLE_SVG}</i><small>龟龟打车</small><b></b><span class="ui-num"></span><i class="tx-line"><i></i></i></div><p class="tx-note" hidden></p><button type="button" class="ui-btn--line ui-btn" hidden>取消行程</button>`
  const nameEl = root.querySelector('b')
  if (nameEl) nameEl.textContent = opts.name
  const metaEl = root.querySelector('span')
  if (metaEl) metaEl.textContent = opts.meta
  const note = root.querySelector<HTMLElement>('.tx-note') ?? document.createElement('p'),
    button = root.querySelector('button') ?? document.createElement('button')
  const mist = document.createElement('div')
  mist.className = 'sky-mist'
  mist.setAttribute('aria-hidden', 'true')
  document.body.append(mist, root)
  root.getBoundingClientRect()
  root.classList.add('in')
  // 地面动作一律拦下：过场里只有「取消行程」可以点
  const guard = (event: Event) => {
    if (event.target instanceof Node && button.contains(event.target)) return
    if (event.target instanceof Element && event.target.closest('.gl-lost,.update-pill[role="alert"]')) return
    event.stopImmediatePropagation()
  }
  const events = ['keydown', 'pointerdown', 'wheel', 'touchstart', 'click']
  for (const type of events) window.addEventListener(type, guard, true)
  const slow = window.setTimeout(() => {
    note.textContent = '网络较慢，正在加载…'
    note.hidden = false
  }, 12000)
  const late = window.setTimeout(() => {
    button.hidden = false
  }, 15000)
  button.onclick = () => {
    button.disabled = true
    opts.onCancel()
  }
  let shown = 0
  const draw = () => root.style.setProperty('--p', shown.toFixed(3))
  draw()

  // --- 镜头 ---------------------------------------------------------------------------------------
  const focus = new THREE.Vector3().copy(opts.rider() ?? opts.car),
    ahead = new THREE.Vector3(opts.to.x, focus.y, opts.to.z)
  const dir = new THREE.Vector3(opts.to.x - camera.position.x, 0, opts.to.z - camera.position.z)
  const distance = dir.length()
  if (distance < 1) dir.set(0, 0, -1)
  else dir.divideScalar(distance)
  const p0 = new THREE.Vector3(),
    c1 = new THREE.Vector3(),
    c2 = new THREE.Vector3(),
    p3 = new THREE.Vector3(),
    perch = new THREE.Vector3(),
    gaze = new THREE.Vector3(),
    look = new THREE.Vector3(),
    back = new THREE.Vector3(),
    car = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0),
    m = new THREE.Matrix4()
  let phase: Phase = 'rise',
    clock = 0,
    cruised = 0,
    dive = DIVE_S,
    seaOpacity = 0,
    thick = 0,
    mistOn = -1,
    shot: {eye: THREE.Vector3; look: THREE.Vector3} | undefined
  const ground = opts.terrain(camera.position.x, camera.position.z) ?? opts.car.y
  let seaY = ground + SEA_ABOVE,
    seaTo = seaY
  const sea: CloudSea = createCloudSea(opts.scene)
  // 爬升路线：先往上拔，再顺着去目的地的方向钻出云层；按总距离缩放，短途也不会折返
  const riseDist = Math.min(360, distance * 0.28)
  const leftDist = Math.max(0, distance - riseDist)
  const cruiseRoom = Math.max(0, leftDist - Math.min(DIVE_ROOM, leftDist * 0.45))
  p0.copy(camera.position)
  c1.copy(p0)
    .addScaledVector(dir, Math.min(20, riseDist * 0.12))
    .setY(p0.y + 75)
  c2.copy(p0)
    .addScaledVector(dir, riseDist * 0.58)
    .setY(seaY - 20)
  p3.copy(p0)
    .addScaledVector(dir, riseDist)
    .setY(seaY + CRUISE_ABOVE)
  /** 云上滑行时的视线：前方远处、略往下 */
  const gazeFrom = (from: THREE.Vector3, out: THREE.Vector3) =>
    out
      .copy(from)
      .addScaledVector(dir, GAZE)
      .setY(from.y - GAZE_DROP)

  let coveredResolve = () => {}
  const covered = new Promise<void>(resolve => {
    coveredResolve = resolve
  })
  let finished = () => {}
  const ended = new Promise<void>(resolve => {
    finished = resolve
  })
  const rig: CinemaRig = {frame, focus, npc: focus, aerial: false, ahead}

  function setMist(value: number) {
    const v = Math.round(THREE.MathUtils.clamp(value, 0, 1) * 1000) / 1000
    if (v === mistOn) return
    mistOn = v
    mist.style.opacity = String(v)
  }
  function setFov(value: number) {
    if (Math.abs(camera.fov - value) < 0.01) return
    camera.fov = value
    camera.updateProjectionMatrix()
  }
  function aimAt(at: THREE.Vector3) {
    m.lookAt(camera.position, at, up)
    camera.quaternion.setFromRotationMatrix(m)
  }

  function frame(dt: number) {
    const step = Math.min(0.1, Math.max(0, dt))
    clock += step
    const rider = opts.rider()
    if (rider) focus.copy(rider)
    // 目的地的地面载入以后，云海慢慢挪到那边的高度
    const there = opts.terrain(opts.to.x, opts.to.z)
    if (there !== undefined) seaTo = there + SEA_ABOVE
    if (phase !== 'dive') seaY += (seaTo - seaY) * (1 - Math.exp(-step * 1.5))
    if (phase === 'rise') {
      const t = Math.min(1, clock / (calm ? 0.5 : RISE_S)),
        s = inOut(t)
      bezier(camera.position, p0, c1, c2, p3, s)
      // 视线从车上慢慢抬到前方的天际线
      look.lerpVectors(car.copy(opts.car).setY(opts.car.y + 0.8), gazeFrom(camera.position, gaze), smooth(0.12, 0.8, t))
      aimAt(look)
      setFov(fov + (CRUISE_FOV - fov) * smooth(0.3, 1, t))
      rig.aerial = t > 0.3
      seaOpacity = smooth(0.15, 0.45, t)
      thick = smooth(0.45, 0.88, t)
      const band = Math.abs(camera.position.y - seaY)
      setMist(Math.max(0, 1 - band / 120) ** 1.4 * 0.95)
      if (t >= 0.9) coveredResolve()
      if (t >= 1) {
        phase = 'cruise'
        clock = 0
        cruised = 0
        perch.copy(camera.position)
      }
    } else if (phase === 'cruise') {
      cruised += step
      // 朝目的地滑行，越来越慢，短途也稳稳往前滑，给俯冲留足余量
      camera.position
        .copy(perch)
        .addScaledVector(dir, cruiseRoom * (1 - Math.exp(-cruised / GLIDE_TAU)))
        .setY(seaY + CRUISE_ABOVE + Math.sin(cruised * 0.9) * 6)
      aimAt(gazeFrom(camera.position, gaze))
      seaOpacity = 1
      thick = 1
      setMist(0)
      if (shot && (calm || cruised >= MIN_CRUISE_S)) startDive()
    } else if (phase === 'dive' && shot) {
      const t = Math.min(1, clock / dive),
        s = inOut(t)
      bezier(camera.position, p0, c1, c2, shot.eye, s)
      look.lerpVectors(gaze, shot.look, smooth(0, 0.55, t))
      aimAt(look)
      setFov(
        t < 0.45
          ? CRUISE_FOV + (DIVE_FOV - CRUISE_FOV) * smooth(0, 0.45, t)
          : DIVE_FOV + (fov - DIVE_FOV) * smooth(0.45, 1, t),
      )
      rig.aerial = t < 0.55
      thick = 1 - smooth(0, 0.3, t)
      seaOpacity = 1 - smooth(0.55, 0.92, t)
      const band = Math.abs(camera.position.y - seaY)
      setMist(Math.max(0, 1 - band / 140) ** 1.4 * 0.92)
      if (t > 0.5) root.classList.add('out')
      if (t > 0.82) setNameplatesHidden(false)
      if (t >= 1) release(false)
    } else if (phase === 'fade') {
      // 车已经摆回原地、下车开始了：镜头先停在云上，雾满了再交还
      camera.position.copy(perch)
      aimAt(gaze)
      setMist(smooth(0, FADE_S, clock))
      if (clock >= FADE_S) release(true)
    }
    if (phase !== 'done') sea.update(camera, seaY, seaOpacity, thick)
  }

  function startDive() {
    if (!shot) return
    phase = 'dive'
    clock = 0
    rig.ahead = undefined
    p0.copy(camera.position)
    gazeFrom(camera.position, gaze)
    const {eye, look: targetLook} = shot
    back.set(eye.x - targetLook.x, 0, eye.z - targetLook.z)
    if (back.lengthSq() < 1e-4) back.copy(dir).negate()
    back.normalize()
    seaY = Math.max(seaY, eye.y + SEA_ABOVE * 0.6)
    c1.copy(eye)
      .addScaledVector(back, 520)
      .setY(Math.max(seaY + 120, p0.y - 180))
    c2.copy(eye)
      .addScaledVector(back, 46)
      .setY(eye.y + 60)
    const km = Math.hypot(p0.x - eye.x, p0.z - eye.z) / 1000
    dive = calm ? 0.9 : DIVE_S + Math.min(DIVE_EXTRA_MAX, km * DIVE_PER_KM)
  }

  /** 交还镜头；hazy = 起雾盖着交还的，雾再慢慢散 */
  function release(hazy: boolean) {
    if (phase === 'done') return
    phase = 'done'
    setFov(fov)
    sea.dispose()
    opts.rig(undefined)
    setNameplatesHidden(false)
    if (document.body.dataset.sky === 'taxi') {
      delete document.body.dataset.sky
      delete opts.stage().dataset.skyStage
    }
    clearTimeout(slow)
    clearTimeout(late)
    for (const type of events) window.removeEventListener(type, guard, true)
    root.remove()
    if (hazy) {
      mist.style.transition = `opacity ${calm ? 0.05 : 0.5}s`
      mist.style.opacity = '0'
      window.setTimeout(() => mist.remove(), 600)
    } else mist.remove()
    coveredResolve()
    finished()
  }

  setNameplatesHidden(true)
  document.body.dataset.sky = 'taxi'
  opts.stage().dataset.skyStage = ''
  opts.rig(rig)

  return {
    covered,
    progress(fraction) {
      shown = Math.max(shown, Math.min(1, fraction || 0))
      draw()
    },
    // land() 结束时会调 done()；收场由打车流程在车摆好之后做
    async done() {},
    arrive(next) {
      shot = next
      shown = 1
      draw()
      // 落点已就位，不再提示「网络较慢 / 取消行程」
      clearTimeout(slow)
      clearTimeout(late)
      note.hidden = true
      button.hidden = true
    },
    get diveLeft() {
      return phase === 'dive' ? Math.max(0, dive - clock) : phase === 'done' || phase === 'fade' ? 0 : Infinity
    },
    leave() {
      if (phase === 'rise' || phase === 'cruise') {
        if (!shot) {
          phase = 'fade'
          clock = 0
          perch.copy(camera.position)
          gazeFrom(perch, gaze)
        }
      }
      return ended
    },
    remove: () => release(false),
  }
}
