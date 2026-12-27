// IDOK-1212 — osmanthus bus-stop decoration: pure data/algorithm unit tests.
// No world pack, no browser: real bus-stops.json + synthetic geometry only.
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import * as THREE from 'three'
import {
  parseBusStops,
  shelterFeet,
  shelterOutline,
  stopSolids,
  blockedAt,
  shelterDimsOf,
  toWorld,
  SHELTER_DEPTH,
  SHELTER_FRONT,
  SHELTER_BACK,
  SHELTER_OFFSET,
  COLUMN_HALF_SPAN,
  BACK_COLUMN_Z,
  FRONT_COLUMN_Z,
  BENCH_LENGTH,
  BENCH_DEPTH,
  BENCH_BACK,
  END_PANEL_DEPTH,
  SHELTER_EAVE,
  ROOF_PITCH,
  ROOF_THICK,
  ROOF_OVERHANG,
  BACK_COLUMN,
} from '../web/src/traffic/bus-stop-layout.ts'
import {
  FIXED_OSMANTHUS_STOPS,
  FIXED_SHELTER_CUTOUTS,
  FIXED_MATCH_RADIUS,
  CUTOUT_ALONG_MARGIN,
  CUTOUT_HALF_OUT,
  matchFixedOsmanthusSpec,
  classifyOsmanthusTier,
  osmanthusGroupKey,
  hashStopRoll,
  TIER_WEIGHTS,
  resolveOsmanthusConfig,
  evaluateOsmanthusStop,
  OSMANTHUS_VERIFY_SEED,
  clipSegmentAroundFixedShelterBays,
  collectShelterBayCutoutsOnChain,
  hitsFixedShelterBay,
  isShizijieWestSplitNote,
} from '../web/src/traffic/bus-stop-osmanthus.ts'
import {createOsmanthusSystem} from '../web/src/traffic/bus-stop-osmanthus-mesh.ts'
import {UV_LIGHTBOX} from '../web/src/traffic/bus-stop-osmanthus-atlas.ts'
import {shelterZone, zoneContains, ShelterClearance} from '../web/src/traffic/bus-shelter-clearance.ts'
import {emitRoadDividers} from '../web/src/road-divider-profiles.ts'
import {buildRoadBarriers} from '../web/src/road-barriers.ts'
import {traceDividerChains} from '../web/src/median-rails.ts'
import {simRandom} from '../web/src/sim/random.ts'

const DATA = JSON.parse(readFileSync(new URL('../public/street-furniture/bus-stops.json', import.meta.url), 'utf8'))
const PARSED = parseBusStops(DATA)
const BY_ID = new Map(PARSED.stops.map(s => [s.id, s]))
// 十字街(解放西路) 的两块牌子：按名字+坐标找，不写死行号（补立站牌重排时行号会变）。
const WEST_SPLIT = PARSED.stops.filter(
  s =>
    s.name === '十字街(解放西路)' &&
    [
      [-1002.08, -208.37],
      [-1006.5, -180.35],
    ].some(([x, z]) => Math.abs(s.x - x) < 0.01 && Math.abs(s.z - z) < 0.01),
)

const FIXED_SHELTER_IDS = [0, 1, 72, 76, 77, 78, 81, 84, 137, 139]
const FIXED_POLE_IDS = [144, 145]
const COMPACT_IDS = [72, 76, 77, 78, 81, 84, 137, 139]

const PALETTE = {
  railing: new THREE.Color(0xd9d5ca),
  stoneLight: new THREE.Color(0xa6a39a),
  stoneMid: new THREE.Color(0x8c8981),
  bannerRed: new THREE.Color(0xc23b33),
  hedge: new THREE.Color(0x486544),
  iron: new THREE.Color(0x42624e),
}

// ——— (a) real-file fixed stations ———

