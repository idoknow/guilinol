/**
 * 三多路车行首访教学 CG（docs/tricycle-rental.md）：第一次走近车行时播一段约 30 秒的镜头——车行全景、价目牌、
 * 门前演示车翻开后斗变酸嘢摊、摊主视角做单、街上人流，最后落回柜台「按 F 租车」。上下黑边 + 字幕，随时可跳过。
 * 看过记在 base/tutor.ts（本机 localStorage，不进存档）。
 *
 * 是一个 PlayModule（组 `stall-intro`）：镜头在 update 里写，`locked` 为真时 walk/follow 让路（stall/index.ts
 * 的 `cameraLocked`），不起循环。模态 `<dialog>` 挡走路键、挡 Esc 暂停菜单、挡触屏穿透；Esc / 跳过按钮结束。
 * 演示车只在 CG 里存在：一辆三轮 + 摊位骨架 + 酸嘢摊（remote 版，不带工作台），没有碰撞，演完 dispose。
 */
import * as T from 'three'
import {safeShowModal} from '../../lib/dom-guards'
import {env} from '../../look/time'
import {type PlayModule, playModules} from '../../play-module'
import {touchUi} from '../../ui/input-mode'
import {loadKind} from '../base/kinds'
import {createStallRig, type RigHandle} from '../base/rig'
import {tutorMark} from '../base/tutor'
import type {StallProps} from '../contract'
import {createTrikeMesh} from '../trike/model'
import {GRACE_MS, LEASE_MS, TRIKE_DEPOSIT, TRIKE_RENT} from './lease'
import {RENTAL, toWorld} from './site'

export const INTRO_ID = 'rental-cg'

type V3 = readonly [number, number, number]

interface Shot {
  /** 秒。 */
  len: number
  /** 车行局部坐标（x 顺街往东、y 离地、z 朝马路），起止两个机位之间缓动。 */
  eye: readonly [V3, V3]
  at: readonly [V3, V3]
  fov: number
  title: () => string
  text: string
  key?: string
}

/** 演示车停在车行门前人行道上（车行局部）；车头朝东，玻璃那侧（客人）朝马路。 */
const DEMO = {x: -2.1, z: 2.7} as const
/** 演示车后斗中心（车模后斗在车身 +z 1.24 m，转过来落在车行局部 −x）。 */
const CART: V3 = [DEMO.x - 1.24, 0.98, DEMO.z]
/** 第 3 镜开始多久翻开后斗、翻多久（秒）。 */
const UNFOLD_AT = 1.1
const UNFOLD_S = 2.2
const FADE_S = 0.35

const mins = Math.round(LEASE_MS / 60_000)
const grace = Math.round(GRACE_MS / 60_000)

const SHOTS: readonly Shot[] = [
  {
    len: 4.6,
    eye: [
      [-7.5, 4.8, 12.5],
      [-4, 3.5, 10.8],
    ],
    at: [
      [0.6, 1.8, -2],
      [0.9, 1.6, -2],
    ],
    fov: 50,
    title: () => '三多路三轮车行',
    text: '租一辆带餐车的三轮，骑到人多的地方摆摊挣钱',
  },
  {
    len: 5.2,
    eye: [
      [3.1, 1.75, 2.7],
      [3.7, 1.55, 1.75],
    ],
    at: [
      [4.25, 1.42, -0.3],
      [4.45, 1.36, -0.3],
    ],
    fov: 46,
    title: () => `租车 ¥${TRIKE_RENT} / ${mins} 分钟 · 押金 ¥${TRIKE_DEPOSIT}`,
    text: `按时还车押金全退；超时 ${grace} 分钟没还，押金没收，车拖回车行`,
  },
  {
    len: 6,
    eye: [
      [CART[0] + 2.4, 2.1, 7.0],
      [CART[0] + 1.2, 1.65, 5.6],
    ],
    at: [
      [CART[0] + 0.3, 1.0, CART[2]],
      [CART[0], 1.05, CART[2]],
    ],
    fov: 48,
    title: () => (touchUi() ? '停稳下车，点「出摊」' : '停稳下车，站到后斗边按 F 出摊'),
    text: '后斗是折叠餐车：顶盖撑起、玻璃柜一亮，就是一个酸嘢摊',
    key: 'F',
  },
  {
    // 客人一侧的近景：五只玻璃坛、灯条、案板，慢慢推近
    len: 4.8,
    eye: [
      [CART[0] + 1.25, 1.62, CART[2] + 1.85],
      [CART[0] + 0.45, 1.5, CART[2] + 1.3],
    ],
    at: [
      [CART[0] - 0.05, 1.08, CART[2]],
      [CART[0] - 0.1, 1.08, CART[2] - 0.05],
    ],
    fov: 50,
    title: () => '客人来了就做单',
    text: '夹果、切块、撒粉、摇匀、称重、打包；称得准有小费',
  },
  {
    len: 4.8,
    eye: [
      [-5.5, 3.0, 4.2],
      [-9.5, 4.6, 5.2],
    ],
    at: [
      [-30, 1.4, 6.5],
      [-38, 1.8, 7.5],
    ],
    fov: 50,
    title: () => '傍晚和晚上客人最多',
    text: '找人多的地方摆；学校门口、马路中间不能摆',
  },
  {
    len: 4,
    eye: [
      [-0.2, 2.25, 6.2],
      [0.9, 2.0, 5.0],
    ],
    at: [
      [3.2, 1.2, -0.2],
      [3.4, 1.15, -0.4],
    ],
    fov: 50,
    title: () => (touchUi() ? '走到柜台，点「租三轮车」' : '走到柜台，按 F 租车'),
    text: `租金 + 押金一起付 ¥${TRIKE_RENT + TRIKE_DEPOSIT}，${mins} 分钟内回来还车退押金`,
    key: 'F',
  },
]
const TOTAL = SHOTS.reduce((s, x) => s + x.len, 0)

