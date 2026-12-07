import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { MLD_PARK_Y } from '../contract.ts'
import { CROWD_PITCH, TriGrid, TriSet, armReach, newArmHit } from './cam-clear.ts'
import { ORBIT_TRAIL, createRideCamera } from './ride-camera.ts'

const camClear = await import('./cam-clear.ts')

const DT = 1 / 60
const wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a))

function requireSwingExports() {
  assert.equal(typeof camClear.newArmSwing, 'function', `cam-clear.ts 应导出 newArmSwing，实际为 ${typeof camClear.newArmSwing}`)
  assert.equal(typeof camClear.armSwingRelease, 'function', `cam-clear.ts 应导出 armSwingRelease，实际为 ${typeof camClear.armSwingRelease}`)
  assert.equal(typeof camClear.armSwingStep, 'function', `cam-clear.ts 应导出 armSwingStep，实际为 ${typeof camClear.armSwingStep}`)
  assert.equal(typeof camClear.armSwingQuery, 'function', `cam-clear.ts 应导出 armSwingQuery，实际为 ${typeof camClear.armSwingQuery}`)
  assert.ok(Array.isArray(camClear.SWING_OFFS), `cam-clear.ts 应导出 SWING_OFFS 数组，实际为 ${typeof camClear.SWING_OFFS}`)
}

function quad(a, b, c, d) {
  return [...a, ...b, ...c, ...a, ...c, ...d]
}

function boxSoup(x0, x1, y0, y1, z0, z1) {
  return [
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]),
    ...quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]),
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    ...quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]),
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
  ]
}

function insideBox(x, y, z, b, pad = 0.05) {
  return (
    x >= b.x0 - pad && x <= b.x1 + pad &&
    y >= b.y0 - pad && y <= b.y1 + pad &&
    z >= b.z0 - pad && z <= b.z1 + pad
  )
}

function mkRig(yaw = 0.25) {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 200)
  const player = { yaw, pitch: 0, cameraFloor: () => -Infinity }
  const cam = createRideCamera(camera, player)
  const eye = new THREE.Vector3(0, 2, 0)
  const dir = new THREE.Vector3(0, 0, -1)
  return { camera, player, cam, eye, dir }
}

test('V2-CAMFIX 2A armSwingStep 状态机：主臂被挡搜索 11 候选后缓转至更优偏航且每帧至多探测 1 次', () => {
  requireSwingExports()
  const { newArmSwing, armSwingStep, SWING_HOLD_S, SWING_OFFS } = camClear
  const base = 0.3
  const target = base + 1
  const sw = newArmSwing()
  let yaw = base
  let calls = 0
  const holdFrames = Math.floor(SWING_HOLD_S / DT)
  const probe = cand => {
    calls++
    return Math.abs(wrapPi(cand - target)) < 1e-9 ? 6 : 0.3
  }

  for (let i = 0; i < 600; i++) {
    const before = calls
    const reach = Math.abs(wrapPi(yaw - target)) < 0.03 ? 6 : 0.3
    yaw = armSwingStep(sw, yaw, reach, DT, true, probe)
    const perFrame = calls - before
    assert.ok(perFrame <= 1, `第 ${i} 帧 probe 调用次数超限：${perFrame} > 1`)
    if (i < holdFrames) {
      assert.equal(yaw, base, `SWING_HOLD_S 前第 ${i} 帧 yaw 不应变化：实际 ${yaw}，期望 ${base}`)
    }
  }

  const err = Math.abs(wrapPi(yaw - target))
  assert.ok(err < 0.03, `最终偏航未收敛到目标角：|wrap(yaw - (base+1))|=${err.toFixed(4)} >= 0.03（yaw=${yaw}）`)
  assert.equal(calls, SWING_OFFS.length, `probe 总调用次数应为 ${SWING_OFFS.length}，实际为 ${calls}`)
})

