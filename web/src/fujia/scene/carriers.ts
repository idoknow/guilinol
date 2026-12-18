/**
 * 送人去别的格子的「载具」：折纸鹤驮着飞、红鲤鱼一跃、月亮门穿过去、地上开洞掉进芦笛岩、
 * 象鼻喷泉把人顶上天、一阵雾卷走。每个都是：出场 → 人上去 → 赶路（镜头跟）→ 放下 → 退场。
 */
import * as THREE from 'three'
import type {Carrier} from '../cards'
import type {Actors} from './actors'
import type {Fx} from './fx'
import {WATER_Y} from './layout'
import {type Bin, type Tweens, backOut, clamp, easeIn, easeInOut, easeOut, lerp} from './util'

export interface CarriersCtx {
  tweens: Tweens
  fx: Fx
  bin: Bin
  group: THREE.Group
  actors: Actors
  follow(p: THREE.Vector3 | null, near?: number): void
}

function tri(pts: number[][], tris: number[][]): THREE.BufferGeometry {
  const pos: number[] = []
  for (const t of tris) for (const i of t) pos.push(...pts[i])
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 二次贝塞尔 */
function bez(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = 1 - t
  return out.set(
    u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    u * u * a.z + 2 * u * t * c.z + t * t * b.z,
  )
}

export function createCarriers(ctx: CarriersCtx) {
  const {tweens, fx, bin, group, actors} = ctx
  const paper = bin.add(
    new THREE.MeshStandardMaterial({color: 0xf7f2e6, roughness: 0.82, flatShading: true, side: THREE.DoubleSide}),
  )

  // ── 纸鹤 ──
  const craneBody = bin.add(
    tri(
      [
        [0, 0.1, 1.3],
        [0, 0.1, -1.3],
        [-0.55, 0.45, 0],
        [0.55, 0.45, 0],
        [0, -0.55, 0],
        [0, 0.05, 1.1],
        [0, 2.3, 2.7],
        [0, 2.0, 3.25],
        [0, 0.05, -1.1],
        [0, 2.0, -2.9],
      ],
      [
        [0, 2, 4],
        [0, 4, 3],
        [1, 4, 2],
        [1, 3, 4],
        [0, 3, 2],
        [1, 2, 3],
        [5, 6, 0],
        [6, 7, 5],
        [8, 1, 9],
      ],
    ),
  )
  const wingGeo = bin.add(
    tri(
      [
        [0, 0.4, 0.95],
        [0, 0.4, -0.95],
        [3.7, 1.0, -0.5],
        [1.6, 0.6, 0.3],
      ],
      [
        [0, 3, 1],
        [3, 2, 1],
      ],
    ),
  )
  const craneRed = bin.add(new THREE.MeshStandardMaterial({color: 0xb8322a, roughness: 0.6, side: THREE.DoubleSide}))
  function makeCrane(): {g: THREE.Group; l: THREE.Mesh; r: THREE.Mesh} {
    const g = new THREE.Group()
    const body = new THREE.Mesh(craneBody, paper)
    const l = new THREE.Mesh(wingGeo, paper),
      r = new THREE.Mesh(wingGeo, paper)
    r.scale.x = -1
    const dot = new THREE.Mesh(bin.add(new THREE.CircleGeometry(0.22, 16)), craneRed)
    dot.position.set(0, 2.42, 2.72)
    dot.rotation.x = -0.6
    for (const m of [body, l, r]) m.castShadow = true
    g.add(body, l, r, dot)
    g.scale.setScalar(1.5)
    group.add(g)
    return {g, l, r}
  }

  // ── 红鲤鱼 ──
  const carpRed = bin.add(new THREE.MeshStandardMaterial({color: 0xd2462e, roughness: 0.38, metalness: 0.1}))
  const carpGold = bin.add(
    new THREE.MeshStandardMaterial({color: 0xe6a23c, roughness: 0.3, metalness: 0.5, side: THREE.DoubleSide}),
  )
  const carpBodyGeo = bin.add(new THREE.SphereGeometry(1, 24, 16))
  carpBodyGeo.scale(0.75, 0.82, 2.1)
  const tailGeo = bin.add(
    tri(
      [
        [0, 0, -1.8],
        [0, 1.3, -3.4],
        [0, 0.1, -2.7],
        [0, -1.1, -3.3],
      ],
      [
        [0, 1, 2],
        [0, 2, 3],
      ],
    ),
  )
  const finGeo = bin.add(
    tri(
      [
        [0, 0.7, 0.9],
        [0, 1.55, -0.2],
        [0, 0.75, -1.2],
      ],
      [[0, 1, 2]],
    ),
  )
  const eyeGeo = bin.add(new THREE.SphereGeometry(0.13, 10, 8))
  const eyeMat = bin.add(new THREE.MeshStandardMaterial({color: 0x15110e, roughness: 0.2}))
  function makeCarp(): THREE.Group {
    const g = new THREE.Group()
    const body = new THREE.Mesh(carpBodyGeo, carpRed)
    const tail = new THREE.Mesh(tailGeo, carpGold)
    tail.name = 'tail'
    const fin = new THREE.Mesh(finGeo, carpGold)
    const e1 = new THREE.Mesh(eyeGeo, eyeMat),
      e2 = new THREE.Mesh(eyeGeo, eyeMat)
    e1.position.set(0.5, 0.2, 1.5)
    e2.position.set(-0.5, 0.2, 1.5)
    for (const m of [body, tail, fin]) m.castShadow = true
    g.add(body, tail, fin, e1, e2)
    g.scale.setScalar(1.45)
    group.add(g)
    return g
  }

  // ── 月亮门 ──
  const gateGeo = bin.add(new THREE.TorusGeometry(1.6, 0.17, 12, 48))
  const gateMat = bin.add(
    new THREE.MeshStandardMaterial({color: 0xe8c77a, metalness: 0.7, roughness: 0.3, emissive: 0x6a4a14}),
  )
  const moonGeo = bin.add(new THREE.CircleGeometry(1.48, 48))
  function makeGate(): {g: THREE.Group; moon: THREE.MeshBasicMaterial} {
    const g = new THREE.Group()
    const moon = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1, 0.93, 0.74).multiplyScalar(1.6),
      transparent: true,
      opacity: 0.9,
      toneMapped: false,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const ring = new THREE.Mesh(gateGeo, gateMat)
    const disc = new THREE.Mesh(moonGeo, moon)
    g.add(ring, disc)
    group.add(g)
    return {g, moon}
  }

  // ── 地洞 ──
  const holeGeo = bin.add(new THREE.CircleGeometry(1.35, 40))
  holeGeo.rotateX(-Math.PI / 2)
  const holeMat = bin.add(new THREE.MeshBasicMaterial({color: 0x0a0807}))
  const rimGeo = bin.add(new THREE.TorusGeometry(1.42, 0.22, 6, 28))
  rimGeo.rotateX(Math.PI / 2)
  rimGeo.scale(1, 0.5, 1)
  const rimMat = bin.add(new THREE.MeshStandardMaterial({color: 0x6d655b, roughness: 0.9, flatShading: true}))
  function makeHole(at: THREE.Vector3): THREE.Group {
    const g = new THREE.Group()
    const hole = new THREE.Mesh(holeGeo, holeMat)
    hole.position.y = 0.03
    const rim = new THREE.Mesh(rimGeo, rimMat)
    rim.castShadow = true
    g.add(hole, rim)
    g.position.copy(at)
    g.scale.setScalar(0.001)
    group.add(g)
    return g
  }

  // ── 水柱 ──
  const jetGeo = bin.add(new THREE.CylinderGeometry(0.55, 0.95, 1, 18, 1, true))
  jetGeo.translate(0, 0.5, 0)
  const jetMat = bin.add(
    new THREE.MeshStandardMaterial({
      color: 0xd7eff0,
      roughness: 0.1,
      metalness: 0.1,
      transparent: true,
      opacity: 0.72,
      emissive: 0x24494c,
    }),
  )

  // ── 云朵（腾云、头顶小雨云共用） ──
  const puffGeo = bin.add(new THREE.SphereGeometry(1, 14, 10))
  const cloudMat = bin.add(new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 1, flatShading: true}))
  const rainCloudMat = bin.add(new THREE.MeshStandardMaterial({color: 0x8a96a3, roughness: 1, flatShading: true}))
  function makeCloud(dark = false): THREE.Group {
    const g = new THREE.Group()
    const parts: [number, number, number, number][] = [
      [0, 0, 0, 1.1],
      [1.0, -0.15, 0.2, 0.8],
      [-1.0, -0.12, -0.1, 0.85],
      [0.4, 0.45, -0.2, 0.75],
      [-0.5, 0.35, 0.3, 0.7],
      [1.7, -0.3, -0.1, 0.5],
      [-1.7, -0.28, 0.1, 0.55],
    ]
    for (const [x, y, z, s] of parts) {
      const m = new THREE.Mesh(puffGeo, dark ? rainCloudMat : cloudMat)
      m.position.set(x, y, z)
      m.scale.set(s, s * 0.78, s)
      g.add(m)
    }
    group.add(g)
    return g
  }

  const drop = (o: THREE.Object3D) => {
    group.remove(o)
  }

  const tmp = new THREE.Vector3(),
    tan = new THREE.Vector3()

  // ───────── 纸鹤 ─────────
  async function crane(seat: number, tile: number): Promise<void> {
    const a = actors.list[seat]
    const p0 = a.root.position.clone()
    const dest = actors.slotOf(tile, seat)
    const {g, l, r} = makeCrane()
    const flap = (t: number, amp = 0.7) => {
      l.rotation.z = Math.sin(t) * amp
      r.rotation.z = -Math.sin(t) * amp
    }
    // 从身后远处飞来，落到脚边
    const back = new THREE.Vector3(Math.sin(a.root.rotation.y), 0, Math.cos(a.root.rotation.y))
    const from = p0
      .clone()
      .addScaledVector(back, -26)
      .setY(p0.y + 16)
    const perch = p0
      .clone()
      .addScaledVector(back, 1.2)
      .setY(p0.y + 0.4)
    ctx.follow(perch, 0.8)
    a.anim('wave')
    await tweens.add(1000, k => {
      const e = easeOut(k)
      g.position.lerpVectors(from, perch, e)
      g.position.y += Math.sin(Math.PI * e) * 3
      g.lookAt(perch.x, g.position.y - (1 - e) * 3, perch.z + 0.001)
      flap(k * 22, 0.8 * (1 - e * 0.6))
    })
    // 跳上背
    a.anim('air', 0.05)
    const seatOff = new THREE.Vector3(0, 1.1, -0.2)
    const ride = () => tmp.copy(seatOff).applyQuaternion(g.quaternion).multiplyScalar(1.5).add(g.position)
    const a0 = a.root.position.clone()
    await tweens.add(360, k => {
      a.root.position.lerpVectors(a0, ride(), k)
      a.root.position.y += Math.sin(Math.PI * k) * 1.4
    })
    a.anim('wave', 0.1)
    // 飞：拱起来，最高 24
    const mid = p0.clone().lerp(dest, 0.5)
    mid.y = Math.max(p0.y, dest.y) + 18 + p0.distanceTo(dest) * 0.12
    const ms = clamp(1800 + p0.distanceTo(dest) * 14, 2000, 3600)
    const land = dest.clone().setY(dest.y + 0.4)
    ctx.follow(a.root.position)
    let trail = 0
    await tweens.add(ms, k => {
      const t = easeInOut(k)
      bez(perch, mid, land, t, g.position)
      bez(perch, mid, land, Math.min(1, t + 0.01), tan)
      tan.sub(g.position)
      if (tan.lengthSq() > 1e-6) g.lookAt(g.position.clone().add(tan))
      g.rotateZ(Math.sin(k * 9) * 0.12)
      flap(k * 34, 0.6)
      a.root.position.copy(ride())
      a.root.rotation.y = g.rotation.y
      if (k * 40 > trail) {
        trail++
        fx.burst(g.position.clone(), '#fff8e8', 2, {speed: 0.6, up: 0, life: 0.9, size: 0.35, dust: true, grav: 0})
      }
    })
    // 放下
    const a1 = a.root.position.clone()
    actors.place(seat, tile)
    a.anim('air', 0.05)
    await tweens.add(380, k => {
      a.root.position.lerpVectors(a1, dest, k)
      a.root.position.y += Math.sin(Math.PI * k) * 1.2
    })
    a.anim('idle')
    fx.burst(dest, '#efe4cc', 16, {speed: 2.6, up: 0.8, life: 0.7, size: 0.45, dust: true, grav: 2})
    // 鹤飞走
    const go = g.position.clone(),
      away = go
        .clone()
        .addScaledVector(back, 30)
        .setY(go.y + 24)
    void tweens
      .add(1400, k => {
        g.position.lerpVectors(go, away, easeIn(k))
        g.lookAt(away)
        flap(k * 30, 0.8)
        g.scale.setScalar(1.5 * (1 - smoothEnd(k)))
      })
      .then(() => drop(g))
    ctx.follow(null)
  }
  const smoothEnd = (k: number) => clamp((k - 0.6) / 0.4) ** 2

  // ───────── 红鲤鱼 ─────────
  async function carp(seat: number, tile: number): Promise<void> {
    const a = actors.list[seat]
    const p0 = a.root.position.clone()
    const dest = actors.slotOf(tile, seat)
    const c = makeCarp()
    const tail = c.getObjectByName('tail')
    const dir = new THREE.Vector3(dest.x - p0.x, 0, dest.z - p0.z).normalize()
    // 脚下开一圈水，鲤鱼从下面顶上来
    ctx.follow(p0, 0.8)
    fx.burst(p0.clone().setY(p0.y + 0.1), '#d9f0ee', 30, {speed: 3.4, up: 3.2, life: 0.9, size: 0.34, dust: true})
    const under = p0.clone().setY(p0.y - 3)
    c.position.copy(under)
    c.lookAt(under.clone().add(dir))
    c.rotateX(-1.1)
    a.anim('air', 0.05)
    await tweens.add(520, k => {
      const e = backOut(k, 1.2)
      c.position.y = lerp(p0.y - 3, p0.y + 0.6, e)
      a.root.position.y = p0.y + Math.max(0, c.position.y - p0.y + 1.5 * 1.1)
      if (tail) tail.rotation.y = Math.sin(k * 30) * 0.4
    })
    a.anim('wave', 0.1)
    // 一跃：大弧线，鱼身跟着弧线俯仰
    const mid = p0.clone().lerp(dest, 0.5)
    mid.y = Math.max(p0.y, dest.y) + 16 + p0.distanceTo(dest) * 0.1
    const end = dest.clone().setY(WATER_Y - 2)
    const ms = clamp(1500 + p0.distanceTo(dest) * 12, 1800, 3200)
    ctx.follow(a.root.position)
    const start = c.position.clone()
    await tweens.add(ms, k => {
      const t = easeInOut(k)
      bez(start, mid, end, t, c.position)
      bez(start, mid, end, Math.min(1, t + 0.01), tan)
      tan.sub(c.position)
      if (tan.lengthSq() > 1e-6) c.lookAt(c.position.clone().add(tan))
      c.rotateZ(Math.sin(k * 7) * 0.15)
      if (tail) tail.rotation.y = Math.sin(k * 40) * 0.5
      tmp.set(0, 1.15, 0).applyQuaternion(c.quaternion).multiplyScalar(1.45).add(c.position)
      a.root.position.copy(tmp)
      a.root.rotation.y = Math.atan2(tan.x, tan.z)
      if (t > 0.88 && a.root.position.y < dest.y + 0.2) a.root.position.y = dest.y
    })
    // 鱼钻进水里，人落到竹筏上
    actors.place(seat, tile)
    fx.burst(dest.clone().setY(WATER_Y + 0.1), '#e6f6f4', 44, {speed: 5, up: 5, life: 1.1, size: 0.42, dust: true})
    fx.burst(dest.clone().setY(WATER_Y + 0.5), '#ffd27a', 16, {speed: 3, up: 4, life: 0.9, size: 0.24})
    drop(c)
    const a1 = a.root.position.clone()
    await tweens.add(260, k => a.root.position.lerpVectors(a1, dest, easeOut(k)))
    a.anim('idle')
    ctx.follow(null)
  }

  // ───────── 月亮门 ─────────
  async function portal(seat: number, tile: number): Promise<void> {
    const a = actors.list[seat]
    const p0 = a.root.position.clone()
    const dest = actors.slotOf(tile, seat)
    const fwd = new THREE.Vector3(Math.sin(a.root.rotation.y), 0, Math.cos(a.root.rotation.y))
    const gateAt = p0
      .clone()
      .addScaledVector(fwd, 2.4)
      .setY(p0.y + 1.7)
    const gA = makeGate()
    gA.g.position.copy(gateAt)
    gA.g.lookAt(p0.clone().setY(gateAt.y))
    ctx.follow(gateAt, 0.75)
    await tweens.add(620, k => {
      gA.g.scale.setScalar(Math.max(0.001, backOut(k)))
      gA.g.rotation.z = (1 - k) * 3
    })
    fx.burst(gateAt, '#fff1c8', 26, {speed: 3, up: 1, life: 0.9, size: 0.3})
    // 走进去，越走越小
    a.anim('walk', 0.12)
    const a0 = a.root.position.clone()
    const into = gateAt.clone().setY(p0.y)
    await tweens.add(900, k => {
      a.root.position.lerpVectors(a0, into, easeIn(k))
      a.root.scale.setScalar(Math.max(0.001, 1 - smoothEnd(k) * 1))
      gA.moon.opacity = 0.9 + Math.sin(k * 20) * 0.08
    })
    a.root.visible = false
    void tweens
      .add(420, k => gA.g.scale.setScalar(Math.max(0.001, 1 - easeIn(k))))
      .then(() => {
        drop(gA.g)
        gA.moon.dispose()
      })
    // 对面开一道门
    const fwd2 = new THREE.Vector3(Math.sin(actors.routeYaw(tile)), 0, Math.cos(actors.routeYaw(tile)))
    const gateB = dest
      .clone()
      .addScaledVector(fwd2, -2.2)
      .setY(dest.y + 1.7)
    ctx.follow(gateB, 0.75)
    await tweens.wait(700)
    const gB = makeGate()
    gB.g.position.copy(gateB)
    gB.g.lookAt(dest.clone().setY(gateB.y))
    await tweens.add(520, k => gB.g.scale.setScalar(Math.max(0.001, backOut(k))))
    actors.place(seat, tile)
    a.root.visible = true
    a.root.rotation.y = actors.routeYaw(tile)
    const out0 = gateB.clone().setY(dest.y)
    await tweens.add(800, k => {
      a.root.position.lerpVectors(out0, dest, easeOut(k))
      a.root.scale.setScalar(Math.max(0.001, easeOut(Math.min(1, k * 1.6))))
    })
    a.root.scale.setScalar(1)
    a.anim('wave', 0.15)
    fx.burst(gateB, '#fff1c8', 30, {speed: 3.2, up: 1.5, life: 1, size: 0.3})
    void tweens
      .add(420, k => gB.g.scale.setScalar(Math.max(0.001, 1 - easeIn(k))), 300)
      .then(() => {
        drop(gB.g)
        gB.moon.dispose()
      })
    await tweens.wait(700)
    a.anim('idle')
    ctx.follow(null)
  }

  // ───────── 地洞 → 芦笛岩 ─────────
  const caveCols = ['#d65ca0', '#50bec8', '#f0be50', '#8a7cf0']
  async function cave(seat: number, tile: number): Promise<void> {
    const a = actors.list[seat]
    const p0 = a.root.position.clone()
    const dest = actors.slotOf(tile, seat)
    ctx.follow(p0, 0.75)
    const h1 = makeHole(p0)
    await tweens.add(420, k => h1.scale.setScalar(Math.max(0.001, backOut(k, 1.3))))
    // 原地踩空：先愣一下，再掉下去
    a.anim('air', 0.05)
    await tweens.add(260, k => {
      a.body.rotation.z = Math.sin(k * 30) * 0.08
    })
    await tweens.add(520, k => {
      a.root.position.y = p0.y - easeIn(k) * 3.2
      a.root.rotation.y += 0.25
      a.root.scale.setScalar(Math.max(0.001, 1 - easeIn(k) * 0.6))
    })
    a.root.visible = false
    a.body.rotation.z = 0
    void tweens.add(380, k => h1.scale.setScalar(Math.max(0.001, 1 - easeIn(k)))).then(() => drop(h1))
    ctx.follow(dest, 0.75)
    await tweens.wait(800)
    const h2 = makeHole(dest)
    await tweens.add(380, k => h2.scale.setScalar(Math.max(0.001, backOut(k, 1.3))))
    for (let i = 0; i < 4; i++)
      fx.burst(dest.clone().setY(dest.y + 0.4), caveCols[i], 14, {speed: 3.6, up: 6, life: 1.2, size: 0.34})
    actors.place(seat, tile)
    a.root.visible = true
    a.root.scale.setScalar(1)
    a.root.rotation.y = actors.routeYaw(tile)
    await tweens.add(620, k => {
      const e = backOut(k, 2)
      a.root.position.copy(dest)
      a.root.position.y = dest.y - 2.6 + e * 2.6 + Math.sin(Math.PI * Math.min(1, k * 1.3)) * 1.8
    })
    a.root.position.copy(dest)
    a.anim('idle')
    void tweens.add(420, k => h2.scale.setScalar(Math.max(0.001, 1 - easeIn(k))), 300).then(() => drop(h2))
    void actors.spin(seat, 1.5, 800)
    ctx.follow(null)
  }

  // ───────── 雾卷 ─────────
  async function swirl(seat: number, tile: number): Promise<void> {
    const a = actors.list[seat]
    const p0 = a.root.position.clone()
    const dest = actors.slotOf(tile, seat)
    ctx.follow(p0, 0.85)
    fx.swirl(p0)
    a.anim('air', 0.05)
    await tweens.add(560, k => {
      const e = easeIn(k)
      a.root.scale.setScalar(Math.max(0.001, 1 - e))
      a.root.position.y = p0.y + e * 3
      a.root.rotation.y += 0.35
    })
    a.root.visible = false
    ctx.follow(dest, 0.85)
    await tweens.wait(800)
    actors.place(seat, tile)
    a.root.visible = true
    fx.swirl(dest)
    await tweens.add(600, k => {
      a.root.scale.setScalar(Math.max(0.001, backOut(k, 1.4)))
      a.root.position.copy(dest)
      a.root.position.y = dest.y + (1 - easeOut(k)) * 3
      a.root.rotation.y = actors.routeYaw(tile) - (1 - k) * 4
    })
    a.root.scale.setScalar(1)
    a.anim('idle')
    ctx.follow(null)
  }

  // ───────── 象鼻喷泉：水柱把人顶上天，一口气飞过几格 ─────────
  async function jet(seat: number, tile: number): Promise<void> {
    const a = actors.list[seat]
    const p0 = a.root.position.clone()
    const dest = actors.slotOf(tile, seat)
    const col = new THREE.Mesh(jetGeo, jetMat)
    col.position.copy(p0)
    col.scale.set(1, 0.001, 1)
    group.add(col)
    ctx.follow(p0, 0.9)
    a.anim('air', 0.05)
    const top = 9
    let spray = 0
    await tweens.add(900, k => {
      const e = easeOut(k)
      col.scale.y = Math.max(0.001, e * top)
      a.root.position.y = p0.y + e * top
      a.body.rotation.z = Math.sin(k * 24) * 0.12
      if (k * 18 > spray) {
        spray++
        fx.burst(p0.clone().setY(p0.y + e * top), '#e9f7f7', 6, {speed: 3, up: 2, life: 0.8, size: 0.32, dust: true})
      }
    })
    a.body.rotation.z = 0
    a.anim('wave', 0.1)
    const lift = a.root.position.clone()
    const mid = lift.clone().lerp(dest, 0.5)
    mid.y = lift.y + 8
    ctx.follow(a.root.position)
    void tweens
      .add(600, k => {
        col.scale.y = Math.max(0.001, top * (1 - easeIn(k)))
      })
      .then(() => drop(col))
    const ms = clamp(1200 + lift.distanceTo(dest) * 18, 1600, 3000)
    let spins = 0
    await tweens.add(ms, k => {
      bez(lift, mid, dest, k, a.root.position)
      a.root.rotation.y = lerp(a.root.rotation.y, Math.atan2(dest.x - lift.x, dest.z - lift.z), 0.08)
      if (k * 24 > spins) {
        spins++
        fx.burst(a.root.position.clone(), '#e9f7f7', 2, {speed: 0.5, up: -1, life: 0.7, size: 0.26, dust: true})
      }
    })
    actors.place(seat, tile)
    fx.burst(dest, '#e9f7f7', 34, {speed: 4, up: 3, life: 1, size: 0.4, dust: true})
    a.anim('idle', 0.1)
    await tweens.add(300, k => {
      const s = 1 - Math.sin(k * Math.PI) * 0.25
      a.body.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s))
    })
    a.body.scale.set(1, 1, 1)
    ctx.follow(null)
  }

  /** 头顶跟着一朵小雨云，ms 后散掉 */
  function rainCloud(seat: number, ms: number): void {
    const cl = makeCloud(true)
    cl.scale.setScalar(0.001)
    let drip = 0
    void tweens
      .add(ms, k => {
        const h = actors.head(seat)
        cl.position.set(h.x, h.y + 2.6 + Math.sin(k * 12) * 0.1, h.z)
        const grow = Math.min(1, k * 6) * (1 - clamp((k - 0.85) / 0.15))
        cl.scale.setScalar(Math.max(0.001, grow * 0.9))
        if (k * ms * 0.03 > drip) {
          drip++
          fx.burst(cl.position.clone().setY(cl.position.y - 0.6), '#7fa7c9', 3, {
            speed: 0.4,
            up: -5,
            life: 0.5,
            size: 0.18,
            dust: true,
            grav: 12,
          })
        }
      })
      .then(() => drop(cl))
  }

  const by: Record<Carrier, (seat: number, tile: number) => Promise<void>> = {crane, carp, portal, cave, swirl}
  return {
    warp: (seat: number, tile: number, c: Carrier) => by[c](seat, tile),
    jet,
    rainCloud,
    makeCloud,
  }
}

export type Carriers = ReturnType<typeof createCarriers>
