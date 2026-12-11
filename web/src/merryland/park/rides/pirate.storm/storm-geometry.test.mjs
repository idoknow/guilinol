/**
 * 惊涛骇浪精装几何工厂单测：两档构建、预算、平滑法线、第一人称净空红线、
 * 小旗舰可动顶点段、旧盒体吞没净隙、船壳法线朝外、基台闸口留空、反扫描红线。
 * 运行：node --test web/src/merryland/park/rides/pirate.storm/storm-geometry.test.mjs
 */
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {Matrix4, Quaternion, Euler, Vector3, Color} from 'three'

const mod = await import('./geometry.ts')
const {buildStaticSculptureGeo, buildDynamicRigGeo, buildOceanAndSkyFxGeo, buildGameplayPropsGeo} = mod

const DEG = Math.PI / 180
const CENTER = {cx: 36, cy: 0.6, cz: -14}
const EGG = {eggX: 44.5, eggY: 0.6, eggZ: -19}
const PHOTO = {photoX: 40, photoY: 0.6, photoZ: -21}
const TIERS = ['desktop', 'mobile']
// 旗舰船壳断面表 [x, 半宽, 龙骨底, 甲板顶]，与 geometry.ts 的 HULL_STATIONS 同口径。
const HULL = [
  [-2.55, 0.86, -0.66, 1.34],
  [-2.05, 1.12, -0.92, 1.22],
  [-1.45, 1.17, -1.02, 1.18],
  [-0.7, 1.18, -1.06, 1.18],
  [0.1, 1.18, -1.06, 1.18],
  [0.9, 1.18, -1.05, 1.18],
  [1.7, 1.16, -1.0, 1.2],
  [2.3, 1.1, -0.86, 1.24],
  [2.9, 0.8, -0.56, 1.28],
  [3.45, 0.2, -0.16, 1.1],
]

const staticOpts = tier => ({...CENTER, ...EGG, ...PHOTO, tier})

function attrs(geo) {
  return {
    pos: geo.getAttribute('position'),
    nor: geo.getAttribute('normal'),
    col: geo.getAttribute('color'),
    glow: geo.getAttribute('aGlow'),
    mat: geo.getAttribute('aMat'),
  }
}

function checkFinite(geo, label) {
  const {pos, nor} = attrs(geo)
  assert.ok(pos && pos.count > 0, `${label}: 空几何`)
  assert.equal(pos.count % 3, 0, `${label}: 非三角形顶点数`)
  for (let i = 0; i < pos.count; i++) {
    for (let k = 0; k < 3; k++) {
      assert.ok(Number.isFinite(pos.array[i * 3 + k]), `${label}: 顶点 ${i} 含 NaN/Inf`)
      assert.ok(Number.isFinite(nor.array[i * 3 + k]), `${label}: 法线 ${i} 含 NaN/Inf`)
    }
    const len = Math.hypot(nor.array[i * 3], nor.array[i * 3 + 1], nor.array[i * 3 + 2])
    assert.ok(Math.abs(len - 1) < 1e-3, `${label}: 顶点 ${i} 法线长度 ${len}（零法线或未归一）`)
  }
  for (const name of ['color', 'aGlow', 'aMat']) {
    const a = geo.getAttribute(name)
    assert.ok(a, `${label}: 缺属性 ${name}`)
    for (let i = 0; i < a.array.length; i++) assert.ok(Number.isFinite(a.array[i]), `${label}: ${name}[${i}] 非有限`)
  }
}

const triOf = geo => geo.getAttribute('position').count / 3

// ── 构建与预算 ──────────────────────────────────────────────────────────────

