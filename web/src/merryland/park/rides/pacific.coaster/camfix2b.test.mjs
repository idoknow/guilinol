// 破浪过山车（pacific.coaster）V2-CAMFIX 第二段 B 乘坐镜头修复单测：
// 锁定上座走位俯视不仰头、第一视角越过机车烟囱顶、机车/前车遮挡占屏与 NPC 读座隔离。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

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

// 几何常量（镜像 lands/pacific/coaster.ts，客车局部系 +z 前进）
const RIDE_LIFT = 0.32
const COASTER_SEAT = {
  part: 1,
  eye: [-0.34, RIDE_LIFT + 0.5 + 0.75, -0.05],
  look: [0, -0.12, 1],
}
const LOCO_L = 3.0
const CAR_L = 1.9
const LOCO_GAP = 2.55 // 客车 1 中心在机车中心后 2.55 m
const CHIMNEY_TOP_Y = RIDE_LIFT + 1.35 + 0.55 / 2 // RIDE_LIFT + 1.625

// 第一视角相机参数（镜像 ride-camera）
const CAM_FOV = 62
const CAM_ASPECT = 1200 / 704
const CAM_NEAR = 0.3
const CAM_FAR = 500
const GRID_W = 160
const GRID_H = 94

/** 假姿态（同 unseat.test.mjs）：停站时车头朝 +x，客车 j 中心 x = 162.95 − 1.9 j；发车后整列往 +x 走。 */
async function fakePose() {
  const { COASTER_CYCLE, COASTER_DWELL } = await import('../../life/ride-phase.ts')
  const { COASTER_STATION_Y } = await import('../../lands/pacific/coaster-course.ts')
  return (t, i, out) => {
    const c = ((t % COASTER_CYCLE) + COASTER_CYCLE) % COASTER_CYCLE
    const run = c < COASTER_DWELL ? 0 : (c - COASTER_DWELL) * 3
    out.makeRotationY(Math.PI / 2).setPosition(162.95 + 1.9 - 1.9 * i + run, COASTER_STATION_Y, 88)
  }
}

/** ride-camera 第一视角俯仰规则：tilt ≥ -0.02 时 tilt - 0.08，否则 min(tilt, -0.10)。 */
function rideCameraPitch(look) {
  const tilt = Math.atan2(look[1], Math.hypot(look[0], look[2]))
  return tilt >= -0.02 ? tilt - 0.08 : Math.min(tilt, -0.1)
}

function makeBox(cx, cy, cz, sx, sy, sz) {
  return new THREE.Box3().setFromCenterAndSize(
    new THREE.Vector3(cx, cy, cz),
    new THREE.Vector3(sx, sy, sz),
  )
}

/** 机车包围盒组（镜像 lands/pacific/coaster.ts，机车中心位于客车局部系 z = dz，LOCO_L = 3.0）。 */
function locoBoxes(dz) {
  return [
    makeBox(0, RIDE_LIFT + 0.28, dz, 1.5, 0.55, 2.8), // 车身盒
    makeBox(0, RIDE_LIFT + 0.95, dz + 0.35, 1.0, 1.0, 1.4), // 锅炉（盒近似）
    makeBox(0, RIDE_LIFT + 1.35, dz + 0.6, 0.3, 0.55, 0.3), // 烟囱（顶 = RIDE_LIFT + 1.625）
    makeBox(0, RIDE_LIFT + 1.0, dz - 0.95, 0.9, 0.75, 0.14), // 司机座靠背
  ]
}

/** 前车客车及车上两名乘客包围盒组（镜像 lands/pacific/coaster.ts，前车中心位于 z = dz）。 */
function frontCarBoxes(dz) {
  const boxes = [
    makeBox(0, RIDE_LIFT + 0.3, dz, 1.45, 0.5, 1.65), // 车斗盒
    makeBox(0, RIDE_LIFT + 0.85, dz - 0.6, 1.4, 0.75, 0.16), // 高靠背
  ]
  for (const sx of [-0.34, 0.34]) {
    boxes.push(
      makeBox(sx, RIDE_LIFT + 0.87, dz - 0.05, 0.4, 0.6, 0.3), // 乘客躯干盒
      makeBox(sx, RIDE_LIFT + 1.3, dz - 0.05, 0.24, 0.3, 0.26), // 乘客头盒
    )
  }
  return boxes
}

