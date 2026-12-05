// 神马影院（china.shenma）V2 喝彩：节拍表、预告灯、判定窗、连按锁、NPC 带动、全场合拍率、结尾档位、成就门槛、数码匾、落座 / 散场时间够用。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import {
  ACH_ID, CHEER_N, CHEER_SEED, CHEER_T0, CHEER_T1, CheerRound, FINALE, FINALE_CLOUD_S, LEAD_MAX_S, MASH_LOCK_S, NPC_MAX, WIN_EARLY, WIN_LATE,
  cheerAward, cheerBeats, cloudFade, finaleAt, finaleTier, lampPhase, leadOf, npcBase, npcHit, plaqueDigits, seg7,
} from './cheer.ts'

// seat.ts 依赖链里有 Vite 式无扩展名导入：同 shenma.test，测试内补 .ts 解析。
register('data:text/javascript,' + encodeURIComponent(`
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
}`))

const B = cheerBeats()

test('节拍表：种子固定、10–14 个、首尾钉住、前疏后密、间隔容得下判定窗 + 连按锁', () => {
  assert.deepEqual(cheerBeats(), B, '同种子同表（玩家与 NPC 共用）')
  assert.ok(B.length >= 10 && B.length <= 14, `个数 ${B.length}`)
  assert.equal(B.length, CHEER_N)
  assert.equal(B[0], CHEER_T0)
  assert.ok(Math.abs(B[B.length - 1] - CHEER_T1) < 0.06)
  const gaps = B.slice(1).map((t, i) => t - B[i])
  for (const g of gaps) assert.ok(g >= WIN_EARLY + WIN_LATE + MASH_LOCK_S - 0.05, `间隔 ${g.toFixed(2)} 太密`)
  const half = Math.floor(gaps.length / 2)
  const avg = a => a.reduce((s, x) => s + x, 0) / a.length
  assert.ok(avg(gaps.slice(0, half)) > avg(gaps.slice(half)) * 1.3, '前疏后密')
  assert.notDeepEqual(cheerBeats(CHEER_SEED + 1), B, '换种子换表')
})

test('预告灯：上一窗关后才走、点上全亮、窗内 open、过完 -1', () => {
  const L = 9
  for (let i = 0; i < B.length; i++) {
    const lead = leadOf(B, i)
    assert.ok(lead > 0.29 && lead <= LEAD_MAX_S + 1e-9)
    if (i > 0) assert.ok(B[i] - lead >= B[i - 1] + WIN_LATE - 1e-9, '预告不压上一窗')
    const before = lampPhase(B, B[i] - lead - 0.01, L)
    if (before.i === i) assert.equal(before.lit, 0)
    const mid = lampPhase(B, B[i] - lead / 2, L)
    assert.equal(mid.i, i)
    assert.ok(mid.lit > 0 && mid.lit < L, `半程亮 ${mid.lit}`)
    const at = lampPhase(B, B[i], L)
    assert.equal(at.lit, L)
    assert.equal(at.open, true)
    assert.equal(lampPhase(B, B[i] - WIN_EARLY - 0.02, L).open, false)
  }
  // 灯数单调不减
  let last = 0
  for (let t = B[3] - leadOf(B, 3); t <= B[3]; t += 0.02) {
    const p = lampPhase(B, t, L)
    if (p.i !== 3) continue
    assert.ok(p.lit >= last)
    last = p.lit
  }
  assert.equal(lampPhase(B, B[B.length - 1] + WIN_LATE + 0.01, L).i, -1)
})

test('判定窗：窗内一次算中、重复不加、窗外不算不扣分、按空锁 0.35 s、连按续锁', () => {
  const r = new CheerRound()
  assert.equal(r.press(B[0] - WIN_EARLY - 0.1), 'off')
  assert.equal(r.press(B[0] - 0.1), 'locked', '刚按空 0.35 s 内再按不算')
  assert.equal(r.press(B[0] + 0.26), 'hit', '停一下再按就算')
  assert.equal(r.press(B[0] + 0.3), 'again')
  assert.equal(r.hits, 1)
  assert.equal(r.press(B[1] + WIN_LATE - 0.01), 'hit', '晚按 0.3 s 内还算')
  assert.equal(r.press(B[2] + WIN_LATE + 0.05), 'off', '过窗不算')
  assert.equal(r.hits, 2, '按空不扣分')
  // 连按刷：每 0.1 s 按一次，锁住后大多落空
  const m = new CheerRound()
  for (let t = B[0] - 1.5; t < B[B.length - 1] + 1; t += 0.1) m.press(t)
  assert.equal(m.hits, 0, `乱按中 ${m.hits}`)
})

