// IDOK-644 V2-E §7-4 镜头避台（园区实数据）：台下墙脚背对挡墙、台阶上、全园随机站位 —— 相机落点 ≥ 地形 + 0.5、视线不穿台壁 / 压顶矮墙。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_PARK_Y } from '../contract.ts'
import { floorAt, reliefWalls, walkable } from '../collision.ts'
import { CAM_GROUND_M, terrainReach } from './cam-clear.ts'
import { cameraFloorAt } from './cam-floor.ts'
import { RELIEF_STAIRS, WALL_RUN } from './relief.ts'

const LOOK_Y = 1.45

/** 臂（同 player.ts）：yaw / pitch → 单位方向；返回地形收后的臂长与相机落点（= clampCamera）。 */
function shoot(x, z, yaw, pitch, boom, floor = cameraFloorAt) {
  const feet = MLD_PARK_Y + floorAt(x, z)
  const cp = Math.cos(pitch)
  const b = [Math.sin(yaw) * cp, -Math.sin(pitch), Math.cos(yaw) * cp]
  const o = [x, feet + LOOK_Y, z]
  const r = terrainReach(o[0], o[1], o[2], b[0], b[1], b[2], boom, floor)
  const cx = o[0] + b[0] * r
  const cz = o[2] + b[2] * r
  return { o, r, c: [cx, Math.max(o[1] + b[1] * r, cameraFloorAt(cx, cz)), cz] }
}

/** 注视点 → 相机连线最低处离地形（地面 / 桥面 / 压顶矮墙顶，不含余量）多少米（1 cm 步长细查）。 */
function sightClear(o, c) {
  let m = Infinity
  for (let t = 0.02; t <= 1 + 1e-9; t += 0.005) {
    const x = o[0] + (c[0] - o[0]) * t
    const z = o[2] + (c[2] - o[2]) * t
    m = Math.min(m, o[1] + (c[1] - o[1]) * t - (cameraFloorAt(x, z) - CAM_GROUND_M))
  }
  return m
}

test('镜头避台：每段台边挡墙脚背对挡墙（平视 / 仰视、6.5 / 12 m 臂）→ 相机 ≥ 地形 + 0.5，视线不穿挡墙坡面 / 压顶矮墙', () => {
  let n = 0
  for (const w of reliefWalls()) {
    const mx = (w.a[0] + w.b[0]) / 2
    const mz = (w.a[1] + w.b[1]) / 2
    const px = mx + w.nx * (WALL_RUN + 0.6)
    const pz = mz + w.nz * (WALL_RUN + 0.6)
    if (!walkable(px, pz)) continue
    const yaw = Math.atan2(-w.nx, -w.nz)
    for (const pitch of [-0.16, 0.3, 0.5]) {
      for (const boom of [6.5, 12]) {
        const { o, r, c } = shoot(px, pz, yaw, pitch, boom)
        const tag = `${w.pad} (${mx.toFixed(1)}, ${mz.toFixed(1)}) pitch ${pitch} boom ${boom} → ${r.toFixed(2)}`
        assert.ok(c[1] >= cameraFloorAt(c[0], c[2]) - 1e-9, `${tag} 相机低于地形 + 0.5`)
        assert.ok(sightClear(o, c) > 0, `${tag} 视线穿台`)
        n++
      }
    }
  }
  assert.ok(n >= 900, `墙脚站位太少 ${n}`)
})

test('镜头避台：台阶上（上 / 下行、平视）只抬不收，相机在踏步上方 ≥ 0.5 m', () => {
  for (const s of RELIEF_STAIRS) {
    const ux = s.b[0] - s.a[0]
    const uz = s.b[1] - s.a[1]
    for (const k of [0.25, 0.5, 0.75]) {
      const x = s.a[0] + ux * k
      const z = s.a[1] + uz * k
      // 背对台阶顶（下行，相机在上坡）/ 面朝台阶顶（上行，相机在下坡）
      for (const yaw of [Math.atan2(ux, uz), Math.atan2(-ux, -uz)]) {
        const { o, r, c } = shoot(x, z, yaw, -0.16, 6.5)
        const tag = `${s.id} ${k} yaw ${yaw.toFixed(2)}`
        assert.ok(r >= 6.5 * 0.9, `${tag} 台阶上收臂 ${r}`)
        assert.ok(c[1] >= cameraFloorAt(c[0], c[2]) - 1e-9, `${tag} 相机入地`)
        assert.ok(sightClear(o, c) > 0, `${tag} 视线穿台阶`)
      }
    }
  }
})

test('镜头避台：全园随机可走站位 × 随机朝向，被地形收短的 ≤ 2%（平地 / 缓坡照旧），单次采样均 ≤ 32 / 峰 ≤ 38（MLD_PERF=1 再查 < 0.2 ms）', () => {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const spots = []
  // 采样次数上限（不耗 rnd，不改采样口径）：基线 6108 次采满 2000 个（可走约 1/3），留 3 倍余量；walkable 退化时清楚失败而不是卡死
  const maxTries = 20000
  let tries = 0
  while (spots.length < 2000) {
    if (++tries > maxTries) assert.fail(`随机站位采样 ${maxTries} 次只采到 ${spots.length} / 2000 个可走点（walkable 退化？）`)
    const x = -260 + rnd() * 600
    const z = -260 + rnd() * 520
    if (walkable(x, z)) spots.push([x, z, rnd() * Math.PI * 2])
  }
  let short = 0
  let totalSamples = 0
  let maxSamples = 0
  let curSamples = 0
  const countedFloor = (x, z) => {
    curSamples++
    return cameraFloorAt(x, z)
  }
  const t0 = performance.now()
  for (const [x, z, yaw] of spots) {
    curSamples = 0
    const { o, r, c } = shoot(x, z, yaw, -0.16, 6.5, countedFloor)
    totalSamples += curSamples
    if (curSamples > maxSamples) maxSamples = curSamples
    if (r < 6.5 - 1e-6) short++
    assert.ok(c[1] >= cameraFloorAt(c[0], c[2]) - 1e-9)
    void o
  }
  const ms = (performance.now() - t0) / spots.length
  const avgSamples = totalSamples / spots.length
  console.log(
    `[cam-terrain.test] 2000 random spots: avg=${avgSamples.toFixed(2)} samples/call, max=${maxSamples}, total=${totalSamples}, short=${short}, hot=${ms.toFixed(3)} ms/call`,
  )
  assert.ok(short <= spots.length * 0.02, `收短 ${short} / ${spots.length}`)
  // 固定 boom=6.5、pitch=-0.16、CAM_STEP=0.35、TERRAIN_REFINE=4：满臂约 21 次采样、末步二分最坏约 25 次；
  // 均次 ≤ 32 / 峰 ≤ 38 留 ~50% 余量，拦步长退化、二分膨胀或视线检查退化成 O(N²)；真实 0.2 ms 只在 MLD_PERF=1 守。
  assert.ok(avgSamples > 0 && avgSamples <= 32, `单次平均采样超上限 32: ${avgSamples.toFixed(2)} (total=${totalSamples})`)
  assert.ok(maxSamples <= 38, `单次峰值采样超上限 38: ${maxSamples}`)
  if (process.env.MLD_PERF === '1') {
    assert.ok(ms < 0.2, `单次 ${ms.toFixed(3)} ms`)
  }
})
