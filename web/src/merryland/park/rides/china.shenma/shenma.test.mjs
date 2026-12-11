// 神马影院（china.shenma）V1：分座不撞座、进场 / 看片逐帧连续不穿墙、走位脚踩台阶不悬空、停稳坐着等、离座走线从侧出口门出、同批进场不追尾、迷宫抄值与现算一致、彩蛋曲线有界。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import {
  SEATS,
  RIDE_S,
  STAIR,
  WALK_MPS,
  exitFoot,
  seatEye,
  seatLocal,
  seatOf,
  shenmaSeat,
  shenmaUnseatPath,
  stairFloor,
  walkInLocal,
  walkOutLocal,
} from './seat.ts'
import {ARCH, FLY, HALL, MAZE, POOF_S, flyAt, hallToWorld, inHall, poof} from './layout.ts'
import flow from './flow.ts'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（同 carousel.test，只影响本测试进程）。
register(
  'data:text/javascript,' +
    encodeURIComponent(`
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
}`),
)

const S = MLD_SITES.shenma
/** 片区 shenma() 同数（xE = clamp(spec.exit 局部 x, 4.4, W1/2 − 1.6)）。 */
const H = {Y0: 0.9, zF: 5.4, zP: 6.9, xE: 7.4, row0: -2.4, rowW: 12.4, sy: 3.9, zbi: -8.24}
const T = 0.35
const plat = new THREE.Matrix4().makeRotationY(S.rot).setPosition(S.x, 0, S.z)
const inv = plat.clone().invert()
const toLocal = v => v.clone().applyMatrix4(inv)

test('同批 48 人各占一座（5 排 × 10 = 50 座），座序中间排中间座先', () => {
  const set = new Set()
  for (let s = 0; s < 48; s++) {
    const {row, col} = seatOf(s)
    set.add(`${row}:${col}`)
  }
  assert.equal(set.size, 48)
  assert.equal(SEATS, 50)
  assert.deepEqual(seatOf(0), {row: 2, col: 4})
  assert.deepEqual(seatOf(50), seatOf(0))
})

/** 局部折线是否穿过首层正立面墙（只许从正门 |x| < 1.6 或侧出口 |x − xE| < 0.8 过）。 */
function crossesFront(pts) {
  for (let i = 1; i < pts.length; i++) {
    const [ax, , az] = pts[i - 1]
    const [bx, , bz] = pts[i]
    for (let k = 0; k <= 200; k++) {
      const u = k / 200
      const x = ax + (bx - ax) * u
      const z = az + (bz - az) * u
      if (z > H.zF - T - 0.05 && z < H.zF + 0.05 && !(Math.abs(x) < 1.6 - 0.25 || Math.abs(x - H.xE) < 0.8 - 0.25))
        return [x, z]
      if (z < H.zF && Math.abs(x) > 9 - T - 0.2) return [x, z]
    }
  }
  return null
}

/** 局部地面高（离 place 底面）：正门 / 侧出口踏步按坡、侧阶梯走道与平台、后梯、阶梯座排、其余台基顶。 */
function floorAt(x, z) {
  const ax = Math.abs(x)
  if (z > H.zP) return Math.max(0, H.Y0 * (1 - (z - H.zP) / (Math.abs(x - H.xE) < 1.2 ? 1.44 : 2.0)))
  if (ax >= STAIR.ax0 - 1e-6 && ax <= STAIR.ax1 && z >= STAIR.z0 && z <= STAIR.lz1) return H.Y0 + stairFloor(z)
  if (ax > STAIR.bx0 && ax < STAIR.ax0 && z >= STAIR.bz0 && z <= STAIR.bz1)
    return H.Y0 + Math.ceil((ax - STAIR.bx0) / ((STAIR.ax0 - STAIR.bx0) / STAIR.bsteps)) * STAIR.rise
  if (ax < STAIR.ax0 && z >= H.row0 && z < H.row0 + 6) return H.Y0 + 0.3 * Math.floor((z - H.row0) / 1.2)
  return H.Y0
}

