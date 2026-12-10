import type * as THREE from 'three'
import {getState, type OwnedPersonalEbike} from '../../game/state'
import {avatar} from '../../look/avatar'
import {clearAvatarPose} from '../../walk/avatar-rig'
import {knockdown} from '../../walk/knockdown'
import type {WalkCtx} from '../../walk/walker-ctx'
import {type AssetsCategory, type AssetsStageHandle, createAssetsStage} from './stage'
import {type AssetsUiHandle, createAssetsUi} from './ui'

export interface OpenAssetsOptions {
  category?: AssetsCategory
  vehicleId?: string
  celebrate?: boolean
}

export interface AssetsViewController {
  open(opts?: OpenAssetsOptions | null): boolean
  close(): void
  isOpen(): boolean
  refreshClothing(): void
  update(dt: number): void
  render(renderer: THREE.WebGLRenderer): boolean
  dispose(): void
}

function canMountClothingFigure(ctx: WalkCtx): boolean {
  return !(
    ctx.rides?.car ||
    ctx.inDeepSwim() ||
    ctx.crashSession ||
    ctx.standUpSession ||
    ctx.pickupSession ||
    knockdown.isDown
  )
}

function ownedVehicleById(vehicleId?: string): OwnedPersonalEbike | null {
  const garage = getState().garage
  if (vehicleId && garage.vehicles[vehicleId]) return garage.vehicles[vehicleId]
  if (garage.activeVehicleId && garage.vehicles[garage.activeVehicleId]) return garage.vehicles[garage.activeVehicleId]
  const all = Object.values(garage.vehicles).sort((a, b) => a.purchasedAt - b.purchasedAt)
  return all[all.length - 1] ?? null
}

/**
 * 专属 3D「我的资产」控制器：
 * - 统一承载一级「服装 / 车辆」切换、二级详细资产查看与即时换装，以及首次购买电动车后的提车庆祝动画。
 * - 进入时挂起钓鱼与步行输入、释放鼠标锁、保存街面相机；退出时原样归还角色与视角。
 */