test('the 12 fixed rows are recognised, active under any seed, with exact shelter dims', () => {
  const cfg = resolveOsmanthusConfig({search: '?osmanthusSeed=7'})
  for (const spec of FIXED_OSMANTHUS_STOPS) {
    const stop = BY_ID.get(spec.row)
    assert.ok(stop, `row ${spec.row} present`)
    assert.ok(stop.osmanthusFixed, `row ${spec.row} matched a fixed spec`)
    assert.equal(stop.osmanthusFixed.station, spec.station)
    const ev = evaluateOsmanthusStop(stop, cfg)
    assert.equal(ev.tier, 'fixed')
    assert.equal(ev.weight, 1)
    assert.equal(ev.active, true, `fixed row ${spec.row} always active`)
    assert.equal(ev.kind, spec.mode)
    assert.equal(ev.standeeAllowed, spec.standeeAllowed)
  }
  // The 10 fixed shelter rows carry shelter=true and the exact per-stop dimensions.
  for (const id of FIXED_SHELTER_IDS) {
    const stop = BY_ID.get(id),
      spec = FIXED_OSMANTHUS_STOPS.find(s => s.row === id)
    assert.equal(stop.shelter, true, `row ${id} shelter`)
    assert.equal(stop.side, spec.side)
    assert.equal(stop.shelterLength, spec.length)
    assert.equal(stop.shelterDepth, spec.depth)
    assert.equal(stop.shelterFront, spec.front)
    assert.equal(stop.shelterOffset, spec.offset)
    assert.equal(stop.shelterCompact, spec.depth < SHELTER_DEPTH)
    const dims = shelterDimsOf(stop)
    assert.equal(dims.length, spec.length)
    assert.equal(dims.depth, spec.depth)
    assert.equal(dims.front, spec.front)
    assert.equal(dims.back, spec.front - spec.depth)
    assert.equal(dims.offset, spec.offset)
    // Outline spans exactly length × depth, centred side × offset along t.
    const outline = shelterOutline(stop)
    const alongs = outline.map(f => f.along),
      outs = outline.map(f => f.out)
    assert.ok(Math.abs(Math.max(...alongs) - Math.min(...alongs) - spec.length) < 1e-9)
    assert.ok(Math.abs(Math.max(...outs) - Math.min(...outs) - spec.depth) < 1e-9)
    assert.ok(Math.abs((Math.max(...alongs) + Math.min(...alongs)) / 2 - spec.side * spec.offset) < 1e-9)
    assert.ok(Math.abs(Math.max(...outs) - spec.front) < 1e-9)
  }
  // 144/145 stay poles under the guilin_station canopy.
  for (const id of FIXED_POLE_IDS) {
    const stop = BY_ID.get(id)
    assert.equal(stop.shelter, false)
    assert.equal(evaluateOsmanthusStop(stop, cfg).kind, 'pole')
    assert.equal(stop.shelterLength, undefined)
  }
  // Exactly the 10 fixed shelter rows are the compact/standard fixed shelters; no other row gained dims.
  const withDims = PARSED.stops
    .filter(s => s.shelterLength !== undefined)
    .map(s => s.id)
    .sort((a, b) => a - b)
  assert.deepEqual(
    withDims,
    [...FIXED_SHELTER_IDS].sort((a, b) => a - b),
  )
})

test('fixed matching is coordinate + name bound and never hits synthetic rows', () => {
  assert.equal(matchFixedOsmanthusSpec({x: 0, z: 0, name: '七星公园'}), null)
  assert.equal(matchFixedOsmanthusSpec({x: -824.5, z: -456.17, name: '测试站'}), null)
  // Right name, wrong place (> 3 m) does not match.
  assert.equal(matchFixedOsmanthusSpec({x: -824.5 + FIXED_MATCH_RADIUS + 0.5, z: -456.17, name: '乐群路口'}), null)
  // Within tolerance + main name (bracketed sub-name ignored) matches.
  const m = matchFixedOsmanthusSpec({x: -824.5 + 2, z: -456.17, name: '乐群路口(某口)'})
  assert.ok(m && m.row === 72)
})

test('Shizijie west split: 解放西路两块牌子在排除区外，解放东路四块在区内', () => {
  assert.ok(isShizijieWestSplitNote('十字街(解放西路)', -1002.08, -208.37))
  assert.ok(isShizijieWestSplitNote('十字街(解放西路)', -1006.5, -180.35))
  assert.ok(WEST_SPLIT.length === 2, 'west split stops kept')
  assert.equal(isShizijieWestSplitNote('十字街(解放东路)', -770.71, -128.1), false)
  for (const key of ['-770.71,-128.10', '-769.84,-149.35', '-746.23,-144.60', '-753.36,-122.86']) {
    assert.ok(PARSED.excluded.includes(key), `${key} excluded by the landmark precinct`)
  }
})

// ——— (b) multi-seed tier statistics ———

test('tier activation rates concentrate in target bands across many seeds', () => {
  const groups = {high: [], medium: [], low: []}
  const seen = {high: new Set(), medium: new Set(), low: new Set()}
  for (const stop of PARSED.stops) {
    const tier = classifyOsmanthusTier(stop)
    if (tier === 'fixed') continue
    const key = osmanthusGroupKey(stop)
    if (!seen[tier].has(key)) {
      seen[tier].add(key)
      groups[tier].push(key)
    }
  }
  assert.ok(
    groups.high.length >= 20 && groups.medium.length >= 30 && groups.low.length >= 60,
    'enough independent groups',
  )
  const N = 120
  const sum = {high: 0, medium: 0, low: 0}
  let ordered = 0
  for (let seed = 1; seed <= N; seed++) {
    const rate = {}
    for (const tier of ['high', 'medium', 'low']) {
      let active = 0
      for (const key of groups[tier]) if (hashStopRoll(seed, key) < TIER_WEIGHTS[tier]) active++
      rate[tier] = active / groups[tier].length
      sum[tier] += rate[tier]
    }
    if (rate.high > rate.medium && rate.medium > rate.low) ordered++
  }
  const mean = {high: sum.high / N, medium: sum.medium / N, low: sum.low / N}
  assert.ok(mean.high >= 0.4 && mean.high <= 0.55, `high mean ${mean.high}`)
  assert.ok(mean.medium >= 0.18 && mean.medium <= 0.25, `medium mean ${mean.medium}`)
  assert.ok(mean.low >= 0.06 && mean.low <= 0.1, `low mean ${mean.low}`)
  assert.ok(mean.high > mean.medium && mean.medium > mean.low, 'high > medium > low')
  assert.ok(ordered / N >= 0.9, `per-seed ordering holds ${ordered}/${N}`)
})

