// 惊涛骇浪（pirate.storm，12-10 重做）回归单测：时钟 / 臂与座舱姿态 / 分座 / 上下座走线 / 玩家走位连续 / 踏杆不入台面。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

// 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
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

import * as THREE from 'three'

const C = await import('./clock.ts')
const R = await import('./rig.ts')
const S = await import('./seat.ts')
const {default: flow} = await import('./flow.ts')

const DEG = Math.PI / 180
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
const g = S.stormGeo()
const pose = S.stormPoseFn()
const deckY = g.y + R.STORM_DECK_Y
const m = new THREE.Matrix4()
const tmp = new THREE.Matrix4()

test('时钟：tau [52, 60) ∪ [0, 3) 停着可上下，[3, 52) 在开；转速只在 [8, 50) 非零', () => {
  for (let c = 0; c < 60; c += 0.25) {
    assert.equal(C.stormMoving(600 + c), c >= 3 && c < 52, `tau ${c}`)
    if (c < 8 || c >= 50) assert.equal(C.stormRpm(c), 0, `tau ${c} 应停转`)
    assert.ok(C.stormRpm(c) <= 9.5 + 1e-9)
  }
  assert.equal(C.stormRpm(30), 9.5)
  assert.equal(C.STORM_CYCLE, 60)
})

test('时钟：主盘转角 60 fps 逐帧连续；停站 tau 50 → 下一班 8 整段不动', () => {
  let prev = C.stormSpin(0)
  for (let i = 1; i <= 60 * 180; i++) {
    const s = C.stormSpin(i / 60)
    assert.ok(Math.abs(wrap(s - prev)) < 0.02, `t ${i / 60} 跳角 ${wrap(s - prev)}`)
    prev = s
  }
  for (const k of [0, 1, 5]) {
    const rest = C.stormSpin(k * 60 + 50)
    for (let c = 50; c < 68; c += 0.5) assert.ok(Math.abs(wrap(C.stormSpin(k * 60 + c) - rest)) < 1e-9, `k ${k} tau ${c}`)
  }
})

test('臂角：停站 = 上客位 −20°；满浪 8°–52° 起伏；全程逐帧连续', () => {
  for (let a = 0; a < 6; a++) {
    let prev = C.stormArm(0, a)
    for (let i = 1; i <= 60 * 60; i++) {
      const t = i / 60
      const c = C.stormTau(t)
      const ang = C.stormArm(t, a)
      assert.ok(Math.abs(ang - prev) < 0.02, `臂 ${a} t ${t} 跳 ${ang - prev}`)
      if (c < 8 || c >= 50) assert.ok(Math.abs(ang - C.STORM_LOAD) < 1e-9)
      if (c >= 21 && c < 42) assert.ok(ang >= 8 * DEG - 1e-9 && ang <= 52 * DEG + 1e-9, `臂 ${a} tau ${c} 角 ${ang / DEG}`)
      prev = ang
    }
  }
})

test('座舱摇摆：停站归零（只剩 0 外摆），满浪 |摇| ≤ 25° + 外摆，逐帧连续', () => {
  for (let a = 0; a < 6; a++) {
    let prev = C.stormRock(0, a)
    for (let i = 1; i <= 60 * 60; i++) {
      const t = i / 60
      const c = C.stormTau(t)
      const r = C.stormRock(t, a)
      assert.ok(Math.abs(r - prev) < 0.02, `舱 ${a} t ${t} 跳 ${r - prev}`)
      if (c < 8 || c >= 50) assert.ok(Math.abs(r) < 1e-9)
      assert.ok(Math.abs(r) <= 25 * DEG + C.stormSwingOut(t) + 1e-9)
      prev = r
    }
  }
})

test('姿态矩阵：臂端方位 = stormArmAz（x = sin、z = cos），座舱挂在臂端', () => {
  const p = new THREE.Vector3()
  for (const t of [0, 10, 25.3, 33, 47, 70.5]) {
    const spin = C.stormSpin(t)
    for (let a = 0; a < 6; a++) {
      pose(t, 1 + 6 + a, m)
      p.setFromMatrixPosition(m)
      const az = Math.atan2(p.x - g.x, p.z - g.z)
      assert.ok(Math.abs(wrap(az - R.stormArmAz(spin, a))) < 1e-6, `t ${t} 臂 ${a}`)
      const r = Math.hypot(p.x - g.x, p.z - g.z)
      const ang = C.stormArm(t, a)
      assert.ok(Math.abs(r - (C.STORM_HUB + C.STORM_ARM * Math.cos(ang))) < 1e-6)
      assert.ok(Math.abs(p.y - (g.y + C.STORM_HINGE + C.STORM_ARM * Math.sin(ang))) < 1e-6)
    }
  }
})