test('V2-CAMFIX 2A armSwingStep 状态机：关闭开关、无更优候选冷却重试、手动接管冷却、主臂恢复与 dt=0 保护', () => {
  requireSwingExports()
  const {
    newArmSwing,
    armSwingRelease,
    armSwingStep,
    SWING_BLOCK_M,
    SWING_HOLD_S,
    SWING_IDLE_S,
    SWING_OFFS,
    SWING_RETRY_S,
  } = camClear

  // b. on = false 跑 300 帧：yaw 恒等、probe 0 次调用
  {
    const sw = newArmSwing()
    let yaw = 0.4
    let calls = 0
    const probe = () => {
      calls++
      return 6
    }
    for (let i = 0; i < 300; i++) {
      yaw = armSwingStep(sw, yaw, 0.3, DT, false, probe)
      assert.equal(yaw, 0.4, `on=false 第 ${i} 帧 yaw 发生变化：实际 ${yaw}`)
    }
    assert.equal(calls, 0, `on=false 时不应调用 probe，实际调用 ${calls} 次`)
  }

  // c. 无更优候选（probe 恒 0.3）：首轮调用 11 次，冷却+保持期不调用，之后再搜索，yaw 恒不变
  {
    const sw = newArmSwing()
    const yaw0 = -0.5
    let yaw = yaw0
    let calls = 0
    const probe = () => {
      calls++
      return 0.3
    }
    for (let i = 0; i < 60 && calls < SWING_OFFS.length; i++) {
      yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
      assert.equal(yaw, yaw0, `无更优候选首轮搜索第 ${i} 帧 yaw 发生变化：实际 ${yaw}`)
    }
    assert.equal(calls, SWING_OFFS.length, `首轮完整搜索后 probe 应调用 ${SWING_OFFS.length} 次，实际 ${calls} 次`)

    const quietFrames = Math.floor((SWING_RETRY_S + SWING_HOLD_S) / DT)
    for (let i = 0; i < quietFrames; i++) {
      yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
      assert.equal(yaw, yaw0, `冷却期第 ${i} 帧 yaw 发生变化：实际 ${yaw}`)
      assert.equal(calls, SWING_OFFS.length, `SWING_RETRY_S + SWING_HOLD_S 内第 ${i} 帧不应再调用 probe，实际 ${calls} 次`)
    }

    for (let i = 0; i < 20; i++) {
      yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
      assert.equal(yaw, yaw0, `重试搜索第 ${i} 帧 yaw 发生变化：实际 ${yaw}`)
    }
    assert.ok(calls > SWING_OFFS.length, `冷却期满后应重新开始搜索，当前 probe 累计调用仍为 ${calls} 次`)
  }

  // d. armSwingRelease 后 SWING_IDLE_S 内即使被挡也不搜索
  {
    const sw = newArmSwing()
    const yaw0 = 0.15
    let yaw = yaw0
    let calls = 0
    const probe = () => {
      calls++
      return 6
    }
    armSwingRelease(sw)
    const idleFrames = Math.floor(SWING_IDLE_S / DT)
    for (let i = 0; i < idleFrames; i++) {
      yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
      assert.equal(yaw, yaw0, `armSwingRelease 后第 ${i} 帧 yaw 发生变化：实际 ${yaw}`)
    }
    assert.equal(calls, 0, `armSwingRelease 后 SWING_IDLE_S 内不应调用 probe，实际调用 ${calls} 次`)
  }

  // e. 搜索中途主臂恢复：state 回 0，yaw 不变，主臂持续通畅时不再调用 probe
  {
    const sw = newArmSwing()
    const yaw0 = 0.2
    let yaw = yaw0
    let calls = 0
    const probe = () => {
      calls++
      return 6
    }
    for (let i = 0; i < 60 && calls < 3; i++) {
      yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
    }
    assert.equal(sw.state, 1, `进入恢复验证前应处于搜索态 state=1，实际 state=${sw.state}`)
    assert.equal(calls, 3, `进入恢复验证前 probe 应调用 3 次，实际 ${calls} 次`)

    yaw = armSwingStep(sw, yaw, SWING_BLOCK_M, DT, true, probe)
    assert.equal(sw.state, 0, `主臂恢复后 state 应归 0，实际 state=${sw.state}`)
    assert.equal(yaw, yaw0, `主臂恢复当帧 yaw 不应变化：实际 ${yaw}`)
    assert.equal(calls, 3, `主臂恢复当帧不应额外调用 probe，实际 ${calls} 次`)

    for (let i = 0; i < 120; i++) {
      yaw = armSwingStep(sw, yaw, 3.0, DT, true, probe)
      assert.equal(sw.state, 0, `通畅续跑第 ${i} 帧 state 应保持 0，实际 ${sw.state}`)
      assert.equal(yaw, yaw0, `通畅续跑第 ${i} 帧 yaw 不应变化：实际 ${yaw}`)
    }
    assert.equal(calls, 3, `主臂一直通畅时不应再调用 probe，实际 ${calls} 次`)
  }

  // f. dt = 0 帧：任一状态下 yaw、状态、搜索下标都不变，且不调 probe
  {
    const sw = newArmSwing()
    const base = 0.5
    let yaw = base
    let calls = 0
    const probe = cand => {
      calls++
      return Math.abs(wrapPi(cand - (base + 1))) < 1e-9 ? 6 : 0.3
    }
    const zeroStep = label => {
      const snap = JSON.stringify(sw)
      const c0 = calls
      const out = armSwingStep(sw, yaw, 0.3, 0, true, probe)
      assert.equal(out, yaw, `${label} 时 dt=0 不应改变 yaw`)
      assert.equal(JSON.stringify(sw), snap, `${label} 时 dt=0 不应改状态：前 ${snap}，后 ${JSON.stringify(sw)}`)
      assert.equal(calls - c0, 0, `${label} 时 dt=0 不应调用 probe，实际 ${calls - c0} 次`)
    }

    zeroStep('state=0')

    for (let i = 0; i < 60 && sw.state !== 1; i++) yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
    assert.equal(sw.state, 1, `dt=0 验证未能进入 state=1，实际 state=${sw.state}`)
    yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
    zeroStep('state=1')

    for (let i = 0; i < 30 && sw.state !== 2; i++) yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
    assert.equal(sw.state, 2, `dt=0 验证未能进入 state=2，实际 state=${sw.state}`)
    yaw = armSwingStep(sw, yaw, 0.3, DT, true, probe)
    zeroStep('state=2')
  }

  // g. 离开接管（on = false）连负冷却一起清，不把冷却带进下一个项目
  {
    const sw = newArmSwing()
    sw.blockT = -SWING_RETRY_S
    armSwingStep(sw, 0, 0.3, DT, false, () => 0.3)
    assert.equal(sw.blockT, 0, `on=false 后 blockT 应清零，实际 ${sw.blockT}`)
  }
})

