// 熊猫城堡 shaders.ts 专项：双档构造 / 预算 / 可见性语义 / GLSL 静态自检 / 红线扫描。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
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

import { AdditiveBlending } from 'three'

const { CAM_CLEAR } = await import('../../../kit.ts')
const { createPandaShaders } = await import('./shaders.ts')

const OPTS = mobile => ({
  site: { x: 17.2, z: -63.9 },
  baseY: 12.5,
  ry: 0.35,
  ky: 1.12,
  mobile,
  lampAnchors: [
    [-1.8, 2.6, 1.2], [1.8, 2.6, 1.2], [-2.2, 3.4, -1.5],
    [2.2, 3.4, -1.5], [0, 3.9, 1.8], [0, 2.2, -2.6],
  ],
})

const star = i => ({
  id: i,
  pos: [Math.cos(i * 0.9) * 1.3, 1.4 + (i % 4) * 0.35, -0.9 + Math.sin(i * 0.9) * 1.3],
  active: i % 5 !== 0,
  ringScale: (i % 10) / 10,
  state: ['pending', 'active', 'perfect', 'good', 'missed'][i % 5],
  focused: i % 3 === 0,
})

const state = (over = {}) => ({
  time: 12.3,
  night: 0,
  vip: 0,
  fever: 0,
  combo: 4,
  aimX: 0.2,
  riding: false,
  mirrorPulse: [0, 0, 0],
  stars: Array.from({ length: 12 }, (_, i) => star(i)),
  beam: null,
  ...over,
})

const BEAM = { active: true, age: 0.12, from: [0, 1.2, 1.5], to: [0, 1.75, -0.9] }

for (const mobile of [false, true]) {
  const tier = mobile ? 'mobile' : 'desktop'

  test(`${tier}：构造 / burst / 常态·夜间·VIP·乘坐 FEVER update / dispose 全程无异常`, () => {
    const h = createPandaShaders(OPTS(mobile))
    h.update(state(), 1 / 60)
    h.update(state({ night: 1, mirrorPulse: [0.8, 0.2, 0] }), 1 / 60)
    h.update(state({ night: 1, vip: 1, riding: true, combo: 18 }), 1 / 60)
    h.update(state({ night: 1, fever: 1, riding: true, combo: 32, aimX: -0.7, beam: BEAM }), 1 / 60)
    h.burst([0, 1.75, -0.9], 0xffbf4d)
    h.update(state({ night: 0.6, fever: 0.4 }), 0.5)
    h.burst([1.2, 2.0, -2.9], 0x48cfa8)
    h.update(state(), 2.5)
    h.update(state({ stars: [], beam: null }), 1 / 60)
    h.dispose()
    h.dispose()
  })

  test(`${tier}：仅 3 个 Renderable，预算合规，非乘坐态 activeMesh 隐藏`, () => {
    const h = createPandaShaders(OPTS(mobile))
    const renderables = []
    h.group.traverse(o => { if (o.isMesh || o.isPoints) renderables.push(o) })
    assert.equal(renderables.length, 3)
    assert.deepEqual(new Set(renderables), new Set([h.wonderMesh, h.particlePoints, h.activeMesh]))
    assert.equal(h.group.children.length, 3)

    const wonderCap = mobile ? 1050 : 2100
    const activeCap = mobile ? 650 : 1200
    assert.ok(h.triangles.wonder <= wonderCap, `wonder ${h.triangles.wonder} > ${wonderCap}`)
    assert.ok(h.triangles.active <= activeCap, `active ${h.triangles.active} > ${activeCap}`)
    // 任务包硬预算（含平视极光天幕、双塔暖金光环与洗墙补光）
    assert.ok(h.triangles.wonder <= (mobile ? 980 : 1950), `wonder ${h.triangles.wonder} 超任务硬预算`)
    assert.ok(h.triangles.active <= (mobile ? 550 : 1100), `active ${h.triangles.active} 超任务硬预算`)
    assert.equal(h.particleCount, mobile ? 140 : 320)
    assert.equal(h.particlePoints.geometry.getAttribute('aSeed').count, h.particleCount)
    assert.equal(h.particlePoints.geometry.getAttribute('position').count, h.particleCount)

    h.update(state(), 1 / 60)
    assert.equal(h.activeMesh.visible, false, '常态 activeMesh 必须隐藏（0 DC / 0△）')
    h.update(state({ night: 1, vip: 0.8 }), 1 / 60)
    assert.equal(h.activeMesh.visible, false, '非乘坐 / 非 FEVER / 无爆发时仍应隐藏')
    h.update(state({ riding: true }), 1 / 60)
    assert.equal(h.activeMesh.visible, true, '乘坐态应可见')
    h.update(state({ fever: 0.9 }), 1 / 60)
    assert.equal(h.activeMesh.visible, true, 'FEVER 充能应可见')
    h.update(state(), 1 / 60)
    h.burst([0, 1.75, -0.9], 0xffbf4d)
    h.update(state(), 1 / 60)
    assert.equal(h.activeMesh.visible, true, '叩门爆发窗口内应可见')
    h.update(state(), 2.5)
    assert.equal(h.activeMesh.visible, false, '爆发窗口结束应回落到隐藏')

    console.log(`[panda-shaders ${tier}] wonder=${h.triangles.wonder}△ active=${h.triangles.active}△ particles=${h.particleCount}`)
    h.dispose()
  })

  test(`${tier}：uniform 接线与零分配 burst`, () => {
    const h = createPandaShaders(OPTS(mobile))
    const wm = h.wonderMesh.material
    assert.strictEqual(wm.uniforms.uMldClearP, CAM_CLEAR.uMldClearP)
    assert.strictEqual(wm.uniforms.uMldClearF, CAM_CLEAR.uMldClearF)
    const pm = h.particlePoints.material
    assert.equal(pm.blending, AdditiveBlending)
    assert.equal(pm.depthWrite, false)
    assert.equal(pm.transparent, true)
    const posRef = pm.uniforms.uBurstPos.value
    const colRef = pm.uniforms.uBurstColor.value
    h.burst([1.1, 2.2, -3.3], 0xe65c4a)
    assert.strictEqual(pm.uniforms.uBurstPos.value, posRef, 'burst 必须零分配复用 Vector3')
    assert.strictEqual(pm.uniforms.uBurstColor.value, colRef)
    assert.equal(pm.uniforms.uBurstAge.value, 0)
    assert.deepEqual([posRef.x, posRef.y, posRef.z], [1.1, 2.2, -3.3])

    h.update(state({ night: 1, vip: 0.7, fever: 0.4, combo: 9, aimX: -0.5, mirrorPulse: [0.1, 0.9, 0.3], riding: true, beam: BEAM }), 1 / 60)
    assert.equal(wm.uniforms.uNight.value, 1)
    assert.equal(wm.uniforms.uVip.value, 0.7)
    assert.equal(wm.uniforms.uFever.value, 0.4)
    assert.equal(wm.uniforms.uAimX.value, -0.5)
    assert.equal(wm.uniforms.uMirrorPulse.value.y, 0.9)
    assert.ok(wm.uniforms.uPulse.value > 0.8)
    const am = h.activeMesh.material
    assert.equal(am.uniforms.uStars.value.length, 12)
    assert.equal(am.uniforms.uStarFx.value.length, 12)
    assert.equal(am.uniforms.uBeamOn.value, 1)
    assert.equal(am.uniforms.uBeamAge.value, 0.12)
    assert.ok(am.uniforms.uRise.value > 0.5)
    const s4 = state().stars[4]
    assert.equal(am.uniforms.uStarFx.value[4].y, 4, 'missed 状态码应为 4')
    assert.equal(am.uniforms.uStars.value[4].w, s4.ringScale)
    h.dispose()
  })
}

