// 电摩改装（docs/emoto-mod.md）：炫酷值分档、改装件手感倍率、改装台卸回原厂。npm run test:unit
import assert from 'node:assert/strict'
import {beforeEach, test} from 'node:test'

class MemoryStorage {
  map = new Map()
  get length() {
    return this.map.size
  }
  clear() {
    this.map.clear()
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null
  }
  key(i) {
    return [...this.map.keys()][i] ?? null
  }
  removeItem(k) {
    this.map.delete(k)
  }
  setItem(k, v) {
    this.map.set(k, String(v))
  }
}
const mem = new MemoryStorage()
Object.defineProperty(globalThis, 'localStorage', {value: mem, configurable: true})

const saveMod = await import('./save.ts')
const catalog = await import('./catalog.ts')
const commerce = await import('./commerce.ts')
const flex = await import('./emoto-flex.ts')
const {stepBurnout, createBurnout, burnoutSpin, BURNOUT} = await import('../walk/ebike-burnout.ts')

const {PERSONAL_EBIKE_MODELS, createDefaultVisualForModel} = catalog

const maxedOut = flex.maxFlexScore

test('出厂车都在素车 / 小改档', () => {
  for (const modelId of Object.keys(PERSONAL_EBIKE_MODELS)) {
    const s = flex.flexScore({
      modelId,
      visual: createDefaultVisualForModel(modelId),
      upgrades: {motorLevel: 0, controllerLevel: 0, batteryLevel: 0},
    })
    assert.ok(s < 50, `${modelId} 出厂 ${s}`)
  }
})

test('漓江轻骑满改到不了车王；鬼火街霸、象山 GT 满改能到车王', () => {
  assert.ok(maxedOut('lijiang_light') < 180, String(maxedOut('lijiang_light')))
  assert.equal(flex.flexTier(maxedOut('guihuo_street')).id, 'king')
  assert.equal(flex.flexTier(maxedOut('xiangshan_gt')).id, 'king')
})

test('分档、下一档、倍率边界', () => {
  assert.equal(flex.flexTier(0).id, 'stock')
  assert.equal(flex.flexTier(19).id, 'stock')
  assert.equal(flex.flexTier(20).id, 'light')
  assert.equal(flex.flexTier(999).id, 'king')
  assert.equal(flex.nextFlexTier(135).id, 'king')
  assert.equal(flex.nextFlexTier(180), null)
  assert.equal(flex.flexMultiplier(0), 1)
  assert.equal(flex.flexMultiplier(100), 1.5)
  assert.equal(flex.flexMultiplier(5000), 2)
})

test('改装件手感倍率：卡钳刹车、街胎抓地、直线胎起步', () => {
  const base = createDefaultVisualForModel('guihuo_street')
  const h = catalog.ebikeHandling({...base, brake: 'caliper', tire: 'drag'})
  assert.equal(h.brakeMul, 1.25)
  assert.equal(h.launchMul, 1.15)
  assert.equal(catalog.ebikeHandling({...base, tire: 'sport'}).gripMul, 1.12)
  assert.deepEqual(
    [catalog.ebikeHandling(base).gripMul, catalog.ebikeHandling(base).brakeMul],
    [base.tire === 'sport' ? 1.12 : base.tire === 'drag' ? 1.05 : 1, base.brake === 'caliper' ? 1.25 : 1],
  )
})

test('烧胎：低速按住蓄力，松压弯键弹射；先松油门不弹', () => {
  const st = createBurnout()
  for (let i = 0; i < 90; i++) assert.equal(stepBurnout(st, true, 1, 0, 1, 1 / 60), 0)
  assert.equal(st.charge, 1)
  assert.equal(burnoutSpin(st), 1)
  const dv = stepBurnout(st, false, 1, 0, 1.15, 1 / 60)
  assert.ok(Math.abs(dv - BURNOUT.launchDv * 1.15) < 1e-9)
  assert.equal(st.launches, 1)
  for (let i = 0; i < 30; i++) stepBurnout(st, true, 1, 0, 1, 1 / 60)
  assert.equal(stepBurnout(st, true, 0, 0, 1, 1 / 60), 0, '松油门泄力')
  assert.equal(st.launches, 1)
  const fast = createBurnout()
  assert.equal(stepBurnout(fast, true, 1, 5, 1, 1 / 60), 0)
  assert.equal(fast.holding, false, '跑起来按压弯是压弯，不是烧胎')
  const back = createBurnout()
  stepBurnout(back, true, 1, -1.5, 1, 1 / 60)
  assert.equal(back.holding, false, '倒车时不进烧胎')
  assert.ok(BURNOUT.minCharge * BURNOUT.launchDv > BURNOUT.maxSpeed, '最小弹射要冲出烧胎区间，不能原地连刷')
})

