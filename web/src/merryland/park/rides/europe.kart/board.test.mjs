// D式漂移 V2 车头蓄力条（board.ts）：不漂移时车旁零面片（12-05「悬空棕木条」防回退），漂移按蓄力逐格亮、只画亮格、贴车头局部位。
import { register } from 'node:module'
// kit.ts 里有不带扩展名的相对导入、terrain 链上有 .json（vite 口径）：补解析（同 dream.castle/castle.test.mjs）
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

import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'

const { groundHeight } = await import('../../terrain.ts')
const {
  POD_N,
  POD_GAP,
  POD_W,
  POD_H,
  POD_FWD,
  POD_DOWN,
  POD_FP_M,
  POD_BLEND_HALF,
  podBlend,
  podView,
  viewFromCamera,
  podViewQuad,
  createBoard,
} = await import('./board.ts')
const { KART_C } = await import('./layout.ts')

const POD_Y = 0.62
const POD_Z = 0.95
/** 维修道上一辆朝东（+x）的车：离控制塔计时牌 > 15 m，车旁 2.5 m 内只可能是蓄力条。 */
const pose = { x: 3, z: -8.95, yaw: Math.PI / 2, roll: 0 }
const idle = { lit: 0, green: false, lap: 1, laps: 2, rank: 1, charge: 0, drift: false, flash: false, boost: false }

function make() {
  const board = createBoard({ toon: { slot: () => new THREE.MeshBasicMaterial() } })
  assert.ok(board.mesh, '计时牌网格建出来')
  return board
}

/** 车旁（水平 2.5 m 内）面积非零的三角：质心 + 顶点色。 */
function nearKart(board) {
  const g = board.mesh.geometry
  assert.equal(g.index, null, 'Bucket 产出非索引几何')
  const P = g.attributes.position.array
  const C = g.attributes.color.array
  const bx = KART_C[0] + pose.x
  const bz = KART_C[1] + pose.z
  const out = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  for (let v = 0; v < P.length / 3; v += 3) {
    a.fromArray(P, v * 3)
    b.fromArray(P, v * 3 + 3)
    c.fromArray(P, v * 3 + 6)
    const area = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2
    if (area < 1e-7) continue
    const m = a.clone().add(b).add(c).divideScalar(3)
    if (Math.hypot(m.x - bx, m.z - bz) > 2.5) continue
    out.push({ m, area, rgb: [C[v * 3], C[v * 3 + 1], C[v * 3 + 2]] })
  }
  return out
}

test('不漂移：车旁零面片（没有底板 / 暗格悬在车头前）', () => {
  const board = make()
  board.update(idle, pose, 1)
  assert.deepEqual(nearKart(board), [])
  // 漂过再停：亮格全部收起
  board.update({ ...idle, drift: true, charge: 1 }, pose, 2)
  assert.ok(nearKart(board).length > 0)
  board.update(idle, pose, 3)
  assert.deepEqual(nearKart(board), [])
  // 没玩家车位姿（不在本项目乘坐）
  board.update({ ...idle, drift: true, charge: 1 }, null, 4)
  assert.deepEqual(nearKart(board), [])
})

test('漂移：按蓄力逐格亮、只画亮格，都是亮色、贴车头仪表位', () => {
  const board = make()
  for (const [charge, cells] of [[0, 0], [0.2, 1], [0.5, 3], [0.99, 5], [1, 6]]) {
    board.update({ ...idle, drift: true, charge }, pose, 5)
    const tris = nearKart(board)
    assert.equal(tris.length, cells * 2, `charge ${charge} → ${cells} 格`)
    const gy = groundHeight(KART_C[0] + pose.x, KART_C[1] + pose.z) + 0.045
    for (const t of tris) {
      assert.ok(Math.max(...t.rgb) > 0.5, `亮格不暗：${t.rgb}`)
      assert.ok(t.area < 0.032 * 0.03, '单格大小（没有整条底板）')
      // yaw = π/2：车头 = 世界 +x
      assert.ok(Math.abs(t.m.x - (KART_C[0] + pose.x) - POD_Z) < 1e-3, `前后 ${t.m.x}`)
      assert.ok(Math.abs(t.m.y - gy - POD_Y) < 0.02, `高度 ${t.m.y - gy}`)
      assert.ok(Math.abs(t.m.z - (KART_C[1] + pose.z)) < 0.13, `横向 ${t.m.z}`)
    }
  }
})

