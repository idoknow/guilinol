import assert from 'node:assert/strict'
import test from 'node:test'
import {
  along, backBy, card, cardCount, cards, chair, chooseVolunteer, columns, createShow, hatCard, hatTop, holdSeconds, magician, npcSlots, pathLength,
  pickRaisers, pickView, pressShow, raiseFrom, raiseTo, revealView, rise, rows, seatedEnd, showBusy, showHud, side, spot, stageTop, stageZ, stairs,
  stepShow, tripLength, tripPath, vanish, walkMps,
} from './stage.ts'

const seq = (...v) => {
  let i = 0
  return () => v[i++ % v.length]
}
const run = (s, env, from, to, dt = 1 / 60, each) => {
  const n = Math.round((to - from) / dt)
  for (let k = 1; k <= n; k++) {
    const t = from + k * dt
    stepShow(s, dt, t, env)
    each?.(t)
  }
}

test('举手窗：窗前窗后 F 不接，窗里接住且提示换成已举手', () => {
  const s = createShow(), env = { playerSlot: 7, npcs: [], rand: seq(0.9), maxRaisers: 8 }
  assert.equal(pressShow(s), false)
  assert.equal(showBusy(s), false)
  run(s, env, 0, raiseFrom)
  assert.equal(s.phase, 'raise')
  assert.ok(showBusy(s))
  assert.equal(showHud(s).act, '举手')
  assert.ok(pressShow(s) && s.raised)
  assert.match(showHud(s).prompt, /举着/)
  run(s, env, raiseFrom, raiseTo + 0.05)
  assert.equal(s.who, 'player')
  assert.equal(s.slot, 7)
  assert.equal(showBusy(s), false)
})

test('选人：玩家举手必中；没举手从举手游客里挑；没人举手魔术师自抽', () => {
  assert.deepEqual(chooseVolunteer(true, 3, [0, 1, 2], seq(0)), { who: 'player', slot: 3 })
  const v = chooseVolunteer(false, 3, [35, 1], seq(0, 0.9))
  assert.equal(v.who, 'npc')
  assert.equal(v.slot, 1, '两位里挑离台近的')
  assert.deepEqual(chooseVolunteer(false, 3, [], seq(0)), { who: null, slot: -1 })
  assert.deepEqual(npcSlots(3, 1), [0, 2, 3])
  assert.equal(npcSlots(80, 0).length, rows * columns - 1)
  assert.deepEqual(pickRaisers([0, 2, 3], seq(0.1, 0.9, 0.2), 8), [0, 3])
  assert.deepEqual(pickRaisers([0, 2, 3], seq(0.9, 0.9, 0.9, 0.5), 8), [2], '有游客就至少一位举手')
  assert.equal(pickRaisers([0, 2, 3, 4], seq(0), 2).length, 2)
  assert.deepEqual(pickRaisers([], seq(0), 8), [])

  const s = createShow()
  run(s, { playerSlot: 0, npcs: [], rand: seq(0.6), maxRaisers: 8 }, 0, raiseTo + 0.1)
  assert.equal(s.who, null)
  assert.equal(s.phase, 'done')
  assert.equal(s.chosen, Math.floor(0.6 * cardCount))
  assert.equal(s.assisted, false)
})

