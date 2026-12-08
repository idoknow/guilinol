// R1b-6c：游湖码头靠曼佗罗东岸（栈台 / 跳板可走、接园路、渡船两端、画舫泊位、机位 28）+ D式漂移卡丁车绕圈（只加断言）。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MLD_CRUISE_BOAT,
  MLD_CRUISE_FERRY_OUT,
  MLD_CRUISE_GANGWAY,
  MLD_SHOTS_LANDS_6B,
  MLD_SHOTS_PROBE_28,
  MLD_SITES,
  deckById,
  mldCruiseToLocal,
} from '../../contract.ts'
import { deckAt, isWater, walkable } from '../../collision.ts'
import { isWaterAt } from '../terrain.ts'
import { cruiseWalkLine, findPathNodeByRef, getPathQuery, reachableNodeIds } from '../core/paths.ts'
import { CRUISE_LINK, MANTUOLUO_SPEC, PIER_LAND } from './mantuoluo/spec.ts'
import {
  KART_INFIELD_HD,
  KART_INFIELD_HW,
  KART_RACERS,
  KART_WAIT,
  kartPose,
  kartTrack,
} from './europe/kart.ts'

const f1 = v => v.toFixed(1)
const CP = MLD_SITES.cruisePier
/** 码头局部 → 世界（与 contract.cruiseLocal 同式）。 */
const local = (lx, lz) => {
  const c = Math.cos(CP.rot)
  const s = Math.sin(CP.rot)
  return [CP.x + lx * c + lz * s, CP.z - lx * s + lz * c]
}
/** 世界点是否落在画舫包围盒（船体局部 |x| ≤ hd、|z| ≤ hw，外扩 pad）。 */
const inBoat = (x, z, pad = 0) => {
  const c = Math.cos(MLD_CRUISE_BOAT.yaw)
  const s = Math.sin(MLD_CRUISE_BOAT.yaw)
  const dx = x - MLD_CRUISE_BOAT.x
  const dz = z - MLD_CRUISE_BOAT.z
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  return Math.abs(lx) <= MLD_CRUISE_BOAT.hd + pad && Math.abs(lz) <= MLD_CRUISE_BOAT.hw + pad
}
const boomPoint = s => [s.x + Math.sin(s.yaw) * s.boom * Math.cos(s.pitch), s.z + Math.cos(s.yaw) * s.boom * Math.cos(s.pitch)]

test('R1b-6c 码头靠岸：栈台在曼佗罗东岸种子点附近、跳板陆端落园区陆地且离码头内沿 ≤ 9 m', () => {
  assert.ok(Math.hypot(CP.x - -50.1, CP.z - -185.8) < 25, `码头 (${f1(CP.x)}, ${f1(CP.z)}) 离东岸种子点过远`)
  const [lx, lz] = MLD_CRUISE_GANGWAY.land
  const [rx, rz] = MLD_CRUISE_GANGWAY.root
  assert.equal(MLD_CRUISE_GANGWAY.side, -1, '跳板应朝岸（局部 −z）')
  assert.ok(!isWaterAt(lx, lz), `跳板陆端 (${f1(lx)}, ${f1(lz)}) 落水`)
  assert.ok(Math.hypot(lx - rx, lz - rz) <= 9, `跳板过长：${Math.hypot(lx - rx, lz - rz).toFixed(2)} m`)
  // 码头本身在水上（湖侧外沿外 0.5 m 是水）
  const [ox, oz] = local(0, CP.hd + 0.5)
  assert.ok(isWaterAt(ox, oz), '码头湖侧外沿不是水')
})

