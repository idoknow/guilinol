/**
 * 第三人称跟拍：绕人转（yaw / pitch），沿视线往后退到离墙 0.25 m 为止（读体素场，不穿墙）；
 * 点亮演出和终章时切到固定机位（SHOTS），缓入缓出再交还。
 */
import * as THREE from 'three'
import type {CamShot} from '../cave/layout'

const DIST = 4.2
const MIN_DIST = 0.7
const PITCH_MIN = -0.4
const PITCH_MAX = 1.05
const HEAD = 1.45

const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

export function createFollowCamera(
  camera: THREE.PerspectiveCamera,
  field: (x: number, y: number, z: number) => number,
) {
  const o = {yaw: 0, pitch: 0.2, dist: DIST, idle: 0}
  const target = new THREE.Vector3()
  const pos = new THREE.Vector3()
  const look = new THREE.Vector3()
  const tmp = new THREE.Vector3()
  const dirV = new THREE.Vector3()
  // 机位演出
  let shot: {
    from: {pos: THREE.Vector3; at: THREE.Vector3; fov: number}
    to: CamShot
    t: number
    dur: number
    hold: number
    back: number
  } | null = null
  const shotPos = new THREE.Vector3(),
    shotAt = new THREE.Vector3()
  const baseFov = camera.fov

  function clearDist(from: THREE.Vector3, dir: THREE.Vector3, max: number): number {
    let s = 0.3
    while (s < max) {
      tmp.copy(dir).multiplyScalar(s).add(from)
      const f = field(tmp.x, tmp.y, tmp.z)
      if (f > -0.25) return Math.max(MIN_DIST, s - 0.25)
      s += Math.max(0.08, -f * 0.6)
    }
    return max
  }

  return {
    orbit: o,
    get inShot(): boolean {
      return !!shot
    },
    /** 拖动转视角（弧度） */
    turn(dyaw: number, dpitch: number): void {
      o.yaw += dyaw
      o.pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, o.pitch + dpitch))
      o.idle = 0
    },
    /** 前进方向（x, z），给移动输入换算用 */
    forward(): [number, number] {
      return [Math.sin(o.yaw), Math.cos(o.yaw)]
    },
    /** 切到固定机位：dur 秒推过去，停 hold 秒，再 back 秒回到跟拍；hold < 0 停住直到 release */
    play(to: CamShot, dur = 1.6, hold = 2.4, back = 1.4): void {
      shot = {from: {pos: camera.position.clone(), at: look.clone(), fov: camera.fov}, to, t: 0, dur, hold, back}
    },
    release(): void {
      if (shot && shot.hold < 0) shot.hold = Math.max(0, shot.t - shot.dur)
    },
    snap(p: {x: number; y: number; z: number}, yaw: number): void {
      o.yaw = yaw
      o.pitch = 0.2
      target.set(p.x, p.y + HEAD, p.z)
      o.dist = DIST
    },
    update(dt: number, p: {x: number; y: number; z: number}, moving: {yaw: number; speed: number}): void {
      target.lerp(dirV.set(p.x, p.y + HEAD, p.z), 1 - Math.exp(-dt * 14))
      o.idle += dt
      // 一阵没动视角、人在往前走：镜头慢慢转到人背后
      if (o.idle > 1.6 && moving.speed > 0.8) {
        let d = moving.yaw - o.yaw
        d = Math.atan2(Math.sin(d), Math.cos(d))
        if (Math.abs(d) < 1.75) o.yaw += d * Math.min(1, dt * 0.9 * Math.min(1, moving.speed / 2.4))
      }
      const cp = Math.cos(o.pitch)
      const back = dirV.set(-Math.sin(o.yaw) * cp, Math.sin(o.pitch), -Math.cos(o.yaw) * cp).normalize()
      const want = clearDist(target, back, DIST)
      o.dist = want < o.dist ? want : o.dist + (want - o.dist) * (1 - Math.exp(-dt * 2.5))
      pos.copy(back).multiplyScalar(o.dist).add(target)
      look.copy(target)
      let fov = baseFov
      if (shot) {
        shot.t += dt
        const s = shot
        shotPos.fromArray(s.to.pos)
        shotAt.fromArray(s.to.at)
        let k: number
        if (s.t < s.dur) k = ease(s.t / s.dur)
        else if (s.hold < 0 || s.t < s.dur + s.hold) k = 1
        else k = 1 - ease(Math.min(1, (s.t - s.dur - s.hold) / s.back))
        // 推过去时从「开始那一刻的镜头」出发，回来时落回实时跟拍
        const goingIn = s.t < s.dur
        const fromPos = goingIn ? s.from.pos : pos
        const fromAt = goingIn ? s.from.at : look
        const fromFov = goingIn ? s.from.fov : baseFov
        pos.lerpVectors(fromPos, shotPos, k)
        look.lerpVectors(fromAt, shotAt, k)
        fov = fromFov + (s.to.fov - fromFov) * k
        if (s.hold >= 0 && s.t >= s.dur + s.hold + s.back) shot = null
      }
      camera.position.copy(pos)
      camera.lookAt(look)
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }
    },
  }
}
