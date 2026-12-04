// 园区游客 = 主城路人烘焙：减面达标、外观 → 模板映射稳定（kit.ts 依赖链 Node 解析不了，预算表靠实拍核）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { clusterToTarget, simplifySoup, soupFromCharacter, templateOfLook } from './glol-bake.ts'
import { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R } from './guest-codes.ts'

function sphereSoup(segW, segH) {
  const g = new THREE.SphereGeometry(0.3, segW, segH).toNonIndexed()
  const pos = g.attributes.position.array
  const corners = pos.length / 3
  g.dispose()
  return { pos, col: new Float32Array(corners * 3).fill(0.5), limb: new Uint8Array(corners), fine: new Uint8Array(corners), corners }
}

test('烘焙减面：不超目标三角数，也不过度减到看不出形', () => {
  const soup = sphereSoup(64, 40)
  for (const fn of [clusterToTarget, simplifySoup]) {
    for (const target of [220, 440]) {
      const out = fn(soup, target)
      assert.ok(out.tris <= target, `${fn.name} 目标 ${target} 实得 ${out.tris}`)
      assert.ok(out.tris >= target * 0.5, `${fn.name} 目标 ${target} 实得 ${out.tris}，减过头`)
      assert.equal(out.pos.length, out.tris * 9)
      assert.equal(out.limb.length, out.tris * 3)
    }
  }
})

/** 按肢码累加三角面积（三角取多数角的肢码），下标 = 肢码 */
function limbArea(pos, limb, tris) {
  const a = new Float64Array(8)
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  for (let t = 0; t < tris; t++) {
    const p = t * 9
    e1.set(pos[p + 3] - pos[p], pos[p + 4] - pos[p + 1], pos[p + 5] - pos[p + 2])
    e2.set(pos[p + 6] - pos[p], pos[p + 7] - pos[p + 1], pos[p + 8] - pos[p + 2])
    const [l0, l1, l2] = [limb[t * 3], limb[t * 3 + 1], limb[t * 3 + 2]]
    a[l0 === l1 || l0 === l2 ? l0 : l1 === l2 ? l1 : 0] += e1.cross(e2).length() / 2
  }
  return a
}

async function loadFigure(file) {
  const { readFile } = await import('node:fs/promises')
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
  globalThis.ProgressEvent ??= class ProgressEvent extends Event {
    constructor(type, init = {}) {
      super(type)
      Object.assign(this, init)
    }
  }
  const dir = new URL('../../../../../public/avatar/', import.meta.url)
  const rig = await readFile(new URL('creator-rig.bin', dir))
  const rigUri = `data:application/octet-stream;base64,${rig.toString('base64')}`
  const buf = await readFile(new URL(file, dir))
  const loader = new GLTFLoader()
  loader.manager.setURLModifier(u => (u.endsWith('creator-rig.bin') ? rigUri : u))
  const gltf = await loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '/avatar/')
  const holder = new THREE.Group()
  holder.add(gltf.scene)
  holder.updateMatrixWorld(true)
  return gltf.scene
}

// 反馈①③：旧聚类把四肢压成细线（远看像骨架 / 马赛克）。QEM 在双档目标下每条肢体面积须保留 ≥ 70%。
test('烘焙后四肢不塌：figure_m / figure_f 在 210 / 440 / 1100 △（移动 / 桌面 / 近景档）每条肢体面积保留 ≥ 70%', async () => {
  const limbs = { 左臂: LIMB_ARM_L, 右臂: LIMB_ARM_R, 左腿: LIMB_LEG_L, 右腿: LIMB_LEG_R }
  for (const file of ['figure_m.glb', 'figure_f.glb']) {
    const { soup } = soupFromCharacter(await loadFigure(file))
    const base = limbArea(soup.pos, soup.limb, soup.corners / 3)
    for (const target of [210, 440, 1100]) {
      const out = simplifySoup(soup, target)
      assert.ok(out.tris <= target, `${file} 目标 ${target} 实得 ${out.tris}`)
      const kept = limbArea(out.pos, out.limb, out.tris)
      for (const [name, code] of Object.entries(limbs)) {
        assert.ok(base[code] > 0, `${file} 源模型缺${name}`)
        const r = kept[code] / base[code]
        assert.ok(r >= 0.7, `${file} ${target}△ ${name}面积只剩 ${(r * 100).toFixed(0)}%`)
      }
    }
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
