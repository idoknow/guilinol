// IDOK-644 笑满天：纯逻辑单测（node --experimental-strip-types --test web/src/merryland/merryland.test.mjs）
import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY_MS, EPOCH_MS, GAME_HOUR_MS, hourAt } from '../../../lib/world-time.ts'
import {
  MLD_DECKS,
  MLD_OBSTACLES,
  MLD_PARK,
  MLD_REAL_ZONES,
  MLD_SHOTS,
  MLD_STOP,
  MLD_ZONE_LABEL,
  axisPoint,
  localToWorld,
  returnDoorPoint,
  stopLanding,
  stopLocalToWorld,
  worldToStopLocal,
} from './contract.ts'
import { MLD_SCHEDULE, busPoseAt, departHour, formatCountdown, rehearsalOffsetMs, scheduleAt, statusLine } from './schedule.ts'
import { deckAt, floorAt, insideObstacle, isWater, onBridge, resolveMove, walkable, zoneAt } from './collision.ts'
import { SURVEY_BRIDGES, SURVEY_POIS, bridgeAxis, lonLatToPark, parkToLonLat, polylineLength } from './park/survey.ts'
import { P, PLAN_BRIDGES, PLAN_ENABLED, PLAN_POIS, PLAN_TERRAIN } from './park/plan.ts'
import { PLAN_BRIDGE_LENGTHS, PLAN_ENTRY_ROUTE, PLAN_PROFILE, RAFTING_PLAN_FROM, rigidRing } from './park/plan/anchors.ts'
import { HILL, WATER_Y, groundHeight, terrainHeight } from './park/terrain.ts'

const H = GAME_HOUR_MS
const dayStart = EPOCH_MS + 30 * DAY_MS
const at = hour => dayStart + hour * H

test('departure is pinned at 10:00 world time and the phases run in order', () => {
  assert.equal(departHour, 10)
  const order = []
  for (let h = 7; h < 11; h += 1 / 120) {
    const p = scheduleAt(at(h)).phase
    if (order.at(-1) !== p) order.push(p)
  }
  assert.deepEqual(order, ['idle', 'arriving', 'boarding', 'lastCall', 'closing', 'departing', 'idle'])
  const d = scheduleAt(at(9.9))
  assert.equal(d.departAtMs, at(10))
  assert.ok(Math.abs(hourAt(d.departAtMs) - 10) < 1e-9)
  assert.equal(scheduleAt(at(10)).phase, 'closing')
  assert.equal(scheduleAt(at(10 - 1e-6)).phase, 'lastCall')
})

test('real-world Beijing time gate: must be >= 10:00 BJ before matching game 10:00 departure', () => {
  const bj = (h, m = 0) => Date.UTC(2026, 11, 8, h, m, 0) - 8 * 3_600_000
  // 北京时间 09:59：即便游戏时钟在 09:30（候客窗），也不发车不放行
  const before = scheduleAt(at(9.5), 0, bj(9, 59))
  assert.equal(before.parkClosed, true)
  assert.equal(before.bjBeforeOpen, true)
  assert.equal(before.boardable, false)
  assert.equal(before.busPresent, false)
  assert.equal(before.pillWindow, false)
  assert.equal(statusLine(before).title, '未到开园时间')
  // 北京时间 10:00：立刻放行并匹配游戏上午 10:00 班次（09:30 正在候客上车）
  const open = scheduleAt(at(9.5), 0, bj(10, 0))
  assert.equal(open.parkClosed, false)
  assert.equal(open.phase, 'boarding')
  assert.equal(open.boardable, true)
  assert.equal(open.busPresent, true)
  assert.equal(statusLine(open).title, '候客上车')
  // 北京时间 10:00 + 游戏 12:00：已开园，等待下一班游戏上午 10:00
  const waitGame = scheduleAt(at(12), 0, bj(10, 0))
  assert.equal(waitGame.parkClosed, false)
  assert.equal(waitGame.phase, 'idle')
  assert.equal(waitGame.boardable, false)
  // 北京时间 22:30：闭园后即便游戏 09:30 也不发班
  const closed = scheduleAt(at(9.5), 0, bj(22, 30))
  assert.equal(closed.parkClosed, true)
  assert.equal(closed.bjBeforeOpen, false)
  assert.equal(closed.boardable, false)
  assert.equal(closed.busPresent, false)
  assert.equal(statusLine(closed).title, '今日已闭园')
})

