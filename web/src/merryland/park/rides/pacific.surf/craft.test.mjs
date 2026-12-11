import assert from 'node:assert/strict'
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

async function make(tier) {
  const THREE = await import('three')
  const { createToonSet } = await import('../../style/toon.ts')
  const { createSurfCrafts } = await import('./craft.ts')
  const toon = createToonSet(tier)
  const crafts = createSurfCrafts({ toon, tier })
  return { THREE, crafts }
}

/** 不渲染直接走一遍 onBeforeCompile，拿到注入后的 shader 与 uniforms。 */
function compile(mat) {
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <worldpos_vertex>',
    fragmentShader: '#include <common>\n#include <lights_lambert_pars_fragment>\n#include <emissivemap_fragment>\n#include <lights_fragment_end>\n#include <clipping_planes_fragment>\n#include <opaque_fragment>',
  }
  mat.onBeforeCompile(shader, {})
  return shader
}

const stateOf = (over = {}) => ({
  u: 35, helmV: 0, boost: 0, fever: 0, night: 0.2, t: 1,
  ...over,
})

test('双档构建：单 Mesh 1 DC、面数预算内、六属性齐全无 NaN', async () => {
  for (const tier of ['desktop', 'mobile']) {
    const { THREE, crafts } = await make(tier)
    assert.ok(crafts.mesh instanceof THREE.Mesh)
    const geo = crafts.mesh.geometry
    const count = geo.attributes.position.count
    assert.equal(crafts.tri, count / 3)
    assert.ok(crafts.tri <= (tier === 'mobile' ? 2000 : 3200), `${tier} ${crafts.tri}△ 超预算`)
    assert.ok(crafts.tri > (tier === 'mobile' ? 1200 : 2400), `${tier} ${crafts.tri}△ 过少，质感不足`)
    for (const name of ['position', 'normal', 'color', 'aPart', 'aBoat', 'aZone']) {
      const attr = geo.attributes[name]
      assert.ok(attr, `缺属性 ${name}`)
      for (const v of attr.array) assert.ok(Number.isFinite(v), `${name} 含 NaN/Inf`)
    }
    const parts = new Set(geo.attributes.aPart.array)
    assert.equal(parts.size, 12)
    for (const p of parts) assert.ok(p >= 0 && p <= 11 && Number.isInteger(p))
    assert.deepEqual([...new Set(geo.attributes.aBoat.array)].sort(), [0, 1, 2])
    assert.deepEqual([...new Set(geo.attributes.aZone.array)].sort(), [0, 1, 2, 3, 4])
    for (const c of geo.attributes.color.array) assert.ok(c >= 0.8 && c <= 1.1, `顶点色 ${c} 超出 AO 乘子范围`)
    // 法线单位化
    const nor = geo.attributes.normal.array
    for (let i = 0; i < nor.length; i += 3) {
      const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2])
      assert.ok(Math.abs(l - 1) < 1e-3, `法线未单位化 ${l}`)
    }
    const shader = compile(crafts.mesh.material)
    assert.match(shader.vertexShader, /uniform mat4 uParts\[ 12 \]/)
    assert.match(shader.vertexShader, /attribute float aPart/)
    assert.match(shader.fragmentShader, /uniform vec3 uBoatHull\[ 3 \]/)
    assert.match(shader.fragmentShader, /totalEmissiveRadiance \+= scGlowC/)
    assert.ok(!shader.fragmentShader.includes('mldClearCut'), '乘坐件不得开近镜头让镜')
    console.log(tier, crafts.tri, 'triangles / 1 mesh')
    crafts.dispose()
  }
})

