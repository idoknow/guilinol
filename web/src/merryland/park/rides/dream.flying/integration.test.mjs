// 高空飞翔（12-10 重做）总装冒烟：挂载 index.ts → 乘坐一整趟（c 8 → 88）换姿势 / 认景 / 塔顶自动抓拍 → 落地结算发券 → reset / dispose 零异常。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

register(
  `data:text/javascript,${encodeURIComponent(`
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
}`)}`,
)

const {createToonSet} = await import('../../style/toon.ts')
const {getPathQuery} = await import('../../core/paths.ts')
const {legacyQueueId} = await import('../../dress/queue-signs.ts')
const {mazeObstacles, planQueueMazes} = await import('../../dress/queue-maze.ts')
const {flyingAngle, flyingLift, flyingTilt} = await import('../../life/ride-phase.ts')
const {FLY_CYCLE, FLY_OFF, FLY_GO, FLY_STOP} = await import('./timing.ts')
const {FLY_N, flyingSeat} = await import('./seat.ts')
const mod = (await import('./index.ts')).default

async function makeCtx(tier, rideRef) {
  const specMod = await import('../../lands/dream/spec.ts')
  const spec = Object.values(specMod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
  const paths = getPathQuery()
  const extra0 = spec.obstacles.filter(o => !legacyQueueId(o.label))
  const mazes = planQueueMazes(spec.attractions, paths, extra0)
  const extra = [...extra0, ...[...mazes.values()].flatMap(mazeObstacles)]
  const player = {x: 115.4, z: -45, walkTo() {}, stopWalk() {}}
  return {
    toon: createToonSet(tier),
    tier,
    player,
    agents: [],
    paths,
    extra,
    blocked: () => rideRef.stage !== 'idle',
    ride: () => ({id: rideRef.stage === 'idle' ? null : 'dream.flying', stage: rideRef.stage, slot: 0}),
  }
}

test('总装全链路：桌面与移动档挂载 → 绑定飞椅 → 乘坐一整趟 → 落地结算 → reset/dispose 零异常', async () => {
  const place = new THREE.Matrix4().makeRotationY(-1.2).setPosition(115.4, 0, -45)
  const swingM = (t, i, out, tmp) => {
    out
      .makeRotationY(flyingAngle(t) + ((i / FLY_N) * Math.PI * 2 - Math.PI / 2))
      .setPosition(0, 7.75 + flyingLift(t) * 60.25, 0)
    out.multiply(tmp.makeTranslation(5.9, 0, 0)).multiply(tmp.makeRotationZ(flyingTilt(t)))
  }
  const seatFn = flyingSeat(place, swingM, mod.flow.load)
  const sV = new THREE.Vector3()
  const sF = new THREE.Vector3()
  const t0 = FLY_OFF + FLY_CYCLE * 3

  for (const tier of ['desktop', 'mobile']) {
    const rideRef = {stage: 'idle'}
    const ctx = await makeCtx(tier, rideRef)
    const extra0 = ctx.extra.length
    const inst = mod.mount(ctx)
    assert.ok(inst.group)
    assert.ok(ctx.extra.length > extra0, '应登记本项目障碍')
    // 永久互锁 night-lamp.test.mjs 门禁：桌面恰 1 张 night 网格、0 张 +lamp；移动恰 1 张 Mesh 且为 +lamp
    const allMeshes = []
    inst.group.traverse(o => {
      if (o.isMesh) allMeshes.push(o)
    })
    if (tier === 'desktop') {
      assert.equal(allMeshes.filter(m => m.material?.name?.startsWith('mld-toon:night')).length, 1)
      assert.equal(allMeshes.filter(m => /\+lamp$/.test(m.material?.name ?? '')).length, 0)
    } else {
      assert.equal(allMeshes.length, 1, '移动档总 Mesh 数必须严格为 1')
      assert.match(allMeshes[0].material?.name ?? '', /\+lamp$/)
    }
    // 旧 V3 的驾驶 / 摇杆接口已去掉：乘坐是坐着看，不是开
    assert.equal(inst.steer, undefined)
    assert.equal(inst.axis, undefined)
    assert.equal(inst.busy(), false)
    assert.equal(inst.keys(), null)
    assert.equal(inst.interact(), false, '地面不抢互动键')

    inst.step(1 / 30, t0 - 20, 0.8)

    // 乘坐一整趟：c = FLY_GO → FLY_STOP
    rideRef.stage = 'ride'
    seatFn(t0 + FLY_GO, sV, sF, {stage: 'ride', slot: 0})
    assert.equal(inst.busy(), true)
    const keys = inst.keys()
    assert.ok(Array.isArray(keys) && keys.length >= 3, '乘坐中应给键位')
    assert.equal(inst.interact(), true, '乘坐中互动键换姿势')
    for (let c = FLY_GO; c <= FLY_STOP; c += 0.25) {
      const t = t0 + c
      seatFn(t, sV, sF, {stage: 'ride', slot: 0})
      inst.step(0.25, t, 0.85)
      const at = inst.clearAt?.()
      if (at)
        assert.ok(Number.isFinite(at.x) && Number.isFinite(at.y) && Number.isFinite(at.z), `c=${c} clearAt 非有限`)
    }
    assert.equal(inst.hud(), null, '吊椅上不叠提示带')

    // 落地：立刻交还 busy 与键位（绝不挡框架 F 离座），发结算
    rideRef.stage = 'landed'
    inst.step(0.1, t0 + FLY_STOP + 1, 0.85)
    assert.equal(inst.busy(), false)
    assert.equal(inst.keys(), null)
    const toasts = []
    for (let k = 0; k < 10; k++) {
      const msg = inst.takeToast()
      if (!msg) break
      toasts.push(typeof msg === 'string' ? msg : msg.text)
    }
    assert.ok(
      toasts.some(x => x.includes('奖券')),
      `未收到结算奖券提示: ${JSON.stringify(toasts)}`,
    )
    // 同一趟不重复结算
    inst.step(0.1, t0 + FLY_STOP + 2, 0.85)
    assert.equal(inst.takeToast(), null)

    rideRef.stage = 'idle'
    inst.step(0.1, t0 + FLY_CYCLE - 1, 0.85)
    inst.reset()
    inst.dispose()
    inst.dispose()
    assert.equal(ctx.extra.length, extra0, 'dispose 应撤回本项目障碍')
  }
})