// ——— (c) determinism, pairing, overrides, simRandom untouched ———

test('rolls are deterministic and same-name platforms sync; unnamed stops roll on their key', () => {
  const a = hashStopRoll(123, 'station:乐群路口'),
    b = hashStopRoll(123, 'station:乐群路口')
  assert.equal(a, b)
  assert.ok(a >= 0 && a < 1)
  assert.notEqual(hashStopRoll(123, 'station:乐群路口'), hashStopRoll(124, 'station:乐群路口'))
  // 十字街(解放西路) 的两块牌子共用主名 十字街 → 各种子下装扮同步激活。
  const [s228, s277] = WEST_SPLIT
  assert.equal(osmanthusGroupKey(s228), osmanthusGroupKey(s277))
  for (let seed = 1; seed <= 40; seed++) {
    const cfg = resolveOsmanthusConfig({search: `?osmanthusSeed=${seed}`})
    assert.equal(evaluateOsmanthusStop(s228, cfg).active, evaluateOsmanthusStop(s277, cfg).active)
  }
  // Unnamed stops use stop:<key>, so two unnamed stops generally differ.
  const unnamed = PARSED.stops.filter(s => !s.name)
  assert.ok(unnamed.length >= 2)
  assert.ok(osmanthusGroupKey(unnamed[0]).startsWith('stop:'))
  assert.notEqual(osmanthusGroupKey(unnamed[0]), osmanthusGroupKey(unnamed[1]))
})

test('evaluateOsmanthusStop is reproducible for a fixed seed across the whole file', () => {
  const cfg = resolveOsmanthusConfig({search: '?osmanthusSeed=2026'})
  const first = PARSED.stops.map(s => evaluateOsmanthusStop(s, cfg).active)
  const second = PARSED.stops.map(s => evaluateOsmanthusStop(s, cfg).active)
  assert.deepEqual(first, second)
})

test('URL overrides: all / off / osmanthusSeed / replay / perfSeed / verify', () => {
  const stop = BY_ID.get(228) // high tier, non-fixed
  for (const flag of ['all', '1', 'force', 'true']) {
    const cfg = resolveOsmanthusConfig({search: `?osmanthus=${flag}`})
    assert.equal(cfg.mode, 'all')
    assert.equal(evaluateOsmanthusStop(stop, cfg).active, true)
  }
  for (const flag of ['off', '0', 'false']) {
    const cfg = resolveOsmanthusConfig({search: `?osmanthus=${flag}`})
    assert.equal(cfg.mode, 'off')
    // off suppresses even fixed stations.
    assert.equal(evaluateOsmanthusStop(BY_ID.get(72), cfg).active, false)
    assert.equal(evaluateOsmanthusStop(stop, cfg).active, false)
  }
  assert.equal(resolveOsmanthusConfig({search: '?osmanthusSeed=42'}).seed, 42)
  assert.equal(resolveOsmanthusConfig({search: '?osmanthusSeed=-7'}).seed, -7 >>> 0)
  assert.equal(typeof resolveOsmanthusConfig({search: '?osmanthusSeed=hello'}).seed, 'number')
  // replay uses the recorded sim seed; explicit osmanthusSeed wins over everything.
  assert.equal(resolveOsmanthusConfig({search: '?replay=abc', simSeed: 777}).seed, 777)
  assert.equal(resolveOsmanthusConfig({search: '?replay=abc&osmanthusSeed=9', simSeed: 777}).seed, 9)
  assert.equal(resolveOsmanthusConfig({search: '?replay=abc&perfSeed=42', simSeed: 777}).seed, 777)
  assert.equal(resolveOsmanthusConfig({search: '?perfSeed=42'}).seed, 42)
  assert.equal(resolveOsmanthusConfig({search: '?perfSeed=42&osmanthusSeed=9'}).seed, 9)
  assert.equal(resolveOsmanthusConfig({search: '?verify=1'}).seed, OSMANTHUS_VERIFY_SEED)
  assert.equal(resolveOsmanthusConfig({search: '?verify=1&perfSeed=42'}).seed, 42)
  // Default play: local date + session nonce, deterministic for given inputs.
  const nowMs = Date.UTC(2026, 11, 7, 12, 0, 0)
  const d1 = resolveOsmanthusConfig({nowMs, sessionNonce: 5})
  const d2 = resolveOsmanthusConfig({nowMs, sessionNonce: 5})
  const d3 = resolveOsmanthusConfig({nowMs, sessionNonce: 6})
  assert.equal(d1.seed, d2.seed)
  assert.notEqual(d1.seed, d3.seed)
  assert.equal(d1.mode, 'auto')
})

test('osmanthus rolls never touch simRandom draw counts or seed', () => {
  const snapshot = simRandom.snapshot()
  simRandom.reseed(0x1234)
  simRandom.stream('traffic')()
  simRandom.stream('crowd')()
  const before = simRandom.draws()
  const seedBefore = simRandom.seed
  const cfg = resolveOsmanthusConfig({search: '?osmanthusSeed=5'})
  for (const stop of PARSED.stops) evaluateOsmanthusStop(stop, cfg)
  for (let seed = 1; seed <= 50; seed++) hashStopRoll(seed, 'station:十字街')
  assert.deepEqual(simRandom.draws(), before)
  assert.equal(simRandom.seed, seedBefore)
  simRandom.restore(snapshot)
})

