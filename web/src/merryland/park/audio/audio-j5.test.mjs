import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BGM_PATTERNS,
  bgmWeightsSmooth,
  createSequencer,
  crowdBedGain,
  distanceGain,
  nightBgmDb,
  pickVoices,
} from './mix.ts'

test('bgmWeightsSmooth: 权重和恒为 1 且单调趋近目标', () => {
  const sum = (w) => Object.values(w).reduce((a, b) => a + b, 0)

  // 缺键视为 0，从单片区切向另一片区
  let w = { gate: 1 }
  let prevGate = 1
  let prevPirate = 0
  for (let i = 0; i < 40; i++) {
    w = bgmWeightsSmooth(w, { pirate: 1 }, 0.25, 3)
    assert.ok(Math.abs(sum(w) - 1) < 1e-9, `第 ${i} 步权重和应为 1`)
    assert.ok(w.gate < prevGate, '旧片区权重应严格单调递减')
    assert.ok(w.pirate > prevPirate, '新片区权重应严格单调递增')
    prevGate = w.gate
    prevPirate = w.pirate
  }
  assert.ok(w.pirate > 0.95 && w.gate < 0.05)

  // 多片区目标同样保持和为 1 且单调
  let multi = bgmWeightsSmooth({}, { chinese: 0.3, western: 0.7 }, 0.1, 3)
  assert.ok(Math.abs(sum(multi) - 1) < 1e-9)
  assert.ok(Math.abs(multi.chinese - 0.3) < 1e-9)
  assert.ok(Math.abs(multi.western - 0.7) < 1e-9)

  let prevFairy = 0
  for (let i = 0; i < 20; i++) {
    multi = bgmWeightsSmooth(multi, { fairy: 0.6, western: 0.4 }, 0.2, 2)
    assert.ok(Math.abs(sum(multi) - 1) < 1e-9)
    assert.ok(multi.fairy > prevFairy)
    prevFairy = multi.fairy
  }
})

test('pickVoices: 半径内最近 8 个、nightOnly 过滤、稳定排序与 out 复用', () => {
  const sources = []
  for (let i = 0; i < 12; i++) {
    sources.push({
      id: `s-${String(i).padStart(2, '0')}`,
      kind: 'water',
      at: [i * 5, 0],
      radiusM: 50,
      gain: 0.8,
    })
  }
  // 添加同距离两个声源验证稳定字典序，及夜间声源与超半径声源
  sources.push(
    { id: 'tie-b', kind: 'bird', at: [0, 10], radiusM: 40, gain: 0.7 },
    { id: 'tie-a', kind: 'bird', at: [0, -10], radiusM: 40, gain: 0.7 },
    { id: 'owl-night', kind: 'insects', at: [1, 0], radiusM: 30, gain: 0.6, nightOnly: true },
    { id: 'far-out', kind: 'gong', at: [100, 0], radiusM: 50, gain: 0.9 },
  )

  const outBuf = ['stale']
  const dayPicked = pickVoices(sources, 0, 0, 0, 8, outBuf)
  assert.equal(dayPicked, outBuf, '传入 out 时应原地复写返回')
  assert.equal(dayPicked.length, 8)
  assert.ok(!dayPicked.includes('owl-night'), '白天应排除 nightOnly')
  assert.ok(!dayPicked.includes('far-out'), '超半径应排除')
  // dist=10 处共有 s-02 (10,0)、tie-a (0,-10)、tie-b (0,10)，按 id 排为 s-02 < tie-a < tie-b
  const idxS02 = dayPicked.indexOf('s-02')
  const idxTieA = dayPicked.indexOf('tie-a')
  const idxTieB = dayPicked.indexOf('tie-b')
  assert.ok(idxS02 >= 0 && idxTieA > idxS02 && idxTieB > idxTieA)

  const nightPicked = pickVoices(sources, 0, 0, 1, 8)
  assert.equal(nightPicked.length, 8)
  assert.equal(nightPicked[0], 's-00')
  assert.equal(nightPicked[1], 'owl-night', '夜晚应包含最近的 nightOnly 声源')
})

test('distanceGain: 单调非增且在 radiusM 处平滑归零', () => {
  const refM = 6
  const radiusM = 40
  assert.equal(distanceGain(0, refM, radiusM), 1)
  assert.equal(distanceGain(refM, refM, radiusM), 1)
  assert.equal(distanceGain(radiusM, refM, radiusM), 0)
  assert.equal(distanceGain(radiusM + 10, refM, radiusM), 0)

  let prev = 1
  for (let d = 0; d <= 50; d += 0.5) {
    const g = distanceGain(d, refM, radiusM)
    assert.ok(g >= 0 && g <= 1, `增益越界: d=${d}, g=${g}`)
    assert.ok(g <= prev + 1e-12, `应单调非增: d=${d}, g=${g}, prev=${prev}`)
    prev = g
  }
  // 贴近 radiusM 处斜率平缓，无突跳
  assert.ok(distanceGain(radiusM - 0.5, refM, radiusM) < 0.01)
})

