import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { transformSync } from 'esbuild'
import {
  clearRapierWasmCache,
  fetchValidatedAsset,
  fetchValidatedWasm,
  hasWasmMagic,
  isHtmlContentType,
  isRapierResetSupported,
  loadRapierWasm,
  looksLikeHtmlBytes,
  registerRapierResetHook,
  resetRapierWasm,
  setAssetFailureReporter,
  verifyKtx2Transcoder,
} from '../web/src/lib/rapier-wasm.ts'
import { transformRapierCompatSource } from '../web/src/lib/rapier-compat-transform.ts'

const VALID_WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer

test('fetchValidatedWasm retries once after transient network/HTML/truncation error and returns ArrayBuffer', async () => {
  let calls = 0
  const buf = await fetchValidatedWasm('/assets/rapier.wasm', {
    retries: 1,
    retryDelayMs: 1,
    async fetchFn() {
      calls++
      if (calls === 1) {
        return new Response('<!doctype html><html>502</html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }
      return new Response(VALID_WASM, {
        status: 200,
        headers: { 'content-type': 'application/wasm', 'content-length': '8' },
      })
    },
  })
  assert.equal(calls, 2)
  assert.equal(buf instanceof ArrayBuffer, true)
  assert.equal(hasWasmMagic(buf), true)
})

test('fetchValidatedWasm rejects truncated responses and reports failure after retry exhaustion', async () => {
  let calls = 0
  let failureInfo = null
  await assert.rejects(
    () =>
      fetchValidatedWasm('/assets/rapier.wasm', {
        retries: 1,
        retryDelayMs: 1,
        onFailure(info) { failureInfo = info },
        async fetchFn() {
          calls++
          return new Response(VALID_WASM, {
            status: 200,
            headers: { 'content-type': 'application/wasm', 'content-length': '3080000' },
          })
        },
      }),
    /物理引擎资源加载失败/,
  )
  assert.equal(calls, 2)
  assert.equal(failureInfo?.reason, 'truncated')
  assert.equal(failureInfo?.bytes, 8)
  assert.equal(failureInfo?.expectedBytes, 3080000)
})

test('verifyKtx2Transcoder rejects SPA HTML fallback before KTX2Loader can create a Blob Worker', async () => {
  await assert.rejects(
    () =>
      verifyKtx2Transcoder('./basis/', {
        retries: 0,
        async fetchFn(url) {
          if (String(url).endsWith('.js')) {
            return new Response('<!doctype html><html lang="zh-CN"></html>', {
              status: 200,
              headers: { 'content-type': 'text/html' },
            })
          }
          return new Response(VALID_WASM, { status: 200, headers: { 'content-type': 'application/wasm' } })
        },
      }),
    /HTML/,
  )

  await verifyKtx2Transcoder('./basis/', {
    retries: 0,
    async fetchFn(url) {
      if (String(url).endsWith('.js')) {
        return new Response('var BASIS = function(){};', {
          status: 200,
          headers: { 'content-type': 'application/javascript' },
        })
      }
      return new Response(VALID_WASM, { status: 200, headers: { 'content-type': 'application/wasm' } })
    },
  })

  assert.equal(isHtmlContentType('text/html; charset=utf-8'), true)
  assert.equal(isHtmlContentType('application/wasm'), false)
  assert.equal(looksLikeHtmlBytes(new TextEncoder().encode('  <!doctype html>').buffer), true)
  assert.equal(looksLikeHtmlBytes(VALID_WASM), false)
})

test('transformRapierCompatSource externalizes WASM, guards FinalizationRegistry, registers reset hook, and parses cleanly', () => {
  const src = readFileSync('node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs', 'utf8')
  const code = transformRapierCompatSource(src, './web/src/lib/rapier-wasm.ts')
  assert.equal(typeof code, 'string')
  assert.equal(code.includes('module_or_path:(yield __loadRapierWasm(__rapierWasmUrl))'), true)
  assert.equal(code.includes('__registerRapierResetHook('), true)
  const frCount = (code.match(/__glolCreateFR\(/g) ?? []).length
  assert.ok(frCount >= 30, `expected >= 30 wrapped FinalizationRegistry sites, got ${frCount}`)
  assert.equal(code.includes('AGFzbQE'), false)
  // Ensure esbuild parses the transformed bundle cleanly with zero syntax errors.
  transformSync(code, { loader: 'js' })
})

test('fetchValidatedAsset does not retry 4xx, cancels retry wait on abort, and reports failure samples', async () => {
  let calls404 = 0
  let reported404 = null
  const start404 = Date.now()
  await assert.rejects(
    () =>
      fetchValidatedAsset('./world/missing.bin', {
        retries: 1,
        retryDelayMs: 500,
        onFailure(info) { reported404 = info },
        async fetchFn() {
          calls404++
          return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain' } })
        },
      }),
    /HTTP 404/,
  )
  assert.equal(calls404, 1)
  assert.ok(Date.now() - start404 < 250)
  assert.deepEqual(reported404, {
    url: './world/missing.bin',
    status: 404,
    contentType: 'text/plain',
    reason: 'http-404',
  })

  // Abort during retry backoff must reject immediately instead of sleeping the full retryDelayMs.
  const ac = new AbortController()
  let callsAbort = 0
  const startAbort = Date.now()
  await assert.rejects(
    () =>
      fetchValidatedAsset('./world/503.bin', {
        retries: 1,
        retryDelayMs: 5000,
        signal: ac.signal,
        async fetchFn() {
          callsAbort++
          setTimeout(() => ac.abort(new DOMException('cancelled', 'AbortError')), 15)
          return new Response('unavailable', { status: 503 })
        },
      }),
    err => err instanceof DOMException && err.name === 'AbortError',
  )
  assert.equal(callsAbort, 1)
  assert.ok(Date.now() - startAbort < 500)
})

test('fetchValidatedWasm updates failure reason on network throw without leaking prior attempt status', async () => {
  let attempt = 0
  const reports = []
  setAssetFailureReporter(info => reports.push(info))
  try {
    let localInfo = null
    await assert.rejects(
      () =>
        fetchValidatedWasm('/assets/rapier.wasm', {
          retries: 1,
          retryDelayMs: 1,
          onFailure(info) { localInfo = info },
          async fetchFn() {
            attempt++
            if (attempt === 1) {
              return new Response('<html>502</html>', {
                status: 502,
                headers: { 'content-type': 'text/html' },
              })
            }
            throw new TypeError('Failed to fetch')
          },
        }),
      err => err instanceof Error && /物理引擎资源加载失败/.test(err.message) && err.assetFailure?.status === undefined,
    )
    assert.equal(attempt, 2)
    assert.equal(localInfo?.url, '/assets/rapier.wasm')
    assert.equal(localInfo?.status, undefined)
    assert.equal(localInfo?.reason, 'network-error: Failed to fetch')
  } finally {
    setAssetFailureReporter(null)
  }
  assert.equal(reports.length, 0)
})

test('fetchValidatedAsset validates empty payload & magic bytes and retries twice on transient network/503 failure', async () => {
  const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]).buffer
  let attempts = 0
  const buf = await fetchValidatedAsset('./avatar/figure.glb', {
    retries: 2,
    retryDelayMs: 1,
    minBytes: 12,
    expectedMagic: [0x67, 0x6c, 0x54, 0x46],
    async fetchFn() {
      attempts++
      if (attempts === 1) throw new TypeError('Load failed')
      if (attempts === 2) return new Response(new Uint8Array(0), { status: 200 })
      return new Response(GLB, { status: 200, headers: { 'content-type': 'model/gltf-binary' } })
    },
  })
  assert.equal(attempts, 3)
  assert.equal(buf.byteLength, 12)

  // Magic mismatch rejects cleanly after retry exhaustion.
  await assert.rejects(
    () =>
      fetchValidatedAsset('./textures/road.ktx2', {
        retries: 0,
        minBytes: 4,
        expectedMagic: [0xab, 0x4b, 0x54, 0x58],
        async fetchFn() {
          return new Response(new Uint8Array([0x01, 0x02, 0x03, 0x04]), { status: 200 })
        },
      }),
    /invalid binary header/,
  )
})

test('loadRapierWasm caches compiled module for offline recovery and resetRapierWasm invokes registered hook', async () => {
  clearRapierWasmCache()
  let hookCalls = 0
  registerRapierResetHook(() => { hookCalls++ })
  assert.equal(isRapierResetSupported(), true)
  assert.equal(resetRapierWasm(), true)
  assert.equal(hookCalls, 1)

  const origFetch = globalThis.fetch
  let fetchCount = 0
  globalThis.fetch = async () => {
    fetchCount++
    return new Response(VALID_WASM, {
      status: 200,
      headers: { 'content-type': 'application/wasm', 'content-length': '8' },
    })
  }
  try {
    const first = await loadRapierWasm('/assets/rapier-cache-test.wasm')
    const second = await loadRapierWasm('/assets/rapier-cache-test.wasm')
    assert.equal(fetchCount, 1)
    assert.ok(first instanceof WebAssembly.Module || first instanceof ArrayBuffer)
    assert.equal(second, first)
  } finally {
    globalThis.fetch = origFetch
    registerRapierResetHook(null)
    clearRapierWasmCache()
  }
})