test('蓄满白闪 / 冲刺：6 格全亮；网格三角数不增', () => {
  const board = make()
  board.update({ ...idle, flash: true, charge: 1 }, pose, 6)
  assert.equal(nearKart(board).length, POD_N * 2)
  board.update({ ...idle, boost: true }, pose, 7)
  assert.equal(nearKart(board).length, POD_N * 2)
  // P06 版 = 牌 + 底板 1 片 + 6 格；修后去掉底板（−2 三角）
  assert.equal(board.tri, board.mesh.geometry.attributes.position.count / 3)
  assert.equal(board.mesh.geometry.attributes.position.count % 6, 0)
})

const ROOT_Y = 152
const POD_VERTS = POD_N * 6
const fullDrift = { ...idle, drift: true, charge: 1 }
const POSES = [
  pose,
  { x: -19, z: 1.3, yaw: Math.PI, roll: 0.05 },
  { x: -6, z: -4, yaw: Math.PI / 2, roll: 0 },
]

/** 园区根平移 (0, 152, 0) 挂牌网格；bind = true 时模拟一次主画面 onBeforeRender。 */
function rig(bind = true) {
  const board = make()
  const parent = new THREE.Group()
  parent.position.set(0, ROOT_Y, 0)
  parent.add(board.mesh)
  const scene = new THREE.Scene()
  scene.add(parent)
  scene.updateMatrixWorld(true)
  const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 5000)
  if (bind) board.mesh.onBeforeRender({ getRenderTarget: () => null }, scene, cam)
  return { board, parent, scene, cam }
}

/** 座位眼位（园区根局部系）。 */
function eyeLocal(p) {
  const bx = KART_C[0] + p.x
  const bz = KART_C[1] + p.z
  const by = groundHeight(bx, bz) + 0.045
  return new THREE.Vector3(bx + Math.sin(p.yaw) * 0.04, by + 0.95, bz + Math.cos(p.yaw) * 0.04)
}

/** 第一人称相机：位于座位眼位世界坐标，视线偏航落后车头 delta，俯 0.06 rad。 */
function fpCam(cam, p, delta = 0) {
  const eye = eyeLocal(p)
  cam.position.set(eye.x, eye.y + ROOT_Y, eye.z)
  const L = p.yaw - delta
  cam.rotation.set(-0.06, L + Math.PI, 0, 'YXZ')
  cam.updateMatrixWorld(true)
  return eye
}

/** 亮格最后 36 个顶点原始坐标拷贝（园区根局部系）。 */
function podSlice(board) {
  const P = board.mesh.geometry.attributes.position.array
  return P.slice(P.length - POD_VERTS * 3)
}

/** 亮格最后 36 个顶点转世界系并投影到 NDC。 */
function pods(board, cam) {
  const P = board.mesh.geometry.attributes.position.array
  const start = P.length - POD_VERTS * 3
  const out = []
  for (let i = 0; i < POD_VERTS; i++) {
    const o = start + i * 3
    out.push(new THREE.Vector3(P[o], P[o + 1] + ROOT_Y, P[o + 2]).project(cam))
  }
  return out
}

function near(a, b, eps = 1e-5, msg) {
  assert.ok(Math.abs(a - b) <= eps, msg ?? `${a} vs ${b} (> ${eps})`)
}

