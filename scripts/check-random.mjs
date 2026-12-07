// IDOK-936: every Math.random() in the client and lib must be seeded (web/src/sim/random.ts) or carry a marker that
// says why it may stay unseeded. Markers (same line): rng:visual, rng:audio, rng:id, rng:ui, rng:net, rng:module.
// See docs/replay.md. Usage: npm run check:random
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative, resolve} from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const MARKERS = /\brng:(visual|audio|id|ui|net|module)\b/
const roots = ['web/src', 'lib']
const bad = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) { walk(path); continue }
    if (!/\.(ts|mjs)$/.test(name) || /\.test\.mjs$|\.test\.ts$/.test(name)) continue
    readFileSync(path, 'utf8').split('\n').forEach((line, index) => {
      if (/Math\.random\b/.test(line) && !MARKERS.test(line)) bad.push(`${relative(ROOT, path)}:${index + 1}: ${line.trim().slice(0, 140)}`)
    })
  }
}
for (const root of roots) walk(join(ROOT, root))
if (bad.length) {
  console.error(`check:random: ${bad.length} unseeded Math.random() without an rng: marker.`)
  console.error('Simulation (traffic, NPC, weather, missions) must use simRandom.stream(...) from web/src/sim/random.ts;')
  console.error('pure visual/audio jitter, ids and UI picks may keep Math.random() with a // rng:<kind> comment.\n')
  for (const line of bad) console.error('  ' + line)
  process.exit(1)
}
console.log('check:random: ok')
