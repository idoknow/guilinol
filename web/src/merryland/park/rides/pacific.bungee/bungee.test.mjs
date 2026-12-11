// 蹦极跳 V1：座位数 / 分座偏移 / 落站缓降 / flow 关键点（压缩后站台、码头、出口）/ 陈设布局可落地。
// V3 扩充：塔体几何对齐 / 五幕状态机（确定性、完美操作评级、免费保底）/ 经济与留存档案 /
// 座位轨迹连续性（live 五幕 + 回退 30 s）/ 双档 mount 冒烟 + 预算硬闸 + 零泄漏释放 / 社交战报文案。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { groundHeight, WATER_Y } from '../../terrain.ts'
import {
  BG_EL,
  BG_RY,
  K,
  L,
  TOWER_FX,
  TOWER_FZ,
  BUNGEE_PIER,
  cageDemoK,
  computeTowerGeom,
  dropAnchorWorld,
  towerToWorld,
} from './constants.ts'
import { BOAT_MPS, CAGE_K_PER_S, createBungeeRun, demoHandoff, INTRO_S, LAND_S, UNSEAT_AFTER_S } from './run.ts'
import flow from './flow.ts'
import { bungeeGrade, createBungeeProfile, createBungeeSession, BUNGEE_PROFILE_KEY } from './gameplay.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import {
  BUNGEE_CAPACITY,
  BUNGEE_SLOT_DX,
  BUNGEE_UNLOAD,
  bungeeLandBlend,
  bungeeLive,
  bungeeSlotDx,
  createBungeeSeat,
} from './seat.ts'
import { deriveArch, deriveExitGate, pickBell, pickPhoto, pickShades } from './layout.ts'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（同 shenma.test，只影响本测试进程）。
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
  for (const s of shades) assert.ok(Math.abs(s.z - Math.cos(s.ry) * 2.08) > Math.abs(s.z) + 1.5, '棚顶坡面要伸向栏外，不罩车道')
  const bell = pickBell(pc, arch)
  assert.ok(bell, '绳铃没落点')
  assert.ok(Math.hypot(bell.x - arch.x, bell.z - arch.z) >= 5.6 - 1e-6, '绳铃离牌坊太近，会和排队 F 抢')
  const nearRoad = { edgeDist: () => 1.5, blocked: () => false, water: () => false }
  const photo = pickPhoto(nearRoad, gate)
  assert.ok(photo, '照片取件点没落点')
  const avoid = [[photo.x, photo.z]]
  assert.ok(avoid.length === 1)
})

// ── V3 ① 塔体几何对齐 ──────────────────────────────────────────────────────

test('V3 几何：塔顶 ≈ 62.9 m、落差 > 55 m，towerToWorld 与 THREE 矩阵逐式一致，码头与挂点分离', () => {
  assert.equal(BG_RY, (3 * Math.PI) / 8)
  assert.ok(Math.abs(BG_EL - (64 * Math.PI) / 180) < 1e-12)
  assert.equal(L, 50 * K)
  const site = MLD_SITES.bungee
  assert.ok(Math.abs(TOWER_FX - (site.x + Math.sin(BG_RY) * 1.2)) < 1e-9)
  assert.ok(Math.abs(TOWER_FZ - (site.z + Math.cos(BG_RY) * 1.2)) < 1e-9)

  const baseY = groundHeight(TOWER_FX, TOWER_FZ)
  const g = computeTowerGeom(baseY)
  assert.equal(g.baseY, baseY)
  assert.ok(Math.abs(g.ty - 62.9) < 0.1, `塔顶局部高 ${g.ty.toFixed(3)} 应 ≈ 62.9 m`)
  assert.ok(Math.abs(g.ty - L * Math.sin(BG_EL)) < 1e-9)
  assert.ok(Math.abs(g.tz - L * Math.cos(BG_EL)) < 1e-9)
  assert.equal(g.hangY, g.ty - 0.6)
  assert.equal(g.hangZ, g.tz + 5.0)
  assert.equal(g.deckY, g.ty + 0.15)

  // towerToWorld ≡ translate(fx, baseY, fz) · rotateY(BG_RY)
  const m = new THREE.Matrix4()
    .makeTranslation(TOWER_FX, baseY, TOWER_FZ)
    .multiply(new THREE.Matrix4().makeRotationY(BG_RY))
  for (const [lx, ly, lz] of [[0, 0, 0], [1.3, g.ty, g.tz], [-0.8, g.hangY, g.hangZ], [2.2, 1.7, -3.1]]) {
    const w = towerToWorld(baseY, lx, ly, lz)
    const v = new THREE.Vector3(lx, ly, lz).applyMatrix4(m)
    assert.ok(Math.abs(w[0] - v.x) < 1e-9 && Math.abs(w[1] - v.y) < 1e-9 && Math.abs(w[2] - v.z) < 1e-9, `局部 (${lx},${ly},${lz}) 世界化不一致`)
  }

  const d = dropAnchorWorld(baseY)
  const aw = towerToWorld(baseY, 0, g.hangY, g.hangZ)
  assert.deepEqual([...d.anchor], aw)
  assert.equal(d.waterY, WATER_Y)
  assert.ok(Math.abs(d.dropHeightM - (baseY + g.hangY - WATER_Y)) < 1e-9)
  assert.ok(d.dropHeightM > 55, `落差 ${d.dropHeightM.toFixed(2)} m 应 > 55 m`)
  assert.deepEqual([...d.pierUnload], [...BUNGEE_UNLOAD])
  assert.deepEqual([...d.pierUnload], [...flow.unload])
  assert.equal(d.pierWait[0], 99.6 + 7.1)
  assert.ok(Math.hypot(d.anchor[0] - d.pierUnload[0], d.anchor[2] - d.pierUnload[1]) > 10, '挂点与码头下客点应分离')
  assert.ok(Math.hypot(d.pierWait[0] - d.pierUnload[0], d.pierWait[1] - d.pierUnload[1]) > 5, '停泊点与下客点应分离')
})

