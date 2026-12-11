import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test as nodeTest } from 'node:test'

// 12-10 重做：V3 跑酷壳（拾珠 / 涡流 / 记分牌 / 明信片）已不挂，seat.ts 换了接口（无 dispatch.pose）；
// 本文件测的是不再引用的孤儿模块，整文件跳过，待总调度清理。
const test = (name, ...rest) => nodeTest.skip(name, rest.at(-1))

// 同 route.test.mjs：补无扩展名导入与裸 JSON（只影响本测试进程）。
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

const R2D = 180 / Math.PI
/** 落水（白槽尾 K9）相位，与 route.ts U_SPLASH 一致。 */
const U_SPLASH = 30.4
/** 回港急弯：视线从北扫到南必须越过东岸的那段相位（s ≈ 33–42 m）。 */
const HAIRPIN = [48.5, 54]

/** 真实水道（同 route.test.mjs：surfRide 只要轨道，给它一个什么都吞的假 ParkBuild）。 */
let real = null
async function surf() {
  if (real) return real
  const { surfRide, surfPose } = await import('../../lands/pacific/boats.ts')
  const sink = () => {
    const p = new Proxy(function () {}, {
      get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : p),
      apply: () => p,
    })
    return p
  }
  const sf = surfRide(sink(), true)
  const { surfDispatch } = await import('./seat.ts')
  real = { sf, dispatch: surfDispatch((phase, boat, out) => surfPose(sf, phase, boat, out)) }
  return real
}

/**
 * 整班乘坐（60 fps，不打舵）：座位函数 → 相机复本 surfView（与 ride-camera 第一视角同一缓动）。
 * 每帧记相位、水平朝向、俯角、视线中心前方 10 m 是否在水里。
 */
async function rideFrames(aimOn) {
  const THREE = await import('three')
  const { dispatch } = await surf()
  const { surfAim, surfCam, surfView } = await import('./seat.ts')
  const { isWater } = await import('../../../collision.ts')
  const { rideDuration } = await import('../../play/ride-flow.ts')
  const duration = rideDuration(50)
  surfAim.on = aimOn
  surfCam.slot = 6
  surfCam.w = 0
  const eye = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const dt = 1 / 60
  const t0 = 1000
  const out = []
  for (let k = 0; k * dt <= duration + 1e-9; k++) {
    const rideT = k * dt
    const t = t0 + rideT
    surfCam.w = Math.min(1, rideT / 0.9)
    dispatch.seat(t, eye, fwd, { stage: 'ride', rideT, slot: 6 })
    const d = surfView.dir
    const hl = Math.hypot(d.x, d.z)
    out.push({
      rideT,
      u: dispatch.phaseAt(t),
      yaw: Math.atan2(d.x, d.z),
      cosp: hl,
      dir: d.clone(),
      wet: isWater(surfView.eye.x + (d.x / hl) * 10, surfView.eye.z + (d.z / hl) * 10),
    })
  }
  surfAim.on = true
  surfCam.w = 0
  surfCam.slot = -1
  return out
}

const spans = frames => {
  const s = []
  for (const f of frames) {
    const l = s.at(-1)
    if (l && f.rideT - l[1] < 0.03) l[1] = f.rideT
    else s.push([f.rideT, f.rideT])
  }
  return s.map(([a, b]) => `${a.toFixed(1)}–${b.toFixed(1)} s`).join('、')
}

