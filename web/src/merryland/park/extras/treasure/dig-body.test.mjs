// 寻宝 V2-DIG 弯腰下蹲 + 真身骨链 + 近模握铲单测（Node 直接运行，零 DOM / 零墙钟）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {
  BAKED_ROT_MAX,
  BAKED_SWING_MAX,
  BAKED_YAW_MAX,
  BEND_CROUCH_MAX,
  BEND_CROUCH_MIN,
  BEND_PITCH_MAX,
  BEND_PITCH_MIN,
  BEND_TWIST_MAX,
  LEFT_FAR,
  LEFT_NEAR,
  applyDigBody,
  bakedArmsOf,
  createBoneLease,
  digBend,
  glolRigOf,
  gripBaked,
  gripShovel,
  gripShovelWithBody,
  limbRotate,
  palmOf,
} from './arm-ik.ts'
import { STROKE_S, shovelDig } from './shovel.ts'

const _te = new THREE.Euler()
const _tq = new THREE.Quaternion()
const _tp = new THREE.Vector3()
const _ts = new THREE.Vector3()

/** 同 kit.ts T(x, y, z, ry, rx, rz, sx, sy, sz)。 */
function T(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _te.set(rx, ry, rz, 'YXZ')
  _tq.setFromEuler(_te)
  return new THREE.Matrix4().compose(_tp.set(x, y, z), _tq, _ts.set(sx, sy, sz))
}

/** 同 view.ts 拼铲子世界矩阵。 */
function shovelMatrix(fx, fy, fz, h, q) {
  return T(fx, fy, fz, h).multiply(T(-q.right, q.up, q.fwd, -q.twist, -q.tilt, q.flick, q.s, q.s, q.s))
}

/** 点 p 到直线（过 o、单位方向 d）的距离。 */
function lineDist(p, o, d) {
  const v = p.clone().sub(o)
  return v.sub(d.clone().multiplyScalar(v.dot(d))).length()
}

/** 造假 GLOL 骨架（带 Armature rotation.y = π 翻转；翻转下 +x 本地即人物右侧 −x）。 */
function makeGlolSkeleton({ heading = 0.7, pos = [2, 1.2, -3], dropHandL = false } = {}) {
  const root = new THREE.Group()
  root.position.set(pos[0], pos[1], pos[2])
  root.rotation.y = heading

  const armature = new THREE.Object3D()
  armature.name = 'Armature'
  armature.rotation.y = Math.PI
  root.add(armature)

  const pelvis = new THREE.Object3D()
  pelvis.name = 'pelvis'
  pelvis.position.set(0, 0.95, 0)
  armature.add(pelvis)

  const spine01 = new THREE.Object3D()
  spine01.name = 'spine_01'
  spine01.position.set(0, 0.2, 0)
  pelvis.add(spine01)

  const spine02 = new THREE.Object3D()
  spine02.name = 'spine_02'
  spine02.position.set(0, 0.15, 0)
  spine01.add(spine02)

  // Armature 绕 y 转 π：本地 +x = 人物右（−x），本地 −x = 人物左（+x）
  const addArm = (suffix, localX, skipHand) => {
    const upper = new THREE.Object3D()
    upper.name = `upperarm_${suffix}`
    upper.position.set(localX, 0.05, 0)
    const lower = new THREE.Object3D()
    lower.name = `lowerarm_${suffix}`
    lower.position.set(0, -0.28, 0)
    upper.add(lower)
    if (!skipHand) {
      const hand = new THREE.Object3D()
      hand.name = `hand_${suffix}`
      hand.position.set(0, -0.26, 0)
      const tip = new THREE.Object3D()
      tip.name = `middle_01_${suffix}`
      tip.position.set(0, -0.1, 0)
      lower.add(hand)
      hand.add(tip)
    }
    spine02.add(upper)
  }
  addArm('r', 0.2, false)
  addArm('l', -0.2, dropHandL)

  const addLeg = (suffix, localX) => {
    const thigh = new THREE.Object3D()
    thigh.name = `thigh_${suffix}`
    thigh.position.set(localX, 0, 0)
    const calf = new THREE.Object3D()
    calf.name = `calf_${suffix}`
    calf.position.set(0, -0.45, 0)
    const foot = new THREE.Object3D()
    foot.name = `foot_${suffix}`
    foot.position.set(0, -0.45, 0)
    pelvis.add(thigh)
    thigh.add(calf)
    calf.add(foot)
  }
  addLeg('r', 0.1)
  addLeg('l', -0.1)

  root.updateMatrixWorld(true)
  return { root, pelvis, spine02 }
}

