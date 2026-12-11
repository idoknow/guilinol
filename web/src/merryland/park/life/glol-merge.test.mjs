// IDOK-644 阶段 1 模块一单测：26 核骨折叠权重归一化、bind-world 变换精度、模板池覆盖、NPC 让镜片元去锥。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// kit.ts → look/time 等 Vite 式无扩展名导入 + 裸 JSON 导入：补 .ts / index.ts、把 JSON 包成 ES 模块。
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

globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null }) }

const {
  FINGER_BONE, PARK_TEMPLATE_SPECS, PARK_MOBILE_COUNT, PARK_MOBILE_INDEX, PARK_AGE_INDEX, mergeGlolCharacter, parkFitOf, parkTemplateIndex,
} = await import('./glol-merge.ts')
const { TINT_SKIN } = await import('./guest-codes.ts')
const { CAM_CLEAR_NPC_GLSL, CAM_CLEAR_GLSL, withCamClear } = await import('../../kit.ts')

const CORE_NAMES = [
  'pelvis', 'spine', 'chest', 'neck', 'head', 'head_top', 'jaw', 'eye_l', 'eye_r',
  'clavicle_l', 'upperarm_l', 'forearm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'forearm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'toe_l', 'thigh_r', 'calf_r', 'foot_r', 'toe_r', 'tail',
]
const FINGERS = ['index', 'middle', 'pinky', 'ring', 'thumb']

/** 合成 66 骨骨架（26 核 + 40 手指），骨休息位带非平凡平移 / 旋转，bind 后可再摆姿势验证 bind-world。 */
function buildRig() {
  const root = new THREE.Group()
  const bones = []
  const byName = new Map()
  const mk = (name, parent, x, y, z, ry = 0) => {
    const b = new THREE.Bone()
    b.name = name
    b.position.set(x, y, z)
    b.rotation.y = ry
    parent.add(b)
    bones.push(b)
    byName.set(name, b)
    return b
  }
  const pelvis = mk('pelvis', root, 0, 0.9, 0, 0.15)
  const spine = mk('spine', pelvis, 0, 0.2, 0, -0.1)
  const handL = mk('hand_l', spine, -0.3, 0.3, 0.05, 0.3)
  const handR = mk('hand_r', spine, 0.3, 0.3, 0.05, -0.3)
  for (const name of CORE_NAMES) {
    if (byName.has(name)) continue
    mk(name, name === 'head' ? spine : pelvis, 0.05, 0.4, 0, 0.2)
  }
  for (const side of ['l', 'r']) {
    const hand = side === 'l' ? handL : handR
    for (const f of FINGERS) {
      for (let j = 1; j <= 4; j++) mk(`${f}_${j}_${side}`, hand, 0.01 * j, 0.02, 0.01, 0.1)
    }
  }
  root.updateMatrixWorld(true)
  return { root, bones, byName, indexOf: name => bones.indexOf(byName.get(name)) }
}

function skinnedTri(rig, weights, bindMatrix = new THREE.Matrix4()) {
  // 每行 [boneName, w] × 4；单三角 3 顶点，zone 缺省 = 0（露肤）。
  const n = weights.length
  const pos = new Float32Array(n * 3)
  const si = new Uint16Array(n * 4)
  const sw = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    pos.set([0.1 * i, 1.1 + 0.05 * i, 0.02 * i], i * 3)
    weights[i].forEach(([name, w], k) => {
      si[i * 4 + k] = rig.indexOf(name)
      sw[i * 4 + k] = w
    })
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4))
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4))
  g.setIndex(Array.from({ length: n }, (_, i) => i))
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff }))
  mesh.name = 'walker'
  rig.root.add(mesh)
  rig.root.updateMatrixWorld(true)
  const skeleton = new THREE.Skeleton(rig.bones)
  mesh.bind(skeleton, bindMatrix)
  rig.root.updateMatrixWorld(true)
  return mesh
}

const findVert = (P, expect, tol = 1e-4) => {
  for (let i = 0; i < P.count; i++) {
    if (Math.abs(P.getX(i) - expect.x) < tol && Math.abs(P.getY(i) - expect.y) < tol && Math.abs(P.getZ(i) - expect.z) < tol) return i
  }
  return -1
}

