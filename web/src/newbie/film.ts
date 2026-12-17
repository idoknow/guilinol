/**
 * 新手带玩到场短片的播放器：接管相机（main.ts 的 cinemaRig，帧由主循环 camera 段给），黑边 + 字幕 + 跳过。
 *
 * - 分镜见 ./film-plan.ts；地点与文字见 ./films.ts。
 * - 放映时 body[data-intro="newbie"]：玩家原地站定（walk/tick.ts），HUD 让位（下面的样式规则 + 各模块已有的 data-intro 规则）。
 * - 跳过：右上「跳过」键、Esc / Enter / 空格；放映期间其余按键不下发，指针被遮罩挡住。
 * - 交还：淡黑 → 释放相机、恢复 fov / 镜头图层 / 名牌 → 淡回。
 * 文档：docs/newbie-tour.md「到场短片」。
 */
import * as THREE from 'three'
import {setNameplatesHidden} from '../look/nameplates'
import {touchUi} from '../ui/input-mode'
import {DIP, filmAt, filmSeconds, planFilm, type FilmShot, type V3} from './film-plan'
import './film.css'

export type CinemaRig = {
  frame(dt: number): void
  focus: THREE.Vector3
  npc: THREE.Vector3
  aerial: boolean
  ahead?: THREE.Vector3
}

export interface FilmEngine {
  camera: THREE.PerspectiveCamera
  canvas: HTMLCanvasElement
  setRig(rig?: CinemaRig): void
  groundAt(x: number, z: number): number | null
  /** 玩家脚下（步行中），否则 null */
  player(): THREE.Vector3 | null
  /** 两点之间有墙 / 楼挡着（物理碰撞体，只在玩家附近有）；不给就不避障 */
  blocked?(a: V3, b: V3): boolean
}

export interface FilmRequest {
  at: {x: number; z: number}
  title: string
  lines: readonly [string, string]
  height?: number
}

export type FilmResult = 'done' | 'skipped'

const SKIP_KEYS = new Set(['Escape', 'Enter', ' ', 'Spacebar'])

let playing: {skip(): void} | null = null
export const filmPlaying = () => !!playing

export function playFilm(engine: FilmEngine, req: FilmRequest): Promise<FilmResult> | null {
  const player = engine.player()
  if (playing || !player) return null
  const {camera, canvas} = engine
  const blocked = engine.blocked
  const los = blocked
    ? (a: V3, b: V3) => (blocked(a, b) ? 0 : Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
    : undefined
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const shots: FilmShot[] = planFilm({
    at: req.at,
    player: [player.x, player.y, player.z],
    ground: engine.groundAt,
    los,
    title: req.title,
    lines: req.lines,
    height: req.height,
    still,
    aspect: camera.aspect,
  })
  const total = filmSeconds(shots)

  // —— 画面 ——
  const root = document.createElement('div')
  root.className = 'nbf'
  root.dataset.introStage = ''
  root.innerHTML = `<i class="nbf-bar nbf-top"></i><i class="nbf-bar nbf-bottom"></i><i class="nbf-dip"></i>
    <p class="nbf-cap" aria-live="polite"><b></b><span></span></p>
    <button type="button" class="nbf-skip">跳过${touchUi() ? '' : '<kbd>Esc</kbd>'}</button>`
  const pick = <T extends Element>(sel: string) => root.querySelector(sel) as T
  const dipEl = pick<HTMLElement>('.nbf-dip')
  const titleEl = pick<HTMLElement>('.nbf-cap b')
  const subEl = pick<HTMLElement>('.nbf-cap span')
  const capEl = pick<HTMLElement>('.nbf-cap')
  const skipBtn = pick<HTMLButtonElement>('.nbf-skip')

  // —— 接管 ——
  const saved = {fov: camera.fov, near: camera.near, marks: camera.layers.isEnabled(2)}
  const body = document.body.dataset
  const prevIntro = body.intro
  body.intro = 'newbie'
  canvas.dataset.introStage = ''
  camera.layers.disable(2)
  setNameplatesHidden(true)
  document.body.append(root)
  soon(() => root.classList.add('is-on'))

  const focus = new THREE.Vector3(req.at.x, engine.groundAt(req.at.x, req.at.z) ?? player.y, req.at.z)
  const npc = focus.clone()
  const rig: CinemaRig = {frame, focus, npc, aerial: true}

  let t = 0
  let shown = -1
  let phase: 'film' | 'out' | 'over' = 'film'
  let phaseTime = 0
  let result: FilmResult = 'done'
  let resolve: (r: FilmResult) => void = () => {}
  const done = new Promise<FilmResult>(r => (resolve = r))

  function frame(dt: number) {
    const step = Math.min(0.1, Math.max(0, dt))
    if (phase === 'film') {
      t += step
      const at = filmAt(shots, t)
      if (!at || t >= total) return handOver()
      const shot = shots[at.index]
      place(shot, at.u)
      rig.aerial = shot.aerial
      dipEl.style.opacity = String(at.dip)
      if (shown !== at.index) {
        shown = at.index
        titleEl.textContent = shot.caption.title
        subEl.textContent = shot.caption.sub ?? ''
        subEl.hidden = !shot.caption.sub
        capEl.classList.toggle('is-title', !shot.caption.sub)
      }
      return
    }
    phaseTime += step
    if (phase === 'out') {
      dipEl.style.opacity = String(Math.min(1, dipEl.style.opacity ? Number(dipEl.style.opacity) + step / DIP : 1))
      if (phaseTime >= DIP) release()
    }
  }

  function place(shot: FilmShot, u: number) {
    const p = shot.pose(u)
    camera.position.set(p.pos[0], p.pos[1], p.pos[2])
    camera.lookAt(p.look[0], p.look[1], p.look[2])
    if (camera.fov !== shot.fov || camera.near !== 0.3) {
      camera.fov = shot.fov
      camera.near = 0.3
      camera.updateProjectionMatrix()
    }
    npc.set(p.look[0], p.look[1], p.look[2])
  }

  function handOver(how: FilmResult = 'done') {
    if (phase !== 'film') return
    result = how
    phase = 'out'
    phaseTime = 0
    root.classList.add('is-out')
  }

  /** 黑场里交还相机；淡回由 CSS 过渡完成，结束后拆掉节点 */
  function release() {
    engine.setRig(undefined)
    camera.fov = saved.fov
    camera.near = saved.near
    camera.updateProjectionMatrix()
    if (saved.marks) camera.layers.enable(2)
    setNameplatesHidden(false)
    delete canvas.dataset.introStage
    if (prevIntro === undefined) delete body.intro
    else body.intro = prevIntro
    window.removeEventListener('keydown', onKey, true)
    playing = null
    phase = 'over'
    root.classList.add('is-gone')
    dipEl.style.opacity = '0'
    setTimeout(() => root.remove(), 600)
    resolve(result)
  }

  function onKey(e: KeyboardEvent) {
    e.stopPropagation()
    e.preventDefault()
    if (!e.repeat && SKIP_KEYS.has(e.key)) handOver('skipped')
  }
  window.addEventListener('keydown', onKey, true)
  skipBtn.onclick = () => handOver('skipped')

  playing = {skip: () => handOver('skipped')}
  place(shots[0], 0)
  engine.setRig(rig)
  return done
}

/** 进场过渡：节点挂上后稍等再加类名，让 CSS 过渡生效（一次性定时，不是动画循环）。 */
function soon(fn: () => void) {
  setTimeout(fn, 16)
}

/** 调试 / 验收：结束正在放的短片 */
export function skipFilm() {
  playing?.skip()
}