export interface IntroDeps {
  scene: T.Scene
  camera: T.PerspectiveCamera
  /** 车行地面高（世界 y）。 */
  groundY: number
  lite: boolean
  holdWalk(on: boolean): void
  onDone(): void
}

export interface RentalIntro {
  /** 镜头归 CG（follow 让路）。 */
  readonly locked: boolean
  /** 验收脚本用：跳到第 n 镜（0 起）的第 k 秒。 */
  seek(n: number, k?: number): void
  /** 淡出结束（Esc / 跳过按钮同此）。 */
  skip(): void
  /** 马上收掉（摆摊系统销毁时）。 */
  end(): void
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

/** 车行局部 → 世界。 */
function world(p: V3, groundY: number, out: T.Vector3) {
  const w = toWorld(p[0], p[2])
  return out.set(w.x, groundY + p[1], w.z)
}

export function playRentalIntro(deps: IntroDeps): RentalIntro {
  const cam = deps.camera
  const savedFov = cam.fov
  const eye = new T.Vector3()
  const at = new T.Vector3()
  const a = new T.Vector3()
  const b = new T.Vector3()

  // ── 画面：上下黑边、字幕、进度、跳过 ──
  const dlg = document.createElement('dialog')
  dlg.className = 'stall-ui stall-cg'
  dlg.innerHTML = `
    <div class="stall-cg__bar is-top"><button type="button" class="stall-cg__skip"><span>跳过</span><kbd>Esc</kbd></button></div>
    <div class="stall-cg__bar is-bottom">
      <i class="stall-cg__prog"></i>
      <div class="stall-cg__cap"><b></b><span></span></div>
    </div>
    <div class="stall-cg__fade"></div>`
  const cap = dlg.querySelector('.stall-cg__cap') as HTMLElement
  const capTitle = cap.querySelector('b') as HTMLElement
  const capText = cap.querySelector('span') as HTMLElement
  const prog = dlg.querySelector('.stall-cg__prog') as HTMLElement
  const fadeEl = dlg.querySelector('.stall-cg__fade') as HTMLElement
  document.body.append(dlg)
  dlg.querySelector('.stall-cg__skip')?.addEventListener('click', () => api.skip())
  dlg.addEventListener('cancel', e => {
    e.preventDefault()
    api.skip()
  })
  // 模态里吞掉按键，免得漏到城市（走路键本来就被 holdWalk 挡着）
  dlg.addEventListener('keydown', e => {
    if (e.code !== 'Escape') e.preventDefault()
  })

  // ── 演示车：三轮 + 摊位骨架 + 酸嘢摊（remote 版） ──
  const demo = createTrikeMesh({lid: true})
  const trike = demo.mesh
  const dw = toWorld(DEMO.x, DEMO.z)
  trike.position.set(dw.x, deps.groundY + 0.015, dw.z)
  // 车头（车模 −z）朝车行局部 +x，玻璃一侧（车模 +x）朝马路
  trike.rotation.y = RENTAL.yaw - Math.PI / 2
  trike.userData.noHint = true
  deps.scene.add(trike)
  let rig: RigHandle | null = createStallRig({lite: deps.lite})
  trike.add(rig.root)
  let props: StallProps | null = null
  let dead = false
  void loadKind('suanye').then(kind => {
    if (!kind || dead || !rig) return
    rig.setKind({
      name: kind.meta.name,
      accent: kind.meta.accent,
      menu: kind.menu,
      paintSign: kind.paintSign?.bind(kind),
    })
    try {
      props = kind.buildProps(rig.rig, {remote: true, lite: deps.lite})
      props.setUnfold?.(unfold)
    } catch (err) {
      console.warn('[stall] intro props', err)
    }
  })
  let unfold = 0

  // ── 时间线 ──
  type Phase = 'in' | 'play' | 'out' | 'back'
  let phase: Phase = 'in'
  let phaseT = 0
  let t = 0
  let shown = -1
  let locked = true
  let ended = false

  const showCaption = (i: number) => {
    const s = SHOTS[i]
    capTitle.textContent = s.title()
    capText.textContent = s.text
    cap.classList.remove('is-in')
    void cap.offsetWidth
    cap.classList.add('is-in')
  }

  const shotAt = (time: number): [number, number] => {
    let acc = 0
    for (let i = 0; i < SHOTS.length; i++) {
      if (time < acc + SHOTS[i].len) return [i, time - acc]
      acc += SHOTS[i].len
    }
    return [SHOTS.length - 1, SHOTS[SHOTS.length - 1].len]
  }

  const place = (i: number, k: number) => {
    const s = SHOTS[i]
    const u = smooth(k / s.len)
    eye.lerpVectors(world(s.eye[0], deps.groundY, a), world(s.eye[1], deps.groundY, b), u)
    at.lerpVectors(world(s.at[0], deps.groundY, a), world(s.at[1], deps.groundY, b), u)
    cam.position.copy(eye)
    cam.lookAt(at)
    if (cam.fov !== s.fov) {
      cam.fov = s.fov
      cam.updateProjectionMatrix()
    }
  }

  const finish = () => {
    if (ended) return
    ended = true
    playModules.exit(module)
  }

  const module: PlayModule = {
    name: 'stall-intro',
    group: 'stall-intro',
    resources: {owner: 'module', renderer: 'main'},
    update(frameDt) {
      // 演示摊第一次出现时要编译材质，那一帧可能卡好几秒；CG 按最多 0.1 s 一帧走，不跳镜头
      const dt = Math.min(frameDt, 0.1)
      phaseT += dt
      if (phase === 'in') {
        fadeEl.style.opacity = String(Math.min(1, phaseT / FADE_S))
        if (phaseT >= FADE_S) {
          phase = 'play'
          phaseT = 0
        }
        return
      }
      if (phase === 'play') {
        t = Math.min(TOTAL, t + dt)
        const [i, k] = shotAt(t)
        if (i !== shown) {
          shown = i
          showCaption(i)
        }
        // 镜头切换处压一下黑场
        const edge = Math.min(k, SHOTS[i].len - k)
        fadeEl.style.opacity = i === 0 && k < FADE_S ? String(1 - k / FADE_S) : edge < 0.12 && i > 0 ? '0.35' : '0'
        place(i, k)
        prog.style.transform = `scaleX(${(t / TOTAL).toFixed(4)})`
        // 第 3 镜翻开后斗，之后一直开着
        if (i === 2) unfold = smooth((k - UNFOLD_AT) / UNFOLD_S)
        else if (i > 2) unfold = 1
        if (rig) {
          rig.setUnfold(unfold)
          rig.update(dt, env.night)
        }
        props?.setUnfold?.(unfold)
        if (t >= TOTAL) {
          phase = 'out'
          phaseT = 0
        }
        return
      }
      if (phase === 'out') {
        fadeEl.style.opacity = String(Math.min(1, phaseT / FADE_S))
        if (phaseT >= FADE_S) {
          // 黑场里把镜头还给 follow，再淡出来
          phase = 'back'
          phaseT = 0
          locked = false
          cam.fov = savedFov
          cam.updateProjectionMatrix()
          dropDemo()
        }
        return
      }
      fadeEl.style.opacity = String(Math.max(0, 1 - phaseT / FADE_S))
      if (phaseT >= FADE_S) finish()
    },
    dispose() {
      dead = true
      dropDemo()
      if (locked) {
        cam.fov = savedFov
        cam.updateProjectionMatrix()
        locked = false
      }
      if (dlg.open) dlg.close()
      dlg.remove()
      if (prevShop === undefined) delete document.body.dataset.shopOpen
      else document.body.dataset.shopOpen = prevShop
      deps.holdWalk(false)
      tutorMark(INTRO_ID)
      deps.onDone()
    },
  }

  function dropDemo() {
    try {
      props?.dispose()
    } catch (err) {
      console.warn('[stall] intro props dispose', err)
    }
    props = null
    if (rig) {
      rig.setKind(null)
      rig.dispose()
      rig = null
    }
    trike.removeFromParent()
  }

  const api: RentalIntro = {
    get locked() {
      return locked
    },
    seek(n, k = 0) {
      if (phase === 'in' || phase === 'play') {
        phase = 'play'
        phaseT = 0
        let acc = 0
        for (let i = 0; i < Math.min(n, SHOTS.length - 1); i++) acc += SHOTS[i].len
        t = acc + Math.max(0, k)
      }
    },
    skip() {
      if (phase === 'in' || phase === 'play') {
        phase = 'out'
        phaseT = 0
        cap.classList.remove('is-in')
      }
    },
    end: () => finish(),
  }

  if (document.pointerLockElement) document.exitPointerLock?.()
  // 城市 HUD 让路（小地图、快捷键卡、聊天等都认 data-shop-open），结束时还原
  const prevShop = document.body.dataset.shopOpen
  document.body.dataset.shopOpen = '1'
  deps.holdWalk(true)
  safeShowModal(dlg)
  dlg.focus({preventScroll: true})
  playModules.enter(module, undefined)
  return api
}
