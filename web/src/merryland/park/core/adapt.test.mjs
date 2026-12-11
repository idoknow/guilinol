// 帧时自适应画质（core/adapt.ts，12-10）：慢帧逐级让、快帧反序还；手机先让像素比再减人再关特效；
// 拍票根（pause）/ 展示（showcase）期间恒满血；任何档不碰主体（只藏特效、只调像素比）。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import {ADAPT_DOWN_MS, ADAPT_LADDER, ADAPT_RECOVER_MS, createDprSync, createFrameAdapt, createFxCut} from './adapt.ts'

/** 以固定帧长连跑 ms 毫秒，返回结束时刻。 */
function run(a, t0, frameMs, ms, pressure = 0) {
  let t = t0
  const end = t0 + ms
  while (t < end) {
    t += frameMs
    a.sample(t, pressure)
  }
  return t
}

test('adapt：两档阶梯首级满血、逐级只降不升、末级关特效', () => {
  for (const tier of ['desktop', 'mobile']) {
    const L = ADAPT_LADDER[tier]
    assert.deepEqual(L[0], {dpr: 1, fx: true, mirrorMin: 0, shadowNear: false, shadowOff: false, needPressure: 0})
    for (let i = 1; i < L.length; i++) {
      assert.ok(L[i].dpr <= L[i - 1].dpr, `${tier} ${i} dpr`)
      assert.ok(L[i].mirrorMin >= L[i - 1].mirrorMin, `${tier} ${i} mirror`)
      assert.ok(L[i - 1].fx || !L[i].fx, `${tier} ${i} fx 不回开`)
      assert.ok(!L[i - 1].shadowOff || L[i].shadowOff, `${tier} ${i} shadow`)
    }
    assert.equal(L.at(-1).fx, false, `${tier} 末级关特效`)
  }
  // 手机本就不画倒影 / 不投影：阶梯不靠这两项
  assert.ok(ADAPT_LADDER.mobile.every(r => r.mirrorMin === 0 && !r.shadowNear && !r.shadowOff))
  assert.equal(ADAPT_LADDER.desktop.at(-1).shadowOff, true)
})

test('adapt：桌面持续慢帧逐级降到底，快帧按恢复间隔逐级还到满血', () => {
  const a = createFrameAdapt({tier: 'desktop', enabled: true})
  const top = ADAPT_LADDER.desktop.length - 1
  let t = run(a, 0, 40, 3000)
  assert.ok(a.level >= 1, '3 s 慢帧至少降一级')
  t = run(a, t, 40, ADAPT_DOWN_MS.desktop * (top + 2))
  assert.equal(a.level, top)
  assert.equal(a.rung.shadowOff, true)
  assert.equal(a.rung.fx, false)
  // 降档间隔：不会一帧连降
  const b = createFrameAdapt({tier: 'desktop', enabled: true})
  run(b, 0, 40, ADAPT_DOWN_MS.desktop + 900)
  assert.ok(b.level <= 1)
  // 回落：快帧先把 EMA 拉下来，再每 ADAPT_RECOVER_MS 还一级
  t = run(a, t, 10, 4000)
  const lv = a.level
  t = run(a, t, 10, ADAPT_RECOVER_MS + 50)
  assert.equal(a.level, lv - 1)
  t = run(a, t, 10, ADAPT_RECOVER_MS * (top + 1))
  assert.equal(a.level, 0)
  assert.deepEqual(a.rung, ADAPT_LADDER.desktop[0])
})

test('adapt：手机降档快一倍；像素比没到底前帧慢不计入人群；关特效要等人群先收到 0.95', () => {
  const a = createFrameAdapt({tier: 'mobile', enabled: true})
  const L = ADAPT_LADDER.mobile
  const top = L.length - 1
  assert.ok(ADAPT_DOWN_MS.mobile < ADAPT_DOWN_MS.desktop)
  let t = run(a, 0, 40, 2000)
  t += 40
  let slow = a.sample(t, 0)
  assert.ok(a.level >= 1)
  assert.ok(slow < 1, '像素比还没到底：不减人')
  t = run(a, t, 40, ADAPT_DOWN_MS.mobile * (top + 3), 0)
  assert.equal(a.level, top - 1, '压力不够：停在像素比最低档，不关特效')
  assert.equal(a.rung.fx, true)
  t += 40
  slow = a.sample(t, 0)
  assert.ok(slow > 1, '像素比到底：帧慢计入人群压力')
  t = run(a, t, 40, ADAPT_DOWN_MS.mobile + 100, 0.96)
  assert.equal(a.level, top)
  assert.equal(a.rung.fx, false)
  // 还原：先回特效（压力未清也回），像素比要等人群回满（压力 0）
  t = run(a, t, 10, 4000, 0.5)
  t = run(a, t, 10, ADAPT_RECOVER_MS * 3, 0.5)
  assert.equal(a.level, top - 1)
  assert.equal(a.rung.fx, true)
  t = run(a, t, 10, ADAPT_RECOVER_MS * (top + 1), 0)
  assert.equal(a.level, 0)
})

