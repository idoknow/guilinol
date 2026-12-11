// V2-BLOCKFIX R4：节庆推车摊主（GLOL 上半身平面裁切、减面、x/z 限幅与静态合并，不加 draw call）。
import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import * as THREE from 'three'

// 补 .ts / JSON 加载钩子，并将 festive.ts 里的 glolCrowdTemplates 替换为可由测试注入的全局 Promise。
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
  if (url.startsWith('file:') && url.endsWith('/life/festive.ts')) {
    const res = await next(url, ctx)
    const raw = typeof res.source === 'string'
      ? res.source
      : res.source
        ? new TextDecoder().decode(res.source)
        : readFileSync(fileURLToPath(url), 'utf8')
    const needle = "import { glolCrowdTemplates } from './glol-people.ts'"
    if (!raw.includes(needle)) throw new Error('未找到 glolCrowdTemplates 导入: ' + url)
    return {
      ...res,
      format: res.format ?? 'module-typescript',
      source: raw.replace(needle, 'const glolCrowdTemplates = (): Promise<any> => (globalThis as any).__mldFestiveTemplates ?? new Promise(() => {})'),
    }
  }
  return next(url, ctx)
}`))

globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => null }) }

const fest = await import('./festive.ts')
const { STALL_VENDORS, STALL_VENDOR_CLIP_Y } = fest
const { createToonSet } = await import('../style/toon.ts')
const { figureRest } = await import('./glol-bake.ts')
const { LIMB_ARM_L, LIMB_ARM_R, LIMB_LEG_L, LIMB_LEG_R, LIMB_NONE } = await import('./guest-codes.ts')

const PART_COLORS = {
  legR: [0.1, 0.2, 0.7],
  legL: [0.15, 0.3, 0.8],
  torso: [0.85, 0.2, 0.2],
  head: [0.95, 0.78, 0.62],
  armR: [0.2, 0.75, 0.3],
  armL: [0.8, 0.7, 0.15],
}

const colorKey = (r, g, b) => `${Math.round(r * 1000)},${Math.round(g * 1000)},${Math.round(b * 1000)}`
const vertKey = (x, y, z) => `${x},${y},${z}`

/** 6 块 4×4×4 细分盒拼成假人形（总三角 > 1000），带 position / normal / color / aLimb。 */
function makeFigure({ height = 1.7, armX = 0.28, scale = 1 } = {}) {
  const headH = Math.max(0.1, height - 1.45)
  const parts = [
    { w: 0.14, h: 0.9, d: 0.14, cx: -0.1, cy: 0.45, cz: 0, limb: LIMB_LEG_R, color: PART_COLORS.legR },
    { w: 0.14, h: 0.9, d: 0.14, cx: 0.1, cy: 0.45, cz: 0, limb: LIMB_LEG_L, color: PART_COLORS.legL },
    { w: 0.36, h: 0.55, d: 0.2, cx: 0, cy: 1.175, cz: 0, limb: LIMB_NONE, color: PART_COLORS.torso },
    { w: 0.2, h: headH, d: 0.2, cx: 0, cy: 1.45 + headH / 2, cz: 0, limb: LIMB_NONE, color: PART_COLORS.head },
    { w: 0.1, h: 0.6, d: 0.1, cx: -armX, cy: 1.1, cz: 0, limb: LIMB_ARM_R, color: PART_COLORS.armR },
    { w: 0.1, h: 0.6, d: 0.1, cx: armX, cy: 1.1, cz: 0, limb: LIMB_ARM_L, color: PART_COLORS.armL },
  ]

  const boxes = parts.map(p => {
    const g = new THREE.BoxGeometry(p.w, p.h, p.d, 4, 4, 4).toNonIndexed()
    g.translate(p.cx, p.cy, p.cz)
    return { g, p }
  })

  let totalVerts = 0
  for (const { g } of boxes) totalVerts += g.attributes.position.count

  const pos = new Float32Array(totalVerts * 3)
  const nor = new Float32Array(totalVerts * 3)
  const col = new Float32Array(totalVerts * 3)
  const aLimb = new Float32Array(totalVerts * 4)

  let o = 0
  for (const { g, p } of boxes) {
    const gp = g.attributes.position
    const gn = g.attributes.normal
    const n = gp.count
    const px = p.cx * scale
    const py = (p.cy + p.h / 2) * scale
    const pz = p.cz * scale
    const wCode = p.limb * 10
    const [cr, cg, cb] = p.color
    for (let i = 0; i < n; i++) {
      const v3 = (o + i) * 3
      pos[v3] = gp.getX(i) * scale
      pos[v3 + 1] = gp.getY(i) * scale
      pos[v3 + 2] = gp.getZ(i) * scale
      nor[v3] = gn.getX(i)
      nor[v3 + 1] = gn.getY(i)
      nor[v3 + 2] = gn.getZ(i)
      col[v3] = cr
      col[v3 + 1] = cg
      col[v3 + 2] = cb
      const v4 = (o + i) * 4
      aLimb[v4] = px
      aLimb[v4 + 1] = py
      aLimb[v4 + 2] = pz
      aLimb[v4 + 3] = wCode
    }
    o += n
    g.dispose()
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aLimb', new THREE.BufferAttribute(aLimb, 4))
  geo.computeBoundingSphere()
  return geo
}

test('两档目标与左右站位输出合法几何并守住三角预算与包络柱', () => {
  assert.equal(typeof fest.stallVendorGeometry, 'function')
  assert.equal(typeof STALL_VENDOR_CLIP_Y, 'number')
  assert.ok(STALL_VENDORS && typeof STALL_VENDORS.gate === 'boolean' && typeof STALL_VENDORS.street === 'boolean')

  const fig = makeFigure({ height: 1.7 })
  assert.ok(fig.attributes.position.count / 3 > 1000, '假人形总三角数应大于 1000')
  const rest = figureRest(fig)
  const posSnap = Float32Array.from(rest.pos)

  try {
    for (const target of [120, 240]) {
      for (const side of [1, -1]) {
        const res = fest.stallVendorGeometry(rest, side, target)
        assert.ok(res !== null, `target=${target}, side=${side} 不应返回 null`)
        assert.ok(res.tris > 0 && res.tris <= target, `tris=${res.tris} 应在 (0, ${target}]`)
        assert.equal(res.geo.index, null, '输出几何应为非索引')
        assert.deepEqual(Object.keys(res.geo.attributes).sort(), ['color', 'normal', 'position'])

        const pos = res.geo.attributes.position
        const nor = res.geo.attributes.normal
        const col = res.geo.attributes.color
        assert.equal(res.tris, pos.count / 3, 'tris 应等于 position.count / 3')
        assert.equal(nor.count, res.tris * 3)
        assert.equal(col.count, res.tris * 3)
        assert.ok(res.geo.boundingSphere && res.geo.boundingSphere.radius > 0)

        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i)
          const y = pos.getY(i)
          const z = pos.getZ(i)
          assert.ok(Math.abs(x) <= 0.95 + 1e-6, `|x|=${Math.abs(x)} 越界`)
          assert.ok(Math.abs(z) <= 0.5 + 1e-6, `|z|=${Math.abs(z)} 越界`)
          assert.ok(y >= STALL_VENDOR_CLIP_Y - 1e-6, `y=${y} 低于裁切平面 ${STALL_VENDOR_CLIP_Y}`)
        }
        res.geo.dispose()
      }
    }
    assert.deepEqual(Float32Array.from(rest.pos), posSnap, '不应改动入参 rest')
  } finally {
    fig.dispose()
  }
})

test('遮挡硬条件：柜台以下零顶点，切口落在柜台板内且露出上身', () => {
  assert.equal(typeof fest.stallVendorGeometry, 'function')
  const normalFig = makeFigure({ height: 1.7 })
  const tallFig = makeFigure({ height: 1.7, armX: 0.7, scale: 1.2 })
  const cases = [
    { label: '正常 1.7 m', rest: figureRest(normalFig) },
    { label: '高大宽臂', rest: figureRest(tallFig) },
  ]

  try {
    for (const { label, rest } of cases) {
      for (const target of [120, 240, 100000]) {
        for (const side of [1, -1]) {
          const res = fest.stallVendorGeometry(rest, side, target)
          assert.ok(res !== null, `${label} target=${target} side=${side} 不应为 null`)
          const pos = res.geo.attributes.position
          const nor = res.geo.attributes.normal
          assert.equal(res.tris, pos.count / 3, `${label} target=${target} side=${side} tris 应等于 position.count / 3`)
          assert.equal(nor.count, pos.count, `${label} target=${target} side=${side} normal.count 应等于 position.count`)
          if (target === 120) {
            assert.ok(res.tris <= 120, `${label} target=120 side=${side} tris=${res.tris} 超过预算`)
          }

          let minY = Infinity
          let maxY = -Infinity
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i)
            const y = pos.getY(i)
            const z = pos.getZ(i)
            if (y < minY) minY = y
            if (y > maxY) maxY = y
            assert.ok(
              y >= STALL_VENDOR_CLIP_Y - 1e-6,
              `${label} target=${target} side=${side} 顶点 y=${y} 低于裁切面 ${STALL_VENDOR_CLIP_Y}`,
            )
            assert.ok(Math.abs(x) <= 0.95 + 1e-6, `${label} |x|=${Math.abs(x)} 超过 0.95`)
            assert.ok(Math.abs(z) <= 0.5 + 1e-6, `${label} |z|=${Math.abs(z)} 超过 0.5`)

            const nx = nor.getX(i)
            const ny = nor.getY(i)
            const nz = nor.getZ(i)
            assert.ok(
              Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz),
              `${label} target=${target} side=${side} 顶点 ${i} 法线含非有限值 (${nx}, ${ny}, ${nz})`,
            )
            const nLen = Math.hypot(nx, ny, nz)
            assert.ok(
              Math.abs(nLen - 1) < 1e-4,
              `${label} target=${target} side=${side} 顶点 ${i} 法线长度 ${nLen} 偏离单位长度`,
            )
          }
          assert.ok(minY <= 1.23, `${label} target=${target} side=${side} minY=${minY} 应 <= 1.23`)
          assert.ok(maxY > 1.23, `${label} target=${target} side=${side} maxY=${maxY} 应 > 1.23`)
          res.geo.dispose()
        }
      }
    }
  } finally {
    normalFig.dispose()
    tallFig.dispose()
  }
})

test('切口开放边整条落在柜台板裁切平面上', () => {
  assert.equal(typeof fest.stallVendorGeometry, 'function')
  const normalFig = makeFigure({ height: 1.7 })
  const tallFig = makeFigure({ height: 1.7, armX: 0.7, scale: 1.2 })
  const cases = [
    { label: '正常 1.7 m', rest: figureRest(normalFig) },
    { label: '高大宽臂', rest: figureRest(tallFig) },
  ]

  try {
    for (const { label, rest } of cases) {
      for (const target of [100000, 120]) {
        for (const side of [1, -1]) {
          const res = fest.stallVendorGeometry(rest, side, target)
          assert.ok(res !== null, `${label} target=${target} side=${side} 不应为 null`)
          const pos = res.geo.attributes.position
          const triCount = Math.floor(pos.count / 3)
          const edges = new Map()

          for (let t = 0; t < triCount; t++) {
            const i0 = t * 3
            const i1 = i0 + 1
            const i2 = i0 + 2
            const verts = [
              { x: pos.getX(i0), y: pos.getY(i0), z: pos.getZ(i0) },
              { x: pos.getX(i1), y: pos.getY(i1), z: pos.getZ(i1) },
              { x: pos.getX(i2), y: pos.getY(i2), z: pos.getZ(i2) },
            ]
            const keys = verts.map(v => vertKey(v.x, v.y, v.z))
            const triEdgeKeys = new Set()
            for (const [ia, ib] of [
              [0, 1],
              [1, 2],
              [2, 0],
            ]) {
              const ka = keys[ia]
              const kb = keys[ib]
              if (ka === kb) continue
              const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
              if (triEdgeKeys.has(ek)) continue
              triEdgeKeys.add(ek)
              const rec = edges.get(ek)
              if (rec) {
                rec.count++
              } else {
                edges.set(ek, { count: 1, a: verts[ia], b: verts[ib] })
              }
            }
          }

          const openEdges = []
          for (const rec of edges.values()) {
            if (rec.count === 1) openEdges.push(rec)
          }
          assert.ok(openEdges.length > 0, `${label} target=${target} side=${side} 应存在切口开放边`)

          for (const { a, b } of openEdges) {
            for (const p of [a, b]) {
              assert.ok(
                Math.abs(p.y - STALL_VENDOR_CLIP_Y) < 1e-4,
                `${label} target=${target} side=${side} 开放边端点 (${p.x.toFixed(4)}, ${p.y.toFixed(4)}, ${p.z.toFixed(4)}) 应满足 |y - ${STALL_VENDOR_CLIP_Y}| < 1e-4`,
              )
              assert.ok(
                Math.abs(p.x) < 1,
                `${label} target=${target} side=${side} 开放边端点 (${p.x.toFixed(4)}, ${p.y.toFixed(4)}, ${p.z.toFixed(4)}) 应满足 |x| < 1`,
              )
              assert.ok(
                Math.abs(p.z) < 0.55,
                `${label} target=${target} side=${side} 开放边端点 (${p.x.toFixed(4)}, ${p.y.toFixed(4)}, ${p.z.toFixed(4)}) 应满足 |z| < 0.55`,
              )
            }
          }
          res.geo.dispose()
        }
      }
    }
  } finally {
    normalFig.dispose()
    tallFig.dispose()
  }
})

test('裁切不翻绕序：每个输出三角法线与其来源三角一致', () => {
  assert.equal(typeof fest.stallVendorGeometry, 'function')
  const normalFig = makeFigure({ height: 1.7 })
  const tallFig = makeFigure({ height: 1.7, armX: 0.7, scale: 1.2 })
  const cases = [
    { label: '正常 1.7 m', rest: figureRest(normalFig) },
    { label: '高大宽臂', rest: figureRest(tallFig) },
  ]
  const clamp = (v, lim) => (v < -lim ? -lim : v > lim ? lim : v)

  try {
    for (const { label, rest } of cases) {
      const srcCount = Math.floor(rest.n / 3)
      for (const side of [1, -1]) {
        const dx = side * 0.55
        const srcTris = []
        for (let t = 0; t < srcCount; t++) {
          const o = t * 9
          const ax = clamp(rest.pos[o] + dx, 0.95)
          const ay = rest.pos[o + 1] + 0.1
          const az = clamp(rest.pos[o + 2] - 0.3, 0.5)
          const bx = clamp(rest.pos[o + 3] + dx, 0.95)
          const by = rest.pos[o + 4] + 0.1
          const bz = clamp(rest.pos[o + 5] - 0.3, 0.5)
          const cx = clamp(rest.pos[o + 6] + dx, 0.95)
          const cy = rest.pos[o + 7] + 0.1
          const cz = clamp(rest.pos[o + 8] - 0.3, 0.5)

          const abx = bx - ax
          const aby = by - ay
          const abz = bz - az
          const acx = cx - ax
          const acy = cy - ay
          const acz = cz - az
          const nx = aby * acz - abz * acy
          const ny = abz * acx - abx * acz
          const nz = abx * acy - aby * acx
          const len = Math.hypot(nx, ny, nz)
          if (0.5 * len < 1e-10) continue

          const invLen = 1 / len
          srcTris.push({
            ax, ay, az,
            abx, aby, abz,
            acx, acy, acz,
            nx: nx * invLen,
            ny: ny * invLen,
            nz: nz * invLen,
            invLen,
          })
        }
        assert.ok(srcTris.length > 0, `${label} side=${side} 应存在非退化来源三角`)

        const res = fest.stallVendorGeometry(rest, side, 100000)
        assert.ok(res !== null, `${label} side=${side} target=100000 不应返回 null`)
        try {
          const pos = res.geo.attributes.position
          const nor = res.geo.attributes.normal
          const outCount = Math.floor(pos.count / 3)
          let checked = 0

          for (let t = 0; t < outCount; t++) {
            const i0 = t * 3
            const i1 = i0 + 1
            const i2 = i0 + 2
            const x0 = pos.getX(i0)
            const y0 = pos.getY(i0)
            const z0 = pos.getZ(i0)
            const x1 = pos.getX(i1)
            const y1 = pos.getY(i1)
            const z1 = pos.getZ(i1)
            const x2 = pos.getX(i2)
            const y2 = pos.getY(i2)
            const z2 = pos.getZ(i2)

            const e1x = x1 - x0
            const e1y = y1 - y0
            const e1z = z1 - z0
            const e2x = x2 - x0
            const e2y = y2 - y0
            const e2z = z2 - z0
            const crx = e1y * e2z - e1z * e2y
            const cry = e1z * e2x - e1x * e2z
            const crz = e1x * e2y - e1y * e2x
            const len = Math.hypot(crx, cry, crz)
            if (0.5 * len < 1e-10) continue

            checked++
            const onx = crx / len
            const ony = cry / len
            const onz = crz / len
            for (const vi of [i0, i1, i2]) {
              const attrDot = nor.getX(vi) * onx + nor.getY(vi) * ony + nor.getZ(vi) * onz
              assert.ok(
                attrDot > 0.999,
                `${label} side=${side} 输出三角 #${t} 顶点 ${vi} 法线属性与绕序法线点积=${attrDot.toFixed(6)} <= 0.999`,
              )
            }

            const gx = (x0 + x1 + x2) / 3
            const gy = (y0 + y1 + y2) / 3
            const gz = (z0 + z1 + z2) / 3

            let found = false
            let bestDot = -Infinity
            for (let s = 0; s < srcTris.length; s++) {
              const src = srcTris[s]
              const d0 = Math.abs((x0 - src.ax) * src.nx + (y0 - src.ay) * src.ny + (z0 - src.az) * src.nz)
              if (d0 >= 1e-4) continue
              const d1 = Math.abs((x1 - src.ax) * src.nx + (y1 - src.ay) * src.ny + (z1 - src.az) * src.nz)
              if (d1 >= 1e-4) continue
              const d2 = Math.abs((x2 - src.ax) * src.nx + (y2 - src.ay) * src.ny + (z2 - src.az) * src.nz)
              if (d2 >= 1e-4) continue

              const apx = gx - src.ax
              const apy = gy - src.ay
              const apz = gz - src.az
              const c1x = apy * src.acz - apz * src.acy
              const c1y = apz * src.acx - apx * src.acz
              const c1z = apx * src.acy - apy * src.acx
              const v = (c1x * src.nx + c1y * src.ny + c1z * src.nz) * src.invLen
              if (v < -1e-4) continue

              const c2x = src.aby * apz - src.abz * apy
              const c2y = src.abz * apx - src.abx * apz
              const c2z = src.abx * apy - src.aby * apx
              const w = (c2x * src.nx + c2y * src.ny + c2z * src.nz) * src.invLen
              if (w < -1e-4) continue

              const u = 1 - v - w
              if (u < -1e-4) continue

              found = true
              const dot = onx * src.nx + ony * src.ny + onz * src.nz
              if (dot > bestDot) bestDot = dot
              if (bestDot > 0.999) break
            }

            assert.ok(found, `${label} side=${side} 输出三角 #${t} 未找到共面且包含质心的来源三角`)
            assert.ok(
              bestDot > 0.999,
              `${label} side=${side} 输出三角 #${t} 法线与来源三角点积=${bestDot.toFixed(6)} <= 0.999（绕序翻转）`,
            )
          }

          assert.ok(checked > 0, `${label} side=${side} 应至少校验 1 个非退化输出三角`)
        } finally {
          res.geo.dispose()
        }
      }
    }
  } finally {
    normalFig.dispose()
    tallFig.dispose()
  }
})

