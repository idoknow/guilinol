import assert from 'node:assert/strict'
import test from 'node:test'
import {createCarControl} from './car.ts'
import {createCarGearbox} from './car-gearbox.ts'
import {carDriveModes} from './config.ts'

const DT = 1 / 60
const MODES = /** @type {const} */ (['cruise', 'street', 'sport'])
const planarSpeed = car => Math.hypot(car.velX, car.velZ)

// IDOK-1089 & IDOK-1195: handbrake drift must strictly shed kinetic energy across all modes and physics toggles.
test('handbrake + throttle never accelerates from standstill, mid-speed, or top speed across all modes', () => {
  for (const mode of MODES) {
    const capMs = carDriveModes[mode].maxKmh / 3.6
    for (const gtaPhysics of [true, false]) {
      // 1. From standstill: holding throttle + handbrake + steering must not launch the car.
      const fromStop = createCarControl()
      fromStop.mount(0, 0, {mode, gtaPhysics})
      for (let i = 0; i < 120; i++) {
        fromStop.steer(1, 1, DT, true, {handbrake: true})
        assert.ok(
          planarSpeed(fromStop) <= 1e-4,
          `${mode}/gta=${gtaPhysics} launched under handbrake: ${planarSpeed(fromStop)}`,
        )
      }

      // 2. From mid-speed and from top speed: holding throttle + handbrake + steering must strictly shed speed.
      for (const warmupFrames of [90, 480]) {
        const car = createCarControl()
        car.mount(0, 0, {mode, gtaPhysics})
        for (let i = 0; i < warmupFrames; i++) car.steer(1, 0, DT, true, {handbrake: false})
        const entry = planarSpeed(car)
        assert.ok(entry > 4, `${mode}/gta=${gtaPhysics} warm-up too slow: ${entry}`)
        let prev = entry
        for (let i = 0; i < 120; i++) {
          car.steer(1, i % 60 < 30 ? 1 : -1, DT, true, {handbrake: true})
          const cur = planarSpeed(car)
          assert.ok(
            cur <= prev + 1e-6,
            `${mode}/gta=${gtaPhysics} f=${i}: gained speed under handbrake ${cur} > ${prev}`,
          )
          assert.ok(cur <= capMs + 1e-4, `${mode}/gta=${gtaPhysics} f=${i}: exceeded cap ${cur} > ${capMs}`)
          prev = cur
        }
        assert.ok(
          prev < entry - 2.0,
          `${mode}/gta=${gtaPhysics} warm=${warmupFrames}: handbrake barely slowed ${entry} -> ${prev}`,
        )
      }
    }
  }
})

// IDOK-1195: releasing handbrake (coasting or countersteering) must never slingshot forward or outrun straight driving.
test('handbrake engage/release alternation never slingshots or beats straight-line speed', () => {
  for (const mode of MODES) {
    const capMs = carDriveModes[mode].maxKmh / 3.6

    // Coasting release: pull handbrake to build slip, then release handbrake off-throttle — speed must never jump.
    const coast = createCarControl()
    coast.mount(0, 0, {mode, gtaPhysics: true})
    for (let i = 0; i < 180; i++) coast.steer(1, 0, DT, true, {handbrake: false})
    for (let i = 0; i < 30; i++) coast.steer(1, 1, DT, true, {handbrake: true})
    let prev = planarSpeed(coast)
    for (let i = 0; i < 60; i++) {
      coast.steer(0, i < 20 ? -1 : 0, DT, true, {handbrake: false})
      const cur = planarSpeed(coast)
      assert.ok(cur <= prev + 1e-6, `${mode} coast release jumped ${cur} > ${prev} at f=${i}`)
      prev = cur
    }

    // Alternating pull/release handbrake with full throttle & opposite steering vs straight-line baseline.
    const straight = createCarControl()
    const drifter = createCarControl()
    straight.mount(0, 0, {mode, gtaPhysics: true})
    drifter.mount(0, 0, {mode, gtaPhysics: true})
    for (let i = 0; i < 45; i++) {
      straight.steer(1, 0, DT, true, {handbrake: false})
      drifter.steer(1, 0, DT, true, {handbrake: false})
    }
    for (let i = 0; i < 300; i++) {
      const hb = i % 50 < 20
      const steer = i % 60 < 30 ? 1 : -1
      const before = planarSpeed(drifter)
      straight.steer(1, 0, DT, true, {handbrake: false})
      drifter.steer(1, steer, DT, true, {handbrake: hb})
      const cur = planarSpeed(drifter)
      if (hb) assert.ok(cur <= before + 1e-6, `${mode} f=${i} hb gained speed ${cur} > ${before}`)
      assert.ok(
        cur <= planarSpeed(straight) + 1e-4,
        `${mode} f=${i} hb-toggle outran straight ${cur} > ${planarSpeed(straight)}`,
      )
      assert.ok(cur <= capMs + 1e-4, `${mode} f=${i} exceeded mode cap ${cur} > ${capMs}`)
    }
  }
})

// IDOK-1195: high-speed S-turn drifting WITHOUT handbrake must never gain bonus speed over straight driving or exceed cap.
test('non-handbrake continuous S-turns never outrun straight line or exceed drive-mode cap', () => {
  for (const mode of MODES) {
    const capMs = carDriveModes[mode].maxKmh / 3.6
    const straight = createCarControl()
    const slalom = createCarControl()
    straight.mount(0, 0, {mode, gtaPhysics: true})
    slalom.mount(0, 0, {mode, gtaPhysics: true})
    for (let i = 0; i < 30; i++) {
      straight.steer(1, 0, DT, true, {handbrake: false})
      slalom.steer(1, 0, DT, true, {handbrake: false})
    }
    for (let i = 0; i < 360; i++) {
      straight.steer(1, 0, DT, true, {handbrake: false})
      slalom.steer(1, Math.sin(i * 0.14) >= 0 ? 1 : -1, DT, true, {handbrake: false})
      const sSpd = planarSpeed(straight)
      const dSpd = planarSpeed(slalom)
      assert.ok(dSpd <= sSpd + 1e-4, `${mode} f=${i} non-hb S-turn outran straight: ${dSpd} > ${sSpd}`)
      assert.ok(dSpd <= capMs + 1e-4, `${mode} f=${i} non-hb S-turn exceeded cap: ${dSpd} > ${capMs}`)
    }
  }
})

