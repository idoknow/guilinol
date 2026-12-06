/**
 * 甩沙起点对齐铲面中心单测（零墙钟、零 DOM）。
 * 改前失败原因：改前甩沙用握前铲尖 + 0.3 m 随机环偏移且当帧即积分（NPC 要到 regrip 才握偏 0.3–0.6 m），且无 grains() 探针。
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

// view.ts → kit.ts 有无扩展名的相对导入：同 act-view.test.mjs 的解析钩子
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
const { createTreasureView } = await import('./view.ts')
const { BLADE_Y, BLADE_Z, STROKE_S, tossed } = await import('./shovel.ts')
const { MOUNDS } = await import('./sites.ts')

for (const tier of ['desktop', 'mobile']) {
  for (const mode of ['npc', 'me']) {
    test(`甩沙起点贴紧最终铲面中心 (${tier} / ${mode})`, () => {
      const tag = `${tier}/${mode}`
      const mat = new THREE.MeshBasicMaterial()
      const toon = { slot: () => mat }
      const view = createTreasureView(toon, tier)
      try {
        const lastM = new THREE.Matrix4()
        const fakeGrip = (_id, m, _handleY, _w, _pose) => {
          const p = new THREE.Vector3().setFromMatrixPosition(m)
          m.premultiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z))
          m.premultiply(new THREE.Matrix4().makeRotationY(0.3))
          m.premultiply(new THREE.Matrix4().makeTranslation(p.x + 0.35, p.y + 0.08, p.z - 0.27))
          lastM.copy(m)
          return true
        }

        const id = mode === 'npc' ? 'npc1' : 'me'
        const x = MOUNDS[0].at[0] + 0.8
        const z = MOUNDS[0].at[1]
        const face = 0.6
        const dur = 1.44
        const dt = 1 / 30

        let t = 0
        let hit = false
        for (let frame = 0; frame < 200; frame++) {
          const tPrev = t
          t += dt
          const digger = { id, x, z, face, t, dur }
          view.step(dt, [], [digger], () => null, mode === 'me' ? fakeGrip : undefined)
          if (mode === 'npc') view.regrip(fakeGrip)
          if (tossed(tPrev, t, dur)) {
            hit = true
            break
          }
        }
        if (!hit) assert.fail(`${tag}: 200 帧内未触发甩沙 (STROKE_S=${STROKE_S})`)

        const expected = new THREE.Vector3(0, BLADE_Y, BLADE_Z).applyMatrix4(lastM)
        const g = view.grains()
        assert.ok(g.length >= 6, `${tag}: 活沙粒不足 2 粒 (len=${g.length})`)

        const dists = []
        for (let i = 0; i < g.length; i += 3) {
          dists.push(new THREE.Vector3(g[i], g[i + 1], g[i + 2]).distanceTo(expected))
        }
        dists.sort((a, b) => a - b)
        for (let k = 0; k < 2; k++) {
          assert.ok(
            dists[k] <= 0.05,
            `${tag}: 第 ${k + 1} 粒距铲面中心 ${dists[k].toFixed(4)}m > 0.05m`,
          )
        }

        const tPrev = t
        t += dt
        assert.equal(tossed(tPrev, t, dur), false, `${tag}: 下一帧不应再次甩沙`)
        view.step(dt, [], [{ id, x, z, face, t, dur }], () => null, mode === 'me' ? fakeGrip : undefined)
        if (mode === 'npc') view.regrip(fakeGrip)

        const g2 = view.grains()
        assert.ok(g2.length >= 6, `${tag}: 下一帧活沙粒不足 2 粒 (len=${g2.length})`)
        let minMove = Infinity
        for (let i = 0; i < g2.length; i += 3) {
          const d = new THREE.Vector3(g2[i], g2[i + 1], g2[i + 2]).distanceTo(expected)
          if (d < minMove) minMove = d
        }
        assert.ok(minMove > 0.01, `${tag}: 下一帧沙粒未正常积分离开起点 (minMove=${minMove.toFixed(4)}m)`)
      } finally {
        view.dispose()
        mat.dispose()
      }
    })
  }
}