test('26 核骨折叠：40 手指骨按 _l/_r 并进 hand_l/r，前 4 降序归一化，权重和恒 1', () => {
  const rig = buildRig()
  assert.equal(rig.bones.length, 66)
  const mesh = skinnedTri(rig, [
    [['index_1_l', 0.4], ['hand_l', 0.3], ['spine', 0.2], ['pelvis', 0.1]],
    [['index_1_l', 0.2], ['thumb_2_l', 0.2], ['index_1_r', 0.2], ['middle_1_r', 0.2]],
    [['hand_r', 0.5], ['spine', 0.25], ['pelvis', 0], ['head', 0]],
  ])
  const m = mergeGlolCharacter(rig.root)
  assert.equal(m.coreBoneNames.length, 26, '核骨应恰 26 根')
  assert.ok(m.coreBoneNames.every(n => !FINGER_BONE.test(n)), '核骨名单里不得有手指骨')
  assert.ok(m.coreBoneNames.includes('hand_l') && m.coreBoneNames.includes('hand_r'))
  assert.equal(m.verts, 3)
  assert.equal(m.tris, 1)

  const SI = m.geometry.getAttribute('skinIndex')
  const SW = m.geometry.getAttribute('skinWeight')
  const AI = m.geometry.getAttribute('aSkinIdx')
  assert.ok(SI.array instanceof Uint16Array)
  assert.ok(m.geometry.getIndex().array instanceof Uint16Array, '输出索引须 Uint16')
  const core = name => m.coreBoneNames.indexOf(name)
  for (let i = 0; i < 3; i++) {
    let sum = 0
    for (let k = 0; k < 4; k++) {
      sum += SW.getComponent(i, k)
      assert.ok(SI.getComponent(i, k) < 26, '折叠后骨下标不得越出核骨表')
      assert.equal(AI.getComponent(i, k), SI.getComponent(i, k), 'aSkinIdx 与 skinIndex 同值')
    }
    assert.ok(Math.abs(sum - 1) < 1e-5, `顶点 ${i} 权重和 ${sum} ≠ 1`)
    for (let k = 1; k < 4; k++) assert.ok(SW.getComponent(i, k - 1) >= SW.getComponent(i, k), '权重须降序')
  }
  // v0：index_1_l 0.4 折进 hand_l → 0.7 / 0.2 / 0.1
  assert.equal(SI.getComponent(0, 0), core('hand_l'))
  assert.ok(Math.abs(SW.getComponent(0, 0) - 0.7) < 1e-5)
  assert.equal(SI.getComponent(0, 1), core('spine'))
  assert.ok(Math.abs(SW.getComponent(0, 1) - 0.2) < 1e-5)
  assert.equal(SI.getComponent(0, 2), core('pelvis'))
  assert.ok(Math.abs(SW.getComponent(0, 2) - 0.1) < 1e-5)
  // v1：左右各 0.4 → 归一化 0.5 / 0.5
  assert.equal(SI.getComponent(1, 0), core('hand_l'))
  assert.equal(SI.getComponent(1, 1), core('hand_r'))
  assert.ok(Math.abs(SW.getComponent(1, 0) - 0.5) < 1e-5 && Math.abs(SW.getComponent(1, 1) - 0.5) < 1e-5)
  // v2：原始和 0.75 → 2/3、1/3
  assert.equal(SI.getComponent(2, 0), core('hand_r'))
  assert.ok(Math.abs(SW.getComponent(2, 0) - 2 / 3) < 1e-5)
  assert.ok(Math.abs(SW.getComponent(2, 1) - 1 / 3) < 1e-5)
  const part = m.geometry.getAttribute('aPart')
  for (let i = 0; i < 3; i++) assert.equal(part.getX(i), TINT_SKIN, 'zone 0 = 露肤码')
  for (const key of ['position', 'normal', 'color', 'skinIndex', 'aSkinIdx', 'skinWeight', 'aPart']) {
    assert.ok(m.geometry.getAttribute(key), `缺属性 ${key}`)
  }
  assert.equal(m.indexedBytes, m.geometry.getIndex().array.byteLength +
    Object.values(m.geometry.attributes).reduce((s, a) => s + a.array.byteLength, 0))
  mesh.geometry.dispose()
  m.geometry.dispose()
})