// ——— (d) compact solids, feet, outline, e-bike clearance ———

function compactStop(side, length, offset) {
  const yaw = 0.3,
    nx = Math.sin(yaw),
    nz = Math.cos(yaw)
  return {
    id: 0,
    key: 'compact',
    x: 100,
    z: 200,
    yaw,
    shelter: true,
    side,
    name: '测试紧凑',
    en: '',
    tx: nz,
    tz: -nx,
    nx,
    nz,
    shelterLength: length,
    shelterDepth: 1.1,
    shelterFront: -0.15,
    shelterOffset: offset,
    shelterCompact: true,
  }
}

test('standard stop geometry is unchanged (backward compatible constants)', () => {
  const stop = {side: 1}
  assert.deepEqual(shelterFeet(stop), [
    {along: SHELTER_OFFSET - COLUMN_HALF_SPAN, out: BACK_COLUMN_Z},
    {along: SHELTER_OFFSET + COLUMN_HALF_SPAN, out: BACK_COLUMN_Z},
    {along: SHELTER_OFFSET + COLUMN_HALF_SPAN, out: FRONT_COLUMN_Z},
    {along: SHELTER_OFFSET - COLUMN_HALF_SPAN, out: FRONT_COLUMN_Z},
  ])
  const outline = shelterOutline(stop)
  assert.ok(Math.abs(outline[0].out - SHELTER_BACK) < 1e-9)
  assert.ok(Math.abs(outline[2].out - SHELTER_FRONT) < 1e-9)
  const solids = stopSolids({side: 1, shelter: true})
  const bench = solids.find(s => s.part === 'bench')
  assert.ok(Math.abs(bench.halfAlong - BENCH_LENGTH / 2) < 1e-9)
  assert.ok(Math.abs(bench.halfOut - BENCH_DEPTH / 2) < 1e-9)
  assert.ok(Math.abs(bench.out - (BENCH_BACK + BENCH_DEPTH / 2)) < 1e-9)
  const end = solids.find(s => s.part === 'end')
  assert.ok(Math.abs(end.halfOut - END_PANEL_DEPTH / 2) < 1e-9)
})

test('compact 3.2 / 3.8 / 4.2 × 1.10 shelters: feet inside outline, front open, bench/back solid', () => {
  for (const [length, offset] of [
    [3.2, 2.1],
    [3.8, 2.4],
    [4.2, 2.6],
  ]) {
    for (const side of [1, -1]) {
      const stop = compactStop(side, length, offset)
      const dims = shelterDimsOf(stop)
      const feet = shelterFeet(stop),
        outline = shelterOutline(stop),
        solids = stopSolids(stop)
      const span = length / 2 - 0.1
      const centre = side * offset
      const near = centre - side * span,
        far = centre + side * span
      // Feet at centre ∓ side·(length/2 − 0.1), back +0.07 / front −0.06.
      assert.ok(Math.abs(feet[0].along - near) < 1e-9 && Math.abs(feet[1].along - far) < 1e-9)
      assert.ok(Math.abs(feet[0].out - (dims.back + 0.07)) < 1e-9)
      assert.ok(Math.abs(feet[2].out - (dims.front - 0.06)) < 1e-9)
      // Every foot lies inside the plan outline.
      const aMin = Math.min(...outline.map(f => f.along)),
        aMax = Math.max(...outline.map(f => f.along))
      for (const foot of feet) {
        assert.ok(foot.along >= aMin - 1e-9 && foot.along <= aMax + 1e-9)
        assert.ok(foot.out >= dims.back - 1e-9 && foot.out <= dims.front + 1e-9)
      }
      // Front between the columns stays open for a 0.25 m walker; bench/back/end are solid.
      const benchDepth = (BENCH_DEPTH * dims.depth) / SHELTER_DEPTH
      const benchFrontEdge = dims.back + 0.07 + 0.03 + 0.01 + benchDepth
      const alongLo = Math.min(near, far) + 0.35,
        alongHi = Math.max(near, far) - 0.35
      let openSamples = 0
      for (let along = alongLo; along <= alongHi; along += 0.2) {
        for (let out = benchFrontEdge + 0.26; out <= dims.front + 0.5; out += 0.1) {
          assert.equal(
            blockedAt(solids.slice(1), along, out, 0.25),
            false,
            `front open at ${along},${out} (L${length} side${side})`,
          )
          openSamples++
        }
      }
      assert.ok(openSamples > 0)
      // Bench centre is blocked.
      const bench = solids.find(s => s.part === 'bench')
      assert.equal(blockedAt(solids.slice(1), bench.along, bench.out, 0), true)
      assert.equal(solids.length, 6)
    }
  }
})