test('V2-CAMFIX 2A 上客点几何：背后闸口与侧方 NPC 夹击下转臂避开体块并恢复臂长', () => {
  requireSwingExports()
  const { newArmSwing, armSwingQuery, armSwingStep, SWING_BLOCK_M } = camClear

  const gate = { x0: -1.5, x1: 1.5, y0: 0, y1: 3.2, z0: 0.6, z1: 1.6 }
  const npc = { x0: 1.0, x1: 1.5, y0: 0, y1: 1.8, z0: -0.25, z1: 0.25 }
  const soup = [
    ...boxSoup(gate.x0, gate.x1, gate.y0, gate.y1, gate.z0, gate.z1),
    ...boxSoup(npc.x0, npc.x1, npc.y0, npc.y1, npc.z0, npc.z1),
  ]
  const grid = TriGrid.fromSoup(Float32Array.from(soup), soup.length / 9)

  const baseQ = {
    lx: 0,
    ly: 1.45,
    lz: 0,
    bx: 0,
    by: 0,
    bz: 1,
    boom: 3.2,
    feetY: 0,
    rx: 1,
    ry: 0,
    rz: 0,
    ux: 0,
    uy: 1,
    uz: 0,
  }
  const qMain = { ...baseQ }
  const qProbe = { ...baseQ }
  const probe = y => armReach(armSwingQuery(baseQ, y, CROWD_PITCH, qProbe), null, grid, newArmHit(), null).reach

  const reach0 = probe(0)
  assert.ok(reach0 < SWING_BLOCK_M, `前置条件失败：yaw=0 主臂应被闸口挡住（< ${SWING_BLOCK_M}），实际 reach=${reach0.toFixed(4)}`)

  const sw = newArmSwing()
  let yaw = 0
  for (let i = 0; i < 600; i++) {
    const curReach = armReach(armSwingQuery(baseQ, yaw, CROWD_PITCH, qMain), null, grid, newArmHit(), null).reach
    yaw = armSwingStep(sw, yaw, curReach, DT, true, probe)
  }

  const finalQ = armSwingQuery(baseQ, yaw, CROWD_PITCH, qMain)
  const finalReach = armReach(finalQ, null, grid, newArmHit(), null).reach
  assert.ok(
    finalReach >= SWING_BLOCK_M,
    `让位转臂后主臂仍被挡短：finalReach=${finalReach.toFixed(4)} < ${SWING_BLOCK_M}（yaw=${yaw.toFixed(4)}）`,
  )

  const cx = finalQ.lx + finalQ.bx * finalReach
  const cy = finalQ.ly + finalQ.by * finalReach
  const cz = finalQ.lz + finalQ.bz * finalReach
  assert.ok(
    !insideBox(cx, cy, cz, gate, 0.05),
    `最终相机点落入闸口体块余量内：C=(${cx.toFixed(3)}, ${cy.toFixed(3)}, ${cz.toFixed(3)})`,
  )
  assert.ok(
    !insideBox(cx, cy, cz, npc, 0.05),
    `最终相机点落入 NPC 体块余量内：C=(${cx.toFixed(3)}, ${cy.toFixed(3)}, ${cz.toFixed(3)})`,
  )
})

