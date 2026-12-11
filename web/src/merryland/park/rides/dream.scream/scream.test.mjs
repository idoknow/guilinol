// 惊声尖叫（dream.scream）：24 座分座表、上下座走位、防晕视线限幅、114 s 时钟（停站窗 / 摆幅 / 满幅顶点）、
// 乘坐小账与抓拍时机、插件双档预算与全流程接入（12-10 重做）。
// 旧版 gameplay.ts（液压降地板 / 三档票 / 60 s 局 / 留存经济）已不被插件引用，对应 4 项 skip 留档（孤儿模块，见 PLAN.md）。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
import { SCREAM_SWING_CYCLE, screamSwingAngle, screamSwingSpin } from '../../life/ride-phase.ts'
import {
  SCREAM_NS,
  screamBoardLocal,
  screamLook,
  screamOrbitYaw,
  screamSeat,
  screamSeatList,
  screamStopLeft,
  screamUnseatLocal,
  screamUnseatPath,
} from './seat.ts'
import { meterStep } from './layout.ts'
import flow from './flow.ts'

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

// ── 测试小工具 ──────────────────────────────────────────────────────────────

/** 行为契约与 createLocalLink 一致的假钱包（不足 → null 且不扣；带流水便于断言）。 */
function makeLink(start = 0) {
  let bal = start
  const spends = []
  const grants = []
  const achs = []
  return {
    balance: () => bal,
    spendTickets(n, reason) {
      if (!Number.isSafeInteger(n) || n <= 0 || bal < n) return null
      bal -= n
      spends.push([n, reason])
      return bal
    },
    grantTickets(n, reason) {
      bal += n
      grants.push([n, reason])
      return bal
    },
    achievement(id) {
      if (achs.includes(id)) return false
      achs.push(id)
      return true
    },
    friends: () => [],
    spends,
    grants,
    achs,
  }
}

function makeStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: k => void map.delete(k),
    map,
  }
}

/** 与真实停站一致的 rest（site 201.4/−65.15、ry 5.8905、后退 3 m）。 */
function stationRest() {
  const rest = new THREE.Matrix4().makeRotationY(5.8905).setPosition(201.4, 16, -65.15)
  rest.multiply(new THREE.Matrix4().makeTranslation(0, 0, -3))
  return rest
}

/** 插件挂载用 ctx：真实园路 / 障碍池 / 排队迷宫预占（全文件只规划一次缓存复用，与预算测试同一套）。 */
let worldCache = null
async function getWorld() {
  if (!worldCache) {
    worldCache = (async () => {
      const { getPathQuery } = await import('../../core/paths.ts')
      const { planQueueMazes, mazeObstacles } = await import('../../dress/queue-maze.ts')
      const { legacyQueueId } = await import('../../dress/queue-signs.ts')
      const specs = []
      for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
        const m = await import(`../../lands/${l}/spec.ts`)
        specs.push(Object.values(m).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
      }
      const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
      const paths = getPathQuery()
      for (const p of planQueueMazes(specs.flatMap(s => s.attractions), paths, extra).values()) extra.push(...mazeObstacles(p))
      return { paths, extra }
    })()
  }
  return worldCache
}
async function makeCtx(tier) {
  const { createToonSet } = await import('../../style/toon.ts')
  const { paths, extra } = await getWorld()
  return {
    toon: createToonSet(tier),
    tier,
    player: { x: 0, z: 0, walkTo() {}, stopWalk() {} },
    agents: [],
    paths,
    extra: [...extra],
    blocked: () => false,
  }
}

// ── 既有核心（校准） ────────────────────────────────────────────────────────

test('座表：24 座一一对应（V2-A 不摆假人，座数 = capacity）', () => {
  for (const spin of [0, 1.3, 4.9]) {
    const list = screamSeatList(spin, 0.32)
    assert.equal(list.length, SCREAM_NS)
    assert.equal(new Set(list).size, SCREAM_NS)
  }
  // 第一座 = 离台阶口方位最近的座
  const l = screamSeatList(0, 0)
  assert.equal(l[0], 0)
})

test('第一视角视线：水平朝向 = 自转后朝外、俯仰 ≤ 1.3 rad 不过天顶、离身体朝前 ≤ 0.92 rad（旧版满幅 86°，看进自己腿和压杠）、逐帧连续、小摆幅贴地平线', () => {
  const v = new THREE.Vector3()
  const B = new THREE.Vector3()
  const R = new THREE.Matrix4()
  const S = new THREE.Matrix4()
  let maxP = 0
  let maxRel = 0
  for (const i of [0, 5, 13, 19]) {
    let prev = null
    for (let t = 0; t < SCREAM_SWING_CYCLE.cycle; t += 0.05) {
      const sw = screamSwingAngle(t)
      const sp = screamSwingSpin(t)
      screamLook(i, sp, sw, v)
      const a = (i / SCREAM_NS) * Math.PI * 2 + sp
      const h = Math.hypot(v.x, v.z)
      assert.ok(h > 0.25, `水平分量过小 ${h}`)
      assert.ok((v.x * Math.sin(a) + v.z * Math.cos(a)) / h > 0.999, '朝向不是朝外')
      maxP = Math.max(maxP, Math.abs(Math.asin(v.y)))
      // 身体朝前 = Rz(swing)·Ry(spin)·座位朝外
      B.set(Math.sin((i / SCREAM_NS) * Math.PI * 2), 0, Math.cos((i / SCREAM_NS) * Math.PI * 2)).applyMatrix4(R.makeRotationZ(sw).multiply(S.makeRotationY(sp)))
      maxRel = Math.max(maxRel, Math.acos(Math.max(-1, Math.min(1, v.dot(B)))))
      if (prev) assert.ok(v.angleTo(prev) < 0.15, `视线单步跳 ${v.angleTo(prev).toFixed(3)} @t=${t.toFixed(2)}`)
      prev = v.clone()
      if (Math.abs(sw) < 0.05) assert.ok(Math.abs(Math.asin(v.y)) < 0.06, '停站 / 小摆幅应看地平线')
    }
  }
  console.log(`# look maxPitch=${maxP.toFixed(3)} maxRel=${maxRel.toFixed(3)}`)
  assert.ok(maxP <= 1.3 + 1e-6, `俯仰 ${maxP}`)
  assert.ok(maxRel <= 0.92, `离身体朝前 ${maxRel}`)
})

