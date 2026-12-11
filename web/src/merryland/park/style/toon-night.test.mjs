// IDOK-644 V2 夜间共享材质：night 槽四个变体（night / +pat / +ao / +pat+ao）共用一个 uMldNight，入夜一起亮、白天 0。
// 修前：入夜自发光只接在 build.ts 园区级夜灯桶那一份 ParkBuild.emissive 上（该桶全园没人画，V2-NIGHT 已删）→ 设施 / 游戏 / 彩蛋灯入夜自发光恒 0。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// toon.ts → kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：同 carousel.test，注册解析钩子补 .ts、把 JSON 包成 ES 模块。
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

const { NIGHT_SLOT_GLOW, createToonSet } = await import('./toon.ts')

/** 按属性组合造几何，slot() 按它取变体。 */
function geo(pat, ao) {
  const g = new THREE.BoxGeometry(1, 1, 1)
  const n = g.attributes.position.count
  if (pat) g.setAttribute('aPat', new THREE.BufferAttribute(new Float32Array(n), 1))
  if (ao) g.setAttribute('aAO', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1))
  return g
}

const nightVariants = (set) => [geo(false, false), geo(true, false), geo(false, true), geo(true, true)].map(g => set.slot('night', g))

/** 跑一遍 onBeforeCompile，拿到注入后的 uniforms / 片元着色器。 */
function compile(mat) {
  const lib = THREE.ShaderLib.lambert
  const shader = { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader }
  mat.onBeforeCompile(shader, {})
  return shader
}

test('night 槽取到四个不同变体，toon.night 就是无属性那份', () => {
  const set = createToonSet('desktop')
  const v = nightVariants(set)
  assert.deepEqual(v.map(m => m.name), ['mld-toon:night', 'mld-toon:night+pat', 'mld-toon:night+ao', 'mld-toon:night+pat+ao'])
  assert.equal(new Set(v).size, 4)
  assert.equal(set.night, v[0])
  assert.equal(set.slot('night'), v[0])
})

test('四个变体共用同一个 uMldNight uniform 对象，片元按它出自发光', () => {
  for (const tier of ['desktop', 'mobile']) {
    const set = createToonSet(tier)
    const shaders = nightVariants(set).map(compile)
    for (const s of shaders) {
      assert.equal(s.uniforms.uMldNight, set.uniforms.uMldNight, `${tier}：共享同一 uniform 对象`)
      assert.match(s.fragmentShader, /#define MLD_NIGHT_SHARED/)
      assert.match(s.fragmentShader, /uniform float uMldNight;/)
      assert.match(s.fragmentShader, /totalEmissiveRadiance = vec3\( uMldNight \) \* diffuseColor\.rgb;/)
    }
  }
})

test('入夜四个变体自发光一样 > 0，白天 = 0；一处写、处处读', () => {
  const set = createToonSet('desktop')
  const v = nightVariants(set)
  // 建好未入夜：白天外观与修前一致（0）
  for (const m of v) assert.equal(m.emissiveIntensity, 0)
  set.setNight(1)
  assert.equal(set.uniforms.uMldNight.value, NIGHT_SLOT_GLOW.night)
  for (const m of v) {
    assert.ok(m.emissiveIntensity > 0, `${m.name} 入夜应亮`)
    assert.equal(m.emissiveIntensity, NIGHT_SLOT_GLOW.night)
  }
  set.setNight(0.5)
  for (const m of v) assert.ok(Math.abs(m.emissiveIntensity - NIGHT_SLOT_GLOW.night / 2) < 1e-9)
  set.setNight(0)
  for (const m of v) assert.equal(m.emissiveIntensity, 0)
  // 越界 / 非数夹回 0–1
  set.setNight(3)
  assert.equal(set.uniforms.uMldNight.value, NIGHT_SLOT_GLOW.night)
  set.setNight(Number.NaN)
  assert.equal(set.uniforms.uMldNight.value, 0)
  // 旧写法（ParkBuild.emissive 按材质写 emissiveIntensity）也落到共享值上
  v[1].emissiveIntensity = 0.4
  for (const m of v) assert.equal(m.emissiveIntensity, 0.4)
})

test('专用夜光材质（make night:true）不跟共享值走，toon / cutout 槽不带夜光', () => {
  const set = createToonSet('desktop')
  const glow = set.make({ key: 'test-glow', night: true })
  glow.emissiveIntensity = 0.9
  set.setNight(0)
  assert.equal(glow.emissiveIntensity, 0.9)
  const s = compile(glow)
  assert.doesNotMatch(s.fragmentShader, /#define MLD_NIGHT_SHARED/)
  assert.match(s.fragmentShader, /totalEmissiveRadiance \*= diffuseColor\.rgb;/)
  for (const slot of ['toon', 'cutout']) {
    const f = compile(set.slot(slot)).fragmentShader
    assert.doesNotMatch(f, /#define MLD_NIGHT/)
  }
  // 两套 ToonSet（重建园区）互不串值
  const other = createToonSet('desktop')
  set.setNight(1)
  assert.equal(other.night.emissiveIntensity, 0)
})
