/**
 * 摊前的顾客（docs/stall.md「顾客」）：从街上走过来、在柜台前站一排点单、头顶气泡写要什么并转一圈耐心、
 * 拿到东西打星走人，等不及叹气走人。人形用街上路人同一套模型（traffic/crowd.ts `buildPasserby`），
 * 模板第一次开摊时建 4 个、整页复用；人形实例随顾客来去，只释放骨骼。
 *
 * 位置都在摊位根节点的局部坐标里算（x 沿柜台、z 指向顾客、y 向上，原点在后斗正下方地面），每帧转世界坐标。
 * 订单、耐心计时归 session.ts，这里只管走位、动画、气泡和手里的东西。
 *
 * 过路人（docs/stall.md「气味」）：摊种有 `aura` 时，摊前隔几秒走过一个路人（同时最多 3 个，越旺越密），
 * 走进味道范围（随味浓度变远）抽一次反应：嫌味的捂鼻、往外绕、加快脚步；被吸引的站住闻一下，
 * 柜台前有空位就拐进来变成顾客，没空位说一句走开；剩下的只扭头看一眼。没 aura 的摊种不出过路人。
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
import type {StallAura} from '../contract'
import {TRIKE_CART} from '../trike/model'
import {auraOdds, auraReach, passGap} from './flow'

/** 柜台前四个站位（局部 x），先站中间。 */
const SLOT_X = [-0.22, 0.3, -0.72, 0.8] as const
const SLOT_Z = TRIKE_CART.width / 2 + 0.56
const SIDE_X = 2.3
const FAR_X = 15
const FAR_Z = 2.6
const WALK = 1.25
const POOL = 4
/** 过路人：同时最多几个、从多远走起（局部 x）、走哪条线（局部 z，在桌凳外）、嫌味的往外让多少。 */
const PASS_MAX = 3
const PASS_X = 16
const PASS_Z = 3.3
const PASS_SPREAD = 1.0
const DODGE = 1.7
// 味冲的摊（劝退值高，如螺蛳粉）和冒烟的摊（如烧烤）各说各的
const SAY_STINK = {repel: ['好冲…', '这味儿！', '捂住捂住'], lure: ['就是这个味！', '闻着饿了', '嗦一碗去']} as const
const SAY_SMOKE = {repel: ['咳咳', '好呛'], lure: ['好香！', '香死了', '闻着饿了']} as const
const STINK_AT = 0.2
const line = (list: readonly string[], u: number) => list[Math.min(list.length - 1, Math.floor(u * list.length))] ?? ''
/** 捂鼻时手腕停在 head 骨（约鼻尖高）前方 / 上方 / 往右手一侧的偏移（米）：手腕在下巴前，手掌往上盖住口鼻。 */
const NOSE = {fwd: 0.17, up: -0.08, side: 0.03} as const

const look = simRandom.stream('stall:faces')
const sniff = simRandom.stream('stall:passers')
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

type Phase = 'in' | 'wait' | 'out' | 'pass'
type React = 'none' | 'shrug' | 'repel' | 'lure'

interface Bones {
  upper: THREE.Object3D | undefined
  lower: THREE.Object3D | undefined
  hand: THREE.Object3D | undefined
  head: THREE.Object3D | undefined
  shoulderL: THREE.Object3D | undefined
  /** 摆姿势前三根骨（上臂、前臂、头）的局部旋转：下一帧先还原，没动画驱动的骨也不会越转越多。 */
  rest: [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion]
  posed: boolean
}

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
  /** 过路人（不占站位，走过去就没了；被吸引拐进来后变成顾客）。 */
  passer: boolean
  react: React
  /** 捂鼻、扭头的混合权重 0–1。 */
  cover: number
  glance: number
  /** 被吸引后站住闻一下（秒）。 */
  pause: number
  bones: Bones | null
}

/** 过路人这一刻看的行情（session 给；null = 摊子没开着或这摊没味道）。 */
export interface StallPassFeed {
  /** 客流分（flowScore）：越旺过路人越密。 */
  score: number
  aura: StallAura
  /** 味浓度 0–1（工作台 `aura()`）。 */
  level: number
  /** 还能接一位客：摊主在摊边、货没卖完、柜台前有空位。 */
  room: boolean
}