/** 站立走线（眼高 1.6）逐段采样：脚离台阶面不超过一级（0.15 m 的线性近似 + 余量），返回最大偏差。 */
function footGap(pts) {
  let max = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay, az] = pts[i - 1]
    const [bx, by, bz] = pts[i]
    for (let k = 0; k <= 60; k++) {
      const u = k / 60
      const x = ax + (bx - ax) * u
      const z = az + (bz - az) * u
      max = Math.max(max, Math.abs(ay + (by - ay) * u - 1.6 - floorAt(x, z)))
    }
  }
  return max
}

test('进场 / 离座折线只从门洞过、不穿墙；脚踩侧阶梯走道 / 后梯一级级上下，不悬空、不穿座排', () => {
  const lp = toLocal(new THREE.Vector3(flow.load[0], 0, flow.load[1]))
  for (let s = 0; s < 50; s++) {
    const {row, col} = seatOf(s)
    const pin = walkInLocal(H, lp.x, lp.z, row, col)
    const pout = walkOutLocal(H, row, col)
    assert.equal(crossesFront(pin), null, `进场 slot ${s}`)
    assert.equal(crossesFront(pout), null, `离座 slot ${s}`)
    // 末段（进场坐下 / 离座起身）不算站立走线
    const gIn = footGap(pin.slice(0, -1))
    const gOut = footGap(pout.slice(1))
    assert.ok(gIn < 0.2 && gOut < 0.2, `slot ${s} 走线离台阶面 进 ${gIn.toFixed(2)} / 出 ${gOut.toFixed(2)} m`)
    // 进座排的那一段走在座前（座块前沿 z0 + 0.41 之前），座排端外只走侧阶梯走道中线
    const z0 = seatLocal(H, row, col).z0
    for (const [x, , z] of [...pin.slice(0, -1), ...pout.slice(1)]) {
      if (Math.abs(x) < STAIR.ax0 && z > z0 - 0.3 && z < z0 + 1.2 && z < STAIR.bz0)
        assert.ok(z < z0 + 0.3, `slot ${s} 排内走线贴座 z=${z}`)
      if (Math.abs(x) > STAIR.ax0 + 0.1 && z < STAIR.lz1)
        assert.ok(Math.abs(Math.abs(x) - STAIR.ax) < 0.05, `slot ${s} 侧阶梯走道偏离中线 x=${x}`)
    }
    // 散场一律走东侧出口门
    assert.ok(
      pout.some(([x, , z]) => Math.abs(x - H.xE) < 0.01 && z > H.zF),
      `slot ${s} 不从侧出口出`,
    )
  }
  // 散场终点在侧出口踏步脚，框架直线接到下客点（spec.exit）不穿墙
  const o = exitFoot(H)
  assert.ok(o[2] > H.zP && Math.abs(o[0] - H.xE) < 0.01)
  const un = toLocal(new THREE.Vector3(140.52, 0, 194.01))
  assert.equal(crossesFront([o, [un.x, 1.6, un.z]]), null)
})

test('同批进场不追尾：48 人每 0.7 s 上一位、左右两路同速，走位中两两水平间距 ≥ 0.55 m', () => {
  const fn = shenmaSeat(H, plat, flow.load)
  const GAP = 0.7
  const pos = Array.from({length: 48}, () => new THREE.Vector3())
  const f = new THREE.Vector3()
  let min = Infinity
  let at = ''
  for (let k = 0; k <= 48 * GAP * 60 + 15 * 60; k++) {
    const t = k / 60
    const walking = []
    for (let s = 0; s < 48; s++) {
      const t0 = s * GAP
      if (t < t0) continue
      const ctx = {
        stage: t - t0 < 0.5 ? 'seating' : 'ride',
        rideT: Math.max(0, t - t0 - 0.5),
        slot: s,
        npc: true,
        pose: 'sit',
      }
      fn(200 + t, pos[s], f, ctx)
      if (ctx.pose === 'walk') walking.push(s)
    }
    for (let i = 0; i < walking.length; i++)
      for (let j = i + 1; j < walking.length; j++) {
        const a = pos[walking[i]]
        const b = pos[walking[j]]
        const d = Math.hypot(a.x - b.x, a.z - b.z)
        if (d < min) {
          min = d
          at = `slot ${walking[i]} / ${walking[j]} t=${t.toFixed(2)}`
        }
      }
  }
  console.log(`# 进场最近间距 ${min.toFixed(2)} m（${at}），步速 ${WALK_MPS} m/s`)
  assert.ok(min >= 0.55, `进场两人贴身 ${min.toFixed(2)} m（${at}）`)
})