test('上台走位：各座经本排、就近侧走道、台口正中台阶到台上站位，按弧长限速且不穿座椅、墙、台上道具', () => {
  for (let slot = 0; slot < rows * columns; slot++) {
    const pts = tripPath(slot)
    const c = chair(Math.floor(slot / columns), slot % columns)
    assert.deepEqual(pts[0], [c.x, c.y + 0.82, c.z])
    assert.deepEqual(pts.at(-1), spot)
    assert.ok(Math.abs(pathLength(pts) - tripLength(slot)) < 1e-9)
    const out = [0, 0, 0]
    for (let d = 0; d <= tripLength(slot); d += 0.02) {
      along(pts, d, out)
      const [x, y, z] = out
      assert.ok(x > -2.3 && x < 2.3, '墙内')
      // 台上（z < 台口）只能在台面高度；台口前到第一排之间只能在台阶列。
      if (z < stairs.front - 1e-6) assert.ok(y >= 0.49 + 1.6 - 1e-6 || (Math.abs(x - stairs.x) <= stairs.w / 2 + 0.11 && y >= 1.6 + stairs.step - 1e-6))
      // 座椅区：只走本排前沿（离椅面前沿 ≥ 0.1 m）或侧走道。
      for (let r = 0; r < rows; r++) {
        const k = chair(r, 0)
        const inRow = z > k.z - 0.24 && z < k.z + 0.29
        const own = r === Math.floor(slot / columns) && Math.abs(x - c.x) < 1e-6
        if (inRow && !own) assert.ok(Math.abs(x) >= 1.875 + 0.1, `slot ${slot} 穿过第 ${r} 排椅子 (${x.toFixed(2)}, ${z.toFixed(2)})`)
      }
      // 台上：只在台口幕柱内、帽前，不碰帽架和魔术师。
      if (z < stairs.front) {
        assert.ok(Math.abs(x) < 1.95 - 0.25 && z > stageZ + 0.6, `slot ${slot} 台上走出站位区 (${x.toFixed(2)}, ${z.toFixed(2)})`)
        assert.ok(Math.hypot(x - magician.x, z - magician.z) > 0.6)
      }
    }
    // 左两列走左走道、右两列走右走道，正中一列按排分两边。
    assert.ok(pts.some(p => Math.abs(p[0] - side(slot) * 2.15) < 1e-9))
  }
  assert.equal(new Set(Array.from({ length: rows * columns }, (_, s) => side(s))).size, 2)
  for (let i = 0; i < cardCount; i++) {
    const a = cards[i], b = cards[cardCount - 1 - i]
    assert.ok(Math.abs(a.x + b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9, '牌扇左右对称')
    assert.ok(Math.abs(a.x) + card.h / 2 < 1.95 && a.z < stageZ, '牌在台口幕内、帽后')
  }
  assert.equal(stairs.x, 0, '台阶在台口正中')
})

test('台上第一视角拉开：选牌、揭牌都同时框住全部牌、帽口和魔术师', () => {
  // 第一视角最窄按横屏手机算：水平视角 ≥ 74°，竖直视角约 38°。
  const deg = r => (r * 180) / Math.PI
  const frame = (target, pts) => {
    const [ex, ey, ez] = spot
    const yaw = Math.atan2(target.x - ex, target.z - ez)
    const pitch = Math.atan2(target.y - ey, Math.hypot(target.x - ex, target.z - ez))
    for (const [label, x, y, z] of pts) {
      let h = Math.atan2(x - ex, z - ez) - yaw
      h = Math.atan2(Math.sin(h), Math.cos(h))
      const v = Math.atan2(y - ey, Math.hypot(x - ex, z - ez)) - pitch
      assert.ok(Math.abs(deg(h)) < 35 && Math.abs(deg(v)) < 19, `${label} 出画 (水平 ${deg(h).toFixed(1)}°, 竖直 ${deg(v).toFixed(1)}°)`)
    }
  }
  const corners = cards.flatMap((c, i) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => {
    const lx = (sx * card.w) / 2, ly = (sy * card.h) / 2
    return [`牌${i}`, c.x + lx * Math.cos(c.roll) - ly * Math.sin(c.roll), c.y + lx * Math.sin(c.roll) + ly * Math.cos(c.roll), c.z]
  }))
  const mx = Math.sin(magician.yaw), mz = Math.cos(magician.yaw)
  // 桂林OL 成年男角色约 1.75 m，礼帽顶再高 0.15 m；举杖手在远离帽子一侧（局部 −x）前上方、眉高（magician.ts wave）。
  // 杖尖斜指悬球，横屏手机最窄视角下可以出画顶。
  const local = (lx, y, lz) => [magician.x + lx * mz + lz * mx, stageTop + y, magician.z - lx * mx + lz * mz]
  const conjurer = [['魔术师头', ...local(0, 1.62, 0)], ['魔术师礼帽顶', ...local(0, 1.9, 0)],
    ['魔术师左肩', ...local(-0.25, 1.42, 0)], ['魔术师右肩', ...local(0.25, 1.42, 0)], ['魔术师举杖手', ...local(-0.22, 1.78, 0.34)]]
  const hatMouth = [['帽口', hatCard.x, hatTop, hatCard.z]]
  for (let look = 0; look < cardCount; look++) {
    const c = cards[look], f = pickView.follow
    frame({ x: pickView.x + (c.x - pickView.x) * f, y: pickView.y + (c.y - pickView.y) * f, z: pickView.z + (c.z - pickView.z) * f }, [...corners, ...conjurer, ...hatMouth])
  }
  frame(revealView, [...conjurer, ...hatMouth, ['升起的牌顶', hatCard.x, hatCard.y1 + card.h / 2, hatCard.z]])
  // 比 P10 的 0.6 m 拉开一倍多。
  for (const c of cards) assert.ok(Math.hypot(c.x - spot[0], c.y - spot[1], c.z - spot[2]) > 1.4)
})

