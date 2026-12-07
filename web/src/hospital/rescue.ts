import * as THREE from 'three'
import './rescue.css'
import {createAmbulanceModel, type AmbulanceModel} from './ambulance-model.ts'
import {ER_SITE, HOSPITAL_NAME} from './frame.ts'
import type {Avatar} from '../../../lib/avatar'

/**
 * 气血归零 → 120 (IDOK-950 v2). When the player's own 气血 hits 0 (combat `down`), a 120 ambulance is dispatched: it
 * drives up the nearest road with lights and siren, parks, two paramedics wheel a stretcher to the player and load
 * them; a veil carries the player to 桂林市人民医院 (the ER door travel site) and the hospital scene wakes them in the
 * 抢救室 bed with full 气血.
 *
 * If a friend revives the player before the 15 s down window ends, the ambulance turns off its siren and leaves.
 * Everything here is a local show, like the taxi: the server only sees the normal `hospital` travel (ops travel
 * site `hospital:er`), and the rejoin after travel restores full 气血 (multiplayer); solo has no 气血 to restore.
 *
 * Phases: idle → dispatch (1 s, call placed) → driving → parked (doors, paramedics walk over) → loading → transport
 * (veil, travel, hospital) → idle. leaving = drives off after a revive.
 */
export interface RescueOptions {
  scene: THREE.Scene
  camera: THREE.Camera
  walkerPosition(): THREE.Vector3 | null
  ground(x: number, z: number, hintY: number): number
  surfaceAt(x: number, z: number): readonly number[] | undefined
  /** Travel to the ER door (walkTo with reason 'hospital'); resolves when the walker stands there. */
  travel(x: number, z: number, yaw: number, name: string): Promise<boolean>
  /** Wake up inside (hospital `enter('revive')`). */
  enterHospital(): Promise<boolean>
  preloadHospital(): void
  /** Mode switches, flights, indoor scenes: no ambulance. */
  blocked(): boolean
}

export type RescuePhase = 'idle' | 'dispatch' | 'driving' | 'parked' | 'loading' | 'transport' | 'leaving'

export interface AmbulanceRescue {
  readonly phase: RescuePhase
  /** Per frame (main loop). */
  tick(dt: number): void
  /** QA (?verify): run the chain without a fight; `downSeconds` is the simulated down window. */
  simulate(downSeconds?: number, revivedAfter?: number): void
  abort(): void
  dispose(): void
}

const toast = (text: string, ms = 3000) => window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms}}))
const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}
const ROAD = 0

