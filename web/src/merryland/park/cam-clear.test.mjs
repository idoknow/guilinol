// IDOK-644 V2 跟拍镜头不穿体块：臂长求解（占地 + 体块三角）、平滑收放、模式分流。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BoomSmoother,
  CAM_GROUND_M,
  CamLead,
  FootprintIndex,
  HARD_GAP,
  IN_S,
  LEAD_MAX_M,
  MIN_REACH,
  ParapetIndex,
  RAIL_TOP_M,
  RELEASE_HOLD_S,
  TriGrid,
  TriSet,
  armMode,
  armReach,
  footTop,
  newArmHit,
  terrainReach,
} from './cam-clear.ts'
import { MLD_PLAYER } from '../contract.ts'

const R = MLD_PLAYER.camRadius
const DT = 1 / 60

/** 轴对齐实心盒 → 12 个三角（三角汤）。 */
function boxSoup(x0, y0, z0, x1, y1, z1) {
  const P = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ]
  const F = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]]
  const out = []
  for (const [a, b, c, d] of F) out.push(...P[a], ...P[b], ...P[c], ...P[a], ...P[c], ...P[d])
  return out
}

function grid(...boxes) {
  const soup = boxes.flat()
  return TriGrid.fromSoup(Float32Array.from(soup), soup.length / 9)
}

/** 玩家站 (x, feet, z)、yaw / pitch（同 player.ts 约定：臂 = (sin·cp, −sin p, cos·cp)）。 */
function query(x, z, yaw, pitch, boom, feet = 0) {
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const sy = Math.sin(yaw)
  const cy = Math.cos(yaw)
  return {
    lx: x, ly: feet + 1.45, lz: z,
    bx: sy * cp, by: -sp, bz: cy * cp,
    boom, feetY: feet,
    rx: cy, ry: 0, rz: -sy,
    ux: sy * sp, uy: cp, uz: cy * sp,
  }
}

test('TriGrid：双面求交、最近交点、包围盒外不命中', () => {
  const g = grid(boxSoup(-1, 0, 4, 1, 3, 5))
  assert.equal(g.count, 12)
  // 从外往里：撞近面 z = 4
  assert.ok(Math.abs(g.raycast(0, 1, 0, 0, 0, 1, 10) - 4) < 1e-5)
  // 从盒里往外：撞背面 z = 5（双面）
  assert.ok(Math.abs(g.raycast(0, 1, 4.5, 0, 0, 1, 10) - 0.5) < 1e-5)
  // 线段不够长 / 方向偏开
  assert.equal(g.raycast(0, 1, 0, 0, 0, 1, 3.9), Infinity)
  assert.equal(g.raycast(3, 1, 0, 0, 0, 1, 10), Infinity)
  // 低于 floorY 的近水平面跳过（顶面 y = 3 在 floorY 4 以下），竖直侧面照挡
  assert.equal(g.raycast(0, 5, 4.5, 0, -1, 0, 10, 4), Infinity)
  assert.ok(Math.abs(g.raycast(0, 5, 4.5, 0, -1, 0, 10, 2) - 2) < 1e-5)
})

test('TriGrid 分批收：局部 → 世界矩阵、小件门槛、收一半也能查；TriSet 取最近交点', () => {
  const near = boxSoup(-1, 0, 4, 1, 3, 5) // 2 × 3 × 1 m 实心块
  const tiny = boxSoup(-0.2, 0, 2, 0.2, 0.4, 2.4) // 0.4 m 小件
  const soup = Float32Array.from([...tiny, ...near])
  // 列主序矩阵：平移 (10, 100, 0)
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 100, 0, 1]
  const g = new TriGrid(24, 4)
  g.add(soup, 0, 12, m, 1.2) // 小件 12 个三角全被门槛挡掉
  assert.equal(g.count, 0)
  assert.equal(g.raycast(10, 101, 0, 0, 0, 1, 10), Infinity)
  g.add(soup, 12, 18, m, 1.2) // 先收大块的一半
  const half = g.count
  assert.ok(half > 0 && half <= 6)
  g.add(soup, 18, 24, m, 1.2)
  assert.equal(g.count, 12)
  assert.ok(Math.abs(g.raycast(10, 101, 0, 0, 0, 1, 10) - 4) < 1e-5)
  assert.ok(g.minY >= 100 && g.maxY <= 103 && g.minX >= 9)
  // 不设门槛：小件也收，先撞小件
  const all = TriGrid.fromSoup(Float32Array.from([...tiny, ...near]), 24)
  assert.ok(Math.abs(all.raycast(0, 0.2, 0, 0, 0, 1, 10) - 2) < 1e-5)
  // 多张拼查
  const set = new TriSet()
  set.grids.push(TriGrid.fromSoup(Float32Array.from(boxSoup(-1, 0, 6, 1, 3, 7)), 12), TriGrid.fromSoup(Float32Array.from(near), 12))
  assert.equal(set.count, 24)
  assert.ok(Math.abs(set.raycast(0, 1, 0, 0, 0, 1, 10) - 4) < 1e-5)
})