test('离座走线（flow.unseatPath）：本座前起、东侧出口踏步脚止，世界 [x, z, 离地高]，按座缓存同一数组', () => {
  shenmaSeat(H, plat, flow.load)
  for (const slot of [0, 1, 19, 33, 47]) {
    const p = shenmaUnseatPath(slot)
    assert.ok(p && p.length >= 8)
    assert.equal(shenmaUnseatPath(slot), p, '同座返回同一数组')
    const {row, col} = seatOf(slot)
    const e = seatEye(H, row, col)
    const first = toLocal(new THREE.Vector3(p[0][0], 0, p[0][1]))
    assert.ok(
      Math.hypot(first.x - e[0], first.z - e[2]) < 0.7,
      `slot ${slot} 起点离座 ${Math.hypot(first.x - e[0], first.z - e[2]).toFixed(2)} m`,
    )
    assert.ok(Math.abs(p[0][2] - seatLocal(H, row, col).fy) < 1e-6, '起点高 = 本排地面')
    const last = toLocal(new THREE.Vector3(p[p.length - 1][0], 0, p[p.length - 1][1]))
    const o = exitFoot(H)
    assert.ok(Math.hypot(last.x - o[0], last.z - o[2]) < 1e-6 && p[p.length - 1][2] === 0, '止于侧出口踏步脚（地面）')
    assert.ok(p.every(q => q[2] >= 0 && q[2] <= H.Y0 + STAIR.lh + 1e-6))
  }
})

test('上座 → 看片 → 停稳：每座逐帧连续（60 fps 位移 < 0.1 m），看片时坐在本座看银幕，停稳仍坐在本座', () => {
  const fn = shenmaSeat(H, plat, flow.load)
  for (const slot of [0, 7, 19, 33, 47]) {
    const p = new THREE.Vector3()
    const f = new THREE.Vector3()
    const prev = new THREE.Vector3()
    let max = 0
    let t = 100 + slot * 0.37
    const step = (stage, rideT) => {
      fn(t, p, f, {stage, rideT, slot})
      if (prev.lengthSq() > 0) max = Math.max(max, p.distanceTo(prev))
      prev.copy(p)
      t += 1 / 60
    }
    for (let k = 0; k < 48; k++) step('seating', 0)
    for (let k = 0; k <= RIDE_S * 60; k++) {
      step('ride', k / 60)
      if (k === 25 * 60) {
        const {row, col} = seatOf(slot)
        const e = seatEye(H, row, col)
        const l = toLocal(p)
        assert.ok(Math.hypot(l.x - e[0], l.z - e[2]) < 0.06 && Math.abs(l.y - e[1]) < 0.06, `slot ${slot} 看片时在本座`)
        const lf = f.clone().transformDirection(inv)
        assert.ok(lf.z < -0.8, `slot ${slot} 看片朝银幕（−z）`)
      }
    }
    for (let k = 0; k < 120; k++) step('landed', RIDE_S)
    assert.ok(max < 0.1, `slot ${slot} 最大帧位移 ${max.toFixed(3)}`)
    const {row, col} = seatOf(slot)
    const e = seatEye(H, row, col)
    const l = toLocal(p)
    assert.ok(
      Math.hypot(l.x - e[0], l.z - e[2]) < 1e-3 && Math.abs(l.y - e[1]) < 1e-3,
      `slot ${slot} 停稳坐在本座等离座`,
    )
  }
})

test('同批多人不互相打断：两座交错调用各走各的', () => {
  const fn = shenmaSeat(H, plat, flow.load)
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const f = new THREE.Vector3()
  let t = 50
  for (let k = 0; k < 30 * 60; k++) {
    fn(t, a, f, {stage: k < 48 ? 'seating' : 'ride', rideT: k / 60, slot: 0})
    fn(t, b, f, {stage: k < 48 ? 'seating' : 'ride', rideT: k / 60, slot: 1})
    t += 1 / 60
  }
  const ea = seatEye(H, seatOf(0).row, seatOf(0).col)
  const eb = seatEye(H, seatOf(1).row, seatOf(1).col)
  assert.ok(toLocal(a).distanceTo(new THREE.Vector3(...ea)) < 0.06)
  assert.ok(toLocal(b).distanceTo(new THREE.Vector3(...eb)) < 0.06)
})