function maxNdcDiff(a, b) {
  assert.equal(a.length, b.length)
  let worst = 0
  for (let i = 0; i < a.length; i++) {
    assert.ok(Number.isFinite(a[i].x) && Number.isFinite(a[i].y) && Number.isFinite(a[i].z))
    assert.ok(Number.isFinite(b[i].x) && Number.isFinite(b[i].y) && Number.isFinite(b[i].z))
    const d = Math.max(Math.abs(a[i].x - b[i].x), Math.abs(a[i].y - b[i].y), Math.abs(a[i].z - b[i].z))
    if (d > worst) worst = d
  }
  return worst
}

/** 车头锚与视线锚对比（车局部 +x 与相机右向量 +r 反向，6 格整体镜像重合，取双向最近顶点偏差）。 */
function maxNdcMatchGap(a, b) {
  const oneWay = (src, dst) => {
    let worst = 0
    for (const p of src) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))
      let best = Infinity
      for (const q of dst) {
        assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z))
        const d = Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.z - q.z))
        if (d < best) best = d
      }
      if (best > worst) worst = best
    }
    return worst
  }
  return Math.max(oneWay(a, b), oneWay(b, a))
}

test('第一人称视线锚：夹角 0/±30/±60/±90° 六格全在视锥内、屏幕位置恒定', () => {
  const { board, cam } = rig()
  const degs = [0, 30, -30, 60, -60, 90, -90]
  let ref0 = null
  for (const p of POSES) {
    let base = null
    for (const deg of degs) {
      fpCam(cam, p, deg * Math.PI / 180)
      const view = board.view()
      assert.ok(view, '主画面相机已记录')
      board.update(fullDrift, p, 5, view)
      assert.equal(board.pod, 'view')
      const ndc = pods(board, cam)
      assert.equal(ndc.length, POD_VERTS)
      for (const v of ndc) {
        assert.ok(Math.abs(v.x) <= 0.98, `x 越界：${v.x}`)
        assert.ok(Math.abs(v.y) <= 0.98, `y 越界：${v.y}`)
        assert.ok(v.z > -1 && v.z < 1, `z 越界：${v.z}`)
        assert.ok(v.y < -0.2, `应在画面下方：${v.y}`)
      }
      if (deg === 0) base = ndc
      if (!ref0) ref0 = ndc
      assert.ok(maxNdcDiff(ndc, base) <= 0.01, `同位姿 ${deg}° 屏位漂移`)
      assert.ok(maxNdcDiff(ndc, ref0) <= 0.01, `跨位姿 ${deg}° 屏位漂移`)
    }
  }
})

test('修前对照：车头锚在 60° / 90° 出画', () => {
  for (const p of POSES) {
    const { board, cam } = rig()
    // delta = 0：先算视线锚（防空实现复用旧顶点），再算车头锚对比同屏位
    fpCam(cam, p, 0)
    const view = board.view()
    assert.ok(view)
    board.update(fullDrift, p, 5, view)
    assert.equal(board.pod, 'view')
    const viewNdc = pods(board, cam)
    board.update(fullDrift, p, 5, null)
    assert.equal(board.pod, 'car')
    const carNdc = pods(board, cam)
    assert.ok(maxNdcMatchGap(carNdc, viewNdc) <= 0.03, '直道上与改前同屏位')

    for (const deg of [60, -60, 90, -90]) {
      fpCam(cam, p, deg * Math.PI / 180)
      board.update(fullDrift, p, 5, null)
      assert.equal(board.pod, 'car')
      const ndc = pods(board, cam)
      const out = ndc.some((v) => !(Math.abs(v.x) <= 1) || !(v.z > -1 && v.z < 1))
      assert.ok(out, `车头锚在 ${deg}° 应出画`)
    }
  }
})