test('城门洞：人在拱下低头，臂往上穿城楼 → 收到城楼底面前；抬头不挡', () => {
  // 拱下净空 4.5 m，上面是 4.5–10 m 实心城楼（x −6…6、z −4…4）；人站拱洞东口 (0, 0) 朝东看，臂往西 / 往上
  const g = grid(boxSoup(-6, 4.5, -4, 6, 10, 4))
  const yaw = -Math.PI / 2 // 朝 +x 看，臂往 −x
  const down = armReach(query(2, 0, yaw, -0.6, 6.5), null, g)
  assert.equal(down.by, 2)
  // 臂中线撞城楼底面 y = 4.5 的距离
  const hit = (4.5 - 1.45) / Math.sin(0.6)
  assert.ok(down.reach <= hit - R + 1e-6, `reach ${down.reach} vs hit ${hit}`)
  // 挡区从撞点前 HARD_GAP 起，一直到臂尽头（臂尽头还在城楼里 = 穿不出）
  assert.ok(down.nz >= 1)
  assert.ok(down.zones[0] <= hit - HARD_GAP + 1e-6 && down.zones[0] >= down.reach)
  assert.ok(down.zones[1] > 6.5)
  const level = armReach(query(2, 0, yaw, -0.16, 6.5), null, g)
  assert.equal(level.by, 0)
  assert.equal(level.reach, 6.5)
})

test('背贴墙：臂直进墙 → 臂长落到最短，不穿出墙外', () => {
  const g = grid(boxSoup(-5, 0, 0.4, 5, 6, 1.4)) // 墙面 z = 0.4，人站 z = 0（臂朝 +z）
  const h = armReach(query(0, 0, 0, -0.16, 6.5), null, g)
  assert.equal(h.reach, MIN_REACH)
  assert.ok(h.zones[0] <= 0.45 && h.zones[1] > 1.4, `zone ${h.zones[0]}..${h.zones[1]}`)
})

test('掠墙：臂中线不碰，但相机球擦到侧墙 → 偏移射线收臂', () => {
  // 墙面 x = 0.2 平行于臂（臂朝 +z），注视点在墙外 0.2 m
  const g = grid(boxSoup(0.2, 0, 2, 2, 6, 12))
  const h = armReach(query(0, 0, 0, 0, 6.5), null, g)
  assert.equal(h.by, 2)
  assert.ok(h.reach < 6.5)
})

test('占地：细栏只挡低处（镜头从栏杆上越过）；建筑占地照旧当 12 m 实心', () => {
  const rail = { kind: 'box', x: 0, z: 3, hw: 5, hd: 0.06, rot: 0, label: 'queue:x' }
  const hall = { kind: 'box', x: 0, z: 6, hw: 5, hd: 1, rot: 0, label: 'site-hall' }
  assert.equal(footTop(rail), RAIL_TOP_M)
  assert.equal(footTop({ ...rail, hd: 0.3, label: 'perimeter-rail' }), RAIL_TOP_M)
  assert.equal(footTop(hall), 12)
  const fi = new FootprintIndex([rail])
  // 默认俯角 −0.16：臂在栏上方 → 不挡
  assert.equal(armReach(query(0, 0, 0, -0.16, 6.5), fi, null).by, 0)
  // 仰视 0.4：臂压到栏高以下 → 挡
  assert.equal(armReach(query(0, 0, 0, 0.4, 6.5), fi, null).by, 1)
  const fh = new FootprintIndex([hall])
  const h = armReach(query(0, 0, 0, -0.16, 6.5), fh, null)
  assert.equal(h.by, 1)
  assert.ok(h.reach < 5 - R && h.reach >= 0.45)
  // 臂穿过整座馆：挡区 = 撞点前 → 穿出馆背面（z = 7）再留相机球
  const hl = armReach(query(0, 0, 0, -0.16, 9), fh, null)
  assert.equal(hl.nz, 1)
  assert.ok(Math.abs(hl.zones[0] - (hl.reach + HARD_GAP)) < 1e-9)
  assert.ok(hl.zones[1] > 7 + R && hl.zones[1] < 7 + R + 0.4, `exit ${hl.zones[1]}`)
})

const NONE = new Float64Array(0)
const zone = (lo, hi) => Float64Array.of(lo, hi)

