// IDOK-644 R5 合影模式（park/play/photo.ts）：合影点、入镜构图、受限环绕。零 THREE / DOM。
import assert from 'node:assert/strict'
import test from 'node:test'
import { CHINA_SPEC } from '../lands/china/spec.ts'
import { DREAM_SPEC } from '../lands/dream/spec.ts'
import { EUROPE_SPEC } from '../lands/europe/spec.ts'
import { GATE_SPEC } from '../lands/gate/spec.ts'
import { MANTUOLUO_SPEC } from '../lands/mantuoluo/spec.ts'
import { PACIFIC_SPEC } from '../lands/pacific/spec.ts'
import { PIRATE_SPEC } from '../lands/pirate/spec.ts'
import { WEST_SPEC } from '../lands/west/spec.ts'
import {
  PHOTO_BOOM,
  PHOTO_IDLE,
  PHOTO_PITCH,
  PHOTO_YAW_SPAN,
  clampPhotoOrbit,
  enterPhoto,
  photoEntry,
  photoSpotAt,
  photoSpots,
  wrapAngle,
} from './photo.ts'
import { stampPoints } from './stamps.ts'

const SPECS = [GATE_SPEC, CHINA_SPEC, WEST_SPEC, DREAM_SPEC, PIRATE_SPEC, PACIFIC_SPEC, EUROPE_SPEC, MANTUOLUO_SPEC]
const STAMPS = stampPoints(SPECS)
const SPOTS = photoSpots(SPECS, STAMPS)
const EPS = 1e-9

test('合影点：吉祥物假山、城门楼前、海盗船前都在且带背景地标；位置不重复', () => {
  const at = (x, z) => photoSpotAt(SPOTS, x, z)
  const mascot = STAMPS.find(p => p.spec.id === 'gate.mascot')
  const gate = STAMPS.find(p => p.spec.id === 'china.gate')
  const ship = STAMPS.find(p => p.spec.id === 'pirate.ship')
  for (const p of [mascot, gate, ship]) {
    const s = at(p.spec.at[0], p.spec.at[1])
    assert.ok(s, `${p.spec.id} 不是合影点`)
    assert.deepEqual(s.target, p.target, `${p.spec.id} 背景不是本印地标`)
  }
  // 带 mascot 的印位都是合影点
  for (const p of STAMPS.filter(q => q.spec.mascot)) assert.ok(at(p.spec.at[0], p.spec.at[1]), p.spec.id)
  for (let i = 0; i < SPOTS.length; i++) {
    for (let j = i + 1; j < SPOTS.length; j++) {
      const d = Math.hypot(SPOTS[i].at[0] - SPOTS[j].at[0], SPOTS[i].at[1] - SPOTS[j].at[1])
      assert.ok(d > 1, `${SPOTS[i].id} / ${SPOTS[j].id} 重叠`)
    }
  }
  assert.equal(new Set(SPOTS.map(s => s.id)).size, SPOTS.length)
  assert.equal(at(1e4, 1e4), null)
})

test('入镜：相机在人与地标连线反侧、看着人，地标在人身后；人面向镜头', () => {
  const spot = photoSpotAt(SPOTS, ...STAMPS.find(p => p.spec.id === 'china.gate').spec.at)
  const [px, pz] = spot.at
  const f = photoEntry(spot, px, pz, 1.234)
  assert.equal(f.free, false)
  assert.equal(f.pitch, PHOTO_PITCH.entry)
  assert.equal(f.boom, PHOTO_BOOM.entry)
  const lx = spot.target[0] - px
  const lz = spot.target[1] - pz
  const L = Math.hypot(lx, lz)
  // 视线 (−sin yaw, −cos yaw) 指向地标
  assert.ok(Math.abs(-Math.sin(f.yaw) - lx / L) < 1e-9 && Math.abs(-Math.cos(f.yaw) - lz / L) < 1e-9)
  // 相机吊臂 (sin yaw, cos yaw) 在地标反侧
  assert.ok(Math.sin(f.yaw) * lx + Math.cos(f.yaw) * lz < 0)
  // 身体 (sin h, cos h) 朝向相机
  assert.ok(Math.abs(Math.sin(f.heading) - Math.sin(f.yaw)) < EPS && Math.abs(Math.cos(f.heading) - Math.cos(f.yaw)) < EPS)
})

test('无背景地标：保留当前相机朝向，左右不限', () => {
  const f = photoEntry({ id: 'x', land: 'gate', at: [0, 0], radiusM: 6, target: null }, 0, 0, 0.7)
  assert.equal(f.free, true)
  assert.ok(Math.abs(f.yaw - 0.7) < EPS)
  const o = clampPhotoOrbit(f, { yaw: 0.7 + 2.5, pitch: 0, boom: 4 })
  assert.ok(Math.abs(o.yaw - wrapAngle(3.2)) < EPS)
})

test('受限环绕：左右夹在 ±70°（跨 ±π 也对），俯仰 / 吊臂夹在合影范围', () => {
  const f = { yaw: 3, pitch: 0.12, boom: 4.5, center: 3, heading: 3, free: false }
  const right = clampPhotoOrbit(f, { yaw: 3 + 2, pitch: 2, boom: 50 })
  assert.ok(Math.abs(wrapAngle(right.yaw - (3 + PHOTO_YAW_SPAN))) < EPS)
  assert.equal(right.pitch, PHOTO_PITCH.max)
  assert.equal(right.boom, PHOTO_BOOM.max)
  const left = clampPhotoOrbit(f, { yaw: 3 - 2, pitch: -2, boom: 0 })
  assert.ok(Math.abs(wrapAngle(left.yaw - (3 - PHOTO_YAW_SPAN))) < EPS)
  assert.equal(left.pitch, PHOTO_PITCH.min)
  assert.equal(left.boom, PHOTO_BOOM.min)
  // 跨 ±π：center 3、想要 −3（实际只偏 0.28 rad）不应被夹
  const across = clampPhotoOrbit(f, { yaw: -3, pitch: 0, boom: 4 })
  assert.ok(Math.abs(wrapAngle(across.yaw - -3)) < EPS)
  for (const a of [-7, -Math.PI, 0, Math.PI, 7]) {
    const w = wrapAngle(a)
    assert.ok(w > -Math.PI - EPS && w <= Math.PI + EPS)
  }
})

test('进入 / 退出：记住进入前相机以便还原；空闲态无帧', () => {
  assert.equal(PHOTO_IDLE.on, false)
  assert.equal(PHOTO_IDLE.frame, null)
  const spot = SPOTS[0]
  const st = enterPhoto(spot, spot.at[0], spot.at[1], { yaw: 0.4, pitch: -0.16, boom: 6.5 })
  assert.equal(st.on, true)
  assert.deepEqual(st.before, { yaw: 0.4, pitch: -0.16, boom: 6.5 })
  assert.equal(st.spot, spot)
})
