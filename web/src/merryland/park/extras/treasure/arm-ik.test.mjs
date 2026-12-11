// 寻宝 V2 收尾二：握铲 IK（假骨链，不进浏览器）——两骨够得着贴到毫米级、够不着伸直指过去、握铲后两手都在杆上、权重 0 不动。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { LEFT_FAR, armReach, gripShovel, palmOf, reachArm } from './arm-ik.ts'

/** 假人：身体朝 heading 站在原点，肩高 1.35、肩宽 ±0.2（右 = −x 本地），上臂 0.28 / 前臂 0.26 / 腕→指根 0.1 垂下。 */
function rig(heading = 0) {
  const root = new THREE.Group()
  root.rotation.y = heading
  const side = s => {
    const upper = new THREE.Object3D()
    upper.position.set(s * 0.2, 1.35, 0)
    const lower = new THREE.Object3D()
    lower.position.set(0, -0.28, 0)
    const hand = new THREE.Object3D()
    hand.position.set(0, -0.26, 0)
    const tip = new THREE.Object3D()
    tip.position.set(0, -0.1, 0)
    root.add(upper)
    upper.add(lower)
    lower.add(hand)
    hand.add(tip)
    return { upper, lower, hand, tip, reach: 0 }
  }
  const arms = { right: side(-1), left: side(1) }
  root.updateMatrixWorld(true)
  return { root, arms }
}

const quats = arms => [arms.right, arms.left].flatMap(c => [c.upper, c.lower, c.hand].map(o => o.quaternion.clone()))
/** 点到直线（过 o、方向 d 单位）的距离。 */
const lineDist = (p, o, d) => {
  const v = p.clone().sub(o)
  return v.sub(d.clone().multiplyScalar(v.dot(d))).length()
}

test('V2 收尾二 握铲 IK：两骨链够得着时掌心贴到目标 ≤ 2 mm，够不着时伸直指向目标', () => {
  const { arms } = rig()
  const c = arms.right
  const reach = armReach(c)
  assert.ok(Math.abs(reach - (0.28 + 0.26 + 0.06)) < 1e-6, `臂长 = 上臂 + 前臂 + 掌心 ${reach}`)
  const sh = new THREE.Vector3(-0.2, 1.35, 0)
  const out = new THREE.Vector3()
  for (const t of [new THREE.Vector3(-0.25, 1.0, 0.35), new THREE.Vector3(-0.1, 0.9, 0.2), new THREE.Vector3(-0.35, 1.2, 0.4)]) {
    reachArm(c, t, new THREE.Vector3(-0.5, 0.8, -0.3), out)
    assert.ok(out.distanceTo(t) < 0.002, `够得着 ${t.toArray()} 掌心差 ${out.distanceTo(t)}`)
    // 骨长不变（只转不拉）
    assert.ok(Math.abs(c.lower.getWorldPosition(new THREE.Vector3()).distanceTo(sh) - 0.28) < 1e-6)
  }
  const far = new THREE.Vector3(-0.2, 1.35, 2)
  reachArm(c, far, new THREE.Vector3(-0.5, 0.8, -0.3), out)
  const dir = far.clone().sub(sh).normalize()
  assert.ok(out.distanceTo(sh) > reach * 0.97, '够不着：手臂几乎伸直')
  assert.ok(lineDist(out, sh, dir) < 0.02, '够不着：掌心在肩→目标连线上')
  // 肘往 pole 那侧弯：右臂 pole 在外侧（−x）时肘 x < 肩到掌心连线
  reachArm(c, new THREE.Vector3(-0.2, 1.0, 0.3), new THREE.Vector3(-0.8, 1.0, 0), out)
  assert.ok(c.lower.getWorldPosition(new THREE.Vector3()).x < -0.2, '肘弯向外侧')
})

test('V2 收尾二 握铲 IK：方块小人一节手臂整条转过去指着目标', () => {
  const root = new THREE.Group()
  const upper = new THREE.Object3D()
  upper.position.set(-0.265, 1.39, 0)
  root.add(upper)
  root.updateMatrixWorld(true)
  const c = { upper, lower: null, hand: null, tip: null, reach: 0.57 }
  const t = new THREE.Vector3(-0.3, 1.0, 0.45)
  const out = reachArm(c, t, new THREE.Vector3(), new THREE.Vector3())
  const sh = new THREE.Vector3(-0.265, 1.39, 0)
  assert.ok(Math.abs(out.distanceTo(sh) - 0.57) < 1e-6)
  assert.ok(lineDist(out, sh, t.clone().sub(sh).normalize()) < 1e-6)
  assert.ok(palmOf(c, new THREE.Vector3()).distanceTo(out) < 1e-9)
})

