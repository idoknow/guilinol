import * as T from 'three'
import {VEHICLE_MAT} from '../look/vehicle-material'
import {CAR_TONES as C} from './car-catalog'
import {TWO_WHEEL_LENSES} from './two-wheel-models'

// Non-indexed triangles, already in the local space of the mesh that owns the lamp.
// Only the fixed-colour LAMP parts participate, never paint, glass, chrome or the dashboard.
export function lensSurfaces(g: T.BufferGeometry, kind: 'car' | 'bike', front: boolean, offsetY = 0) {
  const {position: p, color, aMat, aMask} = g.attributes
  const traffic = !!aMask
  const ink = new T.Color()
  const left = {main: [] as number[], turn: [] as number[], reverse: [] as number[]}
  const right: typeof left = {main: [], turn: [], reverse: []}
  const center: number[] = []
  const tones = TWO_WHEEL_LENSES
  const zSign = traffic ? 1 : -1
  for (let i = 0; i < p.count; i += 3) {
    if ((traffic ? aMask.getW(i) : aMat.getX(i)) !== VEHICLE_MAT.LAMP) continue
    const hex = ink.fromBufferAttribute(color, i).getHex()
    const z = p.getZ(i) * zSign
    const isFront = z > 0
    const x0 = p.getX(i),
      x1 = p.getX(i + 1),
      x2 = p.getX(i + 2)
    const side = (x0 + x1 + x2) * zSign > 0 ? left : right
    let dest: number[]
    if (kind === 'car') {
      // Nose and tail caps only. Exclude mirror repeaters, roof signs and full-width light bars.
      if (Math.min(x0, x1, x2) < 0 && Math.max(x0, x1, x2) > 0) {
        if (hex !== C.brake || front) continue
        dest = center
      } else if (front !== isFront) continue
      else if (hex === C.amber) dest = side.turn
      else if (front && z > 1 && (hex === C.led || hex === C.halogen)) dest = side.main
      else if (!front && hex === C.reverse) dest = side.reverse
      else if (
        !front &&
        (hex === C.brake || (hex === C.tail && (g.name.endsWith('@far') || g.name.startsWith('truck'))))
      )
        dest = side.main
      else continue
    } else {
      if (front !== isFront) continue
      if (hex === tones.amber) dest = side.turn
      else if (front ? hex === TWO_WHEEL_LENSES.head || hex === tones.led : hex === tones.tail) dest = center
      else continue
    }
    for (let j = i; j < i + 3; j++) dest.push(p.getX(j), p.getY(j) + offsetY, p.getZ(j))
  }
  return {left, right, center}
}

export function lensCenter(vertices: number[]) {
  const bounds = new T.Box3().setFromArray(vertices)
  const center = bounds.getCenter(new T.Vector3())
  // A split projector or a high-mounted extra lamp can leave the middle of the bounds empty.
  // Anchor the glow on the closest emitting triangle, keeping concentric rings centred.
  const triangle = new T.Triangle()
  const candidate = new T.Vector3()
  const anchor = center.clone()
  let distance = Infinity
  for (let i = 0; i < vertices.length; i += 9) {
    triangle.a.fromArray(vertices, i)
    triangle.b.fromArray(vertices, i + 3)
    triangle.c.fromArray(vertices, i + 6)
    triangle.closestPointToPoint(center, candidate)
    const d = candidate.distanceToSquared(center)
    if (d < distance) {
      anchor.copy(candidate)
      distance = d
    }
  }
  return Math.abs(center.x) < 0.001 && distance < 0.02 ** 2 ? center : anchor
}