test('上座走位：台阶脚 → 台阶顶 → 前台 → （远座）盘面内圈，逐段不跳', () => {
  for (const phi of [0, 0.4, 1.6, -2.5, Math.PI]) {
    const pts = screamBoardLocal(2.6, 7.75, phi)
    assert.ok(pts.length >= 3)
    for (let k = 1; k < pts.length; k++) {
      const d = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2])
      assert.ok(d < 6, `段长 ${d.toFixed(2)} @phi=${phi}`)
    }
  }
})

test('座位函数：停稳窗内上座逐帧连续、走完贴座，乘坐时跟摆臂矩阵（眼位离枢轴 hypot(13.16, 3.39)）', () => {
  const rest = stationRest()
  const SPIN = new THREE.Matrix4()
  const pose = (t, m) => m.makeRotationZ(screamSwingAngle(t)).multiply(SPIN.makeRotationY(screamSwingSpin(t)))
  const fn = screamSeat(rest, pose, screamSwingAngle, true, flow.load)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const t0 = SCREAM_SWING_CYCLE.cycle * 7 + 1 // 第 8 轮 c = 1 s（停稳）
  assert.ok(screamStopLeft(t0) > 7)
  for (const slot of [0, 7, 15, 20]) {
    const prev = new THREE.Vector3()
    let first = true
    let maxStep = 0
    for (let t = t0; t < t0 + 7.5; t += 1 / 60) {
      fn(t, seat, fwd, { stage: 'seating', rideT: 0, slot })
      if (!first) maxStep = Math.max(maxStep, seat.distanceTo(prev))
      first = false
      prev.copy(seat)
    }
    assert.ok(maxStep < 0.12, `slot ${slot} 单帧跳 ${maxStep.toFixed(3)} m`)
    const end = seat.clone()
    fn(t0 + 7.5, seat, fwd, { stage: 'ride', rideT: 0, slot })
    assert.ok(seat.distanceTo(end) < 0.05, `slot ${slot} 走完没贴座 ${seat.distanceTo(end).toFixed(3)}`)
  }
  // 起点 = 上座点（站姿眼高）
  fn(t0, seat, fwd, { stage: 'seating', rideT: 0, slot: 3 })
  assert.ok(Math.hypot(seat.x - flow.load[0], seat.z - flow.load[1]) < 0.1)
  // 乘坐中：不同 slot 不同座，离枢轴 ≈ hypot(EYE_Y, EYE_R) = hypot(13.16, 3.39)
  const pts = []
  for (const slot of [0, 1, 2, 3]) {
    fn(t0 + 30, seat, fwd, { stage: 'ride', rideT: 25, slot })
    pts.push(seat.clone())
    const pv = new THREE.Vector3().setFromMatrixPosition(rest)
    assert.ok(Math.abs(seat.distanceTo(pv) - Math.hypot(13.16, 3.39)) < 0.06)
  }
  for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) assert.ok(pts[a].distanceTo(pts[b]) > 0.5)
})

test('尖叫计液位：快升慢落，不低于底', () => {
  let [cur, tgt] = [0.04, 1]
  for (let i = 0; i < 30; i++) [cur, tgt] = meterStep(cur, tgt, 1 / 60)
  assert.ok(cur > 0.8)
  for (let i = 0; i < 600; i++) [cur, tgt] = meterStep(cur, tgt, 1 / 60)
  assert.ok(cur <= 0.05 && cur >= 0.04)
})

// ── 新增：下客走位与环绕机位 ────────────────────────────────────────────────

