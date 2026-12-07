import * as THREE from 'three'
import {nearestFishingShore} from '../fishing/zones'
import {applyFine} from '../game/commerce'
import {getState} from '../game/state'
import type {Host} from '../play/host'
import {campusReturn} from './campus-return'
import {batteryOf, clearDamage, type DamageCause, damageOf, integrityOf, raiseDamage, relocateDamage} from './health'
import {buildDroneAsync, type DroneMesh, disposeDrone} from './models'
import {DRONE_IDS, type DroneId, drone} from './specs'
import {
  migrateLoadedWaterWrecks,
  type ShorePoint,
  type ShoreReturnProbes,
  type WreckMigrationCacheEntry,
  waterReturn,
} from './water-return'

const REPAIR_FEE = 10

export interface DroneWreckSummary {
  id: DroneId
  label: string
  cause: DamageCause
  x: number
  z: number
  since: number
}

export interface ActiveWreck {
  id: DroneId
  pos: THREE.Vector3
  mesh: DroneMesh
  cause: DamageCause
}

export interface WreckControllerDeps {
  host: Host
  groundAt: (x: number, z: number) => number
  loadedGroundAt?: (x: number, z: number) => number
  blockedAt?: (x: number, y: number, z: number) => boolean
  waterY?: (x: number, z: number) => number | null
  wetWaterAt?: (x: number, z: number, refY?: number) => number | null
  findDryShore?: (x: number, z: number, exclude: (x: number, z: number) => boolean) => ShorePoint | null
  updateNavTarget?: (oldX: number, oldZ: number, newX: number, newZ: number, name: string) => void
  isRcActive: () => boolean
  showHint: (text: string) => void
  hideHint: () => void
  renderHangar: () => void
  notifySlot: () => void
}

