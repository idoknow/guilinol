/**
 * 六个角色的绝技戏，都靠身上那件配饰演：守洞人举马灯关洞门、绣球手抛绣球、木匠拿鲁班尺量地抬梁、
 * 郎中药篓冒热气蹦出罗汉果和草药、渔翁放鸬鹚去叼一张牌、解签先生摇签筒跳出一根签。
 * 每段 1.2–2.2 秒，calm 缩短；画质档低（≥3）粒子减半。只演施法，结果由流程层接着播。
 */
import * as THREE from 'three'
import type {Actors} from './actors'
import type {Fx} from './fx'
import type {Worn} from './gear'
import {LOT_POS, TILE_POS, WATER_Y, heightAt, isWaterAt} from './layout'
import {softDot} from './textures'
import {type Bin, type Tweens, backOut, clamp, easeIn, easeInOut, easeOut, lerp, smooth} from './util'

export interface GearSkillsCtx {
  tweens: Tweens
  fx: Fx
  bin: Bin
  group: THREE.Group
  camera: THREE.PerspectiveCamera
  actors: Actors
  follow(p: THREE.Vector3 | null, near?: number): void
  calm: boolean
  tier(): number
  /** 时长按 calm 缩短 */
  ms(v: number): number
}

const TAU = Math.PI * 2
const UP = new THREE.Vector3(0, 1, 0),
  DOWN = new THREE.Vector3(0, -1, 0)
const ground = (x: number, z: number) => Math.max(heightAt(x, z), isWaterAt(x, z) ? WATER_Y : -9)
/** 同一个位置永远抖同一个量：盒子的面不会被撕开 */
const hash = (x: number, y: number, z: number) => {
  const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
  return v - Math.floor(v)
}