test('V2-CAMFIX 2A ride-camera viewClear 第一视角视线避墙平滑偏转，关闭或无墙时保持正前', () => {
  const wallSoup = boxSoup(-0.5, 0.5, MLD_PARK_Y, MLD_PARK_Y + 4, -1.4, -1.2)
  const wallGrid = TriGrid.fromSoup(Float32Array.from(wallSoup), wallSoup.length / 9)
  const dirOut = new THREE.Vector3()

  // a. 有窄墙 + viewClear: 6 → 平滑偏转 0.3..0.75 rad，逐帧单调收敛不跳变
  {
    const { camera, player, cam, eye, dir } = mkRig()
    player.rideArm = (q, out) => armReach(q, null, wallGrid, out, null)
    cam.enter({ mode: 'first', eyeY: 0, viewClear: 6 })
    let prev = 0
    for (let i = 0; i < 240; i++) {
      cam.frame(DT, eye, dir)
      camera.getWorldDirection(dirOut)
      const heading = Math.atan2(-dirOut.x, -dirOut.z)
      if (i > 0) {
        const step = Math.abs(wrapPi(heading - prev))
        assert.ok(step <= 0.1, `viewClear 第 ${i} 帧朝向跳变：相邻帧变化 ${step.toFixed(4)} rad > 0.1`)
        assert.ok(
          Math.abs(heading) >= Math.abs(prev) - 1e-5,
          `viewClear 第 ${i} 帧朝向未单调收敛：|heading|=${Math.abs(heading).toFixed(4)} < 上帧 ${Math.abs(prev).toFixed(4)}`,
        )
      }
      prev = heading
    }
    const dev = Math.abs(prev)
    assert.ok(dev >= 0.3, `开启 viewClear 后偏离 -z 不足：实际 ${dev.toFixed(4)} rad < 0.3`)
    assert.ok(dev <= 0.75, `开启 viewClear 后偏离 -z 超限：实际 ${dev.toFixed(4)} rad > 0.75`)
  }

  // b. 同场景不传 viewClear → 保持 -z
  {
    const { camera, player, cam, eye, dir } = mkRig()
    player.rideArm = (q, out) => armReach(q, null, wallGrid, out, null)
    cam.enter({ mode: 'first', eyeY: 0 })
    for (let i = 0; i < 240; i++) cam.frame(DT, eye, dir)
    camera.getWorldDirection(dirOut)
    const dev = Math.abs(Math.atan2(-dirOut.x, -dirOut.z))
    assert.ok(dev < 1e-6, `未传 viewClear 时不应偏转：实际偏离 ${dev.toFixed(6)} rad`)
  }

  // c. 无墙（空 TriSet）+ viewClear: 6 → 保持 -z
  {
    const { camera, player, cam, eye, dir } = mkRig()
    const emptyGrid = new TriSet()
    player.rideArm = (q, out) => armReach(q, null, emptyGrid, out, null)
    cam.enter({ mode: 'first', eyeY: 0, viewClear: 6 })
    for (let i = 0; i < 240; i++) cam.frame(DT, eye, dir)
    camera.getWorldDirection(dirOut)
    const dev = Math.abs(Math.atan2(-dirOut.x, -dirOut.z))
    assert.ok(dev < 1e-6, `无墙场景开启 viewClear 时不应偏转：实际偏离 ${dev.toFixed(6)} rad`)
  }
})