export function createWreckController(deps: WreckControllerDeps) {
  const {host} = deps
  let wreck: ActiveWreck | null = null
  let beacon: THREE.Group | null = null
  let repairButton: HTMLButtonElement | null = null
  let repairTimer = 0
  let findHint = ''
  let seekingId: DroneId | null = null
  let wreckScanAt = 0
  const migrationCache = new Map<DroneId, WreckMigrationCacheEntry>()

  const rawGroundAt = (x: number, z: number) => deps.loadedGroundAt?.(x, z) ?? deps.groundAt(x, z)

  function shoreProbes(
    x: number,
    z: number,
    extra?: {x: number; z: number} | null,
    refY?: number,
    force = false,
  ): ShoreReturnProbes {
    const prefer: {x: number; z: number}[] = []
    if (extra && Number.isFinite(extra.x) && Number.isFinite(extra.z)) prefer.push(extra)
    const walker = host.walker()
    if (walker?.active) prefer.push({x: walker.position.x, z: walker.position.z})
    const fishing = nearestFishingShore(x, z)
    if (fishing?.shore) prefer.push({x: fishing.shore.x, z: fishing.shore.z})
    return {
      wetWaterAt: deps.wetWaterAt,
      waterY: deps.waterY,
      groundAt: rawGroundAt,
      findWalkableDry: deps.findDryShore,
      blockedAt: deps.blockedAt,
      prefer,
      refY,
      force,
    }
  }

  function rescueWaterWreck(id: DroneId, extra?: {x: number; z: number} | null): ShorePoint | null {
    const damage = damageOf(id)
    if (!damage) return null
    const shore = waterReturn(
      damage.x,
      damage.z,
      shoreProbes(damage.x, damage.z, extra, damage.y, damage.cause === '落水'),
    )
    if (!shore) return null
    relocateDamage(id, shore)
    return shore
  }

  function syncRelocatedWreck(
    id: DroneId,
    prev: {x: number; y: number; z: number},
    shore: ShorePoint,
    notify: boolean,
  ) {
    const label = `${drone(id).short} 残骸`
    deps.updateNavTarget?.(prev.x, prev.z, shore.x, shore.z, label)
    if (wreck && wreck.id === id) {
      const y = shore.y + drone(id).height * 0.32
      wreck.pos.set(shore.x, y, shore.z)
      wreck.mesh.root.position.copy(wreck.pos)
      if (beacon) beacon.position.copy(wreck.pos)
      if (findHint) findHint = `${drone(id).short} 损坏在 ${spotText(shore.x, shore.z)}`
    }
    if (notify) {
      window.dispatchEvent(
        new CustomEvent('walk:toast', {
          detail: {text: `${drone(id).short} 残骸已冲上附近岸边，走近即可维修`, ms: 4200},
        }),
      )
    }
  }

  function recordCrash(
    id: DroneId,
    at: THREE.Vector3,
    home: {x: number; z: number},
    wreckMesh: DroneMesh,
    cause: DamageCause,
  ) {
    // IDOK-618: 摔进关着门的校园里走不过去，残骸改到校外公共街道上，走近时再重建模型。
    const back = campusReturn(at.x, at.z)
    // IDOK-1090: 炸进水里走不过去，残骸改到附近可步行岸边，避免沉在水底捡不到。
    const shore = back ? null : waterReturn(at.x, at.z, shoreProbes(at.x, at.z, home, at.y, cause === '落水'))
    const spot = shore ?? at
    raiseDamage(id, cause, {x: spot.x, y: spot.y, z: spot.z})
    migrationCache.delete(id)
    // IDOK-643: 成就 —— 炸机/潜水按原因记账（撞击按当前完整度折算损伤）。
    window.dispatchEvent(
      new CustomEvent('glol:drone-crash', {
        detail: {cause, damage: cause === '落水' || cause === '淋雨' ? 100 : Math.max(0, 100 - integrityOf(id))},
      }),
    )
    const restY = (shore ? shore.y : deps.groundAt(spot.x, spot.z)) + drone(id).height * 0.32
    wreckMesh.root.position.set(spot.x, restY, spot.z)
    wreckMesh.root.rotation.set(cause === '落水' ? 0 : 0.35, wreckMesh.root.rotation.y, 1.15)
    if (back) disposeDrone(wreckMesh)
    else wreck = {id, pos: wreckMesh.root.position.clone(), mesh: wreckMesh, cause}
    const toast = back
      ? `${drone(id).short} 掉进${back.name}，已送到校外路边，在机库点它就能导航过去`
      : shore
        ? `${drone(id).short} ${cause === '落水' ? '落水损坏' : `${cause}落入水中`}，已冲上附近岸边，走近或在机库点它就能导航去修`
        : `${drone(id).short} ${cause}损坏，走近它点击维修`
    window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: toast, ms: 5200}}))
  }

  function seekWreck(id: DroneId, quiet = false) {
    const before = damageOf(id)
    const shore = rescueWaterWreck(id)
    if (before && shore) syncRelocatedWreck(id, before, shore, false)
    const damage = damageOf(id)
    if (!damage) return
    // IDOK-613: 两台都摔了也能一台一台找 —— 换目标时把上一台的残骸模型收走（损坏记录还在，
    // 回头走近会重新生成），免得 `if (wreck) return` 把第二台永远挡在门外。
    if (wreck && wreck.id !== id) {
      if (repairTimer > 0) {
        repairTimer = 0
        host.walker()?.hold?.(false, 'repair')
      }
      disposeDrone(wreck.mesh)
      wreck = null
      hideBeacon()
    }
    if (!wreck || wreck.id !== id) {
      // Reloaded session: rebuild the wreck where it fell so the pilot can still walk there.
      if (seekingId !== id) {
        seekingId = id
        void buildDroneAsync(id)
          .then(built => {
            if (seekingId === id) seekingId = null
            if (wreck) {
              disposeDrone(built)
              return
            }
            const current = damageOf(id) ?? damage
            host.scene.add(built.root)
            built.root.position.set(current.x, deps.groundAt(current.x, current.z) + drone(id).height * 0.32, current.z)
            built.root.rotation.set(0.35, 0, 1.15)
            wreck = {id, pos: built.root.position.clone(), mesh: built, cause: current.cause}
            showBeacon(wreck.pos)
          })
          .catch(error => {
            if (seekingId === id) seekingId = null
            console.warn('drone wreck rebuild', error)
          })
      }
    } else {
      if (Math.hypot(wreck.pos.x - damage.x, wreck.pos.z - damage.z) > 1) {
        const y = deps.groundAt(damage.x, damage.z) + drone(id).height * 0.32
        wreck.pos.set(damage.x, y, damage.z)
        wreck.mesh.root.position.copy(wreck.pos)
      }
      showBeacon(wreck.pos)
    }
    findHint = `${drone(id).short} 损坏在 ${spotText(damage.x, damage.z)}`
    updateRepairButton()
    if (!quiet) {
      window.dispatchEvent(
        new CustomEvent('walk:toast', {detail: {text: `跟着绿色光柱去修 ${drone(id).short}`, ms: 3600}}),
      )
    }
  }

  function spotText(x: number, z: number) {
    const walker = host.walker()
    const from = walker?.active ? walker.position : host.camera.position
    const dx = x - from.x
    const dz = z - from.z
    const dist = Math.hypot(dx, dz)
    const bearing = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360
    const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']
    const dir = names[Math.round(bearing / 45) % 8]
    return `${dist.toFixed(0)} m ${dir}`
  }

  function showBeacon(at: THREE.Vector3) {
    hideBeacon()
    const group = new THREE.Group()
    group.name = 'drone-wreck-beacon'
    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.9, 26, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x3ddc84,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    column.position.y = 13
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.4, 2.2, 24),
      new THREE.MeshBasicMaterial({
        color: 0x3ddc84,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.12
    ring.name = 'ring'
    group.add(column, ring)
    group.position.copy(at)
    host.scene.add(group)
    beacon = group
  }

  function hideBeacon() {
    if (!beacon) return
    host.scene.remove(beacon)
    beacon.traverse(node => {
      const m = node as THREE.Mesh
      m.geometry?.dispose?.()
      const material = m.material as THREE.Material | undefined
      material?.dispose?.()
    })
    beacon = null
  }

  function updateRepairButton() {
    if (!wreck) {
      repairButton?.remove()
      repairButton = null
      return
    }
    const walker = host.walker()
    const from = walker?.active ? walker.position : host.camera.position
    // IDOK-613: 7 m 是四舍五入后的边界，站到 7.0 m 也该能修 —— 放到 8 m，别让人再挪半步。
    const near = Math.hypot(wreck.pos.x - from.x, wreck.pos.z - from.z) < 8
    // IDOK-530: 走开就立刻打断 —— 人跑了，手上那把螺丝刀也得停。
    if (repairTimer > 0 && !near) {
      repairTimer = 0
      walker?.hold?.(false, 'repair')
      window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text: '离得太远，维修中断了', ms: 3200}}))
    }
    if (!near && repairTimer <= 0) {
      repairButton?.remove()
      repairButton = null
      return
    }
    if (!repairButton) {
      repairButton = document.createElement('button')
      repairButton.className = 'drone-repair'
      repairButton.type = 'button'
      repairButton.onclick = () => {
        if (repairTimer > 0) {
          repairTimer = 0
          host.walker()?.hold?.(false, 'repair')
          paintRepair()
          return
        }
        // IDOK-613: 维修要 10 元，钱不够就别让人白蹲 30 秒。
        if (getState().money < REPAIR_FEE) {
          window.dispatchEvent(
            new CustomEvent('walk:toast', {detail: {text: `维修需要 ¥${REPAIR_FEE}，余额不足`, ms: 3200}}),
          )
          return
        }
        repairTimer = 30
        // 维修中不能走：按住 walker 的操控，进度条才站得住。
        host.walker()?.hold?.(true, 'repair')
        paintRepair()
      }
      document.body.append(repairButton)
    }
    paintRepair()
  }

  function paintRepair() {
    if (!repairButton || !wreck) return
    const running = repairTimer > 0
    repairButton.classList.toggle('on', running)
    const left = Math.max(0, repairTimer)
    const pct = Math.min(100, Math.max(0, ((30 - left) / 30) * 100))
    repairButton.innerHTML = running
      ? `<b>维修中 ${left.toFixed(1)}s</b><i><u style="width:${pct.toFixed(1)}%"></u></i><span>走开就会中断 · 再点暂停 · 完工扣 ¥${REPAIR_FEE}</span>`
      : `<b>维修 ${wreck.cause}损坏的${drone(wreck.id).short} · ¥${REPAIR_FEE}</b><i><u style="width:0%"></u></i><span>站在机身旁边点这里，需要 30 秒 · 余额 ¥${getState().money}</span>`
  }

  function stepRepair(dt: number) {
    if (beacon) {
      const ring = beacon.getObjectByName('ring')
      if (ring) ring.scale.setScalar(1 + Math.sin(performance.now() / 320) * 0.18)
    }
    if (!wreck) return
    if (findHint) {
      const damage = damageOf(wreck.id)
      if (damage) deps.showHint(`修复点 · ${spotText(damage.x, damage.z)}`)
    }
    updateRepairButton()
    if (repairTimer <= 0) return
    repairTimer -= dt
    paintRepair()
    if (repairTimer > 0) return
    // 30 秒到：先松手、再扣维修费，然后让机身回仓。
    repairTimer = 0
    host.walker()?.hold?.(false, 'repair')
    const id = wreck.id
    const damage = damageOf(id)
    if (damage) {
      // 先确认余额还够，别让 applyFine 只扣到一半、机身却没修好。
      if (getState().money < REPAIR_FEE) {
        paintRepair()
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: `维修需要 ¥${REPAIR_FEE}，余额不足，机身还没修好`, ms: 4200}}),
        )
        return
      }
      window.dispatchEvent(new CustomEvent('glol:drone-repair', {detail: {id}}))
      const fee = applyFine({
        amount: REPAIR_FEE,
        reason: `drone_repair:${id}`,
        idempotencyKey: `drone-repair:${id}:${damage.since}`,
      })
      if (!fee.ok || (fee.code !== 'IDEMPOTENT_REPLAY' && fee.charged < REPAIR_FEE)) {
        paintRepair()
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: `维修需要 ¥${REPAIR_FEE}，余额不足，机身还没修好`, ms: 4200}}),
        )
        return
      }
    }
    disposeDrone(wreck.mesh)
    wreck = null
    seekingId = null
    migrationCache.delete(id)
    hideBeacon()
    findHint = ''
    deps.hideHint()
    repairButton?.remove()
    repairButton = null
    clearDamage(id, Math.max(35, batteryOf(id)))
    deps.renderHangar()
    deps.notifySlot()
    window.dispatchEvent(
      new CustomEvent('walk:toast', {detail: {text: `${drone(id).short} 维修完成，机库可以重新取用`, ms: 4200}}),
    )
  }

  /** IDOK-618: 远处重建的残骸走近后落到地上。 */
  function settleWreck() {
    if (!wreck || !host.walker()?.active) return
    const y = deps.groundAt(wreck.pos.x, wreck.pos.z) + drone(wreck.id).height * 0.32
    if (Math.abs(y - wreck.pos.y) < 0.3) return
    wreck.pos.y = wreck.mesh.root.position.y = y
    if (beacon) beacon.position.y = y
  }

  function autoSeekNearby() {
    // 只在地面上找人：飞在天上时不为了 40 m 外的残骸去建模型。
    if (deps.isRcActive()) return
    const now = performance.now()
    if (now < wreckScanAt) return
    wreckScanAt = now + 1500
    // IDOK-1090: 旧存档水中残骸只要对应分块加载就绪即迁回岸边（不限于 48 m），同步刷新导航与地图残骸。
    migrateLoadedWaterWrecks({
      ids: DRONE_IDS,
      tileRevision: host.stream.tileRevision,
      damageOf,
      isTileLoaded: (x, z) => Number.isFinite(rawGroundAt(x, z)),
      rescue: id => rescueWaterWreck(id),
      onRelocated: (id, prev, shore) => syncRelocatedWreck(id, prev, shore, true),
      cache: migrationCache,
    })
    const walker = host.walker()
    const from = walker?.active ? walker.position : host.camera.position
    // 已经有一台残骸就在附近，就别为了另一台反复换模型。
    if (wreck && Math.hypot(wreck.pos.x - from.x, wreck.pos.z - from.z) < 48) {
      settleWreck()
      return
    }
    let best: DroneId | null = null
    let bestDist = 48
    for (const id of DRONE_IDS) {
      if (wreck?.id === id) continue
      const damage = damageOf(id)
      if (!damage) continue
      const distance = Math.hypot(damage.x - from.x, damage.z - from.z)
      if (distance < bestDist) {
        bestDist = distance
        best = id
      }
    }
    if (best) seekWreck(best, true)
  }

  return {
    recordCrash,
    seekWreck,
    stepRepair,
    autoSeekNearby,
    wrecks: (): DroneWreckSummary[] =>
      DRONE_IDS.flatMap(id => {
        const damage = damageOf(id)
        if (!damage) return []
        return [
          {id, label: `${drone(id).short} 残骸`, cause: damage.cause, x: damage.x, z: damage.z, since: damage.since},
        ]
      }),
    debugRepair: (seconds: number) => {
      if (!wreck) return null
      repairTimer = Math.max(0, seconds)
      paintRepair()
      return repairTimer
    },
    get active() {
      return wreck
    },
    get repairTimer() {
      return repairTimer
    },
    get findHint() {
      return findHint
    },
    resetCache() {
      migrationCache.clear()
    },
  }
}
