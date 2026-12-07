// 城市升级道具的分片同步与开关、按画质档位开关水面倒影（IDOK-1128 从 main.ts 拆出）。
// `syncCityUpgradeProps` 由 main.ts 的 `stream` 槽每帧调用。
import type * as THREE from 'three'
import {mountCityUpgradeProps} from '../city-upgrade/props'
import {isCityUpgradeEnabled, loadCityUpgradeTextures, syncCityUpgradeQuality} from '../city-upgrade/state'
import {flags} from '../debug'
import type {gfxState} from '../look/gfx-state'
import type {Stream} from '../stream'

export function mountCityUpgrade({
  scene,
  camera,
  renderer,
  stream,
  gfx,
  whenBandwidth,
  mobilePerfProfile,
  isMobileLowNoMirror,
}: {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  stream: Stream
  gfx: ReturnType<typeof gfxState>
  whenBandwidth: (run: () => void) => void
  mobilePerfProfile: boolean
  isMobileLowNoMirror: () => boolean
}) {
  const cityUpgradeProps = mountCityUpgradeProps(scene)
  let cachedUpgradeShards = new Set<string>()
  let lastUpgradeRevision = -1
  let lastUpgradePending = -1
  let cityUpgradeNeedsCatchup = true
  const syncCityUpgradeProps = (force = false) => {
    const rev = stream.tileRevision
    const pend = stream.pending.size
    if (force || rev !== lastUpgradeRevision || pend !== lastUpgradePending) {
      cachedUpgradeShards = stream.pruneCityUpgradeShards()
      lastUpgradeRevision = rev
      lastUpgradePending = pend
      cityUpgradeNeedsCatchup = true
    }
    if (force || cityUpgradeNeedsCatchup || cachedUpgradeShards.size > 0) {
      cityUpgradeNeedsCatchup = cityUpgradeProps.update(camera, cachedUpgradeShards, stream.metrics.streetRadius, force)
    }
  }
  const applyCityUpgradeState = () => {
    if (isCityUpgradeEnabled()) {
      whenBandwidth(
        () =>
          void loadCityUpgradeTextures(renderer).catch(error =>
            console.warn('City upgrade textures unavailable', error),
          ),
      )
      void stream.ensureCityUpgradeForLoaded().then(() => {
        stream.rebuildCityUpgradeTiles()
        syncCityUpgradeProps(true)
      })
    } else {
      stream.rebuildCityUpgradeTiles()
      syncCityUpgradeProps(true)
    }
  }
  stream.setMirrorEnabled(!flags.noMirror && !isMobileLowNoMirror())
  gfx.subscribe(tier => {
    stream.setMirrorEnabled(!flags.noMirror && !(mobilePerfProfile && tier === 'low'))
    if (syncCityUpgradeQuality(tier)) applyCityUpgradeState()
  })
  return {cityUpgradeProps, syncCityUpgradeProps, applyCityUpgradeState}
}
