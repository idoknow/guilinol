// 显示体检（core/display-audit.ts + far-keep.shownNear）：玩家身边该画没画 / 画成代理 / 近件没驻留，全园扫描的判定口径。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { auditDisplay } from './display-audit.ts'
import { createFarKeep } from './far-keep.ts'

const box = (name, x, z, size = 2, mat = new THREE.MeshLambertMaterial()) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat)
  m.name = name
  m.position.set(x, size / 2, z)
  return m
}
const noStream = { units: [], fadingMeshes: new Set() }
const run = (root, extra = {}) => auditDisplay({ root, x: 0, z: 0, r: 40, nearR: 60, stream: noStream, proxyNear: () => [], ...extra })

test('display-audit：近处被藏的主体列入 hidden，远处的、特效、流式簇件档不算', () => {
  const root = new THREE.Group()
  const near = new THREE.Group()
  near.name = 'mld-festive-china:0'
  near.add(box('stall', 12, 0))
  near.visible = false
  const far = new THREE.Group()
  far.name = 'extra:far'
  far.add(box('far-body', 120, 0))
  far.visible = false
  const fx = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([1, 1, 1], 3)))
  fx.name = 'sparkles'
  fx.visible = false
  const piece = new THREE.Group()
  piece.name = 'china/plaza:mid'
  piece.add(box('mid-body', 3, 0))
  piece.visible = false
  root.add(near, far, fx, piece, box('shown', 5, 5))
  const a = run(root)
  assert.deepEqual(a.hidden.map(h => h.path), ['mld-festive-china:0'])
  assert.equal(a.hidden[0].d, 11)
  assert.equal(a.hidden[0].meshes, 1)
})

test('display-audit：关主画面层 / 材质隐形的可见网格要报；影子替身与倒影代理不报', () => {
  const root = new THREE.Group()
  const off = box('lamp', 4, 0)
  off.layers.disable(0)
  const caster = box('china/plaza:near:caster', 4, 0)
  caster.layers.disable(0)
  const mirror = box('mld-bridges-mirror', 4, 0)
  mirror.layers.disable(0)
  const ghost = box('ghost', 6, 0, 2, new THREE.MeshLambertMaterial({ transparent: true, opacity: 0 }))
  const glass = box('glass', 6, 0, 2, new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.4 }))
  root.add(off, caster, mirror, ghost, glass)
  const a = run(root)
  assert.deepEqual(a.layerOff.map(h => h.path), ['lamp'])
  assert.deepEqual(a.matHidden.map(h => h.path), ['ghost'])
})

test('display-audit：簇整体落进近圈却没驻留近档 = ringLag；无近档的簇、近处已驻留的不算', () => {
  const units = [
    { key: 'china/plaza', cx: 20, cz: 0, r: 10, resident: 'mid', want: 'near', rings: ['near', 'mid', 'far'] },
    { key: 'china/street', cx: 15, cz: 0, r: 10, resident: 'near', want: 'near', rings: ['near', 'mid', 'far'] },
    { key: 'skyline', cx: 5, cz: 0, r: 10, resident: 'far', want: 'far', rings: ['far'] },
    { key: 'dream/castle', cx: 200, cz: 0, r: 20, resident: 'mid', want: 'mid', rings: ['near', 'mid'] },
  ]
  const a = run(new THREE.Group(), { stream: { units, fadingMeshes: new Set() } })
  assert.deepEqual(a.ringLag, [['china/plaza', 10, 'mid', 'near']])
})

test('far-keep.shownNear：根被藏、代理画着时按代理顶点到玩家的水平距离列出', async () => {
  const space = new THREE.Group()
  const holder = new THREE.Group()
  space.add(holder)
  const root = new THREE.Group()
  root.name = 'extra:stall'
  root.add(box('stall-body', 10, 0))
  holder.add(root)
  const fk = createFarKeep(new THREE.MeshLambertMaterial({ vertexColors: true }), space, { cellM: 0 })
  space.add(fk.group)
  fk.watchChildren(holder)
  await fk.prebake(50)
  assert.deepEqual(fk.shownNear(0, 0, 40), [], '本体可见时不画代理')
  root.visible = false
  fk.step()
  const near = fk.shownNear(0, 0, 40)
  assert.equal(near.length, 1)
  assert.equal(near[0][0], 'extra:stall')
  assert.ok(Math.abs(near[0][1] - 9) < 0.15, `最近顶点约 9 m，实得 ${near[0][1]}`)
  assert.deepEqual(fk.shownNear(200, 200, 40), [])
  fk.dispose()
})

