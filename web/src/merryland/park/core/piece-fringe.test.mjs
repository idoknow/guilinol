// 外缘子块（ClusterSpec.fringe）：近 / 中 toon 网格按 [核心 | 外缘] 排件 + 主相机两段剔除（TERRAIN-PLAN §19 拆网格）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import {
  CASTER_LAYER,
  casterOrder,
  cullSplitMesh,
  flattenParts,
  fringeOrder,
  inFringe,
  pieceProducer,
  rangeSphere,
  routeParts,
  runSync,
  splitRange,
} from './piece.ts'

const FRINGE = { center: [-30, 30], radius: 8 }
const EMPTY_FRINGE = { center: [200, 200], radius: 5 }

const part = (geo, x, z, sx, sy, sz, color) => ({
  geo,
  m: new THREE.Matrix4().compose(new THREE.Vector3(x, sy / 2, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz)),
  color: new THREE.Color(color),
  phase: 0,
  owned: false,
  pat: 0,
})

/** 簇心 (0, 0) r 30：核心件（实心 + 布料）在簇心附近，外缘件（实心 + 布料，大小件都有）在 (-30, 30) 一带。 */
function sources() {
  const box = new THREE.BoxGeometry(1, 1, 1)
  const plane = new THREE.PlaneGeometry(1, 1)
  const solid = [
    part(box, 0, 0, 6, 4, 6, 0x88aa66), // 核心大件（中圈）
    part(box, 10, 5, 0.4, 0.4, 0.4, 0x445566), // 核心小件（只近圈）
    part(box, -30, 30, 4, 5, 3, 0xcc8866), // 外缘大件（中圈）
    part(box, -27, 33, 0.3, 0.3, 0.3, 0x223344), // 外缘小件
    part(box, 6, -8, 3, 2, 3, 0x777777), // 核心大件（排在外缘件后面，验证段内保持原序）
  ]
  const cloth = [
    part(plane, 5, -5, 4, 2, 1, 0xffeecc), // 核心布料（中圈，双面）
    part(plane, -32, 28, 3, 1.5, 1, 0x66aacc), // 外缘布料（雨棚，中圈，双面）
  ]
  return [
    { parts: solid, cloth: false },
    { parts: cloth, cloth: true },
  ]
}

const route = fringe => routeParts(sources(), [{ key: 'europe/kart', x: 0, z: 0, r: 30, fringe }], 20, 80)[0]
const mats = () => ({ toon: { slot: () => new THREE.MeshBasicMaterial() }, caster: new THREE.MeshBasicMaterial() })
const build = (g, ring, casters = true) => {
  const split = []
  const res = runSync(pieceProducer(g, mats(), casters, m => split.push(m))(ring))
  return { obj: res.object, split, cost: res.cost }
}
const toonOf = obj => obj.children.find(o => o.name.endsWith(':near:toon'))
const casterOf = obj => obj.children.find(o => o.userData.mldCaster)
const sameBytes = (a, b, what) => {
  assert.deepEqual(Object.keys(a.attributes).sort(), Object.keys(b.attributes).sort(), `${what} 属性集`)
  for (const k of Object.keys(a.attributes)) assert.deepEqual(a.attributes[k].array, b.attributes[k].array, `${what} ${k}`)
  assert.equal(a.index, null, `${what} 非索引`)
  assert.equal(b.index, null, `${what} 非索引`)
  assert.deepEqual(a.groups, [], `${what} 无 groups（单材质）`)
}

test('fringe: 路由不受外缘配置影响（同件进同簇、同中 / 远子集）', () => {
  const a = route(undefined)
  const b = route(FRINGE)
  assert.equal(a.fringe, null)
  assert.deepEqual(b.fringe, FRINGE)
  assert.equal(a.parts.length, 7)
  assert.deepEqual(b.parts.map(p => [p.cx, p.cz, p.cloth]), a.parts.map(p => [p.cx, p.cz, p.cloth]))
  assert.deepEqual(b.mid.map(p => [p.cx, p.cz]), a.mid.map(p => [p.cx, p.cz]))
  assert.deepEqual(b.far.map(p => [p.cx, p.cz]), a.far.map(p => [p.cx, p.cz]))
  assert.deepEqual([b.radius, b.nearTris, b.midTris, b.farTris], [a.radius, a.nearTris, a.midTris, a.farTris])
})