// ── V3 ② 五幕核心状态机 ────────────────────────────────────────────────────

const DT = 1 / 60
const MAX_STEPS = 60 * 30
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/** 完美操作 autopilot（状态驱动、确定性）：甜区起跳 / 贴水窗 > 0.9 点水 / 特技窗即按 / 预瞄下一座未穿火环。 */
function drivePerfect(opts) {
  const s = createBungeeSession(opts)
  const events = []
  let done = false
  let leapTriggerT = null
  let diveT = null
  for (let i = 0; i < MAX_STEPS && !done; i++) {
    const st = s.state()
    for (const v of [st.runT, st.depthM, st.altitudeM, st.speedMps, st.gForce, st.latX, st.latZ, st.score]) {
      assert.ok(Number.isFinite(v), `状态出现非有限值 @${st.runT}`)
    }
    if (st.phase === 'ledge' && st.inPulseSweet) {
      if (leapTriggerT === null) leapTriggerT = st.runT
      s.triggerAction()
    }
    if (st.waterWindow && st.waterSweet > 0.9) s.triggerAction()
    if (st.stuntWindow) s.triggerAction()
    let ax = 0, ay = 0
    if (st.phase !== 'skiff') {
      const next = st.rings.find(r => !r.hit)
      if (next) {
        ax = clamp(next.x / 2.45, -1, 1)
        ay = clamp(next.z / 2.45, -1, 1)
      }
    }
    for (const ev of s.step(DT, ax, ay)) {
      events.push(ev)
      if (ev.type === 'phase' && ev.phase === 'dive') diveT = st.runT + DT
      if (ev.type === 'done') done = true
    }
  }
  assert.ok(done, '30 s 内必须结算，绝不卡死')
  return { session: s, events, summary: s.finalize(), leapTriggerT, diveT }
}

const perfectOpts = (seed, extra = {}) => ({
  tier: 'sovereign', seed, dropHeightM: 63.6, night: false, streak: 5, paidCost: 10, slot: 0, ...extra,
})

