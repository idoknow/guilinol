import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHIME, EGG_BUDGET, EGG_SPOTS, FIREWORK, KOI, MASCOT_RULE, SEAL_IDS,
  chimeCount, chimeState, clockHands, hourCrossed, koiFeedSlot, mascotBrain, mascotPose, mascotPrompt,
  pressMascot, rng, sealToast, sparkDir, startChime, stepChime, stepMascot, volley, wrapAngle,
} from './logic.ts'

const run = (b, frames, input) => {
  for (let i = 0; i < frames; i++) stepMascot(b, { dt: 0.1, ...input })
}

test('预算口径：桌面 3 DC / 10k，移动 2 DC / 4k', () => {
  assert.deepEqual(EGG_BUDGET.desktop, { dc: 3, tri: 10000 })
  assert.deepEqual(EGG_BUDGET.mobile, { dc: 2, tri: 4000 })
})

test('点位：五类都在，三枚印章 id 唯一且互相远离', () => {
  assert.equal(EGG_SPOTS.seals.length, 3)
  assert.equal(new Set(SEAL_IDS).size, 3)
  for (const a of EGG_SPOTS.seals) for (const b of EGG_SPOTS.seals) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 100)
  for (const k of ['clock', 'koi', 'fireworks']) assert.ok(Number.isFinite(EGG_SPOTS[k].x) && Number.isFinite(EGG_SPOTS[k].z))
})

test('rng 可复现、落在 [0,1)', () => {
  const a = rng(42)
  const b = rng(42)
  for (let i = 0; i < 50; i++) {
    const x = a()
    assert.equal(x, b())
    assert.ok(x >= 0 && x < 1)
  }
  assert.ok(Math.abs(wrapAngle(Math.PI * 3) - Math.PI) < 1e-9)
})

test('吉祥物：走近打招呼 → F 击掌 → 再 F 合影 → 退出合影告别 → 冷却后才再打招呼', () => {
  const b = mascotBrain()
  run(b, 1, { dist: 8, blocked: false, photo: false })
  assert.equal(b.mode, 'roam')
  run(b, 1, { dist: 2, blocked: false, photo: false })
  assert.equal(b.mode, 'greet')
  assert.equal(mascotPrompt(b).act, '击掌')
  assert.equal(pressMascot(b), 'five')
  assert.equal(mascotPrompt(b), null)
  run(b, Math.ceil(MASCOT_RULE.fiveS / 0.1) + 1, { dist: 2, blocked: false, photo: false })
  assert.equal(b.mode, 'ready')
  assert.equal(mascotPrompt(b).act, '合影')
  assert.equal(pressMascot(b), 'photo')
  run(b, 30, { dist: 1.2, blocked: false, photo: true })
  assert.equal(b.mode, 'photo')
  run(b, 1, { dist: 1.2, blocked: false, photo: false })
  assert.equal(b.mode, 'bye')
  run(b, Math.ceil(MASCOT_RULE.byeS / 0.1) + 1, { dist: 1.2, blocked: false, photo: false })
  assert.equal(b.mode, 'roam')
  assert.ok(b.cool > 0)
  run(b, 5, { dist: 1.2, blocked: false, photo: false })
  assert.equal(b.mode, 'roam', '冷却中不黏人')
  run(b, Math.ceil(MASCOT_RULE.coolS / 0.1), { dist: 1.2, blocked: false, photo: false })
  assert.equal(b.mode, 'greet')
})

test('吉祥物：玩家走开 / 被占用时告别，roam 下 F 不接', () => {
  const b = mascotBrain()
  assert.equal(pressMascot(b), null)
  run(b, 1, { dist: 2, blocked: false, photo: false })
  assert.equal(b.mode, 'greet')
  run(b, Math.ceil(MASCOT_RULE.leaveS / 0.1) + 1, { dist: 9, blocked: false, photo: false })
  assert.equal(b.mode, 'bye')
  const c = mascotBrain()
  run(c, 1, { dist: 2, blocked: true, photo: false })
  assert.equal(c.mode, 'roam', '排队 / 乘坐中不打招呼')
})

