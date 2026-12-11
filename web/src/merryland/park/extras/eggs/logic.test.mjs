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

// ── 第二批 ──────────────────────────────────────────────────────────────

import {
  BALLOON, EGG2_BUDGET, JACKPOT, LAMP, LAMP_LINE, PIGEON, PIGEON_FLY_S, STRAY,
  balloonBuy, balloonClear, balloonFollow, balloonState, flock, jackpotTally, lampLit, lampPosts, lampRun, lampSeqS,
  pigeonPhase, pigeonStartle, ringJackpot, stepFlock, stepLamps, strayCatchable, xiuqiuStray,
} from './logic.ts'

test('第二批预算口径：桌面 1 DC / 3k，移动 1 DC / 1.5k', () => {
  assert.deepEqual(EGG2_BUDGET.desktop, { dc: 1, tri: 3000 })
  assert.deepEqual(EGG2_BUDGET.mobile, { dc: 1, tri: 1500 })
})

test('鸽群：3 m 内跑过来惊飞，慢走 / 站着按 Shift / 3 m 外都不惊', () => {
  assert.equal(pigeonStartle(2, 9, true), true, 'Shift 跑')
  assert.equal(pigeonStartle(2.9, 3, false), true, '速度过线也算跑（摇杆推满）')
  assert.equal(pigeonStartle(1, 1.2, true), true, '按住 Shift 刚起步')
  assert.equal(pigeonStartle(1, 1.65, false), false, '正常走路')
  assert.equal(pigeonStartle(0.5, 0, true), false, '站着按 Shift')
  assert.equal(pigeonStartle(3.2, 9, true), false, '3 m 外')
})

test('鸽群：惊飞 → 起飞 / 盘旋 / 落地三段 → 落地冷却内不再惊，冷却完可再惊', () => {
  const f = flock()
  assert.equal(stepFlock(f, 0.1, true), true)
  assert.equal(f.flights, 1)
  assert.equal(pigeonPhase(0.5).phase, 'up')
  assert.equal(pigeonPhase(PIGEON.upS + 1).phase, 'loop')
  assert.equal(pigeonPhase(PIGEON_FLY_S - 0.5).phase, 'down')
  assert.equal(pigeonPhase(PIGEON_FLY_S + 3).u, 1)
  let t = 0
  while (f.flying) {
    assert.equal(stepFlock(f, 0.1, true), false, '飞着不重复起飞')
    t += 0.1
    assert.ok(t < PIGEON_FLY_S + 1)
  }
  assert.ok(Math.abs(t - PIGEON_FLY_S) < 0.25)
  assert.equal(stepFlock(f, 0.1, true), false, '刚落地冷却中')
  for (let i = 0; i < PIGEON.coolS * 10; i++) stepFlock(f, 0.1, false)
  assert.equal(stepFlock(f, 0.1, true), true)
  assert.equal(f.flights, 2)
})

test('糖果灯杆：沿路南侧等距一排、离路中线 = offset', () => {
  const p = lampPosts(LAMP_LINE, LAMP.count.desktop, LAMP.offsetM)
  assert.equal(p.length, LAMP.count.desktop)
  for (let i = 1; i < p.length; i++) {
    const d = Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z)
    assert.ok(d > 3.6 && d < 4.8, `间距 ${d}`)
  }
  // 每盏离折线最近距离 ≈ offset（不压路、不离太远）
  for (const q of p) {
    let best = Infinity
    for (let i = 1; i < LAMP_LINE.length; i++) {
      const [ax, az] = LAMP_LINE[i - 1]
      const [bx, bz] = LAMP_LINE[i]
      const L2 = (bx - ax) ** 2 + (bz - az) ** 2
      const u = Math.max(0, Math.min(1, ((q.x - ax) * (bx - ax) + (q.z - az) * (bz - az)) / L2))
      best = Math.min(best, Math.hypot(q.x - (ax + (bx - ax) * u), q.z - (az + (bz - az) * u)))
    }
    assert.ok(best > LAMP.offsetM - 0.3 && best < LAMP.offsetM + 0.3, `离路 ${best}`)
  }
})

test('糖果灯杆：由近及远依次亮、亮够再按同样顺序熄', () => {
  const i0 = 2
  // 起点先亮，远的后亮
  assert.equal(lampLit(2, i0, 0), true)
  assert.equal(lampLit(5, i0, 0.1), false)
  assert.equal(lampLit(5, i0, 3 * LAMP.stepS + 0.01), true)
  // 对称两侧同时亮
  assert.equal(lampLit(1, i0, LAMP.stepS + 0.01), lampLit(3, i0, LAMP.stepS + 0.01))
  // 起点先熄，远的后熄
  const tOff = LAMP.holdS + 0.01
  assert.equal(lampLit(2, i0, tOff), false)
  assert.equal(lampLit(5, i0, tOff), true)
  assert.equal(lampLit(5, i0, lampSeqS(i0, 6)), false)
  assert.ok(Math.abs(lampSeqS(i0, 6) - (3 * LAMP.stepS + LAMP.holdS)) < 1e-9)
})

