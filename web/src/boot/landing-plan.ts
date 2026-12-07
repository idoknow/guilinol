// 启动时预计的落点（IDOK-1128 从 main.ts 拆出）：首环分块和地标 watch 都围绕它加载。
import {arrivalFlowOn, airportArrival} from '../intro/arrival'
import {isDeepLink} from '../deeplink'
import {plazaSpawn} from '../helicopter/site'
import {safeStore} from '../lib/compat'
import {readMpSpot} from '../mp-spot'
import {presets} from '../presets'
import {sanitizeResumeSpot} from '../safe-spot'
import {SOLO_SPOT_KEY} from '../spot-sync'
import {mpEnabled} from '../ui/mp-pref'
import {walkConfig} from '../walk/config'

// Where the boot is about to put the player — the same choice spawnCreatedCharacter / landSolo(true) / toggle(true) make.
export function plannedLanding({
  creatorSpawn,
  soloStart,
  walkStart,
  params,
  openParams,
}: {
  creatorSpawn: boolean
  soloStart: boolean
  walkStart: boolean
  params: URLSearchParams
  openParams: URLSearchParams
}): {x: number; z: number} | null {
  const fresh = !isDeepLink(openParams)
  if (creatorSpawn) return fresh && arrivalFlowOn ? airportArrival : walkConfig.gate
  if (soloStart) {
    const raw = fresh && !mpEnabled() ? readMpSpot(safeStore, Date.now(), SOLO_SPOT_KEY) : null
    if (raw) return sanitizeResumeSpot(raw).spot
    return fresh || mpEnabled() ? plazaSpawn : walkConfig.gate
  }
  if (!walkStart) return null
  const name = params.get('spawn'),
    preset = name && Object.hasOwn(presets, name) ? presets[name] : null
  return preset ? (preset.walk ?? null) : walkConfig.gate
}
