import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BGM_SCHEDULE_AHEAD_S,
  BGM_XFADE_S,
  FADE_IN_CURVE,
  FADE_OUT_CURVE,
  bgmLoopPosition,
  bgmLoopSpan,
  bgmResumeOffset,
  bgmXfadeS,
  pumpBgmLoop,
  startBgmLoop,
  stopBgmLoop,
} from './bgm-loop.ts'

function fakeParam() {
  return {
    value: 0,
    events: [],
    setValueAtTime(v, t) { this.events.push(['set', v, t]) },
    linearRampToValueAtTime(v, t) { this.events.push(['ramp', v, t]) },
    setValueCurveAtTime(c, t, d) { this.events.push(['curve', c, t, d]) },
    setTargetAtTime(v, t, k) { this.events.push(['target', v, t, k]) },
    cancelScheduledValues(t) { this.events.push(['cancel', t]) },
  }
}
function fakeCtx() {
  const nodes = []
  return {
    nodes,
    currentTime: 0,
    createGain() {
      const n = { kind: 'gain', gain: fakeParam(), connected: [], disconnected: false,
        connect(d) { this.connected.push(d); return d }, disconnect() { this.disconnected = true } }
      nodes.push(n)
      return n
    },
    createBufferSource() {
      const n = { kind: 'src', buffer: null, startArgs: null, stopArgs: [], disconnected: false, onended: null,
        connect(d) { return d }, disconnect() { this.disconnected = true },
        start(t, o) { this.startArgs = [t, o] }, stop(t) { this.stopArgs.push(t) } }
      nodes.push(n)
      return n
    },
  }
}
const srcs = (ac) => ac.nodes.filter((n) => n.kind === 'src')

test('bgmXfadeS: 默认 1.5 s，短曲收到 1/4，非法值为 0', () => {
  assert.equal(bgmXfadeS(64), BGM_XFADE_S)
  assert.equal(bgmXfadeS(4), 1)
  assert.equal(bgmXfadeS(0), 0)
  assert.equal(bgmXfadeS(NaN), 0)
})

test('bgmResumeOffset: 曲末 2 个淡化段内 / 非法值回曲头，其余原样续上', () => {
  assert.equal(bgmResumeOffset(20, 64), 20)
  assert.equal(bgmResumeOffset(64 + 20, 64), 20) // 取模
  assert.equal(bgmResumeOffset(63, 64), 0) // 离曲末不足 2*1.5+0.5
  assert.equal(bgmResumeOffset(-3, 64), 0)
  assert.equal(bgmResumeOffset(NaN, 64), 0)
  assert.equal(bgmResumeOffset(10, 0), 0)
})

test('等功率淡化曲线: 首尾 0/1，任意点 in²+out²=1', () => {
  assert.equal(FADE_IN_CURVE[0], 0)
  assert.ok(Math.abs(FADE_IN_CURVE.at(-1) - 1) < 1e-6)
  assert.ok(Math.abs(FADE_OUT_CURVE[0] - 1) < 1e-6)
  assert.ok(Math.abs(FADE_OUT_CURVE.at(-1)) < 1e-6)
  for (let i = 0; i < FADE_IN_CURVE.length; i++) {
    assert.ok(Math.abs(FADE_IN_CURVE[i] ** 2 + FADE_OUT_CURVE[i] ** 2 - 1) < 1e-5)
  }
})

test('startBgmLoop/pumpBgmLoop: 接缝处下一路提前 1.5 s 起，首尾重叠恰为交叉淡化段', () => {
  const ac = fakeCtx()
  const dest = { name: 'dest' }
  const buffer = { duration: 64 }
  const loop = startBgmLoop(ac, dest, buffer, 0, 10)
  assert.equal(loop.out.connected[0], dest)
  let s = srcs(ac)
  assert.equal(s.length, 1, '首段 + 5 s 内无接缝，只排一路')
  assert.deepEqual(s[0].startArgs, [10.03, 0])
  assert.ok(Math.abs(loop.nextStartCtx - (10.03 + 64 - BGM_XFADE_S)) < 1e-9)

  // 推进到接缝前 BGM_SCHEDULE_AHEAD_S 之内：补排第二路
  pumpBgmLoop(ac, loop, 10.03 + 64 - BGM_XFADE_S - BGM_SCHEDULE_AHEAD_S + 0.1)
  s = srcs(ac)
  assert.equal(s.length, 2)
  const seamStart = 10.03 + 64 - BGM_XFADE_S
  assert.ok(Math.abs(s[1].startArgs[0] - seamStart) < 1e-9)
  assert.equal(s[1].startArgs[1], 0)
  // 第一路 stop 在曲末（+ 0.05 余量）；两路重叠 = 1.5 s
  assert.ok(Math.abs(s[0].stopArgs[0] - (10.03 + 64 + 0.05)) < 1e-9)
  assert.ok(Math.abs((10.03 + 64) - seamStart - BGM_XFADE_S) < 1e-9)
  // 重复 pump 不重复排
  pumpBgmLoop(ac, loop, 10.03 + 64 - BGM_XFADE_S - BGM_SCHEDULE_AHEAD_S + 0.2)
  assert.equal(srcs(ac).length, 2)
})

