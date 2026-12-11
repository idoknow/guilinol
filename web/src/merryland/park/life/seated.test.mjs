// IDOK-644 V2-A 真人乘客（life/seated.ts + 各项目座表）：坐姿矩阵贴座、空座不出人、同座只画一人、座数 = capacity、全园不再画积木乘客。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import test from 'node:test'
import {
  SEATED_RIDES, SEAT_BUTT_M, SEAT_EYE_M, SEAT_HIP_Y, SEAT_LOOK_DEAD, SEAT_MID_KY, SEAT_SAME_M,
  SEAT_FLOOR_M, SEAT_STAND_EYE_M, TOUR_RIDES, WALK_RIDES, nearAny, readRiderSeat, riderSeats, seatWalkU, seatedMatrix, seatedMidMatrix, seatedStage,
  CREW_M, CREW_ON_M, nearAdmit, pickCrew,
} from './seated.ts'
import { registerSceneRiders, sceneLook, takeSceneRiders } from './seats.ts'

const v3 = (x = 0, y = 0, z = 0) => ({
  x, y, z,
  set(a, b, c) { this.x = a; this.y = b; this.z = c; return this },
})
const near = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} ≠ ${b}`)
/** 矩阵列 c（0..3）的 xyz。 */
const col = (m, c) => [m[c * 4], m[c * 4 + 1], m[c * 4 + 2]]

test('坐姿矩阵：面朝 +z 时臀底落在座面（眼位下 0.75 m）、髋在眼位后 0.06 m', () => {
  const m = new Float32Array(16)
  const yaw = seatedMatrix(m, 0, { x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 1 }, 1, 1, 9)
  near(yaw, 0, 'yaw')
  const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  for (let c = 0; c < 3; c++) col(m, c).forEach((v, r) => near(v, I[c][r], `列 ${c} 行 ${r}`))
  // 原点 = 脚底参考（站姿），髋 = 原点 + SEAT_HIP_Y，臀底 = 髋 − SEAT_BUTT_M = 座面 = 眼 − SEAT_EYE_M
  const [ox, oy, oz] = col(m, 3)
  near(ox, 1, 'x')
  near(oy + SEAT_HIP_Y - SEAT_BUTT_M, 2 - SEAT_EYE_M, '臀底 = 座面', 1e-5)
  near(oz, 3 - 0.06, '髋后移', 1e-5)
  near(m[15], 1, 'w')
})

test('坐姿矩阵：偏航跟座位视线；视线低头 0.15 rad 内身体不俯，超出才俯；视线为零沿用上一帧偏航', () => {
  const m = new Float32Array(32)
  near(seatedMatrix(m, 0, v3(), v3(1, 0, 0), 1, 1, 0), Math.PI / 2, '朝 +x')
  // 身体前 = 第 3 列 = +x
  near(m[8], 1, '前 x', 1e-6)
  const dip = 0.1
  seatedMatrix(m, 0, v3(), v3(0, -Math.sin(dip), Math.cos(dip)), 1, 1, 0)
  near(m[5], 1, '小低头不俯身', 1e-6)
  const big = 0.5
  seatedMatrix(m, 0, v3(), v3(0, Math.sin(big), Math.cos(big)), 1, 1, 0)
  near(Math.asin(m[9]), big - SEAT_LOOK_DEAD, '超出死区才俯仰', 1e-5)
  near(seatedMatrix(m, 16, v3(), v3(), 1, 1, 1.23), 1.23, '零视线沿用')
  // 缩放：k 只缩几何，位置偏移按身高系数 s
  seatedMatrix(m, 0, v3(), v3(0, 0, 1), 0.6, 0.5, 0)
  near(m[0], 0.5, 'k 缩放')
  near(m[13] + SEAT_HIP_Y * 0.6 - SEAT_BUTT_M * 0.6, -SEAT_EYE_M, '儿童臀底仍在座面', 1e-5)
})

test('中圈色块坐姿：脚底抬到座面、身体压到 SEAT_MID_KY', () => {
  const m = new Float32Array(16)
  seatedMidMatrix(m, 0, { x: 0, y: 5, z: 0 }, { x: 0, y: 0, z: 1 }, 1, 0)
  near(m[13], 5 - SEAT_EYE_M, '色块底 = 座面', 1e-5)
  near(m[5], SEAT_MID_KY, '纵向压缩')
  near(m[0], 1, '横向不变')
})

test('空座不出人：没登记座位 / 不在 ride 阶段 / 没读数都不画；ride 阶段按 slot 与 rideT 读座位', () => {
  const calls = []
  const shipSeat = (t, eye, fwd, ctx) => {
    calls.push({ t, ...ctx })
    eye.set(ctx.slot, 1, 0)
    fwd.set(0, 0, 1)
    return true
  }
  const cfgSeat = (t, eye) => (eye.set(-1, -1, -1), true)
  const resolve = riderSeats(new Map([['a', cfgSeat], ['b', undefined]]), new Map([['b', shipSeat], ['a', shipSeat], ['nope', shipSeat]]), new Set(['a', 'b']))
  const eye = v3()
  const fwd = v3(9, 9, 9)
  const ctx = { stage: 'seating', rideT: 0, slot: 0, npc: false, pose: 'walk' }
  assert.equal(readRiderSeat(null, resolve, 1, eye, fwd, ctx), false)
  assert.equal(readRiderSeat({ id: 'b', stage: 'ride', rideT: 1, slot: 0 }, null, 1, eye, fwd, ctx), false)
  for (const stage of ['queue', 'gate', 'leaving', 'exit', 'idle'])
    assert.equal(readRiderSeat({ id: 'b', stage, rideT: 1, slot: 0 }, resolve, 1, eye, fwd, ctx), false, stage)
  assert.equal(readRiderSeat({ id: 'nope', stage: 'ride', rideT: 1, slot: 0 }, resolve, 1, eye, fwd, ctx), false, '不在坐姿项目表里的不画')
  assert.equal(readRiderSeat({ id: 'zz', stage: 'ride', rideT: 1, slot: 0 }, resolve, 1, eye, fwd, ctx), false, '没登记座位的项目不补假人')
  assert.equal(calls.length, 0)
  assert.equal(readRiderSeat({ id: 'b', stage: 'ride', rideT: 4.5, slot: 3 }, resolve, 7, eye, fwd, ctx), true)
  assert.deepEqual(calls, [{ t: 7, stage: 'ride', rideT: 4.5, slot: 3, npc: true, pose: 'sit' }])
  assert.deepEqual([eye.x, eye.y, eye.z], [3, 1, 0])
  // cfg.seat 优先于片区登记
  assert.equal(readRiderSeat({ id: 'a', stage: 'ride', rideT: 0, slot: 0 }, resolve, 0, eye, fwd, ctx), true)
  assert.deepEqual([eye.x, eye.y, eye.z], [-1, -1, -1])
  assert.ok(['seating', 'ride', 'landed', 'unseating'].every(seatedStage) && !seatedStage('gate') && !seatedStage('exit') && !seatedStage(null))
  // 停稳 / 离座：座位回调按 landed 读（离座过渡不额外认 unseating）
  calls.length = 0
  assert.equal(readRiderSeat({ id: 'b', stage: 'landed', rideT: 9, slot: 1 }, resolve, 2, eye, fwd, ctx), true)
  assert.equal(readRiderSeat({ id: 'b', stage: 'unseating', rideT: 9, slot: 1 }, resolve, 2, eye, fwd, ctx), true)
  assert.deepEqual(calls.map(c => c.stage), ['landed', 'landed'])
})

test('上下座过渡：从站台点走进 / 走出座位，不再隐去', () => {
  // 走位进度：seating 0.8 s 走进，unseating 按距离 / 3 m/s（0.8–5 s）走出，ride 恒在座
  assert.equal(seatWalkU('ride', 0, 9), 1)
  assert.equal(seatWalkU('seating', 0, 9), 0)
  assert.equal(seatWalkU('seating', 0.4, 9), 0.5)
  assert.equal(seatWalkU('seating', 3, 9), 1)
  assert.equal(seatWalkU('unseating', 0, 6), 1)
  assert.equal(seatWalkU('unseating', 1, 6), 0.5)
  assert.equal(seatWalkU('unseating', 99, 6), 0)
  assert.equal(seatWalkU('unseating', 0.4, 0.1), 0.5, '短距离最短 0.8 s')
  const seat = (t, eye, fwd, ctx) => (eye.set(6, 3, 0), fwd.set(0, 0, 1), true)
  const resolve = riderSeats(new Map(), new Map([['b', seat]]), new Set(['b']))
  const eye = v3()
  const fwd = v3()
  const ctx = { stage: 'ride', rideT: 0, slot: 0, npc: false, pose: 'sit' }
  const ground = () => 0.5
  // 刚开始上座：站在站台点（x 0，地面 0.5），站姿眼高，朝座位走，pose = walk
  assert.equal(readRiderSeat({ id: 'b', stage: 'seating', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0 }, resolve, 0, eye, fwd, ctx, ground), true)
  assert.equal(ctx.pose, 'walk')
  assert.deepEqual([eye.x, eye.y, eye.z], [0, 0.5 + SEAT_STAND_EYE_M, 0])
  assert.ok(fwd.x > 0 && fwd.y === 0)
  // 走到一半：水平在中点，脚在站台地面与座前地板之间
  readRiderSeat({ id: 'b', stage: 'seating', rideT: 0, slot: 0, stageT: 0.4, x: 0, z: 0 }, resolve, 0, eye, fwd, ctx, ground)
  assert.ok(Math.abs(eye.x - 3) < 1e-9)
  assert.ok(Math.abs(eye.y - SEAT_STAND_EYE_M - (0.5 + (3 - SEAT_FLOOR_M - 0.5) / 2)) < 1e-9)
  // 走完：坐姿眼位原样
  readRiderSeat({ id: 'b', stage: 'seating', rideT: 0, slot: 0, stageT: 0.8, x: 0, z: 0 }, resolve, 0, eye, fwd, ctx, ground)
  assert.equal(ctx.pose, 'sit')
  assert.deepEqual([eye.x, eye.y, eye.z], [6, 3, 0])
  // 离座刚开始还坐着，走到头回站台点、背对座位
  readRiderSeat({ id: 'b', stage: 'unseating', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0 }, resolve, 0, eye, fwd, ctx, ground)
  assert.equal(ctx.pose, 'sit')
  readRiderSeat({ id: 'b', stage: 'unseating', rideT: 0, slot: 0, stageT: 9, x: 0, z: 0 }, resolve, 0, eye, fwd, ctx, ground)
  assert.equal(ctx.pose, 'walk')
  assert.deepEqual([eye.x, eye.z], [0, 0])
  assert.ok(fwd.x < 0)
  // 座位回调自带走位 / 站姿（神马进退场）不再插值；不给地面 / 位置的旧调用照旧坐着
  const walker = (t, eye, fwd, ctx) => (eye.set(6, 3, 0), ctx.pose = 'walk', true)
  const r2 = riderSeats(new Map(), new Map([['w', walker]]), new Set(['w']))
  readRiderSeat({ id: 'w', stage: 'seating', rideT: 0, slot: 0, stageT: 0, x: 0, z: 0 }, r2, 0, eye, fwd, ctx, ground)
  assert.deepEqual([eye.x, eye.y, ctx.pose], [6, 3, 'walk'])
  readRiderSeat({ id: 'b', stage: 'seating', rideT: 0, slot: 0, stageT: 0 }, resolve, 0, eye, fwd, ctx)
  assert.deepEqual([eye.x, ctx.pose], [6, 'sit'])
})

test('同座只画一人：0.3 m 内算同座，并排座（≥ 0.6 m）照画', () => {
  const buf = new Float32Array([0, 1, 0, 0.66, 1, 0])
  assert.equal(nearAny(buf, 2, 0.05, 1, 0, SEAT_SAME_M), true)
  assert.equal(nearAny(buf, 2, 1.3, 1, 0, SEAT_SAME_M), false)
  assert.equal(nearAny(buf, 0, 0, 1, 0, SEAT_SAME_M), false)
})

test('座位挂点数 = capacity：海盗船 / 尖叫 / 轰天雷 / 飞椅 / 大摆 / 神马影院同批 slot 各坐各的座', async () => {
  const cap = {}
  for (const l of ['china', 'dream', 'pirate', 'west', 'pacific']) {
    const spec = await import(`../lands/${l}/spec.ts`)
    const land = Object.values(spec).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
    for (const a of land.attractions) cap[a.id] = a.capacity
  }
  const distinct = (id, n, key) => {
    const s = new Set(Array.from({ length: cap[id] }, (_, k) => key(k)))
    assert.equal(s.size, cap[id], `${id} 同批 ${cap[id]} 人只分到 ${s.size} 个座`)
    assert.ok(n >= cap[id], `${id} 座数 ${n} < capacity ${cap[id]}`)
  }
  const ship = await import('../rides/pirate.ship/seat.ts')
  const sl = ship.shipSeatList()
  assert.equal(sl.length, 40)
  distinct('pirate.ship', sl.length, k => { const r = ship.shipSeatFor(sl, k); return `${r.j}${r.sx}${r.i}` })
  const scream = await import('../rides/dream.scream/seat.ts')
  const sc = scream.screamSeatList(0.7, 0.2)
  distinct('dream.scream', sc.length, k => sc[k % sc.length])
  const htl = await import('../rides/west.htl/seat.ts')
  const hl = htl.htlSeatList()
  distinct('west.htl', hl.length, k => { const r = htl.htlSeatFor(hl, k); return `${r.side}${r.i}` })
  const fly = await import('../rides/dream.flying/seat.ts')
  distinct('dream.flying', fly.FLY_N * 2, k => { const r = fly.flySeatFor(5, k); return `${r.i}${r.side}` })
  const spin = await import('../rides/china.spin/seat.ts')
  const { SPIN_RIG } = await import('../lands/china/spec.ts')
  distinct('china.spin', SPIN_RIG.seats, k => spin.spinSeatFor(SPIN_RIG.seats, 7, k))
  const shenma = await import('../rides/china.shenma/seat.ts')
  assert.ok(shenma.SEATS >= cap['china.shenma'], '神马影院座数 < capacity')
  // 过山车：桌面实座 = 8 节 × 2 = capacity 16（统筹 12-05 拍板降容量）；移动 5 节 10 座，超出的 slot 回绕同座、渲染只画一人
  const co = await import('../rides/pacific.coaster/seat.ts')
  assert.equal(co.seatList(8).length, cap['pacific.coaster'])
  distinct('pacific.coaster', cap['pacific.coaster'], k => { const r = co.seatFor(co.seatList(8), k); return `${r.car}${r.e}` })
  // 分组座位布局与座表同口径：一节两座，同组不跨节
  const { seatLayout } = await import('./ride-groups.ts')
  assert.deepEqual(seatLayout('pacific.coaster', cap['pacific.coaster']), { capacity: 16, car: 2, row: 2 })
})

test('全园不再画积木乘客：lands / kits / rides 源码里没有 rider()、HasDummy、harnessSeat 乘客参数、大摆球头武士、卡丁车烤车手、蹦极积木跳客', () => {
  const root = new URL('../', import.meta.url)
  const files = []
  const walk = dir => {
    for (const n of readdirSync(dir)) {
      const p = new URL(n, dir)
      if (statSync(p).isDirectory()) walk(new URL(`${n}/`, dir))
      else if (n.endsWith('.ts')) files.push(p)
    }
  }
  for (const d of ['lands/', 'kits/', 'rides/']) walk(new URL(d, root))
  assert.ok(files.length > 50)
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    const name = f.pathname.split('/park/')[1]
    assert.ok(!/\brider\(/.test(src), `${name} 还在画 rider() 积木乘客`)
    assert.ok(!/HasDummy|hasDummy/.test(src), `${name} 还按假人分座`)
    // 车上的装饰人偶（肤色球头）同样算积木乘客：大摆中心红甲武士已删
    if (name.startsWith('lands/china/')) assert.ok(!/ball\(0xe8b894/.test(src), `${name} 还在车上摆球头人偶`)
    // 设施演示人物（卡丁车绕圈车手、蹦极跳客）改走场景乘客，几何里不烤
    assert.ok(!/drawJumper|driver\s*=\s*true|!driver\b/.test(src), `${name} 还在烤积木车手 / 跳客`)
  }
  for (const f of ['lands/europe/karts.ts', 'lands/pacific/rides.ts']) {
    assert.ok(/registerSceneRiders\(b, \{/.test(readFileSync(new URL(f, root), 'utf8')), `${f} 没登记场景乘客`)
  }
  const kit = readFileSync(new URL('kits/ride-parts-west-dream.ts', root), 'utf8')
  const sig = kit.match(/export function harnessSeat\(([^)]*)\)/)
  assert.ok(sig && !/rider|head/.test(sig[1]), 'harnessSeat 不再带乘客参数')
})

test('坐姿项目表：逐个核过的座位项目在表里；V2-RIDEPAX 步行游览进表；共用状态的项目不在表里', () => {
  // west.journey：V2-A 线起座位回调 NPC 分支只给活座位、不碰发车计时，进表
  for (const id of ['pirate.ship', 'pacific.coaster', 'pacific.laser', 'china.spin', 'china.shenma', 'dream.scream', 'west.htl', 'west.journey']) assert.ok(SEATED_RIDES.has(id), id)
  for (const id of ['dream.castle', 'dream.water', 'mantuoluo.fuman']) assert.ok(SEATED_RIDES.has(id) && WALK_RIDES.has(id) && TOUR_RIDES.has(id), id)
  assert.ok(SEATED_RIDES.has('west.castle') && TOUR_RIDES.has('west.castle') && !WALK_RIDES.has('west.castle'))
  // 月老阁：补画后验收帧无同行入镜，统筹拍板先不放出
  const HIDDEN = ['pacific.bungee', 'europe.venice', 'mantuoluo.yuelao']
  for (const id of HIDDEN) assert.ok(!SEATED_RIDES.has(id) && !WALK_RIDES.has(id) && !TOUR_RIDES.has(id), id)
  // 步行项目画走姿：熊猫登廊
  assert.ok(SEATED_RIDES.has('europe.panda') && WALK_RIDES.has('europe.panda'))
  for (const id of WALK_RIDES) assert.ok(SEATED_RIDES.has(id), id)
  for (const id of TOUR_RIDES) assert.ok(SEATED_RIDES.has(id), id)
  assert.ok(!TOUR_RIDES.has('europe.panda'))
  // 默认表：没给 allow 时走 SEATED_RIDES
  const fn = (t, eye) => (eye.set(1, 2, 3), true)
  const r = riderSeats(new Map(), new Map([['europe.venice', fn], ['pirate.ship', fn]]))
  const ctx = { stage: 'ride', rideT: 0, slot: 0, npc: true, pose: 'sit' }
  assert.equal(r('europe.venice', 0, v3(), v3(), ctx), false)
  assert.equal(r('pirate.ship', 0, v3(), v3(), ctx), true)
})

test('场景乘客登记：按构建取走一次、外观号 0..255 且同种子同人', () => {
  const b = {}
  const pose = (t, k, out) => (out.k = k, true)
  registerSceneRiders(b, { n: 4, sit: true, seed: 1, pose })
  registerSceneRiders(b, { n: 1, sit: false, seed: 2, pose })
  const got = takeSceneRiders(b)
  assert.deepEqual(got.map(r => [r.n, r.sit]), [[4, true], [1, false]])
  assert.equal(takeSceneRiders(b).length, 0, '取走后清空')
  const looks = Array.from({ length: 64 }, (_, k) => sceneLook(0x6b61, k))
  for (const l of looks) assert.ok(Number.isInteger(l) && l >= 0 && l < 256, String(l))
  assert.ok(new Set(looks.slice(0, 4)).size === 4, '同一设施 4 个车手外观各不相同')
  assert.deepEqual(looks, Array.from({ length: 64 }, (_, k) => sceneLook(0x6b61, k)), '确定性')
})


// ── V2 seatx：玩家同班同舱乘客先拿近模名额 ─────────────────────────────

const RIDE = 'mantuoluo.cruise'
/** 画舫座位（crew.ts seatXZ 同口径）：一排 4 座 x = −1.78 / −0.92 / 0.92 / 1.78，排距 2.2 m，24 座 = 3 舱 × 8。 */
const SX = [-1.78, -0.92, 0.92, 1.78]
const boatSeat = (slot, ox = 0, oz = 0) => ({ x: ox + SX[slot % 4], y: 1.5, z: oz + (2.5 - Math.floor(slot / 4)) * 2.2 })
/** 一班 24 座：玩家坐 me，其余座 = 游客 100 + 座号。 */
const cruiseBatch = (me = 3, n = 24) => ({
  layout: { car: 8, row: 2, capacity: 24 },
  seats: Array.from({ length: n }, (_, seat) => (seat === me ? { seat, kind: 'player', id: -1, group: 1 << 30 } : { seat, kind: 'npc', id: 100 + seat, group: -1 })),
})
/** 游客座位读数桩：stage(i) 给阶段（null = 已离开本项目）。 */
const seatsOf = (stage = () => 'ride') => (i) => {
  const st = stage(i)
  return st ? { id: RIDE, stage: st, rideT: 20, slot: i - 100 } : null
}
const seatAtOf = (ox = 0, oz = 0, log = []) => (info, id) => {
  log.push(id)
  return boatSeat(info.slot, ox, oz)
}

test('同舱画全：玩家坐在船上 → 同舱 7 人全入选且排在前面，邻舱按距离补在后面，远舱不入选', () => {
  const me = boatSeat(3)
  const out = []
  const n = pickCrew(RIDE, cruiseBatch(3), seatsOf(), seatAtOf(), me.x, me.z, out)
  const ids = out.slice(0, n).map(o => o.id - 100)
  // 同舱（0–7，除玩家 3）在前
  assert.deepEqual(ids.slice(0, 7).sort((a, b) => a - b), [0, 1, 2, 4, 5, 6, 7])
  assert.ok(out.slice(0, 7).every(o => o.car), '前 7 位同舱')
  // 同舱内由近到远：同排右手邻座（2）最近
  assert.equal(ids[0], 2)
  for (let k = 1; k < 7; k++) assert.ok(out[k - 1].d2 <= out[k].d2, '同舱由近到远')
  // 邻舱（8–15）在后、只要 ≤ CREW_M 的；远舱（16–23）离玩家 ≥ 8.8 m 不入选
  for (const o of out.slice(7, n)) {
    assert.ok(!o.car && o.id - 100 >= 8 && o.id - 100 < 16, `邻舱 ${o.id - 100}`)
    assert.ok(Math.sqrt(o.d2) <= CREW_M + 1e-9)
  }
  assert.ok(n > 7 && n < 23)
})

test('同舱画全：玩家不在船上（走远 / 逛园）→ 没人入选；名单上的人全离开本项目 → -1（这班过期，不再读座）', () => {
  const me = boatSeat(3)
  const out = []
  // 船开到湖心、玩家站在码头：离这班每个座都 > CREW_M
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(), seatAtOf(0, 60), me.x, me.z, out), 0)
  // 全员已离座出站（flowSeat = null）
  const log = []
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(() => null), seatAtOf(0, 0, log), me.x, me.z, out), -1)
  assert.equal(log.length, 0, '散了的班不读座')
  // 名单里没有玩家（不是玩家那一班）
  const noMe = { ...cruiseBatch(3), seats: cruiseBatch(3).seats.filter(s => s.kind !== 'player') }
  assert.equal(pickCrew(RIDE, noMe, seatsOf(), seatAtOf(), me.x, me.z, out), -1)
})

test('同舱画全：玩家不在车上（还在过闸走向座位 / 先下车站在站台外 / 退队在栏杆外看）→ 0，近旁在座的同班乘客也不先画', () => {
  const out = []
  const seat = boatSeat(3)
  // 玩家坐在自己座上：同舱邻座 ≤ CREW_ON_M
  assert.ok(pickCrew(RIDE, cruiseBatch(3), seatsOf(), seatAtOf(), seat.x, seat.z, out) > 0)
  // 船舷外 3 m（站台 / 栏杆外）：同班全在座、都在 CREW_M 内，但最近一座也 > CREW_ON_M
  const off = { x: SX[3] + CREW_ON_M + 0.8, z: seat.z }
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(), seatAtOf(), off.x, off.z, out), 0)
  // 同班还在落座 / 离座过渡（都在近旁）也一样
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(() => 'seating'), seatAtOf(), off.x, off.z, out), 0)
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(() => 'unseating'), seatAtOf(), off.x, off.z, out), 0)
  // 同班在上下座过渡（眼位插在站台走位上）从玩家身边走过：不算玩家在车上
  const passBy = () => ({ x: off.x + 0.4, y: 1.5, z: off.z })
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(() => 'seating'), passBy, off.x, off.z, out), 0)
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(() => 'unseating'), passBy, off.x, off.z, out), 0)
  // 邻舱才有人（同舱 CREW_ON_M 内没人）：推断不出在车上 → 0；人流会话确知玩家在座（aboard）→ 邻舱 ≤ CREW_M 的照先画
  const sparse = { ...cruiseBatch(3), seats: cruiseBatch(3).seats.filter(s => s.kind === 'player' || s.seat >= 12) }
  assert.equal(pickCrew(RIDE, sparse, seatsOf(), seatAtOf(), seat.x, seat.z, out), 0)
  const n = pickCrew(RIDE, sparse, seatsOf(), seatAtOf(), seat.x, seat.z, out, true)
  assert.ok(n > 0 && out.slice(0, n).every(o => Math.sqrt(o.d2) <= CREW_M + 1e-9 && o.id - 100 >= 12))
})

test('同舱画全：还没走到座上的（过闸 / 候座）不入选也不读座，这班仍算没散；离座走位的照画', () => {
  const me = boatSeat(3)
  const out = []
  const log = []
  // 座 5–7 还在过闸，其余在座
  const stage = (i) => (i - 100 >= 5 && i - 100 <= 7 ? 'gate' : 'ride')
  const n = pickCrew(RIDE, cruiseBatch(3), seatsOf(stage), seatAtOf(0, 0, log), me.x, me.z, out)
  assert.ok(n > 0)
  assert.ok(!out.slice(0, n).some(o => o.id - 100 >= 5 && o.id - 100 <= 7))
  assert.ok(!log.some(id => id - 100 >= 5 && id - 100 <= 7), '过闸的不读座')
  assert.equal(pickCrew(RIDE, cruiseBatch(3), seatsOf(() => 'gate'), seatAtOf(), me.x, me.z, out), 0, '全在过闸 = 0（没散）')
  const n2 = pickCrew(RIDE, cruiseBatch(3), seatsOf(i => (i === 104 ? 'unseating' : 'ride')), seatAtOf(), me.x, me.z, out)
  assert.ok(out.slice(0, n2).some(o => o.id === 104), '离座走位的同舱照画')
  // 座号对不上（这位已经排进下一班）不算这班的人
  const moved = (i) => (i === 102 ? { id: RIDE, stage: 'ride', rideT: 3, slot: 9 } : { id: RIDE, stage: 'ride', rideT: 20, slot: i - 100 })
  const n3 = pickCrew(RIDE, cruiseBatch(3), moved, seatAtOf(), me.x, me.z, out)
  assert.ok(!out.slice(0, n3).some(o => o.id === 102))
})

test('近模名额：行人 / 座上乘客口径与改前一致（逛园名额不变）；crew 只受实例容量限', () => {
  // 改前 crowd.ts：行人 used < cap；座上 seatNear = used < cap ? 是 : (lent ≥ seatX || used ≥ size ? 否 : 借位)
  const before = (kind, used, cap, size, lent, seatX) => (used < cap ? 1 : kind === 'walk' || lent >= seatX || used >= size ? 0 : 2)
  for (const kind of ['walk', 'seat'])
    for (let used = 0; used <= 40; used++)
      for (const cap of [16, 17, 34, 96])
        for (const lent of [0, 3, 4, 8]) assert.equal(nearAdmit(kind, used, cap, 34, lent, 4), before(kind, used, cap, 34, lent, 4), `${kind} ${used}/${cap} lent ${lent}`)
  assert.equal(nearAdmit('crew', 33, 16, 34, 9, 4), 1, '峰值档名额 16 也照发')
  assert.equal(nearAdmit('crew', 34, 34, 34, 0, 4), 0, '不超实例容量')
})

test('近模名额：同舱 7 人先发，园里 40 个更近的行人只拿剩下的，近模总数不超改前（移动档平时 34 / 峰值 16 + 借 4）', () => {
  const frame = (cap, crew, walkers, riders) => {
    let used = 0
    let lent = 0
    const got = { crew: 0, walk: 0, seat: 0 }
    const take = (kind) => {
      const r = nearAdmit(kind, used, cap, 34, lent, 4)
      if (!r) return
      if (r === 2) lent++
      used++
      got[kind]++
    }
    for (let k = 0; k < crew; k++) take('crew')
    for (let k = 0; k < walkers; k++) take('walk')
    for (let k = 0; k < riders; k++) take('seat')
    return { used, ...got }
  }
  // 平时：逛园 34 个行人；坐船时同舱 7 人先拿，行人让出 7 个，总数不变
  assert.deepEqual(frame(34, 0, 40, 6), { used: 34, crew: 0, walk: 34, seat: 0 })
  assert.deepEqual(frame(34, 7, 40, 6), { used: 34, crew: 7, walk: 27, seat: 0 })
  // 峰值（名额收到 16）：别的项目座上乘客照旧借 4；同舱 7 人先拿，总数仍 20
  assert.deepEqual(frame(16, 0, 40, 6), { used: 20, crew: 0, walk: 16, seat: 4 })
  assert.deepEqual(frame(16, 7, 40, 6), { used: 20, crew: 7, walk: 9, seat: 4 })
})
