// V2-BLOCKFIX：人群近景方块游客与中圈色块兜底清零行为单测（烘焙未就绪态 + 高压近模满额；第三轮：移动密集帧容量、贴镜头高模、上座点叠人）。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// 园区模块链含 Vite 式无扩展名导入和裸 JSON 导入：注册解析钩子补 .ts、把 JSON 包成 ES 模块。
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
  const r = await next(url, ctx)
  // 烘焙模板在 Node 下烘不出来：把每个人群池的 baked 数组挂到 globalThis.__mldTestBaked，单测按需塞假模板（不塞 = 未就绪态）
  if (url.endsWith('/life/glol-people.ts')) {
    const k = 'const baked: GlolBakedTemplate[] = []'
    const src = String(r.source)
    if (!src.includes(k)) throw new Error('near-clear 钩子：glol-people.ts 里找不到 baked 声明')
    return { ...r, source: src.replace(k, 'const baked: GlolBakedTemplate[] = ((globalThis as any).__mldTestBaked ??= [], (globalThis as any).__mldTestBaked[(globalThis as any).__mldTestBaked.push([]) - 1])') }
  }
  return r
}`))

// blobTexture 走 canvasTexture：Node 下先补最小 document 桩。
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null }) }

const crowdMod = await import('./crowd.ts')
const { createToonSet } = await import('../style/toon.ts')
const { getPathQuery } = await import('../core/paths.ts')
const { floorAt } = await import('../../collision.ts')
const { MLD_PARK, returnDoorPoint } = await import('../../contract.ts')

const CLEAR = crowdMod.MID_CLEAR ?? { desktop: { m: 30, x: 8 }, mobile: { m: 24, x: 18 } }
const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

let specsOnce
const loadSpecs = () => (specsOnce ??= (async () => {
  const out = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    const spec = Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
    if (spec) out.push(spec)
  }
  return out
})())

// lag = 玩家落在相机后方多少米（0 = 常规跟拍；80 = 自由视角 / 乘坐机位离玩家远，近相机的人不在玩家近圈里）
for (const [tier, lag] of [['desktop', 0], ['mobile', 0], ['desktop', 80], ['mobile', 80]]) {
  test(`${tier} 档烘焙未就绪且高压满额时近景无方块游客、无近处中圈色块（玩家在相机后 ${lag} m）`, async () => {
    const specs = await loadSpecs()
    const door = returnDoorPoint()
    const exitPt = Array.isArray(door) ? door : [door.x, door.z]
    const px = MLD_PARK.arrival.x
    const pz = MLD_PARK.arrival.z
    const yaw = MLD_PARK.arrival.yaw
    const fx = -Math.sin(yaw)
    const fz = -Math.cos(yaw)
    const gy = floorAt(px, pz)
    const camX = px - fx * 3.5
    const camZ = pz - fz * 3.5

    const parent = new THREE.Group()
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 5000)
    camera.position.set(camX, gy + 1.7, camZ)
    camera.lookAt(px, gy + 1.2, pz)
    camera.updateMatrixWorld(true)
    parent.updateMatrixWorld(true)

    const projView = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const frustum = new THREE.Frustum().setFromProjectionMatrix(projView)
    const sphere = new THREE.Sphere()

    const crowd = crowdMod.createCrowd({
      tier,
      specs,
      paths: getPathQuery(),
      toon: createToonSet(tier),
      parent,
      obstacles: [],
      textures: [],
      spawn: [[px, pz]],
      exits: [exitPt],
      mascots: [],
      camera,
    })

    const clearM = CLEAR[tier].m
    const clearM2 = clearM * clearM
    const view = { x: camX - fx * lag, z: camZ - fz * lag, camX, camZ, yaw, speed: 0 }
    const nearViolations = []
    const midViolations = []
    let maxNearInFrustum = 0
    let totalMid = 0
    let totalCut = 0
    let minMidStat = Infinity
    const bakedSeen = []

    try {
      crowd.warm(40, [view.x, view.z])
      crowd.setPeak(true)
      crowd.setDrawScale(0.3)

      for (let f = 0; f < 120; f++) {
        crowd.step(1 / 30, view, 0)

        if (f < 110) continue
        let nearIn = 0
        for (const a of crowd.sim.agents) {
          if (a.activity === 'ride') continue
          const ay = floorAt(a.x, a.z) + 0.9
          const dx = a.x - camera.position.x
          const dy = ay - camera.position.y
          const dz = a.z - camera.position.z
          if (dx * dx + dy * dy + dz * dz > clearM2) continue
          sphere.center.set(a.x, ay, a.z)
          sphere.radius = 1.2
          if (frustum.intersectsSphere(sphere)) nearIn++
        }
        if (nearIn > maxNearInFrustum) maxNearInFrustum = nearIn

        const midMesh = parent.getObjectByName('mld-crowd-mid')
        if (midMesh && midMesh.visible) totalMid += midMesh.count

        const nearMesh = parent.getObjectByName('mld-crowd-near')
        if (nearMesh && nearMesh.visible && nearMesh.count > 0) {
          nearViolations.push(`第 ${f + 1} 帧 mld-crowd-near 仍可见且 count=${nearMesh.count}`)
        }
        if (midMesh && midMesh.visible) {
          const arr = midMesh.instanceMatrix.array
          const n = Math.min(midMesh.count, midMesh.instanceMatrix.count)
          for (let i = 0; i < n; i++) {
            const o = i * 16
            const mx = arr[o + 12] + arr[o + 4] * 0.9
            const my = arr[o + 13] + arr[o + 5] * 0.9
            const mz = arr[o + 14] + arr[o + 6] * 0.9
            const dist = Math.hypot(mx - camera.position.x, my - camera.position.y, mz - camera.position.z)
            if (dist <= clearM - 0.05) {
              midViolations.push(`第 ${f + 1} 帧 / 第 ${i} 个 / 距相机 ${dist.toFixed(2)} m（要求 > ${(clearM - 0.05).toFixed(2)} m）`)
            }
          }
        }
        const st = crowd.stats()
        bakedSeen.push(st.baked)
        totalCut += st.cut ?? 0
        if (st.midMin >= 0 && st.midMin < minMidStat) minMidStat = st.midMin
      }

      assert.ok(
        maxNearInFrustum >= 3,
        `防空测失败（${tier}）：第 111–120 帧相机 ${clearM} m 视锥内最多仅 ${maxNearInFrustum} 名模拟游客（需 ≥ 3），请换机位`,
      )
      assert.ok(totalMid > 0, `防空测失败（${tier}）：第 111–120 帧累计 mid 实例数为 0，远处色块应照常绘制`)
      assert.equal(
        nearViolations.length + midViolations.length,
        0,
        `近景方块游客 ${nearViolations.length} 帧次 / 近处中圈色块 ${midViolations.length} 个次（≤ ${clearM} m）：\n` +
          [...nearViolations.slice(0, 3), ...midViolations.slice(0, 8)].join('\n'),
      )
      assert.ok(totalCut > 0, `防空测失败（${tier}）：第 111–120 帧 stats().cut 累计 0——离相机 ${clearM} m 内的人应被隐去`)
      assert.ok(Number.isFinite(minMidStat) && minMidStat > clearM - 0.05, `stats().midMin = ${minMidStat} m，应 > ${clearM - 0.05} m`)
      assert.deepEqual([...new Set(bakedSeen)], [0], `Node 无烘焙态 stats().baked 应恒为 0，实际 ${[...new Set(bakedSeen)].join(',')}`)
    } finally {
      crowd.dispose()
    }
  })
}

test('clearAdmit：模板没到不画；常规名额先用，满了按 x 借位，不超实例容量', () => {
  const { clearAdmit } = crowdMod
  assert.equal(typeof clearAdmit, 'function', 'crowd.ts 应导出 clearAdmit')
  // (baked, used, cap, size, lent, x)
  assert.equal(clearAdmit(false, 0, 16, 34, 0, 18), 0, '未就绪：一律不画')
  assert.equal(clearAdmit(true, 5, 16, 34, 0, 18), 1, '常规名额有空：走常规，不扣借位')
  assert.equal(clearAdmit(true, 16, 16, 34, 0, 18), 2, '常规满、借位有余：借')
  assert.equal(clearAdmit(true, 16, 16, 34, 18, 18), 0, '借位用尽：不画')
  assert.equal(clearAdmit(true, 34, 16, 34, 0, 18), 0, '实例容量满：不画')
  const { desktop, mobile } = crowdMod.MID_CLEAR
  const peak = 16
  for (const [tier, c] of [['desktop', desktop], ['mobile', mobile]]) {
    const size = c.size ?? crowdMod.LIFE_DRAW[tier].near
    assert.ok(size >= crowdMod.LIFE_DRAW[tier].near, `${tier}：近模实例容量不小于常规近圈名额`)
    assert.ok(peak + c.x <= size, `${tier}：峰值名额 + 借位不超实例容量`)
  }
  assert.ok(desktop.x <= mobile.x && desktop.m >= mobile.m, '桌面借位更紧、清空半径更大')
})

// 第三轮：第二轮实测移动秋千上座帧离相机 24 m 内最多 53 人（34 画 + 19 借不到不画，一隐一现）。
const DENSE_MOBILE = 53

test('移动档密集上座帧：24 m 内 53 人全部借到近模，常规名额 16 / 17（峰值 / 半压）起借都不缺人', () => {
  const { clearAdmit, LIFE_DRAW } = crowdMod
  const c = crowdMod.MID_CLEAR.mobile
  const size = c.size ?? LIFE_DRAW.mobile.near
  for (const cap of [16, Math.round(LIFE_DRAW.mobile.near * 0.5)]) {
    let used = cap
    let lent = 0
    let cut = 0
    for (let i = cap; i < DENSE_MOBILE; i++) {
      const r = clearAdmit(true, used, cap, size, lent, c.x)
      if (r === 0) cut++
      else {
        used++
        if (r === 2) lent++
      }
    }
    assert.equal(cut, 0, `常规名额 ${cap}：${DENSE_MOBILE} 人里 ${cut} 人借不到近模（实例容量 ${size}、借位 ${c.x}）`)
  }
})

test('移动档近模实例缓冲按借位容量分配（圆影缓冲与烘焙环同口径，满借不越界）', async () => {
  const prevLoc = globalThis.location
  Object.defineProperty(globalThis, 'location', { value: { search: '?mldNpcMode=baseline' }, configurable: true })
  const specs = await loadSpecs()
  const parent = new THREE.Group()
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 5000)
  const crowd = crowdMod.createCrowd({
    tier: 'mobile',
    specs,
    paths: getPathQuery(),
    toon: createToonSet('mobile'),
    parent,
    obstacles: [],
    textures: [],
    spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]],
    exits: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]],
    mascots: [],
    camera,
  })
  try {
    const shadow = parent.getObjectByName('mld-crowd-shadow')
    assert.ok(shadow, '应有 mld-crowd-shadow')
    assert.ok(shadow.instanceMatrix.count >= DENSE_MOBILE, `圆影实例容量 ${shadow.instanceMatrix.count} < 密集帧 ${DENSE_MOBILE} 人`)
  } finally {
    crowd.dispose()
    if (prevLoc === undefined) delete globalThis.location
    else Object.defineProperty(globalThis, 'location', { value: prevLoc, configurable: true })
  }
})

test('移动档贴镜头高模：3 m 内最近 N 人在峰值 / 压力档仍画高模，桌面峰值整档关；三角增量守 160k 余量', async () => {
  const { hdCap, LIFE_DRAW } = crowdMod
  assert.equal(typeof hdCap, 'function', 'crowd.ts 应导出 hdCap')
  const { GLOL_PEOPLE_BUDGET } = await import('./glol-people.ts')
  const m = GLOL_PEOPLE_BUDGET.mobile
  const d = GLOL_PEOPLE_BUDGET.desktop
  assert.ok(m.nearTris >= 1000, `移动高模档 ${m.nearTris} △ 太低（贴镜头 210 △ 头部尖刺）`)
  assert.ok(m.nearMax >= 5 && m.nearDist > 0 && m.nearDist <= 3.5 && m.nearPeak === true, '移动高模档只覆盖贴镜头的最近几人')
  const pk = m.nearPeak ? m.nearMax : 0
  assert.equal(hdCap(true, 0.5, m.nearMax, pk), m.nearMax, '移动峰值档保满额')
  assert.equal(hdCap(false, 0.3, m.nearMax, pk), m.nearMax, '移动压力档保满额')
  assert.equal(hdCap(true, 1, d.nearMax, 0), 0, '桌面峰值档整档关')
  assert.equal(hdCap(false, 0.5, d.nearMax, 0), Math.round(d.nearMax * 0.5), '桌面压力档按比例收')
  // 第二轮移动峰值 141.7k △、红线 160k：容量增量（多出的实例全满）+ 高模增量（N 人全在 3 m 内）≤ 14k
  const size = crowdMod.MID_CLEAR.mobile.size ?? LIFE_DRAW.mobile.near
  const extra = (size - LIFE_DRAW.mobile.near) * m.bakeTris + m.nearMax * (m.nearTris - m.bakeTris)
  assert.ok(extra <= 14_000, `移动三角增量 ${extra} △ 超 14k 余量`)
})

test('移动档贴镜头高模（烘焙就绪）：头肩在画面里、离相机 3 m 内的人先拿 1100 △ 档，画面外 / 3 m 外 / 0.8 m 内不占名额', async () => {
  const prevLoc = globalThis.location
  Object.defineProperty(globalThis, 'location', { value: { search: '?mldNpcMode=baseline' }, configurable: true })
  const specs = await loadSpecs()
  const { GLOL_PEOPLE_BUDGET } = await import('./glol-people.ts')
  const m = GLOL_PEOPLE_BUDGET.mobile
  const parent = new THREE.Group()
  parent.updateMatrixWorld(true)
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 5000)
  const px = MLD_PARK.arrival.x
  const pz = MLD_PARK.arrival.z
  const crowd = crowdMod.createCrowd({
    tier: 'mobile',
    specs,
    paths: getPathQuery(),
    toon: createToonSet('mobile'),
    parent,
    obstacles: [],
    textures: [],
    spawn: [[px, pz]],
    exits: [[px, pz]],
    mascots: [],
    camera,
  })
  const list = globalThis.__mldTestBaked?.at(-1)
  assert.ok(Array.isArray(list), '测试钩子没挂上人群池 baked 数组')
  // 假模板：常规档 / 高模档几何只为实例缓冲（Node 不画）；模板数按移动预算
  for (let t = 0; t < m.templates; t++) {
    list.push({
      geometry: new THREE.IcosahedronGeometry(0.4, 2),
      nearGeometry: m.nearTris > 0 ? new THREE.IcosahedronGeometry(0.4, 4) : null,
      tpl: t,
      age: [1, 2, 0, 3][t] ?? 1,
      height: 1.7,
      shirt: [0.5, 0.4, 0.3],
      pants: [0.2, 0.2, 0.3],
      tone: 0,
      tris: m.bakeTris,
    })
  }
  const frustum = new THREE.Frustum()
  const sphere = new THREE.Sphere()
  const pv = new THREE.Matrix4()
  const hdMax = m.nearDist + 0.05
  let hdFrames = 0
  let hdTotal = 0
  const bad = []
  try {
    const view = { x: px, z: pz, camX: px, camZ: pz, yaw: MLD_PARK.arrival.yaw, speed: 0 }
    crowd.warm(40, [px, pz])
    crowd.setPeak(true)
    crowd.setDrawScale(0.3)
    for (let f = 0; f < 90; f++) {
      // 相机跟拍人最挤的地方：选 4 m 内邻居最多的行人，站在其 −x 侧 2 m、高 1.6 m 看身体中段（身旁 / 身后 / 3 m 外都有人）
      let best = null
      let bn = -1
      const ags = crowd.sim.agents.filter(a => a.activity !== 'ride')
      for (const a of ags) {
        let n = 0
        for (const b of ags) if (Math.abs(b.x - a.x) < 4 && Math.abs(b.z - a.z) < 4) n++
        if (n > bn) {
          bn = n
          best = a
        }
      }
      const ay = floorAt(best.x, best.z)
      camera.position.set(best.x - 2, ay + 1.6, best.z)
      camera.lookAt(best.x, ay + 0.9, best.z)
      camera.updateMatrixWorld(true)
      view.camX = camera.position.x
      view.camZ = camera.position.z
      view.x = best.x
      view.z = best.z
      crowd.step(1 / 30, view, 0)
      if (f < 30) continue
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      frustum.setFromProjectionMatrix(pv)
      let hd = 0
      parent.traverse(o => {
        if (!/^mld-crowd-glol-baked-hd-\d+$/.test(o.name) || !o.visible) return
        const A = o.instanceMatrix.array
        for (let i = 0; i < o.count; i++) {
          const k = i * 16
          // 头肩点 = 脚底沿身体上方 1.45 × 体型（尖刺出在头上），判定球 0.3 m
          sphere.center.set(A[k + 12] + A[k + 4] * 1.45, A[k + 13] + A[k + 5] * 1.45, A[k + 14] + A[k + 6] * 1.45)
          sphere.radius = 0.3
          const d = sphere.center.distanceTo(camera.position)
          if (d > hdMax || d < 0.75 || !frustum.intersectsSphere(sphere)) bad.push(`第 ${f + 1} 帧 ${o.name}#${i} 距相机 ${d.toFixed(2)} m / 画面内 ${frustum.intersectsSphere(sphere)}`)
          hd++
        }
      })
      const st = crowd.stats()
      assert.equal(st.hd, hd, `stats().hd = ${st.hd} 与高模环实例数 ${hd} 不符`)
      assert.ok(hd <= m.nearMax, `高模 ${hd} 人超名额 ${m.nearMax}`)
      if (hd > 0) hdFrames++
      hdTotal += hd
    }
    assert.ok(hdFrames >= 30, `跟拍 60 帧里只有 ${hdFrames} 帧画了高模（贴镜头的人应改画高模档）`)
    assert.equal(bad.length, 0, `高模名额给了画面外 / 3 m 外 / 贴镜头被挖掉的人：\n${bad.slice(0, 6).join('\n')}`)
  } finally {
    crowd.dispose()
    if (prevLoc === undefined) delete globalThis.location
    else Object.defineProperty(globalThis, 'location', { value: prevLoc, configurable: true })
  }
  assert.ok(hdTotal > 0)
})

