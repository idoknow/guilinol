// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from main.ts (IDOK-1128)
// 开场循环：主循环启动前，用当前飞行相机画开场地形（启动遮罩下）并标记首帧。IDOK-1128 从 main.ts 拆出。
// 帧时间戳 `previous`、首帧时间 `first`、开场分块流仍是 start() 的状态，经 live 读写。
import type * as THREE from 'three'
import {isRendererContextLost} from '../shader-warmup'
import type {createViewportSync} from '../viewport'
import type {BootLive} from './live'
import type {createContextLoss} from './webgl-context'

export function createOpeningLoop(ctx: {
  renderer: THREE.WebGLRenderer
  camera: THREE.Camera
  live: BootLive
  contextLoss: ReturnType<typeof createContextLoss>
  viewport: ReturnType<typeof createViewportSync>
  controls: (dt: number) => void
  markFirstFrame: () => void
  advanceWeather: (elapsed: number) => void
  presentAtmosphere: (now: number, elapsed: number) => void
  drawMain: () => void
}) {
  const {renderer, camera, live, viewport, controls, markFirstFrame, advanceWeather, presentAtmosphere, drawMain} = ctx
  const {glGuard, confirmRestoredFrame} = ctx.contextLoss
  async function presentOpening() {
    // Draw the real terrain with the active flight camera. The second
    // animation callback marks the first presented frame on both paths.
    await new Promise<void>(resolve => {
      let rendered = false
      glGuard.setLoop(now => {
        if (glGuard.lost || isRendererContextLost(renderer)) return
        viewport.sync()
        if (rendered && !live.first) {
          markFirstFrame()
          document.querySelector('output')!.value = '正在载入街区…'
          resolve()
        }
        const elapsed = live.previous ? now - live.previous : 0
        live.previous = now
        controls(elapsed / 1000)
        advanceWeather(elapsed)
        presentAtmosphere(now, elapsed)
        live.openingStream?.updateBatches(camera.position)
        renderer.info.reset()
        try {
          drawMain()
          confirmRestoredFrame()
          rendered = true
        } catch (error) {
          if (glGuard.lost || isRendererContextLost(renderer)) {
            try {
              renderer.setRenderTarget(null)
            } catch {
              /**/
            }
            return
          }
          throw error
        }
      })
    })
  }
  return presentOpening
}
