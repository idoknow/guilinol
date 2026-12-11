// D式漂移 · 高精卡丁车几何 / 原位热替换 / 英雄车套件单测（纯 Node + three）。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// toon.ts 依赖链里有 Vite 式无扩展名导入：测试内注册解析钩子补 .ts（只影响本测试进程）。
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

const { buildHighDetailKartGeo, createKartRigPatcher } = await import('./kart-mesh.ts')
const { createHeroRig } = await import('./hero-rig.ts')
const { createToonSet } = await import('../../style/toon.ts')

const checkGeo = (g, label) => {
  assert.ok(g instanceof THREE.BufferGeometry, `${label} 不是 BufferGeometry`)
  assert.equal(g.index, null, `${label} 应为非索引`)
  for (const name of ['position', 'normal', 'color']) {
    assert.ok(g.attributes[name], `${label} 缺 ${name} 属性`)
    assert.equal(g.attributes[name].count, g.attributes.position.count, `${label} ${name} 数量不齐`)
  }
  for (const name of ['position', 'normal', 'color']) {
    const a = g.attributes[name].array
    for (let i = 0; i < a.length; i++) assert.ok(Number.isFinite(a[i]), `${label} ${name}[${i}] 非有限值`)
  }
  assert.ok(g.boundingSphere && Number.isFinite(g.boundingSphere.radius), `${label} 缺 boundingSphere`)
}

const boundsOf = g => {
  const p = g.attributes.position
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity }
  for (let i = 0; i < p.count; i++) {
    b.minX = Math.min(b.minX, p.getX(i)); b.maxX = Math.max(b.maxX, p.getX(i))
    b.minY = Math.min(b.minY, p.getY(i)); b.maxY = Math.max(b.maxY, p.getY(i))
    b.minZ = Math.min(b.minZ, p.getZ(i)); b.maxZ = Math.max(b.maxZ, p.getZ(i))
  }
  return b
}

test('双档高精车身几何有效、预算内、坐标系对齐原车且不挡眼位', () => {
  for (const tier of ['desktop', 'mobile']) {
    const g = buildHighDetailKartGeo(tier)
    checkGeo(g.body, `${tier} body`)
    checkGeo(g.lights, `${tier} lights`)
    const total = g.triBody + g.triLights
    assert.equal(g.triBody, g.body.attributes.position.count / 3)
    assert.equal(g.triLights, g.lights.attributes.position.count / 3)
    assert.ok(g.triBody > 400, `${tier} triBody=${g.triBody} 应 > 400`)
    assert.ok(g.triLights > 20, `${tier} triLights=${g.triLights} 应 > 20`)
    const cap = tier === 'desktop' ? 2200 : 900
    assert.ok(total <= cap, `${tier} 总面数 ${total} 超预算 ${cap}`)
    const b = boundsOf(g.body)
    assert.ok(b.minX >= -0.685 && b.maxX <= 0.685, `${tier} 宽超限 ${b.minX}..${b.maxX}`)
    assert.ok(b.minZ >= -1.065 && b.maxZ <= 1.025, `${tier} 长超限 ${b.minZ}..${b.maxZ}`)
    assert.ok(b.minY >= -0.001, `${tier} 穿地 ${b.minY}`)
    assert.ok(b.maxY <= 0.85, `${tier} 过高 ${b.maxY}`)
    // 眼位 (0, 0.95, 0.04) 正前方走廊内不得有高过 0.8 m 的件
    const p = g.body.attributes.position
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getX(i)) < 0.25 && p.getZ(i) > -0.15 && p.getZ(i) < 0.6) {
        assert.ok(p.getY(i) < 0.8, `${tier} 眼位走廊内有高件 y=${p.getY(i)} z=${p.getZ(i)}`)
      }
    }
    // 白件（吃实例队色）存在
    const c = g.body.attributes.color
    let white = 0
    for (let i = 0; i < c.count; i++) if (c.getX(i) > 0.99 && c.getY(i) > 0.99 && c.getZ(i) > 0.99) white++
    assert.ok(white > 60, `${tier} 白件顶点过少 ${white}`)
  }
  const d = buildHighDetailKartGeo('desktop')
  const noWing = buildHighDetailKartGeo('desktop', { wing: false })
  const withCrown = buildHighDetailKartGeo('desktop', { crown: true })
  assert.ok(noWing.triBody < d.triBody, '去尾翼应省面')
  assert.ok(withCrown.triBody > d.triBody, '冠徽记应加面')
  assert.ok(withCrown.triBody + withCrown.triLights <= 2200)
})

