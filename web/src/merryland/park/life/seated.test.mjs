// IDOK-644 V2-A 真人乘客（life/seated.ts + 各项目座表）：坐姿矩阵贴座、空座不出人、同座只画一人、座数 = capacity、全园不再画积木乘客。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import test from 'node:test'
import {
  SEATED_RIDES, SEAT_BUTT_M, SEAT_EYE_M, SEAT_HIP_Y, SEAT_LOOK_DEAD, SEAT_MID_KY, SEAT_SAME_M,
  nearAny, readRiderSeat, riderSeats, seatedMatrix, seatedMidMatrix, seatedStage,
} from './seated.ts'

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
  for (const stage of ['queue', 'gate', 'seating', 'landed', 'unseating', 'exit'])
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
  assert.ok(seatedStage('ride') && !seatedStage('landed') && !seatedStage(null))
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
  // 过山车：实座 = 客车节数 × 2（桌面 16 / 移动 10）< capacity 26——超出的 slot 回绕同座，渲染同座只画一人
  const co = await import('../rides/pacific.coaster/seat.ts')
  assert.equal(co.seatList(8).length, 16)
  assert.equal(new Set(co.seatList(8).map(s => `${s.car}${s.e}`)).size, 16)
})

test('全园不再画积木乘客：lands / kits / rides 源码里没有 rider()、HasDummy、harnessSeat 乘客参数、大摆球头武士', () => {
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
  }
  const kit = readFileSync(new URL('kits/ride-parts-west-dream.ts', root), 'utf8')
  const sig = kit.match(/export function harnessSeat\(([^)]*)\)/)
  assert.ok(sig && !/rider|head/.test(sig[1]), 'harnessSeat 不再带乘客参数')
})

test('坐姿项目表：逐个核过的座位项目在表里；共用走位状态 / 整趟步行的项目不在表里（照 V1 隐去）', () => {
  for (const id of ['pirate.ship', 'pacific.coaster', 'pacific.laser', 'china.spin', 'china.shenma', 'dream.scream', 'west.htl']) assert.ok(SEATED_RIDES.has(id), id)
  for (const id of ['west.journey', 'dream.castle', 'west.castle', 'mantuoluo.fuman', 'mantuoluo.yuelao', 'dream.water', 'pacific.bungee']) assert.ok(!SEATED_RIDES.has(id), id)
  // 默认表：没给 allow 时走 SEATED_RIDES
  const fn = (t, eye) => (eye.set(1, 2, 3), true)
  const r = riderSeats(new Map(), new Map([['west.journey', fn], ['pirate.ship', fn]]))
  const ctx = { stage: 'ride', rideT: 0, slot: 0, npc: true, pose: 'sit' }
  assert.equal(r('west.journey', 0, v3(), v3(), ctx), false)
  assert.equal(r('pirate.ship', 0, v3(), v3(), ctx), true)
})