test('下客走位：24 座全遍历不穿盘面中柱（内圈半径 ≥ 2.4 m）、逐段连续、末点贴 flow.unload；环绕机位有限', async () => {
  const { RIG_C } = await import('./layout.ts')
  // 绑定真实停站 rest，世界走线才有确定参照
  const rest = stationRest()
  const SPIN = new THREE.Matrix4()
  const pose = (t, m) => m.makeRotationZ(screamSwingAngle(t)).multiply(SPIN.makeRotationY(screamSwingSpin(t)))
  screamSeat(rest, pose, screamSwingAngle, true, flow.load)
  const DISC_FOOT_H = 1.9
  for (const spin of [0, 1.3]) {
    for (let i = 0; i < SCREAM_NS; i++) {
      const phi = (i / SCREAM_NS) * Math.PI * 2 + spin
      const pts = screamUnseatLocal(phi)
      assert.ok(pts.length >= 3, `phi=${phi} 点数 ${pts.length}`)
      for (const [u, v, h] of pts) {
        assert.ok(Math.hypot(u, v) >= 2.4, `phi=${phi} 点 (${u.toFixed(2)}, ${v.toFixed(2)}) 穿中柱`)
        assert.ok(Number.isFinite(h) && h >= 0 && h <= DISC_FOOT_H + 1e-6, `脚高异常 ${h}`)
      }
      for (let k = 1; k < pts.length; k++) {
        const d = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2])
        assert.ok(d > 1e-3 && d < 6, `phi=${phi} 段长 ${d.toFixed(2)}`)
        const mu = (pts[k][0] + pts[k - 1][0]) / 2
        const mv = (pts[k][1] + pts[k - 1][1]) / 2
        assert.ok(Math.hypot(mu, mv) >= 2.4, `phi=${phi} 段中点穿中柱`)
      }
      const last = pts[pts.length - 1]
      assert.ok(Math.abs(last[0] + 3.8) < 1e-6 && Math.abs(last[1] - 7.75) < 1e-6 && last[2] === 0, '末点不是西端出口台阶脚')
    }
  }
  // 世界走线：24 slot 全遍历，末点贴近 flow.unload
  const t0 = 601
  for (let slot = 0; slot < SCREAM_NS; slot++) {
    const w = screamUnseatPath(slot, t0)
    assert.ok(w.length >= 3)
    for (const [x, z, h] of w) {
      assert.ok(Number.isFinite(x) && Number.isFinite(z) && Number.isFinite(h))
      assert.ok(Math.hypot(x - RIG_C[0], z - RIG_C[1]) >= 2.4, `slot ${slot} 世界点穿中柱`)
    }
    const end = w[w.length - 1]
    assert.ok(Math.hypot(end[0] - flow.unload[0], end[1] - flow.unload[1]) < 0.06, `slot ${slot} 末点离 unload`)
    assert.equal(end[2], 0)
  }
  // 脏 slot / 脏 t 兜底仍给出有限走线
  const dirty = screamUnseatPath(Number.NaN, Number.NaN)
  assert.ok(dirty.length >= 3 && dirty.every(p => p.every(Number.isFinite)))
  // 环绕机位：有限弧度、与 slot / t 无关
  const yaw0 = screamOrbitYaw(0, 601)
  for (const [slot, t] of [[7, 630], [23, 659]]) {
    const yaw = screamOrbitYaw(slot, t)
    assert.ok(Number.isFinite(yaw) && Math.abs(yaw) <= Math.PI, `orbitYaw ${yaw}`)
    assert.equal(yaw, yaw0)
  }
})

// ── 新增：液压降地板与物理曲线 ──────────────────────────────────────────────

test.skip('液压降地板 hydraulicDrop 与物理曲线 screamPhysicsAt：停稳零速、6–9s 降到 1、满幅高速 G > 2.2、高角低速失重 > 0.5', async () => {
  const { hydraulicDrop, screamPhysicsAt, screamPhaseAt, SCREAM_CYCLE_S, SCREAM_DROP } = await import('./gameplay.ts')
  assert.equal(SCREAM_DROP.depthM, 0.84)
  for (const c of [0, 3, 5.99]) assert.equal(hydraulicDrop(c), 0)
  assert.ok(Math.abs(hydraulicDrop(7.5) - 0.5) < 1e-6)
  for (const c of [9, 30, 52.99]) assert.equal(hydraulicDrop(c), 1)
  assert.ok(Math.abs(hydraulicDrop(54.5) - 0.5) < 1e-6)
  for (const c of [56, 59.9]) assert.equal(hydraulicDrop(c), 0)
  let prev = 0
  for (let c = 6; c <= 9; c += 0.1) {
    const v = hydraulicDrop(c)
    assert.ok(v >= prev - 1e-9, `降地板非单调 @${c}`)
    prev = v
  }
  prev = 1
  for (let c = 53; c <= 56; c += 0.1) {
    const v = hydraulicDrop(c)
    assert.ok(v <= prev + 1e-9, `升地板非单调 @${c}`)
    prev = v
  }
  for (const c of [0, 7.5, 20, 54.5]) assert.equal(hydraulicDrop(c + SCREAM_CYCLE_S), hydraulicDrop(c))
  assert.equal(hydraulicDrop(Number.NaN), 0)
  // 相位边界
  assert.equal(screamPhaseAt(0), 'prep')
  assert.equal(screamPhaseAt(9), 'build')
  assert.equal(screamPhaseAt(29), 'climax')
  assert.equal(screamPhaseAt(43), 'cooldown')
  // 停稳 = 零角速度 / 零线速度，G ≈ 1
  const rest = screamPhysicsAt(601)
  assert.equal(rest.phase, 'prep')
  assert.ok(Math.abs(rest.angle) < 1e-9 && Math.abs(rest.omega) < 1e-9 && rest.speedMps < 1e-6)
  assert.ok(Math.abs(rest.gForce - 1) < 0.01, `停稳 G ${rest.gForce}`)
  // 满幅段扫描：高速过底高 G、高角低速失重
  let maxG = 0
  let gSpeed01 = 0
  let maxW = 0
  let wAngle = 0
  let wSpeed01 = 1
  for (let t = 629; t < 643; t += 0.02) {
    const p = screamPhysicsAt(t)
    assert.equal(p.phase, 'climax')
    assert.ok(Number.isFinite(p.gForce) && p.gForce >= 0.12 && p.gForce <= 3.95)
    assert.ok(p.speed01 >= 0 && p.speed01 <= 1 && p.weightless01 >= 0 && p.weightless01 <= 1)
    if (p.gForce > maxG) {
      maxG = p.gForce
      gSpeed01 = p.speed01
    }
    if (p.weightless01 > maxW) {
      maxW = p.weightless01
      wAngle = p.angle
      wSpeed01 = p.speed01
    }
  }
  assert.ok(maxG > 2.2, `满幅峰值 G ${maxG}`)
  assert.ok(gSpeed01 > 0.7, `高 G 时速度占比 ${gSpeed01}`)
  assert.ok(maxW > 0.5, `满幅失重感 ${maxW}`)
  assert.ok(Math.abs(wAngle) > 1.4 && wSpeed01 < 0.3, `失重应在高角低速（angle=${wAngle}, speed01=${wSpeed01}）`)
})

