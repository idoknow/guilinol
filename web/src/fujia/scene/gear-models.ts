/**
 * 十件角色配饰的模型：低多边形、一面一色、墨线外壳。只管造型和挂在哪，挂上去、扶正、端着的姿势在 gear.ts。
 * 坐标是挂点自己的坐标（捏人骨骼的约定）：-Z 朝前、+X 是角色右手边、+Y 朝上，单位米，按男款身高量的。
 */
import * as THREE from 'three'
import type {RoleId} from '../roles'
import {softDot} from './textures'
import {type Bin, lerp, merge, must, rng} from './util'

type V3 = THREE.Vector3Tuple

export type Mount = 'head' | 'spine_03' | 'pelvis' | 'hand_l' | 'hand_r'
/** 绝技戏要借用的部件 */
export type Bit = 'hat' | 'lamp' | 'lantern' | 'keys' | 'ball' | 'ruler' | 'basket' | 'bird' | 'birdHead' | 'tube'

export interface PartSpec {
  mount: Mount
  /** hang 提着（每帧扶正竖直、带摆）；hold 端着（扶正、摆得少）；不给就跟骨头一起动 */
  pivot?: 'hang' | 'hold'
  pos: V3
  rot?: V3
  /** 举起来给人看（raise = 1）时相对挂点的位置和朝向 */
  show?: {pos: V3; rot: V3}
  bit?: Bit
  make(): THREE.Object3D
}

/** 手里拿东西的那只胳膊：平时小臂抬多少；举起来时上臂、小臂朝哪（角色坐标，左手镜像 x） */
export interface Hold {
  side: 'l' | 'r'
  bend: number
  up: V3
  fore: V3
  /** 另一只手往外张一点，别碰着腰上的东西（弧度） */
  spread?: number
}

export interface GearSpec {
  parts: PartSpec[]
  hold?: Hold
  /** 戴在头上：把主城衣服里的帽子收起来、头发露出来 */
  headwear: boolean
}

const INK_W = 0.0085

/** 摆位：先缩放、再按 X/Y/Z 转、最后平移 */
function xf(geo: THREE.BufferGeometry, p: V3 = [0, 0, 0], r: V3 = [0, 0, 0], s: V3 | number = 1) {
  const sc = typeof s === 'number' ? [s, s, s] : s
  geo.scale(sc[0], sc[1], sc[2])
  if (r[0]) geo.rotateX(r[0])
  if (r[1]) geo.rotateY(r[1])
  if (r[2]) geo.rotateZ(r[2])
  geo.translate(p[0], p[1], p[2])
  return geo
}

/** 一面一色：每个三角形按重心取色，低多边形的面才分得清 */
function tint(geo: THREE.BufferGeometry, pick: string | ((c: THREE.Vector3, i: number) => string)) {
  const g = geo.index ? geo.toNonIndexed() : geo
  if (g !== geo) geo.dispose()
  const pos = g.attributes.position
  const arr = new Float32Array(pos.count * 3)
  const c = new THREE.Vector3(),
    col = new THREE.Color()
  for (let i = 0; i + 2 < pos.count; i += 3) {
    c.set(0, 0, 0)
    for (let k = 0; k < 3; k++) c.add(new THREE.Vector3(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)))
    c.multiplyScalar(1 / 3)
    col.set(typeof pick === 'string' ? pick : pick(c, i / 3))
    for (let k = 0; k < 3; k++) col.toArray(arr, (i + k) * 3)
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return g
}