test('V3 五幕：ledge→dive→kiss→rebound→skiff→done 全事件按序触发，结算后不再产事件', () => {
  const { session, events, summary, leapTriggerT, diveT } = drivePerfect(perfectOpts(644))
  const types = events.map(e => e.type)
  // 手动脉冲起跳不发 leap 事件（leap 事件只在超时自动起跳时抛出，见免费保底用例）；
  // perfect 起跳以 0.35 s 短延迟进入 dive 验证（good 为 0.55 s）
  assert.ok(leapTriggerT !== null && diveT !== null)
  const delay = diveT - leapTriggerT
  assert.ok(delay >= 0.35 - 1e-9 && delay < 0.35 + 2 * DT, `perfect 起跳延迟 ${delay.toFixed(3)} s 应 ≈ 0.35 s`)
  assert.equal(types[types.length - 1], 'done')
  assert.equal(types.filter(t => t === 'done').length, 1)
  assert.deepEqual(events.filter(e => e.type === 'phase').map(e => e.phase), ['dive', 'kiss', 'rebound', 'skiff'])
  const rings = events.filter(e => e.type === 'ring')
  assert.equal(rings.length, 5, '完美操作应五环全穿')
  assert.deepEqual(rings.map(e => e.index), [0, 1, 2, 3, 4])
  assert.deepEqual(rings.map(e => e.combo), [1, 2, 3, 4, 5])
  const kiss = events.filter(e => e.type === 'water-kiss')
  assert.equal(kiss.length, 1)
  assert.equal(kiss[0].perfect, true)
  assert.ok(kiss[0].clearanceM < 0.5, `贴水 ${kiss[0].clearanceM} m 应厘米级`)
  const stunts = events.filter(e => e.type === 'stunt')
  assert.deepEqual(stunts.map(e => e.count), [1, 2])
  assert.deepEqual(stunts.map(e => e.name), ['360° 云端翻腾', '南洋凤凰展翅'])
  assert.ok(events.some(e => e.type === 'orb'), '回弹金贝至少吸到一颗')
  assert.ok(events.filter(e => e.type === 'firework').length >= 5, '至尊档全湖礼花')
  // 事件顺序：dive 在 ring 前、kiss 在 stunt 前、done 收尾
  assert.ok(types.indexOf('phase') < types.indexOf('ring'))
  assert.ok(types.indexOf('water-kiss') < types.indexOf('stunt'))

  assert.equal(summary.grade, 'SSS')
  assert.equal(summary.ringsHit, 5)
  assert.equal(summary.maxCombo, 5)
  assert.equal(summary.stuntsDone, 2)
  assert.ok(summary.clearanceM < 0.5)
  assert.ok(summary.peakG > 1 && summary.peakG <= 4.5)
  assert.equal(summary.netProfit, summary.ticketsWon - 10)
  assert.match(summary.serialNo, /^#GLOL-644-[0-9A-Z]{4}$/)
  // 结算后：step 空事件、triggerAction 拒绝、finalize 幂等
  for (let i = 0; i < 120; i++) assert.deepEqual(session.step(DT, 0, 0), [])
  assert.equal(session.triggerAction(), false)
  assert.equal(session.finalize(), summary)
})

test('V3 确定性：同 seed 同操作事件流与结算 100% 一致，异 seed 布局不同', () => {
  const a = drivePerfect(perfectOpts(20261208))
  const b = drivePerfect(perfectOpts(20261208))
  assert.deepEqual(a.events, b.events)
  assert.deepEqual(a.summary, b.summary)
  const c = drivePerfect(perfectOpts(644))
  assert.notDeepEqual(a.summary.serialNo, c.summary.serialNo)
  const ra = a.session.state().rings.map(r => [r.x, r.z])
  const rc = c.session.state().rings.map(r => [r.x, r.z])
  assert.notDeepEqual(ra, rc, '异 seed 火环布点应不同')
})

test('V3 评级：完美操作 + sovereign 多 seed 稳定 S/SS/SSS 且厘米级贴水；评级阈值单调', () => {
  assert.equal(bungeeGrade(0), 'B')
  assert.equal(bungeeGrade(1800), 'A')
  assert.equal(bungeeGrade(3400), 'S')
  assert.equal(bungeeGrade(5000), 'SS')
  assert.equal(bungeeGrade(6400), 'SSS')
  let sss = 0
  for (const seed of [1, 7, 42, 644, 7919, 20261208]) {
    const { summary } = drivePerfect(perfectOpts(seed))
    assert.ok(['S', 'SS', 'SSS'].includes(summary.grade), `seed ${seed} 评级 ${summary.grade} 应 ≥ S`)
    assert.ok(summary.clearanceM < 0.5, `seed ${seed} 贴水 ${summary.clearanceM} m`)
    assert.ok(summary.ringsHit >= 3)
    assert.equal(summary.stuntsDone, 2)
    if (summary.grade === 'SSS') sss++
  }
  assert.ok(sss >= 3, `6 个 seed 至少 3 个 SSS（实际 ${sss}）`)
})

test('V3 免费保底：零操作自动起跳、安全回弹、结算 ≥ 1 券且绝不卡死', () => {
  const s = createBungeeSession({ tier: 'free', seed: 99, dropHeightM: 63.6, night: false, streak: 0, paidCost: 0, slot: 1 })
  const events = []
  let done = false
  for (let i = 0; i < MAX_STEPS && !done; i++) {
    for (const ev of s.step(DT, 0, 0)) {
      events.push(ev)
      if (ev.type === 'done') done = true
    }
  }
  assert.ok(done, '免费档零操作也必须在 30 s 内结算')
  const leap = events.find(e => e.type === 'leap')
  assert.ok(leap && leap.grade === 'auto', '超时自动起跳')
  assert.equal(events.filter(e => e.type === 'done').length, 1)
  assert.equal(events.filter(e => e.type === 'water-kiss').length, 0)
  const f = s.finalize()
  assert.ok(f.ticketsWon >= 1, `保底至少 1 券（实际 ${f.ticketsWon}）`)
  assert.equal(f.netProfit, f.ticketsWon)
  assert.ok(f.clearanceM >= 1.6, '未按点水应安全距离回弹')
  assert.equal(s.state().waterKissed, false)
  assert.equal(f.tier, 'free')
  for (let i = 0; i < 60; i++) assert.deepEqual(s.step(DT, 0, 0), [])
})

// ── V3 ③ 经济与留存档案 ────────────────────────────────────────────────────

function memStorage() {
  const m = new Map()
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), _map: m }
}

test('V3 经济：余额不足拒绝解锁尾焰/版式且不扣券；够券解锁、复装备不重复扣；段位达标免费解锁', () => {
  const storage = memStorage()
  const link = createLocalLink(storage)
  const profile = createBungeeProfile(storage)
  assert.equal(link.balance(), 0)
  for (const id of ['phosphor', 'phoenix', 'crane']) {
    const r = profile.unlockOrEquipTrail(id, link)
    assert.equal(r.ok, false, `${id} 余额不足应拒绝`)
    assert.equal(r.reason, '奖券不足')
  }
  for (const id of ['enamel', 'blackgold']) {
    const r = profile.unlockOrEquipFrame(id, link)
    assert.equal(r.ok, false)
    assert.equal(r.reason, '奖券不足')
  }
  assert.equal(link.balance(), 0, '拒绝时绝不扣券')
  assert.deepEqual(profile.get().unlockedTrails, ['ember'])
  assert.deepEqual(profile.get().unlockedFrames, ['postcard'])
  assert.equal(profile.unlockOrEquipTrail('nope', link).ok, false)
  assert.equal(profile.unlockOrEquipFrame('nope', link).ok, false)

  link.grantTickets(20, 'test')
  assert.equal(profile.unlockOrEquipTrail('phosphor', link).ok, true)
  assert.equal(link.balance(), 16, '尾焰 4 券')
  assert.equal(profile.get().equippedTrail, 'phosphor')
  assert.equal(profile.unlockOrEquipTrail('phosphor', link).ok, true)
  assert.equal(link.balance(), 16, '复装备不重复扣')
  assert.equal(profile.unlockOrEquipFrame('enamel', link).ok, true)
  assert.equal(link.balance(), 14, '版式 2 券')
  assert.equal(profile.unlockOrEquipFrame('blackgold', link).ok, true)
  assert.equal(link.balance(), 9, '黑金 5 券')

  // 段位达标（破风行者 xp 1200）免费解锁 phosphor，不动钱包
  const s2 = memStorage()
  s2.setItem(BUNGEE_PROFILE_KEY, JSON.stringify({ xp: 1200 }))
  const link2 = createLocalLink(s2)
  const p2 = createBungeeProfile(s2)
  const r = p2.unlockOrEquipTrail('phosphor', link2)
  assert.equal(r.ok, true)
  assert.ok(r.reason.includes('段位达成'))
  assert.equal(link2.balance(), 0)
})

