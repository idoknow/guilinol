/**
 * 「炸街」的世界标记（docs/emoto-mod.md）：当前围观热点的地面光圈 + 圈边光幕 + 远处能看见的光束 + 往上飘的环，
 * 取车点的小光圈，热点炸开时的彩纸和冲击圈。全是 MeshBasic（不进雾、不受光），一个热点 6 个绘制调用，只在炸街期间存在。
 */
import * as THREE from 'three'

const GOLD = 0xffc23d
const CONFETTI = 140
const RISERS = 3
const PILLAR_H = 34
/** 光束宽（m）。 */
const BEAM_W = 2.6
/** 围观圈光幕高（m）。 */
const WALL_H = 1.8

export interface ShowMarks {
  /** 当前热点（null = 不显示）。 */
  spot(pos: THREE.Vector3 | null, radius?: number): void
  /** 取车点（null = 不显示）。 */
  start(pos: THREE.Vector3 | null): void
  /** 热点炸开：彩纸 + 冲击圈。 */
  burst(pos: THREE.Vector3, radius: number): void
  /** 玩家在热点里时光圈更亮。 */
  inside(on: boolean): void
  update(dt: number): void
  dispose(): void
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  if (g) draw(g)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.NoColorSpace
  return tex
}

/** 地面光圈：中间透明，靠边慢慢亮起，边上一道实线。 */
const discTex = () =>
  canvasTex(256, 256, g => {
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128)
    grad.addColorStop(0, '#000')
    grad.addColorStop(0.62, '#000')
    grad.addColorStop(0.9, '#555')
    grad.addColorStop(0.955, '#fff')
    grad.addColorStop(0.985, '#fff')
    grad.addColorStop(1, '#000')
    g.fillStyle = grad
    g.fillRect(0, 0, 256, 256)
  })

/** 光幕：贴地最亮，往上很快淡掉。 */
const curtainTex = () =>
  canvasTex(4, 128, g => {
    const grad = g.createLinearGradient(0, 0, 0, 128)
    grad.addColorStop(0, '#000')
    grad.addColorStop(0.45, '#111')
    grad.addColorStop(0.85, '#777')
    grad.addColorStop(1, '#fff')
    g.fillStyle = grad
    g.fillRect(0, 0, 4, 128)
  })

/** 光束：横向是窄高斯（亮芯 + 软边），纵向从地面往上慢慢淡掉。 */
const beaconTex = () =>
  canvasTex(64, 256, g => {
    const img = g.createImageData(64, 256)
    for (let y = 0; y < 256; y++) {
      const v = 1 - y / 255
      const up = (1 - v) ** 1.6 * Math.min(1, v * 40)
      for (let x = 0; x < 64; x++) {
        const u = (x + 0.5) / 32 - 1
        const a = Math.round(255 * up * (0.55 * Math.exp(-((u / 0.42) ** 2)) + 0.45 * Math.exp(-((u / 0.1) ** 2))))
        const i = (y * 64 + x) * 4
        img.data[i] = img.data[i + 1] = img.data[i + 2] = a
        img.data[i + 3] = 255
      }
    }
    g.putImageData(img, 0, 0)
  })

/** 三片 60° 交叉的竖直面片：从哪个方向看都是一道光，不用每帧朝镜头转。 */
function crossedQuads(): THREE.BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3
    const cx = Math.cos(a) * 0.5
    const cz = Math.sin(a) * 0.5
    const b = k * 4
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz)
    uv.push(0, 0, 1, 0, 1, 1, 0, 1)
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  return geo
}

function glowMat(
  alphaMap: THREE.Texture,
  opacity: number,
  side: THREE.Side = THREE.FrontSide,
  add = false,
): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: GOLD,
    alphaMap,
    transparent: true,
    opacity,
    depthWrite: false,
    side,
    blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
    fog: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
}

