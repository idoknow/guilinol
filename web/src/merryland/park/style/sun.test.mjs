// @frame plan
// 移动档太阳摆位（style/sun.ts aimSun）：方向跟随 env.sunDir、不做阴影工作、park.ts / toon.ts 结构守门与回归哨兵。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// toon.ts → kit.ts 及 rides/west.journey/layout.ts 依赖链里含 Vite 无扩展名导入与裸 JSON 导入：
// 同 darklift.test.mjs，注册解析钩子补 .ts / /index.ts 并把 JSON 包成 ES 模块。
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

const { aimSun } = await import('./sun.ts')
const { mldSunDir } = await import('./toon.ts')

test('1. aimSun 方向随 env.sunDir 变化，复用 out，且目标平移后方向仍正确', () => {
  const light = new THREE.DirectionalLight()
  assert.strictEqual(light.castShadow, false)

  const cases = [
    { name: '10:00 典型太阳', dir: { x: 0.45, y: 0.75, z: 0.5 } },
    { name: '贴地低仰角', dir: { x: 0.9, y: 0.05, z: 0.4 } },
    { name: '地平线下', dir: { x: -0.8, y: -0.3, z: 0.5 } },
    { name: '零向量兜底', dir: { x: 0, y: 0, z: 0 } },
    { name: '夜间方向', dir: { x: 0.35, y: 0.62, z: -0.45 } },
    { name: '另一方位', dir: { x: -0.65, y: 0.55, z: -0.52 } },
  ]

  const out = new THREE.Vector3()
  const outRef = out
  const ref = new THREE.Vector3()
  const results = []

  for (const c of cases) {
    out.set(99, 99, 99)
    const ret = aimSun(light, c.dir, out)
    assert.strictEqual(ret, false, `${c.name}：aimSun 应返回 false`)
    assert.strictEqual(out, outRef, `${c.name}：应复用传入的 out 实例`)

    mldSunDir(c.dir, ref)
    assert.ok(Math.abs(out.x - ref.x) <= 1e-9, `${c.name}：out.x 应与 mldSunDir 一致`)
    assert.ok(Math.abs(out.y - ref.y) <= 1e-9, `${c.name}：out.y 应与 mldSunDir 一致`)
    assert.ok(Math.abs(out.z - ref.z) <= 1e-9, `${c.name}：out.z 应与 mldSunDir 一致`)

    const actual = light.position.clone().sub(light.target.position).normalize()
    assert.ok(Math.abs(actual.x - ref.x) <= 1e-9, `${c.name}：光源方向 x 偏差超限`)
    assert.ok(Math.abs(actual.y - ref.y) <= 1e-9, `${c.name}：光源方向 y 偏差超限`)
    assert.ok(Math.abs(actual.z - ref.z) <= 1e-9, `${c.name}：光源方向 z 偏差超限`)
    assert.ok(actual.y >= 0.16 - 1e-12, `${c.name}：光源仰角 y 应 ≥ 0.16，实得 ${actual.y}`)
    results.push(actual)
  }

  for (let i = 0; i < results.length; i++) {
    for (let j = i + 1; j < results.length; j++) {
      const dot = results[i].dot(results[j])
      assert.ok(dot < 0.999, `${cases[i].name} 与 ${cases[j].name} 方向应区分（dot < 0.999），实得 ${dot}`)
    }
  }

  light.target.position.set(50, 3, -20)
  const offsetDir = { x: 0.45, y: 0.75, z: 0.5 }
  const retOffset = aimSun(light, offsetDir, out)
  assert.strictEqual(retOffset, false)
  mldSunDir(offsetDir, ref)

  const expectedPos = light.target.position.clone().add(ref)
  assert.ok(Math.abs(light.position.x - expectedPos.x) <= 1e-9, '平移 target 后 position.x 应等于 target.x + dir.x')
  assert.ok(Math.abs(light.position.y - expectedPos.y) <= 1e-9, '平移 target 后 position.y 应等于 target.y + dir.y')
  assert.ok(Math.abs(light.position.z - expectedPos.z) <= 1e-9, '平移 target 后 position.z 应等于 target.z + dir.z')

  const actualOffset = light.position.clone().sub(light.target.position).normalize()
  assert.ok(Math.abs(actualOffset.x - ref.x) <= 1e-9)
  assert.ok(Math.abs(actualOffset.y - ref.y) <= 1e-9)
  assert.ok(Math.abs(actualOffset.z - ref.z) <= 1e-9)
  assert.ok(actualOffset.y >= 0.16 - 1e-12)
})