// ── 新增：三档票务升级与补差价 ──────────────────────────────────────────────

test.skip('三档票务：standard→vip 扣 5、vip→firework 补差价 10、余额不足拒绝且不扣券、起摆后拒升', async () => {
  const { ScreamSession, TICKET_TIERS, defaultProfile } = await import('./gameplay.ts')
  const opts = { tier: 'standard', trail: 'champagne', streak: 0, night: false, slot: 0 }
  assert.equal(TICKET_TIERS.standard.cost, 0)
  assert.equal(TICKET_TIERS.vip.cost, 5)
  assert.equal(TICKET_TIERS.firework.cost, 15)
  // 补差价链
  const link = makeLink(20)
  const s = new ScreamSession(opts)
  const up1 = s.upgradeTier('vip', link)
  assert.ok(up1.ok)
  assert.equal(up1.balance, 15)
  assert.deepEqual(link.spends, [[5, 'mld.scream.tier.vip']])
  const up2 = s.upgradeTier('firework', link)
  assert.ok(up2.ok)
  assert.equal(up2.balance, 5)
  assert.deepEqual(link.spends[1], [10, 'mld.scream.tier.firework'])
  assert.equal(s.tier, 'firework')
  // 降档 / 同档拒绝
  assert.equal(s.upgradeTier('standard', link).reason, 'no-downgrade')
  assert.equal(s.upgradeTier('firework', link).reason, 'same-tier')
  assert.equal(link.balance(), 5)
  // tierUp 事件随下一帧 step 发出，paid = 实付差价
  const evs = s.step(1 / 60, 601, 0, 0)
  const ups = evs.filter(e => e.type === 'tierUp')
  assert.deepEqual(ups.map(e => [e.tier, e.paid]), [['vip', 5], ['firework', 10]])
  // 余额不足：拒绝、不扣券、档位不变
  const poor = makeLink(3)
  const s2 = new ScreamSession(opts)
  const bad = s2.upgradeTier('vip', poor)
  assert.equal(bad.ok, false)
  assert.equal(bad.reason, 'insufficient')
  assert.equal(bad.balance, 3)
  assert.equal(poor.spends.length, 0)
  assert.equal(s2.tier, 'standard')
  // prep 段（已开局）可升；起摆后拒升
  const link3 = makeLink(20)
  const s3 = new ScreamSession(opts)
  s3.step(1 / 60, 601, 0, 0) // c = 1，prep
  assert.ok(s3.upgradeTier('vip', link3).ok)
  s3.step(1 / 60, 615, 0, 0) // c = 15，build 已起摆
  const late = s3.upgradeTier('firework', link3)
  assert.equal(late.ok, false)
  assert.equal(late.reason, 'only-prep')
  assert.equal(s3.tier, 'vip')
  assert.equal(link3.balance(), 15)
  // finish 后拒升
  s3.finish(defaultProfile(), link3, null, '2026-12-08')
  assert.equal(s3.upgradeTier('firework', link3).reason, 'finished')
})

// ── 新增：60s 完整局内高潮闭环 ──────────────────────────────────────────────

