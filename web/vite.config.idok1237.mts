// TEMPORARY local-only harness config for IDOK-1237 reproduction. NOT committed.
// Stubs the private ops modules (absent in the public clone) and serves /polyfills in dev,
// mirroring scripts/verify-outfits.mjs harness-stubs so the full app can boot headless.
import {existsSync, readFileSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import type {Plugin} from 'vite'
import base from './vite.config.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const PRIVATE_RE = /(?:^|[\\/])(capture-page|session-mark|session-mark-dom|session-mark-pass|cheat-capture|fingerprint)$/
const JSON_RE = /(?:^|[\\/])(travel-sites|combat-config)\.json$/
const JSON_STUB: Record<string, string> = {
  'travel-sites': 'export default {};',
  'combat-config':
    'export default {hpMax:100,damage:{hook:12,jab:6,cross:9,uppercut:14},zone:{head:1.5,body:1,legs:0.8},comboWindowMs:900,downSeconds:6,overheadBarHideSeconds:3,punchCooldownMs:450,reachM:1.6,reviveRangeM:2};',
}
const STUB = `export default {};
export const registerPageUI = () => {};
export const updatePageUI = () => {};
export const markSession = () => {};
export const markSurface = () => {};
export const sessionMarkPass = () => { const f = () => {}; f.drawStill = () => {}; f.dispose = () => {}; return f; };
export const mountMarkOverlay = () => () => {};
export const fingerprint = () => '';
export const deviceSummary = () => '';
export const triggerCheatCapture = () => {};`

const privateStub: Plugin = {
  name: 'idok1237-private-stub',
  enforce: 'pre',
  resolveId(source, importer) {
    const jsonMatch = source.match(JSON_RE)
    if (jsonMatch) {
      const baseDir = importer ? dirname(importer) : join(root, 'web/src')
      const target = resolve(baseDir, source)
      return existsSync(target) ? null : '\0idok1237-json:' + jsonMatch[1]
    }
    if (!PRIVATE_RE.test(source)) return null
    const baseDir = importer ? dirname(importer) : join(root, 'web/src')
    const target = resolve(baseDir, source)
    const found = ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts'].some(ext => existsSync(target + ext))
    return found ? null : '\0idok1237-stub:' + source
  },
  load(id) {
    if (id.startsWith('\0idok1237-json:')) return JSON_STUB[id.slice('\0idok1237-json:'.length)]
    return id.startsWith('\0idok1237-stub:') ? STUB : null
  },
}

const polyfillsDev: Plugin = {
  name: 'idok1237-polyfills-dev',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url && req.url.startsWith('/polyfills/')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
        res.end(readFileSync(join(root, 'web/polyfills.js'), 'utf8'))
        return
      }
      next()
    })
  },
}

export default (env: {command: string; mode: string}) => {
  const cfg = (base as unknown as (e: typeof env) => Record<string, unknown>)(env)
  const plugins = (cfg.plugins as Plugin[]) ?? []
  cfg.plugins = [privateStub, polyfillsDev, ...plugins]
  return cfg
}