import test from 'node:test'
import assert from 'node:assert/strict'
import {existingCityAudio, prepareCityAudioDuringLoad} from '../city-audio.ts'
import {RIDE_SOUND_EVENT, VOLUME_EVENT, setMasterVolume, setRideSoundMuted} from '../walk/ride-sound-pref.ts'
import {AMBIENT_MOBILE_VOLUME_RATIO, loadAmbientPrefs} from '../ui/prefs.ts'
import {createAmbientEngine} from './engine.ts'
import {createFullAmbientEngine} from './index.ts'
import {computeAmbientTargets, EMPTY_AMBIENT_SAMPLE} from './mixer.ts'
import {createWorldAmbientSampler, detectEnclosure, detectFootstepSurface, inSevenStarPark, sampleNatureProximity, sampleTrafficMetrics} from './world-sampler.ts'

function installFakeBrowserEnv({mobile = false} = {}) {
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevLocalStorage = globalThis.localStorage
  const prevMatchMedia = globalThis.matchMedia

  const storage = new Map()
  const winTarget = new EventTarget()
  const docTarget = new EventTarget()
  let hidden = false
  let createdContextCount = 0

  class FakeParam {
    constructor(val = 0) {
      this.value = val
      this.events = []
    }
    setValueAtTime(v, t = 0) {
      this.value = v
      this.events.push(['set', v, t])
    }
    linearRampToValueAtTime(v, t = 0) {
      this.value = v
      this.events.push(['linear', v, t])
    }
    exponentialRampToValueAtTime(v, t = 0) {
      this.value = v
      this.events.push(['exp', v, t])
    }
    setTargetAtTime(v, t = 0, tau = 0.05) {
      this.value = v
      this.events.push(['target', v, t, tau])
    }
    cancelScheduledValues(t = 0) {
      this.events.push(['cancel', t])
    }
  }

  class FakeNode {
    connect(dest) {
      return dest ?? this
    }
    disconnect() {}
  }

  class FakeGain extends FakeNode {
    constructor() {
      super()
      this.gain = new FakeParam(1)
    }
  }

  class FakeOsc extends FakeNode {
    constructor() {
      super()
      this.type = 'sine'
      this.frequency = new FakeParam(440)
      this.onended = null
    }
    start() {}
    stop() {
      this.onended?.()
    }
  }

  class FakeBufSrc extends FakeNode {
    constructor() {
      super()
      this.buffer = null
      this.loop = false
      this.onended = null
    }
    start() {}
    stop() {
      this.onended?.()
    }
  }

  class FakeFilter extends FakeNode {
    constructor() {
      super()
      this.type = 'lowpass'
      this.frequency = new FakeParam(1000)
      this.Q = new FakeParam(1)
    }
  }

  class FakeComp extends FakeNode {
    constructor() {
      super()
      this.threshold = new FakeParam(-14)
      this.knee = new FakeParam(14)
      this.ratio = new FakeParam(6)
      this.attack = new FakeParam(0.002)
      this.release = new FakeParam(0.12)
    }
  }

  class FakeWaveShaper extends FakeNode {
    constructor() {
      super()
      this.curve = null
      this.oversample = 'none'
    }
  }

  class FakeAudioContext {
    constructor() {
      createdContextCount++
      this.state = 'suspended'
      this.sampleRate = 44100
      this.currentTime = 0
      this.destination = new FakeNode()
      this.suspendCalls = 0
      this.resumeCalls = 0
    }
    suspend() {
      this.suspendCalls++
      this.state = 'suspended'
      return Promise.resolve()
    }
    resume() {
      this.resumeCalls++
      this.state = 'running'
      return Promise.resolve()
    }
    close() {
      this.state = 'closed'
      return Promise.resolve()
    }
    createGain() {
      return new FakeGain()
    }
    createOscillator() {
      return new FakeOsc()
    }
    createBufferSource() {
      return new FakeBufSrc()
    }
    createBiquadFilter() {
      return new FakeFilter()
    }
    createDynamicsCompressor() {
      return new FakeComp()
    }
    createWaveShaper() {
      return new FakeWaveShaper()
    }
    createBuffer(channels, length) {
      const data = new Float32Array(length)
      return {
        numberOfChannels: channels,
        length,
        duration: length / this.sampleRate,
        getChannelData: () => data,
      }
    }
  }

  const fakeLocalStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
    clear: () => storage.clear(),
  }

  const fakeMatchMedia = query => ({
    matches: mobile ? query.includes('coarse') : query.includes('fine'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })

  globalThis.localStorage = fakeLocalStorage
  globalThis.matchMedia = fakeMatchMedia
  globalThis.window = {
    AudioContext: FakeAudioContext,
    localStorage: fakeLocalStorage,
    matchMedia: fakeMatchMedia,
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
    dispatchEvent: winTarget.dispatchEvent.bind(winTarget),
  }
  globalThis.document = {
    get hidden() {
      return hidden
    },
    addEventListener: docTarget.addEventListener.bind(docTarget),
    removeEventListener: docTarget.removeEventListener.bind(docTarget),
    dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
  }

  return {
    winTarget,
    docTarget,
    getCreatedContextCount: () => createdContextCount,
    setHidden: v => {
      hidden = Boolean(v)
    },
    restore() {
      globalThis.window = prevWindow
      globalThis.document = prevDocument
      globalThis.localStorage = prevLocalStorage
      globalThis.matchMedia = prevMatchMedia
    },
  }
}

