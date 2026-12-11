// 惊涛骇浪（pirate.storm，12-10 重做）玩法单测：浪尖抓拍选点 / 倒数 / 举手计时 / 票面字样 / 提示带 / 音效 / 插件挂载一趟。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

register(
  'data:text/javascript,' +
    encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`),
)

const C = await import('./clock.ts')
const P = await import('./play.ts')
const H = await import('./ride-hud.ts')
const {createStormSound} = await import('./sound.ts')
const {default: mod} = await import('./index.ts')
const {rideMovingHook} = await import('../../play/ride-flow.ts')

test('浪尖：都在满浪段内（tau 22–41），该臂浪相位 ≈ 1（最高）', () => {
  for (let a = 0; a < 6; a++) {
    const peaks = P.shotPeaks(185, a)
    assert.ok(peaks.length >= 3, `臂 ${a} 浪尖太少 ${peaks.length}`)
    for (const p of peaks) {
      const c = C.stormTau(p)
      assert.ok(c >= 22 && c <= 41, `臂 ${a} 浪尖 tau ${c}`)
      assert.ok(C.stormWave(p, a) > 0.999)
      assert.ok(Math.abs(C.stormArm(p, a) - 52 * Math.PI / 180) < 1e-6)
    }
  }
})

test('上客窗跨周期（tau 52 → 3）：窗内任一刻算出来的都是下一趟的浪尖', () => {
  for (const c of [52, 55, 59.9, 0.5, 2.9]) {
    const t = 3 * 60 + c
    const ride0 = c >= 52 ? 4 * 60 : 3 * 60
    for (const p of P.shotPeaks(t, 2)) assert.ok(p > ride0 + 21 && p < ride0 + 42, `tau ${c} 浪尖 ${p}`)
  }
})

test('pickShot：分最低者；留够三声倒数；全不可选 = NaN', () => {
  const peaks = [10, 20, 30]
  assert.equal(P.pickShot(peaks, 0, p => -p), 30)
  assert.equal(P.pickShot(peaks, 0, p => p), 10)
  assert.equal(P.pickShot(peaks, 8, p => p), 20)
  assert.ok(Number.isNaN(P.pickShot(peaks, 29, p => p)))
})

test('倒数 3 → 2 → 1 → 快门 0（保持 0.6 s）→ -1；到点按「过了」判', () => {
  const s = 100
  assert.equal(P.shotCount(s - 3, s), -1)
  assert.equal(P.shotCount(s - 2.3, s), 3)
  assert.equal(P.shotCount(s - 1.2, s), 2)
  assert.equal(P.shotCount(s - 0.3, s), 1)
  assert.equal(P.shotCount(s + 0.2, s), 0)
  assert.equal(P.shotCount(s + 0.7, s), -1)
  assert.equal(P.shotCount(s, Number.NaN), -1)
  assert.ok(!P.shotDue(s - 0.01, s) && P.shotDue(s + 1, s))
})

test('举手只在起浪后（tau 13–50）计时；快照记手与离地；reset 清零', () => {
  const k = P.createStormRideTally()
  k.step(1, 5, true, 3)
  assert.equal(k.handsS, 0)
  k.step(0.25, 25, true, 6.2)
  k.step(0.25, 25.25, false, 5)
  k.step(1, 26, true, 5) // dt ≥ 0.5 当卡帧，不计
  assert.equal(k.handsS, 0.25)
  assert.equal(k.maxM, 6.2)
  k.snap(true, 6.17)
  assert.deepEqual(k.shot, {hands: true, m: 6.2})
  k.reset()
  assert.equal(k.handsS + k.maxM, 0)
  assert.equal(k.shot, null)
})

test('票面 / toast 字样：副行 ≤ 28 字、印 ≤ 6 字；低于 2 m 不弹 toast；不带分数 / 名次 / 券', () => {
  const logs = [
    {handsS: 0, maxM: 1.5, shot: null},
    {handsS: 0, maxM: 6.4, shot: {hands: false, m: 6.1}},
    {handsS: 17.6, maxM: 6.9, shot: {hands: true, m: 6.9}},
  ]
  assert.equal(P.rideToast(logs[0]), null)
  assert.equal(P.rideToast(logs[2]), '浪尖离地 6.9 米 · 双手离把 18 秒')
  for (const l of logs) {
    const line = P.shotLine(l)
    assert.ok(line.length <= 28, line)
    assert.ok(P.shotStamp(l).length <= 6)
    for (const s of [line, P.rideToast(l) ?? '']) assert.ok(!/分|名|券|第\s*\d/.test(s), s)
  }
  assert.equal(P.shotStamp(logs[2]), '双手离把')
  assert.equal(P.shotStamp(logs[1]), '浪尖抓拍')
})

test('抓拍打分：骑手正前越平越好、越高越好；俯冲时重罚', () => {
  assert.ok(P.shotScore(0, 6) < P.shotScore(0.3, 6))
  assert.ok(P.shotScore(0, 7) < P.shotScore(0, 5))
  assert.ok(P.shotScore(-0.5, 7) > P.shotScore(0.45, 5))
})

test('底栏只有 F / C / R 三键，F 跟手的状态反着说；提示带 ≤ 14 字、倒数优先', () => {
  for (const up of [false, true]) {
    const keys = H.stormRideKeys(up)
    assert.deepEqual(keys.map(k => k.k), ['F', 'C', 'R'])
    assert.equal(keys[0].label, up ? '握杠' : '举手')
  }
  const cases = [
    [{handsUp: false, count: 2, waiting: false}, '浪尖抓拍 2 · 举手'],
    [{handsUp: true, count: 1, waiting: false}, '浪尖抓拍 1 · 举着别放'],
    [{handsUp: true, count: 0, waiting: true}, '咔嚓'],
    [{handsUp: false, count: -1, waiting: true}, '压杠已落锁 · 马上起浪'],
    [{handsUp: true, count: -1, waiting: false}, '双手离把'],
    [{handsUp: false, count: -1, waiting: false}, '紧握压杠'],
  ]
  for (const [s, want] of cases) {
    const h = H.stormRidePrompt(s)
    assert.equal(h.prompt, want)
    assert.ok(h.prompt.length <= 14)
    assert.equal(h.act, s.handsUp ? '握杠' : '举手')
  }
})

test('音效：Node 无 AudioContext 时全部安全空调用，dispose 不抛', () => {
  const s = createStormSound()
  s.shipBell(3, 10)
  s.horn(20)
  s.clank(5)
  s.beep(false)
  s.beep(true)
  s.shutter()
  s.dispose()
})

test('插件挂载一趟：0 自有 DC；停稳才算停；上座 → 乘坐接管 F / C / R → 落地让出；dispose 摘钩子', () => {
  let rideState = {id: null, stage: 'idle', slot: 0}
  const player = {x: 43.7, z: -24}
  const m = mod.mount({player, tier: 'mobile', extra: [], blocked: () => false, ride: () => rideState})
  assert.deepEqual(m.group.userData.budget, {dc: 0, tri: 0, static: {dc: 0, tri: 0}})
  const hook = rideMovingHook.get('pirate.storm')
  assert.ok(hook)
  assert.equal(hook(0, 3 * 60 + 55), false)
  assert.equal(hook(0, 3 * 60 + 20), true)
  assert.equal(m.busy(), false)
  assert.equal(m.keys(), null)
  assert.equal(m.hud(), null)
  assert.equal(m.interact(), false)

  const k = 3
  const rest = k * 60 + 52
  rideState = {id: 'pirate.storm', stage: 'seating', slot: 1}
  let t = rest + 1
  for (; t < rest + 11; t += 1 / 30) m.step(1 / 30, t, 0)
  rideState = {id: 'pirate.storm', stage: 'ride', slot: 1}
  m.step(1 / 30, t, 0)
  assert.equal(m.busy(), true)
  assert.deepEqual(m.keys().map(x => x.k), ['F', 'C', 'R'])
  assert.equal(m.hud().prompt, '压杠已落锁 · 马上起浪')
  const st = m.group.userData.stormState()
  assert.deepEqual(st.seat, {arm: st.seat.arm, chair: 2})
  assert.ok(Number.isFinite(st.shotIn) && st.shotIn > 15, `抓拍应排在满浪段：${st.shotIn}`)
  for (; t < rest + 60; t += 1 / 30) m.step(1 / 30, t, 0)
  const end = m.group.userData.stormState()
  assert.ok(end.maxM > 5, `本趟最高离地 ${end.maxM}`)
  assert.ok(end.shot && end.shot.m > 4, '满浪段该按过快门')
  rideState = {id: 'pirate.storm', stage: 'landed', slot: 1}
  m.step(1 / 30, t, 0)
  assert.equal(m.busy(), false)
  const toast = m.takeToast()
  assert.ok(toast && /^浪尖离地 \d+(\.\d)? 米/.test(toast.text), toast?.text)
  m.dispose()
  assert.equal(rideMovingHook.get('pirate.storm'), undefined)
})
