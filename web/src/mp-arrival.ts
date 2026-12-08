import * as THREE from 'three'
import {createCloudSea, type CloudSea} from './mp-cloud-sea'
import {setNameplatesHidden} from './look/nameplates'
import type {CinemaRig} from './main'
import type {DirectorHost} from './intro/director'

// 联机进场「云上等待」：连上之前不再停在中心广场干等，镜头一层白雾升到城市上空，
// 云海压到山腰（峰林从云里露出来），绕着慢慢转；服务端把人放回上次的位置后，镜头穿云一路俯冲，
// 正好落回角色身后的跟随视角，交还操作。
//
// 相机经 main.setCinemaRig 接管（主循环 camera 槽每帧调 frame，不另起动画循环）；分块和人车流跟着 focus 走：
// 等待时是原地（广场），俯冲时是落点。整个过程不碰步行状态：角色在原地被 mpJoining 冻住，
// 落点由 net.ts 的 welcome → onSetback 照旧摆好，这里只拍。

/** 相机离地多高等（m）。 */
const HOLD_ALT = 760
/** 等待时相机离画面中心的水平距离（m），看向中心俯角约 26°，远处能看到天际线。 */
const HOLD_BACK = 1400
/** 等待时绕中心慢转（rad/s）。 */
const ORBIT = 0.028
/** 云海在地面以上多高（m）：低于这个的峰露在云外。 */
const SEA_ABOVE = 300
/** 白雾升起、散开（s）。 */
const RISE_S = 0.38,
  CLEAR_S = 1.1
/** 至少在云上看一会儿再下去（s），连得太快也不会一闪而过。 */
const MIN_HOLD_S = 1.4
/** 俯冲用时（s）：基础 + 按水平距离加一点，最多 +1.2。 */
const DIVE_S = 3.1,
  DIVE_PER_KM = 0.3,
  DIVE_EXTRA_MAX = 1.2
const HOLD_FOV = 50,
  DIVE_FOV = 64

type Phase = 'idle' | 'rise' | 'hold' | 'dive'
export type SkyWorld = {readonly cinemaHost?: DirectorHost; setCinemaRig(rig?: CinemaRig): void}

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

/**
 * 云上等待 + 俯冲落地。`hold()` 开始（拿不到引擎、角色不在场、片头在放时返回 false，调用方退回原来的雾幕），
 * `land()` 在联机落定后俯冲并在交还跟随相机时 resolve，`release()` 立即收回（返回主菜单、弹窗盖上来）。
 */