test('bind-world 精度：蒙皮顶点 × bindMatrix（网格自身位移不参与）；刚性挂件骨摆姿势后仍落 bind 位', () => {
  const rig = buildRig()
  const bindMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(0.1, 0.2, 0.3),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.5, 0.1)),
    new THREE.Vector3(1.5, 1.5, 1.5),
  )
  const local = [new THREE.Vector3(0, 1.1, 0), new THREE.Vector3(0.1, 1.15, 0.02), new THREE.Vector3(0.2, 1.2, 0.04)]
  const mesh = skinnedTri(rig, [
    [['pelvis', 1], ['spine', 0], ['head', 0], ['hand_l', 0]],
    [['pelvis', 1], ['spine', 0], ['head', 0], ['hand_l', 0]],
    [['pelvis', 1], ['spine', 0], ['head', 0], ['hand_l', 0]],
  ], bindMatrix)
  mesh.position.set(5, 0, 7) // 网格世界位移不得影响蒙皮顶点（只认 bindMatrix）

  // 刚性挂件：head 骨下的小盒子；记下 bind 时骨世界阵与盒子的骨内局部阵。
  const head = rig.byName.get('head')
  const hat = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.08), new THREE.MeshBasicMaterial({ color: 0x334455 }))
  hat.name = 'rigid-hat'
  hat.position.set(0.02, 0.12, -0.01)
  hat.rotation.z = 0.4
  head.add(hat)
  rig.root.updateMatrixWorld(true)
  const headBind = head.matrixWorld.clone()
  hat.updateMatrix()
  const hatLocal = hat.matrix.clone()
  // bind 后再摆姿势：挂件世界位跟着骨走，合并结果必须仍回 bind 位。
  head.rotation.x += 0.7
  rig.byName.get('spine').rotation.z -= 0.3
  rig.root.updateMatrixWorld(true)

  const m = mergeGlolCharacter(rig.root)
  const P = m.geometry.getAttribute('position')
  const expectSkin = local.map(v => v.clone().applyMatrix4(bindMatrix))
  for (const e of expectSkin) assert.ok(findVert(P, e) >= 0, `蒙皮顶点未落 bindMatrix 位：${e.toArray()}`)
  const box = new THREE.BoxGeometry(0.08, 0.05, 0.08)
  const bp = box.getAttribute('position')
  const toBind = new THREE.Matrix4().multiplyMatrices(headBind, hatLocal)
  let hit = 0
  for (let i = 0; i < bp.count; i++) {
    const e = new THREE.Vector3().fromBufferAttribute(bp, i).applyMatrix4(toBind)
    if (findVert(P, e) >= 0) hit++
  }
  assert.equal(hit, bp.count, `刚性挂件 ${bp.count - hit}/${bp.count} 顶点未落 bind-world 位`)
  assert.ok(m.tris >= 13, '挂件三角应并入')
  box.dispose()
  m.geometry.dispose()
})

test('drawRange / 索引保留：只合并 active 三角；去描边 / 笑脸 / 背包，keepBackpack 可留', () => {
  const rig = buildRig()
  const mesh = skinnedTri(rig, [
    [['pelvis', 1], ['spine', 0], ['head', 0], ['hand_l', 0]],
    [['pelvis', 1], ['spine', 0], ['head', 0], ['hand_l', 0]],
    [['pelvis', 1], ['spine', 0], ['head', 0], ['hand_l', 0]],
    [['spine', 1], ['pelvis', 0], ['head', 0], ['hand_l', 0]],
    [['spine', 1], ['pelvis', 0], ['head', 0], ['hand_l', 0]],
    [['spine', 1], ['pelvis', 0], ['head', 0], ['hand_l', 0]],
  ])
  mesh.geometry.setIndex([0, 1, 2, 3, 4, 5])
  mesh.geometry.setDrawRange(0, 3) // 第二三角被裁（裙装隐藏腿三角同机制）
  const mkJunk = name => {
    const j = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial())
    j.name = name
    rig.root.add(j)
    return j
  }
  mkJunk('creator-body-outline')
  mkJunk('laugh-face')
  const pack = mkJunk('passer-by backpack')
  rig.root.updateMatrixWorld(true)
  const m = mergeGlolCharacter(rig.root)
  assert.equal(m.tris, 1, 'drawRange 外的三角不得并入')
  assert.equal(m.verts, 3, '描边 / 笑脸 / 背包应被剔除')
  const m2 = mergeGlolCharacter(rig.root, true)
  assert.ok(m2.tris > m.tris, 'keepBackpack = true 应留背包三角')
  pack.geometry.dispose()
  m.geometry.dispose()
  m2.geometry.dispose()
})

