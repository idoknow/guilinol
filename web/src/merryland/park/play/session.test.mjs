// IDOK-644 R5 体验会话（park/play/session.ts）：集印 + 合影的每帧驱动、F 键与离园清零。零 THREE / DOM。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_STAMP_STORAGE_KEY } from '../core/types.ts'
import { CHINA_SPEC } from '../lands/china/spec.ts'
import { GATE_SPEC } from '../lands/gate/spec.ts'
import { STAMP_DWELL_S } from './stamps.ts'
import { createPlaySession } from './session.ts'

const SPECS = [GATE_SPEC, CHINA_SPEC]
const TOTAL = GATE_SPEC.stamps.length + CHINA_SPEC.stamps.length

function memStorage() {
  const m = new Map()
  return { map: m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }
}

/** 假玩家：只记位置、朝向与合影态。 */
function fakePlayer(x, z, yaw) {
  return {
    x,
    z,
    yaw,
    heading: yaw + Math.PI,
    photoActive: false,
    frame: null,
    enterPhoto(f) {
      this.photoActive = true
      this.frame = f
      this.yaw = f.yaw
      this.heading = f.heading
    },
    exitPhoto() {
      this.photoActive = false
    },
  }
}

/** 站在吉祥物假山印位、视线正对假山。 */
function atMascot() {
  const s = GATE_SPEC.stamps.find(q => q.id === 'gate.mascot')
  const lm = GATE_SPEC.landmarks.find(l => l.id === s.landmark)
  const yaw = Math.atan2(-(lm.site.x - s.at[0]), -(lm.site.z - s.at[1]))
  return fakePlayer(s.at[0], s.at[1], yaw)
}

test('盖章：驻留后返回印、计数 +1、写入 localStorage；同一枚不再盖', () => {
  const st = memStorage()
  const pl = atMascot()
  const s = createPlaySession({ specs: SPECS, player: pl, blocked: () => false, storage: st })
  assert.deepEqual(s.count(), { got: 0, total: TOTAL })
  assert.equal(s.step(STAMP_DWELL_S * 0.6), null)
  const hit = s.step(STAMP_DWELL_S * 0.6)
  assert.equal(hit?.id, 'gate.mascot')
  assert.equal(hit.name, 'AAAAA')
  // runtime 取走做 toast：只取一次
  assert.equal(s.takeStamp()?.id, 'gate.mascot')
  assert.equal(s.takeStamp(), null)
  assert.deepEqual(s.count(), { got: 1, total: TOTAL })
  assert.deepEqual(JSON.parse(st.map.get(MLD_STAMP_STORAGE_KEY)), ['gate.mascot'])
  assert.equal(s.step(1), null)
  // 重开园区：从存储读回计数
  const again = createPlaySession({ specs: SPECS, player: atMascot(), blocked: () => false, storage: st })
  assert.deepEqual(again.count(), { got: 1, total: TOTAL })
})

test('被接管（接驳 / 排队 / 乘坐）时不盖章、不给合影提示、F 不接', () => {
  let blocked = true
  const pl = atMascot()
  const s = createPlaySession({ specs: SPECS, player: pl, blocked: () => blocked, storage: memStorage() })
  assert.equal(s.step(5), null)
  assert.equal(s.hud(), null)
  assert.equal(s.interact(), false)
  blocked = false
  s.step(0)
  assert.equal(s.hud(), '合影')
})

test('合影：合影点内 F 进入（不盖章）、再 F 退出；被接管时自动退出；离园 reset 退出', () => {
  let blocked = false
  const pl = atMascot()
  const s = createPlaySession({ specs: SPECS, player: pl, blocked: () => blocked, storage: memStorage() })
  s.step(0)
  assert.equal(s.hud(), '合影')
  assert.equal(s.interact(), true)
  assert.equal(s.photo, true)
  assert.equal(pl.frame.free, false)
  assert.equal(s.hud(), '退出合影')
  // 合影中不盖章
  assert.equal(s.step(5), null)
  assert.equal(s.interact(), true)
  assert.equal(s.photo, false)
  // 被接管自动退出
  s.step(0)
  s.interact()
  blocked = true
  s.step(0)
  assert.equal(s.photo, false)
  // 离园
  blocked = false
  s.step(0)
  s.interact()
  s.reset()
  assert.equal(s.photo, false)
  assert.equal(s.hud(), null)
})

test('合影点外：无提示、F 不接', () => {
  const s = createPlaySession({ specs: SPECS, player: fakePlayer(1e4, 1e4, 0), blocked: () => false, storage: null })
  s.step(0)
  assert.equal(s.hud(), null)
  assert.equal(s.interact(), false)
})