test('R1b-6c 栈台面 + 跳板全程可走（栈台 1 × 0.5 m 网格；跳板每 0.5 m × 三条纵线）', () => {
  let n = 0
  for (let lx = -CP.hw + 0.5; lx <= CP.hw - 0.5 + 1e-6; lx += 1) {
    for (let lz = -CP.hd + 0.4; lz <= CP.hd - 0.4 + 1e-6; lz += 0.5) {
      const [x, z] = local(lx, lz)
      assert.ok(walkable(x, z), `栈台 (${f1(lx)}, ${f1(lz)}) → (${f1(x)}, ${f1(z)}) 不可走`)
      n++
    }
  }
  const gw = deckById('cruise-gangway')
  assert.ok(gw && gw.kind === 'line', '跳板应为线形栈道（自动接入园路图）')
  assert.equal(gw.bridge, false)
  const [a, b] = [gw.axis[0], gw.axis[gw.axis.length - 1]]
  assert.ok(Math.hypot(a[0] - CP.x, a[1] - CP.z) < 0.01, '跳板起点应在栈台中心')
  assert.ok(Math.hypot(b[0] - MLD_CRUISE_GANGWAY.land[0], b[1] - MLD_CRUISE_GANGWAY.land[1]) < 0.01, '跳板终点应在陆端')
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  const ux = (b[0] - a[0]) / L
  const uz = (b[1] - a[1]) / L
  for (let s = 0; s <= L + 1e-6; s += 0.5) {
    for (const off of [-1, 0, 1]) {
      const x = a[0] + ux * s - uz * off
      const z = a[1] + uz * s + ux * off
      assert.ok(walkable(x, z), `跳板 s=${f1(s)} off=${off} (${f1(x)}, ${f1(z)}) 不可走`)
      n++
    }
  }
  assert.ok(walkable(PIER_LAND[0], PIER_LAND[1]), '码头登岸点不可走')
  assert.ok(n >= 60, `采样过少：${n}`)
})

test('R1b-6c 码头接线：陆端连非渡船园路边，不坐船从 A 票口走得到码头；连接线每 0.5 m 可走', () => {
  const q = getPathQuery()
  const g = q.graph
  const [lx, lz] = MLD_CRUISE_GANGWAY.land
  let near = -1
  let best = Infinity
  g.nodes.forEach(nd => {
    const d = Math.hypot(nd.x - lx, nd.z - lz)
    if (d < best) {
      best = d
      near = nd.id
    }
  })
  assert.ok(near >= 0 && best <= 0.6, `跳板陆端无园路节点（最近 ${best.toFixed(2)} m）`)
  const kinds = g.adjacency[near].map(e => g.edges[e].kind)
  assert.ok(kinds.includes('boardwalk'), `陆端节点缺跳板栈道边：${kinds.join(',')}`)
  assert.ok(kinds.some(k => k !== 'ferry' && k !== 'boardwalk' && k !== 'bridge'), `陆端节点没接上园路（只有 ${kinds.join(',')}）`)
  const pier = findPathNodeByRef('cruisePier', g)
  const gate = findPathNodeByRef('gate', g)
  assert.ok(pier && gate, '缺码头 / 正门节点')
  assert.ok(Math.hypot(pier.x - CP.x, pier.z - CP.z) < 0.6, '码头节点不在栈台中心')
  assert.ok(reachableNodeIds(gate.id, ['ferry'], g).has(pier.id), '不坐渡船走不到游湖码头')
  assert.ok(reachableNodeIds(gate.id, ['ferry'], g).has(near), '不坐渡船走不到跳板陆端')
  const link = cruiseWalkLine()
  assert.equal(link, CRUISE_LINK, '曼佗罗铺装 / 免树带与园路图连接线不同源')
  if (link) {
    assert.ok(Math.hypot(link[0][0] - lx, link[0][1] - lz) < 1e-6, '连接线不从跳板陆端出发')
    for (let i = 1; i < link.length; i++) {
      const [ax, az] = link[i - 1]
      const [bx, bz] = link[i]
      const L = Math.hypot(bx - ax, bz - az)
      for (let s = 0; s <= L + 1e-6; s += 0.5) {
        const x = ax + ((bx - ax) * Math.min(s, L)) / Math.max(L, 1e-9)
        const z = az + ((bz - az) * Math.min(s, L)) / Math.max(L, 1e-9)
        assert.ok(walkable(x, z), `连接线 (${f1(x)}, ${f1(z)}) 不可走`)
      }
    }
    const end = link[link.length - 1]
    const hit = q.nearest(end[0], end[1], 3)
    assert.ok(hit && hit.dist < 0.6, '连接线末端没落在园路上')
  }
  const cruise = MANTUOLUO_SPEC.attractions.find(a => a.id === 'mantuoluo.cruise')
  assert.ok(cruise && cruise.queue.length >= 2, '游湖码头无排队折线（跳板未入图）')
  for (const [x, z] of cruise.queue) assert.ok(walkable(x, z), `码头排队点 (${f1(x)}, ${f1(z)}) 不可走`)
})

