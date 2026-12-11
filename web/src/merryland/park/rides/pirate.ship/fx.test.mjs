// 海盗船（pirate.ship）码头 / 鹦鹉几何与全目录源码红线（12-10 重做：删克拉肯、漩涡、GPU 粒子、自定义 shader）。
import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'
import {readFileSync, readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

// kit.ts 依赖链里有 Vite 式无扩展名导入和裸 JSON 导入：同 night-lamp.test，注册解析钩子补 .ts、把 JSON 包成 ES 模块。
register(
  'data:text/javascript,' +
    encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`),
)

const {drawUpgradedDock, drawUpgradedParrot, drawUpgradedWings} = await import('./geometry.ts')
const {Bucket, Kit} = await import('../../../kit.ts')

const LAYOUT = {
  maze: {o: [76, -16], u: [1, 0], v: [0, 1], depth: 6, width: 3},
  props: [
    {at: [75, -14], kind: 'barrels', ry: 0},
    {at: [79, -14], kind: 'bollard', ry: 0.4},
    {at: [77, -12.5], kind: 'flag', ry: 0.2},
  ],
  posts: [
    [76, -16],
    [79, -16],
    [79, -13],
    [76, -13],
  ],
  perch: [76, -16],
}

test('码头（锚座 / 饰盘 / 篷 / 彩旗 / 桶）+ 鹦鹉：画进现有桶、几何有限；移动档更省', () => {
  const tris = {}
  for (const mobile of [false, true]) {
    const b = new Bucket()
    const k = new Kit(b)
    drawUpgradedDock(k, LAYOUT, mobile)
    drawUpgradedParrot(k, mobile)
    drawUpgradedWings(k)
    const g = b.build()
    assert.ok(g, '桶为空')
    const p = g.attributes.position.array
    for (let i = 0; i < p.length; i++) assert.ok(Number.isFinite(p[i]))
    tris[mobile ? 'mobile' : 'desk'] = (g.index ? g.index.count : p.length / 3) / 3
    g.dispose()
  }
  assert.ok(tris.desk > 300, `桌面 ${tris.desk}△ 太空`)
  assert.ok(tris.desk <= 6500, `桌面 ${tris.desk}△ 超旧 fx 上限`)
  assert.ok(tris.mobile <= tris.desk)
})

test('全目录源码红线：无自定义 shader / 粒子 / 克拉肯 / 发光材质 / 未标记随机 / emoji / 新动画循环', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url))
  const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  const files = readdirSync(dir).filter(f => f.endsWith('.ts'))
  assert.ok(files.includes('rider.ts') && files.includes('index.ts'))
  for (const f of files) {
    const raw = readFileSync(dir + f, 'utf8')
    const src = strip(raw)
    assert.ok(
      !/ShaderMaterial|THREE\.Points\b|PointsMaterial|AdditiveBlending/.test(src),
      `${f} 还有自定义 shader / 粒子`,
    )
    assert.ok(!/kraken|Kraken|克拉肯/.test(src), `${f} 还有克拉肯`)
    assert.ok(!/emissiveIntensity\s*[:=]\s*[1-9]/.test(src), `${f} 有强自发光`)
    assert.ok(!/requestAnimationFrame|setAnimationLoop/.test(src), `${f} 自起动画循环`)
    assert.ok(!/backdrop-filter/.test(src), `${f} 出现 backdrop-filter`)
    assert.ok(!/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]|\u{FE0F}/u.test(raw), `${f} 出现 emoji`)
    for (const line of raw.split('\n'))
      if (/Math\.random\(/.test(line) && !/\/\/ rng:/.test(line)) assert.fail(`${f} 未标记 Math.random：${line.trim()}`)
    assert.ok(!src.includes('mld-toon:night'), `${f} 引用 night 槽`)
  }
})
