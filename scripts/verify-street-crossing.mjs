// IDOK-1169: walk along streets in the real client and check that the walker
// stays on the drawn road: no sinking below it, no floating over it, no getting stuck.
//
//   node scripts/verify-street-crossing.mjs [--route 56_57|t2|all]
//
// Put the world pack to test in public/world first (the official pack: the routes below are outside the dev world),
// then build ./dist (vite build copies public/world into it). Prints one JSON line per route; exits 1 if any route sinks or floats more than
// 0.25 m below/above the drawn street, is airborne or finds no drawn surface on more than 5% of its samples, needs a
// rescue reset, or misses any waypoint (3 m).
import {chromium} from 'playwright'
import {preview} from 'vite'

export const ROUTES = {
  // audit:connectivity F `filterBridgeOverRoad-drops-road-above-deck`, the longest run (~1 km, 1.27 m) in 55_57/56_57
  '56_57': [
    [-12697, 4655],
    [-12660, 4657],
    [-12619, 4659],
    [-12579, 4661],
    [-12539, 4665],
    [-12483, 4655],
    [-12461, 4669],
  ],
  // the forecourt road in front of airport T2 (5_67/5_68)
  t2: [
    [-25503, 7285],
    [-25501, 7329],
    [-25495, 7365],
    [-25489, 7417],
    [-25479, 7527],
  ],
}
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? fallback : process.argv[i + 1]
}
const pick = arg('--route', 'all')
if (pick !== 'all' && !(pick in ROUTES)) {
  console.error(`unknown --route ${pick}; use ${Object.keys(ROUTES).join(' | ')} | all`)
  process.exit(2)
}
const TOL = 0.25

