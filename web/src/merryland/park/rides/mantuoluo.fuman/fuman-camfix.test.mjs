// V2-CAMFIX 福满云天：折返排行末拐角前提前转头朝向下一段走向，不贴端墙怼墙。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { MANTUOLUO_SPEC } from '../../lands/mantuoluo/spec.ts'
import { rideDuration } from '../../play/ride-flow.ts'
import { CAPACITY, tourSeat } from './seat.ts'

const sight = MANTUOLUO_SPEC.attractions.find(a => a.id === 'mantuoluo.fuman')
const duration = rideDuration(sight.cycleS)

test('V2-CAMFIX 福满云天折返行末拐角前 0.5 s 内视线提前转向下一段（余弦 ≥ 0.3）', () => {
  const step = 0.25
  const times = []
  for (let i = 0; i * step <= duration + 1e-9; i++) times.push(Math.min(duration, i * step))

  let checkedCorners = 0
  let checkedSamples = 0
  for (let slot = 0; slot < CAPACITY; slot++) {
    const pts = []
    const fwds = []
    let maxY = -Infinity
    for (const rideT of times) {
      const p = new THREE.Vector3()
      const f = new THREE.Vector3()
      assert.ok(tourSeat(0, p, f, { slot, rideT, stage: 'ride' }))
      const fn = Math.hypot(f.x, f.z)
      assert.ok(fn > 1e-6, `slot=${slot} rideT=${rideT} forward 水平分量为 0`)
      pts.push(p)
      fwds.push([f.x / fn, f.z / fn])
      if (p.y > maxY) maxY = p.y
    }

    // 排除顶层平座横行（观湖段刻意朝湖侧看），专测首层折返排与梯口拐角
    for (let k = 2; k + 2 < pts.length; k++) {
      if (pts[k].y >= maxY - 1.0) continue
      const px = pts[k].x - pts[k - 1].x
      const pz = pts[k].z - pts[k - 1].z
      const nx = pts[k + 1].x - pts[k].x
      const nz = pts[k + 1].z - pts[k].z
      const pn = Math.hypot(px, pz)
      const nn = Math.hypot(nx, nz)
      if (pn <= 0.15 || nn <= 0.15) continue
      // 相邻两步水平方向夹角 > 60°（余弦 < 0.5）即拐角
      if ((px * nx + pz * nz) / (pn * nn) >= 0.5) continue

      const sx = pts[k + 2].x - pts[k + 1].x
      const sz = pts[k + 2].z - pts[k + 1].z
      const sn = Math.hypot(sx, sz)
      if (sn <= 0.15) continue
      const ux = sx / sn
      const uz = sz / sn
      checkedCorners++

      for (const j of [k - 2, k - 1]) {
        const cos = fwds[j][0] * ux + fwds[j][1] * uz
        checkedSamples++
        assert.ok(
          cos >= 0.3,
          `slot=${slot} t=${times[j]} 拐角(t=${times[k]})前 ${(times[k] - times[j]).toFixed(2)}s 视线未提前转向：cos=${cos.toFixed(3)}`,
        )
      }
    }
  }
  assert.ok(checkedCorners > 0 && checkedSamples > 0, '未采样到有效折返拐角')
})
