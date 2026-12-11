// 笑满天按键仲裁 + 底栏提示 + 步行手感单测（node --experimental-strip-types --test web/src/merryland/keys.test.mjs）
import assert from 'node:assert/strict'
import test from 'node:test'
import {barKeys, createKeyArbiter} from './keys.ts'
import {MLD_FEEL, stepFeel, turnStep} from './park/move-feel.ts'

const ev = (code, repeat = false) => ({
  code,
  repeat,
  prevented: false,
  preventDefault() {
    this.prevented = true
  },
})

test('同键双注册：两个项目区都认领 B，只有近的那家响应；乘坐中的项目压过项目区', () => {
  const k = createKeyArbiter()
  const hit = []
  let riding = false
  k.claim('west.journey', {
    tier: 'zone',
    codes: ['KeyB'],
    active: () => true,
    dist: () => 12,
    down: () => void hit.push('journey'),
  })
  k.claim('pacific.laser', {
    tier: 'zone',
    codes: ['KeyB'],
    active: () => true,
    dist: () => 4,
    down: () => void hit.push('laser'),
  })
  k.claim('dream.scream', {tier: 'ride', codes: ['KeyB'], active: () => riding, down: () => void hit.push('scream')})
  const e = ev('KeyB')
  assert.equal(k.down(e), 'pacific.laser')
  assert.deepEqual(hit, ['laser'])
  assert.ok(e.prevented)
  riding = true
  assert.equal(k.down(ev('KeyB')), 'dream.scream')
  assert.deepEqual(hit, ['laser', 'scream'])
  // 没人在场 = 交园区全局
  assert.equal(k.down(ev('KeyQ')), null)
})

test('项目区：近的那家返回 false 不接，交给下一家；不在场的不参与', () => {
  const k = createKeyArbiter()
  const hit = []
  k.claim('a', {tier: 'zone', codes: ['Digit1'], active: () => true, dist: () => 1, down: () => false})
  k.claim('b', {tier: 'zone', codes: ['Digit1'], active: () => true, dist: () => 9, down: () => void hit.push('b')})
  k.claim('c', {tier: 'zone', codes: ['Digit1'], active: () => false, dist: () => 0, down: () => void hit.push('c')})
  assert.equal(k.down(ev('Digit1')), 'b')
  assert.deepEqual(hit, ['b'])
})

test('面板开着：只有面板吃键，项目 / 全局都不响应；面板没接的键不 preventDefault', () => {
  const k = createKeyArbiter()
  const hit = []
  let open = true
  k.claim('west.journey', {
    tier: 'panel',
    active: () => open,
    close: () => void (open = false),
    down: e => (e.code === 'KeyB' ? (hit.push('closeB'), true) : undefined),
  })
  k.claim('pacific.laser', {
    tier: 'ride',
    codes: ['Space', 'KeyF'],
    active: () => true,
    down: () => void hit.push('fire'),
  })
  const f = ev('KeyF')
  assert.equal(k.down(f), 'west.journey')
  assert.equal(f.prevented, false)
  assert.equal(k.down(ev('Space')), 'west.journey')
  assert.equal(k.down(ev('KeyW')), 'west.journey')
  assert.deepEqual(hit, [])
  assert.ok(k.panelOpen())
  const b = ev('KeyB')
  k.down(b)
  assert.ok(b.prevented)
  assert.deepEqual(hit, ['closeB'])
  open = false
  assert.equal(k.panelOpen(), false)
  assert.equal(k.down(ev('Space')), 'pacific.laser')
  assert.deepEqual(hit, ['closeB', 'fire'])
})

test('Esc 一次只关最上层面板；没有面板时交宿主；乘坐 / 项目区认领 Esc 无效', () => {
  const k = createKeyArbiter()
  const st = {a: false, b: false}
  const closed = []
  k.claim('a', {
    tier: 'panel',
    active: () => st.a,
    close: () => {
      st.a = false
      closed.push('a')
    },
  })
  k.claim('b', {
    tier: 'panel',
    active: () => st.b,
    close: () => {
      st.b = false
      closed.push('b')
    },
  })
  k.claim('ride', {tier: 'ride', codes: ['Escape'], active: () => true, down: () => void closed.push('ride')})
  st.b = true
  assert.equal(k.topPanel(), 'b')
  st.a = true // a 后开 → a 在上
  assert.equal(k.topPanel(), 'a')
  assert.equal(k.down(ev('Escape')), 'a')
  assert.deepEqual(closed, ['a'])
  assert.equal(k.down(ev('Escape')), 'b')
  assert.deepEqual(closed, ['a', 'b'])
  assert.equal(k.down(ev('Escape')), null)
  assert.deepEqual(closed, ['a', 'b'])
})

test('非模态面板只接 Esc 与自己的键，其余放行；保留键：M/H 归宿主，P 只有乘坐中可拿', () => {
  const k = createKeyArbiter()
  let tip = true
  k.claim('tip', {tier: 'panel', modal: false, active: () => tip, close: () => void (tip = false)})
  const hit = []
  k.claim('z', {
    tier: 'zone',
    codes: ['KeyP', 'KeyM', 'KeyH', 'KeyG'],
    active: () => true,
    down: e => void hit.push(`z${e.code}`),
  })
  assert.equal(k.down(ev('KeyG')), 'z')
  assert.equal(k.panelOpen(), false)
  assert.equal(k.down(ev('KeyP')), null)
  assert.equal(k.down(ev('KeyM')), null)
  assert.equal(k.down(ev('KeyH')), null)
  assert.equal(k.down(ev('Escape')), 'tip')
  assert.equal(tip, false)
  k.claim('r', {tier: 'ride', codes: ['KeyP', 'KeyM'], active: () => true, down: e => void hit.push(`r${e.code}`)})
  assert.equal(k.down(ev('KeyP')), 'r')
  assert.equal(k.down(ev('KeyM')), null)
  assert.deepEqual(hit, ['zKeyG', 'rKeyP'])
})

