// IDOK-644 V2-NIGHT 移动档夜灯：灯串并进静态桶的项目（rides/* 七个 + 碰碰车 / 射击 / 猜灯谜 / 跟彩车）移动档入夜也亮，且不加网格。
// 修前：移动档 `lb = mobile ? sb : new Bucket()` 把灯串画进静态 cutout 网格、`if (!mobile)` 不建 night 网格 → 入夜灯串和白天一样暗。
// 补尾：跟彩车移动档灯珠并进彩车网格同样不亮；疯狂秋千移动档根本没画灯笼（drawShade / drawKiosk 移动档提前 return）→ 补棚下灯笼 + 亭角灯（桌面子集）。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：同 carousel.test，注册解析钩子补 .ts、把 JSON 包成 ES 模块。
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

const { LAMP_PAT, LAMP_EMIT, LAMP_PARS, lampKit, lampMaterial, lampVertexCount, lightLamps } = await import('./night-lamp.ts')
const { NIGHT_SLOT_GLOW, PATTERN_INDEX, createToonSet } = await import('../style/toon.ts')
const { Bucket, Kit, triangleCount } = await import('../../kit.ts')

/** 跑一遍 onBeforeCompile，拿到注入后的 uniforms / 着色器。 */
function compile(mat) {
  const lib = THREE.ShaderLib.lambert
  const shader = { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader }
  mat.onBeforeCompile(shader, {})
  return shader
}

function patGeo(ao) {
  const g = new THREE.BoxGeometry(1, 1, 1)
  const n = g.attributes.position.count
  g.setAttribute('aPat', new THREE.BufferAttribute(new Float32Array(n).fill(LAMP_PAT), 1))
  if (ao) g.setAttribute('aAO', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1))
  return g
}

const isNight = m => m.material?.name?.startsWith('mld-toon:night')
const isLamp = m => /\+lamp$/.test(m.material?.name ?? '')