for (const tier of TIERS) {
  test(`${tier}: 四大构建器非空、无 NaN、法线平滑归一`, () => {
    const st = buildStaticSculptureGeo(staticOpts(tier))
    const rig = buildDynamicRigGeo(tier)
    const fx = buildOceanAndSkyFxGeo({...CENTER, tier})
    const props = buildGameplayPropsGeo(tier)
    checkFinite(st.geo, `${tier} DC1`)
    checkFinite(rig.geo, `${tier} DC3`)
    checkFinite(fx.geo, `${tier} DC2`)
    checkFinite(props.geo, `${tier} DC5`)
    assert.equal(triOf(st.geo), st.tri)
    assert.equal(triOf(rig.geo), rig.tri)
    assert.equal(triOf(fx.geo), fx.tri)
    assert.equal(triOf(props.geo), props.tri)
    assert.equal(props.slotCount, 10)
    for (const name of ['aKind', 'aParam', 'uv']) assert.ok(fx.geo.getAttribute(name), `DC2 缺 ${name}`)
    assert.ok(rig.geo.getAttribute('aPart'), 'DC3 缺 aPart')
    assert.ok(props.geo.getAttribute('aSlot'), 'DC5 缺 aSlot')
  })

  test(`${tier}: 三角形预算（单件 + 合计）`, () => {
    const caps =
      tier === 'desktop'
        ? {st: 4800, rig: 4200, fx: 2200, props: 800, total: 12000}
        : {st: 2000, rig: 1800, fx: 900, props: 400, total: 5100}
    const st = buildStaticSculptureGeo(staticOpts(tier)).tri
    const rig = buildDynamicRigGeo(tier).tri
    const fx = buildOceanAndSkyFxGeo({...CENTER, tier}).tri
    const props = buildGameplayPropsGeo(tier).tri
    assert.ok(st <= caps.st, `DC1 ${st} > ${caps.st}`)
    assert.ok(rig <= caps.rig, `DC3 ${rig} > ${caps.rig}`)
    assert.ok(fx <= caps.fx, `DC2 ${fx} > ${caps.fx}`)
    assert.ok(props <= caps.props, `DC5 ${props} > ${caps.props}`)
    const total = st + rig + fx + props
    assert.ok(total <= caps.total, `合计 ${total} > ${caps.total}`)
    console.log(`  [${tier}] DC1=${st} DC3=${rig} DC2=${fx} DC5=${props} 合计=${total}`)
  })
}

// ── DC3 第一人称净空红线 ─────────────────────────────────────────────────────

for (const tier of TIERS) {
  test(`${tier}: DC3 座舱净空盒 0 顶点侵入 + 船首冲角不遮视线`, () => {
    const {geo} = buildDynamicRigGeo(tier)
    const pos = geo.getAttribute('position')
    const part = geo.getAttribute('aPart')
    const seen = new Set()
    let bowTop = -Infinity
    let cabinVerts = 0
    for (let i = 0; i < pos.count; i++) {
      const p = part.array[i]
      seen.add(p)
      if (p < 7) continue
      cabinVerts++
      const x = pos.array[i * 3]
      const y = pos.array[i * 3 + 1]
      const z = pos.array[i * 3 + 2]
      const inside = x >= -0.62 && x <= 0.74 && y >= -0.48 && y <= 1.15 && z >= -0.76 && z <= 0.76
      assert.ok(!inside, `座舱顶点侵入净空盒: part=${p} (${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)})`)
      if (x >= 0.84) bowTop = Math.max(bowTop, y)
    }
    assert.ok(cabinVerts > 0, '座舱无顶点')
    assert.ok(bowTop <= -0.18, `船首冲角顶部 y=${bowTop.toFixed(3)} > -0.18`)
    for (let p = 0; p <= 12; p++) assert.ok(seen.has(p), `缺 aPart=${p}`)
    assert.equal(seen.size, 13)
  })
}

// ── DC1 小旗舰可动段 / 闸口留空 / 旧件吞没 ────────────────────────────────────

