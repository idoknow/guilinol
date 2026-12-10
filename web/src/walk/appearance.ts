// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from walk/index.ts (IDOK-1128)
// Walker: outfit sync and the live avatar hot swap on glol:avatar-change (moved from walk/index.ts, IDOK-1128).
import {getState as getGameState} from '../game/state'
import {currentAvatar, characterModel, disposeCharacterParts, styleCharacter} from './character'
import type * as THREE from 'three'
import {knockdown} from './knockdown'
import {isAssetsViewOpen, refreshAssetsViewClothing} from './shop-hooks'
import type {WalkCtx} from './walker-ctx'

export function syncWalkOutfit(ctx: WalkCtx, w = getGameState().wardrobe) {
  const inFitting = Boolean(ctx.fittingStage?.isActive() || isAssetsViewOpen(ctx))
  ctx.outfitController.applyEquipped(
    !inFitting && ctx.trafficVolunteerActive ? ctx.TRAFFIC_VOLUNTEER_OUTFIT : w.equipped,
    {
      ridingEbike: !inFitting && Boolean(ctx.rides?.bike && ctx.rides.rideKind !== 'bicycle'),
      autoHelmetOnRide: w.autoHelmetOnRide,
    },
  )
}

export function installAvatarChange(ctx: WalkCtx) {
  window.addEventListener('glol:avatar-change', async () => {
    const a = currentAvatar(),
      version = ++ctx.appearanceVersion
    if (!a || !ctx.avatarRig.skinnedMesh) return
    const nextMeshKey = ctx.avatarMeshKey(a)
    // Seamless zero-flicker hot swap when only clothing changed (e.g. wardrobe/shop equip or outfit-only creator edit).
    if (nextMeshKey === ctx.appliedMeshKey) {
      ctx.syncWalkOutfit()
      return
    }
    const fresh = await characterModel(a)
    if (version !== ctx.appearanceVersion) {
      disposeCharacterParts(fresh.scene)
      disposeCharacterParts(fresh.scene.userData.creatorHair)
      return
    }
    const mesh = fresh.scene.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh
    ctx.emote.reset()
    ctx.smoking?.dispose()
    ctx.smoking = undefined
    ctx.holdLayer.reset()
    ctx.outfitController.dispose()
    for (const name of ['creator-body-outline', 'creator-face', 'creator-hair', 'creator-skirt']) {
      const part = ctx.figure.getObjectByName(name)
      if (part) {
        part.removeFromParent()
        disposeCharacterParts(part)
      }
    }
    ctx.avatarRig.skinnedMesh.geometry.dispose()
    ctx.avatarRig.skinnedMesh.geometry = mesh.geometry
    const oldMaterial = ctx.avatarRig.skinnedMesh.material
    for (const mat of Array.isArray(oldMaterial) ? oldMaterial : [oldMaterial]) mat.dispose()
    ctx.avatarRig.skinnedMesh.material = mesh.material
    ctx.figure
      .getObjectByName('CreatorProportions')!
      .scale.copy(fresh.scene.getObjectByName('CreatorProportions')!.scale)
    ctx.locomotion.setBody(a.body)
    ctx.figure.userData.creatorHair = fresh.scene.userData.creatorHair
    ctx.outfitController = styleCharacter(ctx.figure, ctx.avatarRig, a)
    ctx.appliedMeshKey = nextMeshKey
    ctx.syncWalkOutfit()
    if (ctx.fittingStage?.isActive()) ctx.fittingStage.refreshSubject(ctx.soleOffset)
    if (isAssetsViewOpen(ctx)) refreshAssetsViewClothing(ctx)
    if (
      ctx.active &&
      !ctx.fittingStage?.isActive() &&
      !ctx.rides?.bike &&
      !ctx.rides?.car &&
      !ctx.rides?.boat &&
      !ctx.crashSession &&
      !ctx.standUpSession &&
      !ctx.pickupSession &&
      !knockdown.isDown
    )
      ctx.restoreFootLocomotion()
  })
}
