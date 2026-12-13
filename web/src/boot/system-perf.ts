// 各系统逐帧耗时：`window.__glolPerf.systems()`、?debug 左缘系统面板和遥测用的 systemFrame（docs/perf-budget.md §4）。
// IDOK-1128 从 main.ts 拆出；animate() 在可见、帧间隔大于零的正常帧末尾调用 record()。
import type {createGameLoop} from '../game-loop'
import type {createSystemFrame} from '../system-times'
import {mountSystemPanel} from '../ui/system-panel'
import {createFrameMonitor} from './frame-monitor'

export function createSystemPerf({
  params,
  gameLoop,
  systemFrame,
  renderer,
  stream,
}: {
  params: URLSearchParams
  gameLoop: ReturnType<typeof createGameLoop>
  systemFrame: ReturnType<typeof createSystemFrame>
  renderer: import('three').WebGLRenderer
  stream: import('../stream').Stream
}) {
  const monitor =
    params.has('debug') || params.get('frameMonitor') === '1' ? createFrameMonitor(renderer, stream) : null
  const systemPanel =
    monitor && params.has('debug') && !params.has('verify') ? mountSystemPanel(monitor.summary) : undefined
  let lastMainMs = 0,
    lastInputMs = 0,
    lastRenderMs = 0,
    lastPlayerMs = 0,
    lastPhysicsMs = 0,
    lastTrafficMs = 0,
    lastNpcMs = 0,
    lastCameraMs = 0,
    lastStreamMs = 0,
    lastEnvMs = 0,
    lastGameplayMs = 0,
    lastUiMs = 0
  Object.assign(window, {
    __glolPerf: {
      ...(monitor ? {frames: monitor.report} : {}),
      systems: () => ({
        input: lastInputMs,
        render: lastRenderMs,
        player: lastPlayerMs,
        physics: lastPhysicsMs,
        traffic: lastTrafficMs,
        npc: lastNpcMs,
        camera: lastCameraMs,
        stream: lastStreamMs,
        env: lastEnvMs,
        gameplay: lastGameplayMs,
        ui: lastUiMs,
        main: lastMainMs,
      }),
    },
  })
  function record(outdoorFrame: boolean, walkerPhysicsMs: number, streamMs: number, start: number) {
    lastInputMs = gameLoop.systemMs('input')
    lastRenderMs = gameLoop.systemMs('render')
    lastTrafficMs = gameLoop.systemMs('traffic')
    lastNpcMs = outdoorFrame ? gameLoop.systemMs('npc') : 0
    lastPhysicsMs = walkerPhysicsMs
    lastCameraMs = gameLoop.systemMs('camera')
    lastStreamMs = streamMs
    lastEnvMs = gameLoop.systemMs('env')
    lastGameplayMs = gameLoop.systemMs('gameplay')
    lastUiMs = gameLoop.systemMs('ui')
    lastPlayerMs = Math.max(0, gameLoop.systemMs('player') + gameLoop.systemMs('physics') - walkerPhysicsMs)
    lastMainMs = performance.now() - start
    // perf-budget §4: same order as systemFields.
    systemFrame[0] = lastInputMs
    systemFrame[1] = lastPlayerMs
    systemFrame[2] = lastPhysicsMs
    systemFrame[3] = lastTrafficMs
    systemFrame[4] = lastGameplayMs
    systemFrame[5] = lastNpcMs
    systemFrame[6] = lastCameraMs
    systemFrame[7] = lastStreamMs
    systemFrame[8] = lastEnvMs
    systemFrame[9] = lastRenderMs
    systemFrame[10] = lastUiMs
    systemFrame[11] = lastMainMs
    systemPanel?.(systemFrame)
  }
  return {record, monitor}
}
