import assert from 'node:assert/strict'
import test from 'node:test'
import { seatEye, seatLocal, walkInLocal } from './seat.ts'

const H = { Y0: 0.9, zF: 5.4, zP: 6.9, xE: 7.4, row0: -2.4, rowW: 12.4, sy: 3.9, zbi: -8.24 }

test('V2-CAMFIX 2A 神马影院进场侧走道眼高抬至 [Y0+2.0, Y0+2.2]，本座前与坐下点不受影响', () => {
  const lx = 0
  const lz = H.zF + 6
  const minY = H.Y0 + 2.0
  const maxY = H.Y0 + 2.2

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 10; col++) {
      const pts = walkInLocal(H, lx, lz, row, col)
      const aisle = pts.filter(([x]) => Math.abs(x) > 7)
      assert.ok(aisle.length > 0, `row=${row} col=${col} 缺少侧走道点（|x| > 7）`)

      for (const [x, y, z] of aisle) {
        assert.ok(
          y >= minY,
          `row=${row} col=${col} 侧走道点 (${x}, ${y}, ${z}) 眼高过低：y=${y.toFixed(3)} < ${minY.toFixed(3)}`,
        )
        assert.ok(
          y <= maxY,
          `row=${row} col=${col} 侧走道点 (${x}, ${y}, ${z}) 眼高过高：y=${y.toFixed(3)} > ${maxY.toFixed(3)}`,
        )
      }

      const s = seatLocal(H, row, col)
      const beforeSeat = pts[pts.length - 2]
      assert.ok(
        Math.abs(beforeSeat[0] - s.x) < 1e-9,
        `row=${row} col=${col} 本座前点 x 应等于座位 x=${s.x}，实际 ${beforeSeat[0]}`,
      )
      assert.ok(
        Math.abs(beforeSeat[1] - (s.fy + 1.6)) < 1e-9,
        `row=${row} col=${col} 本座前点眼高不应被侧走道抬高影响：实际 ${beforeSeat[1]}，期望 ${s.fy + 1.6}`,
      )
      assert.deepEqual(
        pts[pts.length - 1],
        seatEye(H, row, col),
        `row=${row} col=${col} 坐下点应与 seatEye 一致：实际 ${JSON.stringify(pts[pts.length - 1])}`,
      )
    }
  }
})
