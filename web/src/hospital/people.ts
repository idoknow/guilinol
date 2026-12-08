import * as THREE from 'three'
import {BEDS, PEOPLE, type Person, type Role, type Stop} from './layout.ts'
import type {Avatar} from '../../../lib/avatar'

/**
 * The hospital's people (IDOK-950): doctors in white coats on rounds, nurses at the triage desk and the nurse station
 * or pushing a wheelchair, patients waiting seated, walking with an IV pole or lying in the ward beds, visitors
 * queuing at the counters, and two paramedics wheeling a stretcher in from the ambulance.
 *
 * Everyone follows a scripted loop from layout.ts (walk a leg, hold a pose at the stop). The rigged street figure is
 * dressed in NPC-only uniforms (catalog `top_npc_*`) and gets small extras (coat skirt, cap, mask, IV pole,
 * wheelchair). Deterministic: the clock starts from each person's `phase`, no unseeded randomness.
 */
export interface HospitalPeople {
  readonly group: THREE.Group
  prepare(): Promise<void>
  /** Advance scripted people; returns the paramedic gurney pose for the scene. */
  step(dt: number, camera: THREE.Camera): {x: number; z: number; yaw: number; loaded: boolean} | null
  /** People the player bumps into (discs). */
  discs(): readonly {x: number; z: number; r: number}[]
  metrics(): {shown: number; drawCalls: number; triangles: number; people: number}
  dispose(): void
}

type Outfit = {top: string; bottom: string; shoes: string; hat: string; bag: string}
const UNIFORM: Record<Exclude<Role, 'visitor'>, Outfit[]> = {
  doctor: [
    {
      top: 'top_npc_doctor_coat',
      bottom: 'bottom_default_pants',
      shoes: 'shoes_default_sneaker',
      hat: 'hat_none',
      bag: 'bag_none',
    },
    {
      top: 'top_npc_doctor_coat',
      bottom: 'bottom_daily_drape_crop',
      shoes: 'shoes_linen_loafer',
      hat: 'hat_none',
      bag: 'bag_none',
    },
  ],
  nurse: [
    {
      top: 'top_npc_scrubs_teal',
      bottom: 'bottom_npc_scrubs_teal',
      shoes: 'shoes_default_sneaker',
      hat: 'hat_none',
      bag: 'bag_none',
    },
    {
      top: 'top_npc_scrubs_pink',
      bottom: 'bottom_npc_scrubs_white',
      shoes: 'shoes_default_sneaker',
      hat: 'hat_none',
      bag: 'bag_none',
    },
  ],
  patient: [
    {
      top: 'top_npc_patient_gown',
      bottom: 'bottom_npc_patient_gown',
      shoes: 'shoes_linen_loafer',
      hat: 'hat_none',
      bag: 'bag_none',
    },
  ],
  paramedic: [
    {
      top: 'top_npc_paramedic',
      bottom: 'bottom_npc_paramedic',
      shoes: 'shoes_traffic_duty',
      hat: 'hat_none',
      bag: 'bag_none',
    },
  ],
  clerk: [
    {
      top: 'top_npc_scrubs_pink',
      bottom: 'bottom_npc_scrubs_white',
      shoes: 'shoes_default_sneaker',
      hat: 'hat_none',
      bag: 'bag_none',
    },
  ],
}

interface Template {
  scene: THREE.Object3D
  clips: THREE.AnimationClip[]
  role: Role
  variant: number
  female: boolean
}
interface Actor {
  readonly person: Person
  pos: {x: number; z: number}
  yaw: number
  speed: number
  leg: number
  dwell: number
  pose: 'walk' | 'idle' | 'sit' | 'lie'
  root?: THREE.Group
  mixer?: THREE.AnimationMixer
  actions?: Partial<Record<'walk' | 'idle' | 'sit', THREE.AnimationAction>>
  current?: 'walk' | 'idle' | 'sit'
  extras?: THREE.Object3D[]
}

/** Seeded random (the look of each person is fixed). */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const SEAT_DROP = 0.0
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** Lying patients for the occupied ward and bay beds (static, idle breathing). */
function bedPatients(): {id: number; x: number; z: number; headX: number; headZ: number}[] {
  return BEDS.filter(b => b.occupied).map((b, i) => ({
    id: 200 + i,
    x: (b.rect.minX + b.rect.maxX) / 2,
    z: (b.rect.minZ + b.rect.maxZ) / 2,
    headX: b.head.x,
    headZ: b.head.z,
  }))
}

