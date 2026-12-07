// IDOK-1161：运营面板「交通 › 信号」。全城路口的信号方案和此刻相位。
// 方案来自 lib/signal-plans.json（与世界包、rt 公交车队同一份），求值用 lib/traffic-core/signals.mjs，
// 时间是服务端时钟 = 世界时间，所以这里看到的灯色就是所有玩家此刻看到的灯色。
import {readFileSync} from 'node:fs'
import {signalState, worldHour} from '../lib/traffic-core/signals.mjs'

const PLANS_URL = new URL('../lib/signal-plans.json', import.meta.url)

function loadPlans() {
  try {
    return JSON.parse(readFileSync(PLANS_URL, 'utf8'))
  } catch (error) {
    console.error('traffic admin: lib/signal-plans.json unavailable', error.message)
    return {version: null, plans: []}
  }
}

/** GET admin/traffic/signals → {version, now, worldHour, junctions:[…]}。 */
export function trafficSignalsSnapshot(data, now = Date.now()) {
  const scratch = {heads: []}
  const junctions = data.plans.map(plan => {
    const state = signalState(plan, now, scratch)
    const counts = {}
    for (const head of state.heads) counts[head.type] = (counts[head.type] ?? 0) + 1
    return {
      group: plan.group,
      nodes: plan.nodes,
      streets: plan.streets ?? [],
      x: plan.x,
      z: plan.z,
      cycle: plan.cycle,
      offset: plan.offset,
      wave: plan.wave ?? null,
      nightFlash: !!plan.nightFlash,
      phases: plan.phases.map(phase => ({
        kind: phase.kind ?? 'main',
        green: phase.green,
        yellow: phase.yellow,
        allRed: phase.allRed ?? 0,
        ped: phase.ped?.length ?? 0,
      })),
      heads: counts,
      inferredCrosswalks: (plan.crosswalks ?? []).filter(walk => walk.inferred).length,
      crosswalks: (plan.crosswalks ?? []).length,
      phase: state.phase,
      kind: state.kind,
      stage: state.stage,
      night: state.night,
      remaining: Math.round(state.remaining * 10) / 10,
      nextChangeAt: Math.round(now + state.remaining * 1000),
    }
  })
  return {version: data.version, now, worldHour: Math.round(worldHour(now / 1000) * 100) / 100, junctions}
}

export function trafficAdmin() {
  const data = loadPlans()
  return async request => {
    if (request.method !== 'GET')
      return new Response(JSON.stringify({error: 'method'}), {
        status: 405,
        headers: {'content-type': 'application/json'},
      })
    return new Response(JSON.stringify(trafficSignalsSnapshot(data)), {
      headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
    })
  }
}