test('复用 city-audio 共享 AudioContext（绝不新建）、首次交互前静默且主音量/静音/后台挂起联动正确', async t => {
  const env = installFakeBrowserEnv({mobile: false})
  t.after(() => env.restore())

  await prepareCityAudioDuringLoad()
  const sharedBefore = existingCityAudio()
  assert.ok(sharedBefore, 'prepareCityAudioDuringLoad 应创建共享 AudioContext')
  const countAfterPrepare = env.getCreatedContextCount()

  let masterVol = 0.8
  let muted = false
  let ambOn = true
  let ambVol = 0.5
  const engine = createAmbientEngine({
    getMasterVolume: () => masterVol,
    isMuted: () => muted,
    isAmbientEnabled: () => ambOn,
    getAmbientVolume: () => ambVol,
  })
  t.after(() => engine.dispose())

  // 首次交互前：即使持续 tick，也不建立发声图、不 resume、输出增益全 0
  const streetSample = {...EMPTY_AMBIENT_SAMPLE, pedestrianDensity: 0.9, urbanFactor: 1, trafficIntensity: 0.8}
  for (let i = 0; i < 60; i++) engine.tick(0.05, streetSample)
  let probe = engine.getProbe()
  assert.equal(probe.interacted, false)
  assert.equal(probe.graphReady, false)
  assert.equal(probe.busGain, 0)
  assert.equal(probe.currentGains.street, 0)
  assert.equal(probe.currentGains.traffic, 0)
  assert.equal(env.getCreatedContextCount(), countAfterPrepare, '严禁另起 new AudioContext()')

  // 首次用户交互解锁
  env.winTarget.dispatchEvent(new Event('pointerdown'))
  await new Promise(r => setTimeout(r, 0))
  engine.tick(0.05, streetSample)
  probe = engine.getProbe()
  assert.equal(probe.interacted, true)
  assert.equal(probe.graphReady, true)
  assert.equal(env.getCreatedContextCount(), countAfterPrepare, '解锁后也不得新建 AudioContext')
  assert.ok(Math.abs(probe.busGain - 0.4) < 1e-6, `busGain 应等于 master(0.8)*ambient(0.5)=0.4, got ${probe.busGain}`)
  assert.ok(probe.activeVoices <= 24, `活跃 voice 数应 <= 24, got ${probe.activeVoices}`)

  // 主静音 -> 全部输出为 0
  muted = true
  setRideSoundMuted(true)
  env.winTarget.dispatchEvent(new CustomEvent(RIDE_SOUND_EVENT, {detail: true}))
  engine.tick(0.05, streetSample)
  probe = engine.getProbe()
  assert.equal(probe.busGain, 0)
  assert.equal(probe.currentGains.street, 0)
  assert.equal(probe.currentGains.traffic, 0)

  // 解除静音但主音量为 0 -> 仍为 0
  muted = false
  masterVol = 0
  setRideSoundMuted(false)
  setMasterVolume(0)
  env.winTarget.dispatchEvent(new Event(VOLUME_EVENT))
  engine.tick(0.05, streetSample)
  assert.equal(engine.getProbe().busGain, 0)

  // 恢复主音量，关闭环境声开关 -> 仍为 0
  masterVol = 1
  ambOn = false
  engine.syncPrefs()
  assert.equal(engine.getProbe().busGain, 0)

  // 重开环境声，切后台标签页 -> 挂起 shared AudioContext 且增益归 0；回来后恢复
  ambOn = true
  engine.syncPrefs()
  assert.ok(engine.getProbe().busGain > 0)
  const suspendBefore = sharedBefore.suspendCalls
  env.setHidden(true)
  env.docTarget.dispatchEvent(new Event('visibilitychange'))
  assert.equal(engine.getProbe().busGain, 0)
  assert.equal(sharedBefore.suspendCalls, suspendBefore + 1)

  const resumeBefore = sharedBefore.resumeCalls
  env.setHidden(false)
  env.docTarget.dispatchEvent(new Event('visibilitychange'))
  await new Promise(r => setTimeout(r, 0))
  assert.equal(sharedBefore.resumeCalls, resumeBefore + 1)
  assert.ok(engine.getProbe().busGain > 0)
})