export function createShowMarks(scene: THREE.Scene): ShowMarks {
  const disc = discTex()
  const curtain = curtainTex()
  const beacon = beaconTex()
  const root = new THREE.Group()
  root.name = 'street-show-marks'
  scene.add(root)

  const discGeo = new THREE.CircleGeometry(1, 72).rotateX(-Math.PI / 2)
  const wallGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true).translate(0, 0.5, 0)
  const beaconGeo = crossedQuads()
  const ringGeo = new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2)
  const discMat = glowMat(disc, 0.9)
  const wallMat = glowMat(curtain, 0.5, THREE.DoubleSide, true)
  const beamMat = glowMat(beacon, 0.9, THREE.DoubleSide, true)
  const ringMat = new THREE.MeshBasicMaterial({
    color: GOLD,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  })
  const flashMat = glowMat(disc, 0)

  // 热点
  const spotDisc = new THREE.Mesh(discGeo, discMat)
  const spotWall = new THREE.Mesh(wallGeo, wallMat)
  const spotBeam = new THREE.Mesh(beaconGeo, beamMat)
  const risers = Array.from({length: RISERS}, () => new THREE.Mesh(ringGeo, ringMat.clone()))
  const spotGroup = new THREE.Group()
  spotGroup.add(spotDisc, spotWall, spotBeam, ...risers)
  spotGroup.visible = false
  // 取车点：小光圈 + 齐腰高的光幕
  const startDisc = new THREE.Mesh(discGeo, discMat.clone())
  const startBeam = new THREE.Mesh(wallGeo, wallMat.clone())
  startDisc.scale.setScalar(1.6)
  startBeam.scale.set(1.6, 1.3, 1.6)
  const startGroup = new THREE.Group()
  startGroup.add(startDisc, startBeam)
  startGroup.visible = false
  // 冲击圈
  const flash = new THREE.Mesh(discGeo, flashMat)
  flash.visible = false
  for (const m of [spotDisc, spotWall, spotBeam, ...risers, startDisc, startBeam, flash]) m.renderOrder = 3
  root.add(spotGroup, startGroup, flash)

  // 彩纸：一张薄片一个实例，金 / 朱砂 / 米白 / 青，翻着往下飘。
  const paper = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.11, 0.2),
    new THREE.MeshBasicMaterial({side: THREE.DoubleSide, fog: false, toneMapped: false}),
    CONFETTI,
  )
  paper.frustumCulled = false
  paper.visible = false
  paper.renderOrder = 4
  const palette = [0xf2b53a, 0xe0483e, 0xfff3dc, 0x3fc1b0].map(c => new THREE.Color(c))
  const flakes = Array.from({length: CONFETTI}, () => ({
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    axis: new THREE.Vector3(1, 0, 0),
    spin: 0,
    angle: 0,
    life: 0,
    ttl: 1,
  }))
  for (let i = 0; i < CONFETTI; i++) paper.setColorAt(i, palette[i % palette.length])
  root.add(paper)

  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const s = new THREE.Vector3()
  let radius = 16
  let insideK = 0
  let insideOn = false
  let flashT = -1
  let flashR = 16
  let clock = 0
  let papers = 0

  return {
    spot(pos, r = radius) {
      spotGroup.visible = !!pos
      if (!pos) return
      radius = r
      spotGroup.position.copy(pos)
      spotDisc.scale.setScalar(r)
      spotDisc.position.y = 0.08
      spotWall.scale.set(r, WALL_H, r)
      spotBeam.scale.set(BEAM_W, PILLAR_H, BEAM_W)
    },
    start(pos) {
      startGroup.visible = !!pos
      if (pos) startGroup.position.set(pos.x, pos.y + 0.06, pos.z)
    },
    burst(pos, r) {
      flash.position.set(pos.x, pos.y + 0.1, pos.z)
      flashR = r
      flashT = 0
      flash.visible = true
      for (const f of flakes) {
        const a = Math.random() * Math.PI * 2 // rng:visual
        const out = 2.5 + Math.random() * 4.5 // rng:visual
        f.p.set(pos.x + Math.cos(a) * 1.5, pos.y + 1.2 + Math.random() * 1.5, pos.z + Math.sin(a) * 1.5) // rng:visual
        f.v.set(Math.cos(a) * out, 6 + Math.random() * 5, Math.sin(a) * out) // rng:visual
        f.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize() // rng:visual
        f.spin = 6 + Math.random() * 10 // rng:visual
        f.angle = Math.random() * 6 // rng:visual
        f.life = 0
        f.ttl = 2.2 + Math.random() * 1.2 // rng:visual
      }
      papers = CONFETTI
      paper.visible = true
    },
    inside(on) {
      insideOn = on
    },
    update(dt) {
      clock += dt
      insideK += ((insideOn ? 1 : 0) - insideK) * (1 - Math.exp(-dt * 6))
      if (spotGroup.visible) {
        const pulse = 0.5 + 0.5 * Math.sin(clock * 3.4)
        discMat.opacity = 0.55 + 0.25 * pulse + 0.2 * insideK
        wallMat.opacity = 0.32 + 0.12 * pulse + 0.3 * insideK
        beamMat.opacity = 0.75 + 0.25 * pulse - 0.35 * insideK
        for (let i = 0; i < RISERS; i++) {
          const k = (clock * 0.32 + i / RISERS) % 1
          const ring = risers[i]
          ring.position.y = 0.3 + k * PILLAR_H * 0.55
          ring.scale.setScalar(2.2 - k * 1.3)
          ;(ring.material as THREE.MeshBasicMaterial).opacity = 0.7 * Math.sin(k * Math.PI)
        }
      }
      if (startGroup.visible) {
        const pulse = 0.5 + 0.5 * Math.sin(clock * 4.2)
        ;(startDisc.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.35 * pulse
        ;(startBeam.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.3 * pulse
      }
      if (flashT >= 0) {
        flashT += dt
        const k = flashT / 0.7
        if (k >= 1) {
          flashT = -1
          flash.visible = false
        } else {
          flash.scale.setScalar(flashR * (0.4 + 1.1 * (1 - (1 - k) ** 3)))
          flashMat.opacity = 0.95 * (1 - k) ** 1.5
        }
      }
      if (papers > 0) {
        papers = 0
        const drag = Math.exp(-dt * 1.9)
        for (let i = 0; i < CONFETTI; i++) {
          const f = flakes[i]
          f.life += dt
          if (f.life >= f.ttl) {
            m4.makeScale(0, 0, 0)
            paper.setMatrixAt(i, m4)
            continue
          }
          papers++
          f.v.y -= 4.2 * dt
          f.v.multiplyScalar(drag)
          f.p.addScaledVector(f.v, dt)
          f.angle += f.spin * dt
          q.setFromAxisAngle(f.axis, f.angle)
          const fade = Math.min(1, (f.ttl - f.life) / 0.4)
          s.setScalar(fade)
          m4.compose(f.p, q, s)
          paper.setMatrixAt(i, m4)
        }
        paper.instanceMatrix.needsUpdate = true
        if (papers === 0) paper.visible = false
      }
    },
    dispose() {
      scene.remove(root)
      discGeo.dispose()
      wallGeo.dispose()
      beaconGeo.dispose()
      ringGeo.dispose()
      paper.geometry.dispose()
      ;(paper.material as THREE.Material).dispose()
      paper.dispose()
      for (const m of [discMat, wallMat, beamMat, ringMat, flashMat]) m.dispose()
      for (const r of risers) (r.material as THREE.Material).dispose()
      ;(startDisc.material as THREE.Material).dispose()
      ;(startBeam.material as THREE.Material).dispose()
      disc.dispose()
      curtain.dispose()
      beacon.dispose()
    },
  }
}