/** 160×94 网格逐像素射线检测：命中点距相机 > 0.3 m 记为遮挡，返回占屏比例。 */
function measureOcclusion(camera, boxes) {
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const hit = new THREE.Vector3()
  let occluded = 0
  const total = GRID_W * GRID_H

  for (let py = 0; py < GRID_H; py++) {
    ndc.y = 1 - ((py + 0.5) / GRID_H) * 2
    for (let px = 0; px < GRID_W; px++) {
      ndc.x = ((px + 0.5) / GRID_W) * 2 - 1
      raycaster.setFromCamera(ndc, camera)
      for (let bi = 0; bi < boxes.length; bi++) {
        const pt = raycaster.ray.intersectBox(boxes[bi], hit)
        if (pt && pt.distanceTo(camera.position) > CAM_NEAR) {
          occluded++
          break
        }
      }
    }
  }
  return occluded / total
}

test('破浪过山车上座走位全程不仰视（改前上台阶 pitch 达 +0.145 rad 失败，改后 COASTER_WALK_DIP=0.2 且全程 ≤ -0.1 rad 通过）', async () => {
  const { COASTER_CYCLE } = await import('../../life/ride-phase.ts')
  const { COASTER_WALK_DIP, coasterSeat, dwellLeft } = await import('./seat.ts')

  const pose = await fakePose()
  const t0 = COASTER_CYCLE * 10 + 0.5
  assert.ok(dwellLeft(t0) > 0, `t0=${t0} 应位于停站窗内，实际 dwellLeft=${dwellLeft(t0)}`)

  const slots = [0, 5, 15]
  const steps = 160
  const dt = 0.05

  for (const slot of slots) {
    const fn = coasterSeat(pose, 8, true, COASTER_SEAT.eye, COASTER_SEAT.look)
    const seat = new THREE.Vector3()
    const fwd = new THREE.Vector3()

    // 先以非 seating 阶段调用一次，确保首次进入 seating 触发走位 build
    fn(t0, seat, fwd, { stage: 'load', slot })

    let maxPitch = -Infinity
    let maxStep = -1
    for (let step = 0; step < steps; step++) {
      const t = t0 + step * dt
      const ok = fn(t, seat, fwd, { stage: 'seating', slot })
      assert.equal(ok, true, `slot=${slot} step=${step} t=${t.toFixed(2)} 返回值应为 true，实际 ${ok}`)

      const pitch = Math.atan2(fwd.y, Math.hypot(fwd.x, fwd.z))
      assert.ok(Number.isFinite(pitch), `slot=${slot} step=${step} pitch 应为有限数，实际 ${pitch}`)
      if (pitch > maxPitch) {
        maxPitch = pitch
        maxStep = step
      }
      assert.ok(
        pitch <= -0.1,
        `slot=${slot} step=${step} (t=${t.toFixed(2)}) 上座走位仰角超限：实际 pitch=${pitch.toFixed(4)} rad，要求 ≤ -0.1 rad`,
      )
    }
    assert.ok(
      maxPitch <= -0.1,
      `slot=${slot} 全程最大 pitch=${maxPitch.toFixed(4)} rad (step=${maxStep})，要求 ≤ -0.1 rad`,
    )
  }
  // 行为断言在前（改前先在上台阶仰视处失败），常量互锁在后。
  assert.equal(COASTER_WALK_DIP, 0.2, `COASTER_WALK_DIP 应为 0.2，实际为 ${COASTER_WALK_DIP}`)
})

test('破浪过山车第一视角镜头高过机车烟囱顶 ≥ 0.3 m（改前 eyeY=0.4 仅高 0.025 m 失败，改后 eyeY=0.75 高 0.375 m 通过）', async () => {
  const { default: flow } = await import('./flow.ts')

  assert.equal(flow.camera?.mode, 'first', `flow.camera.mode 应为 'first'，实际为 ${flow.camera?.mode}`)
  const eyeY = flow.camera?.eyeY ?? 0
  const camY = COASTER_SEAT.eye[1] + eyeY
  const clearance = camY - CHIMNEY_TOP_Y

  assert.ok(
    clearance >= 0.3,
    `第一视角镜头高 ${camY.toFixed(3)} m (eyeY=${eyeY}) 相对机车烟囱顶 ${CHIMNEY_TOP_Y.toFixed(3)} m 净高仅 ${clearance.toFixed(3)} m，要求 ≥ 0.3 m`,
  )
})

