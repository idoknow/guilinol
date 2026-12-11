// 笑满天随身特效（环绕 / 拖尾 / 宠物 / 路标）：目录、买断 / 佩戴、存档容错、多人公开包、就近封顶。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WEAR_BY_ID,
  WEAR_CAP,
  WEAR_CATALOG,
  WEAR_KEY,
  WEAR_LOD,
  WEAR_POOL,
  WEAR_SLOTS,
  WEAR_SLOT_BLOCK,
  acceptWearPublic,
  freshWear,
  loadWear,
  parseWear,
  pickNearest,
  sanitizeWearPublic,
  saveWear,
  serializeWear,
  slotPriceHint,
  WEAR_PATH_SPEC,
  pathDrops,
  tapWear,
  wearOfSlot,
  wearPublic,
  wearRate,
} from './wear-catalog.ts'

const wallet = start => {
  let bal = start
  const log = []
  return {
    spend: (n, why) => {
      if (bal < n) return null
      bal -= n
      log.push([n, why])
      return bal
    },
    balance: () => bal,
    log,
  }
}
const memStore = () => {
  const m = new Map()
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }
}

test('目录：四栏各三档，id 唯一，传世档最贵，价钱正整数', () => {
  assert.equal(WEAR_SLOTS.length, 4)
  assert.equal(WEAR_CATALOG.length, 12)
  assert.equal(new Set(WEAR_CATALOG.map(w => w.id)).size, 12)
  for (const slot of WEAR_SLOTS) {
    const items = wearOfSlot(slot)
    assert.deepEqual(items.map(w => w.rank), [1, 2, 3], slot)
    for (const w of items) {
      assert.ok(Number.isInteger(w.price) && w.price > 0)
      assert.ok(w.id.startsWith(`${slot}-`))
      assert.ok(w.name && w.story)
    }
    assert.ok(items[0].price < items[1].price && items[1].price < items[2].price, `${slot} 价格递增`)
    // 传世 ≥ 小件 3.5 倍（降维打击要有价差撑着）
    assert.ok(items[2].price >= items[0].price * 3.5, `${slot} 传世价差`)
    assert.match(slotPriceHint(slot), /\d+–\d+ 券/)
  }
  assert.equal(WEAR_BY_ID.get('aura-osmanthus')?.price, 15, '金桂花瓣雨价不变')
})

test('点卡：没买扣券并自动戴上；再点卸下；再点戴上（不再扣）', () => {
  const s = freshWear()
  const w = wallet(100)
  const r1 = tapWear(s, 'pet-koi', w.spend, w.balance)
  assert.equal(r1.act, 'buy')
  assert.equal(w.balance(), 100 - WEAR_BY_ID.get('pet-koi').price)
  assert.deepEqual(w.log, [[66, 'eggs.wear.pet-koi']])
  assert.equal(s.on.pet, 'pet-koi')
  assert.equal(tapWear(s, 'pet-koi', w.spend, w.balance).act, 'off')
  assert.equal(s.on.pet, null)
  assert.equal(tapWear(s, 'pet-koi', w.spend, w.balance).act, 'on')
  assert.equal(w.log.length, 1, '已拥有不重复扣')
})

test('点卡：同栏换一件顶掉旧的，四栏互不影响', () => {
  const s = freshWear()
  const w = wallet(500)
  tapWear(s, 'aura-firefly', w.spend, w.balance)
  tapWear(s, 'trail-silk', w.spend, w.balance)
  tapWear(s, 'pet-luohan', w.spend, w.balance)
  tapWear(s, 'path-lantern', w.spend, w.balance)
  tapWear(s, 'aura-moon', w.spend, w.balance)
  assert.deepEqual(s.on, { aura: 'aura-moon', trail: 'trail-silk', pet: 'pet-luohan', path: 'path-lantern' })
  assert.equal(tapWear(s, 'aura-firefly', w.spend, w.balance).act, 'on')
  assert.equal(s.on.aura, 'aura-firefly')
})

test('点卡：券不够不扣不戴，提示要的和剩的；未知 id 不动', () => {
  const s = freshWear()
  const w = wallet(20)
  const r = tapWear(s, 'aura-moon', w.spend, w.balance)
  assert.equal(r.ok, false)
  assert.equal(r.act, 'none')
  assert.match(r.msg, /需 62 券，当前 20 券/)
  assert.equal(w.balance(), 20)
  assert.deepEqual(s.owned, [])
  assert.equal(tapWear(s, 'nope', w.spend, w.balance).act, 'none')
})

