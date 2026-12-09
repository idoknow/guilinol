import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {alongOf, BRANCH_SITES, BRAND_OF, type BranchSite} from '../game/shop-branches'
import type {ShopKind} from '../game/shops'
import type {ObstacleVolumeSpec} from '../walk/obstacle-volumes'

// 分店立式灯箱（docs/shops.md「全城分店」）：十字街以外的 15 家分店没有专门的铺面，门口立一块竖灯箱，
// 两面竖写品牌名，正面朝马路（从车行道、路对面和导航过来都先看到字），背面朝店。立在店门和临街楼面之间、店门左手边 1.9 m（右手边是电驴行的提车位）。
// 一块牌一个网格（底座 + 灯箱壳 + 顶盖 + 两面牌面），同品牌共用几何；120 m 外不画；第一次进入可见范围时贴地。
const SHOW = 120
const PANEL_W = 128,
  PANEL_H = 384,
  ATLAS = 512
const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",serif'
const KINDS: readonly ShopKind[] = ['clothing', 'ebike', 'smoke']
const LOOK: Record<ShopKind, {bg: string; ink: string; frame: number}> = {
  clothing: {bg: '#f3b52e', ink: '#3a2a10', frame: 0x5a4120},
  ebike: {bg: '#14a394', ink: '#ffffff', frame: 0x1d3f3b},
  smoke: {bg: '#8e2219', ink: '#f0cb76', frame: 0x3a1712},
}

function drawPanel(g: CanvasRenderingContext2D, x: number, kind: ShopKind) {
  const {bg, ink} = LOOK[kind],
    name = BRAND_OF[kind].brand
  g.fillStyle = bg
  g.fillRect(x, 0, PANEL_W, PANEL_H)
  g.lineWidth = 4
  g.strokeStyle = ink
  g.globalAlpha = 0.55
  g.strokeRect(x + 9, 9, PANEL_W - 18, PANEL_H - 18)
  g.globalAlpha = 1
  const size = Math.min(84, Math.floor((PANEL_H - 44) / name.length))
  g.fillStyle = ink
  g.font = `700 ${size}px ${SERIF}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const top = (PANEL_H - size * name.length) / 2 + size / 2
  for (let i = 0; i < name.length; i++) g.fillText(name[i], x + PANEL_W / 2, top + i * size)
}

/** 统一成 position/normal/uv/color 四个属性的非索引几何，壳体和牌面才能并成一个网格。 */
function paint(geo: THREE.BufferGeometry, hex: number, uv?: readonly [number, number]) {
  const g = geo.index ? geo.toNonIndexed() : geo,
    c = new THREE.Color(hex),
    n = g.attributes.position.count
  const colors = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3)
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  if (uv) for (let i = 0; i < n; i++) g.attributes.uv.setXY(i, uv[0], uv[1])
  return g
}

/** 局部 +Z 朝马路；牌宽 0.7 m 沿街，厚 0.26 m，高 2.2 m；底座往下埋 0.46 m，地面略低于估算也不悬空。 */
function signGeometry(kind: ShopKind, index: number) {
  const white = [0.5, (ATLAS - PANEL_H) / 2 / ATLAS] as const
  const frame = LOOK[kind].frame
  const faces = [
    new THREE.PlaneGeometry(0.6, 1.8).translate(0, 1.16, 0.132),
    new THREE.PlaneGeometry(0.6, 1.8).rotateY(Math.PI).translate(0, 1.16, -0.132),
  ]
  const u0 = (index * PANEL_W) / ATLAS,
    u1 = u0 + PANEL_W / ATLAS,
    v1 = 1,
    v0 = 1 - PANEL_H / ATLAS
  for (const f of faces) {
    const uv = f.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  }
  return (
    mergeGeometries([
      paint(new THREE.BoxGeometry(0.82, 0.6, 0.4).translate(0, -0.16, 0), 0x6f6a62, white),
      paint(new THREE.BoxGeometry(0.7, 2.0, 0.26).translate(0, 1.16, 0), frame, white),
      paint(new THREE.BoxGeometry(0.78, 0.06, 0.32).translate(0, 2.19, 0), 0x2f3437, white),
      ...faces.map(f => paint(f, 0xffffff)),
    ]) ?? new THREE.BufferGeometry()
  )
}

/** 灯箱落点：从店门往楼面退 `facade − 0.9` m（1.0–2.6 m），再往店门左手边挪 1.9 m。 */
export function branchSignPose(s: BranchSite) {
  const [ax, az] = alongOf(s),
    back = Math.min(2.6, Math.max(1, s.facade - 0.9))
  return {x: s.x - s.n[0] * back - ax * 1.9, y: s.y, z: s.z - s.n[1] * back - az * 1.9, yaw: Math.atan2(s.n[0], s.n[1])}
}

export function createBranchSigns(
  scene: THREE.Scene,
  addCollider?: (spec: ObstacleVolumeSpec) => void,
  groundAt?: (x: number, z: number, refY: number) => number | undefined,
) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = ATLAS
  const g = canvas.getContext('2d')
  if (!g) return undefined
  // 图集下半是纯白：底座和壳体的 UV 都指向这里，颜色只取顶点色。
  g.fillStyle = '#fff'
  g.fillRect(0, 0, ATLAS, ATLAS)
  for (const [i, kind] of KINDS.entries()) drawPanel(g, i * PANEL_W, kind)
  const atlas = new THREE.CanvasTexture(canvas)
  atlas.colorSpace = THREE.SRGBColorSpace
  atlas.anisotropy = 4
  const material = new THREE.MeshStandardMaterial({map: atlas, vertexColors: true, roughness: 0.6, metalness: 0.08})
  const geos = new Map(KINDS.map((kind, i) => [kind, signGeometry(kind, i)]))
  const collider = (name: string, x: number, y: number, z: number, yaw: number) =>
    addCollider?.({
      id: name,
      origin: [x, y, z],
      rotationY: yaw,
      boxes: [{minX: -0.42, maxX: 0.42, minZ: -0.2, maxZ: 0.2, minY: -0.4, maxY: 2.3}],
    })
  const signs = BRANCH_SITES.map(site => {
    const p = branchSignPose(site)
    const mesh = new THREE.Mesh(geos.get(site.kind), material)
    mesh.name = `branch-sign-${site.id}`
    mesh.position.set(p.x, p.y, p.z)
    mesh.rotation.y = p.yaw
    mesh.visible = false
    scene.add(mesh)
    collider(mesh.name, p.x, p.y, p.z, p.yaw)
    return {mesh, yaw: p.yaw, grounded: false}
  })
  return {
    signs: signs.map(s => s.mesh),
    /** 只画玩家 120 m 内的牌；第一次进入范围时按地面重新落位（分块已加载），碰撞体跟着挪。 */
    tick(x: number, z: number) {
      for (const s of signs) {
        const m = s.mesh,
          near = (m.position.x - x) ** 2 + (m.position.z - z) ** 2 < SHOW * SHOW
        m.visible = near
        if (!near || s.grounded) continue
        const y = groundAt?.(m.position.x, m.position.z, m.position.y + 1)
        if (y === undefined || Math.abs(y - m.position.y) > 2.5) continue
        s.grounded = true
        m.position.y = y
        collider(m.name, m.position.x, y, m.position.z, s.yaw)
      }
    },
    dispose() {
      for (const s of signs) scene.remove(s.mesh)
      for (const geo of geos.values()) geo.dispose()
      material.dispose()
      atlas.dispose()
    },
  }
}