/** GPU 摆位件：两个部件的几何都在部件局部系原点附近，靠 mldParts 摆到 (30,0) 与 (34,0)。 */
const partRigMesh = () => {
  const a = new THREE.BoxGeometry(2, 2, 2).toNonIndexed()
  const b = new THREE.BoxGeometry(2, 2, 2).toNonIndexed()
  const n = a.attributes.position.count
  const pos = new Float32Array(n * 6)
  pos.set(a.attributes.position.array, 0)
  pos.set(b.attributes.position.array, n * 3)
  const part = new Float32Array(n * 2).fill(0, 0, n).fill(1, n)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('aPart', new THREE.BufferAttribute(part, 1))
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial())
  m.name = 'mld-pp-rig'
  m.userData.mldParts = [new THREE.Matrix4().makeTranslation(30, 1, 0), new THREE.Matrix4().makeTranslation(34, 1, 0)]
  return m
}

test('display-audit：淡入走不完（同档→同档 / 连环打断 / 超时）报 stuckFade；正常进行中的不报', () => {
  const fades = [
    { key: 'ok', from: 'mid', to: 'near', elapsed: 0.1, duration: 0.35, chain: 0 },
    { key: 'same', from: 'near', to: 'near', elapsed: 0.01, duration: 0.35, chain: 0 },
    { key: 'churn', from: 'mid', to: 'near', elapsed: 0.01, duration: 0.35, chain: 7 },
    { key: 'slow', from: 'mid', to: 'near', elapsed: 2, duration: 0.35, chain: 0 },
  ]
  const a = run(new THREE.Group(), { stream: { units: [], fadingMeshes: new Set(), fades } })
  assert.deepEqual(a.stuckFade.map(f => f[0]), ['same', 'churn', 'slow'])
})

test('display-audit：GPU 摆位件按部件当前姿态量距离（不按局部系原点）', () => {
  const root = new THREE.Group()
  const g = new THREE.Group()
  g.name = 'rig'
  g.add(partRigMesh())
  g.visible = false
  root.add(g)
  assert.deepEqual(run(root).hidden.map(h => h.d), [29])
  assert.deepEqual(auditDisplay({ root, x: 0, z: 0, r: 20, nearR: 60, stream: noStream, proxyNear: () => [] }).hidden, [], '离部件 29 m，20 m 圈内不算')
})

test('far-keep：GPU 摆位件的代理按部件姿态烘（不堆在局部系原点）', async () => {
  const space = new THREE.Group()
  const holder = new THREE.Group()
  space.add(holder)
  const root = new THREE.Group()
  root.name = 'ride:rig'
  root.add(partRigMesh())
  holder.add(root)
  const fk = createFarKeep(new THREE.MeshLambertMaterial({ vertexColors: true }), space, { cellM: 0 })
  space.add(fk.group)
  fk.watchChildren(holder)
  await fk.prebake(50)
  root.visible = false
  fk.step()
  assert.deepEqual(fk.shownNear(0, 0, 20), [], '代理不该出现在原点附近')
  const near = fk.shownNear(32, 0, 10)
  assert.equal(near.length, 1)
  assert.ok(near[0][1] < 1.5, `代理应贴着部件摆位处，实得 ${near[0][1]}`)
  fk.dispose()
})

