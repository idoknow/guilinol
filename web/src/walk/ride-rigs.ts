// Walker: car gearbox events, car roll-away, releasing the dynamic car/e-bike rigs and publishing a fresh e-bike mount (moved from walk/index.ts, IDOK-1128).
import type {CarGearboxEvent, CarGearboxResult} from './car-gearbox'
import type {EbikeVehicleType} from './ebike-fx'
import type {PersistedEbikeVisual} from '../game/state'
import type {EbikeModPreset} from './vehicle-model'
import type {WalkCtx} from './walker-ctx'

export function syncCarDomDataset(ctx: WalkCtx) {
  if (ctx.rides?.car && ctx.carGearbox.strict) {
    document.body.dataset.carIgnition = ctx.carGearbox.ignitionState
    document.body.dataset.carGear = ctx.carGearbox.selector
  } else {
    delete document.body.dataset.carIgnition
    delete document.body.dataset.carGear
  }
}

export function handleCarGearboxEvent(ctx: WalkCtx, ev: CarGearboxEvent | 0 | undefined) {
  if (!ev) return
  if (ev.type === 'crank_start') {
    ctx.ebikeAudio.playCarCrank()
    window.dispatchEvent(new CustomEvent('walk:car-ignition', {detail: {ignition: 'cranking'}}))
  } else if (ev.type === 'engine_started') {
    ctx.ebikeAudio.playCarEngineStart()
    ctx.carRig.triggerImpact(0.14)
    ctx.carShake = Math.max(ctx.carShake, 0.18)
    window.dispatchEvent(new CustomEvent('walk:car-ignition', {detail: {ignition: 'on'}}))
    if (!ctx.verify || ctx.stuntMode)
      window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: '发动机已启动 · 按 E 挂 D 挡起步', ms: 1800}}))
  } else if (ev.type === 'engine_stopped') {
    ctx.ebikeAudio.playCarEngineStop()
    window.dispatchEvent(new CustomEvent('walk:car-ignition', {detail: {ignition: 'off'}}))
    if (!ctx.verify || ctx.stuntMode)
      window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: '发动机已熄火', ms: 1500}}))
  } else if (ev.type === 'shifted') {
    ctx.ebikeAudio.playCarShift(ev.to)
    if (ev.engageKick !== 0) ctx.carEngageKick = ev.engageKick
    window.dispatchEvent(new CustomEvent('walk:car-gear', {detail: {from: ev.from, to: ev.to}}))
    if (!ctx.verify || ctx.stuntMode) {
      const msg =
        ev.to === 'P'
          ? '已挂入 P 挡驻车'
          : ev.to === 'R'
            ? '已挂入 R 挡倒车'
            : ev.to === 'N'
              ? '已挂入 N 空挡'
              : '已挂入 D 挡前进'
      window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: msg, ms: 1400}}))
    }
  } else if (ev.type === 'reject') {
    window.dispatchEvent(
      new CustomEvent('walk:car-reject', {detail: {action: ev.action, reason: ev.reason, text: ev.text}}),
    )
    if (!ctx.verify || ctx.stuntMode)
      window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: ev.text, ms: 2000}}))
  }
  ctx.syncCarDomDataset()
}

export function handleCarGearboxResult(ctx: WalkCtx, res: CarGearboxResult): CarGearboxResult {
  ctx.handleCarGearboxEvent(res.event)
  return res
}

export function settleCarRollaway(ctx: WalkCtx, emitPhase: 'stop' | 'epb' | 'remount' = 'stop') {
  if (!ctx.carRollaway) return
  const sess = ctx.carRollaway
  ctx.carRollaway = null
  const reason = sess.sim.stopReason || (emitPhase === 'epb' ? 'epb' : 'stopped')
  if (emitPhase !== 'remount') {
    ctx.carPersistedGearbox.set(sess.mesh, {ignition: 'off', selector: 'P', hazard: false})
    ctx.rides?.parkRolledCar(sess.mesh, sess.sim.x, sess.sim.y, sess.sim.z, sess.sim.heading, sess.sim.pitch)
    if (!ctx.rides?.car) ctx.releaseDynamicCar()
  }
  window.dispatchEvent(
    new CustomEvent('walk:car-rollaway', {detail: {phase: emitPhase, distance: +sess.sim.distance.toFixed(3), reason}}),
  )
}

