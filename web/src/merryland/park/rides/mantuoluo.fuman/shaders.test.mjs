import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// kit 等宿主模块存在无扩展名相对导入：先注册解析钩子，再动态导入被测模块。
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
const {CAM_CLEAR} = await import('../../../kit.ts')
const {
  createMuralMaterial,
  createCarpetMaterial,
  createLanternMaterial,
  createVolumetricMaterial,
  createParticleMaterial,
  updateFumanShaders,
  disposeShaderMaterial,
} = await import('./shaders.ts')

test('福满着色器：Node 无 DOM 下五套工厂安全构造', () => {
  assert.equal(typeof document, 'undefined')
  const mats = [
    createMuralMaterial(),
    createCarpetMaterial(),
    createLanternMaterial(),
    createVolumetricMaterial(),
    createParticleMaterial(),
  ]
  for (const m of mats) {
    assert.ok(m instanceof THREE.ShaderMaterial)
    assert.ok(m.vertexShader.length > 0)
    assert.ok(m.fragmentShader.length > 0)
    assert.ok(m.uniforms.uTime)
  }
  for (const m of mats) disposeShaderMaterial(m)
})

test('照壁：印纹贴图 Node 退回 DataTexture，让镜与色彩链路齐全', () => {
  const m = createMuralMaterial()
  assert.ok(m.uniforms.uTex.value instanceof THREE.DataTexture)
  assert.equal(m.uniforms.uMldClearP, CAM_CLEAR.uMldClearP)
  assert.equal(m.uniforms.uMldClearF, CAM_CLEAR.uMldClearF)
  assert.ok(m.fragmentShader.includes('mldClearCut'))
  assert.ok(m.fragmentShader.includes('#include <tonemapping_fragment>'))
  assert.ok(m.fragmentShader.includes('#include <colorspace_fragment>'))
  assert.equal(m.userData.ownedTex, m.uniforms.uTex.value)
  disposeShaderMaterial(m)
})

