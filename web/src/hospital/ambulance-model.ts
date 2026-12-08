import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

/**
 * The 120 ambulance (IDOK-950): a white high-roof van with a teal stripe, red 120 / 急救 lettering and a red–blue
 * light bar. No maker badge. Shared by the hospital ER bay (parked) and the street rescue (driving).
 *
 * Model space: metres, floor y = 0, the nose points to −z (like the taxi), the rear doors at +z. Four draw calls:
 * body (vertex colours), lettering decals, glass, and the flashing lights.
 */
export interface AmbulanceModel {
  readonly group: THREE.Group
  /** Light bar and beacon glows; `t` seconds, `on` flashing. */
  flash(t: number, on: boolean): void
  /** Rear doors 0 (shut) .. 1 (open). */
  setDoors(open: number): void
  /** Spin the wheels by `distance` metres rolled. */
  roll(distance: number): void
  readonly length: number
  readonly width: number
  dispose(): void
}

const FONT = '"PingFang SC","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei",sans-serif'
const WHITE = 0xf4f4f0,
  TEAL = 0x15897f,
  DARK = 0x23282c,
  TYRE = 0x1b1c1e,
  RIM = 0xb8bec2,
  BUMPER = 0x3a3f44

let decalTexture: THREE.CanvasTexture | null = null
let decalUsers = 0

function decals(): THREE.CanvasTexture {
  if (decalTexture) {
    decalUsers++
    return decalTexture
  }
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 512
  const g = c.getContext('2d')!
  g.clearRect(0, 0, c.width, c.height)
  // Row 0 (0..256): side panel — red cross, 120, 急救.
  const cross = (cx: number, cy: number, s: number, color: string) => {
    g.fillStyle = color
    g.fillRect(cx - s * 0.18, cy - s * 0.5, s * 0.36, s)
    g.fillRect(cx - s * 0.5, cy - s * 0.18, s, s * 0.36)
  }
  g.fillStyle = '#fff'
  g.beginPath()
  g.arc(120, 128, 96, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = '#d4252c'
  g.lineWidth = 10
  g.stroke()
  cross(120, 128, 130, '#d4252c')
  g.font = `900 150px ${FONT}`
  g.fillStyle = '#d4252c'
  g.textBaseline = 'middle'
  g.textAlign = 'left'
  g.fillText('120', 250, 132)
  g.font = `800 112px ${FONT}`
  g.fillStyle = '#15897f'
  g.fillText('急救', 560, 132)
  g.font = `600 38px ${FONT}`
  g.fillStyle = '#4b5458'
  g.fillText('桂林市急救中心', 780, 210)
  // Row 1 (256..512): rear — 120 large and a chevron band; front hood: mirrored 急救.
  g.fillStyle = '#fff'
  g.fillRect(0, 256, 512, 256)
  for (let i = -4; i < 12; i++) {
    g.fillStyle = i % 2 ? '#d4252c' : '#f4c430'
    g.beginPath()
    g.moveTo(i * 48, 512)
    g.lineTo(i * 48 + 48, 512)
    g.lineTo(i * 48 + 112, 448)
    g.lineTo(i * 48 + 64, 448)
    g.fill()
  }
  g.font = `900 140px ${FONT}`
  g.fillStyle = '#d4252c'
  g.textAlign = 'center'
  g.fillText('120', 256, 352)
  g.save()
  g.translate(768, 384)
  g.scale(-1, 1)
  g.font = `800 120px ${FONT}`
  g.fillStyle = '#d4252c'
  g.textAlign = 'center'
  g.fillText('急救', 0, 0)
  g.restore()
  decalTexture = new THREE.CanvasTexture(c)
  decalTexture.colorSpace = THREE.SRGBColorSpace
  decalTexture.anisotropy = 4
  decalUsers = 1
  return decalTexture
}

function colored(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo
  if (g !== geo) geo.dispose()
  g.deleteAttribute('uv')
  const c = new THREE.Color(color)
  const n = g.getAttribute('position').count
  const arr = new Float32Array(n * 3)
  const normals = g.getAttribute('normal')
  for (let i = 0; i < n; i++) {
    const shade = normals && normals.getY(i) < -0.5 ? 0.7 : 1
    arr[i * 3] = c.r * shade
    arr[i * 3 + 1] = c.g * shade
    arr[i * 3 + 2] = c.b * shade
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return g
}

/** Box with bevelled vertical edges (an extruded rounded rectangle), centred on x, spanning y0..y1, z0..z1. */
function rounded(
  w: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  r: number,
  color: number,
): THREE.BufferGeometry {
  const s = new THREE.Shape()
  const hw = w / 2,
    len = z1 - z0
  s.moveTo(-hw + r, 0)
  s.lineTo(hw - r, 0)
  s.quadraticCurveTo(hw, 0, hw, r)
  s.lineTo(hw, len - r)
  s.quadraticCurveTo(hw, len, hw - r, len)
  s.lineTo(-hw + r, len)
  s.quadraticCurveTo(-hw, len, -hw, len - r)
  s.lineTo(-hw, r)
  s.quadraticCurveTo(-hw, 0, -hw + r, 0)
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: y1 - y0,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelSegments: 1,
    curveSegments: 3,
  })
  geo.rotateX(Math.PI / 2)
  geo.translate(0, y1, z0)
  return colored(geo, color)
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) =>
  colored(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color)