test('视线看水：落水后视线中心前方 10 m 只在回港急弯扫过东岸那一下落岸', async () => {
  const before = await rideFrames(false)
  const after = await rideFrames(true)
  const post = f => f.u >= U_SPLASH
  const every = f => Math.abs(f.rideT / 0.5 - Math.round(f.rideT / 0.5)) < 1e-6
  for (const [tag, fr] of [['修前', before], ['修后', after]]) {
    const s05 = fr.filter(every)
    const p05 = s05.filter(post)
    console.log(`${tag}：每 0.5 s 落水 ${s05.filter(f => f.wet).length}/${s05.length}，落水后 ${p05.filter(f => f.wet).length}/${p05.length}；落水后落岸 ${spans(fr.filter(f => post(f) && !f.wet))}`)
  }
  // 修前：落水左钩弯与回港急弯 + 进港都看岸（合计 > 5 s）
  assert.ok(before.filter(f => post(f) && !f.wet).length / 60 > 5)
  // 修后：落水后落岸只剩回港急弯扫过东岸，≤ 1.5 s
  const land = after.filter(f => post(f) && !f.wet)
  assert.ok(land.length / 60 <= 1.5, `落岸 ${(land.length / 60).toFixed(2)} s`)
  for (const f of land) assert.ok(f.u >= HAIRPIN[0] && f.u <= HAIRPIN[1], `急弯外落岸 rideT ${f.rideT.toFixed(2)} u ${f.u.toFixed(2)}`)
  // 每 0.5 s 采样：落水后只有急弯那两三个点落岸
  const p05 = after.filter(f => post(f) && every(f))
  assert.ok(p05.filter(f => !f.wet).length <= 3, `0.5 s 采样落岸 ${p05.filter(f => !f.wet).length}`)
  // 落水前（码头候船 → 链条坡 → 火山顶）船在陆上滑槽里，视线前方本来就是火山 / 码头：修前修后同一套
  for (let i = 0; i < after.length; i++) if (after[i].rideT < 13.5) assert.ok(Math.abs(after[i].yaw - before[i].yaw) < 1e-9, `rideT ${after[i].rideT}`)
})

test('偏航角速度：画面水平转速 ≤ 90°/s，平水面上偏航 ≤ 90°/s，不跳帧', async () => {
  const { AIM_RATE_CAP } = await import('./aim.ts')
  const fr = await rideFrames(true)
  const dt = 1 / 60
  let pan = 0
  let flat = 0
  let step = 0
  for (let i = 1; i < fr.length; i++) {
    const f = fr[i]
    if (f.rideT < 1) continue // 0.9 s 缓入（座位 → 船头机位）
    const d = Math.atan2(Math.sin(f.yaw - fr[i - 1].yaw), Math.cos(f.yaw - fr[i - 1].yaw))
    const r = Math.abs(d) / dt
    // 俯冲时俯角约 −57°：同样的偏航在画面里只扫 cos(俯角) 倍
    pan = Math.max(pan, r * f.cosp)
    if (f.u >= U_SPLASH + 1) flat = Math.max(flat, r)
    step = Math.max(step, f.dir.angleTo(fr[i - 1].dir))
  }
  console.log(`画面水平转速峰 ${(pan * R2D).toFixed(1)}°/s，平水面偏航峰 ${(flat * R2D).toFixed(1)}°/s，单帧最大转角 ${(step * R2D).toFixed(2)}°`)
  assert.ok(pan <= AIM_RATE_CAP, `水平转速 ${(pan * R2D).toFixed(1)}°/s`)
  assert.ok(flat <= AIM_RATE_CAP, `平水面偏航 ${(flat * R2D).toFixed(1)}°/s`)
  assert.ok(step < 2 / R2D, `单帧转角 ${(step * R2D).toFixed(2)}°`)
})

test('修正表：只动俯冲落水、回港急弯和进港；池里 S 弯与导流槽不变；结果确定', async () => {
  const THREE = await import('three')
  const { dispatch } = await surf()
  const { AIM, aimAt, planAim } = await import('./aim.ts')
  const { SURF_HELM_CAM } = await import('./seat.ts')
  const tab = dispatch.aim()
  assert.equal(dispatch.aim(), tab, '只排一次')
  for (let u = 0; u < AIM.from - 1; u += 0.25) assert.equal(aimAt(tab, u), 0)
  let mid = 0
  for (let u = 36; u <= 48; u += 0.05) mid = Math.max(mid, Math.abs(aimAt(tab, u)))
  assert.ok(mid < 0.5 / R2D, `池里 S 弯 / 导流槽修正 ${(mid * R2D).toFixed(2)}°`)
  let big = 0
  for (let u = 29; u <= 33; u += 0.05) big = Math.max(big, aimAt(tab, u))
  assert.ok(big > 30 / R2D, '落水左钩弯提前转向弯里')
  assert.equal(aimAt(tab, 75), tab.d.at(-1), 'landed 缓回座位时停在终点值')
  const again = planAim((u, out) => dispatch.pose(u, 0, out), new THREE.Vector3(0, SURF_HELM_CAM.y, SURF_HELM_CAM.z), SURF_HELM_CAM.ahead, 0.5, 60)
  assert.deepEqual([...again.d], [...tab.d])
})
