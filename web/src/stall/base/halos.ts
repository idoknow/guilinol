/**
 * 做单视图里能点的东西脚下的光圈（docs/stall.md「做单」）：一件实例网格、一次绘制。
 * 平时淡淡亮着（这里能点）；这一步要点的一跳一跳；准星 / 鼠标对上的最亮。
 * 叠加混合、不写深度、不进雾，不加场景灯。
 */
import * as THREE from 'three'
import type {StallClick} from '../contract'

const CAP = 24
/** 贴图里光圈在半径 0.39（平面边长 1）处：实例缩放 = 半径 / 0.39。 */
const RING_AT = 0.39

function ringTexture(): THREE.CanvasTexture {
  const n = 128
  const cv = document.createElement('canvas')
  cv.width = cv.height = n
  const ctx = cv.getContext('2d') as CanvasRenderingContext2D
  const g = ctx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2)
  g.addColorStop(0, 'rgba(255,255,255,0.10)')
  g.addColorStop(0.62, 'rgba(255,255,255,0.16)')
  g.addColorStop(0.74, 'rgba(255,255,255,0.95)')
  g.addColorStop(0.8, 'rgba(255,255,255,1)')
  g.addColorStop(0.88, 'rgba(255,255,255,0.32)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, n, n)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export function createHalos(parent: THREE.Object3D, accent: string) {
  const tex = ringTexture()
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  })
  const mesh = new THREE.InstancedMesh(geo, mat, CAP)
  mesh.name = 'stall-halos'
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.renderOrder = 1
  mesh.visible = false
  parent.add(mesh)

  const base = new THREE.Color(accent)
  const white = new THREE.Color(0xffffff)
  const col = new THREE.Color()
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const p = new THREE.Vector3()
  const s = new THREE.Vector3()
  let clock = 0

  return {
    mesh,
    /** 每帧：按可点表摆光圈。`hot` 是这一步要点的，`first` 是最该点的那个，`over` 是准星对着的。 */
    update(
      dt: number,
      list: readonly StallClick[],
      hot: ReadonlySet<string>,
      first: string | null,
      over: string | null,
    ) {
      clock += dt
      let n = 0
      for (const c of list) {
        if (n >= CAP) break
        if (!c.at.visible) continue
        c.at.getWorldPosition(p)
        parent.worldToLocal(p)
        p.y += 0.003 - (c.drop ?? 0)
        let k: number
        let grow = 1
        if (c.id === over) {
          k = 1.25
          grow = 1.12
          col.copy(base).lerp(white, 0.35)
        } else if (hot.has(c.id)) {
          const beat = 0.5 + 0.5 * Math.sin(clock * 6.3 - (c.id === first ? 0 : 1.2))
          k = c.id === first ? 0.7 + 0.5 * beat : 0.5 + 0.3 * beat
          grow = 1 + 0.08 * beat
          col.copy(base)
        } else {
          k = 0.3
          col.copy(base).lerp(white, 0.5)
        }
        const r = (c.r / RING_AT) * grow
        m4.compose(p, q, s.set(r, 1, r))
        mesh.setMatrixAt(n, m4)
        mesh.setColorAt(n, col.multiplyScalar(k))
        n++
      }
      mesh.count = n
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
    dispose() {
      mesh.removeFromParent()
      mesh.dispose()
      geo.dispose()
      mat.dispose()
      tex.dispose()
    },
  }
}
