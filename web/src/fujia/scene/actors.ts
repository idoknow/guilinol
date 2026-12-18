/**
 * 盘里的人：玩家在主城捏的角色 + 三位 AI 掌柜，同一条捏人管线（脸、发型、衣服）。
 * 沿游线跑格子（路过轻跳、头顶数步、最后大跳落定）、水上撑竹筏、从天而降、挥手、坐倒。模型没加载出来就用漆木棋子顶上。
 * 选了角色的人身上挂那件标志配饰（gear.ts）。
 */
import * as THREE from 'three'
import type {SceneSound, SeatDef, TileDef} from '../contract'
import type {RoleId} from '../roles'
import {type AvatarRig, ensureAvatarRig} from '../../walk/avatar-rig'
import {characterModel, disposeCharacterParts, styleCharacter} from '../../walk/character'
import type {Board} from './board'
import type {Fx} from './fx'
import {type Worn, createGear} from './gear'
import {createGearModels} from './gear-models'
import {ROUTE, TILE_DIR, TILE_POS, WATER_Y} from './layout'
import {type Bin, type Tweens, backOut, easeIn, easeInOut, easeOut, lerp, smooth} from './util'

export type Anim = 'idle' | 'walk' | 'wave' | 'air'

export interface Actor {
  seat: number
  /** 脚底中心；rotation.y 是朝向 */
  root: THREE.Group
  /** 压扁拉伸、前倾、坐倒都在这一层 */
  body: THREE.Group
  raft: THREE.Group
  tile: number
  water: boolean
  out: boolean
  /** 身高（头顶离脚底） */
  height: number
  rig: AvatarRig | null
  anim(a: Anim, fade?: number): void
}

export interface ActorsCtx {
  tweens: Tweens
  fx: Fx
  board: Board
  tiles: readonly TileDef[]
  seats: readonly SeatDef[]
  bin: Bin
  sound?: SceneSound
  follow(p: THREE.Vector3 | null, near?: number): void
  /** 落定后朝哪：冲着跟拍镜头、略偏向自家地块 */
  faceYaw(tile: number): number
  /** 镜头震一下（0–1） */
  jolt?(power: number): void
}

const TAU = Math.PI * 2

/** 朝 dir 的偏航角（模型正面是 +Z） */
const yawOf = (dx: number, dz: number) => Math.atan2(dx, dz)
function turnTo(from: number, to: number): number {
  let d = to - from
  while (d > Math.PI) d -= TAU
  while (d < -Math.PI) d += TAU
  return from + d
}