test('平滑：倒退贴墙 → 跟着墙面连续收、每帧不跳、始终不进撞点前 HARD_GAP；挡解除先稳住再缓放', () => {
  const s = new BoomSmoother(6.5)
  // 墙面从 6.8 m 处以 1.65 m/s 逼近（倒退走）：每帧臂长变化 ≤ 0.1 m，相机中心始终在墙前 HARD_GAP 以外
  let wall = 6.8
  let prev = s.value
  for (let i = 0; i < 120; i++) {
    wall = Math.max(2.3, wall - 1.65 * DT)
    const v = s.step(wall - R, zone(wall - HARD_GAP, wall + 1 + R), 1, DT, true)
    assert.ok(v <= wall - HARD_GAP + 1e-9, `frame ${i} 进墙 ${v} vs ${wall}`)
    assert.ok(Math.abs(v - prev) < 0.1, `frame ${i} jump ${v - prev}`)
    prev = v
  }
  // 挡解除：RELEASE_HOLD_S 内不放，之后单调缓放、每帧步长有限
  const held = s.value
  let t = 0
  while (t < RELEASE_HOLD_S - 2 * DT) {
    s.step(6.5, NONE, 0, DT, false)
    t += DT
  }
  assert.ok(Math.abs(s.value - held) < 1e-9, '稳住期就放了')
  prev = s.value
  for (let i = 0; i < 180; i++) {
    const v = s.step(6.5, NONE, 0, DT, false)
    assert.ok(v >= prev - 1e-9 && v - prev < 0.12, `release frame ${i} step ${v - prev}`)
    prev = v
  }
  assert.ok(s.value > 6.3, `2.5 s 后没放回 ${s.value}`)
})

test('平滑：转镜头把柱子扫进臂中间（相机在柱外侧）→ 平滑收、不一帧跳，途中越过柱子不停在柱里', () => {
  const s = new BoomSmoother(6.5)
  const z = zone(2 - HARD_GAP, 2 + 0.2 + R) // 柱面在 2 m、厚 0.2 m
  const want = 2 - R
  let prev = s.value
  let first = -1
  let t = 0
  while (t < 0.5) {
    const v = s.step(want, z, 1, DT, true)
    if (first < 0) first = prev - v
    assert.ok(!(v > z[0] && v < z[1]), `停在柱里 ${v}`)
    // 起步零速：首帧只挪一点；之后每帧 ≤ 0.8 m（越过柱子那一帧多跳一个柱厚 + 相机球）
    assert.ok(prev - v < 0.8 + 0.2 + R + HARD_GAP, `jump ${prev - v}`)
    prev = v
    t += DT
  }
  assert.ok(first < 0.3, `首帧就跳了 ${first}`)
  assert.ok(Math.abs(s.value - want) < 0.02, `0.5 s 没收到位 ${s.value}`)
})

test('提前量：CamLead 只给横移分量、限长；dt = 0 归零', () => {
  const l = new CamLead()
  l.step(0, 0, 6.5, 0, 0, 1, 0)
  assert.equal(l.x, 0)
  // 沿臂推远（滚轮 / 前后走）→ 无提前量
  for (let i = 1; i <= 30; i++) l.step(0, 0, 6.5 + i * 0.1, 0, 0, 1, DT)
  assert.ok(Math.hypot(l.x, l.y, l.z) < 1e-6)
  // 横移 6 m/s → 提前量 ≈ 6 × 0.15 = 0.9 m，朝 +x
  for (let i = 1; i <= 60; i++) l.step(i * 0.1, 0, 9.5, 0, 0, 1, DT)
  assert.ok(Math.abs(l.x - 0.9) < 0.02 && Math.abs(l.z) < 1e-6, `${l.x}`)
  // 极快横移 → 限长
  for (let i = 1; i <= 60; i++) l.step(6 + i * 2, 0, 9.5, 0, 0, 1, DT)
  assert.ok(Math.hypot(l.x, l.y, l.z) <= LEAD_MAX_M + 1e-9)
  l.step(0, 0, 0, 0, 0, 1, 0)
  assert.equal(l.x, 0)
})

test('提前量：转镜头掠墙 / 扫过墙角 → 单帧收臂比不带提前量小，相机始终不进墙', () => {
  // 人站原点，臂水平 6.5 m，yaw 从 0 以 2 rad/s 扫向墙块（掠墙：墙面近乎平行于臂；墙角：先碰角）
  for (const box of [[1.5, 0, 1, 9, 10, 12], [2, 0, 2.5, 9, 10, 12]]) {
    const g = grid(boxSoup(...box))
    const maxStep = []
    for (const useLead of [false, true]) {
      const s = new BoomSmoother(6.5)
      const lead = new CamLead()
      const hit = newArmHit()
      let prev = 6.5
      let m = 0
      for (let yaw = 0; yaw < 1.3; yaw += 2 * DT) {
        const q = query(0, 0, yaw, 0, 6.5)
        lead.step(q.lx + q.bx * 6.5, q.ly, q.lz + q.bz * 6.5, q.bx, q.by, q.bz, DT)
        if (useLead) Object.assign(q, { ax: lead.x, ay: lead.y, az: lead.z })
        armReach(q, null, g, hit)
        const v = s.step(hit.reach, hit.zones, hit.nz, DT, hit.by !== 0)
        m = Math.max(m, Math.abs(v - prev))
        prev = v
        const cx = q.bx * v
        const cz = q.bz * v
        assert.ok(!(cx > box[0] + 0.01 && cx < box[3] - 0.01 && cz > box[2] + 0.01 && cz < box[5] - 0.01), `相机进墙 yaw ${yaw}`)
      }
      maxStep.push(m)
    }
    assert.ok(maxStep[1] < maxStep[0] * 0.85, `提前量没减小单帧收臂 ${maxStep}`)
    assert.ok(maxStep[1] < 0.6, `单帧收臂 ${maxStep[1]}`)
  }
})

