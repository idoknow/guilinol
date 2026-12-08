/**
 * 额外项目 · 园区小惊喜合集（extra.eggs）：全园公共彩蛋，一个插件管五个。
 *
 *   1 吉祥物偶遇   皮索在园路巡游，走近 F 击掌、再 F 合影（mascot.ts）
 *   2 钟楼整点     园区时钟整点敲钟、机关小人滑出转圈；楼脚 F 自己敲一下（clock.ts）
 *   3 锦鲤喂食     中华区湖岸小木台，投食机前 F 抛鱼食，锦鲤聚过来抢食（koi.ts）
 *   4 夜场烟花     夜深时中央湖心每 14 秒放一轮，加色点精灵 +1 DC、0 △，白天不画（fireworks.ts）
 *   5 隐藏印章     三个角落各一座小石印台，F 盖印报进度、指下一枚，集齐给奖券（seals.ts）
 *
 * 第二批（V2）：
 *   6 鸽群         中华城门西侧广场，跑过去一哄而起、盘一圈落回原处；走过不惊（pigeons.ts）
 *   7 糖果灯杆     梦幻主路一排糖果灯，夜里走过由近及远依次亮、再依次熄；白天不触发（lamps.ts）
 *   8 气球小贩     园里现成的气球车 / 小贩前 F 买一个，飘在头顶跟着走，一人一个（balloon.ts）
 *   9 绣球砸中     抢绣球没开局时彩楼偶尔失手，绣球飞到场边路人或你身边，F 接住奖券 +1（stray.ts）
 *  10 套圈大奖     一局三个圈都套最远柱：铜锣自敲三下、头奖棕熊栽下架滚到柜台前（jackpot.ts）
 *
 * 声音（audio.ts，走 park/audio/oneshot.ts 一次性音效口），每个瞬间只一声、与画面关键帧同帧：
 *   第一批：钟锤砸上钟身「当」（整点几点敲几下，楼脚 F 自敲一下）、烟花出水哨音 + 散开炸响（按距离 / 343 m/s 晚到）、
 *           击掌「啪」（彩纸同帧）、合影快门、头粒鱼食落水「扑通」+ 头条锦鲤咬饵水花、印面贴纸「咚」；
 *   第二批：锣三下与小锤砸面同帧；鸽群起飞扑翅、糖果灯亮一声「叮」、买到气球「吱」、绣球落地「噗」。
 *
 * 全部场景件进一份 CPU 合批网格（batch.ts）= 1 DC，只排入玩家显示半径内的件；烟花单独一组点精灵（夜里 +1 DC）；
 * 糖果灯亮着的灯球单独一份夜灯合批（独立夜灯材质，只在亮灯那几秒 +1 DC）。
 * 点位与规则见 logic.ts / PLAN.md。
 */
import * as THREE from 'three'
import type { ModCtx, ModInstance, ModToast, ParkMod } from '../../mods/host.ts'
import { Batch } from './batch.ts'
import { createMascotEgg, type EggPlayer } from './mascot.ts'
import { createClockEgg } from './clock.ts'
import { createKoiEgg } from './koi.ts'
import { createFireworksEgg } from './fireworks.ts'
import { createSealsEgg } from './seals.ts'
import { createPigeonsEgg } from './pigeons.ts'
import { createLampsEgg } from './lamps.ts'
import { createBalloonEgg, type BalloonPlayer } from './balloon.ts'
import { createStrayEgg } from './stray.ts'
import { createJackpotEgg } from './jackpot.ts'
import { createEggSound } from './audio.ts'
import { CHIME, EGG2_SPOTS, EGG_SHOW_M, EGG_SPOTS, FIREWORK, LAMP, REACH_M, STRAY, faceYaw } from './logic.ts'
import { env } from '../../../../look/time'
import { browserStampStorage } from '../../play/stamps.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { GAME_ME } from '../../play/games/host.ts'
import { ringTap } from '../../play/games/ringtoss/view.ts'

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

