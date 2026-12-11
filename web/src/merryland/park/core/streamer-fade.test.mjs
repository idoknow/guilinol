// 流式淡入必须走完（12-09 全园「显示不出来」主因）：每帧对同一目标档重复调 transitionTo 不得重开淡入，
// 否则 α 每帧回到 1，近件永远挂着 dither 克隆——高帧率整件隐形、中帧率剩 1/16 稀疏点阵。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { createStreamer, isDitherClone } from './streamer.ts'

const view = (x, z = 0) => ({ x, z, camX: x, camZ: z + 6, yaw: 0, speed: 0 })

function makeStreamer() {
  const root = new THREE.Group()
  const streamer = createStreamer({ tier: 'desktop', root, verify: false, settleSliceMs: 0, now: () => 0 })
  const meshes = {}
  streamer.register(
    { key: 'china/plaza', owner: 'china', center: [0, 0], radius: 10, layer: 'near', rings: ['near', 'mid', 'far'], reflect: false, cast: false },
    ring => (function* () {
      const g = new THREE.Group()
      g.name = `china/plaza:${ring}`
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial())
      meshes[ring] = m
      g.add(m)
      return { object: g, animators: [], cost: { drawCalls: 1, triangles: 12 } }
    })(),
  )
  return { root, streamer, meshes }
}

const ditherOn = m => (Array.isArray(m.material) ? m.material : [m.material]).some(isDitherClone)

test('streamer：走进近圈的交叉淡入在 fadeS 后结束，网格还原原材质', () => {
  const { streamer, meshes } = makeStreamer()
  void streamer.settle(view(150))
  assert.equal(streamer.residency('china/plaza'), 'mid')
  // 走进近圈：每帧 update + pump，dt = 1/120（真 GPU 高帧率）
  let entered = -1
  for (let f = 0; f < 240; f++) {
    streamer.update(view(30), 1 / 120)
    streamer.pump(100)
    if (entered < 0 && streamer.residency('china/plaza') === 'near') entered = f
  }
  assert.ok(entered >= 0, '应升到近档')
  assert.equal(streamer.stats().fading, 0, '淡入应已结束（fadeS 0.35 s ≈ 42 帧）')
  assert.equal(ditherOn(meshes.near), false, '近件不该残留 dither 克隆')
  assert.equal(meshes.near.parent.visible, true)
  assert.equal(meshes.mid.parent.visible, false)
})

test('streamer：淡入中途每帧重申同一目标档，不重开淡入（α 单调走完）', () => {
  const { streamer } = makeStreamer()
  void streamer.settle(view(150))
  streamer.update(view(30), 1 / 120)
  streamer.pump(100)
  streamer.update(view(30), 1 / 120)
  assert.equal(streamer.residency('china/plaza'), 'near')
  let frames = 0
  while (streamer.stats().fading > 0 && frames < 200) {
    streamer.update(view(30), 1 / 60)
    frames++
  }
  assert.ok(frames <= 25, `0.35 s 淡入应在 ~21 帧内结束，实际 ${frames} 帧仍在淡入`)
})