test('平滑：相机端扫进墙体（相机已在块里）→ 当帧退到挡区前沿，不留在墙里', () => {
  const s = new BoomSmoother(6.5)
  const v = s.step(2, zone(2.15, Infinity), 1, DT, true)
  assert.ok(v <= 2.15 + 1e-9)
  for (let i = 0; i < 30; i++) s.step(2, zone(2.15, Infinity), 1, DT, true)
  assert.ok(Math.abs(s.value - 2) < 0.01)
})

test('平滑：挡 / 不挡逐帧交替 → 臂长稳住不抖', () => {
  const s = new BoomSmoother(3)
  const seen = []
  for (let i = 0; i < 240; i++) {
    const blocked = i % 2 === 0
    seen.push(blocked ? s.step(3, zone(3 + HARD_GAP, 4), 1, DT, true) : s.step(6.5, NONE, 0, DT, false))
  }
  const tail = seen.slice(60)
  assert.ok(Math.max(...tail) - Math.min(...tail) < 1e-6, `抖动 ${Math.max(...tail) - Math.min(...tail)}`)
})

test('平滑：一直被挡但挡点后移（俯仰变陡 / 人走开）→ 稳住后放到挡点前，不卡在近处', () => {
  const s = new BoomSmoother(1.4)
  for (let i = 0; i < 180; i++) s.step(2.45, zone(2.6, Infinity), 1, DT, true)
  assert.ok(s.value > 2.4 && s.value <= 2.45 + 1e-9, `卡在 ${s.value}`)
})

test('平滑：没被挡时滚轮推远不等稳住期，立即开始缓放', () => {
  const s = new BoomSmoother(3.2)
  const v = s.step(6.5, NONE, 0, DT, false)
  assert.ok(v > 3.2 && v - 3.2 < 0.12)
})

test('平滑：dt = 0（传送 / 固定机位）直接落位', () => {
  const s = new BoomSmoother(6.5)
  assert.equal(s.step(3.2, NONE, 0, 0), 3.2)
  assert.equal(s.snap(5), 5)
  assert.ok(IN_S > 0)
})

test('模式：只有跟拍走新避障；固定机位 / 合影 / 开场运镜保持旧行为（乘坐镜头在跟拍之后整帧覆盖）', () => {
  assert.equal(armMode({ shotLock: false, photo: false, intro: false }), 'clear')
  assert.equal(armMode({ shotLock: true, photo: false, intro: false }), 'fixed')
  assert.equal(armMode({ shotLock: false, photo: true, intro: false }), 'legacy')
  assert.equal(armMode({ shotLock: false, photo: false, intro: true }), 'legacy')
})

test('性能：1 万个散布三角，单次 5 射线臂长求解实测三角数 ≤ 102（MLD_PERF=1 再查 < 0.5 ms）', () => {
  const soup = []
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 10000; i++) {
    const x = rnd() * 400 - 200
    const z = rnd() * 400 - 200
    const y = rnd() * 10
    soup.push(x, y, z, x + 3, y, z, x, y + 3, z + 1)
  }
  const g = TriGrid.fromSoup(Float32Array.from(soup), 10000)
  const q = query(0, 0, 0.7, -0.3, 16)
  for (let i = 0; i < 50; i++) armReach(q, null, g)
  // 确定性工作量：固定种子三角汤 + 固定臂，5 射线实测三角数（ArmHit.tested）恒定；上限 = 实测 × 1.5，
  // 拦网格失效退化成全表扫描（≈ 5 × 1 万）或格距变粗的回归。真实耗时只在 MLD_PERF=1 下守 0.5 ms（perf-plan.sh）。
  const tested = armReach(q, null, g).tested
  const t0 = performance.now()
  for (let i = 0; i < 500; i++) armReach(q, null, g)
  const ms = (performance.now() - t0) / 500
  console.log(`[cam-clear.test] 1 万三角 5 射线：tested=${tested}（全表 ${5 * g.count}），hot=${ms.toFixed(3)} ms`)
  assert.ok(tested > 0 && tested <= 102, `5 射线实测三角数超上限 102: ${tested}`)
  if (process.env.MLD_PERF === '1') {
    assert.ok(ms < 0.5, `${ms} ms`)
  }
})