test('R1b-6c 渡船：自码头出湖，航点在水上，两端落点可走', () => {
  const q = getPathQuery()
  assert.ok(isWater(MLD_CRUISE_FERRY_OUT[0], MLD_CRUISE_FERRY_OUT[1]), '渡船出湖航点不在水上')
  const ferries = q.graph.edges.filter(e => e.kind === 'ferry' && e.points.some(([x, z]) => Math.hypot(x - CP.x, z - CP.z) < 3))
  assert.ok(ferries.length >= 1, '游湖码头渡船边缺失')
  for (const e of ferries) {
    for (const [x, z] of [e.points[0], e.points[e.points.length - 1]]) assert.ok(walkable(x, z), `渡船端点 (${f1(x)}, ${f1(z)}) 不可走`)
    assert.ok(e.points.some(([x, z]) => isWater(x, z)), '渡船航线没有涉水折点')
  }
})

test('R1b-6c 画舫泊位：放大 ≥ 1.5 倍，整船包围盒落水、不压栈台 / 跳板', () => {
  assert.ok(MLD_CRUISE_BOAT.scale >= 1.5, `画舫放大不足：${MLD_CRUISE_BOAT.scale}`)
  const c = Math.cos(MLD_CRUISE_BOAT.yaw)
  const s = Math.sin(MLD_CRUISE_BOAT.yaw)
  let n = 0
  for (let bx = -MLD_CRUISE_BOAT.hd; bx <= MLD_CRUISE_BOAT.hd + 1e-6; bx += MLD_CRUISE_BOAT.hd / 3) {
    for (let bz = -MLD_CRUISE_BOAT.hw; bz <= MLD_CRUISE_BOAT.hw + 1e-6; bz += 0.5) {
      const x = MLD_CRUISE_BOAT.x + bx * c + bz * s
      const z = MLD_CRUISE_BOAT.z - bx * s + bz * c
      assert.ok(isWater(x, z), `画舫占地 (${f1(x)}, ${f1(z)}) 不在水上（压岸 / 压栈台）`)
      assert.ok(!deckAt(x, z), `画舫占地 (${f1(x)}, ${f1(z)}) 压在栈台 / 跳板上`)
      n++
    }
  }
  assert.ok(n >= 150, `画舫采样过少：${n}`)
  // 船舷离栈台湖侧沿留缝（栈台碰撞矩形半宽 hd + 0.2）
  const [, blz] = mldCruiseToLocal(MLD_CRUISE_BOAT.x, MLD_CRUISE_BOAT.z)
  assert.ok(blz - MLD_CRUISE_BOAT.hd > CP.hd + 0.2, `画舫贴得过近：船舷 lz ${(blz - MLD_CRUISE_BOAT.hd).toFixed(2)}`)
  assert.ok(blz - MLD_CRUISE_BOAT.hd < CP.hd + 1.0, `画舫没靠上码头：船舷 lz ${(blz - MLD_CRUISE_BOAT.hd).toFixed(2)}`)
})

test('R1b-6c 机位 28：站在栈台上 3/4 斜看画舫；吊臂 5.5 m 不进画舫、船心在镜头前方 ±35° 内、瞄向朝湖；1–27 原样', () => {
  assert.equal(MLD_SHOTS_PROBE_28.length, 29)
  const s = MLD_SHOTS_LANDS_6B[5]
  assert.equal(MLD_SHOTS_PROBE_28[27], s)
  assert.ok(walkable(s.x, s.z), `机位 28 (${f1(s.x)}, ${f1(s.z)}) 不可走`)
  const [plx, plz] = mldCruiseToLocal(s.x, s.z)
  assert.ok(Math.abs(plx) <= CP.hw && Math.abs(plz) <= CP.hd, `机位 28 不在栈台上（局部 ${f1(plx)}, ${f1(plz)}）`)
  assert.ok(Math.abs(s.boom - 5.5) < 1e-9, `吊臂 ${s.boom}`)
  const [bx, bz] = boomPoint(s)
  assert.ok(!inBoat(bx, bz, 0.3), `吊臂点 (${f1(bx)}, ${f1(bz)}) 伸进画舫`)
  assert.ok(!inBoat(s.x, s.z, 0.3), '机位 28 站进画舫')
  // 画舫是画面主体：船心在镜头前方，偏离瞄向 ≤ 35°（横向半视场约 45°）
  const fx = -Math.sin(s.yaw)
  const fz = -Math.cos(s.yaw)
  const vx = MLD_CRUISE_BOAT.x - bx
  const vz = MLD_CRUISE_BOAT.z - bz
  const cosB = (fx * vx + fz * vz) / Math.hypot(vx, vz)
  assert.ok(cosB > Math.cos((35 * Math.PI) / 180), `画舫偏离瞄向 ${((Math.acos(cosB) * 180) / Math.PI).toFixed(1)}°`)
  // 瞄向朝湖（码头局部 +z 分量 > 0.5），背景是湖面而不是岸上
  const [ax, az] = mldCruiseToLocal(s.x + fx, s.z + fz)
  assert.ok(az - plz > 0.5, `瞄向没朝湖：局部方向 (${f1(ax - plx)}, ${f1(az - plz)})`)
})