test('far-keep 近处保本体：代理离玩家 < keepM 改画本体（只在 keepShown 期间显示），走远换回代理', async () => {
  const space = new THREE.Group()
  const holder = new THREE.Group()
  space.add(holder)
  const root = new THREE.Group()
  root.name = 'extra:big'
  root.add(box('big-body', 30, 0))
  holder.add(root)
  const fk = createFarKeep(new THREE.MeshLambertMaterial({ vertexColors: true }), space, { cellM: 0, keepM: 20 })
  space.add(fk.group)
  fk.watchChildren(holder)
  await fk.prebake(50)
  root.visible = false
  fk.step(undefined, { x: 12, z: 0 })
  assert.equal(fk.isKept(root), true, '离本体约 17 m < 20 m：保本体')
  assert.deepEqual(fk.shownNear(12, 0, 40), [], '保本体时不画代理')
  fk.keepShown(true)
  assert.equal(root.visible, true)
  fk.keepShown(false)
  assert.equal(root.visible, false, '渲染后还原，模块读到的显隐不变')
  fk.step(undefined, { x: -25, z: 0 })
  assert.equal(fk.isKept(root), false)
  assert.equal(fk.shownNear(-25, 0, 60).length, 1, '走远换回代理')
  root.visible = true
  fk.step(undefined, { x: 12, z: 0 })
  assert.equal(fk.isKept(root), false, '本体自己可见时不算保')
  fk.dispose()
})

test('display-audit 紧包围盒：动态合批塌到原点的空槽、缩放为 0 的实例不拉大距离', () => {
  const root = new THREE.Group()
  // 动态合批：一个真三角在 (100, 0, 30) 附近，其余槽位三点塌在原点
  const pos = new Float32Array(9 * 4)
  pos.set([100, 0, 30, 101, 0, 30, 100, 1, 31], 0)
  const batch = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)), new THREE.MeshLambertMaterial())
  batch.name = 'claw:batch'
  const hiddenBatch = new THREE.Group()
  hiddenBatch.name = 'extra:claw'
  hiddenBatch.add(batch)
  hiddenBatch.visible = false
  // 实例：1 个在 (80, 0, 0)，另 40 个缩放 0（藏起的槽位，矩阵平移 0）
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshLambertMaterial(), 41)
  im.setMatrixAt(0, new THREE.Matrix4().makeTranslation(80, 0, 0))
  for (let i = 1; i < 41; i++) im.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0))
  im.computeBoundingBox() // 模拟旧缓存：含原点
  const hiddenInst = new THREE.Group()
  hiddenInst.name = 'mod:dream.castle'
  hiddenInst.add(im)
  hiddenInst.visible = false
  root.add(hiddenBatch, hiddenInst)
  assert.deepEqual(run(root).hidden, [])
  // 玩家走到真东西旁边才报，距离按真三角 / 真实例算
  const a = auditDisplay({ root, x: 95, z: 30, r: 40, nearR: 60, stream: noStream, proxyNear: () => [] })
  assert.deepEqual(a.hidden.map(h => [h.path, h.d]), [['extra:claw', 5], ['mod:dream.castle', 32.2]])
  // 动态缓冲改写（版本号变）后重算
  pos.set([0, 0, 0, 0, 0, 0, 0, 0, 0], 0)
  pos.set([3, 0, 0, 4, 0, 0, 3, 1, 1], 9)
  batch.geometry.attributes.position.needsUpdate = true
  assert.deepEqual(run(root).hidden.map(h => [h.path, h.d]), [['extra:claw', 3]])
})

test('display-audit watched：有代理兜底的根被藏算 hidden；按玩法状态藏的子件、未登记节点记 stateHidden', () => {
  const root = new THREE.Group()
  const ride = new THREE.Group()
  ride.name = 'mod:china.swing'
  ride.add(box('swing-body', 10, 0))
  ride.visible = false
  const shown = new THREE.Group()
  shown.name = 'mod:europe.venice'
  const interior = new THREE.Group()
  interior.name = 'mld-venice-interior'
  interior.add(box('palace', 6, 0))
  interior.visible = false
  shown.add(box('venice-body', 8, 8), interior)
  const mascot = new THREE.Group()
  mascot.name = 'mld-mascot-1'
  mascot.add(box('mascot-body', 4, 0))
  mascot.visible = false
  root.add(ride, shown, mascot)
  const watched = new Set([ride, shown])
  const a = run(root, { watched: o => watched.has(o) })
  assert.deepEqual(a.hidden.map(h => h.path), ['mod:china.swing'])
  assert.deepEqual(a.stateHidden.map(h => h.path).sort(), ['mld-mascot-1', 'mod:europe.venice/mld-venice-interior'])
  // 不传 watched：全部算 hidden（老口径）
  assert.equal(run(root).hidden.length, 3)
})

