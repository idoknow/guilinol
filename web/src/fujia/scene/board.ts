/** 沙盘本体：大漆桌、托盘、地层剖面、地形、水面、32 块石板、路灯笼、石拱桥。 */
import * as THREE from 'three'
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type {TileDef} from '../contract'
import {seeThrough} from './cutaway'
import {
  BED_Y,
  PLINTH_BOTTOM,
  ROUTE,
  TILE_DIR,
  TILE_POS,
  WATER_Y,
  groundAt,
  heightAt,
  insideOutline,
  isWaterAt,
  outlineRadius,
  riverDist,
  riverHalfWidth,
  routeDist,
  S,
} from './layout'
import type {Sky} from './light'
import {atlasUV, lacquer, tileAtlas} from './textures'
import {type Bin, clamp, must, noise, paint, rng} from './util'

export const TABLE_Y = PLINTH_BOTTOM - 1.4
/** 桌游馆里的比例：多少单位算 1 m（棋盘约 1.25 × 2.1 m，人 1.72 m）。桌面长宽、桌高 */
export const HALL_K = 140
export const TABLE_W = 266,
  TABLE_D = 406,
  TABLE_H = 0.78
export const TILE_TOP = 0.62
export const RAFT_TOP = WATER_Y + 0.24

export interface Shared {
  time: {value: number}
  night: {value: number}
  rain: {value: number}
}

export interface Board {
  group: THREE.Group
  /** 每格石板顶面高度 */
  tileTop: number[]
  tileSize: [number, number][]
  tileYaw: number[]
  /** 人在游线上跑时脚下的高度：地面、过桥走桥面，水边不沉下去 */
  walkY(x: number, z: number): number
  /** 店里那张漆桌和托盘：入盘后藏起来 */
  shop: THREE.Object3D[]
  /** 每格的主人色（null 无主）；dim 是押出去的地，颜色褪一半。换了主人那格先亮一下再落定 */
  owners(list: readonly ({color: string; dim: boolean} | null)[]): void
  /** 脚踩过一格：石板亮一下（有主的亮主人色，空地亮 color） */
  pulse(tile: number, color: THREE.ColorRepresentation): void
  update(sky: Sky, dt: number): void
}

const X0 = Math.floor(-50 * S),
  Z0 = Math.floor(-86 * S),
  NX = Math.ceil(100 * S),
  NZ = Math.ceil(172 * S)

