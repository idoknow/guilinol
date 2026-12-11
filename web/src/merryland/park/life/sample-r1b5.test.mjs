// R1b-5「入园 30 秒样板」纯数据单测：分镜 / 大设施相位与尖叫 / 夸张高度 / 吉祥物巡游线 / 城墙缝。零 THREE / DOM。
// 不改任何旧断言；由 merryland.test.mjs 末尾 import 挂入。
import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SHOTS_ALL, MLD_SHOTS_PROBE, MLD_SHOTS_SAMPLE, chinaWallSouthEnd, localToWorld } from '../../contract.ts'
import { insideObstacle, walkable } from '../../collision.ts'
import { PLAN_ENABLED } from '../plan.ts'
import { CHINA_LAYOUT, CHINA_PAVE, shopYaw } from '../lands/china/spec.ts'
import { GATE_HEIGHT_K, GATE_SPEC, MASCOT_ROCK_K } from '../lands/gate/spec.ts'
import { BIG_RIDE_SCREAM, bigRideCues, bigRideSounds, rideHeightK, rideMoving } from './ride-phase.ts'

const BIG5 = ['flyingTower', 'bungee', 'pirateShip', 'hongtianlei', 'coaster']
const ALL6 = [...BIG5, 'extremeSpin']

test('R1b-5 分镜：MLD_SHOTS_SAMPLE 7 帧（t = 0/5/…/30 s）全部落在可走地面，探针表 = ALL + SAMPLE', () => {
  assert.equal(MLD_SHOTS_SAMPLE.length, 7)
  for (const [i, s] of MLD_SHOTS_SAMPLE.entries()) {
    assert.ok(s.name.includes(`t${i * 5}`), `第 ${i + 1} 帧应标 t${i * 5}：${s.name}`)
    assert.ok(walkable(s.x, s.z), `${s.name} (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`)
    assert.ok(Number.isFinite(s.yaw) && s.boom > 0, s.name)
  }
  assert.equal(MLD_SHOTS_PROBE.length, MLD_SHOTS_ALL.length + MLD_SHOTS_SAMPLE.length)
  assert.equal(MLD_SHOTS_PROBE.length, 16)
  for (let i = 0; i < MLD_SHOTS_SAMPLE.length; i++) assert.equal(MLD_SHOTS_PROBE[MLD_SHOTS_ALL.length + i], MLD_SHOTS_SAMPLE[i])
})

test('R1b-5 大设施：6 座 L1 夸张高度系数 ≥ 1.3（规划启用时）', () => {
  if (!PLAN_ENABLED) return
  for (const id of ['flyingTower', 'bungee', 'pirateShip', 'hongtianlei', 'coasterStation', 'extremeSpin']) {
    assert.ok(rideHeightK(id) >= 1.3, `${id} k = ${rideHeightK(id)}`)
  }
  assert.ok(GATE_HEIGHT_K >= 1.3 && MASCOT_ROCK_K >= 1.3)
  assert.equal(GATE_SPEC.exaggeration.height, GATE_HEIGHT_K)
})

test('R1b-5 大设施：任意时刻 ≥ 2 座在运转（极限旋转常转 + 其余 5 座窗口错开，360 s 全周期）', () => {
  let minAll = Infinity
  let minBig = Infinity
  let busy = 0
  const N = 360 * 4
  for (let i = 0; i < N; i++) {
    const t = i / 4
    const big = BIG5.filter(id => rideMoving(id, t)).length
    const all = ALL6.filter(id => rideMoving(id, t)).length
    minBig = Math.min(minBig, big)
    minAll = Math.min(minAll, all)
    if (big >= 2) busy++
  }
  assert.ok(minAll >= 2, `最少同时运转 ${minAll}`)
  assert.ok(minBig >= 1, `5 座大设施最少同时运转 ${minBig}`)
  assert.ok(busy / N >= 0.75, `≥ 2 座大设施同时运转的时间占比 ${(busy / N).toFixed(2)}`)
})

