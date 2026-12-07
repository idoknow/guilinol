// 交通执勤玩法的接线：执勤警员、解放桥栏杆、执勤交通、十字街信号灯，以及执勤控制器与罚单终端、道具、摔倒命令的桥。
// IDOK-1128 从 main.ts 拆出，创建顺序不变。执勤任务在 `gameplay` 槽推进，执勤交通和信号灯在 `traffic` 槽，警员在 `npc` 槽。
import * as THREE from 'three'
import {
  createJiefangRailingsVisual,
  createTrafficDuty,
  DUTY_ZONES,
  getActiveFineTerminalSession,
  JIEFANG_DUTY_ZONE,
  mountAllDutyOfficers,
  mountShizijieSignalsOverlay,
  openFineTerminal,
  sharedCitationLedger,
  shouldEnableDutyEntryShortcut,
  type DutyTrafficBridge,
} from '../traffic-duty'
import {createDutyTraffic} from '../traffic/duty-traffic'
import {playerCommands} from '../walk/commands'
import {isModalOrOverlayOpen} from '../walk/input-guard'
import {mpEnabled} from '../ui/mp-pref'
import {isDown as isKnockdownDown} from '../walk/knockdown'
import type {BootLive, ShowToast, WalkTo} from './live'

export function mountDutyWiring(ctx: {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  live: BootLive
  sampleMissionGroundY: (x: number, z: number) => number
  view: {readonly cachedViewW: number; readonly cachedViewH: number}
  walkTo: WalkTo
  showToast: ShowToast
}) {
  const {scene, camera, renderer, live, sampleMissionGroundY, view, walkTo, showToast} = ctx
  const dutyGroundAt = (x: number, z: number, y?: number, car = false) => {
    const refY = y ?? 200
    const v = live.walker?.active
      ? (car ? live.walker.carSupportAt(x, z, refY) : live.walker.supportAt(x, z, refY))?.y
      : sampleMissionGroundY(x, z)
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined
  }
  let dutyKeepsOfficers = false
  const dutyOfficers = mountAllDutyOfficers(scene, dutyGroundAt, {keepIf: () => dutyKeepsOfficers})
  const jiefangRailings = createJiefangRailingsVisual()
  // The upgraded jiefang_bridge.glb carries AaaHai's physical flower median (z=0) and planter hedges/guardrails (z=+-11.64).
  jiefangRailings.group.visible = false
  scene.add(jiefangRailings.group)
  const dutyTraffic = createDutyTraffic({scene, camera, sampleGround: dutyGroundAt})
  const dutyTrafficBridge: DutyTrafficBridge = {
    start: () => dutyTraffic.start(),
    stop: () => dutyTraffic.stop(),
    getTraffic: () => dutyTraffic.getTraffic(),
    getActors: () => dutyTraffic.getActors(),
    onPlayerHit: cb => dutyTraffic.onPlayerHit(cb),
    onPlayerHorn: cb => dutyTraffic.onPlayerHorn(cb),
    notifyViolatorCited: actor => dutyTraffic.notifyViolatorCited(actor),
    commandHalt: (origin, opts) => dutyTraffic.commandHalt(origin, opts),
    onViolatorPulledOver: (actor, durationSec) => dutyTraffic.onViolatorPulledOver(actor, durationSec),
    onTicketReceived: (actor, receipt) => dutyTraffic.onTicketReceived(actor, receipt),
    getActorHandBone: (actor, side) => dutyTraffic.getActorHandBone(actor, side),
    releaseViolator: actor => dutyTraffic.releaseViolator(actor),
  }
  const shizijieSignals = mountShizijieSignalsOverlay(scene, {groundAt: dutyGroundAt})
  const dutyProjVec = new THREE.Vector3()
  let activeFineTargetActor: import('../traffic/sim').Actor | null = null
  const walkerFootPos = () => (live.walker?.active ? (live.walker.footPosition ?? live.walker.position) : null)
  const dutyEntryShortcut = shouldEnableDutyEntryShortcut({search: location.search})
  live.trafficDuty = createTrafficDuty({
    // IDOK-949: 联机时辅警岗位由 RT 仲裁（同时只一人、账号冷却 30 分钟）；单机不占岗。
    requestSlot: lost =>
      mpEnabled() ? (live.walker?.net?.dutySlot.claim(lost) ?? Promise.resolve('联机尚未就绪')) : undefined,
    releaseSlot: () => live.walker?.net?.dutySlot.leave(),
    cooldownSec: () => live.walker?.net?.dutySlot.remaining() ?? 0,
    getPlayerPos: walkerFootPos,
    getPlayerYaw: () => live.walker?.yaw ?? 0,
    getPlayerObject: () => live.walker?.figure ?? null,
    isWalking: () => !!live.walker?.active,
    isPaused: () => live.paused || !!live.tour?.map?.active,
    isUiBlocked: () => {
      const ft = getActiveFineTerminalSession()
      return (
        isModalOrOverlayOpen() || document.body.dataset.photo === 'on' || (Boolean(ft) && ft?.getPhase() !== 'deliver')
      )
    },
    getOfficerPos: () => dutyOfficers.officers.jiefang.position,
    getOfficerYaw: () => JIEFANG_DUTY_ZONE.spot.yaw,
    getOfficerObject: () => dutyOfficers.officers.jiefang.officerRoot,
    officerNpc: dutyOfficers.officers.jiefang,
    camera,
    renderer,
    scene,
    projectToScreen: worldPos => {
      dutyProjVec.set(worldPos.x, worldPos.y, worldPos.z).project(camera)
      return {
        x: (1 + dutyProjVec.x) * 0.5 * view.cachedViewW,
        y: (1 - dutyProjVec.y) * 0.5 * view.cachedViewH,
        visible:
          dutyProjVec.z >= -1 && dutyProjVec.z <= 1 && Math.abs(dutyProjVec.x) <= 1 && Math.abs(dutyProjVec.y) <= 1,
      }
    },
    onOfficerStateChange: state => {
      dutyKeepsOfficers = state !== 'available'
      dutyOfficers.setJiefangState(state)
    },
    onOfficerExpression: expr => dutyOfficers.officers.jiefang.setExpression(expr),
    onOfficerLookTarget: pos => dutyOfficers.officers.jiefang.setLookTarget(pos),
    onDutyStateChange: active => {
      live.walker?.setTrafficVolunteerMode?.(active)
      if (!active) live.walker?.setDutyGear?.({hasWhistle: false, hasFlag: false})
    },
    trafficBridge: dutyTrafficBridge,
    fineTerminal: {
      openFineTerminal: req => {
        activeFineTargetActor = req.actor
        if (!camera.parent) scene.add(camera)
        const opened = openFineTerminal({
          actor: req.actor,
          violation: req.violation,
          violations: req.violations,
          fineYuan: req.fineYuan,
          plateNo: req.plateNo ?? req.plate,
          zoneName: req.zoneName,
          vehicleSubtype: req.vehicleSubtype,
          getPlayerPos: req.getPlayerPos ?? walkerFootPos,
          ledger: sharedCitationLedger,
          enforceDuplicateCheck: true,
          printerMountMode: 'hand',
          handAnchor: live.walker?.handAnchor?.() ?? null,
          firstPersonCamera: camera,
          dutyProps: req.dutyProps ?? live.walker?.getDutyPropsHandle?.() ?? live.walker?.dutyPropsHandle ?? null,
          violatorObject3D: req.violatorObject3D ?? null,
          getActorHandBone: (actor, side) => dutyTrafficBridge.getActorHandBone?.(actor, side) ?? null,
          resolveViolatorHandBone: (actor, side) =>
            dutyTrafficBridge.getActorHandBone?.(actor, side ?? 'right') ?? null,
          closeupCamera: req.closeupCamera ?? camera,
          onToast: msg => showToast(msg, 2400),
          onPhaseChange: (phase, snap) => {
            if (typeof document !== 'undefined' && document.body) {
              document.body.dataset.tdTerminalPhase = phase
            }
            req.onPhaseChange?.(phase, snap)
          },
        })
        void opened.finally(() => {
          if (activeFineTargetActor === req.actor) activeFineTargetActor = null
          if (typeof document !== 'undefined' && document.body) {
            delete document.body.dataset.tdTerminalPhase
          }
        })
        return opened
      },
      isOpen: () => Boolean(getActiveFineTerminalSession()),
      isDelivering: () => getActiveFineTerminalSession()?.getPhase() === 'deliver',
      isHandingOver: () => Boolean(getActiveFineTerminalSession()?.getSnapshot().isHandingOver),
      confirmDeliver: () => Boolean(getActiveFineTerminalSession()?.confirmDeliver()),
      getTargetActor: () => activeFineTargetActor,
      close: () => {
        activeFineTargetActor = null
        if (typeof document !== 'undefined' && document.body) {
          delete document.body.dataset.tdTerminalPhase
        }
        getActiveFineTerminalSession()?.cancel('disposed')
      },
    },
    propsBridge: {
      grantGear: g => live.walker?.setDutyGear?.(g),
      clearGear: () => live.walker?.setDutyGear?.({hasWhistle: false, hasFlag: false}),
      playGesture: kind => live.walker?.playDutyGesture?.(kind),
      setWhistleAlwaysAtMouth: on => live.walker?.setWhistleAlwaysAtMouth?.(on),
      getHandle: () => live.walker?.getDutyPropsHandle?.() ?? live.walker?.dutyPropsHandle ?? null,
    },
    knockdownBridge: {
      // 角色状态归 walker：执勤只排命令，walker 在下一帧控制前处理（IDOK-929）。
      triggerKnockdown: (kind, dir, severity) => {
        if (live.trafficDuty && !live.trafficDuty.canStartKnockdown()) return
        playerCommands.knockdown('traffic-duty', kind === 'ebike_fall' ? 'bike_crash' : kind, dir, severity, {
          yaw: live.walker?.yaw ?? 0,
        })
      },
      isDown: () => isKnockdownDown(),
    },
    onDutyBoundaryClamp: clamped => live.walker?.clampPosition?.(clamped),
    onToast: (text, ms) => showToast(text, ms),
    enableEntryShortcut: dutyEntryShortcut,
    alwaysShowEntry: dutyEntryShortcut,
    onTeleportToZone: dutyEntryShortcut
      ? zoneId => {
          const z = DUTY_ZONES.find(item => item.id === zoneId) ?? DUTY_ZONES[0]
          return walkTo(z.teleport.x, z.teleport.z, z.teleport.yaw, 'traffic-duty', z.name, undefined, z.teleport.y)
        }
      : undefined,
    arbiterWired: true,
  })
  live.walker?.setTrafficDuty?.(live.trafficDuty)
  return {dutyOfficers, jiefangRailings, dutyTraffic, shizijieSignals, walkerFootPos}
}