test('迷宫框 / 牌坊抄值与 planQueueMazes 现算一致', async () => {
  const {getPathQuery} = await import('../../core/paths.ts')
  const {legacyQueueId} = await import('../../dress/queue-signs.ts')
  const {planQueueMazes} = await import('../../dress/queue-maze.ts')
  const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const m = planQueueMazes(
    specs.flatMap(s => s.attractions),
    getPathQuery(),
    extra,
  ).get('china.shenma')
  assert.ok(m)
  assert.ok(Math.hypot(m.frame.o[0] - MAZE.o[0], m.frame.o[1] - MAZE.o[1]) < 0.05)
  assert.ok(Math.abs(m.frame.depth - MAZE.depth) < 0.05 && Math.abs(m.frame.width - MAZE.width) < 0.05)
  assert.ok(Math.hypot(m.arch.x - ARCH[0], m.arch.z - ARCH[1]) < 0.05)
})

test('彩蛋：浮云曲线有界、到点变回马；片中神马飞行全程在影厅里', () => {
  for (let k = 0; k <= 200; k++) {
    const p = poof((k / 200) * POOF_S)
    assert.ok(p.horse >= 0 && p.horse <= 1 && p.cloud >= 0 && p.cloud <= 1 && p.rise >= 0 && p.rise < 3)
  }
  assert.deepEqual(poof(POOF_S), {horse: 1, cloud: 0, rise: 0, drift: 0})
  assert.equal(poof(-1).horse, 1)
  assert.ok(poof(3).horse < 0.01 && poof(3).cloud > 0.99)
  for (let k = 0; k <= 100; k++) {
    const f = flyAt(k / 100)
    const [x, z] = hallToWorld(f[0], f[2])
    assert.ok(inHall(x, z), `飞行点 ${k} 在厅内`)
    assert.ok(f[1] > HALL.Y0 + 2.6 && f[1] < HALL.Y0 + 5.2, `飞行高 ${f[1].toFixed(2)} 在头顶与顶棚之间`)
  }
  assert.equal(flyAt(1.01), null)
  assert.ok(FLY.t0 + FLY.d < RIDE_S - 9, '飞完再散场')
})