export function createSkyArrival(world: SkyWorld) {
  const mist = document.createElement('div')
  mist.className = 'mp-mist'
  mist.setAttribute('aria-hidden', 'true')
  document.body.append(mist)

  const focus = new THREE.Vector3(),
    center = new THREE.Vector3(),
    offset = new THREE.Vector3()
  const endQuat = new THREE.Quaternion(),
    lookQuat = new THREE.Quaternion(),
    m = new THREE.Matrix4()
  const p0 = new THREE.Vector3(),
    c1 = new THREE.Vector3(),
    c2 = new THREE.Vector3(),
    end = new THREE.Vector3()
  const look = new THREE.Vector3(),
    lookFrom = new THREE.Vector3(),
    lookTo = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0)
  let phase: Phase = 'idle',
    clock = 0,
    held = 0,
    angle = 0,
    ground = 0,
    seaY = 0,
    fov = 55,
    dive = DIVE_S,
    mistOn = 0
  let host: DirectorHost | undefined,
    sea: CloudSea | undefined,
    seaOpacity = 0,
    landing: {resolve: () => void; promise: Promise<void>} | undefined
  const rig: CinemaRig = {frame, focus, npc: focus, aerial: true}
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  function setMist(value: number) {
    const v = Math.round(THREE.MathUtils.clamp(value, 0, 1) * 1000) / 1000
    if (v !== mistOn) {
      mistOn = v
      mist.style.opacity = String(v)
    }
  }

  function walker() {
    const w = host?.walker()
    return w?.active ? w : undefined
  }

  function aim(camera: THREE.PerspectiveCamera, at: THREE.Vector3) {
    m.lookAt(camera.position, at, up)
    return lookQuat.setFromRotationMatrix(m)
  }

  function setFov(camera: THREE.PerspectiveCamera, value: number) {
    if (Math.abs(camera.fov - value) < 0.01) return
    camera.fov = value
    camera.updateProjectionMatrix()
  }

  /** 等待机位：中心正上方偏后 HOLD_BACK，绕中心慢转，看向中心地面以上一点。 */
  function placeHold(camera: THREE.PerspectiveCamera) {
    camera.position.set(
      center.x + Math.sin(angle) * HOLD_BACK,
      ground + HOLD_ALT,
      center.z + Math.cos(angle) * HOLD_BACK,
    )
    look.set(center.x, ground + 90, center.z)
    camera.quaternion.copy(aim(camera, look))
  }

  function frame(dt: number) {
    if (!host) return
    const camera = host.camera
    const step = Math.min(0.1, Math.max(0, dt))
    clock += step
    const w = walker()
    if (!w) {
      release()
      return
    }
    sea?.update(camera, seaY, seaOpacity)
    if (phase === 'rise') {
      // 原地起雾：相机还在角色身后，雾满了再换到云上
      camera.position.copy(w.position).add(offset)
      camera.quaternion.copy(endQuat)
      setMist(smooth(0, RISE_S, clock))
      if (clock >= RISE_S) {
        phase = 'hold'
        clock = 0
        held = 0
        setFov(camera, HOLD_FOV)
        placeHold(camera)
      }
      return
    }
    if (phase === 'hold') {
      held += step
      angle += ORBIT * step
      seaOpacity = smooth(0, 0.4, held)
      placeHold(camera)
      setMist(1 - smooth(0, CLEAR_S, held))
      if (landing && held >= MIN_HOLD_S) startDive(camera, w.position)
      return
    }
    if (phase === 'dive') {
      const t = Math.min(1, clock / dive),
        s = inOut(t)
      focus.copy(w.position)
      rig.aerial = t < 0.55
      end.copy(w.position).add(offset)
      bezier(camera.position, p0, c1, c2, end, s)
      // 先把视线从原来的中心转到落点，最后一段对齐跟随相机的朝向
      look.lerpVectors(lookFrom, lookTo.set(w.position.x, w.position.y + 1.4, w.position.z), smooth(0, 0.35, t))
      aim(camera, look)
      camera.quaternion.copy(lookQuat).slerp(endQuat, smooth(0.7, 1, t))
      setFov(
        camera,
        t < 0.45
          ? HOLD_FOV + (DIVE_FOV - HOLD_FOV) * smooth(0, 0.45, t)
          : DIVE_FOV + (fov - DIVE_FOV) * smooth(0.45, 1, t),
      )
      // 穿过云层那一下起雾；落到云下后云海慢慢收回平时的样子
      const band = Math.abs(camera.position.y - seaY)
      setMist(Math.max(0, 1 - band / 140) ** 1.4 * 0.92)
      seaOpacity = 1 - smooth(0.55, 0.92, t)
      if (t > 0.82) setNameplatesHidden(false)
      if (t >= 1) finish()
    }
  }

  function startDive(camera: THREE.PerspectiveCamera, target: THREE.Vector3) {
    phase = 'dive'
    clock = 0
    p0.copy(camera.position)
    lookFrom.copy(look)
    end.copy(target).add(offset)
    // 从落点指向跟随相机的水平方向：俯冲最后从角色身后进来
    const back = new THREE.Vector3(offset.x, 0, offset.z)
    if (back.lengthSq() < 1e-4) back.set(0, 0, 1)
    back.normalize()
    const targetGround = target.y
    seaY = Math.max(seaY, targetGround + SEA_ABOVE * 0.6)
    c1.copy(target)
      .addScaledVector(back, 520)
      .setY(Math.max(seaY + 160, p0.y - 260))
    c2.copy(target)
      .addScaledVector(back, 46)
      .setY(targetGround + 70)
    const km = Math.hypot(p0.x - target.x, p0.z - target.z) / 1000
    dive = reduced() ? 0.9 : DIVE_S + Math.min(DIVE_EXTRA_MAX, km * DIVE_PER_KM)
  }

  function finish() {
    const done = landing
    landing = undefined
    release()
    done?.resolve()
  }

  /** 收回：交还跟随相机，云、雾、名牌、界面都恢复。 */
  function release() {
    if (phase === 'idle') return
    const camera = host?.camera
    if (camera) setFov(camera, fov)
    phase = 'idle'
    sea?.dispose()
    sea = undefined
    seaOpacity = 0
    setMist(0)
    setNameplatesHidden(false)
    world.setCinemaRig(undefined)
    delete document.body.dataset.mpSky
    if (host) delete host.renderer.domElement.dataset.mpSkyStage
    const done = landing
    landing = undefined
    done?.resolve()
  }

  return {
    get active() {
      return phase !== 'idle'
    },
    /** 升到云上等。已经在云上时什么都不做（返回 true）。 */
    hold(): boolean {
      if (phase === 'hold' || phase === 'rise') return true
      if (phase === 'dive') return true
      host = world.cinemaHost
      const w = walker()
      if (!host || !w || 'intro' in document.body.dataset) return false
      const camera = host.camera
      // 记下跟随相机相对角色的位置和朝向：落地时回到同一个机位，交接看不出跳变
      offset.subVectors(camera.position, w.position)
      endQuat.copy(camera.quaternion)
      fov = camera.fov
      center.copy(w.position)
      focus.copy(w.position)
      ground = host.stream.groundAt(center.x, center.z) ?? center.y
      seaY = ground + SEA_ABOVE
      sea = createCloudSea(host.scene)
      seaOpacity = 0
      angle = Math.atan2(offset.x, offset.z)
      rig.aerial = true
      phase = 'rise'
      clock = 0
      setNameplatesHidden(true)
      document.body.dataset.mpSky = ''
      host.renderer.domElement.dataset.mpSkyStage = ''
      world.setCinemaRig(rig)
      return true
    },
    /** 联机落定后俯冲；返回的 promise 在交还操作时 resolve。没在云上时立即 resolve。 */
    land(): Promise<void> {
      if (phase === 'idle') return Promise.resolve()
      if (landing) return landing.promise
      let resolve = () => {}
      const promise = new Promise<void>(r => {
        resolve = r
      })
      landing = {resolve, promise}
      // 还在起雾就直接换成云上、马上开始计等待时间
      if (phase === 'rise') {
        clock = RISE_S
      }
      return promise
    },
    /** 俯冲中点击 / 按键：直接落到终点。 */
    skip() {
      if (phase === 'dive') clock = Math.max(clock, dive)
      else if (phase === 'hold' && landing) held = Math.max(held, MIN_HOLD_S)
    },
    release,
  }
}

export type SkyArrival = ReturnType<typeof createSkyArrival>
