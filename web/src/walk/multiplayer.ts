// biome-ignore-all lint/complexity/noUselessLoneBlockStatements: moved verbatim from walk/index.ts (IDOK-1128)
// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from walk/index.ts (IDOK-1128)
// Walker: what the player reports to same-city multiplayer (activity, mobility, vehicle pose, speed), combat controller wiring and attaching/leaving the room (moved from walk/index.ts, IDOK-1128).
import {getState as getGameState} from '../game/state'
import {combatController} from '../combat/controller'
import {mpJoining, mpEnabled} from '../ui/mp-pref'
import {knockdown} from './knockdown'
import {hotbarSlot, selectSlot} from '../ui/hotbar'
import {walkConfig as cfg, bikeConfig} from './config'
import {brandIndex} from '../smoke/session'
import {currentAvatar} from './character'
import {findStairwellHazard} from '../safe-spot'
import {openWellAt, underpassFloor} from '../tunnels'
import {resolveDutyZone, isInBridgeDutyBounds, clampToBridgeDutyBounds} from '../traffic-duty'
import * as THREE from 'three'
import {resolveRestoreFloorY} from './resume-height'
import {isAssetsViewOpen} from './shop-hooks'
import type {WalkCtx} from './walker-ctx'
import {createWalkerAuthorityBindings, setAuthorityPhysicsCredit} from './authority-bindings'
import {createWalkerAuthorityAdapter} from './authority-client-adapter'
import type {WalkerAuthorityAdapter} from '../net-authority-client'

type ContextAuthority = {
  bindings: ReturnType<typeof createWalkerAuthorityBindings>
  adapter: Promise<WalkerAuthorityAdapter>
  disposed: boolean
}
const contextAuthorities = new WeakMap<WalkCtx, ContextAuthority>()
function authorityFor(ctx: WalkCtx): ContextAuthority {
  const existing = contextAuthorities.get(ctx)
  if (existing) return existing
  const bindings = createWalkerAuthorityBindings(ctx)
  const entry: ContextAuthority = {bindings, disposed: false, adapter: Promise.resolve(undefined as never)}
  entry.adapter = bindings.ready.then(() => {
    if (entry.disposed) throw Error('Walker authority binding was disposed before the collision world was ready')
    setAuthorityPhysicsCredit(ctx, true)
    return createWalkerAuthorityAdapter(ctx, bindings) as unknown as WalkerAuthorityAdapter
  })
  entry.adapter.catch(() => setAuthorityPhysicsCredit(ctx, false))
  contextAuthorities.set(ctx, entry)
  return entry
}