test('上座点叠人：原地等上座的人同一点只画编号最小的一位，站进玩家身体里的不画（秋千上座帧 2 m 处厘米内叠 13 人）', async () => {
  const prevLoc = globalThis.location
  Object.defineProperty(globalThis, 'location', { value: { search: '?mldNpcMode=baseline' }, configurable: true })
  const specs = await loadSpecs()
  const { GLOL_PEOPLE_BUDGET } = await import('./glol-people.ts')
  const m = GLOL_PEOPLE_BUDGET.mobile
  const parent = new THREE.Group()
  parent.updateMatrixWorld(true)
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 5000)
  const px = MLD_PARK.arrival.x
  const pz = MLD_PARK.arrival.z
  const crowd = crowdMod.createCrowd({
    tier: 'mobile',
    specs,
    paths: getPathQuery(),
    toon: createToonSet('mobile'),
    parent,
    obstacles: [],
    textures: [],
    spawn: [[px, pz]],
    exits: [[px, pz]],
    mascots: [],
    camera,
  })
  const list = globalThis.__mldTestBaked?.at(-1)
  assert.ok(Array.isArray(list), '测试钩子没挂上人群池 baked 数组')
  for (let t = 0; t < m.templates; t++) {
    list.push({
      geometry: new THREE.IcosahedronGeometry(0.4, 2),
      nearGeometry: m.nearTris > 0 ? new THREE.IcosahedronGeometry(0.4, 4) : null,
      tpl: t,
      age: [1, 2, 0, 3][t] ?? 1,
      height: 1.7,
      shirt: [0.5, 0.4, 0.3],
      pants: [0.2, 0.2, 0.3],
      tone: 0,
      tris: m.bakeTris,
    })
  }
  // 模拟冻结：13 人原地等上座、叠在相机前 2 m 同一点（厘米内错开），另 1 人在 1.2 m 外照常画
  const sim = crowd.sim
  const K = 13
  const gy = floorAt(px, pz)
  const sx = px + 2
  const stack = sim.agents.slice(0, K)
  const other = sim.agents[K]
  stack.forEach((a, k) => {
    a.x = sx + (k % 3) * 0.01
    a.z = pz + Math.floor(k / 3) * 0.01
    a.activity = 'board'
  })
  other.x = sx
  other.z = pz + 1.2
  other.activity = 'board'
  const shown = [...stack, other]
  // 由远到近给（逆编号），确认留下的是编号最小的而不是先到的
  const order = [...shown].reverse()
  sim.step = () => {}
  sim.nearAgents = (_f, _r, _n, out) => {
    const o = out ?? []
    o.length = 0
    for (const a of order) o.push(a)
    return o
  }
  sim.flowMoving = () => false
  sim.flowSeat = () => null
  sim.flowStage = () => null
  camera.position.set(px, gy + 1.6, pz)
  camera.lookAt(sx, gy + 0.9, pz)
  camera.updateMatrixWorld(true)
  const at = (x0, z0) => {
    let n = 0
    parent.traverse(o => {
      if (!/^mld-crowd-glol-baked-(hd-)?\d+$/.test(o.name) || !o.visible) return
      const A = o.instanceMatrix.array
      for (let i = 0; i < o.count; i++) if (Math.hypot(A[i * 16 + 12] - x0, A[i * 16 + 14] - z0) < 0.3) n++
    })
    return n
  }
  try {
    const view = { x: px - 1, z: pz, camX: px, camZ: pz, yaw: 0, speed: 0 }
    for (let f = 0; f < 6; f++) {
      crowd.step(1 / 30, view, 0)
      const st = crowd.stats()
      assert.equal(at(sx, pz), 1, `第 ${f + 1} 帧：上座点画了 ${at(sx, pz)} 人（同一点应只画 1 人）`)
      assert.equal(at(sx, pz + 1.2), 1, `第 ${f + 1} 帧：1.2 m 外的等上座者被误删`)
      assert.equal(st.stack, K - 1, `stats().stack = ${st.stack}，应为 ${K - 1}`)
    }
    // 留下的是编号最小的那位：把它挪开 1 m，下一位（编号次小）接上，点上仍只 1 人
    stack[0].x = sx - 1
    crowd.step(1 / 30, view, 0)
    assert.equal(at(sx, pz), 1, '最小编号离开的首帧就由次小接上，上座点不空闪')
    crowd.step(1 / 30, view, 0)
    assert.equal(at(sx, pz), 1, '最小编号离开后上座点应由下一位接上、仍只画 1 人')
    assert.equal(crowd.stats().stack, K - 2)
    // 玩家站到上座点上：那一堆人都站在玩家身体里，全不画
    view.x = sx
    view.z = pz
    crowd.step(1 / 30, view, 0)
    assert.equal(at(sx, pz), 0, '玩家站在上座点上时不应再画叠在玩家身体里的人')
  } finally {
    crowd.dispose()
    if (prevLoc === undefined) delete globalThis.location
    else Object.defineProperty(globalThis, 'location', { value: prevLoc, configurable: true })
  }
})