test('V2-CAMFIX 2A ride-camera 环绕俯拍让位仅对 ORBIT_TRAIL 受挡生效，无挡或固定首选角不俯冲', () => {
  const blockedArm = (q, out) => {
    out.reach = q.by < Math.sin(0.5) ? 0.8 : q.boom
    out.nz = 0
    out.by = out.reach < q.boom ? 2 : 0
    out.tested = 1
    return out
  }
  const clearArm = (q, out) => {
    out.reach = q.boom
    out.nz = 0
    out.by = 0
    out.tested = 1
    return out
  }

  // a. ORBIT_TRAIL + 浅俯角被挡、深俯角通畅 → 俯角压至 DIVE_PITCH 附近（< -0.6）
  {
    const { player, cam, eye, dir } = mkRig()
    player.rideArm = blockedArm
    cam.enter({ mode: 'orbit', orbitM: 2, orbitYaw: () => ORBIT_TRAIL, orbitDive: true })
    for (let i = 0; i < 300; i++) {
      eye.z -= 0.02
      cam.frame(DT, eye, dir)
    }
    assert.ok(player.pitch < -0.6, `ORBIT_TRAIL 受挡时俯角应下压至 < -0.6，实际 player.pitch=${player.pitch.toFixed(4)}`)
  }

  // b. ORBIT_TRAIL + 恒不挡 → 维持常规俯角 -0.28
  {
    const { player, cam, eye, dir } = mkRig()
    player.rideArm = clearArm
    cam.enter({ mode: 'orbit', orbitM: 2, orbitYaw: () => ORBIT_TRAIL, orbitDive: true })
    for (let i = 0; i < 300; i++) {
      eye.z -= 0.02
      cam.frame(DT, eye, dir)
    }
    assert.ok(
      Math.abs(player.pitch - -0.28) < 0.03,
      `无遮挡时俯角应保持在 -0.28 附近，实际 player.pitch=${player.pitch.toFixed(4)}`,
    )
  }

  // c. 数字首选角（非 ORBIT_TRAIL）+ 受挡 → 不俯冲
  {
    const { player, cam, eye, dir } = mkRig()
    player.rideArm = blockedArm
    cam.enter({ mode: 'orbit', orbitM: 2, orbitYaw: () => 1.0, orbitDive: true })
    for (let i = 0; i < 300; i++) {
      eye.z -= 0.02
      cam.frame(DT, eye, dir)
    }
    assert.ok(
      Math.abs(player.pitch - -0.28) < 0.03,
      `非 ORBIT_TRAIL 固定首选角不应触发俯拍让位，实际 player.pitch=${player.pitch.toFixed(4)}`,
    )
  }

  // d. ORBIT_TRAIL + 受挡，项目没开 orbitDive（缺省）或显式关 → 俯角不动、不额外查壳（只剩主吊臂 1 次 / 帧），同第二段 A 之前
  for (const cfg of [{}, { orbitDive: false }]) {
    const { player, cam, eye, dir } = mkRig()
    let calls = 0
    player.rideArm = (q, out, walk) => {
      calls++
      return blockedArm(q, out, walk)
    }
    cam.enter({ mode: 'orbit', orbitM: 2, orbitYaw: () => ORBIT_TRAIL, ...cfg })
    const pitch0 = player.pitch
    for (let i = 0; i < 300; i++) {
      eye.z -= 0.02
      cam.frame(DT, eye, dir)
    }
    const tag = JSON.stringify(cfg)
    assert.equal(player.pitch, pitch0, `${tag} 时俯角应保持进座值 ${pitch0}，实际 ${player.pitch}`)
    assert.ok(calls <= 300, `${tag} 时每帧只应查主吊臂 1 次，300 帧实际 ${calls} 次`)
  }
})

