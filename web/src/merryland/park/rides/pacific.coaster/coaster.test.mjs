// 破浪过山车 V1 插件：分座（座表 / 上座走位）、陈设不挡动线、双档预算、「破浪快门」彩蛋全流程。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

const ID = 'pacific.coaster'
const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

/** 静态世界：各片区障碍（去旧排队）+ 迷宫 + 本项目围合（按 ./flow.ts）。 */
let cached = null
async function world() {
  if (cached) return cached
  const { getPathQuery } = await import('../../core/paths.ts')
  const { planQueueMazes, pathEdgeDist, mazeObstacles } = await import('../../dress/queue-maze.ts')
  const { planEnclosures, withEnclosureExits, enclosureObstacles } = await import('../../dress/enclosure.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const flow = (await import('./flow.ts')).default
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const base = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const edgeDist = pathEdgeDist(paths)
  const mazes0 = planQueueMazes(attractions, paths, base)
  const enc = planEnclosures({ edgeDist, extra: base, mazes: mazes0, attractions, flows: new Map([[ID, flow]]) })
  const mazes = withEnclosureExits(mazes0, enc)
  const extra = [...base, ...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
  cached = { extra, paths, edgeDist, e: enc.get(ID), m: mazes.get(ID) }
  return cached
}

function ctxOf(w, tier, toon, at = [0, 0]) {
  const player = { x: at[0], z: at[1], walkTo() {}, stopWalk() {} }
  let busy = false
  return { toon, tier, player, agents: [], paths: w.paths, extra: [...w.extra], blocked: () => busy, setBusy: b => (busy = b) }
}

const segDist = (p, a, b) => {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz)
}
const polyDist = (p, pl) => pl.slice(1).reduce((d, b, i) => Math.min(d, segDist(p, pl[i], b)), Infinity)

test('过山车：座表 = 每节两座（V2-A 不摆假人），首座 = 0 号车外侧座；coaster.ts 不再画假人', async () => {
  const { seatList, seatFor } = await import('./seat.ts')
  const src = readFileSync(new URL('../../lands/pacific/coaster.ts', import.meta.url), 'utf8')
  assert.ok(!/\brider\(/.test(src), 'coaster.ts 又画了积木乘客')
  // o = 外侧座，p = 站台侧座
  const fmt = l => l.map(s => `${s.car}${s.e < 0 ? 'o' : 'p'}`).join(' ')
  assert.equal(fmt(seatList(3)), '0o 0p 1o 1p 2o 2p')
  for (const cars of [8, 5]) {
    const list = seatList(cars)
    assert.equal(list.length, cars * 2)
    assert.equal(new Set(list.map(s => `${s.car}${s.e}`)).size, cars * 2)
    // 同批 slot 依次分座、超出取模
    assert.deepEqual(seatFor(list, 0), list[0])
    assert.deepEqual(seatFor(list, list.length + 1), list[1])
  }
})

test('过山车：双档实座 ≥ capacity（移动档不再 10 座取模叠座）', async () => {
  const { seatList, COASTER_CARS } = await import('./seat.ts')
  const { PACIFIC_SPEC } = await import('../../lands/pacific/spec.ts')
  const cap = PACIFIC_SPEC.attractions.find(a => a.id === 'pacific.coaster').capacity
  assert.equal(cap, 16)
  for (const tier of ['desk', 'mobile']) {
    const n = seatList(COASTER_CARS[tier]).length
    assert.ok(n >= cap, `${tier} 实座 ${n} < capacity ${cap}`)
  }
  // 挂车节数要落到片区几何（partRig 部件上限 16：机车 + 客车 + 3 件蹦极）
  const src = readFileSync(new URL('../../lands/pacific/coaster.ts', import.meta.url), 'utf8')
  assert.match(src, /const cars = desk \? COASTER_CARS\.desk : COASTER_CARS\.mobile/)
  assert.ok(1 + COASTER_CARS.desk + 3 <= 16 && 1 + COASTER_CARS.mobile + 3 <= 16)
})

/** 假姿态：停站时车头朝 +x，客车 j 中心 x = 162.95 − 1.9 j（与片区实测一致）；moving 后整列往 +x 走。 */
async function fakePose() {
  const THREE = await import('three')
  const { COASTER_CYCLE, COASTER_DWELL } = await import('../../life/ride-phase.ts')
  const { COASTER_STATION_Y } = await import('../../lands/pacific/coaster-course.ts')
  return (t, i, out) => {
    const c = ((t % COASTER_CYCLE) + COASTER_CYCLE) % COASTER_CYCLE
    const run = c < COASTER_DWELL ? 0 : (c - COASTER_DWELL) * 3
    out.makeRotationY(Math.PI / 2).setPosition(162.95 + 1.9 - 1.9 * i + run, COASTER_STATION_Y, 88)
  }
}

test('过山车：上座走位连续、限速、走完贴座，乘坐随车', async () => {
  const THREE = await import('three')
  const { coasterSeat, seatList, boardPath } = await import('./seat.ts')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const { COASTER_STATION_Y } = await import('../../lands/pacific/coaster-course.ts')
  const flow = (await import('./flow.ts')).default
  const { COASTER_DWELL, COASTER_BOARD_CLOSE } = await import('../../life/ride-phase.ts')
  const pose = await fakePose()
  for (const [cars, desk] of [[8, true], [5, false]]) {
    const list = seatList(cars)
    for (let slot = 0; slot < list.length; slot++) {
      const fn = coasterSeat(pose, cars, desk, COASTER_SEAT.eye, COASTER_SEAT.look)
      const seat = new THREE.Vector3()
      const fwd = new THREE.Vector3()
      const live = new THREE.Vector3()
      const lf = new THREE.Vector3()
      // 停站第 1 s 开始上座
      fn(1, seat, fwd, { stage: 'seating', slot })
      const start = seat.clone()
      assert.ok(Math.hypot(start.x - flow.load[0], start.z - flow.load[1]) < 0.05, `slot ${slot} 起点不在上客点 ${start.toArray()}`)
      let prev = start.clone()
      let maxV = 0
      let done = -1
      for (let t = 1 + 1 / 30; t < COASTER_DWELL; t += 1 / 30) {
        fn(t, seat, fwd, { stage: 'seating', slot })
        maxV = Math.max(maxV, seat.distanceTo(prev) * 30)
        prev.copy(seat)
        assert.ok(fwd.length() > 0.5, "视线向量塌了")
        // 站台北沿立柱（x 157，z 84）不能穿：走位离它 ≥ 0.35 m
        if (seat.y > COASTER_STATION_Y) assert.ok(Math.hypot(seat.x - 157, seat.z - 84) > 0.35, `slot ${slot} 穿台阶口立柱 ${seat.toArray()}`)
        if (done < 0) {
          const s = list[slot]
          const m = new THREE.Matrix4()
          pose(t, 1 + s.car, m)
          live.set(s.e * Math.abs(COASTER_SEAT.eye[0]), COASTER_SEAT.eye[1], COASTER_SEAT.eye[2]).applyMatrix4(m)
          if (seat.distanceTo(live) < 1e-3) done = t
        }
      }
      assert.ok(maxV < 4.6, `slot ${slot} 上座走太快 ${maxV.toFixed(2)} m/s`)
      assert.ok(done > 0 && done < COASTER_DWELL - 0.4, `slot ${slot} 停站内没坐上（${done}）`)
      // 关闸前最后一刻才按 F：剩 COASTER_BOARD_CLOSE 秒也要在发车前坐稳
      {
        const fn2 = coasterSeat(pose, cars, desk, COASTER_SEAT.eye, COASTER_SEAT.look)
        const t1 = COASTER_DWELL - COASTER_BOARD_CLOSE - 0.05
        fn2(t1, seat, fwd, { stage: 'seating', slot })
        let late = -1
        for (let t = t1 + 1 / 30; t < COASTER_DWELL + 0.5 && late < 0; t += 1 / 30) {
          fn2(t, seat, fwd, { stage: 'seating', slot })
          const s = list[slot]
          const m = new THREE.Matrix4()
          pose(t, 1 + s.car, m)
          live.set(s.e * Math.abs(COASTER_SEAT.eye[0]), COASTER_SEAT.eye[1], COASTER_SEAT.eye[2]).applyMatrix4(m)
          if (seat.distanceTo(live) < 1e-3) late = t
        }
        assert.ok(late > 0 && late <= COASTER_DWELL - 0.4, `slot ${slot} 关闸前上座来不及（${late.toFixed(2)}）`)
      }
      // 发车后：ride 阶段贴活座位
      for (const t of [12, 20, 30]) {
        fn(t, seat, fwd, { stage: 'ride', slot })
        const s = list[slot]
        const m = new THREE.Matrix4()
        pose(t, 1 + s.car, m)
        live.set(s.e * Math.abs(COASTER_SEAT.eye[0]), COASTER_SEAT.eye[1], COASTER_SEAT.eye[2]).applyMatrix4(m)
        lf.set(...COASTER_SEAT.look).transformDirection(m)
        assert.ok(seat.distanceTo(live) < 1e-6, 'ride 阶段没贴座')
        assert.ok(fwd.distanceTo(lf) < 1e-6, 'ride 阶段视线不对')
      }
    }
    // 折线：首点上客点、末点座位、无 > 6 m 跳段
    const s = list[list.length - 1]
    const m = new THREE.Matrix4()
    pose(1, 1 + s.car, m)
    const seatV = new THREE.Vector3(s.e * 0.34, COASTER_SEAT.eye[1], COASTER_SEAT.eye[2]).applyMatrix4(m)
    const rV = new THREE.Vector3(0.34, COASTER_SEAT.eye[1], COASTER_SEAT.eye[2]).applyMatrix4(m)
    const p = boardPath(seatV, rV, s.e < 0)
    assert.ok(p[p.length - 1].distanceTo(seatV) < 1e-6)
    for (let i = 1; i < p.length; i++) assert.ok(p[i].distanceTo(p[i - 1]) < 9, `折线跳段 ${i}`)
  }
})

test('过山车：陈设落点贴迷宫外沿、离排队 / 上客 / 出口线 ≥ 0.9 m，照片亭在出口闸旁，相机桩在湖里', async () => {
  const w = await world()
  const { planCoaster } = await import('./index.ts')
  const { mazeDist, underTrack, trackDist, PARASOL } = await import('./layout.ts')
  const { isWater } = await import('../../../collision.ts')
  assert.ok(w.e && w.m, '本项目没有围合 / 迷宫')
  const lines = { queue: w.m.queue, board: w.e.board, exit: w.e.exitPath }
  for (const mobile of [false, true]) {
    const L = planCoaster(w.extra, w.edgeDist, mobile)
    const tag = mobile ? 'mobile' : 'desktop'
    assert.ok(L.arch, `${tag} 牌坊没反推到`)
    assert.ok(L.parasols.length >= 2, `${tag} 茅草伞太少 ${L.parasols.length}`)
    assert.ok(L.shrubs.length >= 3, `${tag} 灌木太少 ${L.shrubs.length}`)
    assert.ok(L.torches.length >= 1, `${tag} 没火把`)
    assert.ok(L.tiki, `${tag} 身高尺图腾没落点`)
    assert.ok(L.photo, `${tag} 照片亭没落点`)
    assert.ok(L.camera, `${tag} 相机桩没落点`)
    const items = [...L.parasols.map(p => ['伞', p]), ...L.torches.map(p => ['火把', p]), ...L.shrubs.map(p => ['灌木', p]), ['图腾', [L.tiki.x, L.tiki.z]], ['照片亭', [L.photo.x, L.photo.z]]]
    for (const [n, p] of items) {
      for (const [ln, pl] of Object.entries(lines)) assert.ok(polyDist(p, pl) >= 0.9, `${tag} ${n} ${p} 离 ${ln} 线 ${polyDist(p, pl).toFixed(2)} m`)
      assert.ok(w.edgeDist(p[0], p[1]) >= 0.3, `${tag} ${n} ${p} 压园路`)
      assert.ok(mazeDist(L.maze, p[0], p[1]) >= 0.3, `${tag} ${n} ${p} 压迷宫`)
    }
    for (const p of L.parasols) assert.equal(underTrack(p[0], p[1], PARASOL.r, PARASOL.top), false, `${tag} 伞顶撞轨道 ${p}`)
    const dx = Math.hypot(L.photo.x - L.exit[0], L.photo.z - L.exit[1])
    assert.ok(dx >= 2.5 && dx <= 9, `${tag} 照片亭离出口闸 ${dx.toFixed(2)} m`)
    assert.ok(isWater(L.camera.x, L.camera.z), `${tag} 相机桩不在水里`)
    const td = trackDist(L.camera.x, L.camera.z)
    assert.ok(td >= 3 && td <= 4.5, `${tag} 相机桩离轨 ${td.toFixed(2)} m`)
  }
})

test('过山车：新碰撞体不挡排队 / 上客 / 出口线，dispose 清干净', async () => {
  const w = await world()
  const { createToonSet } = await import('../../style/toon.ts')
  const { insideObstacle } = await import('../../../collision.ts')
  const mod = (await import('./index.ts')).default
  for (const tier of ['desktop', 'mobile']) {
    const ctx = ctxOf(w, tier, createToonSet(tier))
    const n0 = ctx.extra.length
    const inst = mod.mount(ctx)
    const own = ctx.extra.slice(n0)
    assert.ok(own.length >= 8 && own.every(o => o.label === `mod:${ID}`), `${tier} 碰撞体 ${own.length}`)
    for (const [n, pl] of [['排队', w.m.queue], ['上客', w.e.board], ['出口', w.e.exitPath]]) {
      for (let i = 1; i < pl.length; i++) {
        for (let k = 0; k <= 40; k++) {
          const x = pl[i - 1][0] + ((pl[i][0] - pl[i - 1][0]) * k) / 40
          const z = pl[i - 1][1] + ((pl[i][1] - pl[i - 1][1]) * k) / 40
          assert.notEqual(insideObstacle(x, z, 0.3, own), `mod:${ID}`, `${tier} ${n}线 (${x.toFixed(2)}, ${z.toFixed(2)}) 被本插件挡住`)
        }
      }
    }
    inst.dispose()
    assert.equal(ctx.extra.length, n0, `${tier} dispose 没清碰撞体`)
  }
})

test('过山车：双档 draw call 与三角形预算', async () => {
  const w = await world()
  const { createToonSet } = await import('../../style/toon.ts')
  const { triangleCount } = await import('../../../kit.ts')
  const mod = (await import('./index.ts')).default
  for (const [tier, dc, tri] of [['desktop', 2, 5000], ['mobile', 1, 2500]]) {
    const inst = mod.mount(ctxOf(w, tier, createToonSet(tier)))
    const meshes = []
    inst.group.traverse(o => o.isMesh && meshes.push(o))
    const t = triangleCount(inst.group)
    console.log(`# ${tier} dc=${meshes.length} tri=${t}`)
    assert.ok(meshes.length <= dc, `${tier} DC ${meshes.length} > ${dc}`)
    assert.ok(t <= tri, `${tier} △ ${t} > ${tri}`)
    assert.ok(t > tri * 0.3, `${tier} △ ${t} 太少，陈设没画出来`)
    assert.ok(inst.group.userData.exitHook?.kind === 'photo', `${tier} 出口 V2 钩子缺`)
    inst.dispose()
  }
})

test('过山车：「破浪快门」彩蛋（只有坐车冲过破浪点才拍、一圈一张、出口照片亭取件、屏亮起）', async () => {
  const w = await world()
  const { createToonSet } = await import('../../style/toon.ts')
  const { COASTER_CREST_AT, COASTER_CYCLE } = await import('../../life/ride-phase.ts')
  const { splashPoint } = await import('./layout.ts')
  const { planCoaster, SHOT_TOAST, PICKUP_TOASTS } = await import('./index.ts')
  const mod = (await import('./index.ts')).default
  const L = planCoaster(w.extra, w.edgeDist)
  const [sx, , sz] = splashPoint()
  const ctx = ctxOf(w, 'desktop', createToonSet('desktop'), [L.photo.x + Math.sin(L.photo.ry) * 1.5, L.photo.z + Math.cos(L.photo.ry) * 1.5])
  const inst = mod.mount(ctx)
  const drain = () => {
    const out = []
    for (let m = inst.takeToast(); m; m = inst.takeToast()) out.push(m)
    return out
  }
  assert.equal(inst.hud(), null, '没拍照前照片亭不该有提示')
  assert.equal(inst.interact(), false)
  const lap = (t0, at, busy) => {
    ctx.setBusy(busy)
    const msgs = []
    for (let t = t0; t < t0 + COASTER_CYCLE; t += 1 / 20) {
      const c = t % COASTER_CYCLE
      // 越顶后到刹车前人在破浪点（坐车时流程把玩家牵到车上）
      if (c > COASTER_CREST_AT + 0.5 && c < COASTER_CREST_AT + 3) [ctx.player.x, ctx.player.z] = at
      else [ctx.player.x, ctx.player.z] = [L.photo.x + 30, L.photo.z]
      inst.step(1 / 20, t, 0)
      msgs.push(...drain())
    }
    return msgs
  }
  // 不在车上（没 blocked）经过破浪点：不拍
  assert.deepEqual(lap(0, [sx, sz], false), [])
  // 岸上离轨道远（在玩别的小游戏也 blocked）：不拍
  assert.deepEqual(lap(COASTER_CYCLE, [sx + 6, sz - 3], true), [])
  // 坐车冲过破浪点：拍一张
  assert.deepEqual(lap(COASTER_CYCLE * 2, [sx, sz], true), [SHOT_TOAST])
  // 走到照片亭前：屏在闪、按取件
  const pos = inst.group.children.find(m => m.name.endsWith('-lamps')).geometry.getAttribute('color')
  const before = pos.array.slice()
  ctx.setBusy(false)
  ;[ctx.player.x, ctx.player.z] = [L.photo.x + Math.sin(L.photo.ry) * 1.5, L.photo.z + Math.cos(L.photo.ry) * 1.5]
  assert.deepEqual(inst.hud(), { prompt: '取照片 · 乘坐照', act: '取' })
  assert.equal(inst.interact(), true)
  assert.equal(inst.takeToast(), PICKUP_TOASTS[0])
  assert.equal(inst.hud(), null, '取完不再提示')
  let changed = 0
  for (let i = 0; i < before.length; i++) if (before[i] !== pos.array[i]) changed++
  assert.ok(changed > 0, '照片没亮到屏上')
  // 再坐一圈：第二张
  ;[ctx.player.x, ctx.player.z] = [L.photo.x + 30, L.photo.z]
  assert.deepEqual(lap(COASTER_CYCLE * 3, [sx, sz], true), [SHOT_TOAST])
  inst.reset()
  assert.equal(inst.hud(), null)
  inst.dispose()
})

test('V2-A 替 NPC 读座（ctx.npc）不动玩家的上座走位：玩家走到一半插一次 NPC 读座，玩家下一帧照样接着走、不跳回上客点', async () => {
  const THREE = await import('three')
  const { coasterSeat } = await import('./seat.ts')
  const { COASTER_SEAT } = await import('../../lands/pacific/coaster.ts')
  const pose = await fakePose()
  const fn = coasterSeat(pose, 8, true, COASTER_SEAT.eye, COASTER_SEAT.look)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const npc = new THREE.Vector3()
  let t = 1
  for (; t < 2.5; t += 1 / 30) fn(t, seat, fwd, { stage: 'seating', slot: 0 })
  const before = seat.clone()
  const ctx = { stage: 'ride', rideT: 3, slot: 5, npc: true, pose: 'sit' }
  assert.equal(fn(t, npc, fwd, ctx), true)
  assert.equal(ctx.pose, 'sit')
  fn(t + 1 / 30, seat, fwd, { stage: 'seating', slot: 0 })
  assert.ok(seat.distanceTo(before) < 0.2, `玩家走位被 NPC 读座打断：跳了 ${seat.distanceTo(before).toFixed(2)} m`)
})

test('过山车：timeline 与几何互锁（双档事件时刻 ≤ 0.15 s、末圈停稳 = 周期、顶速 ≥ 90 km/h、回环 / 翻滚位姿无 NaN 且倒挂）', async () => {
  const THREE = await import('three')
  const { makeTrack } = await import('../../lands/pacific/track.ts')
  const { COASTER_PTS } = await import('../../lands/pacific/coaster-course.ts')
  const { coasterTiming } = await import('../../lands/pacific/coaster-timing.ts')
  const { coasterPose } = await import('../../lands/pacific/coaster-frame.ts')
  const { COASTER_LAPS_T } = await import('./timeline.ts')
  const rp = await import('../../life/ride-phase.ts')
  for (const per of [14, 10]) {
    const tm = coasterTiming(makeTrack(COASTER_PTS, true, per))
    assert.equal(tm.laps.length, COASTER_LAPS_T.length)
    tm.laps.forEach((l, i) => {
      for (const k of Object.keys(l)) assert.ok(Math.abs(l[k] - COASTER_LAPS_T[i][k]) <= 0.15, `per ${per} 第 ${i + 1} 圈 ${k}: 几何 ${l[k].toFixed(2)} vs 表 ${COASTER_LAPS_T[i][k]}`)
    })
    assert.ok(Math.abs(tm.laps[0].crest - rp.COASTER_CREST_AT) <= 0.15)
    assert.ok(Math.abs(tm.laps[tm.laps.length - 1].home - rp.COASTER_BRAKE_AT) <= 0.3)
    assert.ok(Math.abs(tm.headX(rp.COASTER_CYCLE - 1e-3) - tm.X) < 0.5, '末圈回到停站位')
    let vmax = 0
    for (let c = 0; c < rp.COASTER_CYCLE; c += 0.05) vmax = Math.max(vmax, tm.speed(c))
    assert.ok(vmax * 3.6 >= 90, `顶速 ${(vmax * 3.6).toFixed(0)} km/h`)
    const m = new THREE.Matrix4()
    const up = new THREE.Vector3()
    let minUp = 1
    for (let s = 0; s < tm.tr.len; s += 0.25) {
      coasterPose(tm.sh, tm.tr, s, m, 0, tm.roll(s))
      for (const e of m.elements) assert.ok(Number.isFinite(e), `s ${s} 位姿 NaN`)
      up.setFromMatrixColumn(m, 1)
      minUp = Math.min(minUp, up.y)
    }
    assert.ok(minUp < -0.95, `回环 / 翻滚应倒挂：最低 up.y ${minUp.toFixed(2)}`)
  }
})