test('糖果灯杆：白天走过不触发；夜里触发一轮，走开整排才能再触发；天亮立刻收', () => {
  const s = lampRun(6)
  assert.equal(stepLamps(s, 0.1, 0, { i: 0, d: 1 }), false, '白天')
  assert.equal(stepLamps(s, 0.1, 0.4, { i: 0, d: 1 }), false, '黄昏不够黑')
  assert.equal(stepLamps(s, 0.1, 0.9, { i: 3, d: LAMP.triggerM + 0.5 }), false, '离得远')
  assert.equal(stepLamps(s, 0.1, 0.9, { i: 3, d: 2 }), true, '夜里走过')
  assert.equal(s.i0, 3)
  for (let i = 0; i < 80; i++) assert.equal(stepLamps(s, 0.1, 0.9, { i: 3, d: 2 }), false, '一直站着不连发')
  assert.equal(s.t, -1, '一轮放完')
  stepLamps(s, 0.1, 0.9, { i: 0, d: LAMP.rearmM + 1 })
  assert.equal(stepLamps(s, 0.1, 0.9, { i: 0, d: 1 }), true, '走开再回来')
  stepLamps(s, 0.1, 0.2, { i: 0, d: 1 })
  assert.equal(s.t, -1, '天亮收灯')
})

test('气球：一人一个，再按不叠；离园清掉后可再买', () => {
  const s = balloonState()
  assert.equal(balloonBuy(s), 'bought')
  assert.equal(s.has, true)
  assert.ok(s.color >= 0 && s.color < BALLOON.colors.length)
  assert.equal(balloonBuy(s), 'have')
  assert.equal(s.n, 1, '没多买')
  balloonClear(s)
  assert.equal(s.has, false)
  assert.equal(balloonBuy(s), 'bought')
  assert.equal(s.n, 2)
})

test('气球跟随：急停急转、瞬移目标下也不穿头（离手 ≤ 绳长、y ≥ 头顶线）', () => {
  const r = rng(7)
  const b = { x: 0, y: 2.5, z: 0, vx: 0, vy: 0, vz: 0 }
  let px = 0
  let pz = 0
  for (let i = 0; i < 600; i++) {
    // 玩家乱跑（9 m/s 级别）、偶尔掉头
    px += (r() - 0.5) * 0.6
    pz += (r() - 0.5) * 0.6
    const hand = { x: px + 0.3, y: BALLOON.handY, z: pz }
    const target = { x: px - 0.3 + (r() - 0.5) * 2, y: BALLOON.rise + (r() - 0.5) * 3, z: pz + (r() - 0.5) * 2 }
    balloonFollow(b, target, hand, BALLOON.minY, 1 / 60)
    const d = Math.hypot(b.x - hand.x, b.y - hand.y, b.z - hand.z)
    assert.ok(d <= BALLOON.stringM + 1e-6, `绳长 ${d}`)
    assert.ok(b.y >= BALLOON.minY - 1e-9, `高度 ${b.y}`)
  }
  // 球底（半径 0.27 × 1.16）高过 1.7 m 头顶
  assert.ok(BALLOON.minY - 0.27 * 1.16 > 1.7)
})

test('绣球砸中：概率种子可复现、频率落在 p 附近；能不能接', () => {
  for (let k = 0; k < 50; k++) assert.equal(xiuqiuStray(42, k), xiuqiuStray(42, k))
  let hits = 0
  for (let k = 0; k < 4000; k++) if (xiuqiuStray(0x5712a, k)) hits++
  const p = hits / 4000
  assert.ok(Math.abs(p - STRAY.p) < 0.025, `频率 ${p}`)
  let diff = 0
  for (let k = 0; k < 200; k++) if (xiuqiuStray(1, k) !== xiuqiuStray(2, k)) diff++
  assert.ok(diff > 0, '换种子序列不同')
  assert.equal(strayCatchable('ground', 1, 1), true)
  assert.equal(strayCatchable('ground', STRAY.waitS + 0.1, 1), false, '等太久没了')
  assert.equal(strayCatchable('ground', 1, 2.5), false, '够不着')
  assert.equal(strayCatchable('fly', 0.2, 1), false, '刚出手接不到')
  assert.equal(strayCatchable('fly', STRAY.flyS * 0.8, 1), true, '快落地能抢接')
})

test('套圈大奖：一局自己三圈套最远柱才触发、只触发一次，别人的不算', () => {
  const t = jackpotTally()
  const me = 'me'
  assert.equal(ringJackpot(t, { id: me, post: 2 }, me), false)
  assert.equal(ringJackpot(t, { id: me, post: 1 }, me), false, '中柱不算')
  assert.equal(ringJackpot(t, { id: 'npc:3', post: 2 }, me), false, '别人的不算')
  assert.equal(ringJackpot(t, { id: me, post: null }, me), false)
  assert.equal(ringJackpot(t, { id: me, post: 2 }, me), false)
  assert.equal(t.far, 2)
  assert.equal(ringJackpot(t, { id: me, post: 2 }, me), true, '第三个远柱')
  assert.equal(ringJackpot(t, { id: me, post: 2 }, me), false, '一局只一次')
  assert.equal(JACKPOT.need, 3)
  assert.equal(JACKPOT.post, 2)
  const u = jackpotTally()
  ringJackpot(u, { id: me, post: 2 }, me)
  ringJackpot(u, { id: me, post: 2 }, me)
  assert.equal(u.fired, false, '两个远柱不够')
})