// ── 地形（V2-E §7-4 镜头避台）──────────────────────────────────────────────

/** 墙脚：低地 z < 0.5；斜挡墙 0.5 → 4.5 升到 2.9（1:1.38）；台边 z = 4.5；压顶矮墙体在边线内 0.12–0.48（顶 3.52），条带外扩 R；台面 2.9。 */
const WALL_EDGE = 4.5
const STRIP0 = WALL_EDGE + 0.12 - R
const wallGround = (x, z) => (z < 0.5 ? 0 : z < WALL_EDGE ? (z - 0.5) * 0.725 : 2.9)
const wallParapet = (x, z) => (z >= STRIP0 && z <= WALL_EDGE + 0.48 + R ? 2.9 + 0.62 : -Infinity)
const wallFloor = (x, z) => Math.max(wallGround(x, z), wallParapet(x, z)) + CAM_GROUND_M
const reachOf = (q, floor, boom = q.boom) => terrainReach(q.lx, q.ly, q.lz, q.bx, q.by, q.bz, boom, floor)
/** 相机落点：臂上高与地形下限取高（= player.clampCamera）。 */
const camAt = (q, v, floor) => {
  const x = q.lx + q.bx * v
  const z = q.lz + q.bz * v
  return [x, Math.max(q.ly + q.by * v, floor(x, z)), z]
}

test('地形：平地仰视贴地、匀坡（≤ 0.85）、台阶接台面 —— 只抬不收', () => {
  const flat = () => CAM_GROUND_M
  for (const pitch of [-1.15, -0.16, 0, 0.3, 0.5]) for (const boom of [3.2, 6.5, 16]) assert.equal(reachOf(query(0, 0, 0, pitch, boom), flat), boom, `平地 pitch ${pitch}`)
  for (const s of [0.3, 0.53, 0.85]) {
    const slope = (x, z) => Math.max(0, (z - 0.35) * s) + CAM_GROUND_M
    for (const pitch of [-0.16, 0.3, 0.5]) assert.equal(reachOf(query(0, 0, 0, pitch, 6.5), slope), 6.5, `匀坡 ${s} pitch ${pitch}`)
  }
  // 1:2.6 台阶 8.2 m 升 3.2 接台面：相机抬高（贴着踏步上方）但臂不收；长臂越过台阶顶棱、视线擦棱时只微收
  const stair = (x, z) => Math.min(3.2, Math.max(0, (z - 1) / 2.6)) + CAM_GROUND_M
  for (const boom of [6.5, 12]) {
    const q = query(0, 0, 0, -0.16, boom)
    const r = reachOf(q, stair)
    if (boom < 8) assert.equal(r, boom)
    else assert.ok(r >= boom * 0.9, `长臂台阶收太多 ${r}`)
    const [, y, z] = camAt(q, r, stair)
    assert.ok(y > q.ly + q.by * r + 0.05 && y >= stair(0, z) - 1e-9, `台阶没抬 ${y}`)
  }
})

test('地形：墙脚背对挡墙 → 收在压顶矮墙条带前再留半径，相机贴挡墙坡面不越矮墙；俯视够高越过矮墙不收', () => {
  for (const pitch of [-0.16, 0.2, 0.5]) {
    const q = query(0, 0, 0, pitch, 6.5)
    const r = reachOf(q, wallFloor)
    const [, y, z] = camAt(q, r, wallFloor)
    assert.ok(z <= STRIP0 - R + 0.05 && z > STRIP0 - R - 0.4, `pitch ${pitch} 相机 z ${z}`)
    assert.ok(y >= wallGround(0, z) + CAM_GROUND_M - 1e-9, `pitch ${pitch} 相机入地`)
  }
  const high = query(0, 0, 0, -0.6, 6.5)
  assert.equal(reachOf(high, wallFloor), 6.5)
  const [, y, z] = camAt(high, 6.5, wallFloor)
  assert.ok(z > WALL_EDGE + 0.48 && y > 2.9 + 0.62 + CAM_GROUND_M, '俯视越过矮墙')
})

