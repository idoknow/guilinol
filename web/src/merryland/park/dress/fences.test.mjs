// IDOK-644 项目护栏：圈出项目空地、入口 / 出口留口、不压园路 / 排队栏 / 验收机位；23 个项目都能 F 互动。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SHOTS_ALL, MLD_SITES } from '../../contract.ts'
import { getPathQuery } from '../core/paths.ts'
import { FENCE_DOOR_HALF_M, FENCE_GROUND_DEV, fenceObstacles, groundDev, onPath, planFence } from './fence-plan.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

async function attractions() {
  const out = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    const spec = Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
    out.push(...spec.attractions)
  }
  return out
}

function segDist(p, a, b) {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz)))
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)
}

test('IDOK-644 项目 F 互动：正门售票处以外 23 个项目都有占地（可排队 / 乘坐）', async () => {
  const list = (await attractions()).filter(a => a.land !== 'gate')
  assert.equal(list.length, 23)
  for (const a of list) assert.ok(a.site && a.site in MLD_SITES, `${a.id} 缺占地`)
})

test('IDOK-644 护栏：入口 / 出口留口，不压园路、排队折线、验收机位，大多数项目圈得上', async () => {
  const paths = getPathQuery()
  let fencedCount = 0
  for (const a of await attractions()) {
    const plan = planFence(a, paths)
    if (!plan) {
      assert.ok(a.land === 'gate' || a.kind === 'stall', `${a.id} 不该漏圈`)
      continue
    }
    if (plan.segs.length) fencedCount++
    for (const s of plan.segs) {
      const mid = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2]
      for (const p of [s.a, mid, s.b]) assert.ok(!onPath(paths, p), `${a.id} 栏压园路 ${p}`)
      for (const d of plan.doors) assert.ok(segDist(d, s.a, s.b) >= FENCE_DOOR_HALF_M - 1e-6, `${a.id} 口子被堵`)
      for (const sh of MLD_SHOTS_ALL) assert.ok(Math.hypot(sh.x - mid[0], sh.z - mid[1]) >= 2.5, `${a.id} 栏压机位 ${sh.name}`)
      for (let i = 0; i + 1 < a.queue.length; i++) assert.ok(segDist(mid, a.queue[i], a.queue[i + 1]) >= 0.9, `${a.id} 栏压排队线`)
    }
    assert.equal(fenceObstacles(plan).length, plan.segs.length)
  }
  assert.ok(fencedCount >= 18, `圈上护栏的项目只有 ${fencedCount} 个`)
})

test('V2-E 护栏跟台：画出来的段不跨挡墙带 / 陡坡（段上地面离中点 ≤ FENCE_GROUND_DEV，不悬空不埋土）', async () => {
  const paths = getPathQuery()
  const bad = []
  for (const a of await attractions()) {
    const plan = planFence(a, paths)
    for (const s of plan?.segs ?? []) if (groundDev(s.a, s.b) > FENCE_GROUND_DEV) bad.push(`${a.id} (${s.a.map(v => v.toFixed(1))})`)
  }
  assert.deepEqual(bad, [])
})
