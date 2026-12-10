/**
 * 连片点灯和旺季：
 * - groupLit：一片地凑齐，每块地前立一根红漆灯杆，一块接一块亮灯，杆与杆之间牵起悬链灯笼串，最后整片闪一下金光、盖一圈朱印。
 *   灯串常驻，任一块换了主人就撤。
 * - setSeason：旺季地块前挂一串小彩旗，头顶缓缓飘几片桂花瓣。
 */
import * as THREE from 'three'
import type {Fx} from './fx'
import {LOT_POS, TILE_POS, WATER_Y, heightAt, isWaterAt} from './layout'
import type {Pieces} from './pieces'
import {type Bin, type Tweens, backOut, clamp, easeIn, easeInOut, easeOut, lerp, must, rng, smooth} from './util'

export interface FestoonCtx {
  tweens: Tweens
  fx: Fx
  bin: Bin
  pieces: Pieces
  follow(p: THREE.Vector3 | null, near?: number): void
  calm: boolean
  /** 当前画质档 0–4（运行中会往下掉） */
  tier(): number
  /** 夜色 0–1 */
  night(): number
}

const POLE_H = 4.4
/** 灯笼：日里是红纸，夜里透出暖光（超过 1 给泛光） */
const DIM = new THREE.Color('#4a1810')
const DAY = new THREE.Color('#e2583a')
const GLOW = new THREE.Color('#ffb45e')
/** 窗格常亮几成 */
const LIT_REST = 0.45
/** 彩旗：朱、金、米白、青玉轮着挂 */
const PENNANT = ['#c8402c', '#d9a441', '#efe4cc', '#5f9a8a']

const ground = (x: number, z: number) => Math.max(heightAt(x, z), isWaterAt(x, z) ? WATER_Y : -9)

/** 地块朝路的方向 d、沿路的方向 side */
function frame(tile: number): {lot: THREE.Vector3; d: THREE.Vector3; side: THREE.Vector3} {
  const lot = LOT_POS[tile],
    tp = TILE_POS[tile]
  const d = new THREE.Vector3(tp.x - lot.x, 0, tp.z - lot.z).normalize()
  return {lot, d, side: new THREE.Vector3(-d.z, 0, d.x)}
}

interface Lamp {
  /** 本盏灯在实例里的序号 */
  i: number
  /** 挂点 */
  at: THREE.Vector3
  size: number
  /** 点亮程度 0–1（亮之前先缩着，不悬在半空） */
  on: number
  /** 收起：0 时缩没 */
  vis: number
  ph: number
}

interface Chain {
  key: string
  tiles: number[]
  /** 点灯时各块的主人：之后任一块换主就撤 */
  owners: number[]
  group: THREE.Group
  posts: THREE.Group[]
  ropes: THREE.Mesh[]
  lamps: Lamp[]
  inst: THREE.InstancedMesh
  /** 整串额外亮度（最后金光一闪） */
  flare: number
  gone: boolean
}

interface Bunting {
  tile: number
  group: THREE.Group
  rope: THREE.Mesh
  flags: THREE.Mesh
  petals: {a: number; r: number; y: number; ph: number; s: number}[]
  lot: THREE.Vector3
  top: number
  base: number
  gone: boolean
}