test.skip('60s 完整局：压浪共振、摘满 6 星、满幅破空 perfect、3 连破空 fever + capturePhoto、finish 发券含倍率、成就皮肤解锁、重复 finish 幂等', async () => {
  const { ScreamSession, defaultProfile, screamPhysicsAt, TICKET_TIERS, TRAIL_SKINS, SCREAM_DB_MAX } = await import('./gameplay.ts')
  const link = makeLink(100)
  const profile = defaultProfile()
  profile.lastRideDay = '2026-12-07'
  profile.streak = 4
  const s = new ScreamSession({ tier: 'firework', trail: 'champagne', streak: 4, night: true, slot: 2 })
  const all = []
  let pendingPress = null
  let maxRes = 0
  for (let tt = 600; tt < 660; tt += 1 / 60) {
    const ax = Math.sign(screamPhysicsAt(tt).omega) // A/D 顺向压浪
    const evs = s.step(1 / 60, tt, ax, 0)
    all.push(...evs)
    for (const ev of evs) if (ev.type === 'apexOpen') pendingPress = ev.peakT
    if (pendingPress !== null && tt >= pendingPress) {
      all.push(...s.pressAction(pendingPress))
      pendingPress = null
    }
    maxRes = Math.max(maxRes, s.snapshot().resonance)
  }
  // 压浪共振
  assert.ok(maxRes > 0.6, `峰值共振 ${maxRes}`)
  // 降地板事件
  const drops = all.filter(e => e.type === 'dropStart')
  assert.equal(drops.length, 1)
  assert.equal(drops[0].depthM, 0.84)
  // 摘满 6 颗桂花金星
  const starHits = all.filter(e => e.type === 'starHit')
  assert.equal(starHits.length, 6)
  assert.equal(new Set(starHits.map(e => e.index)).size, 6)
  // 满幅破空：窗窗命中、全 perfect、零失误
  const opens = all.filter(e => e.type === 'apexOpen')
  const hits = all.filter(e => e.type === 'apexHit')
  assert.ok(opens.length >= 3, `破空窗 ${opens.length}`)
  assert.equal(hits.length, opens.length)
  assert.ok(hits.every(e => e.judge === 'perfect'), '应全 perfect（在 peakT 按下）')
  assert.equal(all.filter(e => e.type === 'apexMiss').length, 0)
  // 3 连破空 → fever；首次 perfect → capturePhoto
  const fevers = all.filter(e => e.type === 'feverStart')
  assert.equal(fevers.length, 1)
  assert.equal(fevers[0].apexHits, 3)
  const shots = all.filter(e => e.type === 'capturePhoto')
  assert.ok(shots.length >= 1)
  assert.equal(shots[0].reason, 'first-perfect')
  assert.equal(s.photoCaptured, true)
  const snap = s.snapshot()
  assert.equal(snap.fever, true)
  assert.equal(snap.hits, hits.length)
  assert.equal(snap.totalApex, opens.length)
  assert.ok(snap.stars.every(st => st.collected))
  // finish 结算
  const balBefore = link.balance()
  const sum = s.finish(profile, link, null, '2026-12-08')
  assert.equal(sum.stars, 6)
  assert.equal(sum.apexHits, hits.length)
  assert.equal(sum.fever, true)
  assert.equal(sum.night, true)
  assert.equal(sum.tier, 'firework')
  assert.ok(sum.maxCombo >= 8, `最大连击 ${sum.maxCombo}`)
  assert.ok(sum.maxDb >= 125 && sum.maxDb <= SCREAM_DB_MAX, `峰值分贝 ${sum.maxDb}`)
  assert.ok(['SSR', 'SR'].includes(sum.rank), `评级 ${sum.rank}`)
  assert.equal(sum.baseScore, Math.round(sum.score / TICKET_TIERS.firework.mult))
  // 发券含档位倍率：按本底分 / 星 / 破空 / 评级 / fever / 夜场重算 raw，再乘 4×
  const rankBonus = sum.rank === 'SSR' ? 3 : sum.rank === 'SR' ? 2 : sum.rank === 'R' ? 1 : 0
  const raw = 1 + Math.floor(sum.baseScore / 1200) + Math.floor(sum.stars / 2) + Math.floor(sum.apexHits / 2) + rankBonus + 2 + 1
  assert.equal(sum.rewardTickets, Math.min(60, Math.max(1, Math.round(raw * TICKET_TIERS.firework.mult))))
  assert.ok(sum.rewardTickets > raw, '4× 档应放大奖券')
  assert.equal(link.balance(), balBefore + sum.rewardTickets)
  assert.deepEqual(link.grants.at(-1), [sum.rewardTickets, 'mld.scream.ride'])
  // 成就与皮肤 / 相框解锁
  for (const id of ['scream.first', 'scream.stars6', 'scream.db125', 'scream.combo8', 'scream.fever', 'scream.nightfever', 'scream.streak5', 'scream.vip', 'scream.firework']) {
    assert.ok(profile.achievements.includes(id), `缺成就 ${id}`)
    assert.ok(sum.newAchievements.includes(id), `newAchievements 缺 ${id}`)
    assert.ok(link.achs.includes(id), `link 未报成就 ${id}`)
  }
  for (const id of ['osmanthus', 'aurora', 'rainbow', 'crystal', 'dragon']) assert.ok(sum.newTrails.includes(id), `缺皮肤 ${id}`)
  for (const id of ['celestial', 'nightstar']) assert.ok(sum.newFrames.includes(id), `缺相框 ${id}`)
  // 明信片与战绩
  assert.equal(profile.totalRides, 1)
  assert.equal(profile.streak, 5)
  assert.equal(profile.lastRideDay, '2026-12-08')
  assert.equal(profile.gallery.length, 1)
  const card = sum.postcard
  assert.ok(card.serial.startsWith('SC-20261208-'))
  assert.equal(card.frame, 'celestial')
  assert.equal(card.gilded, false)
  assert.deepEqual(card.palette, [...TRAIL_SKINS.champagne.colors])
  assert.equal(card.rank, sum.rank)
  // 重复 finish 幂等：同一份 summary、不重复发奖、不重复入册
  const grantsBefore = link.grants.length
  const sum2 = s.finish(profile, link, null, '2026-12-08')
  assert.equal(sum2, sum)
  assert.equal(link.grants.length, grantsBefore)
  assert.equal(link.balance(), balBefore + sum.rewardTickets)
  assert.equal(profile.totalRides, 1)
  assert.equal(profile.gallery.length, 1)
  assert.deepEqual(s.step(1 / 60, 660, 1, 0), [])
  assert.deepEqual(s.pressAction(660), [])
})

// ── 新增：留存经济闭环 ──────────────────────────────────────────────────────