test('R1b-6c 卡丁车：中心线闭合、全程在场内且绕开内场草岛；4 车绕圈有位移 / 漂移 / 侧倾、互不重叠、不撞候发车', () => {
  const kt = MLD_SITES.kart
  const tr = kartTrack()
  assert.ok(tr.n >= 100 && tr.length > 60 && tr.length < 110, `赛道长 ${tr.length.toFixed(1)} m`)
  assert.ok(Math.hypot(tr.x[0] - tr.x[tr.n - 1], tr.z[0] - tr.z[tr.n - 1]) <= tr.step * 1.5, '中心线未闭合')
  for (let i = 0; i < tr.n; i++) {
    const x = tr.x[i]
    const z = tr.z[i]
    assert.ok(Math.abs(x) <= kt.hw - 1.2 && Math.abs(z) <= kt.hd - 1.2, `中心线 (${f1(x)}, ${f1(z)}) 出场`)
    assert.ok(Math.abs(x) > KART_INFIELD_HW + 0.8 || Math.abs(z) > KART_INFIELD_HD + 0.8, `中心线 (${f1(x)}, ${f1(z)}) 压内场草岛`)
  }
  const p = { x: 0, z: 0, yaw: 0, roll: 0 }
  let maxDrift = 0
  let maxRoll = 0
  let minGap = Infinity
  let minWait = Infinity
  for (let t = 0; t <= 24; t += 0.1) {
    const at = []
    for (let i = 0; i < KART_RACERS; i++) {
      kartPose(i, t, p)
      assert.ok(Math.abs(p.x) <= kt.hw - 0.8 && Math.abs(p.z) <= kt.hd - 0.8, `车 ${i} t=${f1(t)} (${f1(p.x)}, ${f1(p.z)}) 出场`)
      assert.ok(Math.abs(p.x) > KART_INFIELD_HW + 0.3 || Math.abs(p.z) > KART_INFIELD_HD + 0.3, `车 ${i} t=${f1(t)} 冲上草岛`)
      // 甩尾角 = 车身朝向 − 行进切向（取差分）
      const q = kartPose(i, t + 0.05, { x: 0, z: 0, yaw: 0, roll: 0 })
      const head = Math.atan2(q.x - p.x, q.z - p.z)
      maxDrift = Math.max(maxDrift, Math.abs(Math.atan2(Math.sin(p.yaw - head), Math.cos(p.yaw - head))))
      maxRoll = Math.max(maxRoll, Math.abs(p.roll))
      at.push([p.x, p.z])
      minWait = Math.min(minWait, Math.hypot(p.x - KART_WAIT.x, p.z - KART_WAIT.z))
    }
    for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) minGap = Math.min(minGap, Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]))
  }
  assert.ok(maxDrift >= 0.2, `漂移甩尾不明显：${maxDrift.toFixed(3)} rad`)
  assert.ok(maxRoll >= 0.06, `侧倾不明显：${maxRoll.toFixed(3)} rad`)
  assert.ok(minGap >= 3, `绕圈车互相重叠：最近 ${minGap.toFixed(2)} m`)
  assert.ok(minWait >= 1.6, `绕圈车擦到候发车：最近 ${minWait.toFixed(2)} m`)
  // 两帧有位移（宿主截两帧比对）
  const a = kartPose(0, 3, { x: 0, z: 0, yaw: 0, roll: 0 })
  const b = kartPose(0, 3.5, { x: 0, z: 0, yaw: 0, roll: 0 })
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 2, '0.5 s 内卡丁车几乎没动')
  // 候发车在龙门下进场道、北墙口内
  assert.ok(Math.abs(KART_WAIT.x) < 4 - 0.7 && Math.abs(KART_WAIT.z + kt.hd) < 1.2, `候发车 (${KART_WAIT.x}, ${KART_WAIT.z}) 不在龙门下`)
})
