import assert from 'node:assert/strict'
import {register} from 'node:module'
import { test as nodeTest } from 'node:test'

// 12-10 重做：V3 跑酷壳（拾珠 / 涡流 / 记分牌 / 明信片）已不挂，seat.ts 换了接口（无 dispatch.pose）；
// 本文件测的是不再引用的孤儿模块，整文件跳过，待总调度清理。
const test = (name, ...rest) => nodeTest.skip(name, rest.at(-1))

// 同 surf.test.mjs：补无扩展名导入与裸 JSON（只影响本测试进程）。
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

/** 真实水道：surfRide 只要轨道，不建模型——给它一个什么都吞的假 ParkBuild。 */
let real = null
async function surf() {
  if (real) return real
  const {surfRide, surfPose} = await import('../../lands/pacific/boats.ts')
  const sink = () => {
    const p = new Proxy(() => {}, {
      get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : p),
      apply: () => p,
    })
    return p
  }
  const sf = surfRide(sink(), true)
  const {surfDispatch} = await import('./seat.ts')
  const dispatch = surfDispatch((phase, boat, out) => surfPose(sf, phase, boat, out))
  const {buildRoute} = await import('./route.ts')
  real = {sf, dispatch, route: buildRoute((u, out) => dispatch.pose(u, 0, out))}
  return real
}

function ctxOf(tier, toon) {
  return {
    toon,
    tier,
    player: {x: 0, z: 0, walkTo() {}, stopWalk() {}},
    agents: [],
    paths: null,
    extra: [],
    blocked: () => false,
    setBusy() {},
  }
}

function finite(arr, label) {
  for (let i = 0; i < arr.length; i++) assert.ok(Number.isFinite(arr[i]), `${label}[${i}] 非有限值`)
}

test('dress：冲浪工坊 + 黄铜画廊合批预算，中板彩蛋变色复原', async () => {
  const {Bucket, Kit} = await import('../../../kit.ts')
  const {drawRack, drawPhotoGallery, createBoardEgg} = await import('./dress.ts')
  for (const tier of ['desktop', 'mobile']) {
    const mobile = tier === 'mobile'
    const bucket = new Bucket()
    const k = new Kit(bucket)
    const rack = drawRack(k, {x: 120, z: 12, yaw: 0.4}, mobile)
    drawPhotoGallery(k, 125, 15, mobile)
    const geo = bucket.build()
    assert.ok(geo)
    const tri = geo.attributes.position.count / 3
    assert.ok(tri <= (mobile ? 1400 : 2800), `${tier} ${tri} △`)
    assert.equal(rack.obstacle.hw, 1.15)
    assert.equal(rack.obstacle.label, 'mod:pacific.surf')
    const [a, b] = rack.egg
    assert.ok(b > a && b <= geo.attributes.position.count)
    const egg = createBoardEgg(geo, rack.egg)
    const colors = geo.attributes.color.array
    const before = colors.slice(a * 3, b * 3)
    egg.paint(0xffd08a)
    assert.notDeepEqual(colors.slice(a * 3, b * 3), before)
    egg.reset()
    assert.deepEqual(colors.slice(a * 3, b * 3), before)
    finite(geo.attributes.position.array, `${tier} dress position`)
    geo.dispose()
    console.log('dress', tier, tri, 'triangles')
  }
})

test('stage：真实航线上 1 DC 雕塑舞台，巨拱净空与水桩包络达标', async () => {
  const {dispatch, route} = await surf()
  const {createToonSet} = await import('../../style/toon.ts')
  const {createSurfStage} = await import('./stage.ts')
  const {HULL_HW, sample} = await import('./haul.ts')
  for (const tier of ['desktop', 'mobile']) {
    const ctx = ctxOf(tier, createToonSet(tier))
    const stage = createSurfStage(ctx, (u, out) => dispatch.pose(u, 0, out), route)
    assert.ok(stage.mesh.isMesh)
    assert.ok(!Array.isArray(stage.mesh.material), '必须单材质 1 DC')
    assert.equal(stage.tri, Math.round(stage.mesh.geometry.attributes.position.count / 3))
    assert.ok(stage.tri <= (tier === 'mobile' ? 1100 : 2600), `${tier} ${stage.tri} △`)
    finite(stage.mesh.geometry.attributes.position.array, `${tier} stage position`)
    const meta = stage.mesh.userData.surfStage
    assert.equal(meta.arches.length, 3)
    for (const a of meta.arches) {
      assert.ok(a.clearW >= 3.4, `净空宽 ${a.clearW}`)
      assert.ok(a.clearH >= 3.6, `净空高 ${a.clearH}`)
    }
    assert.ok(Number.isFinite(meta.gate.x) && Number.isFinite(meta.gate.z))
    assert.equal(meta.piles.length, 8)
    for (const p of meta.piles) {
      const cap = sample(route, p.lat < 0 ? route.capL : route.capR, p.s)
      assert.ok(Math.abs(p.lat) >= cap + HULL_HW + 1.1 - 1e-6, `水桩挡船 s=${p.s}`)
    }
    assert.deepEqual(stage.mesh.userData.hideM, {desktop: 75, mobile: 45})
    stage.dispose()
    console.log('stage', tier, stage.tri, 'triangles')
  }
})

