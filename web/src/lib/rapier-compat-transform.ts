// Transforms @dimforge/rapier3d-compat/dist/rapier.mjs so that:
// 1. The ~3 MB WASM binary is loaded as an external asset via loadRapierWasm() instead of inline base64.
// 2. FinalizationRegistry handles are tagged with a WASM instance generation so GC of stale wrappers
//    from a trapped/discarded WASM instance can never call free() against a newly instantiated heap.
// 3. A reset hook clears the module-level WASM exports/views/externref table so a subsequent R.init()
//    genuinely creates a brand-new, unpoisoned WebAssembly.Instance after a WASM trap (IDOK-661).

const INLINE_BASE64_RE = /oC\.toByteArray\("AGFzbQE[A-Za-z0-9+/=]+"\)(?:\.buffer)?/
const RESETTABLE_SYMBOLS = [
  'let OA=null',
  'let xA=null',
  'let bA=null',
  'let WA=null',
  'let jA=null',
  'let PA=null',
  'let uA=new Array(1024)',
  'let zA=uA.length',
  'let AI=1024',
  'let CI=0',
  'let QI,BI=0',
] as const

export function transformRapierCompatSource(code: string, loaderPath: string): string | null {
  if (!INLINE_BASE64_RE.test(code)) return null

  const normalizedLoader = loaderPath.replace(/\\/g, '/')
  const b64Index = code.indexOf('oC.toByteArray("AGFzbQE')
  const head = b64Index >= 0 ? code.slice(0, b64Index) : code
  const supportsReset =
    RESETTABLE_SYMBOLS.every(sym => head.includes(sym)) &&
    head.includes('new FinalizationRegistry(') &&
    code.includes('export{')

  let transformed = code.replace(INLINE_BASE64_RE, '(yield __loadRapierWasm(__rapierWasmUrl))')

  if (!supportsReset) {
    return (
      `import __rapierWasmUrl from './rapier_wasm3d_bg.wasm?url';\n` +
      `import { loadRapierWasm as __loadRapierWasm } from ${JSON.stringify(normalizedLoader)};\n` +
      transformed
    )
  }

  transformed = transformed.replaceAll('new FinalizationRegistry(', '__glolCreateFR(')

  const preamble =
    `import __rapierWasmUrl from './rapier_wasm3d_bg.wasm?url';\n` +
    `import { loadRapierWasm as __loadRapierWasm, registerRapierResetHook as __registerRapierResetHook } from ${JSON.stringify(normalizedLoader)};\n` +
    `let __glolWasmGen = 0;\n` +
    `function __glolCreateFR(cb) {\n` +
    `  if (typeof FinalizationRegistry === 'undefined') return { register() {}, unregister() {} };\n` +
    `  const fr = new FinalizationRegistry((h) => { if (h && h.g === __glolWasmGen && QI) { try { cb(h.p); } catch {} } });\n` +
    `  return {\n` +
    `    register(target, ptr, token) { fr.register(target, { g: __glolWasmGen, p: ptr }, token); },\n` +
    `    unregister(token) { fr.unregister(token); },\n` +
    `  };\n` +
    `}\n`

  const resetHook =
    `\n__registerRapierResetHook(() => {\n` +
    `  __glolWasmGen++;\n` +
    `  QI = void 0;\n` +
    `  OA = xA = bA = WA = jA = PA = null;\n` +
    `  uA = new Array(1024).fill(void 0);\n` +
    `  uA.push(void 0, null, !0, !1);\n` +
    `  zA = uA.length;\n` +
    `  AI = 1024;\n` +
    `  BI = 0;\n` +
    `  CI = 0;\n` +
    `});\n`

  const exportPos = transformed.lastIndexOf('export{')
  transformed = transformed.slice(0, exportPos) + resetHook + transformed.slice(exportPos)

  return preamble + transformed
}
