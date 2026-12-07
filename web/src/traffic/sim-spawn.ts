// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from sim.ts (IDOK-1128)
// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from sim.ts (IDOK-1128)
import {CAR_SCALE} from '../drive/scale.ts'
import {nearStatic, resolveContact, staticSolids} from './contact.ts'
import {canRoute} from './narrow.ts'
import {
  DEFAULT_DUTY_CENTER,
  DEFAULT_DUTY_RADIUS,
  SHIZIJIE_MOD_SHOP,
  actorOwners,
  distanceSq,
  ensureActorId,
  takeActorUid,
} from './sim-shared.ts'
import type {Actor, DutyHiddenLifecycleConfig, DutyZoneConfig, Position, Track} from './sim-types.ts'
import type {Traffic} from './sim.ts'
import {
  type ActiveTrafficViolation,
  type DutyViolationWeights,
  encodeViolationMask,
  pickTwoWheelProfile,
  sampleNpcLaneCompliance,
} from './violations.ts'
export function sites(this: Traffic, camera: Position) {
  const col = Math.floor(camera.x / 128),
    row = Math.floor(camera.z / 128),
    key = `${col},${row}`
  if (key === this.cellKey) return this.streets
  this.cellKey = key
  this.streets.clear()
  this.nearbyRealNonmotor.length = 0
  const seen = new Set<Track>()
  const clsRank = (cls?: string) => {
    const c = (cls ?? '').replace(/_link$/, '')
    return c === 'trunk' ? 4 : c === 'primary' ? 3 : c === 'secondary' ? 2 : c === 'pedestrian' ? 2 : 1
  }
  for (let east = col - 2; east <= col + 2; east++)
    for (let south = row - 2; south <= row + 2; south++)
      for (const track of this.cells.get(`${east},${south}`) ?? []) {
        if (seen.has(track)) continue
        seen.add(track)
        if (!track.walk && track.kind === 'nonmotor' && !track.virtual) this.nearbyRealNonmotor.push(track)
        if (!track.street || track.link) continue
        let group = this.streets.get(track.street)
        if (!group) {
          group = {
            walk: [],
            motor: [],
            virtualNonmotor: [],
            primaryCls: track.cls,
            motorLen: 0,
            walkLen: 0,
            sumX: 0,
            sumZ: 0,
            sampleCount: 0,
            isWalkGraphOnly: track.street.startsWith('@walk:'),
          }
          this.streets.set(track.street, group)
        }
        if (clsRank(track.cls) > clsRank(group.primaryCls)) group.primaryCls = track.cls
        const mx = (track.start.x + track.end.x) * 0.5,
          mz = (track.start.z + track.end.z) * 0.5
        group.sumX += mx
        group.sumZ += mz
        group.sampleCount++
        if (track.walk) {
          group.walk.push(track)
          group.walkLen += track.length
        } else if (track.kind === 'nonmotor') {
          if (track.virtual) group.virtualNonmotor.push(track)
        } else {
          group.motor.push(track)
          group.motorLen += track.length
        }
      }
  return this.streets
}
export function collectCandidates(
  this: Traffic,
  tracks: readonly Track[],
  camera: Position,
  searchRadius = 200,
  reuse = false,
) {
  const candidates = reuse ? this.candidateResult.candidates : []
  if (reuse) candidates.length = 0
  let availableLength = 0
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i]
    if (track.isJunctionInternal || !this.usable(track) || (track.walk && !this.roams(track))) continue
    const dx = camera.x - track.start.x + track.dz * track.offset,
      dz = camera.z - track.start.z - track.dx * track.offset
    const perpSq = (dx * track.dz - dz * track.dx) ** 2
    if (perpSq >= searchRadius * searchRadius) continue
    const center = dx * track.dx + dz * track.dz,
      span = Math.sqrt(searchRadius * searchRadius - perpSq)
    const min = Math.max(0, center - span),
      max = Math.min(track.length, center + span)
    if (max > min) {
      availableLength += max - min
      if (reuse) {
        let slot = this.candidateScratch[candidates.length]
        if (!slot) {
          slot = {track, min, max, end: availableLength}
          this.candidateScratch.push(slot)
        } else {
          slot.track = track
          slot.min = min
          slot.max = max
          slot.end = availableLength
        }
        candidates.push(slot)
      } else {
        candidates.push({track, min, max, end: availableLength})
      }
    }
  }
  if (reuse) {
    this.candidateResult.availableLength = availableLength
    return this.candidateResult
  }
  return {candidates, availableLength}
}
export function evalHiddenGate(
  this: Traffic,
  pos: Position,
  camera: Position,
  visible: ((point: Position) => boolean) | undefined,
  hl: DutyHiddenLifecycleConfig,
): {allowed: boolean; bridgeEndDistM: number; playerDistM: number; cameraDistM: number; inFrustum: boolean} {
  const bridgeEndDistM = hl.bridgeEndDistance(pos)
  const officerPos = this.dutyOfficer?.active ? this.dutyOfficer.pos : undefined
  const cameraDistM = Math.hypot(pos.x - camera.x, pos.z - camera.z)
  const playerDistM = officerPos ? Math.hypot(pos.x - officerPos.x, pos.z - officerPos.z) : cameraDistM
  const inFrustum = Boolean(visible?.(pos))
  const allowed =
    bridgeEndDistM >= hl.minBridgeEndDistM &&
    playerDistM >= hl.minPlayerDistM &&
    cameraDistM >= hl.minPlayerDistM &&
    !(inFrustum && (cameraDistM <= hl.frustumMinDistM || playerDistM <= hl.frustumMinDistM))
  return {allowed, bridgeEndDistM, playerDistM, cameraDistM, inFrustum}
}
export function emitLifecycle(
  this: Traffic,
  type: 'spawn' | 'despawn',
  actor: Actor,
  camera: Position,
  visible: ((point: Position) => boolean) | undefined,
): void {
  const cb = type === 'spawn' ? this.onActorSpawn : this.onActorDespawn
  if (!cb) return
  const hl = this.dutyConfig.hiddenLifecycle
  const officerPos = this.dutyOfficer?.active ? this.dutyOfficer.pos : undefined
  const cameraDistM = Math.hypot(actor.x - camera.x, actor.z - camera.z)
  const playerDistM = officerPos ? Math.hypot(actor.x - officerPos.x, actor.z - officerPos.z) : cameraDistM
  cb({
    type,
    actor,
    actorId: ensureActorId(actor),
    kind: actor.kind,
    pos: {x: actor.x, y: actor.y, z: actor.z},
    bridgeEndDistM: hl ? hl.bridgeEndDistance(actor) : 0,
    playerDistM,
    cameraDistM,
    inFrustum: Boolean(visible?.(actor)),
    time: this.time,
  })
}
export function trySpawnFromPool(
  this: Traffic,
  pool: {candidates: {track: Track; min: number; max: number; end: number}[]; availableLength: number},
  kind: Actor['kind'],
  camera: Position,
  hiddenCheck: (point: Position) => boolean,
  spawnStreet?: string,
  dutyWeighted = false,
  overrideWeights?: DutyViolationWeights,
  ignoreExternalExclusion = false,
  visible?: (point: Position) => boolean,
  approachPref?: {attempt: number; otherMotor?: Actor},
): Actor | null {
  const {candidates, availableLength} = pool
  if (!candidates.length || availableLength <= 0) return null
  const walk = kind === 'person',
    scooter = kind === 'scooter'
  const hl = dutyWeighted ? this.dutyConfig.hiddenLifecycle : undefined
  const sampleTrackForPick = candidates[Math.floor(this.random() * candidates.length)].track
  const allowWrongWay = !walk && scooter
  const mx = (sampleTrackForPick.start.x + sampleTrackForPick.end.x) * 0.5,
    mz = (sampleTrackForPick.start.z + sampleTrackForPick.end.z) * 0.5
  const nearModShop = (mx - SHIZIJIE_MOD_SHOP.x) ** 2 + (mz - SHIZIJIE_MOD_SHOP.z) ** 2 < 140 ** 2
  const approachingSignal = this.signal.has(sampleTrackForPick.to)
  const activePolicy = this.dutyConfig.policy ? {...this.rulePolicy, ...this.dutyConfig.policy} : this.rulePolicy
  const activeStory = this.getStoryOverride()
  const rawProfile = scooter
    ? pickTwoWheelProfile(
        this.random,
        overrideWeights ?? this.dutyConfig.weights,
        dutyWeighted || this.dutyConfig.active,
        {allowWrongWay, nearModShop, approachingSignal, policy: activePolicy, storyOverride: activeStory},
      )
    : undefined
  const profile =
    rawProfile && rawProfile.violations.length > 0 && !this.canSpawnViolator()
      ? {
          ...rawProfile,
          violation: 'none' as const,
          violations: [] as ActiveTrafficViolation[],
          violationMask: 0,
          laneCompliant: true,
          encroachmentKind: 'none' as const,
          encroachOffset: 0,
        }
      : rawProfile
  const nonScooterCompliance = !scooter
    ? sampleNpcLaneCompliance(walk ? 'person' : 'car', this.random, activePolicy)
    : undefined
  const wrongWay = Boolean(profile && profile.violations.includes('wrong_way') && allowWrongWay)
  let picked: {track: Track; min: number; max: number} | undefined
  if (hl?.canSpawnOnTrack) {
    const eligible: {track: Track; min: number; max: number; len: number}[] = []
    for (const c of candidates) {
      if (!hl.canSpawnOnTrack(c.track, wrongWay)) continue
      eligible.push({track: c.track, min: c.min, max: c.max, len: c.max - c.min})
    }
    if (!eligible.length) return null
    let chosenPool = eligible
    // Balance bidirectional inflow so blocking one lane never starves opposite-direction traffic.
    const refTrack = eligible[0].track
    const refSign = wrongWay ? -1 : 1
    const refDx = refTrack.dx * refSign,
      refDz = refTrack.dz * refSign
    const groupA: typeof eligible = [],
      groupB: typeof eligible = []
    for (const c of eligible) {
      const sign = wrongWay ? -1 : 1
      const dot = c.track.dx * sign * refDx + c.track.dz * sign * refDz
      if (dot >= 0) groupA.push(c)
      else groupB.push(c)
    }
    if (groupA.length && groupB.length) {
      let cntA = 0,
        cntB = 0
      for (const other of this.actors) {
        if (other.leaving || other.pendingRecycle || other.kind !== kind) continue
        const oSign = other.wrongWay ? -1 : 1
        const dot = other.track.dx * oSign * refDx + other.track.dz * oSign * refDz
        if (dot >= 0) cntA++
        else cntB++
      }
      if (cntA !== cntB && this.random() < 0.85) {
        chosenPool = cntA < cntB ? groupA : groupB
      }
    }
    let totalLen = 0
    for (const c of chosenPool) totalLen += c.len
    if (totalLen <= 0) return null
    let metre = this.random() * totalLen
    picked = chosenPool[chosenPool.length - 1]
    for (const c of chosenPool) {
      metre -= c.len
      if (metre <= 0) {
        picked = c
        break
      }
    }
  } else {
    const metre = this.random() * availableLength
    picked = candidates.find(candidate => candidate.end > metre) ?? candidates[candidates.length - 1]
  }
  const {track, min, max} = picked
  const finalWrongWay = Boolean(wrongWay && !track.walk && track.kind === 'nonmotor')
  let finalViolations = profile?.violations
  let finalViolation = profile?.violation
  let finalViolationMask = profile?.violationMask
  let finalLaneCompliant = profile?.laneCompliant
  let finalEncroachmentKind = profile?.encroachmentKind
  let finalEncroachOffset = profile?.encroachOffset
  if (profile && wrongWay && !finalWrongWay) {
    const stripped = profile.violations.filter(v => v !== 'wrong_way')
    finalViolations = stripped
    finalViolation = stripped[0] ?? 'none'
    finalViolationMask = encodeViolationMask(stripped)
    if (stripped.length === 0) {
      finalLaneCompliant = true
      finalEncroachmentKind = 'none'
      finalEncroachOffset = 0
    }
  }
  const cruiseSpeed = hl ? Math.min(track.speedKmh / 3.6, kind === 'car' ? 9.5 : 6.2) : 0
  const actor: Actor = {
    id: `actor_${takeActorUid()}`,
    track,
    dist: min + this.random() * (max - min),
    speed: cruiseSpeed,
    kind,
    down: 0,
    dodge: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    scale: hl ? 1 : 0,
    leaving: false,
    halfWidth: walk || scooter ? 0.3 : 0.9 * CAR_SCALE,
    halfLength: walk ? 0.3 : scooter ? 0.85 : 2.1 * CAR_SCALE,
    height: 1.5,
    ...(profile
      ? {
          violation: finalViolation!,
          violations: [...finalViolations!],
          violationMask: finalViolationMask!,
          vehicleSubtype: profile.vehicleSubtype,
          laneCompliant: finalLaneCompliant!,
          encroachmentKind: finalEncroachmentKind!,
          encroachOffset: finalEncroachOffset!,
          cited: false,
          dutyState: 'normal' as const,
          ...(finalWrongWay ? {wrongWay: true} : {}),
          ...(finalViolations!.includes('red_light_run') ? {redLightActive: false} : {}),
        }
      : {
          laneCompliant: nonScooterCompliance?.laneCompliant ?? true,
          encroachmentKind: nonScooterCompliance?.encroachmentKind ?? 'none',
          encroachOffset: nonScooterCompliance?.encroachOffset ?? 0,
        }),
    ...(spawnStreet ? {spawnStreet} : {}),
  }
  if (walk && !canRoute(track.corridor, actor.dist, this.actors)) return null
  this.position(actor)
  if (!walk && this.isPointQuiet(actor.x, actor.z)) return null
  if (!walk && !hl && approachPref && approachPref.attempt < 18) {
    const approach = (camera.x - actor.x) * track.dx + (camera.z - actor.z) * track.dz
    if (approach < 10 || approach > 150) return null
    if (
      approachPref.attempt < 10 &&
      approachPref.otherMotor &&
      track.dx * approachPref.otherMotor.track.dx + track.dz * approachPref.otherMotor.track.dz > 0.5
    )
      return null
  }
  if (!ignoreExternalExclusion && this.externalExclusion) {
    const ex = this.externalExclusion
    if ((actor.x - ex.center.x) ** 2 + (actor.z - ex.center.z) ** 2 <= ex.radius ** 2) return null
  }
  if (walk && this.isPedestrianExcluded(actor.x, actor.z)) return null
  if (hl) {
    const gate = this.evalHiddenGate(actor, camera, visible, hl)
    if (!gate.allowed) {
      if (gate.bridgeEndDistM >= hl.minBridgeEndDistM) this.deferredSpawnCount++
      return null
    }
  } else if (!hiddenCheck(actor)) {
    return null
  }
  const minSpacing = walk ? 0.5 : hl ? 14 : 5
  const minSpacingSq = minSpacing * minSpacing
  const scCol = Math.floor(actor.x / 16),
    scRow = Math.floor(actor.z / 16)
  if (walk) {
    for (let ec = scCol - 1; ec <= scCol + 1; ec++)
      for (let er = scRow - 1; er <= scRow + 1; er++) {
        const bin = this.obstacles.get(ec * 65536 + er)
        if (!bin) continue
        for (let i = 0; i < bin.length; i++) {
          const other = bin[i]
          if ('kind' in other && distanceSq(other, actor) < minSpacingSq) return null
        }
      }
  } else {
    const aDirX = finalWrongWay ? -track.dx : track.dx
    const aDirZ = finalWrongWay ? -track.dz : track.dz
    // O(1) spatial grid check: never pop-spawn inside 28m braking corridor of nearby vehicles
    for (let ec = scCol - 2; ec <= scCol + 2; ec++)
      for (let er = scRow - 2; er <= scRow + 2; er++) {
        const bin = this.obstacles.get(ec * 65536 + er)
        if (!bin) continue
        for (let i = 0; i < bin.length; i++) {
          const other = bin[i]
          if (!('kind' in other)) continue
          if (distanceSq(other, actor) < minSpacingSq) return null
          if (other.kind === 'person' || other.leaving) continue
          const dx = actor.x - other.x,
            dz = actor.z - other.z
          const oUx = other.wrongWay ? -other.track.dx : other.track.dx
          const oUz = other.wrongWay ? -other.track.dz : other.track.dz
          const aheadFromOther = dx * oUx + dz * oUz
          const latFromOther = Math.abs(dx * oUz - dz * oUx)
          const sumWid = actor.halfWidth + other.halfWidth
          if (this.cityFlowEnabled && !hl) {
            if (aheadFromOther > -6 && aheadFromOther < 28 && latFromOther < sumWid + 1.1) return null
            const aheadFromMe = -dx * aDirX - dz * aDirZ
            const latFromMe = Math.abs(dx * aDirZ - dz * aDirX)
            if (aheadFromMe > -4 && aheadFromMe < 24 && latFromMe < sumWid + 1.1) return null
          }
        }
      }
  }
  if (hl && !walk) {
    const headway = kind === 'car' ? (hl.minCarHeadwayM ?? 34) : (hl.minScooterHeadwayM ?? 36)
    if (headway > minSpacing) {
      const headwaySq = headway * headway
      const aDirX = finalWrongWay ? -track.dx : track.dx
      const aDirZ = finalWrongWay ? -track.dz : track.dz
      for (const other of this.actors) {
        if (other.leaving || other.pendingRecycle || other.kind !== kind) continue
        const oDirX = other.wrongWay ? -other.track.dx : other.track.dx
        const oDirZ = other.wrongWay ? -other.track.dz : other.track.dz
        if (aDirX * oDirX + aDirZ * oDirZ <= 0.5) continue
        if (distanceSq(other, actor) < headwaySq) return null
      }
    }
  }
  if (
    !walk &&
    nearStatic(actor.x, actor.z) &&
    resolveContact(actor, actor.y, actor.yaw, actor.halfWidth, actor.halfLength, staticSolids)
  )
    return null
  if (!walk && this.stepBuses.length > 0) {
    for (let b = 0; b < this.stepBuses.length; b++) {
      const bus = this.stepBuses[b]
      if (Math.abs(bus.y - actor.y) > 3) continue
      if (
        this.obbDepth(
          actor.x,
          actor.z,
          actor.yaw,
          actor.halfWidth + 1.4,
          actor.halfLength + 18.0,
          bus.x,
          bus.z,
          bus.yaw,
          bus.halfWidth,
          bus.halfLength,
        ) > 0
      )
        return null
    }
  }
  actorOwners.set(actor, this)
  this.actors.push(actor)
  this.insertObstacle(actor)
  this.emitLifecycle('spawn', actor, camera, visible)
  return actor
}
export function getDutyTracks(
  this: Traffic,
  cx: number,
  cz: number,
  radius: number,
): {nonmotor: Track[]; motor: Track[]} {
  if (cx === this.lastDutyCx && cz === this.lastDutyCz && radius === this.lastDutyR && this.lastDutyTracks)
    return this.lastDutyTracks
  const key = `${cx.toFixed(2)},${cz.toFixed(2)},${radius.toFixed(1)}`
  const cached = this.dutyTracksCache.get(key)
  if (cached) {
    this.lastDutyCx = cx
    this.lastDutyCz = cz
    this.lastDutyR = radius
    this.lastDutyTracks = cached
    return cached
  }
  const rSq = radius ** 2
  const bridgeNm: Track[] = [],
    realNm: Track[] = [],
    virtNm: Track[] = []
  const bridgeMotor: Track[] = [],
    otherMotor: Track[] = []
  for (const list of this.exits.values())
    for (const t of list) {
      if (t.walk) continue
      const mx = (t.start.x + t.end.x) * 0.5,
        mz = (t.start.z + t.end.z) * 0.5
      if ((mx - cx) ** 2 + (mz - cz) ** 2 > rSq) continue
      if (t.kind === 'nonmotor') {
        if (!t.virtual) {
          if (t.gradeSeparated === 'jiefang') bridgeNm.push(t)
          else realNm.push(t)
        } else virtNm.push(t)
      } else if (t.kind === 'motor') {
        if (t.gradeSeparated === 'jiefang') bridgeMotor.push(t)
        else otherMotor.push(t)
      }
    }
  const motor = bridgeMotor.length ? [...bridgeMotor, ...otherMotor] : otherMotor
  const nonmotor = bridgeNm.length
    ? [...bridgeNm, ...realNm, ...virtNm]
    : realNm.length
      ? [...realNm, ...virtNm]
      : virtNm.length
        ? virtNm
        : this.dutyConfig.dutyOnly
          ? []
          : motor
  const result = {nonmotor, motor}
  this.dutyTracksCache.set(key, result)
  this.lastDutyCx = cx
  this.lastDutyCz = cz
  this.lastDutyR = radius
  this.lastDutyTracks = result
  return result
}
export function stepDutySpawns(
  this: Traffic,
  camera: Position,
  visible: ((point: Position) => boolean) | undefined,
  budget: number,
  warm = false,
): number {
  if (!this.dutyConfig.active || budget <= 0 || this.actors.length >= this.actorLimit) return budget
  let zones: readonly DutyZoneConfig[]
  if (this.dutyConfig.zones?.length) {
    zones = this.dutyConfig.zones
  } else {
    const z = this.defaultDutyZone
    z.center = this.dutyConfig.center ?? DEFAULT_DUTY_CENTER
    z.radius = this.dutyConfig.radius ?? DEFAULT_DUTY_RADIUS
    z.weights = this.dutyConfig.weights
    z.desiredCars = this.dutyConfig.desiredCars
    z.desiredScooters = this.dutyConfig.desiredScooters
    if (this.defaultDutyZones.length !== 1) this.defaultDutyZones = [z]
    zones = this.defaultDutyZones
  }
  const dutyOnly = Boolean(this.dutyConfig.dutyOnly)
  this.stepCamera = camera
  this.stepVisible = visible
  this.stepWarm = warm
  this.stepDutyOnly = dutyOnly
  const dutyHidden = this.checkDutyHidden
  const hl = this.dutyConfig.hiddenLifecycle
  const defaultScooters = Math.min(10, Math.max(4, Math.floor(this.actorLimit * 0.1)))
  for (const zone of zones) {
    if (budget <= 0 || this.actors.length >= this.actorLimit) break
    const {center, radius} = zone
    const corridorRadius = hl ? Math.max(radius + 160, 420) : radius
    if (Math.hypot(camera.x - center.x, camera.z - center.z) > corridorRadius + 160) continue
    const {nonmotor, motor} = this.getDutyTracks(center.x, center.z, corridorRadius)
    const rSq = corridorRadius ** 2
    let existingScooters = 0,
      existingCars = 0
    for (const actor of this.actors) {
      if (actor.leaving || actor.pendingRecycle) continue
      if ((actor.x - center.x) ** 2 + (actor.z - center.z) ** 2 > rSq) continue
      if (actor.kind === 'scooter') existingScooters++
      else if (actor.kind === 'car') existingCars++
    }
    const ov = this.getStoryOverride()
    const desiredScooters =
      ov?.desiredScooters ?? zone.desiredScooters ?? this.dutyConfig.desiredScooters ?? defaultScooters
    const desiredCars = ov?.desiredCars ?? zone.desiredCars ?? this.dutyConfig.desiredCars ?? (dutyOnly ? 8 : 0)
    const spawnCenter = dutyOnly ? {x: center.x, y: camera.y, z: center.z} : camera
    const searchR = hl ? Math.max(corridorRadius + 40, 460) : dutyOnly ? Math.max(240, radius + 20) : 200
    if (
      desiredCars > 0 &&
      existingCars < desiredCars &&
      motor.length &&
      budget > 0 &&
      this.actors.length < this.actorLimit
    ) {
      const carPool = this.collectCandidates(motor, spawnCenter, searchR)
      for (
        let attempt = 0;
        attempt < 28 && existingCars < desiredCars && budget > 0 && this.actors.length < this.actorLimit;
        attempt++
      ) {
        if (this.trySpawnFromPool(carPool, 'car', camera, dutyHidden, undefined, true, undefined, true, visible)) {
          existingCars++
          budget--
        }
      }
    }
    if (existingScooters < desiredScooters && nonmotor.length) {
      const pool = this.collectCandidates(nonmotor, spawnCenter, searchR)
      for (
        let attempt = 0;
        attempt < 28 && existingScooters < desiredScooters && budget > 0 && this.actors.length < this.actorLimit;
        attempt++
      ) {
        if (
          this.trySpawnFromPool(
            pool,
            'scooter',
            camera,
            dutyHidden,
            undefined,
            true,
            zone.weights ?? this.dutyConfig.weights,
            true,
            visible,
          )
        ) {
          existingScooters++
          budget--
        }
      }
    }
  }
  return budget
}
export function isProtectedInView(
  this: Traffic,
  pos: Position,
  camera: Position,
  visible?: (point: Position) => boolean,
): boolean {
  if (this.dutyConfig.hiddenLifecycle) return false
  if (visible !== undefined) {
    if (!visible(pos)) return false
    return (pos.x - camera.x) ** 2 + (pos.z - camera.z) ** 2 <= 130 * 130
  }
  if (!this.cityFlowEnabled) return false
  return (pos.x - camera.x) ** 2 + (pos.z - camera.z) ** 2 <= 130 * 130
}