export function buildBoard(tiles: readonly TileDef[], shared: Shared, bin: Bin, lite: boolean): Board {
  const group = new THREE.Group()
  group.name = 'board'

  // ── 大漆桌 ──
  const tableTex = bin.add(lacquer())
  tableTex.repeat.set(TABLE_W / 533, TABLE_D / 533)
  const table = new THREE.Mesh(
    bin.add(new THREE.PlaneGeometry(TABLE_W, TABLE_D)),
    bin.add(
      new THREE.MeshPhysicalMaterial({
        map: tableTex,
        color: 0xffffff,
        roughness: 0.34,
        clearcoat: 1,
        clearcoatRoughness: 0.06,
      }),
    ),
  )
  table.rotation.x = -Math.PI / 2
  table.position.y = TABLE_Y
  table.receiveShadow = true
  group.add(table)

  // ── 托盘：比轮廓大一圈的漆木底座，嵌一道金线 ──
  const ring = (grow: number, n = 240) =>
    Array.from({length: n}, (_, i) => {
      const t = (i / n) * Math.PI * 2,
        r = outlineRadius(t) + grow
      return new THREE.Vector2(Math.cos(t) * r, -Math.sin(t) * r)
    })
  const trayGeo = bin.add(
    new THREE.ExtrudeGeometry(new THREE.Shape(ring(2.6)), {
      depth: 1.6,
      bevelEnabled: true,
      bevelThickness: 0.3,
      bevelSize: 0.4,
      bevelSegments: 3,
      curveSegments: 4,
    }),
  )
  trayGeo.rotateX(-Math.PI / 2)
  const tray = new THREE.Mesh(
    trayGeo,
    bin.add(new THREE.MeshPhysicalMaterial({color: 0x3a0f0a, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08})),
  )
  tray.position.y = TABLE_Y + 0.3
  tray.castShadow = true
  tray.receiveShadow = true
  group.add(tray)
  const inlayShape = new THREE.Shape(ring(1.9))
  inlayShape.holes.push(new THREE.Path(ring(1.55).reverse()))
  const inlayGeo = bin.add(new THREE.ExtrudeGeometry(inlayShape, {depth: 0.06, bevelEnabled: false}))
  inlayGeo.rotateX(-Math.PI / 2)
  const inlay = new THREE.Mesh(
    inlayGeo,
    bin.add(new THREE.MeshStandardMaterial({color: 0xd6a650, metalness: 1, roughness: 0.26})),
  )
  inlay.position.y = TABLE_Y + 2.2 + 0.005
  group.add(inlay)

  // ── 地形高度场（水深图也用它）──
  const W = NX + 1,
    H = NZ + 1
  const px = new Float32Array(W * H),
    pz = new Float32Array(W * H),
    ph = new Float32Array(W * H)
  const inside = new Uint8Array(W * H)
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i
      let x = X0 + i,
        z = Z0 + j
      if (insideOutline(x, z)) inside[k] = 1
      else {
        const t = Math.atan2(z, x),
          r = outlineRadius(t) - 0.01
        x = Math.cos(t) * r
        z = Math.sin(t) * r
      }
      px[k] = x
      pz[k] = z
      ph[k] = heightAt(x, z)
    }

  // ── 地形网格 ──
  {
    const pos = new Float32Array(W * H * 3),
      colr = new Float32Array(W * H * 3)
    for (let k = 0; k < W * H; k++) {
      const g = groundAt(px[k], pz[k], ph[k])
      pos[k * 3] = px[k]
      pos[k * 3 + 1] = ph[k]
      pos[k * 3 + 2] = pz[k]
      colr[k * 3] = g.r
      colr[k * 3 + 1] = g.g
      colr[k * 3 + 2] = g.b
    }
    const idx: number[] = []
    for (let j = 0; j < NZ; j++)
      for (let i = 0; i < NX; i++) {
        const a = j * W + i,
          b = a + 1,
          c = a + W,
          d = c + 1
        if (inside[a] || inside[b] || inside[c] || inside[d]) {
          if ((i + j) % 2) idx.push(a, c, b, b, c, d)
          else idx.push(a, c, d, a, d, b)
        }
      }
    const geo = bin.add(new THREE.BufferGeometry())
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(colr, 3))
    geo.setIndex(idx)
    geo.computeVertexNormals()
    const mat = bin.add(
      new THREE.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: 0.93, metalness: 0}),
    )
    wetten(mat, shared)
    const terrain = new THREE.Mesh(geo, mat)
    terrain.receiveShadow = true
    terrain.name = 'terrain'
    group.add(terrain)
  }

  // ── 地层剖面墙 + 水体截面 ──
  {
    const N = 480
    const BANDS: [number, string][] = [
      [-0.4, '#4b3524'],
      [-1.25, '#8c5638'],
      [-1.9, '#c9c1ad'],
      [-2.6, '#a69d89'],
      [-3.1, '#d6cfbd'],
      [-3.9, '#b3aa95'],
      [-4.5, '#8f8774'],
      [-5.4, '#c2baa6'],
      [-6.2, '#7b7466'],
      [PLINTH_BOTTOM - 0.1, '#3b3530'],
    ]
    const pos: number[] = [],
      cols: number[] = [],
      wpos: number[] = []
    const colr = new THREE.Color()
    const col = (theta: number) => {
      const r = outlineRadius(theta) - 0.005
      const x = Math.cos(theta) * r,
        z = Math.sin(theta) * r
      const top = heightAt(x, z)
      const levels = [top]
      BANDS.forEach(([y], b) => {
        const prev = levels[b]
        const wob = b === 0 ? 0 : noise(theta * 9 + b * 3.1, b * 1.7) * 0.28 + noise(theta * 31, b) * 0.07
        const base = b === 0 ? Math.min(top - 0.35, top + y) : y + wob
        levels.push(Math.min(prev - 0.04, b === BANDS.length - 1 ? PLINTH_BOTTOM : base))
      })
      return {x, z, levels, top}
    }
    const cs = Array.from({length: N + 1}, (_, i) => col((i / N) * Math.PI * 2))
    for (let i = 0; i < N; i++) {
      const a = cs[i],
        b = cs[i + 1]
      for (let k = 0; k < BANDS.length; k++) {
        const a0 = a.levels[k],
          a1 = a.levels[k + 1],
          b0 = b.levels[k],
          b1 = b.levels[k + 1]
        pos.push(a.x, a0, a.z, a.x, a1, a.z, b.x, b0, b.z, b.x, b0, b.z, a.x, a1, a.z, b.x, b1, b.z)
        colr.set(BANDS[k][1])
        const j = 1 + noise(i * 0.7, k * 5.3) * 0.05
        for (let v = 0; v < 6; v++) cols.push(colr.r * j, colr.g * j, colr.b * j)
      }
      // 截面上的水：地面低于水位的地方竖一片「玻璃水」
      if (a.top < WATER_Y || b.top < WATER_Y) {
        const at = Math.min(a.top, WATER_Y),
          bt = Math.min(b.top, WATER_Y)
        wpos.push(a.x, WATER_Y, a.z, a.x, at, a.z, b.x, WATER_Y, b.z, b.x, WATER_Y, b.z, a.x, at, a.z, b.x, bt, b.z)
      }
    }
    const geo = bin.add(new THREE.BufferGeometry())
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3))
    geo.computeVertexNormals()
    const wall = new THREE.Mesh(
      geo,
      bin.add(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          flatShading: true,
          roughness: 0.96,
          side: THREE.DoubleSide,
        }),
      ),
    )
    wall.receiveShadow = true
    group.add(wall)
    if (wpos.length) {
      const wg = bin.add(new THREE.BufferGeometry())
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wpos, 3))
      wg.computeVertexNormals()
      const wm = bin.add(
        new THREE.MeshPhysicalMaterial({
          color: 0x3f7f78,
          roughness: 0.08,
          transparent: true,
          opacity: 0.72,
          emissive: 0x0d2a26,
          side: THREE.DoubleSide,
          clearcoat: 1,
        }),
      )
      group.add(new THREE.Mesh(wg, wm))
    }
  }

  // ── 水面 ──
  const waterMat = buildWater(shared, bin, px, pz, ph, W, H)
  {
    const shape = new THREE.Shape(ring(-0.02).map(v => new THREE.Vector2(v.x, v.y)))
    const geo = bin.add(new THREE.ShapeGeometry(shape, 1))
    geo.rotateX(-Math.PI / 2)
    const water = new THREE.Mesh(geo, waterMat)
    water.position.y = WATER_Y
    water.renderOrder = 2
    water.name = 'water'
    group.add(water)
  }

  // ── 32 块石板 / 竹排 ──
  const atlas = bin.add(tileAtlas(tiles))
  const tileTop: number[] = [],
    tileSize: [number, number][] = [],
    tileYaw: number[] = []
  /** 每格石板在合并网格里的顶点起点和个数（染主人色用） */
  const tileVerts: [number, number][] = []
  let tint: THREE.BufferAttribute | null = null,
    glowA: THREE.BufferAttribute | null = null
  {
    const parts: THREE.BufferGeometry[] = []
    let vAt = 0
    tiles.forEach((t, i) => {
      const corner = t.kind === 'start' || t.kind === 'corner'
      const water = !!t.water
      const w = corner ? 5.8 : water ? 4.4 : 4.8,
        d = w / 1.6,
        h = water ? 0.32 : 0.5
      const g = new THREE.BoxGeometry(w, h, d)
      const [u0, v0, u1, v1] = atlasUV(i)
      const uv = g.attributes.uv as THREE.BufferAttribute
      for (let k = 0; k < uv.count; k++) {
        const u = uv.getX(k),
          v = uv.getY(k)
        if (k >= 8 && k < 12) uv.setXY(k, u0 + u * (u1 - u0), v0 + v * (v1 - v0))
        else uv.setXY(k, u0 + (0.004 + u * 0.02) * (u1 - u0), v0 + (0.5 + v * 0.02) * (v1 - v0))
      }
      const dir = TILE_DIR[i]
      let a = Math.atan2(dir.x, dir.z)
      a = (((a % (Math.PI / 2)) + Math.PI * 2.5) % (Math.PI / 2)) - Math.PI / 4
      const yaw = a * 0.28
      const top = water ? RAFT_TOP : TILE_TOP + (corner ? 0.08 : 0)
      g.rotateY(yaw)
      g.translate(TILE_POS[i].x, top - h / 2, TILE_POS[i].z)
      tileVerts.push([vAt, g.attributes.position.count])
      vAt += g.attributes.position.count
      parts.push(g)
      tileTop.push(top)
      tileSize.push([w, d])
      tileYaw.push(yaw)
    })
    const geo = bin.add(must(mergeGeometries(parts), 'board parts'))
    for (const p of parts) p.dispose()
    // aTint：rgb 主人色（线性），a 染多少；aGlow：刚换主人时那一下亮
    tint = new THREE.BufferAttribute(new Float32Array(vAt * 4), 4)
    geo.setAttribute('aTint', tint)
    glowA = new THREE.BufferAttribute(new Float32Array(vAt), 1)
    geo.setAttribute('aGlow', glowA)
    const mat = bin.add(new THREE.MeshStandardMaterial({map: atlas, roughness: 0.82, metalness: 0}))
    wetten(mat, shared)
    tinted(mat)
    const slabs = new THREE.Mesh(geo, mat)
    slabs.castShadow = true
    slabs.receiveShadow = true
    slabs.name = 'tiles'
    group.add(slabs)
  }

  // ── 路灯笼：沿游线两侧，夜里亮 ──
  const lanternMat = bin.add(
    seeThrough(
      new THREE.MeshStandardMaterial({color: 0x9a2a1c, emissive: 0xff5a26, emissiveIntensity: 0.2, roughness: 0.6}),
    ),
  )
  {
    const r = rng(41)
    const spots: THREE.Vector3[] = []
    const L = ROUTE.getLength(),
      n = Math.floor(L / (lite ? 7 : 4.6))
    for (let k = 0; k < n; k++) {
      const t = k / n,
        p = ROUTE.getPointAt(t),
        tan = ROUTE.getTangentAt(t)
      const side = new THREE.Vector3(-tan.z, 0, tan.x).multiplyScalar(k % 2 ? 2.5 : -2.5)
      const q = p.clone().add(side)
      if (TILE_POS.some(tp => tp.distanceTo(q) < 3.6) || isWaterAt(q.x, q.z) || !insideOutline(q.x, q.z, 1.5)) continue
      q.y = heightAt(q.x, q.z)
      spots.push(q)
    }
    const postGeo = bin.add(new THREE.CylinderGeometry(0.06, 0.08, 1.5, 5))
    postGeo.translate(0, 0.75, 0)
    const postMesh = new THREE.InstancedMesh(
      postGeo,
      bin.add(seeThrough(new THREE.MeshStandardMaterial({color: 0x2c1d15, roughness: 0.8}))),
      spots.length,
    )
    const lampGeo = bin.add(new THREE.SphereGeometry(0.3, 8, 6))
    lampGeo.scale(1, 1.25, 1)
    const lampMesh = new THREE.InstancedMesh(lampGeo, lanternMat, spots.length)
    const m = new THREE.Matrix4()
    spots.forEach((s, k) => {
      m.makeTranslation(s.x, s.y, s.z)
      postMesh.setMatrixAt(k, m)
      m.makeTranslation(s.x, s.y + 1.62 + r() * 0.05, s.z)
      lampMesh.setMatrixAt(k, m)
    })
    postMesh.castShadow = true
    group.add(postMesh, lampMesh)
  }

  // ── 石拱桥：游线跨两江四湖水道处 ──
  let bridgeAt: THREE.Vector3 | null = null
  const bridgeTan = new THREE.Vector3()
  {
    let best = 0,
      bd = Infinity
    for (let k = 0; k < 600; k++) {
      const p = ROUTE.getPointAt(k / 600)
      if (!isWaterAt(p.x, p.z) || riverDist(p.x, p.z) < riverHalfWidth(p.z) + 1) continue
      const d = Math.abs(heightAt(p.x, p.z) - BED_Y)
      if (d < bd) {
        bd = d
        best = k / 600
      }
    }
    if (bd < Infinity) {
      bridgeAt = ROUTE.getPointAt(best)
      bridgeTan.copy(ROUTE.getTangentAt(best)).setY(0).normalize()
      group.add(bridge(bridgeAt, bridgeTan, bin))
    }
  }
  function walkY(x: number, z: number): number {
    let y = Math.max(heightAt(x, z), WATER_Y + 0.3)
    if (bridgeAt) {
      const dx = x - bridgeAt.x,
        dz = z - bridgeAt.z
      const along = dx * bridgeTan.x + dz * bridgeTan.z,
        side = -dx * bridgeTan.z + dz * bridgeTan.x
      if (Math.abs(along) < BRIDGE_L / 2 && Math.abs(side) < 1.8)
        y = Math.max(y, WATER_Y + 0.47 + Math.sin((along / BRIDGE_L + 0.5) * Math.PI) * 1.1)
    }
    return y
  }

  // ── 格子染主人色：a 追着目标走，换主人那格 glow 从 1 落到 0 ──
  const paint = tiles.map(() => ({col: new THREE.Color(), key: '', a: 0, want: 0, glow: 0}))
  let painting = false
  function stepTint(dt: number): void {
    const ta = tint,
      ga = glowA
    if (!painting || !ta || !ga) return
    painting = false
    paint.forEach((p, i) => {
      if (p.a !== p.want) p.a = p.a < p.want ? Math.min(p.want, p.a + dt / 0.35) : Math.max(p.want, p.a - dt / 0.5)
      if (p.glow > 0) p.glow = Math.max(0, p.glow - dt / 0.9)
      if (p.a !== p.want || p.glow > 0) painting = true
      const [v0, n] = tileVerts[i]
      // glow 先冲上去再落：sin 包络
      const gl = p.glow > 0 ? Math.sin(Math.PI * (1 - p.glow) ** 0.6) : 0
      for (let v = v0; v < v0 + n; v++) {
        ta.setXYZW(v, p.col.r, p.col.g, p.col.b, p.a)
        ga.setX(v, gl)
      }
    })
    ta.needsUpdate = ga.needsUpdate = true
  }

  const tmpC = new THREE.Color()
  return {
    group,
    tileTop,
    tileSize,
    tileYaw,
    walkY,
    shop: [table, tray, inlay],
    owners(list) {
      list.forEach((o, i) => {
        const p = paint[i]
        if (!p) return
        const key = o ? `${o.color}${o.dim ? '-' : ''}` : ''
        if (key === p.key) return
        const fresh = !!o && o.color !== p.key.replace('-', '')
        p.key = key
        if (o) p.col.set(o.color)
        p.want = o ? (o.dim ? 0.35 : 1) : 0
        if (fresh) {
          p.glow = 1
          // 新主人：先从石色翻过去，不从上一家的颜色淡过去
          p.a = 0
        }
        painting = true
      })
    },
    pulse(tile, color) {
      const p = paint[tile]
      if (!p) return
      if (!p.want) p.col.set(color)
      // 从 0.62 起：包络直接在峰值附近，0.55 s 落完
      p.glow = Math.max(p.glow, 0.62)
      painting = true
    },
    update(sky, dt) {
      stepTint(dt)
      shared.time.value += dt
      const u = waterMat.uniforms
      u.uSunDir.value.copy(sky.sun)
      u.uSunCol.value.copy(sky.sunColor).multiplyScalar(Math.min(1.6, sky.sunI * 0.5))
      u.uSky.value.copy(sky.skyRefl)
      u.uNight.value = sky.night
      lanternMat.emissiveIntensity = 0.15 + sky.night * 3.2
      tmpC.set(0x9a2a1c).multiplyScalar(1 - sky.night * 0.5)
      lanternMat.color.copy(tmpC)
    },
  }
}