const TEAM = [0xd8262a, 0x2f7fd8, 0xf2c21a, 0x2fb84a, 0xf07a1a]
const mkRig = () => {
  const rig = new THREE.Group()
  rig.name = 'mld-europe-karts'
  const bg = new THREE.BoxGeometry(1, 1, 1)
  const lg = new THREE.BoxGeometry(0.2, 0.2, 0.2)
  const mat = new THREE.MeshBasicMaterial()
  const body = new THREE.InstancedMesh(bg, mat, TEAM.length)
  body.name = 'mld-europe-karts-body'
  const lights = new THREE.InstancedMesh(lg, mat, TEAM.length)
  lights.name = 'mld-europe-karts-lights'
  const c = new THREE.Color()
  for (let i = 0; i < TEAM.length; i++) body.setColorAt(i, c.setHex(TEAM[i]))
  body.instanceColor.needsUpdate = true
  rig.add(body, lights)
  return { rig, body, lights, bg, lg }
}
const colorArr = mesh => Float32Array.from(mesh.instanceColor.array)
const colorIs = (mesh, i, hex) => {
  const c = new THREE.Color()
  mesh.getColorAt(i, c)
  const want = new THREE.Color(hex)
  // instanceColor 是 Float32，与 Color 的 Float64 有舍入差，按容差比较
  return Math.abs(c.r - want.r) < 1e-5 && Math.abs(c.g - want.g) < 1e-5 && Math.abs(c.b - want.b) < 1e-5
}

test('热替换：原位换几何、保 name 与 onBeforeRender、玩家实例色、restore 100% 还原', () => {
  const { rig, body, lights, bg, lg } = mkRig()
  const scene = new THREE.Group()
  scene.add(rig)
  const sentinel = () => {}
  body.onBeforeRender = sentinel
  const origColors = colorArr(body)
  const patcher = createKartRigPatcher('desktop')

  assert.deepEqual(patcher.sync(null, null, null), { patched: false, bodyMesh: null })
  assert.deepEqual(patcher.sync(new THREE.Group(), null, null), { patched: false, bodyMesh: null })

  const r = patcher.sync(scene, null, null)
  assert.equal(r.patched, true)
  assert.equal(r.bodyMesh, body)
  assert.notEqual(body.geometry, bg, '车身几何未替换')
  assert.notEqual(lights.geometry, lg, '车灯几何未替换')
  assert.ok(body.geometry.attributes.position.count / 3 > 400)
  assert.equal(body.name, 'mld-europe-karts-body')
  assert.equal(lights.name, 'mld-europe-karts-lights')
  assert.equal(body.onBeforeRender, sentinel, 'onBeforeRender 被改动')
  assert.deepEqual(colorArr(body), origColors, '无玩家时队色不应变')

  // 玩家实例色：只改指定实例
  const verBefore = body.instanceColor.version
  patcher.sync(scene, 2, 0x0077b6)
  assert.ok(colorIs(body, 2, 0x0077b6), '玩家色未写入')
  for (const i of [0, 1, 3, 4]) assert.ok(colorIs(body, i, TEAM[i]), `实例 ${i} 队色被误改`)
  assert.ok(body.instanceColor.version > verBefore, 'instanceColor 未标记上传')
  // 玩家下车：恢复全队色
  patcher.sync(scene, null, null)
  assert.deepEqual(colorArr(body), origColors)

  // restore：几何同一性 + 颜色逐位还原 + 自建几何释放
  const patchedBody = body.geometry
  const patchedLights = lights.geometry
  let disposed = 0
  patchedBody.addEventListener('dispose', () => disposed++)
  patchedLights.addEventListener('dispose', () => disposed++)
  patcher.restore()
  assert.equal(body.geometry, bg, '原车身几何未还原')
  assert.equal(lights.geometry, lg, '原车灯几何未还原')
  assert.deepEqual(colorArr(body), origColors, '原队色未还原')
  assert.equal(disposed, 2, '自建几何未释放')
  assert.equal(body.onBeforeRender, sentinel)

  // restore 后可再次热替换
  const r2 = patcher.sync(scene, 0, 0x2a9d8f)
  assert.equal(r2.patched, true)
  assert.notEqual(body.geometry, bg)
  assert.ok(colorIs(body, 0, 0x2a9d8f))
  patcher.restore()
  assert.equal(body.geometry, bg)
})

const heroState = (o = {}) => ({ speed: 0, steer: 0, charge: 0, driftTier: 0, boost: false, visible: true, ...o })
const HERO_POSE = { x: 1, z: 2, yaw: 0.3, roll: 0.05 }

