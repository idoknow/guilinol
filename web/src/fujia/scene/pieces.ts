/** 青玉骰、铜钱、朱印旗、折纸弹出的房子（人在 actors.ts，卡在 card-art.ts）。 */
import * as THREE from 'three'
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type {SceneSound, SeatDef, TileDef} from '../contract'
import type {Actors} from './actors'
import type {Board, Shared} from './board'
import type {Fx} from './fx'
import {glowMaterial} from './kit'
import {LOT_POS, TILE_POS, WATER_Y, heightAt, isWaterAt} from './layout'
import {estateGeo} from './estates'
import {SERIF, plaqueTex, sealFlag} from './textures'
import {type Bin, type Tweens, backOut, clamp, easeIn, easeInOut, easeOut, must, rng, smooth} from './util'

export interface PiecesCtx {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  tweens: Tweens
  fx: Fx
  board: Board
  tiles: readonly TileDef[]
  seats: readonly SeatDef[]
  bin: Bin
  shared: Shared
  actors: Actors
  sound?: SceneSound
  /** 炊烟源（fx 每隔一会儿挑一个冒烟）：厂子的烟囱买下后加进来、拆了拿走 */
  smoke: THREE.Vector3[]
  /** 镜头盯住一个点（每帧跟） */
  /** near < 1 时镜头再推近（折纸弹出这种要看清的时刻） */
  follow(p: THREE.Vector3 | null, near?: number): void
  /** 镜头震一下（0–1） */
  jolt?(power: number): void
}

interface House {
  mesh: THREE.Mesh
  mat: THREE.MeshStandardMaterial
  k: {value: number}
  paper: {value: number}
  lit: {value: number}
  dead: {value: number}
  level: number
  seat: number
  pillar?: {set(v: number): void; remove(): void}
  /** 世界坐标的烟口，已挂进 ctx.smoke */
  puffs: THREE.Vector3[]
  /** 本地屋脊高 */
  top: number
  /** 本地门脸：正面墙在 z 多远（当票封条贴这里） */
  door: number
  plaque?: THREE.Mesh
}

/** 抵押：一张斜贴的当票封条 */
interface Pawn {
  seal: THREE.Mesh
  mat: THREE.MeshStandardMaterial
}

interface Flag {
  group: THREE.Group
  cloth: THREE.Mesh
  base: Float32Array
  seat: number
}

const UP = new THREE.Vector3(0, 1, 0)
/** 抵押的房子褪到几成纸白 */
const PAWN_PAPER = 0.8
/** 抵押的旗半降：旗面往下挪多少 */
const PAWN_DIP = -0.78