test.skip('留存经济：loadProfile/saveProfile 持久化、unlockTrail 扣券装备、gildPostcard 3 券鎏金 + scream.gild、出口助威每日 5 次 × 2 券跨天清零', async () => {
  const gp = await import('./gameplay.ts')
  const { defaultProfile, loadProfile, saveProfile, resetProfile, unlockTrail, gildPostcard, claimGroundShoutReward, MLD_SCREAM_META_KEY, TRAIL_SKINS, GILD_COST, GROUND_SHOUT_DAILY, GROUND_SHOUT_REWARD } = gp
  resetProfile(null) // 清掉前面测试写进模块内存的战绩
  const storage = makeStorage()
  const profile = defaultProfile()
  const link = makeLink(30)
  // 解锁并装备
  const buy = unlockTrail(profile, 'sakura', link)
  assert.ok(buy.ok)
  assert.equal(buy.balance, 30 - TRAIL_SKINS.sakura.cost)
  assert.equal(profile.equippedTrail, 'sakura')
  assert.ok(profile.unlockedTrails.includes('sakura'))
  assert.deepEqual(link.spends.at(-1), [6, 'mld.scream.trail.sakura'])
  const again = unlockTrail(profile, 'sakura', link)
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'already-unlocked')
  assert.equal(link.balance(), 24)
  assert.ok(unlockTrail(profile, 'dragon', link).ok) // 20 券 → 余 4
  const poor = unlockTrail(profile, 'aurora', link) // 10 券 > 4
  assert.equal(poor.ok, false)
  assert.equal(poor.reason, 'insufficient')
  assert.equal(link.balance(), 4)
  assert.ok(!profile.unlockedTrails.includes('aurora'))
  // 鎏金精修：先造一张明信片
  const card = {
    serial: 'SC-20261208-9001', day: '2026-12-08', at: 1, tier: 'standard', trail: 'champagne', frame: 'classic',
    palette: [...TRAIL_SKINS.champagne.colors], score: 100, maxDb: 100, maxG: 1, combo: 0, stars: 0, apexHits: 0,
    rank: 'N', title: '', quote: '', night: false, gilded: false,
  }
  profile.gallery = [card]
  assert.equal(gildPostcard(profile, 'SC-00000000-0000', link).reason, 'not-found')
  const gild = gildPostcard(profile, card.serial, link)
  assert.ok(gild.ok)
  assert.equal(gild.balance, 4 - GILD_COST)
  assert.deepEqual(link.spends.at(-1), [GILD_COST, `mld.scream.gild.${card.serial}`])
  assert.equal(profile.gallery[0].gilded, true)
  assert.ok(profile.achievements.includes('scream.gild'))
  assert.ok(link.achs.includes('scream.gild'))
  assert.equal(gildPostcard(profile, card.serial, link).reason, 'already-gilded')
  assert.equal(link.balance(), 1)
  // 持久化：写盘 → 读回（装备 / 解锁 / 精修 / 成就都在）
  assert.equal(saveProfile(storage, profile), true)
  assert.ok(storage.map.has(MLD_SCREAM_META_KEY))
  const loaded = loadProfile(storage)
  assert.equal(loaded.equippedTrail, 'dragon')
  for (const id of ['champagne', 'sakura', 'dragon']) assert.ok(loaded.unlockedTrails.includes(id))
  assert.equal(loaded.gallery[0].gilded, true)
  assert.ok(loaded.achievements.includes('scream.gild'))
  assert.equal(saveProfile(null, profile), false) // 无存储只记内存
  // 出口尖叫计每日助威：5 次 × 2 券，第 6 次不发，跨天清零
  const day1 = '2026-12-08'
  for (let i = 0; i < GROUND_SHOUT_DAILY; i++) {
    const r = claimGroundShoutReward(profile, link, day1)
    assert.equal(r.awarded, GROUND_SHOUT_REWARD)
    assert.equal(r.remaining, GROUND_SHOUT_DAILY - 1 - i)
  }
  assert.equal(link.balance(), 1 + GROUND_SHOUT_DAILY * GROUND_SHOUT_REWARD)
  const sixth = claimGroundShoutReward(profile, link, day1)
  assert.equal(sixth.awarded, 0)
  assert.equal(sixth.remaining, 0)
  assert.equal(link.balance(), 11)
  const nextDay = claimGroundShoutReward(profile, link, '2026-12-09')
  assert.equal(nextDay.awarded, GROUND_SHOUT_REWARD)
  assert.equal(nextDay.remaining, GROUND_SHOUT_DAILY - 1)
  assert.equal(profile.dailyGroundCount, 1)
  assert.equal(claimGroundShoutReward(profile, link, 'bad-day').awarded, 0)
  // resetProfile 清盘
  resetProfile(storage)
  assert.ok(!storage.map.has(MLD_SCREAM_META_KEY))
  assert.equal(loadProfile(storage).totalRides, 0)
})

// ── 既有：彩蛋占位与插件预算（校准） ────────────────────────────────────────

test('彩蛋 / 取件亭候选都不压游戏占位（梦幻巡游、套圈）≥ 1 m', async () => {
  const { gameClaims } = await import('../../play/games/sites.ts')
  const { METER_AT, PHOTO_AT } = await import('./layout.ts')
  const cl = gameClaims()
  const gap = (x, z) => Math.min(...cl.map(c => {
    const dx = x - c.x, dz = z - c.z
    if (c.kind === 'circle') return Math.hypot(dx, dz) - c.r
    const lx = dx * Math.cos(c.rot) - dz * Math.sin(c.rot), lz = dx * Math.sin(c.rot) + dz * Math.cos(c.rot)
    const ox = Math.abs(lx) - c.hw, oz = Math.abs(lz) - c.hd
    return Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) + Math.min(Math.max(ox, oz), 0)
  }))
  for (const [x, z] of [...METER_AT, ...PHOTO_AT]) assert.ok(gap(x, z) >= 1, `(${x}, ${z}) 距占位 ${gap(x, z).toFixed(2)} m`)
})

// ── 12-10 重做：时钟、乘坐小账、插件 ──────────────────────────────────────

