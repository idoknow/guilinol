// 气球放飞事件（多人同步单位）、放飞闸（全园可放）、特效预算（十几人同放）、票根请求单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import { BALLOON_BY_ID, BALLOON_CATALOG, TIER_INFO, WISH_LINES } from './balloon-catalog.ts'
import {
  FLYING_CAP,
  FX_POOL,
  FX_FULL_EVENTS,
  REMOTE_FX_M,
  REMOTE_MESH_M,
  TICKET_DELAY_MS,
  bundleOf,
  createWishBus,
  createWishGate,
  fxCount,
  fxShare,
  makeWishEvent,
  remoteDetail,
  sanitizeWishEvent,
  tierOf,
  wishBlock,
  wishTicketRequest,
} from './balloon-wish.ts'

const UP = BALLOON_BY_ID.get('bouquet-up')
const ev0 = (o = {}) =>
  makeWishEvent({ player: 'p1', at: 1_765_000_000_000, seq: 1, items: ['lijiang-cyan', 'foil-koi'], wishText: '愿有缘人接住我的绣球', x: 10, y: 1.5, z: -20, ...o })

test('放飞事件：只收图鉴单款（丢套装 id / 不认识的）、最多 7 颗、档位按款算、愿望转下标、种子稳定', () => {
  const ev = ev0({ items: ['nope', 'bouquet-up', 'lijiang-cyan', 'foil-koi', 'a', 'bobo-galaxy', 'bobo-xiuqiu', 'luohan-guo', 'foil-wheel', 'foil-noodle', 'elephant-calf'] })
  assert.equal(ev.v, 1)
  assert.equal(ev.id, 'p1:1765000000000:1')
  assert.equal(ev.items.length, 7)
  assert.ok(!ev.items.includes('bouquet-up') && !ev.items.includes('nope'))
  assert.equal(ev.tier, 3)
  assert.equal(WISH_LINES[ev.wish], '愿有缘人接住我的绣球')
  assert.equal(ev0().seed, ev0().seed, '同输入同种子（各端画面一致）')
  assert.notEqual(ev0({ seq: 2 }).seed, ev0().seed)
  assert.equal(ev0({ wishText: '不在表里的话' }).wish, 0)
})

test('套装：成员齐才认套装、档位按套装（传世）算；缺一颗就退回单款档', () => {
  const full = [...UP.bundle]
  assert.equal(bundleOf(full, 'bouquet-up'), 'bouquet-up')
  assert.equal(tierOf(full, 'bouquet-up'), 4)
  assert.equal(tierOf(full), 3)
  assert.equal(bundleOf(full.slice(1), 'bouquet-up'), null)
  assert.equal(bundleOf(full, 'foil-koi'), null, '单款不是套装')
  const ev = ev0({ items: full, bundle: 'bouquet-up' })
  assert.equal(ev.bundle, 'bouquet-up')
  assert.equal(ev.tier, 4)
  assert.equal(ev0({ items: full.slice(1), bundle: 'bouquet-up' }).bundle, null)
})

test('远端校验：往返不变；伪造档位按款重算；结构 / 范围不对一律丢', () => {
  const ev = ev0()
  assert.deepEqual(sanitizeWishEvent(JSON.parse(JSON.stringify(ev))), ev)
  assert.equal(sanitizeWishEvent({ ...ev, tier: 4 }).tier, 3, '不信发送方的档位')
  const bad = [
    null,
    'x',
    { ...ev, v: 2 },
    { ...ev, id: '' },
    { ...ev, player: 'x'.repeat(49) },
    { ...ev, items: [] },
    { ...ev, items: ['bouquet-up'] },
    { ...ev, items: ['nope'] },
    { ...ev, items: Array(8).fill('lijiang-cyan') },
    { ...ev, wish: WISH_LINES.length },
    { ...ev, wish: 1.5 },
    { ...ev, x: Number.NaN },
    { ...ev, y: 9999 },
    { ...ev, seed: -1 },
    { ...ev, bundle: 'bouquet-up' },
  ]
  for (const b of bad) assert.equal(sanitizeWishEvent(b), null, JSON.stringify(b)?.slice(0, 80))
})

test('限频：同一人两次至少隔 2.5 s、一分钟最多 10 次；不同人互不影响', () => {
  const g = createWishGate()
  assert.ok(g.allow('a', 0))
  assert.ok(!g.allow('a', 2000))
  assert.ok(g.allow('b', 2000))
  let n = 1
  for (let t = 2500; t < 60_000; t += 2500) if (g.allow('a', t)) n++
  assert.equal(n, 10)
  assert.ok(g.allow('a', 62_600), '一分钟窗口滑走后又能放')
})

test('事件总线：本机放飞先给渲染再外发；远端去重 + 限频；订阅者出错不影响别人；可退订', () => {
  const bus = createWishBus()
  const got = []
  const out = []
  bus.onWish(() => {
    throw new Error('坏订阅者')
  })
  const off = bus.onWish((ev, origin) => got.push(`${origin}:${ev.player}`))
  bus.onOutgoing(ev => out.push(ev.id))
  const mine = ev0({ player: 'me' })
  bus.publishLocal(mine)
  bus.publishLocal(mine)
  assert.deepEqual(got, ['local:me'])
  assert.deepEqual(out, [mine.id])
  const theirs = ev0({ player: 'you' })
  assert.ok(bus.receiveRemote(theirs, 0))
  assert.equal(bus.receiveRemote(theirs, 5000), null, '同 id 去重')
  assert.equal(bus.receiveRemote(ev0({ player: 'you', seq: 9 }), 1000), null, '同人 2.5 s 内限频')
  assert.equal(bus.receiveRemote({ ...theirs, id: 'x', items: ['nope'] }, 9000), null)
  assert.deepEqual(got, ['local:me', 'remote:you'])
  assert.deepEqual(out, [mine.id], '远端的不再外发')
  off()
  bus.publishLocal(ev0({ player: 'me', seq: 3 }))
  assert.equal(got.length, 2)
})