test('e-bike clearance zone matches the compact outline (corners inside, centre blocked)', () => {
  for (const [length, offset] of [
    [3.2, 2.1],
    [3.8, 2.4],
    [4.2, 2.6],
  ]) {
    for (const side of [1, -1]) {
      const stop = compactStop(side, length, offset)
      const zone = shelterZone(stop)
      assert.ok(Math.abs(zone.halfAlong - (length / 2 + 0.9)) < 1e-9)
      assert.ok(Math.abs(zone.halfOut - (1.1 / 2 + 0.9)) < 1e-9)
      const target = {x: 0, z: 0}
      for (const corner of shelterOutline(stop)) {
        toWorld(stop, corner.along, corner.out, target)
        assert.ok(zoneContains(zone, target.x, target.z), 'outline corner inside clearance zone')
      }
      toWorld(stop, side * offset, (shelterDimsOf(stop).back + shelterDimsOf(stop).front) / 2, target)
      const clearance = new ShelterClearance([stop])
      assert.ok(clearance.blocks(target.x, target.z), 'shelter centre blocked for e-bikes')
    }
  }
})

// ——— (e) divider & barrier cutout avoidance ———

test('FIXED_SHELTER_CUTOUTS covers exactly the 8 compact fixed shelters', () => {
  assert.deepEqual(
    FIXED_SHELTER_CUTOUTS.map(c => c.row).sort((a, b) => a - b),
    [...COMPACT_IDS].sort((a, b) => a - b),
  )
  for (const c of FIXED_SHELTER_CUTOUTS) {
    const spec = FIXED_OSMANTHUS_STOPS.find(s => s.row === c.row)
    assert.ok(Math.abs(c.halfAlong - (spec.length / 2 + CUTOUT_ALONG_MARGIN)) < 1e-9)
    assert.equal(c.halfOut, CUTOUT_HALF_OUT)
    assert.ok(Math.abs(c.tx * c.tx + c.tz * c.tz - 1) < 1e-9)
    assert.ok(Math.abs(c.tx * c.nx + c.tz * c.nz) < 1e-9)
  }
  assert.ok(hitsFixedShelterBay(FIXED_SHELTER_CUTOUTS[0].x, FIXED_SHELTER_CUTOUTS[0].z, 0.2, 1, 0))
  assert.equal(hitsFixedShelterBay(FIXED_SHELTER_CUTOUTS[0].x + 50, FIXED_SHELTER_CUTOUTS[0].z + 50, 0.2, 1, 0), false)
})

test('clipSegmentAroundFixedShelterBays removes exactly the bay interval', () => {
  const c = FIXED_SHELTER_CUTOUTS.find(c => c.row === 81) // halfAlong 2.7
  const ox = Math.floor(c.x / 256) * 256,
    oz = Math.floor(c.z / 256) * 256
  // A 28 m segment along the bay tangent, centred on the bay, in local coords.
  const ax = c.x - c.tx * 14 - ox,
    az = c.z - c.tz * 14 - oz
  const bx = c.x + c.tx * 14 - ox,
    bz = c.z + c.tz * 14 - oz
  const pieces = clipSegmentAroundFixedShelterBays(ax, az, bx, bz, ox, oz)
  assert.equal(pieces.length, 2)
  // Project each piece back onto the bay tangent; none may enter (-halfAlong, halfAlong).
  for (const [sx, sz, ex, ez] of pieces) {
    for (const t of [0, 0.5, 1]) {
      const wx = ox + sx + (ex - sx) * t,
        wz = oz + sz + (ez - sz) * t
      const a = (wx - c.x) * c.tx + (wz - c.z) * c.tz
      assert.ok(Math.abs(a) >= c.halfAlong - 1e-6, `piece enters bay at a=${a}`)
    }
  }
  // A segment far from any bay is returned unchanged.
  const far = clipSegmentAroundFixedShelterBays(10, 10, 20, 10, 0, 0)
  assert.deepEqual(far, [[10, 10, 20, 10]])
})

test('collectShelterBayCutoutsOnChain projects the bay onto chain chainage', () => {
  const c = FIXED_SHELTER_CUTOUTS.find(c => c.row === 72)
  const ox = Math.floor(c.x / 256) * 256,
    oz = Math.floor(c.z / 256) * 256
  const segments = []
  for (let s = -12; s <= 12; s += 4) {
    const wx = c.x + c.tx * s,
      wz = c.z + c.tz * s
    segments.push({
      group: 'hedge_curb:1',
      rawKind: 5,
      sideSign: 1,
      banner: false,
      startX: wx - c.tx * 2 - ox,
      startZ: wz - c.tz * 2 - oz,
      endX: wx + c.tx * 2 - ox,
      endZ: wz + c.tz * 2 - oz,
      exact: false,
    })
  }
  const chains = traceDividerChains(segments)
  assert.equal(chains.length, 1)
  const chain = chains[0]
  const intervals = collectShelterBayCutoutsOnChain(chain, [ox, oz])
  assert.equal(intervals.length, 1)
  // The bay centre sits at chainage 14 m (segment spans -14..14); interval ≈ [14 − halfAlong, 14 + halfAlong].
  const mid = (intervals[0].s0 + intervals[0].s1) / 2
  assert.ok(Math.abs(mid - 14) < 0.3, `bay mid chainage ${mid}`)
  assert.ok(Math.abs(intervals[0].s1 - intervals[0].s0 - 2 * c.halfAlong) < 0.3)
})