test('V2 收尾二 握铲：右手掌心在杆上（够不着就挪铲子），左手在杆上且高于右手；w = 0 骨骼与铲子都不动；双档握把高 / 任意朝向成立', () => {
  for (const heading of [0, 1.1, -2.4]) {
    for (const handleY of [0.255, 0.23]) {
      const { arms } = rig(heading)
      const fw = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading))
      const rt = new THREE.Vector3(-Math.cos(heading), 0, Math.sin(heading))
      // 同 view.ts placeSpade：脚底 → 握点（右 0.17 / 高 / 前）→ 前倾 tilt
      for (const [up, f, tilt] of [[0.95, 0.3, 0.35], [0.66, 0.4, 0.78], [1.02, 0.3, 0.42]]) {
        const base = new THREE.Matrix4().compose(
          new THREE.Vector3().addScaledVector(rt, 0.17).addScaledVector(fw, f).setY(up),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(-tilt, heading, 0, 'YXZ')),
          new THREE.Vector3(1, 1, 1),
        )
        const m0 = base.clone()
        const q0 = quats(arms)
        gripShovel(arms, heading, m0, handleY, 0)
        assert.ok(m0.equals(base), 'w = 0 铲子不动')
        assert.deepEqual(quats(arms).map(q => q.toArray()), q0.map(q => q.toArray()), 'w = 0 骨骼不动')

        const m = base.clone()
        gripShovel(arms, heading, m, handleY, 1)
        const o = new THREE.Vector3().setFromMatrixPosition(m)
        const ax = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize()
        const r = palmOf(arms.right, new THREE.Vector3())
        const l = palmOf(arms.left, new THREE.Vector3())
        assert.ok(lineDist(r, o, ax) < 0.003, `右手在杆上 (${up}, ${f}) 差 ${lineDist(r, o, ax).toFixed(4)}`)
        const ry = r.clone().sub(o).dot(ax)
        const ly = l.clone().sub(o).dot(ax)
        assert.ok(ry > -0.31 && ry < 0.16, `右手在杆段上 ${ry.toFixed(3)}`)
        // 左手：贴杆（≤ 3 mm）且在右手上方；没贴上只能是真够不着（横把到右手上方一拳这段离肩都超过臂长）
        const lsh = arms.left.upper.getWorldPosition(new THREE.Vector3())
        if (lineDist(l, o, ax) < 0.003) assert.ok(ly > ry + 0.1 && ly <= handleY + 0.05, `左手在右手上方 ${ly.toFixed(3)}`)
        else {
          let near = Infinity
          for (let y = handleY; y >= ry + 0.15 - 1e-6; y -= 0.01) near = Math.min(near, lsh.distanceTo(o.clone().addScaledVector(ax, y)))
          assert.ok(near > armReach(arms.left) - 0.01, `左手够得着却没贴杆 ${lineDist(l, o, ax).toFixed(4)}（最近 ${near.toFixed(3)}）`)
        }
        // 挪铲子只平移不转
        const a0 = new THREE.Vector3().setFromMatrixColumn(base, 1).normalize()
        assert.ok(ax.distanceTo(a0) < 1e-9)
        // 下一帧宿主还原：恢复骨骼再握，结果一样（不累积）
        const qs = quats(arms)
        const all = [arms.right, arms.left].flatMap(c => [c.upper, c.lower, c.hand])
        all.forEach((b, i) => b.quaternion.copy(q0[i]))
        const m2 = base.clone()
        gripShovel(arms, heading, m2, handleY, 1)
        assert.ok(quats(arms).every((q, i) => Math.abs(q.dot(qs[i])) > 1 - 1e-9), '同输入同结果')
        all.forEach((b, i) => b.quaternion.copy(q0[i]))
        // 渐入渐出中途（0 < w < 1）：右臂在原姿和满权重姿之间，两头都不是
        gripShovel(arms, heading, base.clone(), handleY, 0.5)
        const qh = quats(arms).slice(0, 3)
        assert.ok(qh.some((q, i) => Math.abs(q.dot(q0[i])) < 1 - 1e-6), 'w = 0.5 右臂已离开原姿')
        assert.ok(qh.some((q, i) => Math.abs(q.dot(qs[i])) < 1 - 1e-6), 'w = 0.5 右臂未到满权重姿')
        all.forEach((b, i) => b.quaternion.copy(q0[i]))
      }
    }
  }
})

test('V2 收尾二 握铲：左手差得远（≥ LEFT_FAR）整条左臂退回动画原姿，不伸直抓空气；右手照握', () => {
  const heading = 0.6
  const { arms } = rig(heading)
  const rt = new THREE.Vector3(-Math.cos(heading), 0, Math.sin(heading))
  // 铲子横在右边一米半、齐肩高：右手伸直够过去（铲子挪到掌心），左手隔着身子差三四十厘米
  const m = new THREE.Matrix4().compose(new THREE.Vector3().addScaledVector(rt, 1.5).setY(1.4), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, heading, 0, 'YXZ')), new THREE.Vector3(1, 1, 1))
  const q0 = quats(arms)
  gripShovel(arms, heading, m, 0.255, 1)
  const q1 = quats(arms)
  const lsh = arms.left.upper.getWorldPosition(new THREE.Vector3())
  const top = new THREE.Vector3().setFromMatrixPosition(m).addScaledVector(new THREE.Vector3().setFromMatrixColumn(m, 1).normalize(), 0.255)
  assert.ok(lsh.distanceTo(top) - armReach(arms.left) > LEFT_FAR, `左手确实差得远 ${(lsh.distanceTo(top) - armReach(arms.left)).toFixed(3)}`)
  assert.ok(q1.slice(3).every((q, i) => Math.abs(q.dot(q0[3 + i])) > 1 - 1e-9), '左臂没动')
  assert.ok(q1.slice(0, 3).some((q, i) => Math.abs(q.dot(q0[i])) < 1 - 1e-6), '右臂照握')
})
