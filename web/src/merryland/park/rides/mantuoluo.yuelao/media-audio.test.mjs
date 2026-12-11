import assert from 'node:assert/strict'
import test from 'node:test'
import { tsImport } from 'tsx/esm/api'

const audio = await tsImport('./audio.ts', import.meta.url)
const pal = await tsImport('./palette.ts', import.meta.url)
const pc = await tsImport('./postcard.ts', import.meta.url)
const ui = await tsImport('./ui.ts', import.meta.url)

test('五声音阶常量精确且递增，音效端口在无 AudioContext 时全静默零抛错', () => {
  assert.equal(audio.YUELAO_PENTA_MIDI.length, 5)
  assert.equal(audio.YUELAO_PENTA_HZ.length, 5)
  for (let i = 1; i < audio.YUELAO_PENTA_HZ.length; i++) {
    assert.ok(audio.YUELAO_PENTA_HZ[i] > audio.YUELAO_PENTA_HZ[i - 1])
  }
  const played = []
  const fakePort = {
    ready: () => true,
    now: () => 1,
    play(voice, o) {
      played.push({ voice, o })
      return 1
    },
    dispose() {
      played.push({ disposed: true })
    },
  }
  const sfx = audio.createYuelaoAudio(fakePort)
  sfx.incense(2)
  sfx.shake(0)
  for (const tier of ['minor', 'good', 'great', 'supreme', 'mythic']) sfx.fortune(tier, 1)
  sfx.knot(true, 0)
  sfx.knot(false, 0)
  sfx.lantern('lotus', 3)
  sfx.lantern('sky', 3)
  sfx.grandCeremony(5)
  sfx.dispose()
  assert.equal(played.length, 13) // 12 plays + 1 dispose
})

test('堤线避让函数严格拦截长堤中线，放行环湖开阔水域', () => {
  // 月老堤中段附近 (-78.32, -148.89) 必须拦截
  assert.equal(pal.isClearOfCauseway(-78.32, -148.89, 0.5), false)
  // 登岛口 (-80.3, -160.1) 必须拦截
  assert.equal(pal.isClearOfCauseway(-80.3, -160.1, 0.5), false)
  // 湖心岛正北水面 (-80.3, -177.5) 必须放行
  assert.equal(pal.isClearOfCauseway(-80.3, -177.5, 1.5), true)
  // 湖心岛正西水面 (-93.0, -165.2) 必须放行
  assert.equal(pal.isClearOfCauseway(-93.0, -165.2, 1.5), true)
})

test('明信片生成器与单屏玉简在 Node 环境安全降级零抛错', () => {
  assert.equal(pc.captureSceneCanvas(), null)
  assert.equal(
    pc.renderPostcard({
      numCn: '第叁拾壹签',
      tierLabel: '三生红鸾·绝世隐藏签',
      tier: 'mythic',
      title: '三生红鸾',
      poem: ['三生石上红鸾动', '漓水为盟月作证'],
      modernNote: '有些人不是遇见，是重逢，三生之前就约好了。',
      luckyTrait: '初见便觉是重逢',
      bondCode: 'YL8829',
    }),
    null,
  )
  const panel = ui.createYuelaoUi({
    onDraw() {},
    onLock() {},
    onPair() {},
    onLantern() {},
    onClose() {},
  })
  assert.equal(panel.open, false)
  panel.openPanel('oracle')
  panel.setTourBar(null)
  panel.showPostcard()
  panel.closePanel()
  panel.dispose()
})