test('PARK_TEMPLATE_SPECS：16 套 = 男女各 8 × 12 类穿搭 × 4 年龄档 × 12 发型；移动 10 套男女各 5、年龄齐全', () => {
  assert.equal(PARK_TEMPLATE_SPECS.length, 16)
  assert.equal(PARK_MOBILE_COUNT, 10)
  assert.deepEqual(parkTemplateIndex('desktop'), PARK_TEMPLATE_SPECS.map((_, i) => i))
  assert.deepEqual(parkTemplateIndex('mobile'), PARK_MOBILE_INDEX)
  const LOOKS = ['basic', 'sport', 'outdoor', 'chinese', 'office', 'campus', 'hoodie', 'shell', 'denim', 'plaid', 'knit', 'track']
  assert.deepEqual([...new Set(PARK_TEMPLATE_SPECS.map(s => s.look))].sort(), [...LOOKS].sort(), '12 类穿搭全覆盖')
  assert.deepEqual([...new Set(PARK_TEMPLATE_SPECS.map(s => s.age))].sort(), ['elder', 'middle', 'student', 'young'])
  assert.equal(new Set(PARK_TEMPLATE_SPECS.map(s => s.hair)).size, 12, '12 发型全覆盖')
  assert.equal(PARK_TEMPLATE_SPECS.filter(s => s.body === 'm').length, 8)
  assert.equal(PARK_TEMPLATE_SPECS.filter(s => s.body === 'f').length, 8)
  const mobile = PARK_MOBILE_INDEX.map(i => PARK_TEMPLATE_SPECS[i])
  assert.equal(new Set(PARK_MOBILE_INDEX).size, PARK_MOBILE_INDEX.length)
  assert.equal(mobile.filter(s => s.body === 'm').length, 5)
  assert.equal(mobile.filter(s => s.body === 'f').length, 5)
  assert.deepEqual([...new Set(mobile.map(s => s.age))].sort(), ['elder', 'middle', 'student', 'young'])
  assert.deepEqual(PARK_AGE_INDEX, { student: 0, young: 1, middle: 2, elder: 3 })
  for (const s of PARK_TEMPLATE_SPECS) {
    assert.ok(s.skin >= 0 && s.skin <= 4)
    assert.ok(s.hairColor >= 0 && s.hairColor <= 6)
    assert.ok(s.hair.startsWith(s.body + '_'), '发型须匹配体型')
  }
})

test('季节衣橱：夏天有短裤 / 半裙 / 帽 / 包轮廓，冬天无短裤；老人不穿短裤半裙；移动档两季都有裙和帽包', () => {
  const kinds = season => PARK_TEMPLATE_SPECS.map(s => parkFitOf(s, season))
  const short = kinds('short')
  const outer = kinds('outer')
  assert.ok(short.filter(f => f.kind === 1).length >= 4, '夏天至少 4 套短裤 / 五分裤')
  assert.ok(short.filter(f => f.kind === 2).length >= 3, '夏天至少 3 套半裙')
  assert.ok(short.filter(f => f.acc & 1).length >= 4, '夏天至少 4 套戴帽')
  assert.equal(outer.filter(f => f.kind === 1).length, 0, '冬天不穿短裤')
  for (const season of ['short', 'long', 'outer']) {
    PARK_TEMPLATE_SPECS.forEach((s, i) => {
      const f = parkFitOf(s, season)
      if (s.age === 'elder') assert.equal(f.kind, 0, `老人模板 ${i} ${season} 应穿长裤`)
      if (s.body === 'm') assert.notEqual(f.kind, 2, '男装无半裙')
      for (const [slot, id] of Object.entries(f.wear)) assert.ok(id.startsWith(`${slot}_`), `模板 ${i} ${season} ${slot}=${id} 槽位前缀`)
    })
    const mob = PARK_MOBILE_INDEX.map(i => parkFitOf(PARK_TEMPLATE_SPECS[i], season))
    assert.ok(mob.some(f => f.acc & 1) && mob.some(f => f.acc & 2), `移动档 ${season} 帽包都有`)
  }
  assert.ok(PARK_MOBILE_INDEX.some(i => parkFitOf(PARK_TEMPLATE_SPECS[i], 'short').kind === 2), '移动档夏天有半裙')
  assert.ok(PARK_MOBILE_INDEX.some(i => parkFitOf(PARK_TEMPLATE_SPECS[i], 'short').kind === 1), '移动档夏天有短裤')
})

test('CAM_CLEAR_NPC_GLSL：无相机→玩家遮挡视锥，只留 0.20–0.55 m 近裁让镜；withCamClear npc 缓存键独立', () => {
  assert.ok(CAM_CLEAR_NPC_GLSL.includes('smoothstep( 0.20, 0.55, depth )'), '近裁让镜应收窄到 0.55 m')
  for (const cone of ['axis', 'perp', 'uMldClearP.x', 'uMldClearP.z', 'max( a, c )']) {
    assert.ok(!CAM_CLEAR_NPC_GLSL.includes(cone), `NPC 片元不得含玩家视锥逻辑（${cone}）`)
  }
  assert.ok(CAM_CLEAR_GLSL.includes('axis') && CAM_CLEAR_GLSL.includes('max( a, c )'), '基线片元视锥应仍在（零变化对照）')
  assert.ok(CAM_CLEAR_NPC_GLSL.includes('mldClearCut') && CAM_CLEAR_NPC_GLSL.includes('mldBayer4'))
  const plain = withCamClear(new THREE.MeshBasicMaterial())
  const npc = withCamClear(new THREE.MeshBasicMaterial(), { npc: true })
  assert.ok(plain.customProgramCacheKey().endsWith('|mldclr'))
  assert.ok(npc.customProgramCacheKey().endsWith('|mldclrnpc'), 'npc 模式程序缓存键须独立')
})