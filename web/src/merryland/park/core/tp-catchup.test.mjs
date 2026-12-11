// 传送后分帧收敛（core/tp-catchup.ts + streamer.retarget + far-keep 增量重建）：
// 落地只花 firstMs、其余每帧追赶；任何时刻主体不掉成 none；重系统错帧；far-keep 重建结果与全量重摆一致。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {createStreamer} from './streamer.ts'
import {TP_CATCHUP_MS, TP_SLOT_FRAME, createTpCatchup} from './tp-catchup.ts'
import {createFarKeep} from './far-keep.ts'

const view = (x, z = 0) => ({x, z, camX: x, camZ: z + 6, yaw: 0, speed: 0})

test('tp-catchup：?verify（未启用）落地返回 false，调用方照旧同步收敛', () => {
  let called = 0
  const tp = createTpCatchup({
    tier: 'desktop',
    enabled: false,
    retarget: () => {
      called++
      return 0
    },
  })
  assert.equal(tp.land(view(0)), false)
  assert.equal(called, 0)
  assert.equal(tp.budget(4), 4)
  for (const s of Object.keys(TP_SLOT_FRAME)) assert.equal(tp.allow(s), true)
})

test('tp-catchup：落地按 firstMs 补建，追赶期加预算，草地 / 插件 / 人群依次错帧，清零后收尾', () => {
  const asked = []
  const tp = createTpCatchup({
    tier: 'mobile',
    enabled: true,
    now: () => 0,
    retarget: (_v, ms) => {
      asked.push(ms)
      return 5
    },
  })
  assert.equal(tp.land(view(10)), true)
  assert.deepEqual(asked, [TP_CATCHUP_MS.mobile.firstMs])
  assert.equal(tp.active, true)
  // 落地那一下（帧 0）三个重系统都先不跑
  assert.deepEqual([tp.allow('grass'), tp.allow('mods'), tp.allow('crowd')], [false, false, false])
  const seen = []
  let pending = 5
  for (let f = 1; f <= 6 && tp.active; f++) {
    assert.equal(tp.budget(3), TP_CATCHUP_MS.mobile.catchMs, '追赶期预算抬到 catchMs')
    seen.push(['grass', 'mods', 'crowd'].filter(s => tp.allow(s)).join('+'))
    pending = Math.max(0, pending - 3)
    tp.pumped(pending)
  }
  assert.deepEqual(seen.slice(0, 3), ['grass', 'grass+mods', 'grass+mods+crowd'], '每帧只多放一个重系统')
  assert.equal(tp.active, false, '作业清零且三个都放行后结束')
  assert.equal(tp.budget(3), 3, '结束后回默认预算')
  assert.equal(tp.stats().lastFrames, 3)
})

test('tp-catchup：作业一直不清零时到 maxFrames 收尾，不永久占大预算', () => {
  const tp = createTpCatchup({tier: 'desktop', enabled: true, maxFrames: 10, retarget: () => 99})
  tp.land(view(0))
  let f = 0
  while (tp.active && f < 50) {
    tp.budget(4)
    tp.pumped(99)
    f++
  }
  assert.equal(f, 10)
})

/** 两个簇：A 在原点、B 在 300 m 外；件按档记账，便于查"此刻谁画着"。 */
function twoUnits(verify) {
  const root = new THREE.Group()
  const streamer = createStreamer({tier: 'desktop', root, verify, settleSliceMs: 0, now: () => 0})
  const objs = {}
  for (const [key, x] of [
    ['A', 0],
    ['B', 300],
  ]) {
    streamer.register(
      {
        key,
        owner: key,
        center: [x, 0],
        radius: 10,
        layer: 'near',
        rings: ['near', 'mid', 'far'],
        reflect: false,
        cast: false,
      },
      ring =>
        (function* () {
          yield
          const g = new THREE.Group()
          g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial()))
          objs[`${key}:${ring}`] = g
          return {object: g, animators: [], cost: {drawCalls: 1, triangles: 12}}
        })(),
    )
  }
  const drawn = key => ['near', 'mid', 'far'].filter(r => objs[`${key}:${r}`]?.visible)
  return {streamer, drawn}
}

test('streamer.retarget：传送瞬时重判，没建好的档旧件顶着（主体不掉 none），之后逐帧追赶到新落点三圈', () => {
  const {streamer, drawn} = twoUnits(false)
  assert.equal(streamer.tp.enabled, true)
  void streamer.settle(view(0))
  assert.equal(streamer.residency('A'), 'near')
  const bFrom = streamer.residency('B')
  assert.notEqual(bFrom, 'none')

  // 传送到 B 跟前，落地预算 0：一件都不建，只做瞬时重判
  const pending = streamer.retarget(view(300), 0)
  assert.ok(pending > 0, '还有作业留给后续帧')
  assert.equal(streamer.residency('A'), 'near', 'A 的远档没建好前近件顶着')
  assert.equal(streamer.residency('B'), bFrom, 'B 的近件没建好前旧档顶着')
  assert.ok(drawn('A').length > 0 && drawn('B').length > 0, '两簇都有件在画')

  let frames = 0
  while (frames < 200) {
    streamer.update(view(300), 1 / 60)
    const left = streamer.pump(1)
    for (const k of ['A', 'B']) {
      assert.notEqual(streamer.residency(k), 'none', `第 ${frames} 帧 ${k} 掉成 none`)
      assert.ok(drawn(k).length > 0, `第 ${frames} 帧 ${k} 一件都没画`)
    }
    frames++
    if (left === 0 && streamer.stats().fading === 0) break
  }
  assert.equal(streamer.residency('B'), 'near')
  assert.equal(streamer.residency('A'), 'far')
  assert.ok(frames < 200)
})