function mount(ctx: ModCtx): ModInstance {
  const tier = ctx.tier === 'mobile' ? 'mobile' : 'desktop'
  const showM = EGG_SHOW_M[tier]
  const player = ctx.player as unknown as EggPlayer
  const group = new THREE.Group()
  group.name = 'mod:extra.eggs'
  const batch = new Batch()
  const sound = createEggSound({ trace: verify })

  // 吉祥物家在入园主路（钟楼前），一进园就容易撞见。
  const mascot = createMascotEgg(batch, {
    player,
    paths: ctx.paths,
    blocked: ctx.blocked,
    seed: 0x5eed,
    home: { x: EGG_SPOTS.clock.x - 8, z: EGG_SPOTS.clock.z + 6 },
    sound,
  })

  /** 朝最近园路的 rotation.y（局部 +z 朝路）。 */
  const facePath = (x: number, z: number, fallback = 0) => {
    const hit = ctx.paths?.nearest(x, z, 40)
    if (!hit || !ctx.paths) return fallback
    const p = ctx.paths.pointAt(hit.edge, hit.s)
    return faceYaw(p.x - x, p.z - z)
  }

  const clockRy = facePath(EGG_SPOTS.clock.x, EGG_SPOTS.clock.z)
  const clock = createClockEgg(batch, { ...EGG_SPOTS.clock, ry: clockRy, tier, extra: ctx.extra, sound, ear: player })
  const koi = createKoiEgg(batch, { spot: EGG_SPOTS.koi, tier, extra: ctx.extra, seed: 0xc01, sound, ear: player })
  const seals = createSealsEgg(batch, { tier, extra: ctx.extra, facePath, sound })

  // ── 第二批 ──
  /** 玩家的跑速 / 跑键 / 脚下高度 / 是否在车上（宿主 ParkPlayer 都有，类型上 EggPlayer 没列）。 */
  const pl = ctx.player as unknown as EggPlayer & BalloonPlayer & { readonly speed?: number; readonly running?: boolean }
  /** 第二批的件从这个序号起（验收量差值用）。 */
  const n1 = batch.pieces.length
  /** `?verify` 量第二批净增：藏起第二批全部件（保存原显隐，放开时还原）。 */
  let hidden2: boolean[] | null = null
  const pigeons = createPigeonsEgg(batch, { ...EGG2_SPOTS.pigeons, tier, extra: ctx.extra, seed: 0xb1d5 })
  const glow = new Batch()
  const lamps = createLampsEgg(batch, glow, { tier, extra: ctx.extra })
  // 气球源要在别的彩蛋碰撞件写进 extra 之后取（只认 dress / festive 现成的摊）
  const balloon = createBalloonEgg(batch, { player: pl, tier, extra: ctx.extra })
  const stray = createStrayEgg(batch, { tier, extra: ctx.extra, agents: ctx.agents, seed: 0x5712a })
  const jackpot = createJackpotEgg(batch, { tier, me: GAME_ME, sound })
  const link = createLocalLink(browserStampStorage())
  /** 灯排中点（显示半径判定）。 */
  const lampMid = lamps.posts[Math.floor(lamps.posts.length / 2)]!

  const mesh = batch.build(geo => ctx.toon.slot('toon', geo))
  group.add(mesh)
  // 亮灯球用自己的夜灯材质（同 night 槽着色器选项、独立缓存键）：强度由本插件按 env.night 推，不碰全园共享的 night 槽实例
  const glowMat = ctx.toon.make({ key: 'eggs:glow', night: true, soffit: true, clear: true })
  glowMat.emissiveIntensity = 0
  const glowMesh = glow.build(() => glowMat)
  glowMesh.name = 'eggs:glow'
  glowMesh.visible = false
  group.add(glowMesh)
  const fw = createFireworksEgg({ ...EGG_SPOTS.fireworks, tier, sound })
  group.add(fw.points)
  /** 鸽群起飞次数里已经响过扑翅的那次（起飞一次只响一声）。 */
  let pigeonsHeard = pigeons.state.flights
  /** 本夜是否报过烟花（天亮清零）。 */
  let fwTold = false

  const near = (x: number, z: number, r: number) => Math.hypot(player.x - x, player.z - z) <= r
  let elapsed = 0
  const toasts: ModToast[] = []
  const say = (s: string | null, prio?: 'npc') => {
    if (s && toasts.length < 4) toasts.push(prio ? { text: s, prio } : s)
  }

  const inst: ModInstance = {
    group,
    busy: () => mascot.brain.mode === 'five',
    hud() {
      if (ctx.blocked()) return null
      if (stray.catchable(player.x, player.z)) return { prompt: '飞出场的绣球，接住它', act: '接绣球' }
      if (near(mascot.pos.x, mascot.pos.z, REACH_M.mascot + 1)) {
        const h = mascot.hud()
        if (h) return h
      }
      if (near(clock.x, clock.z, REACH_M.clock)) return { prompt: '敲一下钟楼的钟', act: '敲钟' }
      if (near(koi.feeder.x, koi.feeder.z, REACH_M.koi)) return { prompt: koi.feeding ? '锦鲤正在抢食' : '投喂锦鲤', act: '喂鱼' }
      const st = seals.nearest(player.x, player.z, REACH_M.seal)
      if (st) return seals.hud(st)
      if (balloon.stall(player.x, player.z)) return balloon.state.has ? { prompt: '手里已经牵着一个气球', act: '买气球' } : { prompt: '买一个气球', act: '买气球' }
      return null
    },
    interact() {
      if (ctx.blocked()) return false
      if (stray.catchable(player.x, player.z) && stray.grab()) {
        link.grantTickets(STRAY.tickets, 'eggs.xiuqiu')
        say(`接住了飞出场的绣球 · 奖券 +${STRAY.tickets}`)
        return true
      }
      if (near(mascot.pos.x, mascot.pos.z, REACH_M.mascot + 1) && mascot.interact()) return true
      if (near(clock.x, clock.z, REACH_M.clock)) {
        if (clock.ring()) say('当——')
        return true
      }
      if (near(koi.feeder.x, koi.feeder.z, REACH_M.koi)) {
        if (koi.feed()) say('撒了一把鱼食，锦鲤游过来了')
        return true
      }
      const st = seals.nearest(player.x, player.z, REACH_M.seal)
      if (st) {
        say(seals.stamp(st))
        return true
      }
      if (balloon.stall(player.x, player.z)) {
        const got = balloon.buy() === 'bought'
        if (got) sound.balloon()
        say(got ? `买到一个${balloon.colorName()}气球，牵好别撒手` : '一人一个，手里这个还牵着呢')
        return true
      }
      return false
    },
    step(dt) {
      elapsed += dt
      mascot.step(dt, near(mascot.pos.x, mascot.pos.z, showM) ? 1 : 0)
      say(mascot.takeToast())
      const wasChiming = clock.chiming
      clock.step(dt, env.hour, near(clock.x, clock.z, showM))
      if (!wasChiming && clock.chiming && near(clock.x, clock.z, CHIME.toastM)) say(`钟楼报时 · ${Math.floor(((env.hour % 24) + 24) % 24)} 点`, 'npc')
      koi.step(dt, near(koi.x, koi.z, showM))
      seals.step(dt, player.x, player.z, showM)
      if (fw.step(dt, env.night, player.x, player.z) && !fwTold) {
        fwTold = true
        say('夜场烟花开始了 · 抬头看中央湖', 'npc')
      }
      if (env.night < FIREWORK.night) fwTold = false
      // 第二批
      pigeons.step(dt, player.x, player.z, pl.speed ?? 0, !!pl.running, near(pigeons.x, pigeons.z, showM))
      // 每起飞一次 flights +1（跑过惊起 / 探针 startle 都算），一次只响一声扑翅
      if (pigeons.state.flights !== pigeonsHeard) {
        pigeonsHeard = pigeons.state.flights
        sound.pigeons(Math.hypot(player.x - pigeons.x, player.z - pigeons.z))
      }
      const litWas = lamps.lit
      lamps.step(dt, player.x, player.z, env.night, near(lampMid.x, lampMid.z, showM))
      if (litWas === 0 && lamps.lit > 0) {
        // 亮的第一根就是离玩家最近那根
        const p = lamps.posts[lamps.run.i0]
        if (p) sound.lamp(Math.hypot(player.x - p.x, player.z - p.z))
      }
      glowMat.emissiveIntensity = LAMP.glow * env.night
      balloon.step(dt)
      const strayWas = stray.phase
      say(stray.step(dt, player.x, player.z, ctx.blocked() || !!pl.concealed, near(stray.home.x, stray.home.z, showM)))
      if (strayWas === 'fly' && stray.phase === 'ground' && stray.land) sound.xiuqiu(Math.hypot(player.x - stray.land.x, player.z - stray.land.z))
      if (jackpot.at) say(jackpot.step(dt, player.x, player.z, near(jackpot.at.x, jackpot.at.z, showM)))
      if (hidden2) {
        for (let i = n1; i < batch.pieces.length; i++) batch.pieces[i]!.show = false
        glowMesh.visible = false
      }
      batch.flush()
      glow.flush()
    },
    takeToast() {
      return toasts.shift() ?? null
    },
    reset() {
      toasts.length = 0
      mascot.reset()
      clock.reset()
      koi.reset()
      seals.reset()
      fw.reset()
      fwTold = false
      pigeons.reset()
      lamps.reset()
      balloon.reset()
      stray.reset()
      jackpot.reset()
      batch.flush()
      glow.flush()
    },
    dispose() {
      jackpot.dispose()
      sound.dispose()
      batch.dispose()
      glow.dispose()
      fw.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldEggs
    },
  }

  if (verify) {
    // 截图 / 验收探针：只在 ?verify 下挂。
    ;(globalThis as Record<string, unknown>).__mldEggs = {
      state: () => ({
        mascot: { ...mascot.pos, mode: mascot.brain.mode },
        clock: { chiming: clock.chiming, hammer: clock.hammer, tri: clock.triangles },
        koi: { feeding: koi.feeding, tri: koi.triangles },
        fireworks: { active: fw.active, visible: fw.points.visible, t: fw.volleyT, night: env.night },
        seals: { got: seals.got(), t: seals.stations.map(s => s.t), tri: seals.triangles },
        pigeons: { flying: pigeons.flying, t: pigeons.state.t, tri: pigeons.triangles },
        lamps: { lit: lamps.lit, t: lamps.run.t, i0: lamps.run.i0, tri: lamps.triangles, glowTri: glow.triangles, glowVisible: glowMesh.visible, emissive: glowMat.emissiveIntensity, posts: lamps.posts },
        balloon: { has: balloon.state.has, color: balloon.colorName(), stalls: balloon.stalls.length, tri: balloon.triangles },
        stray: { phase: stray.phase, forMe: stray.forMe, land: stray.land, tri: stray.triangles },
        jackpot: { ready: jackpot.ready, t: jackpot.t, tally: { ...jackpot.tally }, tri: jackpot.triangles, at: jackpot.at },
        sound: sound.log.map(e => ({ ...e })),
        tri: batch.triangles,
        elapsed,
      }),
      /** 第二批取景：返回 [x, z, yaw]（teleportInPark 参数）；yaw 让镜头看向目标。 */
      view2(name: 'pigeons' | 'lamps' | 'balloon' | 'stray' | 'jackpot', dist = 8, side = 0) {
        const look = (tx: number, tz: number, a: number): [number, number, number] => {
          const x = tx + Math.sin(a) * dist
          const z = tz + Math.cos(a) * dist
          return [x, z, Math.atan2(x - tx, z - tz)]
        }
        if (name === 'jackpot') return jackpot.view(dist, side)
        if (name === 'pigeons') return look(pigeons.x, pigeons.z, side)
        if (name === 'lamps') {
          const p = lamps.posts[0]!
          return look(p.x, p.z, p.ry + side)
        }
        if (name === 'stray') return look(stray.home.x, stray.home.z, side)
        const s = balloon.stalls[0]
        return s ? look(s.x, s.z, side) : null
      },
      stalls: () => balloon.stalls,
      startle: () => pigeons.startle(),
      lampsFire: (i0 = 0) => lamps.fire(i0),
      buy: () => balloon.buy(),
      stray: (me = true) => stray.force(player.x, player.z, me),
      jackpot: () => jackpot.fire(),
      /** 模拟套圈一投（走旁听口，验证计数链路；不画圈）。 */
      ringFx: (post: 0 | 1 | 2 | null, id = GAME_ME) => ringTap.onFx?.({ kind: 'throw', id, lane: 0, p: 0.9, post, miss: null, points: 0 }),
      /**
       * 取景：站在 name 彩蛋正面（局部 +z）dist 米、偏 side 弧度处看它（dist < 0 = 从背面看），
       * turn = 镜头再偏转（弧度，目标别被玩家挡住）。返回 [x, z, yaw]（teleportInPark 参数）。
       */
      view(name: 'clock' | 'koi' | 'seal0' | 'seal1' | 'seal2', dist = 15, side = 0, turn = 0) {
        const t = name === 'clock' ? { x: clock.x, z: clock.z, ry: clockRy } : name === 'koi' ? koi : seals.stations[Number(name.slice(4))]!
        const a = t.ry + side
        const x = t.x + Math.sin(a) * dist
        const z = t.z + Math.cos(a) * dist
        return [x, z, Math.atan2(x - t.x, z - t.z) + turn]
      },
      chime: (h = 9) => clock.chime(h),
      ring: () => clock.ring(),
      feed: () => koi.feed(),
      fire: () => fw.fire(),
      /** 远眺机位：离 name 彩蛋约 dist 米的园路点里挑一个，面朝它，返回 [x, z, yaw]。 */
      vantage(name: 'fireworks' | 'clock' | 'koi', dist = 60) {
        const t = name === 'fireworks' ? EGG_SPOTS.fireworks : name === 'clock' ? clock : koi
        let best: [number, number, number] | null = null
        let bestErr = Infinity
        for (let k = 0; k < 32 && ctx.paths; k++) {
          const a = (k / 32) * Math.PI * 2
          const hit = ctx.paths.nearest(t.x + Math.sin(a) * dist, t.z + Math.cos(a) * dist, 20)
          if (!hit) continue
          const p = ctx.paths.pointAt(hit.edge, hit.s)
          const err = Math.abs(Math.hypot(p.x - t.x, p.z - t.z) - dist)
          if (err < bestErr) {
            bestErr = err
            best = [p.x, p.z, Math.atan2(p.x - t.x, p.z - t.z)]
          }
        }
        return best
      },
      /** 固定机位俯仰 / 吊臂（下一次移动即解除）。 */
      aim(pitch: number, boom = 4.5) {
        ;(ctx.player as unknown as { setShot?: (b: number, p: number) => void }).setShot?.(boom, pitch)
      },
      /** 皮索挪到远处（别挡其他彩蛋的截图）。 */
      mascotAway() {
        mascot.warp(EGG_SPOTS.clock.x - 40, EGG_SPOTS.clock.z + 30)
      },
      /** 皮索站到玩家镜头斜前方 dist 米（偏右 side 弧度，免得被玩家挡住）、面向玩家、进入打招呼。 */
      mascotHere(dist = 2.6, side = 0.55) {
        const yaw = (player.yaw ?? 0) - side
        mascot.warp(player.x - Math.sin(yaw) * dist, player.z - Math.cos(yaw) * dist)
        mascot.pos.x = player.x - Math.sin(yaw) * dist
        mascot.pos.z = player.z - Math.cos(yaw) * dist
        mascot.brain.mode = 'greet'
        mascot.brain.t = 0
        mascot.brain.cool = 0
      },
      photo: () => !!player.photoActive,
      press: () => inst.interact?.(),
      hud: () => inst.hud?.() ?? null,
      /** 量 DC / △ 差值用：整组藏起来。 */
      hide(v: boolean) {
        group.visible = !v
      },
      /** 只藏第二批（量本批净增 DC / △）。 */
      hide2(v: boolean) {
        if (v && !hidden2) hidden2 = batch.pieces.slice(n1).map(p => p.show)
        else if (!v && hidden2) {
          hidden2.forEach((s, i) => (batch.pieces[n1 + i]!.show = s))
          hidden2 = null
          glowMesh.visible = lamps.lit > 0
        }
      },
    }
  }
  return inst
}

const eggs: ParkMod = { id: 'extra.eggs', mount }
export default eggs
