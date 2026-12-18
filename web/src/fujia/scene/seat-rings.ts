/** 四家脚下的座位色光圈：平时一圈淡光分清谁是谁；轮到的那家放大、呼吸，外面再扩一道波纹 */
import * as THREE from 'three'
import {type Bin, must} from './util'

/** 白色圆环贴图（材质再染座位色）：里面一层薄薄的底光，外沿一道实线 */
function ringTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = must(c.getContext('2d'), '2d canvas')
  const fill = g.createRadialGradient(128, 128, 0, 128, 128, 128)
  fill.addColorStop(0, 'rgba(255,255,255,.34)')
  fill.addColorStop(0.62, 'rgba(255,255,255,.2)')
  fill.addColorStop(0.74, 'rgba(255,255,255,.9)')
  fill.addColorStop(0.86, 'rgba(255,255,255,1)')
  fill.addColorStop(0.9, 'rgba(255,255,255,.35)')
  fill.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = fill
  g.fillRect(0, 0, 256, 256)
  const t = new THREE.CanvasTexture(c)
  t.anisotropy = 4
  return t
}

/** 一道向外扩散的细圈：只给轮到的那家 */
function waveTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = must(c.getContext('2d'), '2d canvas')
  const fill = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  fill.addColorStop(0, 'rgba(255,255,255,0)')
  fill.addColorStop(0.8, 'rgba(255,255,255,0)')
  fill.addColorStop(0.9, 'rgba(255,255,255,1)')
  fill.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = fill
  g.fillRect(0, 0, 128, 128)
  return new THREE.CanvasTexture(c)
}

export interface SeatRingFoot {
  pos: THREE.Vector3
  shown: boolean
}

export function createSeatRings(bin: Bin, colors: readonly string[]) {
  const group = new THREE.Group()
  group.name = 'seat-rings'
  const geo = bin.add(new THREE.PlaneGeometry(1, 1))
  geo.rotateX(-Math.PI / 2)
  const ringTex = bin.add(ringTexture()),
    waveTex = bin.add(waveTexture())
  const mk = (map: THREE.Texture, color: string) => {
    const mat = bin.add(
      new THREE.MeshBasicMaterial({map, color, transparent: true, depthWrite: false, fog: false, opacity: 0}),
    )
    const m = new THREE.Mesh(geo, mat)
    m.renderOrder = 4
    m.visible = false
    group.add(m)
    return m
  }
  const rings = colors.map(c => ({ring: mk(ringTex, c), wave: mk(waveTex, c), k: 0}))
  let clock = 0

  return {
    group,
    /** feet：每家脚底位置和此刻该不该露；active 是轮到的那家 */
    update(dt: number, feet: readonly SeatRingFoot[], active: number): void {
      clock += dt
      rings.forEach((r, i) => {
        const f = feet[i]
        const on = !!f?.shown
        // 轮到谁，谁的圈 0.3 s 内长大；轮走了缩回去
        r.k += ((i === active && on ? 1 : 0) - r.k) * (1 - Math.exp(-dt * 7))
        r.ring.visible = on
        r.wave.visible = on && r.k > 0.05
        if (!on || !f) return
        const breathe = 1 + Math.sin(clock * 3.2) * 0.05 * r.k
        r.ring.position.set(f.pos.x, f.pos.y + 0.04, f.pos.z)
        r.ring.scale.setScalar((1.7 + r.k * 1.1) * breathe)
        ;(r.ring.material as THREE.MeshBasicMaterial).opacity = 0.62 + r.k * 0.38
        const u = (clock * 0.8) % 1
        r.wave.position.set(f.pos.x, f.pos.y + 0.03, f.pos.z)
        r.wave.scale.setScalar(2.6 + u * 3.2)
        ;(r.wave.material as THREE.MeshBasicMaterial).opacity = r.k * (1 - u) * 0.75
      })
    },
  }
}