test('adapt：拍票根 pause（可嵌套）/ 展示 showcase 期间恒满血，结束后回到原档且长帧不计', () => {
  const a = createFrameAdapt({tier: 'desktop', enabled: true})
  let t = run(a, 0, 40, 12_000)
  const lv = a.level
  assert.ok(lv > 0)
  a.takeChanged()
  a.pause()
  a.pause()
  assert.equal(a.held, true)
  assert.equal(a.level, 0)
  assert.deepEqual(a.rung, ADAPT_LADDER.desktop[0])
  assert.equal(a.takeChanged(), true, '满血切换要通知渲染刷新阴影 / 倒影')
  t += 900
  assert.equal(a.sample(t, 0), 0, '出片中不采样')
  a.resume(t)
  assert.equal(a.held, true, '嵌套：还差一次 resume')
  a.resume(t)
  assert.equal(a.held, false)
  assert.equal(a.level, lv)
  // 出片那段的长帧不计：恢复后第一帧按常规帧长起算（200 ms 的空档若计入会把 EMA 往上拉）
  const before = a.stats().frameMs
  t += 200
  a.sample(t, 0)
  assert.ok(a.stats().frameMs <= before)
  a.setShowcase(true)
  assert.deepEqual(a.rung, ADAPT_LADDER.desktop[0])
  assert.equal(a.paused, true)
  assert.equal(a.held, false, '展示不挡人群名额 / 像素比同步（按满血同步）')
  run(a, t, 60, 20_000)
  assert.equal(a.stats().level, lv, '展示中不再降档')
  a.setShowcase(false)
  assert.equal(a.level, lv)
})

test('adapt：自动化环境不按帧时降，force 可钉档、-1 解除', () => {
  const a = createFrameAdapt({tier: 'mobile', enabled: false})
  run(a, 0, 80, 20_000)
  assert.equal(a.level, 0)
  const b = createFrameAdapt({tier: 'desktop', enabled: true})
  b.force(99, 0)
  assert.equal(b.level, ADAPT_LADDER.desktop.length - 1)
  run(b, 0, 10, 30_000)
  assert.equal(b.level, ADAPT_LADDER.desktop.length - 1, '钉住期间快帧也不回')
  b.force(-1, 30_000)
  run(b, 30_000, 10, ADAPT_RECOVER_MS * 6)
  assert.equal(b.level, 0)
})

test('adapt：像素比按宿主基准缩放、宿主改过以新值为准、restore 还给宿主', () => {
  let px = 2
  const set = []
  const r = {
    getPixelRatio: () => px,
    setPixelRatio: v => {
      px = v
      set.push(v)
    },
  }
  const d = createDprSync()
  d.sync(r, 1)
  assert.equal(px, 2)
  d.sync(r, 0.7)
  assert.equal(px, 1.4)
  d.sync(r, 0.6)
  assert.equal(px, 1.2)
  // 宿主 resize 改成 1.5：以它为新基准
  px = 1.5
  d.sync(r, 0.6)
  assert.equal(d.stats().hostDpr, 1.5)
  assert.equal(px, 0.9)
  d.restore()
  assert.equal(px, 1.5)
  // 宿主本就很低：下限不低于宿主
  px = 0.5
  const e = createDprSync()
  e.sync(r, 0.6)
  assert.equal(px, 0.5)
})

test('adapt：特效只在绘制那一下藏，主体 / 远景代理 / 本就隐藏的不动', () => {
  const root = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  body.name = 'ride:body'
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(),
    new THREE.MeshBasicMaterial({blending: THREE.AdditiveBlending}),
  )
  const sparks = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial())
  const named = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  named.name = 'coaster-fx-trail'
  const off = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial())
  off.visible = false
  const far = new THREE.Group()
  const farPts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial())
  far.add(farPts)
  const keep = new THREE.Mesh(
    new THREE.PlaneGeometry(),
    new THREE.MeshBasicMaterial({blending: THREE.AdditiveBlending}),
  )
  keep.name = 'ride-word-fx'
  keep.userData.mldKeep = true
  root.add(body, glow, sparks, named, off, far, keep)
  const cut = createFxCut(root, o => o === far)
  cut.hide(0)
  assert.equal(keep.visible, true, 'mldKeep 玩法信息降档也不藏')
  assert.equal(body.visible, true)
  assert.equal(glow.visible, false)
  assert.equal(sparks.visible, false)
  assert.equal(named.visible, false)
  cut.show()
  assert.ok(glow.visible && sparks.visible && named.visible)
  assert.equal(off.visible, false, '模块自己藏的不被放出来')
  assert.equal(farPts.visible, true, '远景代理子树整棵不碰')
  assert.equal(cut.count(), 4)
})