test('1. digBend：挖掘下探段单调不减、抬起段单调不增、全程不越界、w=0 严零且复用 out', () => {
  const dur = 0.9
  const out = { pitch: 1, crouch: 1, twist: 1 }

  // 第一下 s: 0 → 0.34（t: 0 → 0.34·0.45）细分 40 步：pitch、crouch 单调不减
  let prevP = -Infinity
  let prevC = -Infinity
  for (let i = 0; i <= 40; i++) {
    const t = (0.34 * STROKE_S * i) / 40
    const q = shovelDig(t, dur)
    const ret = digBend(q.up, q.twist, q.s, out)
    assert.strictEqual(ret, out, '应复用并返回传入的 out')
    assert.ok(out.pitch >= prevP - 1e-12, `0→0.34 pitch 单调不减 step=${i}`)
    assert.ok(out.crouch >= prevC - 1e-12, `0→0.34 crouch 单调不减 step=${i}`)
    prevP = out.pitch
    prevC = out.crouch
  }
  assert.ok(Math.abs(out.pitch - BEND_PITCH_MAX) < 1e-6, '最深处 pitch 达最大值')
  assert.ok(Math.abs(out.crouch - BEND_CROUCH_MAX) < 1e-6, '最深处 crouch 达最大值')

  // 第一下 s: 0.34 → 0.6 细分 40 步：pitch、crouch 单调不增
  prevP = Infinity
  prevC = Infinity
  for (let i = 0; i <= 40; i++) {
    const s = 0.34 + ((0.6 - 0.34) * i) / 40
    const q = shovelDig(s * STROKE_S, dur)
    digBend(q.up, q.twist, q.s, out)
    assert.ok(out.pitch <= prevP + 1e-12, `0.34→0.6 pitch 单调不增 step=${i}`)
    assert.ok(out.crouch <= prevC + 1e-12, `0.34→0.6 crouch 单调不增 step=${i}`)
    prevP = out.pitch
    prevC = out.crouch
  }
  assert.ok(Math.abs(out.pitch - BEND_PITCH_MIN) < 1e-6)
  assert.ok(Math.abs(out.crouch - BEND_CROUCH_MIN) < 1e-6)

  // 全程 t: 0..0.9 细分 200 步：各项范围
  for (let i = 0; i <= 200; i++) {
    const q = shovelDig((dur * i) / 200, dur)
    digBend(q.up, q.twist, q.s, out)
    assert.ok(out.pitch >= 0 && out.pitch <= BEND_PITCH_MAX + 1e-12)
    assert.ok(out.crouch >= 0 && out.crouch <= BEND_CROUCH_MAX + 1e-12)
    assert.ok(Math.abs(out.twist) <= BEND_TWIST_MAX + 1e-12)
  }

  // w = 0 时三项严格为 0
  const r0 = digBend(0.66, 0.62, 0, out)
  assert.strictEqual(r0, out)
  assert.strictEqual(out.pitch, 0)
  assert.strictEqual(out.crouch, 0)
  assert.strictEqual(out.twist, 0)
})

