// 高空飞翔陈设布局：篷 / 旗杆 / 取件亭让开飞椅外摆与站台；热气球三趟约一趟。
import assert from 'node:assert/strict'
import test from 'node:test'
import { getPathQuery } from '../../core/paths.ts'
import { legacyQueueId } from '../../dress/queue-signs.ts'
import { mazeObstacles, pathEdgeDist, planQueueMazes } from '../../dress/queue-maze.ts'
import { balloonCycle, balloonPose, planFlying, rectAt, towerDist } from './layout.ts'

test('篷立在迷宫里、离塔 ≥ 10.5 m；旗杆、取件亭离塔 ≥ 10.5 m 且不在路面', async () => {
  const mod = await import('../../lands/dream/spec.ts')
  const spec = Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
  const paths = getPathQuery()
  const extra0 = spec.obstacles.filter(o => !legacyQueueId(o.label))
  const mazes = planQueueMazes(spec.attractions, paths, extra0)
  const extra = [...extra0, ...[...mazes.values()].flatMap(mazeObstacles)]
  const ed = pathEdgeDist(paths)
  for (const mobile of [false, true]) {
    const L = planFlying(extra, ed, mobile)
    assert.ok(L.maze, '找不到迷宫')
    assert.ok(L.awnings.length >= 1, '没有遮阳篷')
    for (const a of L.awnings) for (const [s, t] of [[a.s0, a.t0], [a.s1, a.t0], [a.s0, a.t1], [a.s1, a.t1]]) assert.ok(towerDist(rectAt(L.maze, s, t)) >= 10.5)
    assert.ok(L.flags.length >= 2)
    for (const p of L.flags) assert.ok(towerDist(p) >= 10.5 && ed(p[0], p[1]) >= 0.5)
    assert.ok(L.photo, '没有照片取件点')
    assert.ok(towerDist(L.photo.at) >= 10.5 && ed(L.photo.at[0], L.photo.at[1]) >= 0.6)
  }
})

test('热气球：约三趟一趟，首尾渐显渐隐，飘在塔外 30 m 以上高空', () => {
  let n = 0
  for (let i = 0; i < 300; i++) if (balloonCycle(i)) n++
  assert.ok(n > 70 && n < 130, `${n}/300`)
  const p0 = balloonPose(4, 0)
  const p1 = balloonPose(4, 0.5)
  assert.equal(p0.s, 0)
  assert.equal(p1.s, 1)
  assert.ok(Math.hypot(p1.x, p1.z) > 40 && p1.y > 40)
})
