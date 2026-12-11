import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { waterSeat, blueSlide, goldSlide, waterSurfHelm, RIDE_SECONDS, WATER_CAPACITY } from './seat.ts'
import {
  createWaterGame,
  createWaterStore,
  MOUNT_SPECS,
  WATER_ECONOMY,
  LANE_LIMIT,
  SLIDE_START_T,
  SLIDE_END_T,
} from './rules.ts'
import flow from './flow.ts'
import { tsImport } from 'tsx/esm/api'

// 与应用一致地解析共享 kit 的无扩展名 TS 和 JSON 依赖。
const { default: mod } = await tsImport('./index.ts', import.meta.url)

function memStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: k => void map.delete(k),
  }
}

const site = MLD_SITES.waterWorld

test('压缩站台与上下客点对齐，首尾都从西栏开口这一侧进出', () => {
  assert.ok(Math.hypot(site.x - flow.stationBox.x, site.z - flow.stationBox.z) < 0.01)
  for (const [x, z] of [flow.load, flow.unload]) {
    assert.ok(x > site.x - 10.5 && x < site.x - 7.5)
    assert.ok(Math.abs(z - site.z) < 1.8)
  }
  assert.ok(flow.exit[0] < site.x - 10.5)
})

test('旧入口分别从地面出发，跨帧暂停后重新上座', () => {
  waterSurfHelm.active = false
  const seat = waterSeat(new THREE.Matrix4(), false)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), dir = new THREE.Vector3()
  seat(537, a, dir)
  const start = a.clone()
  seat(537.5, a, dir)
  assert.ok(a.distanceTo(start) > 0.2)
  seat(537.5, b, dir)
  assert.ok(b.equals(start))
  seat(543, a, dir)
  assert.ok(a.equals(start))
})

test('双滑道折线导出有效，且滑道压弯偏移严格控制在槽壁内且保持切向归一化', () => {
  assert.ok(goldSlide(false).length > goldSlide(true).length)
  const fn = waterSeat(new THREE.Matrix4().makeTranslation(site.x, 0, site.z), false)
  const basePos = new THREE.Vector3(), bankPos = new THREE.Vector3(), dir = new THREE.Vector3()
  waterSurfHelm.active = false
  fn(10, basePos, dir, { stage: 'ride', slot: 0, rideT: 27 })
  waterSurfHelm.active = true
  waterSurfHelm.lat = LANE_LIMIT
  waterSurfHelm.boost = 1
  fn(10, bankPos, dir, { stage: 'ride', slot: 0, rideT: 27 })
  const horiz = Math.hypot(bankPos.x - basePos.x, bankPos.z - basePos.z)
  assert.ok(horiz > 0.35 && horiz <= LANE_LIMIT + 1e-4, `压弯偏移应在槽宽内，实得 ${horiz}`)
  assert.ok(bankPos.y > basePos.y + 0.05, '压上槽壁时应伴随弧形抬升')
  assert.ok(Math.abs(dir.length() - 1) < 1e-6)
  waterSurfHelm.active = false
  waterSurfHelm.lat = 0
  waterSurfHelm.boost = 0
})

test('商业化经济与坐骑图鉴：扣券防透支、解锁永久生效、黄金挑战赛倍返、首次湿身礼防重领', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  const store = createWaterStore(st, link)

  assert.equal(store.balance(), 0)
  assert.equal(store.profile().equipped, 'wave')
  // 0 券时购买一律拒绝且不扣
  const failShow = store.buyGoldenShow()
  assert.equal(failShow.ok, false)
  assert.equal(store.balance(), 0)

  // 首次湿身礼 +2 券，第二次领为 0
  assert.equal(store.claimFirstSplash(), WATER_ECONOMY.firstSplashBonus)
  assert.equal(store.claimFirstSplash(), 0)
  assert.equal(store.balance(), 2)

  // 用 2 券引爆黄金潮汐秀
  const showOk = store.buyGoldenShow()
  assert.equal(showOk.ok, true)
  assert.equal(store.balance(), 0)
  assert.equal(store.profile().showsTriggered, 1)

  // 充值 / 赢得奖券后解锁粉钻火烈鸟（8 券）并武装黄金挑战赛（3 券）
  link.grantTickets(12, 'test')
  const buyMount = store.buyOrEquipMount('flamingo')
  assert.equal(buyMount.ok, true)
  if (buyMount.ok) assert.equal(buyMount.action, 'bought')
  assert.equal(store.profile().equipped, 'flamingo')
  assert.equal(store.balance(), 4)

  // 重复装备免费切换不扣费
  const eqWave = store.buyOrEquipMount('wave')
  assert.equal(eqWave.ok, true)
  if (eqWave.ok) assert.equal(eqWave.action, 'equipped')
  assert.equal(store.balance(), 4)

  const buyRun = store.buyGoldenRun()
  assert.equal(buyRun.ok, true)
  assert.equal(store.balance(), 1)
  // 已武装再买不重复扣费
  const buyRunAgain = store.buyGoldenRun()
  assert.equal(buyRunAgain.ok, true)
  assert.equal(store.balance(), 1)
  assert.equal(store.consumeGoldenRun(), true)
  assert.equal(store.consumeGoldenRun(), false)

  // 结算 SSS 黄金局：基础 5×2 + 首滑 3 + 首 SSS 4 = 17 券
  const rec = store.recordRun({
    score: 2800,
    maxCombo: 15,
    grade: 'SSS',
    rank: 1,
    bucketSynced: true,
    goldenRun: true,
    mount: 'flamingo',
    pickupsHit: 24,
    pickupsTotal: 30,
    board: [{ name: '我', score: 2800, me: true }],
  })
  assert.equal(rec.tickets, 17)
  assert.equal(rec.firstRide, true)
  assert.equal(rec.firstSss, true)
  assert.equal(store.rankTitle(), '潮汐之王')
  assert.equal(MOUNT_SPECS.length, 4)
})