test('boarding window and bus presence follow the timetable', () => {
  assert.equal(scheduleAt(at(8)).boardable, false)
  assert.equal(scheduleAt(at(8)).busPresent, false)
  assert.equal(scheduleAt(at(8.6)).phase, 'arriving')
  assert.equal(scheduleAt(at(9)).boardable, true)
  assert.equal(scheduleAt(at(9.9)).boardable, true)
  assert.equal(scheduleAt(at(10.02)).boardable, false)
  assert.equal(scheduleAt(at(10.2)).phase, 'departing')
  assert.equal(scheduleAt(at(12)).phase, 'idle')
  // 停运：下一班是游戏次日 10:00
  const idle = scheduleAt(at(12))
  assert.equal(idle.departAtMs, at(10) + DAY_MS)
  assert.equal(idle.msToDepart, 22 * H)
  assert.ok(idle.msToArrive > 0 && idle.msToArrive < idle.msToDepart)
  assert.equal(scheduleAt(at(6)).pillWindow, false)
  assert.equal(scheduleAt(at(7.5)).pillWindow, true)
})

test('rehearsal offset only shifts the timetable', () => {
  const now = at(3.25)
  for (const lead of [80, 30, 5, 600]) {
    const off = rehearsalOffsetMs(now, lead)
    const s = scheduleAt(now, off)
    assert.ok(Math.abs(s.msToDepart - lead * 1000) < 1, `lead ${lead}: ${s.msToDepart}`)
  }
  const def = scheduleAt(now, rehearsalOffsetMs(now))
  assert.equal(def.phase, 'arriving')
  assert.equal(Math.round(def.msToDepart / 1000), MLD_SCHEDULE.rehearsalLeadS)
  // 世界时间（天色）不受影响：offset 不改 hourAt(now)
  assert.ok(Math.abs(hourAt(now) - 3.25) < 1e-9)
})

test('bus pose docks, opens the door and leaves', () => {
  const pose = h => busPoseAt(scheduleAt(at(h)), MLD_STOP.approach, MLD_STOP.leave, MLD_STOP.fadeSpan)
  assert.equal(pose(6).visible, false)
  const enter = pose(8.5 + 1e-4)
  assert.ok(enter.visible && enter.s < -MLD_STOP.approach + 1 && enter.alpha < 0.2)
  assert.ok(pose(8.7).s > enter.s)
  assert.equal(pose(9.2).s, 0)
  assert.ok(pose(9.2).door > 0.99)
  assert.ok(pose(10.06).door < 0.2)
  assert.ok(pose(10.3).s > 0)
  assert.equal(formatCountdown(61_400), '01:02')
  assert.equal(formatCountdown(3_900_000), '1小时05分')
  assert.equal(statusLine(scheduleAt(at(9.5))).title, '候客上车')
})

test('stop frame round-trips and the landing faces the bus lane', () => {
  const p = stopLocalToWorld(3, -2)
  const back = worldToStopLocal(p.x, p.z)
  assert.ok(Math.abs(back.x - 3) < 1e-9 && Math.abs(back.z + 2) < 1e-9)
  const land = stopLanding()
  assert.ok(Math.hypot(land.x - MLD_STOP.world.x, land.z - MLD_STOP.world.z) < 2)
  const look = { x: -Math.sin(land.yaw), z: -Math.cos(land.yaw) }
  const local = worldToStopLocal(land.x + look.x, land.z + look.z)
  assert.ok(local.z < MLD_STOP.land.z, 'landing looks toward the lane (−z)')
})

// ── v2 · 测绘真值与规划系世界 ────────────────────────────────────────────────