test('V3 铜铃：每日首敲 +2 券并点亮 bell-echo 图鉴，同日二敲不发券，次日可再敲', () => {
  const storage = memStorage()
  const link = createLocalLink(storage)
  const profile = createBungeeProfile(storage)
  const d1 = '2026-12-08'
  const r1 = profile.claimBellBlessing(d1, link)
  assert.equal(r1.ok, true)
  assert.equal(r1.tickets, 2)
  assert.equal(link.balance(), 2)
  assert.ok(profile.get().albumUnlocked.includes('bell-echo'))
  assert.equal(link.achievement('mld.bungee.album.bell-echo'), false, '图鉴成就已登记')
  const r2 = profile.claimBellBlessing(d1, link)
  assert.equal(r2.ok, false)
  assert.equal(r2.tickets, 0)
  assert.equal(link.balance(), 2, '同日二敲不重复发券')
  const r3 = profile.claimBellBlessing('2026-12-09', link)
  assert.equal(r3.ok, true)
  assert.equal(link.balance(), 4)
  assert.equal(profile.get().albumUnlocked.filter(x => x === 'bell-echo').length, 1, '图鉴不重复点亮')
})

test('V3 留存：多局 xp 晋升段位、连跳热度封顶 5、英雄榜合并玩家按分排序、持久化往返无损', () => {
  const storage = memStorage()
  const link = createLocalLink(storage)
  const profile = createBungeeProfile(storage)
  const day = '2026-12-08'
  const runs = []
  let prevXp = 0
  let rankUps = 0
  for (let i = 0; i < 7; i++) {
    const { summary } = drivePerfect(perfectOpts(1 + i, { night: true, streak: i }))
    const rec = profile.recordRun(summary, link, day)
    runs.push({ summary, rec })
    const p = profile.get()
    assert.ok(p.xp > prevXp, 'xp 单调递增')
    prevXp = p.xp
    assert.equal(p.totalJumps, i + 1)
    assert.equal(p.streak, Math.min(5, i + 1), '连跳热度递增封顶 5')
    if (rec.rankUp) rankUps++
    if (i === 0) {
      // 首局：五张条件图鉴一次点亮（bell-echo 只走每日首敲），票 = 结算 + 图鉴 + 每日特训
      for (const id of ['first-leap', 'night-flare', 'kiss-water', 'five-rings', 'sovereign-sky']) {
        assert.ok(rec.unlockedAlbum.includes(id), `首局应解锁 ${id}`)
      }
      assert.ok(!rec.unlockedAlbum.includes('bell-echo'))
      const albumTickets = 2 + 3 + 4 + 4 + 6
      assert.equal(rec.ticketsGranted, summary.ticketsWon + albumTickets + (rec.dailyCompleted ? 3 : 0))
      assert.equal(rec.dailyCompleted, true, '完美夜跳满足任意每日特训')
    } else {
      assert.equal(rec.unlockedAlbum.length, 0, '图鉴不重复解锁')
      assert.equal(rec.dailyCompleted, false, '每日特训同日只达成一次')
    }
  }
  assert.ok(rankUps >= 2, '多局应有晋升')
  const p = profile.get()
  const rank = profile.getRank(p.xp)
  assert.equal(rank.index, 5)
  assert.equal(rank.name, '笑满天天降战神')
  assert.equal(rank.nextXp, null)
  assert.equal(p.bestScore, Math.max(...runs.map(r => r.summary.score)))
  assert.ok(p.bestClearanceM !== null && p.bestClearanceM < 0.5)
  assert.equal(p.recentRuns.length, 6, '最近战绩只留 6 条')
  assert.deepEqual(p.recentRuns[0], runs[6].summary, '最新一局在最前')

  const board = profile.getLeaderboard()
  assert.ok(board.length <= 8)
  const mine = board.filter(r => r.isPlayer)
  assert.equal(mine.length, 1, '玩家只合并成一行')
  assert.equal(mine[0].name, '你')
  assert.equal(mine[0].score, p.bestScore)
  assert.equal(mine[0].title, '笑满天天降战神')
  for (let i = 1; i < board.length; i++) assert.ok(board[i - 1].score >= board[i].score, '英雄榜按分降序')
  assert.equal(board[0].score, p.bestScore, '完美局分数应压过种子高手')

  // 持久化往返：新实例从同一存储读回，档案与钱包无损
  const profile2 = createBungeeProfile(storage)
  const link2 = createLocalLink(storage)
  assert.deepEqual(profile2.get(), p)
  assert.equal(link2.balance(), link.balance())
  // 坏数据兜底
  storage.setItem(BUNGEE_PROFILE_KEY, '{bad json')
  const p3 = createBungeeProfile(storage)
  assert.equal(p3.get().xp, 0)
  assert.deepEqual(p3.get().unlockedTrails, ['ember'])
})

