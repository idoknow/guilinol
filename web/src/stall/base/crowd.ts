/**
 * 摊前的顾客（docs/stall.md「顾客」）：从街上走过来、在柜台前站一排点单、头顶气泡写要什么并转一圈耐心、
 * 拿到东西打星走人，等不及叹气走人。人形用街上路人同一套模型（traffic/crowd.ts `buildPasserby`），
 * 模板第一次开摊时建 4 个、整页复用；人形实例随顾客来去，只释放骨骼。
 *
 * 位置都在摊位根节点的局部坐标里算（x 沿柜台、z 指向顾客、y 向上，原点在后斗正下方地面），每帧转世界坐标。
 * 订单、耐心计时归 session.ts，这里只管走位、动画、气泡和手里的东西。
 */
import * as THREE from 'three'
import {simRandom} from '../../sim/random'
import {
  buildPasserby,
  type PasserbyGait,
  type PasserbyTemplate,
  passerbyGait,
  passerbyInstance,
  randomPasserby,
} from '../../traffic/crowd'
import {TRIKE_CART} from '../trike/model'

/** 柜台前四个站位（局部 x），先站中间。 */
const SLOT_X = [-0.22, 0.3, -0.72, 0.8] as const
const SLOT_Z = TRIKE_CART.width / 2 + 0.56
const SIDE_X = 2.3
const FAR_X = 15
const FAR_Z = 2.6
const WALK = 1.25
const POOL = 4

const look = simRandom.stream('stall:faces')
const templates: (PasserbyTemplate | undefined)[] = []
let building: Promise<void> | null = null

/** 第一次开摊时把路人模板建好（后台慢慢建，建好一个就能来客）。 */
export function prepareFaces(): Promise<void> {
  if (building) return building
  building = (async () => {
    for (let i = templates.length; i < POOL; i++) {
      try {
        templates.push(await buildPasserby(randomPasserby(look), look))
      } catch (err) {
        console.warn('[stall] 顾客模型没建出来', err)
        break
      }
    }
  })().finally(() => {
    building = null
  })
  return building
}

export const facesReady = () => templates.length > 0

type Phase = 'in' | 'wait' | 'out'

interface Cust {
  id: string
  /** 用的哪个长相（templates 下标）：同时在场的人尽量不撞脸。 */
  face: number
  view: PasserbyGait
  phase: Phase
  slot: number
  /** 局部坐标路点。 */
  path: THREE.Vector3[]
  local: THREE.Vector3
  y: number
  groundIn: number
  speed: number
  bubble: HTMLDivElement
  text: HTMLSpanElement
  /** 0–1，剩余耐心；负数 = 不画圈。 */
  mood: number
  held: THREE.Object3D | null
  /** 拿到东西后站一会儿再走（秒）。 */
  linger: number
  /** 气泡临时文字还显示多久。 */
  flash: number
  side: 1 | -1
  /** 已经拿到东西。 */
  done: boolean
}

export interface StallCrowdDeps {
  scene: THREE.Scene
  root: THREE.Object3D
  camera: THREE.Camera
  groundAt(x: number, z: number, refY: number): number | undefined
  /** 走到柜台前站好（session 生成订单）。 */
  onArrive(id: string): void
}

const V = new THREE.Vector3()
const W = new THREE.Vector3()
/** 气泡行高（px，含间隙）。 */
const TAG_H = 34
const Q = new THREE.Quaternion()
const E = new THREE.Euler()