export function createGearSkills(ctx: GearSkillsCtx) {
  const {tweens, fx, bin, group, camera, actors, ms} = ctx
  /** 低画质、减少动态时粒子减半 */
  const few = (n: number) => Math.max(1, Math.round(n * (ctx.calm || ctx.tier() >= 3 ? 0.5 : 1)))
  const toCam = (p: THREE.Vector3) => {
    const v = new THREE.Vector3(camera.position.x - p.x, 0, camera.position.z - p.z)
    return v.lengthSq() < 1e-6 ? v.set(0, 0, 1) : v.normalize()
  }
  const live = (seat: number | undefined): seat is number =>
    seat !== undefined && !!actors.list[seat] && !actors.list[seat].out && actors.list[seat].root.visible
  const at = (o: THREE.Object3D | undefined, fallback: THREE.Vector3) =>
    o ? o.getWorldPosition(new THREE.Vector3()) : fallback.clone()
  const sizeOf = (o: THREE.Object3D) => o.getWorldScale(new THREE.Vector3()).x

  /** 手里的东西举到胸前 / 放下 */
  function lift(w: Worn | null, to: number, d: number): Promise<void> {
    if (!w) return tweens.wait(d)
    const from = w.raise
    return tweens.add(d, k => {
      w.raise = lerp(from, to, easeInOut(k))
    })
  }

  const glowMap = bin.add(softDot())
  function glow(color: string, size: number): THREE.Sprite {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowMap,
        color: new THREE.Color(color).multiplyScalar(1.6),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    )
    s.scale.setScalar(size)
    s.renderOrder = 4
    group.add(s)
    return s
  }
  const drop = (o: THREE.Object3D) => {
    o.removeFromParent()
    o.traverse(c => {
      if (c instanceof THREE.Sprite) c.material.dispose()
    })
  }

  // ═════════ 守洞人：举马灯一晃，对手身后两扇石门合拢，脚下一片洞影 ═════════
  const slabGeo = bin.add(
    (() => {
      const g = new THREE.BoxGeometry(0.92, 2.1, 0.26, 2, 4, 1)
      const p = g.attributes.position
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          z = p.getZ(i)
        const j = hash(x, y, z) - 0.5
        // 门顶削成斜口，两扇合起来是个尖拱
        const top = y > 1 ? (x > 0 ? -0.22 : -0.02) : 0
        p.setXYZ(i, x + j * 0.07, y + top + j * 0.05, z + (hash(z, x, y) - 0.5) * 0.06)
      }
      g.translate(0, 1.05, 0)
      g.computeVertexNormals()
      return g
    })(),
  )
  const rockMat = bin.add(new THREE.MeshStandardMaterial({color: '#8b8273', roughness: 0.95, flatShading: true}))
  const shadowGeo = bin.add(new THREE.CircleGeometry(1.15, 24))
  shadowGeo.rotateX(-Math.PI / 2)

  async function keeper(seat: number, target?: number): Promise<void> {
    const w = actors.gearOf(seat)
    await lift(w, 1, ms(220))
    // 灯一晃、钥匙叮当
    const lamp = glow('#ffcf7a', 0.9)
    const keyAt = at(w?.bits.keys, actors.chest(seat))
    w?.nudge('keys', 10, 5)
    w?.nudge('lantern', 6, -3)
    fx.burst(keyAt, '#f2c96a', few(6), {speed: 0.9, up: 0.7, life: 0.45, size: 0.12})
    await tweens.add(ms(420), k => {
      if (w) w.shake = Math.sin(k * TAU * 1.5) * 0.35 * (1 - k)
      lamp.position.copy(at(w?.bits.lantern, actors.chest(seat)))
      lamp.material.opacity = Math.sin(Math.PI * k) * 0.9
      lamp.scale.setScalar(0.7 + Math.sin(Math.PI * k) * 0.8)
    })
    drop(lamp)
    if (w) w.shake = 0
    void lift(w, 0, ms(300))
    if (!live(target)) {
      await tweens.wait(ms(400))
      return
    }
    const t = actors.pos(target)
    const look = t.clone()
    ctx.follow(look, 0.8)
    const c = toCam(t)
    const door = new THREE.Group()
    door.position.copy(t).addScaledVector(c, -0.85)
    door.rotation.y = Math.atan2(c.x, c.z)
    const halves = [-1, 1].map(side => {
      const m = new THREE.Mesh(slabGeo, rockMat)
      m.castShadow = true
      m.scale.x = side
      door.add(m)
      return m
    })
    const shadowMat = new THREE.MeshBasicMaterial({color: '#0b0806', transparent: true, opacity: 0, depthWrite: false})
    const shadow = new THREE.Mesh(shadowGeo, shadowMat)
    shadow.position.set(t.x, t.y + 0.03, t.z)
    group.add(door, shadow)
    let shut = false
    await tweens.add(ms(860), k => {
      const rise = easeOut(clamp(k / 0.36))
      const close = easeIn(smooth(0.3, 0.64, k))
      halves.forEach((m, i) => {
        m.position.set((i ? 1 : -1) * lerp(1.5, 0.46, close), lerp(-2.3, 0, rise), 0)
      })
      shadowMat.opacity = smooth(0.1, 0.6, k) * 0.62
      shadow.scale.setScalar(0.4 + smooth(0.1, 0.7, k) * 0.6)
      if (!shut && k > 0.64) {
        shut = true
        const base = door.position.clone()
        fx.burst(base, '#a89d88', few(18), {speed: 2.6, up: 0.9, life: 0.7, size: 0.42, dust: true, grav: 2})
        fx.burst(base.clone().addScaledVector(UP, 1.6), '#ffcf7a', few(6), {speed: 1.2, up: 1, life: 0.5, size: 0.16})
        w?.nudge('keys', -12, 6)
      }
    })
    await tweens.wait(ms(200))
    await tweens.add(ms(320), k => {
      for (const m of halves) m.position.y = -2.3 * easeIn(k)
      shadowMat.opacity = 0.62 * (1 - k)
    })
    door.removeFromParent()
    shadow.removeFromParent()
    shadowMat.dispose()
    ctx.follow(actors.pos(seat), 0.75)
  }

  // ═════════ 绣球手：绣球拖着长穗划一道弧飞过去，被对手接住 ═════════
  async function ball(seat: number, target?: number): Promise<void> {
    const w = actors.gearOf(seat)
    const held = w?.bits.ball
    await lift(w, 1, ms(200))
    // 蓄力往后一荡
    await tweens.add(ms(260), k => {
      if (w) w.shake = -Math.sin(k * Math.PI) * 0.45
    })
    if (w) w.shake = 0
    if (!held || !live(target)) {
      await lift(w, 0, ms(260))
      return
    }
    const s = sizeOf(held)
    const fly = new THREE.Group()
    const copy = held.clone()
    // 让球心落在飞行的那个点上
    copy.position.set(0, 0.195 * s, 0)
    copy.quaternion.identity()
    copy.scale.setScalar(s * 1.15)
    fly.add(copy)
    const from = at(held, actors.chest(seat)).addScaledVector(UP, -0.195 * s)
    fly.position.copy(from)
    group.add(fly)
    held.visible = false
    const look = from.clone()
    ctx.follow(look, 0.95)
    const to = () => actors.chest(target).addScaledVector(UP, 0.05)
    const dist = from.distanceTo(to())
    const arc = 1.3 + dist * 0.16
    const prev = from.clone(),
      v = new THREE.Vector3()
    let trail = 0
    await tweens.add(ms(clamp(480 + dist * 32, 620, 980)), k => {
      const e = k * 0.75 + easeInOut(k) * 0.25
      const p = fly.position.lerpVectors(from, to(), e)
      p.y += Math.sin(Math.PI * e) * arc
      v.subVectors(p, prev)
      // 穗子拖在后面
      if (v.lengthSq() > 1e-7) fly.quaternion.setFromUnitVectors(DOWN, v.normalize().negate())
      prev.copy(p)
      look.copy(p)
      if (k * 10 > trail) {
        trail++
        fx.burst(p, trail % 2 ? '#e0a92e' : '#c8352b', 1, {speed: 0.3, up: 0.2, life: 0.5, size: 0.14})
      }
    })
    // 接住：对手抬手，彩屑一团
    const catcher = actors.list[target]
    catcher.anim('wave', 0.1)
    const hit = to()
    fx.burst(hit, '#e0a92e', few(14), {speed: 2.2, up: 2, life: 0.8, size: 0.2})
    fx.burst(hit, '#c8352b', few(8), {speed: 1.8, up: 2.2, life: 0.8, size: 0.18})
    const q0 = fly.quaternion.clone()
    await tweens.add(ms(380), k => {
      fly.position.copy(to()).addScaledVector(UP, 0.18 + Math.sin(k * Math.PI) * 0.12)
      fly.quaternion.slerpQuaternions(q0, new THREE.Quaternion(), easeOut(k))
    })
    await tweens.add(ms(180), k => {
      fly.scale.setScalar(Math.max(0.001, 1 - easeIn(k)))
    })
    catcher.anim('idle', 0.2)
    fly.removeFromParent()
    held.visible = true
    ctx.follow(actors.pos(seat), 0.75)
    await lift(w, 0, ms(200))
  }

  // ═════════ 木匠：鲁班尺在地上量出一个金「L」，几根木梁凭空抬起搭成梁架 ═════════
  const wood = bin.add(new THREE.MeshStandardMaterial({color: '#b07a43', roughness: 0.8, flatShading: true}))
  const darkWood = bin.add(new THREE.MeshStandardMaterial({color: '#8e5c30', roughness: 0.8, flatShading: true}))
  const postGeo = bin.add(new THREE.BoxGeometry(0.22, 1.9, 0.22))
  const beamGeo = bin.add(new THREE.BoxGeometry(2.3, 0.22, 0.26))
  const ridgeGeo = bin.add(new THREE.BoxGeometry(1.4, 0.18, 0.22))
  const strutGeo = bin.add(new THREE.BoxGeometry(0.13, 0.26, 0.13))
  const armGeo = bin.add(new THREE.PlaneGeometry(1, 0.07))
  armGeo.rotateX(-Math.PI / 2)
  armGeo.translate(0.5, 0, 0)
  const FRAME: {geo: THREE.BufferGeometry; mat: THREE.Material; pos: THREE.Vector3Tuple; delay: number}[] = [
    {geo: postGeo, mat: wood, pos: [-0.85, 0.95, 0], delay: 0},
    {geo: postGeo, mat: wood, pos: [0.85, 0.95, 0], delay: 0.07},
    {geo: beamGeo, mat: darkWood, pos: [0, 2.0, 0], delay: 0.2},
    {geo: strutGeo, mat: wood, pos: [-0.45, 2.24, 0], delay: 0.3},
    {geo: strutGeo, mat: wood, pos: [0.45, 2.24, 0], delay: 0.33},
    {geo: ridgeGeo, mat: darkWood, pos: [0, 2.46, 0], delay: 0.4},
  ]

  async function carpenter(seat: number, target?: number): Promise<void> {
    const w = actors.gearOf(seat)
    await lift(w, 1, ms(220))
    // 拿尺子比划两下
    await tweens.add(ms(320), k => {
      if (w) w.shake = Math.sin(k * TAU * 2) * 0.16
    })
    if (w) w.shake = 0
    void lift(w, 0, ms(260))
    const lot = target === undefined ? undefined : (LOT_POS[target] ?? TILE_POS[target])
    if (!lot) {
      await tweens.wait(ms(300))
      return
    }
    const base = new THREE.Vector3(lot.x, ground(lot.x, lot.z) + 0.03, lot.z)
    ctx.follow(base.clone(), 0.85)
    const c = toCam(base)
    const frame = new THREE.Group()
    frame.position.copy(base)
    frame.rotation.y = Math.atan2(c.x, c.z)
    group.add(frame)
    // 地上量出一个曲尺
    const lineMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#f0c860').multiplyScalar(1.4),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    const ell = new THREE.Group()
    ell.position.set(-1.2, 0.03, 0.75)
    const long = new THREE.Mesh(armGeo, lineMat),
      short = new THREE.Mesh(armGeo, lineMat)
    short.rotation.y = Math.PI / 2
    ell.add(long, short)
    frame.add(ell)
    let tick = 0
    const tip = new THREE.Vector3()
    await tweens.add(ms(380), k => {
      long.scale.x = Math.max(0.001, 2.4 * easeOut(k))
      short.scale.x = Math.max(0.001, 1.5 * easeOut(clamp(k * 1.3)))
      if (k * 5 > tick + 1) {
        tick++
        tip.set(long.scale.x, 0.05, 0)
        fx.burst(ell.localToWorld(tip), '#ffd98a', 1, {speed: 0.4, up: 0.8, life: 0.4, size: 0.14})
      }
    })
    // 木头从地里浮起来，翻正，落到梁架上
    const pieces = FRAME.map((f, i) => {
      const m = new THREE.Mesh(f.geo, f.mat)
      m.castShadow = true
      const end = new THREE.Vector3(...f.pos)
      const start = new THREE.Vector3((i % 2 ? 1 : -1) * (0.6 + i * 0.12), 0.12, 0.5 - i * 0.18)
      const q0 = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, (i - 2) * 0.5, f.geo === postGeo ? Math.PI / 2 : 0),
      )
      m.position.copy(start)
      m.quaternion.copy(q0)
      m.visible = false
      frame.add(m)
      return {m, start, end, q0, delay: f.delay, landed: false}
    })
    const id = new THREE.Quaternion()
    await tweens.add(ms(820), k => {
      lineMat.opacity = 0.9 * (1 - smooth(0.4, 0.9, k))
      for (const p of pieces) {
        const u = clamp((k - p.delay) / 0.55)
        p.m.visible = u > 0
        const e = backOut(u, 1.25)
        p.m.position.lerpVectors(p.start, p.end, e)
        p.m.position.y += Math.sin(Math.PI * clamp(u)) * 0.45
        p.m.quaternion.slerpQuaternions(p.q0, id, easeInOut(u))
        if (!p.landed && u >= 1) {
          p.landed = true
          const wp = frame.localToWorld(p.end.clone())
          fx.burst(wp, '#d8c49a', few(5), {speed: 1.2, up: 0.6, life: 0.45, size: 0.22, dust: true, grav: 2})
        }
      }
    })
    fx.burst(base, '#cdb58a', few(14), {speed: 2.2, up: 0.8, life: 0.6, size: 0.4, dust: true, grav: 2})
    await tweens.wait(ms(200))
    await tweens.add(ms(240), k => {
      frame.scale.set(1, Math.max(0.001, 1 - easeIn(k)), 1)
    })
    frame.removeFromParent()
    lineMat.dispose()
    ctx.follow(actors.pos(seat), 0.75)
  }

  // ═════════ 郎中：药篓冒热气，罗汉果和草药叶蹦出来绕身一圈，再落回篓里 ═════════
  const fruitGeo = bin.add(new THREE.IcosahedronGeometry(0.1, 0))
  const fruitMat = bin.add(new THREE.MeshStandardMaterial({color: '#74602c', roughness: 0.7, flatShading: true}))
  const leafGeo = bin.add(new THREE.IcosahedronGeometry(0.11, 0))
  leafGeo.scale(1, 0.22, 0.5)
  const leafMat = bin.add(new THREE.MeshStandardMaterial({color: '#4f8a3c', roughness: 0.7, flatShading: true}))
  async function doctor(seat: number): Promise<void> {
    const w = actors.gearOf(seat)
    const basket = w?.bits.basket
    const rim = () =>
      basket ? at(basket, actors.head(seat)).addScaledVector(UP, 0.24 * sizeOf(basket)) : actors.head(seat)
    const a = actors.list[seat]
    a.anim('wave', 0.15)
    const n = few(9)
    const items = Array.from({length: n}, (_, i) => {
      const m = new THREE.Mesh(i % 2 ? leafGeo : fruitGeo, i % 2 ? leafMat : fruitMat)
      m.visible = false
      group.add(m)
      return {m, a0: (i / n) * TAU, h: (i % 3) * 0.22}
    })
    let puff = 0
    const every = ctx.calm ? 160 : 90
    const mid = new THREE.Vector3()
    const dur = ms(1700)
    await tweens.add(dur, k => {
      const r0 = rim()
      const c = actors.pos(seat)
      if (k < 0.85 && k * dur > puff * every) {
        puff++
        const s = r0.clone()
        s.x += (Math.random() - 0.5) * 0.25 // rng:visual
        s.z += (Math.random() - 0.5) * 0.25 // rng:visual
        fx.burst(s, '#ffffff', 1, {speed: 0.2, up: 1.3, life: 1.1, size: 0.45, dust: true, grav: -0.4})
      }
      for (const [i, it] of items.entries()) {
        const u = clamp((k - 0.08 - i * 0.025) / 0.78)
        it.m.visible = u > 0 && u < 1
        const ang = it.a0 + u * TAU
        mid.set(
          c.x + Math.cos(ang) * 0.95,
          c.y + 1.05 + it.h + Math.sin(u * TAU * 2 + i) * 0.08,
          c.z + Math.sin(ang) * 0.95,
        )
        // 蹦出来 → 绕一圈 → 落回篓里
        const out = easeOut(smooth(0, 0.18, u)),
          back = easeIn(smooth(0.8, 1, u))
        it.m.position.lerpVectors(r0, mid, out * (1 - back))
        it.m.position.y += Math.sin(Math.PI * smooth(0, 0.18, u)) * 0.35 * (1 - out)
        it.m.rotation.set(u * 9 + i, u * 6, u * 4)
        it.m.scale.setScalar(0.6 + 0.4 * out * (1 - back))
      }
    })
    for (const it of items) it.m.removeFromParent()
    fx.burst(actors.chest(seat), '#cfe9a8', few(10), {speed: 1.2, up: 1.6, life: 0.9, size: 0.2})
    a.anim('idle', 0.2)
  }

  // ═════════ 渔翁：鸬鹚从肩头飞去对手那儿叼一下，叼着一张小牌飞回来 ═════════
  const wingGeo = bin.add(new THREE.BoxGeometry(0.3, 0.014, 0.12))
  wingGeo.translate(0.15, 0, 0.02)
  const wingMat = bin.add(new THREE.MeshStandardMaterial({color: '#262a27', roughness: 0.8, side: THREE.DoubleSide}))
  const cardGeo = bin.add(new THREE.PlaneGeometry(0.17, 0.23))
  const cardTex = bin.add(
    (() => {
      const c = document.createElement('canvas')
      c.width = 68
      c.height = 92
      const g = c.getContext('2d')
      if (g) {
        g.fillStyle = '#f3e6c4'
        g.fillRect(0, 0, 68, 92)
        g.strokeStyle = '#b8322a'
        g.lineWidth = 6
        g.strokeRect(3, 3, 62, 86)
        g.strokeStyle = '#c9a04e'
        g.lineWidth = 2
        g.strokeRect(10, 10, 48, 72)
        g.fillStyle = '#b8322a'
        g.beginPath()
        g.arc(34, 46, 12, 0, TAU)
        g.fill()
      }
      const t = new THREE.CanvasTexture(c)
      t.colorSpace = THREE.SRGBColorSpace
      return t
    })(),
  )
  async function cormorant(seat: number, target?: number): Promise<void> {
    const w = actors.gearOf(seat)
    const perch = w?.bits.bird
    if (!perch || !live(target)) {
      fx.burst(actors.chest(seat), '#3b4a52', few(6), {speed: 1, up: 1, life: 0.5, size: 0.16})
      await tweens.wait(ms(700))
      return
    }
    const s = sizeOf(perch) * 1.2
    const fly = new THREE.Group()
    const body = perch.clone()
    body.position.set(0, 0, 0)
    body.quaternion.identity()
    body.scale.setScalar(s)
    fly.add(body)
    const wings = [-1, 1].map(side => {
      const m = new THREE.Mesh(wingGeo, wingMat)
      m.position.set(side * 0.05 * s, 0.15 * s, 0.03 * s)
      m.scale.set(side * s, s, s)
      fly.add(m)
      return m
    })
    const cardMat = new THREE.MeshBasicMaterial({map: cardTex, side: THREE.DoubleSide, toneMapped: false})
    const card = new THREE.Mesh(cardGeo, cardMat)
    card.position.set(0, 0.24 * s, -0.17 * s)
    card.rotation.set(-0.3, 0, 0.5)
    card.visible = false
    fly.add(card)
    const home = () => at(perch, actors.chest(seat))
    const from = home()
    fly.position.copy(from)
    group.add(fly)
    perch.visible = false
    const look = from.clone()
    ctx.follow(look, 0.95)
    const prev = from.clone(),
      v = new THREE.Vector3(),
      aim = new THREE.Vector3()
    let flap = 0
    const steer = (p: THREE.Vector3, dt: number) => {
      v.subVectors(p, prev)
      if (v.lengthSq() > 1e-7) fly.lookAt(aim.copy(p).sub(v))
      prev.copy(p)
      look.copy(p)
      flap += dt
      for (const [i, m] of wings.entries()) m.rotation.z = (i ? -1 : 1) * Math.sin(flap * 26) * 0.9
    }
    // 1) 飞到对手头顶
    const over = () => actors.head(target).addScaledVector(UP, 0.2)
    const dist = from.distanceTo(over())
    const go = ms(clamp(420 + dist * 26, 480, 820))
    let last = 0
    await tweens.add(go, k => {
      const p = new THREE.Vector3().lerpVectors(from, over(), easeInOut(k))
      p.y += Math.sin(Math.PI * k) * (0.7 + dist * 0.12)
      steer(p, (k - last) * (go / 1000))
      last = k
      fly.position.copy(p)
    })
    // 2) 往下一啄，叼起一张牌
    const top = fly.position.clone()
    let got = false
    last = 0
    await tweens.add(ms(380), k => {
      const peck = actors.chest(target).addScaledVector(UP, 0.15)
      fly.position.lerpVectors(top, peck, Math.sin(Math.PI * k) * 0.85)
      flap += 0.02
      for (const [i, m] of wings.entries()) m.rotation.z = (i ? -1 : 1) * (0.5 + Math.sin(flap * 30) * 0.5)
      if (!got && k > 0.5) {
        got = true
        card.visible = true
        fx.burst(peck, '#f2c96a', few(10), {speed: 1.6, up: 1.4, life: 0.6, size: 0.16})
        actors.list[target].anim('wave', 0.1)
      }
    })
    // 3) 叼着牌飞回肩头，牌闪两下
    const back = fly.position.clone()
    prev.copy(back)
    const flash = glow('#ffe1a0', 0.5)
    const ret = ms(clamp(420 + dist * 26, 480, 820))
    last = 0
    await tweens.add(ret, k => {
      const p = new THREE.Vector3().lerpVectors(back, home(), easeInOut(k))
      p.y += Math.sin(Math.PI * k) * (0.6 + dist * 0.1)
      steer(p, (k - last) * (ret / 1000))
      last = k
      fly.position.copy(p)
      card.getWorldPosition(flash.position)
      const blink = Math.max(Math.sin(Math.PI * smooth(0.15, 0.35, k)), Math.sin(Math.PI * smooth(0.55, 0.75, k)))
      flash.material.opacity = blink * 0.95
      cardMat.color.setScalar(1 + blink * 0.6)
    })
    actors.list[target].anim('idle', 0.2)
    drop(flash)
    fly.removeFromParent()
    cardMat.dispose()
    perch.visible = true
    fx.burst(home(), '#3b4a52', few(4), {speed: 0.6, up: 0.5, life: 0.35, size: 0.12, dust: true})
    ctx.follow(actors.pos(seat), 0.75)
  }

  // ═════════ 解签先生：签筒摇三下，一根签跳出来停在半空亮一下 ═════════
  const shaftGeo = bin.add(new THREE.BoxGeometry(0.035, 0.46, 0.012))
  const shaftMat = bin.add(new THREE.MeshStandardMaterial({color: '#e2cc92', roughness: 0.6}))
  const tipGeo = bin.add(new THREE.BoxGeometry(0.037, 0.08, 0.014))
  tipGeo.translate(0, 0.2, 0)
  const tipMat = bin.add(new THREE.MeshStandardMaterial({color: '#b8322a', roughness: 0.5}))
  async function oracle(seat: number): Promise<void> {
    const w = actors.gearOf(seat)
    const tube = w?.bits.tube
    await lift(w, 1, ms(200))
    let knock = 0
    await tweens.add(ms(620), k => {
      if (w) w.shake = Math.sin(k * TAU * 3) * 0.3 * (1 - smooth(0.85, 1, k))
      if (k * 3 > knock + 0.75) {
        knock++
        const top = at(tube, actors.chest(seat)).addScaledVector(UP, 0.3)
        fx.burst(top, '#d8b878', 2, {speed: 0.6, up: 0.6, life: 0.3, size: 0.1, dust: true})
      }
    })
    if (w) w.shake = 0
    const stick = new THREE.Group()
    stick.add(new THREE.Mesh(shaftGeo, shaftMat), new THREE.Mesh(tipGeo, tipMat))
    const from = at(tube, actors.chest(seat)).addScaledVector(UP, 0.3)
    const c = toCam(from)
    const apex = actors.head(seat).addScaledVector(UP, 0.45).addScaledVector(c, 0.35)
    stick.position.copy(from)
    stick.scale.setScalar(0.4)
    group.add(stick)
    const spinQ = new THREE.Quaternion()
    await tweens.add(ms(420), k => {
      const e = easeOut(k)
      stick.position.lerpVectors(from, apex, e)
      stick.position.y += Math.sin(Math.PI * k) * 0.25
      stick.scale.setScalar(lerp(0.4, 1, e))
      // 翻两圈，越转越慢，最后立正面对镜头
      spinQ.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (1 - e) * TAU * 2)
      stick.quaternion.copy(camera.quaternion).multiply(spinQ)
    })
    const halo = glow('#ffd98a', 0.2)
    halo.position.copy(apex)
    fx.burst(apex, '#ffd98a', few(12), {speed: 1.6, up: 1, life: 0.7, size: 0.16})
    void lift(w, 0, ms(300))
    await tweens.add(ms(440), k => {
      stick.quaternion.copy(camera.quaternion)
      stick.position.y = apex.y + Math.sin(k * TAU) * 0.03
      halo.scale.setScalar(0.2 + backOut(clamp(k / 0.4), 1.6) * 1.2)
      halo.material.opacity = Math.sin(Math.PI * k) * 0.95
      shaftMat.emissive.setRGB(0.55, 0.42, 0.18).multiplyScalar(Math.sin(Math.PI * k))
    })
    drop(halo)
    await tweens.add(ms(220), k => {
      stick.scale.setScalar(Math.max(0.001, 1 - easeIn(k)))
    })
    shaftMat.emissive.setRGB(0, 0, 0)
    stick.removeFromParent()
  }

  return {keeper, ball, carpenter, doctor, cormorant, oracle}
}