test('全园放飞闸：有气球就能放（排队 / 乘坐 / 小游戏都行），只拦没球、打字、画舫 G 礼花段（只拦键盘）、触屏店开着', () => {
  const base = { count: 3, via: 'key', typing: false, shopOpen: false, rideId: null, rideStage: 'idle' }
  assert.equal(wishBlock(base), null)
  assert.equal(wishBlock({ ...base, rideId: 'west.journey', rideStage: 'ride' }), null, '坐别的设施照放')
  assert.equal(wishBlock({ ...base, rideId: 'mantuoluo.cruise', rideStage: 'queue' }), null, '画舫排队照放')
  assert.equal(wishBlock({ ...base, shopOpen: true }), null, '店开着按 G 照放（用店里选的愿望）')
  assert.equal(wishBlock({ ...base, count: 0 }), 'empty')
  assert.equal(wishBlock({ ...base, typing: true }), 'typing')
  assert.equal(wishBlock({ ...base, rideId: 'mantuoluo.cruise', rideStage: 'ride' }), 'ride-key')
  assert.equal(wishBlock({ ...base, via: 'touch', typing: true, rideId: 'mantuoluo.cruise', rideStage: 'ride' }), null, '触屏键不让')
  assert.equal(wishBlock({ ...base, via: 'touch', shopOpen: true }), 'shop')
})

test('特效预算：三场以内满额，十几人同放按比例摊薄，最坏同帧收尾粒子总量不超粒子池（桌面 640 / 手机 320）', () => {
  assert.equal(fxShare(1), 1)
  assert.equal(fxShare(FX_FULL_EVENTS), 1)
  assert.equal(fxShare(12), 0.25)
  assert.equal(fxCount(0, false, 1), 0)
  assert.equal(fxCount(70, false, 1), 70)
  assert.equal(fxCount(70, true, 1), 35)
  assert.equal(fxCount(14, true, 0.1), 4, '最少 4 颗，远处也看得见')
  // 最坏：12 场传世同一帧收尾（主炸 + 光环 + 第二段 + 地面金圈）
  const T = TIER_INFO[4]
  const share = fxShare(12)
  const per = m => [T.burst, T.ring, T.second, T.ground].reduce((s, b) => s + fxCount(b, m, share), 0)
  assert.ok(per(false) * 12 <= FX_POOL.desktop, `桌面 ${per(false) * 12}`)
  assert.ok(per(true) * 12 <= FX_POOL.mobile, `手机 ${per(true) * 12}`)
  assert.ok(FLYING_CAP.mobile < FLYING_CAP.desktop)
})

test('远端细节分级：近处建模型（未超同屏上限），再远只出炸花，更远不画', () => {
  assert.equal(remoteDetail(10, 0, FLYING_CAP.desktop), 'full')
  assert.equal(remoteDetail(10, FLYING_CAP.desktop, FLYING_CAP.desktop), 'fx')
  assert.equal(remoteDetail(REMOTE_MESH_M + 1, 0, 28), 'fx')
  assert.equal(remoteDetail(REMOTE_FX_M + 1, 0, 28), 'none')
})

test('放飞票根请求：来源 balloon、标题 / 一句话 / 邮戳都在票根字数上限内、tag 合规、档越高快门越晚', () => {
  const tagKey = /^[A-Za-z0-9_]{1,16}$/
  const cases = [
    ...BALLOON_CATALOG.filter(b => !b.bundle).map(b => ev0({ items: [b.id], wishText: b.wish })),
    ev0({ items: [...UP.bundle], bundle: 'bouquet-up' }),
    ev0({ items: ['legend-elephant', 'legend-airship', 'foil-koi', 'foil-wheel', 'bobo-galaxy', 'luohan-guo', 'elephant-calf'] }),
  ]
  for (const ev of cases) {
    const r = wishTicketRequest(ev, true)
    assert.equal(r.source, 'balloon')
    assert.ok(Array.from(r.title).length <= 10, r.title)
    assert.ok(Array.from(r.line).length <= 28, r.line)
    assert.ok(Array.from(r.stamp).length <= 6, r.stamp)
    assert.ok(Object.keys(r.tag).length <= 8)
    for (const [k, v] of Object.entries(r.tag)) {
      assert.match(k, tagKey)
      assert.ok(typeof v !== 'string' || v.length <= 24, `${k}=${v}`)
    }
    assert.ok(r.delayMs >= 0 && r.delayMs <= 4000)
    assert.equal(r.open, true)
  }
  const single = wishTicketRequest(ev0({ items: ['legend-elephant'], wishText: '愿桂林山水与好运常伴左右' }), false)
  assert.equal(single.title, '象鼻神象')
  assert.equal(single.stamp, '传世放飞')
  assert.equal(single.line, '愿桂林山水与好运常伴左右')
  assert.equal(single.open, false)
  assert.equal(wishTicketRequest(cases.at(-2), true).title, '五彩浮空束等5球')
  assert.ok(TICKET_DELAY_MS[4] > TICKET_DELAY_MS[1])
})