test('fringe: 不配外缘 / 外缘圈内无件 → 近 / 中网格与原件序逐字节一致，不登记分段', () => {
  for (const f of [undefined, EMPTY_FRINGE]) {
    const g = route(f)
    const near = build(g, 'near')
    const mid = build(g, 'mid')
    assert.deepEqual([...near.split, ...mid.split], [], '不该登记分段网格')
    const toon = toonOf(near.obj)
    sameBytes(toon.geometry, runSync(flattenParts(g.parts, { flipCloth: true })), '近圈 toon')
    assert.equal(toon.userData.mldSplit, undefined)
    assert.ok(mid.obj instanceof THREE.Mesh, '中圈仍是裸网格（不包组）')
    assert.equal(mid.obj.name, 'europe/kart:mid')
    assert.equal(mid.obj.userData.mldSplit, undefined)
    sameBytes(mid.obj.geometry, runSync(flattenParts(g.mid, { flipCloth: true })), '中圈')
    const ko = casterOrder(g.mid)
    sameBytes(casterOf(near.obj).geometry, runSync(flattenParts(ko.list, { positionOnly: true, flipCloth: true })), '阴影代理')
  }
})

test('fringe: 外缘件全在末段、核心件全在前段（段内保持原序，布料双面计入 at）', () => {
  const g = route(FRINGE)
  const core = g.parts.filter(p => !inFringe(p, FRINGE))
  const edge = g.parts.filter(p => inFringe(p, FRINGE))
  assert.deepEqual([core.length, edge.length], [4, 3])
  const order = fringeOrder(g.parts, FRINGE)
  assert.deepEqual(order.list, [...core, ...edge])
  assert.equal(order.at, core.reduce((n, p) => n + p.verts * (p.cloth ? 2 : 1), 0))

  const near = build(g, 'near')
  const mid = build(g, 'mid')
  const toon = toonOf(near.obj)
  const coreGeo = runSync(flattenParts(core, { flipCloth: true }))
  const edgeGeo = runSync(flattenParts(edge, { flipCloth: true }))
  const pos = toon.geometry.attributes.position.array
  assert.equal(toon.geometry.attributes.position.count, coreGeo.attributes.position.count + edgeGeo.attributes.position.count)
  assert.deepEqual(pos.subarray(0, order.at * 3), coreGeo.attributes.position.array, '前段 = 核心件')
  assert.deepEqual(pos.subarray(order.at * 3), edgeGeo.attributes.position.array, '末段 = 外缘件')
  for (let i = 0; i < toon.geometry.attributes.position.count; i++) {
    const d = Math.hypot(pos[i * 3] - FRINGE.center[0], pos[i * 3 + 2] - FRINGE.center[1])
    if (i < order.at) assert.ok(d > FRINGE.radius, `核心段顶点 ${i} 落进外缘圈`)
    else assert.ok(d <= FRINGE.radius, `外缘段顶点 ${i} 出外缘圈`)
  }
  const info = toon.userData.mldSplit
  assert.equal(info.at, order.at)
  assert.equal(info.total, toon.geometry.attributes.position.count)
  assert.deepEqual(toon.geometry.groups, [], '单材质无 groups')
  assert.ok(!Array.isArray(toon.material))

  // 中圈：同名组包一层（流式器管组 visible，分段剔除管网格 visible）
  assert.ok(mid.obj instanceof THREE.Group)
  assert.equal(mid.obj.name, 'europe/kart:mid')
  assert.equal(mid.obj.children.length, 1)
  const mm = mid.obj.children[0]
  assert.equal(mm.name, 'europe/kart:mid')
  const midOrder = fringeOrder(g.mid, FRINGE)
  assert.ok(midOrder.at > 0)
  assert.equal(mm.userData.mldSplit.at, midOrder.at)
  sameBytes(mm.geometry, runSync(flattenParts(midOrder.list, { flipCloth: true })), '中圈 [核心 | 外缘]')
  assert.deepEqual([...near.split, ...mid.split], [toon, mm], '近 / 中各登记一张分段网格')
  // 自报成本不变（drawRange 只减不增）
  const plain = route(undefined)
  assert.deepEqual(near.cost, build(plain, 'near').cost)
  assert.deepEqual(mid.cost, build(plain, 'mid').cost)
})