test('vfx：严格 2 子节点，全事件驱动后缓冲区无 NaN，可释放', async () => {
  const {dispatch, route} = await surf()
  const {createToonSet} = await import('../../style/toon.ts')
  const {createSurfVfx} = await import('./vfx.ts')
  const {layoutRings, sOfPhase} = await import('./haul.ts')
  const rings = layoutRings(route)
  assert.ok(rings.length >= 1)
  for (const tier of ['desktop', 'mobile']) {
    const ctx = ctxOf(tier, createToonSet(tier))
    const vfx = createSurfVfx(ctx, (u, out) => dispatch.pose(u, 0, out), route, rings)
    assert.equal(vfx.group.children.length, 2, '严格 fxMesh + particles')
    const [fxMesh, particles] = vfx.group.children
    assert.ok(fxMesh.isMesh && particles.isPoints)
    assert.ok(fxMesh.material.transparent && !fxMesh.material.depthWrite)
    const tri = fxMesh.geometry.attributes.position.count / 3
    assert.equal(vfx.tri, Math.round(tri))
    assert.ok(tri <= (tier === 'mobile' ? 650 : 1250), `${tier} fx ${tri} △`)
    assert.equal(particles.geometry.attributes.position.count, tier === 'mobile' ? 140 : 320)

    vfx.burstPickup(92, 0.2, -2.5, 'normal')
    vfx.burstPickup(92, 0.2, -2.5, 'gold')
    vfx.burstPickup(92, 0.2, -2.5, 'relic')
    vfx.burstSplash(94.6, -2.7, 1.5)
    vfx.burstRing(90, -2)
    vfx.burstFirework(96, 4, -2, 'royal')
    vfx.burstDock(112, 1, 14)

    const dt = 1 / 30
    const modes = ['none', 'jade', 'gold', 'royal']
    let t = 0
    for (let step = 0; step <= 300; step++) {
      const u = (step / 300) * 60
      t += dt
      const phaseFn = boat => (u + boat * 20) % 60
      const poseFn = (boat, out) => dispatch.pose(phaseFn(boat), boat, out)
      const state = {
        t,
        dt,
        night: step > 150 ? 1 : 0,
        riding: u >= 10 && u < 55,
        u,
        s: sOfPhase(route, u),
        helmLat: Math.sin(u) * 0.8,
        helmV: Math.cos(u * 0.7),
        boost: u > 34 && u < 40 ? 1 : 0,
        fever: u > 42 && u < 48 ? 1 : 0,
        wavePulse: u > 38 && u < 38.5 ? 1 : 0,
        archSpray: u > 36 && u < 42 ? (u - 36) / 6 : null,
        wakeHex: 0xffc94a,
        fireworkMode: modes[Math.floor(u / 15) % 4],
        rings,
        ringPassed: rings.map((_, i) => u > 34 + i * 3),
      }
      vfx.update(poseFn, phaseFn, state)
      if (step % 50 === 0) {
        for (const name of ['position', 'aKind', 'aUv', 'aMeta'])
          finite(fxMesh.geometry.attributes[name].array, `${tier} fx ${name} @u=${u}`)
        for (const name of ['position', 'aColor', 'aSize', 'aKind', 'aPhase'])
          finite(particles.geometry.attributes[name].array, `${tier} pt ${name} @u=${u}`)
        const un = fxMesh.material.uniforms
        for (const key of [
          'uTime',
          'uNight',
          'uVolcanoPulse',
          'uSplashT',
          'uWavePulse',
          'uBoost',
          'uFever',
          'uHelmV',
          'uWakeFade',
        ])
          assert.ok(Number.isFinite(un[key].value), `${key} 非有限`)
        finite(un.uRingState.value.toArray(), 'uRingState')
        finite(un.uBoatMat.value.elements, 'uBoatMat')
        finite(un.uWakeColor.value.toArray(), 'uWakeColor')
      }
    }
    // 夜场 3 盏点光挂 fxMesh（不占 group 子节点），夜晚点亮
    const lights = fxMesh.children.filter(c => c.isPointLight)
    assert.equal(lights.length, 3, '夜场 3 盏 PointLight 挂 fxMesh')
    for (const l of lights) assert.ok(l.visible && l.intensity > 0, '夜晚点光应点亮')
    // 不在航线（s = NaN）的码头帧也要稳
    vfx.update(
      (boat, out) => dispatch.pose(0, boat, out),
      () => 0,
      {
        t,
        dt,
        night: 0,
        riding: false,
        u: 0,
        s: NaN,
        helmLat: 0,
        helmV: 0,
        boost: 0,
        fever: 0,
        wavePulse: 0,
        archSpray: null,
        wakeHex: 0xffc94a,
        fireworkMode: 'none',
        rings,
        ringPassed: rings.map(() => false),
      },
    )
    finite(fxMesh.geometry.attributes.position.array, `${tier} fx 码头帧`)
    for (const l of lights) assert.ok(!l.visible, '白天点光应隐藏零开销')
    vfx.setVisible(false)
    assert.equal(vfx.group.visible, false)
    vfx.setVisible(true)
    vfx.dispose()
    assert.equal(vfx.group.children.length, 0)
    assert.equal(fxMesh.children.length, 0, 'dispose 应移除并清空点光')
    console.log('vfx', tier, tri, 'triangles')
  }
})

