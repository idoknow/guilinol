// IDOK-644 出站口三辊闸动态旋转与半径感知单向体积碰撞 + 中国城正门前广场零空气墙单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import { oneWayHit, reliefWallAt, resolveMove, walkable } from '../../collision.ts'
import { CHINA_SPEC } from '../lands/china/spec.ts'
import { createTurnstileState, stepTurnstileState, triggerTurnstileBlock } from './exit-turnstiles.ts'

const STEP = (Math.PI * 2) / 3

test('单向出站闸：外侧反向走进被体积半径截停并触发回调，顺向走出畅通', () => {
  const gate = { a: [-0.8, 0], b: [0.8, 0], fx: 0, fz: 1, label: 'flow:china.shenma' }
  const blocked = []
  // 从外侧 z = +1.0 往内侧 z = -0.8 硬闯
  const resIn = resolveMove({ x: 0, z: 1.0 }, { x: 0, z: -0.8 }, 0.35, [], [gate], g => blocked.push(g.label))
  assert.ok(blocked.length > 0, '外侧反向硬闯必须触发单向阻挡回调')
  assert.ok(resIn.z >= 0.28, `外侧拦截需保留玩家体半径余量（实际 z=${resIn.z.toFixed(3)}），避免穿入闸杆`)
  // 斜向撞闸允许沿闸切向滑行而不穿进里侧
  const resDiag = resolveMove({ x: 0, z: 0.45 }, { x: 0.5, z: -0.2 }, 0.35, [], [gate])
  assert.ok(resDiag.z >= 0.28, '斜向撞闸不穿入里侧')
  assert.ok(resDiag.x > 0.1, '斜向撞闸支持沿闸切向滑行')
  // 从里侧 z = -0.8 顺向走到外侧 z = +1.0
  const resOut = resolveMove({ x: 0, z: -0.8 }, { x: 0, z: 1.0 }, 0.35, [], [gate])
  assert.ok(resOut.z > 0.9, `顺向出站应畅通无阻（实际 z=${resOut.z.toFixed(3)}）`)
  assert.equal(oneWayHit({ x: 0, z: -0.5 }, { x: 0, z: 0.5 }, [gate], 0.32), null)
})

test('三辊闸转子状态机：1人顺向走出转动120°，连出2人转240°，外侧逆推卡滞回弹不放行', () => {
  const st = createTurnstileState()
  const gate = { x: 0, z: 0, fx: 0, fz: 1 }
  // 人物 1 从里侧 -0.6 走向外侧 +0.8，经中面 z=0 时转角应接近 60°（前后两杆对称让出躯干净空）
  let triggers = 0
  let midAngle = 0
  for (let z = -0.6; z <= 0.85; z += 0.08) {
    if (stepTurnstileState(st, gate, [{ id: 1, x: 0, z }], 0.04)) triggers++
    if (Math.abs(z) < 0.05) midAngle = st.angle
  }
  assert.equal(triggers, 1, '1 人走出只计 1 格')
  assert.ok(midAngle > STEP * 0.3 && midAngle < STEP * 0.7, `过中面时应居中转动约 60°（实际 ${(midAngle * 180 / Math.PI).toFixed(1)}°）`)
  assert.equal(st.stepIndex, 1)
  // 弹簧稳定后锁定在 120°
  for (let k = 0; k < 40; k++) stepTurnstileState(st, gate, [], 0.03)
  assert.ok(Math.abs(st.angle - STEP) < 0.03, `1 人后角度应落定 120°（实际 ${st.angle.toFixed(3)}）`)

  // 人物 2 接着从里侧走出 → 推进到 240°
  for (let z = -0.6; z <= 0.85; z += 0.08) {
    stepTurnstileState(st, gate, [{ id: 2, x: 0, z }], 0.04)
  }
  assert.equal(st.stepIndex, 2)
  for (let k = 0; k < 40; k++) stepTurnstileState(st, gate, [], 0.03)
  assert.ok(Math.abs(st.angle - STEP * 2) < 0.03, '2 人后角度落定 240°')

  // 外侧逆推：只触发卡滞抖动，不推进步数，抖动后弹回 0
  assert.equal(triggerTurnstileBlock(st), true)
  assert.equal(st.stepIndex, 2)
  assert.ok(st.jiggle < -0.05)
  for (let k = 0; k < 40; k++) stepTurnstileState(st, gate, [], 0.03)
  assert.ok(Math.abs(st.jiggle) < 0.01, '逆推卡滞抖动应弹性回零')
})

test('中国城三拱正门前广场斜坡无空气墙', () => {
  const extra = [...(CHINA_SPEC.obstacles ?? [])]
  // 玩家反馈被卡的城门西侧广场南北坡肩区域（排除实景障碍物点）
  const spots = [
    [119, 191],
    [121, 190],
    [118, 181],
    [123, 180],
    [119, 190],
    [120, 180],
  ]
  for (const [x, z] of spots) {
    assert.equal(reliefWallAt(x, z), false, `(${x}, ${z}) 不应存在斜坡空气墙`)
    assert.equal(walkable(x, z, 0.35, extra), true, `(${x}, ${z}) 应正常可行走`)
  }
})
