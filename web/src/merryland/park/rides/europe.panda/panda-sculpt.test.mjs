import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：测试内注册解析钩子补 .ts、把 JSON 包成 ES 模块（只影响本测试进程）。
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

import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { pandaSeat } from './seat.ts'

const { buildPandaSculpt, PANDA_KNOCKER, PANDA_PHOTO, PANDA_STANDARD } = await import('./sculpt.ts')

const { frontToRoad } = await import('../../kits/legacy.ts')
const { groundHeight } = await import('../../terrain.ts')
const { rideHeightK } = await import('../../life/ride-phase.ts')

const site = MLD_SITES.blueCastle
const frame = {
  site, baseY: groundHeight(site.x, site.z), ky: rideHeightK('marcoPlaza'),
  ry: frontToRoad(site.x, site.z, site.rot, site.hd),
}
const seat = pandaSeat({ ...site, y: frame.baseY, ky: frame.ky, ry: frame.ry })
const eye = new Vector3(), fwd = new Vector3()
const read = (t) => {
  seat(t, eye, fwd, { slot: 0, rideT: t, stage: 'ride' })
  return eye.clone()
}

const BUDGET = { desktop: [2400, 6200], mobile: [1200, 3400] }

test('双档单批次非索引几何，三角预算与关键顶点段', t => {
  for (const tier of ['desktop', 'mobile']) {
    const r = buildPandaSculpt({ ...frame, mobile: tier === 'mobile' })
    assert.equal(r.geo.index, null)
    assert.equal(r.triangles, r.geo.attributes.position.count / 3)
    const [lo, hi] = BUDGET[tier]
    assert.ok(r.triangles >= lo && r.triangles <= hi, `${tier} 三角 ${r.triangles} 超出 ${lo}..${hi}`)
    const p = r.geo.attributes.position
    assert.equal(r.knockerHead.start + r.knockerHead.count, p.count, '探头幼崽必须在几何最末尾')
    for (const key of ['knockerHead', 'knockerLid', 'princeArm', 'princessArm']) {
      assert.ok(r[key].count > 0, key + ' 顶点段为空')
      assert.ok(r[key].pivot.every(Number.isFinite), key + ' 枢轴非法')
    }
    assert.equal(r.lampAnchors.length, tier === 'mobile' ? 6 : 12)
    for (const [x, y, z] of r.lampAnchors) {
      assert.ok(Math.abs(Math.abs(x) - 2.55) < 1e-6 && y >= 3.2 && y <= 4.4, '宫灯锚点越界')
      assert.ok(Number.isFinite(z))
    }
    assert.deepEqual([PANDA_KNOCKER.x, PANDA_KNOCKER.z], [8.8, -46.8])
    assert.deepEqual([PANDA_STANDARD.x, PANDA_STANDARD.z], [16, -43.55])
    assert.equal(PANDA_PHOTO.yaw, 0.8)
    t.diagnostic(`${tier} 雕塑 ${r.triangles}△（幼崽 ${r.knockerHead.count}v / 亭盖 ${r.knockerLid.count}v / 亲王臂 ${r.princeArm.count}v / 公主臂 ${r.princessArm.count}v）`)
    r.geo.dispose()
  }
})

test('全程脚下踏面命中 + 头顶 1.66m 净空 + 身体 ±0.20m 零擦碰', t => {
  for (const tier of ['desktop', 'mobile']) {
    const r = buildPandaSculpt({ ...frame, mobile: tier === 'mobile' })
    const mat = new MeshBasicMaterial({ side: DoubleSide })
    const mesh = new Mesh(r.geo, mat)
    mesh.updateMatrixWorld()
    const ray = new Raycaster()
    const up = new Vector3(0, 1, 0), down = new Vector3(0, -1, 0)
    const origin = new Vector3()
    let hits = 0
    for (let time = 0; time <= 36; time += 0.08) {
      const pos = read(time)
      const foot = pos.y - 1.6
      origin.set(pos.x, foot + 0.09, pos.z)
      if (foot > frame.baseY + 0.45 * frame.ky + 0.10) {
        ray.set(origin, down)
        ray.far = 0.13
        assert.ok(ray.intersectObject(mesh).length, `${tier} 脚下无踏面 t=${time}`)
        hits++
      }
      ray.set(origin, up)
      ray.far = 1.66
      assert.equal(ray.intersectObject(mesh).length, 0, `${tier} 头顶净空不足 t=${time}`)
      for (const [dx, dz] of [[0.20, 0], [-0.20, 0], [0, 0.20], [0, -0.20]]) {
        origin.set(pos.x + dx, foot + 0.35, pos.z + dz)
        ray.set(origin, up)
        ray.far = 1.4
        assert.equal(ray.intersectObject(mesh).length, 0, `${tier} 身体擦碰 t=${time} dx=${dx} dz=${dz}`)
      }
    }
    assert.ok(hits > 250)
    t.diagnostic(`${tier} 踏面命中 ${hits} 帧，净空 / 擦碰全过`)
    r.geo.dispose()
    mat.dispose()
  }
})

test('源码无肤色色值 / OctahedronGeometry / skin 变量名', () => {
  const src = readFileSync(new URL('./sculpt.ts', import.meta.url), 'utf8')
  const SKIN_HEX = ['0xe0b48f', '0xe8b894', '0xf3d7bf', '0xe9c3a1', '0xdcb08a',
    '0xc99772', '0xa97b58', '0xe6c2a0', '0xf3d2b4', '0xe8b48a', '0xf0c8a0']
  for (const hex of SKIN_HEX) assert.ok(!src.toLowerCase().includes(hex), '肤色色值 ' + hex)
  assert.ok(!/\bOctahedronGeometry\b/.test(src))
  assert.ok(!/skin/i.test(src), '变量名含 skin')
})