// IDOK-644 R1b-6c · 人群跟随：远处看不见的游客挪到玩家附近；平时只落在视野外，瞬移时一次补满。
import test from 'node:test'
import assert from 'node:assert/strict'
import { MLD_SITES } from '../../contract.ts'
import { getPathQuery } from '../core/paths.ts'
import { CROWD_TIER, createCrowdSim } from './sim.ts'

const paths = getPathQuery()
/** 全部地标各一个驻足点（权重相同），覆盖全园。 */
const DESTS = Object.entries(MLD_SITES).map(([id, s]) => ({ id, at: [s.x, s.z], weight: 1, kind: 'linger' }))
const near = (sim, f, r) => sim.agents.filter(a => Math.hypot(a.x - f[0], a.z - f[1]) <= r).length

test('人群跟随：瞬移到园区边角，一步之内把身边 90 m 补到 ≥ 30 人（移动档 200 人）', () => {
  const f = [MLD_SITES.yuelao.x, MLD_SITES.yuelao.z]
  const plain = createCrowdSim({ paths, destinations: DESTS, tier: 'mobile' })
  plain.step(1 / 30, f, 0)
  const sim = createCrowdSim({ paths, destinations: DESTS, tier: 'mobile' })
  const before = near(sim, f, 90)
  sim.step(1 / 30, f, 0, [1, 0])
  const after = near(sim, f, 90)
  assert.ok(after >= 30, `跟随后 90 m 内 ${after} 人（跟随前 ${before}）`)
  assert.equal(near(plain, f, 90), before, '不给朝向 = 旧行为，不跟随')
  assert.equal(sim.agents.length, CROWD_TIER.mobile.simulated, '总人数不变')
})

test('人群跟随：平时只往视野外挪人（相机朝向 ±72° 以内不凭空冒人）', () => {
  // 两个起点合计：单起点「有没有人被挪过来」吃人流目的地分布的余量（12-06 火山步道 / B40 后马可广场 90 m 内刚好够数、0 次挪人），
  // 合计判 jumps > 0 才稳；视野内不冒人的断言对每一次挪人都照判。
  let jumps = 0
  for (const site of [MLD_SITES.marcoPlaza, MLD_SITES.dreamCastle]) {
    const a = [site.x, site.z]
    const sim = createCrowdSim({ paths, destinations: DESTS, tier: 'mobile' })
    sim.step(1 / 30, a, 0, [0, 1])
    // 往东慢走 30 s（每帧 < 40 m，不算瞬移），统计每帧「一步跳 > 30 m」的游客落点方位。
    const facing = [1, 0]
    let f = a.slice()
    for (let k = 0; k < 900; k++) {
      const prev = sim.agents.map(g => [g.x, g.z])
      f = [a[0] + k * 0.04, a[1]]
      sim.step(1 / 30, f, 0, facing)
      sim.agents.forEach((g, i) => {
        if (Math.hypot(g.x - prev[i][0], g.z - prev[i][1]) <= 30) return
        jumps++
        const ex = f[0] - facing[0] * 6
        const ez = f[1] - facing[1] * 6
        const vx = g.x - ex
        const vz = g.z - ez
        const cos = (vx * facing[0] + vz * facing[1]) / Math.hypot(vx, vz)
        assert.ok(cos <= 0.4, `游客 #${i} 落在视野内（cos=${cos.toFixed(2)}）`)
      })
    }
  }
  assert.ok(jumps > 0, '慢走期间应有人被挪过来')
})