function bayDecor(c) {
  const ox = Math.floor(c.x / 256) * 256,
    oz = Math.floor(c.z / 256) * 256
  const h = Math.atan2(c.tz, c.tx)
  const decor = []
  for (let s = -12; s <= 12; s += 4) {
    const wx = c.x + c.tx * s,
      wz = c.z + c.tz * s
    decor.push([5, Math.round((wx - ox) * 10), Math.round((wz - oz) * 10), Math.round(h * 100), 40])
  }
  return {decor, ox, oz}
}

test('emitRoadDividers leaves every fixed shelter bay unobstructed', () => {
  for (const c of FIXED_SHELTER_CUTOUTS) {
    const {decor, ox, oz} = bayDecor(c)
    const boxes = []
    emitRoadDividers(
      decor,
      [],
      () => false,
      () => 150,
      [ox, oz],
      (x, y, z, w, h, d, yaw, tint) => boxes.push({x, y, z, w, h, d, yaw, hex: tint?.getHex?.()}),
      PALETTE,
    )
    assert.ok(boxes.length > 0, `row ${c.row}: divider chain still emitted`)
    // No box centre may sit inside the bay (shrunk 2 cm to allow boundary end-caps).
    for (const b of boxes) {
      const dx = ox + b.x - c.x,
        dz = oz + b.z - c.z
      const a = Math.abs(dx * c.tx + dz * c.tz),
        out = Math.abs(dx * c.nx + dz * c.nz)
      assert.ok(
        !(a < c.halfAlong - 0.02 && out < c.halfOut - 0.02),
        `row ${c.row}: box centre inside bay (a=${a.toFixed(2)}, out=${out.toFixed(2)}, w=${b.w})`,
      )
    }
  }
})

test('buildRoadBarriers drops verge collision fragments overlapping the fixed shelter bays', () => {
  for (const c of FIXED_SHELTER_CUTOUTS) {
    const {decor, ox, oz} = bayDecor(c)
    const barriers = buildRoadBarriers(decor, () => 150, [ox, oz])
    assert.ok(barriers.length > 0, `row ${c.row}: barriers still emitted outside the bay`)
    for (let i = 0; i < barriers.length; i += 7) {
      const wx = ox + barriers[i],
        wz = oz + barriers[i + 2]
      const hx = barriers[i + 3],
        hz = barriers[i + 5],
        yaw = barriers[i + 6]
      assert.equal(
        hitsFixedShelterBay(wx, wz, hx, Math.cos(yaw), -Math.sin(yaw), hz),
        false,
        `row ${c.row}: barrier cuboid overlaps shelter bay`,
      )
    }
  }
})

// ——— (f) runtime craft winding & side=±1 viewer orientation ———

test('runtime craft mesh winds CCW outward for FrontSide, with lightbox left of 桂林 for both side=±1', () => {
  const va = new THREE.Vector3(),
    vb = new THREE.Vector3(),
    vc = new THREE.Vector3(),
    vn = new THREE.Vector3()
  // Test side=+1 (row 0 standard, row 72 compact) and side=-1 (row 77 艺术馆, row 81 解放西路)
  for (const rowId of [0, 72, 77, 81]) {
    const parent = new THREE.Group()
    const sys = createOsmanthusSystem(parent, {mode: 'auto', seed: 1})
    const stop = BY_ID.get(rowId)
    sys.syncSlot(0, stop, 150, 150, true, 150)

    const craft = parent.children.find(c => c.name === 'G2 osmanthus craft')
    assert.ok(craft?.visible, `row ${rowId}: craft mesh visible`)
    assert.equal(craft.material.side, THREE.FrontSide, 'single-sided rendering prevents back-text bleed-through')

    const pos = craft.geometry.getAttribute('position')
    const nrm = craft.geometry.getAttribute('normal')
    const uv = craft.geometry.getAttribute('uv')

    let checked = 0
    const lbAlongs = []
    const glyphAlongs = []
    for (let v = 0; v < pos.count; v += 3) {
      va.fromBufferAttribute(pos, v)
      vb.fromBufferAttribute(pos, v + 1)
      vc.fromBufferAttribute(pos, v + 2)
      const face = vb.clone().sub(va).cross(vc.clone().sub(va))
      if (face.lengthSq() < 1e-12) continue
      vn.fromBufferAttribute(nrm, v)
      assert.ok(
        face.normalize().dot(vn) > 0.5,
        `row ${rowId} (side=${stop.side}) tri ${v / 3} winds against its normal`,
      )
      checked++

      const u0 = uv.getX(v),
        v0 = uv.getY(v)
      if (
        u0 >= UV_LIGHTBOX[0] - 1e-4 &&
        u0 <= UV_LIGHTBOX[2] + 1e-4 &&
        v0 >= UV_LIGHTBOX[1] - 1e-4 &&
        v0 <= UV_LIGHTBOX[3] + 1e-4
      ) {
        for (const pt of [va, vb, vc]) lbAlongs.push((pt.x - stop.x) * stop.tx + (pt.z - stop.z) * stop.tz)
      }
      // Extruded calligraphy front cap sits proud of panel (+0.22..+0.42 m ahead of dims.back) with forward normal +n
      const outDot = vn.x * stop.nx + vn.z * stop.nz
      if (Math.abs(u0 - UV_LIGHTBOX[0]) > 0.01 && u0 < 0.06 && v0 > 0.9 && outDot > 0.85) {
        const dims = shelterDimsOf(stop)
        for (const pt of [va, vb, vc]) {
          const al = (pt.x - stop.x) * stop.tx + (pt.z - stop.z) * stop.tz
          const ou = (pt.x - stop.x) * stop.nx + (pt.z - stop.z) * stop.nz
          if (ou > dims.back + 0.24 && ou < dims.back + 0.45 && pt.y > 150.6 && pt.y < 152.1) glyphAlongs.push(al)
        }
      }
    }
    assert.ok(checked > 200, `row ${rowId}: checked ${checked} non-zero tris`)
    assert.ok(lbAlongs.length >= 6, `row ${rowId}: HELLO GUILIN lightbox quad found`)
    assert.ok(glyphAlongs.length >= 60, `row ${rowId}: extruded 桂林 front face verts found (${glyphAlongs.length})`)
    const lbMaxAlong = Math.max(...lbAlongs)
    const glyphMinAlong = Math.min(...glyphAlongs)
    const glyphMaxAlong = Math.max(...glyphAlongs)
    assert.ok(
      lbMaxAlong < glyphMinAlong,
      `row ${rowId} (side=${stop.side}): lightbox right edge (${lbMaxAlong.toFixed(2)}) must sit strictly left of 桂林 (${glyphMinAlong.toFixed(2)})`,
    )
    assert.ok(glyphMaxAlong - glyphMinAlong > 1.2, `row ${rowId}: 桂林 reads left-to-right across flower wall`)
    sys.dispose()
  }
})

