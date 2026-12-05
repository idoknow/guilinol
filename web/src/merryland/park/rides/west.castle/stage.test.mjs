import assert from 'node:assert/strict'
import test from 'node:test'
import {
  along, backBy, card, cardCount, cards, chair, chooseVolunteer, columns, createShow, holdSeconds, npcSlots, pathLength, pickRaisers, pressShow,
  raiseFrom, raiseTo, rise, rows, seatedEnd, showBusy, showHud, spot, stairs, stepShow, tripLength, tripPath, vanish, walkMps,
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

test('上台走位：各座经本排、右侧走道、台阶到帽旁，按弧长限速且不穿座椅、墙和台左岩体', () => {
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
        if (inRow && !own) assert.ok(x >= 1.875 + 0.1, `slot ${slot} 穿过第 ${r} 排椅子 (${x.toFixed(2)}, ${z.toFixed(2)})`)
      }
      // 台左地标岩体（x < -0.4、z < -4.3）整段不进。
      if (z < -4.3) assert.ok(x > 0, `slot ${slot} 走进台左岩体 (${x.toFixed(2)}, ${z.toFixed(2)})`)
    }
  }
  for (const c of cards) assert.ok(c.x - card.w / 2 > 0 && c.x + card.w / 2 < 1.36, '牌架在帽右、幕柱左')
})

test('来回时序：最远的座位也在散场前坐回；台上按 F 换牌，停手定牌，帽里升起同一张', () => {
  let far = 0
  for (let s = 1; s < rows * columns; s++) if (tripLength(s) > tripLength(far)) far = s
  assert.equal(far, (rows - 1) * columns, '最远是最后一排最左座')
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
