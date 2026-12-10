/**
 * Seat tables of a world pack (docs/chunk-format.md `seat`, web/src/city-upgrade/seat.ts), as written by
 * `ground-storefronts.ts --seat-out` (docs/foundation-repair.md P1c): every change a pack makes to the repository
 * city-upgrade shards, by list index and checked against the value in the shard file.
 */
import fs from 'node:fs'
import path from 'node:path'
import type {SeatRecord, SeatShard} from '../../web/src/city-upgrade/seat'

type Item = number[]
type PropList = 'fascias' | 'acUnits' | 'blades' | 'eaves'
export interface ShardData {
  overrides?: Record<string, {g?: [number, ...number[]][]}>
  fascias?: Item[]
  acUnits?: Item[]
  blades?: Item[]
  eaves?: Item[]
}
export type PackSeatRecord = SeatRecord & {reground?: boolean}

/** The y field of each prop list (eaves: [x1, z1, x2, z2, y, ...]; the others [x, y, z, ...]). */
export const Y_FIELD: Record<PropList, number> = {fascias: 1, acUnits: 1, blades: 1, eaves: 4}
const LISTS = Object.keys(Y_FIELD) as PropList[]
const cm = (value: number) => Math.round(value * 100)

/** The props a seat table drops from a freshly loaded shard, and the table without them (applied by index). */
export function splitDrops(shard: ShardData, table: SeatShard) {
  const items: {list: PropList; item: Item}[] = []
  for (const list of LISTS) {
    for (const [index, from] of table.drop?.[list] ?? []) {
      const item = shard[list]?.[index]
      if (item && cm(item[Y_FIELD[list]]) === from) items.push({list, item})
    }
  }
  const {drop: _drop, ...rest} = table
  return {items, rest: rest as SeatShard}
}

/** The seat table turning `base` (the shard file) into `now` (same lists, same order) minus the `gone` props. */
export function diffShard(base: ShardData, now: ShardData, gone: Set<Item> | undefined): SeatShard | null {
  const table: SeatShard = {v: 1}
  const lift: NonNullable<SeatShard['lift']> = {}
  const drop: NonNullable<SeatShard['drop']> = {}
  for (const list of LISTS) {
    const field = Y_FIELD[list]
    const moved: [number, number, number][] = []
    const removed: [number, number][] = []
    for (const [index, item] of (base[list] ?? []).entries()) {
      const current = now[list]?.[index]
      if (!current) continue
      if (gone?.has(current)) removed.push([index, cm(item[field])])
      else if (cm(current[field]) !== cm(item[field]))
        moved.push([index, cm(item[field]), cm(current[field]) - cm(item[field])])
    }
    if (moved.length) lift[list] = moved
    if (removed.length) drop[list] = removed
  }
  const grounded: NonNullable<SeatShard['g']> = []
  for (const [key, override] of Object.entries(now.overrides ?? {})) {
    const from = base.overrides?.[key]?.g ?? null
    if (override.g && JSON.stringify(override.g) !== JSON.stringify(from)) grounded.push([key, from, override.g])
  }
  if (Object.keys(lift).length) table.lift = lift
  if (Object.keys(drop).length) table.drop = drop
  if (grounded.length) table.g = grounded
  return table.lift || table.drop || table.g ? table : null
}

/** Write the tables (null removes a shard's file) and the manifest's `seat` record, every other manifest byte kept. */
export function writeSeatTables(world: string, record: PackSeatRecord, tables: Map<string, SeatShard | null>) {
  const listed = new Set(record.shards)
  for (const [name, table] of tables) {
    const key = name.replace('.json', '').replace('_', ',')
    const file = path.join(world, record.dir, name)
    if (!table) {
      if (fs.existsSync(file)) fs.rmSync(file)
      listed.delete(key)
      continue
    }
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, `${JSON.stringify(table)}\n`)
    listed.add(key)
  }
  const next: PackSeatRecord = {...record, shards: [...listed].sort(), reground: true}
  const manifest = path.join(world, 'manifest.json')
  fs.writeFileSync(manifest, setTopLevelField(fs.readFileSync(manifest, 'utf8'), 'seat', next))
  return next
}

/** Replace or append a top-level object field of a compact JSON document (keys like "seat" do not recur inside). */
export function setTopLevelField(text: string, name: string, value: unknown) {
  const field = `"${name}":${JSON.stringify(value)}`
  const at = text.indexOf(`"${name}":{`)
  if (at < 0) {
    const close = text.lastIndexOf('}')
    return `${text.slice(0, close)},${field}${text.slice(close)}`
  }
  let depth = 0
  let end = at + name.length + 3
  for (; end < text.length; end++) {
    if (text[end] === '{') depth++
    else if (text[end] === '}') {
      depth--
      if (depth === 0) break
    }
  }
  return `${text.slice(0, at)}${field}${text.slice(end + 1)}`
}