test('存档：往返一致；坏 JSON / 不认识的 id / 没买就戴 / 串栏都丢掉', () => {
  const st = memStore()
  const s = freshWear()
  const w = wallet(200)
  tapWear(s, 'trail-petal', w.spend, w.balance)
  tapWear(s, 'pet-cormorant', w.spend, w.balance)
  saveWear(s, st)
  assert.ok(st.m.has(WEAR_KEY))
  assert.deepEqual(loadWear(st), s)
  assert.deepEqual(parseWear('{bad'), freshWear())
  assert.deepEqual(parseWear(null), freshWear())
  const dirty = parseWear(JSON.stringify({ v: 1, owned: ['pet-koi', 'hack', 'pet-koi', 7], on: { aura: 'aura-moon', trail: 'pet-koi', pet: 'pet-koi' } }))
  assert.deepEqual(dirty.owned, ['pet-koi'])
  assert.deepEqual(dirty.on, { aura: null, trail: null, pet: 'pet-koi', path: null }, '老存档没有路标栏也能读')
  assert.equal(JSON.parse(serializeWear(dirty)).v, 1)
})

test('多人公开包：校验类型 / 栏位，旧版本不覆盖新版本', () => {
  const s = freshWear()
  s.owned.push('aura-moon')
  s.on.aura = 'aura-moon'
  const pub = wearPublic('p1', s, 3)
  assert.deepEqual(sanitizeWearPublic(JSON.parse(JSON.stringify(pub))), pub)
  assert.equal(sanitizeWearPublic(null), null)
  assert.equal(sanitizeWearPublic({ who: '', aura: null, trail: null, pet: null, rev: 1 }), null)
  assert.equal(sanitizeWearPublic({ who: 'x'.repeat(65), aura: null, trail: null, pet: null, rev: 1 }), null)
  // 串栏 / 不认识的 id 按「没戴」收（新版本加了新款，老客户端不至于整个人丢掉）
  assert.deepEqual(sanitizeWearPublic({ who: 'p', aura: 'pet-koi', trail: 'trail-silk', pet: null, rev: 1 }), { who: 'p', aura: null, trail: 'trail-silk', pet: null, path: null, rev: 1 })
  assert.equal(sanitizeWearPublic({ who: 'p', aura: null, trail: null, pet: null, path: 'path-karst', rev: 1 })?.path, 'path-karst')
  assert.equal(sanitizeWearPublic({ who: 'p', aura: null, trail: null, pet: null, path: 'aura-moon', rev: 1 })?.path, null)
  assert.equal(sanitizeWearPublic({ who: 'p', aura: 'aura-x', trail: null, pet: 3, rev: 1 })?.aura, null)
  assert.equal(sanitizeWearPublic({ who: 'p', aura: null, trail: null, pet: null, rev: 'a' }), null)
  assert.equal(acceptWearPublic(undefined, pub), true)
  assert.equal(acceptWearPublic(pub, { ...pub, rev: 3 }), false)
  assert.equal(acceptWearPublic(pub, { ...pub, rev: 2 }), false)
  assert.equal(acceptWearPublic(pub, { ...pub, rev: 4 }), true)
})

test('预算：本机恒满档；远处降频到不发；就近封顶本机永远在前', () => {
  assert.equal(wearRate(999, true), 1)
  assert.equal(wearRate(WEAR_LOD.full, false), 1)
  assert.equal(wearRate(WEAR_LOD.full + 1, false), 0.5)
  assert.equal(wearRate(WEAR_LOD.half + 1, false), 0)
  const d = [30, 5, 0, 12, 80, 2]
  const loc = [false, false, true, false, false, false]
  assert.deepEqual(pickNearest(d, loc, 3), [2, 5, 1])
  assert.deepEqual(pickNearest(d, loc, 10, 20), [2, 5, 1, 3])
  assert.deepEqual(pickNearest([500], [true], 1, 10), [0], '本机不受距离限')
  assert.deepEqual(pickNearest(d, loc, 0), [])
  // 手机档封顶比桌面低；常驻格够装象山水月（25 格）+ 绣球（1 格）
  for (const k of ['pets', 'ribbons', 'orbits']) assert.ok(WEAR_CAP[k].mobile < WEAR_CAP[k].desktop, k)
  assert.ok(WEAR_POOL.mobile < WEAR_POOL.desktop)
  assert.ok(WEAR_SLOT_BLOCK >= 27, '象山水月 27 格（0–24 月环与新月、26 月晕）+ 绣球 25')
  assert.ok(WEAR_CAP.orbits.desktop * WEAR_SLOT_BLOCK + 64 <= WEAR_POOL.desktop)
  assert.ok(WEAR_CAP.orbits.mobile * WEAR_SLOT_BLOCK + 64 <= WEAR_POOL.mobile)
})

