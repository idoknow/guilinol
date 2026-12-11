// R1b-6 收尾 · 南太平洋设备补全：破浪过山车中心线（纯数据）—— 闭合、坡顶对视廊、低段不压园路、8 字交叉净空、让开蹦极与邻区。
import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { isWater } from '../../collision.ts'
import { MLD_SITES } from '../../contract.ts'
import { PLAN_VISTAS } from '../plan/anchors.ts'
import { COASTER_LOOP, COASTER_PTS, COASTER_STATION_X, COASTER_STATION_Y, COASTER_STATION_Z } from './pacific/coaster-course.ts'
import { pathClearance } from './placing.ts'

const N = 1200
const curve = new THREE.CatmullRomCurve3(COASTER_PTS.map(p => new THREE.Vector3(p[0], p[1], p[2])), true, 'centripetal')
const P = Array.from({ length: N }, (_, i) => curve.getPoint(i / N))
const S = [0]
for (let i = 1; i <= N; i++) S.push(S[i - 1] + P[i % N].distanceTo(P[i - 1]))
const LEN = S[N]
/** 垂直回环区（竖直段免坡度上限；环底入 / 出环两股并排 = 回环本身的侧移，不算 8 字交叉）。 */
const LP = COASTER_LOOP
const inLoopZone = p => {
  const d = (p.x - LP.at[0]) * LP.dir[0] + (p.z - LP.at[2]) * LP.dir[1]
  const w = (p.x - LP.at[0]) * -LP.dir[1] + (p.z - LP.at[2]) * LP.dir[0]
  return d > -0.5 && d < LP.A + LP.B * Math.PI + 0.5 && Math.abs(Math.abs(w) - LP.drift / 2) < LP.drift / 2 + 0.8
}
const crest = P.reduce((b, p) => (p.y > b.y ? p : b), P[0])

test('R1b-6d 过山车：闭合中心线 200–300 m，坡顶轨面 30–33 m、在入园视廊 lakeshore-coaster 方位容差内', () => {
  assert.ok(LEN > 200 && LEN < 300, `全长 ${LEN.toFixed(1)} m`)
  assert.ok(crest.y >= 30 && crest.y <= 33, `坡顶 ${crest.y.toFixed(1)} m`)
  const v = PLAN_VISTAS.find(v => v.id === 'lakeshore-coaster')
  assert.ok(v, '视廊在表')
  const brg = (Math.atan2(crest.x - v.from[0], -(crest.z - v.from[1])) * 180) / Math.PI
  assert.ok(Math.abs(((brg - v.bearingDeg + 540) % 360) - 180) <= v.bearingTolDeg, `坡顶方位 ${brg.toFixed(1)}° vs ${v.bearingDeg}±${v.bearingTolDeg}`)
  assert.ok(Math.hypot(crest.x - v.at[0], crest.z - v.at[1]) < 3, `视廊瞄点离坡顶 ${Math.hypot(crest.x - v.at[0], crest.z - v.at[1]).toFixed(1)} m`)
})

test('R1b-6d 过山车：轨面 < 3.6 m 的段不压园路（离路缘 ≥ 1.2 m）；坡度 ≤ 70°（垂直回环除外）', () => {
  for (let i = 0; i < N; i += 2) {
    const p = P[i]
    if (p.y < 3.6) assert.ok(pathClearance(p.x, p.z) >= 1.2, `低段压路 (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) y ${p.y.toFixed(1)}`)
    const a = P[(i - 4 + N) % N]
    const c = P[(i + 4) % N]
    const deg = (Math.atan2(Math.abs(c.y - a.y), Math.hypot(c.x - a.x, c.z - a.z)) * 180) / Math.PI
    if (inLoopZone(p)) continue
    assert.ok(deg <= 70, `坡度 ${deg.toFixed(1)}° @ (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`)
  }
})

test('R1b-6d 过山车：8 字交叉处上下轨面净空 ≥ 3.8 m（水平 < 3 m 且弧长相隔 > 20 m 的点对，回环自身除外）', () => {
  let min = Infinity
  for (let i = 0; i < N; i += 2) {
    for (let j = i + 40; j < N; j += 2) {
      const ds = Math.min(S[j] - S[i], LEN - (S[j] - S[i]))
      if (ds < 20 || Math.hypot(P[i].x - P[j].x, P[i].z - P[j].z) >= 3) continue
      if (inLoopZone(P[i]) && inLoopZone(P[j])) continue
      min = Math.min(min, Math.abs(P[i].y - P[j].y))
    }
  }
  assert.ok(min >= 3.8, `交叉净空 ${min.toFixed(2)} m`)
})

test('R1b-6d 过山车：让开蹦极吊点 / 回收艇浮标圈（x ≥ 121）、镭射池、冲浪池；站台直段落在站房内', () => {
  for (const p of P) assert.ok(p.x >= 121, `越过蹦极禁航圈 (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`)
  for (const id of ['laserPool', 'surfPool', 'surfRock', 'surfStation', 'bungee', 'islandHall', 'carousel']) {
    const s = MLD_SITES[id]
    const r = s.r ?? Math.hypot(s.hw, s.hd)
    for (const p of P) assert.ok(Math.hypot(p.x - s.x, p.z - s.z) > r + 1.5, `${id} 太近 (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`)
  }
  const st = MLD_SITES.coasterStation
  assert.ok(Math.abs(COASTER_STATION_Z - st.z) < st.hd, '站台轨在站房进深内')
  for (const x of COASTER_STATION_X) assert.ok(Math.abs(x - st.x) <= st.hw, `站台端点 x ${x} 在站房内`)
  const onStation = P.filter(p => Math.abs(p.z - COASTER_STATION_Z) < 0.05 && p.x > COASTER_STATION_X[0] + 1 && p.x < COASTER_STATION_X[1] - 1)
  assert.ok(onStation.length > 10 && onStation.every(p => Math.abs(p.y - COASTER_STATION_Y) < 0.05), '站台直段平、轨面高 = COASTER_STATION_Y')
  // 首降坡底与湖心低掠贴水面（「破浪」）
  const low = P.filter(p => isWater(p.x, p.z) && p.y < 2)
  assert.ok(low.length >= 10, `贴水面段 ${low.length} 个采样`)
})