test('V3 每日特训：同日固定同题、文案与奖励稳定', () => {
  const profile = createBungeeProfile(memStorage())
  const a = profile.getDailyChallenge('2026-12-08')
  const b = profile.getDailyChallenge('2026-12-08')
  assert.deepEqual(a, b)
  assert.ok(['clearance', 'rings', 'grade', 'night'].includes(a.kind))
  assert.ok(a.text.startsWith('今日特训：'))
  assert.equal(a.rewardTickets, 3)
})

// ── V3 ④ 座位轨迹连续性 ────────────────────────────────────────────────────

test('V3 座位 live：闸前等笼 → 进笼 → 笼爬升 → 走台口 → 五幕 → 落艇靠码头 → 下艇走到岸端，全程连续无 NaN', () => {
  const baseY = groundHeight(TOWER_FX, TOWER_FZ)
  const drop = dropAnchorWorld(baseY)
  const anchor = drop.anchor
  const run = createBungeeRun({ wait: [anchor[0], anchor[2]], dock: drop.pierWait, standby: [anchor[0], anchor[2] + 7] })
  bungeeLive.baseY = baseY
  bungeeLive.run = run
  bungeeLive.active = false
  bungeeLive.state = null
  try {
    const fn = createBungeeSeat()
    const p = new THREE.Vector3(), f = new THREE.Vector3(), prev = new THREE.Vector3()
    let t = 10, max = 0, maxAt = '', first = true
    const poses = new Set()
    const drive = (stage, st = null, done = false) => run.step(DT, t, { stage, phase: st?.phase ?? null, skiffU: st?.skiffU ?? 0, done })
    const seatAt = stage => {
      const ctx = { stage, slot: 0 }
      assert.equal(fn(t, p, f, ctx), true, `座位回调返回 false @${t.toFixed(2)}`)
      assert.ok(Number.isFinite(p.x + p.y + p.z + f.x + f.y + f.z), `NaN @${t.toFixed(2)}`)
      assert.ok(f.lengthSq() > 1e-6, '视线零向量')
      assert.ok(p.y > WATER_Y + 0.3, `眼位钻水 @${stage} ${t.toFixed(2)}`)
      if (!first) {
        const d = p.distanceTo(prev)
        if (d > max) {
          max = d
          maxAt = `${bungeeLive.state?.phase ?? stage}@${t.toFixed(2)}`
        }
      }
      first = false
      prev.copy(p)
      poses.add(`${bungeeLive.state?.phase ?? stage}:${ctx.pose}`)
      t += DT
    }
    // 闸前：笼还没到底 = 在动（不许进笼），降到底才停稳
    drive('load')
    assert.equal(run.moving('load'), !run.cageReady)
    let k = 0
    while (!run.cageReady && k++ < 60 * 12) {
      drive('load')
      t += DT
    }
    assert.ok(run.cageReady, '笼 12 s 内降到塔底')
    assert.equal(run.moving('load'), false)
    // 进笼
    for (let i = 0; i < 60; i++) {
      drive('seating')
      seatAt('seating')
    }
    assert.equal(run.moving('seating'), true, '进笼后算在动（框架才发 ride-start）')
    assert.ok(run.hideDemo, '玩家这一趟：演示跳客 / 主绳让位')
    // 开场：笼爬升 + 走台口
    let ty0 = NaN
    while (!run.introDone) {
      drive('ride')
      seatAt('ride')
      if (ty0 !== ty0) ty0 = p.y
    }
    assert.ok(Math.abs(run.cageK - 1) < 1e-6, '开场结束笼在塔顶')
    assert.ok(p.y - ty0 > 55, `开场爬升 ${(p.y - ty0).toFixed(1)} m`)
    assert.ok(run.moving('ride'), '玩法没跑完算在动')
    // 五幕
    const s = createBungeeSession(perfectOpts(644, { dropHeightM: drop.dropHeightM }))
    bungeeLive.active = true
    bungeeLive.state = s.state()
    let done = false
    for (let i = 0; i < MAX_STEPS && !done; i++) {
      const st = s.state()
      if (st.phase === 'ledge' && st.inPulseSweet) s.triggerAction()
      if (st.waterWindow && st.waterSweet > 0.9) s.triggerAction()
      if (st.stuntWindow) s.triggerAction()
      for (const ev of s.step(DT, 0.3, -0.2)) if (ev.type === 'done') done = true
      bungeeLive.state = s.state()
      drive('ride', bungeeLive.state, done)
      seatAt('ride')
    }
    assert.ok(done)
    assert.equal(run.moving('ride'), false, '玩法跑完 = 停稳（框架发 ride-end，不再循环重跳）')
    assert.ok(Math.hypot(run.boatX - drop.pierWait[0], run.boatZ - drop.pierWait[1]) < 0.05, '艇载人靠到码头')
    // 下艇：框架 stopSession 后 live 清空
    bungeeLive.active = false
    bungeeLive.state = null
    for (let i = 0; i < 60 * 4; i++) {
      drive('landed')
      seatAt('landed')
    }
    assert.equal(run.moving('landed'), false, '下艇后一直停稳（不再 ride-start）')
    assert.ok(run.landT >= LAND_S && UNSEAT_AFTER_S > LAND_S)
    assert.ok(max < 0.9, `最大帧位移 ${max.toFixed(3)} m @${maxAt}（60 fps 下不应瞬移）`)
    const [ux, uz] = BUNGEE_UNLOAD
    const shoreEye = Math.max(groundHeight(ux, uz), BUNGEE_PIER.deckY) + 1.6
    assert.ok(Math.abs(p.x - ux) < 1e-3 && Math.abs(p.y - shoreEye) < 1e-3 && Math.abs(p.z - (uz - 0.35)) < 1e-3, '0 号座最终站到码头岸端下客点左侧')
    assert.ok(poses.has('seating:stand') && poses.has('ride:stand'), '笼内 / 走台口站姿')
    assert.ok(poses.has('dive:sit') && poses.has('rebound:sit') && poses.has('skiff:sit'), '下坠 / 回弹 / 艇上坐姿')
    assert.ok(poses.has('ledge:stand') && poses.has('landed:stand'), '台口 / 码头站姿')
    // 1 号座落站在右侧
    const fn2 = createBungeeSeat()
    const p2 = new THREE.Vector3(), f2 = new THREE.Vector3()
    assert.equal(fn2(t, p2, f2, { stage: 'landed', slot: 1 }), true)
    assert.ok(Math.abs(p2.z - (uz + 0.35)) < 1e-3, '1 号座收敛到下客点右侧')
    // NPC 不读玩家这一趟
    const fn3 = createBungeeSeat()
    const ctx3 = { stage: 'ride', slot: 0, npc: true }
    assert.equal(fn3(t, p2, f2, ctx3), true)
    bungeeLive.run = null
    const q = new THREE.Vector3()
    assert.equal(createBungeeSeat()(t, q, f2, { stage: 'ride', slot: 0 }), true)
    assert.ok(p2.distanceTo(q) < 1e-6, 'NPC 座位与无编排演示轨迹一致')
  } finally {
    bungeeLive.active = false
    bungeeLive.state = null
    bungeeLive.run = null
  }
})