for (const tier of TIERS) {
  test(`${tier}: DC1 小旗舰顶点段有效且绕起浪台摇摆轴`, () => {
    const st = buildStaticSculptureGeo(staticOpts(tier))
    const pos = st.geo.getAttribute('position')
    assert.ok(st.shipStartVertex >= 0)
    assert.ok(st.shipVertexCount > 0)
    assert.ok(st.shipStartVertex + st.shipVertexCount <= pos.count)
    assert.equal(st.shipStartVertex + st.shipVertexCount, pos.count, '小旗舰必须是末尾顶点段')
    assert.equal(st.pivotY, EGG.eggY + 1.24)
    for (let i = st.shipStartVertex; i < pos.count; i++) {
      const x = pos.array[i * 3]
      const y = pos.array[i * 3 + 1]
      const z = pos.array[i * 3 + 2]
      assert.ok(Math.hypot(x - EGG.eggX, z - EGG.eggZ) < 0.62, `小旗舰顶点离轴过远 (${x}, ${z})`)
      assert.ok(Math.abs(y - st.pivotY) < 0.75, `小旗舰顶点离摇摆轴过远 y=${y}`)
    }
  })

  test(`${tier}: DC1 基台严格留空东南上客闸与正南下客闸`, () => {
    const {geo} = buildStaticSculptureGeo(staticOpts(tier))
    const pos = geo.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.array[i * 3] - CENTER.cx
      const y = pos.array[i * 3 + 1]
      const dz = pos.array[i * 3 + 2] - CENTER.cz
      const r = Math.hypot(dx, dz)
      if (r < 5.45 || r > 5.85 || y < CENTER.cy - 0.02 || y > CENTER.cy + 0.8) continue
      const a = Math.atan2(dx, dz) / DEG
      const inSE = a > 25.5 && a < 42.5
      const inS = a > -8.5 && a < 8.5
      assert.ok(!inSE && !inS, `礁体/灯柱挡住闸口: 角度 ${a.toFixed(1)}° r=${r.toFixed(2)}`)
    }
  })

  test(`${tier}: DC1 曲面船壳吞没旧盒体且留 ≥ 0.08 m 净隙`, () => {
    const {geo} = buildStaticSculptureGeo(staticOpts(tier))
    const pos = geo.getAttribute('position')
    const inv = new Matrix4()
      .compose(
        new Vector3(CENTER.cx, CENTER.cy + 7.4, CENTER.cz),
        new Quaternion().setFromEuler(new Euler(0, 0.5, 22 * DEG, 'YXZ')),
        new Vector3(1, 1, 1),
      )
      .invert()
    const local = []
    const v = new Vector3()
    for (let i = 0; i < pos.count; i++) {
      v.set(pos.array[i * 3], pos.array[i * 3 + 1], pos.array[i * 3 + 2]).applyMatrix4(inv)
      if (v.x > -2.7 && v.x < 4.6 && v.y > -1.4 && v.y < 6.2) local.push([v.x, v.y, v.z])
    }
    assert.ok(local.length > 60, '旗舰局部顶点太少')
    const near = (x, tol) => local.filter(p => Math.abs(p[0] - x) < tol)
    // 旧船腹盒角 (1.8, -0.75, ±0.85)
    const mid = near(1.8, 0.4)
    assert.ok(Math.max(...mid.map(p => Math.abs(p[2]))) >= 0.85 + 0.08, '船腹未吞没旧盒侧面')
    assert.ok(Math.min(...mid.map(p => p[1])) <= -0.75 - 0.08, '龙骨未下包旧盒底')
    // 旧甲板盒角 (2.0, 0.93, ±0.95)
    const deck = near(2.0, 0.35)
    assert.ok(Math.max(...deck.map(p => Math.abs(p[2]))) >= 0.95 + 0.08, '甲板未吞没旧 deck 侧面')
    assert.ok(Math.max(...deck.map(p => p[1])) >= 0.93 + 0.08, '甲板未高过旧 deck 顶面')
    // 旧船首锥尖 (2.8, 0, 0)
    const bow = near(2.8, 0.3)
    assert.ok(Math.max(...bow.map(p => p[1])) >= 0.8 && Math.min(...bow.map(p => p[1])) <= -0.5, '船首未吞没旧锥体')
    // 旧尾楼/桅杆范围内的新曲面存在
    assert.ok(
      local.some(p => p[0] < -2.4 && p[1] > 2.0),
      '尾楼高度不足',
    )
    assert.ok(
      local.some(p => p[1] > 5.2 && Math.abs(p[0] + 0.6) < 0.4),
      '主桅顶灯笼座缺失',
    )
    assert.ok(
      local.some(p => p[0] > 4.2),
      '斜桅未伸到 x=4.4',
    )
  })

  test(`${tier}: DC1 船壳平滑法线朝外（子装配矩阵下不得翻面）`, () => {
    const {geo} = buildStaticSculptureGeo(staticOpts(tier))
    const pos = geo.getAttribute('position')
    const nor = geo.getAttribute('normal')
    const M = new Matrix4().compose(
      new Vector3(CENTER.cx, CENTER.cy + 7.4, CENTER.cz),
      new Quaternion().setFromEuler(new Euler(0, 0.5, 22 * DEG, 'YXZ')),
      new Vector3(1, 1, 1),
    )
    const inv = M.clone().invert()
    const nm = new Matrix4().extractRotation(M).invert()
    const lp = []
    const ln = []
    const v = new Vector3()
    const n = new Vector3()
    for (let i = 0; i < pos.count; i++) {
      v.set(pos.array[i * 3], pos.array[i * 3 + 1], pos.array[i * 3 + 2]).applyMatrix4(inv)
      n.set(nor.array[i * 3], nor.array[i * 3 + 1], nor.array[i * 3 + 2]).transformDirection(nm)
      lp.push([v.x, v.y, v.z])
      ln.push([n.x, n.y, n.z])
    }
    const P = 0.42
    const ringPt = (x, w, yb, yt, a) => [
      x,
      yt - (yt - yb) * Math.sin(a) ** P,
      -w * Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** P,
    ]
    const stations = tier === 'desktop' ? HULL : HULL.filter((_s, i) => i % 2 === 0 || i === HULL.length - 1)
    const k = tier === 'desktop' ? 10 : 6
    let checked = 0
    let lid = 0
    for (const [x, w, yb, yt] of stations) {
      const ymid = (yt + yb) / 2
      for (let j = 1; j < k; j++) {
        const a = (j / k) * Math.PI
        const q = ringPt(x, w, yb, yt, a)
        const q0 = ringPt(x, w, yb, yt, a - 1e-3)
        const q1 = ringPt(x, w, yb, yt, a + 1e-3)
        let oy = q1[2] - q0[2]
        let oz = -(q1[1] - q0[1])
        if (oy * (q[1] - ymid) + oz * q[2] < 0) {
          oy = -oy
          oz = -oz
        }
        const ol = Math.hypot(oy, oz)
        oy /= ol
        oz /= ol
        const hit = lp.findIndex(
          p => Math.abs(p[0] - q[0]) < 2e-3 && Math.abs(p[1] - q[1]) < 2e-3 && Math.abs(p[2] - q[2]) < 2e-3,
        )
        assert.ok(hit >= 0, `船壳断面顶点缺失 x=${x} j=${j}`)
        const nn = ln[hit]
        const pl = Math.hypot(nn[1], nn[2]) || 1
        const d = (nn[1] * oy + nn[2] * oz) / pl
        assert.ok(d > 0.35, `船壳法线朝内 x=${x} j=${j} dot=${d.toFixed(2)}`)
        checked++
      }
      // 甲板盖中心必须朝天（首尾断面与封盖共点，平滑法线允许向 ±x 倾斜）
      const c = lp.findIndex(p => Math.abs(p[0] - x) < 2e-3 && Math.abs(p[2]) < 2e-3 && p[1] > yt)
      assert.ok(c >= 0, `甲板盖中心顶点缺失 x=${x}`)
      assert.ok(ln[c][1] > 0.6, `甲板盖法线不朝天 x=${x} ny=${ln[c][1].toFixed(2)}`)
      lid++
    }
    assert.ok(checked >= 30 && lid === stations.length)
  })

  test(`${tier}: DC1 夜场灯组与材质分类齐备`, () => {
    const {geo} = buildStaticSculptureGeo(staticOpts(tier))
    const glow = geo.getAttribute('aGlow')
    const mat = geo.getAttribute('aMat')
    let lamps = 0
    let metal = 0
    for (let i = 0; i < glow.count; i++) {
      if (glow.array[i] >= 0.99 && mat.array[i] === 2) lamps++
      if (mat.array[i] === 1) metal++
      assert.ok(glow.array[i] >= 0 && glow.array[i] <= 1)
      assert.ok(mat.array[i] >= 0 && mat.array[i] <= 3)
    }
    assert.ok(lamps >= 60, `暖琥珀灯顶点太少: ${lamps}`)
    assert.ok(metal >= 100, `铸铜鎏金顶点太少: ${metal}`)
  })
}