export interface StallCrowdDeps {
  scene: THREE.Scene
  root: THREE.Object3D
  camera: THREE.Camera
  groundAt(x: number, z: number, refY: number): number | undefined
  /** 走到柜台前站好（session 生成订单）。 */
  onArrive(id: string): void
  /** 过路人的行情；不给就没有过路人。 */
  passers?(): StallPassFeed | null
}

const V = new THREE.Vector3()
const W = new THREE.Vector3()
/** 气泡行高（px，含间隙）。 */
const TAG_H = 34
const Q = new THREE.Quaternion()
const E = new THREE.Euler()
const UP = new THREE.Vector3(0, 1, 0)
const PA = new THREE.Vector3()
const PB = new THREE.Vector3()
const PC = new THREE.Vector3()
const PD = new THREE.Vector3()
const PT = new THREE.Vector3()
const FWD = new THREE.Vector3()
const RIGHT = new THREE.Vector3()
const QA = new THREE.Quaternion()
const QB = new THREE.Quaternion()
const QC = new THREE.Quaternion()

/** 把骨头在世界里从 from 方向转到 to 方向（按 w 混合），子骨一起更新。from、to 会被改写。 */
function swing(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, w: number) {
  const parent = bone.parent
  if (!parent || from.lengthSq() < 1e-8 || to.lengthSq() < 1e-8) return
  QA.setFromUnitVectors(from.normalize(), to.normalize())
  bone.getWorldQuaternion(QB).premultiply(QA)
  parent.getWorldQuaternion(QC).invert().multiply(QB)
  bone.quaternion.slerp(QC, w)
  bone.updateMatrixWorld(true)
}

/** 人物朝向：右肩减左肩是右手方向，UP × 右 = 前。 */
function facing(b: Bones, fwd: THREE.Vector3, right: THREE.Vector3): boolean {
  if (!b.upper || !b.shoulderL) return false
  b.upper.getWorldPosition(right).sub(b.shoulderL.getWorldPosition(PD))
  right.y = 0
  if (right.lengthSq() < 1e-6) return false
  right.normalize()
  fwd.crossVectors(UP, right)
  return true
}

/** 右手捂住口鼻：两骨 IK，手肘朝下朝外。yaw = 头已经扭过的角度，手跟着脸走。 */
function coverNose(b: Bones, w: number, yaw: number) {
  const {upper, lower, hand, head} = b
  if (!upper || !lower || !hand || !head || !facing(b, FWD, RIGHT)) return
  FWD.applyAxisAngle(UP, yaw)
  RIGHT.applyAxisAngle(UP, yaw)
  const s = upper.getWorldPosition(PA)
  const la = s.distanceTo(lower.getWorldPosition(PB))
  const lb = PB.distanceTo(hand.getWorldPosition(PC))
  head
    .getWorldPosition(PT)
    .addScaledVector(FWD, NOSE.fwd)
    .addScaledVector(UP, NOSE.up)
    .addScaledVector(RIGHT, NOSE.side)
  const dir = PD.subVectors(PT, s)
  const d = Math.min(la + lb - 0.005, Math.max(Math.abs(la - lb) + 0.005, dir.length()))
  dir.normalize()
  const x = (la * la - lb * lb + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(0, la * la - x * x))
  // 手肘的方向：朝下、朝右手外侧、略朝前，去掉沿肩→腕的分量
  const pole = PT.copy(UP).multiplyScalar(-1).addScaledVector(RIGHT, 0.5).addScaledVector(FWD, 0.3)
  pole.addScaledVector(dir, -pole.dot(dir)).normalize()
  const elbow = pole.multiplyScalar(h).addScaledVector(dir, x).add(s)
  lower.getWorldPosition(PB)
  swing(upper, PB.sub(s), PC.subVectors(elbow, s), w)
  // 上臂转完重新量肘和腕
  const wrist = PT.copy(dir).multiplyScalar(d).add(s)
  lower.getWorldPosition(PB)
  hand.getWorldPosition(PC)
  swing(lower, PC.sub(PB), wrist.sub(PB), w)
}

