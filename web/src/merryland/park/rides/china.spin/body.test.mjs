// 极限旋转本体（body.ts）回归：车盘包络不碰 A 字架 / 站台、座椅不互穿、握把与骑手互锁、面数预算、钟罩扣在轴承上。
import assert from 'node:assert/strict'
import test from 'node:test'
import {Bucket, Kit} from '../../../kit.ts'
import {SPIN_RIG} from '../../lands/china/spec.ts'
import {
  SPIN_ARM_L,
  SPIN_AZ,
  SPIN_FOOT,
  SPIN_GRIP,
  SPIN_SHELL,
  drawSpinArm,
  drawSpinFrame,
  drawSpinGondola,
  seatParts,
} from './body.ts'
import {SPIN_SEAT_Y} from './seat.ts'

const build = draw => {
  const b = new Bucket()
  draw(new Kit(b))
  const g = b.build()
  assert.ok(g, 'empty bucket')
  return g.attributes.position
}
const each = (pos, fn) => {
  for (let i = 0; i < pos.count; i++) fn(pos.getX(i), pos.getY(i), pos.getZ(i))
}

test('车盘：桌面 24 座 / 移动 12 座面数在预算内，包络不碰 A 字架与站台', () => {
  for (const [D, n, cap] of [
    [true, 24, 21000],
    [false, 12, 6000],
  ]) {
    const pos = build(k => drawSpinGondola(k, D, n))
    const tri = pos.count / 3
    assert.ok(tri <= cap, `${D ? 'desk' : 'mobile'} tri ${tri} > ${cap}`)
    let rMax = 0
    let rLow = 0
    let yMin = Infinity
    each(pos, (x, y, z) => {
      const r = Math.hypot(x, z)
      rMax = Math.max(rMax, r)
      if (y < 0.5) rLow = Math.max(rLow, r)
      yMin = Math.min(yMin, y)
    })
    // A 字架离摆面 SPIN_AZ，车盘 + 乘客外沿 ≤ 4.1；台面高以下不进站台内沿（discR + 0.25）
    assert.ok(rMax <= 4.1 && rMax < SPIN_AZ - 0.5, `rMax ${rMax.toFixed(2)}`)
    assert.ok(rLow < SPIN_RIG.discR + 0.2, `rLow ${rLow.toFixed(2)}`)
    // 停稳时碗底离地 > 0.5 m（盘心离地 bottomY + hOff）
    assert.ok(SPIN_RIG.bottomY + SPIN_RIG.hOff + yMin > 0.5, `yMin ${yMin.toFixed(2)}`)
  }
})

test('座椅：相邻两座靠背不互穿，握把在座盆前方、座宽内', () => {
  const pitch = (2 * Math.PI * (SPIN_RIG.seatR + SPIN_SHELL.backZ)) / SPIN_RIG.seats
  assert.ok(2 * SPIN_SHELL.halfW < pitch, `shell ${2 * SPIN_SHELL.halfW} ≥ pitch ${pitch.toFixed(3)}`)
  assert.ok(SPIN_GRIP.z > 0.2 && SPIN_GRIP.z < SPIN_RIG.discR - SPIN_RIG.seatR, `grip z ${SPIN_GRIP.z}`)
  assert.ok(SPIN_GRIP.x < SPIN_SHELL.halfW && SPIN_GRIP.y > SPIN_SEAT_Y + 0.4 && SPIN_GRIP.y < SPIN_SHELL.top)
  // 单座模板（座位局部）：外廓在 halfW 内、靠背不越过 backZ，最高点 ≈ 头枕顶；每座面数有上限
  for (const [D, cap] of [
    [true, 760],
    [false, 360],
  ]) {
    const pos = build(k => {
      for (const p of seatParts(D)) k.geo(p.c, p.g, 0, 0, 0, 0, 0, 0, 1, false)
    })
    let top = 0
    each(pos, (x, y, z) => {
      assert.ok(Math.abs(x) <= SPIN_SHELL.halfW + 0.01, `seat x ${x.toFixed(3)}`)
      assert.ok(z >= SPIN_SHELL.backZ - 0.04, `seat z ${z.toFixed(3)}`)
      top = Math.max(top, y)
    })
    assert.ok(Math.abs(top - SPIN_SHELL.top) < 0.08, `seat top ${top.toFixed(2)}`)
    assert.ok(pos.count / 3 <= cap, `seat tri ${pos.count / 3} > ${cap}`)
  }
})

test('梯臂：只在摆面附近（不碰 A 字架），底口钟罩扣在车盘轴承盖上', () => {
  for (const D of [true, false]) {
    const pos = build(k => drawSpinArm(k, D))
    let zMax = 0
    let bell = Infinity
    let beam = Infinity
    each(pos, (x, y, z) => {
      zMax = Math.max(zMax, Math.abs(z))
      if (Math.abs(x) > 0.3) bell = Math.min(bell, y)
      else if (Math.abs(z) > 0.95) beam = Math.min(beam, y)
    })
    assert.ok(zMax < SPIN_AZ - 3, `arm z ${zMax.toFixed(2)}`)
    // 车盘轴承盖顶在盘心上 2.18 m：钟罩底口压住它（8 cm 内）；露在钟罩外的底横梁高过盔顶（r ≈ 1 处 2.0 m）
    const disc = -(SPIN_RIG.R - SPIN_RIG.hOff)
    assert.ok(Math.abs(bell - (disc + 2.18)) < 0.08, `bell ${(bell - disc).toFixed(2)} above disc`)
    assert.ok(beam - disc > 2.06, `beam ${(beam - disc).toFixed(2)} above disc`)
    assert.ok(pos.count / 3 < 2500, `arm tri ${pos.count / 3}`)
  }
  assert.ok(Math.abs(SPIN_ARM_L - (SPIN_RIG.R - SPIN_RIG.hOff - 2.3)) < 1e-9)
})

test('A 字架：脚落地、腿顶托住轴，两榀在 z ±SPIN_AZ', () => {
  const st = new Bucket()
  const gr = new Bucket()
  const ch = new Bucket()
  drawSpinFrame(new Kit(st), new Kit(gr), new Kit(ch), true)
  const pos = st.build()?.attributes.position
  assert.ok(pos)
  let xMax = 0
  let yMin = Infinity
  let yMax = 0
  each(pos, (x, y, z) => {
    xMax = Math.max(xMax, Math.abs(x))
    yMin = Math.min(yMin, y)
    yMax = Math.max(yMax, y)
    assert.ok(
      Math.abs(Math.abs(z) - SPIN_AZ) < 1.4 || Math.abs(y - (SPIN_RIG.bottomY + SPIN_RIG.R)) < 0.5,
      `frame z ${z.toFixed(2)} y ${y.toFixed(2)}`,
    )
  })
  assert.ok(Math.abs(xMax - SPIN_FOOT) < 2, `foot x ${xMax.toFixed(2)}`)
  assert.ok(yMin > -0.4 && yMin < 0.1, `foot y ${yMin.toFixed(2)}`)
  assert.ok(yMax > SPIN_RIG.bottomY + SPIN_RIG.R, `top ${yMax.toFixed(2)}`)
  assert.ok((ch.build()?.attributes.position.count ?? 0) > 0, 'fin bulbs')
})