test('不减面时整块丢弃双腿、保留上身且不混新色', () => {
  assert.equal(typeof fest.stallVendorGeometry, 'function')
  const fig = makeFigure({ height: 1.7 })
  const rest = figureRest(fig)

  try {
    const inColors = new Set()
    for (let i = 0; i < rest.n; i++) {
      inColors.add(colorKey(rest.col[i * 3], rest.col[i * 3 + 1], rest.col[i * 3 + 2]))
    }

    const res = fest.stallVendorGeometry(rest, 1, 100000)
    assert.ok(res !== null)
    const pos = res.geo.attributes.position
    assert.equal(res.tris, pos.count / 3, 'tris 应等于 position.count / 3')
    assert.ok(res.tris > 0 && res.tris < rest.n / 3, '裁切后三角数应在 (0, 原人形总三角数) 之间')

    const outColors = new Set()
    const col = res.geo.attributes.color
    for (let i = 0; i < col.count; i++) {
      outColors.add(colorKey(col.getX(i), col.getY(i), col.getZ(i)))
    }
    assert.ok(outColors.size > 0)
    assert.equal(outColors.has(colorKey(...PART_COLORS.legR)), false, '输出不应含右腿颜色')
    assert.equal(outColors.has(colorKey(...PART_COLORS.legL)), false, '输出不应含左腿颜色')
    assert.equal(outColors.has(colorKey(...PART_COLORS.torso)), true, '输出应含躯干颜色')
    assert.equal(outColors.has(colorKey(...PART_COLORS.head)), true, '输出应含头部颜色')
    for (const c of outColors) {
      assert.ok(inColors.has(c), `输出颜色 ${c} 不在输入颜色集合内`)
    }
    res.geo.dispose()
  } finally {
    fig.dispose()
  }
})