test('各层淡入淡出过渡时长 >= 1.5s 且雨天压低鸟鸣、手机默认环境音量为桌面 60%', async t => {
  const mobileEnv = installFakeBrowserEnv({mobile: true})
  t.after(() => mobileEnv.restore())

  await prepareCityAudioDuringLoad()

  const mobileDefault = loadAmbientPrefs(undefined)
  assert.equal(mobileDefault.enabled, true)
  assert.equal(mobileDefault.volume, AMBIENT_MOBILE_VOLUME_RATIO)

  // 过渡时长断言：从 0 切到 1，在 1.0s 时不应瞬间跳满，2.5s 后收敛到目标
  const engine = createAmbientEngine({
    getMasterVolume: () => 1,
    isMuted: () => false,
    isAmbientEnabled: () => true,
    getAmbientVolume: () => 1,
  })
  t.after(() => engine.dispose())
  engine.unlock()
  await new Promise(r => setTimeout(r, 0))
  engine.tick(0.05, EMPTY_AMBIENT_SAMPLE)
  assert.equal(engine.getProbe().currentGains.water, 0)

  const riverSample = {...EMPTY_AMBIENT_SAMPLE, waterProximity: 1}
  for (let i = 0; i < 20; i++) engine.tick(0.05, riverSample) // t = 1.0 s
  const at1s = engine.getProbe().currentGains.water
  assert.ok(at1s > 0.25 && at1s < 0.72, `1.0s 时水声应仍在平滑过渡（>=1.5s 淡入），got ${at1s}`)
  for (let i = 0; i < 40; i++) engine.tick(0.05, riverSample) // t = 3.0 s
  const at3s = engine.getProbe().currentGains.water
  assert.ok(at3s > 0.9, `3.0s 时水声应基本收敛到目标，got ${at3s}`)

  const targetsDry = computeAmbientTargets({...EMPTY_AMBIENT_SAMPLE, natureProximity: 1, nightFactor: 0, rainIntensity: 0})
  const targetsRain = computeAmbientTargets({...EMPTY_AMBIENT_SAMPLE, natureProximity: 1, nightFactor: 0, rainIntensity: 1})
  assert.ok(targetsDry.layers.birds > 0.9, '晴天山林白天应有鸟鸣')
  assert.ok(targetsRain.layers.birds < targetsDry.layers.birds * 0.2, '下雨时必须压低鸟鸣')
  assert.ok(targetsRain.layers.rain > 0.9, '下雨时雨声层应拉起')
})