test('环绕机位：照旧挂车头', () => {
  for (const p of POSES) {
    const { board, cam } = rig()
    const eye = eyeLocal(p)
    cam.position.set(
      eye.x - Math.sin(p.yaw) * 5.77,
      eye.y + 1.66 + ROOT_Y,
      eye.z - Math.cos(p.yaw) * 5.77,
    )
    cam.lookAt(eye.x, eye.y + ROOT_Y, eye.z)
    cam.updateMatrixWorld(true)

    const view = board.view()
    assert.ok(view)
    board.update(fullDrift, p, 5, view)
    assert.equal(board.pod, 'car')
    const withView = podSlice(board)

    board.update(fullDrift, p, 5, null)
    assert.equal(board.pod, 'car')
    const withoutView = podSlice(board)
    assert.deepEqual(withView, withoutView)
  }
})

test('不漂移 / 没车位姿：亮格全收起，与改前一致', () => {
  const collapsed = podSlice(make())
  const { board, cam } = rig()
  fpCam(cam, pose, 0)
  const view = board.view()
  assert.ok(view)

  board.update(fullDrift, pose, 5, view)
  assert.equal(board.pod, 'view')
  assert.notDeepEqual(podSlice(board), collapsed)
  board.update(idle, pose, 6, view)
  assert.equal(board.pod, 'off')
  assert.deepEqual(podSlice(board), collapsed)

  board.update(fullDrift, pose, 7, view)
  assert.equal(board.pod, 'view')
  board.update(fullDrift, null, 8, view)
  assert.equal(board.pod, 'off')
  assert.deepEqual(podSlice(board), collapsed)
})

test('只记主画面相机', () => {
  const { board, scene, cam } = rig(false)
  assert.equal(board.view(), null)
  // 倒影 pass
  board.mesh.onBeforeRender({ getRenderTarget: () => ({}) }, scene, cam)
  assert.equal(board.view(), null)
  // 阴影 pass
  board.mesh.onBeforeRender({ getRenderTarget: () => null }, scene, new THREE.OrthographicCamera())
  assert.equal(board.view(), null)
  // 主画面 pass
  fpCam(cam, pose, 0)
  board.mesh.onBeforeRender({ getRenderTarget: () => null }, scene, cam)
  const v1 = board.view()
  assert.ok(v1)
  const v2 = board.view()
  assert.equal(v1, v2, '复用同一个 PodView 对象')

  // 后续倒影 / 阴影 pass 不覆盖主画面相机
  const snap = { ex: v1.ex, ey: v1.ey, ez: v1.ez }
  const mirror = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 5000)
  mirror.position.set(cam.position.x + 100, cam.position.y + 100, cam.position.z + 100)
  mirror.updateMatrixWorld(true)
  board.mesh.onBeforeRender({ getRenderTarget: () => ({}) }, scene, mirror)
  board.mesh.onBeforeRender({ getRenderTarget: () => null }, scene, new THREE.OrthographicCamera())
  const v3 = board.view()
  assert.equal(v3, v1)
  assert.deepEqual({ ex: v3.ex, ey: v3.ey, ez: v3.ez }, snap)
})

