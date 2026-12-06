// IDOK-937 违章判定单测：交通执勤（web/src/traffic-duty/）的违章解析、罚款合计、可开单判定、[F] 候选优先级、
// 执勤区域、重复开单，以及交通模拟给非机动车抽违章（web/src/traffic/sim.ts pickTwoWheelProfile）在固定种子下可复现。
// 纯 Node，不需要世界包。npm run test:unit
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  ALL_ACTIVE_VIOLATIONS, DEFAULT_FINE_YUAN, DUTY_ZONES, JIEFANG_DUTY_ZONE, SHIZIJIE_DUTY_ZONE, PLAYER_COMMISSION_RATE,
  clampToBridgeDutyBounds, computeCommissionYuan, computeFineYuan, computeFineYuanStack, distanceToJiefangOfficer,
  formatDutyReportTitle, formatViolationBreakdownFormula, formatViolationFormula, formatViolationStackLabel,
  isActiveViolation, isInAnyDutyZone, isInBridgeDutyBounds, isInJiefangZone, projectOntoJiefangBridge,
  resolveActorViolations, resolveDutyFineTable, resolveDutyTeleportDeckY, resolveDutyZone, shouldEnableDutyEntryShortcut,
} from '../web/src/traffic-duty/types.ts'
import {
  findNearestCitableViolator, findOfficerInteractCandidate, isCitableViolator, isContextBlockedForDuty,
  mergeTrafficDutyDecision, resolveTrafficDutyCandidate,
} from '../web/src/traffic-duty/arbiter.ts'
import {clampFineYuan, normalizeViolationStack, resolveInitialViolations} from '../web/src/traffic-duty/fine-terminal/engine.ts'
import {createCitationLedger} from '../web/src/traffic-duty/handover/ledger.ts'
import {pickTwoWheelProfile} from '../web/src/traffic/sim.ts'