export function createPieces(ctx: PiecesCtx) {
  const {tweens, fx, bin, shared} = ctx
  const group = new THREE.Group()
  group.name = 'pieces'
  const r = rng(99)

  // ───────── 朱印旗 ─────────
  const flagTex = ctx.seats.map(s => bin.add(sealFlag(s.name[0], s.color)))
  const flagPoleGeo = bin.add(new THREE.CylinderGeometry(0.045, 0.06, 2.4, 6))
  flagPoleGeo.translate(0, 1.2, 0)
  const flagPoleMat = bin.add(new THREE.MeshStandardMaterial({color: 0x3a2618, roughness: 0.7}))
  const flags = new Map<number, Flag>()

  function flagSpot(tile: number): THREE.Vector3 {
    const lot = LOT_POS[tile],
      tp = TILE_POS[tile]
    const land = ctx.tiles[tile].kind === 'land'
    const d = new THREE.Vector3(tp.x - lot.x, 0, tp.z - lot.z).normalize()
    const side = new THREE.Vector3(-d.z, 0, d.x)
    const p = lot
      .clone()
      .addScaledVector(side, land ? 1.9 : 2.5)
      .addScaledVector(d, land ? 1.2 : 1.5)
    p.y = Math.max(heightAt(p.x, p.z), isWaterAt(p.x, p.z) ? WATER_Y : -9)
    return p
  }

  async function plantFlag(tile: number, seat: number): Promise<void> {
    const old = flags.get(tile)
    if (old) {
      group.remove(old.group)
      ;(old.cloth.geometry as THREE.BufferGeometry).dispose()
      ;(old.cloth.material as THREE.Material).dispose()
      flags.delete(tile)
    }
    const g = new THREE.Group()
    const pole = new THREE.Mesh(flagPoleGeo, flagPoleMat)
    pole.castShadow = true
    const clothGeo = new THREE.PlaneGeometry(1.15, 0.85, 8, 2)
    clothGeo.translate(0.6, 1.9, 0)
    const cloth = new THREE.Mesh(
      clothGeo,
      new THREE.MeshStandardMaterial({map: flagTex[seat], side: THREE.DoubleSide, roughness: 0.85}),
    )
    cloth.castShadow = true
    g.add(pole, cloth)
    const p = flagSpot(tile)
    g.position.copy(p)
    g.rotation.y = Math.atan2(ctx.camera.position.x - p.x, ctx.camera.position.z - p.z) - Math.PI / 2
    group.add(g)
    flags.set(tile, {
      group: g,
      cloth,
      base: Float32Array.from(clothGeo.attributes.position.array as Float32Array),
      seat,
    })
    await tweens.add(360, k => {
      g.position.y = p.y + (1 - easeIn(k)) * 7
      g.scale.setScalar(0.6 + 0.4 * k)
    })
    fx.burst(p, '#d8ccb0', 14, {speed: 3, up: 0.8, life: 0.7, size: 0.5, dust: true, grav: 2})
    fx.burst(p.clone().setY(p.y + 1.9), ctx.seats[seat].color, 12, {speed: 2.5, up: 3, life: 0.8, size: 0.28})
    // 旗杆砸进地里：一圈自家色冲击波 + 轻震
    fx.wave(p, ctx.seats[seat].color, 4.5, 700)
    ctx.jolt?.(0.4)
    await tweens.add(260, k => {
      g.rotation.z = Math.sin(k * Math.PI * 3) * 0.14 * (1 - k)
    })
  }

  // ───────── 折纸房子 ─────────
  const houses = new Map<number, House>()

  function popMaterial(h: Pick<House, 'k' | 'paper' | 'lit' | 'dead'>): THREE.MeshStandardMaterial {
    const mat = glowMaterial(shared, {lit: h.lit, dead: h.dead})
    const base = mat.onBeforeCompile
    mat.onBeforeCompile = (sh, rr) => {
      base.call(mat, sh, rr)
      sh.uniforms.uK = h.k
      sh.uniforms.uPaper = h.paper
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec3 aPivot; attribute vec3 aAxis; attribute vec2 aFold; attribute float aLift;
          uniform float uK;
          vec3 popRot(vec3 v, vec3 k, float a) { float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1. - c); }`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `float popT = clamp((uK - aFold.y) / .38, 0., 1.);
          float popU = popT - 1.;
          float popE = 1. + 2.4 * popU * popU * popU + 1.4 * popU * popU;
          float popA = aFold.x * (1. - popE);
          vec3 objectNormal = popRot(vec3(normal), aAxis, popA);`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = popRot(position - aPivot, aAxis, popA) + aPivot;
          transformed.y += aLift * (1. - popE);
          transformed = mix(aPivot, transformed, smoothstep(0., .06, popT));`,
        )
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uPaper;')
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(.97, .95, .9), uPaper);',
        )
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1., .86, .62) * uPaper * .16;',
        )
    }
    return mat
  }

  async function foldAway(tile: number, ms = 360): Promise<void> {
    const h = houses.get(tile)
    if (!h) return
    houses.delete(tile)
    h.mesh.castShadow = false
    unpuff(h)
    await tweens.add(ms, k => {
      h.k.value = 1.35 * (1 - easeIn(k))
      h.paper.value = Math.max(h.paper.value, k)
      if (h.plaque) h.plaque.scale.setScalar(Math.max(0.001, 1 - k))
    })
    drop(h)
  }

  function unpuff(h: House): void {
    for (const v of h.puffs) {
      const i = ctx.smoke.indexOf(v)
      if (i >= 0) ctx.smoke.splice(i, 1)
    }
    h.puffs.length = 0
  }

  function drop(h: House): void {
    unpuff(h)
    group.remove(h.mesh)
    h.mesh.geometry.dispose()
    h.mat.dispose()
    h.pillar?.remove()
    if (h.plaque) {
      ;(h.plaque.material as THREE.MeshBasicMaterial).map?.dispose()
      ;(h.plaque.material as THREE.Material).dispose()
      h.plaque.geometry.dispose()
    }
  }

  /** 地标：屋脊上立一块黑漆金字匾，从扁平翻起 */
  async function raisePlaque(h: House, tile: number): Promise<void> {
    if (h.plaque) return
    const {map, aspect} = plaqueTex(ctx.tiles[tile].name)
    const H = 0.62
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(H * aspect, H).translate(0, H / 2, 0),
      new THREE.MeshBasicMaterial({map, side: THREE.DoubleSide, toneMapped: false}),
    )
    m.position.set(0, h.top + 0.12, 0.05)
    m.scale.setScalar(0.001)
    h.mesh.add(m)
    h.plaque = m
    await tweens.add(620, k => {
      m.scale.setScalar(Math.max(0.001, backOut(k)))
      m.rotation.x = (1 - easeOut(k)) * -1.3
    })
  }

  async function popHouse(tile: number, seat: number, level: number): Promise<void> {
    const lot = LOT_POS[tile],
      tp = TILE_POS[tile]
    const shape = estateGeo(ctx.tiles[tile], level, ctx.seats[seat].color)
    const u = {k: {value: 0}, paper: {value: 1}, lit: {value: 0}, dead: {value: 0}}
    const mat = popMaterial(u)
    const h: House = {
      ...u,
      level,
      seat,
      mat,
      mesh: new THREE.Mesh(shape.geo, mat),
      puffs: [],
      top: shape.top,
      door: doorOf(shape.geo),
    }
    h.mesh.position.set(lot.x, heightAt(lot.x, lot.z) + 0.02, lot.z)
    h.mesh.rotation.y = Math.atan2(tp.x - lot.x, tp.z - lot.z)
    h.mesh.receiveShadow = true
    h.mesh.frustumCulled = false
    group.add(h.mesh)
    houses.set(tile, h)
    const center = h.mesh.position.clone()
    ctx.follow(center, 0.5)
    fx.burst(center.clone().setY(center.y + 0.3), '#fff3d6', 22, {speed: 3.2, up: 2.4, life: 0.9, size: 0.32})
    await tweens.add(1700, k => {
      h.k.value = k * 1.35
    })
    fx.burst(center.clone().setY(center.y + 1.6), '#ffd27a', 36, {speed: 4.5, up: 5, life: 1.2, size: 0.36})
    // 房子立稳：金圈往外扩、镜头顿一下
    fx.wave(center, '#ffd27a', 6, 800)
    fx.wave(center, ctx.seats[seat].color, 4, 600)
    ctx.jolt?.(0.45)
    const rest = pawned.has(tile) ? PAWN_PAPER : 0
    await tweens.add(520, k => {
      h.paper.value = 1 - easeOut(k) * (1 - rest)
    })
    h.mesh.castShadow = true
    // 烟囱、蒸锅开始冒汽（同一个口塞三份，在全城的炊烟里抽中得勤一点）
    h.mesh.updateMatrixWorld()
    for (const v of shape.smoke) {
      const w = v.clone().applyMatrix4(h.mesh.matrixWorld)
      for (let i = 0; i < 3; i++) h.puffs.push(w)
    }
    if (houses.get(tile) === h) ctx.smoke.push(...h.puffs)
    else h.puffs.length = 0
    ctx.follow(null)
  }

  async function build(tile: number, seat: number, level: number): Promise<void> {
    await raise(tile, seat, level)
    dress(tile)
  }

  async function raise(tile: number, seat: number, level: number): Promise<void> {
    const t = ctx.tiles[tile]
    if (flags.get(tile)?.seat !== seat) await plantFlag(tile, seat)
    const cur = houses.get(tile)
    // 老字号、车站码头：一买下就起整座厂子，换了主人重新起
    if (t.kind !== 'land') {
      if (cur?.seat === seat) return
      if (cur) await foldAway(tile)
      await popHouse(tile, seat, 0)
      return
    }
    if (level <= 0) return
    if (level >= 4) {
      if (!cur) await popHouse(tile, seat, 3)
      const h = must(houses.get(tile), `house ${tile}`)
      h.level = 4
      const top = h.mesh.position.clone()
      ctx.follow(top, 0.6)
      void raisePlaque(h, tile)
      h.pillar = fx.pillar(top, '#ffcf73', 26)
      fx.burst(top.clone().setY(top.y + 3.5), '#ffe1a0', 60, {speed: 6, up: 7, life: 1.6, size: 0.45})
      await tweens.add(1100, k => {
        h.lit.value = smooth(0, 0.5, k)
        h.pillar?.set(Math.sin((Math.min(1, k * 1.4) * Math.PI) / 2) * (1 - 0.6 * smooth(0.6, 1, k)))
      })
      ctx.follow(null)
      return
    }
    if (cur) await foldAway(tile)
    await popHouse(tile, seat, level)
  }

  /** 旋风：房子掀成纸片卷上天，再按 level 落回小一号的 */
  async function demolish(tile: number, level: number): Promise<void> {
    const h = houses.get(tile)
    if (!h) return
    const seat = h.seat
    const at = h.mesh.position.clone()
    ctx.follow(at, 0.6)
    fx.swirl(at.clone())
    h.pillar?.remove()
    h.pillar = undefined
    unpuff(h)
    await tweens.add(520, k => {
      h.paper.value = k
      h.mesh.rotation.y += 0.25 * k
    })
    houses.delete(tile)
    const y0 = h.mesh.position.y
    await tweens.add(700, k => {
      h.k.value = 1.35 * (1 - easeIn(k) * 0.6)
      h.mesh.position.y = y0 + easeIn(k) * 9
      h.mesh.rotation.y += 0.4
      h.mesh.scale.setScalar(Math.max(0.001, 1 - k))
    })
    fx.burst(at.clone().setY(at.y + 8), '#f3ead6', 30, {speed: 5, up: 2, life: 1.4, size: 0.5, dust: true})
    drop(h)
    if (level > 0) await popHouse(tile, seat, Math.min(3, level))
    dress(tile)
    ctx.follow(null)
  }

  // ───────── 抵押：房子褪成纸白、旗半降、门前斜贴一张「当」字封条 ─────────
  const pawned = new Map<number, Pawn>()
  let pawnTex: THREE.CanvasTexture | null = null
  const sealGeo = bin.add(new THREE.PlaneGeometry(0.36, 1.02))

  function newPawn(): Pawn {
    pawnTex ??= bin.add(pawnTicket())
    const mat = new THREE.MeshStandardMaterial({
      map: pawnTex,
      roughness: 0.92,
      side: THREE.DoubleSide,
      transparent: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
    const seal = new THREE.Mesh(sealGeo, mat)
    seal.castShadow = true
    return {seal, mat}
  }

  /** 封条该贴哪：有房贴门脸，只剩旗就缠在旗杆上 */
  function sealHost(tile: number): {host: THREE.Object3D; at: THREE.Vector3; rot: THREE.Euler} | null {
    const h = houses.get(tile)
    if (h) return {host: h.mesh, at: new THREE.Vector3(0.08, 0.86, h.door + 0.03), rot: new THREE.Euler(0, 0, -0.62)}
    const f = flags.get(tile)
    // 旗组的本地 +x 冲着插旗时的镜头
    if (f) return {host: f.group, at: new THREE.Vector3(0.07, 1.02, 0), rot: new THREE.Euler(0, Math.PI / 2, -0.5)}
    return null
  }

  /** 盖楼 / 拆楼之后：按抵押状态把封条、旗、纸色摆回去 */
  function dress(tile: number): void {
    const p = pawned.get(tile)
    if (!p) return
    const spot = sealHost(tile)
    if (!spot) return
    if (p.seal.parent !== spot.host) {
      p.seal.removeFromParent()
      spot.host.add(p.seal)
      p.seal.position.copy(spot.at)
      p.seal.rotation.copy(spot.rot)
      p.seal.scale.setScalar(0.001)
      void tweens.add(280, k => p.seal.scale.setScalar(Math.max(0.001, backOut(k, 2.2))))
    }
    const f = flags.get(tile)
    if (f) f.cloth.position.y = PAWN_DIP
    const h = houses.get(tile)
    if (h && h.k.value >= 1.35) h.paper.value = Math.max(h.paper.value, PAWN_PAPER)
  }

  function unpawn(tile: number, fade = 0): void {
    const p = pawned.get(tile)
    if (!p) return
    pawned.delete(tile)
    const done = () => {
      p.seal.removeFromParent()
      p.mat.dispose()
    }
    if (!fade) {
      done()
      return
    }
    const s0 = p.seal.scale.x
    void tweens.add(fade, k => p.seal.scale.setScalar(Math.max(0.001, s0 * (1 - easeIn(k))))).then(done)
  }

  async function mortgage(tile: number, on: boolean): Promise<void> {
    if (on === pawned.has(tile)) return
    const h = houses.get(tile),
      f = flags.get(tile)
    const lot = LOT_POS[tile]
    const at = new THREE.Vector3(lot.x, heightAt(lot.x, lot.z) + 1, lot.z)
    ctx.follow(at, 0.6)
    const paper0 = h?.paper.value ?? 0,
      dip0 = f?.cloth.position.y ?? 0
    if (on) {
      const p = newPawn()
      pawned.set(tile, p)
      const spot = sealHost(tile)
      if (spot) {
        spot.host.add(p.seal)
        p.seal.rotation.copy(spot.rot)
      }
      const s = p.seal,
        rz = s.rotation.z
      let slapped = false
      await tweens.add(620, k => {
        // 褪色、降旗慢慢来；封条前半段从前上方甩过来，后半段啪地贴上、压一压
        const e = easeInOut(k)
        if (h) h.paper.value = paper0 + (PAWN_PAPER - paper0) * e
        if (f) f.cloth.position.y = dip0 + (PAWN_DIP - dip0) * easeInOut(Math.min(1, k * 1.15))
        if (!spot) return
        const u = clamp(k / 0.5)
        const fly = 1 - easeIn(u)
        s.position.set(spot.at.x + fly * 0.5, spot.at.y + fly * 1.6, spot.at.z + fly * 1.3)
        s.rotation.z = rz + fly * 1.4
        s.rotation.x = spot.rot.x - fly * 0.9
        const press = u >= 1 ? Math.sin(clamp((k - 0.5) / 0.22) * Math.PI) * 0.16 : 0
        s.scale.set(1 + press, Math.max(0.001, (0.4 + 0.6 * u) * (1 - press * 0.6)), 1)
        if (u >= 1 && !slapped) {
          slapped = true
          s.updateMatrixWorld()
          const w = s.getWorldPosition(new THREE.Vector3())
          fx.burst(w, '#efe0b4', 10, {speed: 1.6, up: 0.6, life: 0.5, size: 0.22, dust: true, grav: 1.5})
        }
      })
      if (spot) {
        s.position.copy(spot.at)
        s.rotation.copy(spot.rot)
        s.scale.setScalar(1)
      }
    } else {
      const p = must(pawned.get(tile), `pawn ${tile}`)
      pawned.delete(tile)
      const s = p.seal
      const p0 = s.position.clone(),
        r0 = s.rotation.clone()
      // 揭封条：先从一角掀起，再打着旋飘走
      const lift = tweens.add(640, k => {
        const u = clamp(k / 0.35),
          v = clamp((k - 0.3) / 0.7)
        s.rotation.set(r0.x - easeOut(u) * 0.9 - v * 2.4, r0.y + v * 3.2, r0.z + easeOut(u) * 0.5)
        s.position.set(p0.x + v * 0.9, p0.y + easeOut(u) * 0.12 + easeIn(v) * 2.4, p0.z + easeOut(u) * 0.2 + v * 0.8)
        p.mat.opacity = 1 - smooth(0.55, 1, k)
      })
      await tweens.add(600, k => {
        const e = easeOut(k)
        if (h) h.paper.value = paper0 * (1 - e)
        if (f) f.cloth.position.y = dip0 * (1 - backOut(k, 1.4))
      })
      if (h) fx.burst(at.clone().setY(at.y + 1.2), '#ffd98a', 18, {speed: 2.6, up: 2.4, life: 0.8, size: 0.26})
      await lift
      s.removeFromParent()
      p.mat.dispose()
    }
    ctx.follow(null)
  }

  // ───────── 铜钱 ─────────
  const coinShape = new THREE.Shape()
  coinShape.absarc(0, 0, 0.42, 0, Math.PI * 2, false)
  const hole = new THREE.Path()
  hole.moveTo(-0.12, -0.12)
  hole.lineTo(0.12, -0.12)
  hole.lineTo(0.12, 0.12)
  hole.lineTo(-0.12, 0.12)
  hole.lineTo(-0.12, -0.12)
  coinShape.holes.push(hole)
  const coinGeo = bin.add(
    new THREE.ExtrudeGeometry(coinShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 1,
      curveSegments: 18,
    }),
  )
  coinGeo.center()
  const COINS = 64
  const coinMesh = new THREE.InstancedMesh(
    coinGeo,
    bin.add(new THREE.MeshStandardMaterial({color: 0xd09a45, metalness: 1, roughness: 0.3, emissive: 0x3a2004})),
    COINS,
  )
  coinMesh.castShadow = true
  coinMesh.frustumCulled = false
  coinMesh.count = 0
  group.add(coinMesh)
  const zero = new THREE.Matrix4().makeScale(0, 0, 0)
  for (let i = 0; i < COINS; i++) coinMesh.setMatrixAt(i, zero)
  let coinSlot = 0

  /** 钱庄在天上：对方头顶偏镜头一侧 */
  function bankAbove(p: THREE.Vector3): THREE.Vector3 {
    const c = ctx.camera.position
    const d = new THREE.Vector3(c.x - p.x, 0, c.z - p.z)
    if (d.lengthSq() > 1e-6) d.normalize()
    return p
      .clone()
      .addScaledVector(d, 2.5)
      .setY(p.y + 11)
  }

  async function coins(from: number, to: number, amount: number): Promise<void> {
    if (from >= 0 && to >= 0) return flyCoins(ctx.actors.chest(from), ctx.actors.chest(to), amount, to)
    if (from >= 0) {
      const a = ctx.actors.chest(from)
      return flyCoins(a, bankAbove(a), amount, -1)
    }
    if (to >= 0) {
      const b = ctx.actors.chest(to)
      return flyCoins(bankAbove(b), b, amount, to)
    }
  }

  async function flyCoins(
    a: THREE.Vector3,
    b: THREE.Vector3,
    amount: number,
    to: number,
    follow = true,
  ): Promise<void> {
    const n = clamp(Math.round(amount / 20), 3, 24)
    if (follow) ctx.follow(a.clone().lerp(b, 0.5), 0.9)
    const m = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      e = new THREE.Euler(),
      s = new THREE.Vector3(),
      p = new THREE.Vector3()
    const dist = a.distanceTo(b)
    const jobs: Promise<void>[] = []
    coinMesh.count = COINS
    for (let i = 0; i < n; i++) {
      const slotI = coinSlot++ % COINS
      const jx = (r() - 0.5) * 1.2,
        jz = (r() - 0.5) * 1.2,
        spin = 8 + r() * 6
      const arc = 2.5 + dist * 0.22 + r() * 1.2
      jobs.push(
        tweens.add(
          560 + dist * 6,
          k => {
            const kk = easeInOut(k)
            p.lerpVectors(a, b, kk)
            p.x += jx * Math.sin(Math.PI * k)
            p.z += jz * Math.sin(Math.PI * k)
            p.y += Math.sin(Math.PI * k) * arc
            const sc = Math.min(1, backOut(Math.min(1, k * 5))) * (1 - smooth(0.85, 1, k) * (to < 0 ? 1 : 0.9))
            e.set(0.5 + k * 2, k * spin, 0)
            m.compose(p, q.setFromEuler(e), s.setScalar(Math.max(0.001, sc)))
            coinMesh.setMatrixAt(slotI, k >= 1 ? zero : m)
            coinMesh.instanceMatrix.needsUpdate = true
            if (k >= 1) ctx.sound?.coin(i, n, to < 0)
            if (k >= 1 && i % 3 === 0) fx.burst(b, '#ffd27a', 6, {speed: 2.4, up: 2, life: 0.5, size: 0.26})
          },
          i * 55,
        ),
      )
    }
    await Promise.all(jobs)
    if (to >= 0) {
      const body = ctx.actors.list[to].body
      await tweens.add(220, k => {
        const q = Math.sin(k * Math.PI)
        body.scale.set(1 + q * 0.08, 1 - q * 0.07, 1 + q * 0.08)
      })
    }
    if (follow) ctx.follow(null)
  }

  /** 丰收：每栋房子吐钱给主人；修缮：钱从每栋房子飞上天 */
  async function houseCoins(seat: number, toSeat: boolean, amount: number): Promise<void> {
    const mine = [...houses.values()].filter(h => h.seat === seat)
    if (!mine.length) return
    const each = Math.max(20, amount / mine.length)
    const me = ctx.actors.chest(seat)
    ctx.follow(me, 1.25)
    await Promise.all(
      mine.map(async (h, i) => {
        await tweens.wait(i * 160)
        const top = h.mesh.position.clone().setY(h.mesh.position.y + 2.2)
        if (!toSeat) fx.burst(top, '#cfc6b4', 10, {speed: 2, up: 1.4, life: 0.8, size: 0.5, dust: true})
        return toSeat ? flyCoins(top, me, each, seat, false) : flyCoins(top, bankAbove(top), each, -1, false)
      }),
    )
    ctx.follow(null)
  }

  // ───────── 青玉骰 ─────────
  const pipTex = [1, 2, 3, 4, 5, 6].map(v => bin.add(dieFace(v)))
  const dieGeo = bin.add(new RoundedBoxGeometry(1.7, 1.7, 1.7, 4, 0.32))
  // BoxGeometry 面序：+x -x +y -y +z -z
  const FACE_VALUE = [2, 5, 1, 6, 3, 4]
  const FACE_NORMAL = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1),
  ]
  const dieMats = FACE_VALUE.map(v =>
    bin.add(
      new THREE.MeshPhysicalMaterial({
        map: pipTex[v - 1],
        roughness: 0.22,
        clearcoat: 1,
        clearcoatRoughness: 0.05,
        sheen: 0.6,
        sheenColor: new THREE.Color('#bfeedd'),
        emissive: new THREE.Color('#123326'),
        emissiveIntensity: 0.6,
      }),
    ),
  )
  const dice = [0, 1, 2].map(() => {
    const d = new THREE.Mesh(dieGeo, dieMats)
    d.castShadow = true
    d.visible = false
    group.add(d)
    return d
  })

  /** 骰子从角色身后飞过头顶，落在角色和镜头之间 */
  async function rollDice(seat: number, vals: readonly number[]): Promise<void> {
    const at = ctx.actors.pos(seat).clone()
    const cam = ctx.camera.position
    const toCam = new THREE.Vector3(cam.x - at.x, 0, cam.z - at.z)
    if (toCam.lengthSq() < 1e-6) toCam.set(0, 0, 1)
    toCam.normalize()
    const side = new THREE.Vector3(-toCam.z, 0, toCam.x)
    const n = Math.min(dice.length, vals.length)
    const ends = vals.slice(0, n).map((_, i) => {
      const sx = n === 1 ? 0 : (i / (n - 1)) * 2 - 1
      const p = at
        .clone()
        .addScaledVector(toCam, 3.4 + (n > 2 && i === 1 ? 0.9 : 0))
        .addScaledVector(side, sx * (n > 2 ? 1.9 : 1.3))
      p.y = Math.max(heightAt(p.x, p.z), WATER_Y + 0.1, at.y - 0.4) + 0.85
      return p
    })
    const mid = ends.reduce((m, e) => m.add(e), new THREE.Vector3()).multiplyScalar(1 / n)
    const jobs = dice.slice(0, n).map((d, i) => {
      const end = ends[i]
      const start = at
        .clone()
        .addScaledVector(toCam, -5)
        .addScaledVector(side, (i - (n - 1) / 2) * 1.5)
      start.y += 7
      const face = FACE_VALUE.indexOf(vals[i])
      const qEnd = new THREE.Quaternion().setFromUnitVectors(FACE_NORMAL[face], UP)
      const yaw = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(toCam.x, toCam.z) + (r() - 0.5) * 0.5)
      qEnd.premultiply(yaw)
      const axis = new THREE.Vector3(r() - 0.5, r() * 0.4, r() - 0.5).normalize()
      const spin = 16 + r() * 8
      const qa = new THREE.Quaternion()
      d.visible = true
      d.scale.setScalar(1)
      const bounces = [
        [0, 0.42, 0],
        [0.42, 0.66, 1.3],
        [0.66, 0.8, 0.45],
        [0.8, 0.88, 0.12],
      ]
      let hit = 0
      return tweens.add(
        1300,
        k => {
          const kk = easeOut(Math.min(1, k * 1.08))
          d.position.lerpVectors(start, end, kk)
          let y = 0
          for (let bi = 0; bi < bounces.length; bi++) {
            const [t0, t1, hgt] = bounces[bi]
            if (k >= t0 && k < t1) {
              const u = (k - t0) / (t1 - t0)
              y = bi === 0 ? (start.y - end.y) * (1 - u * u) : hgt * 4 * u * (1 - u)
              if (bi > hit - 1 && u > 0 && bi >= 1 && hit < bi) {
                hit = bi
                ctx.sound?.diceHit(i, bi, hgt)
                // 第一颗头一回砸地：镜头一震
                if (bi === 1 && i === 0) ctx.jolt?.(0.5)
                fx.burst(end.clone().setY(end.y - 0.8), '#e8f6ee', 10, {
                  speed: 3,
                  up: 1.2,
                  life: 0.5,
                  size: 0.3,
                  dust: true,
                })
                fx.burst(end.clone().setY(end.y - 0.6), '#bff5d8', 8, {speed: 3, up: 2, life: 0.45, size: 0.22})
              }
            }
          }
          d.position.y = end.y + y
          const left = (1 - k) ** 2.2
          qa.setFromAxisAngle(axis, spin * left)
          d.quaternion.copy(qEnd).multiply(qa)
        },
        i * 90,
      )
    })
    ctx.follow(mid.clone().lerp(at, 0.3), 0.8)
    await Promise.all(jobs)
    fx.burst(mid, '#c9f7dd', 24, {speed: 3.5, up: 3, life: 0.8, size: 0.3})
    // 对子（三颗时是豹子）：骰子上空连放烟花、地上一圈金浪
    const pair = n >= 2 && vals[0] === vals[1],
      leopard = n >= 3 && pair && vals[1] === vals[2]
    if (pair || (n >= 3 && (vals[0] === vals[2] || vals[1] === vals[2]))) {
      const big = leopard ? 4 : 2
      for (let i = 0; i < big; i++)
        void tweens
          .wait(i * 160)
          .then(() =>
            fx.firework(
              mid.clone().add(new THREE.Vector3((i - (big - 1) / 2) * 1.6, 3.5 + (i % 2) * 1.2, 0)),
              ['#ffd27a', '#ff6a4a', '#fff1c4', ctx.seats[seat].color][i % 4],
            ),
          )
      fx.wave(mid.clone().setY(mid.y - 0.8), '#ffd27a', leopard ? 9 : 6, 900)
      ctx.jolt?.(leopard ? 0.9 : 0.6)
    }
    await tweens.wait(pair || leopard ? 760 : 520)
    ctx.follow(null)
    const used = dice.slice(0, n)
    // 不等：骰子化成花瓣散掉
    void tweens.add(
      420,
      k => {
        for (const d of used) d.scale.setScalar(Math.max(0.001, 1 - easeIn(k)))
        if (k >= 1) {
          for (const d of used) {
            d.visible = false
            fx.burst(d.position, '#ffd27a', 8, {speed: 2, up: 2, life: 0.6, size: 0.3})
          }
        }
      },
      600,
    )
  }

  // ───────── 破产 / 胜利 ─────────
  async function bankrupt(seat: number, tiles: readonly number[]): Promise<void> {
    ctx.follow(ctx.actors.pos(seat).clone(), 0.85)
    const jobs: Promise<void>[] = []
    for (const tile of tiles) {
      unpawn(tile, 500)
      const f = flags.get(tile)
      if (f) {
        jobs.push(
          tweens
            .add(700, k => {
              f.group.rotation.z = easeIn(k) * 1.45
              f.group.position.y -= k * 0.01
            })
            .then(async () => {
              await tweens.add(400, k => f.group.scale.setScalar(Math.max(0.001, 1 - k)))
              group.remove(f.group)
              ;(f.cloth.geometry as THREE.BufferGeometry).dispose()
              ;(f.cloth.material as THREE.Material).dispose()
              flags.delete(tile)
            }),
        )
      }
      const h = houses.get(tile)
      if (h) {
        h.pillar?.set(0)
        jobs.push(
          tweens
            .add(900, k => {
              h.dead.value = k
              h.lit.value = h.lit.value * (1 - k)
              h.paper.value = k * 0.85
            })
            .then(() => foldAway(tile, 700)),
        )
      }
    }
    jobs.push(ctx.actors.sit(seat))
    await Promise.all(jobs)
    ctx.follow(null)
  }

  async function victoryLights(seat: number): Promise<void> {
    const mine = [...houses.entries()].filter(([, h]) => h.seat === seat)
    const jobs = mine.map(([, h], i) =>
      tweens.add(
        700,
        k => {
          h.lit.value = Math.max(h.lit.value, k)
          if (!h.pillar && k > 0) h.pillar = fx.pillar(h.mesh.position, '#ffcf73', 22)
          h.pillar?.set(Math.sin((k * Math.PI) / 2) * 0.8)
        },
        i * 120,
      ),
    )
    await Promise.all(jobs)
  }

  // ───────── 每帧 ─────────
  let clock = 0
  function update(dt: number): void {
    clock += dt
    for (const f of flags.values()) {
      const pos = f.cloth.geometry.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) {
        const x = f.base[i * 3],
          y = f.base[i * 3 + 1]
        const u = (x - 0.02) / 1.15
        pos.setZ(i, Math.sin(clock * 4 + u * 5 + f.seat) * 0.12 * u)
        pos.setY(i, y - u * u * 0.06)
      }
      pos.needsUpdate = true
    }
  }

  return {
    group,
    houses,
    /** seat 名下插了旗的格 */
    owned: (seat: number) => [...flags.entries()].filter(([, f]) => f.seat === seat).map(([t]) => t),
    /** 这格的主人（看旗）；没人买是 -1 */
    ownerOf: (tile: number) => flags.get(tile)?.seat ?? -1,
    /** 这格房子屋脊的世界坐标；没房子 null */
    roofOf(tile: number): THREE.Vector3 | null {
      const h = houses.get(tile)
      return h ? h.mesh.position.clone().setY(h.mesh.position.y + h.top) : null
    },
    /** 一颗青玉骰（共用骰子的几何和材质，用完 removeFromParent 即可，不要 dispose） */
    die: () => new THREE.Mesh(dieGeo, dieMats),
    build,
    mortgage,
    demolish,
    coins,
    houseCoins,
    rollDice,
    bankrupt,
    victoryLights,
    update,
  }
}