test('viewFromCamera / podViewQuad 纯函数', () => {
  const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 5000)
  cam.updateMatrixWorld(true)
  const out = podView()
  // 先写脏值，避免空实现碰巧等于默认值
  Object.assign(out, { ex: 9, ey: 9, ez: 9, rx: 0, ry: 0, rz: 0, ux: 0, uy: 0, uz: 0, fx: 0, fy: 0, fz: 0 })
  const r1 = viewFromCamera(cam, null, out)
  assert.equal(r1, out)
  near(out.ex, 0); near(out.ey, 0); near(out.ez, 0)
  near(out.rx, 1); near(out.ry, 0); near(out.rz, 0)
  near(out.ux, 0); near(out.uy, 1); near(out.uz, 0)
  near(out.fx, 0); near(out.fy, 0); near(out.fz, -1)

  // 用单位相机测 podViewQuad 全部 6 格
  const unit = { ...out }
  const buf = new Float32Array(18)
  for (let i = 0; i < POD_N; i++) {
    podViewQuad(buf, 0, i, unit)
    let sx = 0
    let sy = 0
    let sz = 0
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (let k = 0; k < 6; k++) {
      const x = buf[k * 3]
      const y = buf[k * 3 + 1]
      const z = buf[k * 3 + 2]
      sx += x
      sy += y
      sz += z
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    near(sx / 6, (i - (POD_N - 1) / 2) * POD_GAP, 1e-5, `格 ${i} 中心 x`)
    near(sy / 6, -POD_DOWN, 1e-5, `格 ${i} 中心 y`)
    near(sz / 6, -POD_FWD, 1e-5, `格 ${i} 中心 z`)
    near(maxX - minX, POD_W, 1e-5, `格 ${i} 宽`)
    near(maxY - minY, POD_H, 1e-5, `格 ${i} 高`)
  }

  // 父节点平移 (0, 152, 0) 的逆作 inv，相机在 (1, 153, 2) → e ≈ (1, 1, 2)
  const parent = new THREE.Group()
  parent.position.set(0, ROOT_Y, 0)
  parent.updateMatrixWorld(true)
  const inv = parent.matrixWorld.clone().invert()
  cam.position.set(1, 153, 2)
  cam.updateMatrixWorld(true)
  const r2 = viewFromCamera(cam, inv, out)
  assert.equal(r2, out)
  near(out.ex, 1)
  near(out.ey, 1)
  near(out.ez, 2)
})

test('顶点数 / 三角数不变', () => {
  const { board, cam } = rig()
  const count0 = board.mesh.geometry.attributes.position.count
  assert.equal(count0 % 6, 0)
  assert.equal(board.tri, count0 / 3)

  fpCam(cam, pose, 0)
  const view = board.view()
  assert.ok(view)
  board.update(fullDrift, pose, 5, view)
  assert.equal(board.mesh.geometry.attributes.position.count, count0)
  assert.equal(board.tri, count0 / 3)
  board.update(fullDrift, pose, 6, null)
  assert.equal(board.mesh.geometry.attributes.position.count, count0)
  board.update(idle, pose, 7, view)
  assert.equal(board.mesh.geometry.attributes.position.count, count0)
})

test('podBlend：带外严格 0 / 1、带内单调、边界连续', () => {
  const lo = POD_FP_M - POD_BLEND_HALF
  const hi = POD_FP_M + POD_BLEND_HALF
  for (const d of [0, 0.5, 0.9, lo - 1e-4, lo]) assert.equal(podBlend(d), 1, `dist=${d} 应严格 1`)
  for (const d of [hi, hi + 1e-4, 3, 6, Infinity]) assert.equal(podBlend(d), 0, `dist=${d} 应严格 0`)
  near(podBlend(POD_FP_M), 0.5, 1e-12, '带中点应为 0.5')

  // 相机靠近（dist 从 hi 减至 lo）权重单调不减（等价于 dist 增大单调不增）
  let prev = podBlend(hi)
  const steps = 200
  for (let i = 1; i <= steps; i++) {
    const d = hi - (hi - lo) * (i / steps)
    const w = podBlend(d)
    assert.ok(w >= prev, `带内单调：d=${d}, ${w} < ${prev}`)
    assert.ok(w >= 0 && w <= 1, `权重越界：${w}`)
    prev = w
  }

  const eps = 1e-6
  assert.ok(Math.abs(podBlend(lo - eps) - podBlend(lo + eps)) <= 1e-3, '下界连续')
  assert.ok(Math.abs(podBlend(hi - eps) - podBlend(hi + eps)) <= 1e-3, '上界连续')
})