test('破浪过山车第一视角车头与前车遮挡占屏 ≤ 20%（改前 eyeY=0.4 前车场景约 22.9% 失败，改后 eyeY=0.75 均 ≤ 20% 通过）', async () => {
  const { default: flow } = await import('./flow.ts')

  const eyeY = flow.camera?.eyeY ?? 0
  const pitch = rideCameraPitch(COASTER_SEAT.look)

  const camera = new THREE.PerspectiveCamera(CAM_FOV, CAM_ASPECT, CAM_NEAR, CAM_FAR)
  camera.position.set(COASTER_SEAT.eye[0], COASTER_SEAT.eye[1] + eyeY, COASTER_SEAT.eye[2])
  camera.rotation.set(pitch, Math.PI, 0, 'YXZ')
  camera.updateMatrixWorld(true)

  assert.ok(LOCO_L > 0 && CAR_L > 0, `车长常量应为正数，实际 LOCO_L=${LOCO_L}, CAR_L=${CAR_L}`)

  // 场景 L：坐第 1 节，前面是机车（机车中心 z = +2.55）
  const sceneLBoxes = locoBoxes(LOCO_GAP)
  const ratioL = measureOcclusion(camera, sceneLBoxes)
  assert.ok(
    ratioL <= 0.2,
    `场景 L（第 1 节看机车）遮挡占屏 ${(ratioL * 100).toFixed(2)}% (${ratioL.toFixed(4)}) 超过 20% 上限（eyeY=${eyeY}, pitch=${pitch.toFixed(4)}）`,
  )

  // 场景 C：坐第 k ≥ 2 节，前面是客车+两名乘客（z = +1.9），再往前是机车（z = +1.9 + 2.55）
  const sceneCBoxes = [...frontCarBoxes(CAR_L), ...locoBoxes(CAR_L + LOCO_GAP)]
  const ratioC = measureOcclusion(camera, sceneCBoxes)
  assert.ok(
    ratioC <= 0.2,
    `场景 C（第 k≥2 节看前车与机车）遮挡占屏 ${(ratioC * 100).toFixed(2)}% (${ratioC.toFixed(4)}) 超过 20% 上限（eyeY=${eyeY}, pitch=${pitch.toFixed(4)}）`,
  )
})

test('破浪过山车 NPC 读座不受上座俯仰与玩家走位状态影响（fwd 与 COASTER_SEAT.look 部件矩阵变换一致，误差 ≤ 1e-6）', async () => {
  const { COASTER_CYCLE, COASTER_DWELL } = await import('../../life/ride-phase.ts')
  const { coasterSeat } = await import('./seat.ts')

  const pose = await fakePose()
  const fn = coasterSeat(pose, 8, true, COASTER_SEAT.eye, COASTER_SEAT.look)
  const tStop = COASTER_CYCLE * 10 + 0.5
  const tRide = COASTER_CYCLE * 10 + COASTER_DWELL + 2.0

  // 让玩家先进入 seating 走位中途，验证 NPC 读座完全隔离
  const playerSeat = new THREE.Vector3()
  const playerFwd = new THREE.Vector3()
  fn(tStop, playerSeat, playerFwd, { stage: 'load', slot: 0 })
  fn(tStop + 0.5, playerSeat, playerFwd, { stage: 'seating', slot: 0 })

  const mat = new THREE.Matrix4()
  const npcSeat = new THREE.Vector3()
  const npcFwd = new THREE.Vector3()

  for (const t of [tStop + 0.5, tRide]) {
    const ok = fn(t, npcSeat, npcFwd, { stage: 'ride', slot: 0, npc: true })
    assert.equal(ok, true, `t=${t.toFixed(2)} NPC 读座应返回 true，实际 ${ok}`)

    pose(t, COASTER_SEAT.part, mat)
    const expectedFwd = new THREE.Vector3(COASTER_SEAT.look[0], COASTER_SEAT.look[1], COASTER_SEAT.look[2]).transformDirection(mat)
    const expectedSeat = new THREE.Vector3(COASTER_SEAT.eye[0], COASTER_SEAT.eye[1], COASTER_SEAT.eye[2]).applyMatrix4(mat)

    const fwdErr = npcFwd.distanceTo(expectedFwd)
    assert.ok(
      fwdErr <= 1e-6,
      `t=${t.toFixed(2)} NPC fwd 与部件矩阵变换后的 COASTER_SEAT.look 误差为 ${fwdErr.toExponential(3)}，要求 ≤ 1e-6（实际 [${npcFwd.toArray().join(', ')}]，期望 [${expectedFwd.toArray().join(', ')}]）`,
    )
    const seatErr = npcSeat.distanceTo(expectedSeat)
    assert.ok(
      seatErr <= 1e-6,
      `t=${t.toFixed(2)} NPC seat 与部件矩阵变换后的眼位误差为 ${seatErr.toExponential(3)}，要求 ≤ 1e-6`,
    )
  }
})