/** 石板按格染主人色：保留刻字的明暗（字更暗、高光更亮），换主人那下自发光 */
function tinted(mat: THREE.MeshStandardMaterial): void {
  const prev = mat.onBeforeCompile
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r)
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 aTint;\nattribute float aGlow;\nvarying vec4 vTint;\nvarying float vGlow;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = aTint;\nvGlow = aGlow;')
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vTint;\nvarying float vGlow;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float tl = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722));
        diffuseColor.rgb = mix(diffuseColor.rgb, vTint.rgb * clamp(tl * 2.6, .3, 1.25), vTint.a);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vTint.rgb * vGlow * 1.6;',
      )
  }
}

/** 下雨：地面变暗、变亮滑 */
function wetten(mat: THREE.MeshStandardMaterial, shared: Shared): void {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uRain = shared.rain
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRain;')
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .35, uRain * .8);\ndiffuseColor.rgb *= 1. - uRain * .28;',
      )
  }
}

function buildWater(
  shared: Shared,
  bin: Bin,
  px: Float32Array,
  pz: Float32Array,
  ph: Float32Array,
  W: number,
  H: number,
): THREE.ShaderMaterial {
  // 水深图：R 深浅，G 流速（漓江快、湖里慢）
  const data = new Uint8Array(W * H * 4)
  for (let k = 0; k < W * H; k++) {
    const depth = clamp((WATER_Y - ph[k]) / 0.95)
    const river = riverDist(px[k], pz[k]) < riverHalfWidth(pz[k]) + 1.5 ? 1 : 0.12
    data[k * 4] = depth * 255
    data[k * 4 + 1] = river * 255
    data[k * 4 + 3] = 255
  }
  const depthTex = bin.add(new THREE.DataTexture(data, W, H, THREE.RGBAFormat))
  depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter
  depthTex.needsUpdate = true
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uDepth: {value: null},
        uBounds: {value: new THREE.Vector4(X0, Z0, NX, NZ)},
        uSunDir: {value: new THREE.Vector3(0, 1, 0)},
        uSunCol: {value: new THREE.Color(1, 1, 1)},
        uSky: {value: new THREE.Color(0.7, 0.8, 0.85)},
        uShallow: {value: new THREE.Color('#79b0a0')},
        uDeep: {value: new THREE.Color('#1f4f4c')},
        uNight: {value: 0},
      },
    ]),
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDepth;
      uniform vec4 uBounds;
      uniform vec3 uSunDir, uSunCol, uSky, uShallow, uDeep;
      uniform float uTime, uNight, uRain;
      varying vec3 vWorld;
      #include <fog_pars_fragment>
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float waves(vec2 p, float flow) {
        vec2 q = p * vec2(.9, .55) + vec2(0., -uTime * (.25 + 1.1 * flow));
        float h = vn(q) * .55 + vn(q * 2.3 + vec2(uTime * .13, 0.)) * .3 + vn(p * 5.1 + vec2(-uTime * .2, uTime * .3)) * .15;
        return h;
      }
      float ripples(vec2 p) {
        vec2 cell = floor(p * .9), f = fract(p * .9);
        float h = hash(cell);
        float t = fract(uTime * .7 + h * 7.);
        float r = length(f - vec2(hash(cell + 3.1), hash(cell + 7.7)) * .6 - .2);
        return sin((r - t * .55) * 40.) * smoothstep(.55, 0., abs(r - t * .55) * 6.) * (1. - t);
      }
      void main() {
        vec2 uv = (vWorld.xz - uBounds.xy) / uBounds.zw;
        vec4 d = texture2D(uDepth, uv);
        float depth = d.r, flow = d.g;
        vec2 p = vWorld.xz;
        float e = .07;
        float h0 = waves(p, flow), hx = waves(p + vec2(e, 0.), flow), hz = waves(p + vec2(0., e), flow);
        vec3 n = normalize(vec3((h0 - hx) * 2.2, 1., (h0 - hz) * 2.2));
        if (uRain > .01) {
          float r0 = ripples(p), rx = ripples(p + vec2(e, 0.)), rz = ripples(p + vec2(0., e));
          n = normalize(n + vec3((r0 - rx), 0., (r0 - rz)) * uRain * 1.4);
        }
        vec3 V = normalize(cameraPosition - vWorld);
        float fres = pow(1. - max(dot(n, V), 0.), 5.);
        vec3 base = mix(uShallow, uDeep, smoothstep(.0, .75, depth));
        base *= mix(1., .32, uNight);
        vec3 col = mix(base, uSky, .12 + .7 * fres);
        vec3 Hh = normalize(uSunDir + V);
        float spec = pow(max(dot(n, Hh), 0.), 260.) * 5. + pow(max(dot(n, Hh), 0.), 40.) * .12;
        col += uSunCol * spec;
        float foam = smoothstep(.16, .02, depth) * (.55 + .45 * vn(p * 3.3 + vec2(0., -uTime * .6)));
        foam += smoothstep(.75, .95, vn(p * 1.7 + vec2(0., -uTime * .9 * flow))) * .18 * flow;
        col = mix(col, vec3(.93, .95, .9) * mix(1., .35, uNight), clamp(foam, 0., 1.) * .7);
        float alpha = mix(.5, .93, smoothstep(.0, .45, depth));
        gl_FragColor = vec4(col, max(alpha, foam * .8));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
  mat.uniforms.uDepth.value = depthTex
  mat.uniforms.uTime = shared.time
  mat.uniforms.uRain = shared.rain
  return bin.add(mat)
}