/** mulberry32：测试用的带种子随机数。 */
function seeded(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const P = {x: 0, y: 150, z: 0}
const scooter = (over = {}) => ({kind: 'scooter', x: 1, y: 150, z: 0, scale: 1, leaving: false, cited: false, violation: 'no_helmet', ...over})

test('fine table: defaults, rounding, ≥ ¥1, sidewalk follows wrong-way unless overridden', () => {
  assert.deepEqual(resolveDutyFineTable(), {...DEFAULT_FINE_YUAN})
  assert.deepEqual(resolveDutyFineTable(null), {...DEFAULT_FINE_YUAN})
  const t = resolveDutyFineTable({no_helmet: 12.6, illegal_mod: -40, wrong_way: 80, red_light_run: NaN})
  assert.deepEqual([t.no_helmet, t.illegal_mod, t.wrong_way, t.sidewalk_riding, t.red_light_run], [13, 1, 80, 80, 50])
  assert.equal(resolveDutyFineTable({wrong_way: 80, sidewalk_riding: 30}).sidewalk_riding, 30)
})

test('fine stack: each distinct violation counted once, invalid entries ignored', () => {
  assert.equal(computeFineYuanStack(null), 0)
  assert.equal(computeFineYuanStack([]), 0)
  assert.equal(computeFineYuanStack(['no_helmet', 'no_helmet', 'none', undefined, 'bogus', 'illegal_mod']), 150)
  assert.equal(computeFineYuanStack(ALL_ACTIVE_VIOLATIONS), Object.values(DEFAULT_FINE_YUAN).reduce((a, b) => a + b, 0))
  assert.equal(computeFineYuanStack(['no_helmet'], {...DEFAULT_FINE_YUAN, no_helmet: 0}), 0, 'zero entries are skipped')
  assert.equal(computeFineYuan('none'), 0)
  assert.equal(computeFineYuan(undefined), 0)
  assert.equal(computeFineYuan('red_light_run'), 50)
  assert.equal(isActiveViolation('none'), false)
  assert.equal(isActiveViolation(3), false)
})

test('fine labels and formulas', () => {
  assert.equal(formatViolationStackLabel([]), '')
  assert.equal(formatViolationFormula([]), '¥0')
  assert.equal(formatViolationFormula(['illegal_mod']), '¥100')
  assert.equal(formatViolationFormula(['no_helmet', 'ebike_overload']), '¥50+¥20=¥70')
  assert.equal(formatViolationBreakdownFormula([]), '')
  assert.match(formatViolationBreakdownFormula(['wrong_way']), /¥50$/)
  assert.match(formatViolationBreakdownFormula(['no_helmet', 'red_light_run']), /¥50\+.*¥50=¥100$/)
  assert.equal(formatViolationStackLabel(['no_helmet', 'wrong_way']).split('+').length, 2)
})

test('commission: 10 % of positive fines, rounded', () => {
  assert.equal(PLAYER_COMMISSION_RATE, 0.1)
  assert.equal(computeCommissionYuan(155), 16)
  assert.equal(computeCommissionYuan(0), 0)
  assert.equal(computeCommissionYuan(-50), 0)
  assert.equal(computeCommissionYuan(NaN), 0)
  assert.equal(computeCommissionYuan(100, 0), 0)
  assert.equal(computeCommissionYuan(100, NaN), 0)
  assert.equal(computeCommissionYuan(100, 0.25), 25)
})

test('resolveActorViolations: stack wins over single, dedupes, red light only while red', () => {
  assert.deepEqual(resolveActorViolations(null), [])
  assert.deepEqual(resolveActorViolations({violation: 'none'}), [])
  assert.deepEqual(resolveActorViolations({violation: 'wrong_way'}), ['wrong_way'])
  assert.deepEqual(resolveActorViolations({violation: 'wrong_way', violations: ['no_helmet', 'no_helmet', 'bogus', 'illegal_mod']}), ['no_helmet', 'illegal_mod'])
  assert.deepEqual(resolveActorViolations({violation: 'no_helmet', violations: []}), ['no_helmet'])
  assert.deepEqual(resolveActorViolations({violations: ['red_light_run', 'no_helmet'], redLightActive: false}), ['no_helmet'])
  assert.deepEqual(resolveActorViolations({violations: ['red_light_run'], redLightActive: true}), ['red_light_run'])
  assert.deepEqual(resolveActorViolations({violations: ['red_light_run']}), ['red_light_run'], 'unknown light state keeps the call')
})

test('isCitableViolator: only present, uncited scooters with a live violation', () => {
  assert.equal(isCitableViolator(scooter()), true)
  assert.equal(isCitableViolator(scooter({kind: 'car'})), false)
  assert.equal(isCitableViolator(scooter({leaving: true})), false)
  assert.equal(isCitableViolator(scooter({scale: 0.4})), false, 'fading in/out')
  assert.equal(isCitableViolator(scooter({cited: true})), false)
  assert.equal(isCitableViolator(scooter({violation: 'none'})), false)
  assert.equal(isCitableViolator(scooter({violation: 'none', violations: ['red_light_run'], redLightActive: false})), false)
})

test('findNearestCitableViolator: nearest in range and height, stacked fines labelled', () => {
  assert.equal(findNearestCitableViolator([scooter()], null), null)
  const far = scooter({x: 4, violation: 'wrong_way'})
  const near = scooter({x: 2, violations: ['no_helmet', 'illegal_mod']})
  const above = scooter({x: 0.5, y: 153})
  const outOfRange = scooter({x: 5})
  const c = findNearestCitableViolator([far, outOfRange, above, near, scooter({x: 0.2, cited: true})], P)
  assert.equal(c.actor, near)
  assert.deepEqual([c.action, c.violation, c.fineYuan, c.distance], ['whistle_cite', 'no_helmet', 150, 2])
  assert.deepEqual(c.violations, ['no_helmet', 'illegal_mod'])
  assert.match(c.label, /数罪并罚/)
  const single = findNearestCitableViolator([far], P)
  assert.match(single.label, /¥50$/)
  assert.equal(findNearestCitableViolator([far], P, 3.9), null, 'range is inclusive radius in metres')
  assert.equal(findNearestCitableViolator([far], P, 4, {...DEFAULT_FINE_YUAN, wrong_way: 70}).fineYuan, 70)
})

test('officer candidate: range, height and labels', () => {
  const spot = JIEFANG_DUTY_ZONE.spot
  const near = {x: spot.x + 3, y: spot.y, z: spot.z}
  assert.equal(findOfficerInteractCandidate(null), null)
  assert.equal(findOfficerInteractCandidate({...near, y: spot.y + 3}), null)
  assert.equal(findOfficerInteractCandidate({x: spot.x + 6, y: spot.y, z: spot.z}), null)
  assert.match(findOfficerInteractCandidate(near).label, /领取执勤任务/)
  assert.match(findOfficerInteractCandidate(near, spot, 5, true).label, /再接一班/)
  const report = findOfficerInteractCandidate(near, spot, 5, true, true, 42.4)
  assert.deepEqual([report.label, report.isOffDutyReport, report.fineYuan], ['下岗交差 ¥42', true, 0])
  assert.equal(findOfficerInteractCandidate(near, spot, 5, true, true, -3).label, '下岗交差')
})

test('[F] candidate priority: locks block, violator beats off-duty report, idle shows officer', () => {
  const spot = JIEFANG_DUTY_ZONE.spot
  const me = {x: spot.x + 1, y: spot.y, z: spot.z}
  const bad = scooter({x: me.x + 1, y: me.y, z: me.z})
  for (const lock of [{active: false}, {modalOrOverlayBlocked: true}, {crashed: true}, {standingUp: true}, {pickingUpKind: 'x'}, {aboardKind: 'car'}, {nearDownedVehicle: {}}, {nearShop: {}}, {nearServiceBay: {}}]) {
    assert.equal(resolveTrafficDutyCandidate(true, lock, [bad], me), null, JSON.stringify(lock))
  }
  assert.equal(resolveTrafficDutyCandidate(true, {active: true}, [bad], me, undefined, undefined, {canReportOffDuty: true}).action, 'whistle_cite')
  assert.equal(resolveTrafficDutyCandidate(true, undefined, [], me, undefined, undefined, {canReportOffDuty: true, pendingEarningsYuan: 5}).label, '下岗交差 ¥5')
  assert.equal(resolveTrafficDutyCandidate(true, undefined, [], me), null)
  assert.equal(resolveTrafficDutyCandidate(false, undefined, [bad], me), null, 'off duty never cites')
  assert.equal(resolveTrafficDutyCandidate(false, undefined, [], me, undefined, undefined, {canTalkOfficer: true}).action, 'talk_officer')
  assert.equal(resolveTrafficDutyCandidate(false, undefined, [], me, undefined, undefined, {canReportOffDuty: true}).isOffDutyReport, true)
})

test('mergeTrafficDutyDecision: higher-priority walk actions win; mount/board/none yield', () => {
  const cand = {action: 'whistle_cite', label: 'L', violation: 'no_helmet', fineYuan: 50}
  const shop = {priority: 4, action: 'open_shop', label: 'shop', disabled: false}
  const mount = {priority: 5, action: 'mount_vehicle', label: 'mount', disabled: false}
  assert.equal(mergeTrafficDutyDecision(mount, null), mount)
  assert.equal(mergeTrafficDutyDecision(shop, cand), shop)
  assert.deepEqual(mergeTrafficDutyDecision(mount, cand), {priority: 4, action: 'whistle_cite', label: 'L', disabled: false, violation: 'no_helmet', fineYuan: 50})
  const ok = {active: true, modalOrOverlayBlocked: false, crashed: false, standingUp: false, pickingUpKind: null, aboardKind: null}
  assert.equal(isContextBlockedForDuty(ok), false)
  assert.equal(isContextBlockedForDuty({...ok, aboardKind: 'bus'}), true)
  assert.equal(isContextBlockedForDuty({...ok, active: false}), true)
})

test('duty zones: nearest zone within radius; bridge clamp keeps players on the deck', () => {
  assert.equal(resolveDutyZone(null), null)
  assert.equal(resolveDutyZone({x: JIEFANG_DUTY_ZONE.center.x, y: 0, z: JIEFANG_DUTY_ZONE.center.z}).id, 'jiefang')
  assert.equal(resolveDutyZone({x: SHIZIJIE_DUTY_ZONE.center.x + 179, y: 0, z: SHIZIJIE_DUTY_ZONE.center.z}).id, 'shizijie')
  assert.equal(resolveDutyZone({x: 5000, y: 0, z: 5000}), null)
  assert.equal(isInAnyDutyZone({x: 5000, y: 0, z: 5000}), false)
  assert.equal(isInJiefangZone(null), false)
  assert.equal(isInJiefangZone({x: -168 + 240, y: 0, z: 40}), true, 'radius is inclusive')
  assert.equal(isInJiefangZone({x: -168 + 241, y: 0, z: 40}), false)
  assert.equal(DUTY_ZONES.length, 2)
  assert.equal(distanceToJiefangOfficer(null), null)
  assert.equal(distanceToJiefangOfficer({x: JIEFANG_DUTY_ZONE.spot.x + 3, y: 0, z: JIEFANG_DUTY_ZONE.spot.z + 4}), 5)

  const onDeck = {...JIEFANG_DUTY_ZONE.teleport}
  assert.equal(isInBridgeDutyBounds(onDeck), true)
  assert.deepEqual(clampToBridgeDutyBounds(onDeck), {clamped: {x: onDeck.x, y: onDeck.y, z: onDeck.z}, outOfBounds: false})
  const off = {x: JIEFANG_DUTY_ZONE.center.x, y: 120, z: JIEFANG_DUTY_ZONE.center.z + 200}
  const c = clampToBridgeDutyBounds(off)
  assert.equal(c.outOfBounds, true)
  assert.equal(isInBridgeDutyBounds(c.clamped), true, 'clamped point is back on the deck')
  assert.ok(c.clamped.y > 140, 'height snapped to the deck when far below it')
  const p = projectOntoJiefangBridge(onDeck)
  assert.ok(Number.isFinite(p.along) && Number.isFinite(p.lateral))
  assert.equal(resolveDutyTeleportDeckY(151.5, 151.86), 151.5)
  assert.equal(resolveDutyTeleportDeckY(146.5, 151.86), 151.86, 'road below the bridge is rejected')
  assert.equal(resolveDutyTeleportDeckY(undefined, 151.86), 151.86)
})

test('duty report title and entry shortcut flag', () => {
  assert.equal(formatDutyReportTitle(120.4), '解放桥第一交通志愿者 · 10分钟模拟罚单 ¥120')
  assert.equal(formatDutyReportTitle(-5, '十字街'), '十字街第一交通志愿者 · 10分钟模拟罚单 ¥0')
  assert.equal(shouldEnableDutyEntryShortcut(), false)
  assert.equal(shouldEnableDutyEntryShortcut({search: '?duty-entry'}), true)
  assert.equal(shouldEnableDutyEntryShortcut({search: 'dutyShortcut=1'}), true)
  assert.equal(shouldEnableDutyEntryShortcut({search: '?duty-entry=off'}), false)
  assert.equal(shouldEnableDutyEntryShortcut({search: null}), false)
})

test('fine terminal: violation stack normalisation and fine clamp', () => {
  assert.deepEqual(normalizeViolationStack(null), ['no_helmet'])
  assert.deepEqual(normalizeViolationStack([], 'wrong_way'), ['wrong_way'])
  assert.deepEqual(normalizeViolationStack(['bogus', 'illegal_mod', 'illegal_mod']), ['illegal_mod'])
  assert.deepEqual(resolveInitialViolations({violations: ['wrong_way']}), ['wrong_way'])
  assert.deepEqual(resolveInitialViolations({actor: scooter({violations: ['bike_double', 'no_helmet']})}), ['bike_double', 'no_helmet'])
  assert.deepEqual(resolveInitialViolations({actor: scooter({violation: 'wrong_way'})}), ['wrong_way'])
  assert.deepEqual(resolveInitialViolations({violation: 'bogus'}), ['no_helmet'])
  assert.deepEqual([clampFineYuan(1), clampFineYuan(5000), clampFineYuan(49.6), clampFineYuan(NaN)], [5, 1000, 50, DEFAULT_FINE_YUAN.no_helmet])
})

test('citation ledger: the same vehicle can only be cited once, by actor, key or plate', () => {
  const ledger = createCitationLedger()
  const actor = scooter()
  const check = ledger.checkCanCite(actor, undefined, '桂C·电模1234')
  assert.equal(check.allowed, true)
  const rec = ledger.record({ticketId: 't1', vehicleKey: check.vehicleKey, plateNo: '桂C·电模1234', violation: 'no_helmet', violations: ['no_helmet', 'bogus'], violationLabel: '', fineYuan: 49.6, officerBadgeId: 'GL', qrPayload: 'q', zoneName: '', note: '', issuedAtMs: 1, heldInHand: true}, actor)
  assert.deepEqual([rec.fineYuan, rec.zoneName, rec.violations], [50, '解放桥', ['no_helmet']])
  assert.equal(actor.cited, true)
  assert.equal(ledger.checkCanCite(actor).allowed, false)
  assert.equal(ledger.checkCanCite(null, check.vehicleKey).reason, 'already_cited')
  assert.equal(ledger.hasCited(null, '桂C·电模1234'), true)
  assert.equal(ledger.hasCited('nobody'), false)
  assert.equal(ledger.checkCanCite(scooter(), 'other-key').allowed, true)
  assert.equal(ledger.size(), 1)
  const copy = createCitationLedger()
  assert.equal(copy.restore(ledger.serialize()), 1)
  assert.equal(copy.hasCited(check.vehicleKey), true)
  ledger.clear()
  assert.equal(ledger.size(), 0)
})

const profileKey = p => JSON.stringify([p.vehicleSubtype, p.violations, p.violationMask, p.laneCompliant, p.encroachmentKind])
const draw = (seed, n, ...args) => {
  const rnd = seeded(seed)
  return Array.from({length: n}, () => pickTwoWheelProfile(rnd, ...args))
}

test('traffic violations are reproducible from a seed', () => {
  const a = draw(42, 500, undefined, false, {approachingSignal: true}).map(profileKey)
  const b = draw(42, 500, undefined, false, {approachingSignal: true}).map(profileKey)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, draw(43, 500, undefined, false, {approachingSignal: true}).map(profileKey))
})