export function createFestoon(ctx: FestoonCtx) {
  const {tweens, fx, bin, pieces} = ctx
  const group = new THREE.Group()
  group.name = 'festoon'
  const r = rng(213)

  // ── 共用零件 ──
  const poleGeo = bin.add(new THREE.CylinderGeometry(0.06, 0.085, POLE_H, 7))
  poleGeo.translate(0, POLE_H / 2, 0)
  const poleMat = bin.add(new THREE.MeshStandardMaterial({color: '#8a2a1c', roughness: 0.45, metalness: 0.05}))
  const capGeo = bin.add(new THREE.ConeGeometry(0.16, 0.3, 8))
  const goldMat = bin.add(new THREE.MeshStandardMaterial({color: '#caa04a', roughness: 0.35, metalness: 0.8}))
  const armGeo = bin.add(new THREE.BoxGeometry(0.06, 0.06, 0.9))
  armGeo.translate(0, 0, 0.45)
  const ropeMat = bin.add(new THREE.MeshStandardMaterial({color: '#4a2416', roughness: 0.9}))
  const lampGeo = bin.add(lanternGeo())
  const lampMat = bin.add(new THREE.MeshBasicMaterial({vertexColors: true}))
  const bambooGeo = bin.add(new THREE.CylinderGeometry(0.035, 0.05, 2.8, 5))
  bambooGeo.translate(0, 1.4, 0)
  const bambooMat = bin.add(new THREE.MeshStandardMaterial({color: '#a99359', roughness: 0.8}))
  const sealTex = bin.add(sealRing())
  const flagTime = {value: 0}
  const flagMat = bin.add(pennantMaterial(flagTime))

  // ═════════ 连片灯串 ═════════
  const chains: Chain[] = []
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    sv = new THREE.Vector3(),
    pv = new THREE.Vector3(),
    tc = new THREE.Color(),
    lampCol = new THREE.Color()
  const Z = new THREE.Vector3(0, 0, 1)

  function postSpot(tile: number): {base: THREE.Vector3; d: THREE.Vector3} {
    const {lot, d, side} = frame(tile)
    const p = lot.clone().addScaledVector(side, -1.9).addScaledVector(d, 2.2)
    p.y = ground(p.x, p.z)
    return {base: p, d}
  }

  /** 悬链：两头挂点之间往下垂，垂到离地 1.3 为止；中间撞山就拱起来 */
  function sagCurve(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3[] {
    const span = Math.hypot(b.x - a.x, b.z - a.z)
    let sag = Math.min(span * 0.12, 2.2)
    for (let k = 1; k < 10; k++) {
      const t = k / 10
      const x = lerp(a.x, b.x, t),
        z = lerp(a.z, b.z, t)
      const room = lerp(a.y, b.y, t) - ground(x, z) - 1.3
      sag = Math.min(sag, room / (4 * t * (1 - t)))
    }
    sag = Math.max(sag, -3)
    return Array.from({length: 25}, (_, k) => {
      const t = k / 24
      return new THREE.Vector3(lerp(a.x, b.x, t), lerp(a.y, b.y, t) - sag * 4 * t * (1 - t), lerp(a.z, b.z, t))
    })
  }

  function lampColor(l: Lamp, night: number, flare: number): THREE.Color {
    lampCol.copy(DAY).lerp(GLOW, night)
    const hot = (1 + night * 1.4) * (1 + flare * 1.2)
    return tc.copy(DIM).lerp(lampCol.multiplyScalar(hot), l.on)
  }

  function paintLamps(c: Chain, time: number, sway: boolean): void {
    const night = ctx.night()
    for (const l of c.lamps) {
      const swing = sway ? Math.sin(time * 1.4 + l.ph) * 0.07 : 0
      q.setFromAxisAngle(Z, swing)
      // 绕挂点摆：灯身在挂点下方
      const s = l.size * Math.max(0.001, backOut(clamp(l.on * 2.5), 2) * l.vis)
      pv.set(0, -s * 1.5, 0)
        .applyQuaternion(q)
        .add(l.at)
      sv.set(s, s, s)
      m4.compose(pv, q, sv)
      c.inst.setMatrixAt(l.i, m4)
      c.inst.setColorAt(l.i, lampColor(l, night, c.flare))
    }
    c.inst.instanceMatrix.needsUpdate = true
    if (c.inst.instanceColor) c.inst.instanceColor.needsUpdate = true
  }

  function dropChain(c: Chain): void {
    const i = chains.indexOf(c)
    if (i >= 0) chains.splice(i, 1)
    c.group.removeFromParent()
    for (const rope of c.ropes) rope.geometry.dispose()
    c.inst.dispose()
  }

  /** 撤灯串：灯一盏盏灭，杆子收回去 */
  function unlit(c: Chain, ms = 600): void {
    if (c.gone) return
    c.gone = true
    for (const t of c.tiles) {
      const h = pieces.houses.get(t)
      if (h) {
        const v0 = h.lit.value,
          rest = h.level >= 4 ? 0.5 : 0
        void tweens.add(ms, k => {
          h.lit.value = lerp(v0, rest, k)
        })
      }
    }
    const on0 = c.lamps.map(l => l.on)
    void tweens
      .add(ms, k => {
        c.lamps.forEach((l, j) => {
          l.on = on0[j] * (1 - smooth(j / c.lamps.length / 2, 0.5 + j / c.lamps.length / 2, k))
        })
        const s = 1 - easeIn(smooth(0.4, 1, k))
        for (const p of c.posts) p.scale.set(1, Math.max(0.001, s), 1)
        for (const l of c.lamps) l.vis = 1 - smooth(0.35, 0.8, k)
        for (const rope of c.ropes) rope.visible = k < 0.6
      })
      .then(() => dropChain(c))
  }

  async function groupLit(tiles: readonly number[], _seat: number): Promise<void> {
    const list = [...tiles]
    if (!list.length) return
    const key = [...list].sort((a, b) => a - b).join(',')
    for (const c of [...chains]) if (c.key === key || c.tiles.some(t => list.includes(t))) unlit(c, 260)

    const g = new THREE.Group()
    group.add(g)
    const spots = list.map(postSpot)
    const tops: THREE.Vector3[] = []
    const posts = spots.map(({base, d}) => {
      const p = new THREE.Group()
      p.position.copy(base)
      p.rotation.y = Math.atan2(d.x, d.z)
      const pole = new THREE.Mesh(poleGeo, poleMat)
      pole.castShadow = true
      const cap = new THREE.Mesh(capGeo, goldMat)
      cap.position.y = POLE_H + 0.12
      const arm = new THREE.Mesh(armGeo, poleMat)
      arm.position.y = POLE_H - 0.35
      p.add(pole, cap, arm)
      p.scale.set(1, 0.001, 1)
      g.add(p)
      tops.push(base.clone().setY(base.y + POLE_H - 0.12))
      return p
    })

    // 灯：杆头一盏大的，绳上每 1.6 挂一盏小的
    const lamps: Lamp[] = []
    const gap = ctx.tier() >= 3 ? 2.4 : 1.6
    const postLamp = spots.map(({base, d}) => {
      const l: Lamp = {
        i: lamps.length,
        at: base
          .clone()
          .addScaledVector(d, 0.82)
          .setY(base.y + POLE_H - 0.38),
        size: 0.3,
        on: 0,
        vis: 1,
        ph: r() * 6,
      }
      lamps.push(l)
      return l
    })
    const ropes: THREE.Mesh[] = []
    const ropeLamps: Lamp[][] = []
    for (let k = 0; k + 1 < tops.length; k++) {
      const pts = sagCurve(tops[k], tops[k + 1])
      const curve = new THREE.CatmullRomCurve3(pts)
      const geo = new THREE.TubeGeometry(curve, 40, 0.028, 5, false)
      geo.setDrawRange(0, 0)
      const rope = new THREE.Mesh(geo, ropeMat)
      g.add(rope)
      ropes.push(rope)
      const len = curve.getLength()
      const n = Math.max(1, Math.floor(len / gap) - 1)
      const row: Lamp[] = []
      for (let j = 1; j <= n; j++) {
        const t = j / (n + 1)
        const l: Lamp = {i: lamps.length, at: curve.getPointAt(t), size: 0.17, on: 0, vis: 1, ph: r() * 6}
        lamps.push(l)
        row.push(l)
      }
      ropeLamps.push(row)
    }
    const inst = new THREE.InstancedMesh(lampGeo, lampMat, lamps.length)
    inst.frustumCulled = false
    g.add(inst)
    const owners = list.map(t => pieces.ownerOf(t))
    const c: Chain = {key, tiles: list, owners, group: g, posts, ropes, lamps, inst, flare: 0, gone: false}
    chains.push(c)
    paintLamps(c, 0, false)

    // 镜头拉开看整片
    const center = new THREE.Vector3()
    for (const s of spots) center.add(s.base)
    center.divideScalar(spots.length)
    let spread = 0
    for (const s of spots) spread = Math.max(spread, s.base.distanceTo(center))
    ctx.follow(center.clone().setY(center.y + 1.5), clamp((spread * 2.5) / 18, 0.75, 2.4))

    const total = ctx.calm ? 700 : 1600
    const step = (total * 0.7) / list.length
    const jobs: Promise<void>[] = []
    list.forEach((tile, k) => {
      const t0 = k * step
      // 杆子立起、杆头灯亮、窗格亮
      jobs.push(
        tweens.add(
          260,
          e => {
            posts[k].scale.set(1, Math.max(0.001, backOut(e, 1.4)), 1)
          },
          t0,
        ),
      )
      jobs.push(
        tweens.add(
          240,
          e => {
            postLamp[k].on = easeOut(e)
          },
          t0 + 200,
        ),
      )
      void tweens.wait(t0).then(() => {
        if (c.gone) return
        fx.burst(spots[k].base, '#d8ccb0', 8, {speed: 1.6, up: 0.6, life: 0.6, size: 0.35, dust: true, grav: 2})
        const h = pieces.houses.get(tile)
        if (!h) return
        const v0 = h.lit.value
        void tweens.add(320, e => {
          h.lit.value = Math.max(v0, easeOut(e))
        })
      })
      // 绳子顺着牵到下一根杆，绳上的灯笼跟着一盏盏亮
      const rope = ropes[k]
      if (!rope) return
      const all = (rope.geometry.index?.count ?? 0) as number
      const row = ropeLamps[k]
      jobs.push(
        tweens.add(
          step,
          e => {
            const u = easeInOut(e)
            rope.geometry.setDrawRange(0, Math.ceil((all * u) / 30) * 30)
            row.forEach((l, j) => {
              l.on = smooth((j + 1) / (row.length + 1) - 0.05, (j + 1) / (row.length + 1) + 0.15, u)
            })
          },
          t0 + 240,
        ),
      )
    })
    await Promise.all(jobs)
    if (c.gone) return
    for (const rope of ropes) rope.geometry.setDrawRange(0, Infinity)

    // 收尾：整片金光一闪，每块地盖一圈朱红印泥
    const flash = ctx.calm ? 260 : 480
    const rings = list.map(t => stamp(t))
    for (let k = 0; k < list.length; k++) {
      const h = pieces.houses.get(list[k])
      const top = pieces.roofOf(list[k]) ?? spots[k].base.clone().setY(spots[k].base.y + 3)
      fx.burst(top, '#ffd77a', ctx.calm ? 10 : 22, {speed: 2.6, up: 2.6, life: 0.9, size: 0.3})
      if (h) {
        const v0 = h.lit.value
        void tweens.add(flash, e => {
          h.lit.value = lerp(v0, LIT_REST, easeInOut(e))
        })
      }
    }
    await tweens.add(flash, e => {
      c.flare = Math.sin(Math.PI * e) * (1 - e * 0.3)
      for (const ring of rings) ring(e)
    })
    c.flare = 0
    ctx.follow(null)
  }

  /** 朱红印泥光晕：平铺在地块上，往外一扩、淡掉 */
  function stamp(tile: number): (k: number) => void {
    const {lot} = frame(tile)
    const mat = new THREE.MeshBasicMaterial({
      map: sealTex,
      transparent: true,
      depthWrite: false,
      opacity: 0,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    })
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat)
    m.rotation.x = -Math.PI / 2
    m.rotation.z = r() * 6
    m.position.set(lot.x, ground(lot.x, lot.z) + 0.12, lot.z)
    m.renderOrder = 4
    group.add(m)
    return k => {
      const s = lerp(3.2, 6.4, easeOut(k))
      m.scale.set(s, s, 1)
      mat.opacity = smooth(0, 0.15, k) * (1 - smooth(0.45, 1, k)) * 0.9
      if (k >= 1) {
        m.removeFromParent()
        m.geometry.dispose()
        mat.dispose()
      }
    }
  }

  // ═════════ 旺季：彩旗串 + 桂花瓣 ═════════
  const buntings = new Map<number, Bunting>()

  function hang(tile: number): Bunting {
    const {lot, d, side} = frame(tile)
    const mid = lot.clone().addScaledVector(d, 2.6)
    const half = 2.3
    const a = mid.clone().addScaledVector(side, -half),
      b = mid.clone().addScaledVector(side, half)
    const ga = ground(a.x, a.z),
      gb = ground(b.x, b.z)
    const g = new THREE.Group()
    g.position.set(mid.x, 0, mid.z)
    g.rotation.y = Math.atan2(-side.z, side.x)
    const pa = new THREE.Mesh(bambooGeo, bambooMat),
      pb = new THREE.Mesh(bambooGeo, bambooMat)
    pa.position.set(-half, ga, 0)
    pb.position.set(half, gb, 0)
    pa.rotation.z = 0.06
    pb.rotation.z = -0.06
    g.add(pa, pb)
    // 本地 x 沿着两根竹竿
    const ya = ga + 2.65,
      yb = gb + 2.65
    const sag = 0.3
    const pts = Array.from({length: 13}, (_, k) => {
      const t = k / 12
      return new THREE.Vector3(lerp(-half, half, t), lerp(ya, yb, t) - sag * 4 * t * (1 - t), 0)
    })
    const curve = new THREE.CatmullRomCurve3(pts)
    const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.016, 4, false), ropeMat)
    g.add(rope)
    const flags = new THREE.Mesh(pennants(curve, 9, tile), flagMat)
    flags.castShadow = true
    g.add(flags)
    g.scale.set(1, 0.001, 1)
    group.add(g)
    const base = ground(lot.x, lot.z)
    return {tile, group: g, rope, flags, petals: [], lot, top: base + 5.2, base, gone: false}
  }

  function unhang(b: Bunting, ms: number): void {
    if (b.gone) return
    b.gone = true
    b.petals.length = 0
    void tweens
      .add(ms, k => {
        b.group.scale.set(1, Math.max(0.001, 1 - easeIn(k)), 1)
      })
      .then(() => {
        b.group.removeFromParent()
        b.rope.geometry.dispose()
        b.flags.geometry.dispose()
      })
  }

  function petalCount(): number {
    const t = ctx.tier()
    const n = t <= 1 ? 8 : t === 2 ? 6 : t === 3 ? 4 : 0
    return ctx.calm ? Math.floor(n / 2) : n
  }

  function seed(b: Bunting): void {
    const n = petalCount()
    b.petals.length = 0
    for (let i = 0; i < n; i++)
      b.petals.push({
        a: r() * 6.28,
        r: 1 + r() * 2.6,
        y: lerp(b.base + 0.4, b.top, r()),
        ph: r() * 6,
        s: 0.26 + r() * 0.1,
      })
  }

  function setSeason(tiles: readonly number[]): void {
    const want = new Set(tiles)
    for (const [t, b] of buntings)
      if (!want.has(t)) {
        unhang(b, 320)
        buntings.delete(t)
      }
    let k = 0
    for (const t of want) {
      if (buntings.has(t) || !LOT_POS[t]) continue
      const b = hang(t)
      buntings.set(t, b)
      seed(b)
      void tweens.add(ctx.calm ? 200 : 420, e => b.group.scale.set(1, Math.max(0.001, backOut(e, 1.3)), 1), k++ * 90)
    }
  }

  // ═════════ 每帧 ═════════
  let time = 0,
    lastTier = -1
  function update(dt: number): void {
    time += dt
    flagTime.value = time
    const tier = ctx.tier()
    const sway = tier <= 2 && !ctx.calm
    for (const c of [...chains]) {
      // 换了主人（卖地、破产、被抢）就撤
      if (!c.gone && c.tiles.some((t, i) => pieces.ownerOf(t) !== c.owners[i])) unlit(c)
      if (!c.gone)
        for (const t of c.tiles) {
          // 房子重盖过：窗格慢慢回到常亮
          const h = pieces.houses.get(t)
          if (h && h.k.value >= 1.35 && h.lit.value < LIT_REST - 0.01)
            h.lit.value = Math.min(LIT_REST, h.lit.value + dt)
        }
      paintLamps(c, time, sway && !c.gone)
    }
    // 掉档了：花瓣跟着减
    if (tier !== lastTier) {
      lastTier = tier
      for (const b of buntings.values()) if (b.petals.length > petalCount()) b.petals.length = petalCount()
    }
    for (const b of buntings.values()) {
      const lot = b.lot
      for (const p of b.petals) {
        p.y -= dt * 0.5
        p.a += dt * 0.3
        if (p.y < b.base + 0.3) {
          p.y = b.top
          p.a = r() * 6.28
        }
        const x = lot.x + Math.cos(p.a) * p.r + Math.sin(time * 0.7 + p.ph) * 0.35
        const z = lot.z + Math.sin(p.a) * p.r + Math.cos(time * 0.6 + p.ph) * 0.35
        const alpha = smooth(b.base + 0.3, b.base + 1.1, p.y) * (1 - smooth(b.top - 0.9, b.top, p.y))
        fx.petal(x, p.y, z, p.s, dt, alpha)
      }
    }
  }

  function dispose(): void {
    for (const c of [...chains]) dropChain(c)
    for (const b of buntings.values()) {
      b.group.removeFromParent()
      b.rope.geometry.dispose()
      b.flags.geometry.dispose()
    }
    buntings.clear()
  }

  return {group, groupLit, setSeason, update, dispose}
}