test('V2-CAMFIX 2A ride-camera dt=0 帧：viewClear 与俯拍让位不额外查壳', () => {
  const wallSoup = boxSoup(-0.5, 0.5, MLD_PARK_Y, MLD_PARK_Y + 4, -1.4, -1.2)
  const wallGrid = TriGrid.fromSoup(Float32Array.from(wallSoup), wallSoup.length / 9)
  const zeroCalls = (cfg, arm) => {
    const { player, cam, eye, dir } = mkRig()
    let calls = 0
    player.rideArm = (q, out) => {
      calls++
      return arm(q, out)
    }
    cam.enter(cfg)
    for (let i = 0; i < 120; i++) {
      eye.z -= 0.02
      cam.frame(DT, eye, dir)
    }
    const c0 = calls
    for (let i = 0; i < 10; i++) cam.frame(0, eye, dir)
    return calls - c0
  }
  const wallArm = (q, out) => armReach(q, null, wallGrid, out, null)
  const blockedArm = (q, out) => {
    out.reach = q.by < Math.sin(0.5) ? 0.8 : q.boom
    out.nz = 0
    out.by = out.reach < q.boom ? 2 : 0
    out.tested = 1
    return out
  }
  const firstOn = zeroCalls({ mode: 'first', eyeY: 0, viewClear: 6 }, wallArm)
  const firstOff = zeroCalls({ mode: 'first', eyeY: 0 }, wallArm)
  assert.equal(firstOn, firstOff, `第一视角 viewClear 在 dt=0 帧不应额外查壳：开 ${firstOn} 次，关 ${firstOff} 次`)
  const trail = zeroCalls({ mode: 'orbit', orbitM: 2, orbitYaw: () => ORBIT_TRAIL, viewClear: 6, orbitDive: true }, blockedArm)
  const fixed = zeroCalls({ mode: 'orbit', orbitM: 2, orbitYaw: () => 1.0 }, blockedArm)
  assert.equal(trail, fixed, `环绕 ORBIT_TRAIL + viewClear 在 dt=0 帧不应额外查壳：开 ${trail} 次，基线 ${fixed} 次`)
})

test('V2-CAMFIX 2A ride-camera 第一视角俯角跨平视 / 下坡分界连续，不单帧跳', () => {
  const { camera, player, cam, eye } = mkRig()
  player.rideArm = (q, out) => armReach(q, null, new TriSet(), out, null)
  cam.enter({ mode: 'first', eyeY: 0 })
  const dirOut = new THREE.Vector3()
  const dir = new THREE.Vector3()
  dir.set(0, Math.sin(0.02), -Math.cos(0.02))
  for (let i = 0; i < 600; i++) cam.frame(DT, eye, dir)
  let prev = Number.NaN
  let worst = 0
  for (let k = 0; k <= 150; k++) {
    const tilt = 0.02 - k * 0.001
    dir.set(0, Math.sin(tilt), -Math.cos(tilt))
    cam.frame(DT, eye, dir)
    camera.getWorldDirection(dirOut)
    const pitch = Math.asin(dirOut.y)
    if (!Number.isNaN(prev)) worst = Math.max(worst, Math.abs(pitch - prev))
    prev = pitch
  }
  assert.ok(worst <= 0.0015, `视线仰角每步只变 0.001 rad，相机俯角单步最大变化应 ≤ 0.0015，实际 ${worst.toFixed(4)}`)
})