// ——— (g) real-geometry collision & legibility audit (cage-p): bench / end windbreak / marquee ———

const AUDIT_LENGTHS = [
  {length: 4.2, depth: 1.5, front: -0.4, offset: 2.6, compact: false},
  {length: 3.8, depth: 1.1, front: -0.15, offset: 2.4, compact: true},
  {length: 3.2, depth: 1.1, front: -0.15, offset: 2.1, compact: true},
]

function auditStop(side, spec, id) {
  const yaw = 0.3,
    nx = Math.sin(yaw),
    nz = Math.cos(yaw)
  return {
    id,
    key: `audit-${id}`,
    x: 100,
    z: 200,
    yaw,
    shelter: true,
    side,
    name: '测试桂花',
    en: '',
    tx: nz,
    tz: -nx,
    nx,
    nz,
    shelterLength: spec.length,
    shelterDepth: spec.depth,
    shelterFront: spec.front,
    shelterOffset: spec.offset,
    shelterCompact: spec.compact,
  }
}

// Distance from a stop-local point (along, up absolute, out) to a solid AABB (up relative to shelterY).
function solidDistance(solid, along, up, out, shelterY) {
  const da = Math.max(Math.abs(along - solid.along) - solid.halfAlong, 0)
  const dout = Math.max(Math.abs(out - solid.out) - solid.halfOut, 0)
  const y0 = shelterY + solid.bottom,
    y1 = y0 + solid.height
  const dup = up < y0 ? y0 - up : up > y1 ? up - y1 : 0
  return Math.hypot(da, dout, dup)
}

function collectInstanced(mesh, stop, verts) {
  const geo = mesh.geometry.getAttribute('position')
  const m = new THREE.Matrix4(),
    p = new THREE.Vector3(),
    q = new THREE.Quaternion(),
    s = new THREE.Vector3(),
    v = new THREE.Vector3()
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m)
    m.decompose(p, q, s)
    if (s.x < 1e-6 || s.y < 1e-6 || s.z < 1e-6) continue
    for (let j = 0; j < geo.count; j++) {
      v.fromBufferAttribute(geo, j).applyMatrix4(m)
      verts.push({
        along: (v.x - stop.x) * stop.tx + (v.z - stop.z) * stop.tz,
        up: v.y,
        out: (v.x - stop.x) * stop.nx + (v.z - stop.z) * stop.nz,
      })
    }
  }
}

