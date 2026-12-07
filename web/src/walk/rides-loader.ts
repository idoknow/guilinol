// Walker: loads the vehicles module and places the player when getting off a car, e-bike or boat (moved from walk/index.ts, IDOK-1128).
import {walkConfig as cfg} from './config'
import {notifyDismountBlocked} from './ride'
import * as THREE from 'three'
import {avatar} from '../look/avatar'
import {knockdown} from './knockdown'
import {resolveTwoWheelTransition} from './ebike-state-coupling'
import {chooseTipSide, createTipOver} from './kickstand'
import type {DownedBikeEntry} from './walker-types'
import {createCarRollaway} from './car-gearbox'
import type {WalkCtx} from './walker-ctx'

export function loadRides(ctx: WalkCtx) {
  if (ctx.loading || ctx.rides || !ctx.active || !ctx.manifest.vehicles) return
  ctx.loading = true
  const file = ctx.manifest.vehicles.file
  void import('./vehicles')
    .then(module =>
      module.vehicles(
        ctx.scene,
        file,
        (x, z, bikeHeading, bikeY, kind) => {
          ctx.sim.sync(x, z, bikeHeading !== undefined)
          if (bikeHeading === undefined) return ctx.place(x, z, 'dismount')
          if (kind === 'car') {
            const carY = bikeY ?? ctx.safe.y - cfg.height / 2
            const found = ctx.sim.findCarDismount(x, z, bikeHeading, carY)
            if (!found) {
              notifyDismountBlocked()
              return false
            }
            const prevCarPos = new THREE.Vector3(x, carY, z)
            if (!ctx.place(x, z, 'dismount', true, found)) return false
            const exitPlan = ctx.carGearbox.planDismount(ctx.rides?.pitch ?? 0)
            if (exitPlan === 'safe' || exitPlan === 'auto_off') {
              ctx.releaseDynamicCar()
            }
            ctx.facing = bikeHeading + avatar.yaw
            ctx.driverPose.startDismount(prevCarPos, bikeHeading, ctx.active)
            ctx.input.clearRun()
            return true
          }
          if (ctx.crashSession || knockdown.isDown) {
            return false
          }
          const found = ctx.sim.findLocalDismount(x, z, bikeHeading, bikeY ?? ctx.safe.y - cfg.height / 2)
          if (!found) {
            notifyDismountBlocked()
            return false
          }
          const prevFoot = ctx.figure.position.clone(),
            prevYaw = ctx.figure.rotation.y
          if (!ctx.place(x, z, 'dismount', true, found)) return false
          if (found.rule === 'water-rescue' && ctx.rides?.bike) {
            ctx.rides.bike.position.set(found.x, found.y - cfg.height / 2 - 0.055, found.z)
            notifyDismountBlocked('已将你和车送回岸边')
          }
          ctx.twoWheelOp = resolveTwoWheelTransition(ctx.twoWheelOp, {
            type: 'dismount',
            kind: ctx.rides?.rideKind === 'bicycle' ? 'bicycle' : 'bike',
          }).state
          ctx.releaseDynamicBike()
          ctx.input.syncRideHud(null, null)
          ctx.facing = bikeHeading + avatar.yaw
          ctx.ridePose.startDismount(prevFoot, prevYaw)
          ctx.input.clearRun()
          return true
        },
        (bx, by, bz, kind) => {
          ctx.sim.sync(bx, bz, true)
          const cur = ctx.sim.body.translation()
          if (kind === 'car') {
            const check = ctx.sim.findCarMount(cur.x, cur.y - cfg.height / 2, cur.z, bx, by, bz)
            if (!check.ok) {
              notifyDismountBlocked(
                check.reason === 'blocked' ? '中间有遮挡，绕过去再上车' : '这里太窄了，换个角度上车',
              )
              return null
            }
            return check
          }
          if (ctx.standUpSession || ctx.pickupSession) return null
          const downed = ctx.findDownedNear(bx, bz, 0.95)
          if (downed) {
            ctx.twoWheelOp = resolveTwoWheelTransition(ctx.twoWheelOp, {type: 'pickup_start', kind: downed.kind}).state
            ctx.pickupSession = {rec: downed, elapsed: 0, duration: 0.56, startYaw: ctx.facing}
            ctx.stopLocomotionActions()
            if (ctx.traveller) ctx.traveller.rotation.set(0, 0, 0)
            return null
          }
          const check = ctx.sim.findLocalMount(cur.x, cur.y - cfg.height / 2, cur.z, bx, by, bz)
          if (!check.ok) {
            notifyDismountBlocked(check.reason === 'blocked' ? '中间有遮挡，绕过去再骑' : '这里太窄了，挪一挪再骑')
            return null
          }
          return check
        },
        {
          sim: ctx.sim,
          stream: ctx.stream,
          actionButton: ctx.actionButton,
          externalArbiter: true,
          isFootAnimBusy: () => !!(ctx.standUpSession || ctx.pickupSession || ctx.crashSession || knockdown.isDown),
          supportYAt: (x, z, refY) => ctx.supportAt(x, z, refY)?.y ?? refY,
          carSupportYAt: (x, z, refY) => ctx.carTreadAt(x, z, refY)?.y,
          kickstandStrict: () => ctx.kickstandStrict,
          onUnsupportedDismount: info => {
            const p = ctx.sim.body.translation()
            const rx = Math.cos(info.yaw),
              rz = -Math.sin(info.yaw)
            const toPlayerDot = (p.x - info.x) * rx + (p.z - info.z) * rz
            const awaySign = toPlayerDot < 0 ? 1 : -1
            const probeY = info.y + 0.5
            const awayFree = !ctx.sim.pathBlocked(
              info.x,
              info.z,
              info.x + rx * awaySign * 1.0,
              info.z + rz * awaySign * 1.0,
              probeY,
            )
            const towardFree = !ctx.sim.pathBlocked(
              info.x,
              info.z,
              info.x - rx * awaySign * 1.0,
              info.z - rz * awaySign * 1.0,
              probeY,
            )
            const playerDist = Math.hypot(p.x - info.x, p.z - info.z)
            const choice = chooseTipSide({
              heading: info.yaw,
              bike: {x: info.x, z: info.z},
              player: {x: p.x, z: p.z},
              awayFree,
              towardFree,
              playerDist,
            })
            const tipSim = createTipOver(info.lean, info.speed, choice.restRoll)
            const entry: DownedBikeEntry = {
              mesh: info.mesh,
              kind: 'bike',
              x: info.x,
              y: info.y,
              z: info.z,
              yaw: info.yaw,
              side: choice.side,
              roll: 0,
              lift: 0,
              vehicleType: info.vehicleType,
              battery: info.battery,
              modPreset: 'stock',
              paint: info.paint,
              tip: tipSim,
              wallLean: choice.wallLean,
            }
            info.mesh.userData.downedSide = choice.side
            ctx.downedBikes.add(entry)
            ctx.twoWheelOp = resolveTwoWheelTransition(ctx.twoWheelOp, {
              type: 'dismount_unsupported',
              kind: 'bike',
            }).state
            window.dispatchEvent(
              new CustomEvent('walk:ebike-tipover', {
                detail: {phase: 'start', side: choice.side, wallLean: choice.wallLean},
              }),
            )
            if (!ctx.verify || ctx.kickstandStrict || ctx.stuntMode)
              window.dispatchEvent(
                new CustomEvent('walk:toast', {detail: {text: '没撑侧撑，电动车正在倒地！', ms: 1800}}),
              )
          },
          onCarDismount: (mesh, info) => {
            const plan = ctx.carGearbox.planDismount(info.pitch)
            if (plan === 'safe') {
              ctx.ebikeAudio.playCarLockChirp()
              ctx.carPersistedGearbox.set(mesh, {ignition: 'off', selector: 'P', hazard: false})
              ctx.syncCarDomDataset()
              return false
            }
            if (plan === 'auto_off') {
              ctx.carGearbox.ignition(false, 0)
              ctx.ebikeAudio.playCarEngineStop()
              ctx.ebikeAudio.playCarLockChirp()
              ctx.carPersistedGearbox.set(mesh, {ignition: 'off', selector: 'P', hazard: false})
              ctx.syncCarDomDataset()
              if (!ctx.verify || ctx.carGearbox.strict || ctx.stuntMode)
                window.dispatchEvent(
                  new CustomEvent('walk:toast', {detail: {text: '已挂 P 挡并自动熄火落锁', ms: 1800}}),
                )
              return false
            }
            ctx.carPersistedGearbox.set(mesh, ctx.carGearbox.persist())
            const rollSim = createCarRollaway({
              plan,
              x: info.x,
              y: info.y,
              z: info.z,
              heading: info.heading,
              pitch: info.pitch,
              initialSpeed: info.speed,
            })
            ctx.carRollaway = {mesh, sim: rollSim, beepTimer: 0}
            ctx.mountedStaticCar = mesh
            ctx.carRig.setPaint((mesh.userData.paint as number | undefined) ?? 0)
            ctx.carRig.root.visible = true
            ctx.syncCarDomDataset()
            ctx.ebikeAudio.playCarRollawayBeep()
            window.dispatchEvent(
              new CustomEvent('walk:car-rollaway', {detail: {phase: 'start', distance: 0, reason: plan}}),
            )
            if (!ctx.verify || ctx.carGearbox.strict || ctx.stuntMode) {
              const msg =
                plan === 'unsecured_flat'
                  ? '⚠ 未挂 P 挡驻车！请按 F 上车挂入 P 挡'
                  : '⚠ 未挂 P 挡，车辆正在溜车！按 F 上车接管'
              window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: msg, ms: 2600}}))
            }
            return true
          },
          carGearLabel: inner => ctx.carGearbox.displayGear(inner),
          landFree: spot => {
            ctx.sim.sync(spot.x, spot.z)
            const prevBoatPos = ctx.figure.position.clone(),
              prevBoatYaw = ctx.figure.rotation.y
            if (
              ctx.sim.insideHouse(spot.x, spot.z) ||
              !ctx.sim.freeCapsule(spot.x, spot.y, spot.z) ||
              !ctx.place(spot.x, spot.z, spot.rule, true, spot)
            )
              return false
            ctx.rides?.clearBoatPose(ctx.figure)
            ctx.restoreFootLocomotion(avatar.clips.idle)
            ctx.boatLandFrom.copy(prevBoatPos)
            ctx.boatLandYaw = prevBoatYaw
            ctx.boatLandElapsed = 0
            ctx.boatBoardElapsed = ctx.BOAT_BOARD_DUR
            ctx.facing = spot.heading + avatar.yaw
            ctx.figure.rotation.y = ctx.facing
            ctx.wasBoat = false
            ctx.input.clearRun()
            ctx.follow(0, false)
            return true
          },
        },
      ),
    )
    .then(loaded => {
      ctx.rides = loaded
      ctx.rides.setExternalArbiter(true)
      ctx.rides.show(ctx.active)
      if (ctx.active) {
        const p = ctx.sim.body.translation()
        ctx.sim.sync(p.x, p.z)
        loaded.nearby(p.x, p.z, p.y - cfg.height / 2)
        ctx.interactArbiter.sync(ctx.actionButton)
      }
    })
    .catch(error => console.warn('Vehicles unavailable:', error))
    .finally(() => {
      ctx.loading = false
    })
}
