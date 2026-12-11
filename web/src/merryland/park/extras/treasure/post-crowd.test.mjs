/**
 * 寻宝 NPC 握铲帧序（step 还原 → crowd.step → postCrowd 借骨握铲）纯逻辑单测。
 * 改前失败说明：改前 mods/host.ts 没有 postCrowd 转发，且 arm-ik.ts 没有 createBoneLease / digBend / glolRigOf / gripShovelWithBody 导出，
 * 因而本测试无法导入运行；且若只在 step 里改 NPC 骨骼，随后 crowd.step 的 mixer.update 会把握铲姿态冲回 rest。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as THREE from 'three'
import { createModHost } from '../../mods/host.ts'
import { createBoneLease, digBend, glolRigOf, gripShovelWithBody, palmOf } from './arm-ik.ts'
import { shovelDig } from './shovel.ts'

const FOOT_X = 2
const FOOT_Y = 1.2
const FOOT_Z = -3
const YAW = 0.85
const HANDLE_Y = 0.255

const T = (x, y, z, ry = 0, rx = 0, rz = 0) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(1, 1, 1),
  )

const _v = new THREE.Vector3()
const _o = new THREE.Vector3()
const _ax = new THREE.Vector3()
const _hd = new THREE.Vector3()

function gapOf(chain, m) {
  _o.setFromMatrixPosition(m)
  _ax.setFromMatrixColumn(m, 1).normalize()
  palmOf(chain, _v).sub(_o)
  return _v.addScaledVector(_ax, -_v.dot(_ax)).length()
}

function headingOf(inst) {
  const slot = inst.parent ?? inst
  slot.updateWorldMatrix(true, false)
  _hd.setFromMatrixColumn(slot.matrixWorld, 2)
  return Math.atan2(_hd.x, _hd.z)
}

function quatDist(a, b) {
  const s = a.dot(b) < 0 ? -1 : 1
  return Math.hypot(a.x - s * b.x, a.y - s * b.y, a.z - s * b.z, a.w - s * b.w)
}

function makeMockGlol() {
  const slot = new THREE.Group()
  slot.name = 'slot'
  slot.position.set(FOOT_X, FOOT_Y, FOOT_Z)
  slot.rotation.y = YAW

  const armature = new THREE.Group()
  armature.name = 'Armature'
  armature.rotation.y = Math.PI
  slot.add(armature)

  const bones = []
  const bone = (parent, name, x, y, z) => {
    const b = new THREE.Bone()
    b.name = name
    b.position.set(x, y, z)
    parent.add(b)
    bones.push(b)
    return b
  }

  const pelvis = bone(armature, 'pelvis', 0, 0.95, 0)
  const spine = bone(pelvis, 'spine_02', 0, 0.15, 0)

  const arm = (side, sx) => {
    const upper = bone(spine, `upperarm_${side}`, sx * 0.2, 0.3, 0)
    const lower = bone(upper, `lowerarm_${side}`, 0, -0.28, 0)
    const hand = bone(lower, `hand_${side}`, 0, -0.26, 0)
    bone(hand, `middle_01_${side}`, 0, -0.1, 0)
  }
  arm('r', 1)
  arm('l', -1)

  const leg = (side, sx) => {
    const thigh = bone(pelvis, `thigh_${side}`, sx * 0.1, 0, 0)
    const calf = bone(thigh, `calf_${side}`, 0, -0.45, 0)
    bone(calf, `foot_${side}`, 0, -0.45, 0)
  }
  leg('r', 1)
  leg('l', -1)

  const rest = bones.map(b => ({
    pos: b.position.clone(),
    quat: b.quaternion.clone(),
  }))

  slot.updateMatrixWorld(true)
  const restPelvisWorldY = pelvis.getWorldPosition(new THREE.Vector3()).y

  const crowdStep = full => {
    if (!full) return
    for (let i = 0; i < bones.length; i++) {
      bones[i].position.copy(rest[i].pos)
      bones[i].quaternion.copy(rest[i].quat)
    }
    slot.updateMatrixWorld(true)
  }

  return { slot, armature, pelvis, bones, rest, restPelvisWorldY, crowdStep }
}

const DEEP_POSE = shovelDig(0.34 * 0.45, 0.9)
const BASE_SHOVEL = T(FOOT_X, FOOT_Y, FOOT_Z, YAW).multiply(
  T(-0.17, DEEP_POSE.up, DEEP_POSE.fwd, -DEEP_POSE.twist, -DEEP_POSE.tilt, DEEP_POSE.flick),
)

describe('treasure NPC postCrowd frame order', () => {
  it('对照：只在 step 里握铲会被随后的 crowd.step 冲掉', () => {
    const { slot, armature, pelvis, rest, crowdStep } = makeMockGlol()
    const rig = glolRigOf(armature)
    assert.ok(rig, 'glolRigOf 应识别假 GLOL 实例')
    assert.ok(rig.torso, 'glolRigOf 应识别躯干链')

    const lease = createBoneLease()
    const bend = { pitch: 0, crouch: 0, twist: 0 }
    const m = new THREE.Matrix4()

    const host = createModHost({}, [
      {
        id: 'test.step-only',
        mount: () => ({
          step() {
            m.copy(BASE_SHOVEL)
            for (const b of rig.bones) lease.lend(b)
            digBend(DEEP_POSE.up, DEEP_POSE.twist, DEEP_POSE.s, bend)
            gripShovelWithBody(rig.arms, rig.torso, headingOf(armature), m, HANDLE_Y, DEEP_POSE.s, bend)
          },
        }),
      },
    ])

    host.step(0.016, 0, 0)
    crowdStep(true)
    host.postCrowd(0.016, 0, 0)
    slot.updateMatrixWorld(true)

    assert.ok(gapOf(rig.arms.right, m) > 0.1, 'crowd.step 冲掉后右掌心应远离铲杆 (> 0.1 m)')
    assert.ok(pelvis.position.distanceTo(rest[0].pos) < 1e-9, '骨盆 position 应被冲回 rest')
  })

  it('拍板做法：step 开头还原 + postCrowd 握铲，连跑 6 帧隔帧不求值也不累积', () => {
    const { slot, armature, pelvis, bones, restPelvisWorldY, crowdStep } = makeMockGlol()
    const rig = glolRigOf(armature)
    assert.ok(rig)

    const lease = createBoneLease()
    const bend = { pitch: 0, crouch: 0, twist: 0 }
    const m = new THREE.Matrix4()

    const host = createModHost({}, [
      {
        id: 'test.post-crowd',
        mount: () => ({
          step() {
            lease.restore()
          },
          postCrowd() {
            m.copy(BASE_SHOVEL)
            for (const b of rig.bones) lease.lend(b)
            digBend(DEEP_POSE.up, DEEP_POSE.twist, DEEP_POSE.s, bend)
            gripShovelWithBody(rig.arms, rig.torso, headingOf(armature), m, HANDLE_Y, DEEP_POSE.s, bend)
          },
        }),
      },
    ])

    let frame0 = null
    const pyVec = new THREE.Vector3()
    for (let i = 0; i < 6; i++) {
      host.step(0.016, i * 0.016, 0)
      crowdStep(i % 2 === 0)
      host.postCrowd(0.016, i * 0.016, 0)
      slot.updateMatrixWorld(true)

      const rgap = gapOf(rig.arms.right, m)
      const lgap = gapOf(rig.arms.left, m)
      assert.ok(rgap < 0.006, `帧 ${i} 右掌心离杆轴 ${rgap} 应 < 0.006`)
      assert.ok(lgap < 0.006, `帧 ${i} 左掌心离杆轴 ${lgap} 应 < 0.006`)

      const py = pelvis.getWorldPosition(pyVec).y
      assert.ok(restPelvisWorldY - py > 0.05, `帧 ${i} 骨盆下沉 ${restPelvisWorldY - py} 应 > 0.05`)

      if (i === 0) {
        frame0 = bones.map(b => ({ pos: b.position.clone(), quat: b.quaternion.clone() }))
      } else {
        for (let k = 0; k < bones.length; k++) {
          const dp = bones[k].position.distanceTo(frame0[k].pos)
          const dot = Math.abs(bones[k].quaternion.dot(frame0[k].quat))
          assert.ok(dp < 1e-9, `帧 ${i} 骨 ${bones[k].name} position 漂移 ${dp}`)
          assert.ok(dot > 1 - 1e-12, `帧 ${i} 骨 ${bones[k].name} quaternion dot=${dot}`)
        }
      }
    }
  })

  it('收铲：不再握后跑一帧 step → crowdStep(false) → postCrowd，全部骨回到 rest', () => {
    const { slot, armature, pelvis, bones, rest, restPelvisWorldY, crowdStep } = makeMockGlol()
    const rig = glolRigOf(armature)
    assert.ok(rig)

    const lease = createBoneLease()
    const bend = { pitch: 0, crouch: 0, twist: 0 }
    const m = new THREE.Matrix4()
    let gripping = true

    const host = createModHost({}, [
      {
        id: 'test.stow',
        mount: () => ({
          step() {
            lease.restore()
          },
          postCrowd() {
            if (!gripping) return
            m.copy(BASE_SHOVEL)
            for (const b of rig.bones) lease.lend(b)
            digBend(DEEP_POSE.up, DEEP_POSE.twist, DEEP_POSE.s, bend)
            gripShovelWithBody(rig.arms, rig.torso, headingOf(armature), m, HANDLE_Y, DEEP_POSE.s, bend)
          },
        }),
      },
    ])

    // 先握两帧（含隔帧不求值）
    host.step(0.016, 0, 0)
    crowdStep(true)
    host.postCrowd(0.016, 0, 0)
    host.step(0.016, 0.016, 0)
    crowdStep(false)
    host.postCrowd(0.016, 0.016, 0)
    slot.updateMatrixWorld(true)
    assert.ok(restPelvisWorldY - pelvis.getWorldPosition(new THREE.Vector3()).y > 0.05)

    // 收铲：不再握，且 crowdStep(false) 不写回，仅靠 step 里的 lease.restore() 全部复位
    gripping = false
    host.step(0.016, 0.032, 0)
    crowdStep(false)
    host.postCrowd(0.016, 0.032, 0)

    for (let k = 0; k < bones.length; k++) {
      const dp = bones[k].position.distanceTo(rest[k].pos)
      const dq = quatDist(bones[k].quaternion, rest[k].quat)
      assert.ok(dp < 1e-9, `收铲后骨 ${bones[k].name} position 未回 rest: ${dp}`)
      assert.ok(dq < 1e-9, `收铲后骨 ${bones[k].name} quaternion 未回 rest: ${dq}`)
    }
  })
})