test('激流冲浪小游戏：登塔蓄能、滑道压弯吃珠连击、涡流喷射、翻桶同频 +500 与确定性排名', () => {
  const g = createWaterGame({ seed: 2026, slot: 0, mount: 'crown', goldenRun: true })
  assert.equal(g.snapshot().totalPickups, 30)
  // 登塔段蓄能
  g.step(0.1, 10, 0, false)
  const ch = g.pulse()
  assert.equal(ch.kind, 'charge')
  assert.ok(g.snapshot().energy > 0.5)

  // 滑道段主动追踪最近道具压弯并释放涡流
  let hitCount = 0
  let syncTriggered = false
  g.step(0.05, SLIDE_START_T + 0.05, 0, false)
  const boostRes = g.pulse()
  assert.equal(boostRes.kind, 'boost')
  assert.ok(g.snapshot().boostLeft > 1.5)

  for (let t = SLIDE_START_T + 0.1; t <= SLIDE_END_T + 0.5; t += 0.05) {
    const snap = g.snapshot()
    const next = snap.pickups.find(p => !p.taken && p.u >= snap.slideU - 0.02)
    const ax = next ? Math.sign(next.lat - snap.lat) : 0
    const evs = g.step(0.05, t, ax, true)
    assert.ok(Math.abs(g.snapshot().lat) <= LANE_LIMIT + 1e-6)
    for (const e of evs) {
      if (e.type === 'pickup') hitCount++
      if (e.type === 'splash' && e.bucketSync) syncTriggered = true
    }
  }
  assert.ok(hitCount >= 10, `应至少吃到 10 枚道具，实得 ${hitCount}`)
  assert.equal(syncTriggered, true, '大水桶倾倒时落水应触发巨浪同频')
  const res = g.result()
  assert.ok(res.score >= 1500)
  assert.ok(res.rank >= 1 && res.rank <= 20)
  assert.equal(res.board.length, 5)
})