test('fringe: 两段包围球包住各自全部顶点，与 three computeBoundingSphere 同法', () => {
  const g = route(FRINGE)
  const toon = toonOf(build(g, 'near').obj)
  const { at, total, core, fringe } = toon.userData.mldSplit
  const pos = toon.geometry.attributes.position.array
  for (const [s, from, to] of [[core, 0, at], [fringe, at, total]]) {
    const ref = new THREE.BufferGeometry()
    ref.setAttribute('position', new THREE.BufferAttribute(pos.slice(from * 3, to * 3), 3))
    ref.computeBoundingSphere()
    assert.ok(s.center.distanceTo(ref.boundingSphere.center) < 1e-6)
    assert.ok(Math.abs(s.radius - ref.boundingSphere.radius) < 1e-6)
    const v = new THREE.Vector3()
    for (let i = from; i < to; i++) assert.ok(s.distanceToPoint(v.fromArray(pos, i * 3)) <= 1e-6, `顶点 ${i} 出段包围球`)
  }
  // 整体包围球仍是全几何的（两段并集），three 自身剔除照常
  const whole = rangeSphere(pos, 0, total)
  assert.ok(toon.geometry.boundingSphere.center.distanceTo(whole.center) < 1e-6)
  assert.ok(Math.abs(toon.geometry.boundingSphere.radius - whole.radius) < 1e-6)
  assert.equal(toon.frustumCulled, true)
})

test('fringe: 退化边界：空区间包围球为空球；外缘段只有 0 顶点件时不分段', () => {
  assert.ok(rangeSphere(new Float32Array(9), 2, 2).isEmpty())
  const g = route(FRINGE)
  const zero = { ...g.parts.find(p => !inFringe(p, FRINGE)), cx: FRINGE.center[0], cz: FRINGE.center[1], verts: 0 }
  const core = g.parts.filter(p => !inFringe(p, FRINGE))
  assert.deepEqual(fringeOrder([...core, zero], FRINGE), { list: [...core, zero], at: -1 })
})

test('fringe: splitRange 四种可见组合', () => {
  const at = 120
  const total = 300
  assert.deepEqual(splitRange(true, true, at, total), { visible: true, start: 0, count: Infinity })
  assert.deepEqual(splitRange(true, false, at, total), { visible: true, start: 0, count: at })
  assert.deepEqual(splitRange(false, true, at, total), { visible: true, start: at, count: total - at })
  const none = splitRange(false, false, at, total)
  assert.equal(none.visible, false, '两段都不可见必须隐藏（count 0 也计 DC）')
})

test('fringe: cullSplitMesh 按真实相机视锥设 drawRange / visible（随宿主世界矩阵）', () => {
  const g = route(FRINGE)
  const near = build(g, 'near')
  const toon = toonOf(near.obj)
  const { at, total } = toon.userData.mldSplit
  const scene = new THREE.Scene()
  scene.add(near.obj)
  const frustum = new THREE.Frustum()
  const pv = new THREE.Matrix4()
  const look = (fov, x, y, z, tx, ty, tz) => {
    const cam = new THREE.PerspectiveCamera(fov, 1, 0.1, 1000)
    cam.up.set(0, 0, -1)
    cam.position.set(x, y, z)
    cam.lookAt(tx, ty, tz)
    cam.updateMatrixWorld()
    frustum.setFromProjectionMatrix(pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))
    cullSplitMesh(toon, frustum)
    return [toon.visible, toon.geometry.drawRange.start, toon.geometry.drawRange.count]
  }
  const run = (ox, oz) => {
    near.obj.position.set(ox, 0, oz)
    near.obj.updateMatrixWorld(true)
    assert.deepEqual(look(8, ox + 2, 60, oz, ox + 2, 0, oz), [true, 0, at], '只看核心 → 画前段')
    assert.deepEqual(look(8, ox - 30, 60, oz + 30, ox - 30, 0, oz + 30), [true, at, total - at], '只看外缘 → 画末段')
    assert.deepEqual(look(60, ox - 12, 120, oz + 12, ox - 12, 0, oz + 12)[0], true)
    assert.deepEqual(look(60, ox - 12, 120, oz + 12, ox - 12, 0, oz + 12), [true, 0, Infinity], '两段都在 → 画全段')
    assert.equal(look(8, ox + 2, 60, oz, ox + 2, 200, oz)[0], false, '朝天 → 隐藏')
    // 从隐藏回到可见：visible 与 drawRange 同帧复位
    assert.deepEqual(look(8, ox - 30, 60, oz + 30, ox - 30, 0, oz + 30), [true, at, total - at])
  }
  run(0, 0)
  run(500, -300) // 宿主平移后用世界矩阵变换两球
})

