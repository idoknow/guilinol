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

// 记录型假 2D 画布：方法一律空跑，只记 arc / fillText（node 下没有 canvas）。
function fakeCtx(log) {
  const self = new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k]
      if (k === 'measureText') return s => ({ width: String(s).length * 10 })
      if (k === 'arc') return (x, y, r) => log.push({ op: 'arc', x, y, r })
      if (k === 'fillText') return (s, x, y) => log.push({ op: 'text', s, x, y })
      return () => self
    },
    set(t, k, v) {
      t[k] = v
      return true
    },
  })
  return self
}

test('玩法标记：位置取自各玩法选址常量，小地图只画框内的、导览图全画带印文', async () => {
  globalThis.OffscreenCanvas ??= class {
    constructor(w, h) {
      this.width = w
      this.height = h
    }
    getContext() {
      return fakeCtx([])
    }
  }
  const { PLAY_MARKS, paradeEastHall } = await import('./play/marks.ts')
  const { SHOOT_SITE } = await import('./extras/shooting/site.ts')
  const { PARADE_SITE } = await import('./play/games/sites.ts')
  const { zoneOfPlan } = await import('./plan.ts')
  const { createParkMap, MINI_VIEW_M } = await import('./minimap.ts')
  assert.equal(new Set(PLAY_MARKS.map(p => p.id)).size, PLAY_MARKS.length)
  for (const p of PLAY_MARKS) {
    assert.equal([...p.seal].length, 1, `${p.id} 印文须单字`)
    assert.ok(zoneOfPlan(p.x, p.z, { anyGround: true }), `${p.id} (${p.x},${p.z}) 不在园内陆地`)
  }
  const shoot = PLAY_MARKS.find(p => p.id === 'extra.shooting')
  assert.deepEqual([shoot.x, shoot.z], [...SHOOT_SITE.counter])
  const parade = PLAY_MARKS.find(p => p.id === PARADE_SITE.id)
  const [hx, hz] = paradeEastHall()
  assert.deepEqual([parade.x, parade.z], [hx, hz])
  assert.ok(Math.hypot(hx - PARADE_SITE.stations[1][0], hz - PARADE_SITE.stations[1][1]) < 12, '印在东站大厅')
  // 导览图上两枚印不叠（全园约 0.75 px/m、印径 16 px）
  for (const a of PLAY_MARKS) for (const b of PLAY_MARKS) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 20, `${a.id} 与 ${b.id} 太近`)

  const map = createParkMap('mobile')
  const size = 150
  for (const rotate of [true, false]) {
    const log = []
    const pose = { x: shoot.x, z: shoot.z, yaw: 0.7, heading: 0.7 }
    map.mini(fakeCtx(log), size, 1, pose, rotate)
    const arcs = log.filter(e => e.op === 'arc')
    const near = PLAY_MARKS.filter(p => Math.hypot(p.x - pose.x, p.z - pose.z) < MINI_VIEW_M * 0.9)
    const far = PLAY_MARKS.filter(p => Math.hypot(p.x - pose.x, p.z - pose.z) > MINI_VIEW_M * 1.5)
    assert.ok(arcs.length >= near.length && arcs.length <= PLAY_MARKS.length - far.length, `框内 ${arcs.length}`)
    // 站在打靶馆柜台上：它的印就在框中心
    assert.ok(arcs.some(a => Math.hypot(a.x - size / 2, a.y - size / 2) < 1))
    assert.ok(arcs.every(a => Math.abs(a.x - size / 2) < size / 2 && Math.abs(a.y - size / 2) < size / 2))
    assert.ok(!log.some(e => e.op === 'text' && e.s !== '车'), '小地图上玩法印不刻字')
  }
  const log = []
  map.atlas(fakeCtx(log), 800, 600, 1, { x: 0, z: 0, yaw: 0, heading: 0 })
  const seals = new Set(log.filter(e => e.op === 'text').map(e => e.s))
  for (const p of PLAY_MARKS) assert.ok(seals.has(p.seal), `导览图缺「${p.seal}」`)
  assert.equal(log.filter(e => e.op === 'arc').length, PLAY_MARKS.length)
  map.dispose()
})

test('入口墨点：有牌坊的项目落现场牌坊，路网旧入口节点让位；没牌坊的店铺 / 场馆门照旧', async () => {
  const { entranceDots } = await import('./minimap.ts')
  const { buildPathGraph } = await import('./core/paths.ts')
  const { hasMaze } = await import('./dress/queue-maze.ts')
  const nodes = buildPathGraph().nodes
  const ents = nodes.filter(n => n.kind === 'entrance')
  assert.equal(entranceDots(nodes).length, ents.length, '缺省全落路网入口节点')
  // 排迷宫的项目都要有选址键：core/park.ts 按它把牌坊交给小地图、顶替同键旧墨点
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`./lands/${l}/spec.ts`)
    const spec = Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
    for (const a of spec.attractions.filter(hasMaze)) assert.ok(a.site, `${a.id} 缺 site，墨点落不到牌坊`)
  }
  const old = ents.filter(n => n.ref === 'coasterStation')
  assert.ok(old.length > 0)
  const arch = [174.19, 71.98]
  const pier = [-59.47, -179.21]
  const dots = entranceDots(nodes, new Map([['coasterStation', arch], ['cruisePier', pier]]))
  assert.ok(dots.some(([x, z]) => x === arch[0] && z === arch[1]), '过山车墨点落牌坊')
  assert.ok(dots.some(([x, z]) => x === pier[0] && z === pier[1]), '没有路网入口节点的项目也补墨点')
  assert.ok(!old.some(n => dots.some(([x, z]) => x === n.x && z === n.z)), '过山车旧入口节点墨点还在')
  assert.equal(dots.length, ents.length - old.length + 2)
})