const server = await preview({root: 'web', configFile: 'web/vite.config.ts', preview: {host: '127.0.0.1', port: 0}})
const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
let failed = false
try {
  const page = await browser.newPage({viewport: {width: 480, height: 270}})
  await page.route('**/api/t', route => route.fulfill({status: 204}))
  await page.route('**/stats.rcpd.cc/**', route => route.fulfill({status: 204, body: ''}))
  await page.goto(`${baseUrl}/?verify&mode=walk&flow=0`, {waitUntil: 'domcontentloaded', timeout: 180000})
  await page.waitForFunction(() => window.viewer?.walk?.active && ![1, 2].includes(window.__loading?.level), null, {
    timeout: 300000,
    polling: 100,
  })
  await page.evaluate(() => window.viewer.setRenderRange?.(1))
  for (const [name, points] of Object.entries(ROUTES)) {
    if (pick !== 'all' && pick !== name) continue
    const result = await page.evaluate(
      async ({points, TOL}) => {
        const {walk, stream} = window.viewer
        const [x0, z0] = points[0]
        const heading = Math.atan2(-(points[1][0] - x0), -(points[1][1] - z0))
        if (!(await window.viewer.walkTo(x0, z0, heading, 'street-crossing'))) return {error: 'spawn failed'}
        // wait for the street colliders around the route to load
        for (let i = 0; i < 600 && walk.probe().surfaceKind === undefined; i++)
          await new Promise(r => setTimeout(r, 100))
        // the drawn surface under the walker: the highest near-horizontal face between 3 m under and 1.5 m over the foot
        // among the loaded tiles' street surface (street-worker output, world coordinates), bridge deck (tile-local) and
        // ground mesh; faces
        // are binned once per source on a 4 m grid
        const bins = new WeakMap()
        const binned = (key, count, corner) => {
          let grid = bins.get(key)
          if (grid) return grid
          grid = new Map()
          bins.set(key, grid)
          for (let t = 0; t + 2 < count; t += 3) {
            const a = corner(t),
              b = corner(t + 1),
              c = corner(t + 2)
            const ux = b[0] - a[0],
              uy = b[1] - a[1],
              uz = b[2] - a[2],
              vx = c[0] - a[0],
              vy = c[1] - a[1],
              vz = c[2] - a[2]
            const ny = uz * vx - ux * vz,
              len = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx)
            if (!len || Math.abs(ny) / len < 0.7) continue
            const tri = [a, b, c]
            for (
              let gx = Math.floor(Math.min(a[0], b[0], c[0]) / 4);
              gx <= Math.floor(Math.max(a[0], b[0], c[0]) / 4);
              gx++
            )
              for (
                let gz = Math.floor(Math.min(a[2], b[2], c[2]) / 4);
                gz <= Math.floor(Math.max(a[2], b[2], c[2]) / 4);
                gz++
              ) {
                const k = `${gx},${gz}`
                let list = grid.get(k)
                if (!list) {
                  list = []
                  grid.set(k, list)
                }
                list.push(tri)
              }
          }
          return grid
        }
        const ofGeometry = (geometry, map) => {
          const pos = geometry?.getAttribute?.('position')
          if (!pos) return null
          const idx = geometry.index?.array
          // keyed on the position attribute: the street worker fills the surface geometry after the tile loads
          return binned(pos, idx ? idx.length : pos.count, t => map(pos, idx ? idx[t] : t))
        }
        const sourcesOf = (tile, d) => {
          const out = []
          const street = ofGeometry(d.streets?.surface, (pos, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)])
          if (street) out.push(street)
          if (d.deck?.length)
            out.push(
              binned(d.deck, d.deck.length / 3, t => [
                d.deck[3 * t] + tile.x,
                d.deck[3 * t + 1],
                d.deck[3 * t + 2] + tile.z,
              ]),
            )
          const g = d.groundMesh
          if (g) {
            g.updateWorldMatrix(true, false)
            const e = g.matrixWorld.elements
            const ground = ofGeometry(g.geometry, (pos, i) => {
              const x = pos.getX(i),
                y = pos.getY(i),
                z = pos.getZ(i)
              return [
                e[0] * x + e[4] * y + e[8] * z + e[12],
                e[1] * x + e[5] * y + e[9] * z + e[13],
                e[2] * x + e[6] * y + e[10] * z + e[14],
              ]
            })
            if (ground) out.push(ground)
          }
          return out
        }
        const drawnAt = (x, z, foot) => {
          let top
          const k = `${Math.floor(x / 4)},${Math.floor(z / 4)}`
          for (const [tile, d] of stream.loaded)
            if (d && x >= tile.x && x < tile.x + 256 && z >= tile.z && z < tile.z + 256)
              for (const grid of sourcesOf(tile, d))
                for (const [a, b, c] of grid.get(k) ?? []) {
                  const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
                  if (!det) continue
                  const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det,
                    v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det
                  if (u < 0 || v < 0 || u + v > 1) continue
                  const y = u * a[1] + v * b[1] + (1 - u - v) * c[1]
                  if (y < foot + 2.5 && y > foot - 3 && (top === undefined || y > top)) top = y
                }
          return top
        }
        let worstSink = 0,
          worstFloat = 0,
          worstAt = null,
          floatAt = null,
          samples = 0,
          ticks = 0,
          airborne = 0,
          unmeasured = 0,
          stuck = 0,
          travelled = 0,
          resets = 0,
          missed = null
        const resetsAtStart = walk.probe().resets ?? 0
        const ARRIVE = 3
        let last = walk.position.clone()
        for (const [tx, tz] of points.slice(1)) {
          let arrived = false
          for (let frame = 0; frame < 60 * 240; frame++) {
            const pos = walk.position
            const dx = tx - pos.x,
              dz = tz - pos.z
            if (Math.hypot(dx, dz) < ARRIVE) {
              arrived = true
              break
            }
            walk.drive(dx, dz, true)
            walk.tick(1 / 60)
            // let streaming install the tiles ahead (only the spawn's neighbourhood is loaded by walkTo)
            if (frame % 60 === 59) await new Promise(r => setTimeout(r, 0))
            const p = walk.probe()
            resets = (p.resets ?? resetsAtStart) - resetsAtStart
            if (frame % 6) continue
            const step = walk.position.distanceTo(last)
            travelled += step
            last = walk.position.clone()
            stuck = step < 0.05 ? stuck + 1 : 0
            if (stuck > 100) break
            ticks++
            if (!p.grounded) {
              airborne++
              continue
            }
            const drawn = drawnAt(p.x, p.z, p.foot)
            if (drawn === undefined) {
              unmeasured++
              continue
            }
            samples++
            const d = p.foot - drawn
            if (d < worstSink) {
              worstSink = d
              worstAt = [Math.round(p.x), Math.round(p.z), +drawn.toFixed(2)]
            }
            if (d > worstFloat) {
              worstFloat = d
              floatAt = [Math.round(p.x), Math.round(p.z), +p.foot.toFixed(2), +drawn.toFixed(2), p.surfaceKind]
            }
          }
          if (!arrived) {
            missed = [tx, tz]
            break
          }
        }
        walk.drive(0, 0)
        const end = walk.position
        const [lx, lz] = points.at(-1)
        return {
          samples,
          travelled: Math.round(travelled),
          ticks,
          airborne,
          unmeasured,
          worstSink,
          worstFloat,
          worstAt,
          floatAt,
          end: [Math.round(end.x), Math.round(end.z), +walk.probe().foot.toFixed(2)],
          hits: walk.probe().contactSources?.slice(0, 3),
          resets,
          stuck: stuck > 100,
          missed,
          reached: !missed && Math.hypot(end.x - lx, end.z - lz) < ARRIVE + 0.5,
          TOL,
        }
      },
      {points, TOL},
    )
    // every sample counts: airborne ticks (a fall) and ticks with no drawn surface found must stay rare
    const covered = result.ticks > 0 && result.samples >= 0.95 * result.ticks
    const ok =
      !result.error &&
      result.reached &&
      !result.resets &&
      covered &&
      -result.worstSink <= TOL &&
      result.worstFloat <= TOL &&
      !result.stuck
    if (!result.error) {
      result.worstSink = +result.worstSink.toFixed(3)
      result.worstFloat = +result.worstFloat.toFixed(3)
    }
    if (!ok) failed = true
    console.log(JSON.stringify({route: name, ok, ...result}))
  }
} finally {
  await browser.close()
  await new Promise(r => server.httpServer.close(r))
}
process.exit(failed ? 1 : 0)
