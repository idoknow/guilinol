// 12-10 晚 离场单列（life/platform.ts createExitFile + ride-flow exitLeft / setExitCap）：
// 同一班同时离座 → 沿出口通道排成一列（前后 ≥ 0.55 m），出口闸 1 m 闸道里最多 2 人；玩家插进人流、身后 NPC 让他、前面照走；联机真人同样排序。
// 三种离座模式都测：兜底直线（转马等没配走线的）、unseatPath 走线（过山车 / 陀螺等）、NPC 真走离座线 npcWalk（梦幻旅程 / 海盗船 / 秋千）。
import assert from 'node:assert/strict'
import test from 'node:test'
import {createRider} from '../play/ride-flow.ts'
import {EXIT_GAP_HUMAN_M, EXIT_GAP_M, EXIT_GATE_ZONE_M, createExitFile} from './platform.ts'

const ID = 'test.exit'
const DT = 1 / 30
const N = 12
const EXIT = [
  [0, 6],
  [0, 12],
  [0, 20],
]
const GATE = [0, 12]
const seatAt = slot => [-3.3 + (slot % 6) * 1.3, 2 + Math.floor(slot / 6) * 1.1]
const cache = new Map()
const once = (k, f) => {
  if (!cache.has(k)) cache.set(k, f())
  return cache.get(k)
}

function geoOf(mode) {
  const g = {
    queue: [
      [0, -8],
      [0, -2],
    ],
    arch: {x: 0, z: -8, yaw: 0},
    board: [
      [0, -2],
      [0, 0],
    ],
    exitPath: EXIT,
    exitGate: GATE,
  }
  if (mode === 'path') {
    g.unseatPath = slot => {
      const [x, z] = seatAt(slot)
      return once(`p${slot}`, () => [
        [x, z, 0],
        [x, 4.6],
        [0, 5.2],
      ])
    }
  }
  if (mode === 'walk') {
    g.npcWalk = {
      board: slot => {
        const [x, z] = seatAt(slot)
        return once(`b${slot}`, () => [
          [0, 0, 0],
          [x, z, 0],
        ])
      },
      unseat: slot => {
        const [x, z] = seatAt(slot)
        return once(`u${slot}`, () => [
          [x, z, 0],
          [x, 4.6, 0],
          [0, 6, 0],
        ])
      },
    }
  }
  return g
}

/** 一班 N 个 NPC（+ 可选玩家 = 第 0 位）同时离座，跑到全部出闸；返回出口通道最小前后间距、闸道最大同时人数、玩家前后最小间距等。 */
function runBatch(mode, {file = true, player = false} = {}) {
  cache.clear()
  const geo = geoOf(mode)
  const env = {
    seat(out, ctx) {
      const [x, z] = seatAt(ctx.slot)
      out.x = x
      out.y = 0.5
      out.z = z
      out.yaw = 0
      return true
    },
    moving: null,
    ground: () => 0,
    now: 0,
  }
  const riders = []
  for (let i = 0; i < N; i++) {
    const me = player && i === 0
    const r = createRider(
      geo,
      me ? {rideS: 30, free: true, queueWalk: true} : {rideS: 30, auto: true, walkMps: 1.4, exitLine: true},
    )
    r.join({x: 0, y: 0, z: -8, yaw: 0}, 0)
    assert.ok(r.admit(i))
    assert.ok(r.fastForward(env)) // gate → load
    assert.equal(r.stage, 'load')
    assert.ok(r.fastForward(env)) // load → seating
    riders.push(r)
  }
  for (let k = 0; k < 30 / DT && riders.some(r => r.stage !== 'ride'); k++)
    for (const r of riders) if (r.stage === 'seating') r.step(DT, env)
  assert.ok(
    riders.every(r => r.stage === 'ride'),
    '全班坐稳',
  )
  for (const r of riders) assert.ok(r.fastForward(env)) // ride → 同时离座
  assert.ok(riders.every(r => r.stage === 'unseating'))
  const ef = createExitFile()
  const map = new Map(riders.map((r, i) => [i, r]).filter(([i]) => !(player && i === 0)))
  const me = player ? riders[0] : null
  let minGap = Infinity
  let minMe = Infinity
  let maxGate = 0
  let released = 0
  let meDoneAt = NaN
  const gateLeft = 20 - 12
  for (let k = 0; k < 240 / DT; k++) {
    const t = k * DT
    env.now = t
    if (me && me.stage !== 'idle') {
      const cap = ef.player(ID, me.exitLeft, t)
      me.setExitCap(cap)
      me.setPace(me.exitLeft - cap > 3 ? 3.2 : 1.4)
    }
    if (file) ef.sync(ID, geo.exitPath, geo.exitGate, map, [], t)
    for (const r of riders) {
      if (r.stage === 'idle') continue
      r.step(DT, env)
      if (r.stage === 'idle') {
        released++
        if (r === me) meDoneAt = t
      }
    }
    const onExit = riders.filter(r => r.stage === 'exit').map(r => ({r, left: r.exitLeft}))
    onExit.sort((a, b) => a.left - b.left)
    for (let j = 1; j < onExit.length; j++) {
      const g = onExit[j].left - onExit[j - 1].left
      minGap = Math.min(minGap, g)
      if (onExit[j].r === me || onExit[j - 1].r === me) minMe = Math.min(minMe, g)
    }
    let atGate = 0
    for (const o of onExit) if (Math.abs(o.left - gateLeft) <= EXIT_GATE_ZONE_M) atGate++
    maxGate = Math.max(maxGate, atGate)
    if (released === N) break
  }
  return {minGap, minMe, maxGate, released, meDoneAt, mePose: me?.pose}
}

