// V2-BLOCKFIX 第二轮：人群近景方块游客与中圈色块兜底清零行为单测（烘焙未就绪态 + 高压近模满额）。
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
  return next(url, ctx)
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
  assert.ok(peak + mobile.x <= crowdMod.LIFE_DRAW.mobile.near, '移动档峰值 + 借位不超实例容量')
  assert.ok(desktop.x <= mobile.x && desktop.m >= mobile.m, '桌面借位更紧、清空半径更大')
})