test('完整 7 层引擎：街道→江边→山脚→夜里→下雨→进室内增益曲线、随机鸟鸣/虫鸣、4类地面脚步与 voice 上限 <= 24', async t => {
  const env = installFakeBrowserEnv({mobile: false})
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()

  const engine = createFullAmbientEngine({
    getMasterVolume: () => 1,
    isMuted: () => false,
    isAmbientEnabled: () => true,
    getAmbientVolume: () => 1,
    seed: 42,
  })
  t.after(() => engine.dispose())
  engine.unlock()
  await new Promise(r => setTimeout(r, 0))

  const runSegment = (sample, seconds) => {
    const steps = Math.round(seconds / 0.05)
    for (let i = 0; i < steps; i++) {
      engine.tick(0.05, sample)
      const p = engine.getProbe()
      assert.ok(p.activeVoices <= 24, `活跃 voice 超出 24 上限: ${p.activeVoices}`)
    }
    return engine.getProbe()
  }

  // 1) 热闹街道步行（沥青路面）
  const pStreet = runSegment({
    ...EMPTY_AMBIENT_SAMPLE,
    urbanFactor: 1,
    pedestrianDensity: 0.85,
    trafficIntensity: 0.75,
    trafficSpeedNorm: 0.6,
    walkingOnFoot: true,
    walkSpeed: 1.8,
    surface: 'asphalt',
  }, 3.5)
  assert.ok(pStreet.currentGains.street > 0.7, `街道底噪应抬升: ${pStreet.currentGains.street}`)
  assert.ok(pStreet.currentGains.traffic > 0.65, `车流应抬升: ${pStreet.currentGains.traffic}`)
  assert.ok(pStreet.stepCount >= 5, `步行 3.5s 应触发多次脚步声: ${pStreet.stepCount}`)
  assert.equal(pStreet.lastStepSurface, 'asphalt')
  assert.equal(pStreet.enclosure, 'outdoor')

  // 2) 江边木栈道
  const pRiver = runSegment({
    ...EMPTY_AMBIENT_SAMPLE,
    waterProximity: 1,
    urbanFactor: 0.2,
    walkingOnFoot: true,
    walkSpeed: 1.6,
    surface: 'wood',
  }, 3.5)
  assert.ok(pRiver.currentGains.water > 0.85, `江边水声应拉起: ${pRiver.currentGains.water}`)
  assert.ok(pRiver.currentGains.traffic < 0.15, `离车流后应平滑淡出: ${pRiver.currentGains.traffic}`)
  assert.equal(pRiver.lastStepSurface, 'wood')

  // 3) 山脚公园草地（白天随机鸟鸣）
  const pPark = runSegment({
    ...EMPTY_AMBIENT_SAMPLE,
    natureProximity: 1,
    nightFactor: 0,
    walkingOnFoot: true,
    walkSpeed: 1.6,
    surface: 'grass',
  }, 5.0)
  assert.ok(pPark.currentGains.birds > 0.85, `白天山脚鸟鸣层应拉起: ${pPark.currentGains.birds}`)
  assert.ok(pPark.birdCount >= 1, `山脚应触发随机短鸟鸣: ${pPark.birdCount}`)
  assert.equal(pPark.lastStepSurface, 'grass')

  // 4) 入夜（鸟鸣淡出、虫鸣拉起）
  const pNight = runSegment({
    ...EMPTY_AMBIENT_SAMPLE,
    natureProximity: 0.8,
    nightFactor: 1,
  }, 600)
  assert.ok(pNight.cricketChirpCount >= 42 && pNight.cricketChirpCount <= 120, `十分钟虫鸣短句数: ${pNight.cricketChirpCount}`)
  assert.ok(pNight.currentGains.crickets > 0.7, `入夜虫鸣应拉起: ${pNight.currentGains.crickets}`)
  assert.ok(pNight.currentGains.birds < 0.1, `入夜鸟鸣应淡出: ${pNight.currentGains.birds}`)
  assert.ok(pNight.cricketChirpCount >= 1, `夜间应触发虫鸣短句: ${pNight.cricketChirpCount}`)

  // 5) 下雨（白天山脚但下雨，雨声拉起并压低鸟鸣）
  const pRain = runSegment({
    ...EMPTY_AMBIENT_SAMPLE,
    natureProximity: 1,
    nightFactor: 0,
    rainIntensity: 1,
  }, 4.0)
  assert.ok(pRain.currentGains.rain > 0.85, `雨声应拉起: ${pRain.currentGains.rain}`)
  assert.ok(pRain.currentGains.birds < 0.2, `下雨应压低鸟鸣: ${pRain.currentGains.birds}`)

  // 6) 进室内（低通闷声 + 外景压低，室内石板脚步仍正常触发）
  const stepsBeforeIndoor = pRain.stepCount
  const pIndoor = runSegment({
    ...EMPTY_AMBIENT_SAMPLE,
    urbanFactor: 1,
    pedestrianDensity: 0.8,
    trafficIntensity: 0.8,
    enclosure: 'indoor',
    walkingOnFoot: true,
    walkSpeed: 1.6,
    surface: 'stone',
  }, 4.0)
  assert.equal(pIndoor.enclosure, 'indoor')
  assert.ok(pIndoor.enclosureGain < 0.35, `室内外景应压低: ${pIndoor.enclosureGain}`)
  assert.ok(pIndoor.enclosureCutoffHz < 700, `室内低通应闷声: ${pIndoor.enclosureCutoffHz}`)
  assert.ok(pIndoor.stepCount > stepsBeforeIndoor, '室内步行仍应触发脚步声')
  assert.equal(pIndoor.lastStepSurface, 'stone')
})

