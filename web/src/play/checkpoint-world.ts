// IDOK-501 存档点世界层：每个存档点一根立柱 + 朱印碑牌，走进 6 m 自动记录（或提示已记录）。
// 渲染预算：55 点共享一个 InstancedMesh 立柱 + 每点一枚 Sprite 碑牌（只在 300 m 内显形），
// 立柱贴地按瓦片地面网格采样；实例矩阵每帧重排，所以关掉 InstancedMesh 的视锥剔除
// （three 的 boundingSphere 只在首次视锥检测时算一次并缓存，走远后整批会被误剔除——评审意见 4）。
import * as THREE from 'three'
import {checkpoints, type CheckpointDef} from '../../../lib/checkpoints'

const ARRIVE = 6
const REARM = 9
const MARK_LAYER = 2
const VISIBLE = 300
const CELL = 256

function tabletTexture(def: CheckpointDef, recorded: boolean) {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  g.fillStyle = recorded ? '#a9503c' : 'rgba(244,239,226,.94)'
  g.beginPath()
  g.roundRect(18, 30, 92, 68, 12)
  g.fill()
  g.lineWidth = 4.5
  g.strokeStyle = recorded ? '#f4efe2' : '#a9503c'
  g.beginPath()
  g.roundRect(26, 38, 76, 52, 8)
  g.stroke()
  g.fillStyle = recorded ? '#f4efe2' : '#a9503c'
  g.font = '600 44px "Noto Serif SC","Source Han Serif SC","Songti SC",serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(def.glyph, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export interface CheckpointWorld {
  tick(dt: number): void
  /** 验收探针：记录过的 id 列表 + 当前 6 m 内的存档点 id。 */
  probe(): {recorded: string[]; near: string | null}
  /** 存档态变化后重画碑面（未记录 → 朱红）。 */
  restamp(id: string): void
  dispose(): void
}

export function mountCheckpoints(
  host: {
    scene: THREE.Scene
    manifest: {chunks: Array<{x: number; z: number}>}
    stream: {loaded: Map<{x: number; z: number}, {groundMesh?: THREE.Object3D}>}
    walker(): {active: boolean; position: THREE.Vector3} | undefined
    camera: THREE.Camera
  },
  hooks: {
    onArrive(id: string, fresh: boolean): void
    isRecorded(id: string): boolean
    paused(): boolean
  },
): CheckpointWorld {
  const {scene} = host
  scene.layers?.enable?.(MARK_LAYER)

  const postGeometry = new THREE.CylinderGeometry(0.28, 0.34, 2.6, 10).translate(0, 1.3, 0)
  const postMaterial = new THREE.MeshStandardMaterial({color: 0x6f7d6f, roughness: 0.8, metalness: 0.1})
  const posts = new THREE.InstancedMesh(postGeometry, postMaterial, checkpoints.length)
  posts.castShadow = false
  posts.receiveShadow = false
  // 实例矩阵每帧变化，boundingSphere 会过期；55 个实例的剔除收益可以忽略，直接关掉（评审意见 4）。
  posts.frustumCulled = false
  scene.add(posts)

  const down = new THREE.Raycaster(undefined, new THREE.Vector3(0, -1, 0))
  // 瓦片索引只建一次：原来每帧对每个未落地读数做 chunks.find 线性扫描（评审意见 8）。
  const chunkIndex = new Map<string, {x: number; z: number}>()
  for (const tile of host.manifest.chunks) {
    chunkIndex.set(`${Math.floor(tile.x / CELL)},${Math.floor(tile.z / CELL)}`, tile)
  }

  function groundAt(x: number, z: number) {
    const tile = chunkIndex.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`)
    if (!tile) return NaN
    const mesh = host.stream.loaded.get(tile)?.groundMesh
    if (!mesh) return NaN
    down.ray.origin.set(x, 3000, z)
    mesh.updateWorldMatrix(true, false)
    return down.intersectObject(mesh, false)[0]?.point.y ?? NaN
  }

  const items = checkpoints.map(def => {
    const material = new THREE.SpriteMaterial({
      map: tabletTexture(def, false),
      sizeAttenuation: false,
      depthTest: false,
      fog: false,
      transparent: true,
    })
    const sprite = new THREE.Sprite(material)
    sprite.renderOrder = 11
    sprite.layers.set(MARK_LAYER)
    sprite.visible = false
    scene.add(sprite)
    return {def, sprite, ground: NaN, armed: true}
  })

  const restamp = (id: string) => {
    const item = items.find(i => i.def.id === id)
    if (!item) return
    item.sprite.material.map?.dispose()
    item.sprite.material.map = tabletTexture(item.def, hooks.isRecorded(item.def.id))
    item.sprite.material.needsUpdate = true
  }

  const matrix = new THREE.Matrix4()
  let pulse = 0

  function nearest(p: THREE.Vector3): string | null {
    let best: string | null = null
    let dist = ARRIVE
    for (const c of checkpoints) {
      const d = Math.hypot(c.x - p.x, c.z - p.z)
      if (d < dist) {
        dist = d
        best = c.id
      }
    }
    return best
  }

  function tick(dt: number) {
    pulse += dt
    if (hooks.paused()) return
    const walker = host.walker()
    const walking = !!walker?.active
    const p = walking ? walker!.position : host.camera.position
    let count = 0
    for (const item of items) {
      const d = Math.hypot(item.def.x - p.x, item.def.z - p.z)
      if (Number.isNaN(item.ground) && d < VISIBLE + 300) item.ground = groundAt(item.def.x, item.def.z)
      const show = !Number.isNaN(item.ground) && d < VISIBLE
      item.sprite.visible = show
      if (show) {
        const s = THREE.MathUtils.clamp(0.062 - (d / VISIBLE) * 0.04, 0.026, 0.062)
        item.sprite.scale.set(s, s, 1)
        item.sprite.position.set(item.def.x, item.ground + 2.35 + Math.sin(pulse * 1.4 + count) * 0.12, item.def.z)
        item.sprite.material.opacity = THREE.MathUtils.clamp((VISIBLE - d) / 120, 0, 1)
        matrix.makeTranslation(item.def.x, item.ground, item.def.z)
        posts.setMatrixAt(count, matrix)
        count++
      }
      if (walking && d < ARRIVE && item.armed) {
        item.armed = false
        hooks.onArrive(item.def.id, !hooks.isRecorded(item.def.id))
      }
      if (d > REARM) item.armed = true
    }
    posts.count = count
    posts.instanceMatrix.needsUpdate = true
    posts.visible = count > 0
  }

  return {
    tick,
    restamp,
    probe: () => {
      const walker = host.walker()
      return {
        recorded: checkpoints.filter(c => hooks.isRecorded(c.id)).map(c => c.id),
        near: walker?.active ? nearest(walker.position) : null,
      }
    },
    dispose() {
      scene.remove(posts, ...items.map(i => i.sprite))
      postGeometry.dispose()
      postMaterial.dispose()
      for (const item of items) {
        item.sprite.material.map?.dispose()
        item.sprite.material.dispose()
      }
    },
  }
}