test('2. applyDigBody + createBoneLease：骨盆下蹲、胸口前移、两脚贴地保朝向、restore 完整还原', () => {
  const heading = 0.7
  const pos = [2, 1.2, -3]
  const { root, pelvis, spine02 } = makeGlolSkeleton({ heading, pos })
  const rig = glolRigOf(root)
  assert.ok(rig && rig.torso)

  const fw = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading))
  const rt = new THREE.Vector3(-Math.cos(heading), 0, Math.sin(heading))
  const rootPos = root.getWorldPosition(new THREE.Vector3())

  // 核对 Armature 翻转后右掌心仍在人物右侧
  const palmR = palmOf(rig.arms.right, new THREE.Vector3())
  assert.ok(palmR.clone().sub(rootPos).dot(rt) > 0.15, '右掌心应在人物右侧')

  const lease = createBoneLease()
  const rest = rig.bones.map(b => ({ b, p: b.position.clone(), q: b.quaternion.clone() }))
  for (const b of rig.bones) lease.lend(b)
  assert.strictEqual(lease.size, rig.bones.length)

  const pelvis0 = pelvis.getWorldPosition(new THREE.Vector3())
  const spine0 = spine02.getWorldPosition(new THREE.Vector3())
  const feet0 = rig.torso.legs.map(leg => ({
    p: leg.foot.getWorldPosition(new THREE.Vector3()),
    q: leg.foot.getWorldQuaternion(new THREE.Quaternion()),
  }))

  applyDigBody(rig.torso, heading, { pitch: 0.45, crouch: 0.1, twist: 0.15 })

  const pelvis1 = pelvis.getWorldPosition(new THREE.Vector3())
  const spine1 = spine02.getWorldPosition(new THREE.Vector3())
  assert.ok(Math.abs(pelvis0.y - pelvis1.y - 0.1) <= 0.002, `骨盆世界 y 下降应为 0.1±0.002，实测 ${pelvis0.y - pelvis1.y}`)
  const fwdMove = spine1.clone().sub(spine0).dot(fw)
  assert.ok(fwdMove > 0.05, `胸口往 fw 前移应 > 0.05，实测 ${fwdMove}`)

  for (let i = 0; i < rig.torso.legs.length; i++) {
    const leg = rig.torso.legs[i]
    const fp = leg.foot.getWorldPosition(new THREE.Vector3())
    const fq = leg.foot.getWorldQuaternion(new THREE.Quaternion())
    assert.ok(fp.distanceTo(feet0[i].p) < 0.002, `脚 ${i} 世界位变化应 < 0.002，实测 ${fp.distanceTo(feet0[i].p)}`)
    assert.ok(fq.dot(feet0[i].q) > 1 - 1e-6, `脚 ${i} 世界朝向 dot 应 > 1 - 1e-6，实测 ${fq.dot(feet0[i].q)}`)
    // 膝往前弯
    const hipW = leg.upper.getWorldPosition(new THREE.Vector3())
    const kneeW = leg.lower.getWorldPosition(new THREE.Vector3())
    assert.ok(kneeW.sub(hipW).dot(fw) > 0.05, `膝 ${i} 应往前弯`)
  }

  lease.restore()
  assert.strictEqual(lease.size, 0, 'restore 后 lease.size 归 0')
  for (const { b, p, q } of rest) {
    assert.ok(b.position.distanceTo(p) < 1e-9, `${b.name} position 还原差 ${b.position.distanceTo(p)}`)
    assert.ok(Math.abs(b.quaternion.dot(q)) > 1 - 1e-12, `${b.name} quaternion 还原 dot ${b.quaternion.dot(q)}`)
  }
})

test('3. 方块小人（legs = []）：applyDigBody 不下蹲，只前倾', () => {
  const heading = 0.5
  const root = new THREE.Group()
  root.position.set(1, 0, 2)
  root.rotation.y = heading
  const body = new THREE.Object3D()
  body.position.set(0, 0.9, 0)
  const head = new THREE.Object3D()
  head.position.set(0, 0.5, 0)
  root.add(body)
  body.add(head)
  root.updateMatrixWorld(true)

  const body0 = body.getWorldPosition(new THREE.Vector3())
  const head0 = head.getWorldPosition(new THREE.Vector3())
  const fw = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading))

  applyDigBody({ root: body, spine: null, legs: [] }, heading, { pitch: 0.45, crouch: 0.12, twist: 0.1 })

  const body1 = body.getWorldPosition(new THREE.Vector3())
  const head1 = head.getWorldPosition(new THREE.Vector3())
  assert.ok(Math.abs(body1.y - body0.y) < 1e-9, '没腿链时不下蹲，root 世界 y 不变')
  assert.ok(head1.clone().sub(head0).dot(fw) > 0.15, '上身应绕左轴前倾')
})

