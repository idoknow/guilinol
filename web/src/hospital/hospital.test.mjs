// IDOK-950 桂林市人民医院: layout sanity, routes clear of furniture, door rules. Run: node --test web/src/hospital/hospital.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {ER_SITE, HOSP_DOORS, doorLanding, doorUnderWalker, hospitalDistance} from './frame.ts'
import {MAIN_SPAWN, OBSTACLES, PEOPLE, PERSON_RADIUS, PLAYER, REVIVE_STAND, WALKABLE, DOOR_EXIT_X} from './layout.ts'
import {clearAt, moveInHall} from '../airport-hall/collision.ts'

const clear = (x, z, r = PLAYER.radius) => clearAt(WALKABLE, OBSTACLES, r, x, z)

test('spawns, the revive stand and the door vestibules are free', () => {
  assert.ok(clear(MAIN_SPAWN.x, MAIN_SPAWN.z), 'main spawn')
  assert.ok(clear(REVIVE_STAND.x, REVIVE_STAND.z), 'revive stand')
  for (const d of HOSP_DOORS) {
    assert.ok(clear(-2.2, d.indoor.z), `inside ${d.id}`)
    assert.ok(clear(DOOR_EXIT_X + 0.1, d.indoor.z), `${d.id} exit line`)
  }
})

test('every scripted route leg keeps a body off walls and furniture', () => {
  // Outside the ER door the paramedics stand on the bay apron (not walkable for the player).
  const outside = x => x > 0
  for (const p of PEOPLE) {
    const r = p.route
    for (let i = 0; i < r.length; i++) {
      const a = r[i],
        b = r[(i + 1) % r.length]
      if (p.speed === 0 && i > 0) break
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.25))
      for (let k = 0; k <= (p.speed ? n : 0); k++) {
        const x = a.x + ((b.x - a.x) * k) / n,
          z = a.z + ((b.z - a.z) * k) / n
        if (outside(x)) continue
        // Posts (staff behind counters, seated people) sit inside their furniture by design.
        if (!p.speed) continue
        assert.ok(
          clear(x, z, p.id === 50 ? 0.42 : PERSON_RADIUS),
          `person ${p.id} leg ${i} at ${x.toFixed(2)},${z.toFixed(2)}`,
        )
      }
    }
  }
})

test('walking from the main door reaches the ER, the wards and the resus room', () => {
  const walk = (from, path) => {
    let p = {...from}
    for (const t of path) {
      for (let i = 0; i < 600; i++) {
        const dx = t.x - p.x,
          dz = t.z - p.z,
          d = Math.hypot(dx, dz)
        if (d < 0.05) break
        const s = Math.min(d, 0.1)
        p = moveInHall(WALKABLE, OBSTACLES, PLAYER.radius, p.x, p.z, (dx / d) * s, (dz / d) * s)
      }
      assert.ok(
        Math.hypot(t.x - p.x, t.z - p.z) < 0.2,
        `reached ${t.x},${t.z} (at ${p.x.toFixed(2)},${p.z.toFixed(2)})`,
      )
    }
  }
  walk(MAIN_SPAWN, [
    {x: -11, z: 9},
    {x: -11, z: -9},
    {x: -13.2, z: -15.5},
    {x: -13.2, z: -19.8},
  ])
  walk(MAIN_SPAWN, [
    {x: -20, z: 9},
    {x: -29, z: 9},
    {x: -29, z: 20.5},
    {x: -36, z: 20.5},
  ])
  walk(REVIVE_STAND, [
    {x: -13.2, z: -19.8},
    {x: -13.2, z: -15.5},
    {x: -3, z: -15.5},
    {x: -3, z: -18},
    {x: 0.8, z: -18},
  ])
})

test('doors trigger from the forecourt and land the walker outside', () => {
  for (const d of HOSP_DOORS) {
    const l = doorLanding(d)
    assert.ok(hospitalDistance(l) < 2)
    const into = {x: -d.out.x * 0.3, z: -d.out.z * 0.3}
    const at = {x: d.world.x + d.out.x * 0.4, z: d.world.z + d.out.z * 0.4}
    assert.equal(doorUnderWalker(at, into)?.id, d.id)
    assert.equal(doorUnderWalker(l, {x: d.out.x * 0.3, z: d.out.z * 0.3}), null, 'walking away never enters')
  }
  assert.ok(Math.hypot(ER_SITE.x - HOSP_DOORS[1].world.x, ER_SITE.z - HOSP_DOORS[1].world.z) < 3)
})
