import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js'
import {HOSP_DOORS, HOSP_DOOR_HALF_WIDTH} from './frame.ts'
import {
  ARCH_ER,
  ATRIUM_Y,
  BAYS,
  BAY_CURTAIN_Z,
  BAY_W,
  BAY_X0,
  BEDS,
  COLUMNS,
  COLUMN_R,
  DEPTH,
  ER_WALL_Z,
  HALF,
  KIOSKS,
  NURSE_STATION,
  PHARMACY,
  PLANTS,
  REG_COUNTER,
  REG_WINDOWS,
  RESUS,
  RESUS_BED,
  SEAT_ROWS,
  STOREY_Y,
  TRIAGE,
  WALLS,
  WARDS,
  WARD_ROOM_X,
  WARD_WALL_X,
  ARCH_WARD,
  type Rect,
} from './layout.ts'
import {createAmbulanceModel, type AmbulanceModel} from './ambulance-model.ts'

/**
 * 门急诊楼 look (sg claude, IDOK-950). Clean modern Chinese hospital: pale terrazzo floor that catches the light,
 * white walls with a teal care stripe and handrails, a double-height atrium under a skylight (light shafts with
 * drifting dust), warm wood on the counters, the ER under cooler light with red–blue ambulance strobes washing in
 * through the ambulance door, ECG monitors that run, and a 抢救室 under a big surgical lamp.
 *
 * Lit with an environment map (RoomEnvironment) plus a few point lights, rendered with ACES tone mapping by the
 * runtime. About 30 draw calls before the people.
 */
export interface HospitalScene {
  readonly scene: THREE.Scene
  readonly triangles: number
  readonly meshes: number
  /** `night` 0..1 follows the street sky; `player` opens the sliding doors; `t` seconds since mount. */
  update(dt: number, night: number, player: {x: number; z: number}): void
  /** Gurney between the two paramedics (layout people 50/51): centre and yaw, or null when hidden. */
  setGurney(pose: {x: number; z: number; yaw: number; loaded: boolean} | null): void
  /** The resus lamp glow, brighter while the player wakes (0..1). */
  setResusFocus(k: number): void
  dispose(): void
}

const FONT = '"PingFang SC","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei","Heiti SC",sans-serif'
const TEAL = 0x1f8f86,
  TEAL_DEEP = 0x13615c,
  WHITE = 0xf3f2ee,
  WALL_C = 0xeceae4,
  WALL_LOW = 0xd6dcd9,
  WOOD = 0xb88a5c
const STEEL = 0xc3cacd,
  STEEL_DARK = 0x6f7a80,
  HOUSING = 0x1f2a30,
  SEAT = 0x2f7fa6,
  RED = 0xc8282e,
  BED = 0xe7ecee

type Paint = (g: CanvasRenderingContext2D, w: number, h: number) => void
interface Label {
  readonly w: number
  readonly h: number
  readonly paint: Paint
  readonly s?: number
}

function buildAtlas(labels: Record<string, Label>): {
  texture: THREE.CanvasTexture
  uv: Record<string, [number, number, number, number]>
} {
  const size = 2048
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const uv: Record<string, [number, number, number, number]> = {}
  let x = 0,
    y = 0,
    row = 0
  for (const [key, label] of Object.entries(labels)) {
    const scale = label.s ?? 1,
      w = Math.ceil(label.w * scale),
      h = Math.ceil(label.h * scale)
    if (x + w > size) {
      x = 0
      y += row + 4
      row = 0
    }
    if (y + h > size) console.warn(`Hospital sign atlas overflow at ${key}`)
    g.save()
    g.translate(x, y)
    g.beginPath()
    g.rect(0, 0, w, h)
    g.clip()
    g.scale(scale, scale)
    label.paint(g, label.w, label.h)
    g.restore()
    uv[key] = [(x + 1) / size, 1 - (y + h - 1) / size, (x + w - 1) / size, 1 - (y + 1) / size]
    x += w + 4
    row = Math.max(row, h)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return {texture, uv}
}

function text(
  g: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  px: number,
  color: string,
  align: CanvasTextAlign = 'left',
  weight = 600,
) {
  g.font = `${weight} ${px}px ${FONT}`
  g.fillStyle = color
  g.textAlign = align
  g.textBaseline = 'middle'
  g.fillText(s, x, y)
}

function cross(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string) {
  g.fillStyle = color
  g.beginPath()
  g.roundRect(cx - s * 0.17, cy - s * 0.5, s * 0.34, s, s * 0.05)
  g.fill()
  g.beginPath()
  g.roundRect(cx - s * 0.5, cy - s * 0.17, s, s * 0.34, s * 0.05)
  g.fill()
}

function arrowShape(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, angle: number, color: string) {
  g.save()
  g.translate(cx, cy)
  g.rotate(angle)
  g.fillStyle = color
  g.beginPath()
  g.moveTo(r, 0)
  g.lineTo(0, -r * 0.8)
  g.lineTo(0, -r * 0.32)
  g.lineTo(-r, -r * 0.32)
  g.lineTo(-r, r * 0.32)
  g.lineTo(0, r * 0.32)
  g.lineTo(0, r * 0.8)
  g.closePath()
  g.fill()
  g.restore()
}

/** Teal wayfinding plate: white Chinese, pale English, an optional arrow. */
function plate(zh: string, en: string, arrow?: number, accent = '#1f8f86'): Paint {
  return (g, w, h) => {
    g.fillStyle = accent
    g.fillRect(0, 0, w, h)
    g.fillStyle = 'rgba(255,255,255,.1)'
    g.fillRect(0, 0, w, h * 0.1)
    const left = arrow !== undefined ? h * 1.05 : h * 0.35
    if (arrow !== undefined) arrowShape(g, h * 0.55, h / 2, h * 0.28, arrow, '#fff')
    text(g, zh, left, h * 0.38, h * 0.42, '#fff', 'left', 700)
    text(g, en, left, h * 0.76, h * 0.2, 'rgba(255,255,255,.82)', 'left', 500)
  }
}

function labels(): Record<string, Label> {
  const out: Record<string, Label> = {}
  out.hospital = {
    w: 1536,
    h: 256,
    paint: (g, w, h) => {
      g.fillStyle = '#f7f6f2'
      g.fillRect(0, 0, w, h)
      cross(g, 140, h / 2, 150, '#c8282e')
      text(g, '桂林市人民医院', 260, h * 0.4, 120, '#1c4f4b', 'left', 800)
      text(g, "GUILIN PEOPLE'S HOSPITAL", 264, h * 0.8, 46, '#3c7a74', 'left', 600)
    },
  }
  out.lobby = {w: 1024, h: 192, paint: plate('门诊大厅', 'Outpatient Hall')}
  out.er = {
    w: 1024,
    h: 192,
    paint: (g, w, h) => {
      g.fillStyle = '#c8282e'
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#fff'
      g.beginPath()
      g.arc(h * 0.55, h / 2, h * 0.36, 0, Math.PI * 2)
      g.fill()
      cross(g, h * 0.55, h / 2, h * 0.46, '#c8282e')
      text(g, '急诊', h * 1.1, h * 0.38, 86, '#fff', 'left', 800)
      text(g, 'EMERGENCY', h * 1.12, h * 0.78, 40, 'rgba(255,255,255,.88)', 'left', 600)
      text(g, '24h', w - 40, h / 2, 64, '#fff', 'right', 800)
    },
  }
  out.erLit = {
    w: 1024,
    h: 256,
    s: 0.75,
    paint: (g, w, h) => {
      g.fillStyle = '#1b1f22'
      g.fillRect(0, 0, w, h)
      text(g, '急 诊', w * 0.36, h / 2, 150, '#ff3b3b', 'center', 900)
      text(g, '120', w * 0.8, h / 2, 120, '#ffffff', 'center', 900)
    },
  }
  out.resus = {w: 768, h: 160, s: 0.75, paint: plate('抢救室', 'Resuscitation', undefined, '#b3262b')}
  out.toEr = {w: 1024, h: 160, s: 0.75, paint: plate('急诊 · 抢救室', 'Emergency · Resus', Math.PI / 2, '#b3262b')}
  out.toWard = {w: 1024, h: 160, s: 0.75, paint: plate('住院部 · 病房', 'Inpatient Wards', Math.PI)}
  out.toLobby = {w: 1024, h: 160, s: 0.75, paint: plate('门诊大厅 · 出口', 'Outpatient Hall · Exit', 0)}
  out.reg = {
    w: 1536,
    h: 192,
    paint: (g, w, h) => {
      g.fillStyle = '#183c39'
      g.fillRect(0, 0, w, h)
      text(g, '挂号 · 收费', 60, h * 0.38, 82, '#fff', 'left', 800)
      text(g, 'Registration · Payment', 64, h * 0.78, 38, '#a8dcd5', 'left', 500)
      text(g, '医保 · 自费 · 扫码支付', w - 60, h / 2, 48, '#f1d38a', 'right', 600)
    },
  }
  REG_WINDOWS.forEach((_, i) => {
    out[`win-${i}`] = {
      w: 256,
      h: 96,
      s: 0.5,
      paint: (g, w, h) => {
        g.fillStyle = '#0f1517'
        g.fillRect(0, 0, w, h)
        text(g, `${i + 1}`, 46, h / 2, 64, '#ffcf4a', 'center', 800)
        text(g, i === 4 ? '医保窗口' : '挂号收费', 92, h / 2, 34, '#e9f3f1', 'left', 600)
      },
    }
  })
  out.pharmacy = {w: 768, h: 160, s: 0.75, paint: plate('药房 · 取药', 'Pharmacy', undefined, '#2c6f9c')}
  out.triage = {
    w: 1024,
    h: 160,
    s: 0.75,
    paint: (g, w, h) => {
      g.fillStyle = '#f7f6f2'
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#1f8f86'
      g.fillRect(0, h - 22, w, 22)
      text(g, '导诊台 · 预检分诊', w / 2, h * 0.42, 64, '#1c4f4b', 'center', 800)
    },
  }
  out.kiosk = {w: 512, h: 128, s: 0.5, paint: plate('自助机', 'Self-service')}
  out.station = {w: 768, h: 128, s: 0.5, paint: plate('护士站', 'Nurse Station')}
  out.quiet = {
    w: 512,
    h: 256,
    s: 0.5,
    paint: (g, w, h) => {
      g.fillStyle = '#f7f6f2'
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#1f8f86'
      g.beginPath()
      g.arc(w / 2, h * 0.36, 60, 0, Math.PI * 2)
      g.fill()
      text(g, '嘘', w / 2, h * 0.37, 70, '#fff', 'center', 800)
      text(g, '请保持安静', w / 2, h * 0.78, 46, '#1c4f4b', 'center', 700)
    },
  }
  out.poster = {
    w: 512,
    h: 768,
    s: 0.5,
    paint: (g, w, h) => {
      const grad = g.createLinearGradient(0, 0, 0, h)
      grad.addColorStop(0, '#e6f4f1')
      grad.addColorStop(1, '#bfe2dc')
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#1f8f86'
      g.beginPath()
      g.arc(w / 2, h * 0.3, 120, 0, Math.PI * 2)
      g.fill()
      g.strokeStyle = '#fff'
      g.lineWidth = 18
      g.lineCap = 'round'
      g.beginPath()
      g.moveTo(w / 2 - 70, h * 0.3)
      g.lineTo(w / 2 - 30, h * 0.3)
      g.lineTo(w / 2 - 10, h * 0.22)
      g.lineTo(w / 2 + 15, h * 0.38)
      g.lineTo(w / 2 + 35, h * 0.3)
      g.lineTo(w / 2 + 70, h * 0.3)
      g.stroke()
      text(g, '健康桂林', w / 2, h * 0.58, 76, '#13615c', 'center', 800)
      text(g, '规律作息 · 适量运动', w / 2, h * 0.7, 36, '#245e59', 'center', 600)
      text(g, '合理膳食 · 定期体检', w / 2, h * 0.78, 36, '#245e59', 'center', 600)
    },
  }
  for (let k = 1; k <= 3; k++)
    out[`ward-${k}`] = {w: 384, h: 128, s: 0.5, paint: plate(`${k}0${k} 病房`, `Ward ${k}0${k}`)}
  for (let k = 1; k <= 5; k++) {
    out[`bay-${k}`] = {
      w: 256,
      h: 96,
      s: 0.5,
      paint: (g, w, h) => {
        g.fillStyle = '#b3262b'
        g.fillRect(0, 0, w, h)
        text(g, `留观 ${k}`, w / 2, h / 2, 46, '#fff', 'center', 700)
      },
    }
  }
  return out
}

function canvasTexture(w: number, h: number, paint: Paint, repeat?: [number, number]): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  paint(c.getContext('2d')!, w, h)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(repeat[0], repeat[1])
  }
  t.anisotropy = 8
  return t
}