test('crowdBedGain: 0 人为 0、60 人约 0.35 饱和、夜间减半', () => {
  assert.equal(crowdBedGain(0, 0), 0)
  const g60 = crowdBedGain(60, 0)
  assert.ok(g60 > 0.32 && g60 <= 0.35, `60 人增益应约 0.35，实际 ${g60}`)
  assert.ok(crowdBedGain(300, 0) <= 0.35)
  assert.ok(Math.abs(crowdBedGain(60, 1) - g60 * 0.5) < 1e-9)
})

test('createSequencer: 连续调度 10 s 每拍恰一次无重复无丢失，且同输入同输出', () => {
  const testPattern = {
    mood: 'march',
    bars: 1,
    beatsPerBar: 4,
    totalBeats: 4,
    events: [
      { beat: 0, note: 60, vel: 0.8, voice: 'brass', durBeats: 0.5 },
      { beat: 1, note: 64, vel: 0.8, voice: 'brass', durBeats: 0.5 },
      { beat: 2, note: 67, vel: 0.8, voice: 'brass', durBeats: 0.5 },
      { beat: 3, note: 72, vel: 0.8, voice: 'brass', durBeats: 0.5 },
    ],
  }

  // 120 BPM = 每拍 0.5 s，[0, 10) 内共 20 拍（含 t=10.0 为第 21 拍）
  const seqA = createSequencer(120, testPattern, 0)
  const seqB = createSequencer(120, testPattern, 0)
  const collectedA = []
  const collectedB = []

  // 用非整除帧步长连续推进到 9.9 s（窗口覆盖 [0, 10.0]）
  const dt = 0.037
  for (let t = 0; t <= 9.9; t += dt) {
    collectedA.push(...seqA.step(t, 0.1))
    collectedB.push(...seqB.step(t, 0.1))
  }
  collectedA.push(...seqA.step(9.9, 0.1))
  collectedB.push(...seqB.step(9.9, 0.1))

  assert.deepEqual(collectedA, collectedB, '相同输入应产出完全相同输出')
  assert.equal(collectedA.length, 21, '120 BPM 在 [0, 10.0] 应恰好 21 拍（0, 0.5, ..., 10.0）')

  for (let i = 0; i < collectedA.length; i++) {
    const ev = collectedA[i]
    const expectedTime = i * 0.5
    assert.ok(Math.abs(ev.time - expectedTime) < 1e-9, `第 ${i} 拍时刻错位: ${ev.time} vs ${expectedTime}`)
    if (i > 0) {
      assert.ok(ev.time > collectedA[i - 1].time, '不应出现重复或倒退拍')
    }
  }

  // 重复以相同或更早时间调用不应重复发声
  assert.deepEqual(seqA.step(9.9, 0.1), [])
  assert.deepEqual(seqA.step(5.0, 0.1), [])
})

test('BGM_PATTERNS 与 nightBgmDb: 覆盖全部 8 种 mood 且 MIDI 在 28-100', () => {
  assert.equal(nightBgmDb, -4)
  const expectedMoods = [
    'march',
    'pentatonic',
    'banjo',
    'music-box',
    'shanty',
    'island',
    'waltz',
    'guqin',
  ]

  assert.equal(Object.keys(BGM_PATTERNS).length, 8)
  for (const mood of expectedMoods) {
    const pat = BGM_PATTERNS[mood]
    assert.ok(pat, `缺少 mood: ${mood}`)
    assert.equal(pat.mood, mood)
    assert.ok(pat.bars >= 8 && pat.bars <= 16, `${mood} 小节数应在 8-16`)
    assert.equal(pat.totalBeats, pat.bars * pat.beatsPerBar)
    assert.ok(pat.events.length >= 24, `${mood} 音符数过少`)

    const voices = new Set()
    let prevBeat = -1
    for (const ev of pat.events) {
      assert.ok(ev.note >= 28 && ev.note <= 100, `${mood} MIDI 越界: ${ev.note}`)
      assert.ok(ev.beat >= 0 && ev.beat < pat.totalBeats, `${mood} 拍位越界: ${ev.beat}`)
      assert.ok(ev.beat >= prevBeat, `${mood} 事件未按 beat 排序`)
      assert.ok(ev.vel > 0 && ev.vel <= 1, `${mood} 力度越界: ${ev.vel}`)
      assert.ok(ev.durBeats > 0, `${mood} 时值必须为正`)
      voices.add(ev.voice)
      prevBeat = ev.beat
    }
    assert.ok(voices.has('bass'), `${mood} 应包含低音声部`)
    assert.ok(voices.size >= 2, `${mood} 应包含多声部编排`)
  }
})