test('高大宽臂假人触发夹紧，正常假人侧站不触发夹紧', () => {
  assert.equal(typeof fest.stallVendorGeometry, 'function')
  const normalFig = makeFigure({ height: 1.7 })
  const tallFig = makeFigure({ height: 1.7, armX: 0.7, scale: 1.2 })

  try {
    const resTall = fest.stallVendorGeometry(figureRest(tallFig), 1, 120)
    assert.ok(resTall !== null)
    assert.ok(resTall.tris <= 120, `高大宽臂假人 target=120 应满足 tris <= 120，实得 ${resTall.tris}`)
    assert.ok(resTall.clamped > 0, `高大宽臂假人应触发夹紧，实得 clamped=${resTall.clamped}`)
    resTall.geo.dispose()

    const resNormal = fest.stallVendorGeometry(figureRest(normalFig), 1, 120)
    assert.ok(resNormal !== null)
    assert.ok(resNormal.tris <= 120, `正常假人 target=120 应满足 tris <= 120，实得 ${resNormal.tris}`)
    assert.equal(resNormal.clamped, 0, `正常假人 + side 1 不应触发夹紧，实得 clamped=${resNormal.clamped}`)
    resNormal.geo.dispose()
  } finally {
    normalFig.dispose()
    tallFig.dispose()
  }
})

