// IDOK-644 V2-E §7-4 台阶步态：主角上下台阶脚底同帧跟地面（不沉不浮、不瞬移）、不卡；跑步台阶限速；NPC 台阶放慢。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_PARK_Y, MLD_PLAYER } from '../../contract.ts'
import { floorAt, resolveMove, walkable } from '../../collision.ts'
import { RELIEF_STAIRS, onStair, onStairApron, reliefHeight } from '../relief.ts'
import { FEET_SNAP_M, STAIR_NPC_PACE, STAIR_RUN_MAX, followFeet, playerMaxSpeed } from './gait-rules.ts'
import { stepFeel } from '../move-feel.ts'

const DT = 1 / 60
const feel = { vx: 0, vz: 0 }

/** player.ts update 同式：限速（台阶上跑收到 STAIR_RUN_MAX）→ 主城同款线性加减速（move-feel.ts）→ resolveMove → followFeet。 */
function walkStair(from, to, running) {
  let x = from[0]
  let z = from[1]
  let vx = 0
  let vz = 0
  let feet = MLD_PARK_Y + floorAt(x, z)
  let ground = feet
  let t = 0
  let maxOff = 0
  let maxJump = 0
  let maxStairSpeed = 0
  while (t < 40) {
    const ex = to[0] - x
    const ez = to[1] - z
    const d = Math.hypot(ex, ez)
    if (d < 0.25) break
    const max = playerMaxSpeed(MLD_PLAYER.walk, MLD_PLAYER.run, running, running && onStair(x, z))
    stepFeel(vx, vz, (ex / d) * max, (ez / d) * max, 1, DT, feel)
    vx = feel.vx
    vz = feel.vz
    const n = resolveMove({ x, z }, { x: x + vx * DT, z: z + vz * DT }, MLD_PLAYER.radius)
    vx = (n.x - x) / DT
    vz = (n.z - z) / DT
    const moved = Math.hypot(n.x - x, n.z - z)
    x = n.x
    z = n.z
    const g = MLD_PARK_Y + floorAt(x, z)
    const f = followFeet(feet, g, ground, moved, DT)
    maxJump = Math.max(maxJump, Math.abs(f - feet) - moved)
    feet = f
    ground = g
    maxOff = Math.max(maxOff, Math.abs(feet - g))
    if (onStair(x, z) && t > 0.6) maxStairSpeed = Math.max(maxStairSpeed, moved / DT)
    t += DT
  }
  return { done: Math.hypot(to[0] - x, to[1] - z) < 0.25, t, maxOff, maxJump, maxStairSpeed }
}

test('台阶步态：每条台阶 / 坡道中线与两侧，走 / 跑、上 / 下 —— 走得到头、脚底贴地、不瞬移；跑步在踏步上限速', () => {
  let cases = 0
  for (const s of RELIEF_STAIRS) {
    const ux = s.b[0] - s.a[0]
    const uz = s.b[1] - s.a[1]
    const len = Math.hypot(ux, uz)
    const dx = ux / len
    const dz = uz / len
    for (const lat of [-0.5, 0, 0.5]) {
      const lx = -dz * lat * s.half
      const lz = dx * lat * s.half
      const lo = [s.a[0] - dx * 1.5 + lx, s.a[1] - dz * 1.5 + lz]
      const hi = [s.b[0] + dx * 1.5 + lx, s.b[1] + dz * 1.5 + lz]
      // 两头都是可走地面才算一条台阶路（中国城西边门台阶脚南侧压着台地坡肩，见 TERRAIN-PLAN §13 遗留）
      if (!walkable(lo[0], lo[1]) || !walkable(hi[0], hi[1])) continue
      for (const [from, to] of [[lo, hi], [hi, lo]]) {
        for (const running of [false, true]) {
          const r = walkStair(from, to, running)
          const tag = `${s.id} lat ${lat} ${from === lo ? '上' : '下'} ${running ? '跑' : '走'}`
          assert.ok(r.done, `${tag} 没走到头（卡住）`)
          assert.ok(r.maxOff < 0.04, `${tag} 脚底离地 ${r.maxOff.toFixed(3)} m`)
          assert.ok(r.maxJump < 0.03, `${tag} 脚底单帧跳 ${r.maxJump.toFixed(3)} m`)
          if (running && s.kind !== 'ramp') assert.ok(r.maxStairSpeed <= STAIR_RUN_MAX + 0.05, `${tag} 踏步上跑速 ${r.maxStairSpeed.toFixed(2)}`)
          cases++
        }
      }
    }
  }
  assert.ok(cases >= 60, `台阶路太少 ${cases}`)
})

