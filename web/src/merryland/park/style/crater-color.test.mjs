import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CRATER_FADE, RELIEF_CONES, craterMix } from '../relief.ts'

const cone = RELIEF_CONES[0]
assert.ok(cone, '缺少南太平洋火山锥配置')
const { x: cx, z: cz, crater } = cone

test('craterMix：口内全焦土，口沿外 0.35 m 平滑过渡且严格止于 r + 0.35', () => {
  const fw = 0.08
  // 心点与 r - 0.5 处为 1
  assert.equal(craterMix(cx, cz, fw), 1)
  assert.equal(craterMix(cx + (crater.r - 0.5), cz, fw), 1)
  assert.equal(craterMix(cx, cz - (crater.r - 0.5), fw), 1)
  // 口沿外过渡带处于 (0, 1)
  const mid = craterMix(cx + crater.r + 0.175, cz, fw)
  assert.ok(mid > 0 && mid < 1, `口沿外过渡值应在 (0, 1)，实际 ${mid}`)
  // 判定半径严格止于 r + 0.35，r + 0.5 外为 0
  assert.equal(craterMix(cx + crater.r + 0.35, cz, fw), 0)
  assert.equal(craterMix(cx + crater.r + 0.5, cz, fw), 0)
  assert.equal(craterMix(cx, cz + crater.r + 0.5, fw), 0)
})

test('craterMix：观景台台面中线 (r 5.5) 与登顶步道各顶点均为 0', () => {
  const fw = 0.08
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    assert.equal(craterMix(cx + Math.cos(a) * 5.5, cz + Math.sin(a) * 5.5, fw), 0)
  }
  assert.ok(cone.trail, '缺少火山登顶步道配置')
  for (const [tx, tz] of cone.trail.line) {
    assert.equal(craterMix(tx, tz, fw), 0, `步道顶点 (${tx}, ${tz}) 不应受焦土影响`)
  }
})

test('craterMix：大像素足迹抗锯齿向内展宽，不越出 r + 0.35', () => {
  const fw = 1.0
  assert.equal(craterMix(cx, cz, fw), 1)
  const inner = craterMix(cx + crater.r - 0.15, cz, fw)
  assert.ok(inner > 0 && inner < 1, `远景抗锯齿带内应平滑过渡，实际 ${inner}`)
  assert.equal(craterMix(cx + crater.r + 0.35, cz, fw), 0)
  assert.equal(craterMix(cx + crater.r + 0.5, cz, fw), 0)
})

test('ground.ts 着色器：焦土色 / 口沿常量 #define 与 mldCraterMix 同式（ground.ts 拉 kit.ts，node 下只能按源码文本核）', () => {
  const src = readFileSync(new URL('./ground.ts', import.meta.url), 'utf8')
  for (const name of ['MLD_SCORCH_A', 'MLD_SCORCH_B', 'MLD_SCORCH_CRUST', 'MLD_CRATER_FADE']) {
    assert.match(src, new RegExp(`#define ${name} `), `缺 #define ${name}`)
  }
  assert.match(src, /#define MLD_CRATER_\$\{i\} vec3\(/)
  assert.match(src, /float mldCraterMix\( vec2 wp, float fwm \)/)
  assert.match(src, /float w = max\( MLD_CRATER_FADE, fwm \);/)
  assert.match(src, /1\.0 - smoothstep\( edge - w, edge, d \)/)
  assert.equal(CRATER_FADE, 0.35)
})
