/** 折纸零件：每个顶点带铰链，材质里按 uK 从平躺翻起（pieces.ts 的 popMaterial）。房子、厂子都用它拼。 */
import * as THREE from 'three'

export interface Hinge {
  pivot?: [number, number, number]
  axis?: [number, number, number]
  angle?: number
  delay?: number
  lift?: number
  glow?: number
}

export class Pop {
  private pos: number[] = []
  private col: number[] = []
  private piv: number[] = []
  private axs: number[] = []
  private fold: number[] = []
  private lift: number[] = []
  private glow: number[] = []
  private c = new THREE.Color()

  add(g0: THREE.BufferGeometry, color: string, h: Hinge, x = 0, y = 0, z = 0): void {
    g0.translate(x, y, z)
    const g = g0.index ? g0.toNonIndexed() : g0
    const p = g.attributes.position
    this.c.set(color)
    const pv = h.pivot ?? [x, y, z],
      ax = h.axis ?? [1, 0, 0]
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i))
      this.col.push(this.c.r, this.c.g, this.c.b)
      this.piv.push(pv[0], pv[1], pv[2])
      this.axs.push(ax[0], ax[1], ax[2])
      this.fold.push(h.angle ?? 0, h.delay ?? 0)
      this.lift.push(h.lift ?? 0)
      this.glow.push(h.glow ?? 0)
    }
    if (g !== g0) g.dispose()
    g0.dispose()
  }

  box(w: number, h: number, d: number, color: string, x: number, y: number, z: number, hinge: Hinge): void {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(0, h / 2, 0)
    this.add(g, color, hinge, x, y, z)
  }

  /** 墙：底边为铰链，从平躺向外翻起 */
  wall(
    w: number,
    h: number,
    d: number,
    color: string,
    x: number,
    y: number,
    z: number,
    side: 'front' | 'back' | 'left' | 'right',
    delay: number,
    glow = 1,
  ): void {
    const pivot: [number, number, number] =
      side === 'front'
        ? [x, y, z + d / 2]
        : side === 'back'
          ? [x, y, z - d / 2]
          : side === 'left'
            ? [x - w / 2, y, z]
            : [x + w / 2, y, z]
    const axis: [number, number, number] = side === 'front' || side === 'back' ? [1, 0, 0] : [0, 0, 1]
    const angle =
      side === 'front' ? Math.PI / 2 : side === 'back' ? -Math.PI / 2 : side === 'left' ? Math.PI / 2 : -Math.PI / 2
    this.box(w, h, d, color, x, y, z, {pivot, axis, angle, delay, glow})
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.piv, 3))
    g.setAttribute('aAxis', new THREE.Float32BufferAttribute(this.axs, 3))
    g.setAttribute('aFold', new THREE.Float32BufferAttribute(this.fold, 2))
    g.setAttribute('aLift', new THREE.Float32BufferAttribute(this.lift, 1))
    g.setAttribute('glow', new THREE.Float32BufferAttribute(this.glow, 1))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
}

/** 双坡顶（屋脊沿 x），底在 y = 0 */
export function gableGeo(w: number, d: number, h: number, eave: number): THREE.BufferGeometry {
  return roofGeo(w / 2 + eave, d / 2 + eave, w / 2 + eave, h)
}

/** 庑殿 / 攒尖顶：底在 y = 0，w > d 时屋脊沿 x，w = d 收成一个尖 */
export function hipGeo(w: number, d: number, h: number, eave: number): THREE.BufferGeometry {
  return roofGeo(w / 2 + eave, d / 2 + eave, Math.max(0, (w - d) / 2), h)
}

/** 半宽 W、半深 D 的底，屋脊在 y = h、x ∈ [-R, R]；三角形都朝外（材质只画正面） */
function roofGeo(W: number, D: number, R: number, h: number): THREE.BufferGeometry {
  const A = [-W, 0, -D],
    B = [W, 0, -D],
    C = [W, 0, D],
    E = [-W, 0, D],
    P = [-R, h, 0],
    Q = [R, h, 0]
  const tris = [E, C, Q, E, Q, P, B, A, P, B, P, Q, C, B, Q, A, E, P, A, B, C, A, C, E]
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3))
  return g
}