test('插件：双档 draw call / 三角形预算，新碰撞体不压迷宫、不挡上客通道与出口通道', async () => {
  const {getPathQuery} = await import('../../core/paths.ts')
  const {legacyQueueId} = await import('../../dress/queue-signs.ts')
  const {planQueueMazes, mazeObstacles} = await import('../../dress/queue-maze.ts')
  const {createToonSet} = await import('../../style/toon.ts')
  const {triangleCount} = await import('../../../kit.ts')
  const {mazeToWorld} = await import('./layout.ts')
  const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  /** 只测本插件自己的碰撞体（圆 / 旋转盒，rot 同 contract wallBox 口径）。 */
  const hitOwn = (own, x, z, r) =>
    own.some(o => {
      if (o.kind === 'circle') return Math.hypot(x - o.x, z - o.z) < o.r + r
      const c = Math.cos(o.rot),
        s = Math.sin(o.rot),
        dx = x - o.x,
        dz = z - o.z
      return Math.abs(dx * c - dz * s) < o.hw + r && Math.abs(dx * s + dz * c) < o.hd + r
    })
  const paths = getPathQuery()
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  for (const p of planQueueMazes(
    specs.flatMap(s => s.attractions),
    paths,
    extra,
  ).values())
    extra.push(...mazeObstacles(p))
  const mod = (await import('./index.ts')).default
  for (const [tier, dc, tri, cDc, cTri] of [
    ['desktop', 3, 6000, 4, 1500],
    ['mobile', 3, 3500, 4, 900],
  ]) {
    const ctx = {
      toon: createToonSet(tier),
      tier,
      player: {x: 0, z: 0, walkTo() {}, stopWalk() {}},
      agents: [],
      paths,
      extra: [...extra],
      blocked: () => false,
    }
    const n0 = ctx.extra.length
    const inst = mod.mount(ctx)
    const meshes = []
    const cinemaItems = []
    let cinemaGrp = null
    let cheer = null
    inst.group.traverse(o => {
      if (o.name === 'china.shenma-cinema') cinemaGrp = o
      else if (o.name === 'china.shenma-cheer') cheer = o
      else if (o.isMesh || o.isPoints) {
        if (o.parent?.name === 'china.shenma-cinema') cinemaItems.push(o)
        else meshes.push(o)
      }
    })
    const t = meshes.reduce((s, m) => s + (m.isMesh ? triangleCount(m) : 0), 0)
    console.log(`# ${tier} outdoor dc=${meshes.length} tri=${t}`)
    assert.ok(meshes.length <= dc, `${tier} 室外 DC ${meshes.length} > ${dc}`)
    assert.ok(t <= tri && t > 500, `${tier} 室外 △ ${t} 不在 (500, ${tri}]`)
    // 2.0 厅内 4D 电影奇观件：微弧巨幕常驻遮盖旧马赛克，光锥 / 粒子 / 画框平时隐藏（0 增量）
    assert.ok(cinemaGrp, '厅内 4D 电影组在')
    for (const item of cinemaItems) {
      if (item.name === 'china.shenma-screen') assert.equal(item.visible, true, '巨幕常驻永久覆盖旧马赛克')
      else assert.equal(item.visible, false, `${item.name} 不在影厅时必须隐藏`)
    }
    const cinTri = cinemaItems.reduce((s, m) => s + (m.isMesh ? triangleCount(m) : 0), 0)
    console.log(`# ${tier} cinema dc=${cinemaItems.length} tri=${cinTri}`)
    assert.ok(cinemaItems.length <= cDc, `${tier} 厅内 DC ${cinemaItems.length} > ${cDc}`)
    assert.ok(cinTri > 0 && cinTri <= cTri, `${tier} 厅内 △ ${cinTri} 超上限 ${cTri}`)
    // 喝彩表收成底部居中一块 DOM 走马灯匾（panel-ui），场景里不再有台口灯轨 / 百分匾（0 DC）
    assert.equal(cheer, null, '场景里不该再有喝彩灯件')
    assert.equal(inst.busy(), false, '没在本项目演出段不占 F')
    assert.ok(inst.group.userData.easterEgg, '玉麟神马圣坛必须稳定落点')
    assert.ok(inst.group.userData.exitHook, '天马典藏亭必须稳定落点')
    const own = ctx.extra.slice(n0)
    assert.ok(own.length > 0 && own.every(o => o.label === 'mod:china.shenma'))
    // 迷宫框内（留 0.1 m）没有本插件碰撞体
    for (let a = 0.1; a <= MAZE.depth - 0.1; a += 0.25) {
      for (let b = 0.1; b <= MAZE.width - 0.1; b += 0.25) {
        const [x, z] = mazeToWorld(a, b)
        assert.ok(!hitOwn(own, x, z, 0), `迷宫内 ${x.toFixed(2)},${z.toFixed(2)}`)
      }
    }
    // 队首闸 → 上客闸 → 上座点、下客点 → 出口闸 → 支路：留 0.3 m 人身半径不撞本插件碰撞体
    for (const seg of [
      [
        [141.64, 181.7],
        [149.76, 195.14],
      ],
      [
        [149.76, 195.14],
        [149.73, 196.09],
      ],
      [
        [140.52, 194.01],
        [145.81, 193.54],
      ],
      [
        [145.81, 193.54],
        [147.0, 193.44],
      ],
    ]) {
      for (let k = 0; k <= 60; k++) {
        const u = k / 60
        const x = seg[0][0] + (seg[1][0] - seg[0][0]) * u
        const z = seg[0][1] + (seg[1][1] - seg[0][1]) * u
        assert.ok(!hitOwn(own, x, z, 0.3), `通道上 ${x.toFixed(2)},${z.toFixed(2)} 被挡`)
      }
    }
    inst.dispose()
    assert.equal(ctx.extra.length, n0, 'dispose 没清碰撞体')
  }
})