test('地形：台上往台外仰视 → 收在台沿（视线不擦台沿）；平视够远不收', () => {
  const terrace = (x, z) => (z < 4 ? 3.2 : 0) + CAM_GROUND_M
  assert.equal(reachOf(query(0, 0, 0, -0.16, 6.5, 3.2), terrace), 6.5)
  const q = query(0, 0, 0, 0.5, 6.5, 3.2)
  const r = reachOf(q, terrace)
  const [, y, z] = camAt(q, r, terrace)
  assert.ok(r < 6.5 && z <= 4.05, `仰视越出台沿 z ${z}`)
  // 视线在台沿处不低于台面 + 0.1 − 余量
  const at = (4 - q.lz) / (z - q.lz)
  if (at < 1) assert.ok(q.ly + (y - q.ly) * at >= 3.2 + 0.09, '视线擦台沿')
})

test('地形：倒退走向墙脚（走 / 跑）、原地转镜头扫向台墙 —— 相机每帧不跳、始终不进矮墙条带', () => {
  for (const speed of [MLD_PLAYER.walk, MLD_PLAYER.run]) {
    const s = new BoomSmoother(6.5)
    const hit = newArmHit()
    let z = -8
    let prev = null
    while (z < -0.05) {
      z = Math.min(-0.05, z + speed * DT)
      const q = query(0, z, 0, -0.16, 6.5)
      armReach(q, null, null, hit, wallFloor)
      const v = s.step(hit.reach, hit.zones, hit.nz, DT, hit.by !== 0)
      const c = camAt(q, v, wallFloor)
      assert.ok(c[2] < STRIP0, `速度 ${speed} 相机进矮墙条带 z ${c[2]}`)
      if (prev) assert.ok(Math.hypot(c[1] - prev[1], c[2] - prev[2]) < speed * DT + 0.08, `速度 ${speed} 单帧跳 ${Math.hypot(c[1] - prev[1], c[2] - prev[2])}`)
      prev = c
    }
  }
  // 原地转（2 rad/s）：臂从平行墙扫到正对墙；6.5 m 臂端自然线速度 13 m/s ≈ 0.22 m / 帧
  const s = new BoomSmoother(6.5)
  const lead = new CamLead()
  const hit = newArmHit()
  let prev = null
  for (let yaw = Math.PI / 2; yaw > -0.2; yaw -= 2 * DT) {
    const q = query(0, 0, yaw, -0.16, 6.5)
    lead.step(q.lx + q.bx * 6.5, q.ly + q.by * 6.5, q.lz + q.bz * 6.5, q.bx, q.by, q.bz, DT)
    Object.assign(q, { ax: lead.x, ay: lead.y, az: lead.z })
    armReach(q, null, null, hit, wallFloor)
    const v = s.step(hit.reach, hit.zones, hit.nz, DT, hit.by !== 0)
    const c = camAt(q, v, wallFloor)
    assert.ok(c[2] < STRIP0, `扫墙 yaw ${yaw} 相机进矮墙条带 z ${c[2]}`)
    if (prev) assert.ok(Math.hypot(c[0] - prev[0], c[1] - prev[1], c[2] - prev[2]) < 0.3, `扫墙 yaw ${yaw} 单帧跳`)
    prev = c
  }
})

test('地形接进 armReach：被地形收 by = 3、陡坎记挡区（坎前半个球半径起）；平地 by = 0、无挡区', () => {
  const hit = newArmHit()
  armReach(query(0, 0, 0, -0.16, 6.5), null, null, hit, () => CAM_GROUND_M)
  assert.equal(hit.by, 0)
  assert.equal(hit.nz, 0)
  assert.equal(hit.reach, 6.5)
  const q = query(0, 0, 0, -0.16, 6.5)
  armReach(q, null, null, hit, wallFloor)
  assert.equal(hit.by, 3)
  assert.equal(hit.nz, 1)
  assert.ok(hit.zones[0] > hit.reach && hit.zones[0] < STRIP0 / q.bz, `挡区前沿 ${hit.zones[0]} vs 臂长 ${hit.reach}`)
  assert.equal(hit.zones[1], Infinity)
  // 不传地形 = 旧行为
  armReach(q, null, null, hit)
  assert.equal(hit.by, 0)
  assert.equal(hit.reach, 6.5)
})

test('压顶矮墙索引：条带（墙体外扩 pad）内返回沿边插值顶高，条带外 / 边线外侧远处 −Infinity', () => {
  // 边线 (0,0) → (10,0)，台外 = +z（n = (0, 1)），墙体在边线内 0.12–0.48（z −0.48…−0.12），两端顶高 3.6 → 4.6
  const idx = new ParapetIndex([{ a: [0, 0], b: [10, 0], nx: 0, nz: 1, ya: 3.6, yb: 4.6 }], 0.12, 0.48, R)
  assert.ok(Math.abs(idx.top(5, -0.3) - 4.1) < 1e-9)
  assert.ok(Math.abs(idx.top(0, -0.3) - 3.6) < 1e-9)
  assert.ok(Math.abs(idx.top(-0.2, -0.3) - 3.6) < 1e-9, '端外 pad 内按端点高')
  assert.ok(idx.top(5, 0.12) > -Infinity, '台外 pad 内')
  assert.equal(idx.top(5, 0.2), -Infinity)
  assert.equal(idx.top(5, -0.8), -Infinity)
  assert.equal(idx.top(-0.5, -0.3), -Infinity)
  assert.equal(idx.top(40, 40), -Infinity)
})

