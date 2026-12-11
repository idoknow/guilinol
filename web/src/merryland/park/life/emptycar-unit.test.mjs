import assert from 'node:assert/strict'
import test from 'node:test'
import { PLAYER_GROUP } from './ride-groups.ts'
import { SPAWN_MIN_CAM_M, spawnHidden, spreadSeats, stackOffset } from './sim.ts'

function makeRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function assertNear(actual, expected, eps, msg) {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg}：actual=${actual}, expected=${expected}`)
}

test('spawnHidden：距离与朝向余弦判定（[1,0] 与 [0,-1]）', () => {
  assert.equal(SPAWN_MIN_CAM_M, 15)

  assert.equal(spawnHidden(20, 0, 0, 0, [1, 0]), false)
  assert.equal(spawnHidden(-20, 0, 0, 0, [1, 0]), true)
  assert.equal(spawnHidden(-10, 0, 0, 0, [1, 0]), false)
  assert.equal(spawnHidden(0, 20, 0, 0, [1, 0]), true)
  assert.equal(spawnHidden(20, 20, 0, 0, [1, 0]), false)
  assert.equal(spawnHidden(0, 0, 0, 0, [1, 0]), false)

  // 旋转至朝向 [0, -1]
  assert.equal(spawnHidden(0, -20, 0, 0, [0, -1]), false)
  assert.equal(spawnHidden(0, 20, 0, 0, [0, -1]), true)
  assert.equal(spawnHidden(0, 10, 0, 0, [0, -1]), false)
  assert.equal(spawnHidden(20, 0, 0, 0, [0, -1]), true)
  assert.equal(spawnHidden(20, -20, 0, 0, [0, -1]), false)
  assert.equal(spawnHidden(0, 0, 0, 0, [0, -1]), false)

  // 非零相机坐标平移一致
  assert.equal(spawnHidden(10, 15, 10, -5, [0, -1]), true)
  assert.equal(spawnHidden(10, -25, 10, -5, [0, -1]), false)
})

test('spreadSeats：单节同组合并后均匀撒开', () => {
  const seats = [[0, 1], [2], [3], [4]]
  const group = [PLAYER_GROUP, -1, 5, 5]
  const layout = { capacity: 24, car: 24, row: 24 }

  assert.equal(spreadSeats(seats, group, layout), true)
  // T=5、19 空座、3 单元：起座 0、2 + floor(19/3)=8、3 + floor(38/3)=15
  assert.deepEqual(seats, [[0, 1], [8], [15], [16]])

  const flat = seats.flat()
  assert.equal(new Set(flat).size, flat.length, '全体座号应无重复')
  for (const s of flat) {
    assert.ok(s >= 0 && s < 24, `座号越界：${s}`)
  }
})

test('spreadSeats：多节按用到的节均匀拉开且节内位置不变', () => {
  const seats = [[0, 1], [2], [3]]
  const group = [PLAYER_GROUP, 7, 7]
  const layout = { capacity: 16, car: 2, row: 2 }

  assert.equal(spreadSeats(seats, group, layout), true)
  assert.deepEqual(seats, [[0, 1], [8], [9]])
})

test('spreadSeats：会拆组的分配不改（多节同组跨节、单节同组不相邻）', () => {
  // 多节 car = 2：玩家带两位同伴占 0..2 跨了节 0、1
  const a = [[0, 1, 2], [3]]
  assert.equal(spreadSeats(a, [PLAYER_GROUP, -1], { capacity: 16, car: 2, row: 2 }), false)
  assert.deepEqual(a, [[0, 1, 2], [3]])
  // 多节：同组两个 pick 分在两节
  const b = [[1], [2]]
  assert.equal(spreadSeats(b, [4, 4], { capacity: 16, car: 2, row: 2 }), false)
  assert.deepEqual(b, [[1], [2]])
  // 单节：同组号隔开出现
  const c = [[0], [1], [2]]
  assert.equal(spreadSeats(c, [3, -1, 3], { capacity: 24, car: 24, row: 24 }), false)
  assert.deepEqual(c, [[0], [1], [2]])
})

test('spreadSeats：满座（T >= C）与重号返回 false 且原地不改', () => {
  const full = [[0, 1], [2], [3]]
  const fullBefore = full.map(s => [...s])
  assert.equal(spreadSeats(full, [PLAYER_GROUP, -1, -1], { capacity: 4, car: 4, row: 4 }), false)
  assert.deepEqual(full, fullBefore)

  const over = [[0, 1], [2], [3]]
  const overBefore = over.map(s => [...s])
  assert.equal(spreadSeats(over, [PLAYER_GROUP, -1, -1], { capacity: 3, car: 3, row: 3 }), false)
  assert.deepEqual(over, overBefore)

  const dup = [[0, 1], [1], [2]]
  const dupBefore = dup.map(s => [...s])
  assert.equal(spreadSeats(dup, [PLAYER_GROUP, 2, -1], { capacity: 12, car: 12, row: 12 }), false)
  assert.deepEqual(dup, dupBefore)
})

test('spreadSeats：随机性质测（200 例单节，无重、在界、同组连续、撒得匀）', () => {
  const rand = makeRng(20260644)
  const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1))

  for (let trial = 0; trial < 200; trial++) {
    const C = randInt(8, 48)
    let seats, group, units, T

    // 生成 ≥ 2 单元、T < C 且至少末单元会产生位移的连号分配
    for (;;) {
      const targetT = randInt(2, C - 2)
      seats = []
      group = []
      units = []
      let cursor = 0
      let nextGid = 1

      while (cursor < targetT) {
        const remain = targetT - cursor
        const sz = Math.min(remain, randInt(1, 4))
        const startPick = seats.length
        const gid = sz === 1 && rand() < 0.5 ? -1 : nextGid++

        if (sz === 1 || rand() < 0.5) {
          const arr = []
          for (let j = 0; j < sz; j++) arr.push(cursor + j)
          seats.push(arr)
          group.push(gid)
        } else {
          // 同组拆成多个相邻 pick，验证合成单元
          let left = sz
          let pos = cursor
          while (left > 0) {
            const take = randInt(1, left)
            const arr = []
            for (let j = 0; j < take; j++) arr.push(pos + j)
            seats.push(arr)
            group.push(gid)
            pos += take
            left -= take
          }
        }

        units.push({ startPick, endPick: seats.length, sz })
        cursor += sz
      }

      T = cursor
      const lastCum = T - units[units.length - 1].sz
      if (units.length >= 2 && lastCum * (C - T) >= T) break
    }

    const ok = spreadSeats(seats, group, { capacity: C, car: C, row: C })
    assert.equal(ok, true, `trial=${trial} C=${C} T=${T} 应返回 true`)

    const flat = seats.flat()
    assert.equal(flat.length, T, `trial=${trial} 总人数不变`)
    assert.equal(new Set(flat).size, T, `trial=${trial} 不应有重号`)
    for (const s of flat) {
      assert.ok(Number.isInteger(s) && s >= 0 && s < C, `trial=${trial} 座号越界 ${s} / ${C}`)
    }

    const spans = []
    for (let u = 0; u < units.length; u++) {
      const { startPick, endPick, sz } = units[u]
      const uSeats = []
      for (let p = startPick; p < endPick; p++) uSeats.push(...seats[p])
      assert.equal(uSeats.length, sz, `trial=${trial} 单元 ${u} 座数不变`)
      for (let k = 1; k < uSeats.length; k++) {
        assert.equal(uSeats[k], uSeats[k - 1] + 1, `trial=${trial} 单元 ${u} 同组应连续`)
      }
      spans.push({ start: uSeats[0], end: uSeats[uSeats.length - 1], sz })
    }

    // 空座平均插进单元之间：首单元从 0 号起，单元间空座与末尾空座两两相差 ≤ 1
    assert.equal(spans[0].start, 0, `trial=${trial} 首单元应从 0 号起`)
    let minGap = Infinity
    let maxGap = -Infinity
    for (let u = 0; u < spans.length; u++) {
      const gap = (u + 1 < spans.length ? spans[u + 1].start : C) - (spans[u].end + 1)
      assert.ok(gap >= 0, `trial=${trial} 单元 ${u} 与后一单元不应重叠`)
      if (gap < minGap) minGap = gap
      if (gap > maxGap) maxGap = gap
    }
    assert.ok(maxGap - minGap <= 1, `trial=${trial} 空座极差 ${maxGap - minGap} > 1`)
  }
})

test('stackOffset：距离、长度、周期 6 与非法 slot 兜底', () => {
  const yaws = [0, 0.7, -2.1, Math.PI]
  const out = { x: 0, z: 0 }

  for (const yaw of yaws) {
    const pts = []
    for (let slot = 0; slot < 6; slot++) {
      out.x = 99
      out.z = -99
      stackOffset(slot, yaw, out)
      pts.push({ x: out.x, z: out.z })
      assert.ok(Math.hypot(out.x, out.z) <= 0.85, `yaw=${yaw} slot=${slot} 偏移长度超限`)
    }

    assertNear(pts[0].x, 0, 1e-12, `yaw=${yaw} slot 0 x`)
    assertNear(pts[0].z, 0, 1e-12, `yaw=${yaw} slot 0 z`)

    for (let a = 0; a < 6; a++) {
      for (let b = a + 1; b < 6; b++) {
        const d = Math.hypot(pts[a].x - pts[b].x, pts[a].z - pts[b].z)
        assert.ok(d >= 0.6 - 1e-9, `yaw=${yaw} slot ${a}-${b} 距离过近：${d}`)
      }
    }

    out.x = 99
    out.z = -99
    stackOffset(6, yaw, out)
    assertNear(out.x, pts[0].x, 1e-12, `yaw=${yaw} slot 6 与 slot 0 x 一致`)
    assertNear(out.z, pts[0].z, 1e-12, `yaw=${yaw} slot 6 与 slot 0 z 一致`)

    for (const bad of [-1, Number.NaN]) {
      out.x = 99
      out.z = -99
      stackOffset(bad, yaw, out)
      assertNear(out.x, 0, 1e-12, `yaw=${yaw} slot=${bad} x 应回落 0`)
      assertNear(out.z, 0, 1e-12, `yaw=${yaw} slot=${bad} z 应回落 0`)
    }
  }
})

test('stackOffset：yaw=0 方向（slot 3 在 +Z 身后，slot 1 在 +X 右侧）', () => {
  const out = { x: 99, z: -99 }

  stackOffset(3, 0, out)
  assertNear(out.x, 0, 1e-12, 'slot 3 x')
  assertNear(out.z, 0.6, 1e-12, 'slot 3 z')

  stackOffset(1, 0, out)
  assertNear(out.x, 0.6, 1e-12, 'slot 1 x')
  assertNear(out.z, 0, 1e-12, 'slot 1 z')
})
