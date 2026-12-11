import {Flora} from './species'

// Rule-based planting for planters the street worker draws (IDOK-1228). Worker-safe: no DOM, no unseeded random —
// every choice hashes world coordinates, so a planter looks the same on every load and on every client.
export type FloraEmitter = (x: number, y: number, z: number, species: number, scale: number, seed: number) => void
export type PlantingScheme = 'median' | 'hedge' | 'planter'

const hash = (x: number, z: number) => {
  const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return h - Math.floor(h)
}

// A median reads as municipal colour blocks: mostly evergreen and yellow-green bands, burgundy loropetalum as the
// accent, an occasional flowering azalea mass. Each band is 5.5 m of one species (or a pair).
const MEDIAN_BANDS: readonly (readonly number[])[] = [
  [Flora.GoldenPrivet],
  [Flora.Pittosporum],
  [Flora.Loropetalum],
  [Flora.GoldenPrivet],
  [Flora.Pittosporum],
  [Flora.Azalea, Flora.Pittosporum],
  [Flora.Loropetalum, Flora.GoldenPrivet],
]
const HEDGE_BANDS: readonly (readonly number[])[] = [
  [Flora.Pittosporum],
  [Flora.Loropetalum],
  [Flora.GoldenPrivet],
  [Flora.Azalea, Flora.Pittosporum],
  [Flora.Daylily, Flora.Mondo],
]
const PLANTER_MIX = [Flora.Bougainvillea, Flora.Bougainvillea, Flora.Azalea, Flora.Daylily, Flora.Pittosporum]
// Centre-to-centre spacing (m) per species; pipeline/fixes/zzzzz-roadside-flora.json uses the same list.
export const FLORA_SPACING = [0.55, 0.55, 0.48, 1.1, 0.5, 0.36, 0.62, 0.42]

/** Fill the strip from (x0,z0) to (x1,z1) — tile-local metres — whose inner half-width is `half`; `yAt` gives the soil top. */
export function plantStrip(
  emit: FloraEmitter,
  scheme: PlantingScheme,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  half: number,
  yAt: (x: number, z: number) => number,
  ox: number,
  oz: number,
) {
  const len = Math.hypot(x1 - x0, z1 - z0)
  if (len < 0.3) return
  const tx = (x1 - x0) / len,
    tz = (z1 - z0) / len,
    nx = -tz,
    nz = tx
  const rows = half >= 0.42 ? 2 : 1
  const bands = scheme === 'median' ? MEDIAN_BANDS : HEDGE_BANDS
  let s = 0.18
  while (s < len - 0.12) {
    const wx = ox + x0 + tx * s,
      wz = oz + z0 + tz * s
    // Bands are keyed on world position so neighbouring strips of one median share a colour block.
    const bandKey = Math.floor((wx * 0.6 + wz * 0.8) / 5.5)
    const band = bands[Math.floor(hash(bandKey, scheme === 'median' ? 17 : 29) * bands.length)]
    const seed = hash(wx, wz)
    const species =
      scheme === 'planter'
        ? PLANTER_MIX[Math.floor(seed * PLANTER_MIX.length)]
        : band[Math.floor(seed * 7) % band.length]
    for (let row = 0; row < rows; row++) {
      const across = rows === 1 ? (seed - 0.5) * half * 0.35 : (row - 0.5) * half * 1.1 + (hash(wz, wx) - 0.5) * 0.12
      const x = x0 + tx * s + nx * across,
        z = z0 + tz * s + nz * across
      emit(x, yAt(x, z) - 0.04, z, species, 0.86 + hash(wx + row, wz) * 0.26, hash(wz + row * 3.1, wx))
    }
    s += FLORA_SPACING[species] * (0.88 + seed * 0.24)
  }
}
