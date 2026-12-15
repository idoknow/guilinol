import assert from 'node:assert/strict'
import {dirname, isAbsolute, relative, resolve} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {build, normalizePath} from 'vite'

test('主城站台和走近站台时的角色预载均不加载园路、园区图集和游乐插件', async () => {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const seen = new Set()
  const local = id => normalizePath(relative(root, id))
  const parkOnly = new Set([
    'park/index.ts',
    'park/build.ts',
    'park/atlas.ts',
    'park/core/paths.ts',
    'park/mods/host.ts',
  ])
  // 让 Vite 处理类型擦除和 eager glob，只跟随站台侧实际使用的模块，不构建主城和入园后的分包。
  await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'station-dependencies',
        enforce: 'pre',
        transform(code, id) {
          if (local(id) !== 'runtime.ts') return
          // 只跳过 board 函数内唯一的入园 import。在站台另行 import 同一模块仍会被检查。
          const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true)
          const entries = []
          function visit(node) {
            if (
              ts.isCallExpression(node) &&
              node.expression.kind === ts.SyntaxKind.ImportKeyword &&
              node.arguments[0]?.text === './park/index.ts'
            ) {
              const owner = ts.findAncestor(node, ts.isFunctionLike)
              if (owner?.name?.text === 'board') entries.push(node)
            }
            ts.forEachChild(node, visit)
          }
          visit(source)
          assert.equal(entries.length, 1, 'board 应按需加载一次园区')
          const entry = entries[0]
          return `${code.slice(0, entry.getStart(source))}Promise.resolve({})${code.slice(entry.end)}`
        },
        resolveDynamicImport(source, importer) {
          // 攻略面板在玩家主动打开时才加载。触屏 HUD 还有一个查找攻略入口的 glob 后备路径。
          const from = local(importer)
          if (
            (from === 'guide/index.ts' && source === './panel.ts') ||
            (from === 'touch/hud.ts' && typeof source === 'string' && source.startsWith('../guide/'))
          ) {
            return {id: `guide:${source}`, external: true}
          }
          return null
        },
        moduleParsed({id}) {
          const file = local(id)
          assert.ok(!parkOnly.has(file), `上车前提前加载了 ${file}`)
          seen.add(file)
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: resolve(root, 'runtime.ts'),
        external(id, from) {
          if (!from) return false
          if (!id.startsWith('.') && !isAbsolute(id)) return true
          return local(resolve(dirname(from), id)).startsWith('../')
        },
      },
    },
  })
  for (const file of ['station.ts', 'schedule.ts', 'park/life/glol-people.ts']) {
    assert.ok(seen.has(file), `未覆盖站台依赖 ${file}`)
  }
})