test('原地跳落在首帧打开脚步层，保留尾音但不重复发声', async t => {
  const env = installFakeBrowserEnv()
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()
  const engine = createFullAmbientEngine({getMasterVolume: () => 1, isMuted: () => false,
    isAmbientEnabled: () => true, getAmbientVolume: () => 1})
  t.after(() => engine.dispose())
  engine.unlock()
  await new Promise(resolve => setTimeout(resolve, 0))
  const sample = {...EMPTY_AMBIENT_SAMPLE, walkingOnFoot: true, walkSpeed: 0, surface: 'bridge', footContact: null}
  engine.tick(1 / 60, sample)
  engine.tick(1 / 60, {...sample, footContact: 'land'})
  for (let frame = 0; frame <= 12; frame++) {
    if (frame) engine.tick(1 / 60, sample)
    assert.ok(engine.getProbe().currentGains.footsteps >= 0.4)
    assert.equal(engine.getProbe().stepCount, 1)
  }
  for (let frame = 0; frame < 12; frame++) engine.tick(1 / 60, sample)
  assert.equal(engine.getProbe().currentGains.footsteps, 0)
})

test('跨水的人行道和地标桥为桥面；江边未架空的石板步道为石板', () => {
  const overWater = {x: 0, z: 0, indoor: false, waterDistance: 0, heightAboveWater: 2}
  assert.equal(detectFootstepSurface({...overWater, supportKind: 'sidewalk', surfaceKinds: [1]}), 'bridge')
  assert.equal(detectFootstepSurface({...overWater, supportKind: 'landmark'}), 'bridge')
  assert.equal(detectFootstepSurface({...overWater, supportKind: 'sidewalk', waterDistance: 4, heightAboveWater: 0}), 'stone')
  assert.equal(detectFootstepSurface({...overWater, supportKind: 'landmark', heightAboveWater: 1.5}), 'stone')
})