test('startBgmLoop: 带续播位置、曲位与停排位置往返一致', () => {
  const ac = fakeCtx()
  const loop = startBgmLoop(ac, {}, { duration: 64 }, 20, 5)
  assert.equal(srcs(ac)[0].startArgs[1], 20)
  assert.ok(Math.abs(bgmLoopPosition(loop, 5.03 + 7) - 27) < 1e-9)
  assert.ok(Math.abs(bgmLoopPosition(loop, 4) - 20) < 1e-9, '尚未开始发声时取首段起点')
})

test('接缝后位置取新一路: 曲内位置回绕而不越界', () => {
  const ac = fakeCtx()
  const loop = startBgmLoop(ac, {}, { duration: 64 }, 0, 0)
  const seamStart = 0.03 + 64 - BGM_XFADE_S
  pumpBgmLoop(ac, loop, seamStart - 1)
  const p = bgmLoopPosition(loop, seamStart + 2)
  assert.ok(Math.abs(p - 2) < 1e-9, `接缝后 2 s 应在曲头 2 s，实际 ${p}`)
})

test('主线程长卡顿后补排: 起点不早于 now，且用短淡入', () => {
  const ac = fakeCtx()
  const loop = startBgmLoop(ac, {}, { duration: 64 }, 0, 0)
  const now = 200 // 远超过首段末尾
  pumpBgmLoop(ac, loop, now)
  const s = srcs(ac)
  const last = s.at(-1)
  assert.ok(last.startArgs[0] >= now)
  assert.equal(last.startArgs[1], 0)
})

test('stopBgmLoop: 出口淡出 + 所有 source 带 stop 时间，随后断开且不泄漏', async () => {
  const ac = fakeCtx()
  const loop = startBgmLoop(ac, {}, { duration: 64 }, 0, 0)
  pumpBgmLoop(ac, loop, 64 - BGM_XFADE_S - 1)
  assert.equal(srcs(ac).length, 2)
  stopBgmLoop(loop, 3)
  assert.equal(loop.segments.length, 0)
  for (const s of srcs(ac)) assert.ok(s.stopArgs.includes(3.3))
  assert.ok(loop.out.gain.events.some((e) => e[0] === 'target' && e[1] === 0))
  await new Promise((r) => setTimeout(r, 600))
  for (const n of ac.nodes) assert.equal(n.disconnected, true, '全部节点已断开')
  assert.equal(loop.out.disconnected, true)
})

test('bgmLoopSpan / 形状: 无缝曲 10 ms 交叠，裁首尾后续排从 head 起、到 end 止', () => {
  assert.deepEqual(bgmLoopSpan(64, { xfadeS: 0.01 }), { head: 0, end: 64, xfade: 0.01 })
  const s = bgmLoopSpan(138, { xfadeS: 1, headS: 1.1, tailS: 0.18 })
  assert.equal(s.head, 1.1)
  assert.ok(Math.abs(s.end - 137.82) < 1e-9)
  assert.equal(s.xfade, 1)
  // 裁剪上限：各最多 1/4 曲长；非法值按 0 / 默认
  assert.deepEqual(bgmLoopSpan(8, { headS: 5, tailS: -1, xfadeS: NaN }), { head: 2, end: 8, xfade: 1.5 })
  const ac = fakeCtx()
  const loop = startBgmLoop(ac, { name: 'dest' }, { duration: 64 }, 0, 10, { xfadeS: 0.01 })
  pumpBgmLoop(ac, loop, 10 + 64 - 4)
  const [a, b] = srcs(ac)
  assert.ok(b, '已排好下一路')
  // 第二路在第一段结束前 10 ms 起，节拍只错 10 ms（不再错 1.5 s）
  assert.ok(Math.abs(b.startArgs[0] - (a.startArgs[0] + 64 - 0.01)) < 1e-9)
  assert.equal(loop.xfade, 0.01)
  const ac2 = fakeCtx()
  const loop2 = startBgmLoop(ac2, { name: 'dest' }, { duration: 138 }, 0, 0, { xfadeS: 1, headS: 1.1, tailS: 0.18 })
  pumpBgmLoop(ac2, loop2, 133)
  const [c, d] = srcs(ac2)
  assert.equal(c.startArgs[1], 1.1, '首段跳过片头静音')
  assert.equal(d.startArgs[1], 1.1, '续排同样从 head 起')
  assert.ok(Math.abs(d.startArgs[0] - (c.startArgs[0] + (137.82 - 1.1) - 1)) < 1e-9)
})

test('bgmResumeOffset 带形状: 片头静音内 / 段末不足两段淡化回 head', () => {
  const sh = { xfadeS: 1, headS: 1.1, tailS: 0.18 }
  assert.equal(bgmResumeOffset(0.5, 138, sh), 1.1)
  assert.equal(bgmResumeOffset(50, 138, sh), 50)
  assert.equal(bgmResumeOffset(137, 138, sh), 1.1)
  assert.equal(bgmResumeOffset(NaN, 138, sh), 1.1)
})