test('114 s 时钟：停站窗 ≥ 30 s（一批 24 人单列走到上座点，队尾晚到 15–30 s）、摆动 ≈ 78 s、满幅 ≥ 105°、停站时摆角 0 且盘不转、跨轮自转连续', async () => {
  const tm = await import('./timing.ts')
  const C = tm.SCREAM_SWING_CYCLE.cycle
  assert.equal(C, 114)
  assert.ok(C - tm.SCREAM_STOP + tm.SCREAM_BOARD_CLOSE >= 30, '上客窗太短：批尾的人赶不上，要再等一整轮')
  assert.ok(tm.SCREAM_STOP - tm.SCREAM_GO >= 75, '摆动太短')
  let maxA = 0
  let prevSpin = tm.screamSwingSpin(C * 5)
  for (let t = C * 5; t < C * 7; t += 0.02) {
    const c = tm.screamCycleT(t)
    const a = tm.screamSwingAngle(t)
    const sp = tm.screamSwingSpin(t)
    if (c >= tm.SCREAM_STOP || c < tm.SCREAM_GO) {
      assert.ok(Math.abs(a) < 1e-6, `停站摆角 ${a} @c=${c.toFixed(2)}`)
      assert.ok(Math.abs(Math.sin(sp - prevSpin)) < 1e-9, `停站盘在转 @c=${c.toFixed(2)}`)
    }
    assert.ok(Math.abs(Math.atan2(Math.sin(sp - prevSpin), Math.cos(sp - prevSpin))) < 0.05, `自转跳 ${sp - prevSpin} @c=${c.toFixed(2)}`)
    prevSpin = sp
    maxA = Math.max(maxA, Math.abs(a))
    assert.equal(tm.screamMoving(t), c >= tm.SCREAM_BOARD_CLOSE && c < tm.SCREAM_STOP)
  }
  assert.ok((maxA * 180) / Math.PI >= 105, `满幅 ${((maxA * 180) / Math.PI).toFixed(1)}°`)
  // 满幅顶点：都在满幅段里、|摆角| ≥ 100°、单调递增；停站窗里查到的是下一趟
  const apex = tm.screamApexTimes(C * 6 + 50)
  assert.ok(apex.length >= 6, `顶点数 ${apex.length}`)
  for (let i = 0; i < apex.length; i++) {
    const c = tm.screamCycleT(apex[i])
    assert.ok(c >= tm.SCREAM_FULL_FROM && c <= tm.SCREAM_FULL_TO)
    assert.ok((Math.abs(tm.screamSwingAngle(apex[i])) * 180) / Math.PI >= 100, `顶点摆角 @${c.toFixed(2)}`)
    if (i) assert.ok(apex[i] > apex[i - 1])
  }
  const next = tm.screamApexTimes(C * 6 + 93)
  assert.ok(next[0] > C * 7 && next[0] < C * 8)
  // 等待 / 起摆倒计时
  assert.equal(tm.screamBoardWait(C * 6 + 30), tm.SCREAM_STOP - 30)
  assert.equal(tm.screamBoardWait(C * 6 + 3), 0)
  assert.equal(tm.screamGoIn(C * 6 + 3), tm.SCREAM_GO - 3)
  assert.equal(tm.screamGoIn(C * 6 + 30), 0)
})

test('乘坐小账：最高摆角 / 甩过水平次数 / 举手秒；抓拍挑满幅顶点并留足三声倒数；提示与键位不重复', async () => {
  const tm = await import('./timing.ts')
  const pl = await import('./play.ts')
  const C = tm.SCREAM_SWING_CYCLE.cycle
  const tally = pl.createScreamTally()
  const t0 = C * 3 + tm.SCREAM_GO
  for (let t = t0; t < C * 3 + tm.SCREAM_STOP; t += 1 / 60) tally.step(1 / 60, t, t > t0 + 40)
  assert.ok(tally.maxDeg >= 105, `maxDeg ${tally.maxDeg}`)
  assert.ok(tally.over >= 4, `over ${tally.over}`)
  assert.ok(tally.handsS > 20 && tally.handsS < 40, `handsS ${tally.handsS}`)
  assert.equal(pl.shotLine(tally), `最高摆角 ${Math.round(tally.maxDeg)}°`)
  const sum = pl.rideSummary(tally)
  assert.ok(sum && sum.includes('甩过水平') && sum.includes('双手离把'))
  // 抓拍：挑分最低的顶点，至少 2.6 s 之后
  const after = C * 3 + 20
  const apex = tm.screamApexTimes(after)
  const want = apex[3]
  const shot = pl.pickScreamShot(after, p => (p === want ? 0 : 1))
  assert.equal(shot, want)
  assert.ok(Number.isNaN(pl.pickScreamShot(C * 3 + 89, () => 0)), '这一趟满幅已过：不拍')
  const nx = pl.pickScreamShot(C * 3 + 91, () => 0)
  assert.ok(nx > C * 4 && nx < C * 5, '停站窗里挑的是下一趟')
  assert.equal(pl.shotCount(shot - 2.0, shot), 3)
  assert.equal(pl.shotCount(shot - 0.1, shot), 1)
  assert.equal(pl.shotCount(shot, shot), 0)
  assert.equal(pl.shotCount(shot - 5, shot), -1)
  assert.equal(pl.shotDue(shot + 0.3, shot), true)
  tally.snap(want, true)
  assert.ok(pl.shotLine(tally).length <= 28)
  assert.equal(pl.shotStamp(tally), '双手离把')
  tally.reset()
  assert.equal(tally.maxDeg, 0)
  assert.equal(pl.rideSummary(tally), null)
  // 键位：F / C / R 各一，不放 A D
  for (const up of [false, true]) {
    const ks = pl.screamRideKeys(up).map(k => k.k)
    assert.deepEqual(ks, ['F', 'C', 'R'])
  }
  assert.match(pl.screamRidePrompt({ handsUp: false, count: -1, goIn: 2.2 }).prompt, /3 秒后起摆/)
  assert.equal(pl.screamRidePrompt({ handsUp: true, count: 2, goIn: 0 }).act, '握杠')
})