test('占地：正门假山按竖直段挡 —— 贴着假山把镜头转向岩团不再收到 0.45 m；台上吉祥物 / 云牌照挡', async () => {
  const { MLD_OBSTACLES } = await import('../contract.ts')
  const rock = MLD_OBSTACLES.find(o => o.label === 'gate-mascot-rock')
  assert.ok(rock && rock.kind === 'circle')
  const fi = new FootprintIndex([rock])
  assert.equal(fi.size, 1)
  // 站在假山边（碰撞圆外 0.35 m），臂指向假山中心，默认俯角 −0.16
  const d0 = rock.r + 0.35
  const yaw = Math.atan2(-1, 0) // 臂 = (sin yaw, ·, cos yaw) = (−1, ·, 0)：人站中心 +x 侧、臂朝 −x 指向中心
  const h = armReach(query(rock.x + d0, rock.z, yaw, -0.16, 6.5), fi, null)
  assert.equal(h.by, 1)
  assert.ok(h.reach > 1.2, `reach ${h.reach}`)
  // 臂从吉祥物 / 云牌中间穿过去不行：收在雕塑段之前
  assert.ok(h.reach < d0 - 2.6, `reach ${h.reach}`)
  // 仰视（臂压到台面以下）不归占地管（台面岩团交体块三角）
  assert.equal(armReach(query(rock.x + d0, rock.z, yaw, 0.3, 6.5), fi, null).by, 0)
  // 臂背离假山：不挡
  assert.equal(armReach(query(rock.x + d0, rock.z, -yaw, -0.16, 6.5), fi, null).by, 0)
  assert.equal(fi.hitLabel(rock.x, rock.z, R, 2.5), 'gate-mascot-rock')
  assert.equal(fi.hitLabel(rock.x + 3.2, rock.z, R, 1.6), null)
})