/** 扭头：yaw 弧度，绕世界竖轴转 head 骨（正 = 往人物左手边）。 */
function turnHead(b: Bones, yaw: number) {
  const head = b.head
  if (!head?.parent || Math.abs(yaw) < 1e-3) return
  QA.setFromAxisAngle(UP, yaw)
  head.getWorldQuaternion(QB).premultiply(QA)
  head.parent.getWorldQuaternion(QC).invert().multiply(QB)
  head.quaternion.copy(QC)
  head.updateMatrixWorld(true)
}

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

  const usedSlots = () => new Set([...custs.values()].filter(c => c.phase !== 'out' && !c.passer).map(c => c.slot))
  let passIn = 3

  function freeSlot(): number {
    const used = usedSlots()
    for (let i = 0; i < SLOT_X.length; i++) if (!used.has(i)) return i
    return -1
  }

  /** 来一位客（没空位、模型没好返回 null）。 */
  function spawn(rng: () => number): string | null {
    const slot = freeSlot()
    if (slot < 0 || !templates.length) return null
    const face = pickFace(rng)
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
    const c = person(id, face, view, local, path, side, WALK * (0.9 + rng() * 0.2))
    c.phase = 'in'
    c.slot = slot
    return id
  }

  /** 挑一张同时在场的人里没用过的脸。 */
  function pickFace(rng: () => number): number {
    const used = new Set([...custs.values()].map(c => c.face))
    const free = templates.map((_, i) => i).filter(i => !used.has(i))
    const pool = free.length ? free : templates.map((_, i) => i)
    return pool[Math.floor(rng() * pool.length)] ?? 0
  }

  function person(
    id: string,
    face: number,
    view: PasserbyGait,
    local: THREE.Vector3,
    path: THREE.Vector3[],
    side: 1 | -1,
    speed: number,
  ): Cust {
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
      slot: -1,
      path,
      local,
      y: deps.root.getWorldPosition(W).y,
      groundIn: 0,
      speed,
      bubble,
      text,
      mood: -1,
      held: null,
      linger: 0,
      flash: 0,
      side,
      done: false,
      passer: false,
      react: 'none',
      cover: 0,
      glance: 0,
      pause: 0,
      bones: null,
    }
    toWorld(local, V)
    view.instance.position.set(V.x, c.y, V.z)
    deps.scene.add(view.instance)
    custs.set(id, c)
    return c
  }

  /** 摊前走过一个路人（从一头走到另一头，桌凳外面那条线）。 */
  function spawnPasser() {
    if (!templates.length) return
    const face = pickFace(sniff)
    const tpl = templates[face]
    if (!tpl) return
    const side: 1 | -1 = sniff() < 0.5 ? -1 : 1
    const lane = PASS_Z + sniff() * PASS_SPREAD
    const speed = WALK * (0.9 + sniff() * 0.3)
    const view = passerbyInstance(tpl, speed, look)
    const local = new THREE.Vector3(side * PASS_X, 0, lane)
    const path = [new THREE.Vector3(-side * PASS_X, 0, lane + (sniff() - 0.5) * 0.6)]
    const c = person(`p${++seq}`, face, view, local, path, side, speed)
    c.phase = 'pass'
    c.passer = true
    const at = (n: string) => view.instance.getObjectByName(n) ?? undefined
    c.bones = {
      upper: at('upperarm_r'),
      lower: at('lowerarm_r'),
      hand: at('hand_r'),
      head: at('head'),
      shoulderL: at('upperarm_l'),
      rest: [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()],
      posed: false,
    }
  }

  /** 扭头看摊子（嫌味的扭开）、捂鼻。动画更新之后调。 */
  function pose(c: Cust) {
    const b = c.bones
    if (!b) return
    const {upper, lower, head} = b
    if (upper) b.rest[0].copy(upper.quaternion)
    if (lower) b.rest[1].copy(lower.quaternion)
    if (head) b.rest[2].copy(head.quaternion)
    b.posed = true
    c.view.instance.updateMatrixWorld(true)
    let yaw = 0
    if (head && facing(b, FWD, RIGHT)) {
      toWorld(PT.set(0, 0, 0.3), PA)
      PA.sub(head.getWorldPosition(PB))
      PA.y = 0
      const ang = Math.atan2(UP.dot(PC.crossVectors(FWD, PA)), FWD.dot(PA))
      yaw = Math.max(-1.1, Math.min(1.1, ang)) * c.glance - Math.sign(ang) * 0.35 * c.cover
      turnHead(b, yaw)
    }
    if (c.cover > 0.01) coverNose(b, c.cover, yaw)
  }

  function unpose(b: Bones) {
    if (!b.posed) return
    b.posed = false
    b.upper?.quaternion.copy(b.rest[0])
    b.lower?.quaternion.copy(b.rest[1])
    b.head?.quaternion.copy(b.rest[2])
  }

  /** 过路人闻到味：抽一次反应。浓度越高越多人有反应（嫌的和馋的都多）。 */
  function react(c: Cust, feed: StallPassFeed) {
    const odds = auraOdds(feed.aura, feed.level)
    const u = sniff()
    const s = Math.sign(c.local.x) || c.side
    const lines = feed.aura.repel >= STINK_AT ? SAY_STINK : SAY_SMOKE
    if (u < odds.repel) {
      c.react = 'repel'
      say(c, line(lines.repel, sniff()), 1.6, 'is-bad')
      c.speed *= 1.3
      // 往外让一大步，过了摊子再慢慢回原来那条线
      const z = c.local.z
      c.path = [
        new THREE.Vector3(s * Math.abs(c.local.x) * 0.45, 0, z + DODGE),
        new THREE.Vector3(-s * Math.abs(c.local.x) * 0.55, 0, z + DODGE),
        new THREE.Vector3(-s * PASS_X, 0, z + DODGE * 0.5),
      ]
    } else if (u < odds.repel + odds.lure) {
      c.react = 'lure'
      say(c, line(lines.lure, sniff()), 1.8, 'is-good')
      c.pause = 0.9 + sniff() * 0.5
    } else c.react = 'shrug'
  }

  /** 被吸引的过路人闻完：柜台前有空位就拐进来排队，没有就走开。 */
  function decide(c: Cust, feed: StallPassFeed | null) {
    const slot = freeSlot()
    if (feed?.room && slot >= 0) {
      const s = (Math.sign(c.local.x) || c.side) as 1 | -1
      c.passer = false
      c.phase = 'in'
      c.slot = slot
      c.side = s
      c.speed = WALK * (0.95 + sniff() * 0.15)
      c.path = [
        new THREE.Vector3(s * (SIDE_X + 1.2), 0, FAR_Z),
        new THREE.Vector3(s * SIDE_X, 0, SLOT_Z + 0.2),
        new THREE.Vector3(SLOT_X[slot] ?? 0, 0, SLOT_Z),
      ]
    } else if (feed) {
      say(c, slot < 0 ? '人好多，下回' : '下回再来', 1.4, '')
    }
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
    /** 正在来或站着等的人数（不算过路人）。 */
    count: () => [...custs.values()].filter(c => c.phase !== 'out' && !c.passer).length,
    /** 正在走过的路人数。 */
    passing: () => [...custs.values()].filter(c => c.passer).length,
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
      // 过路人：越旺越密，同时最多 PASS_MAX 个
      const feed = deps.passers?.() ?? null
      passIn -= dt
      if (passIn <= 0) {
        passIn = 2
        if (feed && templates.length) {
          let n = 0
          for (const c of custs.values()) if (c.passer) n++
          if (n < PASS_MAX) spawnPasser()
          passIn = passGap(feed.score) * (0.6 + 0.8 * sniff())
        }
      }
      // 闻到味的距离：浓度越高飘得越远
      const reach = feed ? auraReach(feed.aura, feed.level) : 0
      for (const c of custs.values()) {
        if (c.passer && c.react === 'none' && feed && Math.hypot(c.local.x, c.local.z) < reach) react(c, feed)
        if (c.pause > 0) {
          c.pause -= dt
          // 站住闻：身子转向摊子
          const want = yaw0 + Math.atan2(c.local.x, c.local.z - SLOT_Z)
          const r = c.view.instance.rotation
          r.y += Math.atan2(Math.sin(want - r.y), Math.cos(want - r.y)) * Math.min(1, dt * 4)
          if (c.pause <= 0 && c.passer) decide(c, feed)
        }
        // 走位
        let moving = false
        const target = c.pause > 0 ? undefined : c.path[0]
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
        if ((c.phase === 'out' || c.phase === 'pass') && !c.path.length) {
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
        if (c.bones) unpose(c.bones)
        c.view.mixer.update(dt)
        if (c.bones) {
          const near = Math.abs(c.local.x) < reach + 1
          const cover = c.react === 'repel' && c.passer && near ? 1 : 0
          const glance =
            (c.react === 'lure' && (c.phase === 'in' || (c.passer && near))) ||
            (c.react === 'shrug' && Math.abs(c.local.x) < 4)
              ? 1
              : 0
          c.cover += (cover - c.cover) * Math.min(1, dt * 5)
          c.glance += (glance - c.glance) * Math.min(1, dt * 3)
          if (c.cover > 0.01 || c.glance > 0.01) pose(c)
        }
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
        if (c.phase === 'out' || c.passer) continue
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
