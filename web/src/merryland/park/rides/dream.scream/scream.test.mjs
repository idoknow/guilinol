// 惊声尖叫（dream.scream）：24 座分座表、上座走位连续、防晕视线限幅、尖叫计液位。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
import { SCREAM_SWING_CYCLE, screamSwingAngle, screamSwingSpin } from '../../life/ride-phase.ts'
import { SCREAM_NS, screamBoardLocal, screamHasDummy, screamLook, screamSeat, screamSeatList, screamStopLeft } from './seat.ts'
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

test('座表：24 座一一对应，空座在前（桌面 16 空 + 8 假人；移动 24 空）', () => {
  for (const desk of [true, false]) {
    for (const spin of [0, 1.3, 4.9]) {
      const list = screamSeatList(spin, 0.32, desk)
      assert.equal(list.length, SCREAM_NS)
      assert.equal(new Set(list).size, SCREAM_NS)
      const nEmpty = desk ? 16 : 24
      assert.ok(list.slice(0, nEmpty).every(i => !screamHasDummy(i, desk)))
    }
  }
  // 第一座 = 离台阶口方位最近的空座
  const l = screamSeatList(0, 0, true)
  assert.equal(l[0], 0)
})

test('防晕视线：水平朝向 = 自转后朝外，俯仰限幅（不翻到头顶 / 身后）', () => {
  const v = new THREE.Vector3()
  let maxP = 0
  for (let t = 0; t < SCREAM_SWING_CYCLE.cycle; t += 0.05) {
    const sw = screamSwingAngle(t)
    const sp = screamSwingSpin(t)
    for (const i of [0, 5, 13]) {
      screamLook(i, sp, sw, v)
      const a = (i / SCREAM_NS) * Math.PI * 2 + sp
      const h = Math.hypot(v.x, v.z)
      assert.ok(h > 0.85, `水平分量过小 ${h}`)
      assert.ok((v.x * Math.sin(a) + v.z * Math.cos(a)) / h > 0.999, '朝向不是朝外')
      maxP = Math.max(maxP, Math.abs(Math.asin(v.y)))
    }
  }
  assert.ok(maxP <= 0.42 + 0.12 + 1e-6, `俯仰 ${maxP}`)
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

test('座位函数：停稳窗内上座逐帧连续、走完贴座，乘坐时跟摆臂矩阵', () => {
  const rest = new THREE.Matrix4().makeRotationY(5.8905).setPosition(201.4, 16, -65.15)
  rest.multiply(new THREE.Matrix4().makeTranslation(0, 0, -3))
  const SPIN = new THREE.Matrix4()
  const pose = (t, m) => m.makeRotationZ(screamSwingAngle(t)).multiply(SPIN.makeRotationY(screamSwingSpin(t)))
  const fn = screamSeat(rest, pose, screamSwingAngle, true, flow.load)
  const seat = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const t0 = 600 + 1 // 第 10 轮 c = 1 s（停稳）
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
  // 乘坐中：不同 slot 不同座，离枢轴 ≈ 臂长
  const pts = []
  for (const slot of [0, 1, 2, 3]) {
    fn(t0 + 30, seat, fwd, { stage: 'ride', rideT: 25, slot })
    pts.push(seat.clone())
    const pv = new THREE.Vector3().setFromMatrixPosition(rest)
    assert.ok(Math.abs(seat.distanceTo(pv) - Math.hypot(13.2, 3.29)) < 0.05)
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

test('惊声尖叫插件：双档 draw call 与三角形预算（桌面 ≤ 2 / 3k，移动 ≤ 1 / 1.5k）', async () => {
  const { getPathQuery } = await import('../../core/paths.ts')
  const { planQueueMazes, pathEdgeDist, mazeObstacles } = await import('../../dress/queue-maze.ts')
  const { legacyQueueId } = await import('../../dress/queue-signs.ts')
  const { createToonSet } = await import('../../style/toon.ts')
  const { triangleCount } = await import('../../../kit.ts')
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const m = await import(`../../lands/${l}/spec.ts`)
    specs.push(Object.values(m).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  for (const p of planQueueMazes(specs.flatMap(s => s.attractions), paths, extra).values()) extra.push(...mazeObstacles(p))
  const mod = (await import('./index.ts')).default
  for (const [tier, dc, tri] of [['desktop', 2, 3000], ['mobile', 1, 1500]]) {
    const ctx = { toon: createToonSet(tier), tier, player: { x: 0, z: 0, walkTo() {}, stopWalk() {} }, agents: [], paths, extra: [...extra], blocked: () => false }
    const n0 = ctx.extra.length
    const inst = mod.mount(ctx)
    const meshes = []
    inst.group.traverse(o => o.isMesh && meshes.push(o))
    const t = triangleCount(inst.group)
    console.log(`# ${tier} dc=${meshes.length} tri=${t}`)
    assert.ok(meshes.length <= dc, `${tier} DC ${meshes.length} > ${dc}`)
    assert.ok(t <= tri, `${tier} △ ${t} > ${tri}`)
    inst.dispose()
    assert.equal(ctx.extra.length, n0, 'dispose 没清碰撞体')
  }
})