test('空间采样工具：交通密度、山林绿地、地面材质与掩蔽状态判定', () => {
  const traffic = sampleTrafficMetrics([
    {kind: 'person', x: 5, y: 150, z: 0, speed: 1.4},
    {kind: 'person', x: -8, y: 150, z: 6, speed: 1.3},
    {kind: 'car', x: 12, y: 150, z: 0, speed: 10},
    {kind: 'scooter', x: 10, y: 150, z: 4, speed: 6},
    {kind: 'car', x: 300, y: 150, z: 300, speed: 12}, // 超出半径应忽略
  ], 0, 0)
  assert.ok(traffic.pedestrianDensity > 0.2)
  assert.ok(traffic.trafficIntensity > 0.25)
  assert.ok(traffic.trafficSpeedNorm > 0.5)

  const nearPeak = sampleNatureProximity({x: 0, z: 0, peaks: [{center: [40, 180, 0]}]})
  const farPeak = sampleNatureProximity({x: 0, z: 0, peaks: [{center: [800, 180, 0]}]})
  assert.ok(nearPeak > 0.9 && farPeak === 0)

  assert.equal(detectFootstepSurface({x: 0, z: 0, indoor: false, surfaceKinds: [], supportKind: 'ground'}), 'grass')
  assert.equal(detectFootstepSurface({x: -1100, z: 300, indoor: false, supportKind: 'deck'}), 'wood')
  assert.equal(detectFootstepSurface({x: -185, z: 35, indoor: false, supportKind: 'deck', waterDistance: 0}), 'bridge')
  assert.equal(detectFootstepSurface({x: 0, z: 0, indoor: false, supportKind: 'ground', waterDistance: 3}), 'shore')
  assert.equal(detectFootstepSurface({x: 0, z: 0, indoor: false, surfaceKinds: [0], supportKind: 'road'}), 'asphalt')
  assert.equal(detectFootstepSurface({x: 0, z: 0, indoor: true}), 'indoor')

  assert.equal(detectEnclosure({x: 0, footY: 150, z: 0, vehicle: 'foot', indoor: false, helicopterActive: true, busActive: false}), 'helicopter')
  assert.equal(detectEnclosure({x: 0, footY: 150, z: 0, vehicle: 'foot', indoor: true, helicopterActive: false, busActive: false}), 'indoor')
  assert.equal(detectEnclosure({x: 0, footY: 150, z: 0, vehicle: 'car', indoor: false, helicopterActive: false, busActive: false}), 'vehicle')
  assert.equal(detectEnclosure({x: 0, footY: 145, z: 0, groundY: 150, vehicle: 'foot', indoor: false, helicopterActive: false, busActive: false}), 'underground')
  assert.equal(detectEnclosure({x: 0, footY: 150, z: 0, vehicle: 'bike', indoor: false, helicopterActive: false, busActive: false}), 'ebike')
  assert.equal(detectEnclosure({x: 0, footY: 150, z: 0, vehicle: 'foot', indoor: false, helicopterActive: false, busActive: false}), 'outdoor')
})

test('关闭环境声后切后台再返回，共享 AudioContext 不被挂起；环境声开着时快速来回也能恢复', async t => {
  const env = installFakeBrowserEnv({mobile: false})
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()
  const shared = existingCityAudio()
  let on = false
  const engine = createFullAmbientEngine({
    getMasterVolume: () => 1, isMuted: () => false, isAmbientEnabled: () => on, getAmbientVolume: () => 1,
  })
  t.after(() => engine.dispose())
  await shared.resume()
  engine.unlock()
  const settle = () => new Promise(r => setTimeout(r, 5))
  const toggle = hidden => { env.setHidden(hidden); env.docTarget.dispatchEvent(new Event('visibilitychange')) }
  toggle(true); await settle()
  assert.equal(shared.state, 'running', '环境声没在响，不该挂起别人的音频')
  toggle(false); await settle()
  assert.equal(shared.state, 'running')

  on = true; engine.syncPrefs()
  toggle(true); await settle()
  assert.equal(shared.state, 'suspended')
  on = false // turned off while hidden (another tab shares the prefs)
  toggle(false); await settle()
  assert.equal(shared.state, 'running', '自己挂起的必须恢复，其他音效还要用')

  on = true; engine.syncPrefs()
  toggle(true); toggle(false); await settle()
  assert.equal(shared.state, 'running')
})

test('解锁后的按键不再重读偏好或重排主音量；静音时不采样', async t => {
  const env = installFakeBrowserEnv({mobile: false})
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()
  await existingCityAudio().resume()
  let reads = 0, muted = false
  const engine = createFullAmbientEngine({
    getMasterVolume: () => { reads++; return 1 }, isMuted: () => muted, isAmbientEnabled: () => true, getAmbientVolume: () => 1,
  })
  t.after(() => engine.dispose())
  engine.unlock()
  const before = reads
  for (let i = 0; i < 10; i++) env.winTarget.dispatchEvent(new Event('keydown'))
  assert.equal(reads, before)
  assert.equal(engine.audible(), true)
  muted = true; engine.syncPrefs()
  assert.equal(engine.audible(), false)
})

