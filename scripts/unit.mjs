// IDOK-937 纯逻辑单测入口：npm run test:unit
// 在 Node 里跑经济、任务、违章判定的确定性单测，并按块检查行覆盖率（每块 ≥ 80%）和总耗时（< 30 s）。
// 不需要浏览器、世界包、数据库和私有模块；CI 每个 PR 都跑（.github/workflows/unit.yml）。
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, relative, resolve} from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')

/** 单测文件。新增纯逻辑单测加在这里；需要世界包/浏览器/私有模块的不要加。 */
export const UNIT_TESTS = [
  'scripts/test-economy.mjs',
  'scripts/test-economy-authority.mjs',
  'scripts/test-world-weather.mjs',
  'scripts/test-wallet.mjs',
  'scripts/test-missions-economy.ts',
  'scripts/test-mission-runner.mjs',
  'scripts/test-duty-violations.mjs',
  'scripts/test-guilin-station-underpass.mjs',
  'scripts/test-roadbed-clearance.mjs',
  'scripts/test-bus-stop-osmanthus.mjs',
  'web/src/traffic-duty/fine-terminal/fine-terminal.test.mjs',
  'scripts/test-login-ip.mjs',
  'scripts/test-account-security.mjs',
  'web/src/cards/room.test.mjs',
  'scripts/test-telemetry-context-lost.mjs',
  'scripts/test-hold-locks.mjs',
  'scripts/test-overlay-guard.mjs',
  'web/src/walk/car-handbrake.test.mjs',
  'web/src/walk/collision-align.test.mjs',
  'web/src/walk/traffic-support.test.mjs',
  'web/src/walk/mount-support.test.mjs',
  'web/src/walk/buried-paved.test.mjs',
  'web/src/walk/resume-height.test.mjs',
  'web/src/walk/shared-ebike-logic.test.mjs',
  'web/src/walk/stamina.test.mjs',
  'web/src/walk/mount-seq.test.mjs',
  'web/src/walk/parking-cells.test.mjs',
  'web/src/combat/stamina-hud.test.mjs',
  'web/src/drone/water-return.test.mjs',
  'web/src/look/tree-near-slots.test.mjs',
  'web/src/flora/flora.test.mjs',
  'web/src/play/gameplay-map-pins.test.mjs',
  'web/src/ui/input-mode-media.test.mjs',
  'web/src/boutique/snap/snap.test.mjs',
  'scripts/test-street-wardrobe.mjs',
  'web/src/game/shop-branches.test.mjs',
  'web/src/game/emoto-mod.test.mjs',
  'web/src/mod-garage/street-show-score.test.mjs',
  'web/src/map/atlas.test.mjs',
  'web/src/bus/axle-pose.test.mjs',
  'web/src/city-upgrade/seat.test.mjs',
  'web/src/roof-cap.test.mjs',
  'scripts/test-city-peds.mjs',
  'web/src/youcha/rules.test.mjs',
  'web/src/youcha/shop.test.mjs',
  'web/src/rongdong/play/light-path.test.mjs',
  'web/src/stall/rental/lease.test.mjs',
  'web/src/stall/base/flow.test.mjs',
  'web/src/stall/kinds/suanye/sim.test.mjs',
  'web/src/stall/kinds/bbq/sim.test.mjs',
  'web/src/stall/kinds/luosifen/sim.test.mjs',
  'web/src/stall/base/money.test.mjs',
  'web/src/stall/save-block.test.mjs',
  'web/src/newbie/newbie.test.mjs',
]

/** 覆盖率按块统计，每块行覆盖率不得低于 MIN_LINES。 */
export const BLOCKS = {
  经济: ['lib/economy.ts', 'web/src/game/commerce.ts'],
  任务: ['web/src/game/missions.ts'],
  违章判定: [
    'web/src/traffic-duty/types.ts',
    'web/src/traffic-duty/arbiter.ts',
    'web/src/traffic-duty/fine-terminal/engine.ts',
    'web/src/traffic-duty/handover/ledger.ts',
  ],
  地图玩法: ['web/src/play/gameplay-map-pins.ts'],
  落点铺装: ['web/src/walk/buried-paved.ts'],
  服饰街拍: ['web/src/boutique/snap/rules.ts', 'web/src/boutique/snap/game.ts'],
  路人搭配: ['web/src/traffic/street-wardrobe.ts'],
}
const MIN_LINES = 80
const MAX_SECONDS = 30

const dir = mkdtempSync(join(tmpdir(), 'glol-unit-'))
const lcovPath = join(dir, 'lcov.info')
const include = Object.values(BLOCKS)
  .flat()
  .flatMap(f => ['--test-coverage-include', f])
const started = performance.now()
const run = spawnSync(
  process.execPath,
  [
    '--enable-source-maps',
    '--import',
    'tsx',
    '--test',
    '--experimental-test-coverage',
    ...include,
    '--test-reporter',
    'spec',
    '--test-reporter-destination',
    'stdout',
    '--test-reporter',
    'lcov',
    '--test-reporter-destination',
    lcovPath,
    ...UNIT_TESTS,
  ],
  {cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit']},
)
const seconds = (performance.now() - started) / 1000

let failed = run.status !== 0
const perFile = new Map()
try {
  let file = null
  for (const line of readFileSync(lcovPath, 'utf8').split('\n')) {
    if (line.startsWith('SF:')) {
      file = relative(ROOT, resolve(ROOT, line.slice(3))).replaceAll('\\', '/')
      perFile.set(file, {found: 0, hit: 0})
    } else if (line.startsWith('LF:')) perFile.get(file).found = Number(line.slice(3))
    else if (line.startsWith('LH:')) perFile.get(file).hit = Number(line.slice(3))
  }
} catch (err) {
  console.error(`没有拿到覆盖率报告：${err.message}`)
  failed = true
} finally {
  rmSync(dir, {recursive: true, force: true})
}

console.log('\n块        行覆盖率   文件')
for (const [block, files] of Object.entries(BLOCKS)) {
  let found = 0,
    hit = 0
  for (const f of files) {
    const c = perFile.get(f)
    if (!c) {
      console.error(`  ${f} 没有被任何单测加载`)
      failed = true
      continue
    }
    found += c.found
    hit += c.hit
  }
  const pct = found ? (hit / found) * 100 : 0
  const ok = pct >= MIN_LINES
  if (!ok) failed = true
  console.log(
    `${ok ? '✓' : '✗'} ${block.padEnd(6, '　')} ${pct.toFixed(1).padStart(6)} %   ${files.map(f => `${f.split('/').pop()} ${perFile.get(f) ? ((perFile.get(f).hit / perFile.get(f).found) * 100).toFixed(1) : '-'}%`).join('，')}`,
  )
}
const fast = seconds < MAX_SECONDS
if (!fast) failed = true
console.log(`${fast ? '✓' : '✗'} 耗时 ${seconds.toFixed(1)} s（上限 ${MAX_SECONDS} s）`)
process.exit(failed ? 1 : 0)