test('松键只还给接了按下的那家；释放认领后不再响应', () => {
  const k = createKeyArbiter()
  const ups = []
  let ride = true
  const off = k.claim('venice', {
    tier: 'ride',
    codes: ['Space'],
    active: () => ride,
    down: () => {},
    up: () => void ups.push('venice'),
  })
  k.claim('other', {
    tier: 'zone',
    codes: ['Space'],
    active: () => true,
    down: () => {},
    up: () => void ups.push('other'),
  })
  assert.equal(k.down(ev('Space')), 'venice')
  ride = false // 中途下车：松键仍还给 venice
  assert.equal(k.up(ev('Space')), 'venice')
  assert.equal(k.up(ev('Space')), null)
  assert.deepEqual(ups, ['venice'])
  off()
  ride = true
  assert.equal(k.down(ev('Space')), 'other')
})

test('底栏提示按状态切：行走默认 / 排队被动不放 F / 排队可离队 / 乘坐中用项目登记 / 插件整段', () => {
  assert.equal(barKeys({flow: null, steer: null, ride: null, mod: null}), null)
  assert.deepEqual(barKeys({flow: {act: null, cam: null}, steer: null, ride: null, mod: null}), [])
  assert.deepEqual(barKeys({flow: {act: '离队', cam: null}, steer: null, ride: null, mod: null}), [
    {k: 'F', label: '离队'},
  ])
  const ride = [
    {k: '空格', label: '开炮'},
    {k: 'Shift', label: '冲刺'},
  ]
  const r = barKeys({flow: {act: null, cam: 'first'}, steer: null, ride, mod: null})
  assert.deepEqual(
    r.map(x => x.k),
    ['空格', 'Shift', 'C', 'R'],
  )
  assert.ok(!r.some(x => x.k === 'W A S D'))
  const mod = [{k: 'A D', label: '探照瞄准'}]
  assert.equal(barKeys({flow: {act: null, cam: 'first'}, steer: null, ride, mod}), mod)
  const k = createKeyArbiter()
  k.setRideHints('pacific.laser', ride)
  assert.equal(k.rideHints('pacific.laser'), ride)
  assert.equal(k.rideHints('west.journey'), null)
  k.setRideHints('pacific.laser', null)
  assert.equal(k.rideHints('pacific.laser'), null)
})

test('底栏去重：项目登记已含 WASD 就不再追加转向段；F 动作与项目登记同名就不重复显示', () => {
  const ride = [
    {k: 'W A S D', label: '开船'},
    {k: '空格', label: '开炮'},
    {k: 'Shift', label: '冲刺'},
    {k: 'Q', label: '超载'},
  ]
  const r = barKeys({flow: {act: '开炮', cam: 'orbit'}, steer: '开船', ride, mod: null})
  assert.equal(
    r.map(h => `${h.k} ${h.label}`).join(' · '),
    'W A S D 开船 · 空格 开炮 · Shift 冲刺 · Q 超载 · C 换视角 · R 回正',
  )
  // 没登记时照旧补 WASD 与 F
  const bare = barKeys({flow: {act: '离座', cam: 'first'}, steer: '开船', ride: null, mod: null})
  assert.deepEqual(
    bare.map(h => h.k),
    ['W A S D', 'C', 'R', 'F'],
  )
})

test('步行手感与主城同档：走路两帧到速、跑步松手滑 ≤ 0.25 m、反向先刹再走不打滑、转身 180° ≤ 0.15 s', () => {
  const DT = 1 / 60
  const o = {vx: 0, vz: 0}
  let vz = 0
  let n = 0
  while (vz < 1.65 * 0.9 && n < 60) {
    stepFeel(0, vz, 0, 1.65, 1, DT, o)
    vz = o.vz
    n++
  }
  assert.ok(n <= 2, `走路起步 ${n} 帧`)
  vz = 9
  let d = 0
  n = 0
  while (vz > 0 && n < 120) {
    stepFeel(0, vz, 0, 0, 0, DT, o)
    vz = o.vz
    d += vz * DT
    n++
  }
  assert.ok(d <= 0.25, `跑步松手滑 ${d.toFixed(3)} m`)
  // 反向：每帧速度单调朝新方向变化（不会先被侧向力甩开 = 不原地打滑）
  vz = 9
  let last = vz
  for (let i = 0; i < 20; i++) {
    stepFeel(0, vz, 0, -9, 1, DT, o)
    assert.ok(o.vz <= last + 1e-9)
    assert.equal(o.vx, 0)
    last = vz = o.vz
  }
  assert.ok(vz <= -8.1)
  // 直角变向：侧向速度每帧按抓地力 grip 消，3 帧（0.05 s）内归零，不漂移
  let vx = 9
  vz = 0
  for (let i = 0; i < 3; i++) {
    stepFeel(vx, vz, 0, 9, 1, DT, o)
    vx = o.vx
    vz = o.vz
  }
  assert.equal(vx, 0)
  assert.ok(MLD_FEEL.grip * DT * 3 >= 9)
  let h = 0
  n = 0
  while (Math.abs(Math.PI - h) > (10 * Math.PI) / 180 && n < 60) {
    h += turnStep(Math.PI - h, DT)
    n++
  }
  assert.ok(n * DT <= 0.15, `转身 ${(n * DT).toFixed(3)} s`)
})