test('2. 移动档不做阴影工作：castShadow、shadow.camera、shadow.map 与 target.position 全部不变', () => {
  const light = new THREE.DirectionalLight()
  light.target.position.set(12, 4, -8)

  const cam = light.shadow.camera
  const camPosBefore = cam.position.toArray()
  const camQuatBefore = cam.quaternion.toArray()
  const camProjBefore = [...cam.projectionMatrix.elements]
  const targetPosBefore = light.target.position.toArray()

  assert.strictEqual(light.castShadow, false)
  assert.strictEqual(light.shadow.map, null)

  const out = new THREE.Vector3()
  const dirs = [
    { x: 0.45, y: 0.75, z: 0.5 },
    { x: 0.9, y: 0.05, z: 0.4 },
    { x: 0, y: 0, z: 0 },
  ]
  for (const dir of dirs) {
    assert.strictEqual(aimSun(light, dir, out), false)
    assert.strictEqual(light.castShadow, false, 'aimSun 不应打开 castShadow')
    assert.deepEqual(cam.position.toArray(), camPosBefore, 'shadow.camera.position 不应被修改')
    assert.deepEqual(cam.quaternion.toArray(), camQuatBefore, 'shadow.camera.quaternion 不应被修改')
    assert.deepEqual([...cam.projectionMatrix.elements], camProjBefore, 'shadow.camera.projectionMatrix 不应被修改')
    assert.strictEqual(light.shadow.map, null, 'shadow.map 应保持为 null')
    assert.deepEqual(light.target.position.toArray(), targetPosBefore, 'target.position 不应被修改')
  }
})

test('3. 生产结构守门：park.ts placeSun 首句调 aimSun、保留桌面口径与 castShadow，toon.ts 不再含 MLD_SUN_ATMO', () => {
  const parkSrc = readFileSync(new URL('../core/park.ts', import.meta.url), 'utf8')
  const toonSrc = readFileSync(new URL('./toon.ts', import.meta.url), 'utf8')

  const head = /^([ \t]*)const\s+placeSun\s*=\s*\(\)\s*(?::\s*boolean\s*)?=>\s*\{/m.exec(parkSrc)
  assert.ok(head, 'core/park.ts 应定义 placeSun')

  const indent = head[1]
  const afterOpen = parkSrc.slice(head.index + head[0].length)
  const endIdx = afterOpen.indexOf(`\n${indent}}`)
  assert.ok(endIdx > 0, '应能定位 placeSun 函数体闭合花括号')
  const body = afterOpen.slice(0, endIdx)

  const firstStmt = body.replace(/^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, '')
  assert.match(
    firstStmt,
    /^if\s*\(\s*!desktop\s*\)\s*return\s+aimSun\(\s*sun\s*,\s*(?:festivalMood\.sunDirOverride\s*\?\?\s*)?env\.sunDir\s*,\s*sunDir\s*\)\s*;?/,
    'placeSun 函数体第一条语句应为 if (!desktop) return aimSun(sun, [festivalMood.sunDirOverride ??] env.sunDir, sunDir)',
  )

  assert.match(parkSrc, /\bsun\.castShadow\s*=\s*desktop\b/, 'core/park.ts 应保留 sun.castShadow = desktop')

  const aimPos = body.search(/if\s*\(\s*!desktop\s*\)\s*return\s+aimSun\(\s*sun\s*,\s*(?:festivalMood\.sunDirOverride\s*\?\?\s*)?env\.sunDir\s*,\s*sunDir\s*\)/)
  const shadowGuardPos = body.search(/if\s*\(\s*sun\.shadow\.intensity\s*<=\s*0\s*\)\s*return\s+false/)
  assert.ok(aimPos >= 0 && shadowGuardPos > aimPos, 'placeSun 中 if (sun.shadow.intensity <= 0) return false 应在 aimSun 之后')

  assert.doesNotMatch(toonSrc, /\bMLD_SUN_ATMO\b/, 'style/toon.ts 源码不应再含 MLD_SUN_ATMO')
})

test('4. 回归哨兵：默认 DirectionalLight 正顶方向 (0,1,0) 与 10:00 太阳点积 < 0.9', () => {
  const light = new THREE.DirectionalLight()
  const defaultDir = light.position.clone().sub(light.target.position).normalize()
  assert.deepEqual(defaultDir.toArray(), [0, 1, 0])

  const env10 = { x: 0.45, y: 0.75, z: 0.5 }
  const expected = mldSunDir(env10, new THREE.Vector3())
  const beforeDot = defaultDir.dot(expected)
  assert.ok(beforeDot < 0.9, `修前默认正顶方向与 10:00 太阳点积应 < 0.9，实得 ${beforeDot}`)

  aimSun(light, env10, new THREE.Vector3())
  const afterDir = light.position.clone().sub(light.target.position).normalize()
  assert.ok(afterDir.dot(expected) > 1 - 1e-9, '调用 aimSun 后应与目标太阳方向重合')
})