test('R1b-5 尖叫挂相位：240 s 内每路尖叫都触发、只在设施运转时触发；异常步长不触发', () => {
  const ids = Object.values(BIG_RIDE_SCREAM)
  const count = new Map(ids.map(id => [id, 0]))
  const rideOf = new Map(Object.entries(BIG_RIDE_SCREAM).map(([ride, id]) => [id, ride]))
  const buf = []
  for (let i = 1; i <= 240 * 60; i++) {
    const t0 = (i - 1) / 60
    const t1 = i / 60
    for (const id of bigRideCues(t0, t1, buf)) {
      assert.ok(count.has(id), `未知声源 ${id}`)
      count.set(id, count.get(id) + 1)
      assert.ok(rideMoving(rideOf.get(id), t1), `${id} 在 ${t1.toFixed(2)} s 触发时设施未运转`)
    }
  }
  for (const id of ids) assert.ok(count.get(id) >= 4, `${id} 240 s 内只触发 ${count.get(id)} 次`)
  assert.ok(Math.abs(count.get(BIG_RIDE_SCREAM.bungee) - 8) <= 1, '蹦极 30 s 一轮')
  assert.ok(Math.abs(count.get(BIG_RIDE_SCREAM.hongtianlei) - 5.5) <= 1, '轰天雷 44 s 一轮')
  assert.ok(Math.abs(count.get(BIG_RIDE_SCREAM.coaster) - 18) <= 1, '过山车 71 s 一班 3 圈 6 声（240 s = 3 班）')
  assert.deepEqual(bigRideCues(10, 12), [], '步长 > 1 s（切后台回来）不补发')
  assert.deepEqual(bigRideCues(12, 12), [])
  assert.deepEqual(bigRideCues(12, 11), [])
})

test('R1b-5 尖叫声源：4 路 scream、只由相位事件触发（attraction 置位）、湖面远传', () => {
  const s = bigRideSounds()
  assert.equal(s.length, 4)
  const ids = new Set(Object.values(BIG_RIDE_SCREAM))
  for (const src of s) {
    assert.equal(src.kind, 'scream')
    assert.ok(ids.has(src.id), src.id)
    assert.ok(typeof src.attraction === 'string' && src.attraction.length > 0, `${src.id} 缺 attraction`)
    assert.ok(src.radiusM >= 250, `${src.id} radiusM ${src.radiusM}`)
    assert.ok(src.gain > 0 && src.gain <= 0.4)
  }
  assert.equal(new Set(s.map(x => x.id)).size, 4)
})

test('R1b-5 吉祥物 #2：中国城城门广场巡游线每点可走', () => {
  const loop = CHINA_LAYOUT.mascotLoop
  assert.ok(loop.length >= 4)
  for (const [x, z] of loop) assert.ok(walkable(x, z), `(${x.toFixed(1)}, ${z.toFixed(1)})`)
})

test('R1b-5 宿主问题：中国城西城墙南端补到园区北围墙（不留钻出缝）', () => {
  const pk = MLD_PARK
  const end = chinaWallSouthEnd()
  assert.ok(end >= pk.chinaWallSouthZ)
  assert.ok(insideObstacle(pk.chinaWallX, end - 0.2), '城墙南端实心')
  const [a, b] = pk.fenceNorth
  const t = (pk.chinaWallX - a[0]) / (b[0] - a[0])
  assert.ok(t >= 0 && t <= 1, '西城墙线落在北围墙 x 区间内')
  const zf = a[1] + (b[1] - a[1]) * t
  assert.ok(end >= zf - 0.3, `城墙南端 ${end.toFixed(2)} 未接上围墙 ${zf.toFixed(2)}`)
})

test('R1b-5 宿主问题 2/3：城门前石板广场 + 精舍街整幅石面盖到两侧每间店面门脸（不露草条）', () => {
  const segDist = (x, z, [ax, az], [bx, bz]) => {
    const dx = bx - ax
    const dz = bz - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
    return Math.hypot(x - (ax + dx * t), z - (az + dz * t))
  }
  assert.ok(CHINA_PAVE.forecourt.length >= 1 && CHINA_PAVE.forecourt[0].r >= 10, '城门前石板广场 r ≥ 10 m')
  const [st] = CHINA_PAVE.street
  assert.ok(st.line.length >= 3)
  for (const s of MLD_CHINA_SHOPS) {
    const f = localToWorld(s.x, s.z, shopYaw(s), 0, s.hd ?? 3)
    let d = Infinity
    for (let i = 0; i + 1 < st.line.length; i++) d = Math.min(d, segDist(f.x, f.z, st.line[i], st.line[i + 1]))
    assert.ok(d <= st.half, `精舍 (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) 门脸距街心 ${d.toFixed(2)} > 铺面半宽 ${st.half}`)
  }
})