test('streamer.tp：走 park 的落地 + 追赶流程，件到即切不淡入（不多编 dither 着色器），收尾后恢复淡入', () => {
  const {streamer, drawn} = twoUnits(false)
  void streamer.settle(view(0))
  assert.equal(streamer.tp.land(view(300)), true)
  let f = 0
  while (streamer.tp.active && f < 100) {
    streamer.update(view(300), 1 / 60)
    streamer.tp.pumped(streamer.pump(streamer.tp.budget(streamer.defaultBudgetMs)))
    assert.equal(streamer.stats().fading, 0, `追赶第 ${f} 帧不该有交叉淡入`)
    for (const k of ['A', 'B']) assert.ok(drawn(k).length > 0, `追赶第 ${f} 帧 ${k} 一件都没画`)
    f++
  }
  assert.equal(streamer.tp.active, false)
  assert.equal(streamer.residency('B'), 'near')
  assert.equal(streamer.residency('A'), 'far')
  // 收尾后正常走动：回到交叉淡入
  streamer.update(view(0), 1 / 60)
  streamer.pump(100)
  streamer.update(view(0), 1 / 60)
  assert.ok(streamer.stats().fading > 0, '追赶结束后切档照常淡入')
})

test('streamer.tp：?verify 下不启用（传送仍同步收敛出确定画面）', () => {
  const {streamer} = twoUnits(true)
  assert.equal(streamer.tp.enabled, false)
  assert.equal(streamer.tp.land(view(0)), false)
})

const boxRoot = (name, x) => {
  const r = new THREE.Group()
  r.name = name
  r.position.set(x, 0, x / 2)
  r.rotation.y = x / 17
  r.add(new THREE.Mesh(new THREE.SphereGeometry(2, 12, 8), new THREE.MeshLambertMaterial({color: 0x3366cc})))
  return r
}

test('far-keep 增量重建：新烘一根只摆它，其余整段搬；结果与全量重摆逐字节一致', async () => {
  const names = [
    ['a', 10],
    ['b', -20],
    ['c', 40],
  ]
  // 增量：先烘 a/b/c，再加 d 在 step 里烘完触发重建
  const space1 = new THREE.Group()
  const holder1 = new THREE.Group()
  space1.add(holder1)
  for (const [n, x] of names) holder1.add(boxRoot(n, x))
  const fk1 = createFarKeep(new THREE.MeshLambertMaterial({vertexColors: true}), space1, {cellM: 0})
  space1.add(fk1.group)
  fk1.watchChildren(holder1)
  await fk1.prebake(50)
  const d = boxRoot('d', -60)
  d.visible = false
  holder1.add(d)
  space1.updateMatrixWorld(true)
  for (let i = 0; i < 50 && fk1.stats().bakes < 4; i++) fk1.step()
  assert.equal(fk1.stats().bakes, 4)

  // 全量：四根一起烘
  const space2 = new THREE.Group()
  const holder2 = new THREE.Group()
  space2.add(holder2)
  for (const [n, x] of [...names, ['d', -60]]) holder2.add(boxRoot(n, x))
  const fk2 = createFarKeep(new THREE.MeshLambertMaterial({vertexColors: true}), space2, {cellM: 0})
  space2.add(fk2.group)
  fk2.watchChildren(holder2)
  await fk2.prebake(50)

  const g1 = fk1.group.getObjectByName('mld-far-keep:batch').geometry
  const g2 = fk2.group.getObjectByName('mld-far-keep:batch').geometry
  for (const a of ['position', 'normal', 'color']) {
    assert.deepEqual(Array.from(g1.getAttribute(a).array), Array.from(g2.getAttribute(a).array), `${a} 与全量重摆一致`)
  }
  assert.deepEqual(
    fk1.detail().map(r => r.slice(0, 3)),
    fk2.detail().map(r => r.slice(0, 3)),
    '各根细 / 粗档三角数一致',
  )
  // 包围球取各根球之并：必须盖住全部顶点
  const s = g1.boundingSphere
  const p = g1.getAttribute('position')
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++)
    assert.ok(s.containsPoint(v.fromBufferAttribute(p, i)) || s.distanceToPoint(v) < 1e-3)
  // d 的代理在原位：shownNear 量得到
  const near = fk1.shownNear(-60, -30, 6)
  assert.equal(near.length, 1)
  assert.equal(near[0][0], 'd')
  fk1.dispose()
  fk2.dispose()
})