const BRIDGE_L = 7.5
function bridge(at: THREE.Vector3, tan: THREE.Vector3, bin: Bin): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = []
  const L = BRIDGE_L,
    Wd = 2.6,
    SEG = 10
  const stone = new THREE.Color('#c9c3b3'),
    dark = new THREE.Color('#9d978a')
  for (let k = 0; k < SEG; k++) {
    const s0 = k / SEG,
      s1 = (k + 1) / SEG
    const y0 = 0.1 + Math.sin(s0 * Math.PI) * 1.1,
      y1 = 0.1 + Math.sin(s1 * Math.PI) * 1.1
    const len = Math.hypot(L / SEG, y1 - y0)
    const g = new THREE.BoxGeometry(Wd, 0.35, len + 0.02)
    g.rotateX(-Math.atan2(y1 - y0, L / SEG))
    g.translate(0, (y0 + y1) / 2, ((s0 + s1) / 2) * L - L / 2)
    parts.push(paint(g, k % 2 ? stone : dark))
    for (const sx of [-1, 1]) {
      const r = new THREE.BoxGeometry(0.18, 0.45, len)
      r.rotateX(-Math.atan2(y1 - y0, L / SEG))
      r.translate(sx * (Wd / 2 - 0.09), (y0 + y1) / 2 + 0.38, ((s0 + s1) / 2) * L - L / 2)
      parts.push(paint(r, dark))
    }
  }
  const geo = bin.add(must(mergeGeometries(parts.map(p => p.toNonIndexed())), 'board parts'))
  for (const p of parts) p.dispose()
  const mesh = new THREE.Mesh(
    geo,
    bin.add(new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.9, flatShading: true})),
  )
  mesh.position.set(at.x, WATER_Y + 0.2, at.z)
  mesh.rotation.y = Math.atan2(tan.x, tan.z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

export {routeDist}