export function currentActivity(ctx: WalkCtx) {
  const speed = ctx.rides?.bike ? Math.abs(ctx.rides.speed) : Math.hypot(ctx.vx, ctx.vz)
  if (speed > 0.12) ctx.lastMoveTs = performance.now()
  const ds = document.body.dataset
  if (ds.drone === 'rc') return {act: 'drone', detail: '遥控航拍'}
  if (ds.photo === 'on') return {act: 'photo', detail: '摄影模式'}
  if (ds.fishing === 'on') return {act: 'fishing', detail: ds.fishMenu === '1' ? '渔利背包' : '岸边垂钓'}
  if (ds.mifenCooking === '1' || ds.mifenStoryActive === '1' || ds.mifenIndoor === '1') {
    return {
      act: 'mifen',
      detail: ds.mifenCooking === '1' ? '煮粉出餐' : ds.mifenStoryActive === '1' ? '米粉剧情' : '田源米粉店',
    }
  }
  if (ds.cardsOpen === '1') return {act: 'shop', detail: '棋牌室打牌'}
  const gState = getGameState()
  if (ctx.shopOverlay?.isOpen() || ds.shopOpen === '1') {
    const kind = gState.activeShop?.kind
    return {act: 'shop', detail: kind === 'ebike' ? '电车店/改装' : kind === 'clothing' ? '服装/换装' : '逛店'}
  }
  if (ctx.rides?.boat) {
    const kind = ctx.rides.getInteractSnapshot?.().aboardKind
    return {act: 'boat', detail: kind === 'tour_boat' ? '画舫游船' : '自由划船'}
  }
  if (ctx.inDeepSwim()) {
    return {act: 'swim', detail: ctx.swim?.phase === 'diving' ? '水下潜泳' : '水上游泳'}
  }
  if (document.body.dataset.carpool) return {act: 'car', detail: '搭车'}
  if (ctx.rides?.car) return {act: 'car', detail: '开车兜风'}
  if (ctx.rides?.bike && ctx.rides.rideKind === 'bicycle') return {act: 'bicycle', detail: '骑单车'}
  if (ctx.rides?.bike)
    return {
      act: 'ebike',
      detail:
        ctx.rides.bikeOwnership === 'test_ride'
          ? '试驾电车'
          : ctx.rides.bikeOwnership === 'personal'
            ? '个人电车'
            : '共享电车',
    }
  if (ctx.cigarette.wire > 0) return {act: 'smoke', detail: '抽烟'}
  if (
    gState.mission &&
    gState.mission.status !== 'completed' &&
    gState.mission.status !== 'failed' &&
    gState.mission.status !== 'abandoned'
  ) {
    return {act: 'mission', detail: gState.mission.title?.slice(0, 32) ?? '进行中'}
  }
  return performance.now() - ctx.lastMoveTs > 15000 ? {act: 'idle', detail: ''} : {act: 'walk', detail: ''}
}

export function currentMobility(ctx: WalkCtx): import('../net').MobilityState {
  if (document.body.dataset.drone === 'rc') return {mode: 'drone'}
  // 路边的车按车位编号报，联机服务据此判断是不是已经有人在骑（IDOK-839）
  if (ctx.rides?.car) return {mode: 'car', id: ctx.rides.spotId ?? ctx.rides.car.uuid}
  if (ctx.rides?.bike)
    return {
      mode: ctx.rides.rideKind === 'bicycle' ? 'bicycle' : 'bike',
      id: ctx.rides.spotId ?? (ctx.rides.bikeInstanceId || ctx.rides.bike.uuid),
    }
  if (ctx.rides?.boat) {
    const kind = ctx.rides.getInteractSnapshot?.().aboardKind
    return {mode: 'boat', id: kind === 'tour_boat' ? 'tour' : 'free'}
  }
  return {mode: 'foot'}
}