test('台阶步态：旧版纯指数跟随跑台阶会沉 / 浮 ≥ 0.2 m，新版同帧跟上', () => {
  // 9 m/s 跑 1:2 台阶：地面每帧升 0.075 m；旧式 feet += (g − feet)(1 − e^{−14 dt}) 稳态滞后 ≈ 0.075 / 0.208 ≈ 0.32 m
  let oldF = 0
  let newF = 0
  let g = 0
  let maxOld = 0
  let maxNew = 0
  for (let i = 0; i < 40; i++) {
    const prev = g
    g += 9 * DT * 0.5
    oldF += (g - oldF) * (1 - Math.exp(-14 * DT))
    newF = followFeet(newF, g, prev, 9 * DT, DT)
    maxOld = Math.max(maxOld, g - oldF)
    maxNew = Math.max(maxNew, Math.abs(g - newF))
  }
  assert.ok(maxOld > 0.2, `旧版滞后 ${maxOld}`)
  assert.ok(maxNew < 1e-9, `新版滞后 ${maxNew}`)
})

test('台阶步态：地面跳变（桥面边 0.4 m、原地不动）平滑过去不瞬移；落差 > FEET_SNAP_M 直接落位', () => {
  const f1 = followFeet(0, 0.4, 0, 0.02, DT)
  assert.ok(f1 > 0 && f1 < 0.1, `0.4 m 跳变首帧 ${f1}`)
  let f = 0
  for (let i = 0; i < 30; i++) f = followFeet(f, 0.4, 0.4, 0, DT)
  assert.ok(Math.abs(f - 0.4) < 0.01, `0.5 s 后没跟上 ${f}`)
  assert.equal(followFeet(0, FEET_SNAP_M + 0.1, 0, 0, DT), FEET_SNAP_M + 0.1)
})

test('台阶判定：踏步上 true（坡道不算）、两端外 false；NPC 台阶步速系数', () => {
  for (const s of RELIEF_STAIRS) {
    const mx = (s.a[0] + s.b[0]) / 2
    const mz = (s.a[1] + s.b[1]) / 2
    assert.equal(onStair(mx, mz), s.kind !== 'ramp', s.id)
    const ux = s.b[0] - s.a[0]
    const uz = s.b[1] - s.a[1]
    const len = Math.hypot(ux, uz)
    assert.equal(onStair(s.b[0] + (ux / len) * 2, s.b[1] + (uz / len) * 2), false, `${s.id} 顶外`)
    assert.equal(onStair(s.a[0] - (ux / len) * 2, s.a[1] - (uz / len) * 2), false, `${s.id} 脚外`)
  }
  assert.ok(STAIR_NPC_PACE > 0.5 && STAIR_NPC_PACE < 1)
  assert.equal(playerMaxSpeed(1.65, 9, false, true), 1.65)
  assert.equal(playerMaxSpeed(1.65, 9, true, false), 9)
  assert.equal(playerMaxSpeed(1.65, 9, true, true), STAIR_RUN_MAX)
})

test('台阶口：梦幻大台阶顶西侧坡肩楔不再是空气墙；中国城西边门台阶整宽下到城外，北侧坡肩收成陡坎', () => {
  // 顶端外 0.2–0.6 m、踏步宽内西侧（施工高差 ≤ 0.6 m）
  assert.ok(walkable(216.2, -37.0), '梦幻大台阶顶西侧仍挡')
  assert.ok(onStairApron(216.2, -37.0, reliefHeight(216.2, -37.0)))
  // 西边门台阶（foot 2 m）：北半跑 / 脚外 2 m 原压着西门坡道南肩（~1 m），现台阶优先、落平地
  for (const [x, z] of [[121.5, 190.8], [122.5, 190.6], [124, 190.8], [121.2, 191.7]]) {
    assert.ok(walkable(x, z), `便门脚 (${x}, ${z})`)
  }
  assert.ok(reliefHeight(121.5, 190.8) < 0.01)
  assert.ok(Math.abs(reliefHeight(124, 190.8) - 0.4) < 0.01, '北半跑按踏步')
  // 让出后北侧坡肩是陡坎（> 0.5 m），仍挡
  assert.ok(reliefHeight(121.5, 190.0) > 0.5)
  assert.equal(walkable(121.5, 190.0), false)
})
