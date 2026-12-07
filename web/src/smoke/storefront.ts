import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {getShop, SMOKE_SHOP_ID} from '../game/shops'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'
import {BRANDS} from './data'

// 十字街「桂香烟酒」铺面（docs/smoking.md）：香烟只在这里买。南方大厦中山中路立面第 0 开间（紧挨西北角）本来是一格
// 通用玻璃铺面，招牌「济康本草堂」。运行时盖上自己的店招，在橱窗前补亮着的烟架、玻璃烟柜和一块竖挂「烟」字灯箱，
// 再给烟柜加一个碰撞体。局部坐标 = 管线 `_commercial_strip` 的开间坐标（pipeline/landmarks/shizijie.py）：原点在开间
// 中线、地标基准高 151.5 m（铺装面约 +0.13 m），+Z 朝中山中路，+X 沿立面朝北。原有构件：橱窗玻璃前表面 z = 0.06、
// 柱子 0.62 m 宽，内缘 x = ±2.77、柱面 z = 0.53；雨棚 y 3.15–3.33、伸到 z = 1.28，半宽 2.86；原招牌 y 3.38–4.30、
// z = 0.695。烟架贴着橱窗、低于雨棚，烟柜收在两柱之间，灯箱挂在西北角柱外侧（-X，朝路口），都不碰原有构件。
// 三个网格（灯箱面 / 木作 / 玻璃），无光源、不投影。

const SHOW = 160
const ATLAS = 1024
const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif'
// 图集分区（像素）：店招、烟架、竖灯箱、柜内烟条。
const SIGN = {x: 0, y: 0, w: 1024, h: 180}
const SHELF = {x: 0, y: 192, w: 1024, h: 400}
const BLADE = {x: 0, y: 600, w: 256, h: 320}
const STRIP = {x: 256, y: 600, w: 768, h: 96}
const RED = '#8e2219'
const GOLD = '#f0cb76'

function drawPack(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, i: number) {
  const b = BRANDS[i % BRANDS.length]
  if (!b) return
  g.fillStyle = b.pack
  g.fillRect(x, y, w, h)
  g.fillStyle = b.accent
  g.fillRect(x, y, w, h * 0.22)
  g.fillRect(x + w * 0.2, y + h * 0.5, w * 0.6, h * 0.12)
  g.strokeStyle = 'rgba(20,14,10,.55)'
  g.lineWidth = 1.5
  g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
}

function drawAtlas(brandName: string) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = ATLAS
  const g = canvas.getContext('2d')
  if (g) paintAtlas(g, brandName)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  return map
}

function paintAtlas(g: CanvasRenderingContext2D, brandName: string) {
  g.textAlign = 'center'
  g.textBaseline = 'middle'

  // 店招：朱红底、金线框、左侧圆印「烟」、居中店名。
  let {x, y, w, h} = SIGN
  const grad = g.createLinearGradient(0, y, 0, y + h)
  grad.addColorStop(0, '#a42a1f')
  grad.addColorStop(1, '#6f1811')
  g.fillStyle = grad
  g.fillRect(x, y, w, h)
  g.strokeStyle = GOLD
  g.lineWidth = 5
  g.strokeRect(x + 10, y + 10, w - 20, h - 20)
  g.fillStyle = GOLD
  g.beginPath()
  g.arc(x + 112, y + h / 2, 58, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = RED
  g.font = `700 78px ${SERIF}`
  g.fillText('烟', x + 112, y + h / 2 + 4)
  g.fillStyle = GOLD
  g.font = `700 104px ${SERIF}`
  g.fillText(brandName, x + 540, y + h / 2 - 8, 620)
  g.fillStyle = '#f4efe2'
  g.font = `500 28px ${SERIF}`
  g.fillText('香 烟 零 售 · 中 山 中 路', x + 540, y + h - 34)

  // 烟架：暖光后墙、四层木隔板，每层一排烟盒。
  ;({x, y, w, h} = SHELF)
  g.fillStyle = '#efe0c2'
  g.fillRect(x, y, w, h)
  const rows = 4
  const rowH = h / rows
  for (let r = 0; r < rows; r++) {
    const top = y + r * rowH
    for (let c = 0, px = x + 14; px + 30 < x + w - 10; c++, px += 38)
      drawPack(g, px, top + 22, 30, rowH - 38, c + r * 5)
    g.fillStyle = '#5a3a26'
    g.fillRect(x, top + rowH - 14, w, 14)
  }
  g.strokeStyle = '#3b271a'
  g.lineWidth = 10
  g.strokeRect(x + 5, y + 5, w - 10, h - 10)

  // 竖挂灯箱：朱底金框，一个「烟」字。
  ;({x, y, w, h} = BLADE)
  g.fillStyle = '#a3271d'
  g.fillRect(x, y, w, h)
  g.strokeStyle = GOLD
  g.lineWidth = 8
  g.strokeRect(x + 12, y + 12, w - 24, h - 24)
  g.fillStyle = '#fbf3e0'
  g.font = `800 190px ${SERIF}`
  g.fillText('烟', x + w / 2, y + h / 2 + 8)

  // 玻璃烟柜里平躺的一排烟盒。
  ;({x, y, w, h} = STRIP)
  g.fillStyle = '#2a1d16'
  g.fillRect(x, y, w, h)
  for (let c = 0, px = x + 8; px + 44 < x + w; c++, px += 50) drawPack(g, px, y + 14, 44, h - 28, c * 7 + 3)
}

/** Plane facing local +Z (or rotated), UVs remapped onto an atlas rect. */
function atlasPlane(rect: {x: number; y: number; w: number; h: number}, width: number, height: number) {
  const geo = new THREE.PlaneGeometry(width, height)
  const uv = geo.getAttribute('uv')
  const u0 = rect.x / ATLAS
  const u1 = (rect.x + rect.w) / ATLAS
  const v1 = 1 - rect.y / ATLAS
  const v0 = 1 - (rect.y + rect.h) / ATLAS
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  return geo
}

/** Box with a flat vertex colour, non-indexed so every part merges into one mesh. */
function paintedBox(w: number, h: number, d: number, x: number, y: number, z: number, hex: number) {
  const geo = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed()
  geo.deleteAttribute('uv')
  const c = new THREE.Color(hex)
  const n = geo.getAttribute('position').count
  const colors = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3)
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geo
}

