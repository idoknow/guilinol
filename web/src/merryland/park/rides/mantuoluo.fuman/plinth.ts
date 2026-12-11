import { BufferGeometry, Float32BufferAttribute } from 'three'
import type { Kit } from '../../../kit.ts'
import { doorZ, floorY } from './seat.ts'

/** 双门前贴地，靠山一侧台帮露白石，室内与参观眼位使用同一个斜面。 */
export function drawPlinth(k: Kit, marble: number): void {
  const half = 6.2
  const vertices: number[] = []
  type Point = readonly [number, number, number]
  const quad = (a: Point, b: Point, c: Point, d: Point) => vertices.push(...a, ...b, ...c, ...a, ...c, ...d)
  for (const [back, front] of [[-half, doorZ], [doorZ, half]]) {
    const a: Point = [-half, floorY(-half, back), back]
    const b: Point = [-half, floorY(-half, front), front]
    const c: Point = [half, floorY(half, front), front]
    const d: Point = [half, floorY(half, back), back]
    quad(a, b, c, d)
    for (const [p, q] of [[a, b], [c, d], ...(back === -half ? [[d, a]] : [[b, c]])]) {
      quad(q, p, [p[0], -3.6, p[2]], [q[0], -3.6, q[2]])
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.computeVertexNormals()
  k.geo(marble, geometry)
}