// ── DC2 / DC5 语义 ──────────────────────────────────────────────────────────

for (const tier of TIERS) {
  test(`${tier}: DC2 五种 aKind 齐备、海面与浪墙覆盖半径正确`, () => {
    const {geo} = buildOceanAndSkyFxGeo({...CENTER, tier})
    const pos = geo.getAttribute('position')
    const kind = geo.getAttribute('aKind')
    const param = geo.getAttribute('aParam')
    const counts = [0, 0, 0, 0, 0]
    let seaRmin = Infinity
    let seaRmax = 0
    let wallTop = 0
    let wallRmax = 0
    for (let i = 0; i < pos.count; i++) {
      const k = kind.array[i]
      assert.ok(k >= 0 && k <= 4 && Number.isInteger(k))
      counts[k]++
      const dx = pos.array[i * 3] - CENTER.cx
      const dz = pos.array[i * 3 + 2] - CENTER.cz
      const r = Math.hypot(dx, dz)
      if (k === 0) {
        seaRmin = Math.min(seaRmin, r)
        seaRmax = Math.max(seaRmax, r)
        assert.ok(Math.abs(pos.array[i * 3 + 1] - (CENTER.cy + 1.06)) < 1e-6)
      }
      if (k === 1) {
        wallTop = Math.max(wallTop, pos.array[i * 3 + 1] - CENTER.cy)
        wallRmax = Math.max(wallRmax, r)
      }
      for (let j = 0; j < 3; j++) assert.ok(Number.isFinite(param.array[i * 3 + j]))
    }
    for (let k = 0; k < counts.length; k++) assert.ok(counts[k] > 0, `缺 aKind=${k}`)
    assert.ok(seaRmin <= 1.25 && seaRmax >= 4.9 && seaRmax <= 5.05, `漩涡海面半径 ${seaRmin}..${seaRmax}`)
    assert.ok(wallRmax >= 4.9 && wallRmax <= 5.12, `卷浪墙半径 ${wallRmax} 穿出 5.25 m 木围栏`)
    assert.ok(wallTop >= 2.25, `卷浪墙高度不足 ${wallTop}，须吞没 2.2 m 旧锯齿锥`)
  })

  test(`${tier}: DC5 十个槽位齐备且各槽独立`, () => {
    const {geo, slotCount} = buildGameplayPropsGeo(tier)
    const slot = geo.getAttribute('aSlot')
    const pos = geo.getAttribute('position')
    const seen = new Set()
    const bounds = new Map()
    for (let i = 0; i < pos.count; i++) {
      const k = slot.array[i]
      assert.ok(Number.isInteger(k) && k >= 0 && k < slotCount)
      seen.add(k)
      const b = bounds.get(k) || {r: 0, y: 0}
      b.r = Math.max(b.r, Math.hypot(pos.array[i * 3], pos.array[i * 3 + 2]))
      b.y = Math.max(b.y, Math.abs(pos.array[i * 3 + 1]))
      bounds.set(k, b)
    }
    assert.equal(seen.size, 10)
    assert.ok(bounds.get(8).r >= 5.7, 'Boss 冲击波环半径不足 5.8 m')
    for (let k = 0; k < 6; k++) assert.ok(bounds.get(k).r >= 1.4 && bounds.get(k).y >= 1.8, `光门 ${k} 尺寸不足`)
    for (const k of [6, 7]) assert.ok(bounds.get(k).r >= 0.5, `宝箱 ${k} 太小`)
    assert.ok(bounds.get(9).r >= 1.0, '玩家破浪光刃太小')
  })
}