test('民族路下穿按高度判定；桥面优先于桥下草地；小预算不超 voice 上限', async t => {
  const base = {x: -2377, z: 873, groundY: 154, indoor: false, helicopterActive: false, busActive: false}
  assert.equal(detectEnclosure({...base, footY: 205, vehicle: 'fly'}), 'outdoor')
  assert.equal(detectEnclosure({...base, footY: 160.3, vehicle: 'foot'}), 'outdoor')
  assert.equal(detectEnclosure({...base, footY: 154.2, vehicle: 'foot'}), 'underground')
  const at = {x: 900, z: 900, indoor: false}
  assert.equal(detectFootstepSurface({...at, surfaceKinds: [4], supportKind: 'deck'}), 'bridge')
  assert.equal(detectFootstepSurface({...at, surfaceKinds: [6], supportKind: 'deck'}), 'wood')
  assert.equal(detectFootstepSurface({...at, surfaceKinds: [4], supportKind: 'ground'}), 'stone')
  assert.equal(detectFootstepSurface({...at, surfaceKinds: [], supportKind: 'ground', nature: .9}), 'grass')
  assert.equal(detectFootstepSurface({...at, surfaceKinds: [], supportKind: 'ground', nature: .1}), 'stone')

  const env = installFakeBrowserEnv({mobile: false})
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()
  await existingCityAudio().resume()
  const engine = createFullAmbientEngine({
    maxVoices: 8, getMasterVolume: () => 1, isMuted: () => false, isAmbientEnabled: () => true, getAmbientVolume: () => 1,
  })
  t.after(() => engine.dispose())
  engine.unlock()
  assert.ok(engine.getProbe().activeVoices <= 8)
})

test('共享 AudioContext：后台→前台→后台→前台的快速切换最终恢复；后台销毁引擎后回前台也恢复', async t => {
  const env = installFakeBrowserEnv({mobile: false})
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()
  const shared = existingCityAudio()
  await shared.resume()
  const settle = () => new Promise(r => setTimeout(r, 5))
  const toggle = hidden => { env.setHidden(hidden); env.docTarget.dispatchEvent(new Event('visibilitychange')) }
  const make = () => {
    const engine = createFullAmbientEngine({getMasterVolume: () => 1, isMuted: () => false, isAmbientEnabled: () => true, getAmbientVolume: () => 1})
    engine.unlock()
    engine.tick(0.05, EMPTY_AMBIENT_SAMPLE)
    return engine
  }

  const first = make()
  t.after(() => first.dispose())
  toggle(true); toggle(false); toggle(true)
  await settle()
  assert.equal(shared.state, 'suspended')
  toggle(false); await settle()
  assert.equal(shared.state, 'running', '快速切换两次后必须恢复')
  first.dispose()

  const second = make()
  toggle(true); await settle()
  assert.equal(shared.state, 'suspended')
  second.dispose()
  toggle(false); await settle()
  assert.equal(shared.state, 'running', '引擎销毁后，自己挂起的共享上下文仍要恢复')

  // A context that ambient did not suspend is left alone.
  await shared.suspend()
  toggle(true); toggle(false); await settle()
  assert.equal(shared.state, 'suspended')
  await shared.resume()
})

test('共享 AudioContext：后台静音、回前台解除静音后结清挂起责任，之后不再恢复别人挂起的上下文', async t => {
  const env = installFakeBrowserEnv({mobile: false})
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()
  const shared = existingCityAudio()
  await shared.resume()
  const settle = () => new Promise(r => setTimeout(r, 5))
  const toggle = hidden => { env.setHidden(hidden); env.docTarget.dispatchEvent(new Event('visibilitychange')) }
  let muted = false
  let ambientOn = true
  const engine = createFullAmbientEngine({getMasterVolume: () => 1, isMuted: () => muted, isAmbientEnabled: () => ambientOn, getAmbientVolume: () => 1})
  t.after(() => engine.dispose())
  engine.unlock()
  engine.tick(0.05, EMPTY_AMBIENT_SAMPLE)

  // ① ambient suspends the shared context in the background.
  toggle(true); await settle()
  assert.equal(shared.state, 'suspended')
  // ② muted while hidden, back to the foreground, then unmuted: running, and the debt is settled.
  muted = true; engine.syncPrefs()
  toggle(false); await settle()
  muted = false; engine.syncPrefs(); await settle()
  assert.equal(shared.state, 'running')
  assert.equal(engine.getProbe().suspendedByVisibility, false, '解除静音恢复后必须结清挂起责任')
  // ③ ambient off, another caller suspends the context: a hide/show must leave it suspended.
  ambientOn = false; engine.syncPrefs()
  await shared.suspend()
  toggle(true); await settle()
  toggle(false); await settle()
  assert.equal(shared.state, 'suspended', '不得恢复别的模块挂起的上下文')
  await shared.resume()
})