test('主船壳毫米级安全包络：包覆旧方块、不碰滑槽、不挡视线与乘客净空', async () => {
  for (const tier of ['desktop', 'mobile']) {
    const { crafts } = await make(tier)
    const geo = crafts.mesh.geometry
    const pos = geo.attributes.position.array
    const part = geo.attributes.aPart.array
    let maxX = 0
    let maxZ = -Infinity
    let minY = Infinity
    let bowTop = 0
    for (let i = 0; i < part.length; i++) {
      if (part[i] % 4 !== 0) continue
      const x = pos[i * 3]
      const y = pos[i * 3 + 1]
      const z = pos[i * 3 + 2]
      assert.ok(Math.abs(x) <= 1.07, `船壳 x=${x} 碰滑槽内壁`)
      assert.ok(y >= 0.02, `船壳 y=${y} 穿槽底`)
      assert.ok(z <= 3.65, `船壳 z=${z} 过长`)
      if (z > 0.8) {
        assert.ok(y <= 1.47, `船头段顶高 ${y} 挡拾珠视角`)
        bowTop = Math.max(bowTop, y)
      }
      // 乘客胸腹头顶净空 y ∈ [1.12, 1.55]（座舱区）
      assert.ok(
        !(y > 1.12 && y < 1.55 && z > -2.35 && z < 1.85 && Math.abs(x) < 0.95),
        `座舱净空被占：(${x}, ${y}, ${z})`,
      )
      maxX = Math.max(maxX, Math.abs(x))
      maxZ = Math.max(maxZ, z)
      minY = Math.min(minY, y)
    }
    assert.ok(maxX >= 1.045 && maxX <= 1.06, `外侧半宽 ${maxX} 不在 1.045..1.06`)
    assert.ok(minY <= 0.05, `底高 ${minY} 包不住旧船身`)
    assert.ok(maxZ >= 3.55 && maxZ <= 3.65, `艇艏前探 ${maxZ} 不达标`)
    assert.ok(bowTop >= 1.15 && bowTop <= 1.47, `艇艏上缘 ${bowTop} 不达标`)
    crafts.dispose()
  }
})

test('双档外包络：主艇壳与 4 排靠背严格包裹旧船坐标，不穿模不超 1.065m 槽宽', async () => {
  const { hullRing, HULL_STATIONS_DESK, HULL_STATIONS_MOB } = await import('./craft.ts')
  // 站间线性插值截面（环点对 hw/yb/yt 仿射，插参数 == 插环）
  const sectionAt = (stations, z, desk) => {
    let lo = 0
    for (let i = 0; i < stations.length - 1; i++) if (stations[i][0] <= z) lo = i
    const a = stations[lo]
    const b = stations[Math.min(lo + 1, stations.length - 1)]
    const w = b[0] === a[0] ? 0 : Math.min(1, Math.max(0, (z - a[0]) / (b[0] - a[0])))
    const hw = a[1] + (b[1] - a[1]) * w
    const yb = a[2] + (b[2] - a[2]) * w
    const yt = a[3] + (b[3] - a[3]) * w
    return hullRing(0, hw, yb, yt, desk).map(p => [p[0], p[1]])
  }
  const inside = (poly, x, y) => {
    let hit = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]
      const [xj, yj] = poly[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
    }
    return hit
  }
  const halfWidthAt = (poly, y) => {
    let w = 0
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]
      const [xj, yj] = poly[j]
      if (yi > y !== yj > y) w = Math.max(w, Math.abs(((xj - xi) * (y - yi)) / (yj - yi) + xi))
    }
    return w
  }
  // 旧船头翘块（2.0×0.5×0.9 @ (0,0.75,2.5) rx=-0.35）的 (z,y) 平行四边形角点与边中点
  const bowCorners = [[1.9916, 0.8306], [2.837, 1.139], [3.0084, 0.6694], [2.163, 0.3608]]
  const bowPts = [...bowCorners]
  for (let i = 0; i < 4; i++) {
    const a = bowCorners[i]
    const b = bowCorners[(i + 1) % 4]
    bowPts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
  }
  for (const tier of ['desktop', 'mobile']) {
    const desk = tier === 'desktop'
    const stations = desk ? HULL_STATIONS_DESK : HULL_STATIONS_MOB
    // 旧底盒 hull x±1.00 / y 0.05..0.65 / z±2.70 四角逐站包裹
    for (const z of [-2.7, -2.2, -1, 0, 1, 2, 2.7]) {
      const poly = sectionAt(stations, z, desk)
      for (const x of [-1.0, 1.0]) for (const y of [0.05, 0.65]) assert.ok(inside(poly, x, y), `${tier} z=${z} 旧船身 (${x},${y}) 穿出`)
    }
    // 旧防撞浮筒 bumper x±1.03 / y 0.55..0.69 / z±2.73
    for (const z of [-2.73, -1.5, 0, 1.5, 2.73]) {
      const poly = sectionAt(stations, z, desk)
      for (const x of [-1.03, 1.03]) for (const y of [0.55, 0.69]) assert.ok(inside(poly, x, y), `${tier} z=${z} 旧浮筒 (${x},${y}) 穿出`)
    }
    // 旧船头翘块 bow_tilted z 1.99..3.01（x±1.0）
    for (const [z, y] of bowPts) {
      const poly = sectionAt(stations, z, desk)
      for (const x of [-1.0, 1.0]) assert.ok(inside(poly, x, y), `${tier} 旧船头 (${x},${y},z=${z}) 穿出`)
    }
    // z±2.76 内：底高 ≤0.035、y 0.52..0.72 全段外舷 ≥1.045、最大外宽 ≤1.06（< 1.08 滑槽内壁）
    for (let z = -2.76; z <= 2.761; z += 0.2) {
      const poly = sectionAt(stations, z, desk)
      const yb = Math.min(...poly.map(p => p[1]))
      assert.ok(yb <= 0.035, `${tier} z=${z.toFixed(2)} 底高 ${yb} 包不住旧底盒`)
      for (const y of [0.52, 0.62, 0.72]) assert.ok(halfWidthAt(poly, y) >= 1.045, `${tier} z=${z.toFixed(2)} y=${y} 外舷 ${halfWidthAt(poly, y)} 包不住浮筒`)
      assert.ok(Math.max(...poly.map(p => Math.abs(p[0]))) <= 1.06, `${tier} z=${z.toFixed(2)} 超槽宽`)
    }
    // 网格顶点复核：船壳部件 |x| ≤ 1.065；4 排靠背包裹旧座椅（x±0.90 / y 0.60..1.10 / z±0.09）且顶 ≤1.115
    const { crafts } = await make(tier)
    const pos = crafts.mesh.geometry.attributes.position.array
    const part = crafts.mesh.geometry.attributes.aPart.array
    const rows = [1.05, 0, -1.05, -2.1].map(zc => ({ zc, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity }))
    for (let i = 0; i < part.length; i++) {
      if (part[i] % 4 !== 0) continue
      const x = pos[i * 3]
      const y = pos[i * 3 + 1]
      const z = pos[i * 3 + 2]
      assert.ok(Math.abs(x) <= 1.065, `${tier} 船壳 x=${x} 超 1.065 槽宽`)
      if (Math.abs(x) > 0.96 || y < 0.55) continue
      for (const r of rows) {
        if (Math.abs(z - r.zc) > 0.15) continue
        r.minX = Math.min(r.minX, x)
        r.maxX = Math.max(r.maxX, x)
        r.minY = Math.min(r.minY, y)
        r.maxY = Math.max(r.maxY, y)
        r.minZ = Math.min(r.minZ, z)
        r.maxZ = Math.max(r.maxZ, z)
      }
    }
    for (const r of rows) {
      assert.ok(r.minX <= -0.91 && r.maxX >= 0.91, `${tier} 靠背 z=${r.zc} 宽度包不住旧座椅`)
      assert.ok(r.minY <= 0.59 && r.maxY >= 1.11, `${tier} 靠背 z=${r.zc} 高度包不住旧座椅`)
      assert.ok(r.maxY <= 1.116, `${tier} 靠背 z=${r.zc} 顶 ${r.maxY} 侵入乘客净空`)
      assert.ok(r.minZ <= r.zc - 0.1 && r.maxZ >= r.zc + 0.1, `${tier} 靠背 z=${r.zc} 厚度包不住旧座椅`)
    }
    crafts.dispose()
  }
})

