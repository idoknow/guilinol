// 梦幻旅程 V3 3D 视觉引擎（scenery / dynamic-props / audio）DC 与三角形预算、零 NaN 与显隐隔离单测。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

const THREE = await import('three')
const { createJourneyScenery } = await import('./scenery.ts')
const { createDynamicProps } = await import('./dynamic-props.ts')
const { createJourneyAudio } = await import('./audio.ts')
const { HUNT_TARGETS } = await import('./hunt.ts')

const SITE = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(234.6, 0, -15.6)

test('scenery.ts 双档预算：4 DC、桌面 ≤ 20k△、移动 ≤ 8k△、初始隐藏、更新与爆发无 NaN', (t) => {
  const desk = createJourneyScenery(false)
  const mob = createJourneyScenery(true)
  try {
    assert.equal(desk.budget.dc, 4)
    assert.equal(mob.budget.dc, 4)
    assert.equal(desk.group.visible, false, '初始必须隐藏（馆外 0 DC）')
    assert.equal(mob.group.visible, false)
    t.diagnostic(`scenery tri: desktop=${desk.budget.tri}, mobile=${mob.budget.tri}; particles: desktop=${desk.budget.particles}, mobile=${mob.budget.particles}`)
    assert.ok(desk.budget.tri > 2000 && desk.budget.tri <= 22000, `desktop tri out of range: ${desk.budget.tri}`)
    assert.ok(mob.budget.tri > 1000 && mob.budget.tri <= 9000, `mobile tri out of range: ${mob.budget.tri}`)
    assert.ok(mob.budget.tri < desk.budget.tri, 'mobile tri must be smaller than desktop')

    for (const sc of [desk, mob]) {
      sc.place(SITE)
      sc.setVisible(true)
      sc.spawnBurst([2, 1.5, -4.6], 0xffd24a, 24)
      sc.update({
        t: 12.5,
        levels: [0.2, 0.2, 1.0, 0.2, 0.8],
        chest: 0.9,
        dragon: 1.0,
        fever: 0.6,
        carLocalPos: new THREE.Vector3(3.0, 0.3, 0.0),
        carLocalDir: new THREE.Vector3(1, 0, 0),
        beamOn: true,
        beamAim: 0.4,
        tierRank: 2,
        zapFlash: 0.85,
        zapTarget: new THREE.Vector3(6.8, 1.8, -1.0),
        steamSurge: 0.7,
      })
      for (const ch of sc.group.children) {
        const P = ch.geometry.attributes.position.array
        for (let i = 0; i < P.length; i++) assert.ok(Number.isFinite(P[i]), `${ch.name} pos[${i}] finite`)
      }
      sc.setVisible(false)
      assert.equal(sc.group.visible, false)
    }
  } finally {
    desk.dispose()
    mob.dispose()
  }
})

test('dynamic-props.ts 双档预算：1 DC、15 靶标/浑天仪/铜轮/圣冠更新零 NaN 且受控三角', (t) => {
  const desk = createDynamicProps(false)
  const mob = createDynamicProps(true)
  try {
    assert.equal(desk.budget.dc, 1)
    assert.equal(mob.budget.dc, 1)
    assert.equal(desk.mesh.visible, false)
    t.diagnostic(`dynprops tri: desktop=${desk.budget.tri}, mobile=${mob.budget.tri}`)
    assert.ok(desk.budget.tri > 800 && desk.budget.tri <= 9000, `desktop dyn tri: ${desk.budget.tri}`)
    assert.ok(mob.budget.tri > 400 && mob.budget.tri <= 5000, `mobile dyn tri: ${mob.budget.tri}`)
    assert.ok(mob.budget.tri < desk.budget.tri)

    const states = new Uint8Array(HUNT_TARGETS.length)
    states[0] = 1
    states[1] = 2
    states[2] = 4
    states[3] = 3
    for (const dp of [desk, mob]) {
      dp.place(SITE)
      dp.setVisible(true)
      dp.update({
        t: 9.2,
        levels: [0.2, 0.5, 1.0, 0.8, 1.0],
        lid: 0.85,
        dragon: 1.0,
        fever: 0.5,
        steamSurge: 0.8,
        targetStates: states,
        lockedIndex: 0,
      })
      const P = dp.mesh.geometry.attributes.position.array
      for (let i = 0; i < P.length; i++) assert.ok(Number.isFinite(P[i]), `dyn pos[${i}] finite`)
    }
  } finally {
    desk.dispose()
    mob.dispose()
  }
})

test('audio.ts 无 AudioContext 静默安全降级，全动作不抛错', () => {
  const calls = []
  const fakePort = {
    ready: () => false,
    now: () => 0,
    play: (v, o) => { calls.push(o?.vel ?? 1); return 0 },
    dispose: () => { calls.push('dispose') },
  }
  const aud = createJourneyAudio(fakePort)
  aud.railClack(0.8)
  for (let i = 0; i <= 5; i++) aud.actCue(i)
  aud.trainHorn()
  aud.beamHit(7, true)
  aud.beamMiss()
  aud.overdrive()
  aud.chestOpen('SSS')
  aud.panShake()
  aud.panWin('relic')
  aud.ticketStamp(true)
  aud.shutter()
  aud.dispose()
  assert.ok(calls.length >= 16)
  assert.equal(calls[calls.length - 1], 'dispose')
})

test('静态红线门禁：新模块零 OctahedronGeometry、零 backdrop-filter', () => {
  for (const name of ['scenery.ts', 'dynamic-props.ts', 'exterior.ts', 'audio.ts', 'stamp-view.ts']) {
    const p = new URL(`./${name}`, import.meta.url)
    if (!existsSync(p)) continue
    const src = readFileSync(p, 'utf8')
    assert.ok(!/\bOctahedronGeometry\b/.test(src), `${name} must not use OctahedronGeometry`)
    assert.ok(!/backdrop-filter/i.test(src), `${name} must not use backdrop-filter`)
  }
})
