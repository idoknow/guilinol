// biome-ignore-all lint/complexity/useOptionalChain: moved verbatim from walk/index.ts (IDOK-1128)
// Walker: lazy fishing session, swim system setup and the fishing hotbar events (moved from walk/index.ts, IDOK-1128).
import {knockdown} from './knockdown'
import {avatar} from '../look/avatar'
import {standsClear, openWater} from '../fishing/surface'
import {walkConfig as cfg} from './config'
import {createSwimSystem} from '../swim'
import {recoverFromChunkError} from '../ui/update-check'
import type {WalkCtx} from './walker-ctx'

export function makeLoadFishing(ctx: WalkCtx) {
  return () =>
    (ctx.fishingLoad ??= import('../fishing/session')
      .then(
        module =>
          (ctx.fishing = module.createFishing(
            {
              canUse: () =>
                ctx.active &&
                !ctx.isPassengerRiding() &&
                !ctx.combat.f.down &&
                !knockdown.isDown &&
                !ctx.rides?.bike &&
                !ctx.rides?.boat &&
                !ctx.rides?.car &&
                !ctx.shopOverlay?.isOpen() &&
                !document.querySelector('.hotbar[hidden]'),
              position: () => ctx.sim.body.translation(),
              heading: () => ctx.facing - avatar.yaw - Math.PI,
              onLand: (x, z) => {
                const tile = ctx.sim.tileAt(x, z),
                  data = tile && ctx.stream.loaded.get(tile)
                return (
                  !!tile &&
                  !!data &&
                  data.water[Math.round((z - tile.z) / 4) * 65 + Math.round((x - tile.x) / 4)] === -32768
                )
              },
              // 水面按 4 m 网格记录，比实际岸线粗：脚底高出水面就是站在岸上（IDOK-487）。
              ashore: () => {
                const p = ctx.sim.body.translation(),
                  tile = ctx.sim.tileAt(p.x, p.z),
                  data = tile && ctx.stream.loaded.get(tile)
                if (!tile || !data) return false
                return standsClear(
                  p.y - cfg.height / 2,
                  data.water[Math.round((p.z - tile.z) / 4) * 65 + Math.round((p.x - tile.x) / 4)],
                )
              },
              waterAt: (x, z) =>
                openWater(
                  x,
                  z,
                  (west, north) => {
                    const tile = ctx.sim.tileAt(west, north),
                      data = tile && ctx.stream.loaded.get(tile)
                    if (!tile || !data?.batch.pond) return
                    const heights = data.groundMesh.geometry.getAttribute('position')
                    return {
                      corner: ((north - tile.z) / 4) * 65 + (west - tile.x) / 4,
                      water: data.water,
                      bed: data.underlay,
                      ground: index => heights.getY(index),
                    }
                  },
                  ctx.sim.coveredWater,
                ),
              face: angle => {
                ctx.yaw = angle + Math.PI
                ctx.facing = ctx.yaw + avatar.yaw
                ctx.figure.rotation.y = ctx.facing
              },
              teleport: (x, z, angle) => ctx.enter(x, z, angle, 'fishing'),
              hand: () => ctx.avatarRig.attachmentAt?.('hand_r') ?? ctx.figure.getObjectByName('hand_r'),
              scene: ctx.scene,
            },
            ctx.verify,
          )),
      )
      .catch(error => {
        ctx.fishingLoad = undefined
        throw error
      }))
}

export function installSwim(ctx: WalkCtx) {
  ctx.swim = createSwimSystem({
    scene: ctx.scene,
    sim: ctx.sim,
    stream: ctx.stream,
    figure: ctx.figure,
    traveller: ctx.traveller,
    rig: ctx.avatarRig,
    enabled: ctx.swimOn,
    onToast: (text, ms) => window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms: ms ?? 2200}})),
    onClearToast: matchText => {
      const el = document.querySelector<HTMLElement>('.toast')
      if (el && el.classList.contains('show') && el.textContent === matchText) {
        el.classList.remove('show')
      }
    },
  })
}

export function installFishingSlot(ctx: WalkCtx) {
  window.addEventListener('fishing:slot', () => {
    if (!ctx.fishingOn) return
    void ctx
      .loadFishing()
      .then(session => session.toggle())
      .catch(async error => {
        console.warn('[fishing] failed to load session module', error)
        if (await recoverFromChunkError(error)) return
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: '钓鱼模块加载失败，请稍后重试或刷新页面', ms: 3200}}),
        )
      })
  })
}

// 无人机挂载本人飞到河面上空：用飞机当钓位强制开一局，不受 hotbar 残留状态影响。
export function installAirFish(ctx: WalkCtx) {
  window.addEventListener('glol:air-fish', () => {
    if (!ctx.fishingOn) return
    void ctx
      .loadFishing()
      .then(session => session.toggleAir())
      .catch(async error => {
        console.warn('[fishing] failed to load air session module', error)
        if (await recoverFromChunkError(error)) return
        window.dispatchEvent(
          new CustomEvent('walk:toast', {detail: {text: '钓鱼模块加载失败，请稍后重试或刷新页面', ms: 3200}}),
        )
      })
  })
}