export function makeCombat(ctx: WalkCtx) {
  return combatController({
    canvas: ctx.canvas,
    figure: ctx.figure,
    camera: ctx.camera,
    rig: ctx.avatarRig,
    allowed: () =>
      ctx.usable() &&
      ctx.grounded &&
      !ctx.holds.on &&
      !mpJoining() &&
      !ctx.crashSession &&
      !ctx.standUpSession &&
      !ctx.pickupSession &&
      !knockdown.isDown &&
      !ctx.inDeepSwim() &&
      !ctx.emote.id &&
      !document.querySelector('.emote-overlay:not([hidden])') &&
      hotbarSlot() === 'hand' &&
      !ctx.cigarette.active &&
      document.body.dataset.drone !== 'rc',
    peers: () => ctx.net?.list() ?? [],
    send: p => ctx.net?.send(p),
    onDown() {
      ctx.fishing?.interruptCast()
      ctx.emote.stop()
      ctx.wheel.close()
      ctx.cancelSmoke()
      selectSlot('hand')
      window.dispatchEvent(new Event('combat:down'))
      ctx.jumpTimer = 0
      ctx.vx = ctx.vz = 0
      ctx.resetAirTracker()
    },
    align(p) {
      if (ctx.sim.locked) return false
      // IDOK-423：站到倒地者肩侧（与 rt/combat.mjs 的候选位一致），先挑离自己近的一侧，挡住再换另一侧，最后才正前方
      const pos = ctx.sim.body.translation(),
        fx = -Math.sin(p.yaw),
        fz = -Math.cos(p.yaw)
      const spot = (f: number, s: number) => ({x: p.x + fx * f + fz * s, z: p.z + fz * f - fx * s})
      const sides = [spot(0.35, 0.55), spot(0.35, -0.55)].sort(
        (a, b) => Math.hypot(a.x - pos.x, a.z - pos.z) - Math.hypot(b.x - pos.x, b.z - pos.z),
      )
      for (const {x, z} of [...sides, spot(0.6, 0)]) {
        const support = ctx.supportAt(x, z, pos.y - cfg.height / 2)
        if (
          !support ||
          Math.abs(support.y - pos.y + cfg.height / 2) > 0.35 ||
          ctx.sim.wet(x, z) ||
          ctx.sim.pathBlocked(pos.x, pos.z, x, z, pos.y, pos.y)
        )
          continue
        const dest = {x, y: support.y + cfg.height / 2 + 0.02, z}
        ctx.sim.body.setTranslation(dest, true)
        ctx.sim.body.setNextKinematicTranslation(dest)
        ctx.sim.syncCachedBodyPose(dest)
        // 面朝倒地者的肩（身体前方 0.35 m 处）
        const sx = p.x + fx * 0.35,
          sz = p.z + fz * 0.35
        ctx.facing = Math.atan2(x - sx, z - sz)
        ctx.figure.rotation.y = ctx.facing
        ctx.vx = ctx.vz = 0
        return true
      }
      return false
    },
  })
}

// 旁人看到的载具：外观、倾角、车身位置（IDOK-839）。只在载具上才带这些字段。
export function vehiclePose(ctx: WalkCtx, y: number) {
  const body = ctx.rides?.car ?? ctx.rides?.bike ?? ctx.rides?.boat
  if (!ctx.rides || !body) return {}
  const vk = ctx.rides.car
    ? 'car'
    : ctx.rides.bike
      ? ctx.rides.rideKind === 'bicycle'
        ? 'bicycle'
        : ctx.rides.isShared
          ? 'sbike'
          : 'bike'
      : body.name
  return {
    vk,
    vp: Number(body.userData.paint) || 0,
    vl: ctx.rides.bike ? Math.round(ctx.rides.lean * 100) / 100 : 0,
    vo: Math.round((body.position.y - y) * 100) / 100,
  }
}

export function captureContext(ctx: WalkCtx) {
  const act = ctx.currentActivity()
  const inVehicle = Boolean(ctx.rides?.car || ctx.rides?.bike || ctx.rides?.boat)
  const speedMs = inVehicle ? Math.abs(ctx.rides!.speed) : Math.hypot(ctx.vx, ctx.vz)
  const foot = !inVehicle && !ctx.isPassengerRiding()
  const parts: string[] = []
  if (document.body.dataset.helicopter) parts.push('乘直升机')
  else if (document.body.dataset.taxiRide) parts.push('打车')
  else if (document.body.dataset.bus) parts.push('乘公交')
  else if (act.detail) parts.push(act.detail)
  else if (act.act === 'idle') parts.push('原地待机')
  else if (act.act === 'walk') parts.push(speedMs > cfg.walk * 1.15 ? '跑步' : '步行')
  else parts.push(act.act)
  if (ctx.combat.f.down) parts.push('倒地')
  else if (ctx.crashSession) parts.push('摔车')
  else if (knockdown.isDown) parts.push('摔倒')
  else if (ctx.crouching) parts.push('蹲行')
  if (foot) parts.push(ctx.grounded ? '地面' : '空中')
  return {
    activity: act.act,
    activityDetail: act.detail ?? '',
    stateLabel: parts.join(' · '),
    speedMs,
    verticalSpeedMs: ctx.velocity,
    grounded: ctx.grounded,
    foot,
    bike: ctx.rides?.car ? 'car' : ctx.rides?.bike ? 'bike' : ctx.rides?.boat ? 'boat' : '',
    x: ctx.figure.position.x,
    y: ctx.figure.position.y + ctx.combat.drop,
    z: ctx.figure.position.z,
  }
}