test('osmanthus decor keeps 2cm clear of bench & end windbreak on both sides across all 3 shelter lengths', () => {
  const cfg = {mode: 'all', seed: 1}
  let id = 900
  for (const spec of AUDIT_LENGTHS) {
    for (const side of [1, -1]) {
      const stop = auditStop(side, spec, id++)
      const shelterY = 150
      const parent = new THREE.Group()
      const sys = createOsmanthusSystem(parent, cfg)
      sys.syncSlot(0, stop, shelterY, shelterY, true, shelterY)

      const dims = shelterDimsOf(stop)
      const centre = side * dims.offset
      const span = dims.length / 2 - 0.1
      const px1 = centre + span - BACK_COLUMN / 2
      const solids = stopSolids(stop, true)
      const bench = solids.find(s => s.part === 'bench')
      const end = solids.find(s => s.part === 'end')
      const benchX0 = bench.along - bench.halfAlong - 0.06
      const benchX1 = bench.along + bench.halfAlong + 0.06
      const tag = `L${spec.length} side${side}`

      const leaves = parent.children.find(c => c.name === 'G2 osmanthus leaves')
      const florets = parent.children.find(c => c.name === 'G2 osmanthus florets')
      const blossoms = parent.children.find(c => c.name === 'G2 osmanthus blossoms')
      const craft = parent.children.find(c => c.name === 'G2 osmanthus craft')
      assert.ok(leaves && florets && blossoms && craft, `${tag}: all layers present`)

      const verts = []
      collectInstanced(leaves, stop, verts)
      collectInstanced(florets, stop, verts)
      collectInstanced(blossoms, stop, verts)
      const cpos = craft.geometry.getAttribute('position')
      for (let v = 0; v < cpos.count; v++) {
        const wx = cpos.getX(v),
          wy = cpos.getY(v),
          wz = cpos.getZ(v)
        if (wx === 0 && wy === 0 && wz === 0) continue
        verts.push({
          along: (wx - stop.x) * stop.tx + (wz - stop.z) * stop.tz,
          up: wy,
          out: (wx - stop.x) * stop.nx + (wz - stop.z) * stop.nz,
        })
      }
      assert.ok(verts.length > 5000, `${tag}: real geometry vertices collected (${verts.length})`)

      let wallVerts = 0
      for (const pt of verts) {
        const dBench = solidDistance(bench, pt.along, pt.up, pt.out, shelterY)
        assert.ok(
          dBench >= 0.02 - 1e-6,
          `${tag}: vertex penetrates bench (d=${dBench.toFixed(4)}, a=${pt.along.toFixed(3)}, u=${(pt.up - shelterY).toFixed(3)})`,
        )
        const dEnd = solidDistance(end, pt.along, pt.up, pt.out, shelterY)
        assert.ok(
          dEnd >= 0.02 - 1e-6,
          `${tag}: vertex penetrates end windbreak (d=${dEnd.toFixed(4)}, a=${pt.along.toFixed(3)})`,
        )
        // Flower-wall region (near the back panel) must stay inside the far column frame on side=-1.
        if (pt.out < dims.back + 0.6) {
          wallVerts++
          if (side === -1) {
            assert.ok(
              pt.along <= px1 - 0.01 + 1e-6,
              `${tag}: wall vertex past far frame (a=${pt.along.toFixed(3)} > px1-0.01=${(px1 - 0.01).toFixed(3)})`,
            )
          }
        }
      }
      assert.ok(wallVerts > 500, `${tag}: flower-wall vertices present (${wallVerts})`)

      // Lower-corner cascade outside the bench span must survive (not wiped flat by the seat guard).
      let cornerInstances = 0
      for (const mesh of [leaves, florets]) {
        const m = new THREE.Matrix4(),
          p = new THREE.Vector3(),
          q = new THREE.Quaternion(),
          s = new THREE.Vector3()
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m)
          m.decompose(p, q, s)
          if (s.x < 1e-6) continue
          const along = (p.x - stop.x) * stop.tx + (p.z - stop.z) * stop.tz
          const out = (p.x - stop.x) * stop.nx + (p.z - stop.z) * stop.nz
          if (out < dims.back + 0.6 && p.y < shelterY + 1.0 && (along < benchX0 || along > benchX1)) cornerInstances++
        }
      }
      assert.ok(cornerInstances >= 8, `${tag}: lower-corner drape outside bench preserved (${cornerInstances})`)

      // Eave hero blossoms must not occlude the marquee lettering rectangle (along × height) from eye level.
      const roofOverhang = dims.compact ? 0.16 : ROOF_OVERHANG
      const roofFront = dims.front + roofOverhang
      const mqW = Math.min(2.68, dims.length * 0.65)
      const mqZ = roofFront - 0.13
      const mqRoofTopY = shelterY + SHELTER_EAVE + (roofFront - mqZ) * Math.tan(ROOF_PITCH) + ROOF_THICK
      const mqBaseY = mqRoofTopY + 0.135
      const mqTopY = mqBaseY + 0.48
      const mqLetW = Math.min(2.34, mqW * 0.88)
      const mqLX0 = centre - mqLetW / 2,
        mqLX1 = centre + mqLetW / 2
      const mqLY0 = mqBaseY + 0.035,
        mqLY1 = mqTopY - 0.03
      const bm = new THREE.Matrix4(),
        bp = new THREE.Vector3(),
        bq = new THREE.Quaternion(),
        bs = new THREE.Vector3()
      let heroesChecked = 0
      for (let i = 0; i < blossoms.count; i++) {
        blossoms.getMatrixAt(i, bm)
        bm.decompose(bp, bq, bs)
        if (bs.x < 1e-6) continue
        const along = (bp.x - stop.x) * stop.tx + (bp.z - stop.z) * stop.tz
        const up = bp.y
        const r = 0.52 * bs.x
        const cx = Math.max(mqLX0, Math.min(along, mqLX1))
        const cy = Math.max(mqLY0, Math.min(up, mqLY1))
        const d = Math.hypot(along - cx, up - cy)
        assert.ok(d >= r - 1e-6, `${tag}: hero blossom occludes marquee text (d=${d.toFixed(3)} < r=${r.toFixed(3)})`)
        heroesChecked++
      }
      assert.ok(heroesChecked >= 6, `${tag}: hero blossoms checked (${heroesChecked})`)

      sys.dispose()
    }
  }
})