// ── v3 几何精修：S 型触手 / 16.5 m 定向双光锥 / 分叉树枝闪电 ──────────────────

const flagshipMatrix = () =>
  new Matrix4().compose(
    new Vector3(CENTER.cx, CENTER.cy + 7.4, CENTER.cz),
    new Quaternion().setFromEuler(new Euler(0, 0.5, 22 * DEG, 'YXZ')),
    new Vector3(1, 1, 1),
  )

for (const tier of TIERS) {
  test(`${tier}: DC1 触手 S 型大弧度外张、尖端高卷与鎏金吸盘`, () => {
    const {geo} = buildStaticSculptureGeo(staticOpts(tier))
    const pos = geo.getAttribute('position')
    const col = geo.getAttribute('color')
    const mat = geo.getAttribute('aMat')
    // 触手体色为 TENT_D→TENT_L 青碧混合（线性空间 g 低、b≥g）；船壳木金 r>g、JADE g 高，均可排除
    const tentL = new Color(0x1b5254)
    const gild = new Color(0xb58932)
    let arcCount = 0
    let arcRmax = 0
    let tipCount = 0
    let tipRmax = 0
    let tipYmin = Infinity
    let tipYmax = 0
    let suckers = 0
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.array[i * 3] - CENTER.cx
      const h = pos.array[i * 3 + 1] - CENTER.cy
      const dz = pos.array[i * 3 + 2] - CENTER.cz
      const r = Math.hypot(dx, dz)
      const cr = col.array[i * 3]
      const cg = col.array[i * 3 + 1]
      const cb = col.array[i * 3 + 2]
      if (
        mat.array[i] === 1 &&
        Math.abs(cr - gild.r * 1.05) < 1e-3 &&
        Math.abs(cg - gild.g * 1.05) < 1e-3 &&
        Math.abs(cb - gild.b * 1.05) < 1e-3
      )
        suckers++
      const teal = cg > cr && cb >= cg * 0.99 && cg < tentL.g * 1.1
      if (!teal) continue
      if (r >= 1.95 && r <= 2.8 && h >= 3.2 && h <= 5.6) {
        arcCount++
        arcRmax = Math.max(arcRmax, r)
      }
      if (r >= 0.95 && r <= 1.8 && h >= 8.15 && h <= 9.7) {
        tipCount++
        tipRmax = Math.max(tipRmax, r)
        tipYmin = Math.min(tipYmin, h)
        tipYmax = Math.max(tipYmax, h)
      }
    }
    assert.ok(arcCount >= 12, `触手外弧顶点太少: ${arcCount}`)
    assert.ok(arcRmax >= 2.0 && arcRmax <= 2.75, `触手最外弧 r=${arcRmax.toFixed(3)} 应在 2.0..2.35 m（含管径）`)
    assert.ok(tipCount >= 6, `触手尖端卷曲顶点太少: ${tipCount}`)
    assert.ok(tipRmax >= 1.1, `尖端未向外打卷脱离中心柱: r=${tipRmax.toFixed(3)}`)
    assert.ok(tipYmin >= 8.15 && tipYmax <= 9.68, `尖端高度 ${tipYmin.toFixed(2)}..${tipYmax.toFixed(2)} 超出 8.2..9.6 m`)
    assert.ok(suckers >= (tier === 'desktop' ? 100 : 30), `鎏金吸盘顶点太少: ${suckers}`)
  })

  test(`${tier}: DC2 双光锥 16.5 m 定向下扫、末端 3.4 m 张开 + 1.35 m 亮核心`, () => {
    const {geo} = buildOceanAndSkyFxGeo({...CENTER, tier})
    const pos = geo.getAttribute('position')
    const kind = geo.getAttribute('aKind')
    const param = geo.getAttribute('aParam')
    const top = new Vector3(-0.6, 5.5, 0).applyMatrix4(flagshipMatrix())
    const beams = new Map()
    for (let i = 0; i < pos.count; i++) {
      if (kind.array[i] !== 3) continue
      const dir = param.array[i * 3 + 2]
      const v = param.array[i * 3 + 1]
      const p = new Vector3(pos.array[i * 3], pos.array[i * 3 + 1], pos.array[i * 3 + 2])
      const list = beams.get(dir) || []
      list.push({v, p})
      beams.set(dir, list)
    }
    assert.equal(beams.size, 2, '灯塔双光锥应恰好 2 束')
    for (const [dir, list] of beams) {
      const axis = new Vector3(Math.cos(dir), -0.34, Math.sin(dir)).normalize()
      const end = top.clone().addScaledVector(axis, 16.5)
      assert.ok(end.y < top.y - 4, '光锥必须向下斜射扫过海浪与广场')
      const endRadii = list.filter(x => x.v > 0.99).map(x => x.p.distanceTo(end))
      const startRadii = list.filter(x => x.v < 0.01).map(x => x.p.distanceTo(top))
      assert.ok(endRadii.length > 0 && startRadii.length > 0, '光锥缺首尾环')
      const maxEnd = Math.max(...endRadii)
      assert.ok(Math.abs(maxEnd - 3.4) < 0.06, `光锥末端张开 ${maxEnd.toFixed(3)} ≠ 3.4 m`)
      assert.ok(
        endRadii.some(r => Math.abs(r - 1.35) < 0.06),
        '缺 1.35 m 亮核心光柱',
      )
      assert.ok(
        startRadii.some(r => Math.abs(r - 0.22) < 0.02),
        '光锥起点未收尖到 0.22 m',
      )
      const reach = Math.max(...list.map(x => x.p.distanceTo(top)))
      assert.ok(reach >= 16.4, `光锥长度 ${reach.toFixed(2)} 不足 16.5 m`)
    }
  })

  test(`${tier}: DC2 闪电 3 主干 + 6 斜下分叉、加宽带与亮核心奇偶对齐`, () => {
    const {geo} = buildOceanAndSkyFxGeo({...CENTER, tier})
    const pos = geo.getAttribute('position')
    const kind = geo.getAttribute('aKind')
    const param = geo.getAttribute('aParam')
    const zn = tier === 'desktop' ? 8 : 5
    const bn = tier === 'desktop' ? 4 : 3
    // index.ts splitFxGeometry 以 beams 流顶点奇偶映射横向 0/1：逐顶点校验核心不错位
    let vi = 0
    for (let i = 0; i < pos.count; i += 3) {
      const k = kind.array[i]
      if (k < 2.5) continue
      for (let c = 0; c < 3; c++) {
        const j = i + c
        if (k === 4) {
          const edge = (vi & 1) === 0 ? 0 : 1
          assert.equal(param.array[j * 3], edge, `闪电横向参数与 beams 流奇偶错位（顶点 ${j}）`)
        }
        vi++
      }
    }
    const laneCount = new Map()
    const widthPairs = new Map()
    const laneY = new Map()
    let k4verts = 0
    for (let i = 0; i < pos.count; i++) {
      if (kind.array[i] !== 4) continue
      k4verts++
      const e = param.array[i * 3]
      const t = param.array[i * 3 + 1]
      const lane = param.array[i * 3 + 2]
      assert.ok(e === 0 || e === 1, '闪电横向参数必须是 0/1')
      laneCount.set(lane, (laneCount.get(lane) || 0) + 1)
      const p = [pos.array[i * 3], pos.array[i * 3 + 1], pos.array[i * 3 + 2]]
      if (lane <= 1) {
        const key = `${lane}:${t.toFixed(4)}`
        const pair = widthPairs.get(key) || {}
        pair[e] = p
        widthPairs.set(key, pair)
      } else {
        const y = laneY.get(lane) || {y0: -Infinity, y1: Infinity}
        if (t < 0.01) y.y0 = Math.max(y.y0, p[1])
        if (t > 0.99) y.y1 = Math.min(y.y1, p[1])
        laneY.set(lane, y)
      }
    }
    assert.equal(laneCount.get(0), 3 * (zn - 1) * 6, '主干双面 lane0 顶点数不对（应 3 主干）')
    assert.equal(laneCount.get(1), 3 * (zn - 1) * 6, '主干双面 lane1 顶点数不对')
    for (const lane of [2, 3, 4, 5]) {
      assert.equal(laneCount.get(lane), 3 * (bn - 1) * 6, `分叉 lane${lane} 顶点数不对（应 3 主干 × 2 支脉）`)
      const y = laneY.get(lane)
      assert.ok(y.y0 - y.y1 > 0.8, `支脉 lane${lane} 未斜向下`)
    }
    let wMax = 0
    for (const pair of widthPairs.values()) {
      assert.ok(pair[0] && pair[1], '主干带缺左右缘顶点')
      const d = Math.hypot(pair[0][0] - pair[1][0], pair[0][1] - pair[1][1], pair[0][2] - pair[1][2])
      assert.ok(d >= 0.5 && d <= 0.88, `主干带宽 ${d.toFixed(3)} 超出 0.52..0.88 m`)
      wMax = Math.max(wMax, d)
    }
    assert.ok(wMax >= 0.7, `主干带最宽 ${wMax.toFixed(3)} 不足 0.76 m`)
    const k4tris = k4verts / 3
    assert.ok(k4tris >= (tier === 'desktop' ? 140 : 80) && k4tris <= 400, `闪电三角形 ${k4tris} 应在几百以内`)
  })
}