let seq = 0
const buy = (itemType, itemId, targetVehicleId) =>
  commerce.executePurchase({
    shopId: 'shop_lequn_modgarage',
    itemType,
    itemId,
    targetVehicleId,
    expectedPrice: commerce.quotePurchasePrice(itemType, itemId, targetVehicleId),
    idempotencyKey: `mod-${++seq}`,
  })

beforeEach(() => {
  mem.clear()
  saveMod.setSaveStorageForTest(mem)
  saveMod.resetSaveForTesting(20000)
})

test('卸回原厂：外观恢复车型默认，购买记录留着，再装免费', () => {
  const bike = buy('ebike_model', 'lijiang_light')
  assert.equal(bike.code, 'OK')
  const id = bike.createdVehicleId
  const stockRim = createDefaultVisualForModel('lijiang_light').rim ?? 'stock'
  assert.equal(buy('ebike_visual', 'mod:rim_gold', id).code, 'OK')
  const vehicle = () => saveMod.getActiveSaveSnapshot().garage.vehicles[id]
  assert.equal(vehicle().visual.rim, 'gold')
  const money = saveMod.getActiveSaveSnapshot().money
  assert.equal(commerce.revertEbikeSlot(id, 'rim'), true)
  assert.equal(vehicle().visual.rim, stockRim)
  assert.ok(vehicle().ownedVisualIds.includes('mod:rim_gold'))
  assert.equal(saveMod.getActiveSaveSnapshot().money, money)
  const again = buy('ebike_visual', 'mod:rim_gold', id)
  assert.equal(again.code, 'ALREADY_OWNED')
  assert.equal(again.charged, 0)
  assert.equal(vehicle().visual.rim, 'gold')
})

test('卸回原厂：共享车、没有的车、没有的槽都拒绝', () => {
  const id = buy('ebike_model', 'lijiang_light').createdVehicleId
  assert.equal(commerce.revertEbikeSlot('shared_ebike_1', 'rim'), false)
  assert.equal(commerce.revertEbikeSlot('nope', 'rim'), false)
  assert.equal(commerce.revertEbikeSlot(id, 'no_such_slot'), false)
})

test('卸回原厂：底盘灯带由灯带套件和灯效共用，卸一类不熄另一类', () => {
  const id = buy('ebike_model', 'guihuo_street').createdVehicleId
  const stock = createDefaultVisualForModel('guihuo_street')
  const v = () => saveMod.getActiveSaveSnapshot().garage.vehicles[id].visual
  assert.equal(buy('ebike_visual', 'visual:neon', id).code, 'OK')
  assert.equal(buy('ebike_visual', 'mod:glow_flow', id).code, 'OK')
  assert.equal(v().underglow, true)
  // 先卸灯效：套件还在，灯带亮着，回常亮
  assert.equal(commerce.revertEbikeSlot(id, 'glow'), true)
  assert.equal(v().glowMode, 'steady')
  assert.equal(v().underglow, true)
  // 再卸套件：两类都没了，回原厂
  assert.equal(commerce.revertEbikeSlot(id, 'neon'), true)
  assert.equal(v().preset, stock.preset)
  assert.equal(!!v().underglow, !!stock.underglow)
  // 反过来：先卸套件，灯效还要灯带
  assert.equal(buy('ebike_visual', 'visual:neon', id).code, 'ALREADY_OWNED')
  assert.equal(buy('ebike_visual', 'mod:glow_flow', id).code, 'ALREADY_OWNED')
  assert.equal(commerce.revertEbikeSlot(id, 'neon'), true)
  assert.equal(v().underglow, true)
  assert.equal(v().glowMode, 'flow')
  assert.equal(commerce.revertEbikeSlot(id, 'glow'), true)
  assert.equal(!!v().underglow, !!stock.underglow)
})