export function createStallCrowd(deps: StallCrowdDeps) {
  const custs = new Map<string, Cust>()
  const tags: {c: Cust; x: number; y: number; w: number}[] = []
  let seq = 0
  const layer = document.createElement('div')
  layer.className = 'stall-ui stall-bubbles'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)

  const rootYaw = () => {
    deps.root.getWorldQuaternion(Q)
    E.setFromQuaternion(Q, 'YXZ')
    return E.y
  }
  const toWorld = (local: THREE.Vector3, out: THREE.Vector3) => deps.root.localToWorld(out.copy(local))

  const usedSlots = () => new Set([...custs.values()].filter(c => c.phase !== 'out').map(c => c.slot))

  function freeSlot(): number {
    const used = usedSlots()
    for (let i = 0; i < SLOT_X.length; i++) if (!used.has(i)) return i
    return -1
  }

  /** 来一位客（没空位、模型没好返回 null）。 */
  function spawn(rng: () => number): string | null {
    const slot = freeSlot()
    if (slot < 0 || !templates.length) return null
    const used = new Set([...custs.values()].map(c => c.face))
    const free = templates.map((_, i) => i).filter(i => !used.has(i))
    const pool = free.length ? free : templates.map((_, i) => i)
    const face = pool[Math.floor(rng() * pool.length)] ?? 0
    const tpl = templates[face]
    if (!tpl) return null
    const side: 1 | -1 = rng() < 0.5 ? -1 : 1
    const id = `c${++seq}`
    const view = passerbyInstance(tpl, WALK, look)
    const sx = SLOT_X[slot] ?? 0
    const local = new THREE.Vector3(side * FAR_X, 0, FAR_Z + rng() * 0.8)
    const path = [
      new THREE.Vector3(side * (SIDE_X + 3), 0, FAR_Z - 0.4),
      new THREE.Vector3(side * SIDE_X, 0, SLOT_Z + 0.2),
      new THREE.Vector3(sx, 0, SLOT_Z),
    ]
    const bubble = document.createElement('div')
    bubble.className = 'stall-bubble'
    bubble.hidden = true
    const text = document.createElement('span')
    bubble.append(text)
    layer.append(bubble)
    const c: Cust = {
      id,
      face,
      view,
      phase: 'in',
      slot,
      path,
      local,
      y: deps.root.getWorldPosition(W).y,
      groundIn: 0,
      speed: WALK * (0.9 + rng() * 0.2),
      bubble,
      text,
      mood: -1,
      held: null,
      linger: 0,
      flash: 0,
      side,
      done: false,
    }
    toWorld(local, V)
    view.instance.position.set(V.x, c.y, V.z)
    deps.scene.add(view.instance)
    custs.set(id, c)
    return id
  }

  function leave(c: Cust, rng: () => number) {
    c.phase = 'out'
    const back: 1 | -1 = rng() < 0.65 ? (-c.side as 1 | -1) : c.side
    c.path = [
      new THREE.Vector3(c.local.x, 0, SLOT_Z + 0.35),
      new THREE.Vector3(back * SIDE_X, 0, SLOT_Z + 0.4),
      new THREE.Vector3(back * (SIDE_X + 3), 0, FAR_Z),
      new THREE.Vector3(back * FAR_X, 0, FAR_Z + 0.5),
    ]
  }

  function drop(c: Cust) {
    c.view.instance.removeFromParent()
    c.view.instance.traverse(n => {
      if (n instanceof THREE.SkinnedMesh) n.skeleton.dispose()
    })
    c.view.mixer.stopAllAction()
    if (c.held) {
      c.held.removeFromParent()
      disposeObject(c.held)
    }
    c.bubble.remove()
    custs.delete(c.id)
  }

  const say = (c: Cust, text: string, flash: number, cls = '') => {
    c.text.textContent = text
    c.bubble.className = `stall-bubble${cls ? ` ${cls}` : ''}`
    c.flash = flash
  }

  return {
    spawn,
    /** 柜台前还有空位、模型也好了。 */
    canSpawn: () => templates.length > 0 && freeSlot() >= 0,
    /** 正在来或站着等的人数。 */
    count: () => [...custs.values()].filter(c => c.phase !== 'out').length,
    /** 点了单：气泡写上要什么。 */
    order(id: string, label: string) {
      const c = custs.get(id)
      if (!c) return
      say(c, label, 0)
      c.mood = 1
    },
    /** 剩余耐心 0–1。 */
    mood(id: string, left: number) {
      const c = custs.get(id)
      if (c) c.mood = Math.max(0, Math.min(1, left))
    },
    /** 交付：拿上东西、打星、站一下再走。 */
    served(id: string, stars: number, cash: number, item: THREE.Object3D | null) {
      const c = custs.get(id)
      if (!c) return
      c.mood = -1
      say(c, `${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}  +¥${cash}`, 1.8, stars >= 4 ? 'is-good' : '')
      if (item) {
        c.held = item
        deps.scene.add(item)
      }
      c.linger = 1.5
      c.done = true
    },
    /** 等不及走了。 */
    walkout(id: string, rng: () => number) {
      const c = custs.get(id)
      if (!c) return
      c.mood = -1
      say(c, '不等了', 1.4, 'is-bad')
      leave(c, rng)
    },
    update(dt: number, rng: () => number) {
      const cam = deps.camera
      const yaw0 = rootYaw()
      for (const c of custs.values()) {
        // 走位
        let moving = false
        const target = c.path[0]
        if (target) {
          const dx = target.x - c.local.x
          const dz = target.z - c.local.z
          const d = Math.hypot(dx, dz)
          const step = c.speed * dt
          if (d <= step || d < 0.02) {
            c.local.copy(target)
            c.path.shift()
            if (!c.path.length && c.phase === 'in') {
              c.phase = 'wait'
              deps.onArrive(c.id)
            }
          } else {
            c.local.x += (dx / d) * step
            c.local.z += (dz / d) * step
            moving = true
            const want = yaw0 + Math.atan2(-dx, -dz)
            const r = c.view.instance.rotation
            const turn = Math.atan2(Math.sin(want - r.y), Math.cos(want - r.y))
            r.y += turn * Math.min(1, dt * 9)
          }
        }
        if (!moving && c.phase === 'wait') {
          // 面朝柜台（局部 −z）
          const want = yaw0
          const r = c.view.instance.rotation
          r.y += Math.atan2(Math.sin(want - r.y), Math.cos(want - r.y)) * Math.min(1, dt * 6)
          if (c.done) {
            c.linger -= dt
            if (c.linger <= 0) leave(c, rng)
          }
        }
        if (c.phase === 'out' && !c.path.length) {
          drop(c)
          continue
        }
        toWorld(c.local, V)
        c.groundIn -= dt
        if (c.groundIn <= 0) {
          c.groundIn = 0.25
          const g = deps.groundAt(V.x, V.z, c.y + 1)
          if (g != null && Math.abs(g - c.y) < 2.5) c.y = g
        }
        const p = c.view.instance.position
        p.set(V.x, p.y + (c.y - p.y) * Math.min(1, dt * 10), V.z)
        passerbyGait(c.view, moving ? c.speed : 0, dt)
        c.view.mixer.update(dt)
        // 手里的东西跟着右手
        if (c.held) {
          const hand = c.view.instance.getObjectByName('hand_r')
          if (hand) hand.getWorldPosition(W)
          else W.set(p.x, p.y + 0.95, p.z)
          c.held.position.copy(W)
          c.held.rotation.set(0, c.view.instance.rotation.y, 0)
        }
        // 气泡
        if (c.flash > 0) {
          c.flash -= dt
          if (c.flash <= 0 && c.mood < 0) c.text.textContent = ''
        }
        const show = !!c.text.textContent
        W.set(p.x, p.y + 2.02 * (c.view.instance.scale.y || 1), p.z).project(cam)
        const dist = cam.position.distanceTo(p)
        const visible = show && W.z < 1 && Math.abs(W.x) < 1.1 && Math.abs(W.y) < 1.1 && dist < 30
        if (c.bubble.hidden === visible) c.bubble.hidden = !visible
        if (visible) {
          // 宽度按字数估（中文 14 px 一字 + 耐心圈和内边距），省得每帧量 DOM
          const w = 30 + 14 * (c.text.textContent?.length ?? 0) + (c.mood >= 0 ? 20 : 0)
          tags.push({c, x: ((W.x + 1) / 2) * innerWidth, y: ((1 - W.y) / 2) * innerHeight, w})
        }
      }
      // 排队的人挨得近，气泡会叠在一起：从下往上摆，撞了就往上让一格
      tags.sort((a, b) => b.y - a.y)
      for (let i = 0; i < tags.length; i++) {
        const t = tags[i]
        for (let pass = 0; pass < tags.length; pass++) {
          let moved = false
          for (let j = 0; j < i; j++) {
            const o = tags[j]
            if (Math.abs(t.x - o.x) < (t.w + o.w) / 2 + 4 && Math.abs(t.y - o.y) < TAG_H) {
              t.y = o.y - TAG_H
              moved = true
            }
          }
          if (!moved) break
        }
        const c = t.c
        c.bubble.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, -100%)`
        c.bubble.style.setProperty('--mood', c.mood < 0 ? '0' : c.mood.toFixed(3))
        c.bubble.classList.toggle('has-mood', c.mood >= 0)
        c.bubble.classList.toggle('is-late', c.mood >= 0 && c.mood < 0.25)
      }
      tags.length = 0
    },
    /** 收摊：所有人散场（站着的叹口气走，路上的直接消失）。 */
    disperse(rng: () => number) {
      for (const c of custs.values()) {
        if (c.phase === 'out') continue
        if (c.phase === 'in') drop(c)
        else leave(c, rng)
      }
    },
    dispose() {
      for (const c of [...custs.values()]) drop(c)
      layer.remove()
    },
  }
}

export type StallCrowd = ReturnType<typeof createStallCrowd>

function disposeObject(o: THREE.Object3D) {
  o.traverse(n => {
    const m = n as THREE.Mesh
    if (!m.isMesh) return
    m.geometry?.dispose()
    const mats = Array.isArray(m.material) ? m.material : [m.material]
    for (const mat of mats) mat?.dispose()
  })
}