export function createHospitalPeople(opts: {lite?: boolean} = {}): HospitalPeople {
  const group = new THREE.Group()
  group.name = 'hospital people'
  const lite = !!opts.lite
  /** People beyond this are not drawn (the hall is long; most of them are behind walls anyway). */
  const FAR_M = lite ? 18 : 30
  // On phones keep the posts, the paramedics and a few walkers.
  const keepLite = new Set([1, 2, 3, 5, 10, 11, 20, 21, 23, 30, 33, 36, 37, 39, 50, 51, 60, 61])
  const people = PEOPLE.filter(p => !lite || keepLite.has(p.id))
  const lying = bedPatients().filter((_, i) => !lite || i % 3 === 0)
  const actors: Actor[] = people.map(person => {
    const first = person.route[0]
    return {
      person,
      pos: {x: first?.x ?? 0, z: first?.z ?? 0},
      yaw: first?.face ?? 0,
      speed: 0,
      leg: 0,
      dwell: (first?.dwell ?? 0) * (person.phase ?? 0),
      pose: first?.pose === 'sit' ? 'sit' : 'idle',
    }
  })
  const lyingActors: Actor[] = lying.map(l => ({
    person: {id: l.id, role: 'patient', route: [], speed: 0},
    pos: {x: l.x, z: l.z},
    yaw: Math.atan2(l.headX, l.headZ) - Math.PI,
    speed: 0,
    leg: 0,
    dwell: 0,
    pose: 'lie',
  }))
  // Start each walker part-way along its loop so the hall is not in lockstep on entry.
  for (const a of actors) {
    const r = a.person.route
    if (r.length < 2 || !a.person.speed) continue
    const start = Math.floor((a.person.phase ?? (a.person.id * 0.37) % 1) * r.length) % r.length
    a.leg = start
    a.pos = {x: r[start]!.x, z: r[start]!.z}
    a.dwell = 0
  }

  const templates: Template[] = []
  const lead = actors.find(a => a.person.id === 50)
  const tail = actors.find(a => a.person.id === 51)
  let disposed = false,
    prepared: Promise<void> | null = null
  let shown = 0,
    drawCalls = 0,
    tris = 0
  const extrasMat = {
    coat: new THREE.MeshStandardMaterial({color: 0xf6f7f4, roughness: 0.7, side: THREE.DoubleSide}),
    white: new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.6}),
    mask: new THREE.MeshStandardMaterial({color: 0x9fd0e6, roughness: 0.8}),
    steel: new THREE.MeshStandardMaterial({color: 0xc3cacd, roughness: 0.3, metalness: 0.8}),
    bag: new THREE.MeshStandardMaterial({color: 0xe8f4f8, roughness: 0.2, transparent: true, opacity: 0.75}),
    dark: new THREE.MeshStandardMaterial({color: 0x262a2e, roughness: 0.6}),
    blanket: new THREE.MeshStandardMaterial({color: 0x8fd0c6, roughness: 0.9}),
    clip: new THREE.MeshStandardMaterial({color: 0x5a4632, roughness: 0.6}),
    reflect: new THREE.MeshBasicMaterial({color: 0xe8f03a}),
  }
  const extrasGeo = {
    // Open-front coat skirt from the hip to the knee.
    coat: new THREE.CylinderGeometry(0.19, 0.27, 0.58, 14, 1, true, Math.PI * 0.58, Math.PI * 1.84).translate(
      0,
      0.66,
      0,
    ),
    cap: new THREE.BoxGeometry(0.2, 0.07, 0.14),
    mask: new THREE.BoxGeometry(0.1, 0.06, 0.02),
    pole: new THREE.CylinderGeometry(0.013, 0.013, 1.9, 5).translate(0, 0.95, 0),
    poleFoot: new THREE.CylinderGeometry(0.2, 0.2, 0.04, 5).translate(0, 0.03, 0),
    bag: new THREE.BoxGeometry(0.13, 0.2, 0.05).translate(0, 1.78, 0),
    chairSeat: new THREE.BoxGeometry(0.5, 0.06, 0.46),
    chairBack: new THREE.BoxGeometry(0.5, 0.5, 0.05),
    wheel: new THREE.TorusGeometry(0.28, 0.025, 5, 16).rotateY(Math.PI / 2),
    blanket: new THREE.BoxGeometry(0.84, 0.2, 1.3),
    clipboard: new THREE.BoxGeometry(0.22, 0.3, 0.02),
    band: new THREE.BoxGeometry(0.5, 0.05, 0.32),
  }

  async function prepare() {
    if (prepared) return prepared
    prepared = (async () => {
      const [character, crowd] = await Promise.all([import('../walk/character.ts'), import('../traffic/crowd.ts')])
      const r = rng(0x950)
      const needed: [Role, number][] = []
      for (const a of [...actors, ...lyingActors]) {
        const role = a.person.role
        const variants = role === 'visitor' ? 4 : UNIFORM[role].length
        const v = (a.person.id * 7) % variants
        if (!needed.some(([ro, vv]) => ro === role && vv === v)) needed.push([role, v])
      }
      for (const [role, variant] of needed) {
        if (disposed) return
        const age =
          role === 'patient'
            ? variant % 2
              ? 'elder'
              : 'middle'
            : role === 'visitor'
              ? (['young', 'middle', 'elder', 'student'] as const)[variant % 4]
              : variant % 2
                ? 'middle'
                : 'young'
        const look = crowd.randomPasserby(r, age)
        const outfit = role === 'visitor' ? undefined : UNIFORM[role][variant % UNIFORM[role].length]
        const model = await character.previewCharacter(look as Avatar, outfit)
        if (disposed) {
          character.disposeCharacterParts(model.scene)
          return
        }
        const hair = model.scene.userData.creatorHair as THREE.Object3D | undefined
        model.scene.userData = {}
        if (look.hairTint)
          hair?.traverse(node => {
            if (node instanceof THREE.Mesh) (node.material as THREE.MeshStandardMaterial).color.set(look.hairTint!)
          })
        model.scene.scale.set(look.girth * look.height, look.height, look.girth * look.height)
        templates.push({scene: model.scene, clips: model.animations, role, variant, female: look.body === 'f'})
      }
      const {clone} = await import('three/addons/utils/SkeletonUtils.js')
      const {avatar} = await import('../look/avatar.ts')
      for (const a of [...actors, ...lyingActors]) {
        if (disposed) return
        const role = a.person.role
        const variants = role === 'visitor' ? 4 : UNIFORM[role].length
        const v = (a.person.id * 7) % variants
        const t = templates.find(tt => tt.role === role && tt.variant === v)
        if (!t) continue
        const root = new THREE.Group()
        const body = clone(t.scene) as THREE.Object3D
        root.add(body)
        const mixer = new THREE.AnimationMixer(body)
        const clip = (name: string) => t.clips.find(c => c.name === name)
        const actions: Actor['actions'] = {}
        for (const [key, name] of [
          ['walk', avatar.clips.walk],
          ['idle', avatar.clips.idle],
          ['sit', avatar.clips.sit],
        ] as const) {
          const c = clip(name)
          if (c) {
            const act = mixer.clipAction(c)
            act.setLoop(THREE.LoopRepeat, Infinity)
            act.time = ((a.person.id * 0.618) % 1) * c.duration
            actions[key] = act
          }
        }
        a.root = root
        a.mixer = mixer
        a.actions = actions
        a.extras = dress(a, body, t)
        group.add(root)
        play(a, a.pose === 'sit' ? 'sit' : a.pose === 'walk' ? 'walk' : 'idle', true)
        mixer.update(0)
      }
    })().catch(error => {
      console.warn('Hospital people unavailable', error)
    })
    return prepared
  }

  /** Small props that make a role read at a glance. */
  function dress(a: Actor, body: THREE.Object3D, t: Template): THREE.Object3D[] {
    const out: THREE.Object3D[] = []
    const role = a.person.role
    const head = body.getObjectByName('attach_head')
    const torso = body.getObjectByName('attach_torso')
    const hand = body.getObjectByName('attach_hand_r')
    if (role === 'doctor' && a.pose !== 'lie') {
      const coat = new THREE.Mesh(extrasGeo.coat, extrasMat.coat)
      // The coat hangs from the hips; parented to the figure root so the legs move under it.
      body.add(coat)
      out.push(coat)
    }
    if ((role === 'nurse' || role === 'clerk') && head && !t.female === false) {
      const cap = new THREE.Mesh(extrasGeo.cap, extrasMat.white)
      cap.position.set(0, 0.2, -0.02)
      head.add(cap)
      out.push(cap)
    }
    if (a.person.extra === 'mask' && head) {
      const mask = new THREE.Mesh(extrasGeo.mask, extrasMat.mask)
      mask.position.set(0, -0.035, -0.1)
      head.add(mask)
      out.push(mask)
    }
    if (a.person.extra === 'clipboard' && hand) {
      const board = new THREE.Mesh(extrasGeo.clipboard, extrasMat.clip)
      board.rotation.x = -1.1
      hand.add(board)
      out.push(board)
    }
    if (a.person.extra === 'phone' && hand) {
      const phone = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.01), extrasMat.dark)
      hand.add(phone)
      out.push(phone)
    }
    if (role === 'paramedic' && torso) {
      const band = new THREE.Mesh(extrasGeo.band, extrasMat.reflect)
      band.position.set(0, -0.05, 0)
      torso.add(band)
      out.push(band)
    }
    if (a.person.extra === 'iv') {
      const pole = new THREE.Group()
      pole.add(
        new THREE.Mesh(extrasGeo.pole, extrasMat.steel),
        new THREE.Mesh(extrasGeo.poleFoot, extrasMat.steel),
        new THREE.Mesh(extrasGeo.bag, extrasMat.bag),
      )
      pole.position.set(0.42, 0, -0.15)
      a.root!.add(pole)
      out.push(pole)
    }
    if (a.person.extra === 'wheelchair') {
      const chair = new THREE.Group()
      const seat = new THREE.Mesh(extrasGeo.chairSeat, extrasMat.dark)
      seat.position.set(0, 0.5, 0)
      const back = new THREE.Mesh(extrasGeo.chairBack, extrasMat.dark)
      back.position.set(0, 0.78, 0.24)
      chair.add(seat, back)
      for (const s of [-1, 1]) {
        const w = new THREE.Mesh(extrasGeo.wheel, extrasMat.steel)
        w.position.set(s * 0.3, 0.3, 0.05)
        chair.add(w)
      }
      // Pushed in front of the nurse; a seated patient (a lying-pool template) rides in it.
      chair.position.set(0, 0, -0.85)
      a.root!.add(chair)
      out.push(chair)
      const rider = lyingActors.length ? templates.find(tt => tt.role === 'patient') : undefined
      if (rider) {
        import('three/addons/utils/SkeletonUtils.js')
          .then(({clone}) => {
            if (disposed || !a.root) return
            const pr = clone(rider.scene) as THREE.Object3D
            const m = new THREE.AnimationMixer(pr)
            const sit = rider.clips.find(c => c.name === 'sit')
            if (sit) {
              m.clipAction(sit).play()
              m.update(0)
            }
            pr.position.set(0, 0.12, -0.85)
            a.root.add(pr)
            out.push(pr)
          })
          .catch(() => {})
      }
    }
    if (a.pose === 'lie') {
      // Lie on the back, head toward the bed's head end, on the mattress; a blanket over body and legs.
      // Root frame: +z is the head end (people.step turns the root so). Feet at z −0.9, head on the pillow.
      body.rotation.set(Math.PI / 2, 0, 0)
      body.position.set(0, 0.82, -0.92)
      const blanket = new THREE.Mesh(extrasGeo.blanket, extrasMat.blanket)
      blanket.position.set(0, 0.86, -0.3)
      a.root!.add(blanket)
      out.push(blanket)
    }
    return out
  }

  function play(a: Actor, next: 'walk' | 'idle' | 'sit', snap = false) {
    if (!a.actions || a.current === next) return
    const to = a.actions[next] ?? a.actions.idle
    const from = a.current ? a.actions[a.current] : undefined
    if (!to) return
    to.enabled = true
    to.setEffectiveWeight(1)
    to.play()
    if (from && from !== to && !snap) from.crossFadeTo(to, 0.3, false)
    else if (from && from !== to) from.stop()
    a.current = next
  }

  function advance(a: Actor, dt: number) {
    const r = a.person.route
    if (!r.length || a.pose === 'lie') return
    const here = r[a.leg % r.length]!
    if (a.dwell > 0) {
      a.dwell -= dt
      a.speed = 0
      if (here.face !== undefined) a.yaw = turn(a.yaw, here.face, dt * 4)
      a.pose = here.pose === 'sit' ? 'sit' : 'idle'
      return
    }
    if (!a.person.speed || r.length < 2) {
      a.pose = here.pose === 'sit' ? 'sit' : 'idle'
      if (here.face !== undefined) a.yaw = here.face
      return
    }
    const target: Stop = r[(a.leg + 1) % r.length]!
    const dx = target.x - a.pos.x,
      dz = target.z - a.pos.z,
      d = Math.hypot(dx, dz)
    const step = a.person.speed * dt
    if (d <= step) {
      a.pos.x = target.x
      a.pos.z = target.z
      a.leg = (a.leg + 1) % r.length
      a.dwell = target.dwell ?? 0
      a.speed = a.dwell > 0 ? 0 : a.person.speed
      return
    }
    a.pos.x += (dx / d) * step
    a.pos.z += (dz / d) * step
    a.yaw = turn(a.yaw, Math.atan2(dx, dz), dt * 6)
    a.speed = a.person.speed
    a.pose = 'walk'
  }
  const turn = (from: number, to: number, k: number) => wrap(from + wrap(to - from) * Math.min(1, k))

  const frustum = new THREE.Frustum(),
    proj = new THREE.Matrix4(),
    sphere = new THREE.Sphere(),
    cam = new THREE.Vector3()
  const discList: {x: number; z: number; r: number}[] = []

  return {
    group,
    prepare,
    step(dt, camera) {
      shown = drawCalls = tris = 0
      for (const a of actors) if (a !== tail) advance(a, dt)
      // The paramedic pair: lead walks the gurney centre line; one at each end, the gurney between.
      let gurney: ReturnType<HospitalPeople['step']> = null
      if (lead && tail) {
        const dir = {x: Math.sin(lead.yaw), z: Math.cos(lead.yaw)}
        const cx = lead.pos.x,
          cz = lead.pos.z
        const legIndex = lead.leg
        // Loaded from the ambulance until the bay stop (leg 5), empty on the way back.
        const loaded = legIndex < 5 || (legIndex === 5 && lead.dwell > 4.5)
        gurney = {x: cx, z: cz, yaw: lead.yaw, loaded}
        tail.pos = {x: cx - dir.x * 1.35, z: cz - dir.z * 1.35}
        tail.yaw = lead.yaw
        tail.speed = lead.speed
        tail.pose = lead.pose === 'walk' ? 'walk' : 'idle'
        lead.root?.position.set(cx + dir.x * 1.35, 0, cz + dir.z * 1.35)
      }
      camera.updateMatrixWorld()
      proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      frustum.setFromProjectionMatrix(proj)
      camera.getWorldPosition(cam)
      discList.length = 0
      for (const a of [...actors, ...lyingActors]) {
        if (a.pose !== 'lie')
          discList.push({
            x: a === lead ? a.pos.x + Math.sin(a.yaw) * 1.35 : a.pos.x,
            z: a === lead ? a.pos.z + Math.cos(a.yaw) * 1.35 : a.pos.z,
            r: 0.26,
          })
        const root = a.root
        if (!root || !a.mixer) continue
        if (a !== lead) root.position.set(a.pos.x, a.pose === 'sit' ? SEAT_DROP : 0, a.pos.z)
        root.rotation.y = a.yaw + Math.PI
        play(a, a.pose === 'walk' ? 'walk' : a.pose === 'sit' ? 'sit' : 'idle')
        if (a.actions?.walk && a.pose === 'walk')
          a.actions.walk.timeScale = THREE.MathUtils.clamp(a.speed / 1.35, 0.45, 1.2)
        sphere.center.set(root.position.x, 1, root.position.z)
        sphere.radius = 1.6
        const far = (root.position.x - cam.x) ** 2 + (root.position.z - cam.z) ** 2 > FAR_M * FAR_M
        root.visible = !far && frustum.intersectsSphere(sphere)
        if (!root.visible) continue
        a.mixer.update(dt)
        shown++
      }
      if (gurney) discList.push({x: gurney.x, z: gurney.z, r: 0.5})
      return gurney
    },
    discs: () => discList,
    metrics: () => ({shown, drawCalls, triangles: tris, people: actors.length + lyingActors.length}),
    dispose() {
      if (disposed) return
      disposed = true
      group.removeFromParent()
      for (const a of [...actors, ...lyingActors]) {
        a.mixer?.stopAllAction()
        a.root?.traverse(n => {
          if ((n as THREE.SkinnedMesh).isSkinnedMesh) (n as THREE.SkinnedMesh).skeleton.dispose()
        })
      }
      import('../walk/character.ts')
        .then(m => {
          for (const t of templates) m.disposeCharacterParts(t.scene)
        })
        .catch(() => {})
      for (const m of Object.values(extrasMat)) m.dispose()
      for (const g of Object.values(extrasGeo)) g.dispose()
    },
  }
}