test('survey projection: wind-rain bridge is 92.8 m and all 5 bridges match survey & plan lengths', () => {
  const a = lonLatToPark(110.6708017, 25.586868)
  const b = lonLatToPark(110.6699176, 25.5871109)
  const len = Math.hypot(b.x - a.x, b.z - a.z)
  assert.ok(Math.abs(len - 92.8) <= 0.5, `风雨侗桥 ${len.toFixed(2)} m`)
  assert.ok(Math.abs(a.x + 32.13) < 0.05 && Math.abs(a.z + 121.17) < 0.05)
  const back = parkToLonLat(a.x, a.z)
  assert.ok(Math.abs(back.lon - 110.6708017) < 1e-9 && Math.abs(back.lat - 25.586868) < 1e-9)
  const o = lonLatToPark(110.6711215, 25.5857742)
  assert.ok(Math.abs(o.x) < 1e-9 && Math.abs(o.z) < 1e-9, 'origin')
  assert.equal(SURVEY_BRIDGES.length, 5)
  for (const br of SURVEY_BRIDGES) {
    const L = polylineLength(bridgeAxis(br.id))
    assert.ok(Math.abs(L - br.lengthM) <= 0.6, `${br.name} ${L.toFixed(2)} vs ${br.lengthM}`)
  }
  assert.equal(SURVEY_POIS.length, 25)

  // 规划系 5 座桥：对齐 PLAN_BRIDGE_LENGTHS、MLD_DECKS 及风雨侗桥新桥头
  assert.equal(PLAN_BRIDGES.length, 5)
  assert.equal(PLAN_POIS.length, 25)
  for (const pb of PLAN_BRIDGES) {
    if (PLAN_ENABLED) {
      const targetLen = PLAN_BRIDGE_LENGTHS[pb.id]
      assert.ok(Math.abs(pb.lengthM - targetLen) <= 1.0, `规划桥 ${pb.id} ${pb.lengthM.toFixed(2)} vs ${targetLen}`)
    }
    const deck = MLD_DECKS.find(d => d.kind === 'line' && d.survey === pb.id)
    assert.ok(deck && Math.abs(deck.length - pb.lengthM) <= 0.6, `deck ${pb.id} ${deck?.length.toFixed(2)} vs ${pb.lengthM.toFixed(2)}`)
  }
  const wrPlan = PLAN_BRIDGES.find(br => br.id === 'windRainDong')
  const [wrAx, wrAz] = P(a.x, a.z)
  assert.ok(wrPlan && Math.hypot(wrPlan.a[0] - wrAx, wrPlan.a[1] - wrAz) < 0.1, 'windRainDong east head aligns with P(a)')
})

test('real polygon water: lake bays, rafting channel and Yuelao pond are water; park land is not', () => {
  const pacificBay = P(125, 10)
  // 漂流河道由相似变换 rigidRing 生成，探针用同源变换；月老池/岛直接取 PLAN_TERRAIN.yuelao
  const raftPt = PLAN_ENABLED
    ? rigidRing([[328, 0]], RAFTING_PLAN_FROM, PLAN_PROFILE.raftingTo, PLAN_PROFILE.raftingScale)[0]
    : [328, 0]
  const yuelao = PLAN_TERRAIN.yuelao
  const yuelaoPondR = (yuelao.isleR + yuelao.pondR) * 0.5

  for (const [[x, z], what] of [
    [P(40, 180), '翡翠湾'],
    [pacificBay, '南太平洋内湾'],
    [P(80, -110), '北湾'],
    [P(-80, -160), '风雨侗桥下海峡（桥外）'],
    [raftPt, '大峡谷河道'],
    [[yuelao.x - yuelaoPondR, yuelao.z], '月老阁内湖'],
  ]) assert.ok(isWater(x, z), `${what} (${x.toFixed(1)},${z.toFixed(1)}) is water`)
  for (const [[x, z], what] of [
    [P(150, 240), '正门外广场'],
    [P(90, 250), '正门内广场'],
    [P(214.9, 100), '民俗广场南'],
    [P(-12, -120), '马可波罗广场'],
    [[yuelao.x, yuelao.z], '月老阁岛'],
  ]) assert.ok(!isWater(x, z), `${what} (${x.toFixed(1)},${z.toFixed(1)}) is land`)
  assert.ok(terrainHeight(pacificBay[0], pacificBay[1]) <= -0.85, 'lake bed below the water plane')
  assert.ok(terrainHeight(raftPt[0], raftPt[1]) < WATER_Y, 'channel bed below the water plane')
  assert.equal(groundHeight(90, 250), 0, 'gate plaza is flat')
  const summit = groundHeight(HILL.x, HILL.z)
  assert.ok(
    summit > PLAN_TERRAIN.hill.h - 2 && summit < PLAN_TERRAIN.hill.h + 2,
    `karst hill summit ${summit.toFixed(2)} vs ${PLAN_TERRAIN.hill.h}`,
  )
  // 从正门内广场一路向西冲进翡翠湾：停在岸上
  let q = { x: 90, z: 230 }
  for (let i = 0; i < 400; i++) q = resolveMove(q, { x: q.x - 0.4, z: q.z })
  assert.ok(!isWater(q.x, q.z) && walkable(q.x, q.z), `stopped on the shore at ${q.x.toFixed(1)},${q.z.toFixed(1)}`)
  assert.ok(q.x < P(75, 230)[0] + 1, 'walked to the embankment')
})