for (const mobile of [false, true]) {
  const tier = mobile ? 'mobile' : 'desktop'
  test(tier + '：20 位乘客，独立计时，全程连续，同档槽线对齐，落站后停稳', () => {
    waterSurfHelm.active = false
    const fn = waterSeat(new THREE.Matrix4().makeTranslation(site.x, 0, site.z), mobile)
    const pos = new THREE.Vector3(), dir = new THREE.Vector3()
    const slide = blueSlide(mobile).map(([x, y, z]) => new THREE.Vector3(x + site.x, y + 0.95, z + site.z))
    const seats = new Set()
    for (let slot = 0; slot < WATER_CAPACITY; slot++) {
      const read = (rideT, stage = 'ride') => fn(12345 + slot, pos, dir, { stage, slot, rideT })
      read(0, 'seating')
      assert.equal(pos.y, 1.6)
      seats.add(pos.toArray().join(','))
      const prev = pos.clone()
      let peak = 0, immersed = false
      for (let frame = 0; frame <= RIDE_SECONDS * 30; frame++) {
        read(frame / 30)
        assert.ok(prev.distanceTo(pos) < 0.3)
        assert.ok(Math.abs(dir.length() - 1) < 1e-6)
        prev.copy(pos)
        peak = Math.max(peak, pos.y)
        immersed ||= pos.y < 1
        const routeTime = frame / 30 + (6 * slot) / 19
        if (routeTime > 23.5 && routeTime < 31.5) {
          assert.ok(
            slide.slice(1).some(
              (end, i) => new THREE.Line3(slide[i], end).closestPointToPoint(pos, true, new THREE.Vector3()).distanceTo(pos) < 1e-6,
            ),
          )
        }
      }
      read(0, 'landed')
      assert.ok(pos.distanceTo(prev) < 1e-6)
      assert.ok(peak > 10.5 && immersed)
    }
    assert.equal(seats.size, 20)
  })

  test(tier + '：潮汐踏板兼容、海贝亭入口、距离裁剪与 4-DC 严控预算', t => {
    const player = { x: site.x, z: -40 }
    const m = mod.mount({
      tier,
      player,
      blocked: () => false,
      toon: {
        slot: () => new THREE.MeshBasicMaterial(),
        make: () => new THREE.MeshLambertMaterial(),
      },
    })
    const budget = m.group.userData.budget
    t.diagnostic(`${tier} ${budget.dc} DC / ${budget.tri} triangles (arch=${budget.arch}, fluid=${budget.fluid}, dyn=${budget.dyn}, pts=${budget.particles})`)
    assert.equal(m.group.children.length, 4)
    assert.equal(budget.dc, 4)
    assert.ok(budget.tri <= (mobile ? 5500 : 12000), `${tier} 三角数超预算: ${budget.tri}`)
    assert.equal(m.group.userData.exitHook.kind, 'photo')

    // 兼容原湿身踏板预约与翻桶提示契约
    m.step(0.016, 23, 0)
    assert.ok(m.interact())
    assert.match(m.hud().prompt, /1 秒/)
    m.step(0.016, 25.2, 0)
    assert.match(String(m.takeToast()), /浇了个透/)
    m.step(0.016, 25.4, 0)
    assert.equal(m.takeToast(), null)

    // 靠近出口海贝纪念亭可互动
    player.x = 271
    player.z = -58
    m.step(0.016, 26, 0.9)
    assert.match(m.hud().prompt, /秘宝/)

    // 距离裁剪
    player.x = site.x + (mobile ? 41 : 71)
    player.z = site.z
    m.step(0.016, 27, 0)
    assert.equal(m.group.visible, false)
    assert.equal(m.interact(), false)
    m.dispose()
  })
}

test('乘坐全流程闭环：入槽登塔蓄能 → 滑道接管 steer/keys/axis → 涡流喷射 → 靠岸结算发券与 reset 复位', () => {
  const player = { x: site.x, z: site.z }
  let rideState = { id: 'dream.water', stage: 'ride', slot: 0 }
  const m = mod.mount({
    tier: 'desktop',
    player,
    blocked: () => true,
    ride: () => rideState,
    toon: {
      slot: () => new THREE.MeshBasicMaterial(),
      make: () => new THREE.MeshLambertMaterial(),
    },
  })
  // 登塔段：busy 为真、有 keys 与 hud、按 F 蓄能
  m.step(0.05, 5, 0)
  assert.equal(m.busy(), true)
  assert.equal(m.steer(), null)
  assert.ok(m.keys() && m.keys().length >= 3)
  assert.match(m.hud().prompt, /蓄能/)
  assert.equal(m.interact(), true)

  // 推进至滑道中段：接管 steer='压弯' 与 axis
  for (let i = 0; i < 250; i++) m.step(0.1, 5 + i * 0.1, 0)
  assert.equal(m.steer(), '压弯')
  m.axis(0.8, 0)
  m.step(0.1, 30.2, 0.4)
  assert.equal(m.interact(), true)
  assert.ok(Math.abs(waterSurfHelm.lat) <= LANE_LIMIT + 1e-6)

  // 离座 landed：释放 busy / steer，吐结算 toast，reset 清空状态
  rideState = { id: 'dream.water', stage: 'landed', slot: 0 }
  m.step(0.05, 35, 0.4)
  assert.equal(m.busy(), false)
  assert.equal(m.steer(), null)
  const msgs = []
  for (let i = 0; i < 10; i++) {
    const s = m.takeToast()
    if (!s) break
    msgs.push(typeof s === 'string' ? s : s.text)
  }
  assert.ok(msgs.some(s => /冲浪/.test(s) && /奖券/.test(s)), `结算应播报冲浪等级与奖券，实得: ${msgs.join(' | ')}`)
  m.reset()
  assert.equal(waterSurfHelm.active, false)
  m.dispose()
})
