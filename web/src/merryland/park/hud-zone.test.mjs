// HUD 片区判定：游湖全程锁在曼佗罗园，非乘坐状态照旧走 zoneOf；park.ts 接线核对。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Matrix4 } from 'three'

// 材料未提供 lands/mantuoluo/spec.ts 的导出名，按该文件 ATTRACTIONS 登记值手写，避免依赖前端模块链。
const CRUISE_ATTRACTIONS = [{ id: 'mantuoluo.cruise', land: 'mantuoluo' }]

test('游湖全程乘坐中：湖心坐标不跳欧洲区，始终返回 mantuoluo', async () => {
  const { createHudZone } = await import('./hud-zone.ts')
  const { boatMatrix } = await import('./rides/mantuoluo.cruise/seat.ts')
  const m = new Matrix4()
  boatMatrix(0, m)
  const dockX = m.elements[12]
  const dockZ = m.elements[14]
  // 桩：离开码头进入湖心一律判为欧洲区，模拟运行时认领格判错
  const zoneOf = (x, z) => (Math.hypot(x - dockX, z - dockZ) > 5 ? 'europe' : 'mantuoluo')
  const hudZone = createHudZone(CRUISE_ATTRACTIONS, zoneOf)

  // seat.ts 航程 0..40 s（0..6 登船、6..33 绕湖、33..40 下船）
  const DURATION_S = 40
  const SAMPLES = 80
  let lakePoints = 0
  for (let i = 0; i <= SAMPLES; i++) {
    const rideT = (DURATION_S * i) / SAMPLES
    boatMatrix(rideT, m)
    const x = m.elements[12]
    const z = m.elements[14]
    if (zoneOf(x, z) === 'europe') lakePoints++
    assert.equal(
      hudZone(x, z, { phase: 'ride', id: 'mantuoluo.cruise' }),
      'mantuoluo',
      `rideT=${rideT} 处坐标 (${x.toFixed(1)}, ${z.toFixed(1)}) 跳区`,
    )
  }
  assert.ok(lakePoints > 20, `湖心判错采样点过少：${lakePoints}`)
})

test('步行 / 排队 / 未知项目 / 非法 land 均回落 zoneOf', async () => {
  const { createHudZone } = await import('./hud-zone.ts')
  const zoneOf = () => 'europe'
  const hudZone = createHudZone(
    [
      ...CRUISE_ATTRACTIONS,
      { id: 'invalid.land', land: 'not-a-zone' },
      { id: 'proto.land', land: 'toString' },
    ],
    zoneOf,
  )

  assert.equal(hudZone(0, 0), 'europe')
  assert.equal(hudZone(0, 0, null), 'europe')
  assert.equal(hudZone(0, 0, { phase: 'idle', id: 'mantuoluo.cruise' }), 'europe')
  assert.equal(hudZone(0, 0, { phase: 'queue', id: 'mantuoluo.cruise' }), 'europe')
  assert.equal(hudZone(0, 0, { phase: 'ride', id: 'unknown.ride' }), 'europe')
  assert.equal(hudZone(0, 0, { phase: 'ride', id: null }), 'europe')
  assert.equal(hudZone(0, 0, { phase: 'ride', id: 'invalid.land' }), 'europe')
  assert.equal(hudZone(0, 0, { phase: 'ride', id: 'proto.land' }), 'europe')
  assert.equal(hudZone(0, 0, { phase: 'ride', id: 'mantuoluo.cruise' }), 'mantuoluo')
})

test('park.ts：仅开局初始化保留裸 zoneAt，teleport / shot / step 接入 hudZone', () => {
  const src = readFileSync(new URL('./core/park.ts', import.meta.url), 'utf8')
  const rawZoneAt = src.match(/currentZone\s*=\s*zoneAt\(/g) ?? []
  assert.ok(rawZoneAt.length <= 1, `裸 currentZone = zoneAt( 应至多剩 1 处，实际 ${rawZoneAt.length}`)
  assert.match(src, /createHudZone\(/, '缺少 createHudZone( 调用')

  const hudCall = /currentZone\s*=\s*hudZone\([^()\n]+,\s*ride\.busy \? ride\.state\(\) : null\)/
  const hudMatches = src.match(new RegExp(hudCall.source, 'g')) ?? []
  assert.ok(hudMatches.length >= 3, `hudZone(..., ride.busy ? ride.state() : null) 应至少出现 3 处，实际 ${hudMatches.length}`)

  for (const name of ['teleport', 'shot', 'step']) {
    const matches = [...src.matchAll(new RegExp(`^[ \\t]+${name}\\([^)]*\\)\\s*\\{`, 'gm'))]
    assert.ok(matches.length > 0, `未找到 ${name} 方法`)
    const hit = matches.some(m => hudCall.test(src.slice(m.index, m.index + 400)))
    assert.ok(hit, `${name} 内未改用 hudZone(..., ride.busy ? ride.state() : null)`)
  }
})