/** Two-tone siren (Web Audio), louder as the ambulance closes in; silent until the page has had a gesture. */
function createSiren() {
  let ctx: AudioContext | null = null,
    osc: OscillatorNode | null = null,
    gain: GainNode | null = null,
    lfo: OscillatorNode | null = null,
    lfoGain: GainNode | null = null
  return {
    start() {
      try {
        const AC =
          window.AudioContext ?? (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext
        if (!AC || osc) return
        ctx ??= new AC()
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
        osc = ctx.createOscillator()
        osc.type = 'triangle'
        osc.frequency.value = 780
        // Square LFO switches between ~650 and ~900 Hz twice a second (the familiar hi–lo of a Chinese 120).
        lfo = ctx.createOscillator()
        lfo.type = 'square'
        lfo.frequency.value = 1.6
        lfoGain = ctx.createGain()
        lfoGain.gain.value = 125
        lfo.connect(lfoGain).connect(osc.frequency)
        const lp = ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 2600
        gain = ctx.createGain()
        gain.gain.value = 0
        osc.connect(lp).connect(gain).connect(ctx.destination)
        osc.start()
        lfo.start()
      } catch {
        /* no audio */
      }
    },
    level(v: number) {
      if (gain && ctx) gain.gain.setTargetAtTime(Math.max(0, Math.min(0.16, v)), ctx.currentTime, 0.08)
    },
    stop() {
      try {
        if (gain && ctx) gain.gain.setTargetAtTime(0, ctx.currentTime, 0.15)
      } catch {
        /* */
      }
      const o = osc,
        l = lfo
      osc = lfo = null
      setTimeout(() => {
        try {
          o?.stop()
          l?.stop()
        } catch {
          /* */
        }
      }, 600)
    },
    dispose() {
      this.stop()
      setTimeout(() => {
        void ctx?.close().catch(() => {})
        ctx = null
      }, 800)
    },
  }
}

/** Status pill at the top of the screen (CSS in hospital-ui.css → .amb-pill); never over the road or the centre. */
function createPill() {
  const el = document.createElement('div')
  el.className = 'amb-pill'
  el.hidden = true
  el.innerHTML = '<i class="amb-pill-dot"></i><span class="amb-pill-text"></span>'
  document.body.append(el)
  const label = el.querySelector('.amb-pill-text') as HTMLElement
  let last = ''
  return {
    show(text: string) {
      if (text !== last) {
        label.textContent = text
        last = text
      }
      el.hidden = false
    },
    hide() {
      el.hidden = true
      last = ''
    },
    dispose() {
      el.remove()
    },
  }
}

export function createAmbulanceRescue(options: RescueOptions): AmbulanceRescue {
  const {scene} = options
  let phase: RescuePhase = 'idle'
  let clock = 0,
    phaseT = 0,
    deadline = 0,
    down = false,
    flashT = 0
  let model: AmbulanceModel | null = null
  const siren = createSiren()
  let pill: ReturnType<typeof createPill> | null = null
  const from = new THREE.Vector3(),
    to = new THREE.Vector3(),
    park = new THREE.Vector3(),
    player = new THREE.Vector3()
  let driveS = 6,
    heading = 0
  let crew: {
    root: THREE.Group
    mixer: THREE.AnimationMixer
    walk?: THREE.AnimationAction
    idle?: THREE.AnimationAction
  }[] = []
  let crewLoading: Promise<void> | null = null
  let stretcher: THREE.Group | null = null
  let simulated: {until: number; revivedAt: number} | null = null

  const ensurePill = () => (pill ??= createPill())
  const set = (p: RescuePhase) => {
    phase = p
    phaseT = 0
    if (p === 'loading' || p === 'transport') document.body.dataset.ambulance = p
    else delete document.body.dataset.ambulance
  }

  // ---- route: the nearest road point, and the direction the road runs from it ------------------------------------
  function isRoad(x: number, z: number) {
    return options.surfaceAt(x, z)?.includes(ROAD) ?? false
  }
  function plan(p: THREE.Vector3) {
    // Nearest road point from the player: the ray that found it is roughly the kerb normal, so the road runs across it.
    let stop: [number, number] | null = null,
      normal = 0
    for (let r = 2.5; r <= 34 && !stop; r += 1.5) {
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2
        const x = p.x + Math.cos(a) * r,
          z = p.z + Math.sin(a) * r
        if (isRoad(x, z)) {
          stop = [x + Math.cos(a) * 1.6, z + Math.sin(a) * 1.6]
          normal = a
          break
        }
      }
    }
    if (!stop) {
      stop = [p.x + 5, p.z]
      normal = 0
    }
    // The road runs along the longest straight run of road through the stop point (works on the kerb and on the
    // carriageway itself); the ambulance comes in from the longer end.
    const run = (a: number) => {
      let len = 0
      for (let d = 4; d <= 64; d += 4) {
        if (isRoad(stop![0] + Math.cos(a) * d, stop![1] + Math.sin(a) * d)) len = d
        else break
      }
      return len
    }
    let bestDir = normal + Math.PI / 2,
      best = -1,
      bestLen = 30
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI,
        fwd = run(a),
        back = run(a + Math.PI)
      if (fwd + back > best) {
        best = fwd + back
        bestDir = fwd >= back ? a : a + Math.PI
        bestLen = Math.max(24, Math.max(fwd, back))
      }
    }
    to.set(stop[0], 0, stop[1])
    from.set(stop[0] + Math.cos(bestDir) * bestLen, 0, stop[1] + Math.sin(bestDir) * bestLen)
    park.copy(to)
    heading = Math.atan2(-(to.x - from.x), -(to.z - from.z))
  }

  function placeModel(x: number, z: number) {
    if (!model) return
    const y = options.ground(x, z, player.y)
    model.group.position.set(x, y, z)
    model.group.rotation.y = heading
  }

  async function loadCrew() {
    if (crewLoading) return crewLoading
    crewLoading = (async () => {
      const [character, crowd, {avatar}] = await Promise.all([
        import('../walk/character.ts'),
        import('../traffic/crowd.ts'),
        import('../look/avatar.ts'),
      ])
      let seed = 0x120
      const r = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return seed / 2 ** 32
      }
      for (let i = 0; i < 2; i++) {
        const look = crowd.randomPasserby(r, 'young')
        const model = await character.previewCharacter(look as Avatar, {
          top: 'top_npc_paramedic',
          bottom: 'bottom_npc_paramedic',
          shoes: 'shoes_traffic_duty',
          hat: 'hat_none',
          bag: 'bag_none',
        })
        model.scene.userData = {}
        const body = model.scene
        const root = new THREE.Group()
        root.add(body)
        root.visible = false
        const mixer = new THREE.AnimationMixer(body)
        const clip = (n: string) => model.animations.find(c => c.name === n)
        const walk = clip(avatar.clips.walk) ? mixer.clipAction(clip(avatar.clips.walk)!) : undefined
        const idle = clip(avatar.clips.idle) ? mixer.clipAction(clip(avatar.clips.idle)!) : undefined
        idle?.play()
        crew.push({root, mixer, walk, idle})
        scene.add(root)
      }
      // The stretcher: frame, orange mattress, wheels.
      stretcher = new THREE.Group()
      const mat = new THREE.MeshStandardMaterial({color: 0xe8a23a, roughness: 0.6})
      const steel = new THREE.MeshStandardMaterial({color: 0xb8bec2, roughness: 0.3, metalness: 0.8})
      const m1 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.1, 1.85), mat)
      m1.position.y = 0.9
      const m2 = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.08, 1.95), steel)
      m2.position.y = 0.82
      stretcher.add(m1, m2)
      for (const [x, z] of [
        [-0.26, -0.8],
        [0.26, -0.8],
        [-0.26, 0.8],
        [0.26, 0.8],
      ]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.75, 0.04), steel)
        leg.position.set(x!, 0.42, z!)
        stretcher.add(leg)
      }
      stretcher.visible = false
      scene.add(stretcher)
    })().catch(error => {
      console.warn('Ambulance crew unavailable', error)
    })
    return crewLoading
  }

  function crewPose(i: number, x: number, z: number, yaw: number, moving: boolean, dt: number) {
    const c = crew[i]
    if (!c) return
    c.root.visible = true
    c.root.position.set(x, options.ground(x, z, player.y), z)
    c.root.rotation.y = yaw + Math.PI
    const want = moving ? c.walk : c.idle
    const other = moving ? c.idle : c.walk
    if (want && !want.isRunning()) {
      want.reset().play()
      other?.crossFadeTo(want, 0.25, false)
    }
    c.mixer.update(dt)
  }

  function hideCrew() {
    for (const c of crew) c.root.visible = false
    if (stretcher) stretcher.visible = false
  }

  function dispatch() {
    const p = options.walkerPosition()
    if (!p || options.blocked()) return
    player.copy(p)
    set('dispatch')
    options.preloadHospital()
    void loadCrew()
    toast('气血归零，已为你呼叫 120 急救车', 3200)
  }

  function startDriving() {
    plan(player)
    model ??= createAmbulanceModel()
    if (!model.group.parent) scene.add(model.group)
    model.setDoors(0)
    model.group.visible = true
    const remaining = Math.max(0, deadline - clock)
    driveS = Math.max(3.5, Math.min(9, remaining - 6))
    placeModel(from.x, from.z)
    siren.start()
    set('driving')
  }

  function leave() {
    if (phase === 'idle' || phase === 'leaving' || phase === 'transport') return
    if (!model?.group.visible) {
      reset()
      return
    }
    toast('已被救起，救护车返回', 2400)
    siren.stop()
    hideCrew()
    set('leaving')
  }

  function reset() {
    siren.stop()
    if (model) {
      model.group.visible = false
      model.setDoors(0)
    }
    hideCrew()
    pill?.hide()
    simulated = null
    set('idle')
  }

  async function transport() {
    set('transport')
    siren.stop()
    pill?.show(`正在送往${HOSPITAL_NAME}`)
    try {
      const ok = await options.travel(ER_SITE.x, ER_SITE.z, ER_SITE.yaw, `${HOSPITAL_NAME} · 急诊`)
      reset()
      if (!ok) {
        toast('救护车未能出发，请稍后重试', 2600)
        return
      }
      await options.enterHospital()
    } catch (error) {
      console.warn('Ambulance transport failed', error)
      reset()
    }
  }

  const onSelf = (e: Event) => {
    const d = (e as CustomEvent<{down: boolean; remaining: number; helper?: string}>).detail
    if (!d || simulated) return
    const now = clock
    if (d.down) {
      deadline = now + Math.max(0, d.remaining) / 1000
      if (!down) {
        down = true
        if (phase === 'idle') dispatch()
      }
      return
    }
    if (!down) return
    down = false
    // Risen: at the end of the window it was a self-rise (no one helped) → load and go; earlier means a friend helped.
    if (now >= deadline - 1.2) {
      if (phase !== 'idle' && phase !== 'leaving' && phase !== 'transport') {
        void loadCrew()
        if (phase === 'dispatch' || phase === 'driving' || phase === 'parked') set('loading')
      }
    } else leave()
  }
  window.addEventListener('combat:self', onSelf)

  return {
    get phase() {
      return phase
    },
    tick(dt) {
      dt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0))
      clock += dt
      if (simulated) {
        if (down && clock >= simulated.revivedAt) {
          down = false
          leave()
        } else if (down && clock >= simulated.until) {
          down = false
          if (phase === 'dispatch' || phase === 'driving' || phase === 'parked') set('loading')
        }
      }
      if (phase === 'idle') return
      phaseT += dt
      flashT += dt
      if (model?.group.visible) model.flash(flashT, phase !== 'leaving' || phaseT < 1.5)
      const remaining = Math.max(0, Math.ceil(deadline - clock))
      const dist = model?.group.visible ? model.group.position.distanceTo(options.walkerPosition() ?? player) : 999
      siren.level(phase === 'driving' || phase === 'parked' ? 0.16 * Math.max(0.15, 1 - dist / 120) : 0)
      if (options.blocked() && phase !== 'transport') {
        reset()
        return
      }
      switch (phase) {
        case 'dispatch':
          ensurePill().show('120 急救车已出发')
          if (phaseT > 1) startDriving()
          break
        case 'driving': {
          const k = smooth(phaseT / driveS)
          const x = from.x + (park.x - from.x) * k,
            z = from.z + (park.z - from.z) * k
          const before = model!.group.position.clone()
          placeModel(x, z)
          model!.roll(before.distanceTo(model!.group.position))
          ensurePill().show(`120 急救车 · 约 ${Math.max(1, Math.ceil(driveS - phaseT))} 秒到达`)
          if (phaseT >= driveS) {
            set('parked')
            model!.setDoors(0)
          }
          break
        }
        case 'parked': {
          model!.setDoors(Math.min(1, phaseT / 0.8))
          ensurePill().show(remaining > 0 ? `急救人员正在赶来 · ${remaining}` : '急救人员正在赶来')
          // Paramedics come out of the back with the stretcher and walk to the player.
          const back = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading))
            .multiplyScalar(3.3)
            .add(model!.group.position)
          const target = options.walkerPosition() ?? player
          const k = smooth((phaseT - 0.6) / 2.6)
          const sx = back.x + (target.x - back.x) * k,
            sz = back.z + (target.z - back.z) * k
          const yaw = Math.atan2(target.x - back.x, target.z - back.z)
          const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
          const moving = k > 0 && k < 1
          crewPose(
            0,
            sx + Math.sin(yaw) * 0.2 + side.x * 1.15,
            sz + Math.cos(yaw) * 0.2 + side.z * 1.15,
            moving ? yaw : yaw - Math.PI / 2,
            moving,
            dt,
          )
          crewPose(1, sx - side.x * 0.9, sz - side.z * 0.9, moving ? yaw : yaw + Math.PI / 2, moving, dt)
          if (stretcher) {
            stretcher.visible = phaseT > 0.6
            stretcher.position.set(sx + side.x * 0.1, options.ground(sx, sz, player.y), sz + side.z * 0.1)
            stretcher.rotation.y = yaw
          }
          // Wait here until the window ends (self-rise moves to loading via onSelf / simulate); a lost packet must not
          // leave the crew standing there for ever.
          if (clock > deadline + 2.5 && !down) set('loading')
          else if (clock > deadline + 6) set('loading')
          break
        }
        case 'loading':
          ensurePill().show('正在抬上担架')
          if (phaseT > 1.1) void transport()
          break
        case 'leaving': {
          const k = smooth(phaseT / 4)
          const x = park.x + (from.x - park.x) * k,
            z = park.z + (from.z - park.z) * k
          placeModel(x, z)
          pill?.hide()
          if (phaseT > 4) reset()
          break
        }
        default:
          break
      }
    },
    simulate(downSeconds = 15, revivedAfter = Infinity) {
      if (phase !== 'idle') return
      const p = options.walkerPosition()
      if (!p) return
      simulated = {until: clock + downSeconds, revivedAt: clock + revivedAfter}
      deadline = clock + downSeconds
      down = true
      dispatch()
    },
    abort() {
      if (phase !== 'transport') reset()
    },
    dispose() {
      window.removeEventListener('combat:self', onSelf)
      reset()
      siren.dispose()
      model?.dispose()
      model = null
      for (const c of crew) {
        c.mixer.stopAllAction()
        c.root.removeFromParent()
      }
      const gone = crew
      if (gone.length)
        import('../walk/character.ts')
          .then(m => {
            for (const c of gone) if (c.root.children[0]) m.disposeCharacterParts(c.root.children[0])
          })
          .catch(() => {})
      crew = []
      stretcher?.removeFromParent()
      pill?.dispose()
      pill = null
    },
  }
}