test('占地：返程大巴镜头外包盒 —— 开场镜头不停在后视镜后；上车点能站；绕车一圈相机不贴车身 / 镜子 / 外摆门；行走盒不变', async () => {
  const { MLD_OBSTACLES, MLD_PARK, returnDoorPoint } = await import('../contract.ts')
  const bus = MLD_OBSTACLES.find(o => o.label === 'return-bus')
  assert.ok(bus && bus.kind === 'box')
  // 行走碰撞盒保持原样（只改镜头）
  assert.equal(bus.hw, 1.32)
  assert.equal(bus.hd, 6.1)
  const fi = new FootprintIndex([bus])
  const c = Math.cos(bus.rot)
  const s = Math.sin(bus.rot)
  // 大巴局部（同 footHit：+x 车门侧，车头 −z）⇄ 世界
  const local = (x, z) => [(x - bus.x) * c - (z - bus.z) * s, (x - bus.x) * s + (z - bus.z) * c]
  const world = (lx, lz) => [bus.x + lx * c + lz * s, bus.z - lx * s + lz * c]
  const camAt = (q, reach) => [q.lx + q.bx * reach, q.lz + q.bz * reach]
  // 实际外壳（bus.ts）：车身 2.55 × 12、兔耳后视镜（两侧车头）、开足的外摆门（右侧滑到 z −4.58..−3.53）
  // 高度离地（米）：车身 0–3.4、镜子 + 镜臂 2.2–3.0、门 0.36–2.78
  const box3 = (x, y, z, x0, x1, y0, y1, z0, z1) =>
    Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1), Math.max(z0 - z, 0, z - z1))
  const shellDist = (x, z, y) =>
    Math.min(
      box3(x, y, z, -1.275, 1.275, 0, 3.4, -6.1, 6.1),
      box3(Math.abs(x), y, z, 1.16, 1.49, 2.2, 3.0, -6.52, -5.98),
      box3(x, y, z, 1.375, 1.45, 0.36, 2.78, -4.58, -3.53),
    )
  const camY = (q, reach) => q.ly + q.by * reach - q.feetY

  // 1) 正门开场：下车点朝正门，臂擦车头右角 —— 收臂、相机离外壳 ≥ 相机球、后视镜偏出视场（水平半视场 ≈ 47°）
  const a = MLD_PARK.arrival
  const q0 = query(a.x, a.z, a.yaw, -0.16, MLD_PLAYER.follow)
  const h0 = armReach(q0, fi, null)
  assert.equal(h0.by, 1)
  assert.ok(h0.reach > 2.4, `opening reach ${h0.reach}`)
  const [cx, cz] = local(...camAt(q0, h0.reach))
  assert.ok(shellDist(cx, cz, camY(q0, h0.reach)) >= R, `opening cam ${cx.toFixed(2)},${cz.toFixed(2)}`)
  const fx = -(q0.bx * c - q0.bz * s)
  const fz = -(q0.bx * s + q0.bz * c)
  const mx = 1.44 - cx
  const mz = -6.44 - cz
  const ang = Math.acos((mx * fx + mz * fz) / (Math.hypot(mx, mz) * Math.hypot(fx, fz)))
  assert.ok(ang > (50 * Math.PI) / 180, `mirror off-axis ${((ang * 180) / Math.PI).toFixed(1)}°`)
  // 旧行走盒当镜头盒：开场相机贴着车头停在镜子后（本条修的就是它）
  const hOld = armReach(q0, new FootprintIndex([{ ...bus, label: 'x' }]), null)
  const [ox, oz] = local(...camAt(q0, hOld.reach))
  assert.ok(oz > -6.36 && Math.abs(ox) < 1.49 + 0.4, `old cam ${ox.toFixed(2)},${oz.toFixed(2)}`)

  // 2) 上车点：站在车门光圈里，镜头沿车身前后看 —— 不收臂
  const d = returnDoorPoint()
  for (const yaw of [bus.rot, bus.rot + Math.PI]) {
    assert.equal(armReach(query(d.x, d.z, yaw, -0.16, MLD_PLAYER.follow), fi, null).by, 0, `door yaw ${yaw.toFixed(2)}`)
  }

  // 3) 绕车一圈（两圈人位 × 镜头 24 个朝向）：外圈人离行走盒 1.5 m、贴车圈人中心离行走盒 0.37 m（行走碰撞能贴到的最近）。
  //    外包盒生效的：没被收到最短的，相机中心离实际外壳 ≥ 相机球；人贴车头（外包盒不查，旧行为）：相机不进近裁面 0.15 m。
  //    任何人位：外包盒不额外把镜头收到 0.7 m 以下（不钻进脑袋）。收到最短 = 人背贴车、镜头朝外看，车在镜头背后（旧行为不变）。
  const oldFi = new FootprintIndex([{ ...bus, label: 'x' }])
  const SKIP = R + 2 * 0.35
  assert.ok(!fi.softAt(a.x, a.z, SKIP), '开场人位外包盒应生效')
  const ringAt = off => {
    const out = []
    for (let z = -6.1; z <= 6.1; z += 0.25) out.push([1.32 + off, z], [-1.32 - off, z])
    for (let x = -1.32; x <= 1.32; x += 0.25) out.push([x, -6.1 - off], [x, 6.1 + off])
    for (let k = 0; k <= 8; k++) {
      const t = (k / 8) * (Math.PI / 2)
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) out.push([sx * (1.32 + Math.cos(t) * off), sz * (6.1 + Math.sin(t) * off)])
    }
    return out
  }
  let active = 0
  for (const off of [1.5, MLD_PLAYER.radius + 0.02]) {
    let checked = 0
    let total = 0
    for (const [lx, lz] of ringAt(off)) {
      const [px, pz] = world(lx, lz)
      const on = !fi.softAt(px, pz, SKIP)
      for (let j = 0; j < 24; j++) {
        const q = query(px, pz, (j / 24) * Math.PI * 2, -0.16, MLD_PLAYER.follow)
        const h = armReach(q, fi, null)
        total++
        const was = armReach(q, oldFi, null).reach
        assert.ok(h.reach >= Math.min(was, 0.7) - 1e-9, `ring ${off} ${lx.toFixed(2)},${lz.toFixed(2)} yaw#${j} reach ${h.reach} was ${was}`)
        if (h.reach <= 0.45 + 1e-9) continue
        checked++
        if (on && h.reach < was) active++
        const [ux, uz] = local(...camAt(q, h.reach))
        const need = on ? R : 0.15
        assert.ok(shellDist(ux, uz, camY(q, h.reach)) >= need - 1e-6, `ring ${off} ${lx.toFixed(2)},${lz.toFixed(2)} yaw#${j} cam ${ux.toFixed(2)},${uz.toFixed(2)} reach ${h.reach.toFixed(2)}`)
      }
    }
    assert.ok(checked > total * 0.3, `ring ${off} checked ${checked}/${total}`)
  }
  assert.ok(active > 20, `soft box active ${active}`)
  // 贴车侧走（臂顺车身往后）：不收臂
  const [hx, hz] = world(1.32 + MLD_PLAYER.radius + 0.02, -2)
  assert.equal(armReach(query(hx, hz, Math.atan2(...world(0, 1).map((v, k) => v - [bus.x, bus.z][k])), -0.16, MLD_PLAYER.follow), fi, null).reach, MLD_PLAYER.follow)
})
