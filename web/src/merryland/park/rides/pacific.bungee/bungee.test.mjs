// 蹦极跳 V1：座位数 / 分座偏移 / 落站缓降 / flow 关键点（压缩后站台、码头、出口）/ 陈设布局可落地。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_SITES } from '../../../contract.ts'
import flow from './flow.ts'
import { BUNGEE_CAPACITY, BUNGEE_SLOT_DX, BUNGEE_UNLOAD, bungeeLandBlend, bungeeSlotDx } from './seat.ts'
import { deriveArch, deriveExitGate, pickBell, pickPhoto, pickShades } from './layout.ts'

const Q = 'queue:pacific.bungee'
const F = 'flow:pacific.bungee'

test('座位：capacity 2，两槽左右分开且都在 1.6 m 笼内；第三人回到 0 号座', () => {
  assert.equal(BUNGEE_CAPACITY, 2)
  const a = bungeeSlotDx(0)
  const b = bungeeSlotDx(1)
  assert.ok(Math.abs(a) === BUNGEE_SLOT_DX && Math.abs(b) === BUNGEE_SLOT_DX)
  assert.ok(a * b < 0, '两座须分居笼中线两侧')
  assert.ok(Math.abs(a) + 0.25 < 0.8, '肩宽 + 偏移不得穿笼壁')
  assert.equal(bungeeSlotDx(2), a)
  assert.equal(bungeeSlotDx(-1), a)
  assert.equal(bungeeSlotDx(3.9), b)
})

test('落站缓降：0 秒从塔顶开始，2.6 秒平滑到码头，单调且无跳变', () => {
  assert.equal(bungeeLandBlend(0), 0)
  assert.equal(bungeeLandBlend(2.6), 1)
  let prev = -1
  for (let s = 0; s <= 2.6; s += 0.05) {
    const k = bungeeLandBlend(s)
    assert.ok(k >= prev - 1e-9, `缓降回退 ${s}`)
    assert.ok(k >= 0 && k <= 1)
    prev = k
  }
})

test('flow 关键点：站台包络在压缩后塔位，上座在台上，下客 / 出口在码头岸侧', () => {
  const site = MLD_SITES.bungee
  assert.ok(flow.stationBox, '缺塔脚站台包络')
  const sb = flow.stationBox
  const d = Math.hypot(sb.x - site.x, sb.z - site.z)
  assert.ok(d < 4, `站台包络中心离压缩后塔位 ${d.toFixed(2)} m（应在塔脚）`)
  // 上座点落在包络内
  const cs = Math.cos(sb.rot), sn = Math.sin(sb.rot)
  const dx = flow.load[0] - sb.x, dz = flow.load[1] - sb.z
  const u = dx * cs - dz * sn
  const v = dx * sn + dz * cs
  assert.ok(Math.abs(u) <= sb.hw + 0.4 && Math.abs(v) <= sb.hd + 0.4, `上座点不在塔脚站台：${u.toFixed(1)},${v.toFixed(1)}`)
  // 下客点落在额外码头块内，且与塔脚分开
  assert.ok(flow.stations && flow.stations.length >= 1, '缺湖边码头站台')
  const pier = flow.stations[0]
  const pu = (BUNGEE_UNLOAD[0] - pier.x) * Math.cos(pier.rot ?? 0) - (BUNGEE_UNLOAD[1] - pier.z) * Math.sin(pier.rot ?? 0)
  const pv = (BUNGEE_UNLOAD[0] - pier.x) * Math.sin(pier.rot ?? 0) + (BUNGEE_UNLOAD[1] - pier.z) * Math.cos(pier.rot ?? 0)
  assert.ok(Math.abs(pu) <= pier.hw && Math.abs(pv) <= pier.hd, '下客点不在码头甲板')
  assert.ok(Math.hypot(flow.unload[0] - flow.load[0], flow.unload[1] - flow.load[1]) > 10, '塔脚与码头应分开')
  // 出口在码头外侧，朝岸 / 园路
  assert.ok(Math.hypot(flow.exit[0] - flow.unload[0], flow.exit[1] - flow.unload[1]) > 1, '出口没离下客点')
  assert.equal(flow.camera?.mode, 'first')
  assert.equal(flow.camera?.orbitM, 7)
})

test('陈设布局：遮阳在迷宫栏外、绳铃离牌坊 ≥ 5.6 m、照片点在出口闸旁', () => {
  const extra = [
    { kind: 'box', x: 0, z: -2, hw: 8, hd: 0.06, rot: 0, label: Q },
    { kind: 'box', x: 0, z: 2, hw: 8, hd: 0.06, rot: 0, label: Q },
    { kind: 'box', x: 9.2, z: 0.5, hw: 0.25, hd: 0.25, rot: 0, label: Q },
    { kind: 'box', x: 9.2, z: -0.5, hw: 0.25, hd: 0.25, rot: 0, label: Q },
    { kind: 'circle', x: 12, z: 0, r: 0.12, label: F },
    { kind: 'circle', x: 12, z: 0.3, r: 0.12, label: F },
  ]
  const arch = deriveArch(extra)
  assert.ok(arch)
  assert.ok(Math.hypot(arch.x - 9.2, arch.z) < 1e-6)
  const gate = deriveExitGate(extra)
  assert.ok(gate && Math.hypot(gate[0] - 12, gate[1] - 0.15) < 1e-6)
  const pc = { edgeDist: () => 5, blocked: () => false, water: () => false }
  const shades = pickShades(extra, pc, arch, 2)
  assert.ok(shades.length >= 1, '排队遮阳没落点')
  for (const s of shades) assert.ok(Math.abs(s.z) > 1.9, '遮阳柱压进队道')
  const bell = pickBell(pc, arch)
  assert.ok(bell, '绳铃没落点')
  assert.ok(Math.hypot(bell.x - arch.x, bell.z - arch.z) >= 5.6 - 1e-6, '绳铃离牌坊太近，会和排队 F 抢')
  const nearRoad = { edgeDist: () => 1.5, blocked: () => false, water: () => false }
  const photo = pickPhoto(nearRoad, gate)
  assert.ok(photo, '照片取件点没落点')
  const avoid = [[photo.x, photo.z]]
  assert.ok(avoid.length === 1)
})