test('4. gripShovelWithBody：铲进去最深那刻弯腰版 shift 更小，且握点紧贴杆轴', () => {
  const heading = 0.7
  const pos = [2, 1.2, -3]
  const handleY = 0.255
  const q = shovelDig(0.34 * STROKE_S, 0.9)
  const bend = digBend(q.up, q.twist, q.s, { pitch: 0, crouch: 0, twist: 0 })

  const sBend = makeGlolSkeleton({ heading, pos })
  const rigBend = glolRigOf(sBend.root)
  assert.ok(rigBend && rigBend.torso)
  const mBend = shovelMatrix(pos[0], pos[1], pos[2], heading, q)
  const shiftBend = gripShovelWithBody(rigBend.arms, rigBend.torso, heading, mBend, handleY, q.s, bend)

  const sPlain = makeGlolSkeleton({ heading, pos })
  const rigPlain = glolRigOf(sPlain.root)
  assert.ok(rigPlain)
  const mPlain = shovelMatrix(pos[0], pos[1], pos[2], heading, q)
  const shiftPlain = gripShovel(rigPlain.arms, heading, mPlain, handleY, q.s)

  assert.ok(shiftBend < shiftPlain, `弯腰版 shift(${shiftBend}) 应小于不弯腰版(${shiftPlain})`)

  const rodOf = m => ({
    o: new THREE.Vector3().setFromMatrixPosition(m),
    d: new THREE.Vector3().setFromMatrixColumn(m, 1).normalize(),
  })
  const rodBend = rodOf(mBend)
  const rodPlain = rodOf(mPlain)

  const rBendDist = lineDist(palmOf(rigBend.arms.right, new THREE.Vector3()), rodBend.o, rodBend.d)
  const lBendDist = lineDist(palmOf(rigBend.arms.left, new THREE.Vector3()), rodBend.o, rodBend.d)
  const rPlainDist = lineDist(palmOf(rigPlain.arms.right, new THREE.Vector3()), rodPlain.o, rodPlain.d)
  const lPlainDist = lineDist(palmOf(rigPlain.arms.left, new THREE.Vector3()), rodPlain.o, rodPlain.d)

  assert.ok(rBendDist < 0.003, `弯腰版右掌心离杆轴应 < 0.003，实测 ${rBendDist}`)
  assert.ok(lBendDist < 0.006, `弯腰版左掌心离杆轴应 < 0.006，实测 ${lBendDist}`)
  assert.ok(rPlainDist < 0.003, `不弯腰版右掌心离杆轴应 < 0.003，实测 ${rPlainDist}`)
  // 不弯腰在最深点左臂物理略短于横把距离（仍在 LEFT_NEAR 容差内），弯腰后左手可贴到 < 0.006
  assert.ok(lPlainDist < LEFT_NEAR && lBendDist < lPlainDist, `弯腰应显著拉近左掌心与杆轴(${lBendDist} vs ${lPlainDist})`)
})

test('5. glolRigOf：识别假骨架、WeakMap 缓存同一对象、bones 含 pelvis、缺 hand_l 返回 null', () => {
  const { root, pelvis } = makeGlolSkeleton()
  const r1 = glolRigOf(root)
  const r2 = glolRigOf(root)
  assert.ok(r1 !== null)
  assert.strictEqual(r1, r2, '第二次调用应命中缓存返回同一对象')
  assert.ok(r1.bones.includes(pelvis), 'bones 应包含 pelvis')
  assert.strictEqual(r1.arms.right.reach, 0)
  assert.strictEqual(r1.arms.left.reach, 0)
  assert.strictEqual(r1.torso?.legs.length, 2)

  const broken = makeGlolSkeleton({ dropHandL: true })
  assert.strictEqual(glolRigOf(broken.root), null, '缺 hand_l 应返回 null')
  assert.strictEqual(glolRigOf(broken.root), null, '缓存 null 第二次仍返回 null')
})