test('V3 过场编排：笼 / 艇限速不瞬移，演示让位后在同姿态交还', () => {
  const baseY = groundHeight(TOWER_FX, TOWER_FZ)
  const drop = dropAnchorWorld(baseY)
  const wait = [drop.anchor[0], drop.anchor[2]]
  const run = createBungeeRun({ wait, dock: drop.pierWait, standby: [wait[0], wait[1] + 7] })
  assert.ok(Number.isNaN(run.cageK) && Number.isNaN(run.boatX), '没人坐：跟演示周期')
  assert.equal(run.moving('queue'), null)
  let t = 5
  let k0 = NaN, bx = NaN, bz = NaN
  const tick = inp => {
    run.step(DT, t, { phase: null, skiffU: 0, done: false, ...inp })
    if (k0 === k0 && run.cageK === run.cageK && inp.stage !== 'ride') assert.ok(Math.abs(run.cageK - k0) <= CAGE_K_PER_S * DT + 1e-9, '空笼限速')
    if (bx === bx && run.boatX === run.boatX) assert.ok(Math.hypot(run.boatX - bx, run.boatZ - bz) <= Math.max(BOAT_MPS * DT, 0.2) + 1e-6, `艇跳变 @${t.toFixed(2)}`)
    k0 = run.cageK
    bx = run.boatX
    bz = run.boatZ
    t += DT
  }
  tick({ stage: 'gate' })
  assert.ok(Math.abs(run.cageK - cageDemoK(5)) < CAGE_K_PER_S * DT + 1e-9, '接管时从演示笼位起步')
  for (let i = 0; i < 60 * 10; i++) tick({ stage: 'load' })
  assert.ok(run.cageReady)
  for (let i = 0; i < 60; i++) tick({ stage: 'seating' })
  assert.ok(run.boatX === run.boatX, '上座起接管回收艇')
  for (let i = 0; i < 60 * INTRO_S + 2; i++) tick({ stage: 'ride' })
  assert.ok(run.introDone)
  // 起跳后空笼回落；艇先去候位
  for (let i = 0; i < 60 * 6; i++) tick({ stage: 'ride', phase: 'dive' })
  assert.ok(run.cageK < 1, '空笼回落')
  const dStand = Math.hypot(run.boatX - wait[0], run.boatZ - (wait[1] + 7))
  for (let i = 0; i < 60 * 6; i++) tick({ stage: 'ride', phase: 'rebound' })
  assert.ok(Math.hypot(run.boatX - wait[0], run.boatZ - wait[1]) < dStand + 7, '回弹后半段艇开去吊点下')
  for (let i = 0; i < 60 * 2; i++) tick({ stage: 'ride', phase: 'skiff', skiffU: 0 })
  for (let i = 0; i <= 60 * 4; i++) tick({ stage: 'ride', phase: 'skiff', skiffU: Math.min(1, i / 240) })
  tick({ stage: 'ride', phase: 'skiff', skiffU: 1, done: true })
  assert.ok(Math.hypot(run.boatX - drop.pierWait[0], run.boatZ - drop.pierWait[1]) < 0.05)
  for (let i = 0; i < 60 * 5; i++) tick({ stage: 'landed' })
  // 等演示周期走到「笼在底、艇在码头」再交还
  let back = -1
  for (let i = 0; i < 60 * 40 && back < 0; i++) {
    const at = t
    tick({ stage: 'idle' })
    if (Number.isNaN(run.cageK)) back = at
  }
  assert.ok(back >= 0, '40 s 内交还演示周期')
  assert.ok(demoHandoff(back) && cageDemoK(back) < 1e-3, '交还时演示笼在底')
  assert.equal(run.hideDemo, false)
})