const realBridges = MLD_DECKS.filter(d => d.kind === 'line' && d.bridge)

function walkAxis(deck, s0, s1, step = 0.3) {
  let p = axisPoint(deck, s0)
  p = { x: p.x, z: p.z }
  let y = floorAt(p.x, p.z)
  let maxJump = 0
  let wet = false
  const dir = Math.sign(s1 - s0)
  for (let s = s0; dir > 0 ? s < s1 : s > s1; s += step * dir) {
    const t = axisPoint(deck, Math.max(0, Math.min(deck.length, s + step * dir)))
    p = resolveMove(p, { x: t.x, z: t.z })
    const ny = floorAt(p.x, p.z)
    maxJump = Math.max(maxJump, Math.abs(ny - y))
    y = ny
    if (isWater(p.x, p.z) || !walkable(p.x, p.z)) wet = true
  }
  return { p, maxJump, wet }
}

test('all 5 real bridges can be walked end to end without falling, and both heads step onto land', () => {
  assert.equal(realBridges.length, 5)
  for (const d of realBridges) {
    const fwd = walkAxis(d, 0.4, d.length - 0.4)
    const end = axisPoint(d, d.length)
    assert.ok(Math.hypot(fwd.p.x - end.x, fwd.p.z - end.z) < 1.2, `${d.name}: reached the far head (${fwd.p.x.toFixed(1)},${fwd.p.z.toFixed(1)})`)
    assert.ok(!fwd.wet, `${d.name}: never in the water`)
    assert.ok(fwd.maxJump < 0.5, `${d.name}: continuous floor (max step ${fwd.maxJump.toFixed(2)})`)
    const back = walkAxis(d, d.length - 0.4, 0.4)
    const start = axisPoint(d, 0)
    assert.ok(Math.hypot(back.p.x - start.x, back.p.z - start.z) < 1.2, `${d.name}: walked back`)
    // 两端桥头：至少一个方向能从桥面走到桥外陆地。
    for (const s of [0, d.length]) {
      const head = axisPoint(d, s)
      let landed = false
      for (let k = 0; k < 16 && !landed; k++) {
        const a = (k / 16) * Math.PI * 2
        let p = { x: head.x, z: head.z }
        for (let i = 0; i < 20; i++) p = resolveMove(p, { x: p.x + Math.cos(a) * 0.3, z: p.z + Math.sin(a) * 0.3 })
        if (!deckAt(p.x, p.z) && walkable(p.x, p.z) && !isWater(p.x, p.z)) landed = true
      }
      assert.ok(landed, `${d.name}: head at s=${s.toFixed(1)} connects to land`)
    }
    const mid = axisPoint(d, d.length / 2)
    assert.ok(onBridge(mid.x, mid.z) === d.id, `${d.name}: onBridge at mid span`)
    assert.ok(Math.abs(floorAt(mid.x, mid.z) - d.deckY) < 1e-6, `${d.name}: deck height at mid span`)
  }
})

test('stepping off any bridge side is blocked by the rails', () => {
  for (const d of realBridges) {
    for (const f of [0.3, 0.5, 0.7]) {
      const m = axisPoint(d, d.length * f)
      const nx = -m.dz
      const nz = m.dx
      for (const side of [-1, 1]) {
        let p = { x: m.x, z: m.z }
        for (let i = 0; i < 30; i++) p = resolveMove(p, { x: p.x + nx * side * 0.25, z: p.z + nz * side * 0.25 })
        const h = deckAt(p.x, p.z)
        assert.ok(h && h.deck.id === d.id, `${d.name} f=${f} side=${side}: still on the deck`)
        assert.ok(h.lat <= d.halfWidth + 1e-6)
        assert.ok(!isWater(p.x, p.z))
      }
    }
  }
  // 风雨侗桥中段：桥面 7.6 m，桥下就是海峡。
  const wr = realBridges.find(d => d.id === 'windRainDong')
  const m = axisPoint(wr, wr.length / 2)
  assert.ok(floorAt(m.x, m.z) - WATER_Y >= 7.5 + 0.8, '7.5 m navigation clearance under the deck')
})