test('wingDeployOf：滑槽收折 0、落水展开 1、回港停泊收拢 0', async () => {
  const { wingDeployOf } = await import('./craft.ts')
  for (const u of [0, 5, 20, 29.9]) assert.equal(wingDeployOf(u), 0)
  assert.ok(wingDeployOf(30.4) > 0 && wingDeployOf(30.4) < 1)
  assert.ok(wingDeployOf(30.2) < wingDeployOf(30.6), '展开段单调增')
  for (const u of [30.8, 35, 45, 56.4]) assert.equal(wingDeployOf(u), 1)
  assert.ok(wingDeployOf(57.2) > 0 && wingDeployOf(57.2) < 1)
  assert.ok(wingDeployOf(56.8) > wingDeployOf(57.6), '收拢段单调减')
  for (const u of [58, 59.5, 60]) assert.equal(wingDeployOf(u), 0)
})

test('update：12 关节随位姿 / 舵角 / 展开实时驱动，4 款涂装同步，dispose 无报错', async () => {
  const { THREE, crafts } = await make('desktop')
  const { SURF_CRAFTS } = await import('./economy.ts')
  const shader = compile(crafts.mesh.material)
  const uni = shader.uniforms
  const mats = uni.uParts.value
  assert.equal(mats.length, 12)

  const poseFn = (b, out) => out.makeTranslation(100 + b * 10, 2, 10 + b)
  const phases = [35, 10, 50]
  const phaseFn = b => phases[b]
  crafts.update(poseFn, phaseFn, stateOf({ craft: SURF_CRAFTS[0] }))
  // 船壳关节 = 船位姿
  for (let b = 0; b < 3; b++) assert.equal(mats[b * 4].elements[12], 100 + b * 10)
  // 水翼 / 尾舵铰接点随船走
  assert.ok(Math.abs(mats[1].elements[12] - 100.94) < 1e-9)
  assert.ok(Math.abs(mats[1].elements[13] - 2.88) < 1e-9)
  assert.ok(Math.abs(mats[3].elements[13] - 2.78) < 1e-9)
  assert.ok(Math.abs(mats[3].elements[14] - (10 - 2.95)) < 1e-9)

  // 展开 vs 收折：翼尖世界位置
  const tip = new THREE.Vector3()
  const tipX = (m, base = 100) => tip.set(0.545, 0, 0.07).applyMatrix4(m).x - base
  const deployedX = tipX(mats[1])
  assert.ok(Math.abs(deployedX - 1.48) < 0.03, `展开半宽 ${deployedX}`)
  const foldedX = tipX(mats[5], 110) // 1 号船相位 10 = 滑槽收折
  assert.ok(foldedX < 1.08, `收折翼尖 ${foldedX} 碰滑槽`)
  assert.ok(Math.abs(mats[1].elements[0] - mats[5].elements[0]) > 0.3, '展开 / 收折矩阵应不同')

  // 涡轮 / FEVER：翼展外扩 10%
  crafts.update(poseFn, phaseFn, stateOf({ craft: SURF_CRAFTS[0], boost: 1 }))
  assert.ok(tipX(mats[1]) > deployedX + 0.04, '涡轮翼展未外扩')

  // 打舵：尾舵 ±22° 内偏转、左右翼差动
  crafts.update(poseFn, phaseFn, stateOf({ craft: SURF_CRAFTS[0], helmV: 2.2 }))
  const yaw = Math.asin(THREE.MathUtils.clamp(mats[3].elements[8], -1, 1))
  assert.ok(Math.abs(yaw) > 0.3 && Math.abs(yaw) <= (22 * Math.PI) / 180 + 1e-6, `尾舵角 ${yaw}`)
  assert.ok(Math.abs(mats[1].elements[0] - mats[2].elements[0]) > 1e-4 || Math.abs(mats[1].elements[1] - mats[2].elements[1]) > 1e-4, '左右翼未差动')
  crafts.update(poseFn, phaseFn, stateOf({ craft: SURF_CRAFTS[0], helmV: -2.2 }))
  const yaw2 = Math.asin(THREE.MathUtils.clamp(mats[3].elements[8], -1, 1))
  assert.ok(yaw * yaw2 < 0, '反舵应反向偏转')

  // 4 款涂装实时同步 0 号船；1 / 2 号背景船保持 reef / jade
  for (const def of SURF_CRAFTS) {
    crafts.update(poseFn, phaseFn, stateOf({ craft: def, night: 0.8, fever: 0.6, boost: 0.9, t: 4 }))
    assert.ok(uni.uBoatHull.value[0].equals(new THREE.Color(def.hullHex)), `${def.id} 船壳色未同步`)
    assert.ok(uni.uBoatDeck.value[0].equals(new THREE.Color(def.deckHex)))
    assert.ok(uni.uBoatTrim.value[0].equals(new THREE.Color(def.trimHex)))
    assert.ok(uni.uBoatGlow.value[0].equals(new THREE.Color(def.glowHex)))
    assert.equal(uni.uFever.value, 0.6)
    assert.equal(uni.uGlowBoost.value.w, 0.8)
    assert.ok(uni.uGlowBoost.value.x > 1.5 && uni.uGlowBoost.value.x <= 2.6, '涡轮引擎光应飙升')
    assert.equal(uni.uTime.value, 4)
  }
  assert.ok(uni.uBoatHull.value[1].equals(new THREE.Color(SURF_CRAFTS[0].hullHex)))
  assert.ok(uni.uBoatHull.value[2].equals(new THREE.Color(SURF_CRAFTS[1].hullHex)))

  crafts.setVisible(false)
  assert.equal(crafts.mesh.visible, false)
  crafts.setVisible(true)
  assert.equal(crafts.mesh.visible, true)
  assert.doesNotThrow(() => crafts.dispose())
})