test('吉祥物姿态：挥手时手臂外抬过肩，走路时左右腿反相', () => {
  const g = mascotPose('greet', 0.3, false, 0)
  assert.ok(g.armLUp > 2)
  assert.ok(g.armRUp < -1)
  const w = mascotPose('roam', 0, true, Math.PI / 2)
  assert.ok(Math.abs(w.leg - 0.34) < 1e-9)
  assert.ok(w.armR < 0 && w.armL > 0)
  const f = mascotPose('five', 1, false, 0)
  assert.ok(f.armR < -1.5, '击掌：右手前举')
})

test('整点：跨点才报、回绕 23→0、敲 12 小时制下数', () => {
  assert.equal(hourCrossed(9.98, 10.01), 10)
  assert.equal(hourCrossed(10.2, 10.6), -1)
  assert.equal(hourCrossed(23.99, 0.01), 0)
  assert.equal(hourCrossed(NaN, 3), -1)
  assert.equal(chimeCount(0), 12)
  assert.equal(chimeCount(12), 12)
  assert.equal(chimeCount(13), 1)
  assert.equal(chimeCount(21.5), 9)
})

test('钟声节拍：n 下全敲完、之后机关转完收尾', () => {
  const c = chimeState()
  startChime(c, 3)
  let hits = 0
  let t = 0
  while (c.t >= 0 && t < 30) {
    if (stepChime(c, 0.05)) hits++
    t += 0.05
  }
  assert.equal(hits, 3)
  assert.ok(t >= 3 * CHIME.gap + CHIME.tail - 0.1)
  assert.equal(stepChime(c, 0.1), false)
})

test('钟面指针：3 点半 → 时针 105°、分针 180°', () => {
  const h = clockHands(15.5)
  assert.ok(Math.abs(h.hour - (3.5 / 12) * Math.PI * 2) < 1e-9)
  assert.ok(Math.abs(h.minute - Math.PI) < 1e-9)
})

test('锦鲤聚食位：围着饵点、彼此不重合', () => {
  const n = KOI.count.desktop
  const pts = Array.from({ length: n }, (_, i) => koiFeedSlot(i, n, 10, 20, 0))
  for (const p of pts) assert.ok(Math.hypot(p.x - 10, p.z - 20) < 1.5)
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) assert.ok(Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z) > 0.05)
  assert.ok(KOI.count.mobile < KOI.count.desktop)
})

test('烟花：一轮确定性、炸点高度在范围内、火星方向单位长', () => {
  const a = volley(7, 'desktop', 136, 152.5)
  const b = volley(7, 'desktop', 136, 152.5)
  assert.deepEqual(a, b)
  assert.equal(a.length, FIREWORK.shells.desktop)
  assert.equal(volley(7, 'mobile', 0, 0).length, FIREWORK.shells.mobile)
  for (const s of a) {
    assert.ok(s.h >= FIREWORK.heightMin && s.h <= FIREWORK.heightMax)
    assert.ok(Math.abs(s.x - 136) <= 12 && Math.abs(s.z - 152.5) <= 12)
  }
  for (let k = 0; k < 20; k++) {
    const d = sparkDir(k, 20)
    assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-9)
  }
})

test('隐藏印章：toast 报进度并指向下一枚没找过的，集齐给收尾提示', () => {
  const [a, b, c] = SEAL_IDS
  assert.match(sealToast(a, [a]), /1\/3.*曼陀罗/)
  assert.match(sealToast(a, [a, b]), /2\/3.*梦幻/)
  assert.match(sealToast(c, [c]), /1\/3.*中华区/)
  assert.match(sealToast(b, [a, b, c]), /3\/3.*集齐/)
  assert.equal(sealToast('nope', []), '')
})