test('vfx：次局 ringPassed 复位复原加速环 + wakeHist 离水清零不拉丝', async () => {
  const {dispatch, route} = await surf()
  const {createToonSet} = await import('../../style/toon.ts')
  const {createSurfVfx} = await import('./vfx.ts')
  const {layoutRings, sOfPhase} = await import('./haul.ts')
  const rings = layoutRings(route)
  const ctx = ctxOf('desktop', createToonSet('desktop'))
  const vfx = createSurfVfx(ctx, (u, out) => dispatch.pose(u, 0, out), route, rings)
  const [fxMesh] = vfx.group.children
  const pos = fxMesh.geometry.attributes.position.array
  const kind = fxMesh.geometry.attributes.aKind.array
  const wakeIdx = []
  for (let i = 0; i < kind.length; i++) if (kind[i] === 4) wakeIdx.push(i)
  assert.ok(wakeIdx.length > 0)
  const wakeSpread = () => {
    let maxD = 0
    for (const i of wakeIdx) {
      for (const j of wakeIdx) {
        const d = Math.hypot(pos[i * 3] - pos[j * 3], pos[i * 3 + 2] - pos[j * 3 + 2])
        if (d > maxD) maxD = d
      }
    }
    return maxD
  }
  const dt = 0.12
  const frame = (u, passed, riding = true) => {
    const phaseFn = boat => (u + boat * 20) % 60
    vfx.update((boat, out) => dispatch.pose(phaseFn(boat), boat, out), phaseFn, {
      t: u,
      dt,
      night: 0,
      riding,
      u,
      s: sOfPhase(route, u),
      helmLat: 0,
      helmV: 0,
      boost: 0,
      fever: 0,
      wavePulse: 0,
      archSpray: null,
      wakeHex: 0xffc94a,
      fireworkMode: 'none',
      rings,
      ringPassed: rings.map(() => passed),
    })
  }
  // 首局：全环穿过并推进到满进度（fade = 0 隐身）
  for (let k = 0; k < 8; k++) frame(31 + k * 0.15, true)
  const un = fxMesh.material.uniforms
  assert.deepEqual(un.uRingState.value.toArray(), [1, 1, 1, 1])
  assert.ok(wakeSpread() > 1.5, `在水面尾流应展开，实际 ${wakeSpread()}`)
  // 次局：ringPassed 复位 → 加速环复原可见
  frame(32.2, false)
  assert.deepEqual(un.uRingState.value.toArray(), [0, 0, 0, 0])
  // 离水码头帧清空 wakeHist；回水首帧只收在船首单节点（半宽 1.08），不从码头拉丝穿场
  frame(0, false, false)
  frame(31, false)
  assert.ok(wakeSpread() <= 2.3, `次局首帧尾流应收敛船首两舷，实际 ${wakeSpread()}`)
  vfx.dispose()
})
