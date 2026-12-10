// Building seat (docs/foundation-repair.md P1, pipeline/building_seat.py): the world pack moves buildings onto the
// street and ground around them, and lists for each city-upgrade shard the props that move with their building and
// the per-bay street levels of grounded shopfronts (relative to the base, so they drop by the shift). A shard is
// repository data and a world pack is released on its own: every change carries the value it was computed from and
// is applied only where the shard still has it.
import type {CityUpgradeShard} from './state'

type Lift = [index: number, fromCm: number, addCm: number]
type GroundedBays = [number, ...number[]][]

export interface SeatShard {
  v: 1
  lift?: Partial<Record<'fascias' | 'acUnits' | 'blades' | 'eaves', Lift[]>>
  /** Grounded bays; `from` null adds them to an override that has none. */
  g?: [key: string, from: GroundedBays | null, to: GroundedBays][]
  /** Props the storefront pass removes (no shop floor fits under them). */
  drop?: Partial<Record<'fascias' | 'acUnits' | 'blades' | 'eaves', [index: number, fromCm: number][]>>
}

export interface SeatRecord {
  dir: string
  shards: string[]
  buildings: number
}

/** The y field of each prop list (eaves: [x1, z1, x2, z2, y, ...]; the others [x, y, z, ...]). */
const Y_FIELD = {fascias: 1, acUnits: 1, blades: 1, eaves: 4} as const

/**
 * Apply one seat table to a freshly loaded shard; returns how many props and overrides changed. Indices and the
 * heights they are checked against are those of the shard as loaded: drops are matched first and filtered out last.
 */
export function applySeat(shard: CityUpgradeShard, seat: SeatShard) {
  let props = 0,
    bays = 0,
    dropped = 0
  for (const list of Object.keys(Y_FIELD) as (keyof typeof Y_FIELD)[]) {
    const items = shard[list] as number[][] | undefined
    const field = Y_FIELD[list]
    const gone = new Set<number[]>()
    for (const [index, from] of seat.drop?.[list] ?? []) {
      const item = items?.[index]
      if (item && Math.round(item[field] * 100) === from) gone.add(item)
    }
    for (const [index, from, add] of seat.lift?.[list] ?? []) {
      const item = items?.[index]
      if (!item || Math.round(item[field] * 100) !== from) continue
      item[field] = (from + add) / 100
      props++
    }
    if (gone.size && items) {
      ;(shard as Record<string, unknown>)[list] = items.filter(item => !gone.has(item))
      dropped += gone.size
    }
  }
  for (const [key, from, to] of seat.g ?? []) {
    const override = shard.overrides?.[key]
    if (!override || JSON.stringify(override.g ?? null) !== JSON.stringify(from)) continue
    override.g = to.map(bays => [...bays] as [number, ...number[]])
    bays++
  }
  return {props, bays, dropped}
}

let record: SeatRecord | undefined
let fetchSeat: ((file: string) => Promise<Response>) | undefined

/** Called with the world manifest's `seat` record; packs without one leave shards as they are. */
export function setSeatSource(next: SeatRecord | undefined, fetcher: (file: string) => Promise<Response>) {
  record = next?.shards?.length ? next : undefined
  fetchSeat = fetcher
}

/**
 * The seat table of a shard key ('x,z'), or null when the world lists none for it. A listed table that cannot be
 * fetched rejects, so the shard load fails with it and is retried (city-upgrade/state.ts) instead of being cached
 * without its corrections.
 */
export async function loadSeat(key: string): Promise<SeatShard | null> {
  if (!record || !fetchSeat || !record.shards.includes(key)) return null
  const response = await fetchSeat(`${record.dir}/${key.replace(',', '_')}.json`)
  if (!response.ok) throw Error(`seat table ${key}: HTTP ${response.status}`)
  const seat = (await response.json()) as SeatShard
  return seat?.v === 1 ? seat : null
}