test('GLSL 静态自检：关键符号齐全、括号配平、每段有 main', () => {
  const src = readFileSync(new URL('./shaders.ts', import.meta.url), 'utf8')
  for (const token of ['mldClearCut', 'aKind', 'aParam', 'aLocalPos', 'uVip', 'uFever', 'uBurstAge', 'uBurstPos', 'uBurstColor', 'uMirrorPulse', 'uAimX', 'aPartId', 'aSeed', 'CAM_CLEAR_GLSL']) {
    assert.ok(src.includes(token), `缺少关键符号 ${token}`)
  }
  const blocks = [...src.matchAll(/\/\* glsl \*\/ `([\s\S]*?)`/g)].map(m => m[1])
  assert.ok(blocks.length >= 8, `GLSL 块过少：${blocks.length}`)
  for (const [i, raw] of blocks.entries()) {
    const body = raw.replace(/\$\{[^}]*\}/g, '')
    for (const [open, close] of [['{', '}'], ['(', ')'], ['[', ']']]) {
      const nOpen = body.split(open).length - 1
      const nClose = body.split(close).length - 1
      assert.equal(nOpen, nClose, `GLSL 块 #${i} 括号不配平：${open}${nOpen} vs ${close}${nClose}`)
    }
  }
  const shaders = blocks.filter(b => b.includes('void main'))
  assert.equal(shaders.length, 6, '应有 6 段顶点 / 片元主函数')
})

test('红线扫描：无 OctahedronGeometry / SKIN_HEX / skin 标识符，无 Math.random / 自建循环', () => {
  const src = readFileSync(new URL('./shaders.ts', import.meta.url), 'utf8')
  assert.ok(!/\bOctahedronGeometry\b/.test(src))
  assert.ok(!/SKIN_HEX/.test(src))
  assert.ok(!/\bskin\w*/i.test(src))
  for (const hex of ['e0b48f', 'e8b894', 'f3d7bf', 'e9c3a1', 'dcb08a', 'c99772', 'a97b58', 'e6c2a0', 'f3d2b4', 'e8b48a', 'f0c8a0']) {
    assert.ok(!src.toLowerCase().includes(hex), `命中肤色色值 ${hex}`)
  }
  assert.ok(!/Math\.random/.test(src))
  assert.ok(!/requestAnimationFrame|setAnimationLoop/.test(src))
})