test('fringe: 阴影代理照旧含外缘件（与不配外缘时逐字节一致），仍只在 CASTER_LAYER、不登记分段', () => {
  const g = route(FRINGE)
  const near = build(g, 'near')
  const caster = casterOf(near.obj)
  assert.ok(caster)
  assert.equal(caster.layers.mask, 1 << CASTER_LAYER)
  assert.equal(caster.userData.mldSplit, undefined)
  assert.ok(!near.split.includes(caster))
  const plain = casterOf(build(route(undefined), 'near').obj)
  sameBytes(caster.geometry, plain.geometry, '阴影代理')
  const edgeMid = g.mid.filter(p => inFringe(p, FRINGE))
  assert.ok(edgeMid.length >= 2, '外缘有中圈件')
  const pos = caster.geometry.attributes.position.array
  let inside = 0
  for (let i = 0; i < pos.length; i += 3) if (Math.hypot(pos[i] - FRINGE.center[0], pos[i + 2] - FRINGE.center[1]) <= FRINGE.radius) inside++
  assert.equal(inside, edgeMid.reduce((n, p) => n + p.verts * (p.cloth ? 2 : 1), 0), '外缘中圈件全数进阴影代理')
})

test('fringe: 只给 europe/kart（reflect = false）开，别的簇不填', () => {
  const src = readFileSync(new URL('./registry.ts', import.meta.url), 'utf8')
  const lines = src.split('\n').filter(l => /\bfringe\s*:/.test(l) && !l.trim().startsWith('//') && !l.trim().startsWith('*'))
  assert.equal(lines.length, 1, '只许一处 fringe')
  assert.match(lines[0], /c\('kart', [^)]*, false, \['kart'\]\)/, 'fringe 只配 kart，且 kart 不进倒影层（镜面 pass 画不到分段网格）')
})

test('routeParts 支撑链：远圈子集里的大屋顶带上托住它的柱子（不悬空）；无大件的簇也有远圈子集', () => {
  // 高细分盒：柱子 / 屋顶面数可控
  const dense = new THREE.BoxGeometry(1, 1, 1, 6, 6, 6)
  const at = (geo, x, y, z, sx, sy, sz) => ({
    geo,
    m: new THREE.Matrix4().compose(new THREE.Vector3(x, y + sy / 2, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz)),
    color: new THREE.Color(0x998877),
    phase: 0,
    owned: false,
    pat: 0,
  })
  const solid = [
    at(dense, 0, 6, 0, 14, 0.6, 14), // 屋顶：离地 6 m（远圈大件）
    at(dense, -5, 0, -5, 0.5, 6.2, 0.5), // 四根柱子：细小件（远圈判据不收）
    at(dense, 5, 0, -5, 0.5, 6.2, 0.5),
    at(dense, -5, 0, 5, 0.5, 6.2, 0.5),
    at(dense, 5, 0, 5, 0.5, 6.2, 0.5),
    at(dense, 0, 0, 0, 0.3, 0.3, 0.3), // 地上小件
  ]
  const small = [at(new THREE.BoxGeometry(1, 1, 1), 60, 0, 0, 1, 1, 1), at(new THREE.BoxGeometry(1, 1, 1), 62, 0, 0, 0.8, 0.8, 0.8)]
  const groups = routeParts(
    [{ parts: solid, cloth: false }, { parts: small, cloth: false }],
    [{ key: 'pavilion', x: 0, z: 0, r: 10 }, { key: 'tiny', x: 61, z: 0, r: 3 }],
    5,
    80,
    () => 0,
  )
  const g = groups.find(x => x.key === 'pavilion')
  const roof = g.parts.find(p => p.y0 > 5)
  assert.ok(g.far.includes(roof), '屋顶进远圈')
  const posts = g.far.filter(p => p.span > 6 && p.y0 < 0.1)
  assert.ok(posts.length >= 1, '远圈带上至少一根落地柱子托住屋顶')
  for (const p of g.mid) if (p.y0 > 0.8) assert.ok(g.mid.some(c => c !== p && c.y1 >= p.y0 - 0.35 && c.y0 < p.y0), '中圈无悬空件')
  const tiny = groups.find(x => x.key === 'tiny')
  assert.ok(tiny.far.length > 0, '无大件的簇也有远圈子集（远处不消失）')
})