test('traffic violations obey vehicle-type and policy constraints', () => {
  const all = [
    ...draw(1, 1500),
    ...draw(2, 1500, undefined, false, {approachingSignal: true, nearModShop: true}),
    ...draw(3, 1500, undefined, true, {policy: {nonmotorViolationRate: 1}}),
  ]
  let violators = 0
  for (const p of all) {
    const v = p.violations
    assert.equal(new Set(v).size, v.length, 'no duplicate violations')
    if (v.length === 0) {
      assert.equal(p.violation, 'none')
      assert.equal(p.violationMask, 0)
      continue
    }
    violators++
    assert.ok(v.includes(p.violation), 'primary violation is in the stack')
    assert.ok(p.violationMask !== 0)
    if (v.some(x => x === 'red_light_run' || x === 'ebike_overload' || x === 'illegal_mod')) assert.equal(p.vehicleSubtype, 'ebike', v.join())
    if (v.includes('bike_double')) assert.equal(p.vehicleSubtype, 'bicycle')
    if (v.includes('sidewalk_riding')) assert.deepEqual([p.laneCompliant, p.encroachmentKind], [false, 'scooter_on_sidewalk'])
  }
  assert.ok(violators > 1500, `forced violation rate produces violators (${violators})`)

  for (const p of draw(4, 1000, undefined, false, {policy: {nonmotorViolationRate: 0}})) assert.deepEqual(p.violations, [])
  for (const p of draw(5, 1000, undefined, false, {policy: {nonmotorViolationRate: 1}})) assert.ok(p.violations.length >= 1)
  for (const p of draw(6, 1000, undefined, false, {allowWrongWay: false, policy: {nonmotorViolationRate: 1}})) assert.ok(!p.violations.includes('wrong_way'))
  for (const p of draw(7, 1000, undefined, false, {policy: {nonmotorViolationRate: 1}})) assert.ok(!p.violations.includes('red_light_run'), 'no red-light runs away from signals')
  const stormy = draw(8, 1000, undefined, false, {storyOverride: {nonmotorViolationRate: 1, allowRedLightRun: true, secondaryWeights: {red_light_run: 100}}})
  assert.ok(stormy.some(p => p.violations.includes('red_light_run')), 'story override can force red-light runs')
  assert.ok(draw(9, 200, undefined, false, {storyOverride: {active: false, nonmotorViolationRate: 1}}).some(p => p.violations.length === 0), 'inactive story is ignored')
})
