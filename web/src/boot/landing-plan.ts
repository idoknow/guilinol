// 启动时预计的落点（IDOK-1128 从 main.ts 拆出）：首环分块和地标 watch 都围绕它加载。
import {arrivalFlowOn, airportArrival} from '../intro/arrival'
import {isDeepLink} from '../deeplink'
import {plazaSpawn} from '../helicopter/site'
import {presets} from '../presets'
import {walkConfig} from '../walk/config'

// Where the boot is about to put the player — the same choice spawnCreatedCharacter / landSolo() / toggle(true) make.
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
  if (soloStart) return plazaSpawn // 联机：上次位置由联机服在 welcome 里放回
  if (!walkStart) return null
  const name = params.get('spawn'),
    preset = name && Object.hasOwn(presets, name) ? presets[name] : null
  return preset ? (preset.walk ?? null) : walkConfig.gate
}
