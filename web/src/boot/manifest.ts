// 读世界清单 manifest.json（下载进度、格式校验、世界草稿与旧建筑隐藏）。IDOK-1128 从 main.ts 拆出。
import {setSeatSource} from '../city-upgrade/seat'
import {hideLegacyBuildings} from '../legacy-hidden'
import {ENGINE_SHARE, OPENING_SHARE, phaseProgress, phaseStep} from '../loading-phase'
import {captureError} from '../sentry'
import {identifyWorld, record} from '../telemetry'
import {fetchAsset, type Manifest} from '../world'
import {applyWorldDraft} from '../world-draft'
import {assertWorldFormat} from '../world-format'
import {fetchWorld, registerWorldHashes, worldUrl} from '../world-url'
import {reportExpectedBytes} from '../lib/download-stats'

export function createManifestReader(params: URLSearchParams, hasOpening: boolean) {
  // IDOK-495: 清单 stage, real bytes only. entry.ts reported the engine scripts (first ENGINE_SHARE); opening.bin and
  // manifest.json carry it on in download order. Without opening.bin the manifest takes the whole remainder.
  const byteStage = (isManifest: boolean) => (done: number, total: number) => {
    const [from, span] = !isManifest
      ? [ENGINE_SHARE, OPENING_SHARE]
      : hasOpening
        ? [ENGINE_SHARE + OPENING_SHARE, 1 - ENGINE_SHARE - OPENING_SHARE]
        : [ENGINE_SHARE, 1 - ENGINE_SHARE]
    phaseProgress(
      'manifest',
      from + span * Math.min(1, done / Math.max(1, total)),
      1,
      `${(done / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`,
    )
  }
  async function readManifest() {
    const manifestBytes = await fetchAsset('manifest.json', undefined, byteStage(true)).catch(() => {
      record('failure', {category: 'manifest'})
      record('retry', {category: 'manifest'})
      return fetchAsset('manifest.json', undefined, byteStage(true)).catch(error => {
        record('failure', {category: 'manifest'})
        throw error
      })
    })
    identifyWorld(manifestBytes)
    const manifest: Manifest = JSON.parse(new TextDecoder().decode(manifestBytes))
    // IDOK-933：格式版本不在支持范围就带着给玩家看的文案退出（entry-failure 原样显示），不往下解码。
    try {
      assertWorldFormat(manifest)
    } catch (error) {
      record('failure', {category: 'world-format'})
      captureError(error, {stage: 'world-format'})
      throw error
    }
    registerWorldHashes(manifest)
    for (const asset of [
      manifest.overview?.texture,
      manifest.overview?.heights,
      manifest.overview?.packedUnderlay ?? manifest.overview?.underlay,
    ]) {
      if (asset?.file && asset.bytes > 0) reportExpectedBytes(worldUrl(asset.file), asset.bytes)
    }
    if (manifest.version !== 4 || manifest.chunkSize !== 256 || manifest.grid !== 4)
      throw Error('Unsupported world format')
    if (params.has('worldDraft') && applyWorldDraft(manifest)) console.info('world draft: preview overlay on')
    hideLegacyBuildings(manifest)
    setSeatSource(manifest.seat, file => fetchWorld(file))
    phaseStep('manifestReady')
    return manifest
  }
  return {byteStage, readManifest}
}