test('V2 喝彩接入：演出段接住 F、灯匾显示、NPC 计入、到点全中、landed 让出 busy、散场 toast 一行、平时隐藏', async () => {
  const {getPathQuery} = await import('../../core/paths.ts')
  const {createToonSet} = await import('../../style/toon.ts')
  const {cheerBeats, CHEER_T0} = await import('./cheer.ts')
  const mod = (await import('./index.ts')).default
  let stage = 'idle'
  const [hx, hz] = hallToWorld(0, 0)
  const agents = Array.from({length: 20}, (_, i) => ({
    id: i,
    x: hx + (i % 5) - 2,
    z: hz + Math.floor(i / 5) - 1,
    yaw: 0,
    activity: 'ride',
    edge: 0,
    s: 0,
    speed: 1,
    look: 0,
    until: 0,
  }))
  agents.push({id: 99, x: hx + 60, z: hz, yaw: 0, activity: 'ride', edge: 0, s: 0, speed: 1, look: 0, until: 0})
  const player = {x: hx, z: hz, walkTo() {}, stopWalk() {}}
  const ctx = {
    toon: createToonSet('desktop'),
    tier: 'desktop',
    player,
    agents,
    paths: getPathQuery(),
    extra: [],
    blocked: () => true,
    ride: () => ({id: stage === 'idle' ? null : 'china.shenma', stage, slot: 3}),
  }
  const inst = mod.mount(ctx)
  const state = () => inst.group.userData.cheerState()
  const dt = 1 / 30
  let t = 100
  inst.step(dt, t, 0)
  assert.equal(inst.busy(), false)
  assert.equal(state().visible, false)
  stage = 'ride'
  const B = cheerBeats()
  let k = 0
  let rideT = 0
  const toasts = []
  while (rideT < 40) {
    t += dt
    rideT += dt
    inst.step(dt, t, 0)
    for (let s = inst.takeToast(); s; s = inst.takeToast()) toasts.push(s)
    assert.equal(inst.busy(), true)
    const h = inst.hud()
    if (rideT > CHEER_T0 - 1.9) assert.ok(h && h.act === '喝彩' && h.prompt.length <= 24, h?.prompt)
    if (rideT < CHEER_T0 - 2.1) assert.equal(h, null, '进场走位 / 序幕不挂喝彩提示')
    if (rideT > CHEER_T0 - 1.9) assert.equal(state().visible, true, '临开拍起喝彩表常亮')
    if (rideT < CHEER_T0 - 2.1) assert.equal(state().visible, false, '进场走位 / 序幕不亮喝彩表')
    if (k < B.length && rideT >= B[k] - 0.05) {
      assert.equal(inst.interact(), true)
      k++
    }
  }
  const s = state()
  assert.equal(s.on, true)
  assert.equal(s.visible, true)
  assert.equal(s.npc, 20, '影院外的乘客不算')
  assert.equal(s.hits, B.length)
  assert.ok(s.house >= 0.7, `全场 ${s.house}`)
  assert.ok(s.tier >= 2)
  stage = 'landed'
  t += dt
  inst.step(dt, t, 0)
  for (let x = inst.takeToast(); x; x = inst.takeToast()) toasts.push(x)
  assert.equal(inst.busy(), false, 'landed 让出 busy')
  assert.equal(state().visible, false, '散场即隐藏')
  const end = toasts.filter(x => x.includes('全场合拍'))
  assert.equal(end.length, 1)
  assert.ok(end[0].includes(`${B.length}/${B.length}`) && end[0].includes('最佳观众') && !end[0].includes('\n'), end[0])
  inst.dispose()
})

test('V2-A 替 NPC 读座：ride 阶段进场走位回写 pose = walk，看片到散场保持坐姿（不回写，离座交框架走 unseatPath）', () => {
  const fn = shenmaSeat(H, plat, flow.load)
  const p = new THREE.Vector3()
  const f = new THREE.Vector3()
  const t0 = 500
  const poseAt = rideT => {
    const ctx = {stage: 'ride', rideT, slot: 12, npc: true, pose: 'sit'}
    fn(t0 + rideT, p, f, ctx)
    return ctx.pose
  }
  for (let r = 0; r <= RIDE_S; r += 0.25) poseAt(r)
  const fn2 = shenmaSeat(H, plat, flow.load)
  const seen = []
  for (let r = 0; r <= RIDE_S - 0.05; r += 0.25) {
    const ctx = {stage: 'ride', rideT: r, slot: 12, npc: true, pose: 'sit'}
    fn2(t0 + r, p, f, ctx)
    if (seen[seen.length - 1] !== ctx.pose) seen.push(ctx.pose)
  }
  assert.deepEqual(seen, ['walk', 'sit'])
})
