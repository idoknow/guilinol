// V2-CAMFIX 神马影院：进场侧阶梯走道走中线，离座排端与外侧扶手各留 ≥ 0.35 m。
import assert from 'node:assert/strict'
import test from 'node:test'
import {STAIR, walkInLocal} from './seat.ts'

const H = {Y0: 0.9, zF: 5.4, zP: 6.9, xE: 7.4, row0: -2.4, rowW: 12.4, sy: 3.9, zbi: -8.24}

test('V2-CAMFIX 神马影院进场侧阶梯走道 |x| 落在走道中线，离座排端与外侧扶手各 ≥ 0.35 m', () => {
  const lx = 0
  const lz = H.zF + 6
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 10; col++) {
      const pts = walkInLocal(H, lx, lz, row, col)
      const aisle = pts.filter(([x, , z]) => Math.abs(x) > STAIR.ax0 + 0.1 && z < STAIR.lz1)
      assert.ok(aisle.length >= 2, `row=${row} col=${col} 进场折线缺少侧阶梯走道点`)
      for (const [x] of aisle) {
        const ax = Math.abs(x)
        assert.ok(ax - STAIR.ax0 >= 0.35, `row=${row} col=${col} 侧阶梯走道离座排端过近：|x|=${ax}`)
        assert.ok(STAIR.ax1 - ax >= 0.35, `row=${row} col=${col} 侧阶梯走道贴外侧扶手：|x|=${ax}`)
      }
    }
  }
})