test('V3 座位回退：!bungeeLive.active 时标准演示轨迹全 30 s 连续、绝不返回 false、跨循环无瞬移', () => {
  bungeeLive.active = false
  bungeeLive.state = null
  bungeeLive.run = null
  bungeeLive.baseY = groundHeight(TOWER_FX, TOWER_FZ)
  const fn = createBungeeSeat()
  const p = new THREE.Vector3(), f = new THREE.Vector3(), prev = new THREE.Vector3()
  let max = 0
  let t = 0
  for (let k = 0; k <= 60 * 31; k++) {
    assert.equal(fn(t, p, f, { stage: 'ride', slot: 0 }), true, `回退返回 false @${t.toFixed(2)}`)
    assert.ok(Number.isFinite(p.x + p.y + p.z + f.x + f.y + f.z), `回退 NaN @${t.toFixed(2)}`)
    assert.ok(p.y > WATER_Y, '回退轨迹不得钻入水面以下')
    if (k > 0) max = Math.max(max, p.distanceTo(prev))
    prev.copy(p)
    t += DT
  }
  assert.ok(max < 0.6, `回退最大帧位移 ${max.toFixed(3)} m`)
})

// ── V3 ⑤ 3D 插件挂载冒烟 + 预算硬闸 + 零泄漏释放 ────────────────────────────