export type Festoon = ReturnType<typeof createFestoon>

/** 灯笼：竹篾分瓣的红纸球，上下两头深色木盖 */
function lanternGeo(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 16, 10)
  g.scale(1, 1.2, 1)
  const p = g.attributes.position
  const c = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 1.2
    const a = Math.atan2(p.getZ(i), p.getX(i))
    // 分瓣：竹篾那条略暗；越靠两头越暗（纸透光少）
    const rib = 0.82 + 0.18 * Math.abs(Math.sin(a * 4))
    const edge = 1 - 0.5 * Math.abs(y) ** 4
    const cap = Math.abs(y) > 0.9 ? 0.18 : 1
    const v = rib * edge * cap
    c[i * 3] = v
    c[i * 3 + 1] = v
    c[i * 3 + 2] = v
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3))
  return g
}

/** 印泥圈：朱砂一圈，边上毛糙、有飞白 */
function sealRing(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = must(c.getContext('2d'), '2d canvas')
  const r = rng(5)
  g.translate(128, 128)
  g.strokeStyle = 'rgba(184,50,42,0.92)'
  for (let k = 0; k < 220; k++) {
    const a0 = r() * Math.PI * 2
    g.lineWidth = 6 + r() * 9
    g.beginPath()
    g.arc(0, 0, 104 + (r() - 0.5) * 8, a0, a0 + 0.12 + r() * 0.3)
    g.stroke()
  }
  g.fillStyle = 'rgba(184,50,42,0.12)'
  g.beginPath()
  g.arc(0, 0, 98, 0, Math.PI * 2)
  g.fill()
  // 飞白
  g.globalCompositeOperation = 'destination-out'
  for (let k = 0; k < 90; k++) {
    const a = r() * Math.PI * 2,
      rad = 96 + r() * 18
    g.beginPath()
    g.arc(Math.cos(a) * rad, Math.sin(a) * rad, 1 + r() * 2.5, 0, Math.PI * 2)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** 一串三角小旗：挂在绳上，aSwing.x 是离绳多远（越往尖越飘），aSwing.y 是相位 */
function pennants(curve: THREE.Curve<THREE.Vector3>, n: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [],
    col: number[] = [],
    swing: number[] = []
  const c = new THREE.Color()
  const w = 0.34,
    h = 0.5
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    const p = curve.getPointAt(t)
    c.set(PENNANT[(i + seed) % PENNANT.length])
    const ph = i * 0.9 + seed
    const tri = [
      [p.x - w / 2, p.y, 0, 0],
      [p.x + w / 2, p.y, 0, 0],
      [p.x, p.y - h, 0, 1],
    ]
    for (const [x, y, z, s] of tri) {
      pos.push(x, y, z)
      col.push(c.r, c.g, c.b)
      swing.push(s, ph)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setAttribute('aSwing', new THREE.Float32BufferAttribute(swing, 2))
  g.computeVertexNormals()
  return g
}

/** 彩旗材质：顶点里按 aSwing 前后飘 */
function pennantMaterial(time: {value: number}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({vertexColors: true, side: THREE.DoubleSide, roughness: 0.9})
  m.onBeforeCompile = sh => {
    sh.uniforms.uFlagT = time
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSwing;\nuniform float uFlagT;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed.z += sin(uFlagT * 2.4 + aSwing.y) * 0.16 * aSwing.x;\ntransformed.x += sin(uFlagT * 1.7 + aSwing.y) * 0.04 * aSwing.x;',
      )
  }
  m.customProgramCacheKey = () => 'fujia-pennant'
  return m
}