test('英雄车套件：1 DC、方向盘随 steer 转、LED 随速变色、轮毂随速自转、dispose 清理', () => {
  const toon = createToonSet('desktop')
  const hero = createHeroRig(toon, 'desktop')
  assert.ok(hero.tri > 200, `英雄套件面数过少 ${hero.tri}`)
  assert.equal(hero.group.children.length, 1, '英雄套件应只有 1 张网格（1 DC）')
  const scene = new THREE.Group()
  scene.add(hero.group)
  const mesh = hero.group.getObjectByName('mld-kart-hero-mesh')
  assert.ok(mesh, '缺英雄网格')
  assert.equal(mesh.material, toon.toon, '应走共享 toon 槽')
  checkGeo(mesh.geometry, 'hero')
  const pos = mesh.geometry.attributes.position
  const col = mesh.geometry.attributes.color
  const snapP = () => Float32Array.from(pos.array)
  const snapC = () => Float32Array.from(col.array)
  const differs = (a, b) => {
    if (a.length !== b.length) return true
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true
    return false
  }

  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState())
  assert.equal(hero.group.visible, true)
  assert.ok(Math.abs(hero.group.position.x - 11) < 1e-6)
  assert.ok(Math.abs(hero.group.position.y - 0.5) < 1e-6)
  assert.ok(Math.abs(hero.group.position.z - 22) < 1e-6)
  assert.ok(Math.abs(hero.group.rotation.y - 0.3) < 1e-6)
  const p0 = snapP()
  const c0 = snapC()

  // steer → 方向盘（与前轮）顶点真实旋转
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState({ steer: 0.9 }))
  const p1 = snapP()
  assert.ok(differs(p0, p1), 'steer 未驱动方向盘顶点')
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState({ steer: -0.9 }))
  assert.ok(differs(p1, snapP()), '反向 steer 未响应')

  // 速度 → 轮毂自转（steer 回 0 隔离方向盘）
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState())
  const p2 = snapP()
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState({ speed: 12 }))
  assert.ok(differs(p2, snapP()), '车速未驱动轮毂自转')

  // LED：低速全灭 vs 高速点亮（绿→琥珀→红）
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState())
  const cLow = snapC()
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState({ speed: 6 }))
  const cMid = snapC()
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState({ speed: 20, boost: true }))
  const cHigh = snapC()
  assert.ok(differs(cLow, cMid), 'LED 未随速度点亮')
  assert.ok(differs(cMid, cHigh), 'LED 未随高速升档')
  assert.ok(differs(c0, cHigh))

  // livery：换色 + 尾翼收起 + 冠徽记展开
  const pBefore = snapP()
  hero.setLivery({ primary: 0x2f7fd8, stripe: 0xf2c21a, accent: 0x2fb84a, rim: 0xd8262a, hasGtWing: false, hasCrown: true })
  assert.ok(differs(pBefore, snapP()), '尾翼 / 冠徽记显隐未生效')
  assert.ok(differs(cHigh, snapC()), 'livery 换色未生效')
  hero.setLivery({ primary: 0x2f7fd8, stripe: 0xf2c21a, accent: 0x2fb84a, rim: 0xd8262a, hasGtWing: true, hasCrown: false })
  assert.ok(!differs(pBefore, snapP()), '显隐往返后顶点应回到原位')

  // 隐藏 / dispose
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState({ visible: false }))
  assert.equal(hero.group.visible, false)
  hero.update(null, [10, 20], 0.5, 1 / 60, heroState())
  assert.equal(hero.group.visible, false)
  let geoDisposed = 0
  mesh.geometry.addEventListener('dispose', () => geoDisposed++)
  hero.dispose()
  assert.equal(geoDisposed, 1, '几何未释放')
  assert.equal(hero.group.parent, null, '未从场景摘除')
  hero.update(HERO_POSE, [10, 20], 0.5, 1 / 60, heroState())
  hero.dispose()
})

test('移动档英雄套件同样 1 DC 且可驱动', () => {
  const toon = createToonSet('mobile')
  const hero = createHeroRig(toon, 'mobile')
  assert.ok(hero.tri > 150)
  assert.equal(hero.group.children.length, 1)
  const mesh = hero.group.children[0]
  const pos = mesh.geometry.attributes.position
  hero.update(HERO_POSE, [0, 0], 0, 1 / 60, heroState())
  const a = Float32Array.from(pos.array)
  hero.update(HERO_POSE, [0, 0], 0, 1 / 60, heroState({ speed: 10, steer: 0.5 }))
  let changed = false
  for (let i = 0; i < a.length; i++) if (a[i] !== pos.array[i]) { changed = true; break }
  assert.ok(changed, '移动档动画未生效')
  hero.dispose()
  assert.equal(hero.group.parent, null)
})