/**
 * 七彩溶洞：普陀山脚下的一座溶洞，自建画布的全屏小世界（副玩法，经 playModules 进出）。
 * 提灯进洞，转镜石把天窗落下的那束光折到彩幔上染色，再送到同色的灯芯，三盏全亮大厅七彩灯全开。
 * 走近洞穴沉积自动记进洞册。进度只存 localStorage（glol.rongdong.v1），不发钱。
 */
import * as THREE from 'three'
import type {PlayModule} from '../play-module'
import {createCaveAudio, type CaveAudio} from './audio'
import {MIRRORS, SHOTS, SPECIMENS, START, TARGETS, type CamShot} from './cave/layout'
import {createHero, type Hero} from './hero'
import {createHud, type CaveHud} from './hud'
import {createFollowCamera} from './play/camera'
import {createPlayer, type Circle} from './play/player'
import {createPuzzle, readSave, SAVE_KEY} from './play/puzzle'
import {DRIPS, dripState} from './render/water'
import {createCaveScene, type CaveScene} from './scene'
import './rongdong.css'

export {SAVE_KEY}

const DT = 1 / 60
const MAX_STEPS = 6
const NEAR_MIRROR = 2.3

export interface RongdongOptions {
  onLeave(): void
}

export interface RongdongInspect {
  scene: CaveScene
  player: {x: number; y: number; z: number; yaw: number}
  steps: readonly number[]
  lit: string[]
  found: string[]
  done: boolean
  hit: {target: string; color: string} | null
  ready: boolean
  /** 直接设镜石档位（验收、出片） */
  setSteps(steps: readonly number[]): void
  teleport(x: number, z: number, yaw?: number, camYaw?: number, pitch?: number): void
  /** 切到固定机位并停住（出片）；null 交还跟拍 */
  shot(name: keyof typeof SHOTS | CamShot | null, dur?: number): void
  stats(): {calls: number; tris: number; lights: number; verts: number}
}

export interface Rongdong {
  module: PlayModule
  inspect(): RongdongInspect | null
}