export function createActors(ctx: ActorsCtx) {
  const {tweens, fx, board, bin} = ctx
  const group = new THREE.Group()
  group.name = 'actors'

  // ── 竹筏 ──
  const bambooGeo = bin.add(new THREE.CylinderGeometry(0.13, 0.13, 3.4, 7))
  bambooGeo.rotateX(Math.PI / 2)
  const bambooMat = bin.add(new THREE.MeshStandardMaterial({color: 0xc8b06e, roughness: 0.7, flatShading: true}))
  const poleGeo = bin.add(new THREE.CylinderGeometry(0.03, 0.03, 4.2, 5))

  function raftOf(): THREE.Group {
    const raft = new THREE.Group()
    for (let k = 0; k < 7; k++) {
      const b = new THREE.Mesh(bambooGeo, bambooMat)
      b.position.set(-0.78 + k * 0.26, -0.13, 0)
      b.castShadow = b.receiveShadow = true
      raft.add(b)
    }
    const pole = new THREE.Mesh(poleGeo, bambooMat)
    pole.position.set(0.55, 1.5, 0.2)
    pole.rotation.x = -0.35
    pole.name = 'pole'
    raft.add(pole)
    raft.visible = false
    raft.scale.setScalar(0.001)
    return raft
  }

  // ── 漆木棋子（模型加载失败时） ──
  function pawnOf(color: string): THREE.Group {
    const prof = [
      [0, 0],
      [0.42, 0],
      [0.42, 0.08],
      [0.3, 0.16],
      [0.22, 0.7],
      [0.17, 1.15],
      [0.26, 1.22],
      [0.12, 1.3],
      [0, 1.3],
    ].map(([x, y]) => new THREE.Vector2(x, y))
    const g = new THREE.Group()
    const body = new THREE.Mesh(
      bin.add(new THREE.LatheGeometry(prof, 24)),
      bin.add(new THREE.MeshPhysicalMaterial({color, roughness: 0.26, clearcoat: 1})),
    )
    const head = new THREE.Mesh(
      bin.add(new THREE.SphereGeometry(0.24, 20, 14)),
      bin.add(new THREE.MeshPhysicalMaterial({color: 0xf0e4cc, roughness: 0.4, clearcoat: 0.6})),
    )
    head.position.y = 1.5
    body.castShadow = head.castShadow = true
    g.add(body, head)
    return g
  }

  const actors: Actor[] = ctx.seats.map((_, seat) => {
    const root = new THREE.Group(),
      body = new THREE.Group(),
      raft = raftOf()
    root.add(raft, body)
    group.add(root)
    const a: Actor = {
      seat,
      root,
      body,
      raft,
      tile: 0,
      water: false,
      out: false,
      height: 1.75,
      rig: null,
      anim: () => {},
    }
    // 开场前藏着，intro 里从天上掉下来
    root.visible = false
    root.position.copy(spot(0, seat, ctx.seats.length, seat))
    root.rotation.y = yawOf(TILE_DIR[0].x, TILE_DIR[0].z)
    return a
  })

  const mixers: THREE.AnimationMixer[] = []
  const figures: THREE.Object3D[] = []
  /** 每个座位的捏人 scene（挂配饰用）和身上那套配饰 */
  const shells: (THREE.Object3D | null)[] = actors.map(() => null)
  const worn: (Worn | null)[] = actors.map(() => null)
  const gear = createGear(createGearModels(bin))

  async function loadOne(a: Actor): Promise<void> {
    const look = ctx.seats[a.seat].look
    if (!look) {
      a.body.add(pawnOf(ctx.seats[a.seat].color))
      a.height = 1.75
      return
    }
    try {
      const model = await characterModel(look.avatar)
      const scene = model.scene as THREE.Group
      const rig = ensureAvatarRig(scene)
      styleCharacter(scene, rig, look.avatar).applyEquipped(look.outfit)
      scene.traverse(o => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true
          o.frustumCulled = false
        }
      })
      scene.position.y = rig.soleOffset
      // 捏人管线把人转成面朝 -Z（主城约定）；盘里一律面朝 +Z，这里转回来
      scene.rotation.y = Math.PI
      a.body.add(scene)
      figures.push(scene)
      shells[a.seat] = scene
      a.rig = rig
      const role = ctx.seats[a.seat].role
      if (role) worn[a.seat] = gear.wear(scene, rig, role)
      const mixer = new THREE.AnimationMixer(scene)
      mixers[a.seat] = mixer
      const clip = (n: string) => model.animations.find(c => c.name === n)
      const idle = clip('idle'),
        walk = clip('walk'),
        wave = clip('wave')
      const act = {
        idle: idle ? mixer.clipAction(idle) : null,
        walk: walk ? mixer.clipAction(walk) : null,
        wave: wave ? mixer.clipAction(wave) : null,
      }
      // 每人的待机错开一点，四个人不会同步晃
      if (act.idle) {
        act.idle.play()
        act.idle.time = a.seat * 0.7
      }
      let cur: Anim = 'idle'
      a.anim = (n, fade = 0.18) => {
        if (n === cur) return
        cur = n
        const walking = n === 'walk' || n === 'air'
        if (act.walk) {
          act.walk.timeScale = n === 'air' ? 2.3 : 1.15
          if (walking) {
            act.walk.enabled = true
            if (!act.walk.isRunning()) act.walk.reset().play()
            act.walk.setEffectiveWeight(1)
            act.idle?.crossFadeTo(act.walk, fade, false)
          } else if (act.idle) {
            act.idle.enabled = true
            act.idle.setEffectiveWeight(1)
            act.idle.play()
            act.walk.crossFadeTo(act.idle, fade, false)
          }
        }
        // 挥手只动胳膊：叠在待机上，权重压过待机
        if (act.wave) {
          if (n === 'wave') {
            act.wave.reset().play()
            act.wave.setEffectiveWeight(6)
            act.wave.fadeIn(fade)
          } else if (act.wave.isRunning()) act.wave.fadeOut(fade)
        }
      }
    } catch (err) {
      console.warn('[fujia] 角色模型没加载出来，用棋子代替', err)
      a.body.add(pawnOf(ctx.seats[a.seat].color))
    }
  }

  const ready = Promise.all(actors.map(loadOne)).then(() => {})

  // ── 站位：同一格几个人排开，朝着路线前进方向 ──
  function spot(tile: number, i: number, n: number, seat: number): THREE.Vector3 {
    const yaw = board.tileYaw[tile]
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const p = TILE_POS[tile]
    const ox = n <= 1 ? 0 : (i - (n - 1) / 2) * (n > 3 ? 0.95 : 1.15)
    const oz = n > 2 ? (i % 2 ? 0.32 : -0.32) : 0
    void seat
    return new THREE.Vector3(p.x + ox * c + oz * s, board.tileTop[tile], p.z - ox * s + oz * c)
  }
  const crowd = (tile: number, extra?: number) =>
    actors.filter(a => !a.out && (a.tile === tile || a.seat === extra)).map(a => a.seat)

  function slotOf(tile: number, seat: number): THREE.Vector3 {
    const list = crowd(tile, seat).sort((x, y) => x - y)
    return spot(tile, list.indexOf(seat), list.length, seat)
  }

  /** 同格其他人挪一挪给新来的让位 */
  function shuffle(tile: number, except: number): void {
    const list = crowd(tile, except).sort((x, y) => x - y)
    for (const s of list) {
      if (s === except) continue
      const a = actors[s]
      const from = a.root.position.clone(),
        to = spot(tile, list.indexOf(s), list.length, s)
      if (from.distanceTo(to) < 0.05) continue
      void tweens.add(320, k => {
        a.root.position.lerpVectors(from, to, easeInOut(k))
        a.root.position.y += Math.sin(Math.PI * k) * 0.25
      })
    }
  }

  const routeYaw = (tile: number) => yawOf(TILE_DIR[tile].x, TILE_DIR[tile].z)
  const isWater = (tile: number) => !!ctx.tiles[tile].water

  function setRaft(a: Actor, on: boolean, ms = 360): void {
    if (on === a.raft.visible && (on ? a.raft.scale.x > 0.9 : true)) return
    if (on) {
      a.raft.visible = true
      void tweens.add(ms, k => a.raft.scale.setScalar(Math.max(0.001, backOut(k))))
    } else
      void tweens.add(ms, k => {
        a.raft.scale.setScalar(Math.max(0.001, 1 - easeIn(k)))
        if (k >= 1) a.raft.visible = false
      })
  }

  // ── 沿游线跑：格与格之间是一段石板路，路过的格子轻跳一下，最后一格跳上去站定 ──
  const N = TILE_POS.length
  /** 游线上 a 格 → b 格（相邻）走到 s 的点；ROUTE 闭合，参数 i/N 正好落在第 i 格 */
  function along(a: number, b: number, s: number, out: THREE.Vector3): THREE.Vector3 {
    const ua = a / N
    let ub = b / N
    if (ub - ua > 0.5) ub -= 1
    if (ua - ub > 0.5) ub += 1
    const u = lerp(ua, ub, s)
    return ROUTE.getPoint(((u % 1) + 1) % 1, out)
  }
  const adjacent = (a: number, b: number) => {
    const d = (b - a + N) % N
    return d === 1 || d === N - 1
  }
  interface Seg {
    a: number
    b: number
    /** 弧长表：s → 已走长度 */
    acc: Float32Array
    len: number
    /** 时间权重下的长度（水上慢一点） */
    cost: number
    from: THREE.Vector3
    to: THREE.Vector3
    glide: boolean
    last: boolean
  }
  const SAMPLES = 24
  const tv0 = new THREE.Vector3(),
    tv1 = new THREE.Vector3()
  function segOf(a: number, b: number, from: THREE.Vector3, to: THREE.Vector3, last: boolean): Seg {
    const acc = new Float32Array(SAMPLES + 1)
    const adj = adjacent(a, b)
    let len = 0
    for (let i = 0; i <= SAMPLES; i++) {
      const s = i / SAMPLES
      if (adj) along(a, b, s, tv1)
      else tv1.lerpVectors(from, to, s)
      if (i) len += Math.hypot(tv1.x - tv0.x, tv1.z - tv0.z)
      acc[i] = len
      tv0.copy(tv1)
    }
    const glide = isWater(a) && isWater(b)
    return {a, b, acc, len, cost: len * (glide ? 1.35 : 1), from, to, glide, last}
  }
  /** 走过 d 长度时的 s */
  function sAt(g: Seg, d: number): number {
    if (d <= 0) return 0
    if (d >= g.len) return 1
    let i = 1
    while (g.acc[i] < d) i++
    const d0 = g.acc[i - 1]
    return (i - 1 + (d - d0) / (g.acc[i] - d0 || 1)) / SAMPLES
  }
  /** 梯形速度：起步加速、末段收一点 */
  function profile(k: number): number {
    const a = 0.16,
      d = 0.14
    const v = 1 / (1 - a / 2 - d / 2)
    if (k < a) return (v * k * k) / (2 * a)
    if (k < 1 - d) return v * (a / 2 + (k - a))
    return 1 - (v * (1 - k) * (1 - k)) / (2 * d)
  }
  const arc = (y0: number, y1: number, h: number, u: number) => lerp(y0, y1, u) + Math.sin(Math.PI * u) * h

  // ── 头顶步数：朱砂圆章里一个数字，每过一格跳一下 ──
  const countTex = new Map<number, THREE.CanvasTexture>()
  function countTexOf(n: number): THREE.CanvasTexture {
    let t = countTex.get(n)
    if (t) return t
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const g = c.getContext('2d') as CanvasRenderingContext2D
    g.fillStyle = '#b8322a'
    g.beginPath()
    g.arc(64, 64, 54, 0, TAU)
    g.fill()
    g.lineWidth = 5
    g.strokeStyle = '#f4e6c4'
    g.beginPath()
    g.arc(64, 64, 46, 0, TAU)
    g.stroke()
    g.fillStyle = '#fbf1da'
    g.font = '900 68px "Songti SC","Noto Serif SC",serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(String(n), 64, 68)
    t = bin.add(new THREE.CanvasTexture(c))
    t.colorSpace = THREE.SRGBColorSpace
    countTex.set(n, t)
    return t
  }
  const countMat = bin.add(new THREE.SpriteMaterial({depthTest: false, transparent: true, fog: false}))
  const counters = actors.map(a => {
    const sp = new THREE.Sprite(countMat.clone())
    bin.add(sp.material)
    sp.renderOrder = 20
    sp.visible = false
    a.root.add(sp)
    return sp
  })
  function setCount(a: Actor, n: number): void {
    const sp = counters[a.seat]
    if (n <= 0) {
      if (!sp.visible) return
      void tweens.add(220, k => {
        sp.scale.setScalar(Math.max(0.001, 1.15 * (1 - easeIn(k))))
        if (k >= 1) sp.visible = false
      })
      return
    }
    const m = sp.material as THREE.SpriteMaterial
    m.map = countTexOf(n)
    m.needsUpdate = true
    sp.visible = true
    sp.position.set(0, a.height + 0.75, 0)
    void tweens.add(260, k => sp.scale.setScalar(1.15 * (0.55 + 0.45 * backOut(k))))
  }

  /** 一条路跑完：起步、路过每格跳一下数一格、最后一格大跳落定 */
  function run(a: Actor, path: readonly number[], speed: number, back: boolean): Promise<void> {
    const segs: Seg[] = []
    let prev = a.tile,
      p0 = a.root.position.clone()
    for (let i = 0; i < path.length; i++) {
      const last = i === path.length - 1
      const t = path[i]
      const to = last ? slotOf(t, a.seat) : spot(t, 0, 1, a.seat)
      segs.push(segOf(prev, t, p0, to, last))
      prev = t
      p0 = to
    }
    shuffle(path[path.length - 1], a.seat)
    const total = segs.reduce((n, g) => n + g.cost, 0)
    const ms = Math.max(500, (total / speed) * 1000)
    let yaw = a.root.rotation.y
    let idx = -1
    let left = path.length
    setCount(a, left)
    const pole = a.raft.getObjectByName('pole')
    const pos = new THREE.Vector3(),
      ahead = new THREE.Vector3()
    let lastK = 0
    return tweens.add(ms, k => {
      const dk = Math.max(0, k - lastK)
      lastK = k
      // 走到第几段
      let d = profile(k) * total,
        i = 0
      while (i < segs.length - 1 && d > segs[i].cost) {
        d -= segs[i].cost
        i++
      }
      const g = segs[i]
      // 进了新的一段：上一段的终点格算走过
      while (idx < i) {
        if (idx >= 0) passTile(a, segs[idx], --left)
        idx++
      }
      const sd = (d / g.cost) * g.len
      const s = sAt(g, sd)
      const adj = adjacent(g.a, g.b)
      if (adj) along(g.a, g.b, s, pos)
      else pos.lerpVectors(g.from, g.to, s)
      // 最后一段末尾并到站位上
      if (g.last) pos.lerp(g.to, smooth(0.55, 1, s))
      // ── 高度 ──
      const fromW = isWater(g.a),
        toW = isWater(g.b)
      const topA = board.tileTop[g.a],
        topB = board.tileTop[g.b]
      let y: number
      let airborne = false
      if (g.glide) {
        y = topA + Math.sin(k * 40) * 0.04
        if (pole) pole.rotation.x = -0.35 + Math.sin(sd * 0.9) * 0.45
      } else {
        const ground = board.walkY(pos.x, pos.z)
        // 离开：水上一大跳上岸 / 石板上一小步下来
        const outLen = fromW ? Math.min(g.len * 0.48, 9) : Math.min(g.len * 0.2, 2.6)
        // 到达：跳上竹筏 / 最后一格大跳 / 路过的格子轻跳
        const inLen = toW
          ? Math.min(g.len * 0.48, 9)
          : g.last
            ? Math.min(g.len * 0.4, 6.5)
            : Math.min(g.len * 0.22, 2.8)
        const inH = toW ? 2.2 : g.last ? 1.7 : 0.62
        if (sd < outLen) {
          const u = sd / outLen
          const gEnd = board.walkY(...xzAt(g, outLen))
          y = arc(topA, gEnd, fromW ? 2 : 0.32, u)
          airborne = fromW
          if (fromW && u > 0.5 && a.water) {
            a.water = false
            setRaft(a, false, 260)
          }
        } else if (sd > g.len - inLen) {
          const u = (sd - (g.len - inLen)) / inLen
          const gStart = board.walkY(...xzAt(g, g.len - inLen))
          y = arc(gStart, topB, inH, u)
          airborne = true
          if (toW && u > 0.6 && !a.water) {
            a.water = true
            setRaft(a, true, 260)
          }
        } else y = ground + Math.abs(Math.sin(sd * 1.6)) * 0.12
        if (g.last && sd > g.len - inLen) {
          // 落地前收腿、空中伸展
          const u = (sd - (g.len - inLen)) / inLen
          const sq = u > 0.86 ? 1 - Math.sin(((u - 0.86) / 0.14) * Math.PI) * 0.2 : 1 + Math.sin(u * Math.PI) * 0.1
          a.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq))
        } else a.body.scale.set(1, 1, 1)
      }
      a.root.position.set(pos.x, y, pos.z)
      // ── 朝向：看前面一点，平滑转过去；倒退时背着走 ──
      const sAhead = Math.min(1, sAt(g, sd + 1.6))
      if (adj) along(g.a, g.b, sAhead, ahead)
      else ahead.lerpVectors(g.from, g.to, sAhead)
      const dx = ahead.x - pos.x,
        dz = ahead.z - pos.z
      if (dx * dx + dz * dz > 1e-4) {
        const want = turnTo(yaw, yawOf(dx, dz) + (back ? Math.PI : 0))
        yaw = lerp(yaw, want, 1 - Math.exp(-dk * ms * 0.012))
      }
      a.root.rotation.y = yaw
      // 身体前倾随速度；倒退后仰
      const vel = k < 0.14 ? k / 0.14 : k > 0.94 ? (1 - k) / 0.06 : 1
      a.body.rotation.x = g.glide ? 0 : (back ? -0.18 : 0.2) * vel * (airborne ? 0.5 : 1)
      a.anim(g.glide ? 'idle' : 'air', 0.12)
      if (k >= 1) {
        passTile(a, g, --left)
        a.tile = g.b
        a.water = isWater(g.b)
        a.body.rotation.set(0, 0, 0)
        a.body.scale.set(1, 1, 1)
        const p = a.root.position.clone()
        if (a.water)
          fx.burst(p.clone().setY(WATER_Y + 0.1), '#e8f1ee', 18, {
            speed: 2.2,
            up: 1.6,
            life: 0.6,
            size: 0.3,
            dust: true,
          })
        else fx.burst(p, '#d8ccb0', 22, {speed: 3, up: 0.9, life: 0.7, size: 0.45, dust: true, grav: 2})
        // 落定：脚下一圈自家色冲击波，镜头轻震
        fx.wave(p, ctx.seats[a.seat].color, 4.2)
        ctx.jolt?.(0.35)
        if (g.b === 0) crackers(p)
      }
    })
  }
  function xzAt(g: Seg, d: number): [number, number] {
    const s = sAt(g, d)
    if (adjacent(g.a, g.b)) along(g.a, g.b, s, tv0)
    else tv0.lerpVectors(g.from, g.to, s)
    return [tv0.x, tv0.z]
  }
  /** 过十字街（领工资那格）：两挂鞭炮噼里啪啦一路炸、撒一把桂花金粉 */
  function crackers(at: THREE.Vector3): void {
    const o = at.clone()
    for (let i = 0; i < 9; i++) {
      void tweens.wait(i * 70).then(() => {
        const side = i % 2 ? 1 : -1
        const q = o.clone()
        q.x += side * (1.4 + i * 0.12)
        q.z += (i - 4) * 0.35
        q.y += 0.4 + (i % 3) * 0.25
        fx.burst(q, i % 3 ? '#ff4a2a' : '#ffd27a', 12, {speed: 4.6, up: 2, life: 0.42, size: 0.42})
        if (i % 3 === 0) fx.burst(q, '#c9c1b2', 6, {speed: 1.4, up: 1.4, life: 1.1, size: 0.9, dust: true, grav: -0.5})
      })
    }
    fx.burst(o.clone().setY(o.y + 2.2), '#ffcf5a', 40, {
      speed: 3.2,
      up: 4,
      life: 1.5,
      size: 0.3,
      grav: 1.2,
      spread: 1.6,
    })
    fx.wave(o, '#ff5a3c', 5.5, 700)
    ctx.jolt?.(0.3)
  }

  /** 路过一格：格子上溅一圈尘，头顶数字减一 */
  function passTile(a: Actor, g: Seg, left: number): void {
    a.tile = g.b
    setCount(a, left)
    ctx.sound?.hop(left, isWater(g.b))
    // 踩过的石板亮一下自家色（有主的地亮主人色）
    board.pulse(g.b, ctx.seats[a.seat].color)
    if (g.last) return
    const p = TILE_POS[g.b]
    if (g.b === 0) crackers(new THREE.Vector3(p.x, board.tileTop[0] + 0.3, p.z))
    fx.burst(tv1.set(p.x, board.tileTop[g.b] + 0.05, p.z), isWater(g.b) ? '#e8f1ee' : '#e6d6b0', 7, {
      speed: 2.2,
      up: 0.7,
      life: 0.5,
      size: 0.32,
      dust: true,
      grav: 2,
    })
  }

  async function move(seat: number, path: readonly number[], back = false, ms = 440): Promise<void> {
    const a = actors[seat]
    if (!path.length) return
    ctx.follow(a.root.position, 1.15)
    // 步数越多跑得越快；AI 再快一点。整体比原来慢约四分之一，每一跳都看得清
    const speed = (12 + path.length * 1.8) * (440 / ms)
    await run(a, path, speed, back)
    await settle(a)
    ctx.follow(null)
  }

  /** 落定：小蹲一下，转成冲着镜头的四分之三侧身 */
  async function settle(a: Actor): Promise<void> {
    a.anim('idle', 0.2)
    const y0 = a.root.rotation.y,
      y1 = turnTo(y0, ctx.faceYaw(a.tile))
    await tweens.add(360, k => {
      a.body.scale.set(1, 1 - Math.sin(k * Math.PI) * 0.1, 1)
      a.root.rotation.y = lerp(y0, y1, easeInOut(k))
    })
  }

  /** 瞬移后落到某格（载具放下来时调） */
  function place(seat: number, tile: number): THREE.Vector3 {
    const a = actors[seat]
    a.tile = tile
    const p = slotOf(tile, seat)
    shuffle(tile, seat)
    a.water = isWater(tile)
    a.raft.visible = a.water
    a.raft.scale.setScalar(a.water ? 1 : 0.001)
    return p
  }

  /** 开场：从天上掉下来，落地一圈尘，挥手 */
  async function drop(seat: number, delay: number): Promise<void> {
    const a = actors[seat]
    const to = slotOf(0, seat)
    const fy = ctx.faceYaw(0)
    a.root.position.copy(to).y += 34
    a.root.rotation.y = fy + TAU
    await tweens.wait(delay)
    a.root.visible = true
    a.anim('air', 0)
    await tweens.add(900, k => {
      const e = easeIn(k)
      a.root.position.y = to.y + 34 * (1 - e)
      a.root.rotation.y = fy + TAU * (1 - easeOut(k))
      a.body.scale.set(0.92, 1.12, 0.92)
    })
    a.root.position.y = to.y
    fx.burst(to.clone().setY(to.y + 0.05), '#efe4cc', 26, {
      speed: 4,
      up: 0.8,
      life: 0.9,
      size: 0.6,
      dust: true,
      grav: 1,
    })
    fx.burst(to.clone().setY(to.y + 1), ctx.seats[seat].color, 12, {speed: 3, up: 3, life: 0.8, size: 0.26})
    a.anim('idle', 0.1)
    await tweens.add(320, k => {
      const s = 1 - Math.sin(k * Math.PI) * 0.28 * (1 - k)
      a.body.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s))
    })
    a.body.scale.set(1, 1, 1)
    void wave(seat, 1300)
  }

  async function wave(seat: number, ms = 1200): Promise<void> {
    const a = actors[seat]
    if (a.out) return
    a.anim('wave')
    await tweens.wait(ms)
    a.anim('idle')
  }

  /** 原地蹦两下 + 挥手（进账） */
  async function cheer(seat: number): Promise<void> {
    const a = actors[seat]
    if (a.out) return
    a.anim('wave', 0.1)
    await tweens.add(760, k => {
      const u = (k * 2) % 1
      a.body.position.y = Math.sin(Math.PI * u) * 0.55
      const s = u < 0.12 || u > 0.88 ? 0.88 : 1.04
      a.body.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s))
    })
    a.body.position.y = 0
    a.body.scale.set(1, 1, 1)
    a.anim('idle')
  }

  /** 摇头叹气（出钱） */
  async function sigh(seat: number): Promise<void> {
    const a = actors[seat]
    if (a.out) return
    await tweens.add(620, k => {
      a.body.rotation.x = Math.sin(Math.PI * k) * 0.22
      a.body.rotation.y = Math.sin(k * TAU * 2) * 0.25 * (1 - k)
    })
    a.body.rotation.set(0, 0, 0)
  }

  /** 原地转晕 */
  async function spin(seat: number, turns = 2, ms = 900): Promise<void> {
    const a = actors[seat]
    const y0 = a.root.rotation.y
    await tweens.add(ms, k => {
      a.root.rotation.y = y0 + easeInOut(k) * TAU * turns
      a.body.rotation.z = Math.sin(k * Math.PI * 4) * 0.18 * (1 - k)
    })
    a.body.rotation.z = 0
  }

  /** 破产：坐在地上、低头，一阵烟散掉 */
  async function sit(seat: number): Promise<void> {
    const a = actors[seat]
    ctx.follow(a.root.position, 0.8)
    a.anim('idle', 0.2)
    await tweens.wait(220)
    const mixer = mixers[seat]
    mixer?.stopAllAction()
    const j = a.rig?.joints
    if (a.rig?.isSkinned && j) {
      a.rig.batch?.(true)
      j.Hips?.rotation.set(0, 0, 0)
      j.Torso?.rotation.set(0.42, 0, 0)
      j.Head?.rotation.set(0.5, 0, 0)
      j.ArmL?.rotation.set(0.3, 0, -0.15)
      j.ArmR?.rotation.set(0.3, 0, 0.15)
      j.ThighL?.rotation.set(1.45, 0, -0.18)
      j.ThighR?.rotation.set(1.45, 0, 0.18)
      j.ShinL?.rotation.set(-0.4, 0, 0)
      j.ShinR?.rotation.set(-0.4, 0, 0)
      if (a.rig.batch) a.rig.batch(false)
      else a.rig.syncPose()
    }
    a.out = true
    const y0 = a.body.position.y
    await tweens.add(500, k => {
      a.body.position.y = y0 - easeOut(k) * 0.78
      if (!a.rig?.isSkinned) a.body.rotation.z = easeIn(k) * 1.3
    })
    await tweens.wait(1100)
    const p = a.root.position.clone()
    fx.burst(p.clone().setY(p.y + 0.6), '#cfc8bc', 30, {speed: 2.4, up: 1.6, life: 1.3, size: 0.9, dust: true})
    await tweens.add(380, k => a.root.scale.setScalar(Math.max(0.001, 1 - easeIn(k))))
    a.root.visible = false
    ctx.follow(null)
  }

  /** 拍胸像前：把待机姿势套上（开场前人藏着，混合器还没走过），配饰也摆正 */
  function pose(): void {
    for (const [i, m] of mixers.entries()) {
      worn[i]?.pre()
      m?.update(0)
      worn[i]?.update(0)
    }
  }

  // ── 配饰 ──
  /** 换上（或换成）某个角色的配饰；模型没加载出来的座位什么也不挂 */
  function setGear(seat: number, role: RoleId | null): Worn | null {
    worn[seat]?.remove()
    worn[seat] = null
    const fig = shells[seat],
      rig = actors[seat].rig
    if (!fig || !rig || !role) return null
    const w = gear.wear(fig, rig, role)
    worn[seat] = w
    mixers[seat]?.update(0)
    w.update(0)
    return w
  }

  // ── 每帧 ──
  let clock = 0
  function update(dt: number): void {
    clock += dt
    for (const a of actors) {
      if (a.out || !a.root.visible) continue
      const w = worn[a.seat]
      w?.pre()
      mixers[a.seat]?.update(dt)
      w?.update(dt)
      if (a.water) {
        a.raft.position.y = Math.sin(clock * 2.1 + a.seat) * 0.05 - 0.04
        a.raft.rotation.z = Math.sin(clock * 1.7 + a.seat) * 0.03
        a.body.position.y = a.raft.position.y
      }
    }
  }

  const head = (seat: number) => {
    const a = actors[seat]
    return a.root.position.clone().setY(a.root.position.y + a.height * a.body.scale.y + 0.25)
  }
  const chest = (seat: number) => {
    const a = actors[seat]
    return a.root.position.clone().setY(a.root.position.y + 1.25)
  }

  function dispose(): void {
    for (const w of worn) w?.remove()
    for (const m of mixers) m?.stopAllAction()
    for (const f of figures) disposeCharacterParts(f)
  }

  return {
    group,
    list: actors,
    ready,
    pose,
    move,
    place,
    slotOf,
    drop,
    wave,
    cheer,
    sigh,
    spin,
    sit,
    update,
    head,
    chest,
    pos: (seat: number) => actors[seat].root.position,
    routeYaw,
    setGear,
    gearOf: (seat: number) => worn[seat],
    dispose,
  }
}

export type Actors = ReturnType<typeof createActors>
