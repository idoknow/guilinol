import { MLD_ZONE_LABEL, type MldZoneId } from '../contract.ts'

export interface HudRideState {
  readonly phase: string
  readonly id?: string | null
}

function isZoneId(land: string): land is MldZoneId {
  return Object.prototype.hasOwnProperty.call(MLD_ZONE_LABEL, land)
}

/** HUD 片区匾 / 片区 BGM 用：乘坐中取所乘项目登记的片区（湖心等认领格会判错的地方不跳区），其余照 zoneOf。 */
export function createHudZone(
  attractions: Iterable<{ readonly id: string; readonly land: string }>,
  zoneOf: (x: number, z: number) => MldZoneId,
): (x: number, z: number, ride?: HudRideState | null) => MldZoneId {
  const landById = new Map<string, MldZoneId>()
  for (const a of attractions) {
    if (isZoneId(a.land)) landById.set(a.id, a.land)
  }
  return (x, z, ride) => {
    if (ride && ride.phase === 'ride' && ride.id) {
      const land = landById.get(ride.id)
      if (land !== undefined) return land
    }
    return zoneOf(x, z)
  }
}
