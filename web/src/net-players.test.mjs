// Exercise the real players.tick(), Three transforms, interpolation, correction and seats.
// No DOM layout, GL draws or asset IO: these timings are CPU replay, not device FPS.
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {performance as timer} from 'node:perf_hooks'
import {pathToFileURL} from 'node:url'
import test from 'node:test'
import {build} from 'esbuild'

const tmp = mkdtempSync(join(tmpdir(), 'glol-peers-'))
const ticks = {advance: 0, at: 0, mixer: 0}
const src = resolve('web/src')
const runBench = process.env.GLOL_POSE_BENCH === '1'
const adapters = new Map(
  Object.entries({
    './stall/trike/model': 'export const createTrikeMesh=()=>null,isTrikePaint=()=>false',
    './helicopter/remote-seat': 'export const remoteSeat={}',
    './bus/seats': 'export const forgetRemoteRider=()=>{},noteRemoteRider=()=>{},resolveSeat=()=>false',
    './walk/avatar-rig': 'export function ensureAvatarRig(){}',
    './walk/locomotion-anim':
      'export const createLocomotionAnimator=()=>({reset(){}}),createRemoteLocomotionFeed=()=>()=>{}',
    './combat/state': 'export class Fighter {receive(){} phase(){return "idle"}}',
    './combat/poses': 'export function pose(){}',
    './combat/net': 'export const config={}',
    './emote/playback': 'export function emotePlayback(){}',
    './emote/emotes': 'export const emoteSpan=()=>0,emotesEnabled=()=>false',
    './citizen/use-item': 'export const smokeEnabled=()=>false',
    './smoke/session': 'export class RemoteSmoke{view(){return {puffs:0}}}',
    './smoke/visual': 'export function smokeVisual(){}',
    '../../lib/avatar': 'export const defaultAvatar=()=>({}),sanitizeAvatar=()=>({})',
    './walk/character': "import {Group} from 'three';export const previewCharacter=async()=>({scene:new Group()})",
    './walk/vehicle-model':
      "import {Mesh,Group} from 'three';export const vehicleModel=()=>new Mesh().add(new Group())",
    './walk/remote-mount': 'export const createRemoteMount=()=>({update:()=>false,dispose(){}})',
    './look/avatar': "export const avatar={clips:{idle:'idle',walk:'walk',run:'run'}}",
    './ui/input-mode': 'export const touchUi=()=>globalThis.__touch',
    './look/nameplates': 'export const registerNameplate=()=>{}, removeNameplate=()=>{}',
  }),
)
if (!runBench) {
  const real = JSON.stringify(join(src, 'net-smooth.ts'))
  adapters.set(
    './net-smooth',
    `export * from ${real}; import {createPoseBuffer as make} from ${real};
    export function createPoseBuffer(){const b=make(); for(const k of ['advance','at']){
      const call=b[k]; b[k]=(...args)=>{globalThis.__poseCalls[k]++;return call(...args)}
    } return b}`,
  )
}
const original = new Map()
function inject(name, value) {
  original.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true})
}
let engine,
  now = 1000
const dt = 1 / 60
const local = {
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  v: 0,
  foot: true,
  gr: 1,
  bike: '',
  bx: 0,
  bz: 0,
  byaw: 0,
  sc: 0,
  sb: 0,
  sp: 0,
  br: 0,
}
const actor = (id, x, k = 100, extra = {}) => ({
  ...local,
  id: String(id),
  name: `p${id}`,
  x,
  bx: x,
  z: -5,
  bz: -5,
  k,
  ...extra,
})
const car = (id, x, seat = 0, vh = 'car', k = 100) => actor(id, x, k, {foot: false, vk: 'car', vs: seat, vh})
const frame = (room, ms = 1000 * dt) => {
  now += ms
  room.peers.tick(ms / 1000, local)
}
function room(touch = false) {
  globalThis.__touch = touch
  const scene = new engine.Scene(),
    camera = new engine.PerspectiveCamera(60, 1, 0.1, 1500)
  const clips = ['idle', 'walk', 'run'].map(name => new engine.AnimationClip(name, 1, []))
  return {scene, camera, peers: engine.players(scene, clips, camera)}
}
const visibleCars = s => s.children.filter(x => x.isMesh && x.visible)
const ready = () => new Promise(resolve => setImmediate(resolve))

