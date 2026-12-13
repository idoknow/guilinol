// ?debug 分系统耗时面板（perf-budget §4.3）：屏幕左缘逐行显示各系统每帧毫秒（指数平滑），?verify 不显示。
import {createSystemFrame, smoothSystems, systemFields, type SystemFrame} from '../system-times'

export function mountSystemPanel(
  summary: ReturnType<typeof import('../boot/frame-monitor').createFrameMonitor>['summary'],
) {
  const panel = document.createElement('div')
  panel.className = 'sys-times'
  panel.setAttribute('aria-hidden', 'true')
  const cell = (name: string) => {
    const row = document.createElement('div')
    const label = document.createElement('span'),
      value = document.createElement('b')
    label.textContent = name
    value.textContent = '–'
    row.append(label, value)
    if (name === 'main') row.className = 'sys-total'
    panel.append(row)
    return value
  }
  const samples = cell('N / 10s')
  const low = cell('1% Low')
  const p99 = cell('P99 ms')
  const peak = cell('Max ms')
  const stalls = cell('>50 ms')
  const gpu = cell('GPU ms')
  const cells = systemFields.map(cell)
  document.body.append(panel)
  const smooth = createSystemFrame()
  let primed = false,
    paintedAt = 0
  return (frame: SystemFrame) => {
    if (primed) smoothSystems(smooth, frame)
    else {
      smooth.set(frame)
      primed = true
    }
    const now = performance.now()
    if (now - paintedAt < 250) return
    paintedAt = now
    const sample = summary()
    samples.textContent = String(sample.samples)
    low.textContent = sample.low1Fps?.toFixed(1) ?? '–'
    p99.textContent = sample.p99Ms?.toFixed(1) ?? '–'
    peak.textContent = sample.maxMs?.toFixed(1) ?? '–'
    stalls.textContent = String(sample.over50)
    gpu.textContent = sample.gpuMs?.toFixed(1) ?? '–'
    for (let i = 0; i < cells.length; i++)
      cells[i].textContent = smooth[i] < 10 ? smooth[i].toFixed(2) : smooth[i].toFixed(1)
  }
}
