// IDOK-1243 阶段1 手感/延迟实测：用共享 lib/sim 跑固定输入序列，输出与客户端
// 配置常量的偏差，以及输入步进的单次耗时。用于 PR 数字，不替代真实浏览器对比。
import {readFileSync} from 'node:fs'
import {createSimulation} from '../lib/sim/index.mjs'
import {WALK_TUNING as tuning} from '../lib/sim/tuning.mjs'

const DT = 1 / 60
// 一次 sim.step 消费一个 50ms 逻辑 tick（内部 3 个 1/60 子步），距离要按 tick 折算。
const TICK_DT = (tuning.tickMs ?? 50) / 1000
const config = readFileSync(new URL('../web/src/walk/config.ts', import.meta.url), 'utf8')
const read = name => {
  const match = config.match(new RegExp(`${name}\\s*:\\s*(-?[\\d.]+)`))
  if (!match) throw new Error(`missing ${name} in walk config`)
  return Number(match[1])
}
const flat = [{type: 'cuboid', halfExtents: [400, 1, 400], translation: [0, -1, 0]}]

async function makeWorld(colliders = flat) {
  return createSimulation({worldId: 'handling', spawn: {x: 0, y: 0.05, z: 0, yaw: 0}, colliders, swim: false})
}

function drive(sim, ticks, buttons = 0, axes = {ax: 0, az: 1}) {
  for (let i = 0; i < ticks; i++) {
    sim.step({seq: (sim.state().seq ?? -1) + 1 & 0xffff, ax: axes.ax, az: axes.az, yaw: 0, buttons})
  }
}

const pct = (actual, expected) => ((actual - expected) / expected) * 100

async function walkSpeed(buttons, expected) {
  const sim = await makeWorld()
  drive(sim, 300, buttons)
  const before = sim.state()
  drive(sim, 120, buttons)
  const after = sim.state()
  sim.dispose()
  const speed = Math.hypot(after.x - before.x, after.z - before.z) / (120 * TICK_DT)
  return {speed, expected, deviation: pct(speed, expected)}
}

async function jumpApex() {
  const sim = await makeWorld()
  drive(sim, 60)
  const ground = sim.state().y
  let apex = ground
  sim.step({seq: 0xffff & ((sim.state().seq ?? -1) + 1), ax: 0, az: 0, yaw: 0, buttons: 4})
  for (let i = 0; i < 90; i++) {
    sim.step({seq: (sim.state().seq ?? -1) + 1 & 0xffff, ax: 0, az: 0, yaw: 0, buttons: 0})
    apex = Math.max(apex, sim.state().y)
  }
  sim.dispose()
  return apex - ground
}

async function stepUp() {
  const step = 0.45
  const sim = await makeWorld([
    ...flat,
    {type: 'cuboid', halfExtents: [1, step / 2, 1], translation: [1.6, step / 2, 0]},
  ])
  drive(sim, 30)
  const startY = sim.state().y
  let climbed = 0
  for (let i = 0; i < 180; i++) {
    sim.step({seq: (sim.state().seq ?? -1) + 1 & 0xffff, ax: 1, az: 0, yaw: 0, buttons: 0})
    climbed = Math.max(climbed, sim.state().y - startY)
  }
  sim.dispose()
  return {step, climbed}
}

async function stepCost() {
  const sim = await makeWorld()
  const started = performance.now()
  const frames = 600
  for (let i = 0; i < frames; i++) {
    sim.step({seq: i & 0xffff, ax: 0.2, az: 0.9, yaw: 0.1, buttons: 0})
  }
  const elapsed = performance.now() - started
  sim.dispose()
  return {meanMs: elapsed / frames, frames}
}

const walking = await walkSpeed(0, read('walk'))
const running = await walkSpeed(1, read('run'))
const apex = await jumpApex()
const step = await stepUp()
const cost = await stepCost()

console.log(JSON.stringify({
  scope: 'authority-handling',
  node: process.version,
  values: {
    walkSpeed: walking,
    runSpeed: running,
    jumpApexMetres: apex,
    stepUp: step,
    simStepMs: cost,
    turnRate: {sim: tuning.turnRate, client: read('turnRate')},
    tickMs: tuning.tickMs ?? 50,
    substeps: tuning.substeps,
  },
}, null, 2))

const failed = [
  ['walk', walking], ['run', running],
].filter(([, row]) => Math.abs(row.deviation) > 2)
if (failed.length) {
  console.error(`handling deviation >2%: ${failed.map(([name]) => name).join(', ')}`)
  process.exitCode = 1
}