export function resetPoseSpeed(ctx: WalkCtx) {
  ctx.poseSpeedAt = -Infinity
  ctx.poseSpeedValue = 0
  ctx.poseSpeedX = ctx.figure.position.x
  ctx.poseSpeedZ = ctx.figure.position.z
}

export function poseSpeed(ctx: WalkCtx) {
  const at = performance.now(),
    x = ctx.figure.position.x,
    z = ctx.figure.position.z
  const dt = (at - ctx.poseSpeedAt) / 1000
  if (dt > 0.02 && dt < 2) {
    const measured = Math.hypot(x - ctx.poseSpeedX, z - ctx.poseSpeedZ) / dt
    if (Number.isFinite(measured)) ctx.poseSpeedValue = measured
  }
  ctx.poseSpeedAt = at
  ctx.poseSpeedX = x
  ctx.poseSpeedZ = z
  return Math.round(ctx.poseSpeedValue * 100) / 100
}

export function attachMp(ctx: WalkCtx) {
  if (!mpEnabled() || !ctx.active || ctx.net) return
  if (!ctx.netModule) {
    void ctx.joinStatus(true)
    import('../net')
      .then(module => {
        ctx.netModule = module
        ctx.attachMp()
      })
      .catch(error => {
        console.warn('multiplayer unavailable', error)
        if (ctx.active && mpEnabled() && !ctx.net) ctx.joinStatus(true, true)
      })
    return
  }
  {
    ctx.net = ctx.netModule.attachNet(
      ctx.scene,
      ctx.model.animations,
      () => {
        const rc = document.body.dataset.drone === 'rc',
          body = rc ? ctx.sim.body.translation() : null
        const fittingPose = ctx.fittingStage?.isActive() || isAssetsViewOpen(ctx) ? ctx.savedStreetPose : null
        const poseX = fittingPose ? fittingPose.figurePos.x : (body?.x ?? ctx.figure.position.x)
        const poseY = fittingPose
          ? fittingPose.figurePos.y + ctx.combat.drop
          : body
            ? body.y - cfg.height / 2
            : ctx.figure.position.y + ctx.combat.drop
        const poseZ = fittingPose ? fittingPose.figurePos.z : (body?.z ?? ctx.figure.position.z)
        const poseYaw = fittingPose ? fittingPose.figureYaw : ctx.figure.rotation.y
        const craft = ctx.rides?.car ?? ctx.rides?.bike ?? ctx.rides?.boat
        return {
          x: poseX,
          y: poseY,
          z: poseZ,
          passenger: document.body.dataset.helicopter ? true : undefined,
          bus: document.body.dataset.bus ? document.body.dataset.busRoute || '?' : undefined,
          bu: document.body.dataset.bus ? document.body.dataset.busSeat : undefined,
          foot:
            !ctx.rides?.bike &&
            !ctx.rides?.car &&
            !ctx.rides?.boat &&
            (!ctx.isPassengerRiding() || !!document.body.dataset.taxiRide),
          yaw: poseYaw,
          v: rc || fittingPose ? 0 : ctx.poseSpeed(),
          gr: Number(ctx.grounded),
          sc: ctx.cigarette.wire,
          sb: Math.round(ctx.cigarette.length * 1800),
          sp: ctx.puffSeq,
          br: brandIndex(ctx.cigarette.brand),
          sd: ctx.dropSeq,
          ss: ctx.cigarette.strength,
          sr: ctx.cigarette.remaining,
          bike: ctx.rides?.bike ? (ctx.rides.rideKind === 'bicycle' ? 'bicycle' : 'bike') : '',
          bx: craft?.position.x ?? 0,
          bz: craft?.position.z ?? 0,
          byaw: ctx.rides?.heading ?? 0,
          ...ctx.vehiclePose(poseY),
          ...(document.body.dataset.carpool ? {rd: 1} : {}),
          cr: Number(ctx.crouching),
          ...(ctx.crashSession || knockdown.isDown ? {kd: 1} : {}),
        }
      },
      () => {
        const base = currentAvatar() ?? ctx.profile
        return {...base, outfit: {...getGameState().wardrobe.equipped}}
      },
      ctx.camera,
      ctx.currentActivity,
      ctx.combat.receive,
      (rawX, rawY, rawZ, code) => {
        let x = rawX,
          y = rawY,
          z = rawZ
        if (code === 'resume_position') {
          const hazard = findStairwellHazard(x, z)
          ctx.sim.sync(x, z, true)
          const terrain = ctx.sim.surface(x, z, 'ground')
          const curFoot = y - ctx.combat.drop
          const dirty = Boolean(
            hazard ||
              openWellAt(x, z, curFoot) ||
              underpassFloor(ctx.manifest.groundCutouts, ctx.manifest.shizijieUnderpass, x, z, curFoot) !== undefined ||
              ctx.sim.insideHouse(x, z, curFoot + 0.4) ||
              ctx.sim.insideLandmarkShell(x, curFoot, z) ||
              ctx.sim.isBlockedAt(x, curFoot + cfg.height / 2 + 0.08, z) ||
              (terrain && curFoot < terrain.y - 1.6),
          )
          if (dirty) {
            const target = hazard?.safeLanding
            // IDOK-634 / IDOK-1101: 联机重连救援严格约束在 14.5m 内（低于服务端 15m resyncAllowed 容差），避免跨区触发 setback；
            // 优先 findWalkableSpawn 以就近脱出宽地标台板上的空心壳，再退回 findFlatGround。
            const candidates = [
              target && ctx.sim.findWalkableSpawn(target.x, target.z, false),
              ctx.sim.findWalkableSpawn(x, z, false),
              ctx.sim.findFlatGround(x, z),
            ]
            const rescued = candidates.find(c => c && Math.hypot(c.x - x, c.z - z) <= 14.5)
            if (rescued) {
              x = rescued.x
              y = rescued.y - cfg.height / 2 + ctx.combat.drop
              z = rescued.z
              window.dispatchEvent(
                new CustomEvent('walk:toast', {
                  detail: {text: '检测到上次停留位置异常，已自动移回附近安全地面', ms: 3200},
                }),
              )
            }
          }
        }
        const checkDutyOutOfShift = (px: number, py: number, pz: number) => {
          if (ctx.trafficDutyRef && ctx.trafficDutyRef.getSnapshot().phase === 'active') {
            const dutyZoneId = ctx.trafficDutyRef.getSnapshot().zoneId
            const outOfShiftZone =
              dutyZoneId === 'shizijie'
                ? resolveDutyZone({x: px, y: py, z: pz})?.id !== 'shizijie'
                : !isInBridgeDutyBounds({x: px, y: py, z: pz}) &&
                  Math.hypot(
                    clampToBridgeDutyBounds({x: px, y: py, z: pz}).clamped.x - px,
                    clampToBridgeDutyBounds({x: px, y: py, z: pz}).clamped.z - pz,
                  ) > 12
            if (outOfShiftZone) {
              ctx.trafficDutyRef.abandonDuty()
              window.dispatchEvent(
                new CustomEvent('walk:toast', {detail: {text: '位置已重置，已自动结束当前执勤班次', ms: 2400}}),
              )
            }
          }
        }
        // IDOK-848: 联机 setback 也可能在物理 World 锁死期间到达。锁死时整条校正路径都不执行：
        // 写刚体会重复触发 recursive-use 锁错误（#696 之后帧循环与 tick 以外不得再调 Rapier），
        // 而只搬船/车的视觉位置会让骑手与载具错位、把服务端坐标写进 safe。锁解除（自动重载）后由服务端重新校正。
        if (ctx.sim.locked) return
        const r = ctx.rides,
          fb = r?.freeBoat
        if (r && fb) {
          // 位置校正时自由船同步复位，人物与刚体跟到船座
          ctx.sim.sync(x, z, true)
          if (ctx.sim.locked) return
          if (r.relocateBoat(x, z)) {
            const bpos = fb.position,
              bp = r.boatProbe(),
              wy = bp ? bp.y : bpos.y,
              dest = {x: bpos.x, y: wy + cfg.height / 2, z: bpos.z}
            ctx.sim.body.setTranslation(dest, true)
            ctx.sim.body.setNextKinematicTranslation(dest)
            ctx.sim.syncCachedBodyPose(dest)
            ctx.safe.set(dest.x, dest.y, dest.z)
            ctx.external = null
            ctx.vx = ctx.vz = ctx.velocity = 0
            ctx.resetWalkClock()
            ctx.boatBoardElapsed = ctx.BOAT_BOARD_DUR
            ctx.follow(0, true)
            ctx.resetPoseSpeed()
            checkDutyOutOfShift(bpos.x, wy, bpos.z)
            return
          }
          // 校正点不在可通航水面：下船回到校正点
          r.clearBoatPose(ctx.figure)
          r.dismount()
        }
        if (r && (r.car || r.bike)) {
          // 位置校正时车辆与速度状态同步复位
          ctx.sim.sync(x, z, true)
          if (ctx.sim.locked) return
          const sup = r.car ? ctx.carTreadAt(x, z, y) : ctx.supportAt(x, z, y)
          const gy = sup ? sup.y : y,
            dest = {x, y: gy + cfg.height / 2 + 0.055, z}
          ctx.sim.body.setTranslation(dest, true)
          ctx.sim.body.setNextKinematicTranslation(dest)
          ctx.sim.syncCachedBodyPose(dest)
          ctx.safe.set(x, dest.y, z)
          ctx.figure.position.set(x, gy, z)
          ctx.external = null
          ctx.vx = ctx.vz = ctx.velocity = 0
          ctx.resetWalkClock()
          ctx.coyoteTimer = 0
          ctx.jumpTimer = 0
          ctx.jumpStage = 'none'
          r.stop()
          ctx.bikeObstacle = ''
          if (r.car) {
            r.consumeCarImpact()
            ctx.prevCarSpeed = 0
            ctx.prevCarObstacle = ''
            ctx.lastCarBraking = false
            ctx.carShake = 0
            ctx.carSpeedArm = 0
            ctx.follow(0, true)
          } else {
            ctx.prevTwoWheelSpeed = 0
            const c = ctx.crashSession
            if (c) {
              c.bikeOriginX = x
              c.bikeOriginZ = z
              c.bikeSlideX = c.bikeSlideZ = c.slideSpeed = c.riderOffsetX = c.riderOffsetZ = 0
            } else ctx.ebikeMountElapsed = bikeConfig.mountDuration
            ctx.follow(0, true)
          }
          ctx.resetPoseSpeed()
          checkDutyOutOfShift(x, gy, z)
          return
        }
        // 路线船由航线脚本驱动，位置校正时不搬动船体；步行保持原逻辑
        const footY = y - ctx.combat.drop,
          dest = {x, y: footY + cfg.height / 2, z}
        ctx.sim.sync(x, z)
        if (ctx.sim.locked) return
        ctx.sim.body.setTranslation(dest, true)
        ctx.sim.body.setNextKinematicTranslation(dest)
        // safeStep 自己可能当场锁死（settle:* 各处同写法）：那样就不再写 safe。
        if (!ctx.sim.safeStep('mp:setback') && ctx.sim.locked) return
        ctx.sim.syncCachedBodyPose(dest)
        ctx.safe.set(x, dest.y, z)
        ctx.figure.position.set(x, footY, z)
        ctx.external = null
        ctx.vx = 0
        ctx.vz = 0
        ctx.velocity = 0
        ctx.resetWalkClock()
        ctx.coyoteTimer = 0
        ctx.jumpTimer = 0
        ctx.grounded = false
        ctx.wasLandmarkHit = false
        ctx.jumpStage = 'none'
        ctx.crashSession = null
        ctx.standUpSession = null
        ctx.pickupSession = null
        ctx.bikeObstacle = ''
        knockdown.reset()
        ctx.syncKnockdownDomState(false)
        ctx.resetAirTracker(footY)
        ctx.follow(0, true)
        ctx.resetPoseSpeed()
        checkDutyOutOfShift(x, footY, z)
      },
      ctx.captureContext,
      ctx.currentMobility,
      reason => {
        if (document.body.dataset.drone === 'rc') window.dispatchEvent(new Event('drone:rc'))
        ctx.rides?.clearBoatPose(ctx.figure)
        ctx.rides?.dismount()
        window.dispatchEvent(
          new CustomEvent('walk:toast', {
            detail: {text: reason === 'occupied' ? '这辆车已经有人在用了' : '此处无法使用载具，已回到步行', ms: 2400},
          }),
        )
      },
      async (x, savedY, z, valid) => {
        // IDOK-634: 联机重连坐标若落在地下楼梯井挖空区，直接按入口外开阔路面采样，避免在地面挖洞处苦等 10s 超时。
        const hazard = findStairwellHazard(x, z)
        const sx = hazard ? hazard.safeLanding.x : x,
          sz = hazard ? hazard.safeLanding.z : z
        const target = new THREE.Vector3(sx, savedY, sz),
          tile = ctx.sim.tileAt(sx, sz),
          until = performance.now() + 10000
        if (!tile) throw Error('missing landing tile')
        while (valid() && performance.now() < until) {
          ctx.stream.prioritize(sx, sz)
          ctx.stream.tick(target)
          if (ctx.stream.loaded.has(tile) && ctx.vehicleCollisionReady(sx, savedY, sz)) {
            ctx.sim.sync(sx, sz, true)
            const terrain = ctx.sim.surface(sx, sz, 'ground'),
              support = ctx.sim.groundSurface(sx, sz, savedY)
            if (terrain) {
              return resolveRestoreFloorY({
                terrainY: terrain.y,
                support,
                inBridgeDutyBounds: !!support && isInBridgeDutyBounds({x: sx, y: support.y, z: sz}),
                inLandmarkShell: !!support && ctx.sim.insideLandmarkShell(sx, support.y, sz),
              })
            }
          }
          await new Promise(resolve => setTimeout(resolve, 16))
        }
        throw Error('landing collision unavailable')
      },
      authorityFor(ctx).adapter,
    )
    ctx.net.emote(ctx.emote.id)
    ctx.net.tick(0)
  }
}

// 联机模块还没下载完就先停住操作（IDOK-652）；之后由 net.ts 接着报
export function joinStatus(_ctx: WalkCtx, joining: boolean, halted = false) {
  window.dispatchEvent(
    new CustomEvent('glol:mp-status', {
      detail: {state: joining ? (halted ? 'offline' : 'connecting') : 'off', online: 0, joining, halted},
    }),
  )
}

export function disconnect(ctx: WalkCtx) {
  ctx.combat.reset()
  if (ctx.net) {
    ctx.net.dispose()
    ctx.net = undefined
  } else if (mpJoining()) ctx.joinStatus(false)
  const authority = contextAuthorities.get(ctx)
  if (authority) {
    authority.disposed = true
    setAuthorityPhysicsCredit(ctx, false)
    authority.bindings.dispose()
    contextAuthorities.delete(ctx)
  }
}

export function leave(ctx: WalkCtx) {
  ctx.disconnect()
  if (ctx.trafficDutyRef?.getSnapshot().phase === 'active') ctx.trafficDutyRef.abandonDuty()
  ctx.resetWalk()
}