export function createAssetsView(ctx: WalkCtx): AssetsViewController {
  let stage: AssetsStageHandle | null = null
  let ui: AssetsUiHandle | null = null
  let active = false
  let figurePrepared = false
  let savedPose: {
    yaw: number
    pitch: number
    arm: number
    figurePos: THREE.Vector3
    figureYaw: number
    camPos: THREE.Vector3
    camQuat: THREE.Quaternion
    fov: number
  } | null = null

  function ensureStage(): AssetsStageHandle {
    if (!stage) stage = createAssetsStage()
    return stage
  }

  function prepareFigureForClothing() {
    ctx.firstPersonHidden = false
    ctx.figure.visible = true
    if (ctx.traveller) {
      ctx.traveller.visible = true
      ctx.traveller.position.set(0, 0, 0)
      ctx.traveller.rotation.set(0, 0, 0)
      ctx.traveller.scale.setScalar(1)
    }
    if (!figurePrepared) {
      const curPos = ctx.sim.getCachedBodyPose()
      ctx.swim?.present(0, curPos.x, curPos.z, ctx.facing, ctx.camera.position, false)
      ctx.emote.reset()
      ctx.smoking?.resetPose()
      ctx.holdLayer.reset()
      ctx.locomotion.halt()
      clearAvatarPose(ctx.figure)
      ctx.restoreFootLocomotion(avatar.clips.idle)
      ctx.mixer.update(0)
      ctx.avatarRig.syncPose()
      figurePrepared = true
    }
    ctx.outfitController.clearPreview()
    ctx.outfitController.applyEquipped(getState().wardrobe.equipped, {
      ridingEbike: false,
      autoHelmetOnRide: getState().wardrobe.autoHelmetOnRide,
    })
    ctx.avatarRig.syncPose()
  }

  function finishClose(confirmedCelebrate: boolean, summonVehicleId?: string) {
    if (!active) return
    active = false
    ui?.close()
    stage?.close(ctx.scene)
    delete document.body.dataset.assetsOpen
    delete ctx.canvas.dataset.assetsStage

    const restored = savedPose
    savedPose = null
    if (ctx.savedStreetPose === restored) ctx.savedStreetPose = null
    ctx.firstPersonHidden = false
    ctx.figure.visible = ctx.active
    if (restored) {
      ctx.camera.fov = restored.fov
      ctx.camera.updateProjectionMatrix()
      ctx.yaw = restored.yaw
      ctx.pitch = restored.pitch
      ctx.arm = restored.arm
      ctx.figure.position.copy(restored.figurePos)
      ctx.figure.rotation.set(0, restored.figureYaw, 0)
      ctx.camera.position.copy(restored.camPos)
      ctx.camera.quaternion.copy(restored.camQuat)
      if (ctx.active) ctx.follow(0, true)
    }
    if (figurePrepared) {
      if (ctx.rides?.boat && !ctx.rides?.freeBoat) ctx.sit()
      else if (ctx.rides?.bike || ctx.rides?.freeBoat) ctx.stopLocomotionActions()
      ctx.syncWalkOutfit()
      figurePrepared = false
    }
    ctx.holds.set('shop', false)
    ctx.input.clearTransientInput(true)
    ctx.fishing?.resume()

    if (summonVehicleId) {
      ctx.summonPersonalWithToast(summonVehicleId)
    } else if (confirmedCelebrate && (!ctx.verify || ctx.stuntMode)) {
      const isTouch = document.documentElement.dataset.inputMode === 'touch'
      window.dispatchEvent(
        new CustomEvent('walk:toast', {
          detail: {
            text: isTouch
              ? '新车已入库！随时点左上「互动」→「我的电动车」一键召唤'
              : '新车已入库！随时按 L 打开互动菜单 →「我的电动车」一键召唤',
            ms: 3600,
          },
        }),
      )
    }
  }

  function ensureUi(): AssetsUiHandle {
    if (ui) return ui
    ui = createAssetsUi({
      onSelectCategory(next) {
        if (next === 'clothing') {
          if (!canMountClothingFigure(ctx)) {
            ui?.setStatus('请先上岸、下车或站稳后再试穿服装')
            return false
          }
          prepareFigureForClothing()
          ensureStage().showClothing(ctx.figure, ctx.soleOffset, ui?.getClothingTab() ?? 'presets')
          return true
        }
        const veh = ui?.getSelectedVehicle() ?? ownedVehicleById()
        ensureStage().showVehicle(veh, false, veh ? ctx.SHOWROOM_SIGNATURES[veh.modelId]?.modelId : undefined)
        return true
      },
      onSelectClothingTab(tab) {
        stage?.setClothingTab(tab)
      },
      onSelectVehicle(vehicle) {
        ensureStage().showVehicle(
          vehicle,
          false,
          vehicle ? ctx.SHOWROOM_SIGNATURES[vehicle.modelId]?.modelId : undefined,
        )
      },
      onVehicleVisualChanged(vehicle) {
        stage?.refreshVehicleVisual(vehicle, vehicle ? ctx.SHOWROOM_SIGNATURES[vehicle.modelId]?.modelId : undefined)
      },
      onOutfitChanged() {
        prepareFigureForClothing()
        stage?.pulseSwap()
      },
      onSummonVehicle(vehicleId) {
        finishClose(false, vehicleId)
      },
      onDrag(dx, dy) {
        stage?.drag(dx, dy)
      },
      onZoom(delta) {
        stage?.zoom(delta)
      },
      onViewPreset(preset) {
        stage?.turnTo(preset)
      },
      onToggleHeadlight() {
        const s = ensureStage()
        const next = !s.isHeadlightOn()
        s.setHeadlight(next)
        return next
      },
      onExpandFromCelebrate() {
        stage?.setCelebrateLayout(false)
      },
      onClose(confirmedCelebrate) {
        finishClose(confirmedCelebrate)
      },
    })
    return ui
  }

  return {
    open(opts) {
      const o = opts ?? {}
      if (!ctx.active) return false
      if (ctx.shopOverlay?.isOpen()) ctx.shopOverlay.close('user')
      const wantCategory: AssetsCategory = o.category ?? 'clothing'
      if (wantCategory === 'clothing' && !canMountClothingFigure(ctx)) {
        if (!ctx.verify || ctx.stuntMode) {
          window.dispatchEvent(
            new CustomEvent('walk:toast', {detail: {text: '请先上岸、下车或站稳后再查看服装资产', ms: 2400}}),
          )
        }
        return false
      }

      if (!active) {
        ctx.fishing?.suspend()
        ctx.input.clearTransientInput(true)
        ctx.holds.set('shop', true)
        ctx.external = null
        ctx.rides?.stop()
        ctx.vx = ctx.vz = 0
        if (document.pointerLockElement) document.exitPointerLock?.()
        savedPose = {
          yaw: ctx.yaw,
          pitch: ctx.pitch,
          arm: ctx.arm,
          figurePos: ctx.figure.position.clone(),
          figureYaw: ctx.figure.rotation.y,
          camPos: ctx.camera.position.clone(),
          camQuat: ctx.camera.quaternion.clone(),
          fov: ctx.camera.fov,
        }
        ctx.savedStreetPose = savedPose
        ctx.smoking?.setFirstPerson(false)
        ctx.smokeMeter?.hide()
        active = true
        document.body.dataset.assetsOpen = '1'
        ctx.canvas.dataset.assetsStage = ''
      }

      const handleUi = ensureUi()
      const handleStage = ensureStage()
      const vehicle = wantCategory === 'vehicle' ? ownedVehicleById(o.vehicleId) : null
      handleUi.open({
        category: wantCategory,
        vehicleId: vehicle?.id,
        celebrate: Boolean(o.celebrate && wantCategory === 'vehicle' && vehicle),
      })
      handleStage.open({stageEl: handleUi.getStageEl()})
      if (wantCategory === 'clothing') {
        prepareFigureForClothing()
        handleStage.showClothing(ctx.figure, ctx.soleOffset, handleUi.getClothingTab())
      } else {
        handleStage.showVehicle(
          vehicle,
          Boolean(o.celebrate && vehicle),
          vehicle ? ctx.SHOWROOM_SIGNATURES[vehicle.modelId]?.modelId : undefined,
        )
      }
      return true
    },

    close() {
      finishClose(false)
    },

    isOpen: () => active,

    refreshClothing() {
      if (!active || !stage || stage.getCategory() !== 'clothing') return
      prepareFigureForClothing()
      stage.refreshClothing(ctx.soleOffset)
      ui?.refresh()
    },

    update(dt) {
      if (!active || !stage) return
      if (stage.getCategory() === 'clothing') {
        ctx.mixer.update(dt)
        ctx.avatarRig.syncPose()
      }
      stage.update(dt)
    },

    render(renderer) {
      if (!active || !stage) return false
      return stage.render(renderer)
    },

    dispose() {
      if (active) finishClose(false)
      ui?.dispose()
      ui = null
      stage?.dispose()
      stage = null
    },
  }
}