test('照壁共鸣波前：uResonance=0 时 lit 恒为 0（防全壁过曝白字墙回归）', () => {
  const m = createMuralMaterial()
  assert.ok(m.fragmentShader.includes(
    'float lit = ( 1.0 - smoothstep( max( 0.0, front - 0.24 ), front + 0.02, dC ) ) * step( 0.01, uResonance );',
  ), 'lit 必须带 step(0.01, uResonance) 门控且波前自下而上')
  assert.ok(!m.fragmentShader.includes('1.0 - smoothstep( dC - 0.02, dC + 0.22, front )'), '旧符号写反的 lit 不得回潮')
  // 四叠青绿金碧峰峦 + 日月金晕 + 题跋 / 福印分区
  assert.equal(m.fragmentShader.match(/ridgeLayer\( col/g).length, 4)
  assert.ok(m.fragmentShader.includes('vec2( 0.76, 0.80 )'))
  assert.ok(m.fragmentShader.includes('sealZone'))
  assert.ok(m.fragmentShader.includes('mix( 0.68, 0.42, uNight )'))
  disposeShaderMaterial(m)
})

test('天灯昼夜双亮与体积光可见度：白日 glowK ≥ 0.62，云海整圈周期轻纱且光柱 ≤ 0.085', () => {
  const lantern = createLanternMaterial()
  assert.ok(lantern.fragmentShader.includes('mix( 0.62, 1.0, uNight ) * lit'))
  assert.ok(lantern.fragmentShader.includes('0.28 + 0.72 * uNight * lit'))
  assert.ok(lantern.fragmentShader.includes('min( col, vec3( 1.18, 0.96, 0.68 ) )'), '天灯高光顶限防重叠爆白')
  disposeShaderMaterial(lantern)
  const vol = createVolumetricMaterial()
  assert.ok(vol.fragmentShader.includes('mix( 0.13, 0.10, uNight ) * ( 1.0 + 0.20 * uFestival )'))
  assert.ok(vol.fragmentShader.includes('mix( 0.085, 0.055, uNight )'))
  assert.ok(vol.fragmentShader.includes('vec2( cos( ang ), sin( ang ) )'), '云海整圈无缝周期噪声，防逐段竖帘条纹')
  disposeShaderMaterial(vol)
  const carpet = createCarpetMaterial()
  assert.ok(carpet.fragmentShader.includes('abs( p.x ) / 0.68'), '红毯严格内缩，四周汉白玉包边不漏出门洞')
  disposeShaderMaterial(carpet)
})

test('地毯：让镜接入、无阴影采样；天灯 / 体积光 / 点精灵混合模式正确', () => {
  const carpet = createCarpetMaterial()
  assert.equal(carpet.uniforms.uMldClearP, CAM_CLEAR.uMldClearP)
  assert.ok(!carpet.fragmentShader.includes('shadowmap'))
  const lantern = createLanternMaterial()
  assert.ok(lantern.vertexShader.includes('USE_INSTANCING'))
  assert.ok(lantern.vertexShader.includes('aTone'))
  assert.ok(lantern.vertexShader.includes('aGlow'))
  const vol = createVolumetricMaterial()
  assert.equal(vol.transparent, true)
  assert.equal(vol.depthWrite, false)
  assert.equal(vol.blending, THREE.AdditiveBlending)
  assert.equal(vol.side, THREE.DoubleSide)
  const pts = createParticleMaterial()
  assert.equal(pts.transparent, true)
  assert.equal(pts.depthWrite, false)
  assert.equal(pts.blending, THREE.AdditiveBlending)
  assert.ok(pts.uniforms.uScale)
  for (const m of [carpet, lantern, vol, pts]) disposeShaderMaterial(m)
})

test('统一更新：0..1 钳位、按声明写入、scale 下限', () => {
  const mural = createMuralMaterial()
  const pts = createParticleMaterial()
  updateFumanShaders([mural, pts], {time: 12.5, night: 2, resonance: -1, festival: 0.4, scale: 0})
  assert.equal(mural.uniforms.uTime.value, 12.5)
  assert.equal(mural.uniforms.uNight.value, 1)
  assert.equal(mural.uniforms.uResonance.value, 0)
  assert.equal(mural.uniforms.uFestival.value, 0.4)
  assert.equal(pts.uniforms.uScale.value, 1)
  assert.equal(pts.uniforms.uResonance.value, 0)
  assert.equal(pts.uniforms.uFestival, undefined)
  disposeShaderMaterial(mural)
  disposeShaderMaterial(pts)
})

test('uniform 守卫：宿主 atmo 合并后恢复自有 uTime / uNight 引用', () => {
  const m = createCarpetMaterial()
  const ownTime = m.uniforms.uTime
  const ownNight = m.uniforms.uNight
  // 模拟 installAtmosphere：把共享 atmo 对象盖进 uniforms
  m.uniforms.uTime = {value: 999}
  m.uniforms.uNight = {value: 0.5}
  m.onBeforeCompile({uniforms: m.uniforms}, undefined)
  assert.equal(m.uniforms.uTime, ownTime)
  assert.equal(m.uniforms.uNight, ownNight)
  updateFumanShaders([m], {time: 3, night: 0.7})
  assert.equal(ownTime.value, 3)
  assert.equal(ownNight.value, 0.7)
  disposeShaderMaterial(m)
})

test('释放：ownedTex 与材质本体都触发 dispose，重复释放不抛错', () => {
  const m = createMuralMaterial()
  const tex = m.userData.ownedTex
  let texDisposed = 0
  let matDisposed = 0
  tex.addEventListener('dispose', () => texDisposed++)
  m.addEventListener('dispose', () => matDisposed++)
  disposeShaderMaterial(m)
  assert.equal(texDisposed, 1)
  assert.equal(matDisposed, 1)
  assert.equal(m.userData.ownedTex, undefined)
  disposeShaderMaterial(m)
  assert.equal(texDisposed, 1)
})
