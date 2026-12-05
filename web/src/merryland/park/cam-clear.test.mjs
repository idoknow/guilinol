// IDOK-644 V2 跟拍镜头不穿体块：臂长求解（占地 + 体块三角）、平滑收放、模式分流。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BoomSmoother,
  CamLead,
  FootprintIndex,
  HARD_GAP,
  IN_S,
  LEAD_MAX_M,
  MIN_REACH,
  RAIL_TOP_M,
  RELEASE_HOLD_S,
  TriGrid,
  TriSet,
  armMode,
  armReach,
  footTop,
  newArmHit,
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

/** 玩家站 (x, 0, z)、yaw / pitch（同 player.ts 约定：臂 = (sin·cp, −sin p, cos·cp)）。 */
function query(x, z, yaw, pitch, boom) {
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const sy = Math.sin(yaw)
  const cy = Math.cos(yaw)
  return {
    lx: x, ly: 1.45, lz: z,
    bx: sy * cp, by: -sp, bz: cy * cp,
    boom, feetY: 0,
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

test('性能：1 万个散布三角，单次 5 射线臂长求解 < 0.5 ms', () => {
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
  const t0 = performance.now()
  for (let i = 0; i < 500; i++) armReach(q, null, g)
  const ms = (performance.now() - t0) / 500
  assert.ok(ms < 0.5, `${ms} ms`)
})
