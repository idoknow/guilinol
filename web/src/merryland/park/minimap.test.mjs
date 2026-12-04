// 园区地图：node 下可加载；全园图比例合理；返程车站、到站点落在底图范围内（导览图上一定看得到）。
import assert from 'node:assert/strict'
import test from 'node:test'

test('园区地图：比例与关键点', async () => {
  const { createParkMap, MINI_VIEW_M } = await import('./minimap.ts')
  const { MLD_PARK } = await import('../contract.ts')
  const { PLAN } = await import('./plan.ts')
  const map = createParkMap('desktop')
  assert.ok(map.aspect > 0.6 && map.aspect < 1.6, `aspect ${map.aspect}`)
  assert.ok(MINI_VIEW_M >= 50 && MINI_VIEW_M <= 120)
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const r of [PLAN.eastMainland, PLAN.westIsland, PLAN.mantuoluoWalk, PLAN.parkingLot])
    for (const [x, z] of r) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
    }
  for (const p of [MLD_PARK.returnBus, MLD_PARK.arrival, MLD_PARK.gate]) {
    assert.ok(p.x > minX - 30 && p.x < maxX + 30 && p.z > minZ - 30 && p.z < maxZ + 30, `点 ${p.x},${p.z} 出了底图`)
  }
  map.dispose()
})