export function createRongdong(host: HTMLElement, opts: RongdongOptions): Rongdong {
  let teardown: (() => void) | null = null
  let update: ((dt: number) => void) | null = null
  let inspect: (() => RongdongInspect | null) | null = null

  const module: PlayModule = {
    name: 'rongdong-cave',
    runsWhileCityPaused: true,
    resources: {owner: 'module', renderer: 'own'},

    enter() {
      const root = document.createElement('div')
      root.className = 'rd'
      const canvas = document.createElement('canvas')
      canvas.className = 'rd-gl'
      root.appendChild(canvas)
      host.appendChild(root)
      const lowPower =
        document.documentElement.dataset.inputMode === 'touch' || (navigator.hardwareConcurrency ?? 8) <= 4

      let disposed = false
      let scene: CaveScene | null = null
      let hero: Hero | null = null
      let audio: CaveAudio | null = null
      let ready = false
      const storage = (() => {
        try {
          return window.localStorage
        } catch {
          return null
        }
      })()
      const save = readSave(storage)

      // ── 界面 ──
      let cine = 0
      const hud: CaveHud = createHud(root, {
        leave: () => leaveCave(),
        turn: dir => turnNearest(dir),
        book: () => audio?.resume(),
      })
      hud.progress(0.08)
      // 出洞：界面收起、黑幕合上，再交回主城（主城那边再从黑里淡出来）
      let leaving = false
      function leaveCave(): void {
        if (leaving) return
        leaving = true
        hud.setBook(false)
        root.dataset.leaving = '1'
        hud.cover()
        setTimeout(() => {
          if (!disposed) opts.onLeave()
        }, 450)
      }

      // ── 解谜 ──
      const visAngle = MIRRORS.map((m, i) => ((save?.steps[i] ?? m.start) * Math.PI) / 8)
      const wantAngle = visAngle.slice()
      let field: (x: number, y: number, z: number) => number = () => -1
      let puzzle: ReturnType<typeof createPuzzle> | null = null
      let player: ReturnType<typeof createPlayer> | null = null
      let cam: ReturnType<typeof createFollowCamera> | null = null
      let nearMirror = -1
      const cineQueue: {shot: CamShot; dur: number; hold: number; back: number; after?: () => void}[] = []
      let cineLeft = 0
      let cineThen: (() => void) | undefined

      function playShot(s: {shot: CamShot; dur: number; hold: number; back: number; after?: () => void}): void {
        if (!cam) return
        cam.play(s.shot, s.dur, s.hold, s.back)
        cineLeft = s.dur + s.hold + s.back
        cineThen = s.after
        hud.cine(true)
        cine = 1
      }
      function queueShot(s: {shot: CamShot; dur: number; hold: number; back: number; after?: () => void}): void {
        if (cine) cineQueue.push(s)
        else playShot(s)
      }

      function turnNearest(dir: 1 | -1): void {
        if (!puzzle || nearMirror < 0 || cine) return
        audio?.resume()
        puzzle.rotate(nearMirror, dir)
        wantAngle[nearMirror] += (dir * Math.PI) / 8
        audio?.grind()
      }

      function persist(): void {
        if (!puzzle || !storage) return
        try {
          storage.setItem(SAVE_KEY, JSON.stringify(puzzle.snapshot()))
          puzzle.markSaved()
        } catch {
          /* 存不了就算了：只是进度 */
        }
      }

      // ── 输入 ──
      const keys = new Set<string>()
      let stickId: number | null = null
      let stickX = 0,
        stickY = 0,
        stickDX = 0,
        stickDY = 0
      let lookId: number | null = null
      let lookX = 0,
        lookY = 0
      const STICK_R = 52
      function down(e: PointerEvent): void {
        audio?.resume()
        if (hud.bookOpen) return
        const touch = e.pointerType !== 'mouse'
        const r = canvas.getBoundingClientRect()
        const x = e.clientX - r.left,
          y = e.clientY - r.top
        if (touch && x < r.width * 0.45 && stickId === null) {
          stickId = e.pointerId
          stickX = x
          stickY = y
          stickDX = stickDY = 0
          hud.stick.style.left = `${x}px`
          hud.stick.style.top = `${y}px`
          hud.stick.style.setProperty('--sx', '0px')
          hud.stick.style.setProperty('--sy', '0px')
          hud.stick.dataset.on = '1'
        } else if (lookId === null) {
          lookId = e.pointerId
          lookX = e.clientX
          lookY = e.clientY
        } else return
        canvas.setPointerCapture?.(e.pointerId)
      }
      function move(e: PointerEvent): void {
        if (e.pointerId === stickId) {
          const r = canvas.getBoundingClientRect()
          let dx = e.clientX - r.left - stickX,
            dy = e.clientY - r.top - stickY
          const d = Math.hypot(dx, dy)
          if (d > STICK_R) {
            dx *= STICK_R / d
            dy *= STICK_R / d
          }
          stickDX = dx / STICK_R
          stickDY = dy / STICK_R
          hud.stick.style.setProperty('--sx', `${dx}px`)
          hud.stick.style.setProperty('--sy', `${dy}px`)
        } else if (e.pointerId === lookId) {
          const k = e.pointerType === 'mouse' ? 0.0052 : 0.0068
          cam?.turn(-(e.clientX - lookX) * k, (e.clientY - lookY) * k)
          lookX = e.clientX
          lookY = e.clientY
        }
      }
      function up(e: PointerEvent): void {
        if (e.pointerId === stickId) {
          stickId = null
          stickDX = stickDY = 0
          hud.stick.dataset.on = '0'
        }
        if (e.pointerId === lookId) lookId = null
      }
      function keydown(e: KeyboardEvent): void {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        audio?.resume()
        let used = true
        if (e.key === 'Escape') {
          if (!e.repeat) {
            if (hud.bookOpen) hud.setBook(false)
            else leaveCave()
          }
        } else if (e.code === 'KeyQ') {
          if (!e.repeat) turnNearest(-1)
        } else if (e.code === 'KeyE') {
          if (!e.repeat) turnNearest(1)
        } else if (/^(Key[WASD]|Arrow(Up|Down|Left|Right)|Shift(Left|Right))$/.test(e.code)) keys.add(e.code)
        else used = false
        if (used) {
          e.preventDefault()
          e.stopPropagation()
        }
      }
      function keyup(e: KeyboardEvent): void {
        if (keys.delete(e.code)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }
      function lose(): void {
        keys.clear()
        stickId = lookId = null
        stickDX = stickDY = 0
        hud.stick.dataset.on = '0'
      }
      const contextMenu = (e: Event): void => e.preventDefault()
      canvas.addEventListener('pointerdown', down)
      canvas.addEventListener('pointermove', move)
      canvas.addEventListener('pointerup', up)
      canvas.addEventListener('pointercancel', up)
      window.addEventListener('keydown', keydown, true)
      window.addEventListener('keyup', keyup, true)
      window.addEventListener('blur', lose)
      root.addEventListener('contextmenu', contextMenu)

      function moveInput(): {x: number; z: number; fast: boolean} {
        if (!cam || cine || hud.bookOpen || leaving) return {x: 0, z: 0, fast: false}
        let f = 0,
          s = 0
        if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1
        if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1
        if (keys.has('KeyD') || keys.has('ArrowRight')) s += 1
        if (keys.has('KeyA') || keys.has('ArrowLeft')) s -= 1
        let fast = keys.has('ShiftLeft') || keys.has('ShiftRight')
        if (stickId !== null) {
          f = -stickDY
          s = stickDX
          fast = Math.hypot(stickDX, stickDY) > 0.92
        }
        const l = Math.hypot(f, s)
        if (l > 1) {
          f /= l
          s /= l
        }
        const [fx, fz] = cam.forward()
        // 右手方向 = forward × up
        return {x: fx * f - fz * s, z: fz * f + fx * s, fast}
      }

      // ── 搭场景（先让黑幕画出来再算，免得卡在上一帧） ──
      const build = async (): Promise<void> => {
        await new Promise(r => setTimeout(r, 40))
        if (disposed) return
        const sc = createCaveScene(canvas, {lowPower})
        scene = sc
        hud.progress(0.55)
        field = (x, y, z) => sc.grid.sample(x, y, z)
        const circles: Circle[] = [
          ...sc.obstacles.map(o => ({x: o.x, z: o.z, r: o.r})),
          ...MIRRORS.map(m => ({x: m.p[0], z: m.p[1], r: 0.62})),
          ...TARGETS.map(t => ({x: t.p[0], z: t.p[1], r: 0.45})),
          {x: 0, z: -6, r: 0.85},
        ]
        player = createPlayer(field, circles)
        player.place(START.p[0], START.p[1], START.yaw)
        cam = createFollowCamera(sc.camera, field)
        cam.snap(player.state, START.yaw)
        cam.update(0, player.state, {yaw: START.yaw, speed: 0})
        puzzle = createPuzzle(field, {
          save,
          emit: ev => {
            if (ev.type === 'beam') {
              sc.setBeam(ev.trace.segs, ev.from)
              if (ready) audio?.zing()
            } else if (ev.type === 'lit') {
              const t = TARGETS[ev.index]
              audio?.lit(t.color)
              if (puzzle) hud.setLit(puzzle.lit)
              persist()
              queueShot({
                shot: SHOTS[t.id as 't-red'],
                dur: 1.5,
                hold: 3,
                back: ev.all ? 0.01 : 1.4,
                after: ev.all ? finale : undefined,
              })
              // 推到机位后再亮
              setTimeout(() => sc.lightZone(t.id as 't-red'), 1100)
            } else if (ev.type === 'found') {
              const sp = SPECIMENS[ev.index]
              hud.card(sp.name, sp.line)
              if (puzzle) hud.setFound(puzzle.found, true)
              audio?.found()
            }
          },
        })
        function finale(): void {
          sc.lightZone('finale')
          audio?.finale()
          sc.setSky(0.65)
          playShot({shot: SHOTS.finale, dur: 2.6, hold: 7.5, back: 2.2})
        }
        // 读档：点亮过的直接亮着
        for (const id of puzzle.lit) sc.lightZone(id as 't-red', true)
        if (puzzle.done) {
          sc.lightZone('finale', true)
          sc.setSky(0.65)
        }
        for (let i = 0; i < MIRRORS.length; i++) sc.setMirror(i, visAngle[i], puzzle.steps[i], 0)
        hud.setLit(puzzle.lit)
        hud.setFound(puzzle.found)
        puzzle.start()
        try {
          hero = await createHero()
        } catch (error) {
          console.warn('[rongdong] hero failed', error)
        }
        if (disposed) {
          hero?.dispose()
          return
        }
        if (hero) sc.scene.add(hero.root)
        hud.progress(0.85)
        audio = createCaveAudio()
        try {
          await sc.compile()
        } catch {
          /* 编不了就边画边编 */
        }
        if (disposed) return
        ready = true
        hud.progress(1)
        hud.reveal()
        if (!puzzle.lit.size) hud.line('引光，点亮三盏灯芯', 6)
      }
      void build().catch(error => {
        console.error('[rongdong] build failed', error)
        opts.onLeave()
      })

      // ── 每帧 ──
      let acc = 0
      let saveT = 0
      let stepDist = 0
      const dripAge = DRIPS.map(() => 0)
      const lampAt = new THREE.Vector3()
      const probeAt = new THREE.Vector3()
      update = (dt: number) => {
        const sc = scene
        if (!sc || !player || !puzzle || !cam) return
        const d = Math.min(dt, 0.1)
        hud.update(d)
        if (ready) {
          acc += d
          let n = 0
          const inp = moveInput()
          const beamReady = sc.beamReveal >= sc.beamTotal - 0.01
          while (acc >= DT && n < MAX_STEPS) {
            player.fixedUpdate(DT, inp)
            puzzle.fixedUpdate(DT, player.state, beamReady)
            acc -= DT
            n++
          }
          if (n === MAX_STEPS) acc = 0
        }
        const a = Math.min(1, acc / DT)
        const s = player.state,
          p = player.prev
        const px = p.x + (s.x - p.x) * a,
          py = p.y + (s.y - p.y) * a,
          pz = p.z + (s.z - p.z) * a
        let dy = s.yaw - p.yaw
        dy = Math.atan2(Math.sin(dy), Math.cos(dy))
        const pyaw = p.yaw + dy * a
        // 机位演出
        if (cine) {
          cineLeft -= d
          if (cineLeft <= 0) {
            cine = 0
            const then = cineThen
            cineThen = undefined
            const next = cineQueue.shift()
            if (next) playShot(next)
            else hud.cine(false)
            then?.()
          }
        }
        cam.update(d, {x: px, y: py, z: pz}, {yaw: s.yaw, speed: s.speed})
        // 镜石：最近那块（够近才能转），转动过去要一点时间
        nearMirror = -1
        let best = NEAR_MIRROR
        MIRRORS.forEach((m, i) => {
          const dd = Math.hypot(s.x - m.p[0], s.z - m.p[1])
          if (dd < best) {
            best = dd
            nearMirror = i
          }
        })
        hud.showTurn(ready && nearMirror >= 0 && !cine && !hud.bookOpen)
        for (let i = 0; i < MIRRORS.length; i++) {
          visAngle[i] += (wantAngle[i] - visAngle[i]) * Math.min(1, d * 9)
          sc.setMirror(i, visAngle[i], puzzle.steps[i], i === nearMirror ? 1 : 0)
        }
        // 灯芯提示：照到它的光颜色对了，球里的颜色更亮
        const hit = puzzle.trace.hit
        TARGETS.forEach((t, i) => {
          sc.hintTarget(i, hit && hit.target === t.id ? (hit.color === t.color ? 1 : 0.35) : 0)
        })
        // 人
        if (hero) {
          hero.root.position.set(px, py, pz)
          hero.root.rotation.y = pyaw
          hero.update(d, s.speed, sc.time)
          lampAt.copy(hero.lampPosition())
          sc.setLamp(lampAt, 1)
          probeAt.set(px, py + 1.1, pz)
          hero.light(sc.probe(probeAt), 1)
        } else sc.setLamp(lampAt.set(px + 0.3, py + 0.9, pz), 1)
        // 声音
        if (audio && ready) {
          stepDist += s.speed * d
          if (stepDist > 0.72) {
            stepDist = 0
            audio.step()
          }
          for (let i = 0; i < DRIPS.length; i++) {
            const dr = DRIPS[i]
            const st = dripState(i, sc.time)
            if (st.age < dripAge[i]) audio.drip(Math.hypot(s.x - dr[0], s.z - dr[1]))
            dripAge[i] = st.age
          }
          let near = 99
          for (const seg of puzzle.trace.segs) {
            const ax = seg.a[0],
              az = seg.a[2],
              bx = seg.b[0] - ax,
              bz = seg.b[2] - az
            const l2 = bx * bx + bz * bz || 1
            const t = Math.max(0, Math.min(1, ((s.x - ax) * bx + (s.z - az) * bz) / l2))
            near = Math.min(near, Math.hypot(s.x - ax - bx * t, s.z - az - bz * t))
          }
          audio.hum(Math.max(0, 1 - near / 7))
          const hp = puzzle.holdProgress()
          audio.charge(hp.target ? hp.k : 0)
        }
        sc.render(d)
        saveT -= d
        if (saveT <= 0) {
          saveT = 1.5
          if (puzzle.dirty) persist()
        }
      }

      inspect = () => {
        if (!scene || !player || !puzzle || !cam) return null
        const sc = scene,
          pl = player,
          pz = puzzle,
          cm = cam
        return {
          scene: sc,
          player: {x: pl.state.x, y: pl.state.y, z: pl.state.z, yaw: pl.state.yaw},
          steps: pz.steps.slice(),
          lit: [...pz.lit],
          found: [...pz.found],
          done: pz.done,
          hit: pz.trace.hit,
          ready,
          setSteps(next) {
            pz.setSteps(next)
            next.forEach((v, i) => {
              const a = (v * Math.PI) / 8
              wantAngle[i] = a
              visAngle[i] = a
            })
          },
          teleport(x, z, yaw = pl.state.yaw, camYaw, pitch) {
            pl.place(x, z, yaw)
            cm.snap(pl.state, camYaw ?? yaw)
            if (pitch !== undefined) cm.orbit.pitch = pitch
          },
          shot(name, dur = 0.01) {
            if (name === null) {
              cm.release()
              return
            }
            const s = typeof name === 'string' ? SHOTS[name] : name
            cm.play(s, dur, -1, 1)
            hud.cine(true)
          },
          stats() {
            const info = sc.renderer.info.render
            return {
              calls: info.calls,
              tris: info.triangles,
              lights: sc.scene.children.length,
              verts: sc.meshStats.verts,
            }
          },
        }
      }

      teardown = () => {
        disposed = true
        canvas.removeEventListener('pointerdown', down)
        canvas.removeEventListener('pointermove', move)
        canvas.removeEventListener('pointerup', up)
        canvas.removeEventListener('pointercancel', up)
        window.removeEventListener('keydown', keydown, true)
        window.removeEventListener('keyup', keyup, true)
        window.removeEventListener('blur', lose)
        root.removeEventListener('contextmenu', contextMenu)
        if (puzzle?.dirty) persist()
        hero?.dispose()
        audio?.dispose()
        hud.dispose()
        scene?.dispose()
        root.remove()
        scene = null
        hero = null
        audio = null
      }
    },
    update(dt) {
      update?.(dt)
    },
    exit() {
      teardown?.()
      teardown = null
      update = null
      inspect = null
    },
    dispose() {
      teardown?.()
      teardown = null
      update = null
      inspect = null
    },
  }
  return {module, inspect: () => inspect?.() ?? null}
}