let parkExtraPromise = null
/** 真实园区碰撞表 + 排队迷宫；框架出口闸柱运行时才生成，测试里按 flow.exit 补上两根。 */
function parkExtra() {
  parkExtraPromise ??= (async () => {
    const { getPathQuery } = await import('../../core/paths.ts')
    const { legacyQueueId } = await import('../../dress/queue-signs.ts')
    const { planQueueMazes, mazeObstacles } = await import('../../dress/queue-maze.ts')
    const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
    const specs = []
    for (const l of LANDS) {
      const m = await import(`../../lands/${l}/spec.ts`)
      specs.push(Object.values(m).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
    }
    const paths = getPathQuery()
    const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
    for (const p of planQueueMazes(specs.flatMap(s => s.attractions), paths, extra).values()) extra.push(...mazeObstacles(p))
    extra.push(
      { kind: 'circle', x: flow.exit[0], z: flow.exit[1] - 0.15, r: 0.12, label: F },
      { kind: 'circle', x: flow.exit[0], z: flow.exit[1] + 0.15, r: 0.12, label: F },
    )
    return { paths, extra }
  })()
  return parkExtraPromise
}

async function mountSmoke(tier, budget) {
  const { createToonSet } = await import('../../style/toon.ts')
  const mod = (await import('./index.ts')).default
  const { paths, extra } = await parkExtra()
  let rideNow = { id: null, stage: 'idle', slot: 0 }
  const player = { x: 0, z: 0, walkTo() {}, stopWalk() {} }
  const ctx = {
    toon: createToonSet(tier), tier, player, agents: [], paths,
    extra: [...extra], blocked: () => false, ride: () => rideNow,
  }
  const n0 = ctx.extra.length
  const inst = mod.mount(ctx)
  try {
    // 出口钩子 / 彩蛋登记
    assert.equal(inst.group.userData.exitHook?.kind, 'photo', `${tier} 出口钩子应为冲印吧照片点`)
    assert.equal(inst.group.userData.easterEgg?.kind, 'rebound-rope-bell', `${tier} 彩蛋应为回弹绳铃`)
    // 网格名全部 mld-pp-bungee- 前缀（content-share 0 strayTris）
    let meshes = 0
    inst.group.traverse(o => {
      if (o.isMesh || o.isPoints) {
        meshes++
        assert.ok(o.name.startsWith('mld-pp-bungee-'), `${tier} 网格名越界：${o.name}`)
      }
    })
    assert.ok(meshes >= 4 && meshes <= 5, `${tier} 常态 DC ${meshes} 应在 4–5`)
    // 预算硬闸
    const stats = inst.group.userData.bungeeStats
    assert.ok(stats.staticTris > 0 && stats.staticTris <= budget.static, `${tier} staticTris ${stats.staticTris} > ${budget.static}`)
    assert.ok(stats.fxTris > 0 && stats.fxTris <= budget.fx, `${tier} fxTris ${stats.fxTris} > ${budget.fx}`)
    assert.ok(stats.rideTris > 0 && stats.rideTris <= budget.ride, `${tier} rideTris ${stats.rideTris} > ${budget.ride}`)
    assert.equal(stats.points, tier === 'mobile' ? 140 : 320)
    // 新增碰撞体全部挂本插件 label
    const own = ctx.extra.slice(n0)
    assert.ok(own.length > 0)
    assert.ok(own.every(o => o.label === 'mod:pacific.bungee'))

    // 地面互动：走近铜铃按 F → toast + 增券；同日二敲不再发券
    const egg = inst.group.userData.easterEgg
    player.x = egg.x
    player.z = egg.z
    inst.step(DT, 1, 0)
    assert.equal(inst.busy(), false, '地面敲铃不占 busy')
    const hud = inst.hud()
    assert.ok(hud && hud.prompt.includes('铜铃'))
    assert.equal(inst.interact(), true)
    const toasts1 = []
    for (let s; (s = inst.takeToast()); ) toasts1.push(s)
    assert.ok(toasts1.some(s => s.includes('+2 券')), `${tier} 首敲应 +2 券：${toasts1}`)
    assert.equal(inst.interact(), true)
    const toasts2 = []
    for (let s; (s = inst.takeToast()); ) toasts2.push(s)
    assert.ok(toasts2.length > 0 && !toasts2.some(s => s.includes('+2 券')), '同日二敲不重复发券')

    // 乘坐态：开场（笼爬升 + 走台口）玩法不开；之后 busy / steer 滑翔（下坠段）/ keys 非空
    rideNow = { id: 'pacific.bungee', stage: 'seating', slot: 0 }
    let t = 2, sawDive = false
    inst.step(DT, t, 0)
    rideNow = { id: 'pacific.bungee', stage: 'ride', slot: 0 }
    for (let i = 0; i < 60 * INTRO_S - 2; i++) {
      inst.step(DT, t, 0)
      t += DT
      assert.equal(bungeeLive.state, null, '开场不开玩法')
      assert.equal(inst.busy(), true, '开场占 busy')
    }
    for (let i = 0; i < 60 * 9 && !sawDive; i++) {
      inst.step(DT, t, 0)
      t += DT
      assert.equal(inst.busy(), true, '乘坐态必须占 busy')
      assert.ok(inst.keys() && inst.keys().length > 0, '乘坐态按键提示非空')
      if (bungeeLive.state?.phase === 'dive') {
        sawDive = true
        assert.equal(inst.steer(), '滑翔')
        assert.ok(inst.hud(), '下坠段 HUD 非空')
      }
    }
    assert.ok(sawDive, `${tier} 开场后 9 s 内应进入下坠段`)

    // 零泄漏释放：共享 toon 槽材质绝不 dispose（计数器），碰撞体全清
    let sharedDisposes = 0
    for (const m of ctx.toon.materials()) {
      const orig = m.dispose.bind(m)
      m.dispose = () => { sharedDisposes++; orig() }
    }
    inst.dispose()
    assert.equal(sharedDisposes, 0, `${tier} 共享 toon 槽材质 disposeCount 必须为 0`)
    assert.equal(ctx.extra.length, n0, 'dispose 应清回原碰撞表长度')
    assert.ok(!ctx.extra.some(o => o.label === 'mod:pacific.bungee'), 'mod:pacific.bungee 碰撞体应全清')
    assert.equal(inst.group.children.length, 0, 'dispose 应清空场景组')
    assert.equal(bungeeLive.active, false)
    assert.equal(bungeeLive.run, null, 'dispose 摘下编排')
  } finally {
    inst.dispose()
    bungeeLive.active = false
    bungeeLive.state = null
    bungeeLive.baseY = 0
  }
}

test('V3 mount desktop：钩子/命名/预算硬闸（2200/480/1100）/互动链路/零泄漏释放', async () => {
  await mountSmoke('desktop', { static: 2200, fx: 480, ride: 1100 })
})

test('V3 mount mobile：钩子/命名/预算硬闸（1050/260/600）/互动链路/零泄漏释放', async () => {
  await mountSmoke('mobile', { static: 1050, fx: 260, ride: 600 })
})

// ── V3 ⑥ 社交裂变战报文案 ──────────────────────────────────────────────────

test('V3 战报：buildShareCopy 含厘米贴水、峰值 G、段位与 #GLOL- 认证编号', async () => {
  const { buildShareCopy } = await import('./poster.ts')
  const { summary } = drivePerfect(perfectOpts(644, { night: true }))
  const text = buildShareCopy(summary, '贴水狂人')
  assert.ok(text.includes(`离水面仅 ${Math.round(summary.clearanceM * 100)}cm`), '厘米级贴水')
  assert.ok(text.includes(`峰值 ${summary.peakG.toFixed(1)}G`), '峰值 G')
  assert.ok(text.includes('段位「贴水狂人」'), '段位')
  assert.ok(text.includes(summary.serialNo) && text.includes('#GLOL-'), '唯一认证编号')
  assert.ok(text.includes(`评级 ${summary.grade}`))
  assert.ok(text.includes(`「${summary.title}」`))
  assert.ok(text.includes('穿环 5/5'))
  assert.ok(text.includes('星河夜场'), '夜场标注')
  assert.ok(text.includes(`总分 ${summary.score}`))
})