test('far-keep 近处保本体：动根（烘完后整体挪走的船 / 车架）按当前位置判，保本体时不画动根代理', async () => {
  const space = new THREE.Group()
  const holder = new THREE.Group()
  space.add(holder)
  const root = new THREE.Group()
  root.name = 'mod:boat'
  root.add(box('boat-body', 6, 0))
  holder.add(root)
  const fk = createFarKeep(new THREE.MeshLambertMaterial({ vertexColors: true }), space, { cellM: 0, keepM: 20 })
  space.add(fk.group)
  fk.watchChildren(holder)
  await fk.prebake(50)
  root.visible = false
  root.position.x = 100
  space.updateMatrixWorld(true)
  fk.step(undefined, { x: 110, z: 0 })
  assert.equal(fk.isKept(root), true, '船挪到 x=100，玩家在 110：按当前位置算近')
  assert.deepEqual(fk.shownNear(110, 0, 40), [], '保本体时动根代理不画')
  fk.step(undefined, { x: 0, z: 0 })
  assert.equal(fk.isKept(root), false, '玩家回到旧烘焙位置附近：船已不在这，不保')
  assert.equal(fk.shownNear(100, 0, 20).length, 1, '走远换回动根代理')
  fk.dispose()
})

test('display-audit 隐藏判定只算根显示时真会画的：自己也藏着的子件、闲置停在原点的件不算', () => {
  const root = new THREE.Group()
  const mod = new THREE.Group()
  mod.name = 'mod:journey'
  mod.visible = false
  const interior = new THREE.Group()
  interior.name = 'journey-interior'
  interior.visible = false
  interior.add(box('interior-sculpt', 2, -4, 20))
  mod.add(interior)
  mod.add(box('journey-train', 0, 0, 2))
  root.add(mod)
  const near = run(root, { x: 2, z: -6, r: 30 })
  assert.deepEqual(near.hidden, [], '玩家在原点旁：暗轨内景（自己藏着）和停在原点的车厢都不报')
  mod.add(box('journey-station', 20, -6, 4))
  const real = run(root, { x: 2, z: -6, r: 30 })
  assert.deepEqual(real.hidden.map(h => [h.path, h.d]), [['mod:journey', 16]], '真主体离玩家 16 m 照报')
})

test('display-audit GPU 摆位件：缩成一点的部件（闲置停放）不把包围盒拉到停放点', () => {
  const root = new THREE.Group()
  const g = new THREE.BoxGeometry(2, 2, 2).toNonIndexed()
  const n = g.attributes.position.count
  const part = new Float32Array(n)
  for (let i = n / 2; i < n; i++) part[i] = 1
  g.setAttribute('aPart', new THREE.BufferAttribute(part, 1))
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial())
  m.name = 'coaster'
  m.userData.mldParts = [new THREE.Matrix4().makeTranslation(100, 0, 30), new THREE.Matrix4().makeScale(1e-4, 1e-4, 1e-4)]
  const rig = new THREE.Group()
  rig.name = 'mld-pp-coaster-rig'
  rig.visible = false
  rig.add(m)
  root.add(rig)
  assert.deepEqual(run(root, { x: 40, z: 10, r: 30 }).hidden, [], '玩家在 (40, 10)：车在 (100, 30)，缩点件在原点不算')
  assert.equal(run(root, { x: 95, z: 30, r: 30 }).hidden[0]?.d, 4, '车旁 4 m 照报')
})