test.before(async () => {
  const outfile = join(tmp, 'engine.mjs')
  await build({
    stdin: {
      contents: `export {players} from './net-players';export {receiveRide} from './carpool/state';
    export {Scene,PerspectiveCamera,AnimationClip,AnimationMixer} from 'three'`,
      resolveDir: src,
    },
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    plugins: [
      {
        name: 'headless-visuals',
        setup(b) {
          b.onResolve({filter: /^\./}, a => (adapters.has(a.path) ? {path: a.path, namespace: 'adapter'} : null))
          b.onLoad({filter: /.*/, namespace: 'adapter'}, a => ({contents: adapters.get(a.path), resolveDir: src}))
        },
      },
    ],
  })
  const ctx = new Proxy({measureText: () => ({width: 24})}, {get: (v, k) => v[k] ?? (() => {})})
  inject('document', {createElement: () => ({getContext: () => ctx}), body: {dataset: {}}})
  inject('innerHeight', 720)
  inject('innerWidth', 1280)
  inject('__touch', false)
  inject('__poseCalls', ticks)
  inject('performance', {now: () => now})
  engine = await import(pathToFileURL(outfile))
  if (!runBench) {
    const update = engine.AnimationMixer.prototype.update
    engine.AnimationMixer.prototype.update = function (s) {
      ticks.mixer++
      return update.call(this, s)
    }
  }
})
test.after(() => {
  for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
  rmSync(tmp, {recursive: true, force: true})
})

