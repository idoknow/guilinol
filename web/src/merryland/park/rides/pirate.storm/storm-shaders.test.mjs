import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {register} from 'node:module'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
register(
  'data:text/javascript,' +
    encodeURIComponent(`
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
}`),
)

import * as THREE from 'three'
// 静态 import 链在 register 生效前完成链接，kit.ts 依赖链必须走注册后的动态 import。
const {
  createSculptureMaterial,
  createDynamicRigMaterial,
  createOceanSailMaterial,
  createBeamLightningMaterial,
  createOceanAndSkyFxMaterial,
  createStormParticles,
  createGameplayPropsMaterial,
} = await import('./shaders.ts')

const LIGHT_UNIFORMS = ['uTime', 'uNight', 'uStorm', 'uTier', 'uLightning', 'uSunDir']

function checkShaderSource(src, label) {
  assert.ok(typeof src === 'string' && src.length > 0, `${label} 着色器为空`)
  assert.ok(src.includes('void main()'), `${label} 缺 void main()`)
  // 括号匹配
  const pairs = {'{': '}', '(': ')', '[': ']'}
  const stack = []
  for (const ch of src) {
    if (pairs[ch]) stack.push(pairs[ch])
    else if (ch === '}' || ch === ')' || ch === ']') {
      assert.equal(stack.pop(), ch, `${label} 括号不匹配`)
    }
  }
  assert.equal(stack.length, 0, `${label} 括号未闭合`)
  // GLSL 源码字符集为 ASCII 子集：禁止非 ASCII 与控制字符（换行/制表除外）
  for (let i = 0; i < src.length; i++) {
    const code = src.charCodeAt(i)
    const ok = code === 10 || code === 13 || code === 9 || (code >= 32 && code <= 126)
    assert.ok(ok, `${label} 第 ${i} 字符非法: U+${code.toString(16)}`)
  }
}

function checkMaterial(mat, label, extraUniforms = []) {
  assert.ok(mat instanceof THREE.ShaderMaterial, `${label} 不是 ShaderMaterial`)
  for (const name of [...LIGHT_UNIFORMS, ...extraUniforms]) {
    assert.ok(mat.uniforms[name], `${label} 缺 uniform ${name}`)
  }
  assert.ok(mat.uniforms.uSunDir.value instanceof THREE.Vector3, `${label} uSunDir 不是 Vector3`)
  assert.ok(Math.abs(mat.uniforms.uSunDir.value.length() - 1) < 1e-6, `${label} uSunDir 未归一化`)
  checkShaderSource(mat.vertexShader, `${label}.vert`)
  checkShaderSource(mat.fragmentShader, `${label}.frag`)
  let disposed = 0
  mat.addEventListener('dispose', () => disposed++)
  mat.dispose()
  assert.equal(disposed, 1, `${label} dispose 未触发释放`)
}

test('全部材质工厂无错创建：uniforms 齐全、GLSL 括号匹配、含 void main()、无非法字符、dispose 释放', () => {
  checkMaterial(createSculptureMaterial(), 'sculpture', ['uFogColor', 'uFogRange'])
  checkMaterial(createDynamicRigMaterial(), 'rig', ['uParts', 'uHeroArm', 'uCombo', 'uOverdrive'])
  checkMaterial(createOceanSailMaterial(), 'oceanSail')
  checkMaterial(createBeamLightningMaterial(), 'beamLightning')
  checkMaterial(createGameplayPropsMaterial(), 'props', ['uSlots', 'uSlotColor'])

  const fx = createOceanAndSkyFxMaterial()
  assert.ok(fx.sail instanceof THREE.ShaderMaterial)
  assert.ok(fx.beams instanceof THREE.ShaderMaterial)
  assert.equal(fx.sail.depthWrite, true, '实心水帆必须写深度遮挡旧几何')
  assert.equal(fx.sail.transparent, false)
  assert.equal(fx.beams.transparent, true)
  assert.equal(fx.beams.depthWrite, false)
  assert.equal(fx.beams.blending, THREE.AdditiveBlending)
  assert.equal(fx.sail.side, THREE.DoubleSide)
  assert.equal(fx.beams.side, THREE.DoubleSide)
  fx.dispose()
})

test('GPU 矩阵数组规格：uParts[13] 全 Matrix4，uSlots[10] / uSlotColor[10]', () => {
  const rig = createDynamicRigMaterial()
  assert.equal(rig.uniforms.uParts.value.length, 13)
  for (const m of rig.uniforms.uParts.value) assert.ok(m instanceof THREE.Matrix4)
  assert.ok(rig.vertexShader.includes('uParts[int(aPart + 0.5)]'), '顶点须直接索引 uParts 完成变换')
  assert.equal(rig.uniforms.uHeroArm.value, -1)
  rig.dispose()

  const props = createGameplayPropsMaterial()
  assert.equal(props.uniforms.uSlots.value.length, 10)
  assert.equal(props.uniforms.uSlotColor.value.length, 10)
  for (const m of props.uniforms.uSlots.value) assert.ok(m instanceof THREE.Matrix4)
  for (const c of props.uniforms.uSlotColor.value) assert.ok(c instanceof THREE.Vector4)
  props.dispose()
})