test('模板未就绪：不画摊主', async () => {
  delete globalThis.__mldFestiveTemplates
  const skin = new THREE.Color(0xf0c8a0)
  const countSkinVerts = mesh => {
    const col = mesh.geometry.attributes.color
    if (!col) return 0
    let hits = 0
    for (let i = 0; i < col.count; i++) {
      if (
        Math.abs(col.getX(i) - skin.r) < 1e-4 &&
        Math.abs(col.getY(i) - skin.g) < 1e-4 &&
        Math.abs(col.getZ(i) - skin.b) < 1e-4
      ) {
        hits++
      }
    }
    return hits
  }

  for (const tier of ['desktop', 'mobile']) {
    const layer = fest.buildFestive(createToonSet(tier), [], tier)
    const byName = new Map()
    layer.group.traverse(obj => {
      if (obj instanceof THREE.Mesh) byName.set(obj.name, obj)
    })
    const gateStat = byName.get('mld-festive-gate-static')
    const chinaStat = byName.get('mld-festive-china-static')
    assert.ok(gateStat, `${tier} 档应存在正门静态网格`)
    assert.ok(chinaStat, `${tier} 档应存在中国城静态网格`)

    const gateCountBefore = gateStat.geometry.attributes.position.count
    const chinaCountBefore = chinaStat.geometry.attributes.position.count

    await new Promise(r => setTimeout(r, 0))
    await new Promise(r => setTimeout(r, 0))

    assert.equal(
      gateStat.geometry.attributes.position.count,
      gateCountBefore,
      `${tier} gate 模板未就绪时 position.count 不应变化`,
    )
    assert.equal(
      chinaStat.geometry.attributes.position.count,
      chinaCountBefore,
      `${tier} china 模板未就绪时 position.count 不应变化`,
    )
    assert.equal(gateStat.userData.stallVendors, undefined, `${tier} gate userData.stallVendors 应为 undefined`)
    assert.equal(chinaStat.userData.stallVendors, undefined, `${tier} china userData.stallVendors 应为 undefined`)
    assert.equal(countSkinVerts(gateStat), 0, `${tier} gate 不应含肤色顶点`)
    assert.equal(countSkinVerts(chinaStat), 0, `${tier} china 不应含肤色顶点`)
  }
})

