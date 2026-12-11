// 惊涛骇浪（pirate.storm，12-10 重做）乘坐镜头与流程配置：环绕吊在骑手正前回看，C 切第一视角；片区周期与时钟一致。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

register(
  'data:text/javascript,' +
    encodeURIComponent(`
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
}`),
)

const {default: mod} = await import('./index.ts')
const {default: flow} = await import('./flow.ts')
const {STORM_CYCLE} = await import('./clock.ts')
const S = await import('./seat.ts')
const {PIRATE_SPEC} = await import('../../lands/pirate/spec.ts')

test('插件流程：乘坐默认环绕、臂长 5.5 m；第一视角不抬镜头（单排朝外座，前方没有后脑勺）', () => {
  const cam = mod.flow.camera
  assert.equal(cam.mode, 'orbit')
  assert.equal(cam.orbitM, 5.5)
  assert.equal(flow.camera.eyeY, 0)
  assert.ok(Array.isArray(flow.camera.zones) && flow.camera.zones.length === 1)
  // 没挂实例时兜底朝上客闸
  assert.equal(cam.orbitYaw(0, 10), S.STORM_LOAD_AZ)
})

test('插件流程：离座走线 / NPC 走线挂上；落地 1.5 s 自动起身', () => {
  assert.equal(mod.flow.unseatPath, S.stormUnseatPath)
  assert.equal(mod.flow.npcWalk, S.stormNpcWalk)
  assert.equal(mod.flow.autoUnseatS, 1.5)
  assert.equal(mod.flow.loadY, 0.6)
})

test('片区排队周期 = 时钟周期 60 s', () => {
  const a = PIRATE_SPEC.attractions.find(x => x.id === 'pirate.storm')
  assert.ok(a)
  assert.equal(a.cycleS, STORM_CYCLE)
})
