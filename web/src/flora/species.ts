// Roadside planting palette (IDOK-1228). One entry per atlas cell; sizes are metres at scale 1.
// Common Guilin street plantings: clipped loropetalum and golden privet bands, azalea masses,
// pittosporum balls, canna and daylily accents, mondo-grass edging and bougainvillea in planters.
export const Flora = {
  Loropetalum: 0,
  GoldenPrivet: 1,
  Azalea: 2,
  Pittosporum: 3,
  Canna: 4,
  Mondo: 5,
  Bougainvillea: 6,
  Daylily: 7,
} as const

export interface FloraSpecies {
  name: string
  width: number
  height: number
  /** Leaf colours, darkest first; flowers drawn on top when present. */
  leaves: readonly string[]
  flowers?: readonly string[]
  form: 'clipped' | 'mound' | 'blades' | 'broad'
}

export const FLORA_SPECIES: readonly FloraSpecies[] = [
  {name: '红花檵木', width: 0.95, height: 0.72, leaves: ['#4a1c2c', '#64263a', '#7e3349', '#984458'], form: 'clipped'},
  {name: '金叶女贞', width: 0.9, height: 0.66, leaves: ['#5c6624', '#7a8530', '#9a9f3c', '#b5b252'], form: 'clipped'},
  {
    name: '杜鹃',
    width: 0.78,
    height: 0.58,
    leaves: ['#1f3a22', '#2d5230', '#3f6a3c'],
    flowers: ['#c8386e', '#e0588a', '#f08aac'],
    form: 'mound',
  },
  {name: '海桐', width: 1.05, height: 0.86, leaves: ['#1c3820', '#2a4f2c', '#3d6638', '#557f45'], form: 'clipped'},
  {
    name: '美人蕉',
    width: 0.9,
    height: 1.15,
    leaves: ['#2c5a2a', '#3f7434', '#5a8c3e'],
    flowers: ['#d8352a', '#f06a2a', '#f4a32c'],
    form: 'broad',
  },
  {name: '沿阶草', width: 0.5, height: 0.32, leaves: ['#18301c', '#244528', '#335c34'], form: 'blades'},
  {
    name: '三角梅',
    width: 1.0,
    height: 0.82,
    leaves: ['#24461f', '#335f2b'],
    flowers: ['#b8186a', '#d42a7e', '#e8509a'],
    form: 'mound',
  },
  {
    name: '萱草',
    width: 0.58,
    height: 0.6,
    leaves: ['#2f5a26', '#467a32', '#5d8f3c'],
    flowers: ['#e8781c', '#f49a2a'],
    form: 'blades',
  },
]