for (const mode of ['line', 'path', 'walk']) {
  test(`离场单列（${mode}）：同班同时离座 → 出口通道前后 ≥ 0.55 m、闸道最多 2 人、全部出闸`, () => {
    const on = runBatch(mode)
    const off = runBatch(mode, {file: false})
    assert.equal(on.released, N, '全部走出出口闸')
    assert.ok(on.minGap >= EXIT_GAP_M - 0.05, `出口通道最小前后间距 ${on.minGap.toFixed(2)} m`)
    assert.ok(on.maxGate <= 2, `闸道最大同时人数 ${on.maxGate}`)
    // 对照：不排单列时全班挤在闸口
    assert.ok(off.maxGate > on.maxGate, `对照 ${off.maxGate} 人 vs 单列 ${on.maxGate} 人`)
    console.log(
      `# exit-file ${mode}: 闸道最大同时 ${on.maxGate} 人（不排单列 ${off.maxGate} 人），出口最小间距 ${on.minGap.toFixed(2)} m（不排 ${off.minGap.toFixed(2)} m）`,
    )
  })
}

test('离场单列：玩家（F 排队）插进人流，前后都 ≥ 0.75 m，走完出口通道（出闸后）才交还', () => {
  for (const mode of ['line', 'path']) {
    const r = runBatch(mode, {player: true})
    assert.equal(r.released, N)
    assert.ok(r.minMe >= EXIT_GAP_HUMAN_M - 0.05, `${mode} 玩家前后最小间距 ${r.minMe.toFixed(2)} m`)
    assert.ok(Number.isFinite(r.meDoneAt))
    assert.ok(
      Math.hypot(r.mePose.x - EXIT[2][0], r.mePose.z - EXIT[2][1]) < 0.05,
      `${mode} 玩家交还时在出口通道终点（出闸外）`,
    )
  }
})

test('createExitFile：按离出口剩余米数排一列，真人前后间距 0.8 m，过期玩家 / 通道外真人不算', () => {
  const ef = createExitFile()
  const fake = (stage, exitLeft) => ({
    stage,
    exitLeft,
    cap: NaN,
    setExitCap(c) {
      this.cap = c
    },
  })
  const a = fake('exit', 4.3)
  const b = fake('exit', 3)
  const c = fake('unseating', 12)
  const d = fake('ride', NaN)
  const riders = new Map([
    [1, a],
    [2, b],
    [3, c],
    [4, d],
  ])
  const path = [
    [0, 0],
    [10, 0],
  ]
  const gate = [6, 0]
  // 闸在离出口 4 m 处，闸道 ±0.5 m：只有 a（4.3）在闸道里
  assert.equal(ef.sync(ID, path, gate, riders, [], 0), 1)
  assert.equal(b.cap, -Infinity, '最前面的不限')
  assert.equal(a.cap, 3 + EXIT_GAP_M)
  assert.equal(c.cap, 4.3 + EXIT_GAP_M)
  assert.ok(Number.isNaN(d.cap), '不在离场的不动')
  // 玩家（left 3.5）插在 b 与 a 之间：玩家停 b 身后 0.8 m，a 让玩家 0.8 m
  assert.equal(ef.player(ID, 3.5, 0.05), -Infinity)
  ef.sync(ID, path, gate, riders, [], 0.1)
  assert.equal(ef.player(ID, 3.5, 0.15), 3 + EXIT_GAP_HUMAN_M)
  assert.equal(a.cap, 3.5 + EXIT_GAP_HUMAN_M)
  assert.equal(c.cap, 4.3 + EXIT_GAP_M)
  // 玩家 0.5 s 没报 → 不算
  ef.sync(ID, path, gate, riders, [], 1)
  assert.equal(a.cap, 3 + EXIT_GAP_M)
  // 联机真人：通道里（离中线 0.5 m → left 8）排在 a 后、c 前；离通道 3 m 的不算
  ef.sync(
    ID,
    path,
    gate,
    riders,
    [
      {stage: 'exit', x: 2, z: 0.5},
      {stage: 'exit', x: 4, z: 3},
    ],
    2,
  )
  assert.equal(c.cap, 8 + EXIT_GAP_HUMAN_M)
  // 离座中、离出口口 1 m 的真人（left 10 + 1）排在还没起身走过来的 c（12）前面
  ef.sync(ID, path, gate, riders, [{stage: 'unseating', x: 0, z: 1}], 3)
  assert.equal(c.cap, 11 + EXIT_GAP_HUMAN_M)
})