test('来回时序：最远的座位也在散场前坐回；台上按 F 换牌，停手定牌，帽里升起同一张', () => {
  let far = 0
  for (let s = 1; s < rows * columns; s++) if (tripLength(s) > tripLength(far)) far = s
  assert.equal(far, (rows - 1) * columns + 2, '最远是最后一排正中座')
  assert.ok(raiseTo + 2 * tripLength(far) / walkMps + holdSeconds + 1 < seatedEnd)
  for (const who of ['player', 'npc']) {
    const s = createShow()
    const env = { playerSlot: far, npcs: [0, 1, 2], rand: seq(0.95, 0.95, 0.95, 0.5, 0.2, 0.2, 0.5), maxRaisers: 8 }
    run(s, env, 0, raiseFrom)
    if (who === 'player') pressShow(s)
    let last = 0, max = 0, t0 = 0, pressed = false
    run(s, env, raiseFrom, seatedEnd, 1 / 60, t => {
      max = Math.max(max, Math.abs(s.d - last))
      last = s.d
      if (s.phase === 'pick' && !t0) t0 = t
      if (who === 'player' && s.phase === 'pick' && !pressed && t - t0 > 0.5) {
        assert.equal(showHud(s).act, '换牌')
        assert.ok(showBusy(s))
        assert.ok(pressShow(s) && pressShow(s))
        pressed = true
      }
    })
    assert.equal(s.who, who)
    assert.ok(max <= walkMps / 60 + 1e-9, '无瞬移')
    assert.ok(t0 > 0, '走到帽旁')
    assert.equal(s.phase, 'done')
    assert.equal(s.d, 0)
    assert.ok(s.chosen >= 0 && s.chosen < cardCount)
    if (who === 'player') assert.equal(s.chosen, 2 % cardCount)
    assert.equal(s.assisted, who === 'player')
    assert.equal(vanish(s), 0)
    assert.equal(rise(s), 1)
  }
})

test('来不及就提前收尾：迟迟不定牌也在回座时限前定下并往回走', () => {
  const slot = (rows - 1) * columns
  const s = createShow()
  const env = { playerSlot: slot, npcs: [], rand: seq(0.5), maxRaisers: 8 }
  run(s, env, 0, raiseFrom)
  pressShow(s)
  let left = 0
  run(s, env, raiseFrom, seatedEnd, 1 / 60, t => {
    if (s.phase === 'pick' && (t * 60) % 60 < 1) pressShow(s)
    if (s.phase === 'back' && !left) left = t
  })
  assert.ok(left > 0 && left <= backBy(slot) + 1 / 30)
  assert.ok(s.chosen >= 0)
  assert.equal(s.d, 0)
  assert.equal(s.phase, 'done')
})
