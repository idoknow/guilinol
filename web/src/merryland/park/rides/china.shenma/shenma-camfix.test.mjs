// V2-CAMFIX 神马影院：进场侧走道偏墙走，离座排端 ≥ 1.6 m 且不贴侧墙内面。
import assert from 'node:assert/strict'
import test from 'node:test'
import { walkInLocal } from './seat.ts'

const H = { Y0: 0.9, zF: 5.4, zP: 6.9, xE: 7.4, row0: -2.4, rowW: 12.4, sy: 3.9, zbi: -8.24 }

test('V2-CAMFIX 神马影院进场侧走道 |x| 落在 [7.8, 8.64 - 0.45]，避开座排端与侧墙内面', () => {
  const lx = 0
  const lz = H.zF + 6
  const maxX = 8.64 - 0.45

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 10; col++) {
      const pts = walkInLocal(H, lx, lz, row, col)
      const aisle = pts.filter(([x]) => Math.abs(x) > 7)
      assert.ok(aisle.length > 0, `row=${row} col=${col} 进场折线缺少侧走道点`)
      for (const [x] of aisle) {
        const ax = Math.abs(x)
        assert.ok(ax >= 7.8, `row=${row} col=${col} 侧走道离座排端过近：|x|=${ax}`)
        assert.ok(ax <= maxX, `row=${row} col=${col} 侧走道过贴侧墙内面：|x|=${ax}`)
      }
    }
  }
})
