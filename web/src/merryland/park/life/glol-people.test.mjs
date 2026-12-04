// 园区游客 = 主城路人烘焙：减面达标、外观 → 模板映射稳定（kit.ts 依赖链 Node 解析不了，预算表靠实拍核）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { clusterToTarget, templateOfLook } from './glol-bake.ts'

function sphereSoup(segW, segH) {
  const g = new THREE.SphereGeometry(0.3, segW, segH).toNonIndexed()
  const pos = g.attributes.position.array
  const corners = pos.length / 3
  g.dispose()
  return { pos, col: new Float32Array(corners * 3).fill(0.5), limb: new Uint8Array(corners), fine: new Uint8Array(corners), corners }
}

test('烘焙减面：不超目标三角数，也不过度减到看不出形', () => {
  const soup = sphereSoup(64, 40)
  for (const target of [220, 440]) {
    const out = clusterToTarget(soup, target)
    assert.ok(out.tris <= target, `目标 ${target} 实得 ${out.tris}`)
    assert.ok(out.tris >= target * 0.5, `目标 ${target} 实得 ${out.tris}，减过头`)
    assert.equal(out.pos.length, out.tris * 9)
  }
})

test('外观 → 模板：儿童用学生模板，同外观结果稳定，下标不越界', () => {
  const ages = [1, 2, 0, 3, 1, 1] // young middle student elder young young
  for (let look = 0; look < 256; look++) {
    const kid = templateOfLook(4, look, ages)
    assert.equal(ages[kid], 0)
    for (const age of [0, 1, 2, 3]) {
      const t = templateOfLook(age, look, ages)
      assert.equal(t, templateOfLook(age, look, ages))
      assert.equal(ages[t], age)
    }
  }
  assert.equal(templateOfLook(1, 7, []), -1)
  const t = templateOfLook(3, 9, [1, 1])
  assert.ok(t >= 0 && t < 2)
})

test('主角步态 = 主城：步速、片段切换、timeScale 同 walk/index.ts', async () => {
  const { CITY_WALK, CITY_RUN, cityClipKey, cityClipScale } = await import('./gait-rules.ts')
  const { MLD_PLAYER } = await import('../../contract.ts')
  // walk/config.ts 用无扩展名 import，Node 解析不了：按源码文本取 walk / run
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../../../walk/config.ts', import.meta.url), 'utf8')
  const m = /walkConfig\s*=\s*\{[^}]*?walk:\s*([\d.]+),\s*run:\s*([\d.]+)/.exec(src)
  assert.ok(m, '主城 walkConfig 应含 walk / run')
  const walkConfig = { walk: Number(m[1]), run: Number(m[2]) }
  assert.equal(CITY_WALK, walkConfig.walk)
  assert.equal(CITY_RUN, walkConfig.run)
  assert.equal(MLD_PLAYER.walk, walkConfig.walk)
  assert.equal(MLD_PLAYER.run, walkConfig.run)
  assert.equal(cityClipKey(0, 0, false), 'idle')
  assert.equal(cityClipKey(1.65, 1, false), 'walk')
  assert.equal(cityClipKey(4, 1, true), 'run')
  assert.equal(cityClipKey(9, 1, true), 'sprint')
  // 松开 Shift 减速途中仍按速度判跑
  assert.equal(cityClipKey(6, 1, false), 'run')
  assert.equal(cityClipScale('walk', 1.65), 1)
  assert.equal(cityClipScale('sprint', 9), 1)
  assert.equal(cityClipScale('run', 1), 0.65)
})