/** Seeded random for the decor scatter (same hall every visit). */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

export function createHospitalScene(opts: {renderer?: THREE.WebGLRenderer; lite?: boolean} = {}): HospitalScene {
  const scene = new THREE.Scene()
  scene.name = 'hospital'
  const lite = !!opts.lite
  const disposables: {dispose(): void}[] = []
  const keep = <T extends {dispose(): void}>(x: T) => (disposables.push(x), x)
  let triangles = 0
  let meshes = 0
  const add = <T extends THREE.Mesh | THREE.InstancedMesh | THREE.Points>(mesh: T, still = true): T => {
    const g = mesh.geometry
    const count =
      (g.index ? g.index.count : g.getAttribute('position').count) / ((mesh as THREE.Points).isPoints ? 1 : 3)
    triangles += count * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1)
    meshes++
    if (still) {
      mesh.matrixAutoUpdate = false
      mesh.updateMatrix()
    }
    scene.add(mesh)
    return mesh
  }

  // ---- environment: soft studio reflections for the glossy floor, counters, steel ---------------------------------
  if (opts.renderer) {
    try {
      const pmrem = new THREE.PMREMGenerator(opts.renderer)
      const room = new RoomEnvironment()
      const envRT = pmrem.fromScene(room, 0.03)
      scene.environment = envRT.texture
      keep(envRT)
      pmrem.dispose()
      room.traverse(o => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        ;(m.material as THREE.Material | undefined)?.dispose?.()
      })
    } catch {
      /* plain lights only */
    }
  }
  scene.environmentIntensity = 0.42

  // ---- vertex-coloured solids, four finishes, one draw call each ------------------------------------------------
  type Finish = 'matte' | 'gloss' | 'steel' | 'glow'
  const parts: Record<Finish, THREE.BufferGeometry[]> = {matte: [], gloss: [], steel: [], glow: []}
  const tint = new THREE.Color()
  /** Darken toward the floor: cheap baked ambient occlusion along every wall foot. */
  function paint(geo: THREE.BufferGeometry, color: number, ao = true) {
    const pos = geo.getAttribute('position'),
      normals = geo.getAttribute('normal')
    const colors = new Float32Array(pos.count * 3)
    tint.setHex(color)
    for (let i = 0; i < pos.count; i++) {
      let shade = normals && normals.getY(i) < -0.5 ? 0.8 : 1
      if (ao) shade *= 0.8 + 0.2 * Math.min(1, pos.getY(i) / 0.9)
      colors[i * 3] = tint.r * shade
      colors[i * 3 + 1] = tint.g * shade
      colors[i * 3 + 2] = tint.b * shade
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  }
  function box(
    color: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    finish: Finish = 'matte',
    ao = true,
  ) {
    if (maxX - minX < 1e-3 || maxY - minY < 1e-3 || maxZ - minZ < 1e-3) return
    const geo = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ).toNonIndexed()
    geo.deleteAttribute('uv')
    geo.translate((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2)
    paint(geo, color, ao && finish !== 'glow')
    parts[finish].push(geo)
  }
  const boxR = (color: number, r: Rect, minY: number, maxY: number, finish: Finish = 'matte') =>
    box(color, r.minX, r.maxX, minY, maxY, r.minZ, r.maxZ, finish)
  function cyl(
    color: number,
    cx: number,
    cz: number,
    r: number,
    minY: number,
    maxY: number,
    sides = 12,
    finish: Finish = 'matte',
    rTop = r,
  ) {
    const geo = new THREE.CylinderGeometry(rTop, r, maxY - minY, sides, 1).toNonIndexed()
    geo.deleteAttribute('uv')
    geo.translate(cx, (minY + maxY) / 2, cz)
    paint(geo, color, false)
    parts[finish].push(geo)
  }
  function ring(
    color: number,
    cx: number,
    cz: number,
    rIn: number,
    rOut: number,
    minY: number,
    maxY: number,
    from = 0,
    len = Math.PI * 2,
    finish: Finish = 'gloss',
  ) {
    const s = new THREE.Shape()
    s.absarc(0, 0, rOut, from, from + len, false)
    s.absarc(0, 0, rIn, from + len, from, true)
    const geo = new THREE.ExtrudeGeometry(s, {
      depth: maxY - minY,
      bevelEnabled: false,
      curveSegments: 24,
    }).toNonIndexed()
    geo.deleteAttribute('uv')
    geo.rotateX(-Math.PI / 2)
    geo.translate(cx, minY, cz)
    paint(geo, color, false)
    parts[finish].push(geo)
  }

  const W = DEPTH,
    H = HALF

  // Shell: outer walls (the street glass is separate), the inner walls from the layout, skirting and a teal care
  // stripe with a handrail along every corridor wall.
  box(WALL_C, -W - 0.3, -W, 0, ATRIUM_Y, -H, H)
  box(WALL_C, -W, 0, 0, ATRIUM_Y, -H - 0.3, -H)
  box(WALL_C, -W, 0, 0, ATRIUM_Y, H, H + 0.3)
  for (const r of WALLS) {
    const fabric = r.id.startsWith('bay-part')
    const glassFront = r.id.startsWith('w-resus-n')
    if (fabric) continue
    const top =
      r.minZ >= ER_WALL_Z - 0.2 && r.maxX <= WARD_WALL_X + 0.2 && !r.id.startsWith('w-ward')
        ? STOREY_Y
        : r.id.startsWith('w-ward')
          ? ATRIUM_Y
          : STOREY_Y
    if (glassFront) {
      boxR(WALL_LOW, r, 0, 1.0)
      boxR(STEEL_DARK, r, 2.6, STOREY_Y)
      continue
    }
    boxR(WALL_C, r, 0, top)
  }
  // The atrium side of the z = -6 wall and the ward arch wall go to the atrium ceiling above the storey.
  box(WALL_C, -26, 0, STOREY_Y, ATRIUM_Y, ER_WALL_Z - 0.15, ER_WALL_Z + 0.15)
  // Lintels over the arches.
  box(WALL_C, ARCH_ER.minX, ARCH_ER.maxX, 3.0, STOREY_Y, ER_WALL_Z - 0.15, ER_WALL_Z + 0.15)
  box(WALL_C, -32, -28, 2.6, STOREY_Y, ER_WALL_Z - 0.15, ER_WALL_Z + 0.15)
  box(WALL_C, WARD_WALL_X - 0.15, WARD_WALL_X + 0.15, 3.4, ATRIUM_Y, ARCH_WARD.minZ, ARCH_WARD.maxZ)
  box(TEAL, WARD_WALL_X + 0.14, WARD_WALL_X + 0.2, 3.4, 3.62, ARCH_WARD.minZ - 0.3, ARCH_WARD.maxZ + 0.3, 'gloss')
  for (const w of WARDS)
    box(WALL_C, WARD_ROOM_X - 0.15, WARD_ROOM_X + 0.15, 2.3, STOREY_Y, w.door - 0.95, w.door + 0.95)
  box(WALL_C, RESUS.doorMinX, RESUS.doorMaxX, 2.6, STOREY_Y, RESUS.maxZ - 0.15, RESUS.maxZ + 0.15)

  // Care stripe + handrail runs (a run per straight wall face that people walk along).
  const runs: [number, number, number, number, 'x' | 'z'][] = [
    // [fixed, from, to, side offset, axis along]
    [ER_WALL_Z - 0.15, -W, -32, -1, 'x'],
    [ER_WALL_Z - 0.15, -28, -14, -1, 'x'],
    [ER_WALL_Z - 0.15, -8, 0, -1, 'x'],
    [-H, -W, BAY_X0, 1, 'x'],
    [-H, RESUS.maxX, 0, 1, 'x'],
    [WARD_ROOM_X + 0.15, -6, -1.7, 1, 'z'],
    [WARD_ROOM_X + 0.15, 0.2, 8.8, 1, 'z'],
    [WARD_ROOM_X + 0.15, 10.7, 19.55, 1, 'z'],
    [WARD_ROOM_X + 0.15, 21.45, H, 1, 'z'],
    [WARD_WALL_X - 0.15, -6, ARCH_WARD.minZ, -1, 'z'],
    [WARD_WALL_X - 0.15, ARCH_WARD.maxZ, H, -1, 'z'],
  ]
  for (const [fixed, a, b, side, axis] of runs) {
    const o = side * 0.02
    if (axis === 'x') {
      box(TEAL, a, b, 0.9, 1.02, fixed + o - 0.015, fixed + o + 0.015, 'gloss', false)
      box(STEEL, a, b, 0.86, 0.92, fixed + side * 0.09 - 0.03, fixed + side * 0.09 + 0.03, 'steel', false)
      box(0xb9c4c2, a, b, 0, 0.12, fixed + o - 0.012, fixed + o + 0.012, 'matte', false)
    } else {
      box(TEAL, fixed + o - 0.015, fixed + o + 0.015, 0.9, 1.02, a, b, 'gloss', false)
      box(STEEL, fixed + side * 0.09 - 0.03, fixed + side * 0.09 + 0.03, 0.86, 0.92, a, b, 'steel', false)
      box(0xb9c4c2, fixed + o - 0.012, fixed + o + 0.012, 0, 0.12, a, b, 'matte', false)
    }
  }

  // Atrium: a mezzanine balcony along the north wall with a glass parapet (the outpatient floor above), and the
  // registration counter beneath it.
  box(WHITE, -26, 0, 4.6, 5.1, 20.2, H, 'matte', false)
  box(WOOD, -26, 0, 4.45, 4.62, 20.2, 20.35, 'gloss', false)
  box(STEEL, -26, 0, 6.08, 6.14, 20.25, 20.31, 'steel', false)
  for (let x = -25.5; x <= -0.4; x += 2.5) box(STEEL, x - 0.03, x + 0.03, 5.1, 6.1, 20.26, 20.3, 'steel', false)
  // Counter: wood front with a teal kick, white top, glass screens and window numbers.
  boxR(WOOD, REG_COUNTER, 0, 1.08, 'gloss')
  box(TEAL_DEEP, REG_COUNTER.minX, REG_COUNTER.maxX, 0, 0.14, REG_COUNTER.minZ - 0.02, REG_COUNTER.minZ, 'gloss')
  box(
    WHITE,
    REG_COUNTER.minX - 0.05,
    REG_COUNTER.maxX + 0.05,
    1.08,
    1.13,
    REG_COUNTER.minZ - 0.12,
    REG_COUNTER.maxZ,
    'gloss',
  )
  box(0xdcd8cf, -23.2, -6.8, 0, 3.6, 25.4, H, 'matte')
  for (const x of REG_WINDOWS) {
    box(STEEL, x - 1.32, x - 1.26, 1.13, 2.4, REG_COUNTER.minZ + 0.3, REG_COUNTER.minZ + 0.36, 'steel', false)
    box(HOUSING, x - 0.45, x + 0.45, 2.55, 2.85, REG_COUNTER.minZ + 0.3, REG_COUNTER.minZ + 0.38, 'gloss', false)
    // Monitors and card readers on the desk.
    box(0x1b2023, x - 0.3, x + 0.3, 1.15, 1.55, 24.05, 24.1, 'gloss', false)
    box(0x2b3135, x + 0.45, x + 0.62, 1.13, 1.2, 23.5, 23.7, 'gloss', false)
  }
  box(
    STEEL,
    REG_WINDOWS[4]! + 1.26,
    REG_WINDOWS[4]! + 1.32,
    1.13,
    2.4,
    REG_COUNTER.minZ + 0.3,
    REG_COUNTER.minZ + 0.36,
    'steel',
    false,
  )
  // Pharmacy recess on the ward wall.
  boxR(0x2c6f9c, PHARMACY, 0, 1.05, 'gloss')
  box(WHITE, PHARMACY.minX, PHARMACY.maxX + 0.08, 1.05, 1.1, PHARMACY.minZ, PHARMACY.maxZ, 'gloss')
  for (let z = PHARMACY.minZ; z <= PHARMACY.maxZ + 1e-3; z += (PHARMACY.maxZ - PHARMACY.minZ) / 3)
    box(STEEL, PHARMACY.maxX - 0.03, PHARMACY.maxX + 0.03, 1.1, 2.6, z - 0.03, z + 0.03, 'steel', false)
  // Triage desk: a curved white desk with a wood top and teal light line.
  ring(WHITE, TRIAGE.x, TRIAGE.z, TRIAGE.radius - 0.55, TRIAGE.radius, 0, 1.02, Math.PI * 0.15, Math.PI * 1.7)
  ring(WOOD, TRIAGE.x, TRIAGE.z, TRIAGE.radius - 0.62, TRIAGE.radius + 0.06, 1.02, 1.08, Math.PI * 0.15, Math.PI * 1.7)
  ring(
    0x7ff0e0,
    TRIAGE.x,
    TRIAGE.z,
    TRIAGE.radius + 0.005,
    TRIAGE.radius + 0.02,
    0.12,
    0.16,
    Math.PI * 0.15,
    Math.PI * 1.7,
    'glow',
  )
  box(0x1b2023, TRIAGE.x - 0.35, TRIAGE.x + 0.35, 1.1, 1.5, TRIAGE.z + 0.7, TRIAGE.z + 0.75, 'gloss', false)
  cyl(STEEL_DARK, TRIAGE.x, TRIAGE.z, 0.05, 1.08, 4.2, 6, 'steel')
  box(HOUSING, TRIAGE.x - 1.6, TRIAGE.x + 1.6, 4.2, 4.95, TRIAGE.z - 0.06, TRIAGE.z + 0.06, 'gloss', false)
  // Self-service kiosks.
  for (let z = KIOSKS.minZ + 0.5; z < KIOSKS.maxZ; z += 1.25) {
    box(WHITE, KIOSKS.minX, KIOSKS.maxX, 0, 1.25, z - 0.38, z + 0.38, 'gloss')
    box(0x112026, KIOSKS.minX - 0.02, KIOSKS.minX, 0.95, 1.55, z - 0.3, z + 0.3, 'gloss', false)
    box(TEAL, KIOSKS.minX + 0.05, KIOSKS.maxX, 1.55, 1.7, z - 0.38, z + 0.38, 'gloss', false)
  }
  // Waiting seats: blue shells on a steel beam, four per 2 m, armrests.
  for (const r of SEAT_ROWS) {
    const cz = (r.minZ + r.maxZ) / 2
    box(STEEL, r.minX, r.maxX, 0.34, 0.4, cz - 0.05, cz + 0.05, 'steel', false)
    for (let x = r.minX + 0.1; x <= r.maxX - 0.1; x += 2)
      for (const y of [0]) box(STEEL_DARK, x - 0.03, x + 0.03, y, 0.34, cz - 0.2, cz + 0.2, 'steel', false)
    for (let x = r.minX + 0.3; x <= r.maxX - 0.29; x += 0.58) {
      box(SEAT, x - 0.26, x + 0.26, 0.42, 0.48, cz - 0.24, cz + 0.22, 'gloss', false)
      box(SEAT, x - 0.26, x + 0.26, 0.48, 0.9, cz - 0.3, cz - 0.22, 'gloss', false)
      box(STEEL, x + 0.27, x + 0.3, 0.48, 0.66, cz - 0.22, cz + 0.2, 'steel', false)
    }
  }
  // Columns: white with a teal band and wayfinding faces.
  for (const c of COLUMNS) {
    cyl(WHITE, c.x, c.z, COLUMN_R, 0, ATRIUM_Y, 16, 'gloss')
    cyl(TEAL, c.x, c.z, COLUMN_R + 0.015, 2.2, 2.38, 16, 'gloss')
  }
  // Plants: terracotta planter, layered foliage.
  const leafy = rng(950)
  for (const p of PLANTS) {
    cyl(0xb56b46, p.x, p.z, 0.3, 0, 0.55, 10, 'matte', 0.34)
    for (let k = 0; k < 5; k++) {
      const a = k * 1.3,
        r = 0.12 + leafy() * 0.1
      const geo = new THREE.IcosahedronGeometry(0.32 + leafy() * 0.14, 0).toNonIndexed()
      geo.deleteAttribute('uv')
      geo.translate(p.x + Math.cos(a) * r, 0.85 + k * 0.17, p.z + Math.sin(a) * r)
      paint(geo, k % 2 ? 0x3f7d4a : 0x2f6a3d, false)
      parts.matte.push(geo)
    }
  }

  // ER: nurse station with monitors and a raised wood ledge; bays with curtain rails and medical gas panels.
  boxR(WHITE, NURSE_STATION, 0, 1.0, 'gloss')
  box(
    WOOD,
    NURSE_STATION.minX - 0.08,
    NURSE_STATION.maxX + 0.08,
    1.0,
    1.12,
    NURSE_STATION.minZ - 0.08,
    NURSE_STATION.maxZ + 0.08,
    'gloss',
  )
  box(TEAL, NURSE_STATION.minX, NURSE_STATION.maxX, 0.08, 0.2, NURSE_STATION.maxZ, NURSE_STATION.maxZ + 0.02, 'gloss')
  for (let x = NURSE_STATION.minX + 0.9; x < NURSE_STATION.maxX; x += 1.6)
    box(0x1b2023, x - 0.28, x + 0.28, 1.12, 1.48, NURSE_STATION.minZ + 0.5, NURSE_STATION.minZ + 0.55, 'gloss', false)
  box(
    HOUSING,
    NURSE_STATION.minX + 0.5,
    NURSE_STATION.maxX - 0.5,
    3.15,
    3.55,
    (NURSE_STATION.minZ + NURSE_STATION.maxZ) / 2 - 0.05,
    (NURSE_STATION.minZ + NURSE_STATION.maxZ) / 2 + 0.05,
    'gloss',
    false,
  )
  for (let k = 0; k <= 5; k++) {
    const x = BAY_X0 + BAY_W * k
    box(STEEL, x - 0.02, x + 0.02, 2.55, 2.6, -H, BAY_CURTAIN_Z, 'steel', false)
  }
  box(STEEL, BAY_X0, BAY_X0 + BAY_W * 5, 2.55, 2.6, BAY_CURTAIN_Z - 0.02, BAY_CURTAIN_Z + 0.02, 'steel', false)
  for (const cx of BAYS) {
    box(0xd9e4e2, cx - 1.2, cx + 1.2, 1.25, 1.65, -H + 0.01, -H + 0.07, 'gloss', false)
    for (const dx of [-0.8, -0.4, 0.4, 0.8])
      cyl(dx < 0 ? 0x3a86c8 : 0x34a853, cx + dx, -H + 0.1, 0.04, 1.42, 1.48, 6, 'gloss')
  }

  // Beds: frame, mattress, pillow, folded blanket; rails; bedside cabinet; IV pole; monitor on an arm.
  const monitors: [number, number, number, number][] = []
  const bedsAll = [...BEDS, {id: 'resus', rect: RESUS_BED, head: {x: 0, z: -1}, occupied: false}]
  for (const b of bedsAll) {
    const r = b.rect,
      alongX = Math.abs(b.head.x) > 0.5
    box(STEEL_DARK, r.minX + 0.05, r.maxX - 0.05, 0.1, 0.42, r.minZ + 0.05, r.maxZ - 0.05, 'steel')
    box(BED, r.minX, r.maxX, 0.42, 0.6, r.minZ, r.maxZ, 'gloss')
    box(0xf8f8f6, r.minX + 0.04, r.maxX - 0.04, 0.6, 0.7, r.minZ + 0.04, r.maxZ - 0.04, 'matte', false)
    const hx = alongX ? (b.head.x < 0 ? r.minX : r.maxX) : (r.minX + r.maxX) / 2
    const hz = alongX ? (r.minZ + r.maxZ) / 2 : b.head.z < 0 ? r.minZ : r.maxZ
    // Headboard and pillow.
    if (alongX) {
      box(BED, hx - 0.04, hx + 0.04, 0.42, 1.05, r.minZ, r.maxZ, 'gloss')
      box(
        0xffffff,
        hx - b.head.x * 0.42 - 0.2,
        hx - b.head.x * 0.42 + 0.2,
        0.7,
        0.8,
        r.minZ + 0.12,
        r.maxZ - 0.12,
        'matte',
        false,
      )
    } else {
      box(BED, r.minX, r.maxX, 0.42, 1.05, hz - 0.04, hz + 0.04, 'gloss')
      box(
        0xffffff,
        r.minX + 0.12,
        r.maxX - 0.12,
        0.7,
        0.8,
        hz - b.head.z * 0.42 - 0.2,
        hz - b.head.z * 0.42 + 0.2,
        'matte',
        false,
      )
    }
    // Side rails.
    if (alongX)
      for (const z of [r.minZ - 0.02, r.maxZ + 0.02])
        box(STEEL, r.minX + 0.4, r.maxX - 0.5, 0.7, 0.78, z - 0.02, z + 0.02, 'steel', false)
    else
      for (const x of [r.minX - 0.02, r.maxX + 0.02])
        box(STEEL, x - 0.02, x + 0.02, 0.7, 0.78, r.minZ + 0.5, r.maxZ - 0.4, 'steel', false)
    // Empty beds get a folded teal blanket; occupied ones are covered by people.ts.
    if (!b.occupied && b.id !== 'resus') {
      if (alongX)
        box(
          0x5fb3a8,
          (r.minX + r.maxX) / 2 - b.head.x * 0.55 - 0.3,
          (r.minX + r.maxX) / 2 - b.head.x * 0.55 + 0.3,
          0.7,
          0.78,
          r.minZ + 0.08,
          r.maxZ - 0.08,
          'matte',
          false,
        )
      else
        box(
          0x5fb3a8,
          r.minX + 0.08,
          r.maxX - 0.08,
          0.7,
          0.78,
          (r.minZ + r.maxZ) / 2 - b.head.z * 0.55 - 0.3,
          (r.minZ + r.maxZ) / 2 - b.head.z * 0.55 + 0.3,
          'matte',
          false,
        )
    }
    // Bedside cabinet beside the head, IV pole and monitor on the other side.
    const sx = alongX ? hx - b.head.x * 0.35 : r.maxX + 0.35,
      sz = alongX ? r.maxZ + 0.35 : hz - b.head.z * 0.35
    box(WHITE, sx - 0.22, sx + 0.22, 0, 0.75, sz - 0.22, sz + 0.22, 'gloss')
    box(WOOD, sx - 0.23, sx + 0.23, 0.75, 0.78, sz - 0.23, sz + 0.23, 'gloss', false)
    const px = alongX ? hx - b.head.x * 0.3 : r.minX - 0.3,
      pz = alongX ? r.minZ - 0.3 : hz - b.head.z * 0.3
    cyl(STEEL, px, pz, 0.016, 0, 1.95, 6, 'steel')
    cyl(STEEL_DARK, px, pz, 0.22, 0.02, 0.06, 5, 'steel')
    if (b.occupied || b.id === 'resus' || b.id.startsWith('bay')) {
      box(0xf3f9fb, px - 0.07, px + 0.07, 1.55, 1.8, pz - 0.03, pz + 0.03, 'gloss', false)
      // Monitor housing; the screen quad comes later.
      const mx = alongX ? hx - b.head.x * 0.05 : r.minX - 0.55,
        mz = alongX ? r.minZ - 0.65 : hz - b.head.z * 0.05
      cyl(STEEL_DARK, mx, mz, 0.025, 0, 1.45, 6, 'steel')
      box(0x2b3135, mx - 0.26, mx + 0.26, 1.45, 1.85, mz - 0.06, mz + 0.06, 'gloss', false)
      monitors.push([mx, 1.65, mz + (alongX ? 0.065 : 0), alongX ? 0 : 1])
    }
  }
  // Resus room: crash cart (red), ventilator, the OR lamp on a ceiling arm, a glass sliding door.
  box(RED, -16.9, -16.1, 0, 1.0, -25.6, -24.6, 'gloss')
  for (let y = 0.25; y < 1; y += 0.25) box(0x8f1c21, -16.92, -16.08, y - 0.02, y, -24.62, -24.58, 'gloss', false)
  box(WHITE, -10.1, -9.3, 0, 1.25, -25.7, -24.9, 'gloss')
  box(0x1b2023, -10.05, -9.35, 1.0, 1.2, -24.9, -24.88, 'gloss', false)
  cyl(STEEL, -13, -23.6, 0.05, 2.8, STOREY_Y, 6, 'steel')
  box(STEEL, -13.03, -12.97, 2.75, 2.85, -23.6, -22.9, 'steel', false)
  cyl(0xe9eef0, -13, -22.9, 0.55, 2.45, 2.75, 20, 'gloss', 0.25)
  cyl(0xfffdf2, -13, -22.9, 0.5, 2.43, 2.45, 20, 'glow')

  // Ceiling grid for the low storeys (ER, wards): white tiles with light panels.
  const panels: THREE.BufferGeometry[] = []
  const panelAt = (x: number, z: number, w = 1.2, d = 0.6) =>
    panels.push(new THREE.PlaneGeometry(w, d).rotateX(Math.PI / 2).translate(x, STOREY_Y - 0.01, z))
  for (let x = -42; x < 0; x += 3.2) for (let z = -24; z < ER_WALL_Z - 0.5; z += 3.6) panelAt(x + 0.6, z)
  for (let z = -4; z < H; z += 3.4) panelAt(-29, z, 0.6, 1.2)
  for (const w of WARDS) for (const dz of [-2.5, 2.5]) panelAt(-38, (w.minZ + w.maxZ) / 2 + dz, 1.2, 0.6)
  const ceilLow = new THREE.PlaneGeometry(W, 2 * H).rotateX(Math.PI / 2).translate(-W / 2, STOREY_Y, 0)
  const ceilTex = keep(
    canvasTexture(
      256,
      256,
      (g, w, h) => {
        g.fillStyle = '#eef0ee'
        g.fillRect(0, 0, w, h)
        g.strokeStyle = '#dde1df'
        g.lineWidth = 2
        for (let i = 0; i <= 4; i++) {
          g.beginPath()
          g.moveTo(0, i * 64)
          g.lineTo(w, i * 64)
          g.stroke()
          g.beginPath()
          g.moveTo(i * 64, 0)
          g.lineTo(i * 64, h)
          g.stroke()
        }
        for (let k = 0; k < 600; k++) {
          g.fillStyle = 'rgba(150,160,158,.12)'
          g.fillRect((k * 97) % w, (k * 61) % h, 1, 1)
        }
      },
      [W / 2.4, (2 * H) / 2.4],
    ),
  )
  const ceilMat = keep(new THREE.MeshLambertMaterial({map: ceilTex, emissive: 0x9a9e9c, emissiveMap: ceilTex}))
  // The low ceiling must not cover the atrium: clip it with three quads instead of one.
  const ceilParts = [
    new THREE.PlaneGeometry(W, H + ER_WALL_Z).rotateX(Math.PI / 2).translate(-W / 2, STOREY_Y, (-H + ER_WALL_Z) / 2),
    new THREE.PlaneGeometry(W - 26, H - ER_WALL_Z)
      .rotateX(Math.PI / 2)
      .translate(-26 - (W - 26) / 2, STOREY_Y, (H + ER_WALL_Z) / 2),
  ]
  ceilLow.dispose()
  const ceilGeo = keep(
    mergeGeometries(
      ceilParts.map(g => {
        const uv = g.getAttribute('uv') as THREE.BufferAttribute
        const p = g.getAttribute('position')
        for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 2.4, p.getZ(i) / 2.4)
        return g
      }),
    )!,
  )
  for (const g of ceilParts) g.dispose()
  ceilTex.repeat.set(1, 1)
  add(new THREE.Mesh(ceilGeo, ceilMat))

  // Atrium ceiling: a coffered white lid with a long skylight; the sky shows through it.
  const atriumCeil = new THREE.PlaneGeometry(26, H - ER_WALL_Z)
    .rotateX(Math.PI / 2)
    .translate(-13, ATRIUM_Y, (H + ER_WALL_Z) / 2)
  const atriumMat = keep(new THREE.MeshLambertMaterial({color: 0xf2f1ec}))
  add(new THREE.Mesh(keep(atriumCeil), atriumMat))
  for (let x = -24; x <= -2; x += 4)
    box(0xb4875a, x - 0.15, x + 0.15, ATRIUM_Y - 0.7, ATRIUM_Y, ER_WALL_Z, H, 'gloss', false)
  for (const z of [-2, 16]) box(0xb4875a, -26, 0, ATRIUM_Y - 0.7, ATRIUM_Y, z - 0.15, z + 0.15, 'gloss', false)
  // Wood slat cladding on the atrium west wall behind the hospital name, and a warm wainscot round the atrium.
  for (let z = -5.6; z <= 25.6; z += 0.32)
    if (z < ARCH_WARD.minZ - 0.2 || z > ARCH_WARD.maxZ + 0.2)
      box(
        z % 0.64 < 0.32 ? 0xa97a4d : 0xb88a5c,
        WARD_WALL_X + 0.15,
        WARD_WALL_X + 0.24,
        3.9,
        ATRIUM_Y - 0.8,
        z,
        z + 0.24,
        'matte',
        false,
      )
  box(0xd9cbb4, -26, 0, 0, 1.0, H - 0.02, H, 'matte', false)
  const skyGeo = keep(new THREE.PlaneGeometry(20, 14).rotateX(Math.PI / 2).translate(-13, ATRIUM_Y - 0.72, 7))
  const skyMat = keep(new THREE.MeshBasicMaterial({color: 0xcfe6f7, toneMapped: false}))
  add(new THREE.Mesh(skyGeo, skyMat))
  for (let x = -22; x <= -4; x += 3)
    box(0x59656b, x - 0.06, x + 0.06, ATRIUM_Y - 0.82, ATRIUM_Y - 0.7, 0, 14, 'steel', false)
  for (const z of [0, 14]) box(0x59656b, -23, -3, ATRIUM_Y - 0.84, ATRIUM_Y - 0.7, z - 0.1, z + 0.1, 'steel', false)

  // Glowing light panels (emissive; brightness follows the night).
  const panelGeo = keep(mergeGeometries(panels)!)
  for (const g of panels) g.dispose()
  const panelMat = keep(new THREE.MeshBasicMaterial({color: 0xf6fbff}))
  add(new THREE.Mesh(panelGeo, panelMat))
  // Pendant ring lights in the atrium.
  const pendants: THREE.BufferGeometry[] = []
  for (const [x, z] of [
    [-8, 4],
    [-18, 8],
    [-18, 16],
    [-8, 16],
  ] as const) {
    const g = new THREE.TorusGeometry(1.5, 0.05, 6, 40).rotateX(Math.PI / 2).translate(x, 6.6, z)
    pendants.push(g)
    for (let k = 0; k < 3; k++) {
      const a = k * 2.09
      pendants.push(
        new THREE.CylinderGeometry(0.006, 0.006, ATRIUM_Y - 0.7 - 6.6, 3).translate(
          x + Math.cos(a) * 1.5,
          6.6 + (ATRIUM_Y - 0.7 - 6.6) / 2,
          z + Math.sin(a) * 1.5,
        ),
      )
    }
  }
  const pendantGeo = keep(mergeGeometries(pendants.map(g => g.toNonIndexed()))!)
  for (const g of pendants) g.dispose()
  const pendantMat = keep(new THREE.MeshBasicMaterial({color: 0xfff6e2}))
  add(new THREE.Mesh(pendantGeo, pendantMat))

  // ---- floor: pale terrazzo with teal inlay lines and wayfinding stripes, glossy ------------------------------
  const floorTex = keep(
    canvasTexture(
      1024,
      1024,
      (g, w, h) => {
        g.fillStyle = '#dcd7cc'
        g.fillRect(0, 0, w, h)
        const r = rng(77)
        for (let k = 0; k < 9000; k++) {
          const v = r()
          g.fillStyle =
            v < 0.5
              ? `rgba(120,120,115,${0.18 + r() * 0.2})`
              : v < 0.8
                ? `rgba(255,255,255,${0.4 + r() * 0.4})`
                : v < 0.93
                  ? `rgba(88,140,132,${0.25 + r() * 0.25})`
                  : `rgba(170,140,110,${0.25 + r() * 0.2})`
          const s = 1 + r() * 3.5
          g.beginPath()
          g.arc(r() * w, r() * h, s, 0, Math.PI * 2)
          g.fill()
        }
        // Brass-like seam every 2 m (texture = 4 m).
        g.fillStyle = 'rgba(160,150,130,.55)'
        g.fillRect(0, 0, w, 3)
        g.fillRect(0, 0, 3, h)
        g.fillRect(0, h / 2, w, 2)
        g.fillRect(w / 2, 0, 2, h)
      },
      [W / 4, (2 * H) / 4],
    ),
  )
  const floorRough = keep(
    canvasTexture(
      256,
      256,
      (g, w, h) => {
        g.fillStyle = '#4a4a4a'
        g.fillRect(0, 0, w, h)
        const r = rng(19)
        for (let k = 0; k < 220; k++) {
          g.fillStyle = `rgba(${150 + r() * 60},${150 + r() * 60},${150 + r() * 60},${0.15 + r() * 0.2})`
          g.beginPath()
          g.ellipse(r() * w, r() * h, 6 + r() * 30, 3 + r() * 10, r() * 3, 0, Math.PI * 2)
          g.fill()
        }
      },
      [W / 6, (2 * H) / 6],
    ),
  )
  floorRough.colorSpace = THREE.NoColorSpace
  const floorMat = keep(
    new THREE.MeshStandardMaterial({
      map: floorTex,
      roughnessMap: floorRough,
      roughness: 0.55,
      metalness: 0,
      envMapIntensity: 1.25,
    }),
  )
  add(new THREE.Mesh(keep(new THREE.PlaneGeometry(W, 2 * H).rotateX(-Math.PI / 2).translate(-W / 2, 0, 0)), floorMat))
  // Wayfinding floor lines: red to the ER, teal to the wards, inlaid (flush, slightly glossy).
  const lines: THREE.BufferGeometry[] = []
  const lineSeg = (x0: number, z0: number, x1: number, z1: number, wdt: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    lines.push(
      new THREE.PlaneGeometry(len, wdt)
        .rotateX(-Math.PI / 2)
        .rotateY(-Math.atan2(z1 - z0, x1 - x0))
        .translate((x0 + x1) / 2, 0.004, (z0 + z1) / 2),
    )
  }
  const redLines: THREE.BufferGeometry[] = []
  lineSeg(-1.5, 9.4, -11, 9.4, 0.14)
  lineSeg(-11, 9.4, -11, -15, 0.14)
  lineSeg(-11, -15, -24, -15, 0.14)
  for (const g of lines.splice(0)) redLines.push(g)
  lineSeg(-1.5, 10.6, -27, 10.6, 0.14)
  lineSeg(-27, 10.6, -29, 10.6, 0.14)
  lineSeg(-29, 10.6, -29, 24, 0.14)
  lineSeg(-29, 10.6, -29, -4, 0.14)
  const tealGeo = keep(mergeGeometries(lines)!),
    redGeo = keep(mergeGeometries(redLines)!)
  for (const g of [...lines, ...redLines]) g.dispose()
  const tealLineMat = keep(
    new THREE.MeshStandardMaterial({color: 0x1f8f86, roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -1}),
  )
  const redLineMat = keep(
    new THREE.MeshStandardMaterial({color: 0xc8282e, roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -1}),
  )
  add(new THREE.Mesh(tealGeo, tealLineMat))
  add(new THREE.Mesh(redGeo, redLineMat))
  // Glossy floor: soft reflections of the ceiling panels and pendants (additive glows, one draw call).
  const sheenTex = keep(
    canvasTexture(64, 128, (g, w, h) => {
      const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, h / 2)
      grad.addColorStop(0, 'rgba(255,255,255,.75)')
      grad.addColorStop(0.35, 'rgba(255,255,255,.25)')
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
    }),
  )
  const sheenParts: THREE.BufferGeometry[] = []
  for (let x = -42; x < 0; x += 3.2)
    for (let z = -24; z < ER_WALL_Z - 0.5; z += 3.6)
      sheenParts.push(new THREE.PlaneGeometry(1.1, 1.8).rotateX(-Math.PI / 2).translate(x + 0.6, 0.005, z))
  for (let z = -4; z < H; z += 3.4)
    sheenParts.push(new THREE.PlaneGeometry(0.9, 2.2).rotateX(-Math.PI / 2).translate(-29, 0.005, z))
  for (const [x, z] of [
    [-8, 4],
    [-18, 8],
    [-18, 16],
    [-8, 16],
  ] as const)
    sheenParts.push(new THREE.PlaneGeometry(3.6, 3.6).rotateX(-Math.PI / 2).translate(x, 0.005, z))
  for (let x = -22; x <= -4; x += 3)
    sheenParts.push(new THREE.PlaneGeometry(1.4, 9).rotateX(-Math.PI / 2).translate(x + 1.5, 0.005, 7))
  const sheenGeo = keep(mergeGeometries(sheenParts)!)
  for (const g of sheenParts) g.dispose()
  const sheenMat = keep(
    new THREE.MeshBasicMaterial({
      map: sheenTex,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      color: 0xfff6e8,
    }),
  )
  const sheen = add(new THREE.Mesh(sheenGeo, sheenMat))
  sheen.renderOrder = 1

  // Soft contact shadows under furniture and people-heavy spots (multiply-ish dark blobs, one instanced mesh).
  const blobTex = keep(
    canvasTexture(64, 64, (g, w, h) => {
      const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
      grad.addColorStop(0, 'rgba(20,30,30,.55)')
      grad.addColorStop(0.6, 'rgba(20,30,30,.22)')
      grad.addColorStop(1, 'rgba(20,30,30,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
    }),
  )
  const blobRects: Rect[] = [
    REG_COUNTER,
    NURSE_STATION,
    KIOSKS,
    PHARMACY,
    ...SEAT_ROWS,
    ...BEDS.map(b => b.rect),
    RESUS_BED,
  ]
  const blobs = new THREE.InstancedMesh(
    keep(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshBasicMaterial({map: blobTex, transparent: true, depthWrite: false})),
    blobRects.length + 1,
  )
  const dummy = new THREE.Object3D()
  blobRects.forEach((r, i) => {
    dummy.position.set((r.minX + r.maxX) / 2, 0.008, (r.minZ + r.maxZ) / 2)
    dummy.scale.set(r.maxX - r.minX + 1.1, 1, r.maxZ - r.minZ + 1.1)
    dummy.updateMatrix()
    blobs.setMatrixAt(i, dummy.matrix)
  })
  dummy.position.set(TRIAGE.x, 0.008, TRIAGE.z)
  dummy.scale.set(5.6, 1, 5.6)
  dummy.updateMatrix()
  blobs.setMatrixAt(blobRects.length, dummy.matrix)
  blobs.renderOrder = 1
  add(blobs)

  // ---- curtains: fabric panels with folds that sway a little (vertex shader) -------------------------------------
  const curtainParts: THREE.BufferGeometry[] = []
  const curtain = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    const segs = Math.max(4, Math.round(len * 6))
    const g = new THREE.PlaneGeometry(len, y1 - y0, segs, 1)
    const p = g.getAttribute('position')
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin((p.getX(i) / len) * segs * Math.PI) * 0.06)
    g.rotateY(-Math.atan2(z1 - z0, x1 - x0))
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    g.computeVertexNormals()
    curtainParts.push(g)
  }
  for (let k = 1; k < 5; k++) {
    const x = BAY_X0 + BAY_W * k
    curtain(x, -H + 0.05, x, BAY_CURTAIN_Z - 0.35, 0.25, 2.5)
  }
  curtain(BAY_X0 + 0.05, -H + 0.05, BAY_X0 + 0.05, BAY_CURTAIN_Z - 0.35, 0.25, 2.5)
  BAYS.forEach((cx, i) => {
    // Front curtains: drawn half shut, alternate sides, bay 3 (empty) wide open.
    if (i === 2) {
      curtain(cx + BAY_W / 2 - 0.9, BAY_CURTAIN_Z, cx + BAY_W / 2 - 0.05, BAY_CURTAIN_Z, 0.25, 2.5)
      return
    }
    if (i % 2) curtain(cx - BAY_W / 2 + 0.05, BAY_CURTAIN_Z, cx - 0.7, BAY_CURTAIN_Z, 0.25, 2.5)
    else curtain(cx + 0.7, BAY_CURTAIN_Z, cx + BAY_W / 2 - 0.05, BAY_CURTAIN_Z, 0.25, 2.5)
  })
  for (const w of WARDS) {
    const c = (w.minZ + w.maxZ) / 2
    for (const dz of [-1.6, 1.6]) curtain(-44 + 0.05, c + dz, -41.2, c + dz, 0.3, 2.45)
  }
  // Fabric goes into the matte batch, both faces (the batch is single-sided): a reversed copy with flipped normals.
  for (const g of curtainParts) {
    const front = g.toNonIndexed()
    g.dispose()
    front.deleteAttribute('uv')
    paint(front, 0x8ccfc4, false)
    const back = front.clone()
    const pos = back.getAttribute('position') as THREE.BufferAttribute,
      nor = back.getAttribute('normal') as THREE.BufferAttribute,
      col = back.getAttribute('color') as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i += 3)
      for (const attr of [pos, nor, col]) {
        const x = attr.getX(i + 1),
          y = attr.getY(i + 1),
          z = attr.getZ(i + 1)
        attr.setXYZ(i + 1, attr.getX(i + 2), attr.getY(i + 2), attr.getZ(i + 2))
        attr.setXYZ(i + 2, x, y, z)
      }
    for (let i = 0; i < nor.count; i++) nor.setXYZ(i, -nor.getX(i), -nor.getY(i), -nor.getZ(i))
    parts.matte.push(front, back)
  }

  // ---- windows to daylight: ward windows on the west wall, the street glass on the east -------------------------
  const daylight: THREE.BufferGeometry[] = []
  for (const w of WARDS)
    for (const dz of [-3.2, 0, 3.2])
      daylight.push(
        new THREE.PlaneGeometry(1.6, 1.5).rotateY(Math.PI / 2).translate(-W + 0.02, 1.95, (w.minZ + w.maxZ) / 2 + dz),
      )
  const dayGeo = keep(mergeGeometries(daylight)!)
  for (const g of daylight) g.dispose()
  const dayTex = keep(
    canvasTexture(64, 128, (g, w, h) => {
      const grad = g.createLinearGradient(0, 0, 0, h)
      grad.addColorStop(0, '#cfe7f7')
      grad.addColorStop(0.55, '#eef6fb')
      grad.addColorStop(0.56, '#7c9d82')
      grad.addColorStop(1, '#5d7d62')
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
    }),
  )
  const dayMat = keep(new THREE.MeshBasicMaterial({map: dayTex}))
  add(new THREE.Mesh(dayGeo, dayMat))
  for (const w of WARDS)
    for (const dz of [-3.2, 0, 3.2]) {
      const z = (w.minZ + w.maxZ) / 2 + dz
      box(WHITE, -W, -W + 0.12, 1.15, 1.2, z - 0.85, z + 0.85, 'gloss', false)
      box(WHITE, -W, -W + 0.06, 2.7, 2.75, z - 0.85, z + 0.85, 'gloss', false)
      box(WHITE, -W, -W + 0.06, 1.2, 2.7, z - 0.03, z + 0.03, 'gloss', false)
    }

  // The street side: glass curtain wall with mullions, two door portals; outside: forecourt, the ambulance canopy.
  const doorZ = HOSP_DOORS.map(d => d.indoor.z)
  for (let z = -H; z <= H + 1e-6; z += 2.6) {
    if (doorZ.some(dz => Math.abs(z - dz) < HOSP_DOOR_HALF_WIDTH + 0.05)) continue
    box(0x56646a, -0.06, 0.06, 0, ATRIUM_Y, z - 0.05, z + 0.05, 'steel', false)
  }
  for (const y of [3.0, STOREY_Y, 7.2]) box(0x56646a, -0.08, 0.08, y - 0.05, y + 0.05, -H, H, 'steel', false)
  for (const dz of doorZ) {
    box(0x56646a, -0.25, 0.25, 0, 3.0, dz - HOSP_DOOR_HALF_WIDTH - 0.14, dz - HOSP_DOOR_HALF_WIDTH, 'steel', false)
    box(0x56646a, -0.25, 0.25, 0, 3.0, dz + HOSP_DOOR_HALF_WIDTH, dz + HOSP_DOOR_HALF_WIDTH + 0.14, 'steel', false)
    box(
      0x56646a,
      -0.25,
      0.25,
      2.8,
      3.05,
      dz - HOSP_DOOR_HALF_WIDTH - 0.14,
      dz + HOSP_DOOR_HALF_WIDTH + 0.14,
      'steel',
      false,
    )
    box(0x4a4f52, -2.4, 1.2, 0, 0.01, dz - HOSP_DOOR_HALF_WIDTH, dz + HOSP_DOOR_HALF_WIDTH, 'matte', false)
  }
  // Outside paving, kerb and the ER canopy over the ambulance bay.
  box(0xbdb7aa, 0, 9, -0.05, 0.0, -H - 20, H + 20, 'matte', false)
  box(0x8d8880, 9, 9.3, -0.05, 0.12, -H - 20, H + 20, 'matte', false)
  box(0x5d6265, 9.3, 60, -0.08, -0.02, -H - 20, H + 20, 'matte', false)
  box(0xe9e6dc, 0, 14, 4.6, 5.0, -27, -9, 'gloss', false)
  box(RED, 0, 14, 4.45, 4.6, -27, -26.8, 'gloss', false)
  box(RED, 13.8, 14, 4.45, 4.6, -27, -9, 'gloss', false)
  box(RED, 0, 14, 4.45, 4.6, -9.2, -9, 'gloss', false)
  for (const z of [-26, -10]) cyl(0xd8d6d0, 12.6, z, 0.22, 0, 4.45, 10, 'gloss')
  box(0xf4f1e8, 0, 9, -0.04, 0.002, -26, -10, 'matte', false)
  for (let z = -25; z < -10; z += 3.2) box(0xf3cc35, 2, 8.6, 0.002, 0.006, z, z + 0.12, 'matte', false)
  // A row of trees across the road (low-poly cones, the city style).
  const tr = rng(5)
  for (let z = -H - 16; z < H + 16; z += 7) {
    cyl(0x6b5440, 18 + tr() * 2, z, 0.14, 0, 2.2, 6, 'matte')
    const geo = new THREE.IcosahedronGeometry(2 + tr() * 0.6, 0).toNonIndexed()
    geo.deleteAttribute('uv')
    geo.translate(18 + tr() * 2, 3.6, z)
    paint(geo, 0x3c7348, false)
    parts.matte.push(geo)
  }

  // ---- signs atlas --------------------------------------------------------------------------------------------
  const atlas = buildAtlas(labels())
  keep(atlas.texture)
  const quads: THREE.BufferGeometry[] = []
  function sign(key: string, x: number, y: number, z: number, w: number, h: number, facing: 'px' | 'nx' | 'pz' | 'nz') {
    const uv = atlas.uv[key]
    if (!uv) return
    const geo = new THREE.PlaneGeometry(w, h)
    const a = geo.getAttribute('uv') as THREE.BufferAttribute
    a.setXY(0, uv[0], uv[3])
    a.setXY(1, uv[2], uv[3])
    a.setXY(2, uv[0], uv[1])
    a.setXY(3, uv[2], uv[1])
    geo.rotateY({pz: 0, px: Math.PI / 2, nz: Math.PI, nx: -Math.PI / 2}[facing])
    geo.translate(x, y, z)
    quads.push(geo)
  }
  sign('hospital', -25.7, 8.2, 9, 11, 1.83, 'px')
  sign('reg', -15, 3.25, 25.38, 9.6, 1.2, 'nz')
  REG_WINDOWS.forEach((x, i) => sign(`win-${i}`, x, 2.7, REG_COUNTER.minZ + 0.25, 0.84, 0.3, 'nz'))
  sign('pharmacy', -25.83, 3.1, 17.75, 4.2, 0.875, 'px')
  sign('triage', TRIAGE.x, 4.58, TRIAGE.z + 0.07, 3.1, 0.48, 'pz')
  sign('triage', TRIAGE.x, 4.58, TRIAGE.z - 0.07, 3.1, 0.48, 'nz')
  sign('lobby', -0.35, 3.5, 10, 2.8, 0.52, 'nx')
  sign('toEr', -11, 2.6, ER_WALL_Z + 0.16, 3.6, 0.56, 'pz')
  sign('toWard', WARD_WALL_X + 0.16, 3.0, 9, 3.6, 0.56, 'px')
  sign('toLobby', -11, 2.6, ER_WALL_Z - 0.16, 3.6, 0.56, 'nz')
  sign('er', -0.35, 3.45, -18, 3.2, 0.6, 'nx')
  sign('er', 13.9, 3.85, -18, 4.6, 0.86, 'px')
  sign('erLit', 7, 5.2, -9.05, 5.6, 1.4, 'pz')
  sign('resus', -13.25, 3.15, RESUS.maxZ + 0.16, 2.6, 0.54, 'pz')
  sign(
    'station',
    (NURSE_STATION.minX + NURSE_STATION.maxX) / 2,
    3.35,
    (NURSE_STATION.minZ + NURSE_STATION.maxZ) / 2 + 0.06,
    2.8,
    0.47,
    'pz',
  )
  sign(
    'station',
    (NURSE_STATION.minX + NURSE_STATION.maxX) / 2,
    3.35,
    (NURSE_STATION.minZ + NURSE_STATION.maxZ) / 2 - 0.06,
    2.8,
    0.47,
    'nz',
  )
  sign('kiosk', KIOSKS.minX - 0.02, 2.3, (KIOSKS.minZ + KIOSKS.maxZ) / 2, 2.2, 0.55, 'nx')
  sign('quiet', WARD_ROOM_X + 0.16, 1.7, 3, 0.8, 0.4, 'px')
  sign('poster', WARD_WALL_X - 0.16, 1.7, 1, 1.0, 1.5, 'nx')
  sign('poster', -0.2, 1.8, -8.6, 0.9, 1.35, 'nx')
  WARDS.forEach(w => sign(`ward-${w.id}`, WARD_ROOM_X + 0.16, 2.55, w.door, 1.2, 0.4, 'px'))
  BAYS.forEach((cx, i) => sign(`bay-${i + 1}`, cx, 2.8, BAY_CURTAIN_Z, 0.8, 0.3, 'pz'))
  const signGeo = keep(mergeGeometries(quads)!)
  for (const g of quads) g.dispose()
  const signMat = keep(new THREE.MeshBasicMaterial({map: atlas.texture, toneMapped: false}))
  add(new THREE.Mesh(signGeo, signMat))

  // ---- live screens: the call screen and the ECG monitors (canvas, redrawn a few times a second) ---------------
  const callCanvas = document.createElement('canvas')
  callCanvas.width = 1024
  callCanvas.height = 384
  const callTex = keep(new THREE.CanvasTexture(callCanvas))
  callTex.colorSpace = THREE.SRGBColorSpace
  let callNo = 36
  const depts = ['内科', '外科', '儿科', '骨科', '眼科', '皮肤科']
  function drawCall() {
    const g = callCanvas.getContext('2d')!,
      w = callCanvas.width,
      h = callCanvas.height
    g.fillStyle = '#071512'
    g.fillRect(0, 0, w, h)
    g.fillStyle = '#0f2b26'
    g.fillRect(0, 0, w, 74)
    text(g, '候诊叫号  Now Calling', 30, 38, 40, '#8ff0dd', 'left', 700)
    for (let i = 0; i < 4; i++) {
      const y = 120 + i * 68,
        n = callNo - i
      g.fillStyle = i === 0 ? 'rgba(255,207,74,.16)' : 'rgba(255,255,255,.03)'
      g.fillRect(16, y - 30, w - 32, 60)
      text(g, `A${String(n).padStart(3, '0')}`, 60, y, 44, i === 0 ? '#ffcf4a' : '#d8efe9', 'left', 800)
      text(
        g,
        `${depts[(n * 7) % depts.length]} · ${((n * 3) % 9) + 1} 诊室`,
        320,
        y,
        40,
        i === 0 ? '#ffffff' : '#9fc4bc',
        'left',
        600,
      )
      text(g, i === 0 ? '请就诊' : '请候诊', w - 50, y, 36, i === 0 ? '#ffcf4a' : '#6f9d93', 'right', 600)
    }
    callTex.needsUpdate = true
  }
  drawCall()
  const screenMat = keep(new THREE.MeshBasicMaterial({map: callTex, toneMapped: false}))
  // The call screen hangs on the north wall above the balcony; a second one over the pharmacy.
  const callMesh = new THREE.Mesh(
    keep(
      mergeGeometries([
        new THREE.PlaneGeometry(5.6, 2.1).rotateY(Math.PI).translate(-15, 7.7, H - 0.04),
        new THREE.PlaneGeometry(3.0, 1.125).rotateY(Math.PI / 2).translate(WARD_WALL_X + 0.27, 5.6, 17.75),
      ])!,
    ),
    screenMat,
  )
  add(callMesh)
  box(HOUSING, -18, -12, 6.55, 8.85, H - 0.03, H, 'gloss', false)
  box(HOUSING, WARD_WALL_X + 0.15, WARD_WALL_X + 0.26, 4.95, 6.25, 16.1, 19.4, 'gloss', false)

  const ecgCanvas = document.createElement('canvas')
  ecgCanvas.width = 256
  ecgCanvas.height = 128
  const ecgTex = keep(new THREE.CanvasTexture(ecgCanvas))
  ecgTex.colorSpace = THREE.SRGBColorSpace
  const ecgMat = keep(new THREE.MeshBasicMaterial({map: ecgTex, toneMapped: false}))
  const ecgQuads = monitors.map(([x, y, z, face]) =>
    new THREE.PlaneGeometry(0.46, 0.32)
      .rotateY(face ? Math.PI / 2 : Math.PI)
      .translate(x + (face ? 0.065 : 0), y, z - (face ? 0 : 0.13)),
  )
  if (ecgQuads.length) add(new THREE.Mesh(keep(mergeGeometries(ecgQuads)!), ecgMat))
  for (const g of ecgQuads) g.dispose()
  let ecgX = 0,
    ecgClock = 0,
    beat = 0
  const ecgY: number[] = new Array(256).fill(64)
  function ecgSample(phase: number) {
    // P wave, QRS spike, T wave on a 0..1 beat.
    if (phase < 0.08) return -Math.sin((phase / 0.08) * Math.PI) * 6
    if (phase > 0.16 && phase < 0.19) return 10
    if (phase >= 0.19 && phase < 0.22) return -48
    if (phase >= 0.22 && phase < 0.25) return 18
    if (phase > 0.4 && phase < 0.55) return -Math.sin(((phase - 0.4) / 0.15) * Math.PI) * 10
    return 0
  }
  function drawEcg(dt: number) {
    const g = ecgCanvas.getContext('2d')!
    const steps = Math.max(1, Math.round(dt * 120))
    for (let s = 0; s < steps; s++) {
      beat = (beat + 1 / 95) % 1
      ecgY[ecgX] = 70 + ecgSample(beat)
      ecgX = (ecgX + 1) % 200
    }
    g.fillStyle = '#04100d'
    g.fillRect(0, 0, 256, 128)
    g.strokeStyle = 'rgba(70,255,170,.12)'
    g.lineWidth = 1
    for (let x = 0; x < 200; x += 20) {
      g.beginPath()
      g.moveTo(x, 0)
      g.lineTo(x, 128)
      g.stroke()
    }
    g.strokeStyle = '#3dff9a'
    g.lineWidth = 3
    g.beginPath()
    for (let x = 0; x < 200; x++) {
      if (Math.abs(x - ecgX) < 6) {
        g.stroke()
        g.beginPath()
        continue
      }
      x === 0 ? g.moveTo(x, ecgY[x]!) : g.lineTo(x, ecgY[x]!)
    }
    g.stroke()
    text(g, 'HR', 208, 26, 18, '#3dff9a', 'left', 700)
    text(g, String(72 + Math.round(Math.sin(ecgClock * 0.3) * 3)), 206, 58, 34, '#3dff9a', 'left', 800)
    text(g, 'SpO₂', 206, 90, 16, '#5fd4ff', 'left', 700)
    text(g, '98', 210, 114, 26, '#5fd4ff', 'left', 800)
    ecgTex.needsUpdate = true
  }
  drawEcg(0)

  // ---- merge the solids ---------------------------------------------------------------------------------------
  const finishMats: Record<Finish, THREE.Material> = {
    matte: keep(
      new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.88, metalness: 0, envMapIntensity: 0.6}),
    ),
    gloss: keep(
      new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.28, metalness: 0, envMapIntensity: 1}),
    ),
    steel: keep(
      new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.2}),
    ),
    glow: keep(new THREE.MeshBasicMaterial({vertexColors: true, toneMapped: false})),
  }
  for (const f of ['matte', 'gloss', 'steel', 'glow'] as const) {
    if (!parts[f].length) continue
    const geo = keep(mergeGeometries(parts[f])!)
    for (const g of parts[f]) g.dispose()
    add(new THREE.Mesh(geo, finishMats[f]))
  }

  // ---- glass: street wall panes, resus front, door leaves --------------------------------------------------------
  const panes: THREE.BufferGeometry[] = []
  const paneZ = [-H, ...doorZ.flatMap(dz => [dz - HOSP_DOOR_HALF_WIDTH - 0.14, dz + HOSP_DOOR_HALF_WIDTH + 0.14]), H]
  for (let i = 0; i < paneZ.length; i += 2) {
    const a = paneZ[i]!,
      b = paneZ[i + 1]!
    panes.push(new THREE.PlaneGeometry(b - a, ATRIUM_Y).rotateY(Math.PI / 2).translate(0, ATRIUM_Y / 2, (a + b) / 2))
  }
  for (const dz of doorZ)
    panes.push(
      new THREE.PlaneGeometry(2 * HOSP_DOOR_HALF_WIDTH + 0.28, ATRIUM_Y - 3.05)
        .rotateY(Math.PI / 2)
        .translate(0, 3.05 + (ATRIUM_Y - 3.05) / 2, dz),
    )
  for (const [a, b] of [
    [RESUS.minX, RESUS.doorMinX],
    [RESUS.doorMaxX, RESUS.maxX],
  ] as const)
    panes.push(new THREE.PlaneGeometry(b - a, 1.6).translate((a + b) / 2, 1.8, RESUS.maxZ))
  panes.push(new THREE.PlaneGeometry(26, 1.0).translate(-13, 5.6, 20.28))
  const glassGeo = keep(mergeGeometries(panes)!)
  for (const g of panes) g.dispose()
  const glassMat = keep(
    new THREE.MeshStandardMaterial({
      color: 0xbfe0e6,
      transparent: true,
      opacity: 0.14,
      roughness: 0.05,
      metalness: 0.1,
      depthWrite: false,
      side: THREE.DoubleSide,
      envMapIntensity: 1.6,
    }),
  )
  const glass = add(new THREE.Mesh(glassGeo, glassMat))
  glass.renderOrder = 3

  const leafGeo = keep(new THREE.BoxGeometry(0.05, 2.75, HOSP_DOOR_HALF_WIDTH))
  const leafMat = keep(
    new THREE.MeshStandardMaterial({
      color: 0x9cc6d0,
      transparent: true,
      opacity: 0.26,
      roughness: 0.05,
      depthWrite: false,
    }),
  )
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, doorZ.length * 2 + 2)
  leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  leaves.renderOrder = 4
  leaves.frustumCulled = false
  add(leaves, false)
  const doorOpen = [...doorZ.map(() => 0), 0]
  const leafDummy = new THREE.Object3D()
  function placeLeaves() {
    doorZ.forEach((dz, i) => {
      for (const s of [-1, 1]) {
        leafDummy.position.set(
          0,
          1.375,
          dz + s * (HOSP_DOOR_HALF_WIDTH / 2 + doorOpen[i]! * (HOSP_DOOR_HALF_WIDTH - 0.1)),
        )
        leafDummy.rotation.set(0, 0, 0)
        leafDummy.updateMatrix()
        leaves.setMatrixAt(i * 2 + (s > 0 ? 1 : 0), leafDummy.matrix)
      }
    })
    // Resus sliding door (one leaf along x).
    const rw = RESUS.doorMaxX - RESUS.doorMinX
    for (const s of [0, 1]) {
      leafDummy.position.set(
        RESUS.doorMinX + rw / 4 + (s * rw) / 2 + (s ? 1 : -1) * doorOpen[doorZ.length]! * (rw / 2 - 0.1),
        1.3,
        RESUS.maxZ,
      )
      leafDummy.rotation.set(0, Math.PI / 2, 0)
      leafDummy.scale.set(1, 0.95, rw / 2 / HOSP_DOOR_HALF_WIDTH)
      leafDummy.updateMatrix()
      leaves.setMatrixAt(doorZ.length * 2 + s, leafDummy.matrix)
      leafDummy.scale.set(1, 1, 1)
    }
    leaves.instanceMatrix.needsUpdate = true
  }
  placeLeaves()

  // ---- the parked ambulance in the ER bay ------------------------------------------------------------------------
  let ambulance: AmbulanceModel | null = null
  try {
    ambulance = createAmbulanceModel()
    ambulance.group.position.set(6.4, 0, -18)
    ambulance.group.rotation.y = -Math.PI / 2 // nose east (+x), rear doors toward the ER door
    ambulance.setDoors(1)
    scene.add(ambulance.group)
  } catch {
    ambulance = null
  }

  // A stretcher (gurney) the paramedics wheel in.
  const gurney = new THREE.Group()
  const gParts = [
    (() => {
      const g = new THREE.BoxGeometry(0.66, 0.12, 1.95).toNonIndexed()
      g.deleteAttribute('uv')
      g.translate(0, 0.82, 0)
      paint(g, 0xf2f4f5, false)
      return g
    })(),
    (() => {
      const g = new THREE.BoxGeometry(0.6, 0.1, 1.85).toNonIndexed()
      g.deleteAttribute('uv')
      g.translate(0, 0.92, 0)
      paint(g, 0xe8a23a, false)
      return g
    })(),
    (() => {
      const g = new THREE.BoxGeometry(0.5, 0.05, 1.7).toNonIndexed()
      g.deleteAttribute('uv')
      g.translate(0, 0.35, 0)
      paint(g, 0x8a9296, false)
      return g
    })(),
    ...[
      [-0.26, -0.8],
      [0.26, -0.8],
      [-0.26, 0.8],
      [0.26, 0.8],
    ].map(([x, z]) => {
      const g = new THREE.BoxGeometry(0.04, 0.7, 0.04).toNonIndexed()
      g.deleteAttribute('uv')
      g.translate(x!, 0.45, z!)
      paint(g, 0xb8bec2, false)
      return g
    }),
    ...[
      [-0.26, -0.8],
      [0.26, -0.8],
      [-0.26, 0.8],
      [0.26, 0.8],
    ].map(([x, z]) => {
      const g = new THREE.CylinderGeometry(0.07, 0.07, 0.05, 8).rotateZ(Math.PI / 2).toNonIndexed()
      g.deleteAttribute('uv')
      g.translate(x!, 0.07, z!)
      paint(g, 0x222222, false)
      return g
    }),
  ]
  const gurneyGeo = keep(mergeGeometries(gParts)!)
  for (const g of gParts) g.dispose()
  gurney.add(new THREE.Mesh(gurneyGeo, finishMats.gloss))
  // Blanket shape of a patient lying on it (shown when loaded).
  const lump = new THREE.Mesh(
    keep(new THREE.CapsuleGeometry(0.22, 1.2, 4, 8).rotateX(Math.PI / 2).translate(0, 1.08, 0.1)),
    keep(new THREE.MeshStandardMaterial({color: 0x6fbfb3, roughness: 0.9})),
  )
  const head = new THREE.Mesh(
    keep(new THREE.SphereGeometry(0.13, 10, 8).translate(0, 1.07, -0.78)),
    keep(new THREE.MeshStandardMaterial({color: 0xe2b896, roughness: 0.7})),
  )
  gurney.add(lump, head)
  gurney.visible = false
  scene.add(gurney)

  // ---- light shafts from the skylight with dust drifting in them --------------------------------------------------
  const shaftTex = keep(
    canvasTexture(64, 256, (g, w, h) => {
      const grad = g.createLinearGradient(0, 0, 0, h)
      grad.addColorStop(0, 'rgba(255,248,225,.55)')
      grad.addColorStop(0.7, 'rgba(255,248,225,.12)')
      grad.addColorStop(1, 'rgba(255,248,225,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
      const side = g.createLinearGradient(0, 0, w, 0)
      side.addColorStop(0, 'rgba(0,0,0,1)')
      side.addColorStop(0.25, 'rgba(0,0,0,0)')
      side.addColorStop(0.75, 'rgba(0,0,0,0)')
      side.addColorStop(1, 'rgba(0,0,0,1)')
      g.globalCompositeOperation = 'destination-out'
      g.fillStyle = side
      g.fillRect(0, 0, w, h)
    }),
  )
  const shaftParts: THREE.BufferGeometry[] = []
  for (let k = 0; k < 6; k++) {
    const x = -20 + k * 3.2,
      z = 2 + (k % 3) * 4
    for (const a of [0, Math.PI / 2]) {
      const g = new THREE.PlaneGeometry(2.6, ATRIUM_Y - 0.8)
      g.rotateY(a)
      // Lean the shaft: sunlight from the south-east.
      g.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, 0, 0, 0.28, 0.18))
      g.translate(x + 1.4, (ATRIUM_Y - 0.8) / 2, z + 0.9)
      shaftParts.push(g)
    }
  }
  const shaftGeo = keep(mergeGeometries(shaftParts)!)
  for (const g of shaftParts) g.dispose()
  const shaftMat = keep(
    new THREE.MeshBasicMaterial({
      map: shaftTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      opacity: 0.5,
      toneMapped: false,
    }),
  )
  const shafts = add(new THREE.Mesh(shaftGeo, shaftMat))
  shafts.renderOrder = 5

  const DUST = lite ? 140 : 420
  const dustPos = new Float32Array(DUST * 3)
  const dr = rng(31)
  const dustSeed = new Float32Array(DUST)
  for (let i = 0; i < DUST; i++) {
    dustPos[i * 3] = -24 + dr() * 22
    dustPos[i * 3 + 1] = 0.5 + dr() * 8.5
    dustPos[i * 3 + 2] = -3 + dr() * 22
    dustSeed[i] = dr() * 100
  }
  const dustGeo = keep(new THREE.BufferGeometry())
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3).setUsage(THREE.DynamicDrawUsage))
  const dotTex = keep(
    canvasTexture(32, 32, (g, w, h) => {
      const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
      grad.addColorStop(0, 'rgba(255,250,235,1)')
      grad.addColorStop(1, 'rgba(255,250,235,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
    }),
  )
  const dustMat = keep(
    new THREE.PointsMaterial({
      map: dotTex,
      size: 0.05,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    }),
  )
  const dust = add(new THREE.Points(dustGeo, dustMat))
  dust.frustumCulled = false
  dust.renderOrder = 6

  // Red–blue strobe wash at the ER door from the ambulance outside (light sprites on the floor + two point lights).
  const washTex = keep(
    canvasTexture(128, 128, (g, w, h) => {
      const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
      grad.addColorStop(0, 'rgba(255,255,255,.9)')
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
    }),
  )
  const washRed = keep(
    new THREE.MeshBasicMaterial({
      map: washTex,
      color: 0xff2a2a,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
      toneMapped: false,
    }),
  )
  const washBlue = keep(
    new THREE.MeshBasicMaterial({
      map: washTex,
      color: 0x3060ff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
      toneMapped: false,
    }),
  )
  const washGeo = keep(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2))
  const washR = new THREE.Mesh(washGeo, washRed)
  washR.position.set(-2.5, 0.012, -19.5)
  const washB = new THREE.Mesh(washGeo, washBlue)
  washB.position.set(-2.5, 0.013, -16.5)
  washR.renderOrder = washB.renderOrder = 2
  scene.add(washR, washB)

  // ---- lights ------------------------------------------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xfff8ec, 0xa9b4b0, 0.62)
  const sun = new THREE.DirectionalLight(0xfff1d8, 1.5)
  sun.position.set(-6, 30, 18)
  sun.target.position.set(-13, 0, 8)
  const atrium = new THREE.PointLight(0xfff1dc, 18, 26, 1.6)
  atrium.position.set(-13, 6.2, 9)
  const erCool = new THREE.PointLight(0xe8f4ff, 12, 22, 1.6)
  erCool.position.set(-26, 3.3, -15)
  const lamp = new THREE.SpotLight(0xfffbf0, 40, 7, 0.75, 0.45, 1.4)
  lamp.position.set(-13, 2.4, -22.9)
  lamp.target.position.set(-13, 0, -23.6)
  const strobeR = new THREE.PointLight(0xff2a2a, 0, 14, 1.4)
  strobeR.position.set(2, 2.2, -19)
  const strobeB = new THREE.PointLight(0x3a5cff, 0, 14, 1.4)
  strobeB.position.set(2, 2.2, -17)
  const ward = new THREE.PointLight(0xfff0dc, 8, 18, 1.6)
  ward.position.set(-37, 3.2, 9.75)
  scene.add(hemi, sun, sun.target, atrium, erCool, lamp, lamp.target, strobeR, strobeB, ward)
  scene.fog = new THREE.Fog(0xe9f0f0, 40, 120)
  scene.background = new THREE.Color(0xbfdcef)
  scene.updateMatrixWorld(true)

  const day = {
    sky: new THREE.Color(0xbfdcef),
    skylight: new THREE.Color(0xe6f4ff),
    panel: new THREE.Color(0xf4fbff),
    hemi: new THREE.Color(0xfffcf4),
    fog: new THREE.Color(0xe9f0f0),
  }
  const nightC = {
    sky: new THREE.Color(0x0b1424),
    skylight: new THREE.Color(0x1a2840),
    panel: new THREE.Color(0xfff5e6),
    hemi: new THREE.Color(0xfff1de),
    fog: new THREE.Color(0x26303a),
  }
  let lastNight = -1
  let clock = 0,
    callClock = 0,
    ecgAcc = 0,
    resusFocus = 0
  let disposed = false
  function applyNight(n: number) {
    lastNight = n
    ;(scene.background as THREE.Color).copy(day.sky).lerp(nightC.sky, n)
    skyMat.color.copy(day.skylight).lerp(nightC.skylight, n)
    panelMat.color.copy(day.panel).lerp(nightC.panel, n)
    dayMat.color.setScalar(1 - 0.82 * n)
    hemi.color.copy(day.hemi).lerp(nightC.hemi, n)
    hemi.intensity = 0.62 - 0.2 * n
    sun.intensity = 1.5 * (1 - n)
    atrium.intensity = 18 + 14 * n
    shaftMat.opacity = 0.5 * (1 - n)
    sheenMat.opacity = 0.32 + 0.18 * n
    dustMat.opacity = 0.55 * (1 - 0.7 * n)
    ;(scene.fog as THREE.Fog).color.copy(day.fog).lerp(nightC.fog, n)
    glassMat.opacity = 0.14 + 0.2 * n
  }
  applyNight(0)

  return {
    scene,
    get triangles() {
      return triangles
    },
    meshes,
    update(dt, night, player) {
      if (disposed) return
      clock += dt
      const n = Math.round(Math.min(1, Math.max(0, night)) * 50) / 50
      if (n !== lastNight) applyNight(n)
      // Dust: slow Brownian drift, recycled from the top.
      const p = dustGeo.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < DUST; i++) {
        const sd = dustSeed[i]!
        let y = p.getY(i) - dt * (0.03 + (sd % 1) * 0.04)
        if (y < 0.3) y = 9
        p.setXYZ(
          i,
          p.getX(i) + Math.sin(clock * 0.3 + sd) * dt * 0.05,
          y,
          p.getZ(i) + Math.cos(clock * 0.23 + sd * 1.7) * dt * 0.05,
        )
      }
      p.needsUpdate = true
      // Strobes outside the ER door.
      const ph = (clock * 2) % 1
      const pulse = (q: number) => (q < 0.12 || (q > 0.2 && q < 0.32) ? 1 : 0.08)
      const r = pulse(ph),
        b = pulse((ph + 0.5) % 1)
      ambulance?.flash(clock, true)
      strobeR.intensity = 22 * r
      strobeB.intensity = 26 * b
      washRed.opacity = 0.22 * r
      washBlue.opacity = 0.26 * b
      // Screens.
      callClock += dt
      if (callClock > 7) {
        callClock = 0
        callNo++
        drawCall()
      }
      ecgAcc += dt
      if (ecgAcc > (lite ? 0.12 : 0.066)) {
        drawEcg(ecgAcc)
        ecgClock += ecgAcc
        ecgAcc = 0
      }
      lamp.intensity = 40 + 50 * resusFocus
      // Sliding doors.
      let moved = false
      doorZ.forEach((dz, i) => {
        const near = Math.abs(player.z - dz) < 2.6 && player.x > -3.6
        const next = near ? Math.min(1, doorOpen[i]! + dt / 0.7) : Math.max(0, doorOpen[i]! - dt / 1.1)
        if (next !== doorOpen[i]) {
          doorOpen[i] = next
          moved = true
        }
      })
      const ri = doorZ.length
      const nearResus =
        Math.abs(player.x - (RESUS.doorMinX + RESUS.doorMaxX) / 2) < 2 && Math.abs(player.z - RESUS.maxZ) < 2.2
      const nextR = nearResus ? Math.min(1, doorOpen[ri]! + dt / 0.6) : Math.max(0, doorOpen[ri]! - dt / 1)
      if (nextR !== doorOpen[ri]) {
        doorOpen[ri] = nextR
        moved = true
      }
      if (moved) placeLeaves()
    },
    setGurney(pose) {
      if (!pose) {
        gurney.visible = false
        return
      }
      gurney.visible = true
      gurney.position.set(pose.x, 0, pose.z)
      gurney.rotation.y = pose.yaw
      lump.visible = head.visible = pose.loaded
    },
    setResusFocus(k) {
      resusFocus = Math.max(0, Math.min(1, k))
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const d of disposables) d.dispose()
      leaves.dispose()
      blobs.dispose()
      ambulance?.dispose()
      scene.environment = null
      scene.clear()
    },
  }
}

export {BEDS}
