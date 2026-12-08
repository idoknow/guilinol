/**
 * 彩蛋 4 · 夜场烟花（L1）：夜深（night 高）时中央湖心定点放烟花，每 14 秒一轮 2–3 发。
 * 一组 THREE.Points（kit glowMaterial，加色点精灵）= 1 DC、0 三角形；不上全屏后处理。
 * 白天 / 玩家走远整组不画。
 * 声音：每发出水那一帧起哨音、火星散开那一帧起炸响（logic.ts shellEvents），都按听者直线距离 / 343 m/s 晚到（eggs/audio.ts）。
 */
import * as THREE from 'three'
import { glowMaterial, glowScale, type LitMaterial } from '../../../kit.ts'
import { WATER_Y } from '../../terrain.ts'
import { FIREWORK, shellEar, shellEvents, sparkDir, volley, type EggTier, type Shell } from './logic.ts'
import type { EggSound } from './audio.ts'

const TRAIL = 5
// aSize / 8 ≈ 光晕直径（米）：远看 80–150 m 也要有点分量。

export interface FireworksEgg {
  readonly points: THREE.Points
  readonly active: boolean
  /** 当前一轮开始后的秒数；< 0 = 没在放。 */
  readonly volleyT: number
  /** px / pz = 听者（玩家）位置；返回本帧是否开了新一轮。 */
  step(dt: number, night: number, px: number, pz: number): boolean
  /** 调试：立刻放一轮（不管昼夜）。 */
  fire(): void
  reset(): void
  dispose(): void
}

export function createFireworksEgg(o: { x: number; z: number; tier: EggTier; sound?: EggSound }): FireworksEgg {
  const F = FIREWORK
  const shells = F.shells[o.tier]
  const sparks = F.sparks[o.tier]
  const per = sparks + TRAIL
  const n = shells * per
  const pos = new Float32Array(n * 3)
  const col = new Float32Array(n * 3)
  const size = new Float32Array(n)
  const phase = new Float32Array(n)
  for (let i = 0; i < n; i++) phase[i] = (i * 0.6180339) % 1
  const geo = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)
  const colA = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage)
  const sizeA = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', posA)
  geo.setAttribute('color', colA)
  geo.setAttribute('aSize', sizeA)
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(o.x, 30, o.z), 80)
  const mat: LitMaterial = glowMaterial({ day: 0.5, scale: 1 })
  mat.uniforms.uLit.value = 1
  const points = new THREE.Points(geo, mat)
  points.name = 'eggs:fireworks'
  points.frustumCulled = false
  points.renderOrder = 7
  points.visible = false
  points.onBeforeRender = (renderer, _scene, camera) => {
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) mat.uniforms.uScale.value = glowScale(renderer, camera as THREE.PerspectiveCamera)
  }

  const c1 = new THREE.Color()
  const c2 = new THREE.Color()
  const dirs = Array.from({ length: sparks }, (_, k) => sparkDir(k, sparks))
  let seed = 1
  let cur: Shell[] = []
  let t = -1
  let wait = 2
  let forced = false
  const wy = WATER_Y

  function write(): void {
    for (let s = 0; s < shells; s++) {
      const sh = cur[s]
      const base = s * per
      const lt = sh ? t - sh.at : -1
      if (!sh || lt < 0 || lt > F.riseS + F.burstS) {
        for (let i = 0; i < per; i++) size[base + i] = 0
        continue
      }
      c1.setHex(sh.color)
      c2.setHex(sh.color2)
      if (lt < F.riseS) {
        // 升空：头亮、尾渐暗；ease-out 减速到炸点
        for (let i = 0; i < TRAIL; i++) {
          const tt = Math.max(0, lt - i * 0.06)
          const k = 1 - Math.pow(1 - tt / F.riseS, 2)
          const j = base + i
          pos[j * 3] = sh.x + Math.sin(tt * 9 + s) * 0.15
          pos[j * 3 + 1] = wy + 1 + (sh.h - 1) * k
          pos[j * 3 + 2] = sh.z
          const a = (1 - i / TRAIL) * 0.9
          col[j * 3] = 1 * a
          col[j * 3 + 1] = 0.82 * a
          col[j * 3 + 2] = 0.55 * a
          size[j] = i === 0 ? 4.5 : 3 * (1 - i / TRAIL)
        }
        for (let i = TRAIL; i < per; i++) size[base + i] = 0
        continue
      }
      // 炸开：带阻力外扩 + 重力下坠，颜色按寿命衰减，尾段闪烁
      const tau = lt - F.riseS
      const life = tau / F.burstS
      const spread = (sh.speed * (1 - Math.exp(-1.7 * tau))) / 1.7
      const drop = 0.5 * F.gravity * tau * tau * 0.55
      const fade = Math.pow(1 - life, 1.6)
      for (let i = 0; i < TRAIL; i++) size[base + i] = 0
      for (let k = 0; k < sparks; k++) {
        const d = dirs[k]!
        const j = base + TRAIL + k
        pos[j * 3] = sh.x + d[0] * spread
        pos[j * 3 + 1] = wy + sh.h + d[1] * spread - drop
        pos[j * 3 + 2] = sh.z + d[2] * spread
        const c = k % 3 === 0 ? c2 : c1
        const tw = life > 0.55 ? 0.55 + 0.45 * Math.sin(tau * 40 + k * 2.3) : 1
        const a = fade * tw * (tau < 0.08 ? 1.6 : 1)
        col[j * 3] = c.r * a
        col[j * 3 + 1] = c.g * a
        col[j * 3 + 2] = c.b * a
        size[j] = (7 - 3 * life) * (tau < 0.08 ? 1.5 : 1)
      }
    }
    posA.needsUpdate = true
    colA.needsUpdate = true
    sizeA.needsUpdate = true
  }

  function startVolley(): void {
    cur = volley(seed++, o.tier, o.x, o.z)
    t = 0
  }

  const span = () => (cur.length ? cur[cur.length - 1]!.at : 0) + F.riseS + F.burstS

  return {
    points,
    get active() {
      return t >= 0
    },
    get volleyT() {
      return t
    },
    step(dt, night, px, pz) {
      const dist = Math.hypot(px - o.x, pz - o.z)
      const on = forced || (night >= F.night && dist <= F.viewM[o.tier])
      let started = false
      const t0 = t
      if (t >= 0) {
        t += dt
        if (t > span()) {
          t = -1
          forced = false
          wait = F.volleyS - span()
        }
      } else if (on) {
        wait -= dt
        if (wait <= 0) {
          startVolley()
          started = true
        }
      }
      points.visible = t >= 0 && (on || forced)
      if (points.visible) {
        write()
        // 出水 / 炸开与画面同帧排声，声音自己按距离晚到（先见光后闻声）
        if (o.sound) {
          for (const ev of shellEvents(cur, t0, t)) {
            const d = shellEar(cur[ev.i]!, ev.kind, px, pz)
            if (ev.kind === 'burst') o.sound.boom(d)
            else o.sound.whistle(d)
          }
        }
      }
      return started
    },
    fire() {
      forced = true
      startVolley()
    },
    reset() {
      t = -1
      forced = false
      wait = 2
      points.visible = false
    },
    dispose() {
      geo.dispose()
      mat.dispose()
      points.removeFromParent()
    },
  }
}