test('6. gripBaked + bakedArmsOf：右臂前摆减 shift、右掌心贴杆、杆向不变、左手镜像一致、坐姿保护、w=0 不动、缓存命中', () => {
  // 假近模：身体肢码 0，右臂肢码 3 枢轴 (-0.2, 1.35, 0) 垂到 y=0.75，左臂肢码 4 枢轴 (0.2, 1.35, 0) 垂到 y=0.75
  const verts = []
  const limbs = []
  const pushV = (x, y, z, px, py, pz, code) => {
    verts.push(x, y, z)
    limbs.push(px, py, pz, 1 + 10 * code)
  }
  pushV(0, 0, 0, 0, 0, 0, 0)
  pushV(0, 1.5, 0, 0, 0, 0, 0)
  for (const [sx, code] of [
    [-0.2, 3],
    [0.2, 4],
  ]) {
    pushV(sx, 1.35, 0, sx, 1.35, 0, code)
    pushV(sx, 1.05, 0, sx, 1.35, 0, code)
    pushV(sx, 0.81, 0, sx, 1.35, 0, code)
    pushV(sx, 0.81, 0, sx, 1.35, 0, code)
    pushV(sx, 0.81, 0, sx, 1.35, 0, code)
    pushV(sx, 0.75, 0, sx, 1.35, 0, code)
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geo.setAttribute('aLimb', new THREE.Float32BufferAttribute(limbs, 4))

  // (e) bakedArmsOf 同一几何缓存命中
  const ba1 = bakedArmsOf(geo)
  const ba2 = bakedArmsOf(geo)
  assert.ok(ba1 !== null)
  assert.strictEqual(ba1, ba2, 'bakedArmsOf 同一几何第二次应返回同一对象')

  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), 4)
  const gait = new THREE.InstancedBufferAttribute(new Float32Array(16), 4)
  const idx = 2
  const pos = [3, 0.5, -1]
  const yaw = 0.8
  const scale = 0.95
  const instM = new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(scale, scale, scale),
  )
  mesh.setMatrixAt(idx, instM)
  mesh.updateMatrixWorld(true)

  const handleY = 0.255
  const out = { shift: 0, lgap: 0, raise: 0, swing: 0, rot: 0, yaw: 0 }
  const phases = [
    { name: '端着', t: STROKE_S, mustReach: true },
    { name: '最深', t: 0.34 * STROKE_S, mustReach: false },
    { name: '甩沙', t: 0.78 * STROKE_S, mustReach: false },
  ]

  for (const ph of phases) {
    // 人群每帧先整格重写 aGait（站着挖 = 0），gripBaked 在其后覆写
    gait.setXYZW(idx, 0, 0, 0, 0)
    const q = shovelDig(ph.t, 0.9)
    const m = shovelMatrix(pos[0], pos[1], pos[2], yaw, q)
    const dirBefore = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize()

    gripBaked(mesh, gait, idx, m, handleY, q.s, out)

    // sw 写入范围与 gait.x/y 同步
    assert.ok(out.swing >= 0 && out.swing <= BAKED_SWING_MAX + 1e-9, `${ph.name}：out.swing 应在 [0, BAKED_SWING_MAX]，实测 ${out.swing}`)
    assert.ok(Math.abs(gait.getX(idx) - Math.PI / 2) < 1e-6, `${ph.name}：gait.x 应为 π/2，实测 ${gait.getX(idx)}`)
    assert.ok(Math.abs(gait.getY(idx) - out.swing) < 1e-6, `${ph.name}：gait.y 应等于 out.swing，实测 ${gait.getY(idx)} vs ${out.swing}`)

    const rodO = new THREE.Vector3().setFromMatrixPosition(m)
    const colY = new THREE.Vector3().setFromMatrixColumn(m, 1)
    const sc = colY.length()
    const dirAfter = colY.clone().divideScalar(sc)
    const sw = Math.max(gait.getY(idx), 0) * Math.sin(gait.getX(idx))

    // (a) 右掌心离杆轴 < 0.001
    const rPalmW = ba1.palmR.clone().sub(ba1.pivotR)
    limbRotate(rPalmW, -0.8 * sw, 0)
    rPalmW.add(ba1.pivotR).applyMatrix4(instM)
    const rDist = lineDist(rPalmW, rodO, dirAfter)
    assert.ok(rDist < 0.001, `${ph.name}：右掌心离杆轴应 < 0.001，实测 ${rDist}`)

    // 核心断言（改前失败）：假模型「端着」改前 sw=0 时 shift≈0.349m，改后 sw=0.5 前摆 0.4rad 使 shift≈0.143m
    if (ph.name === '端着') {
      assert.ok(out.shift < 0.25, `端着：右臂前摆后 out.shift 应 < 0.25，实测 ${out.shift}`)
      assert.ok(out.swing > 0.1, `端着：右臂前摆 out.swing 应 > 0.1，实测 ${out.swing}`)
    }

    // (b) 未传 face，杆向只因绕右握点转而变
    const rodAng = dirBefore.angleTo(dirAfter)
    assert.ok(rodAng <= BAKED_ROT_MAX + 1e-6, `${ph.name}：杆转角应 ≤ BAKED_ROT_MAX，实测 ${rodAng}`)
    assert.ok(Math.abs(rodAng - out.rot) < 1e-6, `${ph.name}：杆转角应与 out.rot 一致，实测 ${rodAng} vs ${out.rot}`)
    assert.strictEqual(out.yaw, 0, `${ph.name}：未传 face 时 out.yaw 应为 0，实测 ${out.yaw}`)

    // (c) 左掌心镜像与 out.lgap 一致；全握段因杆上 0.025m 步长采样量化上限 ≤ 0.0125m（端着 sw=0.5 实测 ≈ 0.006m）
    const lPalmW = ba1.palmL.clone().sub(ba1.pivotL)
    limbRotate(lPalmW, 0.8 * sw + gait.getZ(idx), gait.getW(idx))
    lPalmW.add(ba1.pivotL).applyMatrix4(instM)
    const lDist = lineDist(lPalmW, rodO, dirAfter)
    assert.ok(Math.abs(lDist - out.lgap) < 1e-6, `${ph.name}：out.lgap 应与镜像一致`)

    const lPivotW = ba1.pivotL.clone().applyMatrix4(instM)
    const reachLW = ba1.reachL * scale
    const ry = Math.max(-0.3, Math.min(0.15, rPalmW.clone().sub(rodO).dot(dirAfter) / sc))
    const lo = ry + 0.15
    let minDiff = Infinity
    if (lo <= handleY + 1e-6) {
      for (let y = lo; y <= handleY + 1e-6; y += 0.025) {
        const cy = Math.min(y, handleY)
        const d = Math.abs(rodO.clone().addScaledVector(dirAfter, cy * sc).distanceTo(lPivotW) - reachLW)
        if (d < minDiff) minDiff = d
      }
    }
    const dEnd = Math.abs(rodO.clone().addScaledVector(dirAfter, handleY * sc).distanceTo(lPivotW) - reachLW)
    if (dEnd < minDiff) minDiff = dEnd
    if (ph.mustReach) {
      assert.ok(out.raise > 0 && lDist < 0.01, `${ph.name}：左手必须够得着且离杆 < 0.01，实测 raise=${out.raise} lDist=${lDist}`)
    } else if (minDiff <= LEFT_NEAR) {
      assert.ok(lDist < 0.01, `${ph.name}：左手全握离杆应 < 0.01，实测 lDist=${lDist}`)
    } else if (minDiff >= LEFT_FAR) {
      assert.strictEqual(out.raise, 0, `${ph.name}：左手够不着应不抬，实测 raise=${out.raise}`)
    } else {
      assert.ok(out.raise > 0, `${ph.name}：左手过渡带应有部分抬臂，实测 raise=${out.raise} minDiff=${minDiff}`)
    }
  }

  // (f) 坐姿保护：gait.y < -0.5 时 w = 1 也不改矩阵与 gait，out 全 0
  gait.setXYZW(idx, 0, -1, 0, 0)
  const qSit = shovelDig(STROKE_S, 0.9)
  const mSit = shovelMatrix(pos[0], pos[1], pos[2], yaw, qSit)
  const mSitSnap = Array.from(mSit.elements)
  const gSitSnap = [gait.getX(idx), gait.getY(idx), gait.getZ(idx), gait.getW(idx)]
  out.shift = 9
  out.lgap = 9
  out.raise = 9
  out.swing = 9
  out.rot = 9
  out.yaw = 9
  gripBaked(mesh, gait, idx, mSit, handleY, 1, out)
  assert.deepStrictEqual(Array.from(mSit.elements), mSitSnap, '坐姿时矩阵不变')
  assert.deepStrictEqual([gait.getX(idx), gait.getY(idx), gait.getZ(idx), gait.getW(idx)], gSitSnap, '坐姿时 gait 不变')
  assert.strictEqual(out.shift, 0)
  assert.strictEqual(out.lgap, 0)
  assert.strictEqual(out.raise, 0)
  assert.strictEqual(out.swing, 0)
  assert.strictEqual(out.rot, 0)
  assert.strictEqual(out.yaw, 0)

  // (d) w = 0 时 M 与 gait 全不变，out 全 0
  gait.setXYZW(idx, 1.1, 0.5, 0.25, -0.15)
  const q0 = shovelDig(STROKE_S, 0.9)
  const m0 = shovelMatrix(pos[0], pos[1], pos[2], yaw, q0)
  const mSnap = Array.from(m0.elements)
  const gSnap = [gait.getX(idx), gait.getY(idx), gait.getZ(idx), gait.getW(idx)]
  out.shift = 9
  out.lgap = 9
  out.raise = 9
  out.swing = 9
  out.rot = 9
  out.yaw = 9
  gripBaked(mesh, gait, idx, m0, handleY, 0, out)
  assert.deepStrictEqual(Array.from(m0.elements), mSnap, 'w = 0 时矩阵不变')
  assert.deepStrictEqual([gait.getX(idx), gait.getY(idx), gait.getZ(idx), gait.getW(idx)], gSnap, 'w = 0 时 gait 不变')
  assert.strictEqual(out.shift, 0)
  assert.strictEqual(out.lgap, 0)
  assert.strictEqual(out.raise, 0)
  assert.strictEqual(out.swing, 0)
  assert.strictEqual(out.rot, 0)
  assert.strictEqual(out.yaw, 0)
})

