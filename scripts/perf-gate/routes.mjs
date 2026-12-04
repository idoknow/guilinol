export const routes = [
  {id: 'walk', query: 'solo=1', x: -850, z: -130, heading: .66},
  {id: 'drive', query: 'solo=1&traffic=1', x: -432.7, z: -59, heading: 1.256},
  {id: 'fly', query: 'cam=overview'},
]

export function seedRandom(seed) {
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export async function placeWalker(route) {
  const {walkTo} = window.viewer
  let {x, z, heading} = route
  if (route.id === 'drive') {
    // Driver door of the parked sedan west of Jiefang Bridge in the pinned world.
    x -= Math.cos(heading) * 1.38
    z += Math.sin(heading) * 1.38
  }
  if (!await walkTo(x, z, heading, 'perf-route')) throw Error('Could not place walker')
}

export async function measure({id, durationMs}) {
  const viewer = window.viewer
  const position = () => (id === 'fly' ? viewer.camera : viewer.walk).position.clone()
  const origin = position()
  const raf = () => new Promise(requestAnimationFrame)
  const frames = []
  let calls = 0, triangles = 0
  const start = await raf()
  let last = start
  window.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyW', key: 'w'}))
  while (last - start < durationMs) {
    window.__glPerf.resetFrame()
    const now = await raf()
    const draw = window.__glPerf.readFrame()
    calls += draw.totalCalls
    triangles += draw.totalTriangles
    frames.push(now - last)
    last = now
  }
  window.dispatchEvent(new KeyboardEvent('keyup', {code: 'KeyW', key: 'w'}))
  frames.sort((a,b) => a-b)
  const n = frames.length
  return {fps: n * 1000 / (last - start), frameP95: frames[Math.ceil(n * .95)-1],
    longFrames: frames.filter(ms => ms > 50).length, calls: calls/n, triangles: triangles/n,
    distance: position().distanceTo(origin), start: origin.toArray(), end: position().toArray(),
    systems: window.__glolPerf?.systems?.()}
}

// Streaming can still populate a stationary scene after the landing veil disappears.
export async function settle() {
  const start = performance.now()
  let idleSince = start
  let previous
  while (performance.now() - start < 60000) {
    const {stats, stream} = window.viewer
    const state = [stats.loaded, stats.geometries, stats.textures, stream.forest.loaded.size].join('/')
    if (state !== previous || stats.pending || stream.forest.pending.size) idleSince = performance.now()
    previous = state
    if (performance.now() - start > 5000 && performance.now() - idleSince > 2000) return
    await new Promise(done => setTimeout(done, 200))
  }
  throw Error('World streaming did not settle before sampling')
}