test('七星公园自然声景保底与低城噪采样（贴合 OSM 公园多边形，排除园外干道与龙隐小学校园静默区）', () => {
  assert.equal(inSevenStarPark(578, 405), true, '华夏之光广场应在七星公园声景区内')
  assert.equal(inSevenStarPark(868, 840), true, '骆驼山观景台应在七星公园声景区内')
  assert.equal(inSevenStarPark(112, 688), true, '桂海碑林西门段应在七星公园声景区内')
  assert.equal(inSevenStarPark(905, 1052), false, '龙隐小学校园必须排除在七星公园范围外')
  assert.equal(inSevenStarPark(250, 310), false, '园外西北自由路必须排除在七星公园范围外')
  assert.equal(inSevenStarPark(180, 930), false, '园外西南龙隐路必须排除在七星公园范围外')
  assert.equal(inSevenStarPark(750, 985), false, '园外南侧七星路必须排除在七星公园范围外')
  assert.equal(inSevenStarPark(-863, 133), false, '中心广场不在七星公园内')

  const parkNature = sampleNatureProximity({x: 578, z: 405, peaks: []})
  assert.ok(parkNature >= 0.58, `七星公园空阔广场自然度应 >= 0.58，实测 ${parkNature}`)

  let pos = {x: 578, y: 155.2, z: 405}
  const sampler = createWorldAmbientSampler({
    getPosition: () => pos,
    getSurfaceKinds: () => [1],
    getTrafficActors: () => [],
    getPeaks: () => [],
    getWaterDistance: () => 40,
    getNightFactor: () => 0,
    getRainIntensity: () => 0,
  })
  const parkSample = sampler(0.2)
  assert.ok(parkSample.natureProximity >= 0.58)
  assert.ok(parkSample.urbanFactor <= 0.35, `七星公园步行道城噪应 <= 0.35，实测 ${parkSample.urbanFactor}`)

  pos = {x: -863, y: 155, z: 133}
  const citySample = sampler(0.2)
  assert.equal(citySample.urbanFactor, 1, '市区步行街保持高城噪')
})

test('穿过路边灌木：步行和骑车按移动距离出沙沙声，车里、没有植株时不出（IDOK-1228）', async t => {
  const env = installFakeBrowserEnv()
  t.after(() => env.restore())
  await prepareCityAudioDuringLoad()
  const engine = createFullAmbientEngine({getMasterVolume: () => 1, isMuted: () => false,
    isAmbientEnabled: () => true, getAmbientVolume: () => 1})
  t.after(() => engine.dispose())
  engine.unlock()
  await new Promise(resolve => setTimeout(resolve, 0))
  const walk = {...EMPTY_AMBIENT_SAMPLE, walkingOnFoot: true, walkSpeed: 1.4, surface: 'grass', foliage: 0, brushSpeed: 1.4}
  for (let frame = 0; frame < 120; frame++) engine.tick(1 / 60, walk)
  assert.equal(engine.getProbe().rustleCount, 0, '没有植株不出声')
  for (let frame = 0; frame < 120; frame++) engine.tick(1 / 60, {...walk, foliage: 1})
  const walked = engine.getProbe().rustleCount
  assert.ok(walked >= 3 && walked <= 6, `步行 2 s 穿过灌木约每 0.6 m 一声: ${walked}`)
  const ride = {...EMPTY_AMBIENT_SAMPLE, walkingOnFoot: false, walkSpeed: 0, foliage: 0.8, brushSpeed: 5}
  for (let frame = 0; frame < 60; frame++) engine.tick(1 / 60, ride)
  assert.ok(engine.getProbe().rustleCount > walked, '骑车穿过也出声')
  const before = engine.getProbe().rustleCount
  for (let frame = 0; frame < 60; frame++) engine.tick(1 / 60, {...ride, foliage: 0, brushSpeed: 12})
  assert.equal(engine.getProbe().rustleCount, before, '开车时 foliage 为 0，不出声')
})