test('夜灯变体 = 同槽着色器 + 只多夜灯自发光一段（防与 style/toon 槽选项漂移）', () => {
  for (const tier of ['desktop', 'mobile']) {
    const set = createToonSet(tier)
    for (const base of ['toon', 'cutout']) {
      for (const ao of [false, true]) {
        const g = patGeo(ao)
        const ref = set.slot(base, g)
        const lamp = lampMaterial(set, base, g)
        const tag = `${tier} ${base}${ao ? '+ao' : ''}`
        assert.notEqual(lamp, ref, tag)
        assert.equal(lampMaterial(set, base, patGeo(ao)), lamp, `${tag} 同组合共享一份`)
        assert.equal(lamp.name, `mld-toon:${base}+pat${ao ? '+ao' : ''}+lamp`)
        assert.equal(lamp.side, ref.side, `${tag} 面向`)
        assert.equal(lamp.vertexColors, true)
        const a = compile(ref)
        const b = compile(lamp)
        assert.equal(b.vertexShader, a.vertexShader, `${tag} 顶点着色器`)
        assert.ok(b.fragmentShader.includes(LAMP_PARS) && b.fragmentShader.includes(`{\n${LAMP_EMIT}\n}`), `${tag} 注入缺失`)
        const stripped = b.fragmentShader.replace(LAMP_PARS, '').replace(`{\n${LAMP_EMIT}\n}`, '')
        assert.equal(stripped, a.fragmentShader, `${tag} 除夜灯段外应与槽位逐字相同`)
        // 自发光读的就是 night 槽那一个 uniform 对象
        assert.equal(b.uniforms.uMldNight, set.uniforms.uMldNight, `${tag} 共享 uMldNight`)
        assert.match(b.fragmentShader, /uniform float uMldNight;/)
        assert.match(b.fragmentShader, /#define MLD_PAT\n/)
      }
    }
    // 没 aPat 的几何：就是普通槽，不建变体
    assert.equal(lampMaterial(set, 'cutout', new THREE.BoxGeometry()), set.slot('cutout'))
  }
})

test('夜灯标记：只有 aPat = LAMP_PAT 的片元自发光，纹样 id（≥ 0）不受影响；白天 0、入夜 0.9', () => {
  const edge = Number(/step\( vMldPat, (-?[\d.]+) \)/.exec(LAMP_EMIT)?.[1])
  const lit = pat => (edge >= pat ? 1 : 0) // GLSL step(x, edge) = edge >= x
  assert.equal(lit(LAMP_PAT), 1)
  for (const p of Object.values(PATTERN_INDEX)) assert.equal(lit(p), 0, `纹样 ${p} 不该发光`)
  // 自发光乘的是共享强度：白天 0（外观同修前）→ 入夜 0.9 → 天亮回 0
  const set = createToonSet('mobile')
  const lamp = lampMaterial(set, 'cutout', patGeo(false))
  const u = compile(lamp).uniforms.uMldNight
  assert.equal(u.value, NIGHT_SLOT_GLOW.day)
  set.setNight(1)
  assert.equal(u.value, NIGHT_SLOT_GLOW.night)
  set.setNight(0.5)
  assert.ok(Math.abs(u.value - NIGHT_SLOT_GLOW.night / 2) < 1e-9)
  set.setNight(0)
  assert.equal(u.value, 0)
  assert.equal(lamp.emissive.getHex(), 0, '夜灯变体本身不带材质自发光（只靠夜灯段）')
})

test('lampKit：从桶 / 画笔派生，同桶同变换；只标记它画的部件，桌面档（on = false）原样', () => {
  const b = new Bucket()
  const k = new Kit(b).at(3, 0, 4, 0.5)
  k.pat = PATTERN_INDEX.wood
  k.box(0xffffff, 1, 1, 1)
  const lk = lampKit(k)
  assert.equal(lk.bucket, b)
  assert.ok(lk.m.equals(k.m))
  assert.equal(lk.pat, LAMP_PAT)
  assert.equal(k.pat, PATTERN_INDEX.wood, '不改原画笔')
  lk.at(1, 2, 3).ball(0xffd27a, 0.1, 0, 0, 0, 6, 4)
  const plain = new Kit(new Bucket())
  plain.box(0xffffff, 1, 1, 1)
  const g = b.build()
  const pat = g.getAttribute('aPat')
  let wood = 0
  for (let i = 0; i < pat.count; i++) if (pat.getX(i) === PATTERN_INDEX.wood) wood++
  assert.ok(wood > 0 && lampVertexCount(g) > 0)
  assert.equal(lampVertexCount(g) + wood, pat.count, '木纹部件不算灯')
  assert.equal(pat.getX(0), PATTERN_INDEX.wood)
  assert.equal(pat.getX(pat.count - 1), LAMP_PAT)
  assert.equal(lampVertexCount(plain.bucket.build()), 0)
  const desk = lampKit(new Bucket(), false)
  assert.equal(desk.pat, 0)
  assert.equal(lampVertexCount(null), 0)
  // lightLamps：没灯的网格不换材质
  const set = createToonSet('mobile')
  const m = new THREE.Mesh(new THREE.BoxGeometry(), set.slot('cutout'))
  assert.equal(lightLamps(set, m, 'cutout'), m)
  assert.equal(m.material, set.slot('cutout'))
  assert.equal(lightLamps(set, null, 'cutout'), null)
})

// ── 六个灯串并进静态桶的乘坐项目：真挂一遍 ─────────────────────────────

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
const RIDES = ['china.carousel', 'west.htl', 'pirate.ship', 'dream.scream', 'dream.flying', 'pacific.coaster', 'china.swing']

/** 同 carousel.test：各片区静态障碍（去旧排队）+ 迷宫栏 / 牌坊。 */
async function world() {
  const { getPathQuery } = await import('../core/paths.ts')
  const { planQueueMazes, pathEdgeDist, mazeObstacles } = await import('../dress/queue-maze.ts')
  const { legacyQueueId } = await import('../dress/queue-signs.ts')
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const plans = planQueueMazes(attractions, paths, extra)
  for (const p of plans.values()) extra.push(...mazeObstacles(p))
  return { extra, paths }
}

function ctxOf(w, tier, toon) {
  const player = { x: 0, z: 0, walkTo() {}, stopWalk() {} }
  return { toon, tier, player, agents: [], paths: w.paths, extra: [...w.extra], blocked: () => false }
}

function meshesOf(group) {
  const out = []
  group.traverse(o => o.isMesh && out.push(o))
  return out
}

test('乘坐项目：移动档灯串顶点进夜灯变体、网格数 / night 网格数不变（秋千另补灯笼几何，见下）；桌面档照旧单独 night 网格', async () => {
  const w = await world()
  for (const id of RIDES) {
    const mod = (await import(`../rides/${id}/index.ts`)).default
    const desk = mod.mount(ctxOf(w, 'desktop', createToonSet('desktop')))
    const dm = meshesOf(desk.group)
    const dLamps = dm.filter(isNight)
    assert.equal(dLamps.length, 1, `${id} 桌面 night 网格`)
    assert.equal(lampVertexCount(dLamps[0].geometry), 0, `${id} 桌面灯串不带标记（外观不变）`)
    assert.equal(dm.filter(isLamp).length, 0, `${id} 桌面不用夜灯变体`)
    desk.dispose?.()

    const toon = createToonSet('mobile')
    const mob = mod.mount(ctxOf(w, 'mobile', toon))
    const mm = meshesOf(mob.group)
    assert.equal(mm.length, 1, `${id} 移动档仍 1 DC`)
    assert.equal(mm.filter(isNight).length, 0, `${id} 移动档不新增 night 网格`)
    const stat = mm[0]
    const n = lampVertexCount(stat.geometry)
    assert.ok(n > 0, `${id} 移动档灯串顶点没标记`)
    assert.ok(isLamp(stat), `${id} 移动档静态网格应换夜灯变体：${stat.material.name}`)
    assert.equal(stat.material, lampMaterial(toon, 'cutout', stat.geometry))
    // 自发光跟共享强度：白天 0、入夜 0.9
    const u = compile(stat.material).uniforms.uMldNight
    assert.equal(u.value, 0, `${id} 白天不发光`)
    toon.setNight(1)
    assert.equal(u.value, NIGHT_SLOT_GLOW.night)
    console.log(`# ${id} mobile lampVerts=${n} tri=${triangleCount(mob.group)} desktopLampVerts=${dLamps[0].geometry.attributes.position.count}`)
    mob.dispose?.()
  }
})

test('碰碰车 / 射击馆 / 猜灯谜 / 跟彩车：移动档灯串进静态网格夜灯变体（网格数不变、无 night 网格）；桌面档照旧 night 网格', async () => {
  const { createBumpView } = await import('../extras/bumper/view.ts')
  const { createShootView } = await import('../extras/shooting/view.ts')
  const { createRiddleView } = await import('../play/games/riddle/view.ts')
  const { createParadeView } = await import('../play/games/parade/view.ts')
  const court = { at: [0, 0], rot: 0, r: 4 }
  for (const [id, make, base] of [
    ['bumper', (t, tier) => createBumpView(t, tier), 'toon'],
    ['shooting', (t, tier) => createShootView(t, tier), 'toon'],
    // 谜面贴图要 canvas：只在这一步给个空 document（getContext 返回 null = 不画字，几何照建）
    ['riddle', (t, tier) => { globalThis.document = { createElement: () => ({ getContext: () => null }) }; try { return createRiddleView(t, tier, court) } finally { delete globalThis.document } }, 'cutout'],
    ['parade', (t, tier) => createParadeView(t, tier), 'toon'],
  ]) {
    const dv = make(createToonSet('desktop'), 'desktop')
    const dm = meshesOf(dv.group)
    assert.ok(dm.filter(isNight).length >= 1, `${id} 桌面 night 网格`)
    assert.equal(dm.filter(isLamp).length, 0, `${id} 桌面不用夜灯变体`)
    for (const m of dm.filter(isNight)) assert.equal(lampVertexCount(m.geometry), 0)
    const toon = createToonSet('mobile')
    const mv = make(toon, 'mobile')
    const mm = meshesOf(mv.group)
    assert.equal(mm.filter(isNight).length, 0, `${id} 移动档不新增 night 网格`)
    const lit = mm.filter(isLamp)
    assert.equal(lit.length, 1, `${id} 移动档恰一张静态网格换夜灯变体`)
    assert.ok(lampVertexCount(lit[0].geometry) > 0)
    assert.equal(lit[0].material, lampMaterial(toon, base, lit[0].geometry), `${id} 基于 ${base} 槽`)
    const u = compile(lit[0].material).uniforms.uMldNight
    assert.equal(u.value, 0, `${id} 白天不发光`)
    toon.setNight(1)
    assert.equal(u.value, NIGHT_SLOT_GLOW.night, `${id} 入夜发光`)
    console.log(`# ${id} mobile meshes=${mm.length} lampVerts=${lampVertexCount(lit[0].geometry)} desktop meshes=${dm.length}`)
  }
})

test('疯狂秋千移动档灯笼 = 桌面子集：只在静态网格里多夜灯顶点，三角 ≤ 桌面 night 网格、≤ +600；桌面档 night 网格照旧', async () => {
  const w = await world()
  const mod = (await import('../rides/china.swing/index.ts')).default
  const desk = mod.mount(ctxOf(w, 'desktop', createToonSet('desktop')))
  const dn = meshesOf(desk.group).filter(isNight)
  assert.equal(dn.length, 1)
  const dTri = dn[0].geometry.attributes.position.count / 3
  desk.dispose?.()
  const mob = mod.mount(ctxOf(w, 'mobile', createToonSet('mobile')))
  const [stat] = meshesOf(mob.group)
  const lampTri = lampVertexCount(stat.geometry) / 3
  assert.ok(lampTri > 0 && lampTri <= dTri && lampTri <= 600, `移动档灯笼 ${lampTri}△（桌面 night ${dTri}△）`)
  // 自报预算跟着几何走（静态网格非索引：顶点 / 3）
  assert.equal(mob.group.userData.budget.tri, stat.geometry.attributes.position.count / 3)
  assert.equal(mob.group.userData.budget.dc, 1)
  mob.dispose?.()
})