if (!runBench) {
  test('stale large displacement never triggers teleport, seat change or roster overwrite', () => {
    const a = room()
    a.peers.add(actor('A', 1, 100))
    frame(a)
    a.peers.move('A', car('A', 400, 0, 'old', 55))
    frame(a)
    assert.equal(a.peers.list()[0].x, 1)
    assert.equal(a.peers.probe()[0].position[0], 1)
    assert.equal(a.peers.vehicle('old'), undefined)
    a.peers.move('A', actor('A', 80, 101))
    frame(a)
    assert.equal(a.peers.probe()[0].position[0], 80)
    a.peers.clear()
    a.peers.add(actor('A', 4, 1))
    frame(a)
    assert.equal(a.peers.probe()[0].position[0], 4)
  })
  test('a legacy update cannot erase the last driver tick and let an older seat win', () => {
    const a = room()
    a.peers.add(car('D', 2))
    frame(a)
    a.peers.move('D', {...car('D', 3), k: undefined})
    frame(a)
    assert.equal(a.peers.list()[0].x, 3)
    a.peers.move('D', car('D', 80, 1, 'other', 99))
    frame(a)
    assert.equal(a.peers.vehicle('other'), undefined)
    assert.equal(a.peers.vehicles()[0].to, 'D')
    a.peers.move('D', car('D', 4, 0, 'car', 101))
    frame(a)
    assert.equal(a.peers.vehicle('car').x, 4)
    a.peers.add(car('D', 80, 1, 'other', 99))
    frame(a)
    assert.equal(a.peers.vehicle('other'), undefined)
    assert.equal(a.peers.vehicle('car').x, 4)
  })
  test('returning crew uses current lean, not the turn before eviction', () => {
    const a = room(true)
    a.peers.add({...car('D', 15), vl: 0.4})
    frame(a)
    assert.ok(a.peers.vehicle('car').lean > 0)
    for (let i = 0; i < 12; i++) a.peers.add(actor(i, i))
    frame(a)
    assert.ok(!a.peers.probe().some(p => p.id === 'D'))
    a.peers.move('D', car('D', 15, 0, 'car', 101))
    frame(a)
    a.peers.remove('0')
    frame(a)
    assert.equal(visibleCars(a.scene).length, 1)
    assert.equal(a.peers.vehicle('car').lean, 0)
  })
  test('nearest set matches stable distance sort, including ties; each visible driver sampled once', () => {
    for (const mobile of [false, true]) {
      const a = room(mobile),
        cap = mobile ? 12 : 30
      for (let i = 0; i < 400; i++) a.peers.add(car(i, ((i * 37) % 199) - 99, 0, `c${i}`))
      const want = a.peers
        .list()
        .sort((x, y) => x.x ** 2 - y.x ** 2)
        .slice(0, cap)
        .map(x => x.id)
      ticks.at = ticks.advance = 0
      frame(a)
      assert.deepEqual(
        a.peers.probe().map(x => x.id),
        want,
      )
      assert.equal(visibleCars(a.scene).length, cap)
      assert.equal(ticks.advance, cap)
      assert.equal(ticks.at, cap)
      a.peers.clear()
      assert.equal(a.scene.children.length, 0)
    }
  })
  test('visible passenger follows the actual driver beyond the model cap, drawing one car', () => {
    const a = room(true)
    a.peers.add(car('P', 0, 1))
    a.peers.add(car('D', 19))
    for (let i = 1; i <= 12; i++) a.peers.add(actor(i, i))
    frame(a)
    assert.equal(a.peers.probe().length, 12)
    assert.equal(a.peers.vehicle('car').x, 19)
    assert.equal(a.peers.probe().find(x => x.id === 'P').position[0], 19.36)
    assert.equal(visibleCars(a.scene).length, 1)
    assert.equal(visibleCars(a.scene)[0].position.x, 19)
    a.peers.remove('D')
    frame(a)
    assert.equal(a.peers.vehicle('car').x, 0)
    a.peers.remove('P')
    assert.equal(a.peers.vehicle('car'), undefined)
  })
  test('one shared car: driver first, then lowest seat; switches and dismantling are immediate', () => {
    const a = room()
    a.peers.add(car('two', 2, 2))
    a.peers.add(car('one', 1, 1))
    frame(a)
    assert.equal(a.peers.vehicle('car').x, 1)
    a.peers.add(car('owner', 4))
    frame(a)
    assert.equal(visibleCars(a.scene).length, 1)
    assert.equal(a.peers.vehicle('car').x, 4)
    a.peers.move('owner', actor('owner', 8, 101))
    frame(a)
    assert.equal(a.peers.vehicle('car').x, 1)
    a.peers.clear()
    assert.equal(a.peers.vehicle('car'), undefined)
  })
  test('offscreen skeletons do less work; turning back refreshes without remounting', async () => {
    const a = room()
    for (let i = 0; i < 10; i++) a.peers.add(actor(i, i * 0.2))
    frame(a)
    await ready()
    frame(a)
    assert.ok(a.peers.probe().every(p => p.ready))
    const nodes = [...a.scene.children]
    a.camera.rotation.y = Math.PI
    ticks.mixer = 0
    for (let f = 0; f < 60; f++) frame(a)
    assert.ok(ticks.mixer > 0 && ticks.mixer < 300, `offscreen mixers=${ticks.mixer}`)
    ticks.mixer = 0
    a.camera.rotation.y = 0
    frame(a)
    assert.equal(ticks.mixer, 10)
    assert.ok(nodes.every((node, i) => node === a.scene.children[i]))
  })
} else {
  test('CPU replay: real players.tick; model IO and GL excluded', async t => {
    for (const [n, driving] of [
      [0, false],
      [30, false],
      [100, true],
      [300, true],
      [400, false],
      [400, true],
    ]) {
      const a = room(),
        players = []
      for (let i = 0; i < n; i++) {
        const x = (((37 * i) % 401) - 200) * 0.6,
          q = driving ? car(i, x, 0, `c${i}`) : actor(i, x)
        q.v = 2
        players.push(q)
        a.peers.add(q)
      }
      frame(a)
      await ready()
      const times = [],
        ingress = []
      for (let f = 0; f < 780; f++) {
        a.camera.rotation.y = f * 0.015
        if (f % 3 === 0) {
          const t0 = timer.now()
          for (const q of players) {
            q.x = q.bx = q.x + 0.012
            q.k++
            a.peers.move(q.id, q)
          }
          if (f >= 180) ingress.push(timer.now() - t0)
        }
        const t0 = timer.now()
        frame(a)
        if (f >= 180) times.push(timer.now() - t0)
      }
      times.sort((a, b) => a - b)
      ingress.sort((a, b) => a - b)
      const visible = a.peers.probe().length
      assert.equal(visible, Math.min(n, 30))
      t.diagnostic(JSON.stringify({n, driving, visible, p50: times[299], p95: times[569], ingress95: ingress[189]}))
      a.peers.clear()
    }
  })
}