// IDOK-1195: drift slip must swing outward (not crab sideways into the corner) and still satisfy GTA drift feel.
test('handbrake right turn produces outward lateral slip, outward roll, and smooth grip recovery', () => {
  const car = createCarControl()
  car.mount(0, 0, {mode: 'street', gtaPhysics: true})
  for (let i = 0; i < 180; i++) car.steer(1, 0, DT, true, {handbrake: false})
  const entry = planarSpeed(car)
  let minSlip = 0
  let maxDrift = 0
  let maxRoll = 0
  for (let i = 0; i < 36; i++) {
    car.steer(1, 1, DT, true, {handbrake: true})
    minSlip = Math.min(minSlip, car.slipAngle)
    maxDrift = Math.max(maxDrift, car.driftIntensity)
    maxRoll = Math.max(maxRoll, car.roll)
  }
  assert.ok(minSlip < -0.22, `expected outward right-turn slip < -0.22 rad, got ${minSlip}`)
  assert.ok(car.vLat < -2.0, `expected outward right-turn vLat < -2 m/s, got ${car.vLat}`)
  assert.ok(maxDrift > 0.5, `expected strong driftIntensity > 0.5, got ${maxDrift}`)
  assert.ok(maxRoll > 0.05, `expected outward body roll > 0.05, got ${maxRoll}`)
  assert.ok(planarSpeed(car) < entry - 1.5, `expected speed scrub during drift: ${entry} -> ${planarSpeed(car)}`)

  for (let i = 0; i < 60; i++) car.steer(0.4, 0, DT, true, {handbrake: false})
  assert.ok(Math.abs(car.vLat) < 0.3, `expected clean lateral recovery, got ${car.vLat}`)
})

// IDOK-1195: reverse, downhill slopes, mode downgrade, and strict-gearbox creep must respect caps and energy conservation.
test('reverse, downhill slopes, mode downshift, and strict gearbox creep cannot bypass drift limits', () => {
  // Reverse + S-turn & handbrake.
  const rev = createCarControl()
  rev.mount(0, 0, {mode: 'street', gtaPhysics: true})
  const revCapMs = 14 / 3.6
  for (let i = 0; i < 180; i++) {
    rev.steer(-1, i % 40 < 20 ? 1 : -1, DT, true, {handbrake: false})
    assert.ok(planarSpeed(rev) <= revCapMs + 1e-4, `reverse S-turn exceeded cap: ${planarSpeed(rev)} > ${revCapMs}`)
  }
  let prevRev = planarSpeed(rev)
  for (let i = 0; i < 60; i++) {
    rev.steer(-1, 1, DT, true, {handbrake: true})
    const cur = planarSpeed(rev)
    assert.ok(cur <= prevRev + 1e-6, `reverse handbrake gained speed: ${cur} > ${prevRev}`)
    prevRev = cur
  }

  // Steep downhill + handbrake + full throttle must still shed speed every frame.
  for (const mode of MODES) {
    const capMs = carDriveModes[mode].maxKmh / 3.6
    const dh = createCarControl()
    dh.mount(0, -0.45, {mode, gtaPhysics: true})
    for (let i = 0; i < 240; i++) {
      dh.steer(1, i % 50 < 25 ? 1 : -1, DT, true, {handbrake: false})
      assert.ok(planarSpeed(dh) <= capMs + 1e-4, `${mode} downhill drift exceeded cap: ${planarSpeed(dh)} > ${capMs}`)
    }
    let prevDh = planarSpeed(dh)
    for (let i = 0; i < 90; i++) {
      dh.steer(1, 1, DT, true, {handbrake: true})
      const cur = planarSpeed(dh)
      assert.ok(cur <= prevDh + 1e-6, `${mode} downhill handbrake gained speed: ${cur} > ${prevDh}`)
      prevDh = cur
    }
  }

  // Mode downgrade mid-drift immediately enforces lower cap.
  const down = createCarControl()
  down.mount(0, 0, {mode: 'sport', gtaPhysics: true})
  for (let i = 0; i < 420; i++) down.steer(1, 0, DT, true, {handbrake: false})
  down.setMode('cruise')
  down.steer(1, 1, DT, true, {handbrake: false})
  assert.ok(
    planarSpeed(down) <= carDriveModes.cruise.maxKmh / 3.6 + 1e-4,
    `downshift exceeded cruise cap: ${planarSpeed(down)}`,
  )

  // Strict gearbox D-gear idle creep cannot roll through handbrake.
  const gb = createCarGearbox({strict: true})
  gb.resetForMount()
  gb.ignition(true, 0)
  for (let i = 0; i < 60; i++) gb.tick(DT)
  gb.shift('D', {speedMs: 0, brake: true})
  const creep = createCarControl()
  creep.mount(0, 0, {mode: 'street', gtaPhysics: true})
  for (let i = 0; i < 60; i++) {
    const p = gb.pedals(0, creep.speed, DT)
    creep.steer(p.forward, 1, DT, true, {handbrake: true})
    assert.ok(planarSpeed(creep) <= 1e-4, `strict D creep moved under handbrake: ${planarSpeed(creep)}`)
  }
})
