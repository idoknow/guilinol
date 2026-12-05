import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// 与同目录其他项目测试一致：补 Vite 式无扩展名导入（只影响本测试进程）。
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}`))

const L = await import('./layout.ts')
const { veniceSeat, noteApproach, resetSeat } = await import('./seat.ts')
const { default: flow } = await import('./flow.ts')

// 与 MLD_SITES.pinkHouse 同口径；rot 取 0（临街 = +z）与 π 两种都验。
const FRAMES = [0, Math.PI].map(ry => ({ x: -9.5, z: -137, ry, hw: 4.5, hd: 3.5 }))
const flat = () => 0
const vec = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this } })
const inBox = (b, x, z, m = 0) => Math.abs(x - b[0]) < b[2] + m && Math.abs(z - b[1]) < b[3] + m

test('flow 为商店占位：{}（stall 框架不接管）', () => {
  assert.deepEqual(flow, {})
})

test('12 席站位互异且不重叠', () => {
  assert.equal(L.CAPACITY, 12)
  assert.equal(L.SLOT_OFFSETS.length, 12)
  assert.deepEqual(L.SLOT_OFFSETS[0], [0, 0])
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) {
    const d = Math.hypot(L.SLOT_OFFSETS[i][0] - L.SLOT_OFFSETS[j][0], L.SLOT_OFFSETS[i][1] - L.SLOT_OFFSETS[j][1])
    assert.ok(d >= 0.5, `slot ${i}/${j} 太近 ${d}`)
  }
})

test('路线：每席每帧都在内壳里、不穿柜台货架展台，过门时零偏移', () => {
  const f = FRAMES[0]
  for (let slot = 0; slot < 12; slot++) {
    for (let u = 0; u <= L.TOUR_S + 1e-9; u += 0.1) {
      const p = L.tourPose(u, slot, null)
      if (p.lz < f.hd - 0.2) {
        assert.ok(Math.abs(p.lx) < L.innerHW(f) - 0.3, `slot ${slot} u ${u.toFixed(1)} 出左右墙 ${p.lx}`)
        assert.ok(p.lz > -L.innerHD(f) + 0.3, `slot ${slot} u ${u.toFixed(1)} 出后墙`)
        for (const b of L.OBSTACLES) assert.ok(!inBox(b, p.lx, p.lz, 0.3), `slot ${slot} u ${u.toFixed(1)} 撞陈设 ${b}`)
      }
      // 过门（门洞 ±1.5 m）：lz 在门墙附近时必须在门洞内
      if (Math.abs(p.lz - f.hd) < 0.3) assert.ok(Math.abs(p.lx) < L.DOOR_HW - 0.2, `slot ${slot} u ${u.toFixed(1)} 不在门洞 ${p.lx}`)
    }
  }
})

test('路线连续无瞬移：相邻 0.05 s 步长 ≤ 0.25 m；终点 = 门前 5 m（spec.exit）', () => {
  let prev = L.tourPose(0, 0, [-1.5, 8])
  assert.deepEqual([prev.lx, prev.lz], [-1.5, 8], '起点 = 玩家按 F 位置')
  for (let u = 0.05; u <= L.TOUR_S + 1e-9; u += 0.05) {
    const p = L.tourPose(u, 0, [-1.5, 8])
    assert.ok(Math.hypot(p.lx - prev.lx, p.lz - prev.lz) < 0.25, `u ${u.toFixed(2)} 跳变`)
    prev = p
  }
  const end = L.tourPose(L.TOUR_S, 0, null)
  assert.ok(Math.hypot(end.lx - 0, end.lz - 5) < 1e-6)
})

test('远处按 F（>14 m）退回门前起步；路线覆盖橱窗 → 货架 → 柜台', () => {
  const p0 = L.tourPose(0, 0, [60, 60])
  assert.deepEqual([p0.lx, p0.lz], [0, 5.2])
  const near = (u, b) => { const p = L.tourPose(u, 0, null); return Math.hypot(p.look[0] - b[0], p.look[1] - b[1]) < 1.3 }
  assert.ok(near(8, L.SHOW_L), '看橱窗')
  assert.ok(near(14, L.SHELF_L), '看货架')
  assert.ok(near(20, L.COUNTER), '看柜台')
})

test('座位函数：世界系位姿、起步接玩家位置、终点回门前、多槽位互异', () => {
  for (const f of FRAMES) {
    resetSeat()
    const seat = veniceSeat(f, flat)
    const eye = vec()
    const fwd = vec()
    const [fx, fz] = L.toWorld(f, 2, 9)
    noteApproach(fx, fz, 0)
    assert.equal(seat(1, eye, fwd), true)
    assert.ok(Math.hypot(eye.x - fx, eye.z - fz) < 1e-6, '起点接 F 位置')
    assert.ok(Math.abs(eye.y - L.EYE) < 1e-9)
    // 走完整程（每 1/30 s 一帧）
    let t = 1
    for (; t < 1 + L.TOUR_S; t += 1 / 30) seat(t, eye, fwd)
    const [ex, ez] = L.toWorld(f, 0, 5)
    assert.ok(Math.hypot(eye.x - ex, eye.z - ez) < 0.05, '终点 = 门前 5 m')
    assert.ok(Math.hypot(fwd.x, fwd.z) > 1, '朝向有水平分量')
    // 多槽位：站位阶段（开始后 8 s，橱窗前）12 席眼位两两不同
    const es = []
    for (let slot = 0; slot < 12; slot++) {
      const e = vec()
      const g = veniceSeat(f, flat)
      g(0, vec(), vec(), { stage: 'ride', rideT: 0, slot })
      for (let tt = 1 / 30; tt <= 8; tt += 1 / 30) g(tt, e, vec(), { stage: 'ride', rideT: tt, slot })
      es.push(e)
    }
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) assert.ok(Math.hypot(es[i].x - es[j].x, es[i].z - es[j].z) > 0.4, `slot ${i}/${j} 重叠`)
  }
})

test('逛店中不被 noteApproach 覆盖起点；停 0.5 s 后新一趟用新位置', () => {
  const f = FRAMES[0]
  resetSeat()
  const seat = veniceSeat(f, flat)
  const eye = vec()
  const a = L.toWorld(f, -3, 8)
  noteApproach(a[0], a[1], 0)
  seat(1, eye, vec())
  const b = L.toWorld(f, 3, 9)
  noteApproach(b[0], b[1], 1.2) // 逛店进行中（距上次调用 0.2 s）：忽略
  seat(1.2, eye, vec())
  noteApproach(b[0], b[1], 3) // 间断 > 0.5 s：记下
  seat(3, eye, vec())
  assert.ok(Math.hypot(eye.x - b[0], eye.z - b[1]) < 1e-6, '新一趟起点 = 新按 F 位置')
})

test('展架候选：避开被占点，全占时回退', () => {
  const f = FRAMES[0]
  const first = L.chooseStand(f, () => false)
  assert.deepEqual([first.lx, first.lz], L.STAND_SPOTS[0])
  const second = L.chooseStand(f, (x, z) => Math.hypot(x - L.toWorld(f, ...L.STAND_SPOTS[0])[0], z - L.toWorld(f, ...L.STAND_SPOTS[0])[1]) < 1)
  assert.deepEqual([second.lx, second.lz], L.STAND_SPOTS[1])
  const last = L.chooseStand(f, () => true)
  assert.deepEqual([last.lx, last.lz], L.STAND_SPOTS[2])
})

test('面具彩蛋：4 色 4 句提示，第 4 次是金', () => {
  assert.equal(L.MASK_COLORS.length, 4)
  assert.equal(L.MASK_TOASTS.length, 4)
  assert.equal(L.MASK_COLORS[L.MASK_GOLD_AT - 1], 0xf0c030)
  assert.match(L.MASK_TOASTS[3], /金面具/)
})

test('内壳判定 nearShop：门廊 / 店内 true，侧面 / 远处 false', () => {
  for (const f of FRAMES) {
    for (const [lx, lz, want] of [[0, 0, true], [0, 4.5, true], [0, 6, false], [8, 0, false], [0, -5, false]]) {
      const [x, z] = L.toWorld(f, lx, lz)
      assert.equal(L.nearShop(f, x, z), want, `${lx},${lz}`)
    }
  }
})