test('踏杆底全周期不入台面；停站时贴台面（≤ 0.15 m）好跨进去', () => {
  const foot = new THREE.Vector3()
  for (let i = 0; i <= 60 * 8; i++) {
    const t = 120 + i / 8
    const c = C.stormTau(t)
    for (let a = 0; a < 6; a++) {
      for (let ch = 0; ch < 4; ch++) {
        R.stormSeatMat(pose, t, a, ch, m, tmp)
        // 座位系 S：+z 骑手正前；踏杆在座位正前下方
        foot.set(0, R.STORM_FOOT.y - R.STORM_SEAT_TOP, R.STORM_FOOT.x - R.STORM_SEAT_X).applyMatrix4(m)
        assert.ok(foot.y > deckY - 1e-6, `t ${t} 舱 ${a} 座 ${ch} 踏杆入台 ${foot.y - deckY}`)
        if (c >= 52 || c < 8) assert.ok(foot.y - deckY < 0.15, `停站踏杆离台 ${foot.y - deckY}`)
      }
    }
  }
})

test('分座：同一窗 24 人 24 座不重复；slot 0–3 坐离上客闸最近那舱', () => {
  for (let k = 0; k < 12; k++) {
    const seen = new Set()
    const spin = S.stormRestSpin(k)
    for (let slot = 0; slot < 24; slot++) {
      const id = S.stormSlotSeat(k, slot)
      seen.add(`${id.arm}/${id.chair}`)
      if (slot < 4) {
        const az = R.stormArmAz(spin, id.arm)
        assert.ok(Math.abs(wrap(az - S.STORM_LOAD_AZ)) <= 30 * DEG + 1e-9, `k ${k} 首舱离闸 ${wrap(az - S.STORM_LOAD_AZ) / DEG}°`)
      }
    }
    assert.equal(seen.size, 24, `k ${k}`)
    assert.deepEqual(S.stormSlotSeat(k, 24), S.stormSlotSeat(k, 0))
  }
})

test('停站窗编号：上座 / 乘坐 / 落地都指向同一班座舱', () => {
  for (let k = 1; k < 6; k++) {
    const rest = S.stormRestT(k)
    for (let d = 0; d < 11; d += 0.5) assert.equal(S.stormBoardWindow(rest + d, 'seating'), k)
    for (let d = 11; d < 60; d += 0.5) assert.equal(S.stormBoardWindow(rest + d, 'ride'), k, `ride +${d}`)
    for (let d = 60; d < 66; d += 0.5) assert.equal(S.stormBoardWindow(rest + d, 'landed'), k, `landed +${d}`)
  }
})

test('上座走线：上客点 → 台沿走道（r 5.0，每点 ≤ 1.4 m）→ 本座正前；全程台面高', () => {
  for (const k of [2, 3, 7]) {
    for (let slot = 0; slot < 24; slot++) {
      const id = S.stormSlotSeat(k, slot)
      const path = S.stormBoardPath(id, k)
      assert.ok(Math.hypot(path[0][0] - flow.load[0], path[0][1] - flow.load[1]) < 1e-9)
      const eye = new THREE.Vector3()
      S.stormEyeAt(id, S.stormRestT(k), eye)
      const last = path[path.length - 1]
      assert.ok(Math.hypot(last[0] - eye.x, last[1] - eye.z) < 1e-6)
      for (let i = 1; i < path.length - 1; i++) {
        const r = Math.hypot(path[i][0] - g.x, path[i][1] - g.z)
        assert.ok(Math.abs(r - S.STORM_WALK_R) < 1e-6, `走道点半径 ${r}`)
        assert.ok(Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) < 1.4)
      }
      for (const p of path) assert.equal(p[2], R.STORM_DECK_Y)
    }
  }
})

test('离座走线：座位（下一班停稳位）→ 走道 → 0° 下客点；NPC 走线同窗同引用', () => {
  for (const k of [2, 5]) {
    for (let slot = 0; slot < 24; slot++) {
      const id = S.stormSlotSeat(k, slot)
      const line = S.stormUnseatLine(id, k)
      const eye = new THREE.Vector3()
      S.stormEyeAt(id, S.stormRestT(k + 1), eye)
      assert.ok(Math.hypot(line[0][0] - eye.x, line[0][1] - eye.z) < 1e-6)
      const end = line[line.length - 1]
      assert.ok(Math.hypot(end[0] - flow.unload[0], end[1] - flow.unload[1]) < 1e-9)
      const t = S.stormRestT(k + 1) + 1
      assert.deepEqual(S.stormUnseatPath(slot, t), line)
      const a = S.stormNpcWalk.unseat(slot, t)
      assert.equal(S.stormNpcWalk.unseat(slot, t + 0.5), a)
      assert.deepEqual(a, line)
    }
  }
  const t = S.stormRestT(4) + 2
  const b = S.stormNpcWalk.board(3, t)
  assert.equal(S.stormNpcWalk.board(3, t + 1), b)
  assert.notEqual(S.stormNpcWalk.board(3, t + 60), b)
  assert.equal(S.stormNpcWalk.board(Number.NaN, t), null)
})