test('摊主并入簇静态网格不新增 Mesh（不加 draw call）并按开关生效', async () => {
  assert.equal(typeof fest.stallVendorGeometry, 'function')
  const fig = makeFigure({ height: 1.7 })

  try {
    for (const tier of ['desktop', 'mobile']) {
      globalThis.__mldFestiveTemplates = Promise.resolve([
        {
          geometry: fig,
          nearGeometry: fig,
          age: 1,
          tpl: 0,
          height: 1,
          shirt: [1, 1, 1],
          pants: [0, 0, 0],
          tone: 0,
          tris: 0,
        },
      ])

      const layer = fest.buildFestive(createToonSet(tier), [], tier)
      const snapshotMeshes = () => {
        const names = []
        const byName = new Map()
        layer.group.traverse(obj => {
          if (obj instanceof THREE.Mesh) {
            names.push(obj.name)
            byName.set(obj.name, obj)
          }
        })
        return { names, byName }
      }

      const before = snapshotMeshes()
      const gateStat = before.byName.get('mld-festive-gate-static')
      const chinaStat = before.byName.get('mld-festive-china-static')
      assert.ok(gateStat, `${tier} 档应存在正门静态网格`)
      assert.ok(chinaStat, `${tier} 档应存在中国城静态网格`)

      const gateSlots = gateStat.userData.stallSlots
      const chinaSlots = chinaStat.userData.stallSlots
      console.log(`[stall-vendor] ${tier} stallSlots: gate=${gateSlots}, china=${chinaSlots}`)

      if (STALL_VENDORS.gate) {
        assert.ok(typeof gateSlots === 'number' && gateSlots > 0, `${tier} gate 开启时 stallSlots 应 > 0，实得 ${gateSlots}`)
      } else {
        assert.equal(gateSlots, 0, `${tier} gate 关闭时 stallSlots 应为 0，实得 ${gateSlots}`)
      }

      if (STALL_VENDORS.street) {
        assert.equal(chinaSlots, 8, `${tier} china 开启时 stallSlots 应为 8，实得 ${chinaSlots}`)
      } else {
        assert.equal(chinaSlots, 0, `${tier} china 关闭时 stallSlots 应为 0，实得 ${chinaSlots}`)
      }

      await new Promise(r => setTimeout(r, 0))
      await new Promise(r => setTimeout(r, 0))

      const after = snapshotMeshes()
      assert.deepEqual(after.names, before.names, `${tier} 档并入摊主后不应增减 Mesh`)

      if (STALL_VENDORS.gate) {
        assert.equal(gateStat.userData.stallVendors, gateSlots, `${tier} gate stallVendors 应等于 stallSlots`)
        assert.ok(
          gateStat.userData.stallVendorTris > 0 && gateStat.userData.stallVendorTris <= gateSlots * 120,
          `${tier} gate stallVendorTris 应在 (0, ${gateSlots * 120}]，实得 ${gateStat.userData.stallVendorTris}`,
        )
      } else {
        const gv = gateStat.userData.stallVendors
        assert.ok(gv === undefined || gv === 0, `${tier} gate 关闭时 stallVendors 应为 undefined 或 0，实得 ${gv}`)
      }

      if (STALL_VENDORS.street) {
        assert.equal(chinaStat.userData.stallVendors, 8, `${tier} china stallVendors 应为 8`)
        assert.ok(
          chinaStat.userData.stallVendorTris > 0 && chinaStat.userData.stallVendorTris <= 8 * 120,
          `${tier} china stallVendorTris 应在 (0, ${8 * 120}]，实得 ${chinaStat.userData.stallVendorTris}`,
        )
      } else {
        const cv = chinaStat.userData.stallVendors
        assert.ok(cv === undefined || cv === 0, `${tier} china 关闭时 stallVendors 应为 undefined 或 0，实得 ${cv}`)
      }

      for (const land of ['west', 'dream', 'pirate']) {
        const stat = after.byName.get(`mld-festive-${land}-static`)
        if (!stat) continue
        const sv = stat.userData.stallVendors
        assert.ok(sv === undefined || sv === 0, `${tier} ${land} 簇不应有推车摊主，实得 ${sv}`)
      }
    }
  } finally {
    delete globalThis.__mldFestiveTemplates
    fig.dispose()
  }
})