/** 外壳描边要的焊接法线：同一位置的顶点法线取平均，硬边处外壳才不裂 */
function inkNormals(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.attributes.position,
    nor = geo.attributes.normal
  const acc = new Map<string, THREE.Vector3>()
  const keys: string[] = []
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 2000)},${Math.round(pos.getY(i) * 2000)},${Math.round(pos.getZ(i) * 2000)}`
    keys.push(k)
    let v = acc.get(k)
    if (!v) {
      v = new THREE.Vector3()
      acc.set(k, v)
    }
    v.x += nor.getX(i)
    v.y += nor.getY(i)
    v.z += nor.getZ(i)
  }
  const out = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const v = must(acc.get(keys[i]), 'ink normal')
    const l = v.length() || 1
    out[i * 3] = v.x / l
    out[i * 3 + 1] = v.y / l
    out[i * 3 + 2] = v.z / l
  }
  geo.setAttribute('aInk', new THREE.BufferAttribute(out, 3))
  return geo
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(must(c.getContext('2d'), '2d canvas'))
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function createGearModels(bin: Bin) {
  // ── 材质：顶点色木竹布、金属、亮的灯芯；外壳墨线一张材质大家共用 ──
  const solid = bin.add(new THREE.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: 0.82}))
  const metal = bin.add(
    new THREE.MeshStandardMaterial({vertexColors: true, flatShading: true, roughness: 0.34, metalness: 0.72}),
  )
  const lit = bin.add(
    new THREE.MeshStandardMaterial({color: '#ffe2a6', emissive: '#ffc163', emissiveIntensity: 2.3, roughness: 0.4}),
  )
  const ink = bin.add(new THREE.MeshBasicMaterial({color: '#1f2326', side: THREE.BackSide}))
  ink.onBeforeCompile = sh => {
    sh.vertexShader = `attribute vec3 aInk;\n${sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\ntransformed += aInk * ${INK_W.toFixed(4)};`,
    )}`
  }
  ink.customProgramCacheKey = () => 'fujia-gear-ink'
  const dot = bin.add(softDot())
  const halo = (color: string, opacity: number) =>
    bin.add(
      new THREE.SpriteMaterial({
        map: dot,
        color,
        opacity,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
  const lampHalo = halo('#ffe1a0', 0.75),
    lanternHalo = halo('#ffb757', 0.7)

  // 蓝印花：靛蓝底、留白小团花
  const indigo = bin.add(
    canvasTex(128, 128, g => {
      g.fillStyle = '#243f6b'
      g.fillRect(0, 0, 128, 128)
      g.fillStyle = '#eee6d3'
      const flower = (x: number, y: number, r: number) => {
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2
          g.beginPath()
          g.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.55, 0, Math.PI * 2)
          g.fill()
        }
        g.fillStyle = '#243f6b'
        g.beginPath()
        g.arc(x, y, r * 0.45, 0, Math.PI * 2)
        g.fill()
        g.fillStyle = '#eee6d3'
      }
      flower(32, 32, 10)
      flower(96, 96, 10)
      for (const [x, y] of [
        [96, 32],
        [32, 96],
        [64, 64],
        [0, 64],
        [64, 0],
      ])
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * Math.PI * 2 + Math.PI / 4
          g.beginPath()
          g.arc(x + Math.cos(a) * 7, y + Math.sin(a) * 7, 2.6, 0, Math.PI * 2)
          g.fill()
        }
    }),
  )
  indigo.wrapS = indigo.wrapT = THREE.RepeatWrapping
  indigo.repeat.set(3, 1.5)
  const cloth = bin.add(new THREE.MeshStandardMaterial({map: indigo, flatShading: true, roughness: 0.92}))

  // 鲁班尺：本色木、黑刻度，每隔一段一格朱红
  const rulerTex = bin.add(
    canvasTex(32, 256, g => {
      g.fillStyle = '#d7ac5f'
      g.fillRect(0, 0, 32, 256)
      for (let k = 0; k < 8; k++) {
        if (k % 2) {
          g.fillStyle = '#b8322a'
          g.fillRect(0, k * 32 + 2, 32, 28)
        }
      }
      g.fillStyle = '#26211c'
      for (let y = 0; y < 256; y += 8) g.fillRect(0, y, y % 32 ? 12 : 22, 2)
    }),
  )
  const rulerMat = bin.add(new THREE.MeshStandardMaterial({map: rulerTex, flatShading: true, roughness: 0.7}))

  // ── 小工具：几何体缓存（同一件配饰几家人共用），网格 + 外壳 ──
  const cache = new Map<string, THREE.BufferGeometry>()
  function geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = cache.get(key)
    if (!g) {
      g = make()
      if (!g.attributes.normal) g.computeVertexNormals()
      inkNormals(g)
      cache.set(key, bin.add(g))
    }
    return g
  }
  function mesh(g: THREE.BufferGeometry, mat: THREE.Material = solid, outline = true): THREE.Mesh {
    const m = new THREE.Mesh(g, mat)
    m.castShadow = true
    if (outline) {
      const shell = new THREE.Mesh(g, ink)
      shell.name = 'gear-ink'
      m.add(shell)
    }
    return m
  }
  const group = (...kids: THREE.Object3D[]) => {
    const g = new THREE.Group()
    g.add(...kids)
    return g
  }
  function glow(mat: THREE.SpriteMaterial, p: V3, size: number): THREE.Sprite {
    const s = new THREE.Sprite(mat)
    s.position.set(...p)
    s.scale.setScalar(size)
    s.renderOrder = 3
    s.name = 'gear-glow'
    return s
  }

  // ── 竹筏艄公：斗笠 + 蓑衣 ──
  const douli = () =>
    mesh(
      geo('douli', () =>
        merge([
          tint(xf(new THREE.ConeGeometry(0.33, 0.18, 12, 3), [0, 0.265, 0]), (c, i) => {
            const r = Math.hypot(c.x, c.z)
            const band = r > 0.21 && r < 0.27
            return band ? '#a9823f' : i % 2 ? '#d6af66' : '#cba35a'
          }),
          tint(xf(new THREE.CylinderGeometry(0.336, 0.336, 0.02, 12), [0, 0.176, 0]), '#8f6a33'),
          tint(xf(new THREE.SphereGeometry(0.024, 6, 4), [0, 0.352, 0]), '#6d4f28'),
        ]),
      ),
    )
  const cape = () =>
    mesh(
      geo('cape', () => {
        const prof = [
          [0.37, -0.135],
          [0.35, -0.03],
          [0.318, 0.075],
          [0.255, 0.17],
          [0.115, 0.235],
        ].map(([r, y]) => new THREE.Vector2(r, y))
        const g = new THREE.LatheGeometry(prof, 14)
        // 下摆参差：隔一根往下拖一截，像一束束蓑草
        const pos = g.attributes.position
        for (let i = 0; i <= 14; i++) {
          const v = i * prof.length
          if (i % 2 === 0) pos.setY(v, pos.getY(v) - 0.035)
        }
        g.computeVertexNormals()
        return tint(g, (c, i) => {
          const row = c.y < -0.03 ? 0 : c.y < 0.075 ? 1 : c.y < 0.17 ? 2 : 3
          const base = ['#9c8247', '#b39858', '#a08549', '#8c7340'][row]
          return i % 3 === 0 ? '#8a7140' : base
        })
      }),
    )

  // ── 溶洞向导：矿灯安全帽 ──
  const hardhat = () =>
    mesh(
      geo('hardhat', () =>
        merge([
          tint(
            xf(
              new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5),
              [0, 0.105, 0.012],
              [0, 0, 0],
              [0.142, 0.15, 0.168],
            ),
            (c, i) => (Math.abs(c.x) < 0.03 ? '#c98d22' : i % 2 ? '#e3a935' : '#dca232'),
          ),
          tint(
            xf(new THREE.CylinderGeometry(0.18, 0.186, 0.02, 14), [0, 0.103, -0.004], [0, 0, 0], [1, 1, 1.12]),
            '#c98d22',
          ),
          tint(xf(new THREE.CylinderGeometry(0.04, 0.044, 0.05, 8), [0, 0.18, -0.165], [Math.PI / 2, 0, 0]), '#3a3833'),
          tint(xf(new THREE.BoxGeometry(0.03, 0.04, 0.03), [0, 0.15, -0.143]), '#3a3833'),
        ]),
      ),
    )
  const lamp = () => {
    const lens = mesh(
      geo('lens', () =>
        xf(new THREE.CylinderGeometry(0.032, 0.032, 0.012, 10), [0, 0.18, -0.192], [Math.PI / 2, 0, 0]),
      ),
      lit,
      false,
    )
    return group(lens, glow(lampHalo, [0, 0.18, -0.205], 0.24))
  }

  // ── 芦笛岩守洞人：马灯 + 铜钥匙串 ──
  const lantern = () =>
    group(
      mesh(
        geo('lantern', () => {
          const bars = [0, 1, 2, 3].map(k => {
            const a = Math.PI / 4 + (k * Math.PI) / 2
            return tint(
              xf(new THREE.BoxGeometry(0.014, 0.14, 0.014), [Math.cos(a) * 0.063, -0.19, Math.sin(a) * 0.063]),
              '#2e2925',
            )
          })
          return merge([
            tint(
              xf(new THREE.TorusGeometry(0.056, 0.008, 4, 10, Math.PI), [0, -0.062, 0], [0, Math.PI / 2, 0]),
              '#2e2925',
            ),
            tint(xf(new THREE.ConeGeometry(0.078, 0.065, 8), [0, -0.093, 0]), '#5a2f24'),
            tint(xf(new THREE.CylinderGeometry(0.072, 0.072, 0.016, 8), [0, -0.122, 0]), '#b7863d'),
            ...bars,
            tint(xf(new THREE.CylinderGeometry(0.072, 0.078, 0.036, 8), [0, -0.272, 0]), '#5a2f24'),
            tint(xf(new THREE.CylinderGeometry(0.08, 0.08, 0.01, 8), [0, -0.25, 0]), '#b7863d'),
          ])
        }),
      ),
      mesh(
        geo('lantern-glass', () => xf(new THREE.CylinderGeometry(0.058, 0.058, 0.115, 8), [0, -0.19, 0])),
        lit,
      ),
      glow(lanternHalo, [0, -0.19, 0], 0.5),
    )
  const keys = () =>
    mesh(
      geo('keys', () => {
        const parts = [tint(xf(new THREE.TorusGeometry(0.05, 0.009, 4, 12), [0, -0.05, 0]), '#b07a35')]
        const fan = [-0.55, -0.27, 0, 0.27, 0.55]
        fan.forEach((a, k) => {
          const c = k % 2 ? '#c99a45' : '#b8743c'
          const z = (k % 2 ? 1 : -1) * 0.006
          const key = merge([
            tint(xf(new THREE.TorusGeometry(0.017, 0.006, 4, 8), [0, -0.118, z]), c),
            tint(xf(new THREE.BoxGeometry(0.011, 0.078, 0.007), [0, -0.172, z]), c),
            tint(xf(new THREE.BoxGeometry(0.026, 0.02, 0.007), [0.012, -0.202, z]), c),
          ])
          key.translate(0, 0.1, 0)
          key.rotateZ(a)
          key.translate(0, -0.1, 0)
          parts.push(key)
        })
        return xf(merge(parts), [0, 0, 0], [0, 0, 0], 1.25)
      }),
    )

  // ── 米粉阿姐：蓝印花头巾 + 围裙 ──
  const scarf = () => {
    const dome = mesh(
      geo('scarf', () =>
        xf(
          new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.6),
          [0, 0.112, 0.014],
          [0.36, 0, 0],
          [0.134, 0.142, 0.158],
        ),
      ),
      cloth,
    )
    const knot = mesh(
      geo('scarf-knot', () =>
        merge([
          xf(new THREE.SphereGeometry(0.032, 6, 5), [0, 0.04, 0.165], [0, 0, 0], [1.2, 0.85, 0.8]),
          xf(new THREE.BoxGeometry(0.05, 0.11, 0.012), [-0.03, -0.02, 0.17], [0.25, 0, 0.32]),
          xf(new THREE.BoxGeometry(0.05, 0.1, 0.012), [0.032, -0.015, 0.168], [0.2, 0, -0.38]),
        ]),
      ),
      cloth,
    )
    return group(dome, knot)
  }
  /** 上窄下宽的一片布：w 上宽、wb 下宽、h 高；flare 往外撇（下摆离身） */
  const panel = (w: number, wb: number, h: number, flare = 0) => {
    const g = new THREE.BoxGeometry(1, h, 0.012, 2, 3, 1)
    const pos = g.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const u = (h / 2 - pos.getY(i)) / h
      pos.setX(i, pos.getX(i) * lerp(w, wb, u))
      pos.setZ(i, pos.getZ(i) - u * flare)
    }
    return g
  }
  const bib = () =>
    group(
      mesh(
        geo('bib-cloth', () => xf(panel(0.17, 0.25, 0.34), [0, -0.05, -0.138], [0.06, 0, 0])),
        cloth,
      ),
      mesh(
        geo('bib-trim', () =>
          merge([
            tint(xf(new THREE.BoxGeometry(0.18, 0.022, 0.018), [0, 0.115, -0.13], [0.06, 0, 0]), '#ebe2cd'),
            // 挂脖的带子
            tint(xf(new THREE.BoxGeometry(0.016, 0.012, 0.16), [-0.075, 0.15, -0.07], [-0.5, 0, 0]), '#ebe2cd'),
            tint(xf(new THREE.BoxGeometry(0.016, 0.012, 0.16), [0.075, 0.15, -0.07], [-0.5, 0, 0]), '#ebe2cd'),
          ]),
        ),
      ),
    )
  const skirt = () =>
    group(
      mesh(
        geo('skirt-cloth', () => xf(panel(0.3, 0.37, 0.31, 0.085), [0, -0.07, -0.178])),
        cloth,
      ),
      mesh(geo('skirt-band', () => tint(xf(new THREE.BoxGeometry(0.36, 0.03, 0.03), [0, 0.085, -0.17]), '#ebe2cd'))),
    )

  // ── 壮家绣球手：彩色绣球 + 长穗 ──
  const BALL = ['#c8352b', '#e0a92e', '#2f7d5b', '#2f5d9a', '#c8352b', '#e0a92e']
  const ball = () =>
    mesh(
      geo('ball', () =>
        merge([
          tint(xf(new THREE.CylinderGeometry(0.005, 0.005, 0.08, 4), [0, -0.04, 0]), '#b8322a'),
          tint(xf(new THREE.SphereGeometry(0.02, 6, 4), [0, -0.075, 0]), '#d8a53a'),
          tint(
            xf(new THREE.DodecahedronGeometry(0.115, 0), [0, -0.195, 0]),
            (_, i) => BALL[Math.floor(i / 3) % BALL.length],
          ),
          tint(xf(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 6), [0, -0.32, 0]), '#d8a53a'),
          tint(xf(new THREE.CylinderGeometry(0.016, 0.055, 0.27, 7), [0, -0.47, 0]), (_, i) =>
            i % 4 === 0 ? '#8e241e' : '#b8322a',
          ),
        ]),
      ),
    )

  // ── 侗寨木匠：鲁班尺（曲尺），握在拐角下面，尺身朝下、尺翼朝前 ──
  const ruler = () =>
    group(
      mesh(
        geo('ruler-blade', () => xf(new THREE.BoxGeometry(0.018, 0.54, 0.062), [0, -0.24, 0])),
        rulerMat,
      ),
      mesh(
        geo('ruler-tongue', () =>
          xf(new THREE.BoxGeometry(0.018, 0.33, 0.062), [0, 0.0, -0.165], [-Math.PI / 2, 0, 0]),
        ),
        rulerMat,
      ),
    )

  // ── 罗汉果郎中：竹编药篓，篓口冒出罗汉果和草药 ──
  const basket = () => {
    const r = rng(41)
    const body = mesh(
      geo('basket', () =>
        merge([
          tint(xf(new THREE.CylinderGeometry(0.178, 0.13, 0.4, 10, 3), [0, 0, 0]), (c, i) => {
            const row = Math.floor((c.y + 0.2) / 0.1334)
            const seg = Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / (Math.PI * 2)) * 10)
            if (Math.abs(c.y) > 0.199) return '#4a3620'
            return (row + seg) % 2 ? '#c49a55' : i % 2 ? '#a87d3c' : '#ad8340'
          }),
          tint(xf(new THREE.TorusGeometry(0.179, 0.016, 4, 10), [0, 0.2, 0], [Math.PI / 2, 0, 0]), '#7e5a2c'),
          tint(xf(new THREE.TorusGeometry(0.133, 0.014, 4, 10), [0, -0.19, 0], [Math.PI / 2, 0, 0]), '#7e5a2c'),
        ]),
      ),
    )
    const herbs = mesh(
      geo('herbs', () => {
        const parts: THREE.BufferGeometry[] = []
        // 罗汉果：褐绿圆果，堆在篓口
        for (const [x, z] of [
          [-0.07, 0.03],
          [0.06, -0.04],
          [0.0, 0.07],
          [0.08, 0.06],
        ])
          parts.push(
            tint(xf(new THREE.IcosahedronGeometry(0.048, 0), [x, 0.225, z]), r() > 0.5 ? '#6e6a2a' : '#7b5d2b'),
          )
        // 草药：一根茎、三四片叶
        for (const [x, z, h, lean] of [
          [-0.09, -0.05, 0.25, -0.3],
          [0.1, 0.0, 0.21, 0.35],
          [-0.02, 0.09, 0.17, 0.1],
        ]) {
          parts.push(
            tint(xf(new THREE.CylinderGeometry(0.006, 0.008, h, 4), [x, 0.2 + h / 2, z], [0, 0, lean]), '#4b6a2e'),
          )
          for (let k = 0; k < 4; k++) {
            const t = 0.45 + k * 0.17
            const lx = x - Math.sin(lean) * h * t,
              ly = 0.2 + Math.cos(lean) * h * t
            parts.push(
              tint(
                xf(
                  new THREE.IcosahedronGeometry(0.04, 0),
                  [lx + (k % 2 ? 0.03 : -0.03), ly, z],
                  [r() * 2, r() * 2, (k % 2 ? 1 : -1) * 0.7],
                  [1, 0.35, 0.6],
                ),
                k % 2 ? '#3f7a46' : '#5a8f3c',
              ),
            )
          }
        }
        return merge(parts)
      }),
    )
    return group(body, herbs)
  }
  const straps = () =>
    mesh(
      geo('straps', () => {
        const parts: THREE.BufferGeometry[] = []
        for (const x of [-0.1, 0.1]) {
          parts.push(
            tint(xf(new THREE.BoxGeometry(0.035, 0.012, 0.25), [x, 0.2, 0.035], [-0.12, 0, 0]), '#5b3f24'),
            tint(xf(new THREE.BoxGeometry(0.035, 0.24, 0.012), [x, 0.07, -0.128], [0.12, 0, 0]), '#5b3f24'),
          )
        }
        return merge(parts)
      }),
    )

  // ── 山歌阿妹：花头帕 + 银饰 ──
  const wrap = () =>
    mesh(
      geo('wrap', () =>
        merge([
          tint(
            xf(
              new THREE.TorusGeometry(0.126, 0.042, 6, 14),
              [0, 0.162, 0.016],
              [Math.PI / 2 + 0.26, 0, 0],
              [1, 1.14, 1],
            ),
            (c, i) => {
              const a = Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / (Math.PI * 2)) * 14)
              if (c.y > 0.19 && i % 2) return '#1f2430'
              return a % 3 === 0 ? '#1f2430' : a % 3 === 1 ? '#b8322a' : '#c4462f'
            },
          ),
          // 鬓边一大一小两朵花
          ...[
            [-0.15, 0.17, -0.05, 0.034],
            [-0.14, 0.215, 0.03, 0.024],
          ].flatMap(([x, y, z, s]) => [
            ...[0, 1, 2, 3, 4].map(k => {
              const a = (k / 5) * Math.PI * 2
              return tint(
                xf(
                  new THREE.SphereGeometry(1, 6, 4),
                  [x - 0.006, y + Math.sin(a) * s, z + Math.cos(a) * s],
                  [0, 0, 0],
                  [s * 0.35, s * 0.62, s * 0.62],
                ),
                k % 2 ? '#e0607a' : '#d84a64',
              )
            }),
            tint(xf(new THREE.SphereGeometry(s * 0.42, 6, 4), [x - 0.014, y, z]), '#f0c04a'),
          ]),
        ]),
      ),
    )
  const silver = () =>
    mesh(
      geo('silver', () => {
        const parts = [
          tint(
            xf(
              new THREE.TorusGeometry(0.135, 0.007, 4, 14, Math.PI * 0.62),
              [0, 0.19, 0.016],
              [Math.PI / 2 + 0.26, 0, Math.PI * 1.19],
              [1, 1.14, 1],
            ),
            '#e1e4e8',
          ),
        ]
        for (let k = 0; k < 7; k++) {
          const a = -0.65 + k * 0.22
          const x = Math.sin(a) * 0.138,
            z = -Math.cos(a) * 0.155 + 0.016
          parts.push(tint(xf(new THREE.OctahedronGeometry(0.012, 0), [x, 0.135 - (k % 2) * 0.012, z]), '#e9ecef'))
        }
        return merge(parts)
      }),
      metal,
    )

  // ── 鸬鹚渔翁：肩头一只黑鸬鹚（脚在原点，面朝 -Z） ──
  const BIRD = '#1d2523',
    WING = '#3b3327'
  const birdBody = () =>
    mesh(
      geo('bird-body', () =>
        merge([
          tint(xf(new THREE.SphereGeometry(1, 8, 6), [0, 0.12, 0.02], [0.4, 0, 0], [0.06, 0.12, 0.068]), BIRD),
          tint(xf(new THREE.SphereGeometry(1, 6, 4), [-0.052, 0.13, 0.035], [0.45, 0, 0.12], [0.022, 0.1, 0.07]), WING),
          tint(xf(new THREE.SphereGeometry(1, 6, 4), [0.052, 0.13, 0.035], [0.45, 0, -0.12], [0.022, 0.1, 0.07]), WING),
          tint(xf(new THREE.BoxGeometry(0.055, 0.012, 0.13), [0, 0.03, 0.1], [-0.55, 0, 0]), BIRD),
          tint(xf(new THREE.BoxGeometry(0.018, 0.04, 0.05), [-0.025, 0.012, -0.01]), '#2a2a26'),
          tint(xf(new THREE.BoxGeometry(0.018, 0.04, 0.05), [0.025, 0.012, -0.01]), '#2a2a26'),
          tint(xf(new THREE.CylinderGeometry(0.024, 0.03, 0.09, 6), [0, 0.225, -0.02], [-0.2, 0, 0]), BIRD),
        ]),
      ),
    )
  const birdHead = () =>
    mesh(
      geo('bird-head', () =>
        merge([
          tint(xf(new THREE.CylinderGeometry(0.02, 0.024, 0.07, 6), [0, 0.03, 0], [-0.25, 0, 0]), BIRD),
          tint(xf(new THREE.SphereGeometry(1, 7, 5), [0, 0.075, -0.012], [0, 0, 0], [0.032, 0.03, 0.04]), BIRD),
          tint(xf(new THREE.SphereGeometry(1, 6, 4), [0, 0.06, -0.03], [0, 0, 0], [0.026, 0.02, 0.026]), '#e7dfcc'),
          tint(xf(new THREE.SphereGeometry(0.012, 5, 4), [0, 0.058, -0.048]), '#e2b440'),
          tint(xf(new THREE.ConeGeometry(0.011, 0.085, 5), [0, 0.07, -0.09], [-Math.PI / 2 - 0.12, 0, 0]), '#8d7f5c'),
          tint(xf(new THREE.BoxGeometry(0.008, 0.012, 0.014), [0, 0.062, -0.132], [0.5, 0, 0]), '#3b3529'),
          tint(xf(new THREE.SphereGeometry(0.007, 4, 3), [-0.026, 0.082, -0.026]), '#3fbf9a'),
          tint(xf(new THREE.SphereGeometry(0.007, 4, 3), [0.026, 0.082, -0.026]), '#3fbf9a'),
        ]),
      ),
    )
  const bird = () => {
    const b = group(birdBody())
    const h = birdHead()
    h.name = 'bird-head'
    h.position.set(0, 0.255, -0.035)
    b.add(h)
    return b
  }

  // ── 解签先生：竹签筒 + 圆框眼镜 ──
  const tube = () => {
    const r = rng(73)
    return mesh(
      geo('tube', () => {
        const parts = [
          tint(xf(new THREE.CylinderGeometry(0.056, 0.05, 0.2, 8), [0, 0.05, 0]), (_, i) =>
            i % 2 ? '#bda55c' : '#b39a52',
          ),
          tint(xf(new THREE.CylinderGeometry(0.059, 0.059, 0.014, 8), [0, -0.02, 0]), '#8a7438'),
          tint(xf(new THREE.CylinderGeometry(0.059, 0.059, 0.014, 8), [0, 0.13, 0]), '#8a7438'),
          tint(xf(new THREE.CylinderGeometry(0.045, 0.045, 0.004, 8), [0, 0.151, 0]), '#3c2f1c'),
        ]
        for (let k = 0; k < 11; k++) {
          const a = k * 2.4,
            d = 0.012 + r() * 0.026
          const h = 0.17 + r() * 0.05
          const x = Math.cos(a) * d,
            z = Math.sin(a) * d
          const tilt: V3 = [z * 3, 0, -x * 3]
          parts.push(
            tint(xf(new THREE.BoxGeometry(0.009, h, 0.004), [x, 0.07 + h / 2, z], tilt), c =>
              c.y > 0.07 + h - 0.03 ? '#b8322a' : '#dcc690',
            ),
          )
        }
        // 棋盘镜头下要看得见：整体放大一号
        return xf(merge(parts), [0, 0, 0], [0, 0, 0], [1.2, 1.2, 1.2])
      }),
    )
  }
  const glasses = () =>
    mesh(
      geo('glasses', () =>
        merge([
          tint(xf(new THREE.TorusGeometry(0.027, 0.0034, 4, 14), [-0.042, 0.106, -0.138]), '#9a7a3e'),
          tint(xf(new THREE.TorusGeometry(0.027, 0.0034, 4, 14), [0.042, 0.106, -0.138]), '#9a7a3e'),
          tint(xf(new THREE.BoxGeometry(0.03, 0.004, 0.004), [0, 0.112, -0.14]), '#9a7a3e'),
          tint(xf(new THREE.BoxGeometry(0.004, 0.004, 0.1), [-0.07, 0.11, -0.09]), '#9a7a3e'),
          tint(xf(new THREE.BoxGeometry(0.004, 0.004, 0.1), [0.07, 0.11, -0.09]), '#9a7a3e'),
        ]),
      ),
      solid,
      false,
    )

  const SPECS: Record<RoleId, () => GearSpec> = {
    raft: () => ({
      headwear: true,
      parts: [
        {mount: 'head', pos: [0, 0, 0.004], rot: [0.1, 0, 0], bit: 'hat', make: douli},
        {mount: 'spine_03', pos: [0, 0, 0.012], make: cape},
      ],
    }),
    cave: () => ({
      headwear: true,
      parts: [
        {mount: 'head', pos: [0, 0, 0], rot: [-0.06, 0, 0], bit: 'hat', make: hardhat},
        {mount: 'head', pos: [0, 0, 0], rot: [-0.06, 0, 0], bit: 'lamp', make: lamp},
      ],
    }),
    keeper: () => ({
      headwear: false,
      hold: {side: 'l', bend: 0.45, up: [0.5, -0.05, -0.86], fore: [0.05, 0.92, -0.38], spread: 0.12},
      parts: [
        {
          mount: 'hand_l',
          pivot: 'hang',
          pos: [0, 0, 0],
          show: {pos: [0, 0, 0], rot: [0, 0, 0]},
          bit: 'lantern',
          make: lantern,
        },
        {mount: 'pelvis', pivot: 'hang', pos: [0.19, 0.07, -0.02], rot: [0, Math.PI / 2, 0], bit: 'keys', make: keys},
      ],
    }),
    mifen: () => ({
      headwear: true,
      parts: [
        {mount: 'head', pos: [0, 0, 0], bit: 'hat', make: scarf},
        {mount: 'spine_03', pos: [0, 0, 0], make: bib},
        {mount: 'pelvis', pos: [0, 0, 0], make: skirt},
      ],
    }),
    ball: () => ({
      headwear: false,
      hold: {side: 'r', bend: 0.5, up: [0.32, -0.3, -0.9], fore: [-0.3, 0.86, -0.42]},
      parts: [
        {
          mount: 'hand_r',
          pivot: 'hang',
          pos: [0, 0, 0],
          show: {pos: [0, 0.2, -0.02], rot: [0, 0, 0]},
          bit: 'ball',
          make: ball,
        },
      ],
    }),
    carpenter: () => ({
      headwear: false,
      hold: {side: 'r', bend: 0.32, up: [0.38, -0.72, -0.58], fore: [-0.12, 0.62, -0.78]},
      parts: [
        {
          mount: 'hand_r',
          pivot: 'hang',
          // 尺翼斜着朝外前方：从身后、侧面看都是个「L」
          pos: [0.025, 0, 0],
          rot: [0, -0.8, 0],
          show: {pos: [-0.03, 0.02, -0.02], rot: [Math.PI / 2, -1.15, -Math.PI / 2]},
          bit: 'ruler',
          make: ruler,
        },
      ],
    }),
    doctor: () => ({
      headwear: false,
      parts: [
        {mount: 'spine_03', pos: [0, 0.12, 0.29], rot: [0.16, 0, 0], bit: 'basket', make: basket},
        {mount: 'spine_03', pos: [0, 0, 0], make: straps},
      ],
    }),
    singer: () => ({
      headwear: true,
      parts: [
        {mount: 'head', pos: [0, 0, 0], bit: 'hat', make: wrap},
        {mount: 'head', pos: [0, 0, 0], make: silver},
      ],
    }),
    cormorant: () => ({
      headwear: false,
      parts: [{mount: 'spine_03', pos: [-0.19, 0.178, 0.025], bit: 'bird', make: bird}],
    }),
    oracle: () => ({
      headwear: false,
      hold: {side: 'r', bend: 1.15, up: [0.16, -0.8, -0.55], fore: [-0.6, 0.42, -0.68]},
      parts: [
        {
          mount: 'hand_r',
          pivot: 'hold',
          pos: [0, 0, -0.03],
          show: {pos: [0, -0.07, -0.02], rot: [0, 0, 0]},
          bit: 'tube',
          make: tube,
        },
        {mount: 'head', pos: [0, 0, 0], make: glasses},
      ],
    }),
  }

  return {spec: (role: RoleId): GearSpec => SPECS[role](), ink}
}

export type GearModels = ReturnType<typeof createGearModels>