function assertFiniteArrays(points, label) {
  for (const [name, attr] of Object.entries(points.geometry.attributes)) {
    const arr = attr.array
    for (let i = 0; i < arr.length; i++) {
      assert.ok(Number.isFinite(arr[i]), `${label} 属性 ${name}[${i}] 出现 NaN/Infinity`)
    }
  }
}

function exerciseParticles(tier, expected) {
  const label = `particles:${tier}`
  const sys = createStormParticles({cx: 43.7, cy: 1, cz: -30.9, tier})
  assert.equal(sys.count, expected, `${label} 粒子数须严格 ${expected}`)
  assert.ok(sys.points instanceof THREE.Points)
  assert.equal(sys.points.geometry.index, null, 'Points 不允许索引三角形')
  assert.equal(sys.points.geometry.attributes.position.count, expected)
  assert.equal(sys.points.geometry.attributes.position.itemSize, 3)
  for (const name of ['color', 'aSize', 'aShape', 'aLife']) {
    assert.equal(sys.points.geometry.attributes[name]?.count, expected, `${label} 缺属性 ${name}`)
  }
  checkShaderSource(sys.points.material.vertexShader, `${label}.vert`)
  checkShaderSource(sys.points.material.fragmentShader, `${label}.frag`)

  // onBeforeRender 同步 uScale（伪 renderer/camera，零 WebGL）
  const fakeRenderer = {domElement: {height: 800}}
  const fakeCam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 500)
  sys.points.onBeforeRender(fakeRenderer, null, fakeCam, sys.points.geometry, sys.points.material, null)
  const scale = sys.points.material.uniforms.uScale.value
  assert.ok(Number.isFinite(scale) && scale > 0, `${label} uScale 未同步`)

  // 全工况长跑：昼夜 × 三档 × 转速/雷暴/闪电，穿插爆发与喷泉
  let t = 0
  for (let f = 0; f < 720; f++) {
    const dt = 1 / 60
    t += dt
    const night = f % 240 < 120 ? 0 : 1
    const tierN = Math.floor(f / 240) % 3
    sys.step(dt, t, night, {
      rpmNorm: (f % 120) / 80,
      storm: (f % 180) / 180,
      tier: tierN,
      lightning: f % 90 === 0 ? 1 : 0,
    })
    if (f % 60 === 0)
      sys.triggerBurst(
        43.7 + Math.sin(t) * 4,
        3,
        -30.9 + Math.cos(t) * 4,
        ['splash', 'perfect', 'gold', 'boss'][Math.floor(f / 60) % 4],
      )
    if (f % 150 === 0) sys.triggerGeyser((f % 300) / 300)
    if (f % 120 === 0) assertFiniteArrays(sys.points, `${label} f=${f}`)
  }
  assertFiniteArrays(sys.points, `${label} 末帧`)

  // 非法输入防御：NaN / Infinity 不炸
  sys.step(NaN, NaN, 1, {rpmNorm: NaN, storm: Infinity, tier: 2, lightning: NaN})
  sys.triggerBurst(NaN, 0, 0, 'boss')
  sys.triggerGeyser(Infinity)
  sys.step(1 / 60, t, 1, {rpmNorm: 1, tier: 2})
  assertFiniteArrays(sys.points, `${label} 非法输入后`)

  sys.reset()
  const life = sys.points.geometry.attributes.aLife.array
  for (let i = 0; i < sys.count; i++) assert.equal(life[i], 0, `${label} reset 后仍有存活粒子`)
  sys.step(1 / 60, t + 1, 0, {rpmNorm: 0})
  assertFiniteArrays(sys.points, `${label} reset 后`)

  let geoDisposed = 0
  let matDisposed = 0
  sys.points.geometry.addEventListener('dispose', () => geoDisposed++)
  sys.points.material.addEventListener('dispose', () => matDisposed++)
  sys.dispose()
  assert.equal(geoDisposed, 1, `${label} geometry 未释放`)
  assert.equal(matDisposed, 1, `${label} material 未释放`)
}

test('createStormParticles desktop 640 粒：初始化 / step / 爆发 / 喷泉 / reset / dispose 全程零 NaN', () => {
  exerciseParticles('desktop', 640)
})

test('createStormParticles mobile 260 粒：初始化 / step / 爆发 / 喷泉 / reset / dispose 全程零 NaN', () => {
  exerciseParticles('mobile', 260)
})

test('源码禁区：无 OctahedronGeometry、无肤色十六进制、相对 import 全部带 .ts 扩展名', () => {
  const src = readFileSync(fileURLToPath(new URL('./shaders.ts', import.meta.url)), 'utf8')
  assert.ok(!src.includes('OctahedronGeometry'), '出现 OctahedronGeometry')
  const skinHex = [
    'ffdbac',
    'f1c27d',
    'e0ac69',
    '8d5524',
    'c68642',
    'ffe0bd',
    'ffcd94',
    'eac086',
    'ffad60',
    'f5cba7',
    'd2a679',
    'a0785a',
  ]
  for (const hex of skinHex) {
    const re = new RegExp(`(?:0x|#)${hex}\\b`, 'i')
    assert.ok(!re.test(src), `出现禁止肤色 ${hex}`)
  }
  for (const m of src.matchAll(/from\s+'(\.[^']*)'/g)) {
    assert.ok(m[1].endsWith('.ts'), `相对 import 缺 .ts 扩展名: ${m[1]}`)
  }
})