// ── 反扫描红线（源码自检）────────────────────────────────────────────────────

test('源码红线：无八面体 / 肤色 / 乘客替身禁用词', () => {
  const raw = readFileSync(new URL('./geometry.ts', import.meta.url), 'utf8')
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  assert.ok(!/\bOctahedronGeometry\b/.test(src), '出现 OctahedronGeometry')
  const forbiddenHex = [
    'e0b48f',
    'e8b894',
    'f3d7bf',
    'e9c3a1',
    'dcb08a',
    'c99772',
    'a97b58',
    'e6c2a0',
    'f3d2b4',
    'e8b48a',
    'f0c8a0',
  ]
  for (const h of forbiddenHex) assert.ok(!new RegExp(`0x${h}`, 'i').test(src), `出现肤色常量 0x${h}`)
  assert.ok(!/\bskin\b/i.test(src), '出现 skin 标识符')
  assert.ok(!/\brider\(/.test(src), '出现 rider(')
  assert.ok(!/hasDummy/i.test(src), '出现 hasDummy')
  assert.ok(!/drawJumper/.test(src), '出现 drawJumper')
  assert.ok(!/Math\.random/.test(src), '模拟几何用了 Math.random（不可复现）')
  const imports = [...src.matchAll(/from\s+'(\.[^']*)'/g)].map(m => m[1])
  for (const p of imports) assert.ok(p.endsWith('.ts'), `相对 import 缺 .ts 扩展名: ${p}`)
})