export function releaseDynamicCar(ctx: WalkCtx) {
  if (ctx.mountedStaticCar) {
    ctx.mountedStaticCar.visible = true
    ctx.mountedStaticCar = null
  }
  ctx.carRig.root.visible = false
  ctx.carRig.clearEffects()
  ctx.carAudio.stop()
  ctx.prevCarSpeed = 0
  ctx.prevCarObstacle = ''
  ctx.lastCarBraking = false
  ctx.carShake = 0
  ctx.carSpeedArm = 0
}

export function releaseDynamicBike(ctx: WalkCtx) {
  if (ctx.mountedStaticBike) {
    ctx.mountedStaticBike.visible = true
    ctx.mountedStaticBike = null
  }
  ctx.ebikeRig.root.visible = false
  ctx.bicycleRig.root.visible = false
  ctx.ebikeFx.reset()
  ctx.ebikeAudio.stopContinuous()
  ctx.ebikeState = null
  ctx.prevTwoWheelSpeed = 0
  ctx.bicyclePedalPhase = 0
  ctx.bicycleFootWeight = 1
  ctx.prevAudioPark = false
  ctx.prevAudioGear = 2
  ctx.prevAudioLight = 'off'
  ctx.prevAudioBlink = false
  ctx.prevAudioHorn = false
}

export function resetEbikeForMount(
  ctx: WalkCtx,
  ride: NonNullable<WalkCtx['rides']>,
  bike: NonNullable<NonNullable<WalkCtx['rides']>['bike']>,
) {
  const vType: EbikeVehicleType = ride.vehicleType ?? (ride.isShared || bike.userData.shared ? 'shared' : 'normal')
  const savedBat = (bike.userData.battery as number | undefined) ?? ride.ebikeBattery ?? 100
  const visualMods = bike.userData.visualMods as PersistedEbikeVisual | undefined
  const isPersonalOrTest = ride.bikeOwnership === 'personal' || ride.bikeOwnership === 'test_ride'
  const savedMod: EbikeModPreset =
    vType === 'shared'
      ? 'stock'
      : (visualMods?.preset ?? (bike.userData.modPreset as EbikeModPreset | undefined) ?? 'stock')
  ctx.ebikeFx.resetForMount(vType, savedBat)
  ctx.ebikeFx.setModPreset(savedMod)
  ctx.debugRidePresets.clear()
  if (!isPersonalOrTest) {
    ride.setEbikeUpgrades(null)
  }
  return {vType, visualMods}
}

// IDOK-449: pressing F charges the unlock fee and takes the bike at once, but the mount itself runs in
// the next tick. When the browser holds frames back (a busy GPU delayed one by 16-25 s) the player had
// paid and still saw no ride. Publish the riding state and HUD in the same turn as the charge.
export function publishMountedEbike(ctx: WalkCtx) {
  if (!ctx.rides || ctx.wasBike || ctx.wasCar) return
  if (ctx.rides.bike && ctx.rides.rideKind === 'bike') {
    ctx.resetEbikeForMount(ctx.rides, ctx.rides.bike)
    ctx.ebikeState = ctx.ebikeFx.step(
      0,
      {
        speed: 0,
        heading: ctx.rides.heading,
        lean: 0,
        steerInput: 0,
        braking: false,
        obstacle: '',
        allowAutoCrash: false,
      },
      ctx.ZERO_RIDE_INPUT,
    )
    ctx.input.syncRideHud(ctx.ebikeState, 'bike')
  } else if (!ctx.rides.bike && ctx.ebikeState && !ctx.crashSession) {
    // Off again before any tick saw the ride, so the tick's own release never runs.
    ctx.releaseDynamicBike()
    ctx.input.syncRideHud(null, null)
  }
}
