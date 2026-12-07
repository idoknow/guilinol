// 画质设置（look/gfx-prefs.ts）落到运行中的各系统（IDOK-1173）。
// 每项仍由原拥有者改：光影档 → gfxState.select，视野 → stream.setRenderRange，云 → prefs.realWorld.clouds3d，
// 反射 → water.setMirrorScale，街区细节 → far-props，植被 → stream.resyncMetrics。这里只做转发，不持有状态。
import type * as THREE from 'three'
import type {gfxState, Tier} from '../look/gfx-state'
import {gfxPrefs, onGfxPrefs, syncRadiusFromEngine, syncTierFromEngine, type GfxPrefs} from '../look/gfx-prefs'
import {setMirrorScale} from '../look/water'
import {setFarPropScale} from '../far-props'
import {prefs, setPrefs} from '../ui/prefs'

interface BridgeDeps {
  gfx: ReturnType<typeof gfxState>
  clouds3d: THREE.Object3D
  stream: {
    getConfig(): {radius: number}
    setRenderRange(radius: number, options?: {persist?: boolean}): unknown
    resyncMetrics(): void
    onRangeChange(listener: (config: {radius: number}) => void): unknown
  }
  /** ?gfx= / ?render= 钉住时不让玩家设置覆盖（验收脚本靠它）。 */
  pinned: {tier: boolean; radius: boolean}
}

export function mountGfxBridge({gfx, clouds3d, stream, pinned}: BridgeDeps) {
  let cloudGeometry: THREE.InstancedBufferGeometry | undefined
  let fullPuffs = 0
  clouds3d.traverse(object => {
    const geometry = (object as THREE.Mesh).geometry as THREE.InstancedBufferGeometry | undefined
    if (!cloudGeometry && geometry?.isInstancedBufferGeometry) {
      cloudGeometry = geometry
      fullPuffs = geometry.instanceCount
    }
  })

  let last: GfxPrefs | undefined
  function apply(next: GfxPrefs) {
    if (!pinned.tier && next.tier !== gfx.quality) gfx.select(next.tier)
    if (!pinned.radius && Math.abs(stream.getConfig().radius - next.renderRadius) >= 1) {
      stream.setRenderRange(next.renderRadius, {persist: true})
    }
    // 云：简洁 = 天空球平面云，均衡 = 立体云半数云团，精细 = 全部云团。
    const want3d = next.clouds !== 'simple'
    if (prefs().realWorld.clouds3d !== want3d)
      setPrefs(value => ({...value, realWorld: {...value.realWorld, clouds3d: want3d}}))
    if (cloudGeometry && fullPuffs)
      cloudGeometry.instanceCount = next.clouds === 'balanced' ? Math.ceil(fullPuffs / 2) : fullPuffs
    setMirrorScale(next.reflectionQuality === 'fine' ? 1.5 : 1)
    setFarPropScale(next.detailDistance)
    if (!last || last.vegetationDistance !== next.vegetationDistance) stream.resyncMetrics()
    last = next
  }
  apply(gfxPrefs())
  onGfxPrefs(apply)

  // 引擎自己降档（卡顿 / 丢上下文）时，同步到设置面板，不把预设改成「自定义」。
  gfx.subscribe((tier: Tier) => syncTierFromEngine(tier))
  if (!pinned.radius) stream.onRangeChange(config => syncRadiusFromEngine(config.radius))
}
