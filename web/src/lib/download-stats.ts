// 进城加载期间的实时网速、下载大小与资源数统计。
// 结合流式下载分片回调（reportDownloadChunk）与 PerformanceObserver（resource），
// 既能在大文件传输中途实时更新速度/大小，又能覆盖引擎脚本、WASM、地标 GLB 与瓦片。

export interface LoadingNetSnapshot {
  /** 最近滑动窗口内的实时网速（字节/秒） */
  bytesPerSec: number
  /** 本次加载累计已下载大小（字节，优先按实际网络传输计，缓存命中时计入解码体大小） */
  totalBytes: number
  /** 本次加载已知的总计待下载大小（字节，随清单与响应头动态精确，且不小于 totalBytes） */
  expectedBytes: number
  /** 实际走网络的传输字节数（不含本地/SW 缓存命中） */
  wireBytes: number
  /** 已完成的资源项数 */
  resourceCount: number
  /** 是否全部来自本地缓存（有资源完成但 wireBytes 为 0） */
  allCached: boolean
  /** 本次加载已耗时（毫秒） */
  elapsedMs: number
}

type ChunkListener = (url: string, deltaBytes: number) => void
type ExpectedListener = (url: string, bytes: number) => void
const chunkListeners = new Set<ChunkListener>()
const expectedListeners = new Set<ExpectedListener>()

/** 流式读取资源时上报本次收到的增量字节数，供加载面板实时计算网速。 */
export function reportDownloadChunk(url: string, deltaBytes: number) {
  if (deltaBytes <= 0 || chunkListeners.size === 0) return
  for (const listener of chunkListeners) listener(url, deltaBytes)
}

/** 登记某资源的预期总字节数（如引擎分块清单、manifest 资源表、HTTP Content-Length）。 */
export function reportExpectedBytes(url: string, bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0 || expectedListeners.size === 0) return
  for (const listener of expectedListeners) listener(url, bytes)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  return `${(bytes / 1048576).toFixed(bytes < 10485760 ? 2 : 1)} MB`
}

export function formatProgressBytes(done: number, total: number): string {
  const safeDone = Math.max(0, Number.isFinite(done) ? done : 0)
  const safeTotal = Math.max(safeDone, Number.isFinite(total) ? total : 0)
  if (safeTotal <= 0) return formatBytes(safeDone)
  if (safeTotal >= 1048576) {
    const digits = safeTotal < 10485760 ? 1 : 1
    return `${(safeDone / 1048576).toFixed(digits)} / ${(safeTotal / 1048576).toFixed(digits)} MB`
  }
  if (safeTotal >= 1024) {
    return `${Math.round(safeDone / 1024)} / ${Math.round(safeTotal / 1024)} KB`
  }
  return `${Math.round(safeDone)} / ${Math.round(safeTotal)} B`
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s'
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`
  if (bytesPerSec < 1048576) return `${(bytesPerSec / 1024).toFixed(bytesPerSec < 10240 ? 1 : 0)} KB/s`
  return `${(bytesPerSec / 1048576).toFixed(bytesPerSec < 10485760 ? 2 : 1)} MB/s`
}

const SPEED_WINDOW_MS = 1500
const TICK_MS = 250

function normalizeUrl(raw: string): string {
  try {
    return new URL(raw, document.baseURI).href
  } catch {
    return raw
  }
}

export function startLoadingNetTracker(onUpdate: (snapshot: LoadingNetSnapshot) => void): () => void {
  const startedAt = performance.now()
  const samples: {at: number; bytes: number}[] = []
  const streamedByUrl = new Map<string, number>()
  const expectedByUrl = new Map<string, number>()
  let totalBytes = 0
  let wireBytes = 0
  let resourceCount = 0

  const setExpected = (rawUrl: string, bytes: number) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return
    const key = normalizeUrl(rawUrl)
    const prev = expectedByUrl.get(key) ?? 0
    if (bytes > prev) expectedByUrl.set(key, bytes)
  }

  const pushSample = (bytes: number, now: number) => {
    if (bytes <= 0) return
    samples.push({at: now, bytes})
  }

  const onChunk: ChunkListener = (rawUrl, deltaBytes) => {
    const key = normalizeUrl(rawUrl)
    const nextStreamed = (streamedByUrl.get(key) ?? 0) + deltaBytes
    streamedByUrl.set(key, nextStreamed)
    setExpected(key, nextStreamed)
    totalBytes += deltaBytes
    wireBytes += deltaBytes
    pushSample(deltaBytes, performance.now())
  }
  const onExpected: ExpectedListener = (rawUrl, bytes) => setExpected(rawUrl, bytes)
  chunkListeners.add(onChunk)
  expectedListeners.add(onExpected)

  let observer: PerformanceObserver | null = null
  const handleEntry = (entry: PerformanceResourceTiming) => {
    // 只统计本次进入加载之后（或刚触发）的资源请求
    if (entry.responseEnd < startedAt - 50) return
    resourceCount += 1
    const key = normalizeUrl(entry.name)
    const alreadyStreamed = streamedByUrl.get(key) ?? 0
    if (alreadyStreamed > 0) streamedByUrl.delete(key)

    const wire = Math.max(entry.transferSize, 0)
    const decoded = entry.encodedBodySize || entry.decodedBodySize || 0
    const effective = wire > 0 ? wire : decoded
    const deltaTotal = Math.max(0, effective - alreadyStreamed)
    const deltaWire = Math.max(0, wire - alreadyStreamed)

    totalBytes += deltaTotal
    wireBytes += deltaWire
    if (effective > 0) expectedByUrl.set(key, Math.max(effective, alreadyStreamed))
    if (deltaWire > 0) pushSample(deltaWire, performance.now())
  }

  try {
    observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) handleEntry(entry)
    })
    observer.observe({type: 'resource', buffered: false})
  } catch {
    // 不支持 PerformanceObserver 的环境退化为仅统计流式字节
  }

  const emit = () => {
    const now = performance.now()
    const cutoff = now - SPEED_WINDOW_MS
    while (samples.length > 0 && samples[0].at < cutoff) samples.shift()
    const windowBytes = samples.reduce((sum, item) => sum + item.bytes, 0)
    const spanMs = Math.max(250, Math.min(SPEED_WINDOW_MS, now - startedAt))
    const bytesPerSec = windowBytes / (spanMs / 1000)
    let expectedSum = 0
    for (const bytes of expectedByUrl.values()) expectedSum += bytes
    onUpdate({
      bytesPerSec,
      totalBytes,
      expectedBytes: Math.max(totalBytes, expectedSum),
      wireBytes,
      resourceCount,
      allCached: resourceCount > 0 && wireBytes === 0 && totalBytes > 0,
      elapsedMs: Math.max(0, now - startedAt),
    })
  }

  emit()
  const timer = window.setInterval(emit, TICK_MS)

  return () => {
    clearInterval(timer)
    chunkListeners.delete(onChunk)
    expectedListeners.delete(onExpected)
    observer?.disconnect()
    observer = null
  }
}