export function createSmokeStorefront(scene: THREE.Scene, addCollider?: (spec: ObstacleVolumeSpec) => void) {
  const shop = getShop(SMOKE_SHOP_ID)
  const front = shop?.frontage
  if (!shop || !front) return undefined

  // 灯箱面：店招（盖在原招牌前 3.5 cm）、烟架、竖灯箱两面、柜内烟条。不受光照，夜里也读得清；略压暗避免白天过曝。
  const bladeX = -3.166
  const faces = mergeGeometries([
    atlasPlane(SIGN, 5.43, 0.92).translate(0, 3.84, 0.73),
    atlasPlane(SHELF, 5.3, 1.9).translate(0, 2.0, 0.105),
    atlasPlane(BLADE, 0.72, 0.9)
      .rotateY(Math.PI / 2)
      .translate(bladeX + 0.053, 3.02, 1.56),
    atlasPlane(BLADE, 0.72, 0.9)
      .rotateY(-Math.PI / 2)
      .translate(bladeX - 0.053, 3.02, 1.56),
    atlasPlane(STRIP, 4.5, 0.3).translate(0, 0.88, 0.84),
  ])
  // 木作与金属：烟架背板、柜体（落到基准面，盖住铺装缝）、柜沿、立柱、灯箱壳和挑杆。店招沿用原招牌的深色底框。
  const wood = 0x4a2e20
  const brass = 0xb08a4a
  const shell = mergeGeometries([
    paintedBox(5.4, 2.0, 0.04, 0, 2.0, 0.08, wood),
    paintedBox(4.8, 0.7, 0.5, 0, 0.35, 0.83, wood),
    paintedBox(4.86, 0.04, 0.54, 0, 1.12, 0.83, brass),
    paintedBox(4.84, 0.03, 0.03, 0, 0.71, 1.07, brass),
    paintedBox(0.03, 0.4, 0.03, -2.4, 0.9, 1.07, brass),
    paintedBox(0.03, 0.4, 0.03, 2.4, 0.9, 1.07, brass),
    paintedBox(0.1, 0.94, 0.78, bladeX, 3.02, 1.56, 0x7d1f17),
    paintedBox(0.05, 0.05, 0.86, bladeX, 3.51, 1.55, 0x2f3437),
  ])
  if (!faces || !shell) return undefined

  const root = new THREE.Group()
  root.name = 'smoke-storefront'
  root.position.set(front.x, front.y, front.z)
  root.rotation.y = front.yaw
  root.visible = false
  const map = drawAtlas(shop.brandName)
  const faceMat = new THREE.MeshBasicMaterial({map, color: 0xdcdcdc})
  const faceMesh = new THREE.Mesh(faces, faceMat)
  faceMesh.name = 'smoke-storefront-faces'
  const shellMat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.7, metalness: 0.15})
  const shellMesh = new THREE.Mesh(shell, shellMat)
  shellMesh.name = 'smoke-storefront-shell'

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xcfe6ee,
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  })
  const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(4.78, 0.4, 0.48).translate(0, 0.9, 0.83), glassMat)
  glassMesh.name = 'smoke-storefront-glass'
  glassMesh.renderOrder = 2

  root.add(faceMesh, shellMesh, glassMesh)
  scene.add(root)
  // 烟柜挡住开间凹口（柱间、柱面以内），站在柜前买烟不会穿进柜子和后面的玻璃。
  addCollider?.({
    id: 'smoke-storefront',
    origin: [front.x, front.y, front.z],
    rotationY: front.yaw,
    boxes: [{minX: -2.8, maxX: 2.8, minZ: 0, maxZ: 1.1, minY: -0.6, maxY: 1.15, label: 'smoke-counter'}],
  })

  return {
    root,
    /** 只画玩家 160 m 内的铺面，远处不占 draw call。 */
    tick(x: number, z: number) {
      root.visible = (front.x - x) ** 2 + (front.z - z) ** 2 < SHOW * SHOW
    },
    dispose() {
      scene.remove(root)
      faces.dispose()
      shell.dispose()
      glassMesh.geometry.dispose()
      map.dispose()
      faceMat.dispose()
      shellMat.dispose()
      glassMat.dispose()
    },
  }
}