test('drop-off, return bus door, A gate passage and China Town gate passage are walkable', () => {
  const a = MLD_PARK.arrival
  assert.ok(walkable(a.x, a.z), 'arrival spot')
  assert.equal(zoneAt(a.x, a.z), 'gate')
  // 下车点面朝西边的 A 票口
  const look = { x: -Math.sin(a.yaw), z: -Math.cos(a.yaw) }
  const toGate = { x: MLD_PARK.gate.x - a.x, z: MLD_PARK.gate.z - a.z }
  const dist = Math.hypot(toGate.x, toGate.z)
  assert.ok((look.x * toGate.x + look.z * toGate.z) / dist > 0.99, 'arrival faces the A gate')
  assert.ok(dist > 28 && dist < 45, `walk to the gate ${dist.toFixed(1)} m`)
  const door = returnDoorPoint()
  assert.ok(walkable(door.x, door.z), `return door ${door.x},${door.z}`)
  assert.ok(Math.hypot(door.x - a.x, door.z - a.z) < 8, 'door is a few steps from the arrival spot')
  assert.ok(door.z < MLD_PARK.returnBus.z, 'door on the north side (toward the shelter)')
  assert.ok(MLD_PARK.returnShelter.z < MLD_PARK.returnBus.z, 'shelter north of the bus')
  const nose = localToWorld(MLD_PARK.returnBus.x, MLD_PARK.returnBus.z, MLD_PARK.returnBus.yaw, 0, -6)
  assert.ok(nose.x < MLD_PARK.returnBus.x - 5, 'bus nose faces west')
  // A 票口中央通道：从门外假山后一路向西穿过闸机
  let g = { x: 117, z: MLD_PARK.gate.z }
  assert.ok(walkable(MLD_PARK.gate.x, MLD_PARK.gate.z), 'gate lane centre')
  for (let i = 0; i < 120; i++) g = resolveMove(g, { x: g.x - 0.3, z: g.z })
  assert.ok(g.x < MLD_PARK.gate.x - 8, `walked through the A gate (x=${g.x.toFixed(1)})`)
  const turnstile = localToWorld(MLD_PARK.gate.x, MLD_PARK.gate.z, MLD_PARK.gate.yaw, 5.7, 0)
  assert.ok(insideObstacle(turnstile.x, turnstile.z), 'turnstiles block outside the lane')
  // 围墙：北翼不能绕开票口
  let f = { x: 120, z: 235 }
  for (let i = 0; i < 120; i++) f = resolveMove(f, { x: f.x - 0.1, z: f.z - 0.3 })
  assert.ok(f.z > 222, `north fence holds (${f.x.toFixed(1)},${f.z.toFixed(1)})`)
  // 歡樂中國城三拱城门：沿 PLAN_ENTRY_ROUTE 末段经中拱穿过
  const cg = MLD_PARK.chinaGate
  const cgApproach = PLAN_ENTRY_ROUTE[PLAN_ENTRY_ROUTE.length - 2]
  const cgTarget = PLAN_ENTRY_ROUTE[PLAN_ENTRY_ROUTE.length - 1]
  assert.ok(Math.hypot(cg.x - cgTarget[0], cg.z - cgTarget[1]) < 0.5, 'China Town gate aligns with entry route end')
  assert.ok(walkable(cgApproach[0], cgApproach[1]), 'China Town gate approach on entry route')
  assert.ok(walkable(cg.x, cg.z), 'China Town gate centre arch')
  let c = { x: cgApproach[0], z: cg.z }
  for (let i = 0; i < 90; i++) c = resolveMove(c, { x: c.x + 0.3, z: c.z })
  assert.ok(c.x > cg.x + 8, `walked through the China Town gate (x=${c.x.toFixed(1)})`)
  const pier = localToWorld(cg.x, cg.z, cg.yaw, 3.2, 0)
  assert.ok(insideObstacle(pier.x, pier.z), 'arch piers are solid')
  assert.ok(MLD_OBSTACLES.length > 40)
})

test('zoneAt hits all 7 real zones at the planned POIs', () => {
  const expect = {
    P: 'gate', '01': 'gate', '02': 'china', '03': 'china', '04': 'china', '05': 'china', '06': 'china',
    '07': 'pacific', '08': 'pacific', '09': 'west', '10': 'west', '11': 'west',
    '12': 'dream', '13': 'dream', '14': 'dream', '15': 'dream',
    '16': 'pirate', '17': 'pacific', '18': 'pacific', '19': 'europe', '20': 'europe',
    '21': 'bridge', '22': 'mantuoluo', '23': 'mantuoluo', '24': 'mantuoluo',
  }
  const hit = new Set()
  for (const p of PLAN_POIS) {
    const z = zoneAt(p.x, p.z)
    assert.equal(z, expect[p.id], `${p.id} ${p.name} → ${z}`)
    hit.add(z)
  }
  for (const z of MLD_REAL_ZONES) {
    assert.ok(hit.has(z), `zone ${z} reached`)
    assert.ok(MLD_ZONE_LABEL[z].name.length >= 3)
  }
})