test('NPC 关闸倒计时 left：停站给到关闸剩余秒数，开动中 0', () => {
  assert.equal(S.stormNpcWalk.left(60 * 3 + 52), 11)
  assert.equal(S.stormNpcWalk.left(60 * 3 + 1), 2)
  assert.equal(S.stormNpcWalk.left(60 * 3 + 20), 0)
})

test('玩家：上座走位到乘坐全程逐帧连续（< 0.3 m / 帧），走完正好贴座；视线单位长、不翻', () => {
  const live = new THREE.Vector3()
  for (const slot of [0, 5, 13, 23]) {
    const seat = S.stormSeat()
    const k = 4
    const t0 = S.stormRestT(k) + 1
    const eye = new THREE.Vector3()
    const fwd = new THREE.Vector3()
    let prev = null
    for (let i = 0; i <= 60 * 58; i++) {
      const t = t0 + i / 60
      const stage = t < S.stormRestT(k) + 11 ? 'seating' : t < S.stormRestT(k + 1) ? 'ride' : 'landed'
      assert.ok(seat(t, eye, fwd, {stage, slot, rideT: i / 60}))
      assert.ok(Number.isFinite(eye.x + eye.y + eye.z))
      assert.ok(Math.abs(fwd.length() - 1) < 1e-6)
      if (prev) assert.ok(eye.distanceTo(prev) < 0.3, `slot ${slot} t ${t} 跳 ${eye.distanceTo(prev)}`)
      if (stage === 'ride') {
        S.stormEyeAt(S.stormSlotSeat(k, slot), t, live)
        assert.ok(eye.distanceTo(live) < 1e-6, '坐上后眼位贴座')
      }
      prev = (prev ?? new THREE.Vector3()).copy(eye)
    }
  }
})

test('NPC 读座位直接给活座位（不走玩家走位）', () => {
  const seat = S.stormSeat()
  const e = new THREE.Vector3()
  const f = new THREE.Vector3()
  const want = new THREE.Vector3()
  const t = S.stormRestT(3) + 30
  seat(t, e, f, {stage: 'ride', slot: 9, rideT: 20, npc: true})
  S.stormEyeAt(S.stormSlotSeat(3, 9), t, want)
  assert.ok(e.distanceTo(want) < 1e-9)
})

test('视线 = 骑手正前：停站朝外（离心），满浪随臂起伏抬头低头', () => {
  const e = new THREE.Vector3()
  const f = new THREE.Vector3()
  for (let slot = 0; slot < 24; slot++) {
    const id = S.stormSlotSeat(2, slot)
    S.stormEyeAt(id, S.stormRestT(2) + 2, e, f)
    const out = new THREE.Vector3(e.x - g.x, 0, e.z - g.z).normalize()
    assert.ok(f.dot(out) > 0.95, `slot ${slot} 停站视线不朝外 ${f.dot(out)}`)
  }
  let lo = 1
  let hi = -1
  for (let c = 21; c < 42; c += 0.1) {
    S.stormEyeAt({arm: 0, chair: 1}, 120 + c, e, f)
    lo = Math.min(lo, f.y)
    hi = Math.max(hi, f.y)
  }
  assert.ok(hi - lo > 0.4, `满浪视线俯仰幅度太小 ${lo}..${hi}`)
})

test('flow：上客闸 34°、下客 0°、出口在南；环绕兜底角朝上客闸', () => {
  const az = Math.atan2(flow.load[0] - g.x, flow.load[1] - g.z)
  assert.ok(Math.abs(az - S.STORM_LOAD_AZ) < 0.5 * DEG)
  assert.ok(Math.abs(flow.unload[0] - g.x) < 0.05)
  assert.ok(flow.exit[1] > flow.unload[1])
  assert.equal(flow.loadY, R.STORM_DECK_Y)
  assert.equal(S.stormOrbitYaw(0, 10), S.STORM_LOAD_AZ)
  assert.equal(S.stormOrbitYaw(0, Number.NaN), null)
})
