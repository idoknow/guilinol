// IDOK-644 V2 上下客框架黄金样本：没挂新字段（unseatPath / loadY）的 rider 逐帧位姿与改前（feat 07091a79）逐位一致。
// 小设施（无钩子、按 rideS）、大设施（ride-phase 停稳窗）、小设施钩子（卡丁车式 moving 表）各跑一趟全流程，
// 每帧 stage + 位姿（9 位小数）做 sha256；期望值由改前的 ride-flow.ts 跑同一脚本得出（RIDE_FLOW_GOLDEN_SRC 指向旧文件即可重算）。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { rideMoving } from '../life/ride-phase.ts'

const SRC = process.env.RIDE_FLOW_GOLDEN_SRC ?? './ride-flow.ts'
const { createRider, loadWindow } = await import(SRC)

const DT = 1 / 60
/** 同 ride-flow.test.mjs 的合成几何：牌坊 (0, 10) 朝 +z，队头 (0, 0)，上座点 (0, −5)，出口 (3, −5) → (3, 5) → (8, 5)，闸 (3, 3)。 */
const GEO = {
  queue: [[0, 0], [0, 4], [1.3, 4], [1.3, 8], [0, 8], [0, 10]],
  arch: { x: 0, z: 10, yaw: 0 },
  board: [[0, 0], [0, -5]],
  exitPath: [[3, -5], [3, 5], [8, 5]],
  exitGate: [3, 3],
}

function env(clock, moving) {
  return {
    moving: null,
    ground: (x, z) => 0.05 * x - 0.02 * z,
    seat(out, ctx) {
      const w = clock.t * 0.8 + ctx.slot
      out.x = Math.cos(w) * 2
      out.z = -8 + Math.sin(w) * 2
      out.y = 1.9 + 0.1 * Math.sin(ctx.rideT)
      out.yaw = w
      return true
    },
    _moving: moving,
  }
}

/** 跑一趟：hook(rider, t) 每帧先调（宿主放行）；返回逐帧哈希与事件序列。 */
function trace(opts, moving, admit, seconds = 400) {
  const clock = { t: 0 }
  const e = env(clock, moving)
  const evs = []
  const r = createRider(GEO, { ...opts, onEvent: ev => evs.push(ev) })
  r.join({ x: 0.4, y: 0, z: 12, yaw: 0.3 }, 1)
  const h = createHash('sha256')
  let frames = 0
  for (let i = 0; i < seconds / DT; i++) {
    clock.t += DT
    e.moving = moving(r, clock.t)
    admit(r, clock.t)
    r.step(DT, e)
    const p = r.pose
    h.update(`${r.stage}|${p.x.toFixed(9)}|${p.y.toFixed(9)}|${p.z.toFixed(9)}|${p.yaw.toFixed(9)}\n`)
    frames++
    if (r.stage === 'idle') break
  }
  return { hash: h.digest('hex').slice(0, 24), frames, evs: evs.join(',') }
}

const SCENES = {
  /** 小设施 NPC：无钩子，rideS 计时。 */
  small: () => trace({ rideS: 18, auto: true }, () => null, r => {
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(2)
  }),
  /** 小设施玩家：不按 F，10 s 自动上座、20 s 自动离座。 */
  player: () => trace({ rideS: 18 }, () => null, r => {
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(0)
  }),
  /** 大设施 NPC：海盗船停稳窗。 */
  big: () => trace({ rideS: 18, auto: true, walkMps: 1.3 }, (_r, t) => rideMoving('pirateShip', t), (r, t) => {
    if (r.stage === 'queue' && r.gap < 1e-6 && loadWindow('pirateShip', t).open) r.admit(3)
  }),
  /** 小设施钩子（卡丁车式）：上座 / 车上段按 20 s 周期前 12 s 在开，其余段不归钩子管。 */
  hook: () => trace({ rideS: 18, auto: true }, (r, t) => (['load', 'seating', 'ride', 'landed'].includes(r.stage) ? (t % 20 < 12 ? true : false) : null), r => {
    if (r.stage === 'queue' && r.gap < 1e-6) r.admit(1)
  }),
}

/** 改前 ride-flow.ts（feat 07091a79）跑出的值。 */
const EVS = 'enter-queue,gate-open,reach-load,seat,ride-start,ride-end,unseat,platform,exit-gate,released'
const GOLDEN = {
  small: { hash: '3d99b38a2e1a494f6d88511e', frames: 2629, evs: EVS },
  player: { hash: '79fe4b08fc1ab4d46576c508', frames: 4352, evs: EVS },
  big: { hash: 'c9a58e3a539fb35cf5caafee', frames: 5753, evs: EVS },
  hook: { hash: '07b0c253ef8b4dec03dadd42', frames: 2588, evs: EVS },
}

if (process.env.RIDE_FLOW_GOLDEN_PRINT) {
  const out = {}
  for (const [k, f] of Object.entries(SCENES)) out[k] = f()
  console.log(JSON.stringify(out, null, 2))
}

test('黄金样本：没挂新字段的 rider（小设施 / 玩家 / 大设施 / 钩子）逐帧位姿与改前一致', () => {
  for (const [k, f] of Object.entries(SCENES)) {
    const got = f()
    assert.equal(got.evs.split(',').at(-1), 'released', `${k} 没走完：${got.evs}`)
    assert.deepEqual(got, GOLDEN[k], `${k} 逐帧位姿与改前不一致`)
  }
})
