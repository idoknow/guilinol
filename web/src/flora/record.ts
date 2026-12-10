// Verge plants baked by pipeline/roadside_flora.py: <tile>.flora, gzip of 16-byte records
// <i32 x cm, i32 z cm (tile-local), i32 y cm, u8 species, u8 scale x100, u8 seed x255, u8 0>.
const RECORD = 16

// One plant in world space: [x, y, z, species, scale, seed].
export const FLORA_STRIDE = 6

export function decodeFlora(tile: {x: number; z: number}, raw: ArrayBuffer): Float32Array {
  const view = new DataView(raw),
    count = Math.floor(raw.byteLength / RECORD),
    out = new Float32Array(count * FLORA_STRIDE)
  for (let i = 0; i < count; i++) {
    const at = i * RECORD,
      o = i * FLORA_STRIDE
    out[o] = tile.x + view.getInt32(at, true) / 100
    out[o + 1] = view.getInt32(at + 8, true) / 100
    out[o + 2] = tile.z + view.getInt32(at + 4, true) / 100
    out[o + 3] = view.getUint8(at + 12)
    out[o + 4] = view.getUint8(at + 13) / 100
    out[o + 5] = view.getUint8(at + 14) / 255
  }
  return out
}