test('路标：沿路走够间距才落，停下不落，一步最多落 2 座；传世更疏更久', () => {
  const g = WEAR_PATH_SPEC['path-lantern'].gap
  let r = pathDrops(0, g * 0.6, g)
  assert.equal(r.n, 0)
  r = pathDrops(r.acc, g * 0.6, g)
  assert.equal(r.n, 1)
  assert.ok(Math.abs(r.acc - g * 0.2) < 1e-9)
  assert.equal(pathDrops(r.acc, 0, g).n, 0, '原地不动不落')
  assert.equal(pathDrops(0, g * 10, g).n, 2, '瞬移 / 坐车不会一下冒一排')
  assert.equal(pathDrops(0, g * 10, g).acc, 0)
  assert.equal(pathDrops(0, -1, g).n, 0)
  const sp = WEAR_PATH_SPEC
  assert.ok(sp['path-sprout'].gap < sp['path-lantern'].gap && sp['path-lantern'].gap < sp['path-karst'].gap)
  assert.ok(sp['path-sprout'].life < sp['path-karst'].life)
  for (const k of Object.keys(sp)) assert.equal(WEAR_BY_ID.get(k)?.slot, 'path')
})

test('路标网格：谢掉的空槽先复用，count 只画到最高活实例；全部谢完不画', async () => {
  const THREE = await import('three')
  const { createPathMarks } = await import('./wear-path.ts')
  const marks = createPathMarks(false)
  const lan = marks.group.children.find(m => m.name === 'mld-wear-path-lantern')
  const sun = new THREE.Vector3(0.4, 0.8, 0.3)
  const life = WEAR_PATH_SPEC['path-lantern'].life
  let maxCount = 0
  for (let s = 0; s < 30; s++) {
    marks.spawn('path-lantern', s, 0, 0, 0, 1, s)
    marks.step(s + 0.5, sun, 0)
    maxCount = Math.max(maxCount, lan.count)
  }
  assert.equal(marks.alive(29.5), 12)
  assert.ok(maxCount <= life + 1, `一路走 30 s 只画活着的那十几座，实得 ${maxCount}`)
  assert.equal(lan.visible, true)
  marks.step(29 + life + 1, sun, 0)
  assert.equal(lan.count, 0)
  assert.equal(marks.drawCalls, 0)
  for (let i = 0; i < 300; i++) marks.spawn('path-lantern', i, 0, 0, 0, 1, 100)
  marks.step(100, sun, 0)
  assert.ok(lan.count <= 96, '满额后顶掉最老的，不越界')
  marks.dispose()
})

test('随身 / 气球自建着色器不与全局 atmo uniform 同名（宿主编译时会换成全园共用对象）', async () => {
  const { readFileSync } = await import('node:fs')
  const timeSrc = readFileSync(new URL('../../../../look/time.ts', import.meta.url), 'utf8')
  const block = timeSrc.slice(timeSrc.indexOf('export const atmo = {'))
  const host = new Set([...block.slice(0, block.indexOf('\n}')).matchAll(/\b(u[A-Z]\w*)\s*:/g)].map(m => m[1]))
  assert.ok(host.has('uTime') && host.has('uNight') && host.has('uSun'), '读到宿主 atmo 键名')
  for (const f of ['wear-path.ts', 'wear-mirror.ts', 'wear-ribbon.ts', 'wear-pets.ts', 'wear-fx.ts', 'balloon-fx.ts', 'balloon-shapes.ts']) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')
    for (const m of src.matchAll(/uniform\s+\w+\s+(\w+)\s*;/g)) assert.ok(!host.has(m[1]), `${f} 的 ${m[1]} 与 atmo 撞名`)
  }
})