test('全场：NPC 各有底子、被玩家带动；合拍率含玩家；人数上限 47', () => {
  for (let j = 0; j < 60; j++) {
    const b = npcBase(j)
    assert.ok(b >= 0.45 && b <= 0.8)
  }
  const play = (accurate, npc) => {
    const r = new CheerRound()
    for (let i = 0; i < B.length; i++) {
      if (accurate(i)) assert.equal(r.press(B[i]), 'hit')
      r.advance(B[i] + WIN_LATE + 0.01, npc)
    }
    assert.ok(r.done)
    return r
  }
  const all = play(() => true, 40)
  const none = play(() => false, 40)
  const half = play(i => i % 2 === 0, 40)
  assert.equal(all.hits, B.length)
  assert.equal(none.hits, 0)
  assert.ok(all.house > half.house && half.house > none.house, `${all.house} > ${half.house} > ${none.house}`)
  assert.ok(all.house >= 0.7, `全中带得动全场 ${all.house}`)
  assert.ok(none.house < 0.55, `不喊全场冷 ${none.house}`)
  // 自己全中、零 NPC：全场 = 100%
  const solo = play(() => true, 0)
  assert.equal(solo.house, 1)
  // 人数上限
  const big = new CheerRound()
  big.advance(B[0] + WIN_LATE + 0.01, 300)
  assert.equal(big.crowdN, NPC_MAX)
  // 结算前 null、wave 有界
  assert.equal(new CheerRound().house, null)
  for (const w of all.wave) assert.ok(w >= 0 && w <= 1)
  // 同输入同结果
  assert.equal(play(() => true, 40).crowdHits, all.crowdHits)
  // 带动：同一 NPC 同一拍，玩家准头越高越容易中
  let up = 0
  let down = 0
  for (let j = 0; j < 47; j++) for (let i = 0; i < B.length; i++) {
    if (npcHit(j, i, 0.9)) up++
    if (npcHit(j, i, 0.1)) down++
  }
  assert.ok(up > down * 1.4, `${up} vs ${down}`)
})

test('结尾档位 / 成就门槛 / 档位曲线有界', () => {
  assert.equal(finaleTier(0.3), 0)
  assert.equal(finaleTier(0.5), 1)
  assert.equal(finaleTier(0.7), 2)
  assert.equal(finaleTier(0.85), 3)
  assert.equal(cheerAward(10, 12, 0.72), true)
  assert.equal(cheerAward(9, 12, 0.9), false, '自己 75% 不够')
  assert.equal(cheerAward(12, 12, 0.69), false, '全场 69% 不够')
  assert.equal(cheerAward(0, 0, 1), false)
  assert.equal(ACH_ID, 'merryland.shenma.cheer')
  for (let k = 1; k < FINALE.length; k++) assert.ok(FINALE[k].horse >= FINALE[k - 1].horse, '越高越大')
  assert.equal(finaleAt(0, 1).done, true)
  for (const tier of [1, 2, 3]) {
    let end = false
    for (let tau = 0; tau < 10; tau += 0.05) {
      const f = finaleAt(tier, tau)
      if (f.fly !== null) assert.ok(f.fly >= 0 && f.fly <= 1)
      if (f.poofT !== null) {
        assert.ok(tier >= 2)
        assert.ok(f.poofT >= 0 && f.poofT <= FINALE_CLOUD_S)
        const c = cloudFade(f.poofT)
        assert.ok(c >= 0 && c <= 1)
      }
      if (f.done) end = true
    }
    assert.ok(end, `档 ${tier} 演得完`)
  }
  assert.equal(cloudFade(FINALE_CLOUD_S), 0)
  assert.equal(cloudFade(0), 1)
})

test('数码匾：-- / 7 / 73 / 100', () => {
  assert.deepEqual(plaqueDigits(null), [false, -1, -1])
  assert.deepEqual(plaqueDigits(0.07), [false, null, 7])
  assert.deepEqual(plaqueDigits(0.734), [false, 7, 3])
  assert.deepEqual(plaqueDigits(1), [true, 0, 0])
  assert.deepEqual(seg7(8), [true, true, true, true, true, true, true])
  assert.deepEqual(seg7(1), [false, true, true, false, false, false, false])
  assert.deepEqual(seg7(-1), [false, false, false, false, false, false, true])
  assert.deepEqual(seg7(null), [false, false, false, false, false, false, false])
})

test('时间够用：48 座最慢一座第一拍预告前已坐好，最早散场的一座最后一拍判完 + 结尾开头才起身', async () => {
  const THREE = await import('three')
  const { RIDE_S, seatOf, walkInLocal, walkOutLocal } = await import('./seat.ts')
  const { MLD_SITES } = await import('../../../contract.ts')
  const flow = (await import('./flow.ts')).default
  const S = MLD_SITES.shenma
  const H = { Y0: 0.9, zF: 5.4, zP: 6.9, xE: 7.4, row0: -2.4, rowW: 12.4, sy: 3.9, zbi: -8.24 }
  const plat = new THREE.Matrix4().makeRotationY(S.rot).setPosition(S.x, 0, S.z)
  const lp = new THREE.Vector3(flow.load[0], 0, flow.load[1]).applyMatrix4(plat.clone().invert())
  const len = pts => {
    let s = 0
    for (let k = 1; k < pts.length; k++) s += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2])
    return s
  }
  let inMax = 0
  let outMax = 0
  for (let s = 0; s < 48; s++) {
    const { row, col } = seatOf(s)
    inMax = Math.max(inMax, Math.min(12, Math.max(2, len(walkInLocal(H, lp.x, lp.z, row, col)) / 3)))
    outMax = Math.max(outMax, Math.min(9, Math.max(2, len(walkOutLocal(H, row, col)) / 3)))
  }
  const r = new CheerRound()
  console.log(`# 进场最慢 ${inMax.toFixed(2)} s，散场最早 ${(RIDE_S - 0.4 - outMax).toFixed(2)} s 起身`)
  assert.ok(inMax <= B[0] - leadOf(B, 0) + 0.05, `最慢一座 ${inMax.toFixed(2)} s 才坐好`)
  const outStart = RIDE_S - 0.4 - outMax
  assert.ok(outStart >= B[B.length - 1] + WIN_LATE, `最早一座 ${outStart.toFixed(2)} s 起身`)
  assert.ok(r.finaleT < outStart + 1, '结尾开头还在座上看得到')
})
