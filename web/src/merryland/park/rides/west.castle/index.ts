// 魔术城堡插件总装：场外门面（buildOutdoor：门楼旁玩法图示牌 + 出口留影亭）、
// 大厅（buildHall：剧场 / 魔术桌 / 观众席）、活体演出（mountShow：五个戏法——空手出鸽 / 三帽藏鸽 / 飞牌喊停 / 悬浮穿环 / 大变活人，
// 魔术师 / 助手 / 道具 / 彩纸 / 经济 / 音效）、界面（ui.ts：换场红幕 / 左上玩法签 / 底中操作板）。演出段只画大厅 + 演出，平时只画场外。
// 键：1–5 押帽、F 轮换押帽 / 喊停（走 interact）、空格按住上升。
import { Group, Mesh } from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { claimKeys } from '../../../keys.ts'
import { groundHeight } from '../../terrain.ts'
import type { ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { createCastleAudio } from './audio.ts'
import { createCastleEconomy } from './economy.ts'
import flow from './flow.ts'
import { buildHall, buildOutdoor, stageMaterial } from './hall.ts'
import { loadMagician } from './magician.ts'
import { castleSeat, facadeYaw, hall, siteXZ } from './seat.ts'
import { mountShow } from './show.ts'
import { createCastleUi } from './ui.ts'

const id = 'west.castle'
/** 玩法图示牌：门楼红幕门右侧墙面。 */
const [posterX, posterZ] = siteXZ(-7.0, 1.83)
/** 出口拱门外留影亭（散场落点旁）。 */
const photo = { x: 223.9, z: 71.55, yaw: -2.2 }
const HAT_CODES: Readonly<Record<string, number>> = {
  Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4, Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3, Numpad5: 4,
}

const mod: ParkMod = {
  id,
  flow: { ...flow, seat: castleSeat },
  mount(ctx) {
    const storage = typeof localStorage === 'undefined' ? null : localStorage
    const economy = createCastleEconomy(createLocalLink(storage), storage)
    const audio = createCastleAudio()

    const bucket = new Bucket()
    const poster = { x: posterX, y: groundHeight(222, 58), z: posterZ, yaw: facadeYaw }
    buildOutdoor(new Kit(bucket), ctx.tier, { poster, photo }, groundHeight)
    const geometry = bucket.build()!
    const outdoor = new Mesh(geometry, ctx.toon.slot('cutout', geometry))
    outdoor.name = 'west.castle:outdoor'

    const hallBucket = new Bucket()
    buildHall(new Kit(hallBucket).at(hall.x, 0, hall.z, hall.yaw), ctx.tier)
    const hallGeometry = hallBucket.build()!
    const room3d = new Mesh(hallGeometry, stageMaterial(ctx))
    room3d.name = 'west.castle:hall'
    room3d.visible = false

    const show = mountShow(ctx, { economy, audio })
    const group = new Group()
    group.add(outdoor, room3d, show.group)
    group.userData.exitHook = { ...photo, kind: 'photo' }

    const ui = createCastleUi({
      onPick: pos => void show.choose(pos),
      onStop: () => void show.shout(),
      onHold: down => show.hold(down),
    })
    const offKeys = claimKeys(id, {
      tier: 'ride',
      codes: [...Object.keys(HAT_CODES), 'Space'],
      active: () => show.busy(),
      down(e) {
        if (e.code === 'Space') {
          if (!e.repeat) show.hold(true)
        } else if (!e.repeat) show.choose(HAT_CODES[e.code])
        return true
      },
      up(e) {
        if (e.code === 'Space') show.hold(false)
      },
    })

    // 魔术师异步烘好后交给 show 活体演出；没烘好就空台，不画方块人。
    let gone = false
    void loadMagician(ctx.tier).then(f => {
      if (!f) return
      if (!gone) show.setMagician(f)
      f.geometry.dispose()
    }).catch(() => {})

    const prop = { x: photo.x, z: photo.z, kind: 'circle' as const, r: 0.43, label: `mod:${id}` }
    ctx.extra.push(prop)
    const near = (x: number, z: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z)
    const stage = () => {
      const r = ctx.ride?.()
      return r && r.id === id ? r.stage : 'idle'
    }

    return {
      group,
      busy: () => show.busy(),
      hud: () => null,
      keys: () => show.keys(),
      takeToast: () => show.takeToast(),
      interact: () => show.busy() && show.press(),
      step(dt, t) {
        show.step(dt, t)
        const on = show.on()
        const far = Math.min(near(posterX, posterZ), near(photo.x, photo.z), near(hall.x, hall.z))
        group.visible = on || far <= (ctx.tier === 'mobile' ? 40 : 70)
        room3d.visible = on
        outdoor.visible = !show.inside()
        ui.update({ stage: stage(), show: show.state() }, dt)
      },
      reset() {
        show.reset()
        room3d.visible = false
        outdoor.visible = true
        ui.hideAll()
      },
      dispose() {
        const i = ctx.extra.indexOf(prop)
        if (i >= 0) ctx.extra.splice(i, 1)
        gone = true
        offKeys()
        geometry.dispose()
        hallGeometry.dispose()
        show.dispose()
        ui.dispose()
        audio.dispose()
        group.clear()
      },
    }
  },
}
export default mod