export type Pieces = ReturnType<typeof createPieces>

/** 骰面：青玉底、玉纹，一点四点朱红，其余墨色 */
function dieFace(v: number): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = must(c.getContext('2d'), '2d canvas')
  const r = rng(v * 17)
  g.fillStyle = '#7fb89a'
  g.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 26; i++) {
    g.strokeStyle = `rgba(${r() < 0.5 ? '230,250,235' : '40,90,70'},${0.06 + r() * 0.1})`
    g.lineWidth = 2 + r() * 10
    g.beginPath()
    g.moveTo(r() * 256, r() * 256)
    g.bezierCurveTo(r() * 256, r() * 256, r() * 256, r() * 256, r() * 256, r() * 256)
    g.stroke()
  }
  const P: Record<number, [number, number][]> = {
    1: [[0.5, 0.5]],
    2: [
      [0.28, 0.28],
      [0.72, 0.72],
    ],
    3: [
      [0.26, 0.26],
      [0.5, 0.5],
      [0.74, 0.74],
    ],
    4: [
      [0.3, 0.3],
      [0.7, 0.3],
      [0.3, 0.7],
      [0.7, 0.7],
    ],
    5: [
      [0.27, 0.27],
      [0.73, 0.27],
      [0.5, 0.5],
      [0.27, 0.73],
      [0.73, 0.73],
    ],
    6: [
      [0.3, 0.24],
      [0.7, 0.24],
      [0.3, 0.5],
      [0.7, 0.5],
      [0.3, 0.76],
      [0.7, 0.76],
    ],
  }
  const red = v === 1 || v === 4
  for (const [x, y] of P[v]) {
    const rad = v === 1 ? 40 : 22
    g.fillStyle = 'rgba(20,40,30,.35)'
    g.beginPath()
    g.arc(x * 256 + 2, y * 256 + 3, rad, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = red ? '#b3261e' : '#1d2422'
    g.beginPath()
    g.arc(x * 256, y * 256, rad, 0, Math.PI * 2)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** 门脸：门洞那一带（离地 0.35–1.6、居中）最靠前的一面墙 */
function doorOf(geo: THREE.BufferGeometry): number {
  const p = geo.attributes.position
  let z = -Infinity
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i)
    if (y > 0.35 && y < 1.6 && Math.abs(p.getX(i)) < 0.7) z = Math.max(z, p.getZ(i))
  }
  return Number.isFinite(z) ? z : 1
}

/** 当票封条：米黄纸条、朱线框，墨写「当」，脚下一方小朱印 */
function pawnTicket(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 360
  const g = must(c.getContext('2d'), '2d canvas')
  const r = rng(41)
  g.fillStyle = '#eedfb2'
  g.fillRect(0, 0, 128, 360)
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(120,90,40,${r() * 0.08})`
    g.fillRect(r() * 128, r() * 360, 1 + r() * 2, 2 + r() * 9)
  }
  g.strokeStyle = '#b8322a'
  g.lineWidth = 4
  g.strokeRect(12, 12, 104, 336)
  g.lineWidth = 1.5
  g.strokeRect(20, 20, 88, 320)
  g.fillStyle = '#2a2019'
  g.font = `900 92px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('当', 64, 132)
  g.fillStyle = '#b8322a'
  g.fillRect(40, 236, 48, 48)
  g.fillStyle = '#eedfb2'
  g.font = `700 30px ${SERIF}`
  g.fillText('押', 64, 262)
  // 纸边毛一点
  g.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 40; i++) {
    g.beginPath()
    g.arc(r() < 0.5 ? r() * 5 : 128 - r() * 5, r() * 360, 1 + r() * 3, 0, Math.PI * 2)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}