test('7. gripBaked v3：类真人近模在朝向差 ±0.1、缩放 0.9/1.04、全程多相位下左掌心离杆 ≤ 0.05；腿摆 ≤ 0.25；转角 ≤ BAKED_ROT_MAX', () => {
  const verts = []
  const limbs = []
  const pushV = (x, y, z, px, py, pz, code) => {
    verts.push(x, y, z)
    limbs.push(px, py, pz, 1 + 10 * code)
  }
  pushV(0, 0, 0, 0, 0, 0, 0)
  pushV(0, 0.8, 0, 0, 0, 0, 0)
  pushV(0, 1.5, 0, 0, 0, 0, 0)
  // 右臂（码 3）与左臂（码 4）：沿直线垂到掌心，u = 0.96/1/1.04 三点 y ≤ minY + 0.07 且平均即掌心
  const armSpecs = [
    [[-0.17, 1.4, -0.05], [-0.233, 0.76, 0.045], 3],
    [[0.164, 1.4, -0.056], [0.233, 0.76, 0.036], 4],
  ]
  for (const [[px, py, pz], [hx, hy, hz], code] of armSpecs) {
    for (const u of [0, 0.5, 0.96, 1, 1.04]) {
      pushV(px + (hx - px) * u, py + (hy - py) * u, pz + (hz - pz) * u, px, py, pz, code)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geo.setAttribute('aLimb', new THREE.Float32BufferAttribute(limbs, 4))
  const ba = bakedArmsOf(geo)
  assert.ok(ba !== null)

  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), 4)
  const gait = new THREE.InstancedBufferAttribute(new Float32Array(16), 4)
  const idx = 1
  const face = 0.6
  const handleY = 0.255
  const out = { shift: 0, lgap: 0, raise: 0, swing: 0, rot: 0, yaw: 0 }
  const yAxis = new THREE.Vector3(0, 1, 0)

  for (const dy of [-0.1, 0, 0.1]) {
    for (const scale of [0.9, 1.04]) {
      const instM = new THREE.Matrix4().compose(
        new THREE.Vector3(3, 0.2, -2),
        new THREE.Quaternion().setFromAxisAngle(yAxis, face + dy),
        new THREE.Vector3(scale, scale, scale),
      )
      mesh.setMatrixAt(idx, instM)
      mesh.updateMatrixWorld(true)

      for (let step = 0; step <= 20; step++) {
        const t = ((40 + step * 5) / 100) * STROKE_S
        gait.setXYZW(idx, 0, 0, 0, 0)
        const q = shovelDig(t, 0.9)
        const m = shovelMatrix(3, 0.2, -2, face, q)

        gripBaked(mesh, gait, idx, m, handleY, q.s, out, face)

        const rodO = new THREE.Vector3().setFromMatrixPosition(m)
        const dir = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize()
        const sw = gait.getY(idx) * Math.sin(gait.getX(idx))

        const rPalmW = ba.palmR.clone().sub(ba.pivotR)
        limbRotate(rPalmW, -0.8 * sw, 0)
        rPalmW.add(ba.pivotR).applyMatrix4(instM)
        const rDist = lineDist(rPalmW, rodO, dir)

        const lPalmW = ba.palmL.clone().sub(ba.pivotL)
        limbRotate(lPalmW, 0.8 * sw + gait.getZ(idx), gait.getW(idx))
        lPalmW.add(ba.pivotL).applyMatrix4(instM)
        const lDist = lineDist(lPalmW, rodO, dir)

        const tag = `dy=${dy} scale=${scale} t=${t.toFixed(3)}`
        assert.ok(rDist < 0.002, `${tag}：右掌心离杆应 < 0.002，实测 rDist=${rDist}`)
        assert.ok(lDist <= 0.05, `${tag}：左掌心离杆应 ≤ 0.05，实测 lDist=${lDist}`)
        assert.ok(sw >= -1e-9 && sw <= 0.25 + 1e-9, `${tag}：腿摆 sw 应 ≤ 0.25，实测 ${sw}`)
        assert.strictEqual(typeof BAKED_ROT_MAX, 'number', '应导出常量 BAKED_ROT_MAX')
        assert.strictEqual(typeof BAKED_YAW_MAX, 'number', '应导出常量 BAKED_YAW_MAX')
        assert.ok(Number.isFinite(out.rot) && out.rot >= 0 && out.rot <= BAKED_ROT_MAX + 1e-9, `${tag}：out.rot 应 ≤ BAKED_ROT_MAX，实测 ${out.rot}`)
        assert.ok(Number.isFinite(out.yaw) && Math.abs(out.yaw) <= BAKED_YAW_MAX + 1e-9, `${tag}：|out.yaw| 应 ≤ BAKED_YAW_MAX，实测 ${out.yaw}`)
      }
    }
  }

  // 腿 ±sw，两脚前后距 ≈ 2·0.8·sin(sw)，0.25 → 0.40 m，0.5 → 0.77 m 像迈大步
  assert.ok(BAKED_SWING_MAX <= 0.25, `BAKED_SWING_MAX 应 ≤ 0.25，实测 ${BAKED_SWING_MAX}`)
})