test('acceptance shots start on walkable ground', () => {
  assert.equal(MLD_SHOTS.length, 5)
  for (const s of MLD_SHOTS) {
    assert.ok(walkable(s.x, s.z), `${s.name} (${s.x.toFixed(1)},${s.z.toFixed(1)})`)
    assert.ok(Number.isFinite(s.yaw) && s.boom >= 3)
  }
})

// R2 核心框架单测（园路图 / 判圈 / 预算、合批 / 碰撞网格 / 图集装箱、流式逻辑）
import './station-loading.test.mjs'
import './park/core/core-j1.test.mjs'
import './park/core/core-j2.test.mjs'
import './park/core/core-j3.test.mjs'
import './park/life/life-j4.test.mjs'
import './park/audio/audio-j5.test.mjs'
import './park/lands/lands-r3.test.mjs'
import './park/plan/plan.test.mjs'
// R1b-5 入园 30 秒样板（分镜 / 大设施相位与尖叫 / 夸张高度 / 吉祥物 #2 / 城墙缝）
import './park/life/sample-r1b5.test.mjs'
// R1b-6b 南太平洋 / 欧洲区 / 曼佗罗片区卡 + 机位 23–28 + 月老堤 / 栈桥 / 码头可走
import './park/lands/lands-r1b6b.test.mjs'
// R1b-6c 游湖码头靠岸（栈台 / 跳板可走、接园路、渡船两端、画舫泊位、机位 28）+ D式漂移卡丁车绕圈
import './park/lands/lands-r1b6c.test.mjs'
import './park/core/render-gate.test.mjs'
import './park/life/follow-r1b6c.test.mjs'
// J10 园区游客 = 主城路人烘焙（减面 / 外观 → 模板）
import './park/life/glol-people.test.mjs'
import './park/life/looks.test.mjs'
// 触屏：一个摇杆走 / 跑 + 键位布局读存
import './touch/touch.test.mjs'
// 攻略：页签 / 券价目 / 设施标位 / 日夜表
import './guide/guide.test.mjs'
// 时段天空加码（早晨蓝天白云 / 正午大太阳 / 黄昏贴地红日）+ 灵湖烟花大秀排程与天穹补丁
import './park/style/sky-fireworks.test.mjs'
// 不悬空 / 不缺件：常驻装饰托件补进中 / 远子集
import './park/core/piece.test.mjs'
import './park/core/display-audit.test.mjs'
import './park/core/streamer-fade.test.mjs'
import './park/core/tp-catchup.test.mjs'
import './park/core/adapt.test.mjs'
// 彩蛋防薅：摇花树 / 绣球按玩家递减 + 冷却 + 每日上限
import './park/extras/eggs/osmanthus/claims.test.mjs'
import './park/extras/eggs/balloon-catalog.test.mjs'
import './park/extras/eggs/balloon-wish.test.mjs'
import './park/extras/eggs/balloon-look.test.mjs'
import './park/extras/eggs/wear-catalog.test.mjs'
import './photo/photo.test.mjs'
import './park/extras/eggs/osmanthus/spec.test.mjs'
import './park/audio/bgm-loop.test.mjs'
import './park/audio/ctx-life.test.mjs'
import './park/audio/park-out.test.mjs'
// 园区地图：比例 / 玩法印 / 入口墨点落现场牌坊
import './park/minimap.test.mjs'
// 自由排队：走进排队区自动入队 / 走出自动离队、F 只在上座点近处和离座时生效、身后 NPC 不压上来、离队补位
import './park/play/station-join.test.mjs'
import './park/life/free-queue.test.mjs'
import './park/life/exit-file.test.mjs'
// 排队不穿人：外来游客不进排队车道，入队只从牌坊进（园路接入点 = 牌坊外点）
import './park/life/no-cut-queue.test.mjs'
// 按键仲裁：同键只给一家、面板吞键、Esc 一次一层、底栏按状态切；步行手感与主城同档
import './keys.test.mjs'
import './park/extras/talk/talk.test.mjs'