test('惊声尖叫插件：双档预算（桌面 2 Mesh 恰 1 night / 移动 1 Mesh 带夜灯顶点），budget 与实际一致，dispose 清碰撞体', async () => {
  const { triangleCount } = await import('../../../kit.ts')
  const { lampVertexCount } = await import('../../kits/night-lamp.ts')
  const mod = (await import('./index.ts')).default
  for (const [tier, dc, tri] of [['desktop', 2, 6000], ['mobile', 1, 2500]]) {
    const ctx = await makeCtx(tier)
    const n0 = ctx.extra.length
    const inst = mod.mount(ctx)
    const meshes = []
    inst.group.traverse(o => o.isMesh && meshes.push(o))
    const t = triangleCount(inst.group)
    console.log(`# ${tier} mesh=${meshes.length} tri=${t} posts=${inst.group.userData.screamState().posts}`)
    assert.equal(meshes.length, dc, `${tier} DC ${meshes.length}`)
    assert.ok(t <= tri, `${tier} △ ${t} > ${tri}`)
    assert.ok(inst.group.userData.screamState().posts >= 4, '迷宫两侧糖果柱太少')
    if (tier === 'desktop') assert.equal(meshes.filter(m => m.name === 'dream.scream-night-lit').length, 1)
    else assert.ok(lampVertexCount(meshes[0].geometry) > 0, '移动档唯一网格应带夜灯标记顶点')
    assert.equal(inst.group.userData.budget.dc, meshes.length)
    assert.equal(inst.group.userData.budget.tri, t)
    assert.ok(ctx.extra.length > n0, '糖果柱没进碰撞表')
    inst.dispose()
    assert.equal(ctx.extra.length, n0, 'dispose 没清碰撞体')
    assert.equal(inst.group.children.length, 0, 'dispose 没清场景图')
  }
})

test('插件全流程：rideMovingHook 挂停站窗 → ride 占 busy（F / C / R、F 切举手）→ 起摆倒计时提示 → landed 让出 busy、小结 + 奖券 → reset / dispose 零泄漏', async () => {
  const { RIDE_ID } = await import('./layout.ts')
  const { rideMovingHook } = await import('../../play/ride-flow.ts')
  const tm = await import('./timing.ts')
  const mod = (await import('./index.ts')).default
  assert.equal(mod.id, RIDE_ID)
  assert.equal(typeof mod.flow.unseatPath, 'function')
  assert.equal(typeof mod.flow.camera.orbitYaw, 'function')
  assert.equal(mod.flow.camera.mode, 'first')
  assert.equal(mod.flow.autoUnseatS, 1.5)
  const ctx = await makeCtx('desktop')
  let rideNow = null
  ctx.ride = () => rideNow
  const n0 = ctx.extra.length
  const inst = mod.mount(ctx)
  const C = tm.SCREAM_SWING_CYCLE.cycle
  const hook = rideMovingHook.get(RIDE_ID)
  assert.equal(typeof hook, 'function')
  assert.equal(hook(0, C * 9 + 3), false)
  assert.equal(hook(0, C * 9 + 40), true)
  const drain = () => {
    const out = []
    for (let m = inst.takeToast(); m !== null; m = inst.takeToast()) out.push(typeof m === 'string' ? m : m.text)
    return out
  }
  // idle 不占 busy
  inst.step(1 / 60, C * 9 + 2, 0)
  assert.equal(inst.busy(), false)
  assert.equal(inst.keys(), null)
  assert.equal(inst.hud(), null)
  // 车在摆时到闸口：给等待倒计时；久等每 12 s 再报，进上座点（换阶段）再报一次，3 s 内不报
  rideNow = { id: RIDE_ID, stage: 'gate', slot: 0 }
  inst.step(1 / 60, C * 9 + 50, 0)
  assert.ok(drain().some(m => /车在摆 · 约 40 秒后停稳上客/.test(m)))
  inst.step(1 / 60, C * 9 + 55, 0)
  assert.equal(drain().length, 0)
  inst.step(1 / 60, C * 9 + 62.5, 0)
  assert.ok(drain().some(m => /约 28 秒后/.test(m)))
  rideNow = { id: RIDE_ID, stage: 'load', slot: 0 }
  inst.step(1 / 60, C * 9 + 64, 0)
  assert.ok(drain().some(m => /约 26 秒后/.test(m)))
  inst.step(1 / 60, C * 9 + 88, 0)
  assert.equal(drain().length, 0, '剩 2 s 不再报')
  // ride：占 busy，F / C / R
  rideNow = { id: RIDE_ID, stage: 'ride', slot: 0 }
  let t = C * 10 + tm.SCREAM_BOARD_CLOSE + 0.5
  inst.step(1 / 60, t, 0)
  assert.equal(inst.busy(), true)
  assert.deepEqual(inst.keys().map(k => k.k), ['F', 'C', 'R'])
  assert.match(inst.hud().prompt, /秒后起摆/)
  assert.equal(inst.interact(), true)
  for (; t < C * 10 + tm.SCREAM_STOP; t += 1 / 30) inst.step(1 / 30, t, 0)
  const st = inst.group.userData.screamState()
  assert.ok(st.maxDeg >= 105 && st.over >= 4, `maxDeg ${st.maxDeg} over ${st.over}`)
  // landed：让出 busy，小结 + 奖券
  rideNow = { id: RIDE_ID, stage: 'landed', slot: 0 }
  inst.step(1 / 30, t, 0)
  assert.equal(inst.busy(), false)
  assert.equal(inst.keys(), null)
  const msgs = drain()
  assert.ok(msgs.some(m => /最高摆角 \d+° · 甩过水平 \d+ 次.*奖券 \+2/.test(m)), msgs.join(' | '))
  assert.ok(!msgs.some(m => /（\d+）/.test(m)), '结算不带余额括号')
  assert.equal(inst.group.userData.screamState().handsUp, false, '落地放下手')
  assert.equal(inst.group.userData.screamState().rides, 1)
  inst.reset()
  assert.equal(inst.busy(), false)
  assert.equal(inst.takeToast(), null)
  inst.dispose()
  assert.equal(rideMovingHook.get(RIDE_ID), undefined, 'dispose 没摘钩子')
  assert.equal(ctx.extra.length, n0, 'dispose 没清碰撞体')
  assert.equal(inst.group.children.length, 0, 'dispose 没清场景图')
})