test('切镜头连续性：眼位 0.9 m 直线退至 3.0 m 无跳变，首尾与两锚一致', () => {
  for (const p of POSES) {
    const { board, cam } = rig()
    const bx = KART_C[0] + p.x
    const bz = KART_C[1] + p.z
    const by = groundHeight(bx, bz) + 0.045
    const fx = Math.sin(p.yaw)
    const fz = Math.cos(p.yaw)
    // 起点 = 眼位（距底盘 0.9 m），终点 = 车后上方（距底盘 3.0 m）
    const sx = bx
    const sy = by + 0.9
    const sz = bz
    const endDy = 1.5
    const endBack = Math.sqrt(3 * 3 - endDy * endDy)
    const ex = bx - fx * endBack
    const ey = by + endDy
    const ez = bz - fz * endBack
    const len = Math.hypot(ex - sx, ey - sy, ez - sz)
    const steps = Math.ceil(len / 0.02)

    let prev = null
    let lastVerts = null
    for (let i = 0; i <= steps; i++) {
      const frac = Math.min(i * 0.02, len) / len
      const cx = sx + (ex - sx) * frac
      const cy = sy + (ey - sy) * frac
      const cz = sz + (ez - sz) * frac
      cam.position.set(cx, cy + ROOT_Y, cz)
      cam.lookAt(bx + fx * 5, by + 0.9 + ROOT_Y, bz + fz * 5)
      cam.updateMatrixWorld(true)

      const view = board.view()
      assert.ok(view)
      board.update(fullDrift, p, 5, view)
      const dist = Math.hypot(view.ex - bx, view.ey - by, view.ez - bz)
      assert.equal(board.pod, podBlend(dist) >= 0.5 ? 'view' : 'car')

      const cur = podSlice(board)
      // 每格沿相机右向不坍缩、格序左→右单调（两锚横向镜像时混合带中点整排塌成零宽、前后格序翻转）
      let prevProj = -Infinity
      for (let c = 0; c < POD_N; c++) {
        let lo = Infinity
        let hi = -Infinity
        for (let k = 0; k < 6; k++) {
          const o = (c * 6 + k) * 3
          const proj = cur[o] * view.rx + cur[o + 1] * view.ry + cur[o + 2] * view.rz
          if (proj < lo) lo = proj
          if (proj > hi) hi = proj
        }
        assert.ok(hi - lo >= 0.02, `第 ${i} 步（d=${dist.toFixed(2)}）第 ${c} 格横向坍缩：宽投影 ${(hi - lo).toFixed(4)}`)
        assert.ok(lo > prevProj, `第 ${i} 步（d=${dist.toFixed(2)}）第 ${c} 格格序翻转`)
        prevProj = lo
      }
      if (i === 0) {
        near(dist, 0.9, 1e-5, '起点距底盘 0.9 m')
        assert.equal(board.pod, 'view')
        const refView = new Float32Array(POD_VERTS * 3)
        for (let c = 0; c < POD_N; c++) podViewQuad(refView, c * 6, c, view)
        for (let j = 0; j < cur.length; j++) near(cur[j], refView[j], 1e-5, `首端与纯视线锚一致[${j}]`)
      }
      if (prev) {
        let worst = 0
        for (let v = 0; v < POD_VERTS; v++) {
          const o = v * 3
          const d = Math.hypot(cur[o] - prev[o], cur[o + 1] - prev[o + 1], cur[o + 2] - prev[o + 2])
          if (d > worst) worst = d
        }
        assert.ok(worst <= 0.08, `第 ${i} 步（d=${dist.toFixed(2)}）顶点跳变 ${worst.toFixed(4)} m > 0.08 m`)
      }
      prev = cur
      if (i === steps) {
        near(dist, 3.0, 1e-5, '终点距底盘 3.0 m')
        assert.equal(board.pod, 'car')
        lastVerts = cur
      }
    }

    assert.ok(lastVerts)
    board.update(fullDrift, p, 5, null)
    const refCar = podSlice(board)
    for (let j = 0; j < lastVerts.length; j++) near(lastVerts[j], refCar[j], 1e-5, `尾端与纯车头锚一致[${j}]`)
  }
})