export function createAmbulanceModel(): AmbulanceModel {
  const group = new THREE.Group()
  group.name = 'ambulance-120'
  const L = 5.9,
    W = 2.05
  const parts: THREE.BufferGeometry[] = []
  // Box body (rear), cab, hood, roof cap, bumpers, side stripe and sill.
  parts.push(rounded(W, 0.55, 2.72, -1.25, 2.95, 0.14, WHITE))
  parts.push(rounded(W - 0.04, 0.55, 2.2, -2.45, -1.2, 0.18, WHITE))
  parts.push(rounded(W - 0.1, 0.55, 1.22, -2.95, -2.3, 0.2, WHITE))
  parts.push(box(W + 0.04, 0.34, 0.2, 0, 0.62, -2.98, BUMPER))
  parts.push(box(W + 0.04, 0.32, 0.18, 0, 0.6, 2.98, BUMPER))
  parts.push(box(W + 0.02, 0.26, 4.2, 0, 1.3, 0.85, TEAL))
  parts.push(box(W + 0.02, 0.1, 1.15, 0, 1.3, -1.83, TEAL))
  parts.push(box(W + 0.02, 0.14, L - 0.3, 0, 0.6, 0, 0x8d9499))
  // Grille and head lamps.
  parts.push(box(1.1, 0.26, 0.04, 0, 0.98, -3.0, DARK))
  for (const s of [-1, 1]) parts.push(box(0.34, 0.16, 0.04, s * 0.72, 1.08, -2.99, 0xfff6d8))
  // Tail lamps and the rear door seam / handles.
  for (const s of [-1, 1]) parts.push(box(0.14, 0.5, 0.04, s * 0.94, 1.85, 2.99, 0xc4161c))
  // Mirrors.
  for (const s of [-1, 1]) parts.push(box(0.08, 0.3, 0.16, s * 1.15, 1.75, -1.95, DARK))
  const bodyGeo = mergeGeometries(parts)!
  for (const p of parts) p.dispose()
  const bodyMat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.32, metalness: 0.1})
  const body = new THREE.Mesh(bodyGeo, bodyMat)
  group.add(body)

  // Wheels.
  const wheelGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.26, 14).rotateZ(Math.PI / 2)
  const wheelMat = new THREE.MeshStandardMaterial({color: TYRE, roughness: 0.9})
  const hubGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.28, 8).rotateZ(Math.PI / 2)
  const hubMat = new THREE.MeshStandardMaterial({color: RIM, roughness: 0.4, metalness: 0.7})
  const wheels: THREE.Object3D[] = []
  for (const [x, z] of [
    [-0.9, -1.95],
    [0.9, -1.95],
    [-0.9, 1.95],
    [0.9, 1.95],
  ] as const) {
    const w = new THREE.Group()
    w.position.set(x, 0.4, z)
    w.add(new THREE.Mesh(wheelGeo, wheelMat), new THREE.Mesh(hubGeo, hubMat))
    group.add(w)
    wheels.push(w)
  }

  // Glass: windscreen, cab side windows, small rear windows.
  const glassParts = [
    new THREE.PlaneGeometry(1.8, 0.82).rotateX(-0.42).translate(0, 1.72, -2.36),
    ...[-1, 1].map(s =>
      new THREE.PlaneGeometry(0.95, 0.62).rotateY((s * Math.PI) / 2).translate(s * (W / 2 + 0.035), 1.78, -1.85),
    ),
    ...[-1, 1].map(s => new THREE.PlaneGeometry(0.5, 0.5).translate(s * 0.48, 2.1, 3.01)),
  ]
  const glassGeo = mergeGeometries(glassParts)!
  for (const p of glassParts) p.dispose()
  const glassMat = new THREE.MeshStandardMaterial({color: 0x1d2a33, roughness: 0.08, metalness: 0.6})
  group.add(new THREE.Mesh(glassGeo, glassMat))

  // Lettering decals.
  const tex = decals()
  const quad = (w: number, h: number, uv: [number, number, number, number], tr: (g: THREE.PlaneGeometry) => void) => {
    const g = new THREE.PlaneGeometry(w, h)
    const a = g.getAttribute('uv') as THREE.BufferAttribute
    a.setXY(0, uv[0], uv[3])
    a.setXY(1, uv[2], uv[3])
    a.setXY(2, uv[0], uv[1])
    a.setXY(3, uv[2], uv[1])
    tr(g)
    return g
  }
  const side: [number, number, number, number] = [0, 0.5, 1, 1]
  const decalParts = [
    // Seen from +x the plane's u axis runs toward −z (nose), so the right side takes the mirrored u to read front→back.
    quad(3.8, 0.95, [1, 0.5, 0, 1], g => g.rotateY(Math.PI / 2).translate(W / 2 + 0.035, 2.05, 0.85)),
    quad(3.8, 0.95, side, g => g.rotateY(-Math.PI / 2).translate(-W / 2 - 0.035, 2.05, 0.85)),
    quad(1.9, 0.95, [0, 0, 0.5, 0.5], g => g.translate(0, 1.32, 3.015)),
    quad(1.1, 0.55, [0.5, 0.06, 1, 0.44], g =>
      g
        .rotateX(-Math.PI / 2)
        .rotateY(Math.PI)
        .translate(0, 1.255, -2.62),
    ),
  ]
  const decalGeo = mergeGeometries(decalParts)!
  for (const p of decalParts) p.dispose()
  const decalMat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    roughness: 0.35,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  group.add(new THREE.Mesh(decalGeo, decalMat))

  // Rear doors (two leaves hinged at the sides).
  const leafGeo = colored(new THREE.BoxGeometry(W / 2 - 0.04, 1.9, 0.05).translate((W / 2 - 0.04) / 2, 0, 0), WHITE)
  const leaves: THREE.Mesh[] = []
  for (const s of [-1, 1]) {
    const leaf = new THREE.Mesh(leafGeo, bodyMat)
    leaf.position.set(s * (W / 2 - 0.02), 1.6, 2.985)
    leaf.scale.x = -s
    group.add(leaf)
    leaves.push(leaf)
  }

  // Light bar on the cab roof, beacons on the rear corners; glows are additive sprites so no scene light is added.
  const barMat = new THREE.MeshBasicMaterial({vertexColors: true})
  const barParts = [
    colored(new THREE.BoxGeometry(1.5, 0.14, 0.32).translate(0, 2.28, -1.75), 0x2a2e33),
    colored(new THREE.BoxGeometry(0.62, 0.12, 0.28).translate(-0.4, 2.4, -1.75), 0xff2a2a),
    colored(new THREE.BoxGeometry(0.62, 0.12, 0.28).translate(0.4, 2.4, -1.75), 0x2a62ff),
    colored(new THREE.BoxGeometry(0.16, 0.16, 0.12).translate(-0.86, 2.62, 2.92), 0xff2a2a),
    colored(new THREE.BoxGeometry(0.16, 0.16, 0.12).translate(0.86, 2.62, 2.92), 0x2a62ff),
  ]
  const barGeo = mergeGeometries(barParts)!
  for (const p of barParts) p.dispose()
  const bar = new THREE.Mesh(barGeo, barMat)
  group.add(bar)
  const colors = barGeo.getAttribute('color') as THREE.BufferAttribute
  const baseColors = Float32Array.from(colors.array as Float32Array)
  const counts = barParts.map(() => 36)

  const glowTex = (() => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')!
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.25, 'rgba(255,255,255,.55)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
  })()
  const glowRed = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xff3030,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  })
  const glowBlue = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0x3a6cff,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  })
  const glows: THREE.Sprite[] = []
  for (const [x, y, z, red] of [
    [-0.4, 2.42, -1.75, 1],
    [0.4, 2.42, -1.75, 0],
    [-0.86, 2.62, 2.95, 1],
    [0.86, 2.62, 2.95, 0],
  ] as const) {
    const sp = new THREE.Sprite(red ? glowRed : glowBlue)
    sp.position.set(x, y, z)
    sp.scale.setScalar(2.2)
    group.add(sp)
    glows.push(sp)
  }

  let rolled = 0
  return {
    group,
    length: L,
    width: W,
    flash(t, on) {
      // Double-pulse pattern, red and blue alternating at ~2 Hz.
      const phase = (t * 2) % 1
      const pulse = (p: number) => (on ? (p < 0.12 || (p > 0.2 && p < 0.32) ? 1 : 0.12) : 0.08)
      const red = pulse(phase),
        blue = pulse((phase + 0.5) % 1)
      let v = 0
      for (let k = 0; k < counts.length; k++) {
        const level = k === 0 ? 1 : k === 1 || k === 3 ? red : blue
        for (let i = 0; i < counts[k]!; i++, v++) {
          const f = k === 0 ? 1 : 0.25 + 0.75 * level
          colors.setXYZ(v, baseColors[v * 3]! * f, baseColors[v * 3 + 1]! * f, baseColors[v * 3 + 2]! * f)
        }
      }
      colors.needsUpdate = true
      glows[0]!.material.opacity = glows[2]!.material.opacity = red
      glows[1]!.material.opacity = glows[3]!.material.opacity = blue
      for (const g of glows) g.visible = on
    },
    setDoors(open) {
      const a = Math.max(0, Math.min(1, open)) * Math.PI * 0.62
      leaves[0]!.rotation.y = a
      leaves[1]!.rotation.y = -a
    },
    roll(distance) {
      rolled += distance / 0.4
      for (const w of wheels) w.rotation.x = -rolled
    },
    dispose() {
      group.removeFromParent()
      bodyGeo.dispose()
      bodyMat.dispose()
      wheelGeo.dispose()
      wheelMat.dispose()
      hubGeo.dispose()
      hubMat.dispose()
      glassGeo.dispose()
      glassMat.dispose()
      decalGeo.dispose()
      decalMat.dispose()
      leafGeo.dispose()
      barGeo.dispose()
      barMat.dispose()
      glowTex.dispose()
      glowRed.dispose()
      glowBlue.dispose()
      if (--decalUsers <= 0 && decalTexture) {
        decalTexture.dispose()
        decalTexture = null
        decalUsers = 0
      }
    },
  }
}
